# 🏗️ VANET Blockchain Foundation – Kiến Trúc Hệ Thống

> **Trạng thái:** Hoàn thành – v2.4 Architecture Refactor (6-layer separation).  
> **Cập nhật lần cuối:** 2026-04-10  
> **Phiên bản:** 2.4.0 — Kiến trúc 6-layer hoàn chỉnh. Toàn bộ vi phạm Separation of Concerns đã được khắc phục (xem [v2.4_architecture_review.md](v2.4_architecture_review.md)).

---

## 1. Tổng Quan

**VANET Blockchain Foundation** là nền tảng blockchain P2P phục vụ nghiên cứu trong môi trường **VANET (Vehicular Ad-hoc Network)**. Hai tính năng thesis cốt lõi đã hoàn thành:

| Thuộc tính | Giá trị |
|---|---|
| **Ngôn ngữ** | Node.js (CommonJS) |
| **Framework** | Express.js 5.x |
| **Mật mã** | ECDSA secp256k1, SHA-256, ECDH (@noble/secp256k1) |
| **Storage** | SQLite (`better-sqlite3`, file `data/<id>/chain.db`, WAL + synchronous FULL) cho dữ liệu sổ cái từ v3.1 (T-57); khóa node và trạng thái đồng thuận là file JSON ghi atomic. Xem §8.9 |
| **Consensus** | **PoC-BFT** (Weighted PBFT, v2.3) |
| **Battery NFT** | **BatteryStateStore + BatteryNFT + SmartContract** (v2.3.1) |
| **Smart Contract** | **Application-level contract** trong PBFT pipeline (v2.3.1) → đang tách sang L3 Execution Layer (v2.4) |
| **Anonymous TX** | **Stealth Address** (ECDH-based OTA) |
| **TX Signing** | Hash-then-sign standard (v2.2): `tx.hash = SHA-256(content)`, `signature = ECDSA_sign(tx.hash)` |
| **Testing** | Jest 29 + Supertest – 193 tests, 100% pass (v2.3.1, +21 new) |

---

## 2. Layered Architecture

> **v2.4 refactor đang tiến hành.** Mục tiêu là kiến trúc 6-layer (L0–L5) chuẩn CometBFT / Cosmos ABCI.  
> Trạng thái từng layer được đánh dấu: ✅ hoàn thành / 🔄 đang refactor / ⬜ chưa đổi.

### 2.1 Kiến trúc mục tiêu (To-Be — v2.4)

```
┌─────────────────────────────────────────────┐
│   L5 – Application / API Layer              │
│  src/routes/ — không đổi                    │
│  /blockchain /wallet /gossip /pbft /nodes   │
│  /battery /station                          │
└───────────────────┴─────────────────────────┘
                    │ depends on
┌───────────────────▼─────────────────────────┐
│   L4 – Service Layer                        │
│  src/service/ — không đổi                   │
│  WalletService  CryptoService  StealthSvc   │
│  CooperationService                         │
└───────────────────┴─────────────────────────┘
                    │ depends on
┌───────────────────▼─────────────────────────┐
│   L3 – Execution & State Machine Layer  ★   │
│  src/execution/  [v2.4 NEW — Bước 1-2 ✅]   │
│  ExecutionEngine   (processProposal,        │
│                     finalizeBlock,          │
│                     rebuildState)           │
│  SmartContractEngine  ContractRegistry      │
│  BatteryStateStore    BatteryNFT (TX_TYPE)  │
│  contracts/                                 │
│    batteryNFTContract.js  batterySchema.js  │
└───────────────────┴─────────────────────────┘
                    │ depends on (via interface only)
┌───────────────────▼─────────────────────────┐
│   L2 – Consensus Layer                      │
│  src/consensus/ — đang refactor 🔄          │
│  PBFTService — chỉ biết executionInterface  │
│  (không import SmartContractEngine trực tiếp│
│  [v2.4 Bước 3 ✅] PBFTNode.executionEngine  │
│   → pbftService.executionInterface (wired)  │
└───────────────────┴─────────────────────────┘
                    │ depends on
┌───────────────────▼─────────────────────────┐
│   L1 – Core Blockchain Layer                │
│  src/core/ — ✅ sạch (v2.4 Bước 5)          │
│  Block  Blockchain  Merkle  SortedMempool   │
│  BlockchainStorage  calculateBalance()      │
│  Không còn import từ src/execution/         │
│  onBlocksRestored callback → ExecutionEngine│
└───────────────────┴─────────────────────────┘
                    │ depends on
┌───────────────────▼─────────────────────────┐
│   L0 – Network & P2P Layer                  │
│  src/network/ — không đổi ⬜               │
│  GossipService  Heartbeat  Peer Discovery   │
└─────────────────────────────────────────────┘
```

**Nguyên tắc dependency (mục tiêu):**
- Dependency chỉ đi một chiều từ trên xuống dưới.
- L2 (Consensus) chỉ biết L3 (Execution) qua `executionInterface` (duck type) — không import trực tiếp.
- L1 (Core) không phụ thuộc L3 (Execution) — đã khắc phục trong v2.4.

### 2.2 Kiến trúc cũ (As-Is — v2.3.1, trước khi refactor v2.4)

> Phần này ghi lại trạng thái **trước** khi refactor để làm rõ lý do thay đổi.
> Các vi phạm liệt kê dưới đây đã được khắc phục toàn bộ trong v2.4.

```
┌──────────────────────────────────────────────┐
│  Layer 4 – API Layer  (src/routes/)          │
└───────────────────┬──────────────────────────┘
                    │
┌───────────────────▼──────────────────────────┐
│  Layer 3 – Consensus Layer (src/consensus/)  │
│  [v2.3.1] pbftService gọi trực tiếp          │
│    SmartContractEngine — vi phạm SoC         │
│  [v2.4 ✅] Đã tách qua executionInterface    │
└───────────────────┬──────────────────────────┘
                    │
┌───────────────────▼──────────────────────────┐
│  Contract Layer (src/contract/)              │
│  [v2.3.1] "Floating layer" — không thuộc     │
│    rõ layer nào                              │
│  [v2.4 ✅] Đã xóa → src/execution/contracts/│
└───────────────────┬──────────────────────────┘
                    │
┌───────────────────▼──────────────────────────┐
│  Layer 2 – Service Layer (src/service/)      │
└───────────────────┬──────────────────────────┘
                    │
┌───────────────────▼──────────────────────────┐
│  Layer 1 – Core Layer (src/core/)            │
│  [v2.3.1] Chứa SmartContractEngine,          │
│    BatteryNFT, BatteryStateStore,            │
│    ContractRegistry — sai layer              │
│  [v2.3.1] blockchain.js phụ thuộc            │
│    BatteryStateStore — inverted dependency   │
│  [v2.4 ✅] Tất cả đã chuyển sang src/exec./ │
└───────────────────┬──────────────────────────┘
                    │
┌───────────────────▼──────────────────────────┐
│  Layer 0 – Network Layer (src/network/)      │
└──────────────────────────────────────────────┘
```

---

## 3. Các Loại Node

| Loại Node | File | Mô tả |
|---|---|---|
| **Full Node** | [blockchainNode.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/blockchainNode.js) | Lưu đầy đủ blockchain, P2P, API, auto-sync |
| **PBFT Node** | [pbftNode.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/pbftNode.js) | extends BlockchainNode + PBFTService (DI); override syncOnStartup (key-exchange + CS-handoff) + setupGossipListeners |
| **Station Node** | [stationNode.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/stationNode.js) | **[v2.3]** extends PBFTNode + CooperationService; battery oracle, slashing detection |
| **Light Node** | [lightNode.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/lightNode.js) | Chỉ lưu block headers, truy vấn qua Light Client API |
| **Mining Node** | [miningNode.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/miningNode.js) | PoW mining – **@deprecated**, thay bằng PBFTNode |

### Node Inheritance

```
BlockchainNode  (Full Node – base class)
    └── PBFTNode  (PBFT Consensus – extends BlockchainNode)
         └── StationNode  (Battery oracle – extends PBFTNode) ◄ [v2.3]
    └── LightNode (Block headers only)
```

---

## 4. Cấu Trúc Thư Mục

> Snapshot v2.4 — trạng thái hiện tại sau khi hoàn thành refactor.

```
Foundation/
├── app.js                        ← Entry point (khởi động BlockchainNode / PBFTNode)
├── src/
│   ├── config/
│   │   └── global.js             ← Centralized config: difficulty, ports, genesis hash,
│   │                                PBFT.VIEW_TIMEOUT_MS, METRICS.TPS_WINDOW_MS
│   ├── consensus/                  ← L2 – Consensus Layer
│   │   └── pbftService.js        ← PBFT state machine (v3.0: xác thực chặt, evidence, lock, heartbeat/watchdog; jail đã gỡ 2026-10-18)
│   │                                Chỉ biết executionInterface (duck type) — không import L3
│   ├── core/                       ← L1 – Core Blockchain Layer (sạch, không phụ thuộc L3)
│   │   ├── blockchain.js         ← Blockchain + calculateBalance() + validateSingleBlock()
│   │   │                            + validatePeerBlocks() + validatePeerBlocksPBFT()
│   │   ├── block.js              ← Block structure + Merkle root + PBFT fields
│   │   │                            + appHash field (v2.4, set bởi ExecutionEngine)
│   │   ├── merkle.js             ← getMerkleProof() + verifyMerkleProof()
│   │   ├── sortedMempool.js      ← Time-ordered mempool (FIFO by timestamp, max 10k TX, 1h expiry)
│   │   ├── transaction.js        ← TX factory: isAnonymous, ephemeralPubKey, submittedAt/committedAt
│   │   └── blockchainStorage.js  ← lưu trữ của node: SQLite chain.db (khối, state, mempool…) + consensus-state.json (v3.1)
│   ├── execution/                  ← L3 – Execution & State Machine Layer (v2.4)
│   │   ├── executionEngine.js    ← ExecutionEngine: processProposal(), finalizeBlock(), rebuildState()
│   │   │                            Interface giữa L2 Consensus và L3 Execution (tương đương Cosmos ABCI)
│   │   ├── smartContractEngine.js← Dispatcher nhận TX → gọi contract tương ứng
│   │   ├── contractRegistry.js   ← Map txType → contract handler
│   │   ├── batteryNFT.js         ← TX_TYPE enum + NFT factory
│   │   ├── batteryStateStore.js  ← O(1) derived state (in-memory, rebuilt từ blocks khi restart)
│   │   ├── index.js              ← Public API exports cho toàn bộ L3
│   │   └── contracts/
│   │       ├── batteryNFTContract.js ← Business logic Battery NFT (mint, deposit, measure, rent)
│   │       └── batterySchema.js      ← Schema validation cho battery data
│   ├── network/broadcast/
│   │   ├── interfaces/
│   │   │   └── broadcastService.js ← Abstract class + MESSAGE_TYPES enum (bao gồm PBFT_MESSAGE)
│   │   └── protocols/gossip/
│   │       └── gossipService.js  ← P2P gossip: broadcast, dedup (TTL Map), heartbeat, peer health
│   ├── node/
│   │   ├── blockchainNode.js     ← Full node: Express server, routes, syncOnStartup, gossip
│   │   ├── pbftNode.js           ← PBFT node: khởi tạo ExecutionEngine + CooperationService + PBFTService (DI),
│   │   │                            syncOnStartup, _finalizeCommittedBlock, PBFT gossip listener, entrypoint CLI (yargs)
│   │   ├── stationNode.js        ← [v2.3] Station oracle: CooperationService inject, battery ops
│   │   ├── lightNode.js          ← Light node
│   │   └── miningNode.js         ← @deprecated (PoW only)
│   ├── routes/                   ← L5 – API Layer (9 domain route files)
│   │   ├── blockchain.js         ← Blockchain data + Light Client APIs + Merkle proof + Sync
│   │   ├── wallet.js             ← Wallet CRUD + Transaction + Stealth Address
│   │   ├── pbft.js               ← PBFT protocol routes (/cs-certificate, /consensus-mode)
│   │   ├── battery.js            ← [v2.3] Battery NFT REST API (8 endpoints)
│   │   ├── station.js            ← [v2.3] Station-specific REST API (4 endpoints)
│   │   ├── gossip.js             ← P2P network management
│   │   ├── mempool.js            ← Mempool query
│   │   ├── health.js             ← Health check + /metrics benchmark + database info
│   │   └── nodes.js              ← Node/peer registry
│   ├── service/                    ← L4 – Service Layer
│   │   ├── walletService.js      ← Key management + Stealth Wallet; inject blockchain qua DI
│   │   ├── cryptoService.js      ← ECDSA secp256k1, SHA-256, sign/verify
│   │   ├── cooperationService.js ← [v2.3] CS computation + cert
│   │   └── stealthService.js     ← ECDH OTA: generateOTA, scanTransactions, derivePrivKey
│   └── utils/
│       ├── logger.js             ← logInfo / logError / logWarning (timestamp prefix)
│       ├── blockHash.js          ← computeBlockHash() – PBFT block hash (8 trường; v3.0: +lastAppHash, +evidence; v3.1 D2: −weightSnapshot, −weightSnapshotHeight); canonicalJSON() – dạng chuẩn tắc cho appHash (v3.1 D1)
│       └── helper.js             ← [v3.1] ghi file atomic (đồng bộ / hàng đợi theo file), đọc JSON có cách ly file hỏng
├── test/                           ← Toàn bộ test và thực nghiệm
│   ├── unit/                       ← [v3.0] Unit test (node:test) — chạy bằng `npm test`, không cần Docker
│   │   ├── blockHash.fields.test.js           ← 2 tests computeBlockHash đúng 8 trường, khối không còn weightSnapshot (D2)
│   │   ├── blockchain.sync.test.js            ← 6 tests sync append-only
│   │   ├── blockchainStorage.sqlite.test.js   ← 8 tests SQLite: lưu khối O(1), kv, nhập JSON cũ, DB hỏng, WAL/FULL (T-57)
│   │   ├── blockchainStorage.consensusState.test.js ← 4 tests ghi atomic / đọc trạng thái đồng thuận (O-22)
│   │   ├── cooperationService.electPrimary.test.js ← 5 tests
│   │   ├── cooperationService.weightSnapshot.test.js ← 2 tests snapshot tăng dần (chuyển từ followup, giữ C5)
│   │   ├── helper.atomicWrite.test.js         ← 4 tests ghi atomic, hàng đợi ghi, cách ly JSON hỏng (O-19…O-21)
│   │   ├── logger.level.test.js               ← 1 test mức log (setLogLevel)
│   │   ├── pbftService.apphash.test.js        ← 6 tests kiểm tra appHash
│   │   ├── pbftService.evidence.test.js       ← 11 tests lastAppHash trong hash, evidence, không-jail (round-robin thuần)
│   │   ├── pbftService.followup.test.js       ← 13 tests heartbeat, quorum 2f+1, snapshot, sync proof
│   │   ├── pbftService.lock.test.js           ← 9 tests khoá khối qua view-change
│   │   ├── pbftService.newView.test.js        ← 17 tests NEW-VIEW (V, O, checkpoint, §4.5.1, timer §4.5.2) — v3.1 O-18
│   │   ├── pbftService.nodeIndex.test.js      ← 7 tests ánh xạ nodeId → index
│   │   ├── pbftService.persistState.test.js   ← 8 tests trạng thái an toàn qua restart (tái hiện + sửa O-22)
│   │   ├── pbftService.quorumSize.test.js     ← 1 test kích thước quorum ⌈(n+f+1)/2⌉
│   │   ├── pbftService.security.test.js       ← 20 tests xác thực chặt, equivocation, mempool, Merkle, L3
│   │   ├── pbftService.viewChangeLiveness.test.js ← 16 tests §4.4 / §4.5.2 / §6.1: timer 2T, f+1, timer tiến triển (O-27), gửi lại VIEW-CHANGE, E2, bỏ thông điệp view cũ sau VIEW-CHANGE (T-48, T-60, 2026-11-04)
│   │   ├── pbftService.viewSync.test.js       ← 5 tests bắt kịp view (f+1 validator ở view cao hơn → lấy NEW-VIEW)
│   │   ├── smartContractEngine.batteryTx.test.js ← 2 tests L3 (chuyển từ security, giữ C5)
│   │   ├── smartContractEngine.selectExecutable.test.js ← 5 tests chọn TX thực thi được, checkTransaction (O-28)
│   │   ├── sortedMempool.contractTx.test.js   ← 2 tests giao dịch hợp đồng amount = 0
│   │   ├── sortedMempool.txChecker.test.js    ← 3 tests CheckTx khi vào mempool, recheck sau khối (O-28)
│   │   └── walletRoute.sharedService.test.js  ← 1 test router /wallet dùng chung WalletService
│   ├── docker-cluster/             ← [v3.0] Thực nghiệm cụm 4 node chạy bằng Docker Compose + tc netem
│   │   ├── Dockerfile              ← build context = gốc repo, copy src/ + test/docker-cluster/scripts/
│   │   ├── Dockerfile.dockerignore
│   │   ├── docker-compose.yml      ← 4 node; chạy lệnh từ test/docker-cluster/
│   │   ├── package.json, package-lock.json ← dependency runtime của container
│   │   ├── scripts/                ← run-c4-experiment, analyze-c4-experiment, run-fault-tolerance-experiment,
│   │   │                              start-node.sh, configure-network.sh, run-experiment.sh, aggregate-results.js
│   │   ├── rq6-run.ps1, run-tn3.ps1, analyze-tn3.ps1
│   │   ├── results/, logs/, data/  ← Kết quả và log các lần chạy cụm
│   │   └── *.md, *.docx            ← Tài liệu kế hoạch đo
│   ├── rq1/                        ← Mutation runner (RQ1)
│   ├── rq2/                        ← analyzer.js (C1–C3, v3.1: + auditTestDir cho C5, đo thời gian từng tiêu chí), c4_scenario_runner.js (v3.1: export evaluateScenarios), src/ (bản sao src/ để audit)
│   ├── rq3/                        ← rq3_overhead.js
│   ├── experiments/                ← [v3.1] thực nghiệm bổ sung (requirement/v3.1/Bo-sung-thuc-nghiem.md)
│   │   ├── lib/provenance.js       ← hồ sơ chạy: runId, commit, cấu hình, cấu hình máy → test/results/runs/<runId>/
│   │   ├── e1-audit-timing.js      ← E1: kiểm toán C1–C5, 4 × 80 vòng, JSON theo tiêu chí
│   │   ├── e2-mutation-soundness.js← E2: đường chéo M1–M6, chiến dịch 30 mutant trên mã thật
│   │   ├── e4-overhead-pipeline.js ← E4/B3: digest, điều phối I2,3, 3 biến thể pipeline A/B/C
│   │   └── lib/mutants.js          ← baseline tổng hợp 6 module + mutant M1–M6 cho E2
│   └── results/                    ← Kết quả RQ1–RQ3
├── requirement/
│   ├── STATUS.md                   ← Done/pending tracker
│   ├── v2.0/ → v2.5/               ← Spec các version trước
│   └── v3.0/README.md              ← v3.0: hardening đồng thuận, sync, L3
└── docs/
    ├── architecture.md             ← (file này) – kiến trúc hệ thống
    ├── api_reference.md            ← Tài liệu API đầy đủ
    ├── data-flow-diagrams.md       ← Sơ đồ luồng dữ liệu
    ├── technicalPointImportant.md  ← Lỗ hổng & biện pháp khắc phục
    └── project_design_report.md    ← Tính năng, thiết kế, roadmap
```

---

## 5. Route Organization

```
Route file          Prefix          Endpoints
─────────────────────────────────────────────────────────────────────────────────
battery.js ★v2.3 /battery        POST /mint, /:id/deposit,
                                 /:id/measure, /:id/rent, /:id/return
                                 GET  /:id, /owner/:nodeId, /cs/:nodeId
                                 [write ops: StationNode only]
station.js ★v2.3 /station        GET  /slots, /batteries
                                 POST /receive-battery, /release-battery
                                 [StationNode only]

blockchain.js    /blockchain     GET /, /info, /balance/:addr,
                                 /transactions/:addr,
                                 /block/:i/merkle-proof/:j,
                                 /block/:i/validate
                                 POST /verify-transaction, /sync

wallet.js        /wallet         POST /create, /transaction,
                                 /send-cross-node, /login, /logout,
                                 /create-stealth-wallet, /send-anonymous,
                                 /scan-stealth
                                 GET  /list, /active,
                                 /:address/balance,
                                 /stealth-address/:name

pbft.js          /pbft           POST /propose, /prepare,
                                 /commit, /view-change,
                                 /auto-propose/start, /auto-propose/stop
                                 GET  /status, /publicKey,
                                 /cs-certificate ★v2.3,
                                 /consensus-mode ★v2.3

gossip.js        /gossip         GET  /peers, /status
                                 POST /peers, /receive, /broadcast,
                                 /blocks, /transactions, /start, /stop
                                 DELETE /peers/:url

mempool.js       /mempool        GET  /

health.js        /               GET  /health, /metrics, /database/info
                                 POST /transaction/broadcast

nodes.js         /nodes          GET  /
                                 POST /register
```

Chi tiết từng endpoint: xem [api_reference.md](./api_reference.md)

---

## 6. Cấu Trúc Block & Các Thành Phần Core

### 6.1 Block Object – Tất Cả Fields

```javascript
{
  // Core fields
  index:        number,          // Block index (0 = genesis)
  previousHash: string,          // block.hash của block trước
  hash:         string,          // v3.0: = computeBlockHash(block) cho khối PBFT; genesis = PoW — xem §6.2
  nonce:        number,          // @deprecated – PoW nonce, giữ cho genesis + backward-compat
  transactions: Array<TX>,       // Danh sách TX (có thể rỗng)
  timestamp:    number,          // Unix ms
  merkleRoot:   string,          // SHA-256 Merkle root của transactions

  // PBFT Consensus fields (null = PoW / genesis block)
  view:         number | null,   // View number khi propose
  sequence:     number | null,   // Sequence number trong view
  proposer:     string | null,   // nodeId của Primary node
  commitProofs: Array<{nodeId: string, signature: string | null}>
                               // ECDSA signature của COMMIT message từ mỗi validator
                               // nếu signature = null: node kông có private key tể sign
                               // đủ 2f+1 entries, verify khi sync

  // PoC-BFT v2.3 fields (★ Fix A – tamper-proof weights)
  weightSnapshot:       Object | null,  // Map nodeId → weight (normalized) tại propose time
  weightSnapshotHeight: number | null,  // Block height dùng để snapshot

  // Smart Contract v2.3.1 fields (★ THAM GIA VÀO HASH — enforces independent verification)
  contractResults: Array<{             // Output từ SmartContractEngine.executeBlock()
    txHash:      string,               // hash của TX đã execute
    stateChange: Object,               // battery state mới (pure function output)
    events:      Array<Object>         // events emitted bởi contract
  }> | undefined,                      // undefined = block cũ (pre-v2.3.1), fallback parse TX

  // v3.0 fields — THAM GIA VÀO HASH
  lastAppHash:  string | null,         // appHash của block liền trước (được ký + quorum xác nhận)
  evidence:     Array<Evidence>,       // bằng chứng vi phạm PRIMARY_EQUIVOCATION / BAD_APPHASH (không giới hạn số lượng từ 2026-10-18)

  // Metadata KHÔNG nằm trong hash
  appHash:      string | null,         // digest state sau finalizeBlock() (do mỗi node tự tính)
  createdAt:    number,                // Primary tạo block (đo latency)
  committedAt:  number                 // v3.0: thời điểm commit, ghi ở cấp block
}
```

### 6.2 Block Hash – Hai Code Paths

> [!IMPORTANT]
> **Có hai cách tính block hash — chỉ PBFT path được dùng cho consensus:**

| Path | Dùng cho | Hàm | Input |
|---|---|---|---|
| **PoW path** (deprecated) | Chỉ genesis block | `blockchain.generateHash()` → `sha256(block.key)` | `JSON.stringify(txs) + index + prevHash + nonce + timestamp + merkleRoot [+ pbft suffix]` |
| **PBFT path** (active) | Tất cả PBFT blocks; kết quả **gán vào `block.hash`** (v3.0) | `computeBlockHash()` (`src/utils/blockHash.js`) | `JSON.stringify({index, previousHash, merkleRoot, timestamp, transactions, contractResults, lastAppHash, evidence})` — **8 trường** (v3.1 D2: bỏ `weightSnapshot`, `weightSnapshotHeight`) |

> **v3.0:** Primary tạo khối bằng `blockchain.createPBFTBlock()` (không đào PoW), sau đó `propose()` gán `block.hash = computeBlockHash(block)`. Backup cũng gán lại đúng digest đã kiểm chứng. Hash có thêm `lastAppHash` và `evidence` (10 trường), nên chuỗi lưu bằng định dạng cũ không qua được kiểm tra khi sync. **v3.1 (D2, 2026-10-25):** bỏ `weightSnapshot`, `weightSnapshotHeight` → **8 trường**; chuỗi tạo trước D2 cũng không qua kiểm tra hash.

`computeBlockHash()` là **single source of truth** cho PBFT block hash (v2.3) — dùng chung bởi:
- `pbftService._hashBlock()` (ký/verify consensus messages)
- `blockchain.validatePeerBlocksPBFT()` (recompute + verify khi sync)

**★ Fix A (v2.3, gỡ ở v3.1 D2):** `weightSnapshot` + `weightSnapshotHeight` từng tham gia vào hash. Từ D2 PoC-BFT tách khỏi luồng đồng thuận nên hai trường không còn trong khối lẫn hash; bật lại PoC-BFT phải đưa chúng trở lại. Nếu Primary fake snapshot, block.hash không khớp → validators reject tại `onPrePrepare()`. Null-safe: backward compatible với blocks cũ.

**`commitProofs` không tham gia vào hash.** Hash được tính tại PRE-PREPARE (trước khi có votes). commitProofs được gắn vào block *sau* khi đủ 2f+1 COMMIT votes — là metadata phục vụ sync validation.

**`contractResults` THAM GIA vào hash.** ★ v2.3.1 — Đây là thay đổi thiết kế quan trọng: nếu không vào hash, Primary có thể gắn `contractResults` tùy ý mà backup không detect được. Khi vào hash → Primary tính sai contract output → hash không khớp với kết quả backup tự tính → backup reject tại bước verify hash trong `onPrePrepare()`. Được normalize trước khi hash: chỉ lấy `{ txHash, stateChange, events }` theo thứ tự cố định. Khi restart, `BatteryStateStore` rebuild qua `applyBlock()` → đọc `contractResults` nếu có, fallback parse TX nếu không.

**Thứ tự thời gian:**
```
Primary tạo block (createPBFTBlock) → weightSnapshot → contractEngine.executeBlock() → block.contractResults
  → block.lastAppHash = appHash khối trước; block.evidence = evidence trong pool
  → block.hash = computeBlockHash(block)  ← contractResults, lastAppHash, evidence VÀO HASH
  → ký PRE-PREPARE {type, view, sequence, blockHash}
  → mỗi backup: xác thực → kiểm tra hash ↔ nội dung → evidence → lastAppHash
                → re-execute contract → so contractResults → so weightSnapshot → gửi PREPARE
  → đủ 2f+1 PREPARE khớp digest → COMMIT; đủ 2f+1 COMMIT khớp digest
  → block.commitProofs = [{nodeId:'1',signature:'...'}, ...] (chỉ phiếu khớp digest)
  → _finalizeCommittedBlock() → finalizeBlock() (applyStateChange + appHash) → blockchain.addBlock()
  → mempool.removeMinedTransactions()
```

### 6.3 SortedMempool – Cơ Chế Thực Tế

`SortedMempool` sắp xếp transactions theo **timestamp ascending** (cũ nhất trước). Đây là **time-based FIFO** — không phải fee-based priority.

| Thuộc tính | Giá trị |
|---|---|
| Storage | `Map<hash, tx>` (O(1) lookup) + `sortedArray` (O(n) insert) |
| Sort tiêu chí | `tx.timestamp` ascending |
| Fee priority | ❌ Không có |
| Max size | 10,000 transactions |
| Auto-cleanup | TX > 1 giờ bị xóa (disabled mặc định) |
| Loại trùng (v3.0) | Hash đã có → bỏ qua, không chèn thêm vào sorted array |
| Chống phát lại (v3.0) | Từ chối hash đã commit (`setCommittedTxChecker` → `blockchain.hasTransaction`) |
| Xóa sau commit (v3.0) | `removeMinedTransactions(hashes)` trong đường commit |
| Chọn TX cho block (v3.0) | Primary lấy tối đa 10 TX theo FIFO, bỏ TX đã commit (`_selectTransactionsForBlock`) |

> **Lý do tên "Sorted":** Đề cập đến cơ chế internal (luôn duy trì sorted array), không phải chính sách priority. Trong báo cáo luận văn nên dùng: "time-ordered mempool (FIFO by submission timestamp)".

### 6.4 Transaction Object – Tất Cả Fields

```javascript
{
  from:          string,    // SHA-256(senderPublicKey)
  to:            string,    // SHA-256(receiverPublicKey) hoặc OTA nếu stealth TX
  amount:        number,
  timestamp:     number,    // Unix ms khi tạo TX
  submittedAt:   number,    // Set ngay khi createTransaction() được gọi (= lúc client submit)
  committedAt:   number|null, // v3.0: không còn ghi vào TX (đổi JSON TX sau khi ký sẽ lệch hash) — dùng block.committedAt
  signature:     string,    // ECDSA secp256k1 (hex)
  hash:          string,    // SHA-256 của TX fields
  // Stealth-only fields (omitted nếu không phải stealth TX)
  isAnonymous:   true,
  ephemeralPubKey: string   // R = r×G, compressed 33 bytes → 66 hex chars
}
```

**Latency measurement:** `block.committedAt - tx.submittedAt` (fallback `tx.timestamp`) = end-to-end latency từ góc client, bao gồm mempool waiting time + PBFT consensus time.

### 6.5 TX Hash và Signature – Chi Tiết Chính Xác

```
[1] Hash TX trước (hash-then-sign – v2.2):
    data = JSON.stringify({ from, to, amount, timestamp })    ← 4 fields, KHÔNG include signature
    v3.0: TX BatteryNFT thêm txType, batteryData vào data      ← chữ ký bảo vệ cả payload pin
    tx.hash = SHA-256(data)                                   ← 64 hex chars, stable trước/sau ký
    ★ ephemeralPubKey không tham gia vào hash

[2] Ký trên hash:
    tx.signature = ECDSA_sign(tx.hash, senderPrivKey)         ← SHA256withECDSA, base64
    ★ Không ký trên raw JSON — đúng chuẩn Bitcoin/Ethereum
```

> [!NOTE]
> **ephemeralPubKey không tham gia vào hash hay signature.** `tx.hash` là fingerprint thuần của **content** — ổn định trước và sau khi ký. Hash unique vì `tx.to` khác nhau (OTA hex ≠ regular address). ephemeralPubKey được lưu riêng trong TX object cho stealth scan.

---

## 7. Stealth Address – Variant và Giao Thức

### 7.1 Dual-Key Variant (Monero-style)

Implement **Dual-Key Stealth Address** theo cơ chế Monero (van Saberhagen, 2013):

| Key | Cặp | Chức năng |
|---|---|---|
| `scanPrivKey` / `scanPubKey` | (s, S=s×G) | Alice dùng để **scan** blockchain |
| `spendPrivKey` / `spendPubKey` | (p, P=p×G) | Alice dùng để **spend** TX |

**View delegation:** Alice có thể trao `scanPrivKey` cho auditor để scan mà không có quyền spend.

### 7.2 Giao Thức Đầy Đủ

```
Bob gửi TX ẩn danh cho Alice:
  r ← random ephemeral scalar
  R = r × G                         (33 bytes compressed, publish trong TX)
  shared_secret = r × S             (ECDH với scanPubKey của Alice)
  t = SHA-256(shared_secret[1:]) mod n
  OTA = t×G + P                     (one-time address, 33 bytes compressed hex)
  TX = { to: OTA, ephemeralPubKey: R, isAnonymous: true }

Alice scan:
  shared_secret' = s × R
  candidateOTA = SHA-256(shared_secret'[1:]) × G + P
  nếu candidateOTA === TX.to → TX này của Alice

Alice spend:
  one_time_privkey = (t + p) mod n
  verify: one_time_privkey × G = OTA ✓
```

**ephemeralPubKey format:** Compressed secp256k1 point, **33 bytes → 66 hex chars**.

> [!IMPORTANT]
> **TX.to trong Stealth TX là EC point (compressed hex, 66 chars), KHÔNG phải hash của EC point.**
>
> - `OTA.toHex(true)` trong stealthService.js trả về compressed secp256k1 point hex, là `02/03` prefix + 32-byte x-coordinate
> - `candidateOTA` được so sánh trực tiếp với `tx.to` bằng string equality (không hash)
> - Trong API response, field `"to"` trong stealth TX có dạng `"02abc123..."` (66 hex chars)

---

## 8. PBFT – Chi Tiết Cơ Chế (v3.0)

### 8.1 Xác thực và Message Deduplication

Mọi thông điệp đồng thuận (PRE-PREPARE, PREPARE, COMMIT, VIEW-CHANGE, NEW-VIEW, HEARTBEAT) đi qua `_authenticate()`:

| Kiểm tra | Hành vi |
|---|---|
| `senderId` ∉ `KNOWN_VALIDATORS` | Reject (chống node lạ / Sybil) |
| Thiếu public key hoặc chữ ký | Reject (`requireSignatures = true` mặc định; `false` chỉ dùng trong unit test). Thiếu khóa thì node tự lấy lại qua `_ensureSenderKey` (≤ 1 lần / 2 s) |
| Chữ ký sai | Reject |

Sau khi xác thực, mỗi message được track bằng key `"TYPE:view:seq:nodeId"` (ghi **sau** xác thực, nên message giả mạo không chặn được message thật).

| Loại message | Xử lý |
|---|---|
| Duplicate (cùng key) | Reject |
| Stale view (view < current view) | Reject |
| **Future view (view > current view)** | **Buffer** trong `messageBuffer` (tối đa 500), replay qua `_flushBufferedMessages(newView)` sau view change, xác thực lúc replay |

Log và phiếu được dọn theo cửa sổ 10 sequence gần nhất (`_pruneLogs`). Đây chưa phải checkpoint protocol của PBFT gốc.

### 8.2 Primary và ánh xạ nodeId → index

- Danh sách validator = `Object.keys(POC_BFT.KNOWN_VALIDATORS)` **sắp theo số** (`PBFTService.sortValidatorIds`).
- `index(nodeId)` = vị trí trong danh sách đó; nodeId ngoài danh sách → `-1`.
- `primary(view) = validators[view mod n]` (round-robin cố định).
- Constructor kiểm tra: danh sách không rỗng, số phần tử = `totalNodes`, `nodeId` của node thuộc danh sách. Sai thì ném lỗi. `StationNode` (kế thừa `PBFTNode`) cũng phải dùng nodeId trong danh sách.
- PRE-PREPARE chỉ được nhận từ primary của view hiện tại.

### 8.3 Quorum

| Pha | Điều kiện |
|---|---|
| PREPARED | ≥ q PREPARE **khớp digest** của khối đã chấp nhận (tính cả PREPARE ngầm của primary) |
| COMMITTED | ≥ q COMMIT khớp digest; `commitProofs` chỉ gồm các phiếu khớp |
| VIEW-CHANGE → NEW-VIEW | Primary của `newView`: q − 1 VIEW-CHANGE hợp lệ của node khác + VIEW-CHANGE của chính nó (tập V). Backup: NEW-VIEW có V ≥ q người gửi khác nhau (v3.1, O-18) |
| Checkpoint trong VIEW-CHANGE | Khối cuối đã commit + ≥ q `commitProofs` hợp lệ |
| Prepared cert | PRE-PREPARE + (q − 1) PREPARE có chữ ký |
| Sync (`commitProofs`) | ≥ q proof từ validator khác nhau |

v3.1 (O-13): `q = ⌈(n+f+1)/2⌉` (`PBFTService.quorum`), với `f = ⌊(n−1)/3⌋`. Khi n = 3f+1 thì q = 2f+1, nên cụm 4 node vẫn là 3. Mọi chỗ ghi "2f+1" trong tài liệu này hiểu là q. Hằng 2f+1 cũ không an toàn khi n ≠ 3f+1: với n = 5, 6 hai quorum 3 node có thể không chung node trung thực nào.

Quorum có trọng số (PoC-BFT, §8.6) chỉ dùng khi bật `POC_BFT.WEIGHTED_QUORUM_ENABLED` (mặc định `false`).

### 8.4 View Change – Ai Trigger, Khi Nào

| Nguồn | Reason | Điều kiện |
|---|---|---|
| Timer trong round | `ROUND_TIMEOUT` | Hết `viewTimeout` (5000 ms) sau `propose()` / `onPrePrepare()` |
| Watchdog | `WATCHDOG_SILENCE` | Primary im lặng (không heartbeat / PRE-PREPARE) ≥ `WATCHDOG_TIMEOUT_MS` (15000 ms). v3.1 (T-60): chỉ khởi động lần nghi ngờ đầu; **bỏ RE-FIRE và trần `view + 8`** (O-26) |
| Timer tiến triển (v3.1, T-60) | `REQUEST_TIMEOUT` | Backup "đang chờ yêu cầu" (mempool có giao dịch, hoặc khối O chưa commit) mà sau T không commit được khối nào trong view → VIEW-CHANGE view+1. Heartbeat **không** huỷ. Bật / tắt mỗi nhịp watchdog (`WATCHDOG_CHECK_INTERVAL_MS`) và khi vào view mới; dừng khi commit. Không chạy ở Primary và khi đang đổi view (O-27) |
| Từ chối PRE-PREPARE | `APPHASH_DIVERGENCE`, `PRIMARY_EQUIVOCATION`, `LOCKED_CONFLICT`, `NEW_VIEW_O_VIOLATION` | Backup tự bỏ 1 phiếu ngay |
| Chờ NEW-VIEW quá hạn (v3.1) | `NEW_VIEW_TIMEOUT` | Đủ q VIEW-CHANGE mà sau T (nhân đôi mỗi lần) chưa có NEW-VIEW → VIEW-CHANGE v+2 |
| Tham gia đổi view (v3.1) | `F_PLUS_ONE_JOIN` | ≥ f+1 node khác đã gửi VIEW-CHANGE hợp lệ cho view cao hơn (§4.5.2) |

VIEW-CHANGE luôn được ký bằng khóa gắn qua `setSigningKey()`; phiếu của chính node được cộng trực tiếp.

**NEW-VIEW (v3.1, O-18)** — Castro & Liskov 1999 §4.4, §4.5.1, §4.5.2 (`docs/refer-docs/bfs.pdf`):

| Bước | Hành vi | Code |
|---|---|---|
| VIEW-CHANGE | ⟨VIEW-CHANGE, v+1, n, C, P, i⟩: `checkpoint` = khối cuối đã commit kèm `commitProofs` (n, C; `null` khi chỉ có genesis), `prepared` = khối đang khoá + prepared cert (P). Phần ký gồm `checkpointIndex`, `checkpointHash`, `preparedHash`. Node nhận kiểm tra cả chữ ký, checkpoint và cert; sai một phần là loại cả phiếu | `_buildViewChange`, `_viewChangePayload`, `_verifyViewChange`, `_verifyCheckpoint` |
| Primary của v+1 | Có q − 1 VIEW-CHANGE hợp lệ của node khác → thêm VIEW-CHANGE của chính nó ("or would have sent"), tính O, gửi ⟨NEW-VIEW, v+1, V, O⟩, vào view, rồi đề xuất lại khối trong O | `_tallyViewChange`, `_sendNewView`, `_pickReproposal` |
| Tính O | min-s = độ cao checkpoint cao nhất trong V. Chỉ xét độ cao min-s + 1 (khối phải nối khối trước nên mỗi lúc chỉ 1 khối đang dở): có cert nối đúng khối checkpoint → O = khối của cert có view cao nhất; không có → O rỗng, primary đề xuất khối mới (thay cho *null request*). Cert ở độ cao ≤ min-s bị bỏ | `_computeNewViewO` |
| Backup | Đủ q VIEW-CHANGE **không** tự vào view, chỉ bật timer. Nhận NEW-VIEW: người gửi = primary(v+1), chữ ký đúng, mọi VIEW-CHANGE trong V hợp lệ, ≥ q người gửi khác nhau, **O khớp O tự tính lại** → vào view. Sai → `NEW_VIEW_O_MISMATCH` / lý do cụ thể | `onNewView` |
| §4.5.1 | View > 0 mà chưa có NEW-VIEW thì không nhận PRE-PREPARE (`NO_NEW_VIEW`); PRE-PREPARE đến sớm được buffer, xử lý lại sau khi vào view. Ở độ cao của O, khối khác O bị từ chối (`NEW_VIEW_O_VIOLATION`) và backup bỏ phiếu đổi view — kể cả backup không khoá gì | `onPrePrepare` |
| §4.5.2 (1) | Đủ q VIEW-CHANGE mà sau T chưa có NEW-VIEW → VIEW-CHANGE cho v+2 (`NEW_VIEW_TIMEOUT`); lần chờ kế tiếp là 2T, rồi 4T… (không trần; chỉ còn giới hạn nền tảng 2147483647 ms của `setTimeout`). Sau khi vào view mới, timer tiến triển chạy tiếp tới lần commit đầu tiên trong view đó; hết hạn trước khi commit → VIEW-CHANGE v+1 và cũng nhân đôi T. T về `viewTimeout` (5000 ms) khi commit được khối. Đây là cơ chế leo thang **duy nhất** (v3.1 T-48, T-60) | `_startNewViewTimer`, `_startProgressTimer`, `_awaitingFirstCommit`, `_newViewTimeoutMs`, `_evaluateCommit` |
| §6.1 | Đã gửi VIEW-CHANGE mà chưa có NEW-VIEW → sau mỗi T tạo lại VIEW-CHANGE cho cùng view đích và gửi lại (thông điệp mới vì gossip loại trùng theo nội dung). Dừng khi vào view ≥ đích, khi đã gửi cho view cao hơn, hoặc khi nghi ngờ bị huỷ (v3.1, T-60 / T-49) | `_scheduleViewChangeResend` |
| §4.4 | Đã gửi VIEW-CHANGE (`_viewChangeInFlight` và `_highestViewChangeSent > view`) → bỏ PRE-PREPARE / PREPARE / COMMIT của view hiện tại ("stops accepting messages other than checkpoint, view-change, and new-view"). Hết hiệu lực khi nghi ngờ bị huỷ (HEARTBEAT, báo động giả `WATCHDOG_SILENCE`) hoặc khi vào view mới. Trước 2026-11-04 vẫn nhận: PREPARE đến muộn đưa node tới PREPARED → tắt cờ in-flight → ngừng gửi lại VIEW-CHANGE đã mất → cụm kẹt (cụm Docker 6a) | `_leftCurrentView`, `onPrePrepare`, `onPrepare`, `onCommit` |
| E2 | NEW-VIEW phải có VIEW-CHANGE của chính Primary trong V (§4.4: "plus the view-change message … the primary sent") (v3.1, T-60) | `onNewView` |
| §4.5.2 (2) | Nhận VIEW-CHANGE hợp lệ của ≥ f+1 node khác cho view > view hiện tại → gửi VIEW-CHANGE cho view nhỏ nhất trong tập (`F_PLUS_ONE_JOIN`), kể cả khi timer chưa hết hạn. Không gửi lại / không lùi khi đã gửi VIEW-CHANGE cho view ≥ view đó. f node Byzantine không kích hoạt được (v3.1, T-48) | `_maybeJoinViewChange`, `_highestViewChangeSent` |
| Primary tụt chuỗi | Đỉnh chuỗi < min-s → `onNeedSync`, không đề xuất cho tới khi bắt kịp | `propose` |
| Đóng gói | NEW-VIEW gửi mỗi khối một bản (`checkpoints`, `blocks` theo hash); VIEW-CHANGE trong V tham chiếu theo hash. Hash tính lại khi kiểm tra | `_packNewView`, `_unpackNewView` |

Nhãn log khi vào view vẫn là `VIEW-CHANGE COMMITTED: view a → b` (script `rq6-run.ps1`, `analyze-c4-experiment.ps1` đọc dòng này), in ra lúc primary gửi NEW-VIEW và lúc backup chấp nhận NEW-VIEW. Backup vào view muộn hơn trước một bước truyền tin (chờ NEW-VIEW).

**Bắt kịp view (v3.1, O-08; đổi theo O-18):**
- Node ghi view cao nhất mà mỗi validator đã gửi thông điệp **đã xác thực chữ ký** (PRE-PREPARE, PREPARE, COMMIT, HEARTBEAT) ở view lớn hơn view của mình (`_noteHigherView`).
- Khi ≥ f+1 validator khác nhau đã ở view ≥ v (lấy giá trị lớn thứ f+1), node **không tự chuyển view** (§4.5.1) mà gọi `onNeedNewView(v)` → `PBFTNode._fetchNewViewFromPeers` lấy NEW-VIEW qua `GET /pbft/new-view` của từng peer và đưa vào `onNewView`. NEW-VIEW tự kiểm chứng nên lấy từ peer nào cũng được; mỗi lúc chỉ có 1 yêu cầu (`_requestNewView`).
- Trong f+1 node có ít nhất một node trung thực, nên f node Byzantine không kích hoạt được việc này. Theo Castro & Liskov 1999 §4.5.2.
- Dùng cho node lỡ gói NEW-VIEW và node khởi động lại mà mất file trạng thái (từ O-22 view được lưu ở `consensus-state.json`, xem §8.9). Khi cụm nhàn rỗi, chỉ có heartbeat của primary (1 validator), nên node chỉ bắt kịp ở vòng đồng thuận kế tiếp.

**Mốc của watchdog (v3.1, O-15):** `startWatchdog()` đặt lại `_lastPrimaryLiveness`. Trước đây mốc là lúc tạo service, trong khi `main()` chờ 5 s (`setTimeout(…, 5000)` trong `main()`) cộng thời gian trao đổi khóa rồi mới bật watchdog. Nên khi `WATCHDOG_TIMEOUT_MS` ngắn hơn khoảng đó, cả cụm đổi view ngay khi khởi động. Đã thấy khi chạy thử 4 node với 4000 ms; ảnh hưởng E6-S5 (quét {4000, 8000, 16000} ms theo `requirement/v3.1/Bo-sung-thuc-nghiem.md` §7.2).

```
Primary fail → VIEW-CHANGE (newView = view+1, mang checkpoint + khối đang khoá + prepared cert nếu có)
→ Primary mới = validators[newView mod n] có q−1 VIEW-CHANGE của node khác
→ Primary mới gửi NEW-VIEW {V, O} rồi vào view; backup đủ q VIEW-CHANGE thì chờ NEW-VIEW (timer)
→ backup kiểm tra V, tự tính lại O → vào view → _resetRoundState() → replay message đã buffer
→ Primary mới: O khác rỗng → đề xuất LẠI đúng khối trong O (§8.5)
              O rỗng → đề xuất từ mempool nếu có TX
```

### 8.5 Khoá khối qua view-change (chống tách chuỗi)

- **Nối đúng đỉnh chuỗi:** PRE-PREPARE chỉ được nhận khi `block.index = tip.index + 1` và `block.previousHash = tip.hash` (`_checkExtendsTip`, lỗi `NOT_EXTENDING_TIP`). Khối ở độ cao cao hơn → node tụt chuỗi → `onNeedSync` → `PBFTNode._catchUpFromPeers()` (≤ 1 lần / 5 s).
- **Khoá:** node đạt PREPARED thì khoá khối đó (`_lock`) kèm prepared certificate (PRE-PREPARE + 2f PREPARE có chữ ký). VIEW-CHANGE mang khối khoá + cert; digest của khối nằm trong phần được ký.
- **Đề xuất lại:** primary mới đề xuất lại đúng khối trong O của NEW-VIEW (`_pickReproposal`, v3.1 O-18; trước đây chọn từ khoá của chính nó + cert nhận lẻ), kèm `justification` = cert.
- **Mở khoá:** node đang khoá chỉ chấp nhận khối khác ở cùng độ cao khi PRE-PREPARE kèm cert hợp lệ ở view cao hơn (ngược lại `LOCKED_ON_OTHER_BLOCK`). Khoá tự bỏ khi độ cao đó đã commit.
- Khoá là lớp bảo vệ thứ hai bên cạnh O: khi V không chứa VIEW-CHANGE của node đang khoá (O rỗng), khoá vẫn chặn khối khác.
- Cơ sở: Castro & Liskov 1999 §4.4 và quy tắc lock của Tendermint. Chi tiết: `technicalPointImportant.md`, mục "Vấn đề A" và O-18.

### 8.6 Block Proposal Trigger

`proposeBlock()` hỗ trợ hai mode:

| Mode | Cách kích hoạt | Dùng cho |
|---|---|---|
| **Manual** | Benchmark script gọi trực tiếp qua HTTP | Đo TPS controlled throughput |
| **Auto-proposal loop** | `POST /pbft/auto-propose/start` với `{intervalMs, txThreshold}`; entrypoint CLI tự bật với `(3000, 1)` | Production-like behavior |

```javascript
node.startAutoProposal(intervalMs = 3000, txThreshold = 1);
node.stopAutoProposal();
POST /pbft/auto-propose/start  { "intervalMs": 3000, "txThreshold": 1 }
POST /pbft/auto-propose/stop
```

> [!NOTE]
> Khi benchmark dùng **manual mode**: TPS đo được là controlled throughput (script-driven), không phải max throughput của system. Cần note trong benchmark methodology.

**Khối chỉ chứa giao dịch thực thi được (v3.1, O-28):**

| Chỗ | Việc | Code |
|---|---|---|
| Vào mempool | TX hợp đồng không thực thi được với state đã commit → từ chối (`Transaction not executable: …`) | `SortedMempool.setTxChecker` ← `ExecutionEngine.checkTransaction` (gắn trong constructor `PBFTNode`) |
| Primary dựng khối | Lấy theo FIFO, chạy thử tuần tự như `processProposal`, bỏ TX lỗi / xung đột với TX đứng trước, tối đa 10 TX; không còn TX nào và không có khối cần đề xuất lại → không đề xuất | `PBFTNode._selectExecutableTransactions` ← `ExecutionEngine.selectExecutableTransactions` |
| Sau mỗi khối commit (PBFT và sync), mọi node | Bỏ TX đã lên chuỗi, kiểm lại từng TX còn lại **độc lập** với state mới, loại TX hết hợp lệ → các node loại cùng một tập | `PBFTNode._updateMempoolAfterCommit` → `SortedMempool.recheck` |

Mempool (L1) không import L3: hàm kiểm do composition root gắn vào. Lời gọi `checkTransaction` / `selectExecutableTransactions` đi từ L5 (`pbftNode`), không thuộc interface L2→L3 của C3 → vẫn 46 module (39 cạnh lúc đó; 38 từ D2), C1–C3 PASS. Trước đây một TX hợp đồng hết hợp lệ ở đầu mempool chặn mọi lần đề xuất, kể cả ở Primary trung thực (O-28).

### 8.7 Evidence on-chain

| Evidence | Điều kiện | Kiểm chứng |
|---|---|---|
| `PRIMARY_EQUIVOCATION` | Primary gửi 2 PRE-PREPARE cùng `(view, seq)`, khác digest | 2 chữ ký của primary |
| `BAD_APPHASH` | PRE-PREPARE có `block.lastAppHash` khác `lastAppHash` của khối cùng độ cao đã commit | Chữ ký PRE-PREPARE + khối đã commit trên chuỗi |

Luồng: phát hiện → pool (`_addEvidence`) → gossip `EVIDENCE` → primary đưa vào `block.evidence` → backup verify trước khi PREPARE → commit thì rời pool. Mỗi vi phạm `(type, offender, view, sequence)` chỉ bị tính một lần.

**Không có hình phạt (2026-10-18):** evidence chỉ được ghi lên chuỗi để kiểm chứng về sau. Node vi phạm vẫn được lượt primary theo round-robin cố định (`view mod n`) như paper. Cơ sở: CometBFT `spec/consensus/evidence.md` ("evidence in itself does not punish"). Cơ chế jail (v3.0, đã gỡ) và cách triển khai lại: `technicalPointImportant.md`, mục "Jail (đã gỡ)".

### 8.8 Heartbeat + Watchdog (liveness giữa các round)

- Vòng gửi heartbeat chạy trên mọi node; mỗi `HEARTBEAT_INTERVAL_MS` (5000 ms), node đang là primary của view hiện tại gửi HEARTBEAT có chữ ký phủ cả `timestamp`.
- Backup chỉ nhận heartbeat của **view hiện tại**, đúng primary, chữ ký hợp lệ, `timestamp` lệch ≤ 2 × watchdog timeout. Heartbeat hợp lệ hủy nghi ngờ `WATCHDOG_SILENCE` (không hủy nghi ngờ do appHash/equivocation).
- Watchdog kiểm tra mỗi `WATCHDOG_CHECK_INTERVAL_MS` (1000 ms, sàn 500 ms). v3.1 (T-60): watchdog chỉ khởi động lần nghi ngờ đầu (không còn RE-FIRE / trần `view + 8`); mỗi nhịp cũng bật / tắt timer tiến triển (§8.4).
- **Heartbeat chỉ chứng minh Primary còn sống, không chứng minh Primary làm việc** (v3.1, O-27): Primary gửi heartbeat nhưng không đề xuất trong khi backup có giao dịch chờ vẫn bị thay nhờ timer tiến triển (`REQUEST_TIMEOUT`), heartbeat không huỷ được timer này.
- Cấu hình qua env `PBFT_HEARTBEAT_INTERVAL_MS`, `PBFT_WATCHDOG_TIMEOUT_MS`, `PBFT_WATCHDOG_CHECK_INTERVAL_MS`.

### 8.9 Đồng bộ chuỗi (append-only)

3 đường (lúc khởi động, `blockchain_sync_request` của gossip, `POST /blockchain/sync`) đều đi qua:
1. `blockchain.validatePeerChain()` → trên PBFTNode là `validatePeerBlocksPBFT`: hash khối khớp nội dung; ≥ 2f+1 proof `{nodeId, signature}` từ validator khác nhau; có `view`/`sequence`; chữ ký COMMIT verify được; invariant `cycleCount`.
2. `blockchain.syncFromPeer()`: phần đầu chuỗi peer phải trùng chuỗi local, nếu không thì từ chối. Với mỗi khối mới: `lastAppHash` phải bằng appHash local; thực thi qua `onSyncedBlock` → `_finalizeCommittedBlock()` → `finalizeBlock()`; nối vào chuỗi.

Khối đã commit không bao giờ bị thay. `_finalizeCommittedBlock()` là call site **duy nhất** của `finalizeBlock`, dùng chung cho commit PBFT và sync.

**`NEW_BLOCK` qua gossip (v3.1, O-07):** `PBFTNode.handleNewBlock` không nối khối nhận được. Trước đây khối được nối nếu `validateSingleBlock(…,'pbft')` qua, mà hàm này chỉ đếm `commitProofs`; khối được thêm không qua `finalizeBlock`, nên `POST /gossip/blocks` chèn được khối giả. Giờ khối có `index` ≥ độ dài chuỗi local chỉ kích hoạt `_catchUpFromPeers()`, tức đường 1–2 ở trên.

**Khóa node (v3.1, O-02):** khóa ECDSA của node được lưu ở `data/<nodeId>/node-key.json` (`_loadOrCreateNodeKey`) và dùng lại khi khởi động. Nhờ đó `commitProofs` node đã ký trước khi khởi động lại vẫn verify được lúc sync. File bị `.gitignore`. Giới hạn: khóa riêng lưu dạng PEM rõ, chưa mã hóa.

**Trạng thái an toàn lưu bền (v3.1, O-22):** `data/<nodeId>/consensus-state.json` (bị `.gitignore`) giữ `view`, `sequence`, khoá A2 (khối + prepared cert), phiếu cuối đã ký theo loại (`lastSigned`: PRE-PREPARE / PREPARE / COMMIT → `{view, sequence, blockHash}`) và NEW-VIEW của view hiện tại. Cơ sở: Castro & Liskov 1999 §4.2 (replica không lỗi không gửi 2 phiếu mâu thuẫn cùng view, sequence) và §4.5.1 (replica trung thực mang tập P vào VIEW-CHANGE); bài báo không bàn khôi phục sau lỗi, node quên trạng thái bị tính là node lỗi.

| Điểm | Hành vi | Code |
|---|---|---|
| Ghi trước khi gửi | `propose` (PRE-PREPARE), `onPrePrepare` (PREPARE), `_evaluatePrepare` (khoá + COMMIT): kiểm tra `_canSign` → ghi `lastSigned` → `_persist()` → **rồi mới** gửi. Ghi lỗi → không gửi phiếu (`PERSIST_FAILED`, propose ném lỗi). `_enterView` cũng ghi (view + NEW-VIEW); lỗi ở đây chỉ ảnh hưởng liveness | `PBFTService._persist`, `_canSign`, `_recordSigned` |
| Chặn ký mâu thuẫn | Cùng (view, sequence) khác digest, hoặc vị trí lùi so với phiếu đã ký → từ chối (`CONFLICTS_WITH_SIGNED_VOTE`) | `_canSign` |
| Ghi atomic | File tạm cùng thư mục → `fsync` → `rename` → `fsync` thư mục (Windows bỏ qua bước cuối). Đồng bộ để chắc chắn dữ liệu đã trên đĩa trước khi gửi | `utils/helper.js` `writeFileAtomicSync`; `BlockchainStorage.saveConsensusStateSync` |
| Nạp khi khởi động | Trong constructor `PBFTNode`, trước khi xử lý thông điệp: `loadConsensusStateSync` → `restorePersistentState`. Không có file → node mới. **File hỏng → dừng khởi động** (không chạy tiếp với trạng thái trống). File của node khác → dừng. `sequence` không lùi dưới phiếu đã ký nên Primary khởi động lại không đề xuất trùng | `PBFTNode` constructor, `PBFTService.restorePersistentState` |
| Phân tầng | L2 chỉ gọi callback `onPersistState` (do PBFTNode gắn), không import L1 → không thêm cạnh | `setCallbacks` |

**Lưu trữ dữ liệu của node (v3.1):** dữ liệu sổ cái nằm trong SQLite (T-57, 2026-10-24, `better-sqlite3`); khóa và trạng thái đồng thuận là file JSON ghi atomic qua `src/utils/helper.js` (O-19 / O-21 / O-22). `better-sqlite3` là package ngoài, analyzer chỉ đếm import nội bộ → vẫn 46 module (39 cạnh lúc đó; 38 từ D2).

| Dữ liệu | Lưu ở | Ghi | Đọc khi khởi động |
|---|---|---|---|
| Chuỗi khối | `chain.db`, bảng `blocks(idx, hash, data)` — mỗi khối một dòng | 1 transaction mỗi lần lưu: chỉ ghi khối mới + khối đỉnh cũ (có thể vừa được bổ sung trường ngoài hash, vd. `appHash`) + dòng có hash khác; chuỗi ngắn đi thì xoá dòng thừa. O(1) với chuỗi chỉ nối thêm | `SELECT … ORDER BY idx` |
| state, mempool, wallets, nodes | `chain.db`, bảng `kv(key, value)` | `INSERT OR REPLACE` | Chưa có → mặc định như trước |
| — | `chain.db` | `journal_mode = WAL`, `synchronous = FULL`: mỗi transaction fsync khi commit (bền như bản ghi atomic O-19) | Mở DB chạy `quick_check`; DB hỏng (`SQLITE_CORRUPT` / `SQLITE_NOTADB`) → đổi tên `chain.db*` thành `.corrupt-<thời điểm>`, log lỗi, tạo DB rỗng → node đồng bộ lại chuỗi từ peer (qua commit certificate) |
| File JSON của bản trước T-57 (`blocks.json`, `mempool.json`, `state.json`, `wallets.json`, `nodes.json`) | — | — | Lần mở đầu: nhập vào `chain.db` nếu bảng còn trống, đổi tên `<file>.migrated`; JSON hỏng → `.corrupt-*`, không nhập |
| `consensus-state.json` (O-22) | File | `writeFileAtomicSync` (đồng bộ, trước khi gửi phiếu) | Hỏng → node **dừng** (không cách ly, vì chạy tiếp với trạng thái trống là lỗi O-22). Để riêng khỏi `chain.db` vì chính sách hỏng khác nhau: sổ cái lấy lại được từ peer, khoá / phiếu đã ký thì không |
| `node-key.json` | File | `writeFileAtomicSync`, quyền `0o600` | Như trước (O-02): không dùng được → đổi tên `.invalid-*`, sinh khóa mới |
| Ví `<tên>.json`, `<tên>_stealth.json` (`WalletService`) | File | `writeFileAtomic` | Như trước |

`Blockchain.addBlock` không còn tự lưu (O-20); mọi caller tự `await saveToStorage()`. `better-sqlite3` đồng bộ nên các lần ghi vào `chain.db` không chen nhau. Giới hạn còn lại: `blocks` và `kv('state')` ghi ở 2 lời gọi (2 transaction) — `state` chỉ là bản tóm tắt, chuỗi khối là nguồn duy nhất để dựng lại state (replay). `BlockchainStorage.close()` đóng DB (test, `clearAll`).

Chi phí: mỗi node ghi đồng bộ 2 lần mỗi khối (PREPARE, COMMIT; Primary: PRE-PREPARE, COMMIT) và 1 lần mỗi lần đổi view; ghi chặn event loop trong lúc `fsync`. Xóa cả `data/<nodeId>/` vẫn làm node mất trạng thái (coi là node lỗi theo mô hình của bài báo).

### 8.10 Weighted Quorum – Weight Snapshot Pattern (tùy chọn)

- Primary tính `weightSnapshot` tại độ cao `block.index − 1 − WEIGHT_SNAPSHOT_DELAY` và ghi vào khối (nằm trong hash).
- Backup **tự tính lại** và từ chối nếu lệch (`WEIGHT_SNAPSHOT_MISMATCH`), kể cả khi cờ quorum trọng số đang tắt.
- Snapshot được dựng tăng dần có cache (`BatteryStateStore.getSnapshotAtHeight`).
- Quorum chỉ dùng trọng số khi `WEIGHTED_QUORUM_ENABLED = true`. Lý do tắt mặc định: trọng số chia theo chủ pin (`ownerNodeId`), không theo validator, nên có thể làm mọi validator có trọng số 0 hoặc một validator một mình đạt quorum.

---

## 9. Các Quyết Định Thiết Kế Chính

### 9.1 Balance = Blockchain, không phải File

> **Quyết định:** Balance tính từ `blockchain.calculateBalance(address)` — ledger là source of truth duy nhất.

WalletService nhận `blockchain` qua constructor (DI), không lưu balance trong file JSON.

### 9.2 Dependency Injection xuyên suốt

```javascript
// WalletService nhận blockchain qua constructor, không dùng global
new WalletService(nodeId, gossipService, mempool)

// PBFTService inject vào PBFTNode qua constructor
new PBFTService({ nodeId, cryptoService, totalNodes, viewTimeout })
```

Lợi ích: dễ test (mock), dễ swap implementation, tránh circular dependency.

### 9.3 Route Separation – Domain per File

`BlockchainNode.setupApiRoutes()` trước đây chứa 148 dòng inline routes. Sau refactor: 7 file riêng theo domain, mỗi file nhận dependencies cần thiết qua tham số.

### 9.4 Config tập trung tại global.js

```javascript
// src/config/global.js — nguồn duy nhất cho tất cả constants
MINING:   { DEFAULT_DIFFICULTY: 4 }
PBFT:     { VIEW_TIMEOUT_MS: 2000 }   // benchmark; VANET thực: 10000+
METRICS:  { TPS_WINDOW_MS: 10000 }
```

Trước đây có 3 nơi dùng giá trị khác nhau (3 và 4) gây inconsistency.

### 9.5 GossipService là Mediator, không phải Caller

GossipService không gọi WalletService trực tiếp. BlockchainNode là mediator giữa hai service này — tránh circular dependency `GossipService → WalletService → GossipService`.

---

## 10. Deprecated Components

> [!WARNING]
> Các component dưới đây được giữ lại để backward-compatibility nhưng **không dùng trong code mới**.

| Component | Vị trí | Lý do deprecated | Thay thế bằng |
|---|---|---|---|
| `Block.nonce` | [block.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/block.js) | Chỉ dùng trong PoW puzzle | Không có (PBFT không cần nonce) |
| `Blockchain.generateHash()` | [blockchain.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js) | PoW mining loop | Block hash set bởi Primary sau PBFT commit |
| `validateSingleBlock(mode='pow')` | [blockchain.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js) | Kiểm tra PoW hash prefix | `validateSingleBlock(mode='pbft')` |
| `getState().consensusMechanism='PoW'` | [blockchain.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/blockchain.js) | Giá trị cũ | Trả về `'PBFT (PoW deprecated)'` |
| `WalletService.updateBalance()` | [walletService.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/walletService.js) | Lưu balance vào file JSON | `blockchain.calculateBalance(address)` |
| **MiningNode** | [miningNode.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/miningNode.js) | Node chuyên PoW mining | `PBFTNode.proposeBlock()` |

**Lý do giữ lại (không xóa):**
- Genesis block ở mọi node vẫn dùng `generateHash()` để tạo hash PoW hợp lệ ban đầu
- Nhiều tests cũ dựa vào PoW logic để kiểm tra chain integrity
- `validateSingleBlock(mode='pow')` vẫn được dùng trong một số route tests

---

## 11. Điểm Kỹ Thuật Cần Xác Nhận – Verified từ Source Code

> Phần này trả lời các câu hỏi kỹ thuật sâu được xác nhận trực tiếp từ code. Cập nhật 2026-02-27.

### 11.1 TX.to trong Stealth TX – EC Point hay Hash?

**EC point compressed hex (66 hex chars) – KHÔNG phải hash.**

```javascript
// stealthService.js generateOTA:
const OTA = tG.add(P);
return { oneTimeAddress: OTA.toHex(true) }  // '02...' hoặc '03...', 33 bytes = 66 hex

// scanTransactions – so sánh string trực tiếp:
const candidateOTA = tG.add(P).toHex(true);
if (candidateOTA === tx.to) { ... }  // KHÔNG hash trước khi so sánh
```

API response: `"to": "02abc123..."` (66 hex chars, compressed secp256k1 point).

---

### 11.2 commitProofs[i].signature – Ký trên Field Nào?

```javascript
// pbftService.js – onPrepare() gửi COMMIT message:
const commitPayload = JSON.stringify({ type: 'COMMIT', view, sequence, blockHash });
commitMsg.signature = myPrivKey ? this.signPayload(commitPayload, myPrivKey) : null;

// onCommit() – verify khi nhận:
const payload = JSON.stringify({ type: 'COMMIT', view, sequence, blockHash });
this.verifyPayload(payload, signature, senderPubKey);
```

`commitProofs[i].signature` = ECDSA_sign(`'{"type":"COMMIT","view":v,"sequence":s,"blockHash":"..."}'`, nodePrivKey).
**Không ký trên block content** — đúng thiết kế vì block chưa final tại thời điểm COMMIT.

---

### 11.3 TX.hash và TX.signature – Công Thức Chính Xác (v2.2)

```
Bước 1: Hash content TX (hash-then-sign standard – v2.2):
  data = JSON.stringify({ from, to, amount, timestamp })   ← 4 fields, KHÔNG include ephemeralPubKey
  tx.hash = SHA-256(data)                                   ← 64 hex chars, stable trước/sau ký

Bước 2: Ký trên hash:
  tx.signature = ECDSA_sign(tx.hash, senderPrivKey)         ← SHA256withECDSA, base64
```

> `tx.hash` là fingerprint thuần của **content** TX — ổn định, không đổi khi thêm signature.
> `tx.signature` chứng minh người ký biết private key tương ứng với nội dung đã hash.
> **ephemeralPubKey không tham gia vào hash hay signature.** Hash unique vì `tx.to` khác nhau (OTA hex ≠ regular address).

---

### 11.4 blockHash – Include hay Exclude commitProofs?

**Exclude commitProofs.** Xác nhận từ `computeBlockHash()` (shared utility v2.3):

```javascript
// src/utils/blockHash.js – single source of truth (v2.3)
JSON.stringify({
    index,
    previousHash,
    merkleRoot,          // '' nếu không có
    timestamp,
    transactions,        // [] nếu không có
    weightSnapshot,      // ★ Fix A: CS weights tại propose time (null nếu equal-weight)
    weightSnapshotHeight // ★ Fix A: block height của snapshot (null nếu equal-weight)
})
// KHÔNG include: commitProofs, view, sequence, proposer
// commitProofs được gắn vào block SAU khi đủ 2f+1 COMMIT votes → không phải part of block identity
```

`pbftService._hashBlock()` là thin wrapper gọi `computeBlockHash()`. `blockchain.validatePeerBlocksPBFT()` cũng dùng cùng hàm này để recompute và so sánh với `block.hash` trước khi verify signatures (v2.3 fix).

**Hệ quả:** Hai blocks với commitProofs khác nhau có cùng `block.hash`. commitProofs là *proof of consensus*, không phải *part of block identity*.

---

### 11.5 messageTTL 60s – Edge Case Partition Recovery

Khi messages relay lại sau > 60s: entries đã bị xóa → messages được xử lý lại.
- PBFT messages: bị reject bởi `view !== this.view` check (stale view) → **safe**
- NEW_BLOCK/NEW_TRANSACTION: được xử lý lại → mempool dedup ngăn duplicate → **safe**

**Không phải limitation.** TTL cleanup là feature (T3), không phải bug. Partition recovery lấy lại khả năng process messages.

---

### 11.6 CONSENSUS_VOTE/PROPOSAL – Legacy, Không Dùng

```javascript
// broadcastService.js MESSAGE_TYPES:
CONSENSUS_VOTE: 'CONSENSUS_VOTE',         // ← Legacy – không có handler nào gọi
CONSENSUS_PROPOSAL: 'CONSENSUS_PROPOSAL', // ← Legacy – placeholder từ thiết kế ban đầu
PBFT_MESSAGE: 'PBFT_MESSAGE'              // ← Active – PBFTNode._broadcastPBFTMessage()
```

PBFT code chỉ dùng `PBFT_MESSAGE`. Hai types kia giữ lại cho extensibility.

---

### 11.7 POST /blockchain/sync trên PBFTNode – Dùng Logic Nào?

**PoW-style validation (`validatePeerBlocks`), KHÔNG phải PBFT validation.**

```javascript
// Route bind vào blockchain instance, không phải node:
POST /blockchain/sync → blockchain.syncWithPeerData(peerBlocks)
                      → blockchain.validatePeerBlocks()   ← PoW chain linkage only

// PBFTNode.syncOnStartup() là code path hoàn toàn khác:
PBFTNode.syncOnStartup() → fetch peers → validatePeerBlocksPBFT()  ← PBFT verify
```

> [!WARNING]
> **Security concern cho prototype:** `POST /blockchain/sync` trên PBFTNode
> không verify commitProofs vì route bind vào `blockchain` object, không phải `node` object.
> PBFTNode không override được route handler này.
> **Recommendation:** Chỉ dùng `syncOnStartup()` (auto-sync) cho PBFT nodes.
> Endpoint `/blockchain/sync` nên được disable hoặc guard trên PBFTNode trong production.

---

### 11.8 Auto-proposal Loop – isPrimary() Check

**isPrimary() được check trước mỗi propose trong loop – đúng.**

```javascript
// pbftNode.js startAutoProposal():
this._autoProposalTimer = setInterval(async () => {
    if (!this.pbftService.isPrimary()) return;  // ← check trước
    if (this.pbftService.isActive) return;       // ← không double-propose
    const txs = this.mempool?.getTransactions?.(txThreshold) ?? [];
    if (txs.length >= txThreshold) {
        await this.proposeBlock();
    }
}, intervalMs);
```

Sau view change: node mất Primary status → `isPrimary()` = false → loop tự động dừng propose.
Node mới trở thành Primary → `isPrimary()` = true → loop tiếp tục. **Không cần dừng/restart loop.**

---

### 11.9 Battery TX Types – Cấu Trúc Đầy Đủ

Tất cả battery operations được ghi vào blockchain thông qua **typed transactions** — dùng lại cơ sở hạ tầng TX hiện có, chỉ thêm fields `txType` và `batteryData`.

```javascript
// TX với battery extension fields:
{
  from:          string,    // nodeId của bên gửi (station hoặc vehicle)
  to:            string,    // nodeId của bên nhận
  amount:        0,         // Luôn 0 cho battery operations (không transfer coin)
  timestamp:     number,
  hash:          string,    // SHA-256 của {from,to,amount,timestamp}
  signature:     string,    // ECDSA_sign(hash, senderPrivKey)
  txType:        string,    // ★ Battery extension: xem TX_TYPE enum bên dưới
  batteryData:   Object,    // ★ Battery extension: payload tùy theo txType
}
```

| `txType` | Ai ký | Mô tả | `batteryData` fields |
|---|---|---|---|
| `BATTERY_MINT` | Station | Đăng ký battery NFT mới | `batteryId, ownerNodeId, nominalCapacity, maxCycle, manufacturer, initialCycleCount, initialHealthScore` |
| `BATTERY_DEPOSIT` | Station | Vehicle gửi pin vào station | `batteryId, stationNodeId, slotId` |
| `BATTERY_RENT` | Station | Xe thuê pin từ station | `batteryId, renterNodeId, stationNodeId` |
| `BATTERY_RETURN` | Station | Xe/station trả pin | `batteryId, stationNodeId` |
| `BATTERY_MEASURE` | Station | Station đo cycleCount + health | `batteryId, cycleCount, healthScore, measuredAt` |
| `BATTERY_SLASH` | Station | Báo cáo fraud (cycleCount giảm) → mark `isSlashed=true` on-chain | `batteryId, reporterNodeId, fraudCycle, trueCycle` |

**Invariant bất biến:** `cycleCount` trong `BATTERY_MEASURE` MONOTONIC NON-DECREASING. Enforce tại 2 nơi:
1. `blockchain.validateSingleBlock()` — dùng `batteryStateStore.getBattery()` O(1) ★ Fix D
2. `blockchain.validatePeerBlocksPBFT()` — dùng accumulated Map khi sync từ peer ★ Fix C

---

### 11.10 BatteryStateStore – Index Pattern

`BatteryStateStore` là **derived state index** (không phải source of truth). Source of truth là `blockchain.blocks`.

```
blockchain.blocks → applyBlock() incremental → BatteryStateStore (in-memory)
                                                 ├── batteries: Map<batteryId, BatteryNFT>
                                                 └── ownerIndex: Map<nodeId, Set<batteryId>>
```

| Operation | Complexity | Trước Fix D |
|---|---|---|
| `getBattery(batteryId)` | O(1) | O(N × txs/block) |
| `getBatteriesByOwner(nodeId)` | O(k) | O(N × txs/block) |
| `applyBlock(block)` — incremental update | O(txs per block) | — |

**Idempotent guard:** `lastAppliedHeight` đảm bảo cùng block không bị apply 2 lần.

**Restart recovery:** `blockchain.restoreFromStorage()` rebuild store bằng cách iterate qua toàn bộ `blockchain.blocks` (replay).

---

### 11.11 Weight Snapshot – Cơ Chế và Tham Số

**Vấn đề gốc (trước Fix A):** `normalizeWeights()` tính realtime → mỗi validator tính tại thời điểm khác nhau → bảng weights không đồng nhất → weighted quorum không thể đạt được dù tổng weight đủ.

**Giải pháp:** Primary embed snapshot tại `height = blocks.length - 1 - WEIGHT_SNAPSHOT_DELAY` vào block header. Snapshot tham gia vào block hash → tamper-proof.

```
block.weightSnapshot       = { "node-3001": 0.6, "node-3002": 0.4 }  // normalized, tổng = 1.0
block.weightSnapshotHeight = 15                                        // WEIGHT_SNAPSHOT_DELAY = 10
```

| Tham số | Giá trị mặc định | Ý nghĩa |
|---|---|---|
| `WEIGHT_SNAPSHOT_DELAY` | 10 | Số blocks lag. Đủ thời gian để snapshot đã được sync trên toàn mạng |
| `WEIGHTED_QUORUM` | 2/3 | Ngưỡng tổng weight để đạt quorum (thay vì count 2f+1) |
| `EQUAL_WEIGHT_FALLBACK` | true | Khi tất cả CS=0 → equal weight, đảm bảo liveness (mạng mới) |

**Lỗ hổng 14:** `WEIGHT_SNAPSHOT_DELAY = 10` phù hợp localhost benchmark (latency ~1ms). VANET thực tế (latency 50-200ms) cần tune lại.

---

### 11.12 CS Certificate Handoff – Cơ Chế và Giới Hạn

Khi vehicle di chuyển sang zone mới (RSU mới), vehicle chưa có on-chain batteries tại zone đó → NodeCS = 0 → bị xem như node mới, mất ảnh hưởng voting.

**Giải pháp handoff:**
1. Vehicle export signed CS certificate từ zone cũ: `GET /pbft/cs-certificate`
2. Zone mới verify và import: `cooperationService.importExternalCS(nodeId, certCS, issuerId)`
3. External CS bị **cap tại 0.3** (Fix B) — chống Byzantine RSU cấp CS vô hạn

```
Security reasoning:
  4 validators, each honest node ~25% weight
  External node (capped 0.3) → weight ≈ 0.3/1.3 ≈ 23%
  Không thể đơn độc qua quorum 2/3 = 66.7%
```

**Trạng thái hiện tại:** Đã implement đầy đủ (2026-04-02). Endpoint `GET /pbft/cs-certificate` xuất signed cert. `importExternalCS()` trong CooperationService import cert với cap 0.3. `PBFTNode._exchangeCSCertificates(peers)` tự động fetch cert từ tất cả peers trong `syncOnStartup()` (Bước 0b, sau `_exchangePeerPublicKeys` để dùng peerPublicKeys verify ECDSA). CS Handoff hoạt động tự động khi vehicle join zone mới.

**Lỗ hổng 16:** Sau 5 phút cert hết hạn → external CS về 0 → equal weight fallback. Không mất liveness nhưng mất ảnh hưởng voting.

---

### 11.13 KNOWN_VALIDATORS – Cấu Hình Bắt Buộc Trước Deploy

```javascript
// src/config/global.js (v3.0)
POC_BFT: {
    KNOWN_VALIDATORS: { '1': null, '2': null, '3': null, '4': null }
}
```

**v3.0:** đây là **whitelist validator bắt buộc** và là nguồn duy nhất của ánh xạ nodeId → index (§8.2). Code chỉ đọc `Object.keys()`; public key để `null` vì khóa được trao đổi lúc chạy qua `GET /pbft/publicKey`.

**Ràng buộc** (kiểm tra trong constructor `PBFTService`, sai thì node không khởi động):
1. Danh sách không rỗng.
2. Số phần tử = `totalNodes` (`--total-nodes`, mặc định 4).
3. nodeId của node (`--id`) thuộc danh sách.

**Đổi tên/số lượng validator:** sửa danh sách trên cho mọi node, rồi khởi động lại cả cụm. Thứ tự luân phiên primary đi theo thứ tự đã sắp của danh sách.

Đây là **lỗ hổng mở #13B** — cần giải quyết trước benchmark chính thức.
