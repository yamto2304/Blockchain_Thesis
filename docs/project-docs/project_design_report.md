# 📊 VANET Blockchain Foundation – Project Design Report

> **Ngày cập nhật:** 2026-10-18
> **Phiên bản:** 3.0 (hardening đồng thuận, sync an toàn, thực thi tất định)

---

## CHANGELOG

| Phiên bản | Ngày | Thay đổi chính |
|---|---|---|
| v3.1 (đang làm) | 2026-10-18 | Sửa các mục O-01…O-15 (`technicalPointImportant.md`), trừ O-11 và O-14. Quyết định thiết kế: quorum q = ⌈(n+f+1)/2⌉ (= 2f+1 khi n = 3f+1); khối qua gossip `NEW_BLOCK` không được nối trực tiếp, chỉ kích hoạt sync có kiểm chứng; bắt kịp view khi thấy ≥ f+1 validator ở view cao hơn (Castro & Liskov §4.5.2); khóa node lưu bền ở `data/<id>/node-key.json`; mốc watchdog đặt khi bật watchdog; giao dịch pin được gossip và nhận `amount = 0`. 2026-10-21 (O-18): thêm NEW-VIEW theo Castro & Liskov 1999 §4.4 — VIEW-CHANGE mang checkpoint (khối cuối đã commit + `commitProofs`) và prepared cert; primary mới gửi NEW-VIEW {V, O}; backup chỉ vào view khi tự kiểm V và tính lại O khớp (§4.5.1); khoá A2 giữ làm lớp bảo vệ thứ hai; bắt kịp view chuyển sang lấy NEW-VIEW từ peer. Đánh đổi: backup vào view chậm hơn một bước truyền tin, NEW-VIEW mang tối đa vài khối. 2026-10-21 (O-22): view, khoá, phiếu cuối đã ký và NEW-VIEW được ghi atomic xuống `data/<id>/consensus-state.json` **trước** khi gửi phiếu; node khởi động lại nạp lại, không ký phiếu mâu thuẫn; file hỏng thì node dừng thay vì chạy với trạng thái trống. Lý do chọn cách này (thay vì kiêng bỏ phiếu sau restart): giữ được liveness khi khối đã khoá cần chính phiếu của node vừa khởi động lại. Đánh đổi: thêm 2 lần ghi đồng bộ (fsync) mỗi khối mỗi node. 2026-10-21 (O-19…O-21): mọi file JSON ghi atomic (file tạm → fsync → rename) qua `utils/helper.js`, ghi cùng file theo hàng đợi; file hỏng bị cách ly (`.corrupt-*`) và báo lỗi thay vì âm thầm thành dữ liệu rỗng. Chọn cách này (thay vì JSONL append-only hay LevelDB/SQLite) vì thay đổi nhỏ nhất, giữ định dạng JSON và không thêm dependency native; đánh đổi: vẫn ghi lại toàn bộ chuỗi mỗi khối. **2026-10-24 (T-57):** theo góp ý phản biện, dữ liệu sổ cái chuyển sang SQLite (`better-sqlite3`, `data/<id>/chain.db`, WAL + synchronous FULL): transaction thật, mỗi khối một dòng (lưu O(1)), kiểm tra toàn vẹn khi mở. Không chọn Lowdb vì nó vẫn là 1 file JSON ghi lại toàn bộ, không fsync và chỉ hỗ trợ ESM. Giữ `consensus-state.json`, khóa node và ví là file JSON atomic vì chính sách khi hỏng khác (trạng thái đồng thuận hỏng → node dừng; sổ cái hỏng → đồng bộ lại từ peer). Đánh đổi: thêm dependency native (cần build được trên `node:22-alpine`). 2026-10-22 (T-48): thêm hai quy tắc liveness của Castro & Liskov §4.5.2 — timer chờ NEW-VIEW nhân đôi sau mỗi lần hết hạn (về T gốc khi commit được khối) và node nhận ≥ f+1 VIEW-CHANGE của node khác cho view cao hơn thì tự tham gia đổi view; nhân đôi chỉ áp cho timer chờ NEW-VIEW để không đổi cách watchdog phát hiện Primary im lặng. 2026-10-24 (O-28): khối chỉ chứa giao dịch thực thi được — giao dịch lỗi bị loại ở mempool (CheckTx), khi Primary dựng khối (PrepareProposal) và sau mỗi khối (recheck), thay vì đưa vào khối kèm kết quả thất bại kiểu Ethereum; lý do: giữ bất biến "khối và chuỗi chỉ chứa giao dịch hợp lệ" vốn backup đã kiểm (EXECUTION_INVALID), không đổi định dạng contractResults / hash khối. 2026-10-24 (T-60, O-26 / O-27): hợp nhất về một cơ chế leo thang theo §4.5.2 — bỏ nhánh RE-FIRE của watchdog (tăng view đích mỗi 15 s, trần view + 8 rồi dừng hẳn); timer chờ NEW-VIEW và timer tiến triển (backup có yêu cầu chờ mà không commit được trong T; heartbeat không huỷ) nhân đôi T, không trần; gửi lại VIEW-CHANGE sau mỗi T (§6.1). Tham số do user chọn: T = viewTimeout 5000 ms, chu kỳ gửi lại = T hiện tại, không trần thời gian chờ. Đánh đổi: Primary trung thực nhưng chậm hơn T khi có giao dịch chờ sẽ bị thay (đúng ý bài báo). 2026-10-25 (D2): PoC-BFT tách khỏi luồng đồng thuận theo luận văn — không import / không inject `CooperationService` vào đồng thuận, bỏ `weightSnapshot` khỏi khối và hash (còn 8 trường), giữ mã PoC-BFT để triển khai lại; số cạnh liên tầng về 38, khớp bài báo. PoC-BFT tạm bỏ (cờ `WEIGHTED_QUORUM_ENABLED` vẫn `false`). Yêu cầu thực nghiệm: `requirement/v3.1/` |
| **v3.0** | **2026-10-18** | **Hardening (chi tiết: `requirement/v3.0/README.md`). L2: xác thực chặt (whitelist `KNOWN_VALIDATORS` + chữ ký bắt buộc), primary round-robin theo danh sách validator đã sắp, quorum mặc định 2f+1 phiếu khớp digest (quorum trọng số tùy chọn), phát hiện equivocation, evidence on-chain (jail đã gỡ 2026-10-18 để bám paper), khoá khối qua view-change (prepared cert), heartbeat + watchdog, `lastAppHash` + `evidence` vào hash khối, `block.hash` = digest PBFT. L1: sync chỉ nối thêm qua `finalizeBlock`, chống phát lại theo hash, Merkle proof lá lẻ. L3: overlay trong khối, bắt buộc `tx.timestamp`. API: `/pbft/status` đổi định dạng, `POST/GET /transactions`, `/database/appHash/:index`. Test: 82 unit test (`node:test`, `test/unit/`). Thực nghiệm cụm 4 node chạy bằng Docker chuyển vào `test/docker-cluster/`.** |
| **v2.3.1** | **2026-04-06** | **Application-level Smart Contract: BatteryNFTContract (6 handlers pure fn), ContractRegistry, SmartContractEngine, batterySchema.js (Zod); contractResults VÀO block hash (independent verification); BatteryStateStore +applyStateChange(); Battery REST API 8 endpoints; +21 tests = 193 total** |
| **v2.3.0** | **2026-03-30** | **PoC-BFT: Fix A (weightSnapshot in hash), Fix B (CS cap 0.3), Fix C (cycleCount monotonic invariant), Fix D (BatteryStateStore O(1)); BatteryNFT, CooperationService, StationNode, Battery REST API (7 endpoints); +41 tests = 172 total (16 suites)** |
| v2.3.0-pre | 2026-02-27 | Hash recomputation fix: `src/utils/blockHash.js` [NEW shared utility]; `validatePeerBlocksPBFT()` recompute + compare block.hash trước verify commitProofs; 2 tests mới T5/T6 (131 tests tổng, 12 suites) |
| v2.2.0 | 2026-02-27 | TX hash-then-sign standard: hashTransaction bỏ signature, signTransaction ký trên tx.hash, verifyTransaction verify trên tx.hash; thêm 8 tests mới (129 tests tổng) |
| v2.1.1 | 2026-02-27 | commitProofs {nodeId,signature} + ECDSA verify khi sync; messageBuffer future-view (T2); messageHistory TTL cleanup (T3); auto re-proposal sau view change (T4); startAutoProposal loop + API /pbft/auto-propose (T5); 121 tests |
| v2.1.0 | 2026-02-23 | GET /metrics; TX timestamps (submittedAt/committedAt); PBFT_MESSAGE vào MESSAGE_TYPES; PBFT timeout config vào global.js; 4 tests validatePeerBlocksPBFT |
| v2.0.0 | 2026-02-22 | PBFT Consensus (3-phase + view change + gossip listener + PBFT sync validation); Stealth Address (ECDH OTA); 21+14 tests |
| v1.0.0 | 2026-02-21 | Core blockchain: balance từ blockchain, auto-sync on startup, light client APIs, Merkle proof |

---

## 1. Tính Năng Đã Triển Khai

### 1.1 Blockchain Core ✅

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| Block Structure + Hash | ✅ | SHA-256, bao gồm merkleRoot |
| Proof-of-Work Mining | ✅ | Difficulty = 4 – dùng cho genesis block only |
| Genesis Block | ✅ | PoW hash hợp lệ, timestamp cố định cho consistency |
| Merkle Tree | ✅ | Proof generation + verification |
| **Balance từ Blockchain** | ✅ | `calculateBalance()` – source of truth |
| **TX History** | ✅ | `getConfirmedTransactions()` |
| **Auto Sync on Startup** | ✅ | Parallel peer check, picks longest valid chain |
| **TX Metrics (submittedAt/committedAt)** | ✅ | Đo latency end-to-end |

### 1.2 Wallet & Cryptography ✅

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| ECDSA Key Generation | ✅ | secp256k1 curve |
| Address Generation | ✅ | SHA-256(publicKey) |
| **TX Hash-Then-Sign** | ✅ | `tx.hash = SHA-256(content)`, `signature = ECDSA_sign(tx.hash)` – chuẩn Bitcoin (v2.2) |
| Wallet Storage | ✅ | Per-node JSON files (chỉ lưu keys, không lưu balance) |
| Multi-wallet support | ✅ | Login/logout per wallet |

### 1.3 Network & P2P ✅

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| Gossip Protocol | ✅ | Broadcast block/TX đến tất cả peers |
| Message Deduplication | ✅ | TTL-based `messageHistory` Map |
| **messageHistory TTL Cleanup** | ✅ | Cleanup timer 60s tránh memory leak (T3) |
| **PBFT_MESSAGE Dedup** | ✅ | `PBFT_MESSAGE` đăng ký trong `MESSAGE_TYPES` |
| Heartbeat / Health Check | ✅ | Phát hiện peer offline |
| Retry Mechanism | ✅ | 3 attempts, 1s delay |

### 1.4 BFT Consensus (PBFT) ✅ — Thesis Core

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| PBFTService (3-phase) | ✅ | PRE-PREPARE → PREPARE → COMMIT |
| View Change | ✅ | Timeout detection + round-robin primary election |
| Dual-mode block validation | ✅ | `validateSingleBlock(mode='pbft'/'pow')` |
| **Genesis Block exception** | ✅ | Block index=0 bypass commitProofs check |
| PBFTNode (extends BlockchainNode) | ✅ | DI pattern, override syncOnStartup + gossipListeners |
| **PBFT Gossip Listener** | ✅ | PBFTNode nhận `PBFT_MESSAGE` gossip |
| **PBFT Sync Validation** | ✅ | `validatePeerBlocksPBFT()` – verify commitProofs khi sync |
| **commitProofs ECDSA** | ✅ | `{nodeId, signature}` + verify khi sync (T1, v2.1.1) |
| **PBFT Message Buffer** | ✅ | Future-view messages buffer (T2, v2.1.1) |
| **Auto Re-proposal** | ✅ | Primary mới tự propose sau view change (T4, v2.1.1) |
| **Auto-proposal Loop** | ✅ | `startAutoProposal(intervalMs, txThreshold)` + API (T5) |
| **Hash Recomputation** | ✅ | `computeBlockHash()` shared utility – recompute trước verify (v2.3-pre) |
| Unit Tests | ✅ | **21 tests PBFT** + **6 tests validatePeerBlocksPBFT** (T1–T6) + **9 tests weighted** |

### 1.5 Anonymous Transactions (Stealth Address) ✅ — Thesis Core

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| StealthService | ✅ | generateOTA, scanTransactions, derivePrivKey |
| Stealth Wallet | ✅ | scan + spend key pairs |
| Blockchain Scan | ✅ | Alice tìm TX bằng scan private key |
| Anonymous TX Routes | ✅ | POST /wallet/send-anonymous, /scan-stealth, /create-stealth-wallet |
| Unit Tests | ✅ | **14 tests** |

### 1.6 Benchmark Infrastructure ✅

| Feature | File | Mô tả |
|---|---|---|
| **TX Timestamps** | `transaction.js` | `submittedAt` + `committedAt` → latency = diff |
| **committedAt setter** | `pbftNode.js` | Set khi PBFT commit |
| **GET /metrics** | `routes/health.js` | TPS (10s window) + avg latency + mempool size |
| **GET /pbft/status** | `routes/pbft.js` | view, sequence, primary, votes |
| **Config PBFT/METRICS** | `config/global.js` | `PBFT.VIEW_TIMEOUT_MS`, `METRICS.TPS_WINDOW_MS` |

**Cấu hình Benchmark vs VANET:**

| Tham số | Benchmark (localhost) | VANET thực tế |
|---|---|---|
| View Change timeout | 2000 ms | 10000–30000 ms |
| TPS rolling window | 10000 ms | 30000–60000 ms |
| Network latency | < 1 ms | 50–500 ms |
| Nodes | 4 (f=1) | 4–10 (f=1–3) |

### 1.7 PoC-BFT: Proof of Contribution BFT ✅ — v2.3

> Mở rộng PBFT với weighted voting dựa trên **Contribution Score (CS)** tích lũy từ battery NFTs.

#### 4 Critical Security Fixes

| Fix | File thay đổi | Bảo vệ chống |
|---|---|---|
| **A – weightSnapshot trong block hash** | `blockHash.js`, `pbftService.js` | Primary forge weights → consensus divergence |
| **B – CS Capping (external cert = 0.3)** | `cooperationService.js` | Byzantine RSU inflate CS |
| **C – Monotonic cycleCount (peer sync)** | `blockchain.js` | Attacker giảm cycleCount qua sync |
| **D – BatteryStateStore O(1) lookup** | `batteryStateStore.js` | O(N) chain scan bottleneck |

#### New Components v2.3

| Component | File | Mô tả |
|---|---|---|
| BatteryNFT | `src/core/batteryNFT.js` | Battery digital twin + TX_TYPE enum + monotonic invariant |
| BatteryStateStore | `src/core/batteryStateStore.js` | Derived state index – O(1) `getBattery()`, `getBatteriesByOwner()` |
| CooperationService | `src/service/cooperationService.js` | CS computation, weighted quorum, cert export (Fixes A+B) |
| StationNode | `src/node/stationNode.js` | Battery oracle, slot management, slashing detection |
| Battery Routes | `src/routes/battery.js` | 7 endpoints: mint/deposit/measure/return/get/owner/cs |
| PBFT debug routes | `src/routes/pbft.js` | +`/cs-certificate`, +`/consensus-mode` |

#### Thuộc tính PoC-BFT

```
n = 4 validators, f = 1 Byzantine fault tolerated
Weighted quorum threshold = 2/3 (by CS-weighted vote, not count)
CS cap external = 0.3  →  external node ≤ 12.5% weight → cannot solo quorum
cycleCount monotonic: always non-decreasing (battery physical law)
weightSnapshot embedded in block.hash (Fix A) → tamper-proof
```

---

## 2. Chất Lượng & Test Coverage

| Metric | Giá trị |
|---|---|
| **Test Suites** | **16** |
| **Total Tests** | **172** |
| **Pass Rate** | **100%** |
| **Test Framework** | Jest 29 + Supertest |

| Module | File | Tests |
|---|---|---|
| Merkle Tree | `test/core/block.merkleRoot.test.js` | 5 |
| Balance Calculation | `test/core/blockchain.balance.test.js` | 13 |
| PBFT Sync Validation | `test/core/blockchain.pbftSync.test.js` | 6 (T1–T6) |
| **BatteryStateStore ★v2.3** | `test/core/batteryStateStore.test.js` | **7** |
| **BatteryNFT + invariant ★v2.3** | `test/core/batteryNFT.test.js` | **9** |
| **PBFT Consensus** | `test/consensus/pbftService.test.js` | **21** |
| **Weighted PBFT ★v2.3** | `test/consensus/weightedPBFT.test.js` | **9** |
| **CooperationService ★v2.3** | `test/service/cooperationService.test.js` | **16** |
| Gossip Service | `test/service/gossipService.test.js` | 27 |
| Blockchain Routes | `test/routes/blockchain.routes.test.js` | 15 |
| Resolve (chain) | `test/routes/resolve.test.js` + `test/node/resolve.test.js` | 4+4 |
| Startup Sync | `test/node/syncOnStartup.test.js` | 6 |
| Light Node | `test/node/block.lightNode.test.js` | 3 |
| Stealth Address | `test/service/stealthService.test.js` | **14** |
| CryptoService | `test/service/cryptoService.test.js` | **8** |
| **Tổng** | | **172 – 100% PASS (16 suites)** |

---

## 3. Roadmap

### 3.1 Đã hoàn thành

| Tính năng | Mức độ | Trạng thái |
|---|---|---|
| **Anonymous Transactions** | 🔴 Thesis Core | ✅ Done – Stealth Address ECDH, 14 tests |
| **BFT Consensus** | 🔴 Thesis Core | ✅ Done – PBFT 3-phase + View Change, 21 tests |
| **PoC-BFT (Weighted Consensus)** | 🔴 Thesis Extension | ✅ Done – Fix A,B,C,D + BatteryNFT + CS, 41 new tests |

### 3.2 Bước tiếp theo (Evaluation Phase)

| Task | Mức độ | Mô tả |
|---|---|---|
| Benchmark Script | 🔴 Thesis | Đo TPS, latency – PoC-BFT vs equal-weight PBFT |
| Stealth TX Overhead | 🔴 Thesis | So sánh latency stealth vs thường |
| KNOWN_VALIDATORS whitelist | 🔴 Security | Hardcode 4 node public keys trước benchmark (Lỗ hổng 13B) |
| Multi-node PoC-BFT Demo | 🟡 | 4 StationNodes thực tế, demo weighted consensus |

---

## 4. Known Limitations (Prototype Scope)

| # | Vấn đề | Ảnh hưởng | Trạng thái |
|---|---|---|---|
| ~~L1~~ | ~~`commitProofs` chỉ lưu nodeId~~ | ~~Security~~ | ✅ **Fixed v2.1.1** |
| ~~L2~~ | ~~PBFT message stale view bị reject~~ | ~~Liveness~~ | ✅ **Fixed v2.1.1** |
| ~~L3~~ | ~~`messageHistory` không có TTL cleanup~~ | ~~Memory leak~~ | ✅ **Fixed v2.1.1** |
| ~~L4~~ | ~~Sau View Change không auto re-propose~~ | ~~Liveness~~ | ✅ **Fixed v2.1.1** |
| ~~L5~~ | ~~`proposeBlock()` chỉ manual~~ | ~~TPS~~ | ✅ **Fixed v2.1.1** |
| **L6** | `SortedMempool`: FIFO, không có fee priority | Không có incentive | OK cho prototype |
| **L7** | `peerPublicKeys` open self-registration (trust-on-first-use qua `GET /pbft/publicKey`) | Security – Lỗ hổng 13B | 🟡 **Giảm nhẹ v3.0:** `KNOWN_VALIDATORS` là whitelist bắt buộc, thông điệp phải có chữ ký. Public key vẫn trao đổi lúc chạy (TOFU), chưa ghim sẵn |
| **L8** | Khóa node sinh lại mỗi lần khởi động; `commitProofs` cũ được verify bằng khóa hiện tại | Sync có thể từ chối chuỗi nếu < 2f+1 người ký còn giữ khóa cũ | ✅ **v3.1 (O-02):** khóa lưu ở `data/<id>/node-key.json` và dùng lại; còn lại: khóa riêng lưu dạng PEM rõ |
| **L9** | Chưa có checkpoint/watermark của PBFT gốc; chỉ dọn log theo cửa sổ 10 sequence | Bộ nhớ, khôi phục | ⚠️ Mở |

---

## 5. Đánh Giá Tổng Thể

| Tiêu chí | Điểm | Nhận xét |
|---|---|---|
| **Correctness** | 9/10 | PBFT đúng Castro & Liskov (1999); PoC-BFT CS weighting đúng spec |
| **Security** | **9/10** | commitProofs ECDSA; TX hash-then-sign; block hash recompute; weightSnapshot tamper-proof (Fix A); CS cap (Fix B); cycleCount monotonic (Fix C) |
| **Layered Architecture** | 8/10 | L0–L4 tách rõ, DI xuyên suốt |
| **Single Responsibility** | 8/10 | PBFTService, CooperationService, BatteryStateStore hoàn toàn tách biệt |
| **Testability** | 9/10 | **172 tests (16 suites)**, mock DI, unit-level isolation |
| **Extensibility** | 8/10 | StationNode extends PBFTNode extends BlockchainNode |
| **VANET Suitability** | 9/10 | PBFT block finality; Stealth privacy; CS từ battery health data |
| **⭐ Tổng thể** | **8.8/10** | Sẵn sàng cho Empirical Evaluation |

> **Kết luận:** Project đã implement đầy đủ hai tính năng thesis cốt lõi (**PBFT Consensus** và **Stealth Address**) cùng với **PoC-BFT extension (v2.3)** bao gồm weighted voting, Battery NFT lifecycle management, và 4 security fixes. **172 tests pass 100%** trên **16 suites**. Bước tiếp theo: viết benchmark script so sánh PoC-BFT vs equal-weight PBFT và fix Lỗ hổng 13B trước evaluation.

---

## Tài Liệu Liên Quan

| File | Nội dung |
|---|---|
| [architecture.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/docs/architecture.md) | Kiến trúc, node types, cấu trúc thư mục, design decisions |
| [api_reference.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/docs/api_reference.md) | API đầy đủ: 42 endpoints (bao gồm Battery v2.3, PBFT debug) |
| [technicalPointImportant.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/docs/technicalPointImportant.md) | Lỗ hổng & biện pháp khắc phục (bao gồm v2.3 PoC-BFT Fix A-D) |
| [STATUS.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/requirement/STATUS.md) | Done/pending tracker |
| [data-flow-diagrams.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/docs/data-flow-diagrams.md) | Luồng dữ liệu chi tiết giữa các layer |
