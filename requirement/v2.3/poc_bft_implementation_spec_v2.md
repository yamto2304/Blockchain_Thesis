# PoC-BFT Implementation Specification
# VANET Blockchain – Battery Sharing Extension

> **Phiên bản:** v2.0 (Critical fixes applied)
> **Dựa trên:** Foundation v2.3.0 (131 tests, 100% pass)
> **Mục tiêu:** Bổ sung PoC-BFT (Proof of Contribution BFT) cho EV Battery Sharing
> **Cập nhật:** 2026-03-30

---

## CHANGELOG v1.0 → v2.0

| Fix | Vấn đề gốc (v1.0) | Giải pháp (v2.0) |
|-----|-------------------|-----------------|
| **A** | `normalizeWeights()` tính realtime → mỗi node tính khác nhau → consensus failure | Weight Snapshot embed vào block header tại height N−k, tham gia vào block hash |
| **B** | CS Certificate trust tuyệt đối → Byzantine RSU cấp CS vô hạn cho vehicle độc hại | `HANDOFF_CS_CAP = 0.3`; on-chain data luôn override external cert; `externalCSStore` riêng |
| **C** | Invariant cycleCount chỉ check tại local `addBlock` → chain giả bypass qua sync | Thêm monotonic invariant check vào `validatePeerBlocksPBFT()` dùng accumulated Map |
| **D** | `_getBatteriesByOwner()` scan O(N blocks) mỗi query → CPU bottleneck | `BatteryStateStore` class: incremental update O(1)/block, query O(k) |

---

## MỤC LỤC

1. [Tổng quan thay đổi kiến trúc](#1)
2. [Module A – BatteryStateStore ★ NEW (Fix D)](#2)
3. [Module B – CooperationService](#3)
4. [Module C – BatteryNFT](#4)
5. [Module D – Weighted PBFT](#5)
6. [Module E – StationNode + Oracle](#6)
7. [Module F – CS Handoff](#7)
8. [Module G – Battery Routes API](#8)
9. [Module H – Benchmark Script](#9)
10. [Tài liệu cần bổ sung / cập nhật](#10)
11. [Thứ tự triển khai](#11)

---

## 1. Tổng Quan Thay Đổi Kiến Trúc

### 1.1 Kiến trúc mới (PoC-BFT v3.0)

```
Layer 4 – API            /blockchain /wallet /gossip /pbft /nodes  [/battery NEW]
Layer 3 – Consensus      PBFTService – weighted voting từ block.weightSnapshot  [MODIFIED]
Layer 2 – Service        WalletService  CryptoService  StealthService
                         CooperationService  [NEW]
Layer 1 – Core           Blockchain  Block  Merkle  SortedMempool
                         BatteryNFT (data structure)          [NEW]
                         BatteryStateStore (incremental index) [NEW ★ Fix D]
                         validateSingleBlock() + invariant     [MODIFIED]
                         validatePeerBlocksPBFT() + invariant  [MODIFIED ★ Fix C]
                         blockHash.js + weightSnapshot          [MODIFIED ★ Fix A]
Layer 0 – Network        GossipService  syncOnStartup
                         StationNode (extends BlockchainNode)  [NEW]
```

### 1.2 Node inheritance

```
BlockchainNode  (base – không thay đổi)
    └── PBFTNode    (weighted PBFT – MODIFIED)
    └── StationNode (oracle – NEW)
    └── LightNode   (không thay đổi)
```

### 1.3 Files mới cần tạo

```
src/core/batteryStateStore.js       [NEW ★ Fix D]
src/core/batteryNFT.js              [NEW]
src/service/cooperationService.js   [NEW]
src/node/stationNode.js             [NEW]
src/routes/battery.js               [NEW]
benchmark/poc_bft_eval.js           [NEW]

test/core/batteryStateStore.test.js [NEW]
test/core/batteryNFT.test.js        [NEW]
test/service/cooperationService.test.js [NEW]
test/consensus/weightedPBFT.test.js [NEW]
```

### 1.4 Files hiện tại cần sửa

```
src/config/global.js          [MODIFIED] – thêm POC_BFT config
src/utils/blockHash.js        [MODIFIED ★ Fix A] – include weightSnapshot trong hash
src/consensus/pbftService.js  [MODIFIED] – weighted quorum + snapshot + CS primary
src/core/blockchain.js        [MODIFIED] – BatteryStateStore + invariant check x2
src/node/pbftNode.js          [MODIFIED] – inject CooperationService + CS handoff
src/routes/pbft.js            [MODIFIED] – /pbft/cs-certificate endpoint
```

---

## 2. Module A – BatteryStateStore ★ NEW (Fix D)

**File:** `src/core/batteryStateStore.js`
**Layer:** Core Layer (Layer 1)

### 2.1 Vấn đề giải quyết

Spec v1.0 có `_getBatteriesByOwner()` scan toàn bộ `blockchain.blocks` mỗi lần tính CS. Chain 10,000 blocks × cache TTL 5s = CPU bottleneck. Fix D tách ra một **in-memory index** được cập nhật **incremental** mỗi khi có block mới.

```
Blockchain.addBlock(block)
    └── batteryStateStore.applyBlock(block)   ← O(txs in block)

CooperationService.getBatteriesByOwner(nodeId)
    └── batteryStateStore.getBatteriesByOwner(nodeId)  ← O(k batteries)
```

### 2.2 Internal State

```javascript
class BatteryStateStore {
    constructor() {
        this.batteries  = new Map();   // Map<batteryId, BatteryNFT>
        this.ownerIndex = new Map();   // Map<nodeId, Set<batteryId>>
        this.lastAppliedHeight = -1;   // guard idempotent apply
    }
}
```

### 2.3 Method: `applyBlock(block)`

Gọi từ `blockchain.addBlock()` sau khi block đã được push.

```javascript
applyBlock(block) {
    if (block.index <= this.lastAppliedHeight) return; // idempotent guard

    for (const tx of (block.transactions || [])) {
        switch (tx.txType) {
            case 'BATTERY_MINT':    this._applyMint(tx);    break;
            case 'BATTERY_MEASURE': this._applyMeasure(tx); break;
            case 'BATTERY_DEPOSIT': this._applyDeposit(tx); break;
            case 'BATTERY_RETURN':  this._applyReturn(tx);  break;
            case 'BATTERY_RENT':    this._applyRent(tx);    break;
        }
    }
    this.lastAppliedHeight = block.index;
}
```

**Private apply methods:**

`_applyMint(tx)` — Tạo entry mới trong `batteries`, thêm vào `ownerIndex`.

`_applyMeasure(tx)` — Update `cycleCount`, `healthScore`, `lastStation`. **Không check invariant ở đây** — invariant đã check tại `validateSingleBlock()` trước khi block được add.

`_applyDeposit/Return/Rent(tx)` — Update `depositStatus`, `currentStation`, timestamps.

### 2.4 Public query methods

`getBattery(batteryId)` — O(1).

`getBatteriesByOwner(nodeId)` — O(k).

`getSnapshotAtHeight(height, blockchain)` — Build temporary store từ `blockchain.blocks[0..height]`. **Chỉ gọi khi Primary tạo block mới** (không recurring). Dùng cho `computeWeightsAtHeight()`.

### 2.5 Tích hợp vào `blockchain.js`

```javascript
// Constructor:
const BatteryStateStore = require('./batteryStateStore');
this.batteryStateStore = new BatteryStateStore();

// addBlock() – thêm sau push:
this.blocks.push(block);
this.batteryStateStore.applyBlock(block); // ★

// restoreFromStorage() – thêm sau restore blocks:
this.batteryStateStore = new BatteryStateStore();
for (const block of this.blocks) {
    this.batteryStateStore.applyBlock(block); // one-time rebuild on startup
}
```

### 2.6 Test Cases – `batteryStateStore.test.js`

| # | Test | Expected |
|---|------|---------|
| T1 | applyBlock với BATTERY_MINT TX | batteries Map có entry |
| T2 | applyBlock với BATTERY_MEASURE TX | cycleCount update |
| T3 | applyBlock cùng index 2 lần | idempotent – chỉ apply 1 lần |
| T4 | getBattery sau MINT | đúng object |
| T5 | getBatteriesByOwner | đúng danh sách |
| T6 | getSnapshotAtHeight(5) | chỉ reflect blocks 0-5 |
| T7 | Simulate restart – rebuild from blocks | state giống build từ đầu |

---

## 3. Module B – CooperationService

**File:** `src/service/cooperationService.js`
**Layer:** Service Layer (Layer 2)
**Dependency:** CryptoService, blockchain (DI, để access `blockchain.batteryStateStore`)
**Không phụ thuộc vào PBFTService** → tránh circular DI

### 3.1 Constructor

```javascript
class CooperationService {
    constructor({ nodeId, cryptoService, blockchain }) {
        this.nodeId = nodeId;
        this.cryptoService = cryptoService;
        this.blockchain = blockchain;
        // ★ Fix B: Store riêng cho external CS từ certificate
        this.externalCSStore = new Map();
        // Không còn csCache với TTL – dùng batteryStateStore trực tiếp (Fix D)
    }
}
```

### 3.2 Method: `computeBatteryCS(battery)`

**Input:** battery object với `cycleCount`, `maxCycle`, `healthScore`
**Output:** `number` ∈ [0.0, 1.0]

```
BatteryCS(b) = (1 − cycleCount / maxCycle) × (healthScore / 100)
```

Edge cases: `cycleCount >= maxCycle → 0.0`, `maxCycle <= 0 → throw`, `healthScore out of [0,100] → throw`.

### 3.3 Method: `computeNodeCS(nodeId)`

**Nguồn dữ liệu:** `this.blockchain.batteryStateStore.getBatteriesByOwner(nodeId)` — O(k), không scan chain.

**Ưu tiên on-chain data, fallback về external cert (Fix B):**

```javascript
computeNodeCS(nodeId) {
    const batteries = this.blockchain.batteryStateStore.getBatteriesByOwner(nodeId);
    const deposited = batteries.filter(b => b.depositStatus === 'deposited');

    if (deposited.length > 0) {
        // Có on-chain data → tính từ chain
        const { ALPHA, BETA, GAMMA, LAMBDA } = POC_BFT_CONFIG.CS_WEIGHTS;
        const batteryCS = deposited.reduce((s, b) => s + this.computeBatteryCS(b), 0);
        const nodeCS = ALPHA * batteryCS
                     + BETA  * this._computeDepositDuration(nodeId) * LAMBDA
                     + GAMMA * this._computeReliabilityScore(nodeId);
        return { nodeId, nodeCS, batteryCS, source: 'on_chain', ... };
    }

    // ★ Fix B: Fallback external cert (capped, time-limited)
    const ext = this.externalCSStore.get(nodeId);
    if (ext && Date.now() < ext.expiresAt) {
        return { nodeId, nodeCS: ext.cappedCS, source: 'external_capped', ... };
    }

    return { nodeId, nodeCS: 0, source: 'none', ... };
}
```

### 3.4 Method: `computeWeightsAtHeight(height)` ★ Fix A

**Mục đích:** Tính normalized weights tại block height cụ thể để Primary embed vào block header. Đảm bảo tất cả validators dùng cùng một bảng weight.

```javascript
computeWeightsAtHeight(height) {
    // Build temporary snapshot (chỉ gọi khi propose block – không recurring)
    const snapshot = this.blockchain.batteryStateStore.getSnapshotAtHeight(
        height, this.blockchain
    );

    const allOwners = Array.from(snapshot.ownerIndex.keys());
    const rawScores = {};
    for (const ownerId of allOwners) {
        const deposited = snapshot.getBatteriesByOwner(ownerId)
                                  .filter(b => b.depositStatus === 'deposited');
        rawScores[ownerId] = deposited.reduce((s, b) => s + this.computeBatteryCS(b), 0);
    }

    const total = Object.values(rawScores).reduce((s, v) => s + v, 0);
    if (total === 0) {
        // Equal weight fallback – đảm bảo liveness khi mạng mới
        const eq = 1.0 / Math.max(allOwners.length, 1);
        return Object.fromEntries(allOwners.map(id => [id, eq]));
    }

    return Object.fromEntries(
        Object.entries(rawScores).map(([id, raw]) => [id, raw / total])
    );
}
```

> **Note:** `computeWeightsAtHeight` chỉ dùng BatteryCS component (không include duration/reliability) vì snapshot không có lịch sử đầy đủ. Đây là simplification hợp lý cho prototype — ghi rõ trong paper là known limitation.

### 3.5 Method: `electPrimary(validatorNodeIds)`

Chọn node có `computeNodeCS()` cao nhất. Tie-breaking: alphabetical order (deterministic).

### 3.6 Method: `importExternalCS(nodeId, externalNodeCS, issuerNodeId)` ★ Fix B

```javascript
importExternalCS(nodeId, externalNodeCS, issuerNodeId) {
    // On-chain data có quyền ưu tiên tuyệt đối
    const onChainBatteries = this.blockchain.batteryStateStore.getBatteriesByOwner(nodeId);
    if (onChainBatteries.filter(b => b.depositStatus === 'deposited').length > 0) {
        return; // ignore cert – node đã có on-chain activity ở zone này
    }

    const CAP = POC_BFT_CONFIG.HANDOFF_CS_CAP; // 0.3
    this.externalCSStore.set(nodeId, {
        nodeId,
        cappedCS:   Math.min(externalNodeCS, CAP),
        originalCS: externalNodeCS,
        issuer:     issuerNodeId,
        importedAt: Date.now(),
        expiresAt:  Date.now() + POC_BFT_CONFIG.HANDOFF_CS_TTL_MS
    });
}
```

**Security reasoning cho CAP = 0.3:** Với 4 validators và honest nodes phân bố đều (~25% mỗi node), node mới với capped CS 30% có weight ≈ 23% của tổng. Không thể một mình qua quorum 2/3. Kết hợp với PBFT 1/3 Byzantine tolerance, hệ thống an toàn.

### 3.7 Methods: `exportCSCertificate()` và `verifyCSCertificate()`

Certificate format:
```javascript
{ nodeId, nodeCS, timestamp, expiresAt,
  signature: ECDSA_sign(JSON.stringify({nodeId,nodeCS,timestamp,expiresAt}), privKey) }
```

### 3.8 Test Cases – `cooperationService.test.js`

| # | Test | Expected |
|---|------|---------|
| T1-T5 | computeBatteryCS: pin mới / 50% / hết đời / cycleCount≥maxCycle / invalid healthScore | 1.0 / 0.4 / 0.0 / 0.0 / throw |
| T6 | computeNodeCS – có on-chain data | source = 'on_chain' |
| T7 | computeNodeCS – không on-chain, có cert | source = 'external_capped' |
| T8 | computeNodeCS – không có gì | nodeCS = 0 |
| T9 | computeWeightsAtHeight – tổng weights = 1.0 | đúng |
| T10 | computeWeightsAtHeight – tất cả CS = 0 | equal weights |
| T11 | importExternalCS – cap enforced | cappedCS ≤ 0.3 |
| T12 | importExternalCS – node có on-chain data | ignored |
| T13-T16 | Certificate export/verify: valid / expired / bad sig | đúng |

---

## 4. Module C – BatteryNFT

**File:** `src/core/batteryNFT.js`

### 4.1 Data Structure

```javascript
{
    // Immutable sau mint
    batteryId, ownerNodeId, ownerStealth, nominalCapacity,
    maxCycle, manufacturer, createdAt,

    // Mutable – chỉ station oracle write
    cycleCount,    // ★ MONOTONIC NON-DECREASING
    healthScore,   // 0-100 SoH
    lastStation, lastMeasuredAt,

    // Status
    depositStatus,    // 'active'|'deposited'|'rented'|'returned'|'withdrawn'
    currentStation,   // null nếu không deposited
    depositedAt,
}
```

### 4.2 TX Types

```javascript
TX_TYPE = {
    BATTERY_MINT, BATTERY_DEPOSIT, BATTERY_RENT,
    BATTERY_RETURN, BATTERY_MEASURE, BATTERY_SLASH
}
// Thêm txType và batteryData fields vào TX object (backward compatible)
```

### 4.3 Monotonic Invariant – Enforce tại 2 nơi

**Nơi 1 – `validateSingleBlock()` (local addBlock):**

```javascript
// Dùng batteryStateStore (O(1), Fix D)
const onChain = this.batteryStateStore.getBattery(tx.batteryData?.batteryId);
if (onChain && tx.batteryData.cycleCount < onChain.cycleCount) return false;
```

**Nơi 2 – `validatePeerBlocksPBFT()` (sync từ peer) ★ Fix C:**

```javascript
// Dùng accumulated Map (không dùng batteryStateStore vì chain chưa ở local)
const batteryStateMap = new Map(); // batteryId → cycleCount

for (let i = 1; i < peerBlocks.length; i++) {
    const block = peerBlocks[i];
    // ... existing hash + commitProofs checks ...

    // ★ Fix C: Invariant check
    for (const tx of (block.transactions || [])) {
        if (tx.txType === 'BATTERY_MEASURE') {
            const { batteryId, cycleCount } = tx.batteryData || {};
            if (!batteryId || cycleCount === undefined) return false;
            const prev = batteryStateMap.get(batteryId) ?? 0;
            if (cycleCount < prev) {
                logError(`❌ [sync] Invariant violation block ${block.index}: ` +
                         `${batteryId} cycleCount ${cycleCount} < ${prev}`);
                return false; // REJECT TOÀN BỘ CHAIN
            }
            batteryStateMap.set(batteryId, cycleCount);
        }
    }
}
```

> **Tại sao dùng `batteryStateMap` (accumulated) thay vì `batteryStateStore` khi sync?**
> Khi đang validate chain từ peer, local blockchain chưa chứa các blocks đó. `batteryStateStore` chỉ reflect local chain → không thể dùng. Map được build từ chính các blocks đang validate là self-contained và đúng.

### 4.4 Test Cases – `batteryNFT.test.js`

| # | Test | Expected |
|---|------|---------|
| T1-T5 | createBatteryNFT, applyMeasurement (tăng/giữ/giảm/invalid) | T4→null, T5→null |
| T6-T7 | validateSingleBlock với MEASURE TX hợp lệ / vi phạm | true / false |
| T8-T9 | validatePeerBlocksPBFT với MEASURE TX vi phạm / hợp lệ ★ Fix C | false / true |

---

## 5. Module D – Weighted PBFT

**File:** `src/consensus/pbftService.js` (MODIFIED)

### 5.1 Constructor – thêm `cooperationService`

```javascript
constructor({ nodeId, cryptoService, totalNodes, viewTimeout = 5000,
              cooperationService = null }) {
    // ...existing...
    this.cooperationService = cooperationService;
}
```

### 5.2 `propose()` – Embed weight snapshot ★ Fix A

```javascript
propose(block, privateKey) {
    // ...existing checks...
    this.sequence += 1;

    // ★ Fix A: Primary tính + embed weight snapshot vào block
    if (this.cooperationService && this.blockchain) {
        const snapshotHeight = Math.max(
            0,
            this.blockchain.blocks.length - 1 - POC_BFT_CONFIG.WEIGHT_SNAPSHOT_DELAY
        );
        block.weightSnapshot       = this.cooperationService.computeWeightsAtHeight(snapshotHeight);
        block.weightSnapshotHeight = snapshotHeight;
    } else {
        block.weightSnapshot       = null;
        block.weightSnapshotHeight = null;
    }

    // Block hash tính SAU KHI set snapshot (snapshot tham gia vào hash)
    const blockHash = this._hashBlock(block); // _hashBlock gọi computeBlockHash() đã updated
    // ...rest of propose...
}
```

### 5.3 `_getWeightFromBlock(block, nodeId)` – Method mới

```javascript
_getWeightFromBlock(block, nodeId) {
    if (!block?.weightSnapshot) return 1.0 / this.totalNodes; // equal weight fallback
    return block.weightSnapshot[nodeId] ?? 0.0;
}
```

### 5.4 `onPrepare()` và `onCommit()` – Weighted sum ★ Fix A

```javascript
// Thay vì: voteCount >= 2 * this.f + 1
// Dùng:
const votingNodeIds = Array.from(this.prepareVotes.get(vsKey));
const weightSum = votingNodeIds.reduce(
    (sum, nId) => sum + this._getWeightFromBlock(this.pendingBlock, nId),
    0.0
);
if (weightSum >= POC_BFT_CONFIG.WEIGHTED_QUORUM) { /* PREPARED */ }
```

Tương tự trong `onCommit()`.

### 5.5 `isPrimary()` – CS-based với KNOWN_VALIDATORS

```javascript
isPrimary() {
    if (!this.cooperationService) {
        // Backward compat: round-robin
        return this._computePrimary(this.view) === this._getNodeIndex(this.nodeId);
    }

    const validators = Object.keys(POC_BFT_CONFIG.KNOWN_VALIDATORS || {});
    if (validators.length === 0) {
        // KNOWN_VALIDATORS chưa điền → fallback round-robin
        return this._computePrimary(this.view) === this._getNodeIndex(this.nodeId);
    }

    return this.cooperationService.electPrimary(validators) === this.nodeId;
}
```

> **Tại sao phải dùng KNOWN_VALIDATORS whitelist?** Nếu dùng dynamic peer list, attacker tự register node fake và đòi được tính weight. KNOWN_VALIDATORS là static list trong `global.js` – chỉ thay đổi qua admin. Cùng pattern với `PBFT.KNOWN_VALIDATORS` đã có ở v2.3.1.
>
> **⚠️ KNOWN_VALIDATORS phải được điền trước khi deploy.** Nếu rỗng, fallback về round-robin. Xem Lỗ hổng 17.

### 5.6 Sửa `blockHash.js` ★ Fix A

```javascript
function computeBlockHash(block) {
    const data = JSON.stringify({
        index, previousHash, merkleRoot, timestamp, transactions,
        weightSnapshot:       block.weightSnapshot ?? null,
        weightSnapshotHeight: block.weightSnapshotHeight ?? null,
    });
    return crypto.createHash('sha256').update(data).digest('hex');
}
```

**Hệ quả:** Nếu Primary fake `weightSnapshot`, `block.hash` sẽ không khớp → tất cả validators reject block tại `onPrePrepare()` step hash verification. Đây là cách tamper-proof cho weights.

### 5.7 Backward Compatibility

Khi `cooperationService = null`:
- `isPrimary()` → round-robin như PBFT gốc
- `_getWeightFromBlock()` → equal weight 1/n
- `propose()` → `weightSnapshot = null`
- `computeBlockHash()` → null-safe, không break

**Tất cả 21 test cases cũ trong `pbftService.test.js` PHẢI VẪN PASS.**

### 5.8 Test Cases – `weightedPBFT.test.js`

| # | Test | Expected |
|---|------|---------|
| T1 | 1 node weight 0.8 gửi COMMIT | commit (0.8 ≥ 2/3) |
| T2 | 2 nodes weight 0.35+0.35 gửi COMMIT | commit (0.7 ≥ 2/3) |
| T3 | tổng weight 0.6 < 2/3 | không commit |
| T4 | weightSnapshot = null → equal weight fallback | 3/4 votes đạt quorum |
| T5 | CS-based primary = node có CS cao nhất | đúng node |
| T6 | cooperationService = null → round-robin | backward compat |
| T7 | weightSnapshot tham gia vào block hash | tamper snapshot → hash mismatch |
| T8 | Primary fake weightSnapshot thấp → backup reject | hash mismatch tại onPrePrepare |
| T9 | 21 tests cũ vẫn pass | backward compat |

---

## 6. Module E – StationNode + Oracle

**File:** `src/node/stationNode.js` (NEW, extends BlockchainNode)

### 6.1 Constructor

```javascript
class StationNode extends BlockchainNode {
    constructor(nodeId, port, initialPeers, stationConfig = {}) {
        super(nodeId, port, initialPeers);
        this.stationType = 'station_oracle';
        this.maxSlots    = stationConfig.maxSlots || 10;
        this.slots       = new Map(
            Array.from({ length: this.maxSlots }, (_, i) => [`slot-${i}`, null])
        );
    }
}
```

### 6.2 `receiveBattery(batteryId, measurement, slotId)`

**Input:** `batteryId`, `measurement: {cycleCount, healthScore}`, `slotId`
**Output:** `{success, measurementTX?, error?}`

Logic:
1. Check slot available
2. `this.blockchain.batteryStateStore.getBattery(batteryId)` — O(1), Fix D
3. Verify cycleCount không giảm — reject nếu vi phạm
4. Tạo + ký BATTERY_MEASURE TX
5. Update slot + broadcast qua gossip

### 6.3 `detectSlashing(incomingMeasurementTX)`

```javascript
detectSlashing(incomingTX) {
    if (incomingTX.txType !== 'BATTERY_MEASURE') return null;
    const { batteryId, cycleCount } = incomingTX.batteryData;
    const onChain = this.blockchain.batteryStateStore.getBattery(batteryId); // O(1)
    if (!onChain) return null;

    if (cycleCount < onChain.cycleCount) {
        return {
            isFraud: true,
            slashTarget: incomingTX.from,
            evidence: { batteryId, reportedCycleCount: cycleCount,
                        onChainCycleCount: onChain.cycleCount,
                        fraudTXHash: incomingTX.hash }
        };
    }
    return { isFraud: false };
}
```

---

## 7. Module F – CS Handoff

**Files:** `src/node/pbftNode.js` (MODIFIED), `src/routes/pbft.js` (MODIFIED)

### 7.1 Endpoint: `GET /pbft/cs-certificate`

Trả về NodeCS hiện tại của node dưới dạng signed certificate.

### 7.2 `_exchangeCSCertificates(peers)` trong `syncOnStartup()`

```javascript
async syncOnStartup() {
    // Bước 1: Exchange public keys (đã có)
    await this._exchangePeerPublicKeys(peers);
    // Bước 2: ★ Exchange CS certificates (NEW)
    await this._exchangeCSCertificates(peers);
    // Bước 3: Download + validatePeerBlocksPBFT() (bao gồm Fix C invariant)
    // ...existing sync logic...
}
```

Trong `_exchangeCSCertificates`: fetch `/pbft/cs-certificate` từ mỗi peer, verify ECDSA signature (dùng key từ bước 1), gọi `cooperationService.importExternalCS()` với cap (Fix B).

---

## 8. Module G – Battery Routes API

**File:** `src/routes/battery.js` (NEW)

| Method | Path | Mô tả |
|--------|------|-------|
| POST | `/battery/mint` | Tạo BatteryNFT (station ký) |
| GET | `/battery/:batteryId` | State hiện tại |
| POST | `/battery/deposit` | Vehicle gửi pin |
| POST | `/battery/rent` | Xe thuê pin |
| POST | `/battery/return` | Xe trả pin |
| GET | `/battery/owner/:nodeId` | Tất cả pin của vehicle |
| GET | `/battery/cs/:nodeId` | NodeCS breakdown |

Response `GET /battery/cs/:nodeId`:
```json
{
    "success": true, "nodeId": "node-1",
    "nodeCS": 0.732, "source": "on_chain",
    "csBreakdown": {
        "batteryCS": 0.612, "depositDuration": 0.08,
        "reliabilityScore": 0.04, "activeBatteries": 2
    },
    "note": "actual voting weight is from block.weightSnapshot at propose time"
}
```

---

## 9. Module H – Benchmark Script

**File:** `benchmark/poc_bft_eval.js`

### 9.1 RQ1 – Weighted vs Equal-weight Latency

Chạy 1000 TXs với `cooperationService` injected (weighted), sau đó 1000 TXs không inject (equal weight). Measure avg latency, p50, p95, TPS.

### 9.2 RQ6 – Odometer Fraud Rejection (100% expected)

```javascript
// Tạo battery với cycleCount = 100
// Submit 100 lần với cycleCount < 100 → tất cả phải bị reject
```

### 9.3 Output file: `benchmark/results.json`

```json
{
    "timestamp": "...",
    "environment": { "nodes": 4, "f": 1, "networkLatency": "0ms" },
    "rq1": {
        "weighted":    { "avgLatency": 0, "p50": 0, "p95": 0, "tps": 0 },
        "equalWeight": { "avgLatency": 0, "p50": 0, "p95": 0, "tps": 0 }
    },
    "rq6": { "fraudAttempts": 100, "rejected": 100, "rejectionRate": 1.0 }
}
```

---

## 10. Tài Liệu Cần Bổ Sung / Cập Nhật

### 10.1 `src/config/global.js`

```javascript
POC_BFT: {
    CS_WEIGHTS: { ALPHA: 0.5, BETA: 0.3, GAMMA: 0.2, LAMBDA: 1/86400000 },
    WEIGHTED_QUORUM:       2/3,
    WEIGHT_SNAPSHOT_DELAY: 10,      // ★ Fix A: blocks lag
    HANDOFF_CS_CAP:        0.3,     // ★ Fix B: max capped CS từ certificate
    HANDOFF_CS_TTL_MS:     300000,  // 5 phút
    EQUAL_WEIGHT_FALLBACK: true,
    KNOWN_VALIDATORS:      {}       // ⚠️ PHẢI điền trước deploy
},
STATION: {
    WHITELIST:              {},
    MAX_MEASUREMENT_AGE_MS: 60000
}
```

### 10.2 `architecture.md` – Sections cần thêm/sửa

**Mục 3 – Node Types:** Thêm StationNode row.

**Mục 4 – Directory:** Thêm `batteryStateStore.js`, `batteryNFT.js`, `cooperationService.js`, `stationNode.js`, `battery.js`, `benchmark/`.

**Mục 6 – Block Structure:** Thêm section 6.6 (Battery TX types + `txType`/`batteryData` fields), section 6.7 (`block.weightSnapshot` và `block.weightSnapshotHeight` trong block header, tham gia vào hash).

**Mục 8 – PBFT:**
- 8.4: "Weighted Quorum – Weight Snapshot Pattern" – giải thích tại sao snapshot thay vì realtime
- 8.5: "CS-based Primary Election" – argmax CS vs round-robin, và KNOWN_VALIDATORS requirement

**Mục 9 – Design Decisions:**
- 9.6: BatteryStateStore là index, không phải source of truth (source vẫn là blockchain.blocks)
- 9.7: Weight Snapshot tại N−k đảm bảo tất cả validators dùng cùng bảng weight
- 9.8: KNOWN_VALIDATORS whitelist cho CS-based primary election (prevent fake node)

**Mục 11 – Technical Points:**
- 11.9: `cooperationService = null` → equal-weight fallback, 21 tests cũ không thay đổi
- 11.10: `weightSnapshot = null` null-safe trong `_getWeightFromBlock()` và `computeBlockHash()`
- 11.11: `batteryStateMap` trong `validatePeerBlocksPBFT()` vs `batteryStateStore` – lý do khác nhau
- 11.12: Security reasoning HANDOFF_CS_CAP = 0.3 với 4 validators

### 10.3 `api_reference.md`

Thêm Section 8 (Battery, 7 endpoints). Thêm `GET /pbft/cs-certificate` vào Section 3. Cập nhật bảng domain/prefix đầu tài liệu.

### 10.4 `technicalPointImportant.md` – Lỗ hổng mới

**Lỗ hổng 14 – WEIGHT_SNAPSHOT_DELAY trade-off:** Quá lớn → weights stale. Quá nhỏ → có node chưa sync. Giá trị 10 phù hợp localhost benchmark. VANET thực cần tune.

**Lỗ hổng 15 – BatteryStateStore memory:** In-memory. Với hàng nghìn batteries, footprint tăng. Production cần persistent store. Known limitation trong paper.

**Lỗ hổng 16 – Handoff CS expiry và liveness:** Sau 5 phút external cert hết hạn, CS về 0 → equal weight fallback. Không mất liveness, chỉ mất CS benefit. Known limitation.

**Lỗ hổng 17 – KNOWN_VALIDATORS phải điền trước deploy ⚠️:** Nếu rỗng, `_getKnownValidatorIds()` → [] → fallback round-robin. Không crash, nhưng mất CS-based primary election. Document trong deployment guide. **Quy trình:** start 4 nodes → lấy nodeId → điền vào `global.js KNOWN_VALIDATORS` → restart.

---

## 11. Thứ Tự Triển Khai

```
PHASE 0 – Config (1 ngày)
└── global.js: thêm POC_BFT + STATION block đầy đủ

PHASE 1 – Core Foundation (Tuần 1)
├── batteryStateStore.js + tích hợp vào blockchain.js
├── batteryNFT.js: data structure + applyMeasurement()
├── blockchain.js: invariant check trong validateSingleBlock() [Fix D – dùng StateStore]
├── blockchain.js: invariant check trong validatePeerBlocksPBFT() [Fix C – dùng Map]
├── blockHash.js: thêm weightSnapshot vào hash [Fix A]
└── Tests: batteryStateStore.test.js (T1-T7) + batteryNFT.test.js (T1-T9)
          + blockchain.pbftSync.test.js thêm T7, T8

PHASE 2 – CooperationService (Tuần 1-2)
├── cooperationService.js: computeBatteryCS + computeNodeCS + computeWeightsAtHeight
│   + importExternalCS [Fix B] + exportCSCertificate + verifyCSCertificate
└── Tests: cooperationService.test.js (T1-T16)

PHASE 3 – Weighted PBFT (Tuần 2)
├── pbftService.js: propose() embed snapshot [Fix A]
│   + onPrepare/Commit dùng weightSnapshot [Fix A]
│   + isPrimary() CS-based với KNOWN_VALIDATORS
└── Tests: weightedPBFT.test.js (T1-T9) + verify 21 tests cũ vẫn pass

PHASE 4 – Station + API + Handoff (Tuần 3)
├── stationNode.js: receiveBattery() + detectSlashing()
├── battery.js routes: 7 endpoints
├── pbftNode.js: inject cooperationService + _exchangeCSCertificates() [Fix B]
└── pbft.js: GET /pbft/cs-certificate

PHASE 5 – Benchmark + Docs (Tuần 4)
├── Điền KNOWN_VALIDATORS từ 4 running nodes
├── benchmark/poc_bft_eval.js: RQ1 + RQ6
├── Chạy benchmark → results.json
└── Cập nhật tất cả .md files

PHASE 6 – Paper Writing
└── Section 4 (Implementation) + Section 5 (Evaluation Results)
```

### Minimum viable path (short paper)

**Phase 0 + Phase 1 (invariant only) + Phase 2 (computeBatteryCS + computeNodeCS) + RQ6 benchmark**

Kết quả: CS computation + invariant rejection 100%. Đủ cho 4-page short paper.

---

*Spec v2.0 – Fixes A, B, C, D đã tích hợp đầy đủ. Không còn consensus failure do realtime weight, Byzantine RSU attack qua certificate, invariant bypass qua sync, hoặc O(N) CPU overhead.*
