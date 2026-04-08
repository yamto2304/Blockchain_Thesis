# 🏗️ VANET Blockchain Foundation – Kiến Trúc Hệ Thống

> **Trạng thái:** Đang refactor – v2.4 Architecture Review (6-layer separation).  
> **Cập nhật lần cuối:** 2026-04-09  
> **Phiên bản:** 2.4.0-dev (Bước 4/7 hoàn thành — PBFTService refactored sang executionInterface duck-type)

---

## 1. Tổng Quan

**VANET Blockchain Foundation** là nền tảng blockchain P2P phục vụ nghiên cứu trong môi trường **VANET (Vehicular Ad-hoc Network)**. Hai tính năng thesis cốt lõi đã hoàn thành:

| Thuộc tính | Giá trị |
|---|---|
| **Ngôn ngữ** | Node.js (CommonJS) |
| **Framework** | Express.js 5.x |
| **Mật mã** | ECDSA secp256k1, SHA-256, ECDH (@noble/secp256k1) |
| **Storage** | JSON file-based (prototype) |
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
│  src/core/ — đang dọn dẹp 🔄               │
│  Block  Blockchain  Merkle  SortedMempool   │
│  BlockchainStorage  calculateBalance()      │
│  (BatteryStateStore, SmartContractEngine,   │
│   BatteryNFT, ContractRegistry sẽ được      │
│   chuyển sang L3 ở Bước 2)                  │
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
- L1 (Core) không phụ thuộc L3 (Execution) — IS-3.

### 2.2 Kiến trúc hiện tại (As-Is — v2.3.1, trước v2.4)

```
┌──────────────────────────────────────────────┐
│  Layer 4 – API Layer  (src/routes/)          │
└───────────────────┬──────────────────────────┘
                    │
┌───────────────────▼──────────────────────────┐
│  Layer 3 – Consensus Layer (src/consensus/)  │
│  ✅ IS-1 FIXED (Bước 4): pbftService chỉ    │
│    biết executionInterface duck-type         │
│    { processProposal, finalizeBlock }        │
└───────────────────┬──────────────────────────┘
                    │
┌───────────────────▼──────────────────────────┐
│  Contract Layer (src/contract/)              │
│  ★ VI PHẠM IS-4: "floating layer",          │
│    không thuộc rõ layer nào                  │
└───────────────────┬──────────────────────────┘
                    │
┌───────────────────▼──────────────────────────┐
│  Layer 2 – Service Layer (src/service/)      │
└───────────────────┬──────────────────────────┘
                    │
┌───────────────────▼──────────────────────────┐
│  Layer 1 – Core Layer (src/core/)            │
│  ★ VI PHẠM IS-2: chứa SmartContractEngine,  │
│    BatteryNFT, BatteryStateStore,            │
│    ContractRegistry — thuộc Execution Layer  │
│  ★ VI PHẠM IS-3: blockchain.js phụ thuộc    │
│    BatteryStateStore (execution concern)     │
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

```
Foundation/
├── app.js                        ← Entry point (khởi động BlockchainNode / PBFTNode)
├── src/
│   ├── config/
│   │   └── global.js             ← Centralized config: difficulty, ports, genesis hash,
│   │                                PBFT.VIEW_TIMEOUT_MS, METRICS.TPS_WINDOW_MS
│   ├── consensus/
│   │   └── pbftService.js        ← PoC-BFT state machine (weighted PBFT, Fix A: weightSnapshot in hash)
│   │                                [v2.4 🔄] sẽ refactor dùng executionInterface thay contractEngine
│   ├── contract/                   ← [v2.3.1] Application-level smart contracts
│   │   ├── batteryNFTContract.js ← [v2.4 🔄] sẽ chuyển → src/execution/contracts/
│   │   └── batterySchema.js      ← [v2.4 🔄] sẽ chuyển → src/execution/contracts/
│   ├── core/
│   │   ├── blockchain.js         ← Blockchain + calculateBalance() + validateSingleBlock()
│   │   │                            + validatePeerBlocks() + validatePeerBlocksPBFT() (Fix C+D)
│   │   │                            [v2.4 🔄] sẽ xóa BatteryStateStore dependency (IS-3)
│   │   ├── batteryStateStore.js  ← [v2.3] O(1) derived state  [v2.4 🔄] → execution/
│   │   ├── batteryNFT.js         ← [v2.3] TX_TYPE enum + factory  [v2.4 🔄] → execution/
│   │   ├── contractRegistry.js   ← [v2.3.1] Map txType → contract  [v2.4 🔄] → execution/
│   │   ├── smartContractEngine.js ← [v2.3.1] Dispatcher + ContractError  [v2.4 🔄] → execution/
│   │   ├── block.js              ← Block structure + Merkle root + PBFT fields (view/seq/proposer/commitProofs)
│   │   ├── merkle.js             ← getMerkleProof() + verifyMerkleProof()
│   │   ├── sortedMempool.js      ← Time-ordered mempool (FIFO by timestamp, max 10k TX, 1h expiry)
│   │   ├── transaction.js        ← TX factory: isAnonymous, ephemeralPubKey, submittedAt/committedAt
│   │   └── blockchainStorage.js  ← JSON file persistence
│   ├── execution/                  ← [v2.4 ✅ NEW — Bước 1] L3 Execution & State Machine Layer
│   │   ├── executionEngine.js    ← ExecutionEngine: processProposal(), finalizeBlock(), rebuildState()
│   │   │                            Interface giữa L2 Consensus và L3 Execution (tương đương Cosmos ABCI)
│   │   ├── index.js              ← Public API exports cho toàn bộ L3
│   │   └── contracts/            ← (trống — chờ Bước 2: T-07 move batteryNFTContract + batterySchema)
│   ├── network/broadcast/
│   │   ├── interfaces/
│   │   │   └── broadcastService.js ← Abstract class + MESSAGE_TYPES enum (bao gồm PBFT_MESSAGE)
│   │   └── protocols/gossip/
│   │       └── gossipService.js  ← P2P gossip: broadcast, dedup (TTL Map), heartbeat, peer health
│   ├── node/
│   │   ├── blockchainNode.js     ← Full node: Express server, routes, syncOnStartup, gossip
│   │   ├── pbftNode.js           ← PBFT node: DI PBFTService, syncOnStartup (key-exchange + CS-handoff), setupGossipListeners override
│   │   ├── stationNode.js        ← [v2.3 NEW] Station oracle: CooperationService inject, battery ops
│   │   ├── lightNode.js          ← Light node
│   │   └── miningNode.js         ← @deprecated (PoW only)
│   ├── routes/                   ← 9 domain route files (v2.3 +2)
│   │   ├── blockchain.js         ← Blockchain data + Light Client APIs + Merkle proof + Sync
│   │   ├── wallet.js             ← Wallet CRUD + Transaction + Stealth Address
│   │   ├── pbft.js               ← PBFT protocol routes (/cs-certificate, /consensus-mode added v2.3)
│   │   ├── battery.js            ← [v2.3 NEW] Battery NFT REST API (8 endpoints)
│   │   ├── station.js            ← [v2.3 NEW] Station-specific REST API (4 endpoints: slots, batteries, receive, release)
│   │   ├── gossip.js             ← P2P network management
│   │   ├── mempool.js            ← Mempool query
│   │   ├── health.js             ← Health check + /metrics benchmark + database info
│   │   └── nodes.js              ← Node/peer registry
│   ├── service/
│   │   ├── walletService.js      ← Key management + Stealth Wallet; inject blockchain qua DI
│   │   ├── cryptoService.js      ← ECDSA secp256k1, SHA-256, sign/verify
│   │   ├── cooperationService.js ← [v2.3 NEW] CS computation + cert (Fix A+B)
│   │   └── stealthService.js     ← ECDH OTA: generateOTA, scanTransactions, derivePrivKey
│   └── utils/
│       ├── logger.js             ← logInfo / logError / logWarning (timestamp prefix)
│       └── blockHash.js          ← computeBlockHash() – PBFT block hash (v2.3: Fix A, +weightSnapshot)
├── test/
│   ├── consensus/
│   │   ├── pbftService.test.js      ← 21 tests PBFT state machine
│   │   └── weightedPBFT.test.js     ← [v2.3 NEW] 9 tests weighted quorum + Fix A
│   ├── contract/                          ← [v2.3.1 NEW]
│   │   └── batteryContract.test.js        ← 11 tests BatteryNFTContract (pure fn, business rules)
│   ├── core/
│   │   ├── blockchain.balance.test.js     ← 13 tests balance
│   │   ├── blockchain.pbftSync.test.js    ← 6 tests validatePeerBlocksPBFT T1–T6 (hash recomputation, v2.3)
│   │   ├── batteryStateStore.test.js      ← [v2.3] 7 tests; [v2.3.1] +3 applyStateChange tests → tổng 10 tests
│   │   ├── batteryNFT.test.js             ← [v2.3.1 REWRITE] 6 tests TX_TYPE enum + factory interface
│   │   ├── contractEngine.test.js         ← [v2.3.1 NEW] 10 tests Registry + Engine
│   │   └── block.merkleRoot.test.js       ← 5 tests Merkle
│   ├── node/
│   │   ├── syncOnStartup.test.js          ← 6 tests auto-sync
│   │   ├── resolve.test.js                ← 4 tests chain resolve
│   │   └── block.lightNode.test.js        ← ~5 tests light node
│   ├── routes/blockchain.routes.test.js   ← 15 tests API routes
│   └── service/
│       ├── cooperationService.test.js     ← [v2.3 NEW] 16 tests CS computation + Fix B
│       ├── gossipService.test.js          ← 27 tests gossip
│       └── stealthService.test.js         ← 14 tests stealth address
├── requirement/
│   ├── STATUS.md                   ← Done/pending tracker
│   ├── v2.0/                       ← Spec v2.0 (PBFT baseline)
│   ├── v2.1/                       ← Spec v2.1 (hardening)
│   ├── v2.2/                       ← Spec v2.2 (TX hash/sign refactor)
│   ├── v2.3/                       ← Spec v2.3 (PoC-BFT, bản hiện tại)
│   │   ├── task.md                 ← Task list đầy đủ v2.3
│   │   ├── poc_bft_implementation_spec.md
│   │   └── poc_bft_implementation_spec_v2.md (bản ưu tiên)
│   └── v2.4/                       ← [NEW] Spec v2.4 (Architecture Review — 6-layer refactor)
│       ├── Blockchain_Architecture_Review_v2.4.docx ← Requirement gốc
│       └── task_list.md            ← 18 tasks theo thứ tự thực hiện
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
  previousHash: string,          // SHA-256 hash của block trước
  hash:         string,          // SHA-256(block.key) — xem §6.2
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
  }> | undefined                       // undefined = block cũ (pre-v2.3.1), fallback parse TX
}
```

### 6.2 Block Hash – Hai Code Paths

> [!IMPORTANT]
> **Có hai cách tính block hash — chỉ PBFT path được dùng cho consensus:**

| Path | Dùng cho | Hàm | Input |
|---|---|---|---|
| **PoW path** (deprecated) | Genesis block | `blockchain.generateHash()` → `sha256(block.key)` | `JSON.stringify(txs) + index + prevHash + nonce + timestamp + merkleRoot [+ pbft suffix]` |
| **PBFT/PoC-BFT path** (active) | Tất cả PBFT blocks | `computeBlockHash()` (`src/utils/blockHash.js`) | `JSON.stringify({index, previousHash, merkleRoot, timestamp, transactions, weightSnapshot, weightSnapshotHeight, contractResults})` |

`computeBlockHash()` là **single source of truth** cho PBFT block hash (v2.3) — dùng chung bởi:
- `pbftService._hashBlock()` (ký/verify consensus messages)
- `blockchain.validatePeerBlocksPBFT()` (recompute + verify khi sync)

**★ Fix A (v2.3):** `weightSnapshot` + `weightSnapshotHeight` tham gia vào hash. Nếu Primary fake snapshot, block.hash không khớp → validators reject tại `onPrePrepare()`. Null-safe: backward compatible với blocks cũ.

**`commitProofs` không tham gia vào hash.** Hash được tính tại PRE-PREPARE (trước khi có votes). commitProofs được gắn vào block *sau* khi đủ 2f+1 COMMIT votes — là metadata phục vụ sync validation.

**`contractResults` THAM GIA vào hash.** ★ v2.3.1 — Đây là thay đổi thiết kế quan trọng: nếu không vào hash, Primary có thể gắn `contractResults` tùy ý mà backup không detect được. Khi vào hash → Primary tính sai contract output → hash không khớp với kết quả backup tự tính → backup reject tại bước verify hash trong `onPrePrepare()`. Được normalize trước khi hash: chỉ lấy `{ txHash, stateChange, events }` theo thứ tự cố định. Khi restart, `BatteryStateStore` rebuild qua `applyBlock()` → đọc `contractResults` nếu có, fallback parse TX nếu không.

**Thứ tự thời gian:**
```
Primary tạo block → contractEngine.executeBlock() → block.contractResults = [...]
  → computeBlockHash(block)  ← contractResults VÀO HASH
  → ký PRE-PREPARE
  → mỗi backup: re-execute contract → verify match → verify hash → gửi PREPARE
  → đủ 2f+1 PREPARE + COMMIT → block.commitProofs = [{nodeId:'node-1',signature:'...'}, ...]
  → blockchain.addBlock() lưu block vào chain → applyStateChange() cập nhật state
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

> **Lý do tên "Sorted":** Đề cập đến cơ chế internal (luôn duy trì sorted array), không phải chính sách priority. Trong báo cáo luận văn nên dùng: "time-ordered mempool (FIFO by submission timestamp)".

### 6.4 Transaction Object – Tất Cả Fields

```javascript
{
  from:          string,    // SHA-256(senderPublicKey)
  to:            string,    // SHA-256(receiverPublicKey) hoặc OTA nếu stealth TX
  amount:        number,
  timestamp:     number,    // Unix ms khi tạo TX
  submittedAt:   number,    // Set ngay khi createTransaction() được gọi (= lúc client submit)
  committedAt:   number|null, // null → set = block.timestamp khi _handlePBFTCommit()
  signature:     string,    // ECDSA secp256k1 (hex)
  hash:          string,    // SHA-256 của TX fields
  // Stealth-only fields (omitted nếu không phải stealth TX)
  isAnonymous:   true,
  ephemeralPubKey: string   // R = r×G, compressed 33 bytes → 66 hex chars
}
```

**Latency measurement:** `committedAt - submittedAt` = end-to-end latency từ góc client, bao gồm mempool waiting time + PBFT consensus time.

### 6.5 TX Hash và Signature – Chi Tiết Chính Xác

```
[1] Hash TX trước (hash-then-sign – v2.2):
    data = JSON.stringify({ from, to, amount, timestamp })    ← 4 fields, KHÔNG include signature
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

## 8. PBFT – Chi Tiết Cơ Chế

### 8.1 Message Deduplication

Mỗi message được track bằng key: `"TYPE:view:seq:nodeId"`. Message đã thấy → reject ngay, không xử lý lại.

| Loại message | Xử lý |
|---|---|
| Duplicate (cùng key) | Reject ngay |
| Stale view (view < current view) | Reject |
| **Future view (view > current view)** | **Buffer trong `messageBuffer` Map** (T2) |

**Sau View Change:** `_flushBufferedMessages(newView)` replay tất cả messages đã buffer cho view mới.

### 8.2 View Change – Ai Trigger, Khi Nào

- **Bất kỳ node nào** (kể cả Primary) có thể trigger view change khi timer hết hạn
- Timer start tại: `propose()` (Primary) và `onPrePrepare()` (Backup)
- Timer stop khi: đủ 2f+1 PREPARE votes (PREPARED state)
- Primary được xác định: `primary_index = view mod totalNodes` (round-robin)

```
Primary fail → backups timeout → gửi VIEW-CHANGE (newView = view+1)
→ đủ 2f+1 VIEW-CHANGE → view tăng → Primary mới = nodes[newView mod n]
→ _resetRoundState() → pendingBlock = null
→ **Nếu Primary mới + mempool có TX: auto-propose ngay (T4)**
→ Nếu mempool rỗng: Primary mới chờ proposeBlock() tiếp theo
```

> Transactions từ block cũ vẫn còn trong mempool → không bị mất, sẽ vào block tiếp theo.

### 8.3 Block Proposal Trigger

`proposeBlock()` hỗ trợ hai mode:

| Mode | Cách kích hoạt | Dùng cho |
|---|---|---|
| **Manual** | Benchmark script gọi trực tiếp vía HTTP | Đo TPS controlled throughput |
| **Auto-proposal loop** | `POST /pbft/auto-propose/start` với `{intervalMs, txThreshold}` (T5) | Production-like behavior |

```javascript
// Auto-proposal: propose mỗi intervalMs nếu là Primary + mempool ≥ threshold
node.startAutoProposal(intervalMs = 3000, txThreshold = 1);
node.stopAutoProposal();
// API equivalent:
POST /pbft/auto-propose/start  { "intervalMs": 3000, "txThreshold": 1 }
POST /pbft/auto-propose/stop
```

> [!NOTE]
> Khi benchmark dùng **manual mode**: TPS đo được là controlled throughput (script-driven), không phải max throughput của system. Cần note trong benchmark methodology.

### 8.4 Weighted Quorum – Weight Snapshot Pattern

### Why Use Snapshot at N−k Instead of Realtime?
- **Consistency**: Using a snapshot ensures all validators use the same weight table for a given block height.
- **Security**: Prevents manipulation of weights during consensus rounds.
- **Performance**: Reduces computational overhead by avoiding recalculations during runtime.

### Why Include Weight Snapshot in Block Hash?
- **Integrity**: Ensures the block hash reflects the exact state of the network at the time of proposal.
- **Validation**: Validators can independently verify the snapshot without relying on external data.

---

### 8.5 CS-based Primary Election

### Primary Election Algorithm
- **Objective**: Select the node with the highest Contribution Score (CS) as the primary.
- **Algorithm**: `primary = argmax(CS[nodeId])`.
- **Requirement**: Validators must use the `KNOWN_VALIDATORS` whitelist to ensure only trusted nodes participate.

### Why Not Use Dynamic Peer List?
- **Stability**: A fixed peer list prevents frequent changes that could disrupt consensus.
- **Security**: Reduces the risk of Sybil attacks by limiting participation to known validators.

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
// src/config/global.js
POC_BFT: {
    KNOWN_VALIDATORS: {}  // ⚠️ PHẢI điền trước khi deploy weighted PBFT
}
```

**Khi rỗng:** `isPrimary()` fallback về round-robin (backward compat). Weighted CS-based election KHÔNG hoạt động.

**Quy trình điền:**
1. Start 4 nodes
2. Lấy nodeId từ `GET /wallet/info` hoặc `GET /pbft/publicKey`
3. Điền vào `KNOWN_VALIDATORS: { "node-3001": "<pubkey>", ... }`
4. Restart tất cả nodes

Đây là **lỗ hổng mở #13B** — cần giải quyết trước benchmark chính thức.
