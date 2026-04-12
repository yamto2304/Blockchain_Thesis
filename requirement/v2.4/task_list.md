# v2.4 Task List — VANET Blockchain Architecture Refactor

**Mục tiêu:** Đưa codebase về đúng kiến trúc 6-layer (L0–L5) theo nguyên tắc Separation of Concerns, tương đương CometBFT / Cosmos ABCI.

**Ngày:** 08/04/2026  
**Tổng tasks:** 18  
**Cập nhật lần cuối:** 09/04/2026 (Bước 7 hoàn thành — IS-5 fixed)  

---

## Thứ tự thực hiện

### Bước 1 — Tạo Execution Layer skeleton (commit riêng)

- [x] **T-01** `CREATE` Tạo thư mục `src/execution/` và `src/execution/contracts/`. Tạo `index.js` export public API. Entry point của L3.
  - _Issue: IS-2, IS-4 | Priority: P0_

- [x] **T-02** `CREATE` Tạo `src/execution/executionEngine.js` — class `ExecutionEngine` với constructor `({contractEngine, stateStore})`, stub hai method:
  - `async processProposal(block)` → `{ valid, stateRoot, contractResults }`
  - `async finalizeBlock(block, contractResults)` → `{ appHash }`
  - _Issue: IS-1 | Priority: P0_

---

### Bước 2 — Di chuyển files vào Execution Layer (chạy `npm test` sau bước này)

- [x] **T-03** `MOVE` `core/smartContractEngine.js` → `execution/smartContractEngine.js`. Cập nhật import trong `pbftNode.js` và test files. Không đổi logic.
  - _Issue: IS-2 | Priority: P0_

- [x] **T-04** `MOVE` `core/batteryNFT.js` → `execution/batteryNFT.js`. Cập nhật import trong `stationNode.js` và test files. Không đổi logic.
  - _Issue: IS-2 | Priority: P0_

- [x] **T-05** `MOVE` `core/batteryStateStore.js` → `execution/batteryStateStore.js`. Cập nhật imports. Bước chuẩn bị cho IS-3 (chưa xóa khỏi `blockchain.js` ở bước này).
  - _Issue: IS-2 | Priority: P0_

- [x] **T-06** `MOVE` `core/contractRegistry.js` → `execution/contractRegistry.js`. Cập nhật import trong `pbftNode.js`.
  - _Issue: IS-2 | Priority: P1_

- [x] **T-07** `MOVE` `contract/batteryNFTContract.js` và `contract/batterySchema.js` → `execution/contracts/`. Xóa thư mục `src/contract/` sau khi cập nhật toàn bộ imports.
  - _Issue: IS-4 | Priority: P1_

---

### Bước 3 — Refactor pbftNode.js wiring (trước khi sửa pbftService)

- [x] **T-09** `REFACTOR` `node/pbftNode.js`: Khởi tạo `ExecutionEngine`. Truyền vào `PBFTService` constructor qua trường `executionInterface`. Xóa dòng `this.pbftService.contractEngine = this.contractEngine`.
  - _Issue: IS-1 | Priority: P0_

- [x] **T-10** `REFACTOR` `node/pbftNode.js` — `_handlePBFTCommit()`: Sau `blockchain.addBlock(block)`, gọi `await this.executionEngine.finalizeBlock(block, block.contractResults)`. Xóa vòng lặp tự gọi `batteryStateStore.applyStateChange()`.
  - _Issue: IS-1 | Priority: P0_

---

### Bước 4 — ⚠️ Refactor pbftService.js (commit riêng — bước khó nhất)

- [x] **T-08** `REFACTOR` `consensus/pbftService.js`:
  - Thay `this.contractEngine` bằng `this.exec` (executionInterface — duck type)
  - `propose()`: gọi `this.exec.processProposal(block)` thay vì `contractEngine.executeBlock()`
  - `onPrePrepare()`: tương tự
  - Xóa toàn bộ import `SmartContractEngine`, `BatteryNFTContract`, `BatteryStateStore`
  - Semantic giữ nguyên: primary validate → backup verify → commit finalize
  - _Issue: IS-1 | Priority: P0_

---

### Bước 5 — Loại BatteryStateStore khỏi Core Layer (chạy toàn bộ test sau bước này)

- [x] **T-12** `REFACTOR` `core/blockchain.js` constructor: Xóa `this.batteryStateStore = new BatteryStateStore()`. Xóa import `BatteryStateStore`. Sau bước này `blockchain.js` không import bất kỳ thứ gì từ `src/execution/`.
  - _Issue: IS-3 | Priority: P0_

- [x] **T-13** `REFACTOR` `core/blockchain.js` — `addBlock()`: Xóa dòng `this.batteryStateStore.applyBlock(block)`. `addBlock()` chỉ push block vào `this.blocks` và gọi `saveToStorage()`. State application do `ExecutionEngine.finalizeBlock()` đảm nhiệm.
  - _Issue: IS-3 | Priority: P0_

- [x] **T-14** `REFACTOR` `core/blockchain.js` — `validateSingleBlock()`: Xóa toàn bộ đoạn check `BATTERY_MEASURE` invariant (comment "Fix D"). `validateSingleBlock()` chỉ kiểm tra block structure + commitProofs. Battery invariant được enforce bởi `BatteryNFTContract` trong L3.
  - _Issue: IS-3 | Priority: P0_

- [x] **T-15** `REFACTOR` `core/blockchain.js` — `restoreFromStorage()`: Xóa đoạn rebuild `BatteryStateStore`. Thêm optional callback `this.onBlocksRestored(blocks)` → `ExecutionEngine` tự gọi để rebuild state sau khi load xong.
  - _Issue: IS-3 | Priority: P1_

---

### Bước 6 — Cập nhật Tests

- [x] **T-11** `UPDATE TEST` `test/consensus/pbftService.test.js`: Thay mock `contractEngine` bằng mock `executionInterface: { processProposal: jest.fn(), finalizeBlock: jest.fn() }`. Xác nhận consensus tests pass hoàn toàn không cần battery logic thật.
  - _Issue: IS-1 | Priority: P1_

- [x] **T-18** `UPDATE TEST` Chạy toàn bộ test suite. Fix các test bị break do import path thay đổi (T-03 → T-07). Thêm integration test: `ExecutionEngine.finalizeBlock()` trả về `appHash` xác định (deterministic). Verify consensus tests không phụ thuộc execution.
  - _Issue: — | Priority: P1_

---

### Bước 7 — AppHash / StateRoot (IS-5)

- [x] **T-17** `UPDATE` `core/block.js`: Thêm field `appHash = null` vào `Block` schema. `appHash` do `ExecutionEngine` set sau `finalizeBlock()`, không tham gia vào `computeBlockHash()` — đây là post-execution metadata.
  - _Issue: IS-5 | Priority: P2_

- [x] **T-16** `IMPLEMENT` `execution/executionEngine.js` — `_computeStateRoot()`:
  - Sort batteries by `batteryId` → `JSON.stringify` → `sha256` → hex string
  - Gắn kết quả vào `block.appHash` trong `finalizeBlock()`
  - `appHash` được gắn SAU khi consensus commit, không ảnh hưởng block hash
  - _Issue: IS-5 | Priority: P2_

---

## Definition of Done

| # | Điều kiện | Status |
|---|-----------|--------|
| 1 | `src/core/` không còn import từ `src/execution/` hoặc `src/contract/` | ✅ DONE |
| 2 | `pbftService.js` không import `SmartContractEngine`, `BatteryNFTContract`, hay `BatteryStateStore` | ✅ DONE |
| 3 | `pbftService.js` chỉ biết `executionInterface` (duck type), không biết implementation | ✅ DONE |
| 4 | `blockchain.addBlock()` không gọi bất kỳ battery state method nào | ✅ DONE |
| 5 | `ExecutionEngine.finalizeBlock()` là điểm duy nhất apply state vào `BatteryStateStore` | ✅ DONE |
| 6 | Thư mục `src/contract/` đã được xóa — toàn bộ nội dung nằm trong `src/execution/contracts/` | ✅ DONE |
| 7 | Unit tests của consensus pass hoàn toàn không cần battery contract thật | ✅ DONE |
| 8 | `block.appHash` được set sau mỗi `finalizeBlock()` | ✅ DONE |
| 9 | `npm test` toàn bộ pass | ✅ DONE (193/193) |

---

## Issue Summary

| Issue | Vấn đề | Severity | Tasks |
|-------|--------|----------|-------|
| IS-1 | Consensus gọi trực tiếp Contract Execution — vi phạm SoC | Critical | T-08, T-09, T-10, T-11 |
| IS-2 | SmartContractEngine, BatteryNFT, BatteryStateStore nằm sai trong `src/core/` | High | T-01, T-02, T-03, T-04, T-05 |
| IS-3 | Blockchain core phụ thuộc BatteryStateStore (execution concern) | High | T-12, T-13, T-14, T-15 |
| IS-4 | `src/contract/` không thuộc rõ layer nào | Medium | T-06, T-07 |
| IS-5 | Không có AppHash / StateRoot sau mỗi block execution | Medium | T-16, T-17, T-18 |
