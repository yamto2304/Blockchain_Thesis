# Implementation Plan: PBFT Consensus + Stealth Address (Thesis v2.0)

Đây là kế hoạch triển khai chi tiết để nâng cấp VANET Blockchain Foundation từ PoW sang PBFT và thêm tính năng Anonymous Transactions (Stealth Address). Toàn bộ tuân theo **Layered Architecture**, **Dependency Injection**, và **không phá vỡ logic cốt lõi** (Merkle Tree, SHA-256, CryptoService).

> [!IMPORTANT]
> **Thứ tự thực hiện:**
> 1. Giai đoạn 1 (PBFT) trước — vì Block structure thay đổi làm ảnh hưởng test
> 2. Giai đoạn 2 (Stealth Address) — có thể phát triển độc lập nhưng để sau để tránh conflict
> 3. Regression test cuối cùng đảm bảo 78 tests cũ vẫn pass

---

## Proposed Changes

### Giai đoạn 1 – PBFT Consensus

---

#### [MODIFY] [block.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/block.js)

Thêm PBFT fields vào Block header, giữ nguyên `nonce` để backward-compatible:

```diff
 constructor(previousHash = "0000000000000000", index = 0) {
   this.index = index
   this.previousHash = previousHash
   this.hash = ""
   this.nonce = 0           // giữ nguyên (backward compat)
   this.transactions = []
   this.timestamp = Date.now()
   this.merkleRoot = this.calculateMerkleRoot()
+  // PBFT fields (optional – chỉ set khi dùng PBFT consensus)
+  this.view = null
+  this.sequence = null
+  this.proposer = null
+  this.commitProofs = []
 }
```

[key](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/block.js#84-91) getter cũng cập nhật để bao gồm PBFT fields khi chúng có giá trị:

```diff
 get key() {
-  return JSON.stringify(this.transactions) + this.index + this.previousHash + this.nonce + this.timestamp + this.merkleRoot
+  const pbftSuffix = this.view !== null ? `${this.view}${this.sequence}${this.proposer}` : ''
+  return JSON.stringify(this.transactions) + this.index + this.previousHash + this.nonce + this.timestamp + this.merkleRoot + pbftSuffix
 }
```

---

#### [MODIFY] [blockchain.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain\Foundation/src/core/blockchain.js)

Cập nhật [validateSingleBlock()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js#271-331) để hỗ trợ cả hai mode:
- Mode `pow`: check `block.hash.startsWith(DIFFICULTY_PREFIX)` (hiện tại)  
- Mode `pbft`: check `block.commitProofs.length >= 2f+1` (thesis mới)

Thêm tham số `consensusMode = 'pow'` để backward-compatible. Cập nhật [getState()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js#144-159) trả về `'PBFT'`.

---

#### [NEW] [pbftService.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js)

**Đây là class cốt lõi nhất của Giai đoạn 1.** Đặt ở `src/consensus/` (layer mới giữa Service và Core).

```
Responsibilities:
- Quản lý PBFT state machine: PRE-PREPARE → PREPARE → COMMIT
- Message log: tránh xử lý duplicate messages
- Vote counting: prepared khi ≥ 2f+1 PREPARE, committed khi ≥ 2f+1 COMMIT
- Signature: mỗi PBFT message phải có ECDSA signature qua CryptoService
- View Change: timeout → VIEW-CHANGE → new primary election
```

Constructor – Dependency Injection:
```javascript
class PBFTService {
  constructor({ nodeId, cryptoService, totalNodes, viewTimeout = 5000 }) { ... }
}
```

Key methods:
| Method | Mô tả |
|--------|--------|
| `propose(block, privateKey)` | Primary tạo PRE-PREPARE message |
| `onPrePrepare(msg, pubKey)` | Backup validate và respond |
| `onPrepare(msg, pubKey)` | Tích lũy PREPARE votes |
| `onCommit(msg, pubKey)` | Tích lũy COMMIT votes → commit block |
| `isPrimary()` | `nodeId === nodes[view % n].id` |
| `startViewChange()` | Gửi VIEW-CHANGE message |
| `onViewChange(msg)` | Tích lũy VIEW-CHANGE votes |

---

#### [NEW] [pbftNode.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/pbftNode.js)

Extend [BlockchainNode](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/blockchainNode.js#20-483) – thêm `PBFTService` qua DI:

```javascript
class PBFTNode extends BlockchainNode {
  constructor(nodeId, port, initialPeers, pbftConfig) {
    super(nodeId, port, initialPeers);
    this.pbftService = new PBFTService({
      nodeId, cryptoService: this.cryptoService, ...pbftConfig
    });
  }
}
```

Ghi đè [handleNewBlock()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/blockchainNode.js#208-227) để dùng PBFT commit verification thay vì PoW hash check.

---

#### [NEW] [pbft.js (route)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/routes/pbft.js)

```
POST /pbft/propose     ← nhận PRE-PREPARE từ Primary
POST /pbft/prepare     ← nhận PREPARE từ backup
POST /pbft/commit      ← nhận COMMIT
POST /pbft/view-change ← trigger view change
```

Tất cả routes đều require valid signature trong body.

---

#### [NEW] [pbftService.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/consensus/pbftService.test.js)

≥ 15 test cases bao gồm:
- Happy path 3-phase (propose → prepare → commit)
- Fault tolerance với 4 nodes (1 node fail vẫn commit)
- View change trigger
- Duplicate message rejection
- Invalid signature rejection

---

### Giai đoạn 2 – Stealth Address

---

#### [MODIFY] [transaction.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/transaction.js)

Thêm optional fields (backward compatible):
```javascript
// Hiện tại: chỉ là module.exports = {}
// Sẽ thêm factory function:
function createTransaction({ from, to, amount, timestamp, signature,
                              ephemeralPubKey = null, isAnonymous = false }) { ... }
```

---

#### [NEW] [stealthService.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/stealthService.js)

Sử dụng **Node.js native `crypto` module** + EC point multiplication thông qua `crypto.createECDH('prime256p1')` hoặc thư viện `@noble/secp256k1`.

> [!IMPORTANT]
> **Thư viện EC point multiplication:** [CryptoService](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/cryptoService.js#3-157) hiện tại dùng `crypto.createSign/Verify` (DER format), **không expose EC point operations** cần cho ECDH.  
> Cần kiểm tra: `noble-secp256k1` hay `elliptic` đã có trong `node_modules` không.  
> Nếu không có → cần `npm install @noble/secp256k1`

Key methods:
| Method | Mô tả |
|--------|--------|
| `generateStealthWallet()` | Tạo 2 key pairs (scan + spend) |
| `generateOTA(scanPubKey, spendPubKey)` | Bob tạo one-time address |
| `scanTransactions(blockchain, scanPrivKey, spendPubKey)` | Alice scan |
| `deriveOneTimePrivKey(scanPrivKey, ephemeralPubKey, spendPrivKey)` | Alice lấy private key để spend |

ECDH flow:
```
Bob: sharedSecret = r × S  (r=ephemeral, S=scanPubKey)
     OTA = Hash(sharedSecret) × G + P
     TX = { destination: OTA, ephemeralPubKey: R }

Alice: sharedSecret' = s × R  (s=scanPrivKey, R=ephemeralPubKey)
       candidate = Hash(sharedSecret') × G + P
       if candidate === TX.destination → TX là của Alice
```

---

#### [MODIFY] [walletService.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/walletService.js)

Thêm methods:
- `createStealthWallet()` → lưu scan/spend key pairs vào wallet JSON
- `getStealthAddress(walletName)` → trả về `{scanPubKey, spendPubKey}`
- `scanForStealthTX(walletName)` → gọi `StealthService.scanTransactions()`

Inject `StealthService` vào `WalletService` qua constructor.

---

#### [MODIFY] [wallet.js (route)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/routes/wallet.js)

Thêm routes:
- `POST /wallet/send-anonymous` – tạo stealth TX
- `POST /wallet/scan-stealth` – scan blockchain tìm stealth TX

---

#### [NEW] [stealthService.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/service/stealthService.test.js)

≥ 10 test cases:
- `generateOTA()` format validation
- ECDH correctness: `r×S == s×R`
- Alice tìm thấy TX (positive scan)
- Bob không tìm thấy TX Alice (negative scan)
- Derive one-time private key & verify against OTA
- Backward compat: TX thường không bị rejected

---

## User Review Required

> [!WARNING]
> **Thư viện crypto cho EC point operations:**  
> [CryptoService](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/cryptoService.js#3-157) hiện tại dùng Node.js `crypto` native module với PEM keys, **không hỗ trợ EC point multiplication** cần cho ECDH Stealth Address.  
> Cần thêm thư viện: `@noble/secp256k1` (modern, pure JS, audit sẵn) hoặc `elliptic` (phổ biến nhưng cũ hơn).  
> Bạn có muốn dùng `@noble/secp256k1` không? Hay có ưu tiên thư viện khác?

> [!IMPORTANT]
> **PoW vs PBFT compatibility:**  
> Sau khi implement PBFT, `miningNode.js` và [generateHash()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js#120-130) vẫn được giữ nguyên nhưng chỉ dùng trong `pbftMode: false`.  
> Genesis block vẫn dùng PoW để đảm bảo tất cả tests cũ pass. `PBFTNode` mới sẽ bypass [generateHash()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js#120-130) cho non-genesis blocks.  
> **Câu hỏi:** Bạn có muốn chạy song song cả PoW và PBFT nodes hay chỉ cần PBFT?

---

## Verification Plan

### Automated Tests (Jest)

```bash
# Chạy toàn bộ test suite
npm test

# Chạy chỉ PBFT tests
npx jest test/consensus/pbftService.test.js --verbose

# Chạy chỉ Stealth tests
npx jest test/service/stealthService.test.js --verbose

# Regression check
npx jest --verbose
```

**Mục tiêu:**
- `test/consensus/pbftService.test.js`: ≥ 15 tests PASS
- `test/service/stealthService.test.js`: ≥ 10 tests PASS
- Tất cả 78 tests cũ: 100% PASS (không regression)
- **Tổng cộng sau khi xong:** ≥ 103 tests

### Cấu trúc test mới

```
test/
├── consensus/
│   └── pbftService.test.js    ← NEW (15+ tests)
├── service/
│   ├── gossipService.test.js  ← existing
│   └── stealthService.test.js ← NEW (10+ tests)
└── ... (existing tests không thay đổi)
```
