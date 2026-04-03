# PoC-BFT Implementation Specification
# VANET Blockchain – Battery Sharing Extension

> **Phiên bản:** v1.0  
> **Dựa trên:** Foundation v2.3.0 (131 tests, 100% pass)  
> **Mục tiêu:** Bổ sung PoC-BFT (Proof of Contribution BFT) cho EV Battery Sharing  
> **Cập nhật:** 2026-03-29

---

## MỤC LỤC

1. [Tổng quan thay đổi kiến trúc](#1-tổng-quan-thay-đổi-kiến-trúc)
2. [Module A – CooperationService](#2-module-a--cooperationservice)
3. [Module B – BatteryNFT (Core Data)](#3-module-b--batterynft-core-data)
4. [Module C – Weighted PBFT](#4-module-c--weighted-pbft)
5. [Module D – StationNode + Oracle](#5-module-d--stationnode--oracle)
6. [Module E – CS Handoff](#6-module-e--cs-handoff)
7. [Module F – Battery Routes (API)](#7-module-f--battery-routes-api)
8. [Module G – Benchmark Script](#8-module-g--benchmark-script)
9. [Tài liệu cần bổ sung / cập nhật](#9-tài-liệu-cần-bổ-sung--cập-nhật)
10. [Thứ tự triển khai](#10-thứ-tự-triển-khai)

---

## 1. Tổng Quan Thay Đổi Kiến Trúc

### 1.1 Kiến trúc hiện tại (v2.3)

```
Layer 4 – API Layer         /blockchain /wallet /gossip /pbft /nodes
Layer 3 – Consensus Layer   PBFTService (equal-weight voting)
Layer 2 – Service Layer     WalletService  CryptoService  StealthService
Layer 1 – Core Layer        Blockchain  Block  Merkle  SortedMempool
Layer 0 – Network Layer     GossipService  syncOnStartup
```

### 1.2 Kiến trúc mới (PoC-BFT v3.0)

```
Layer 4 – API Layer         /blockchain /wallet /gossip /pbft /nodes  [/battery NEW]
Layer 3 – Consensus Layer   PBFTService (WEIGHTED voting by NodeCS)   [MODIFIED]
Layer 2 – Service Layer     WalletService  CryptoService  StealthService
                            CooperationService  [NEW]
Layer 1 – Core Layer        Blockchain  Block  Merkle  SortedMempool
                            BatteryNFT  [NEW]
                            validateSingleBlock() + invariant check  [MODIFIED]
Layer 0 – Network Layer     GossipService  syncOnStartup
                            StationNode (extends BlockchainNode)  [NEW]
```

### 1.3 Node types mới

```
BlockchainNode  (base class – không thay đổi)
    └── PBFTNode    (weighted PBFT – MODIFIED)
    └── StationNode (oracle node – NEW, extends BlockchainNode)
    └── LightNode   (không thay đổi)
```

### 1.4 Files mới cần tạo

```
src/
├── core/
│   └── batteryNFT.js              [NEW] – BatteryNFT data structure + invariant
├── service/
│   └── cooperationService.js      [NEW] – CS computation + certificate
├── node/
│   └── stationNode.js             [NEW] – Oracle station node
└── routes/
    └── battery.js                 [NEW] – Battery REST endpoints

benchmark/
└── poc_bft_eval.js                [NEW] – Automated benchmark script

test/
├── service/
│   └── cooperationService.test.js [NEW]
├── core/
│   └── batteryNFT.test.js         [NEW]
└── consensus/
    └── weightedPBFT.test.js       [NEW]
```

### 1.5 Files hiện tại cần sửa

```
src/config/global.js               [MODIFIED] – thêm POC_BFT config block
src/consensus/pbftService.js       [MODIFIED] – weighted quorum + CS primary election
src/core/blockchain.js             [MODIFIED] – thêm invariant check cho BatteryNFT TX
src/node/pbftNode.js               [MODIFIED] – inject CooperationService + CS handoff
src/routes/pbft.js                 [MODIFIED] – thêm /pbft/cs-certificate endpoint
```

---

## 2. Module A – CooperationService

**File:** `src/service/cooperationService.js`  
**Layer:** Service Layer (Layer 2)  
**Dependency:** CryptoService (đã có), blockchain (DI)  
**Không phụ thuộc vào PBFTService** → tránh circular DI

### 2.1 Mục đích

Tính toán Contribution Score (CS) hai tầng:
- **BatteryCS**: chất lượng pin vật lý (tính từ on-chain data)
- **NodeCS**: trọng số voting của node trong PBFT (tổng hợp từ battery + lịch sử)

### 2.2 Constructor

```javascript
class CooperationService {
    constructor({ nodeId, cryptoService, blockchain }) {
        this.nodeId = nodeId;
        this.cryptoService = cryptoService;
        this.blockchain = blockchain; // để scan BatteryNFT transactions
        
        // In-memory cache để tránh re-scan toàn bộ chain mỗi lần
        // Key: nodeId, Value: { nodeCS, lastComputedAt, batteryList }
        this.csCache = new Map();
        this.CACHE_TTL_MS = 5000; // invalidate mỗi 5 giây
    }
}
```

### 2.3 Method: `computeBatteryCS(battery)`

**Mục đích:** Tính điểm chất lượng của một pin cụ thể.

**Input:**
```javascript
battery = {
    batteryId: string,
    cycleCount: number,    // số lần sạc đầy đã tích lũy (0 = pin mới)
    maxCycle: number,      // chu kỳ sạc tối đa nhà sản xuất (thường 500-1000)
    healthScore: number,   // State of Health, 0-100 (100 = mới hoàn toàn)
    depositStatus: string  // 'deposited' | 'rented' | 'returned' | 'withdrawn'
}
```

**Output:** `number` trong khoảng [0.0, 1.0]

**Công thức:**
```
BatteryCS(b) = (1 − cycleCount / maxCycle) × (healthScore / 100)
```

**Ví dụ:**
- Pin mới (cycle=0, health=100): BatteryCS = 1.0
- Pin 50% chu kỳ, SoH 80%: BatteryCS = 0.5 × 0.8 = 0.4
- Pin hết vòng đời (cycle=maxCycle): BatteryCS = 0.0

**Edge cases cần handle:**
```javascript
// cycleCount không được vượt maxCycle (invariant, nhưng thêm safety check)
if (cycleCount > maxCycle) return 0.0;
if (healthScore < 0 || healthScore > 100) throw new Error('Invalid healthScore');
if (maxCycle <= 0) throw new Error('maxCycle must be positive');
```

### 2.4 Method: `computeNodeCS(nodeId)`

**Mục đích:** Tính voting weight của một node trong PBFT.

**Input:** `nodeId: string`

**Output:**
```javascript
{
    nodeId: string,
    nodeCS: number,           // [0.0, ∞) – raw score trước khi normalize
    batteryCS: number,        // tổng BatteryCS của các pin đang deposit
    depositDuration: number,  // tổng thời gian deposit (ms)
    reliabilityScore: number, // [0.0, 1.0]
    activeBatteries: number,  // số pin đang deposit
    computedAt: number        // timestamp
}
```

**Công thức:**
```
NodeCS(v) = α × Σ_b BatteryCS(b) + β × DepositDuration(v) × λ + γ × ReliabilityScore(v)
```

**Tham số mặc định** (configurable qua global.js):
```
α = 0.5   (trọng số battery quality)
β = 0.3   (trọng số deposit time)
γ = 0.2   (trọng số reliability)
λ = 1/86400000  (normalize DepositDuration từ ms sang ngày)
```

**Cách lấy dữ liệu:** Scan `this.blockchain.blocks` để tìm BatteryNFT transactions liên quan đến `nodeId`. Dùng cache để tránh re-scan.

**Hướng implement:**
```javascript
computeNodeCS(nodeId) {
    // 1. Check cache còn valid không
    const cached = this.csCache.get(nodeId);
    if (cached && Date.now() - cached.lastComputedAt < this.CACHE_TTL_MS) {
        return cached;
    }

    // 2. Scan blockchain tìm batteries của nodeId
    const batteries = this._getBatteriesByOwner(nodeId);
    
    // 3. Lọc chỉ lấy pin đang deposited
    const deposited = batteries.filter(b => b.depositStatus === 'deposited');
    
    // 4. Tính tổng BatteryCS
    const totalBatteryCS = deposited.reduce((sum, b) => sum + this.computeBatteryCS(b), 0);
    
    // 5. Tính DepositDuration
    const depositDuration = this._computeDepositDuration(nodeId);
    
    // 6. Lấy ReliabilityScore
    const reliabilityScore = this._computeReliabilityScore(nodeId);
    
    // 7. Tính NodeCS
    const { ALPHA, BETA, GAMMA, LAMBDA } = POC_BFT_CONFIG.CS_WEIGHTS;
    const nodeCS = ALPHA * totalBatteryCS
                 + BETA  * depositDuration * LAMBDA
                 + GAMMA * reliabilityScore;
    
    // 8. Cache và return
    const result = { nodeId, nodeCS, batteryCS: totalBatteryCS, 
                     depositDuration, reliabilityScore, 
                     activeBatteries: deposited.length,
                     computedAt: Date.now() };
    this.csCache.set(nodeId, result);
    return result;
}
```

### 2.5 Method: `normalizeWeights(nodeIds)`

**Mục đích:** Convert raw NodeCS thành normalized weights [0,1] cho weighted PBFT.

**Input:** `nodeIds: string[]`  
**Output:** `Map<nodeId, normalizedWeight>` — tổng tất cả weights = 1.0

```javascript
normalizeWeights(nodeIds) {
    const rawScores = nodeIds.map(id => ({
        nodeId: id,
        raw: this.computeNodeCS(id).nodeCS
    }));
    const totalCS = rawScores.reduce((sum, s) => sum + s.raw, 0);
    
    // Nếu tất cả CS = 0 (ví dụ mạng mới, chưa ai deposit) → equal weights
    if (totalCS === 0) {
        const eq = 1.0 / nodeIds.length;
        const result = new Map();
        nodeIds.forEach(id => result.set(id, eq));
        return result;
    }
    
    const result = new Map();
    rawScores.forEach(s => result.set(s.nodeId, s.raw / totalCS));
    return result;
}
```

**QUAN TRỌNG – Edge case "equal weight fallback":** Khi mạng mới khởi động, tất cả nodes có NodeCS = 0 (chưa ai deposit battery). Nếu không handle, PBFT sẽ không thể đạt quorum vì 0 ≥ 2/3 là false. Fallback về equal weight đảm bảo liveness.

### 2.6 Method: `electPrimary(nodeIds)`

**Mục đích:** Chọn Primary node dựa trên CS cao nhất (thay vì round-robin).

**Input:** `nodeIds: string[]`  
**Output:** `string` – nodeId của Primary được chọn

```javascript
electPrimary(nodeIds) {
    // Fallback: nếu không có nodeIds hoặc chỉ 1 node
    if (!nodeIds || nodeIds.length === 0) return this.nodeId;
    if (nodeIds.length === 1) return nodeIds[0];
    
    let bestId = nodeIds[0];
    let bestCS = this.computeNodeCS(nodeIds[0]).nodeCS;
    
    for (let i = 1; i < nodeIds.length; i++) {
        const cs = this.computeNodeCS(nodeIds[i]).nodeCS;
        if (cs > bestCS) {
            bestCS = cs;
            bestId = nodeIds[i];
        }
    }
    
    // Tie-breaking: nếu 2 nodes cùng CS, chọn theo nodeId alphabetically
    // để deterministic (quan trọng cho consensus correctness)
    return bestId;
}
```

> **Lưu ý thiết kế:** `electPrimary()` dùng `argmax(CS)`, không dùng round-robin. Điều này khác với PBFT gốc. Trong PoC-BFT, primary với CS cao nhất ít bị view-change hơn → giảm latency. Nhưng cần note trong paper: primary predictable → attacker biết trước ai là primary → cần xem xét VRF-based election trong future work.

### 2.7 Method: `exportCSCertificate(nodeId, privateKey)`

**Mục đích:** Tạo signed certificate để transfer NodeCS khi vehicle di chuyển giữa các zones.

**Input:**
```javascript
nodeId: string
privateKey: string  // PEM private key của node
```

**Output:**
```javascript
{
    nodeId: string,
    nodeCS: number,
    timestamp: number,    // Unix ms khi tạo
    expiresAt: number,    // timestamp + CS_CERT_TTL (mặc định 5 phút)
    signature: string     // ECDSA_sign(JSON.stringify({nodeId,nodeCS,timestamp,expiresAt}), privKey)
}
```

### 2.8 Method: `verifyCSCertificate(cert, issuerPublicKey)`

**Mục đích:** Verify certificate nhận được từ node khác (dùng khi handoff).

**Input:** `cert` (object trên), `issuerPublicKey: string`  
**Output:** `{ valid: boolean, reason?: string }`

**Validation steps:**
1. Verify ECDSA signature
2. Check `cert.expiresAt > Date.now()` (chưa hết hạn)
3. Check `cert.nodeCS >= 0`
4. Check `cert.nodeId` khớp với issuer

### 2.9 Private Methods

`_getBatteriesByOwner(nodeId)` — scan blockchain.blocks, tìm tất cả BatteryNFT TX có `ownerNodeId === nodeId`. Trả về array of battery objects.

`_computeDepositDuration(nodeId)` — tính tổng thời gian deposit từ event log trên chain (BATTERY_DEPOSITED → BATTERY_RETURNED events).

`_computeReliabilityScore(nodeId)` — tỉ lệ lần node deposit mà condition thực tế khớp với condition đã declare (cross-station verification). Range [0, 1]. Default 1.0 khi chưa có lịch sử.

### 2.10 Test Cases – `cooperationService.test.js`

| # | Test | Input | Expected |
|---|------|-------|----------|
| T1 | BatteryCS pin mới | cycle=0, health=100, maxCycle=500 | 1.0 |
| T2 | BatteryCS pin 50% | cycle=250, health=80, maxCycle=500 | 0.4 |
| T3 | BatteryCS pin hết vòng đời | cycle=500, health=20, maxCycle=500 | 0.0 |
| T4 | BatteryCS edge case cycle > maxCycle | cycle=600, maxCycle=500 | 0.0 |
| T5 | BatteryCS invalid healthScore | healthScore=150 | throw Error |
| T6 | NodeCS equal weight fallback | tất cả CS=0 | equal weights (1/n mỗi node) |
| T7 | NodeCS với batteries deposited | 2 batteries có CS khác nhau | tổng theo α,β,γ |
| T8 | normalizeWeights sum = 1 | 4 nodes với CS khác nhau | tổng tất cả weights = 1.0 |
| T9 | normalizeWeights equal fallback | tất cả CS=0 | mỗi node = 0.25 |
| T10 | electPrimary argmax | 4 nodes, node-2 có CS cao nhất | node-2 |
| T11 | electPrimary tie-breaking | 2 nodes cùng CS | alphabetically smaller |
| T12 | exportCSCertificate format | nodeId, privKey | cert object có đủ fields |
| T13 | verifyCSCertificate valid | cert chưa hết hạn, sig đúng | { valid: true } |
| T14 | verifyCSCertificate expired | cert hết hạn | { valid: false, reason: 'expired' } |
| T15 | verifyCSCertificate bad sig | cert bị tamper | { valid: false, reason: 'invalid signature' } |

---

## 3. Module B – BatteryNFT (Core Data)

**File:** `src/core/batteryNFT.js`  
**Layer:** Core Layer (Layer 1)

### 3.1 Mục đích

Data structure cho battery digital twin. Mỗi pin vật lý ↔ một BatteryNFT on-chain. Đây là **non-fungible**: mỗi `batteryId` là duy nhất trên toàn mạng.

### 3.2 BatteryNFT Object Structure

```javascript
{
    // Identity (immutable sau khi tạo)
    batteryId:        string,   // Manufacturer serial number (unique, primary key)
    ownerNodeId:      string,   // nodeId của vehicle hiện đang sở hữu
    ownerStealth:     string,   // OTA address (stealth) của owner – privacy
    nominalCapacity:  number,   // Capacity (kWh) từ manufacturer spec
    maxCycle:         number,   // Max charge cycles từ manufacturer spec
    manufacturer:     string,   // Tên nhà sản xuất
    createdAt:        number,   // Timestamp tạo NFT
    
    // Mutable fields (chỉ station oracle được write)
    cycleCount:       number,   // ★ MONOTONIC NON-DECREASING – invariant cốt lõi
    healthScore:      number,   // 0-100, State of Health
    lastStation:      string,   // nodeId của station đo lần cuối
    lastMeasuredAt:   number,   // timestamp đo lần cuối
    
    // Status (thay đổi theo giao dịch)
    depositStatus:    string,   // 'active' | 'deposited' | 'rented' | 'returned' | 'withdrawn'
    currentStation:   string | null,  // nodeId của station đang giữ pin (nếu deposited)
    depositedAt:      number | null,  // timestamp lúc deposit gần nhất
}
```

### 3.3 Transaction Types cho BatteryNFT

BatteryNFT không dùng smart contract riêng. Thay vào đó, dùng các **typed transactions** trong mempool/blockchain hiện có:

```javascript
// TX type mới – thêm vào transaction.js
TX_TYPE = {
    BATTERY_MINT:    'BATTERY_MINT',     // Tạo NFT mới (station xác nhận)
    BATTERY_DEPOSIT: 'BATTERY_DEPOSIT',  // Vehicle gửi pin vào station
    BATTERY_RENT:    'BATTERY_RENT',     // Xe thuê pin từ station
    BATTERY_RETURN:  'BATTERY_RETURN',   // Xe trả pin
    BATTERY_MEASURE: 'BATTERY_MEASURE',  // Station cập nhật cycleCount + healthScore
    BATTERY_SLASH:   'BATTERY_SLASH',    // Phạt station gian lận
}
```

Mỗi loại TX này vẫn là object TX thông thường với thêm field `txType` và `batteryData`.

### 3.4 Monotonic Invariant – Điểm quan trọng nhất

**Invariant:** `cycleCount` của một battery KHÔNG BAO GIỜ giảm. Nếu on-chain `cycleCount = 150`, một BATTERY_MEASURE TX mới phải có `cycleCount >= 150`. Nếu không → reject TX ngay tại validation.

**Nơi enforce:** `validateSingleBlock()` trong `blockchain.js` (MODIFIED).

**Hướng implement trong validateSingleBlock:**
```javascript
// Trong blockchain.js validateSingleBlock() – thêm sau PBFT check:
if (block.transactions) {
    for (const tx of block.transactions) {
        if (tx.txType === 'BATTERY_MEASURE') {
            const onChainBattery = this._getBatteryNFT(tx.batteryData.batteryId);
            if (onChainBattery && tx.batteryData.cycleCount < onChainBattery.cycleCount) {
                logError(`❌ Invariant violation: cycleCount decreased for ${tx.batteryData.batteryId}`);
                return false;
            }
        }
    }
}
```

### 3.5 Method: `createBatteryNFT(params)`

**Input:**
```javascript
{
    batteryId, ownerNodeId, ownerStealth,
    nominalCapacity, maxCycle, manufacturer,
    initialCycleCount, initialHealthScore,
    stationNodeId      // station phải ký mint transaction
}
```

**Output:** BatteryNFT object (chưa on-chain, caller phải broadcast TX)

### 3.6 Method: `applyMeasurement(battery, measurement, stationNodeId)`

**Mục đích:** Apply station measurement lên BatteryNFT object, enforce invariant.

**Input:**
```javascript
battery: BatteryNFT object  // current state
measurement: {
    cycleCount: number,
    healthScore: number,
    measuredAt: number
}
stationNodeId: string
```

**Output:** updated BatteryNFT hoặc `null` nếu violate invariant

**Logic:**
```javascript
// 1. Invariant check
if (measurement.cycleCount < battery.cycleCount) return null;
// 2. healthScore bounds check
if (measurement.healthScore < 0 || measurement.healthScore > 100) return null;
// 3. Apply
return { ...battery, 
    cycleCount: measurement.cycleCount,
    healthScore: measurement.healthScore,
    lastStation: stationNodeId,
    lastMeasuredAt: measurement.measuredAt
};
```

### 3.7 Helper: `getBatteryFromChain(blockchain, batteryId)`

**Mục đích:** Replay tất cả BatteryNFT transactions từ blockchain để tính state hiện tại của một pin.

**Logic:** Scan từ block 0 → latest, apply các TX theo thứ tự:
- BATTERY_MINT → create initial state
- BATTERY_MEASURE → update cycleCount/healthScore (check invariant)
- BATTERY_DEPOSIT/RETURN/RENT → update depositStatus

**Output:** BatteryNFT object hoặc `null` nếu không tìm thấy.

### 3.8 Test Cases – `batteryNFT.test.js`

| # | Test | Mục đích |
|---|------|---------|
| T1 | createBatteryNFT – valid input | Object có đủ fields, cycleCount=initial |
| T2 | applyMeasurement – cycleCount tăng | OK, return updated battery |
| T3 | applyMeasurement – cycleCount không đổi | OK (không sạc thêm) |
| T4 | applyMeasurement – cycleCount GIẢM | Return null (invariant violation) |
| T5 | applyMeasurement – healthScore out of range | Return null |
| T6 | getBatteryFromChain – replay MINT→MEASURE→DEPOSIT | State đúng sau replay |
| T7 | getBatteryFromChain – batteryId không tồn tại | Return null |
| T8 | validateSingleBlock – block có MEASURE TX hợp lệ | true |
| T9 | validateSingleBlock – block có MEASURE TX violate invariant | false |

---

## 4. Module C – Weighted PBFT

**File:** `src/consensus/pbftService.js` (MODIFIED)  
**Dependency mới:** `CooperationService` (inject qua constructor)

### 4.1 Thay đổi Constructor

```javascript
// THÊM vào constructor options:
constructor({ nodeId, cryptoService, totalNodes, viewTimeout = 5000, 
              cooperationService = null }) {  // NEW – optional, fallback về equal weight
    // ...existing code...
    this.cooperationService = cooperationService;
}
```

### 4.2 Thay đổi Core: `_getWeight(nodeId)`

**Method mới** – trả về normalized weight của một node:

```javascript
_getWeight(nodeId) {
    if (!this.cooperationService) return 1.0 / this.totalNodes;
    const weights = this.cooperationService.normalizeWeights(
        this._getAllNodeIds()
    );
    return weights.get(nodeId) ?? (1.0 / this.totalNodes);
}

_getAllNodeIds() {
    // Trả về danh sách nodeIds đã register (từ peerPublicKeys Map của PBFTNode)
    // Cần inject danh sách này vào PBFTService hoặc pass qua callback
    return this._knownNodeIds || [this.nodeId];
}
```

### 4.3 Thay đổi `onPrepare()` – Weighted Vote Count

**Hiện tại:**
```javascript
const voteCount = this.prepareVotes.get(vsKey).size;
const required = 2 * this.f + 1;
if (voteCount >= required) { /* PREPARED */ }
```

**Thay bằng:**
```javascript
// Weighted sum thay vì count
const votingNodeIds = Array.from(this.prepareVotes.get(vsKey));
const weightSum = votingNodeIds.reduce((sum, nId) => sum + this._getWeight(nId), 0.0);
const QUORUM_THRESHOLD = 2.0 / 3.0;

if (weightSum >= QUORUM_THRESHOLD) { /* PREPARED */ }
```

**Tương tự** thay đổi cho `onCommit()`.

### 4.4 Thay đổi `isPrimary()` – CS-based Election

**Hiện tại:** Round-robin `primary_index = view % totalNodes`

**Thay bằng (khi cooperationService available):**
```javascript
isPrimary() {
    if (!this.cooperationService) {
        // Fallback: round-robin như cũ
        const primaryIdx = this._computePrimary(this.view);
        const myIdx = this._getNodeIndex(this.nodeId);
        return myIdx === primaryIdx;
    }
    
    const primary = this.cooperationService.electPrimary(this._getAllNodeIds());
    return primary === this.nodeId;
}
```

> **Lưu ý quan trọng:** Khi cooperationService = null, PBFTService hoạt động **y hệt PBFT gốc** (equal weight, round-robin primary). Đây là điều kiện baseline để so sánh trong benchmark (RQ1).

### 4.5 Backward Compatibility

Tất cả 21 test cases hiện tại trong `pbftService.test.js` PHẢI VẪN PASS sau thay đổi này, vì chúng không inject `cooperationService` → fallback về equal-weight behavior.

### 4.6 Method: `getConsensusMode()`

Thêm method mới để API `/pbft/status` có thể report mode:
```javascript
getConsensusMode() {
    return this.cooperationService ? 'weighted_poc_bft' : 'equal_weight_pbft';
}
```

### 4.7 Test Cases – `weightedPBFT.test.js`

| # | Test | Mục đích |
|---|------|---------|
| T1 | Weighted commit – high-CS node có weight 0.8, cần 2/3 quorum | 1 vote đạt quorum nếu weight >= 2/3 |
| T2 | Weighted commit – 2 low-CS nodes, tổng weight >= 2/3 | commit thành công |
| T3 | Weighted commit – tổng weight < 2/3 | không commit |
| T4 | CS-based primary election | node có CS cao nhất được chọn làm primary |
| T5 | fallback về equal weight khi cooperationService = null | round-robin như PBFT gốc |
| T6 | fallback khi tất cả CS = 0 | equal weight, vẫn đạt quorum sau 3/4 votes |
| T7 | view change dưới weighted mode | primary mới = argmax CS |
| T8 | getConsensusMode() | trả về đúng mode string |
| T9 | 21 tests cũ vẫn pass | backward compatibility |

---

## 5. Module D – StationNode + Oracle

**File:** `src/node/stationNode.js` (NEW)  
**Extends:** `BlockchainNode`  
**Vai trò:** Trusted hardware oracle – station nhận pin, đo đạc, ký MeasurementTX.

### 5.1 Constructor

```javascript
class StationNode extends BlockchainNode {
    constructor(nodeId, port, initialPeers, stationConfig = {}) {
        super(nodeId, port, initialPeers);
        
        this.stationType = 'station_oracle';
        this.stationId = stationConfig.stationId || nodeId;
        this.maxSlots = stationConfig.maxSlots || 10; // số pin tối đa station có thể giữ
        
        // Registered slot inventory: Map<slotId, batteryId | null>
        this.slots = new Map();
        for (let i = 0; i < this.maxSlots; i++) {
            this.slots.set(`slot-${i}`, null);
        }
    }
}
```

### 5.2 Method: `receiveBattery(batteryId, measurement, slotId)`

**Mục đích:** Station nhận pin vào slot, đo đạc, tạo signed MeasurementTX.

**Input:**
```javascript
batteryId: string          // serial number của pin
measurement: {
    cycleCount: number,
    healthScore: number
}
slotId: string             // slot nào trong station
```

**Output:**
```javascript
{
    success: boolean,
    measurementTX: object | null,    // TX ready to broadcast
    error?: string
}
```

**Hướng implement:**
```javascript
async receiveBattery(batteryId, measurement, slotId) {
    // 1. Check slot available
    if (this.slots.get(slotId) !== null) 
        return { success: false, error: 'Slot occupied' };
    
    // 2. Lấy current on-chain state của battery
    const onChainBattery = getBatteryFromChain(this.blockchain, batteryId);
    if (!onChainBattery)
        return { success: false, error: 'Battery NFT not found on chain' };
    
    // 3. Verify monotonic invariant TRƯỚC KHI tạo TX
    if (measurement.cycleCount < onChainBattery.cycleCount)
        return { success: false, error: `cycleCount decreased: ${measurement.cycleCount} < ${onChainBattery.cycleCount}` };
    
    // 4. Tạo BATTERY_MEASURE TX
    const tx = this._createMeasurementTX(batteryId, measurement, slotId);
    
    // 5. Ký TX bằng station private key
    tx.hash = this.cryptoServiceInstance.hashTransaction(tx);
    tx.signature = this.cryptoServiceInstance.signTransaction(tx, this._nodePrivateKey);
    
    // 6. Cập nhật slot
    this.slots.set(slotId, batteryId);
    
    // 7. Broadcast TX qua gossip
    await this.gossipService.broadcastNewTransaction(tx);
    
    return { success: true, measurementTX: tx };
}
```

### 5.3 Method: `detectSlashing(incomingMeasurementTX)`

**Mục đích:** Khi nhận một BATTERY_MEASURE TX từ station khác qua gossip, kiểm tra xem có phải fraud không.

**Logic:**
```javascript
detectSlashing(incomingTX) {
    if (incomingTX.txType !== 'BATTERY_MEASURE') return null;
    
    const { batteryId, cycleCount } = incomingTX.batteryData;
    const onChainBattery = getBatteryFromChain(this.blockchain, batteryId);
    
    if (!onChainBattery) return null;
    
    // Fraud condition: cycleCount giảm (physically impossible)
    if (cycleCount < onChainBattery.cycleCount) {
        return {
            isFraud: true,
            slashTarget: incomingTX.from,    // nodeId của station gian lận
            evidence: {
                batteryId,
                reportedCycleCount: cycleCount,
                onChainCycleCount: onChainBattery.cycleCount,
                fraudTXHash: incomingTX.hash
            }
        };
    }
    return { isFraud: false };
}
```

### 5.4 Slashing TX

Khi detect fraud, StationNode tạo `BATTERY_SLASH` TX và broadcast:
```javascript
{
    txType: 'BATTERY_SLASH',
    from: this.nodeId,          // station đang report
    slashTarget: stationId,     // station bị slash
    evidence: { batteryId, reportedCycleCount, onChainCycleCount, fraudTXHash },
    timestamp, hash, signature
}
```

Validators khi thấy BATTERY_SLASH TX với đủ evidence → mark station as slashed trong state (không cho vote trong PBFT nữa, mất staking deposit trong paper).

> **Scope note:** Staking deposit là concept trong paper (kinh tế học). Trong prototype, "slashed" chỉ cần mark `isSlashed: true` trong STATION_WHITELIST. Chưa cần implement actual token transfer.

### 5.5 API Routes của StationNode

StationNode extends BlockchainNode nên inherit tất cả routes hiện tại, và thêm:

```
POST /station/receive-battery     – nhận pin vào slot
POST /station/release-battery     – trả pin cho xe
GET  /station/slots               – xem trạng thái các slots
GET  /station/batteries           – danh sách pin đang giữ
```

---

## 6. Module E – CS Handoff

**Files modified:** `src/node/pbftNode.js`, `src/routes/pbft.js`

### 6.1 Endpoint mới: `GET /pbft/cs-certificate`

**Thêm vào `src/routes/pbft.js`:**

```javascript
router.get('/cs-certificate', (req, res) => {
    if (!node || !node._nodePrivateKey) {
        return res.status(503).json({ success: false, error: 'Node not ready' });
    }
    
    // Lấy từ cooperationService nếu có, else trả về CS = 0
    let nodeCS = 0;
    if (node.cooperationService) {
        nodeCS = node.cooperationService.computeNodeCS(node.nodeId).nodeCS;
    }
    
    const cert = node.cooperationService
        ? node.cooperationService.exportCSCertificate(node.nodeId, node._nodePrivateKey)
        : { nodeId: node.nodeId, nodeCS: 0, timestamp: Date.now(), 
            expiresAt: Date.now() + 300000, signature: null };
    
    res.json({ success: true, ...cert });
});
```

### 6.2 Handoff trong `syncOnStartup()`

**Thêm step 0 vào `PBFTNode.syncOnStartup()`** (sau bước `_exchangePeerPublicKeys` đã có):

```javascript
async syncOnStartup() {
    const peers = ...;
    if (peers.length === 0) return;
    
    // Bước 0a: Exchange public keys (đã có)
    await this._exchangePeerPublicKeys(peers);
    
    // Bước 0b: [NEW] Exchange CS certificates
    await this._exchangeCSCertificates(peers);
    
    // ...rest of existing sync logic...
}
```

### 6.3 Method mới: `_exchangeCSCertificates(peers)`

```javascript
async _exchangeCSCertificates(peers) {
    if (!this.cooperationService) return;
    
    const results = await Promise.allSettled(
        peers.map(async peer => {
            try {
                const res = await fetch(`${peer.url}/pbft/cs-certificate`);
                if (!res.ok) return null;
                const cert = await res.json();
                if (cert.success && cert.nodeId) {
                    // Verify certificate trước khi accept
                    const peerPubKey = this.peerPublicKeys.get(cert.nodeId);
                    if (peerPubKey && cert.signature) {
                        const valid = this.cooperationService.verifyCSCertificate(cert, peerPubKey);
                        if (valid.valid) {
                            // Import CS từ certificate vào cache cooperationService
                            this.cooperationService.importExternalCS(cert.nodeId, cert.nodeCS);
                        }
                    }
                }
            } catch { /* peer offline – skip */ }
        })
    );
}
```

### 6.4 Method mới trong CooperationService: `importExternalCS(nodeId, nodeCS)`

Cho phép node mới nhận CS từ certificate của peer (VANET handoff). CS này sẽ được dùng như initial value, override dần bởi on-chain data khi available.

```javascript
importExternalCS(nodeId, nodeCS) {
    // Chỉ import nếu chưa có on-chain data, hoặc on-chain CS thấp hơn
    // (prevent downgrade attack: peer gửi cert với CS thấp hơn thực tế)
    const existing = this.csCache.get(nodeId);
    if (!existing || existing.nodeCS < nodeCS) {
        this.csCache.set(nodeId, {
            nodeId, nodeCS, 
            source: 'certificate',  // đánh dấu nguồn gốc
            lastComputedAt: Date.now()
        });
    }
}
```

---

## 7. Module F – Battery Routes (API)

**File:** `src/routes/battery.js` (NEW)

### 7.1 Endpoints

#### `POST /battery/mint`
Tạo BatteryNFT mới. Chỉ station oracle được gọi (check signature).

**Request body:**
```json
{
    "batteryId": "BAT-SERIAL-001",
    "ownerNodeId": "node-vehicle-1",
    "ownerStealth": "02abc...",
    "nominalCapacity": 75,
    "maxCycle": 500,
    "manufacturer": "CATL",
    "initialCycleCount": 0,
    "initialHealthScore": 100,
    "stationSignature": "base64..."
}
```

**Response:**
```json
{
    "success": true,
    "batteryId": "BAT-SERIAL-001",
    "txHash": "sha256...",
    "message": "BatteryNFT minted and broadcast to mempool"
}
```

#### `GET /battery/:batteryId`
Lấy current state của battery từ chain.

**Response:**
```json
{
    "success": true,
    "battery": {
        "batteryId": "BAT-SERIAL-001",
        "cycleCount": 47,
        "healthScore": 94,
        "depositStatus": "deposited",
        "currentStation": "station-1",
        "batteryCS": 0.814
    }
}
```

#### `POST /battery/deposit`
Vehicle deposit pin vào station.

**Request body:**
```json
{
    "batteryId": "BAT-SERIAL-001",
    "vehicleNodeId": "node-vehicle-1",
    "stationNodeId": "station-1",
    "slotId": "slot-0"
}
```

#### `POST /battery/rent`
Xe khác thuê pin từ station.

#### `POST /battery/return`
Xe trả pin về station.

#### `GET /battery/owner/:nodeId`
Tất cả pin của một vehicle.

**Response:**
```json
{
    "success": true,
    "nodeId": "node-vehicle-1",
    "batteries": [...],
    "nodeCS": 0.732,
    "csBreakdown": {
        "batteryCS": 0.612,
        "depositDuration": 0.08,
        "reliabilityScore": 0.04
    }
}
```

#### `GET /battery/cs/:nodeId`
NodeCS của một vehicle – endpoint chính cho benchmark.

#### `POST /battery/measure`
Station submit measurement (internal/testing endpoint).

### 7.2 Mount vào BlockchainNode

**Trong `src/node/blockchainNode.js` `setupApiRoutes()`:**
```javascript
// Chỉ mount nếu cooperationService available (PBFTNode có, BlockchainNode không có)
if (this.cooperationService) {
    this.app.use('/battery', require('../routes/battery')(
        this.blockchain, 
        this.cooperationService,
        this.mempool,
        this.nodeId
    ));
}
```

---

## 8. Module G – Benchmark Script

**File:** `benchmark/poc_bft_eval.js`

### 8.1 Mục đích

Tự động hóa 6 Research Questions từ paper. Script chạy trên 4-node cluster localhost.

### 8.2 Prerequisites

Cluster phải đang chạy trước khi gọi benchmark:
```bash
# 4 PBFTNodes trên ports 3001-3004
# 2 StationNodes trên ports 4001-4002
# Tất cả đã registered với nhau
```

### 8.3 RQ1 – Weighted vs Equal-weight Latency

```javascript
async function benchmarkRQ1(nodeUrl, txCount = 1000) {
    const results = { mode: null, latencies: [], tps: null };
    
    // 1. Lấy mode hiện tại
    const status = await fetch(`${nodeUrl}/pbft/status`).then(r => r.json());
    results.mode = status.pbft.consensusMode;  // 'weighted_poc_bft' or 'equal_weight_pbft'
    
    // 2. Pre-create wallets (đã có)
    
    // 3. Submit txCount transactions và measure latency mỗi TX
    for (let i = 0; i < txCount; i++) {
        const submitTime = Date.now();
        await submitTransaction(nodeUrl, from, to, 1);
        // Poll /metrics cho đến khi TX xuất hiện trong committed blocks
        const commitTime = await waitForCommit(nodeUrl, txHash, 10000);
        results.latencies.push(commitTime - submitTime);
    }
    
    // 4. Tính metrics
    results.avgLatency = mean(results.latencies);
    results.p50 = percentile(results.latencies, 50);
    results.p95 = percentile(results.latencies, 95);
    results.tps = txCount / ((results.latencies.reduce((a, b) => a + b, 0)) / 1000);
    
    return results;
}
```

**Chạy 2 lần:** một lần với cluster dùng `cooperationService` (weighted), một lần không dùng (equal weight). So sánh kết quả.

### 8.4 RQ6 – Odometer Fraud Rejection Rate

```javascript
async function benchmarkRQ6(stationUrl, attempts = 100) {
    let rejected = 0, accepted = 0;
    
    // Tạo battery với cycleCount = 100
    const battery = await mintBattery(stationUrl, { cycleCount: 100 });
    
    for (let i = 0; i < attempts; i++) {
        // Gửi measurement với cycleCount GIẢM (fraud attempt)
        const fraudCycleCount = 100 - Math.floor(Math.random() * 50 + 1); // 51-100
        const result = await submitMeasurement(stationUrl, battery.batteryId, {
            cycleCount: fraudCycleCount,
            healthScore: 90
        });
        
        if (result.success === false && result.error.includes('cycleCount')) {
            rejected++;
        } else {
            accepted++;
        }
    }
    
    return { 
        fraudAttempts: attempts, 
        rejected, 
        accepted,
        rejectionRate: rejected / attempts
        // Expected: rejectionRate = 1.0 (100%)
    };
}
```

### 8.5 Output Format

```javascript
// Kết quả ghi ra file và console
const report = {
    timestamp: new Date().toISOString(),
    environment: { nodes: 4, f: 1, networkLatency: '0ms' },
    rq1: { weighted: {...}, equalWeight: {...}, improvement: '% latency reduction' },
    rq6: { fraudAttempts: 100, rejectionRate: 1.0 }
};
fs.writeFileSync('benchmark/results.json', JSON.stringify(report, null, 2));
```

---

## 9. Tài Liệu Cần Bổ Sung / Cập Nhật

### 9.1 `src/config/global.js` – Thêm POC_BFT block

```javascript
// Thêm vào global.js:
POC_BFT: {
    CS_WEIGHTS: {
        ALPHA: 0.5,           // weight cho battery quality
        BETA:  0.3,           // weight cho deposit duration
        GAMMA: 0.2,           // weight cho reliability
        LAMBDA: 1/86400000    // normalize duration từ ms → ngày
    },
    CS_CACHE_TTL_MS: 5000,    // cache TTL cho CS computation
    CS_CERT_TTL_MS: 300000,   // CS certificate valid 5 phút
    WEIGHTED_QUORUM: 2/3,     // quorum threshold thay vì 2f+1 count
    EQUAL_WEIGHT_FALLBACK: true  // khi tất cả CS=0, dùng equal weight
},
STATION: {
    WHITELIST: {},            // Map<stationId, publicKey> – register trước khi deploy
    MAX_MEASUREMENT_AGE_MS: 60000  // measurement cũ hơn 1 phút bị reject
}
```

### 9.2 `architecture.md` – Cần bổ sung các section sau

**Mục 3 – Node Types:** Thêm `StationNode` vào bảng và inheritance diagram.

**Mục 4 – Cấu trúc thư mục:** Thêm các files mới (`batteryNFT.js`, `cooperationService.js`, `stationNode.js`, `battery.js`, `benchmark/`).

**Mục 6 – Block & TX structure:** Thêm section 6.6 mô tả BatteryNFT TX types (`txType` field, `batteryData` field).

**Mục 8 – PBFT chi tiết:** Thêm section 8.4 "Weighted Quorum" giải thích việc thay `voteCount >= 2f+1` bằng `Σ w_i >= 2/3`, và section 8.5 "CS-based Primary Election".

**Mục 9 – Design Decisions:** Thêm 9.6 "BatteryCS là source of truth cho Contribution" và 9.7 "Monotonic Invariant enforcement tại protocol level".

**Mục 11 – Technical Points:** Thêm các mục:
- 11.9: `cooperationService = null` → equal-weight fallback (backward compat)
- 11.10: weighted quorum threshold là `2/3` tổng weight, không phải `2f+1` votes
- 11.11: CS certificate expiry và downgrade attack prevention trong `importExternalCS()`
- 11.12: StationNode không tham gia PBFT voting – chỉ submit MeasurementTX (tách biệt vai trò oracle và validator)

### 9.3 `api_reference.md` – Thêm Section 8: Battery

Bổ sung toàn bộ 7 endpoints của `/battery/*` vào tài liệu API với đầy đủ request/response schema.

Thêm vào Section 3 (PBFT): endpoint `GET /pbft/cs-certificate`.

Cập nhật bảng domain/prefix/số endpoints ở đầu tài liệu.

### 9.4 `technicalPointImportant.md` – Lỗ hổng mới cần ghi nhận

**Lỗ hổng 14 – Monotonic Invariant có thể bypass nếu chain fork (hypothetical):** Trong PBFT không có fork, nhưng cần note: invariant check trong `validateSingleBlock()` chỉ đọc trạng thái từ `this.blockchain.blocks` tại thời điểm validate. Nếu có race condition giữa 2 blocks trong cùng round... → không xảy ra trong PBFT (single primary, linear commit). Safe.

**Lỗ hổng 15 – CS cache có thể stale trong fast-changing scenario:** `CACHE_TTL_MS = 5000ms` nghĩa là CS có thể lạc hậu 5 giây. Trong benchmark (không deposit pin real-time), đây là OK. Trong production VANET, cần tune TTL theo frequency of BatteryNFT TX. Ghi vào paper là known limitation.

**Lỗ hổng 16 – CS certificate downgrade attack:** Node gian lận gửi certificate với NodeCS thấp hơn thực tế để giảm trọng số voting của node khác. Countermeasure: `importExternalCS()` chỉ accept nếu cert NodeCS cao hơn cached value. Ghi rõ trong threat model.

### 9.5 `data-flow-diagrams.md` – Thêm diagrams

Thêm section mới "Battery Sharing Flow":
- Battery Deposit flow (vehicle → station → MeasurementTX → chain)
- Battery Rent flow
- Slashing flow (station A detect fraud từ station B → BATTERY_SLASH TX)
- CS Handoff flow (vehicle leave zone A → CS certificate → enter zone B)

---

## 10. Thứ Tự Triển Khai

```
PHASE 1 – Foundation (Tuần 1-2)
├── global.js: thêm POC_BFT config block
├── batteryNFT.js: data structure + applyMeasurement() + invariant
├── cooperationService.js: computeBatteryCS() + computeNodeCS()
├── Tests: batteryNFT.test.js (T1-T9) + cooperationService.test.js (T1-T10)
└── Docs: cập nhật architecture.md mục 4 (thư mục mới)

PHASE 2 – Core Consensus (Tuần 3)
├── pbftService.js: _getWeight() + weighted quorum trong onPrepare/onCommit
├── pbftService.js: CS-based isPrimary()
├── Tests: weightedPBFT.test.js (T1-T9) + verify 21 tests cũ vẫn pass
└── Docs: architecture.md mục 8.4 + 8.5 + technicalPointImportant.md lỗ hổng 14-15

PHASE 3 – Oracle + API (Tuần 4-5)
├── stationNode.js: receiveBattery() + detectSlashing()
├── battery.js routes: tất cả 7 endpoints
├── pbftNode.js: inject cooperationService + _exchangeCSCertificates()
├── pbft.js routes: GET /pbft/cs-certificate
├── Tests: stationNode integration test
└── Docs: api_reference.md Section 8 + technicalPointImportant.md lỗ hổng 16

PHASE 4 – Benchmark (Tuần 6)
├── benchmark/poc_bft_eval.js: RQ1 + RQ6
├── Chạy benchmark, ghi kết quả vào results.json
└── Docs: data-flow-diagrams.md Battery Sharing Flow

PHASE 5 – Paper Writing
└── Dùng kết quả benchmark điền vào Section 4 (Implementation) + Section 5 (Evaluation)
```

### Minimum viable path để submit paper sớm

Nếu deadline gấp, chỉ cần hoàn thành Phase 1 + Phase 2 + RQ6 của benchmark là đủ cho short paper (4 trang). Đây là minimum để có: CS computation, weighted PBFT, và kết quả fraud rejection rate = 100%.

---

*Document này là living spec – cập nhật khi có thay đổi thiết kế trong quá trình implement.*
