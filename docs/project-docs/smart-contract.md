# Smart Contract – Tài liệu kỹ thuật

> **Dự án:** VANET Blockchain Foundation  
> **Phiên bản:** v2.3.1  
> **Ngày cập nhật:** 2026-04-06  
> **Scope:** Application-level Smart Contract cho Battery NFT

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

Hệ thống có 5 layer (Layer 0–4). Smart contract trải dài trên **ba layer**:

```
┌──────────────────────────────────────────────────────────────┐
│  Layer 4 – API Layer                                          │
│  routes/battery.js                                            │
│    POST /battery/mint → tạo TX → submit mempool               │
│    (async: client nhận txHash, poll GET /battery/:id)         │
└──────────────────────────┬───────────────────────────────────┘
                           │
┌──────────────────────────▼───────────────────────────────────┐
│  Layer 3 – Consensus Layer  ★ ĐIỂM ENFORCE CHÍNH ★            │
│                                                               │
│  PBFTService.propose() — Primary node:                        │
│    1. contractEngine.executeBlock(block)                      │
│    2. block.contractResults = [...]                           │
│    3. computeBlockHash(block)  ← contractResults VÀO HASH    │
│    4. broadcast PRE-PREPARE                                   │
│                                                               │
│  PBFTService.onPrePrepare() — mỗi Backup node:                │
│    1. contractEngine.executeBlock(block)  ← TỰ CHẠY LẠI      │
│    2. so sánh localResults vs block.contractResults           │
│       → không khớp: reject, không gửi PREPARE                │
│    3. verify blockHash (contractResults đã vào hash)          │
│    4. gửi PREPARE                                             │
│                                                               │
│  → 2f+1 PREPARE = 2f+1 nodes đã independently verify ✅       │
│                                                               │
│  PBFTNode._handlePBFTCommit() — sau khi đủ quorum:            │
│    1. blockchain.addBlock(block)                              │
│    2. blockchain.batteryStateStore.applyStateChange(sc)       │
│       (loop qua block.contractResults đã được consensus xác  │
│        nhận — applyStateChange gọi qua blockchain instance)  │
└──────────────────────────┬───────────────────────────────────┘
                           │
┌──────────────────────────▼───────────────────────────────────┐
│  Contract Layer ★ NEW v2.3.1                                  │
│  src/contract/                                                │
│    BatteryNFTContract  — 6 handlers, pure function            │
│    batterySchema.js    — Zod input validation                 │
│  src/core/                                                    │
│    SmartContractEngine — dispatcher, gọi contract.execute()   │
│    ContractRegistry    — Map txType → contract instance       │
└──────────────────────────┬───────────────────────────────────┘
                           │ reads from
┌──────────────────────────▼───────────────────────────────────┐
│  Layer 1 – Core Layer                                         │
│  BatteryStateStore                                            │
│    getBattery(batteryId) → currentState (đọc bởi engine)      │
│    applyStateChange(sc) → update sau khi block confirmed      │
│  BatteryNFT  — TX_TYPE enum, createBatteryNFT factory         │
└──────────────────────────────────────────────────────────────┘
```

**Tóm lại theo layer:**
- **Contract Layer**: chứa toàn bộ business logic, không phụ thuộc layer nào khác
- **Consensus Layer** (Layer 3): điểm enforce — mỗi validator chạy contract độc lập trong pha PRE-PREPARE, kết quả vào block hash
- **Core Layer** (Layer 1): state store và registry phục vụ contract execution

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

### Files mới (v2.3.1)

| File | Layer | Mô tả |
|---|---|---|
| `src/contract/batterySchema.js` | Contract | Zod schemas cho 6 TX types |
| `src/contract/batteryNFTContract.js` | Contract | Business logic, 6 handlers pure function |
| `src/core/contractRegistry.js` | Core | Map txType → contract instance |
| `src/core/smartContractEngine.js` | Core | Dispatcher, gọi contract.execute(), wrap ContractError |
| `test/contract/batteryContract.test.js` | Test | 11 tests cho BatteryNFTContract |
| `test/core/contractEngine.test.js` | Test | 10 tests cho Registry (5) + Engine (5) |

### Files sửa đổi (v2.3.1)

| File | Layer | Thay đổi |
|---|---|---|
| `src/utils/blockHash.js` | Core | **`contractResults` vào hash** — enforces independent verification |
| `src/consensus/pbftService.js` | Consensus | `propose()` async + execute contract trước hash; `onPrePrepare()` async + re-execute + verify |
| `src/core/batteryNFT.js` | Core | Xóa `applyMeasurement()` — logic đã move vào `_handleMeasure()` |
| `src/core/batteryStateStore.js` | Core | Thêm `applyStateChange()`, update `applyBlock()` đọc `block.contractResults` |
| `src/core/index.js` | Core | Export thêm `ContractRegistry`, `SmartContractEngine`, `ContractError` |
| `src/node/pbftNode.js` | Consensus | Khởi tạo ContractEngine, inject vào PBFTService; `_handlePBFTCommit` chỉ apply state |
| `test/core/batteryNFT.test.js` | Test | Viết lại — verify interface mới |
| `test/core/batteryStateStore.test.js` | Test | Thêm 3 tests (T8–T10) cho `applyStateChange` và `contractResults` path → tổng 10 tests |
| `test/consensus/pbftService.test.js` | Test | async/await cho `propose()` và `onPrePrepare()` |
| `test/consensus/weightedPBFT.test.js` | Test | async/await cho T7 |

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
PRIMARY NODE — PBFTService.propose(block)
═══════════════════════════════════════════════
  1. Build block: weightSnapshot, PBFT metadata
  2. contractEngine.executeBlock(block)
       → for each tx: registry.has(tx.txType)?
           No  → skip (pass-through TX)
           Yes → engine.execute(tx)
                   → stateStore.getBattery(batteryId) → currentState
                   → BatteryNFTContract.execute(tx, currentState)
                       → Zod schema validate
                       → check business rules
                       → return { valid, stateChange, events }
                   → valid=false → throw ContractError → propose() FAILS
                   → valid=true  → collect { txHash, stateChange, events }
  3. block.contractResults = [collected results]
  4. blockHash = computeBlockHash(block)  ← contractResults VÀO HASH
  5. broadcast PRE-PREPARE { blockHash, block }

═══════════════════════════════════════════════
MỖI BACKUP NODE — PBFTService.onPrePrepare(message)
═══════════════════════════════════════════════
  1. Verify Primary signature
  2. contractEngine.executeBlock(block)    ← TỰ CHẠY LẠI ĐỘC LẬP
       (đọc batteryStateStore — last committed state, không phải in-flight state)
       (Node.js single-threaded + isActive guard + duplicate check đảm bảo chỉ
        một PRE-PREPARE được xử lý tại một thời điểm → state luôn clean)
       → ContractError thrown → reject toàn bộ block, không gửi PREPARE
  3. JSON.stringify(localResults) === JSON.stringify(block.contractResults)?
       → không khớp → reject (CONTRACT_RESULTS_MISMATCH)
       (key order nhất quán vì: Primary và Backup chạy cùng pure function handlers
        với spread `...currentState` → key order giữ nguyên; JSON.parse khi nhận
        qua mạng cũng giữ nguyên thứ tự key → comparison an toàn trong PoC)
  4. computeBlockHash(block) === message.blockHash?
       → không khớp → reject (Block hash mismatch)
  5. Tất cả pass → gửi PREPARE ✅

═══════════════════════════════════════════════
SAU KHI ĐỦ 2f+1 PREPARE + COMMIT
═══════════════════════════════════════════════
  PBFTNode._handlePBFTCommit(block):
    → blockchain.addBlock(block)        // lưu block đã confirmed
    → for each result in block.contractResults:
        blockchain.batteryStateStore.applyStateChange(result.stateChange)
    // state chỉ update SAU KHI block được 2f+1 nodes xác nhận
    // applyStateChange gọi qua blockchain.batteryStateStore (không gọi trực tiếp)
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

→ Khi `executeBlock(block)` chạy, `batteryStateStore` luôn reflect **last committed state** (không bị dirty bởi in-flight block khác).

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

// Cho một TX
await engine.execute(tx);
// → { success: true, stateChange?, events? }
// throws ContractError nếu invalid

// Cho cả block (dùng trong propose + onPrePrepare)
await engine.executeBlock(block);
// → Array<{ txHash, stateChange, events }>
// throws ContractError nếu bất kỳ TX nào invalid
```

### PBFTService (sau v2.3.1)

```js
// Constructor nhận contractEngine (optional — backward compat)
new PBFTService({ nodeId, cryptoService, totalNodes, contractEngine });

// Hoặc inject contractEngine sau khi khởi tạo (cách PBFTNode dùng):
// pbftService là khởi tạo trước, contractEngine inject sau khi blockchain sẵn sàng
pbftService.contractEngine = contractEngine;

// propose() đã đổi thành async
await pbftService.propose(block, privateKey);

// onPrePrepare() đã đổi thành async
await pbftService.onPrePrepare(message, senderPubKey, myPrivKey);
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

**Block object đầy đủ:**

```js
Block {
    // Tham gia vào hash:
    index, previousHash, merkleRoot, timestamp, transactions,
    weightSnapshot, weightSnapshotHeight,
    contractResults: [...],   // ★ v2.3.1

    // Là hash của tất cả trên:
    hash,

    // Không vào hash (metadata):
    commitProofs: [{ nodeId, signature }],  // từ v2.1
    view, sequence, proposer                // PBFT metadata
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
