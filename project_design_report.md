# 📊 VANET Blockchain Foundation – Báo Cáo Thiết Kế

> **Người chuẩn bị:** Development Team  
> **Ngày:** 2026-02-22  
> **Phiên bản:** 1.1.0 (Post-Refactor)

---

## 1. Tổng Quan Dự Án

**VANET Blockchain Foundation** là một nền tảng blockchain P2P (peer-to-peer) được thiết kế để hoạt động trong môi trường **VANET (Vehicular Ad-hoc Network)** – mạng lưới giao tiếp giữa các phương tiện giao thông thông minh. Dự án phục vụ mục tiêu nghiên cứu luận văn thạc sĩ, hướng đến **giao dịch ẩn danh** và **đồng thuận chịu lỗi Byzantine (BFT Consensus)** trong môi trường xe tự hành.

| Thuộc tính | Giá trị |
|---|---|
| **Ngôn ngữ** | Node.js (CommonJS) |
| **Framework** | Express.js 5.x |
| **Mật mã** | ECDSA secp256k1, SHA-256 |
| **Storage** | JSON file-based (prototype) |
| **Testing** | Jest 29 + Supertest |
| **Test Coverage** | 78 tests, 8 suites – 100% pass |

---

## 2. Kiến Trúc Hệ Thống

### 2.1 Layered Architecture

```
┌─────────────────────────────────────────────┐
│              Layer 3 – API Layer             │
│  Express Routes: /blockchain /wallet /gossip │
│     /nodes /mempool /health /sync             │
└───────────────────┬─────────────────────────┘
                    │ depends on
┌───────────────────▼─────────────────────────┐
│         Layer 2 – Service Layer             │
│    WalletService      CryptoService          │
│  (key mgmt, signing)  (ECDSA, SHA-256)       │
└───────────────────┬─────────────────────────┘
                    │ depends on
┌───────────────────▼─────────────────────────┐
│           Layer 1 – Core Layer              │
│  Blockchain   Block   Merkle   SortedMempool │
│  calculateBalance()  getConfirmedTXs()       │
└───────────────────┬─────────────────────────┘
                    │ depends on
┌───────────────────▼─────────────────────────┐
│          Layer 0 – Network Layer            │
│   GossipService  (P2P broadcast, heartbeat)  │
│   syncOnStartup()  validatePeerBlocks()       │
└─────────────────────────────────────────────┘
```

### 2.2 Node Types

| Loại Node | File | Mô tả |
|---|---|---|
| **Full Node** | [src/node/blockchainNode.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/blockchainNode.js) | Lưu đầy đủ blockchain, mining, P2P, API |
| **Light Node** | [src/node/lightNode.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/lightNode.js) | Chỉ lưu block headers, truy vấn qua API |
| **Mining Node** | [src/node/miningNode.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/miningNode.js) | Chuyên mine block, port mặc định 1000 |

### 2.3 Route Organization

```
src/routes/
├── blockchain.js   ← GET /blockchain, /info, /balance/:addr, /transactions/:addr
│                      /block/:i/merkle-proof/:j, /block/:i/validate
│                      POST /verify-transaction, /sync
├── wallet.js       ← POST /create, /send; GET /balance, /list, /login
├── gossip.js       ← GET/POST /peers, /status, /broadcast, /blocks, /transactions
├── mempool.js      ← GET /mempool
├── health.js       ← GET /health, /database/info; POST /transaction/broadcast
└── nodes.js        ← GET /nodes; POST /nodes/register
```

---

## 3. Các Tính Năng Chính

### 3.1 Blockchain Core ✅

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| Block Structure + Hash | ✅ | SHA-256, bao gồm merkleRoot |
| Proof-of-Work Mining | ✅ | Difficulty = 4 (configurable) |
| Genesis Block | ✅ | PoW hash hợp lệ, timestamp cố định cho consistency |
| Block Validation | ✅ | Check hash, previousHash, difficulty prefix |
| Merkle Tree | ✅ | Proof generation + verification |
| **Balance từ Blockchain** | ✅ *(mới)* | [calculateBalance()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js#332-349) – source of truth |
| **TX History** | ✅ *(mới)* | [getConfirmedTransactions()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js#350-367) |
| Blockchain Sync (manual) | ✅ | Longest Chain Rule |
| **Auto Sync on Startup** | ✅ *(mới)* | Parallel peer check, picks longest valid chain |

### 3.2 Wallet & Cryptography ✅

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| ECDSA Key Generation | ✅ | secp256k1 curve (cùng Bitcoin) |
| Address Generation | ✅ | SHA-256(publicKey) |
| Transaction Signing | ✅ | Sign/Verify với ECDSA |
| Wallet Storage | ✅ | Per-node JSON files (chỉ lưu keys, không lưu balance) |
| Balance Calculation | ✅ | Inject `blockchain` vào WalletService |
| Multi-wallet support | ✅ | Login/logout per wallet |

### 3.3 Network & P2P ✅

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| Gossip Protocol | ✅ | Broadcast block/TX đến tất cả peers |
| Message Deduplication | ✅ | TTL-based, tránh storm |
| Heartbeat / Health Check | ✅ | Phát hiện peer offline |
| Peer Registration | ✅ | Duplicate detection |
| Retry Mechanism | ✅ | Tự động retry khi peer fail |

### 3.4 Light Client APIs ✅ *(mới)*

| Endpoint | Chức năng |
|---|---|
| `GET /blockchain/balance/:address` | Balance không cần download full chain |
| `GET /blockchain/transactions/:address` | TX history với block anchor |
| `GET /blockchain/block/:i/merkle-proof/:j` | Merkle proof xác minh TX |
| `POST /blockchain/verify-transaction` | Verify TX bằng proof |
| `GET /blockchain/block/:i/validate` | Kiểm tra block hợp lệ |
| `POST /blockchain/sync` | Đồng bộ thủ công từ peer data |

---

## 4. Quyết Định Thiết Kế Chính

### 4.1 Balance = Blockchain, không phải File

> **Quyết định:** Balance được tính từ `blockchain.calculateBalance(address)`, không lưu trong JSON.

**Lý do:** Đây là nguyên tắc cơ bản của blockchain – ledger là source of truth. Cách cũ (lưu `balance: 100` trong file) vi phạm nguyên tắc này và dễ gây mất đồng bộ.

### 4.2 Dependency Injection thay vì Global Coupling

```javascript
// WalletService nhận blockchain qua constructor, không dùng global
new WalletService(nodeId, mempool, blockchain)
```

**Lý do:** Dễ test (mock blockchain), dễ swap implementation, tránh circular dependency.

### 4.3 Route Separation – Domain per File

> **Quyết định:** Tách `BlockchainNode.setupApiRoutes()` từ 148 dòng inline về 6 domain route files.

**Lý do:** Single Responsibility Principle. [BlockchainNode](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/blockchainNode.js#20-483) trước đây là God Object 534 dòng, sau refactor còn 416 dòng với trách nhiệm rõ ràng hơn.

### 4.4 PoW Difficulty từ Config (không hardcode)

```javascript
// src/config/global.js
MINING: { DEFAULT_DIFFICULTY: 4 }
```

**Lý do:** Một nguồn sự thật duy nhất. Trước đây có 3 nơi khác nhau dùng các giá trị 3 và 4 gây inconsistency.

### 4.5 Gossip trước, API sau

> **Quyết định:** GossipService không gọi WalletService trực tiếp. [BlockchainNode](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/blockchainNode.js#20-483) là mediator.

**Lý do:** Tránh circular dependency (GossipService → WalletService → GossipService).

---

## 5. Cấu Trúc Thư Mục

```
Foundation/
├── app.js                    ← Entry point
├── src/
│   ├── config/global.js      ← Centralized config
│   ├── core/
│   │   ├── blockchain.js     ← Blockchain class + calculateBalance()
│   │   ├── block.js          ← Block + Merkle root
│   │   ├── merkle.js         ← Proof gen & verify
│   │   ├── sortedMempool.js  ← FIFO mempool
│   │   └── blockchainStorage.js
│   ├── network/broadcast/protocols/gossip/
│   │   └── gossipService.js  ← P2P broadcast
│   ├── node/
│   │   ├── blockchainNode.js ← Full node + syncOnStartup()
│   │   ├── lightNode.js
│   │   └── miningNode.js
│   ├── routes/               ← REST API (domain-separated)
│   ├── service/
│   │   ├── walletService.js  ← Key mgmt, balance từ blockchain
│   │   └── cryptoService.js  ← ECDSA, SHA-256
│   └── utils/logger.js
├── test/
│   ├── core/                 ← blockchain.balance.test.js, merkle tests
│   ├── node/                 ← syncOnStartup.test.js, resolve.test.js
│   ├── routes/               ← blockchain.routes.test.js
│   └── service/              ← gossipService.test.js
├── requirement/
│   ├── STATUS.md             ← Single source of truth (done/pending)
│   ├── checkpoint.md         ← Implementation details
│   └── projectTarget.md      ← Function registry
└── jest.setup.js             ← Suppress console in UT
```

---

## 6. Chất Lượng & Test Coverage

| Metric | Giá trị |
|---|---|
| **Test Suites** | 8 |
| **Total Tests** | 78 |
| **Pass Rate** | 100% |
| **Test Framework** | Jest 29 + Supertest |
| **Console in Tests** | Suppressed (jest.setup.js) |

### Tests theo module

| Module | File | Tests |
|---|---|---|
| Merkle Tree | [test/core/block.merkleRoot.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/core/block.merkleRoot.test.js) | 5 |
| Balance Calculation | [test/core/blockchain.balance.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/core/blockchain.balance.test.js) | 13 |
| Gossip Service | [test/service/gossipService.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/service/gossipService.test.js) | ~30 |
| Blockchain Routes | [test/routes/blockchain.routes.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/routes/blockchain.routes.test.js) | 15 |
| Resolve (Sync) | [test/node/resolve.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/node/resolve.test.js) | 4 |
| Startup Sync | [test/node/syncOnStartup.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/node/syncOnStartup.test.js) | 6 |
| Light Node | [test/node/block.lightNode.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/node/block.lightNode.test.js) | ~5 |

---

## 7. Lỗi Đã Sửa (Post-Review)

| # | Lỗi | Mức độ | Trạng thái |
|---|---|---|---|
| 1 | PoW difficulty mismatch (3 vs 4) trong [validateSingleBlock](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js#271-331) | 🔴 Critical | ✅ Fixed |
| 2 | Genesis block hash không qua PoW | 🔴 Critical | ✅ Fixed |
| 3 | [logInfo](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/utils/logger.js#22-31) not defined trong [app.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/app.js) | 🔴 Critical | ✅ Fixed |
| 4 | Balance hardcode = 100, không sync với blockchain | 🔴 Critical | ✅ Fixed |
| 5 | Nodes route dùng legacy [BlockchainNode](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/blockchainNode.js#20-483) instantiation | 🟡 High | ✅ Fixed |
| 6 | God Object [BlockchainNode](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/blockchainNode.js#20-483) (inline routes 148 dòng) | 🟡 High | ✅ Refactored |
| 7 | [logInfo](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/utils/logger.js#22-31) dùng cho error messages trong [validateSingleBlock](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js#271-331) | 🟢 Medium | ✅ Fixed |
| 8 | Console logs xuất hiện trong UT | 🟢 Medium | ✅ Fixed |

---

## 8. Hạn Chế Hiện Tại & Roadmap

### 8.1 Còn lại cho Luận Văn (Thesis Features)

> [!IMPORTANT]
> Hai tính năng dưới đây là **yêu cầu cốt lõi của luận văn** và chưa được implement.

| Tính năng | Mức độ | Hướng implement |
|---|---|---|
| **Anonymous Transactions** | 🔴 Thesis Core | Stealth Address (ECDH-based one-time address) – khả thi nhất trong timeline |
| **BFT Consensus** | 🔴 Thesis Core | PBFT (Practical Byzantine Fault Tolerance) – phù hợp với VANET nhỏ |

### 8.2 Hạn chế kỹ thuật hiện tại

| Hạn chế | Mức độ | Mô tả |
|---|---|---|
| Smart Peer Selection | 🟡 | Hiện chỉ max-peers, chưa có VANET-aware selection |
| Hardcoded localhost | 🟢 | URL peers cố định, khó deploy đa máy |
| File-based storage | 🟢 | JSON files – đủ cho prototype, cần DB cho production |
| No load balancing | 🟢 | Single node có thể là bottleneck |

---

## 9. Đánh Giá Tổng Thể

| Tiêu chí | Điểm | Nhận xét |
|---|---|---|
| **Correctness** (đúng đắn) | 8/10 | Core logic đúng, balance fix hoàn chỉnh |
| **Layered Architecture** | 7/10 | Phân layer rõ, boundaries còn mờ ở một số điểm |
| **Single Responsibility** | 7/10 | Đã cải thiện sau refactor BlockchainNode |
| **Testability** | 8/10 | 78 tests, DI pattern, jest.setup.js |
| **Extensibility** | 6/10 | Khó thêm BFT mà không thay đổi lớn |
| **VANET Suitability** | 6/10 | Light Client API có, peer selection chưa có |
| **⭐ Tổng thể** | **7/10** | Nền tốt, sẵn sàng cho thesis features |

> **Kết luận:** Project đã có nền tảng blockchain vững chắc, đúng thiết kế, đã test kỹ. Các bug nghiêm trọng đã được giải quyết. Bước tiếp theo là implement hai tính năng thesis cốt lõi: **Anonymous Transactions** và **BFT Consensus**.
