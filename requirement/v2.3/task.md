# Task List – PoC-BFT Implementation (v2.3)

> **Dựa trên spec:** `poc_bft_implementation_spec.md` (v1.0) + `poc_bft_implementation_spec_v2.md` (v2.0 – bản ưu tiên)  
> **Foundation:** v2.3.0 (131 tests, 100% pass)  
> **Mục tiêu:** Bổ sung PoC-BFT (Proof of Contribution BFT) cho EV Battery Sharing  
> **Cập nhật:** 2026-03-30

---

## CRITICAL FIXES từ v2.0 (phải implement)

| Fix | Vấn đề gốc | Giải pháp |
|-----|------------|-----------|
| **Fix A** | `normalizeWeights()` tính realtime → mỗi node tính khác nhau → consensus failure | Weight Snapshot embed vào block header, tham gia vào block hash |
| **Fix B** | CS Certificate trust tuyệt đối → Byzantine RSU cấp CS vô hạn | `HANDOFF_CS_CAP = 0.3`; on-chain data luôn override cert; `externalCSStore` riêng |
| **Fix C** | Invariant cycleCount chỉ check tại local `addBlock` → chain giả bypass qua sync | Thêm invariant check vào `validatePeerBlocksPBFT()` dùng accumulated Map |
| **Fix D** | `_getBatteriesByOwner()` scan O(N blocks) mỗi query → CPU bottleneck | `BatteryStateStore` class: incremental update O(1)/block, query O(k) |

---

## PHASE 0 – Config (1 ngày)

- [ ] **[MODIFY] `src/config/global.js`** – Thêm POC_BFT + STATION config block
  - [ ] `POC_BFT.CS_WEIGHTS`: `ALPHA=0.5`, `BETA=0.3`, `GAMMA=0.2`, `LAMBDA=1/86400000`
  - [ ] `POC_BFT.WEIGHTED_QUORUM`: `2/3`
  - [ ] `POC_BFT.WEIGHT_SNAPSHOT_DELAY`: `10` *(★ Fix A – số block lag)*
  - [ ] `POC_BFT.HANDOFF_CS_CAP`: `0.3` *(★ Fix B)*
  - [ ] `POC_BFT.HANDOFF_CS_TTL_MS`: `300000` (5 phút)
  - [ ] `POC_BFT.EQUAL_WEIGHT_FALLBACK`: `true`
  - [ ] `POC_BFT.KNOWN_VALIDATORS`: `{}` ⚠️ *Phải điền trước khi deploy*
  - [ ] `STATION.WHITELIST`: `{}`
  - [ ] `STATION.MAX_MEASUREMENT_AGE_MS`: `60000`

---

## PHASE 1 – Core Foundation (Tuần 1) ★ Priority

### 1.1 BatteryStateStore *(★ Fix D – NEW)*

- [ ] **[NEW] `src/core/batteryStateStore.js`**
  - [ ] Class `BatteryStateStore` với `batteries: Map<batteryId, BatteryNFT>` và `ownerIndex: Map<nodeId, Set<batteryId>>`
  - [ ] `applyBlock(block)` – idempotent guard (`lastAppliedHeight`), xử lý 5 TX types
  - [ ] `_applyMint(tx)` – tạo entry mới trong `batteries` + `ownerIndex`
  - [ ] `_applyMeasure(tx)` – update `cycleCount`, `healthScore`, `lastStation` *(không check invariant ở đây)*
  - [ ] `_applyDeposit(tx)` / `_applyReturn(tx)` / `_applyRent(tx)` – update `depositStatus`, `currentStation`
  - [ ] `getBattery(batteryId)` – O(1)
  - [ ] `getBatteriesByOwner(nodeId)` – O(k)
  - [ ] `getSnapshotAtHeight(height, blockchain)` – build temporary store từ `blockchain.blocks[0..height]` *(chỉ gọi khi Primary propose block)*

- [ ] **[MODIFY] `src/core/blockchain.js`** – Tích hợp BatteryStateStore
  - [ ] Constructor: khởi tạo `this.batteryStateStore = new BatteryStateStore()`
  - [ ] `addBlock()`: gọi `this.batteryStateStore.applyBlock(block)` sau `this.blocks.push(block)`
  - [ ] `restoreFromStorage()`: rebuild store bằng cách iterate qua `this.blocks`

### 1.2 BatteryNFT Data Structure

- [ ] **[NEW] `src/core/batteryNFT.js`**
  - [ ] Định nghĩa BatteryNFT object structure (immutable + mutable + status fields)
  - [ ] `createBatteryNFT(params)` – tạo NFT object (chưa on-chain)
  - [ ] `applyMeasurement(battery, measurement, stationNodeId)` – enforce monotonic invariant, return `null` nếu vi phạm
  - [ ] ~~`getBatteryFromChain(blockchain, batteryId)`~~ *→ Không dùng nữa (Fix D); thay bằng `batteryStateStore.getBattery()`*
  - [ ] Định nghĩa `TX_TYPE` enum: `BATTERY_MINT`, `BATTERY_DEPOSIT`, `BATTERY_RENT`, `BATTERY_RETURN`, `BATTERY_MEASURE`, `BATTERY_SLASH`

### 1.3 Monotonic Invariant – 2 nơi enforce *(★ Fix C)*

- [ ] **[MODIFY] `src/core/blockchain.js`** – `validateSingleBlock()`
  - [ ] Sau PBFT check: với mỗi `BATTERY_MEASURE` TX, dùng `this.batteryStateStore.getBattery()` (O(1), Fix D), reject nếu `cycleCount` giảm

- [ ] **[MODIFY] `src/core/blockchain.js`** – `validatePeerBlocksPBFT()` *(★ Fix C)*
  - [ ] Build `batteryStateMap = new Map()` (accumulated, per-battery cycleCount)
  - [ ] Khi duyệt từng block từ peer: với `BATTERY_MEASURE` TX, check `cycleCount >= prev` trong Map, reject toàn bộ chain nếu vi phạm
  - [ ] ⚠️ *Không dùng `batteryStateStore` ở đây vì chain chưa ở local*

### 1.4 blockHash – Include weightSnapshot *(★ Fix A)*

- [ ] **[MODIFY] `src/utils/blockHash.js`** – `computeBlockHash()`
  - [ ] Thêm `weightSnapshot: block.weightSnapshot ?? null` và `weightSnapshotHeight: block.weightSnapshotHeight ?? null` vào dữ liệu hash
  - [ ] Đảm bảo null-safe (backward compatible với blocks cũ không có snapshot)

### 1.5 Tests – Phase 1

- [ ] **[NEW] `test/core/batteryStateStore.test.js`** (7 test cases)
  - [ ] T1: `applyBlock` với BATTERY_MINT TX → `batteries` Map có entry
  - [ ] T2: `applyBlock` với BATTERY_MEASURE TX → `cycleCount` update
  - [ ] T3: `applyBlock` cùng index 2 lần → idempotent (chỉ apply 1 lần)
  - [ ] T4: `getBattery` sau MINT → đúng object
  - [ ] T5: `getBatteriesByOwner` → đúng danh sách
  - [ ] T6: `getSnapshotAtHeight(5)` → chỉ reflect blocks 0–5
  - [ ] T7: Simulate restart – rebuild từ blocks → state giống build từ đầu

- [ ] **[NEW] `test/core/batteryNFT.test.js`** (9 test cases)
  - [ ] T1: `createBatteryNFT` – valid input → object có đủ fields
  - [ ] T2: `applyMeasurement` – `cycleCount` tăng → OK
  - [ ] T3: `applyMeasurement` – `cycleCount` không đổi → OK
  - [ ] T4: `applyMeasurement` – `cycleCount` GIẢM → `null` *(invariant violation)*
  - [ ] T5: `applyMeasurement` – `healthScore` out of range → `null`
  - [ ] T6–T7: `validateSingleBlock` với MEASURE TX hợp lệ / vi phạm → `true` / `false`
  - [ ] T8–T9: `validatePeerBlocksPBFT` với MEASURE TX vi phạm / hợp lệ → `false` / `true` *(★ Fix C)*

---

## PHASE 2 – CooperationService (Tuần 1–2)

- [ ] **[NEW] `src/service/cooperationService.js`**

  - [ ] Constructor: `{ nodeId, cryptoService, blockchain }` – không phụ thuộc PBFTService
    - [ ] `this.externalCSStore = new Map()` *(★ Fix B – store riêng cho external cert)*
    - [ ] Không có `csCache` với TTL nữa (Fix D – dùng `batteryStateStore` trực tiếp)

  - [ ] `computeBatteryCS(battery)` → `number ∈ [0.0, 1.0]`
    - [ ] Công thức: `(1 − cycleCount/maxCycle) × (healthScore/100)`
    - [ ] Edge cases: `cycleCount >= maxCycle → 0.0`; `maxCycle <= 0 → throw`; `healthScore out of [0,100] → throw`

  - [ ] `computeNodeCS(nodeId)` – nguồn dữ liệu từ `batteryStateStore` (O(k), Fix D)
    - [ ] Ưu tiên on-chain: `deposited.length > 0` → tính từ chain (`ALPHA * batteryCS + BETA * depositDuration * LAMBDA + GAMMA * reliabilityScore`)
    - [ ] *(★ Fix B)* Fallback external cert: nếu không có on-chain → check `externalCSStore` (còn hạn không)
    - [ ] Return `{ nodeId, nodeCS, source: 'on_chain'|'external_capped'|'none', ... }`

  - [ ] `computeWeightsAtHeight(height)` *(★ Fix A)*
    - [ ] Gọi `batteryStateStore.getSnapshotAtHeight(height, blockchain)`
    - [ ] Tính `rawScores` cho tất cả owners trong snapshot (chỉ dùng BatteryCS component)
    - [ ] Normalize → plain object `{ nodeId: weight }`, equal-weight fallback nếu total = 0

  - [ ] `normalizeWeights(nodeIds)` → `Map<nodeId, normalizedWeight>` (tổng = 1.0)
    - [ ] Equal-weight fallback khi tất cả CS = 0

  - [ ] `electPrimary(validatorNodeIds)` → `string` (nodeId có CS cao nhất)
    - [ ] Tie-breaking: alphabetical (deterministic)

  - [ ] `importExternalCS(nodeId, externalNodeCS, issuerNodeId)` *(★ Fix B)*
    - [ ] Ignore nếu node đã có on-chain deposited batteries
    - [ ] Cap: `cappedCS = Math.min(externalNodeCS, POC_BFT_CONFIG.HANDOFF_CS_CAP)` (0.3)
    - [ ] Lưu vào `externalCSStore` với `expiresAt`

  - [ ] `exportCSCertificate(nodeId, privateKey)` → signed cert object
    - [ ] Format: `{ nodeId, nodeCS, timestamp, expiresAt, signature }`
    - [ ] `signature = ECDSA_sign(JSON.stringify({nodeId,nodeCS,timestamp,expiresAt}), privKey)`

  - [ ] `verifyCSCertificate(cert, issuerPublicKey)` → `{ valid: boolean, reason?: string }`
    - [ ] Verify ECDSA signature
    - [ ] Check `cert.expiresAt > Date.now()`
    - [ ] Check `cert.nodeCS >= 0`
    - [ ] Check `cert.nodeId` khớp với issuer

  - [ ] Private helpers:
    - [ ] `_computeDepositDuration(nodeId)` – tính tổng thời gian deposit từ event log
    - [ ] `_computeReliabilityScore(nodeId)` – default `1.0`, range `[0,1]`

- [ ] **[NEW] `test/service/cooperationService.test.js`** (16 test cases)
  - [ ] T1–T5: `computeBatteryCS` các trường hợp (pin mới/50%/hết đời/cycle≥max/invalid healthScore)
  - [ ] T6: `computeNodeCS` – có on-chain data → `source = 'on_chain'`
  - [ ] T7: `computeNodeCS` – không on-chain, có cert → `source = 'external_capped'`
  - [ ] T8: `computeNodeCS` – không có gì → `nodeCS = 0`
  - [ ] T9: `computeWeightsAtHeight` – tổng weights = 1.0
  - [ ] T10: `computeWeightsAtHeight` – tất cả CS = 0 → equal weights
  - [ ] T11: `importExternalCS` – cap enforced → `cappedCS ≤ 0.3`
  - [ ] T12: `importExternalCS` – node có on-chain data → ignored
  - [ ] T13–T16: Certificate export/verify (valid / expired / bad sig / tampered)

---

## PHASE 3 – Weighted PBFT (Tuần 2)

- [ ] **[MODIFY] `src/consensus/pbftService.js`**

  - [ ] Constructor: thêm `cooperationService = null` (optional, fallback equal-weight)

  - [ ] `propose(block, privateKey)` – embed weight snapshot *(★ Fix A)*
    - [ ] Tính `snapshotHeight = Math.max(0, blocks.length - 1 - WEIGHT_SNAPSHOT_DELAY)`
    - [ ] Set `block.weightSnapshot = cooperationService.computeWeightsAtHeight(snapshotHeight)`
    - [ ] Set `block.weightSnapshotHeight = snapshotHeight`
    - [ ] Block hash tính SAU KHI set snapshot (snapshot tham gia vào hash)
    - [ ] Fallback `null` nếu `cooperationService = null`

  - [ ] `_getWeightFromBlock(block, nodeId)` *(method mới)*
    - [ ] `block.weightSnapshot` không có → equal weight `1/totalNodes`
    - [ ] `block.weightSnapshot[nodeId] ?? 0.0`

  - [ ] `onPrepare()` – weighted sum thay vì vote count *(★ Fix A)*
    - [ ] `weightSum = Σ _getWeightFromBlock(pendingBlock, nId)` qua các voters
    - [ ] `if (weightSum >= POC_BFT_CONFIG.WEIGHTED_QUORUM)` → PREPARED

  - [ ] `onCommit()` – tương tự weighted quorum

  - [ ] `isPrimary()` – CS-based election với KNOWN_VALIDATORS
    - [ ] `cooperationService = null` → round-robin (backward compat)
    - [ ] `validators = Object.keys(POC_BFT_CONFIG.KNOWN_VALIDATORS || {})`
    - [ ] Rỗng → fallback round-robin
    - [ ] Có validators → `electPrimary(validators) === this.nodeId`

  - [ ] `getConsensusMode()` → `'weighted_poc_bft'` hoặc `'equal_weight_pbft'`

  - [ ] **Backward compatibility:** Khi `cooperationService = null`, toàn bộ 21 test cases cũ PHẢI VẪN PASS

- [ ] **[NEW] `test/consensus/weightedPBFT.test.js`** (9 test cases)
  - [ ] T1: 1 node weight 0.8 gửi COMMIT → commit (0.8 ≥ 2/3)
  - [ ] T2: 2 nodes weight 0.35+0.35 gửi COMMIT → commit (0.7 ≥ 2/3)
  - [ ] T3: tổng weight 0.6 < 2/3 → không commit
  - [ ] T4: `weightSnapshot = null` → equal weight fallback (3/4 votes đạt quorum)
  - [ ] T5: CS-based primary = node có CS cao nhất
  - [ ] T6: `cooperationService = null` → round-robin (backward compat)
  - [ ] T7: `weightSnapshot` tham gia vào block hash → tamper snapshot = hash mismatch
  - [ ] T8: Primary fake `weightSnapshot` thấp → backup reject tại `onPrePrepare`
  - [ ] T9: 21 tests cũ vẫn pass (backward compat)

---

## PHASE 4 – Station, API & Handoff (Tuần 3)

### 4.1 StationNode

- [ ] **[NEW] `src/node/stationNode.js`** (extends `BlockchainNode`)
  - [ ] Constructor: `nodeId, port, initialPeers, stationConfig = {}`
    - [ ] `this.stationType = 'station_oracle'`
    - [ ] `this.maxSlots = stationConfig.maxSlots || 10`
    - [ ] `this.slots = new Map(...)` (slot-0 .. slot-N, init `null`)

  - [ ] `receiveBattery(batteryId, measurement, slotId)` → `{ success, measurementTX?, error? }`
    1. Check slot available
    2. `this.blockchain.batteryStateStore.getBattery(batteryId)` – O(1), Fix D
    3. Verify `cycleCount` không giảm – reject nếu vi phạm
    4. Tạo + ký `BATTERY_MEASURE` TX
    5. Update slot + broadcast qua gossip

  - [ ] `detectSlashing(incomingMeasurementTX)` → `{ isFraud: boolean, slashTarget?, evidence? }`
    - [ ] Fraud condition: `cycleCount < onChain.cycleCount` (physically impossible)
    - [ ] Return `{ isFraud: true, slashTarget: incomingTX.from, evidence: {...} }` nếu fraud

  - [ ] Slashing TX format: `{ txType: 'BATTERY_SLASH', from, slashTarget, evidence, timestamp, hash, signature }`
    - [ ] *Scope note: "slashed" chỉ cần mark `isSlashed: true` trong `STATION_WHITELIST`, chưa cần token transfer*

  - [ ] Station-specific routes (thêm vào node):
    - `POST /station/receive-battery`
    - `POST /station/release-battery`
    - `GET /station/slots`
    - `GET /station/batteries`

### 4.2 Battery Routes API

- [ ] **[NEW] `src/routes/battery.js`** (7 endpoints)
  - [ ] `POST /battery/mint` – Tạo BatteryNFT (station ký)
  - [ ] `GET /battery/:batteryId` – State hiện tại từ `batteryStateStore`
  - [ ] `POST /battery/deposit` – Vehicle gửi pin vào station
  - [ ] `POST /battery/rent` – Xe thuê pin
  - [ ] `POST /battery/return` – Xe trả pin
  - [ ] `GET /battery/owner/:nodeId` – Tất cả pin của vehicle
  - [ ] `GET /battery/cs/:nodeId` – NodeCS breakdown (response bao gồm `note: "actual voting weight is from block.weightSnapshot at propose time"`)

- [ ] **[MODIFY] `src/node/blockchainNode.js`** – Mount `/battery` routes
  ```javascript
  if (this.cooperationService) {
      this.app.use('/battery', require('../routes/battery')(...));
  }
  ```

### 4.3 CS Handoff

- [ ] **[MODIFY] `src/node/pbftNode.js`**
  - [ ] Inject `CooperationService` vào constructor
  - [ ] `syncOnStartup()`: thêm Step 2 – `await this._exchangeCSCertificates(peers)` (sau `_exchangePeerPublicKeys`)
  - [ ] `_exchangeCSCertificates(peers)`:
    - Fetch `GET /pbft/cs-certificate` từ mỗi peer
    - Verify ECDSA signature bằng key từ `peerPublicKeys`
    - Gọi `cooperationService.importExternalCS(cert.nodeId, cert.nodeCS, cert.nodeId)` *(với cap, Fix B)*

- [ ] **[MODIFY] `src/routes/pbft.js`** – Thêm endpoint
  - [ ] `GET /pbft/cs-certificate` → trả về signed NodeCS cert của node hiện tại

---

## PHASE 5 – Benchmark (Tuần 4)

- [ ] **[NEW] `benchmark/poc_bft_eval.js`**
  - [ ] **RQ1 – Weighted vs Equal-weight Latency**
    - [ ] Chạy 1000 TXs với `cooperationService` injected (weighted mode)
    - [ ] Chạy 1000 TXs không inject (equal weight mode)
    - [ ] Measure: `avgLatency`, `p50`, `p95`, `TPS`
  - [ ] **RQ6 – Odometer Fraud Rejection (100% expected)**
    - [ ] Tạo battery với `cycleCount = 100`
    - [ ] Submit 100 measurements với `cycleCount < 100` → 100% bị reject
  - [ ] Output: `benchmark/results.json`
    ```json
    {
      "timestamp": "...",
      "environment": { "nodes": 4, "f": 1, "networkLatency": "0ms" },
      "rq1": { "weighted": { "avgLatency": 0, "p50": 0, "p95": 0, "tps": 0 },
               "equalWeight": { "avgLatency": 0, "p50": 0, "p95": 0, "tps": 0 } },
      "rq6": { "fraudAttempts": 100, "rejected": 100, "rejectionRate": 1.0 }
    }
    ```

---

## PHASE 6 – Tài Liệu

- [ ] **[MODIFY] `docs/architecture.md`**
  - [ ] Mục 3 – Node Types: Thêm `StationNode` row + inheritance diagram
  - [ ] Mục 4 – Directory: Thêm `batteryStateStore.js`, `batteryNFT.js`, `cooperationService.js`, `stationNode.js`, `battery.js`, `benchmark/`
  - [ ] Mục 6 – Block Structure: Thêm section 6.6 (Battery TX types + `txType`/`batteryData` fields), section 6.7 (`block.weightSnapshot` + `block.weightSnapshotHeight` trong block header, tham gia vào hash)
  - [ ] Mục 8 – PBFT: Thêm 8.4 "Weighted Quorum – Weight Snapshot Pattern", 8.5 "CS-based Primary Election"
  - [ ] Mục 9 – Design Decisions: Thêm 9.6 (BatteryStateStore là index), 9.7 (Weight Snapshot tại N−k), 9.8 (KNOWN_VALIDATORS whitelist)
  - [ ] Mục 11 – Technical Points: Thêm 11.9–11.12

- [ ] **[MODIFY] `docs/api_reference.md`**
  - [ ] Thêm Section 8: Battery (7 endpoints)
  - [ ] Thêm `GET /pbft/cs-certificate` vào Section 3 (PBFT)
  - [ ] Cập nhật bảng domain/prefix đầu tài liệu

- [ ] **[MODIFY] `docs/technicalPointImportant.md`** – Lỗ hổng mới
  - [ ] **Lỗ hổng 14** – `WEIGHT_SNAPSHOT_DELAY` trade-off (quá lớn → stale, quá nhỏ → chưa sync). Giá trị 10 phù hợp localhost. VANET thực cần tune.
  - [ ] **Lỗ hổng 15** – `BatteryStateStore` in-memory. Production cần persistent store.
  - [ ] **Lỗ hổng 16** – Handoff CS expiry (sau 5 phút cert hết hạn → CS về 0 → equal weight fallback). Không mất liveness.
  - [ ] **Lỗ hổng 17** – `KNOWN_VALIDATORS` phải điền trước deploy ⚠️. Nếu rỗng → fallback round-robin. Quy trình: start 4 nodes → lấy nodeId → điền vào `global.js` → restart.

- [ ] *[Optional]* **`docs/data-flow-diagrams.md`** – Thêm Battery Sharing Flow diagrams
  - Battery Deposit, Battery Rent, Slashing Flow, CS Handoff Flow

- [ ] **PHASE 7 – Paper Writing**
  - [ ] Điền `KNOWN_VALIDATORS` từ 4 running nodes trước khi chạy benchmark
  - [ ] Section 4 (Implementation) + Section 5 (Evaluation Results)

---

## Files Summary

### Files mới cần tạo
```
src/core/batteryStateStore.js          [NEW ★ Fix D]
src/core/batteryNFT.js                 [NEW]
src/service/cooperationService.js      [NEW]
src/node/stationNode.js                [NEW]
src/routes/battery.js                  [NEW]
benchmark/poc_bft_eval.js              [NEW]

test/core/batteryStateStore.test.js    [NEW] – 7 test cases
test/core/batteryNFT.test.js           [NEW] – 9 test cases
test/service/cooperationService.test.js [NEW] – 16 test cases
test/consensus/weightedPBFT.test.js    [NEW] – 9 test cases
```

### Files hiện tại cần sửa
```
src/config/global.js          [MODIFIED] – POC_BFT + STATION config
src/utils/blockHash.js        [MODIFIED ★ Fix A] – weightSnapshot vào hash
src/consensus/pbftService.js  [MODIFIED] – weighted quorum + snapshot + CS primary
src/core/blockchain.js        [MODIFIED] – BatteryStateStore + invariant check x2
src/node/pbftNode.js          [MODIFIED] – inject CooperationService + handoff
src/routes/pbft.js            [MODIFIED] – /pbft/cs-certificate endpoint
```

---

## Minimum Viable Path (short paper)

> Phase 0 + Phase 1 (invariant + BatteryStateStore) + Phase 2 (computeBatteryCS + computeNodeCS) + RQ6 benchmark  
> → CS computation + invariant rejection 100%. Đủ cho 4-page short paper.

---

*Spec tổng hợp từ v1.0 + v2.0. Khi xung đột, v2.0 được ưu tiên (bản sửa lỗi có 4 critical fixes A,B,C,D).*
