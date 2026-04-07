# Application-Level Smart Contract — Đặc tả kỹ thuật đầy đủ

> **Dự án:** VANET Blockchain Foundation v2.3  
> **Phiên bản tài liệu:** 1.0 · 2026-04-04  
> **Mục đích:** Tài liệu kỹ thuật cho Developer triển khai BatteryNFT Smart Contract

---

## Mục lục

1. [Tổng quan và Thuật ngữ](#1-tổng-quan-và-thuật-ngữ)
2. [Kiến trúc — Các thành phần mới](#2-kiến-trúc--các-thành-phần-mới)
3. [Task List chi tiết](#3-task-list-chi-tiết)
4. [Technical Points quan trọng](#4-technical-points-quan-trọng)
5. [Điểm cần trình bày trong Luận văn](#5-điểm-cần-trình-bày-trong-luận-văn)
6. [Definition of Done — Checklist](#6-definition-of-done--checklist)

---

## 1. Tổng quan và Thuật ngữ

> **Thuật ngữ chính xác cho luận văn:** Không gọi là "smart contract Ethereum". Tên đúng là **"Application-level smart contract"** hoặc **"Chaincode"** (theo Hyperledger Fabric).
>
> **Định nghĩa:** Contract logic được encode thành code, chạy deterministically bên trong consensus pipeline, được enforce bởi 2f+1 validators trước khi block được finalize.

### 1.1 So sánh với các cách tiếp cận khác

| Tiêu chí | Ethereum Testnet | Hardhat Local | **Application-level (dự án này)** |
|---|---|---|---|
| Môi trường | Public, online | Local EVM riêng | **Trong PBFT pipeline** |
| Chi phí | Gas (faucet) | 0 đồng | **0 đồng** |
| Liên quan thesis | Không | Một phần | **Hoàn toàn** |
| State sync với chain | Không thể | Cần connector riêng | **Tích hợp sẵn** |
| Tốc độ | ~12s/block | Instant | **Cùng tốc độ PBFT (~2s)** |

### 1.2 Luồng dữ liệu tổng quan

```
POST /battery/mint
  → tạo TX {txType: BATTERY_MINT, batteryData: {...}}
  → submit vào Mempool
  → PBFT: PRE-PREPARE → PREPARE → COMMIT
  → [TRƯỚC KHI FINALIZE] contractEngine.executeBlock(block)
      → contractRegistry.get(tx.txType) → BatteryNFTContract
      → zodSchema.parse(tx.batteryData)           // validate input structure
      → contract._handleMint(tx, currentState)    // enforce business rules
      → return { valid, stateChange, events }
  → [NẾU VALID] append block + applyStateChange()
  → [NẾU INVALID] reject block → trigger View Change
```

### 1.3 Lib sử dụng

| Lib | Mục đích | Install |
|---|---|---|
| `zod` | Validate TX input schema (type, required fields, range) | `npm install zod` |
| `Node.js EventEmitter` (built-in) | Emit contract events | Không cần cài |

> **Lưu ý:** Zod chỉ validate **structure và type** của input. Business rules (cycleCount monotonic, ownership) vẫn phải tự viết trong contract class.

---

## 2. Kiến trúc — Các thành phần mới

### 2.1 File cần tạo mới

| File | Vị trí | Mô tả | Kích thước ước tính |
|---|---|---|---|
| `contractRegistry.js` | `src/core/` | Map txType → contract instance | ~30 dòng |
| `smartContractEngine.js` | `src/core/` | Dispatcher, gọi contract.execute() | ~60 dòng |
| `batteryNFTContract.js` | `src/contract/` | Business logic toàn bộ BatteryNFT | ~200 dòng |
| `batterySchema.js` | `src/contract/` | Zod schemas cho 6 txType | ~80 dòng |
| `contractEngine.test.js` | `test/core/` | Unit tests cho Engine + Registry | ~60 dòng |
| `batteryContract.test.js` | `test/contract/` | Unit tests cho BatteryNFTContract | ~150 dòng |

> **Tạo thêm thư mục:** `src/contract/` và `test/contract/` (chưa tồn tại)

### 2.2 File cần sửa đổi

| File hiện tại | Thay đổi | Rủi ro |
|---|---|---|
| `src/core/batteryNFT.js` | Giữ TX_TYPE enum + data structure. Xóa validation logic (move sang contract) | Medium |
| `src/core/batteryStateStore.js` | Thêm `applyStateChange(stateChange)`. Cập nhật `applyBlock()` đọc `block.contractResults` | Medium |
| `src/core/blockchain.js` | Xóa cycleCount monotonic check khỏi `validateSingleBlock()` — move vào `_handleMeasure()` | Low |
| `src/consensus/pbftService.js` | Inject `contractEngine`. Thêm `await contractEngine.executeBlock(block)` trước finalize | **High** |
| `src/node/pbftNode.js` | Khởi tạo ContractEngine, ContractRegistry, đăng ký BatteryNFTContract | Low |
| `src/node/stationNode.js` | Xóa direct batteryNFT calls, route qua TX submission | Medium |
| `src/routes/battery.js` | Ghi chú: response đổi sync → async (return txHash thay vì state ngay) | Low |
| `test/core/batteryNFT.test.js` | **Viết lại** 9 tests theo interface mới | **High — rewrite** |
| `test/core/batteryStateStore.test.js` | Update 7 tests, thêm applyStateChange tests | Medium |
| `test/consensus/pbftService.test.js` | Thêm mock contractEngine vào `beforeEach` của 21 tests | Low |
| `test/service/cooperationService.test.js` | Verify 16 tests vẫn pass sau refactor | Low |

### 2.3 Cấu trúc thư mục sau khi hoàn thành

```
src/
├── contract/                   ← THƯ MỤC MỚI
│   ├── batteryNFTContract.js   ← contract class chính
│   └── batterySchema.js        ← Zod schemas
├── core/
│   ├── contractRegistry.js     ← MỚI
│   ├── smartContractEngine.js  ← MỚI
│   ├── batteryNFT.js           ← giữ lại, refactor nhẹ
│   └── batteryStateStore.js    ← update thêm applyStateChange
test/
├── contract/                   ← THƯ MỤC MỚI
│   └── batteryContract.test.js
└── core/
    └── contractEngine.test.js  ← MỚI
```

---

## 3. Task List chi tiết

> **Thứ tự bắt buộc:** P1 → P2 → P3 → P4 → P5  
> Trong cùng phase có thể làm song song. Test (P5) có thể bắt đầu từng phần ngay sau task tương ứng xong.

---

### Phase 1 — Hạ tầng Contract (2–3 ngày)

#### T1 — Tạo ContractRegistry

**File:** `src/core/contractRegistry.js` (tạo mới)

- [ ] Tạo class `ContractRegistry`
- [ ] Implement `register(txType, contractInstance)` — lưu vào Map nội bộ
- [ ] Implement `get(txType)` → trả về contract instance hoặc `null`
- [ ] Implement `has(txType)` → boolean
- [ ] Export class, thêm vào `src/core/index.js`

**Side effects:** Không ảnh hưởng bất kỳ file nào hiện tại.

---

#### T2 — Tạo SmartContractEngine

**File:** `src/core/smartContractEngine.js` (tạo mới)

- [ ] Tạo class `SmartContractEngine` nhận `(contractRegistry, stateStore)` qua constructor (DI pattern)
- [ ] Implement `execute(tx)`:
  - Kiểm tra `registry.has(tx.txType)`
  - Nếu không có contract → `return { success: true }` (pass-through TX bình thường)
  - Nếu có contract → `currentState = stateStore.getBattery(tx.batteryData?.batteryId)`
  - Gọi `contract.execute(tx, currentState)`, nhận `result`
  - Nếu `result.valid = false` → `throw new ContractError(result.reason)`
  - Nếu `result.valid = true` → `return { success: true, stateChange, events }`
- [ ] Wrap toàn bộ trong try-catch — exception không được crash PBFT node (xem chi tiết phần 4.2)
- [ ] Implement `executeBlock(block)`: loop qua tất cả txs, gom stateChanges, return array
- [ ] Export class, thêm vào `src/core/index.js`

**Side effects:** Phụ thuộc T1. Không ảnh hưởng file hiện tại.

---

### Phase 2 — BatteryNFT Contract (3–4 ngày)

#### T3 — Tạo Zod schemas (batterySchema.js)

**File:** `src/contract/batterySchema.js` (tạo mới)

- [ ] `npm install zod`
- [ ] Tạo schema cho từng `TX_TYPE`:

| Schema | Fields bắt buộc |
|---|---|
| `MintSchema` | `batteryId` (string), `ownerNodeId` (string), `nominalCapacity` (number > 0), `maxCycle` (number > 0), `manufacturer` (string), `initialCycleCount` (number ≥ 0), `initialHealthScore` (number 0–100) |
| `DepositSchema` | `batteryId` (string), `stationNodeId` (string), `slotId` (string) |
| `MeasureSchema` | `batteryId` (string), `cycleCount` (number ≥ 0), `healthScore` (number 0–100), `measuredAt` (number — timestamp) |
| `ReturnSchema` | `batteryId` (string), `stationNodeId` (string) |
| `RentSchema` | `batteryId` (string), `renterNodeId` (string), `stationNodeId` (string) |
| `SlashSchema` | `batteryId` (string), `reporterNodeId` (string), `fraudCycle` (number ≥ 0), `trueCycle` (number ≥ 0) |

- [ ] Export object: `{ BATTERY_MINT: MintSchema, BATTERY_MEASURE: MeasureSchema, ... }`

> **Lưu ý:** Zod validate STRUCTURE và TYPE. Không check business rules như cycleCount monotonic — đó là việc của BatteryNFTContract.

---

#### T4 — Tạo BatteryNFTContract (quan trọng nhất)

**File:** `src/contract/batteryNFTContract.js` (tạo mới, lấy logic từ `batteryNFT.js` + `blockchain.js` + `stationNode.js`)

- [ ] Tạo class `BatteryNFTContract` với constructor nhận `(schemas)` — inject Zod schemas
- [ ] Implement `execute(tx, currentState)` — entry point duy nhất, dùng `switch(tx.txType)` để route
- [ ] **Tất cả handlers** nhận `(tx, currentState)` và return `{ valid: boolean, reason?: string, stateChange?: object, events?: array }`

**Handler chi tiết:**

- [ ] `_handleMint(tx, currentState)`:
  - Parse và validate `tx.batteryData` bằng `MintSchema`
  - Check `currentState === null` (batteryId chưa tồn tại) → nếu có rồi: `return { valid: false, reason: 'BATTERY_ALREADY_EXISTS' }`
  - Return `stateChange` tạo battery object mới

- [ ] `_handleDeposit(tx, currentState)`:
  - Validate schema
  - Check battery tồn tại (`currentState !== null`)
  - Check battery chưa được deposit (status phải là `idle` hoặc tương đương)
  - Return `stateChange` update status

- [ ] `_handleMeasure(tx, currentState)` ← **MOVE TỪ `blockchain.js`**:
  - Validate schema
  - Check `currentState !== null` → nếu không: `return { valid: false, reason: 'BATTERY_NOT_FOUND' }`
  - **Check `tx.batteryData.cycleCount >= currentState.cycleCount`** → nếu vi phạm: `return { valid: false, reason: 'MONOTONIC_VIOLATION' }`
  - Return `stateChange` update cycleCount và healthScore

- [ ] `_handleReturn(tx, currentState)`:
  - Validate schema
  - Check battery đang ở trạng thái phù hợp
  - Return `stateChange`

- [ ] `_handleRent(tx, currentState)`:
  - Validate schema
  - Check battery available
  - Return `stateChange`

- [ ] `_handleSlash(tx, currentState)` ← **MOVE TỪ `stationNode.js`**:
  - Validate schema
  - Check `fraudCycle < trueCycle` → nếu không: `return { valid: false, reason: 'INVALID_SLASH' }`
  - Return `stateChange: { ...currentState, isSlashed: true }`

> **⚠️ Critical:** Tất cả handlers phải là **pure function** — nhận `(tx, currentState)`, KHÔNG mutate `currentState` trực tiếp, luôn return stateChange object MỚI. Xem chi tiết phần 4.1.

**Side effects:**
- `test/core/batteryNFT.test.js` (9 tests) phải viết lại hoàn toàn
- `stationNode.js` không còn gọi trực tiếp slashing logic

---

#### T5 — Refactor batteryNFT.js và batteryStateStore.js

**batteryNFT.js:**
- [ ] Giữ nguyên `TX_TYPE` enum — không đổi tên, không đổi giá trị
- [ ] Giữ nguyên `BatteryNFT` data structure (tất cả fields)
- [ ] Xóa các validation function đã move sang `_handleMeasure()` trong T4

**batteryStateStore.js:**
- [ ] Thêm method `applyStateChange(stateChange)` — nhận output từ SmartContractEngine, update Map nội bộ
- [ ] `applyBlock()`: thêm nhánh đọc `block.contractResults[]` nếu tồn tại, gọi `applyStateChange()` cho từng result
- [ ] Giữ nguyên public API: `getBattery()`, `getBatteriesByOwner()`, `lastAppliedHeight` guard
- [ ] Giữ nguyên idempotent guard và restart recovery (replay blocks)

**blockchain.js:**
- [ ] Xóa đoạn check `cycleCount monotonic` khỏi `validateSingleBlock()` — logic này đã sống trong `_handleMeasure()`
- [ ] Chạy lại `blockchain.pbftSync.test.js` (6 tests T1–T6) để confirm không có regression

---

### Phase 3 — Tích hợp vào PBFT (2 ngày)

> **⚠️ Phase nguy hiểm nhất — làm trên git branch riêng.** `pbftService.js` là trái tim của consensus. Chạy toàn bộ 21 pbftService tests sau mỗi thay đổi nhỏ.

#### T6 — Inject ContractEngine vào PBFTNode

**File:** `src/node/pbftNode.js`

- [ ] Import `ContractRegistry`, `SmartContractEngine`, `BatteryNFTContract`, `TX_TYPE` từ các file mới
- [ ] Trong constructor hoặc `init()`: tạo `registry = new ContractRegistry()`
- [ ] Đăng ký BatteryNFTContract cho tất cả battery TX types:
  ```js
  const batteryContract = new BatteryNFTContract(schemas);
  Object.values(TX_TYPE).forEach(type => registry.register(type, batteryContract));
  ```
- [ ] Tạo `contractEngine = new SmartContractEngine(registry, this.batteryStateStore)`
- [ ] Truyền `contractEngine` vào `PBFTService` qua constructor (DI)

---

#### T7 — Hook vào pbftService.js

**File:** `src/consensus/pbftService.js`

- [ ] Thêm `contractEngine` vào constructor của `PBFTService` (optional — backward compat với tests không có engine)
- [ ] Tìm method finalize block (sau khi đủ 2f+1 COMMIT votes, trước khi gọi `blockchain.addBlock()`)
- [ ] **TRƯỚC khi** `blockchain.addBlock(block)`:
  ```js
  let contractResults = [];
  if (this.contractEngine) {
    contractResults = await this.contractEngine.executeBlock(block);
  }
  block.contractResults = contractResults;
  ```
- [ ] `blockchain.addBlock(block)` — lưu block (đã có contractResults)
- [ ] **SAU khi** block được lưu:
  ```js
  for (const result of contractResults) {
    if (result.stateChange) {
      this.batteryStateStore?.applyStateChange(result.stateChange);
    }
  }
  ```

> **⚠️ Thứ tự tuyệt đối:** execute contract → lưu block → apply state. Không được lưu block trước rồi mới execute.

---

#### T8 — Cập nhật routes và stationNode

**routes/battery.js:**
- [ ] Các endpoint POST (mint, deposit, measure, return, rent): KHÔNG tạo battery object trực tiếp nữa
- [ ] Tạo TX object với `txType` phù hợp, submit vào mempool, return `{ txHash, status: 'pending' }`
- [ ] GET endpoints (`/battery/:id`, `/owner/:nodeId`) vẫn đọc từ BatteryStateStore — **không thay đổi**
- [ ] Cập nhật comment trong route: ghi rõ đây là async operation

**stationNode.js:**
- [ ] Xóa direct calls tới batteryNFT functions
- [ ] Slashing: thay bằng submit `BATTERY_SLASH` TX vào mempool

> **Thay đổi behavior quan trọng:** Client gọi `POST /battery/mint` trước đây nhận battery object ngay. Sau này nhận `{ txHash, status: 'pending' }` và phải poll `GET /battery/:id` để confirm. Ghi rõ trong API docs.

---

### Phase 4 — Kiểm tra CooperationService (1 ngày)

#### T9 — Verify CooperationService alignment

- [ ] Chạy toàn bộ 16 tests `cooperationService.test.js` — mục tiêu: tất cả pass không cần sửa
- [ ] Nếu test fail: thường do `BatteryStateStore` API thay đổi → fix `applyStateChange` interface
- [ ] Verify **Fix B** (CS cap = 0.3): CS từ external cert vẫn bị cap đúng sau refactor
- [ ] Chạy `weightedPBFT.test.js` (9 tests) — verify **Fix A** (weightSnapshot) vẫn nguyên vẹn

---

### Phase 5 — Unit Tests (2–3 ngày, song song với P2/P3)

#### T10 — Test ContractRegistry và SmartContractEngine

**File:** `test/core/contractEngine.test.js` (tạo mới)

| # | Test case | Expected |
|---|---|---|
| 1 | Registry: `register` rồi `get` đúng txType | Trả về đúng contract instance |
| 2 | Registry: `get` txType không tồn tại | Trả về `null` |
| 3 | Engine: pass-through TX không có trong registry | `{ success: true }`, không gọi contract |
| 4 | Engine: valid contract TX — mock return `{ valid: true, stateChange }` | `{ success: true, stateChange }` |
| 5 | Engine: invalid contract TX — mock return `{ valid: false, reason: 'X' }` | throw `ContractError` với đúng reason |
| 6 | Engine: contract throw runtime error | Không crash, wrap thành `ContractError` |
| 7 | Engine: `executeBlock()` với block có 2 battery TX + 1 normal TX | Array 2 stateChanges, bỏ qua TX normal |

---

#### T11 — Test BatteryNFTContract (quan trọng nhất)

**File:** `test/contract/batteryContract.test.js` (tạo mới)

| # | Test case | Input | Expected |
|---|---|---|---|
| 1 | MINT: hợp lệ | TX đủ fields, `currentState = null` | `valid=true`, stateChange tạo battery mới |
| 2 | MINT: thiếu field bắt buộc | TX thiếu `nominalCapacity` | `valid=false`, reason chứa field name |
| 3 | MINT: batteryId đã tồn tại | TX với `currentState != null` | `valid=false`, reason `BATTERY_ALREADY_EXISTS` |
| 4 | MEASURE: tăng cycleCount | `cycleCount=150`, `currentState.cycleCount=100` | `valid=true`, `stateChange.cycleCount=150` |
| 5 | **MEASURE: giảm cycleCount ★** | `cycleCount=80`, `currentState.cycleCount=100` | `valid=false`, reason `MONOTONIC_VIOLATION` |
| 6 | MEASURE: bằng cycleCount | `cycleCount=100`, `currentState.cycleCount=100` | `valid=true` (bằng nhau được phép) |
| 7 | MEASURE: battery không tồn tại | `currentState=null` | `valid=false`, reason `BATTERY_NOT_FOUND` |
| 8 | SLASH: hợp lệ | `fraudCycle=80 < trueCycle=100` | `valid=true`, `stateChange.isSlashed=true` |
| 9 | SLASH: invalid (`fraud >= true`) | `fraudCycle=100 >= trueCycle=80` | `valid=false`, reason `INVALID_SLASH` |
| 10 | DEPOSIT: battery chưa mint | `currentState=null` | `valid=false` |
| 11 | **Pure function check** | Gọi `_handleMeasure`, kiểm tra `currentState` sau đó | `currentState` object không bị mutate |

---

#### T12 — Update tests hiện có

**`test/consensus/pbftService.test.js` (21 tests):**
- [ ] Thêm vào `beforeEach`:
  ```js
  const mockContractEngine = {
    executeBlock: jest.fn().mockResolvedValue([]),
    execute: jest.fn().mockResolvedValue({ success: true })
  };
  ```
- [ ] Inject `mockContractEngine` vào `PBFTService` constructor
- [ ] Không sửa test logic — chỉ thêm mock

**`test/consensus/weightedPBFT.test.js` (9 tests):**
- [ ] Tương tự — thêm mock contractEngine vào setup

**`test/core/batteryNFT.test.js` (9 tests — VIẾT LẠI):**
- [ ] Xóa toàn bộ tests cũ (đang test validation logic đã move sang contract)
- [ ] Viết tests mới: verify `TX_TYPE` enum có đủ 6 values, verify `BatteryNFT` data structure có đủ fields, verify không còn validation function trong file

**`test/core/batteryStateStore.test.js` (7 tests — UPDATE):**
- [ ] Giữ 7 tests cũ (O(1) lookup, idempotent guard)
- [ ] Update tests trigger state qua `applyStateChange()` thay vì `applyBlock()` trực tiếp với battery TX
- [ ] Thêm test: `applyStateChange` với valid stateChange → state được update đúng trong Map

---

## 4. Technical Points quan trọng

### 4.1 Pure Function Contract — nguyên tắc bất biến

Đây là nguyên tắc quan trọng nhất của toàn bộ implementation.

```js
// ✅ ĐÚNG — pure function, không side effect
_handleMeasure(tx, currentState) {
  const { batteryId, cycleCount, healthScore } = tx.batteryData;

  if (cycleCount < currentState.cycleCount) {
    return { valid: false, reason: 'MONOTONIC_VIOLATION' };
  }

  return {
    valid: true,
    stateChange: { ...currentState, cycleCount, healthScore },  // object MỚI
    events: [{ type: 'BATTERY_MEASURED', batteryId, cycleCount }]
  };
}

// ❌ SAI — mutate currentState trực tiếp
_handleMeasure(tx, currentState) {
  currentState.cycleCount = cycleCount;  // KHÔNG ĐƯỢC — không rollback được
  return { valid: true };
}
```

**Lý do:** Nếu PBFT reject block sau khi contract đã chạy (do quorum không đủ, không phải do contract fail), state phải rollback về trước. Nếu handler mutate `currentState` trực tiếp, không có cách rollback an toàn.

---

### 4.2 Error Handling — Contract không được crash Node

```js
// Trong SmartContractEngine.execute():
async execute(tx) {
  try {
    const contract = this.registry.get(tx.txType);
    if (!contract) return { success: true };  // pass-through

    const currentState = this.stateStore.getBattery(tx.batteryData?.batteryId);
    const result = contract.execute(tx, currentState);

    if (!result.valid) {
      // TX bị reject — PBFT xử lý như block invalid
      throw new ContractError(result.reason);
    }

    return { success: true, stateChange: result.stateChange, events: result.events };

  } catch (err) {
    if (err instanceof ContractError) throw err;  // re-throw để PBFT handle
    // Runtime error không mong muốn — log nhưng không crash node
    logError('ContractEngine unexpected error:', err.message);
    throw new ContractError('CONTRACT_RUNTIME_ERROR: ' + err.message);
  }
}
```

---

### 4.3 Hook vào PBFT — điểm chính xác trong pbftService.js

```js
// Trong PBFTService — sau khi đủ 2f+1 COMMIT votes:
async _finalizeBlock(block) {

  // [ĐÃ CÓ] validate block structure
  if (!this.blockchain.validateSingleBlock(block, 'pbft')) return;

  // [MỚI] Execute smart contracts
  let contractResults = [];
  if (this.contractEngine) {
    // Nếu executeBlock() throw → block bị reject, PBFT xử lý bình thường
    contractResults = await this.contractEngine.executeBlock(block);
  }

  // Đính results vào block trước khi lưu (không vào hash)
  block.contractResults = contractResults;

  // [ĐÃ CÓ] lưu block
  this.blockchain.addBlock(block);

  // [MỚI] Apply state changes sau khi block confirmed
  for (const result of contractResults) {
    if (result.stateChange) {
      this.batteryStateStore?.applyStateChange(result.stateChange);
    }
  }
}
```

---

### 4.4 Block structure — thêm contractResults

`contractResults` được thêm vào Block **sau khi hash đã tính** — không ảnh hưởng block hash.

```js
Block {
  // Các fields tham gia vào hash (không đổi):
  index, previousHash, merkleRoot, timestamp, transactions,
  weightSnapshot, weightSnapshotHeight,

  hash,           // SHA-256 của các fields trên — KHÔNG ĐỔI

  // Các fields thêm SAU khi hash tính xong (không vào hash):
  commitProofs,         // đã có từ v2.1
  contractResults: [    // [MỚI] — derived data, có thể tính lại
    { txHash, stateChange, events },
    ...
  ]
}
```

**Lý do không đưa `contractResults` vào hash:** Đây là derived data — có thể tính lại từ transactions và chain state. Không tạo circular dependency với hash computation. Pattern giống với `commitProofs`.

---

### 4.5 Thay đổi behavior API — quan trọng cho client

| | Trước khi có contract | Sau khi có contract |
|---|---|---|
| `POST /battery/mint` | Return battery object ngay (sync) | Return `{ txHash, status: 'pending' }` (async) |
| Lấy kết quả | Có ngay trong response | Poll `GET /battery/:id` sau ~2–5s |
| `GET /battery/:id` | Không đổi | Không đổi |

Client cần cập nhật để handle async flow. Ghi rõ trong API documentation.

---

### 4.6 Contract Versioning — Limitation cần biết

Đây là limitation đã biết của application-level contract. BatteryNFTContract là JavaScript class — nếu logic thay đổi giữa các phiên bản, historical blocks có thể không validate được bằng version mới.

**Mitigation cho prototype:** Single version trong scope luận văn. Ghi vào `package.json`:
```json
{ "contractVersion": "1.0.0" }
```

**Future work:** Thêm `contractVersion` field vào block header, engine chọn đúng version contract khi re-validate historical blocks.

---

## 5. Điểm cần trình bày trong Luận văn

### 5.1 Định nghĩa học thuật (Chapter 3 — System Design)

Trình bày rõ trong subsection mới: **"3.x Application-Level Smart Contract"**:

- **Định nghĩa:** "Application-level smart contract là contract logic được encode thành code, execute deterministically bên trong BFT consensus pipeline, enforce bởi quorum 2f+1 validators trước khi block finalized."
- **So sánh:** Khác Ethereum về implementation (không có EVM/bytecode), giống về nguyên tắc (deterministic, consensus-enforced, immutable audit trail).
- **Precedent học thuật:** Hyperledger Fabric (chaincode), Cosmos (CosmWasm), Hyperledger Sawtooth (Transaction Processor) — đều là application-level, đều được chấp nhận trong academia.
- **Lý do không dùng Ethereum:** VANET yêu cầu BFT finality tức thì, weighted consensus theo CS, và stealth privacy trong cùng pipeline — Ethereum public chain không hỗ trợ.

### 5.2 Thesis Contributions

| Contribution | Mô tả | Section |
|---|---|---|
| PoC-BFT Weighted Consensus | Weighted PBFT theo Contribution Score từ battery health data | Ch.3 Consensus |
| **Application-level smart contract** | BatteryNFT lifecycle management với monotonic invariant enforcement trong PBFT pipeline | **Ch.3 Smart Contract** |
| Anonymous Transactions | Stealth Address ECDH-based OTA | Ch.3 Privacy |
| Security Analysis | Fix A–D: weightSnapshot, CS cap, monotonic invariant, O(1) state | Ch.4 Security |

### 5.3 Limitations cần ghi trung thực

> Hội đồng đánh giá cao sự trung thực hơn là che giấu hạn chế.

**L1 — Contract versioning:** BatteryNFTContract là JS class — nếu logic thay đổi, historical validation có thể không nhất quán. Accepted limitation: single version trong prototype. Future work: contractVersion field trong block header.

**L2 — No sandbox isolation:** Contract chạy trong process của Node, không phải isolated VM như EVM. Bug runtime có thể ảnh hưởng node stability. Mitigated bởi try-catch trong SmartContractEngine — tương đương với Hyperledger Fabric chaincode trong permissioned network.

**L3 — Async confirmation:** Battery operations không còn synchronous — client phải poll để confirm. Trade-off của mọi blockchain system.

### 5.4 Câu hỏi phản biện và câu trả lời

| Câu hỏi | Câu trả lời |
|---|---|
| "Contract của bạn không phải smart contract thật — không có EVM, không có bytecode." | Smart contract là khái niệm, không phải implementation. Hyperledger Fabric dùng Java/Go chaincode, Cosmos dùng WASM — không cần EVM. Tiêu chí là: deterministic execution, consensus enforcement, immutable audit trail — hệ thống này đáp ứng cả ba. |
| "Byzantine validator execute contract, validator khác không — quorum đạt nhưng state diverge?" | Contract execution xảy ra tại Primary trước broadcast PRE-PREPARE. Backup validators verify block qua `validateSingleBlock()`. Nếu state không match, block bị reject. Pattern giống Fabric: Orderer execute, Peers validate và endorse. |
| "Contract versioning? Update logic → historical validation broken?" | Accepted limitation, ghi rõ trong Future Work: thêm `contractVersion` field vào block header, engine chọn đúng version khi re-validate. Vấn đề đã biết trong mọi permissioned blockchain — Fabric giải quyết bằng chaincode versioning. |
| "Tại sao dùng Zod? Có overkill không?" | Zod giải quyết bài toán cụ thể: type-safe validation trước business logic. Không dùng Zod thì phải viết manual type checking — Zod thay thế code boilerplate đó, không thêm dependency không cần thiết. |

### 5.5 References cần cite

- Castro & Liskov (1999) — "Practical Byzantine Fault Tolerance" — cơ sở PBFT
- Hyperledger Fabric Architecture — chaincode pattern precedent
- Bashir (2023), Chapter 13–14 — Hyperledger và smart contract trên permissioned chain
- Dabbagh et al. (2021) — framework đánh giá permissioned blockchain

---

## 6. Definition of Done — Checklist

### 6.1 Code Done

| Hạng mục | Tiêu chí Done | Verify bằng |
|---|---|---|
| ContractRegistry | `register/get/has` hoạt động đúng | Unit test T10 |
| SmartContractEngine | Pass-through TX bình thường; gọi contract cho battery TX | Unit test T10 |
| BatteryNFTContract | Tất cả 6 TX_TYPE có handler; pure function; không mutate state | Unit test T11 |
| Zod schemas | 6 schemas khai báo đủ fields; error message rõ ràng | Unit test T11 |
| PBFT integration | `executeBlock()` được gọi trước `blockchain.addBlock()` | pbftService.test.js |
| BatteryStateStore | `applyStateChange()` update Map đúng; idempotent guard vẫn hoạt động | batteryStateStore.test.js |
| cycleCount check | Đã xóa khỏi `validateSingleBlock()`; sống trong `_handleMeasure()` | blockchain.test.js + batteryContract.test.js |
| API async | `POST /battery/mint` return `{ txHash, status: 'pending' }` | Manual test hoặc route test |

### 6.2 Test Done

| Test file | Tests mục tiêu | Coverage |
|---|---|---|
| `test/core/contractEngine.test.js` (MỚI) | ≥ 7 | Pass-through, valid, invalid, throw, executeBlock |
| `test/contract/batteryContract.test.js` (MỚI) | ≥ 11 | Tất cả TX_TYPE, MONOTONIC_VIOLATION ★, pure function |
| `test/core/batteryNFT.test.js` (REWRITE) | ≥ 5 | TX_TYPE enum, data structure; không test validation nữa |
| `test/core/batteryStateStore.test.js` (UPDATE) | ≥ 9 | `applyStateChange()` + 7 tests cũ pass |
| `test/consensus/pbftService.test.js` (UPDATE) | 21 (giữ nguyên) + mock | Tất cả 21 pass với mock engine |
| `test/consensus/weightedPBFT.test.js` (UPDATE) | 9 (giữ nguyên) + mock | Tất cả 9 pass với mock engine |
| `test/service/cooperationService.test.js` (VERIFY) | 16 (giữ nguyên) | Tất cả pass không cần sửa |
| **Tổng sau migration** | **≥ 200 tests** | **100% pass, không có regression** |

### 6.3 Thesis Documentation Done

- [ ] Thêm subsection "3.x Application-Level Smart Contract" trong Chapter 3
- [ ] Sơ đồ kiến trúc cập nhật: thêm `SmartContractEngine` layer giữa PBFT và `BatteryStateStore`
- [ ] Bảng so sánh: Application-level vs Ethereum smart contract vs Hyperledger chaincode
- [ ] Ghi nhận 3 limitations (phần 5.3)
- [ ] Thêm references: Hyperledger Fabric Architecture, Bashir (2023)
- [ ] Cập nhật API documentation: ghi rõ battery POST endpoints là async

---

> **Cập nhật tài liệu:** Mọi thay đổi kiến trúc phát sinh trong quá trình triển khai cần được cập nhật vào file này và vào `technicalPointImportant.md`.
