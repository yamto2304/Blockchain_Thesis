# v2.5 — RQ5 Benchmark Redesign

**Mục tiêu:** Tái thiết kế RQ5 (CS Weight Convergence) để đảm bảo tính khoa học, phản ánh đúng hành vi thực của `CooperationService`, và hỗ trợ novelty claim trong luận văn.

**Phiên bản trước:** v2.4 (6-layer refactor — hoàn thành)  
**Ngày:** 2026-06-01  
**Trạng thái:** Đang thiết kế

---

## Bối cảnh — Vấn đề với RQ5 hiện tại

File: `test/benchmark/rq5_cs_convergence.js`  
Kết quả hiện tại: `test/benchmark/results/rq5_cs_convergence.json`

Ba vấn đề cần giải quyết:

**1. Convergence tại Block 1 là trivial.**  
New node có `initialHealthScore: 95` — cao hơn toàn bộ incumbents (60, 55, 50). Trong mạng 4 node, weight của new node gần như bằng 1/N = 25% ngay từ đầu. Kết quả không chứng minh được gì về khả năng hội tụ của CooperationService.

**2. Weight giảm dần (37.4% → 31.9%) — ngược kỳ vọng.**  
New node nên duy trì hoặc tăng weight khi ΔT lớn hơn. Sự sụt giảm phản ánh incumbents tích lũy ΔT nhanh hơn, không được phân tích hay diễn giải trong kết quả.

**3. Thiếu scenario đa dạng.**  
Chỉ có một scenario duy nhất. Không có case new node yếu, mạng lớn hơn, hay incumbent offline.

---

## Scope v2.5

### Trong phạm vi (In scope)

- Tái thiết kế `rq5_cs_convergence.js` với 4 scenarios rõ ràng
- Cập nhật `plot_results.py` để visualize từng scenario
- Cập nhật JSON output schema của RQ5
- Export kết quả vào `results/rq5_cs_convergence.json` với cấu trúc multi-scenario
- Cập nhật `run_all_experiments.ps1` nếu cần

### Ngoài phạm vi (Out of scope)

- Thay đổi logic `CooperationService` (chỉ benchmark, không sửa src)
- RQ6, RQ7 (xem phần TODO bên dưới)
- Thay đổi bất kỳ RQ nào khác (RQ1–RQ4 đã ổn định)

---

## RQ5 — Thiết kế mới: 4 Scenarios

### Câu hỏi nghiên cứu

> **RQ5:** Một node mới gia nhập mạng PoC-BFT có đạt ngưỡng quorum weight (≥ 1/N) trong vòng N block đầu tiên không, dưới các điều kiện mạng khác nhau?

### Ngưỡng quorum động

Thay vì hardcode `QUORUM_THRESHOLD = 0.10`, dùng `1/N` theo số lượng node trong mạng:

| N | Ngưỡng quorum (1/N) |
|---|---|
| 4 | 25.0% |
| 7 | 14.3% |
| 10 | 10.0% |

### Scenario S1 — Baseline (4 node, healthy new node)

| Tham số | Giá trị |
|---|---|
| Số node | 4 (3 incumbents + 1 new) |
| New node `initialHealthScore` | 65 (trung bình — không quá mạnh) |
| Incumbents `initialHealthScore` | 60, 55, 50 |
| Head-start của incumbents | 30 blocks (30 giờ) |
| Số blocks theo dõi | 30 |
| Kỳ vọng | New node đạt ≥25% (1/4) trước block 30 |

**Mục đích:** Baseline. New node có sức mạnh tương đương incumbents về health, bắt đầu muộn hơn 30 giờ.

---

### Scenario S2 — Weak new node (4 node, low health score)

| Tham số | Giá trị |
|---|---|
| Số node | 4 (3 incumbents + 1 new) |
| New node `initialHealthScore` | **35** (battery yếu) |
| Incumbents `initialHealthScore` | 60, 55, 50 |
| Head-start của incumbents | 30 blocks |
| Số blocks theo dõi | 30 |
| Kỳ vọng | New node vẫn đạt ≥25% nhờ ΔT tích lũy, nhưng muộn hơn S1 |

**Mục đích:** Kiểm tra rằng CooperationService không penalize vĩnh viễn node có battery yếu — ΔT đủ lớn vẫn bù được.

---

### Scenario S3 — Network dilution (7 node, healthy new node)

| Tham số | Giá trị |
|---|---|
| Số node | 7 (6 incumbents + 1 new) |
| New node `initialHealthScore` | 65 |
| Incumbents `initialHealthScore` | 60, 58, 55, 52, 50, 48 |
| Head-start của incumbents | 30 blocks |
| Số blocks theo dõi | 30 |
| Kỳ vọng | New node đạt ≥14.3% (1/7) — khó hơn vì nhiều cạnh tranh hơn |

**Mục đích:** Kiểm tra network dilution effect. Trong mạng lớn hơn, ngưỡng tuyệt đối thấp hơn nhưng cạnh tranh cao hơn.

---

### Scenario S4 — Incumbent offline (4 node, 1 incumbent drops out)

| Tham số | Giá trị |
|---|---|
| Số node ban đầu | 4 (3 incumbents + 1 new) |
| Block 1–15 | 4 node hoạt động bình thường |
| Block 16–30 | 1 incumbent ngừng cập nhật ΔT (simulate offline) |
| Kỳ vọng | Weight của new node tăng đáng kể từ block 16 trở đi |

**Mục đích:** Kiểm tra dynamic rebalancing — khi 1 node giảm CS, các node còn lại (bao gồm new node) tăng weight tương đối.

---

## Cấu trúc JSON output mới

```json
{
  "rq": "RQ5",
  "version": "2.5",
  "timestamp": "<ISO>",
  "scenarios": {
    "S1_baseline": {
      "setup": { "N": 4, "newNodeHS": 65, "incumbentHS": [60, 55, 50], "headStartBlocks": 30 },
      "quorumThreshold": 0.25,
      "weightHistory": [...],
      "convergenceAtBlock": <number | null>,
      "converged": <boolean>,
      "finalWeightPct": <number>
    },
    "S2_weak_node": { ... },
    "S3_large_network": { ... },
    "S4_incumbent_offline": { ... }
  },
  "summary": {
    "S1_converged": true,
    "S2_converged": <boolean>,
    "S3_converged": <boolean>,
    "S4_weight_increase_at_block16": <boolean>
  }
}
```

---

## Task list

| ID | Loại | Mô tả | Priority |
|---|---|---|---|
| **T-01** | `REFACTOR` | Tái thiết kế `rq5_cs_convergence.js`: xóa scenario đơn, thêm hàm `runScenario(config)` tái sử dụng được, thêm S1–S4 | P0 |
| **T-02** | `FIX` | Đổi `QUORUM_THRESHOLD` từ hardcode `0.10` sang tính động `1/N` | P0 |
| **T-03** | `FIX` | Đổi `initialHealthScore` của S1 new node từ 95 về 65 để loại bỏ trivial convergence | P0 |
| **T-04** | `IMPLEMENT` | Thêm Scenario S2 (new node yếu, HS=35) | P1 |
| **T-05** | `IMPLEMENT` | Thêm Scenario S3 (N=7, 6 incumbents) | P1 |
| **T-06** | `IMPLEMENT` | Thêm Scenario S4 (1 incumbent offline từ block 16) | P1 |
| **T-07** | `UPDATE` | Cập nhật JSON output schema sang multi-scenario (xem mẫu trên) | P0 |
| **T-08** | `UPDATE` | Cập nhật `plot_rq5()` trong `plot_results.py`: vẽ 4 đường weight history theo màu, 1 subplot per scenario hoặc overlay | P1 |
| **T-09** | `UPDATE` | Cập nhật `save_summary_csv()` để xử lý schema RQ5 mới | P2 |
| **T-10** | `VERIFY` | Chạy `node test/benchmark/rq5_cs_convergence.js`, kiểm tra S1–S4 đều produce kết quả hợp lý, không có `convergenceAtBlock: 1` trivial | P0 |

### Definition of Done

| # | Điều kiện |
|---|---|
| 1 | S1: `convergenceAtBlock` > 1 (không trivial từ block 1) |
| 2 | S2: `converged = true` hoặc có phân tích rõ lý do không hội tụ |
| 3 | S3: `quorumThreshold = 1/7 ≈ 0.143`, weight lịch sử phản ánh dilution |
| 4 | S4: weight của new node tăng đáng kể tại block 16 so với block 15 |
| 5 | JSON output ghi đầy đủ 4 scenarios vào `results/rq5_cs_convergence.json` |
| 6 | `plot_results.py` render được chart RQ5 không lỗi |
| 7 | Không thay đổi bất kỳ file nào trong `src/` |

---

## Không thay đổi (Frozen)

Các RQ đã hoàn thành và không được sửa trong v2.5:

| RQ | File | Trạng thái |
|---|---|---|
| RQ1 | `rq1_consensus_latency.js` | Frozen ✅ |
| RQ2 | `rq2_throughput.js` | Frozen ✅ |
| RQ3 | `rq3_crypto_overhead.js` | Frozen ✅ |
| RQ4 | `rq4_cs_handoff.js` | Frozen ✅ |

---

## TODO — Các phiên bản sau

### RQ6 — Slashing Protocol (dự kiến v2.6)

**Vấn đề cần giải quyết:**

- Chỉ test 4 fraud + 4 honest — quá ít cho thống kê
- Thiếu boundary cases: `cycleCount = currentCycle` (equal), `cycleCount = currentCycle - 1` (off-by-one), `cycleCount > maxCycle` (overflow)
- Thiếu multi-battery isolation test (fraud trên battery A không ảnh hưởng battery B)
- Không có `results/rq6_slashing.json` export unconditional (chỉ có khi `BENCH_JSON_OUT` được set)

**Cải thiện dự kiến:**

```
- Mở rộng lên 20 fraud + 20 honest với distribution đa dạng hơn
- Thêm 3 boundary cases
- Thêm 1 multi-battery test (2 batteries, fraud trên B1 không reject B2)
- Export JSON vào results/ không phụ thuộc env var
```

**Kỳ vọng sau cải thiện:** TPR = 1.000, FPR = 0.000, boundary cases có kết quả documented

---

### RQ7 — Monotonic Invariant Completeness (dự kiến v2.6)

**Vấn đề cần giải quyết:**

- L1 sync validation dùng `fakeHistory` hardcoded 5 phần tử — không phản ánh thực tế
- `Math.random()` không seeded → kết quả không reproducible giữa các runs
- `fraudMissed` luôn = 0 do design của vòng lặp — không test false negative thực sự
- Thiếu edge case `cycleCount = 0` (battery mới hoàn toàn vs rollback về 0)
- Không có `results/rq7_monotonic_invariant.json` export unconditional

**Cải thiện dự kiến:**

```
- Thay fakeHistory bằng block history thực: build từ honest chain, rồi inject violation
- Thêm seeded RNG (linear congruential hoặc seed với fixed constant)
- Thêm edge case cycleCount = 0
- Thêm multi-battery isolation test
- Export JSON vào results/ không phụ thuộc env var
```

**Kỳ vọng sau cải thiện:** L1 violations detected từ real chain replay, reproducible qua nhiều runs

---

## Ghi chú kỹ thuật

- `CooperationService.computeNodeCS()` patch `Date.now()` tạm thời — cần khôi phục ngay sau mỗi block để tránh side effect giữa các scenarios
- Khi chạy S4, simulate offline bằng cách không cập nhật `depositTimestamp` của incumbent — ΔT của họ sẽ không tăng, CS không thay đổi
- Tất cả scenarios dùng chung 1 `BatteryStateStore` instance riêng biệt — không share state giữa S1–S4
