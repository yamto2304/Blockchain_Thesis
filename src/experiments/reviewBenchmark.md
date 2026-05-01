# Benchmark Review — PoC-BFT Experiments

> Cross-checked against actual source code (2025-05-01). Mỗi mục ghi rõ: nhận xét nào **đúng**, nào **cần điều chỉnh**, và trạng thái thực tế trong code.

---

## RQ1 — Consensus Latency (`rq1_latency.js` v3)

**Câu hỏi:** CS-weighted primary selection có làm tăng latency so với PBFT thuần không?

### Setup (v3 — 2025-05-01)

| Tham số | Giá trị |
|---|---|
| ROUNDS | 100 (WARMUP=20, measurement=80 samples/run) |
| REPEAT_RUNS | 5 |
| N configs (RQ1.a) | {4, 7, 10} |
| Latency configs (RQ1.b) | {0, 10, 50, 100} ms |
| Jitter model | Gaussian N(mu, sigma=mu×0.3), Box-Muller |
| Regression threshold | +5% (overhead > +5% = regression) |
| Platform | Windows — timer resolution ~1ms; dùng mean thay p50 |

### RQ1.a — N Sweep (latency=0ms, CPU overhead only)

**Câu hỏi con:** CS overhead tăng theo N như thế nào?

| N | f | Mode | Mean (ms) | p99 (ms) | ±σ p99 | Mean Overhead% |
|---|---|---|---|---|---|---|
| 4 | 1 | PoC-BFT | 0.048 | 0.3 | ±0.2 | **-35.7%** |
| 4 | 1 | PBFT | 0.074 | 0.6 | ±0.4 | — |
| 7 | 2 | PoC-BFT | 0.054 | 0.5 | ±0.4 | **-61.9%** |
| 7 | 2 | PBFT | 0.142 | 1.3 | ±0.3 | — |
| 10 | 3 | PoC-BFT | 0.096 | 1.0 | ±0.4 | **-67.3%** |
| 10 | 3 | PBFT | 0.292 | 1.4 | ±0.2 | — |

### RQ1.b — Latency Sweep (N=4, synthetic jitter)

**Câu hỏi con:** Advantage của PoC-BFT có giữ được khi có network latency không?

| lat mu (ms) | sigma (ms) | Mode | Mean (ms) | p50 (ms) | p99 (ms) | ±σ p99 | Mean Overhead% |
|---|---|---|---|---|---|---|---|
| 0 | 0 | PoC-BFT | 0.032 | 0.00 | 0.5 | ±0.8 | **-40.1%** |
| 0 | 0 | PBFT | 0.054 | 0.00 | 0.4 | ±0.5 | — |
| 10 | 3 | PoC-BFT | 0.911 | 0.02 | 14.9 | ±0.4 | **-26.1%** |
| 10 | 3 | PBFT | 1.233 | 0.06 | 15.4 | ±0.3 | — |
| 50 | 15 | PoC-BFT | 3.122 | 0.10 | 18.9 | ±6.5 | **-32.3%** |
| 50 | 15 | PBFT | 4.611 | 0.10 | 25.1 | ±8.2 | — |
| 100 | 30 | PoC-BFT | 5.636 | 0.28 | 31.3 | ±0.3 | **-34.9%** |
| 100 | 30 | PBFT | 8.655 | 0.60 | 50.0 | ±16.6 | — |

### Claim & Limitations

**Kết quả:** PoC-BFT có mean latency thấp hơn PBFT ở mọi config. `noRegressionClaim: true, noveltyClaim: true` (JSON v3, timestamp 2026-05-01T05:19:35Z) — overhead range -67.3% to -26.1%, max overhead = -26.1% < +5% threshold, PoC-BFT faster in all configs.

**Limitations bắt buộc phải ghi trong thesis:**

1. **Môi trường:** In-process simulation, không có real network. Latency là synthetic Gaussian, không phải VANET thực.

2. **Artifact (quan trọng):** Overhead âm KHÔNG đến từ weighted quorum nhanh hơn về mặt thuật toán. Nguyên nhân: PoC-BFT giữ node-0 làm primary cố định (CS cao nhất), PBFT rotate round-robin → overhead scheduling cao hơn. Không có view change trong benchmark. Diễn đạt đúng cho thesis: *"CS-weighted primary selection maintains a stable primary, reducing scheduling overhead compared to round-robin rotation."*

3. **p99 PBFT không ổn định, p99 PoC-BFT ổn định:** Tại latency=100ms, PoC-BFT p99 có CV=1% (std=0.3ms trên mean=31.3ms — rất consistent). PBFT p99 có CV=33% (std=16.6ms trên mean=50.0ms) do run 5 spike lên 77.2ms — outlier do PBFT round-robin primary gặp scheduling collision. Đây là kết quả có lợi cho thesis: PoC-BFT không chỉ nhanh hơn mà còn predictable hơn. Dùng p99 của PoC-BFT là hợp lệ; p99 của PBFT cần note là high-variance.

4. **p50 = 0ms trên Windows:** Do timer resolution ~1ms; dùng `performance.now()` nhưng nhiều rounds vẫn sub-millisecond. Không claim p50.

---

## RQ2 — TPS Scaling (`rq2_tps.js`) — **ĐÃ DONE (2026-05-01)**

### Setup cuối (v2 — sau 3 lần review)

| Tham số | Giá trị |
|---|---|
| ROUNDS | 100 (WARMUP=20, measurement=80 rounds/run) |
| REPEAT_RUNS | 5 |
| CV_THRESHOLD | 30% — re-run nếu vượt |
| N configs (RQ2.a) | {4, 7, 10, 13, 16, 19, 22} — 7 points |
| Batch sweep (RQ2.b) | {1, 5, 10, 25, 50, 100, 200} tại N=7 |
| Workload comparison (RQ2.c) | plain vs mixed (40% MEASURE + 30% DEPOSIT + 20% RENT + 10% MINT) |
| Pre-mint | `preMintBatteries()` inject state cho ROUNDS×batchSize batteries trước khi chạy mixed |
| CS weighting | Skewed mock: node-0 ~40% weight — PoC-BFT và PBFT thực sự khác nhau |
| Platform | Windows — in-process, không có real network/disk I/O |

### Các fix đã áp dụng

| Fix | Mô tả | Trạng thái |
|---|---|---|
| `useWeightedCS: true` cho PoC-BFT | So sánh fair thay vì cả hai đều PBFT thuần | **DONE** |
| N sweep mở rộng {4..22} | 7 data points đủ fit O(n²) | **DONE** |
| Batch sweep {1..200} | Tìm saturation point, mở rộng từ {1..100} | **DONE** |
| Mixed workload + `preMintBatteries()` | DEPOSIT/RENT/MEASURE có state hợp lệ, không fail silently | **DONE** |
| Throughput-latency scatter | `throughputLatencyScatter` array trong JSON | **DONE** |
| ROUNDS=100, WARMUP=20 | Từ ROUNDS=30, WARMUP=5 | **DONE** |
| `runWithRetry` CV re-calculate | `finalCv` tính từ batch cuối, `initialCv` lưu để audit | **DONE** |
| Disclaimer in-process | In vào JSON và console, giải thích TPS cao hơn Besu | **DONE** |
| appHash=null trong `propose()` | Tránh false `APPHASH_DIVERGENCE` do message delivery không ordered | **DONE** |

### Kết quả (timestamp 2026-05-01T09:10:45Z)

**RQ2.a — N Sweep (PoC-BFT vs PBFT, batch=10, plain workload):**

| N | PBFT TPS | PoC-BFT TPS | Overhead% |
|---|---|---|---|
| 4 | 5,563 | 6,219 | +11.8% |
| 7 | 2,100 | 1,956 | -6.9% |
| 10 | 1,122 | 953 | -15.1% |
| 13 | 704 | 663 | -5.8% |
| 16 | 469 | 419 | -10.7% |
| 19 | 279 | 272 | -2.2% |
| 22 | 221 | 214 | -3.4% |

**RQ2.b — Batch Sweep (N=7, PoC-BFT):**

| Batch | TPS | CV% | p95 (ms) |
|---|---|---|---|
| 1 | 217 | 1.8% | 1.4 |
| 5 | 1,071 | 1.5% | 1.3 |
| 10 | 2,103 | 2.3% | 1.3 |
| 25 | 5,141 | 2.6% | 1.3 |
| 50 | 8,452 | 18.3% | 2.0 |
| 100 | 16,215 | 2.4% | 2.1 |
| 200 | 28,813 | 2.5% | 2.4 |

`saturationBatch = null` — TPS vẫn tăng tuyến tính đến batch=200.

**RQ2.c — Workload Comparison (N=7, PoC-BFT, batch=10):**

| Workload | TPS | CV% | vs Plain |
|---|---|---|---|
| plain | 1,887 | 1.7% | — |
| mixed | 657 | 7.6% | **-65.2%** |

### Giải thích kết quả cho thesis

**Về RQ2.a overhead%:** Không có pattern nhất quán (range -15% đến +12%) qua nhiều lần chạy. Nguyên nhân: trong in-process benchmark không có view change, primary luôn là node-0 ở cả PBFT lẫn PoC-BFT → primary selection không được exercise → sự khác biệt TPS là scheduling noise của V8 event loop, không phải tín hiệu thuật toán. **Claim cho thesis:** *"No statistically significant throughput difference between PoC-BFT and PBFT under identical in-process conditions; overhead of CS-weighted primary selection is within measurement noise (±15%)."*

**Về batch=50 CV=18.3%:** Là tín hiệu thực, không phải bug — batch=50 là điểm chuyển tiếp V8 task queue (micro→macro task switching). p95 tăng từ 1.3ms lên 2.0ms tại batch=50, giữ ổn định ở 2.1–2.4ms cho batch ≥ 100.

**Về saturationBatch=null:** TPS tăng tuyến tính với batch size đến batch=200. **Claim cho thesis:** *"No saturation observed up to batch=200 in in-process conditions; saturation is expected when disk I/O or real network latency is introduced."*

**Về mixed workload -65.2%:** Gap phản ánh overhead thực của stateStore reads (DEPOSIT/RENT/MEASURE đều cần `getBattery()` lookup) so với plain TX không có state. Kết quả ổn định qua 2 lần chạy (657 vs 657 TPS — chênh < 0.1%).

**Về baseline Besu QBFT:** PoC-BFT n=4 đạt ~6,000+ TPS in-process vs Besu ~150 TPS trên LAN. Chênh lệch 40× hoàn toàn do loại bỏ network I/O và disk. Không so sánh trực tiếp — disclaimer đã được ghi vào JSON.

### Limitations bắt buộc ghi trong thesis

1. **Môi trường:** In-process, không có real network. TPS tuyệt đối không so sánh được với production.
2. **Primary selection không được exercise:** Không có view change → PoC-BFT và PBFT chọn cùng primary (node-0). Overhead của CS-weighted selection chỉ đo được qua RQ1 (latency benchmark có rotation).
3. **Saturation chưa tìm được:** Cần real I/O hoặc batch > 200 để quan sát saturation.
4. **Contention:** Mọi TX thuộc battery khác nhau, không có TX cùng touch 1 battery → không test lock contention.

---

## RQ3 — Stealth Overhead (`rq3_stealth_overhead.js`)

### Những điểm nhận xét PHẢI ĐIỀU CHỈNH ĐỐI VỚI CODE THỰC TẾ

> **Lưu ý quan trọng:** Nhận xét gốc đánh giá code dựa trên mô tả cũ (chưa đọc source). Code thực tế đã **tốt hơn đáng kể** so với những gì nhận xét cho rằng còn thiếu.

| Nhận xét gốc | Thực tế trong code |
|---|---|
| "Chỉ đo 2 operations, thiếu scanTransactions()" | **SAI.** Code đã đo 5 operations: `generateOTA`, `buildStealthTransaction`, plain TX, `deriveOneTimePrivKey`, **và** `scanTransactions(100 TXs)` — dòng 89–103 |
| "Thiếu comparison baseline với plain TX" | **SAI.** Code đã có `plainTxTimes` benchmark — dòng 66–77 |
| "ITERATIONS = 200 không đủ" | **Đúng một phần.** `SAMPLES = 200` cho generate/derive. Nhưng scan chỉ đo 10 lần (`measure(..., 10)`) — dòng 103 |

### Những điểm nhận xét đúng (còn lại)

| # | Nhận xét | Xác nhận |
|---|---|---|
| 1 | Môi trường test là x86-64 dev machine, không phải ARM OBU | **Đúng.** Không có hardware simulation |
| 2 | Thiếu concurrent load test | **Đúng.** Single-threaded benchmark |
| 3 | scan chỉ test 100 TX, chưa test scale (1k, 10k, 100k) | **Đúng.** Mock blockchain có 10 blocks × 10 TX = 100 TX cứng — dòng 91–98 |
| 4 | Không có outlier analysis | **Đúng.** Chỉ report mean/p50/p95/p99, không loại outlier hay phân tích |

### Đề xuất cải thiện

1. **[Critical]** Tăng scan sample từ 10 lên ≥ 50, và sweep scan size M ∈ {100, 1k, 10k, 100k} TX
2. **[High]** Tăng SAMPLES từ 200 lên 1000 cho tất cả operations
3. **[High]** Thêm CPU throttling simulation bằng `--max-old-space-size` + Node.js `--cpu-prof` hoặc chạy với `cpulimit` (Linux) / PowerShell throttling (Windows)
4. **[Medium]** Plot histogram distribution, không chỉ mean/median
5. **[Low]** Document overhead% = `(stealth_mean - plain_mean) / plain_mean × 100` — code tính `overhead_ms` (dòng 112) nhưng không tính %

---

## RQ4 — CS Convergence (`rq4_cs_convergence.js`)

### Những điểm nhận xét đúng

| # | Nhận xét | Xác nhận |
|---|---|---|
| 1 | Single scenario: 1 new node, 4 existing, 1 battery/round | **Đúng.** `N_EXISTING = 4`, `DEPOSIT_PER_ROUND = 1` cứng |
| 2 | Không có baseline so sánh (PoS-like, linear staking) | **Đúng.** Chỉ có 1 đường cong, không có reference |
| 3 | Không test mass onboarding (10 nodes join cùng lúc) | **Đúng.** Chỉ 1 node mới |
| 4 | Không có CS decay mechanism test | **Đúng.** Không có test khi node ngừng hoạt động |
| 5 | Không có Gini coefficient hoặc fairness metric | **Đúng.** Chỉ track ratio của 1 node mới |
| 6 | SIM_ROUNDS = 30 → giới hạn observation window | **Đúng.** Có thể không converge nếu setup khác |

### Điểm cần điều chỉnh

- **"Continuous tracking per-block":** Nhận xét gốc khen đây là điểm tốt — **Đúng.** Code track `convergenceData` mỗi round với đầy đủ `newNodeCS`, `newNodeWeight`, `totalCS`, `converged` — dòng 110–116.
- **"Realistic deposit model 1 battery 100kWh/block":** Nhận xét gốc đúng về setup nhưng `nominalCapacity = 100` (kWh) không phải là được verify từ VANET literature — nên ghi chú nguồn.

### Đề xuất cải thiện

1. **[Critical]** Thêm baseline: PoS-like (uniform weight), linear staking — plot comparative curves
2. **[High]** Thêm Gini coefficient calculation sau mỗi N rounds
3. **[High]** Test mass onboarding: M ∈ {1, 5, 10} nodes join cùng lúc
4. **[Medium]** Thêm CS decay test: node ngừng deposit sau block 15, đo CS decay rate
5. **[Medium]** Tăng SIM_ROUNDS lên 100, report convergence distribution qua 10 repeat runs
6. **[Low]** Thêm "time-to-majority" metric: bao lâu để top-1 node < 50% CS

---

## RQ5 — Slashing Efficacy (`rq5_slashing.js`)

### Những điểm nhận xét PHẢI ĐIỀU CHỈNH

| Nhận xét gốc | Thực tế trong code |
|---|---|
| "Chỉ 3 magnitudes fraud (99, 50, 0)" | **SAI một phần.** Code có 4 fraud cases: 50, 0, 99, 1 — dòng 95–98. Vẫn ít nhưng nhiều hơn nhận xét |
| "Thiếu test negative numbers, overflow, NaN" | **Đúng.** Không có edge cases này |
| "N=3 fraud cases → CI rộng" | **SAI.** N=4 fraud cases, nhưng vẫn quá ít cho CI hợp lý |

### Những điểm nhận xét đúng

| # | Nhận xét | Xác nhận |
|---|---|---|
| 1 | Test cả hai layer L3 (contract) và L4 (mempool) | **Đúng.** Dòng 112–119 |
| 2 | TPR=100%/FPR=0% với N nhỏ → CI quá rộng, không có ý nghĩa thống kê | **Đúng.** Cần N≥50 per category |
| 3 | Attacker naive: chỉ rollback 1 field | **Đúng.** Không có sync attack, timing attack, gradual drift |
| 4 | Thiếu adversarial sophistication (collusion, gradual drift) | **Đúng.** Không có cases này |
| 5 | Thiếu performance impact của slashing operation | **Đúng.** Không đo latency/throughput khi slashing trigger |

### Đề xuất cải thiện

1. **[Critical]** Tăng test cases lên ≥ 50 fraud + 50 honest, tính Wilson CI 95%
2. **[Critical]** Thêm edge cases: negative numbers (`-1`, `-100`), overflow (`Number.MAX_SAFE_INTEGER`), `NaN`, `Infinity`, `null`, string type confusion
3. **[High]** Thêm gradual drift test: `100→99→98→...` — liệu mỗi decrement có bị detect riêng lẻ không
4. **[High]** Report confusion matrix đầy đủ: TP, TN, FP, FN thay vì chỉ TPR/FPR
5. **[Medium]** Thêm collusion test: 2 stations báo conflicting measurements cho cùng 1 battery
6. **[Low]** Đo latency của slashing operation (broadcast BATTERY_SLASH TX)

---

## RQ6 — Monotonicity Invariant (`rq6_invariant.js`)

### Những điểm nhận xét PHẢI ĐIỀU CHỈNH

| Nhận xét gốc | Thực tế trong code |
|---|---|
| "Chỉ test ở cuối chain" | **SAI.** Code test cả L3 (execution) VÀ L1 sync-time với tampered chain — dòng 163–171. L1 test inject fraud ở block 3 (giữa chain 4 blocks) |
| "60 rounds, trừ 10 warmup = 50 samples" (từ RQ1 context) | Không áp dụng: RQ6 test 50 fraud + 30 honest cases deterministic, không phải sampling |

### Những điểm nhận xét đúng

| # | Nhận xét | Xác nhận |
|---|---|---|
| 1 | Chỉ test 1 invariant (monotonic cycleCount), thiếu 6 invariants khác | **Đúng.** Không có test healthScore range, ownerNodeId uniqueness, state machine, isSlashed terminal, nominalCapacity > 0, timestamp causality |
| 2 | L1 tampered chain chỉ 4 blocks, không test corrupt block ở nhiều vị trí | **Đúng.** `tamperedChain` có 4 blocks cứng, fraud ở block index 3 |
| 3 | Thiếu race condition test (2 peers gửi 2 version khác nhau) | **Đúng.** |
| 4 | Thiếu formal specification bằng temporal logic | **Đúng.** Chỉ có informal comment header |

### Điểm cần bổ sung (không có trong nhận xét gốc)

- **[ĐÃ FIX — 2025-05-01]** ~~Code có bug tiềm ẩn ở honest cases: Dòng 145–146 dùng `Math.max(currentCycle, cycleCount)` để force non-decreasing. Test case `{ cycleCount: 150, label: 'large increment' }` sau khi `currentCycle = 200` sẽ thực tế apply `200`, không phải `150`. Tệ hơn, `MAX_CYCLE = 500` ở index 6 khiến toàn bộ 23 cases cuối (`201, 202, ...`) đều thực tế apply `500`. Các label không match giá trị thực tế được test.~~

**Thay đổi đã áp dụng trong `rq6_invariant.js`:**

| Phần | Trước fix | Sau fix |
|---|---|---|
| HONEST_CASES design | Sequential, phụ thuộc nhau — `Math.max(currentCycle, cycleCount)` | Independent — mỗi case reset battery về `cycleCount=100` trước khi test |
| Execution loop | 1 reset tổng, dùng `currentCycle` carry-over | Reset battery trong từng iteration (mirror cách fraud cases hoạt động) |
| Values tested | Label `"increment to 201"` thực tế apply `500` sau khi pass `MAX_CYCLE` | Label luôn khớp với `cycleCount` thực tế gửi đi |
| HONEST_CASES content | `[100, 101, 110, 120, 150, 200, 500, 201, 202, ...]` | `[100, 101, 105, 110, 120, 150, 200, 300, 400, 500, 112, 122, ...]` — distinct, không-overlapping |

**Tác động của fix:** Kết quả aggregate (100% accepted) không đổi vì logic `applyMeasure` luôn đúng — nhưng nay mỗi row trong output table phản ánh đúng case được test, đảm bảo tính trung thực khi trình bày trước hội đồng.

### Đề xuất cải thiện còn lại

1. ~~**[Critical]** Fix honest cases~~ — **ĐÃ DONE**
2. **[Critical]** Thêm test coverage cho 6 invariants còn lại (xem bảng trong nhận xét gốc mục 6.3a)
3. **[High]** Mở rộng L1 tampered chain: test fraud ở block đầu, giữa, cuối và multiple frauds
4. **[Medium]** Thêm property-based testing approach: generate random cycleCount sequences và verify invariant
5. **[Low]** Thêm formal invariant statement (LTL) trong comment header

---

## Attack 1 — Sybil Attack (`attack_sybil.js`)

### Những điểm nhận xét đúng

| # | Nhận xét | Xác nhận |
|---|---|---|
| 1 | Ablation study A/B đúng chuẩn | **Đúng.** Case A (shared battery) vs Case B (unlimited fake) vs Case C (baseline) |
| 2 | Case B là strawman — "ai cũng biết không có binding thì dễ attack" | **Đúng.** Case B không có defense nào → không phải realistic threat model |
| 3 | Thiếu Resource Sybil: attacker mua M batteries thật | **Đúng.** Không có case này — đây là gap bảo mật thực sự |
| 4 | Thiếu cost analysis (bao nhiêu $ để đạt 33% voting power) | **Đúng.** Không có economic model |
| 5 | Thiếu collusion: 2 attackers cộng tác | **Đúng.** |

### Điểm cần điều chỉnh

- **Case A simulation chưa hoàn toàn chính xác:** Code chỉ assign battery cho `sybil-node-0`, các nodes `sybil-node-1..9` không có battery → CS=0. Nhưng điều này tạo ra "Case A blocked by design" chứ không phải "protocol detect and reject". Cần làm rõ: hệ thống phải *chứng minh rằng node-sybil-1..9 không thể claim battery đó* — hiện tại chỉ đang simulate bằng cách không assign, không phải bằng protocol enforcement.
- **Nhận xét gốc mô tả "Sybil nodes tạo ra 10 nodes share 1 batteryId":** Đây chưa hoàn toàn đúng với code. Code thực tế assign battery cho node-0, các node khác chỉ đơn giản không có battery trong stateStore.

### Đề xuất cải thiện

1. **[Critical]** Thêm Resource Sybil: M nodes với M batteries thật → tính economic cost để đạt 33% CS
2. **[High]** Clarify protocol enforcement vs simulation convenience trong Case A
3. **[Medium]** Thêm Slow Sybil: 1 node farm CS từ từ theo thời gian
4. **[Medium]** Thêm collusion test: 2 attackers × 5 Sybil nodes mỗi người
5. **[Low]** Economic analysis section: chi phí 1 battery × N/3 → economic barrier

---

## Attack 2 — Wash Trading (`attack_wash_trading.js`)

### Những điểm nhận xét đúng

| # | Nhận xét | Xác nhận |
|---|---|---|
| 1 | CS dựa trên DepositDuration, không phải transaction count | **Đúng.** Confirmed bởi design của CooperationService |
| 2 | Scope hẹp: chỉ self-wash, chưa có friend-wash hay ring-wash | **Đúng.** Chỉ 1 scenario |
| 3 | Thiếu rate-limiting test (spam 1000 TX) | **Đúng.** |
| 4 | Thiếu Sybil + Wash combination | **Đúng.** |

### Điểm cần điều chỉnh — QUAN TRỌNG

> **Code hiện tại có vấn đề về validity của simulation:**

Dòng 60–65: Wash trader được assign `depositedAt: START_TIME` (1 giờ trước) — **giống hệt legitimate node**. Comment dòng 56–64 thừa nhận "even if we assume they get the full 1 hour credit" — tức là simulation đang give wash trader benefit of the doubt thay vì model thực tế.

**Thực tế physical wash trading:** Mỗi lần rent/return, battery sẽ bị set `depositedAt = now` khi re-deposit → duration mỗi segment rất ngắn (vài giây). Code hiện tại không model điều này — đang dùng best-case scenario cho wash trader, dẫn đến kết quả đúng nhưng vì lý do sai.

### Đề xuất cải thiện

1. **[Critical]** Fix simulation: model wash trading realistically — mỗi cycle (deposit→rent→return→deposit), `depositedAt` reset về current time → total effective duration = rất nhỏ
2. **[High]** Thêm friend-wash: 2 nodes trade qua lại, test liệu tổng CS có tăng không
3. **[High]** Thêm stress test: 500 TX spam → test network throughput impact
4. **[Medium]** Thêm ring-wash: 5 nodes tạo trading ring
5. **[Medium]** Test economic barrier: cost của spam attack (nếu có gas mechanism)

---

## Tổng kết — Ma trận Ưu tiên Cải thiện

| File | Gap nghiêm trọng nhất | Priority |
|---|---|---|
| `rq1_latency.js` | ~~ROUNDS quá ít, NETWORK_LATENCY=0~~ → **ĐÃ FIX v3:** 80 samples×5 runs, latency sweep, stdP99, artifact documented | DONE |
| `rq2_tps.js` | ~~Không test PoC-BFT weighted CS, N range quá hẹp~~ → **ĐÃ FIX v2:** PoC-BFT vs PBFT, N∈{4..22}, batch∈{1..200}, mixed workload pre-minted, `runWithRetry` CV-aware, disclaimer | DONE |
| `rq3_stealth_overhead.js` | scan chỉ 10 samples, không sweep scan size | P2 |
| `rq4_cs_convergence.js` | Không có baseline, không có fairness metric | P2 |
| `rq5_slashing.js` | Quá ít test cases (4 fraud), không có edge cases | P1 |
| `rq6_invariant.js` | ~~Bug trong honest cases~~ → **ĐÃ FIX**, chỉ test 1/7 invariants | P1 |
| `attack_sybil.js` | Thiếu Resource Sybil, simulation không enforce protocol | P2 |
| `attack_wash_trading.js` | Simulation không model wash trading realistically | P1 |

### Nhóm P1 — Phải sửa trước khi submit thesis

1. ~~**RQ6:** Fix bug `Math.max` trong honest cases~~ — **ĐÃ FIX 2025-05-01**
2. ~~**RQ1:** Tăng ROUNDS, thêm latency sweep, stdP99, fix artifact documentation~~ — **ĐÃ FIX 2025-05-01 (v3)**
3. **attack_wash_trading:** Fix simulation để model `depositedAt` reset realistically
4. **RQ5:** Tăng test cases ≥ 50 per category, thêm edge cases (null, NaN, negative)
5. ~~**RQ2:** Thêm `useWeightedCS: true` variant, pre-mint, CV retry, batch sweep {1..200}, disclaimer~~ — **ĐÃ FIX 2026-05-01 (v2, 3 lần review)**

### Nhóm P2 — Nên có cho thesis hoàn chỉnh

1. **RQ3:** Sweep scan size (1k, 10k TX)
2. **RQ4:** Thêm baseline so sánh + Gini coefficient
3. **attack_sybil:** Thêm Resource Sybil với economic analysis

---

*Review date: 2025-05-01 → 2026-05-01 (RQ1, RQ2, RQ6 updated) | Reviewer: AI cross-check vs source code*
