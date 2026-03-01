# 📋 Task List – v2.1 Fix Known Limitations

> **Nguồn:** [technical_deep_dive.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/projectReport/technical_deep_dive.md)  
> **Mục tiêu:** Fix toàn bộ 6 limitations để nâng chất lượng prototype lên mức production-ready hơn.  
> **Ngày tạo:** 2026-02-26

---

## Tổng Quan Các Task

| # | Task | Priority | Phụ thuộc | Ước tính |
|---|---|---|---|---|
| T1 | commitProofs lưu ECDSA signature đầy đủ | 🔴 High | — | Medium |
| T2 | PBFT message buffer cho out-of-order messages | 🟡 Medium | — | Medium |
| T3 | messageHistory TTL cleanup | 🟢 Low | — | Small |
| T4 | Re-proposal tự động sau View Change | 🟡 Medium | T2 | Medium |
| T5 | Auto-proposal loop (timer + mempool threshold) | 🔴 High | T4 | Medium |
| T6 | Document rõ SortedMempool = time-ordered FIFO | 🟢 Low | — | XSmall |

---

## T1 – commitProofs Lưu ECDSA Signature Đầy Đủ

**Limitation L1** trong `technical_deep_dive.md`

### Vấn đề
`block.commitProofs` hiện lưu `Array<string>` (nodeId strings). `validatePeerBlocksPBFT()` chỉ check count, không verify chữ ký → dễ forge.

### Thay đổi cần làm

#### [MODIFY] `src/consensus/pbftService.js`
- `onCommit()`: thay vì `Array.from(commitVotes.get(vsKey))` (Set of nodeId strings), lưu `{ nodeId, signature }` objects:
  ```javascript
  // Hiện tại:
  committedBlock.commitProofs = Array.from(this.commitVotes.get(vsKey));

  // Sau khi fix:
  committedBlock.commitProofs = Array.from(this.commitVotes.get(vsKey)).map(nodeId => ({
    nodeId,
    signature: this.commitSignatures.get(`${vsKey}:${nodeId}`) || null
  }));
  ```
- Thêm `this.commitSignatures = new Map()` trong constructor để lưu `"vsKey:nodeId" → signature`
- `onCommit()`: khi nhận COMMIT message có signature, lưu vào `commitSignatures`

#### [MODIFY] `src/core/blockchain.js`
- `validatePeerBlocksPBFT()`: thêm ECDSA signature verification cho từng commitProof entry:
  ```javascript
  // Sau khi fix:
  for (const proof of block.commitProofs) {
    const publicKey = knownPeerPublicKeys[proof.nodeId];
    if (!publicKey) continue; // skip nếu không có public key
    const payload = JSON.stringify({ type: 'COMMIT', view: block.view, sequence: block.sequence, blockHash });
    if (!cryptoService.verifyMessage(payload, proof.signature, publicKey)) {
      return false; // invalid signature
    }
  }
  ```
- Cần inject `cryptoService` và `knownPeerPublicKeys` vào `validatePeerBlocksPBFT()` qua tham số hoặc constructor

#### [MODIFY] `src/node/pbftNode.js`
- `syncOnStartup()`: truyền `peerPublicKeys` Map khi gọi `validatePeerBlocksPBFT()`

#### [MODIFY] `test/core/blockchain.balance.test.js`
- Cập nhật 4 tests `validatePeerBlocksPBFT` để dùng format `{ nodeId, signature }` mới

### Verify
```bash
npm test -- --testPathPattern=blockchain.balance.test.js
npm test -- --testPathPattern=pbftService.test.js
```

---

## T2 – PBFT Message Buffer Cho Out-of-Order Messages

**Limitation L2** trong `technical_deep_dive.md`

### Vấn đề
Message đến sai view (stale/future) bị reject ngay. Cần buffer để handle network delay.

### Thay đổi cần làm

#### [MODIFY] `src/consensus/pbftService.js`
- Thêm `this.messageBuffer = new Map()` trong constructor: `"view:seq:type" → Array<message>`
- Trong `onPrePrepare()`, `onPrepare()`, `onCommit()`: thay vì reject ngay khi `view !== this.view`, kiểm tra:
  - Nếu `view > this.view` (future message): buffer lại
  - Nếu `view < this.view` (stale message): reject (đã quá hạn)
  ```javascript
  if (view > this.view) {
    // Buffer future message
    const bufKey = `${view}:${sequence}:${type}`;
    if (!this.messageBuffer.has(bufKey)) this.messageBuffer.set(bufKey, []);
    this.messageBuffer.get(bufKey).push({ message, senderPubKey, myPrivKey });
    return { accepted: false, buffered: true, reason: 'Future view – buffered' };
  }
  ```
- Sau khi view change hoàn tất (`onViewChange()` commit), flush buffer cho `newView`:
  ```javascript
  this._flushBufferedMessages(newView);
  ```
- Thêm method `_flushBufferedMessages(view)`: lấy các message buffered cho view này và xử lý lại

#### [MODIFY] `test/consensus/pbftService.test.js`
- Thêm test: "buffered future PREPARE message được xử lý sau khi view change"

### Verify
```bash
npm test -- --testPathPattern=pbftService.test.js
```

---

## T3 – messageHistory TTL Cleanup

**Limitation L3** trong `technical_deep_dive.md`

### Vấn đề
`GossipService.messageHistory` Map tăng vô hạn, không bao giờ cleanup.

### Thay đổi cần làm

#### [MODIFY] `src/network/broadcast/protocols/gossip/gossipService.js`
- Trong `start()`, thêm cleanup interval:
  ```javascript
  this._startMessageHistoryCleanup();
  ```
- Thêm method `_startMessageHistoryCleanup()`:
  ```javascript
  _startMessageHistoryCleanup() {
    this._cleanupTimer = setInterval(() => {
      const now = Date.now();
      const ttl = this.options.messageTTL || 60000;
      for (const [id, entry] of this.messageHistory.entries()) {
        if (now - entry.timestamp > ttl) {
          this.messageHistory.delete(id);
        }
      }
      logInfo(`[GossipService] messageHistory cleanup: ${this.messageHistory.size} entries remaining`);
    }, this.options.messageTTL || 60000);
  }
  ```
- Trong `stop()` và `cleanup()`: `clearInterval(this._cleanupTimer)`

#### [MODIFY] `test/service/gossipService.test.js`
- Thêm test: "messageHistory entries hết hạn sau TTL bị xóa bởi cleanup"

### Verify
```bash
npm test -- --testPathPattern=gossipService.test.js
```

---

## T4 – Re-proposal Tự Động Sau View Change

**Limitation L4** trong `technical_deep_dive.md`

### Vấn đề
Sau view change, `pendingBlock` bị xóa. Primary mới không tự động propose lại block (transactions vẫn trong mempool nhưng delay).

### Thay đổi cần làm

> [!NOTE]
> Task này phụ thuộc **T2** (message buffer) — sau view change, flush buffered messages trước rồi mới auto-propose.

#### [MODIFY] `src/node/pbftNode.js`
- Trong callback `onViewChanged` (đăng ký tại `pbftService.setCallbacks`):
  ```javascript
  onViewChanged: async (newView, newPrimaryIdx) => {
    logInfo(`🔄 [PBFTNode] View changed → ${newView}, primary index: ${newPrimaryIdx}`);
    // Nếu node này là Primary mới VÀ mempool có TX → auto-propose
    if (this.pbftService.isPrimary()) {
      const mempoolSize = await this.mempool.getMempoolSize?.() ?? 0;
      if (mempoolSize > 0) {
        logInfo(`[PBFTNode] Auto-proposing after view change (${mempoolSize} TX in mempool)`);
        try {
          await this.proposeBlock();
        } catch (err) {
          logError(`[PBFTNode] Auto-propose after view-change failed:`, err.message);
        }
      }
    }
  }
  ```

#### [MODIFY] `test/node/pbftNode` (tạo mới nếu chưa có)
- Unit test: "Primary mới tự động propose khi onViewChanged fires và mempool không rỗng"

### Verify
```bash
npm test -- --testPathPattern=pbftNode
```

---

## T5 – Auto-proposal Loop (Timer + Mempool Threshold)

**Limitation L5** trong `technical_deep_dive.md`

### Vấn đề
`proposeBlock()` chỉ được gọi thủ công. TPS thực tế phụ thuộc benchmark script, không phản ánh behavior production.

### Thay đổi cần làm

> [!IMPORTANT]
> Task này phụ thuộc **T4**. Auto-proposal loop chỉ hoạt động đúng sau khi view change re-proposal đã được implement.

#### [MODIFY] `src/config/global.js`
- Thêm config mới:
  ```javascript
  PBFT: {
    VIEW_TIMEOUT_MS: 2000,
    AUTO_PROPOSE_INTERVAL_MS: 3000,   // max interval giữa các proposals
    AUTO_PROPOSE_TX_THRESHOLD: 1,      // propose ngay khi mempool có ≥ N TX
    AUTO_PROPOSE_ENABLED: false        // default: tắt (benchmark tự điều khiển)
  }
  ```

#### [MODIFY] `src/node/pbftNode.js`
- Thêm method `startAutoProposal(intervalMs, txThreshold)`:
  ```javascript
  startAutoProposal(intervalMs = 3000, txThreshold = 1) {
    this._autoProposalTimer = setInterval(async () => {
      if (!this.pbftService.isPrimary()) return;
      if (this.pbftService.isActive) return; // đang trong round khác
      const mempoolSize = await this.mempool.getMempoolSize?.() ?? 0;
      if (mempoolSize >= txThreshold) {
        try {
          await this.proposeBlock();
        } catch (err) {
          logError(`[PBFTNode] Auto-proposal failed:`, err.message);
        }
      }
    }, intervalMs);
    logInfo(`[PBFTNode] Auto-proposal started: interval=${intervalMs}ms, threshold=${txThreshold} TX`);
  }
  ```
- Thêm method `stopAutoProposal()`: `clearInterval(this._autoProposalTimer)`
- Trong `start()`: nếu `PBFT_CONFIG.AUTO_PROPOSE_ENABLED` → gọi `startAutoProposal()`

#### [NEW] `src/routes/pbft.js` – thêm endpoints
- `POST /pbft/auto-propose/start` — bật auto-proposal với body `{ intervalMs, txThreshold }`
- `POST /pbft/auto-propose/stop` — tắt auto-proposal

#### [MODIFY] `projectReport/api_reference.md`
- Thêm 2 endpoints mới vào section 3 (PBFT)

#### [MODIFY] `test/consensus/pbftService.test.js` hoặc tạo `test/node/pbftNode.autoPropose.test.js`
- Test: "Auto-proposal không chạy nếu không phải Primary"
- Test: "Auto-proposal không chạy nếu đang trong active round"
- Test: "Auto-proposal trigger khi mempool >= threshold"

### Verify
```bash
npm test -- --testPathPattern=pbftNode
npm test  # full suite để đảm bảo không regression
```

---

## T6 – Rename / Document SortedMempool Rõ Ràng Hơn

**Limitation L6** trong `technical_deep_dive.md`

### Vấn đề
Tên `SortedMempool` gây hiểu nhầm (ngụ ý fee/priority sorting). Thực tế là FIFO theo timestamp.

### Thay đổi cần làm

> [!NOTE]
> Quyết định: **Không đổi tên class** (sẽ break nhiều imports). Thay vào đó, làm rõ trong JSDoc và comment.

#### [MODIFY] `src/core/sortedMempool.js`
- Cập nhật JSDoc header của class:
  ```javascript
  /**
   * SortedMempool: Time-ordered transaction pool (FIFO by submission timestamp).
   *
   * Tên "Sorted" đề cập đến cơ chế internal: duy trì một sorted array để
   * lấy TX theo thứ tự timestamp ascending (cũ nhất trước).
   * KHÔNG có fee-based priority ordering.
   *
   * Để reference trong báo cáo/luận văn: "time-ordered mempool (FIFO by submission timestamp)".
   */
  ```
- Cập nhật JSDoc của `getTransactionsForMining()` để note rõ ordering policy

#### [MODIFY] `projectReport/architecture.md` (nếu chưa có)
- Đã có tại §6.3 — kiểm tra lại xem đã đủ chưa

#### Verify
Không có logic change → không cần test mới. Chạy lại full test suite để confirm không regression:
```bash
npm test
```

---

## Thứ Tự Triển Khai Đề Xuất

```
T6 (XSmall, độc lập)
  ↓
T3 (Small, độc lập)
  ↓
T1 (Medium, độc lập)
  ↓
T2 (Medium, độc lập)
  ↓
T4 (Medium, phụ thuộc T2)
  ↓
T5 (Medium, phụ thuộc T4)
```

> [!TIP]
> Bắt đầu với **T6 → T3** (nhanh, ít rủi ro) để warm up, sau đó tackle **T1** (security-critical), rồi **T2 → T4 → T5** (pipeline phức tạp nhất).

---

## Verify Toàn Bộ Sau Khi Hoàn Thành

```bash
# Chạy full test suite
npm test

# Kiểm tra không có test nào fail mới
# Expected: >= 117 tests pass (có thể thêm tests mới từ T1-T5)
```

---

## Files Sẽ Thay Đổi

| File | Loại thay đổi | Task |
|---|---|---|
| `src/consensus/pbftService.js` | MODIFY | T1, T2 |
| `src/core/blockchain.js` | MODIFY | T1 |
| `src/node/pbftNode.js` | MODIFY | T1, T4, T5 |
| `src/network/broadcast/protocols/gossip/gossipService.js` | MODIFY | T3 |
| `src/core/sortedMempool.js` | MODIFY (docs only) | T6 |
| `src/config/global.js` | MODIFY | T5 |
| `src/routes/pbft.js` | MODIFY | T5 |
| `test/core/blockchain.balance.test.js` | MODIFY | T1 |
| `test/consensus/pbftService.test.js` | MODIFY | T2 |
| `test/service/gossipService.test.js` | MODIFY | T3 |
| `test/node/pbftNode.*.test.js` | NEW | T4, T5 |
| `projectReport/api_reference.md` | MODIFY | T5 |
