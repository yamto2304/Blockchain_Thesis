# 📊 VANET Blockchain Foundation – Project Design Report

> **Ngày:** 2026-02-27  
> **Phiên bản:** 2.3.0 (Hash Recomputation Fix)


## CHANGELOG

| Phiên bản | Ngày | Thay đổi chính |
|---|---|---|
| v2.3.0 | 2026-02-27 | Hash recomputation fix: `src/utils/blockHash.js` [NEW shared utility]; `validatePeerBlocksPBFT()` recompute + compare block.hash trước verify commitProofs; 2 tests mới T5/T6 (131 tests tổng) |
| v2.2.0 | 2026-02-27 | TX hash-then-sign standard: hashTransaction bỏ signature, signTransaction ký trên tx.hash, verifyTransaction verify trên tx.hash; thêm 8 tests mới (129 tests tổng) |
| v2.1.1 | 2026-02-27 | commitProofs {nodeId,signature} + ECDSA verify khi sync; messageBuffer future-view (T2); messageHistory TTL cleanup (T3); auto re-proposal sau view change (T4); startAutoProposal loop + API /pbft/auto-propose (T5); SortedMempool JSDoc (T6); 121 tests |
| v2.1.0 | 2026-02-23 | GET /metrics; TX timestamps (submittedAt/committedAt); PBFT_MESSAGE vào MESSAGE_TYPES; PBFT timeout config vào global.js; 4 tests validatePeerBlocksPBFT |
| v2.0.0 | 2026-02-22 | PBFT Consensus (3-phase + view change + gossip listener + PBFT sync validation); Stealth Address (ECDH OTA); 21+14 tests |
| v1.0.0 | 2026-02-21 | Core blockchain: balance từ blockchain, auto-sync on startup, light client APIs, Merkle proof |



---

## 1. Tính Năng Đã Triển Khai

### 1.1 Blockchain Core ✅

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| Block Structure + Hash | ✅ | SHA-256, bao gồm merkleRoot |
| Proof-of-Work Mining | ✅ | Difficulty = 4 (configurable) – dùng cho genesis block |
| Genesis Block | ✅ | PoW hash hợp lệ, timestamp cố định cho consistency |
| Merkle Tree | ✅ | Proof generation + verification |
| **Balance từ Blockchain** | ✅ | [calculateBalance()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js) – source of truth |
| **TX History** | ✅ | [getConfirmedTransactions()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js) |
| **Auto Sync on Startup** | ✅ | Parallel peer check, picks longest valid chain |
| **TX Metrics (submittedAt/committedAt)** | ✅ | `transaction.js` – đo latency e2e |

### 1.2 Wallet & Cryptography ✅

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| ECDSA Key Generation | ✅ | secp256k1 curve (cùng Bitcoin) |
| Address Generation | ✅ | SHA-256(publicKey) |
| Transaction Signing | ✅ | Sign/Verify với ECDSA |
| **TX Hash-Then-Sign** | ✅ | `tx.hash = SHA-256(content)` trước, `signature = ECDSA_sign(tx.hash)` sau – chuẩn Bitcoin/Ethereum (v2.2) |
| Wallet Storage | ✅ | Per-node JSON files (chỉ lưu keys, không lưu balance) |
| Balance Calculation | ✅ | Inject `blockchain` vào WalletService (DI) |
| Multi-wallet support | ✅ | Login/logout per wallet |

### 1.3 Network & P2P ✅

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| Gossip Protocol | ✅ | Broadcast block/TX đến tất cả peers |
| Message Deduplication | ✅ | TTL-based (`messageHistory` Map) – tránh storm |
| **messageHistory TTL Cleanup** | ✅ | Cleanup timer xóa entries hết hạn, tránh memory leak (T3) |
| **PBFT_MESSAGE Dedup** | ✅ | `PBFT_MESSAGE` đăng ký trong `MESSAGE_TYPES` |
| Heartbeat / Health Check | ✅ | Phát hiện peer offline |
| Peer Registration | ✅ | Duplicate detection |
| Retry Mechanism | ✅ | Tự động retry khi peer fail |

### 1.4 BFT Consensus (PBFT) ✅ — Thesis Core

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| PBFTService (3-phase) | ✅ | PRE-PREPARE → PREPARE → COMMIT |
| View Change | ✅ | Timeout detection + round-robin primary election |
| Dual-mode block validation | ✅ | `validateSingleBlock(mode='pbft'/'pow')` |
| **Genesis Block exception** | ✅ | Block index=0 bypass commitProofs check |
| PBFTNode (extends BlockchainNode) | ✅ | DI pattern, override syncOnStartup + gossipListeners |
| **PBFT Gossip Listener** | ✅ | PBFTNode nhận `PBFT_MESSAGE` gossip – vòng consensus khép kín |
| **PBFT Sync Validation** | ✅ | `validatePeerBlocksPBFT()` – verify commitProofs khi sync |
| **commitProofs ECDSA** | ✅ | `{nodeId, signature}` + ECDSA verify khi sync (T1, v2.1.1) |
| **PBFT Message Buffer** | ✅ | Future-view messages buffer, flush sau view change (T2, v2.1.1) |
| **Auto Re-proposal** | ✅ | Primary mới tự propose sau view change nếu mempool có TX (T4, v2.1.1) |
| **Auto-proposal Loop** | ✅ | `startAutoProposal(intervalMs, txThreshold)` + API (T5, v2.1.1) |
| **PBFT View Timeout Config** | ✅ | `global.js PBFT.VIEW_TIMEOUT_MS` – benchmark (2s) vs VANET (10s+) |
| **Hash Recomputation** | ✅ | `computeBlockHash()` shared utility; `validatePeerBlocksPBFT()` recompute trước verify (v2.3) |
| Unit Tests | ✅ | **21 tests PBFT** + **6 tests validatePeerBlocksPBFT** (T1–T6) |

**PBFT Message Flow (P2P đa-node):**
```
Primary.proposeBlock()
  → PBFTService.propose()  →  broadcast qua GossipService (PBFT_MESSAGE)
  → Tất cả peers nhận qua Gossip
  → PBFTNode.setupGossipListeners() → map type → PBFTService.onPre/Prepare/Commit()
  → Sau 2f+1 COMMIT votes → block được commit vào chain
```

### 1.5 Anonymous Transactions (Stealth Address) ✅ — Thesis Core

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| StealthService | ✅ | generateOTA, scanTransactions, derivePrivKey |
| Stealth Wallet | ✅ | scan + spend key pairs |
| Blockchain Scan | ✅ | Alice tìm TX của mình bằng scan private key |
| Anonymous TX Routes | ✅ | POST /wallet/send-anonymous, /scan-stealth, /create-stealth-wallet |
| Unit Tests | ✅ | **14 tests** – ECDH symmetry, positive/negative scan, OTA spend |

### 1.6 Benchmark Infrastructure ✅

> [!NOTE]
> Thiết kế để phục vụ Empirical Evaluation của luận văn. Benchmark script lấy dữ liệu từ các endpoint này.

| Feature | File | Mô tả |
|---|---|---|
| **TX Timestamps** | `transaction.js` | `submittedAt` + `committedAt` → latency = diff |
| **committedAt setter** | `pbftNode.js._handlePBFTCommit()` | Set `tx.committedAt = block.timestamp` khi commit |
| **GET /metrics** | `routes/health.js` | TPS (10s window) + avg latency + mempool size |
| **GET /pbft/status** | `routes/pbft.js` | view, sequence, primary, prepareVotes, commitVotes |
| **Config PBFT/METRICS** | `config/global.js` | `PBFT.VIEW_TIMEOUT_MS`, `METRICS.TPS_WINDOW_MS` |

**Latency measurement flow:**
```
createTransaction() → tx.submittedAt = Date.now()   [in mempool]
  ↓ PBFTService commit round (PRE-PREPARE → PREPARE → COMMIT)
  ↓ _handlePBFTCommit() → tx.committedAt = block.timestamp
  ↓ GET /metrics → latency.avgMs = mean(committedAt - submittedAt)
```

**Cấu hình Benchmark vs VANET:**

| Tham số | Benchmark (localhost) | VANET thực tế | Config key |
|---|---|---|---|
| View Change timeout | 2000 ms | 10000–30000 ms | `PBFT.VIEW_TIMEOUT_MS` |
| TPS rolling window | 10000 ms | 30000–60000 ms | `METRICS.TPS_WINDOW_MS` |
| Network latency ước tính | < 1 ms | 50–500 ms | — |
| Nodes | 4 (f=1) | 4–10 (f=1–3) | `PBFT.TOTAL_NODES` |

---

## 2. Chất Lượng & Test Coverage

| Metric | Giá trị |
|---|---|
| **Test Suites** | **12** |
| **Total Tests** | **131** |
| **Pass Rate** | **100%** |
| **Test Framework** | Jest 29 + Supertest |
| **Console in Tests** | Suppressed (jest.setup.js) |

| Module | File | Tests |
|---|---|---|
| Merkle Tree | [block.merkleRoot.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/core/block.merkleRoot.test.js) | 5 |
| Balance Calculation | [blockchain.balance.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/core/blockchain.balance.test.js) | 13 |
| **PBFT Consensus** | [pbftService.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/consensus/pbftService.test.js) | **21** |
| **PBFT Sync Validation** | [blockchain.pbftSync.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/core/blockchain.pbftSync.test.js) | **6 (T1–T6)** |
| Gossip Service | [gossipService.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/service/gossipService.test.js) | ~30 |
| Blockchain Routes | [blockchain.routes.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/routes/blockchain.routes.test.js) | 15 |
| Resolve (Sync) | [resolve.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/node/resolve.test.js) | 4 |
| Startup Sync | [syncOnStartup.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/node/syncOnStartup.test.js) | 6 |
| Light Node | [block.lightNode.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/node/block.lightNode.test.js) | ~5 |
| **Stealth Address** | [stealthService.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/service/stealthService.test.js) | **14** |
| **CryptoService (v2.2)** | [cryptoService.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/service/cryptoService.test.js) | **8** |
| **Tổng** | | **131 – 100% PASS (12 suites)** |

---

## 3. Roadmap

### 3.1 Đã hoàn thành

| Tính năng | Mức độ | Trạng thái |
|---|---|---|
| **Anonymous Transactions** | 🔴 Thesis Core | ✅ Done – Stealth Address ECDH, 14 tests |
| **BFT Consensus** | 🔴 Thesis Core | ✅ Done – PBFT 3-phase + View Change, 21 tests |

### 3.2 Bước tiếp theo (Evaluation Phase)

| Task | Mức độ | Mô tả |
|---|---|---|
| Benchmark Script | 🔴 Thesis | Đo TPS, latency theo thesis_plan_BFT_Anonymous.md §3 |
| Stealth TX Overhead | 🔴 Thesis | So sánh latency stealth vs thường |
| Multi-node PBFT Demo | 🟡 | Chạy 4 nodes, demo fault tolerance |
| Smart Peer Selection | 🟡 | Node Type-Based + Load-Aware |
| Hardcoded localhost | 🟢 | URL peers cố định, khó deploy đa máy |
| File-based storage | 🟢 | JSON files – đủ cho prototype |

---

## 5. Known Limitations (Prototype Scope)

> [!NOTE]
> L1–L5 đã được fix trong **v2.1.1**. Chỉ còn L6 (fee priority) là intentional simplification phù hợp với prototype. Cần ghi rõ trong luận văn.

| # | Vấn đề | Ảnh hưởng | Trạng thái |
|---|---|---|---|
| ~~L1~~ | ~~`commitProofs` chỉ lưu nodeId, không verify ECDSA~~ | ~~Security~~ | ✅ **Fixed v2.1.1** |
| ~~L2~~ | ~~PBFT message stale view bị reject hàn~~ | ~~Liveness~~ | ✅ **Fixed v2.1.1** (messageBuffer) |
| ~~L3~~ | ~~`messageHistory` không có TTL cleanup~~ | ~~Memory leak~~ | ✅ **Fixed v2.1.1** (cleanup timer) |
| ~~L4~~ | ~~Sau View Change không auto re-propose~~ | ~~Liveness~~ | ✅ **Fixed v2.1.1** (onViewChanged) |
| ~~L5~~ | ~~`proposeBlock()` chỉ manual~~ | ~~TPS~~ | ✅ **Fixed v2.1.1** (startAutoProposal) |
| **L6** | `SortedMempool`: FIFO by timestamp, không có fee priority | Không có incentive | OK cho prototype |

---

## 4. Đánh Giá Tổng Thể

| Tiêu chí | Điểm | Nhận xét |
|---|---|---|
| **Correctness** (đúng đắn) | 9/10 | PBFT 3-phase đúng theo Castro & Liskov (1999); Genesis exception đúng |
| **Security** (bảo mật) | **8.5/10** | commitProofs ECDSA verify (v2.1.1); TX hash-then-sign đúng chuẩn (v2.2); **block hash recompute trước verify (v2.3)**; Stealth unlinkability ✅ |
| **Layered Architecture** | 8/10 | Tách layer rõ ràng (L0–L4), DI xuyên suốt |
| **Single Responsibility** | 8/10 | PBFTService, StealthService tách hoàn toàn khỏi BlockchainNode |
| **Testability** | 9/10 | **131 tests (12 suites)**, mock DI, unit-level isolation |
| **Extensibility** | 8/10 | PBFTNode extends BlockchainNode; override pattern rõ ràng |
| **VANET Suitability** | 8/10 | PBFT cho block finality nhanh (không fork); Stealth cho privacy |
| **⭐ Tổng thể** | **8.5/10** | Sẵn sàng cho Empirical Evaluation |

> **Kết luận:** Project đã implement đầy đủ hai tính năng thesis cốt lõi (**PBFT Consensus** và **Stealth Address**). **131 tests pass 100%** trên **12 suites**. Bước tiếp theo: viết benchmark script và chạy evaluation theo `thesis_plan_BFT_Anonymous.md §3`.

---

## Tài Liệu Liên Quan

| File | Nội dung |
|---|---|
| [architecture.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/projectReport/architecture.md) | Kiến trúc, node types, cấu trúc thư mục, design decisions |
| [api_reference.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/projectReport/api_reference.md) | Tài liệu API đầy đủ, 39 endpoints (bao gồm /pbft/auto-propose) |
| [technicalPointImportant.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/requirement/technicalPointImportant.md) | Lỗ hổng & biện pháp khắc phục (bao gồm v2.1 + v2.2 improvements) |
| [STATUS.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/requirement/STATUS.md) | Done/pending tracker |

