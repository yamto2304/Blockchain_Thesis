# Smart Contract – Tài liệu kỹ thuật

> **Dự án:** VANET Blockchain Foundation  
> **Phiên bản:** v2.4  
> **Ngày cập nhật:** 2026-04-09  
> **Scope:** Application-level Smart Contract cho Battery NFT (L3 Execution Layer)

---

## Mục lục

1. [Tổng quan và định nghĩa](#1-tổng-quan-và-định-nghĩa)
2. [Vị trí trong kiến trúc blockchain](#2-vị-trí-trong-kiến-trúc-blockchain)
3. [Công nghệ sử dụng](#3-công-nghệ-sử-dụng)
4. [Thành phần và file map](#4-thành-phần-và-file-map)
5. [Luồng xử lý (Contract Execution Flow)](#5-luồng-xử-lý-contract-execution-flow) — bao gồm 5.4 Assumptions quan trọng
6. [Business rules được enforce](#6-business-rules-được-enforce)
7. [Interface & API](#7-interface--api)
8. [Thiết kế quan trọng: Pure Function](#8-thiết-kế-quan-trọng-pure-function)
9. [Block Structure – contractResults](#9-block-structure--contractresults)
10. [Giới hạn hiện tại](#10-giới-hạn-hiện-tại)

---

## 1. Tổng quan và định nghĩa

### Smart contract là gì trong dự án này?

Smart contract theo định nghĩa gốc (Nick Szabo, 1994):
> *"A computerized transaction protocol that executes the terms of a contract automatically."*

Ba thuộc tính bắt buộc:
1. **Automation** — tự động thực thi khi điều kiện thỏa mãn, không cần bên thứ ba
2. **Determinism** — cùng input + cùng state → cùng output, trên mọi node
3. **Enforcement by consensus** — không một node đơn lẻ nào có thể bypass; 2f+1 validators phải independently verify trước khi block finalize

Implementation trong dự án đáp ứng đủ ba thuộc tính. Đây **không phải** Ethereum smart contract (không có EVM, không có bytecode on-chain, không permissionless)

Thuật ngữ chính xác cho thesis: **"Application-level smart contract"** hoặc **"Chaincode"** (theo Hyperledger Fabric).

### So sánh với các cách tiếp cận khác

| Tiêu chí | Ethereum/EVM | **Application-level (dự án này)** |
|---|---|---|
| Môi trường | EVM bytecode | JavaScript class trong PBFT pipeline |
| Logic lưu ở đâu | On-chain (bytecode) | Source code của node software |
| Ai có thể verify | Bất kỳ ai (trustless) | Cần đọc source code (permissioned) |
| Independent verification | Mỗi full node tự verify | **✅ Mỗi PBFT validator tự re-execute** |
| Enforcement | Consensus của toàn mạng | **✅ 2f+1 validators đồng ý trước khi finalize** |
| Gas | Cần ETH | 0 đồng |
| Tốc độ finality | ~12s/block | ~2s (cùng tốc độ PBFT) |

---

## 2. Vị trí trong kiến trúc blockchain

Hệ thống có 6 layer (L0–L5). Smart contract thuộc hoàn toàn **L3 – Execution Layer** (v2.4):

```
┌──────────────────────────────────────────────────────────────┐
│  L5 / L4 – API & Service Layer                                │
│  routes/battery.js                                            │
│    POST /battery/mint → tạo TX → submit mempool               │
│    (async: client nhận txHash, poll GET /battery/:id)         │
└──────────────────────────┬───────────────────────────────────┘
                           │
┌──────────────────────────▼───────────────────────────────────┐
│  L2 – Consensus Layer  ★ ĐIỂM ENFORCE CHÍNH ★                 │
│                                                               │
│  PBFTService KHÔNG biết SmartContractEngine hay               │
│  BatteryStateStore. Chỉ biết executionInterface (duck type):  │
│                                                               │
│  PBFTService.propose() — Primary node:                        │
│    1. executionInterface.processProposal(block)               │
│       → contractResults                                       │
│    2. computeBlockHash(block)  ← contractResults VÀO HASH    │
│    3. broadcast PRE-PREPARE                                   │
│                                                               │
│  PBFTService.onPrePrepare() — mỗi Backup node:                │
│    1. executionInterface.processProposal(block) ← TỰ CHẠY LẠI│
│    2. so sánh localResults vs block.contractResults           │
│       → không khớp: reject, không gửi PREPARE                │
│    3. verify blockHash (contractResults đã vào hash)          │
│    4. gửi PREPARE                                             │
│                                                               │
│  → 2f+1 PREPARE = 2f+1 nodes đã independently verify ✅       │
└──────────────────────────┬───────────────────────────────────┘
                           │ executionInterface (duck type)
┌──────────────────────────▼───────────────────────────────────┐
│  L3 – Execution Layer  ★ v2.4 NEW ★                           │
│  src/execution/                                               │
│    ExecutionEngine                                            │
│      processProposal(block) → { valid, contractResults }      │
│      finalizeBlock(block, contractResults) → { appHash }      │
│        → applyStateChange vào BatteryStateStore               │
│        → _computeStateRoot() → block.appHash                  │
│      rebuildState(blocks) — sau restart                       │
│    SmartContractEngine — dispatcher, executeBlock()           │
│    ContractRegistry    — Map txType → contract instance       │
│    BatteryStateStore   — incremental state index              │
│    BatteryNFT          — TX_TYPE enum, factory                │
│    contracts/                                                 │
│      BatteryNFTContract — 6 handlers, pure function          │
│      batterySchema.js   — Zod input validation                │
└──────────────────────────┬───────────────────────────────────┘
                           │
┌──────────────────────────▼───────────────────────────────────┐
│  L1 – Core Layer  (KHÔNG còn import từ L3)                    │
│  Block  Blockchain  Merkle  SortedMempool                     │
│  blockchain.addBlock() — chỉ push block, không apply state    │
│  blockchain.onBlocksRestored — callback hook cho ExecutionEngine│
└──────────────────────────────────────────────────────────────┘
```

**Tóm lại theo layer (v2.4):**
- **L3 Execution Layer**: chứa toàn bộ business logic, state store, contract engine
- **L2 Consensus Layer**: chỉ biết `executionInterface` (duck type) — không phụ thuộc implementation
- **L1 Core Layer**: không còn import bất kỳ thứ gì từ L3 — SoC hoàn chỉnh

**PBFTNode._handlePBFTCommit() — sau khi đủ quorum (v2.4):**
```
1. blockchain.addBlock(block)                    ← L1: chỉ push block
2. executionEngine.finalizeBlock(block,          ← L3: apply state + set appHash
       block.contractResults)
```

---

## 3. Công nghệ sử dụng

| Công nghệ | Vai trò | Ghi chú |
|---|---|---|
| **Node.js EventEmitter** (built-in) | BatteryNFTContract extends EventEmitter (forward-compat). Events được return trong object `{ events: [...] }`, không emit qua EventEmitter. | Không cần cài thêm |
| **Zod** (`npm install zod`) | Validate input structure và type của `tx.batteryData` | Chỉ validate structure, không validate business rules |
| **CommonJS** | Module system toàn dự án | Nhất quán với các module hiện có |
| **JavaScript class** | BatteryNFTContract, ContractRegistry, SmartContractEngine | Không dùng TypeScript, không cần biên dịch |

### Phân công giữa Zod và contract handlers

```
Zod (batterySchema.js)               BatteryNFTContract handlers
─────────────────────                ────────────────────────────
batteryId: string.min(1)             currentState === null  (MINT unique)
nominalCapacity: number.positive()   cycleCount >= currentState.cycleCount
healthScore: number.min(0).max(100)  fraudCycle < trueCycle  (SLASH)
measuredAt: number                   depositStatus state machine
```

---

## 4. Thành phần và file map

### Cấu trúc hiện tại (v2.4)

| File | Layer | Mô tả |
|---|---|---|
| `src/execution/executionEngine.js` | L3 | Interface giữa L2 và L3. `processProposal()`, `finalizeBlock()`, `rebuildState()`, `_computeStateRoot()` |
| `src/execution/smartContractEngine.js` | L3 | Dispatcher, gọi contract.execute(), wrap ContractError |
| `src/execution/contractRegistry.js` | L3 | Map txType → contract instance |
| `src/execution/batteryStateStore.js` | L3 | Incremental state index cho battery NFT |
| `src/execution/batteryNFT.js` | L3 | TX_TYPE enum, createBatteryNFT factory |
| `src/execution/contracts/batteryNFTContract.js` | L3 | Business logic, 6 handlers pure function |
| `src/execution/contracts/batterySchema.js` | L3 | Zod schemas cho 6 TX types |
| `src/execution/index.js` | L3 | Public API export của Execution Layer |
| `test/contract/batteryContract.test.js` | Test | 11 tests cho BatteryNFTContract |
| `test/core/contractEngine.test.js` | Test | 10 tests cho Registry (5) + Engine (5) |

### Thay đổi từ v2.3.1 → v2.4

> v2.4 tái cấu trúc toàn bộ vị trí module, không thay đổi logic nghiệp vụ.

| Thay đổi | Lý do |
|---|---|
| `src/contract/` đã xóa → `src/execution/contracts/` | Đưa contract vào đúng layer (L3 Execution) |
| `src/core/smartContractEngine.js` → `src/execution/` | Execution concern không thuộc Core Layer |
| `src/core/batteryStateStore.js` → `src/execution/` | Tương tự — state store là execution concern |
| `src/core/contractRegistry.js` → `src/execution/` | Tương tự |
| `pbftService.js`: `contractEngine` → `executionInterface` (duck type) | Consensus Layer không biết implementation của Execution Layer — tách qua interface |
| `blockchain.js`: xóa `batteryStateStore`, xóa `applyStateChange` loop | Core Layer không phụ thuộc Execution Layer |
| `block.js`: thêm `appHash = null` | Post-execution metadata, set bởi ExecutionEngine sau mỗi block |
| `executionEngine._computeStateRoot()`: sha256(canonicalJSON({ batteryId: battery })) (v3.1 D1) | AppHash deterministic, không phụ thuộc thứ tự chèn khóa — phát hiện state divergence giữa các node |
| `smartContractEngine.execute()`: `stateChange` phải qua được `canonicalJSON` (v3.1 D1) | Giá trị không chuẩn tắc (NaN, ±Infinity, undefined trong mảng, Map/Set/Date/BigInt…) → `ContractError NON_CANONICAL_STATE`, loại ở mempool / dựng khối / processProposal, trước khi bỏ phiếu |
| `pbftService.test.js`: mock `executionInterface` thay `contractEngine` | Consensus tests độc lập hoàn toàn với Execution logic |

---

## 5. Luồng xử lý (Contract Execution Flow)

### 5.1 Từ API đến blockchain — full flow

```
Client → POST /battery/mint { batteryId, ownerNodeId, ... }
  │
  ▼
routes/battery.js → StationNode.mintBattery()
  → tạo TX { txType: 'BATTERY_MINT', batteryData: {...} }
  → mempool.addTransaction(tx)
  → return { success: true, txHash, batteryId }  // async — client cần poll GET /battery/:batteryId

  ▼ (Primary node auto-propose khi mempool có TX)

═══════════════════════════════════════════════
PRIMARY NODE — PBFTService.propose(block)  [v2.4]
═══════════════════════════════════════════════
  1. Build block: weightSnapshot, PBFT metadata
  2. executionInterface.processProposal(block)   ← L3 ExecutionEngine
       → contractEngine.executeBlock(block)
           → for each tx: registry.has(tx.txType)?
               No  → skip (pass-through TX)
               Yes → engine.execute(tx, pendingStates)
                       → currentState = pendingStates[batteryId] ?? stateStore.getBattery(batteryId)  (v3.0 overlay)
                       → BatteryNFTContract.execute(tx, currentState)
                           → Zod schema validate
                           → check business rules
                           → return { valid, stateChange, events }
                       → valid=false → throw ContractError → propose() FAILS
                       → valid=true  → collect { txHash, stateChange, events }; pendingStates[batteryId] = stateChange
       → return { valid: true, contractResults: [...] }
  3. block.contractResults = result.contractResults
  4. blockHash = computeBlockHash(block)  ← contractResults VÀO HASH
  5. broadcast PRE-PREPARE { blockHash, block }

═══════════════════════════════════════════════
MỖI BACKUP NODE — PBFTService.onPrePrepare(message)  [v2.4]
═══════════════════════════════════════════════
  1. Xác thực (validator + chữ ký bắt buộc), người gửi là Primary, hash khối khớp nội dung,
     evidence hợp lệ, block.lastAppHash = appHash local  (v3.0; kiểm tra jail đã gỡ 2026-10-18)
  2. executionInterface.processProposal(block)  ← TỰ CHẠY LẠI ĐỘC LẬP
       (đọc BatteryStateStore — last committed state + overlay của các TX trước trong cùng khối)
       → result.valid=false → reject toàn bộ block, không gửi PREPARE
  3. JSON.stringify(localResults) === JSON.stringify(block.contractResults)?
       → không khớp → reject (EXECUTION_RESULTS_MISMATCH)
  4. computeBlockHash(block) === message.blockHash?
       → không khớp → reject (Block hash mismatch)
  5. Tất cả pass → gửi PREPARE ✅

═══════════════════════════════════════════════
SAU KHI ĐỦ 2f+1 PREPARE + COMMIT  [v2.4]
═══════════════════════════════════════════════
  PBFTNode._handlePBFTCommit(block):
    → blockchain.addBlock(block)                  // L1: chỉ push block + saveToStorage
    → executionEngine.finalizeBlock(              // L3: apply state + tính appHash
          block, block.contractResults)
        → for each result: stateStore.applyStateChange(result.stateChange)
        → block.appHash = _computeStateRoot()     // sha256(canonicalJSON(batteries)) — v3.1 D1
    // state chỉ update SAU KHI block được 2f+1 nodes xác nhận
    // L1 Blockchain không còn gọi bất kỳ battery state method nào
```

### 5.2 Tại sao đây là smart contract thật sự

| Thuộc tính | Cơ chế đảm bảo |
|---|---|
| **Automation** | Contract tự chạy trong `propose()` và `onPrePrepare()`, không cần human approval |
| **Determinism** | Handlers là pure function: cùng `(tx, currentState)` → cùng `{ valid, stateChange }`. Key order trong stateChange nhất quán do spread `...currentState` giữ nguyên thứ tự |
| **Enforcement by consensus** | `contractResults` vào block hash. 2f+1 PREPARE votes = 2f+1 nodes đã independently re-execute và verify. Một node bị compromise không thể force through invalid TX |

### 5.3 Assumptions quan trọng

**Single-threaded execution (Node.js):** Backup chỉ xử lý một PRE-PREPARE tại một thời điểm. Đảm bảo bởi:
- Node.js event loop là single-threaded — không có true parallel execution
- `isActive = true` được set khi bắt đầu round, chặn `propose()` song song
- `messageLog` duplicate check chặn cùng PRE-PREPARE được xử lý hai lần

→ Khi `executeBlock(block)` chạy, `batteryStateStore` luôn reflect **last committed state** (không bị dirty bởi in-flight block khác). Thay đổi trong cùng khối chỉ nằm ở overlay `pendingStates` của lần chạy đó (v3.0).

**Key order trong JSON comparison:** `JSON.stringify` so sánh `localResults` vs `block.contractResults` an toàn trong PoC vì cả Primary và Backup dùng cùng contract handlers với spread operator cố định thứ tự key. JSON.parse khi deserialize message qua mạng giữ nguyên thứ tự. Đây là implicit assumption — nếu thay đổi implementation stateChange (ví dụ dùng Object.assign với thứ tự khác), cần thêm normalizeStateChange() trước khi stringify.

### 5.4 Thứ tự bắt buộc

```
[Primary] execute contract → gắn contractResults → tính hash → PRE-PREPARE
[Backup]  nhận PRE-PREPARE → re-execute contract → verify match → PREPARE
[Commit]  2f+1 PREPARE → addBlock → applyStateChange
```

Không được lưu block trước khi contract đã được verified bởi quorum.

---

## 6. Business rules được enforce

Tất cả rules dưới đây được **mọi validator độc lập verify** trước khi vote PREPARE.

### Rule chung (v3.0)
- **`tx.timestamp` bắt buộc** là số hữu hạn → nếu không thì `MISSING_TX_TIMESTAMP`. Handler dùng `tx.timestamp` cho mọi mốc thời gian (`createdAt`, `depositedAt`, `lastMeasuredAt`, `slashedAt`), không fallback `Date.now()`, nên mọi node ra cùng `stateChange`.
- **Giao dịch trong cùng khối thấy state của nhau:** `SmartContractEngine.executeBlock()` giữ overlay `pendingStates` (`batteryId → state`) trong lần chạy. Giao dịch sau đọc state do giao dịch trước tạo, ví dụ MINT rồi DEPOSIT cùng pin trong một khối là hợp lệ. Overlay không ghi vào store thật (vẫn là dry-run).
- **Chữ ký bảo vệ payload pin:** `tx.hash` của giao dịch pin băm cả `txType` và `batteryData` (`CryptoService.hashTransaction`).

### BATTERY_MINT
- `batteryId` chưa tồn tại trong state (`currentState === null`) → `BATTERY_ALREADY_EXISTS`
- Tất cả required fields đúng type và range (Zod)

### BATTERY_MEASURE
- Battery phải tồn tại → `BATTERY_NOT_FOUND`
- **`cycleCount >= currentState.cycleCount`** — MONOTONIC NON-DECREASING → `MONOTONIC_VIOLATION`

### BATTERY_DEPOSIT
- Battery phải tồn tại
- `depositStatus` phải là `'active'` hoặc `'returned'` → `INVALID_STATUS_FOR_DEPOSIT`

### BATTERY_RENT
- Battery phải tồn tại
- `depositStatus` phải là `'deposited'` → `BATTERY_NOT_AVAILABLE_FOR_RENT`

### BATTERY_RETURN
- Battery phải tồn tại
- `depositStatus` phải là `'deposited'` hoặc `'rented'` → `INVALID_STATUS_FOR_RETURN`

### BATTERY_SLASH
- Battery phải tồn tại
- **`fraudCycle < trueCycle`** — không thể slash nếu fraud không rõ ràng → `INVALID_SLASH`

---

## 7. Interface & API

### BatteryNFTContract

```js
const contract = new BatteryNFTContract(schemas);

// Entry point duy nhất — synchronous, pure function
contract.execute(tx, currentState)
// → { valid: boolean, reason?: string, stateChange?: Object, events?: Array }
```

### ContractRegistry

```js
const registry = new ContractRegistry();
registry.register('BATTERY_MINT', contractInstance);  // contractInstance phải có execute()
registry.get('BATTERY_MINT');   // → contract instance hoặc null
registry.has('BATTERY_MINT');   // → boolean
```

### SmartContractEngine

```js
const engine = new SmartContractEngine(registry, batteryStateStore);

// Cho một TX (pendingStates tùy chọn — v3.0)
await engine.execute(tx, pendingStates);
// → { success: true, stateChange?, events? }
// throws ContractError nếu invalid

// Cho cả block (dùng trong propose + onPrePrepare)
await engine.executeBlock(block);
// → Array<{ txHash, stateChange, events }>
// throws ContractError nếu bất kỳ TX nào invalid

// v3.1 (O-28): kiểm MỘT TX độc lập với state đã commit (dry-run) — CheckTx / recheck của mempool
await engine.checkTransaction(tx);
// → { ok: true } | { ok: false, reason }   (TX không có contract → ok)

// v3.1 (O-28): chọn TX cho khối mới — chạy thử tuần tự giống executeBlock, bỏ TX lỗi / xung đột (PrepareProposal)
await engine.selectExecutable(transactions, limit);
// → { accepted: Tx[], rejected: [{ tx, reason }] }   — executeBlock({ transactions: accepted }) không ném lỗi
```

> **v3.1 (O-28, 2026-10-24) — khối chỉ chứa giao dịch thực thi được.** Trước đây một TX hợp đồng hết hợp lệ (vd. thuê pin đã có người thuê) làm `executeBlock` ném lỗi cho cả khối; TX đó nằm mãi ở đầu mempool (FIFO) nên mọi lần đề xuất sau đều thất bại. Nay TX được kiểm ở 3 chỗ: khi vào mempool (`checkTransaction`), khi Primary dựng khối (`selectExecutable`), và sau mỗi khối commit ở mọi node (mempool `recheck` với `checkTransaction` — mỗi TX kiểm độc lập nên các node loại cùng một tập). Backup vẫn từ chối khối có TX lỗi (`EXECUTION_INVALID`) như trước. Chọn mô hình "loại khỏi khối" (như Bitcoin / CheckTx + PrepareProposal của CometBFT) thay vì "đưa vào khối kèm kết quả thất bại" (Ethereum) — quyết định của user: khối và chuỗi chỉ chứa giao dịch hợp lệ.

### PBFTService (v2.4 — executionInterface)

```js
// Constructor nhận executionInterface (duck type — không biết implementation)
new PBFTService({
    nodeId, cryptoService, totalNodes,
    executionInterface: executionEngine   // ExecutionEngine instance từ L3
});

// executionInterface phải có hai method:
// async processProposal(block) → { valid, contractResults }
// async finalizeBlock(block, contractResults) → { appHash }

// propose() — async
await pbftService.propose(block, privateKey);

// onPrePrepare() — async
await pbftService.onPrePrepare(message, senderPubKey, myPrivKey);
```

### ExecutionEngine (v2.4)

```js
const engine = new ExecutionEngine({ contractEngine, stateStore });

// Gọi bởi PBFTService trong propose() và onPrePrepare()
await engine.processProposal(block);
// → { valid: boolean, contractResults: Array, stateRoot: null }

// Gọi bởi PBFTNode sau blockchain.addBlock()
await engine.finalizeBlock(block, contractResults);
// → { appHash: string }  (block.appHash được set)

// Gọi sau restore từ storage
engine.rebuildState(blocks);

// v3.1 (O-28) — gọi bởi PBFTNode (composition root), KHÔNG thuộc interface L2→L3 của C3
await engine.checkTransaction(tx);                       // mempool CheckTx / recheck
await engine.selectExecutableTransactions(txs, limit);   // Primary dựng khối
```

### BatteryStateStore

```js
// Apply stateChange sau khi block confirmed (gọi trong _handlePBFTCommit)
store.applyStateChange(stateChange);

// applyBlock(): ưu tiên block.contractResults nếu có (backward compat)
store.applyBlock(block);
```

---

## 8. Thiết kế quan trọng: Pure Function

Tất cả handlers trong `BatteryNFTContract` là **pure function** — không có side effects, không mutate input:

```js
// ✅ ĐÚNG — spread operator tạo object MỚI
_handleMeasure(tx, currentState) {
    const { cycleCount, healthScore, measuredAt } = tx.batteryData;
    if (cycleCount < currentState.cycleCount) {
        return { valid: false, reason: 'MONOTONIC_VIOLATION' };
    }
    return {
        valid: true,
        stateChange: { ...currentState, cycleCount, healthScore, lastMeasuredAt: measuredAt },
        events: [{ type: 'BATTERY_MEASURED', batteryId: tx.batteryData.batteryId }]
    };
}

// ❌ SAI — mutate currentState → không rollback được
_handleMeasure(tx, currentState) {
    currentState.cycleCount = cycleCount;  // KHÔNG ĐƯỢC
}
```

**Tại sao bắt buộc:**
1. **Rollback safety**: Nếu backup node reject block sau khi Primary đã execute, state phải rollback sạch. Pure function không có gì để rollback vì không mutate.
2. **Determinism**: Pure function đảm bảo mọi node chạy cùng input đều ra cùng output — tiên quyết để `contractResults` match giữa Primary và Backup.

---

## 9. Block Structure – contractResults

`contractResults` tham gia vào block hash từ v2.3.1 — đây là thay đổi quan trọng nhất so với thiết kế ban đầu:

```js
// computeBlockHash() — fields tham gia vào hash (thứ tự cố định):
{
    index, previousHash, merkleRoot, timestamp, transactions,
    weightSnapshot, weightSnapshotHeight,
    contractResults: [           // ★ v2.3.1 — VÀO HASH
        {
            txHash:      string, // normalize trước khi hash
            stateChange: Object,
            events:      Array
        }
    ]
}

// SHA-256 của JSON trên → block.hash
```

**Block object đầy đủ (v2.4):**

```js
Block {
    // Tham gia vào computeBlockHash():
    index, previousHash, merkleRoot, timestamp, transactions,
    weightSnapshot, weightSnapshotHeight,
    contractResults: [...],   // ★ v2.3.1

    // Là hash của tất cả trên:
    hash,

    // Không vào hash — PBFT metadata:
    view, sequence, proposer,
    commitProofs: [{ nodeId, signature }],  // 2f+1 COMMIT sigs (v2.1)

    // Không vào hash — post-execution metadata (v2.4):
    appHash: "sha256hex..."   // sha256(sorted battery state) sau finalizeBlock()
                              // null nếu chưa finalize (genesis block)
}
```

**Tại sao contractResults phải vào hash:**
- Nếu không vào hash → Primary có thể gắn `contractResults` bất kỳ mà backup không thể detect → trusted execution, không phải smart contract
- Khi vào hash → nếu Primary tính sai contract output, hash sẽ khác với kết quả backup tự tính → backup reject tại bước verify hash

**Backward compatibility:**
- Khi restart, `BatteryStateStore` rebuild qua `applyBlock()`: nếu block có `contractResults` → dùng stateChanges từ đó; nếu không (block cũ pre-v2.3.1) → fallback parse từ transactions

---

## 10. Giới hạn hiện tại

### Trustless Verifiability

Khác với Ethereum, logic contract không lưu on-chain. Đây là trade-off ??

### Async API Response

`POST /battery/mint` trả về `{ success: true, txHash, batteryId }` ngay khi TX vào mempool. Client cần poll `GET /battery/:batteryId` sau ~2–5s để confirm battery on-chain.

| Endpoint | Trước v2.3.1 | Sau v2.3.1 |
|---|---|---|
| `POST /battery/mint` | Return battery object (sync) | Return `{ success, txHash, batteryId }` (async — chưa on-chain tại thời điểm này) |
| `GET /battery/:id` | Không đổi | Không đổi |
