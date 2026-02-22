# 📊 PROJECT STATUS – VANET Blockchain Foundation

> **Cập nhật lần cuối:** 2026-02-22  
> File này thay thế: `accountBalance.md`, `coreFunctionUsage.md`, `peerSelection.md`  
> Xem chi tiết implementation trong `checkpoint.md`

---

## 🟢 ĐÃ HOÀN THÀNH

### Core Blockchain
| Feature | Mô tả |
|---|---|
| Block + Merkle Tree | `src/core/block.js` – hash key bao gồm merkleRoot |
| PoW Mining | `src/core/blockchain.js` – difficulty từ `config/global.js` (`DEFAULT_DIFFICULTY=4`) |
| Genesis Block | `blockchainNode.js` – dùng `generateHash()` qua PoW đúng chuẩn |
| Block Validation | `validateBlock()`, `validateSingleBlock()` – unified difficulty prefix |
| Blockchain Sync | `syncWithPeerData()`, `validatePeerBlocks()` – Longest Chain Rule |
| Merkle Proof API | `GET /block/merkleRoot/:index`, `POST /block/verifyTx` |

### Balance & Wallet
| Feature | Mô tả |
|---|---|
| ✅ **Balance từ Blockchain** | `blockchain.calculateBalance(address)` – source of truth, không file JSON |
| ✅ **TX History** | `blockchain.getConfirmedTransactions(address)` |
| ✅ **WalletService injection** | `WalletService(nodeId, mempool, blockchain)` – blockchain injected |
| ECDSA Wallet | `cryptoService.js` – secp256k1, sign/verify, SHA-256 |
| File-based wallet storage | `data/{nodeId}/wallets/*.json` – chỉ lưu keys, không lưu balance |

### Network
| Feature | Mô tả |
|---|---|
| Gossip Protocol | `src/network/broadcast/protocols/gossip/gossipService.js` |
| ✅ **Auto-Sync on Startup** | `blockchainNode.syncOnStartup()` – parallel peer info fetch, picks longest valid chain |
| ✅ **Light Client Balance API** | `GET /blockchain/balance/:address` – trả balance + block anchor |
| ✅ **TX History API** | `GET /blockchain/transactions/:address` – confirmed TXs với blockIndex/blockHash |
| ✅ **Merkle Proof API** | `GET /blockchain/block/:index/merkle-proof/:txIndex` |
| ✅ **TX Verify API** | `POST /blockchain/verify-transaction` – Merkle proof verification |
| ✅ **Block Validate API** | `GET /blockchain/block/:index/validate` |
| ✅ **Manual Sync API** | `POST /blockchain/sync` – đồng bộ từ peer data gửi vào |

### Architecture
| Feature | Mô tả |
|---|---|
| Route Separation | `routes/blockchain.js`, `routes/mempool.js`, `routes/health.js`, `routes/nodes.js` (các route tách khỏi Node) |
| Config Centralized | `src/config/global.js` – difficulty, port, genesis hash |
| 3 Node Types | Full node, Light node, Mining node |

---

## 🟡 CẦN TIẾP TỤC IMPLEMENTATION

### 1. Anonymous Transactions ⚡ **[THESIS CORE – PRIORITY 1]**

**Hiện trạng:** Chưa implement. ECDSA với địa chỉ cố định – **không anonymous**.

**Hướng implement khuyến nghị (theo thứ tự khả thi):**

| Approach | Độ phức tạp | Mức độ ẩn danh | Đánh giá |
|---|---|---|---|
| **Stealth Address** | Thấp | Trung bình | ⭐ **Khuyến nghị bắt đầu** – one-time address cho mỗi TX |
| Ring Signature | Cao | Cao | Phức tạp, cần thư viện crypto ngoài |
| CoinJoin/Mixing | Trung bình | Trung bình | Cần multi-party coordination |
| ZKP (Zcash-style) | Rất cao | Rất cao | Không khả thi với timeline luận văn |

**Stealth Address – Implementation khả thi:**
```javascript
// Người nhận publish scan key (public) + spend key (public)
// Người gửi tạo one-time address từ scan key
// Chỉ người nhận có thể phát hiện TX của mình bằng scan key (private)
class StealthAddress {
  static generate(recipientScanPubKey) {
    const r = crypto.randomBytes(32); // ephemeral key
    const R = ec.keyFromPrivate(r).getPublic(); // publish trong TX
    const sharedSecret = recipientScanPubKey.mul(r); // ECDH
    const stealthAddr = crypto.hash(sharedSecret) + spendPubKey;
    return { stealthAddr, R }; // R đính kèm vào TX
  }
}
```

---

### 2. BFT Consensus ⚡ **[THESIS CORE – PRIORITY 2]**

**Hiện trạng:** Chỉ dùng Longest Chain Rule. Không Byzantine Fault Tolerant.

**Hướng implement khuyến nghị:**

| Approach | Độ phức tạp | Fault Tolerance | Đánh giá |
|---|---|---|---|
| **PBFT (Practical BFT)** | Trung bình | f < n/3 nodes lỗi | ⭐ **Khuyến nghị** – phù hợp VANET nhỏ |
| Tendermint | Cao | f < n/3 | Tốt nhưng cần nhiều thời gian |
| PoA (Proof of Authority) | Thấp | Tùy cấu hình | Đơn giản nhưng không fully BFT |

**PBFT Flow:**
```
1. Client → Pre-prepare → Primary Node
2. Primary → Prepare → All Replicas  
3. Replicas → Prepare → All Replicas (2f+1 votes)
4. Replicas → Commit → All Replicas (2f+1 votes)
5. Commit → Execute TX
```

---

### 3. Smart Peer Selection **[PRIORITY 3]**

**Hiện trạng:** `addPeer()` chỉ check `maxPeers`, không có strategy.

**Hướng implement (đã design trong `peerSelection.md`):**  
→ **Khuyến nghị:** Node Type-Based + Load-Aware (bỏ Geo vì cần GPS hardware)

```javascript
class PeerSelector {
  selectPeers(availablePeers, nodeType, maxPeers) {
    return availablePeers
      .filter(p => !this.isOverloaded(p))     // load filter
      .filter(p => this.isCompatible(p, nodeType)) // type filter
      .sort((a, b) => b.score - a.score)     // score-based
      .slice(0, maxPeers);
  }
}
```

---

### 4. Auto Blockchain Sync on Startup **[PRIORITY 4]**

**Hiện trạng:** Node mới join không tự sync với peers có blockchain dài hơn.

**Fix đơn giản:**
```javascript
// Thêm vào blockchainNode.js – sau khi start GossipService
async syncOnStartup() {
  for (const peer of this.gossipService.getPeers()) {
    const res = await fetch(`${peer.url}/blockchain/info`);
    const info = await res.json();
    if (info.blockchain.totalBlocks > this.blockchain.blocks.length) {
      await this.handleBlockchainSyncRequest({ peer, blockchainInfo: info.blockchain });
    }
  }
}
```

---

### 5. Merkle Proof cho Balance (Light Client) **[PRIORITY 5]**

**Hiện trạng:** Merkle Proof đã implement cho TX verification nhưng **chưa có balance proof API** cho Light Client.

**Các API còn thiếu:**
```
GET /blockchain/balance/:address       → tính từ blockchain.calculateBalance()
GET /blockchain/transactions/:address  → blockchain.getConfirmedTransactions()
GET /block/:index/merkle-proof/:txIndex → block.getMerkleProof(txIndex)
POST /block/verify-transaction         → verifyMerkleProof()
POST /sync                             → blockchain.syncWithPeerData()
```

> [!NOTE]
> `calculateBalance()` và `getConfirmedTransactions()` đã có, chỉ cần expose qua route.

---

## 🔴 KHÔNG CÒN RELEVANT (Đã fix/outdated)

| Item | Lý do |
|---|---|
| ~~Balance hardcode = 100~~ | ✅ Fixed – balance từ blockchain |
| ~~PoW difficulty mismatch~~ | ✅ Fixed – unified `DIFFICULTY_PREFIX` |
| ~~Genesis hash bypass PoW~~ | ✅ Fixed – dùng `generateHash()` |
| ~~logInfo not defined in app.js~~ | ✅ Fixed |
| ~~Inline routes trong BlockchainNode~~ | ✅ Refactored |
| ~~nodes.js legacy pattern~~ | ✅ Rewritten |
| ~~WalletService hardcoded GossipService~~ | ✅ Removed |

---

## 📐 ARCHITECTURE DECISIONS (Final)

| Decision | Quyết định | Lý do |
|---|---|---|
| Balance source of truth | `blockchain.calculateBalance()` | Đúng theo blockchain design |
| Account model | Account-based (Ethereum style) | Đơn giản hơn UTXO, phù hợp scope |
| Consensus | PoW + Longest Chain (hiện tại) → PBFT (mục tiêu) | Thesis yêu cầu BFT |
| Peer Discovery | Manual + Gossip announcement | DNS/DHT quá phức tạp cho scope |
| Storage | JSON file-based | Đủ cho prototype, dễ debug |
| Mining Difficulty | `config/global.js` → `DEFAULT_DIFFICULTY=4` | Single source of truth |
