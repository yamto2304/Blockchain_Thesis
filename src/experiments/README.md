# Experiments — PoC-BFT Evaluation Suite (Phase 4)

Thư mục này chứa toàn bộ kịch bản đánh giá tự động cho luận văn. 8 thí nghiệm gồm 6 Research Questions (RQ1–RQ6) và 2 Attack Simulations chạy hoàn toàn **in-process** (không cần HTTP server).

---

## Cấu trúc thư mục

```
src/experiments/
├── poc_bft_eval.js          ← Entry point: chạy tất cả 8 thí nghiệm tuần tự
│
├── rq1_latency.js           ← RQ1: Consensus Latency — PoC-BFT vs PBFT gốc
├── rq2_tps.js               ← RQ2: TPS Scaling với n = 4, 7, 10 nodes
├── rq3_stealth_overhead.js  ← RQ3: ECDH Stealth Address computation overhead
├── rq4_cs_convergence.js    ← RQ4: Thời gian hội tụ CS cho node mới gia nhập
├── rq5_slashing.js          ← RQ5: TPR/FPR của giao thức phát hiện gian lận
├── rq6_invariant.js         ← RQ6: Tỷ lệ từ chối Odometer Fraud (Monotonic Invariant)
│
├── attack_sybil.js          ← Attack: Sybil Attack — Physical Asset Binding
├── attack_wash_trading.js   ← Attack: Wash Trading — Volume inflation attempt
│
├── utils/
│   ├── clusterFactory.js    ← Factory tạo in-process PBFT cluster (N nodes)
│   └── reporter.js          ← ASCII table printer + JSON saver + percentile stats
│
├── results/                 ← JSON output sau khi chạy (auto-generated)
│   ├── rq1_latency.json
│   ├── rq2_tps.json
│   ├── rq3_stealth_overhead.json
│   ├── rq4_cs_convergence.json
│   ├── rq5_slashing.json
│   ├── rq6_invariant.json
│   ├── attack_sybil.json
│   └── attack_wash_trading.json
│
├── images/                  ← Biểu đồ PNG (generated bởi plot_results.py)
├── plot_results.py          ← Script Python vẽ biểu đồ từ results/*.json
└── Experiemence.md          ← Mô tả kịch bản và lý do sửa pbftService.js
```

---

## Cách chạy

### Chạy tất cả (khuyến nghị)

```bash
# Từ thư mục gốc dự án
node src/experiments/poc_bft_eval.js
```

Script sẽ chạy tuần tự RQ1 → RQ2 → RQ3 → RQ4 → RQ5 → RQ6 → Sybil → Wash Trading, in bảng kết quả ra console và lưu JSON vào `results/`.

### Chạy từng thí nghiệm riêng lẻ

```bash
node src/experiments/rq1_latency.js
node src/experiments/rq2_tps.js
node src/experiments/rq3_stealth_overhead.js
node src/experiments/rq4_cs_convergence.js
node src/experiments/rq5_slashing.js
node src/experiments/rq6_invariant.js
node src/experiments/attack_sybil.js
node src/experiments/attack_wash_trading.js
```

### Vẽ biểu đồ (cần Python + matplotlib)

```bash
pip install matplotlib numpy
python src/experiments/plot_results.py
```

Output PNG lưu vào `images/`.

---

## Mô tả từng thí nghiệm

### RQ1 — Consensus Latency (`rq1_latency.js`)

**Câu hỏi:** Weighted CS có làm chậm PBFT không?

| Tham số | Giá trị mặc định | Chỉnh sửa tại |
|---|---|---|
| `ROUNDS` | 60 | dòng 22 |
| `WARMUP` | 10 | dòng 23 |
| `N_NODES` | 4 | dòng 24 |
| `NETWORK_LATENCY_MS` | 0 (ms) | dòng 27 |

**Kịch bản:** Chạy song song 2 cluster — `useWeightedCS=true` (PoC-BFT) vs `false` (PBFT gốc). Seed node-0 có 2 battery, node-1 có 1 battery (tạo CS không đồng đều). Loại bỏ 10 block warmup.

**Metrics:** Mean, p50, p95, p99 commit latency (ms).

**Kết quả kỳ vọng:** p50 PoC-BFT ≤ p50 PBFT (Primary ổn định hơn, ít view-change).

---

### RQ2 — TPS Scaling (`rq2_tps.js`)

**Câu hỏi:** TPS suy giảm thế nào khi tăng số node?

| Tham số | Giá trị mặc định |
|---|---|
| `CLUSTER_SIZES` | [4, 7, 10] |
| `ROUNDS` | 30 |
| `BATCH_SIZE` | 10 TX/block |

**Kịch bản:** 3 cluster độc lập với n=4, 7, 10. Mỗi block nhồi 10 TX. Đo `TPS = total_TX / elapsed_time`.

**Baseline so sánh:** Hyperledger Besu QBFT ≈ 150 TPS (n=4, LAN).

**Kết quả kỳ vọng:** n=4 đạt cao nhất, giảm dần theo O(n²) khi n tăng — xác nhận lý thuyết PBFT message complexity.

---

### RQ3 — Stealth Address Overhead (`rq3_stealth_overhead.js`)

**Câu hỏi:** ECDH tốn bao nhiêu ms mỗi TX?

| Tham số | Giá trị mặc định |
|---|---|
| `SAMPLES` | 200 |
| `THRESHOLD_MS` | 5 ms |

**Kịch bản:** Đo `generateOTA()`, `buildStealthTransaction()`, `deriveOneTimePrivKey()`, và `scanTransactions(100 TX)` bằng `process.hrtime.bigint()` (nanosecond precision).

**Kết quả kỳ vọng:** Overhead < 5 ms/TX — chứng minh khả thi trên thiết bị OBU của EV.

---

### RQ4 — CS Convergence (`rq4_cs_convergence.js`)

**Câu hỏi:** Mất bao nhiêu block để node mới đạt ≥ 10% tổng CS?

| Tham số | Giá trị mặc định |
|---|---|
| `TARGET_WEIGHT_FRACTION` | 0.10 (10%) |
| `SIM_ROUNDS` | 30 |
| `DEPOSIT_PER_ROUND` | 1 battery/round |

**Kịch bản:** 4 node cũ có CS sẵn. Node-4 (tân binh, CS=0) deposit 1 battery mỗi round. Đo số block đến khi `nodeCS / totalCS ≥ 10%`.

**Kết quả kỳ vọng:** Đường cong tăng chậm → tuyến tính, phản ánh cơ chế `DepositDuration` tích lũy theo thời gian thực, không thể gian lận bằng cách spam TX.

---

### RQ5 — Slashing Protocol (`rq5_slashing.js`)

**Câu hỏi:** Hệ thống có phát hiện đúng 100% gian lận odometer?

**Kịch bản:** Battery on-chain `cycleCount=100`. Inject các TX:
- Fraud: `cycleCount < 100` (rollback)
- Honest: `cycleCount >= 100` (tăng bình thường)
- Edge: `cycleCount = 100` (duplicate measure — **không phải fraud**)

**Tầng phát hiện:**
- L3 (Contract execution): `execute()` throws `INVARIANT_VIOLATION`
- L4 (Mempool): `detectSlashing()` pre-consensus scan

**Metrics:** TPR (True Positive Rate) và FPR (False Positive Rate).

**Kết quả kỳ vọng:** TPR = 1.0, FPR = 0.0.

---

### RQ6 — Monotonic Invariant (`rq6_invariant.js`)

**Câu hỏi:** Formal invariant `cycleCount(t+1) ≥ cycleCount(t)` có được enforce 100%?

**Kịch bản:**
- 50 fraud attempts (cycleCount giảm) → expect 100% rejected
- 30 honest updates (cycleCount tăng/bằng) → expect 100% accepted
- 1 tampered chain kiểm tra L1 sync-time validation

**Kết quả kỳ vọng:** Rejection rate 100%, acceptance rate 100%, L1 phát hiện đúng 1 violation trong chain giả.

---

### Attack 1 — Sybil Attack (`attack_sybil.js`)

**Câu hỏi:** 10 Sybil nodes có tích lũy CS nhiều hơn 1 legitimate node không?

**Kịch bản 3 case:**
- **Case A** (Physical Binding ON): 10 Sybil nodes share cùng 1 batteryId → CS chỉ tính cho 1 node duy nhất
- **Case B** (No Binding): 10 Sybil nodes mỗi node có battery riêng (fake) → CS x10 → minh chứng hardware binding là bắt buộc
- **Case C**: 1 legitimate node (baseline)

**Kết quả kỳ vọng:** Case A: Sybil CS ≈ Legitimate CS (1.0×). Case B: 10× — cảnh báo nguy hiểm nếu thiếu hardware binding.

---

### Attack 2 — Wash Trading (`attack_wash_trading.js`)

**Câu hỏi:** Spam 100 TX deposit/rent/return có làm tăng CS không?

**Kịch bản:** Legit node deposit 1 lần, im lìm 1 giờ. Wash trader thực hiện 100 TX deposit→rent→return trong cùng 1 giờ.

**Kết quả kỳ vọng:** CS của Wash trader ≤ CS của Legit node. NodeCS chỉ tính `DepositDuration` (thời gian pin ở trạng thái `deposited`/`returned`), không tính số lượng TX.

---

## Kiến trúc nội bộ

### `clusterFactory.js`

Tạo **InProcessCluster** — N `PBFTService` instances chạy cùng process:
- Gossip mô phỏng bằng direct function call (không HTTP) → loại bỏ network overhead khỏi latency measurement
- Mock CryptoService (constant sig, always-true verify) → loại bỏ ECDSA overhead cho RQ1/RQ2/RQ4/RQ5/RQ6
- `runOneRound(txs)` → propose → broadcast → PREPARE/COMMIT → `onBlockCommitted` → đo latency

**Vì sao không dùng real crypto trong cluster?**
Tạo key pair ECDSA tốn 10–50ms/key, sẽ nhiễu số liệu latency. RQ3 đo crypto riêng với `StealthService` thực.

### `reporter.js`

- `latencyStats(arr)` → `{ mean, std, p50, p95, p99, min, max }` (ms)
- `printTable(title, headers, rows)` → ASCII table Unicode
- `saveJSON(filename, data)` → lưu vào `results/${filename}.json` với timestamp

---

## Lỗi đã phát hiện và sửa trước khi thí nghiệm chạy được

### Fix trong `src/consensus/pbftService.js`

Khi cấu hình `useWeightedCS=true`, Weighted PBFT bị stall ở pha PREPARE do 2 lỗi self-voting:

| Hàm | Vấn đề | Fix |
|---|---|---|
| `propose()` | Primary Node không tự vote cho mình → weight bị bỏ sót | `new Set()` → `new Set([this.nodeId])` |
| `onPrePrepare()` | Backup Node nhận PRE-PREPARE nhưng không ghi nhận vote của Primary | Thêm `prepareVotes.get(vsKey).add(senderId)` |
| `onPrePrepare()` + `onPrepare()` | Node không tự cộng trọng số mình vào `weightSum` | Thêm `prepareVotes.add(this.nodeId)` và `commitVotes.add(this.nodeId)` |

**Hệ quả:** Không có 3 fix này, `weightSum` không bao giờ đạt ngưỡng 66.6% kể cả khi tất cả node honest → mạng đóng băng.

### Fix import paths

Toàn bộ `require('../src/...')` trong thư mục `src/experiments/` đã được sửa thành `require('../../src/...')` (đúng relative path từ `src/experiments/`). Tương tự `clusterFactory.js` trong `src/experiments/utils/` sử dụng `require('../../../src/...')`.

---

## Yêu cầu

- Node.js ≥ 18
- Không cần cài thêm dependency (dùng modules sẵn có trong project)
- RQ3 yêu cầu `@noble/secp256k1` đã có trong `package.json`
- Biểu đồ Python: `pip install matplotlib numpy`
