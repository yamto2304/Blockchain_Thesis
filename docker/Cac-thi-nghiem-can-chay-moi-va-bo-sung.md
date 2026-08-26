# Các thí nghiệm cần chạy mới và bổ sung

## A. Các thí nghiệm cần chạy mới

### 1. C4-extended — Digest agreement dưới điều kiện mạng thật (RQ2, dòng 298)

**Vấn đề cụ thể:** *"all 19 deterministic scenarios (13 divergence, 6 clean) are correctly classified, yielding DDR = 1.0 and FPR = 0.0"* — nhưng đây là scenario runner tổng hợp (dòng 296: *"computed by a scenario runner that drives the real execution engine"*), không phải divergence xảy ra tự nhiên trên mạng thật với loss/jitter.

**Thí nghiệm:**
- Chạy 4 container dưới `NET_LOSS_PCT` 1%, 2%, 3% (tách biến loss riêng khỏi delay).
- Với mỗi mức loss, chạy tải trong **≥30 phút**, đếm số lần backup log `REJECT`/view-change do appHash mismatch tự nhiên (log trong `pbftService.js:205-306`).
- Nếu 0 mismatch tự nhiên xảy ra (nhiều khả năng vì consensus vốn được thiết kế để không có execution non-determinism) → chủ động patch 1 node (giống kịch bản mutation M-C4 nhưng chạy live) để tạo lệch state có chủ đích, đo qua `GET /health/database/info` xem 4 node có phát hiện đúng không.
- Đo thêm "detection latency": từ lúc backup nhận block chứa appHash lệch tới lúc log `REJECT` xuất hiện — lấy timestamp chênh lệch.
- Lặp lại **≥5 lần** cho mỗi kịch bản injected fault để có mean ± std của detection latency (đây là chỉ số hoàn toàn mới, bài hiện tại chỉ báo cáo DDR/FPR nhị phân, chưa có thời gian phát hiện).

**Số liệu kỳ vọng:** DDR/FPR trên mạng thật (đối chiếu với DDR=1.0 trong scenario runner) + bảng detection latency (mean ± std, ms) theo mức loss.

### 2. RQ6 mới / Threats to Validity — Fault tolerance thực nghiệm động

**Vấn đề cụ thể:** Bảng III (mutant detection) chỉ test tĩnh (source-level mutation). Chưa có bằng chứng runtime khi 1 node chết giữa lúc chạy, và đặc biệt: liệu C2 (single-point state transition) có bị vi phạm trong lúc view-change (nguy cơ double-commit khi đổi primary) — đây là edge case chưa test.

**Thí nghiệm:**
- Baseline: chạy N=4, đo TPS ổn định trong 5 phút.
- Ở phút thứ 2, `docker kill` 1 container (f=1), tiếp tục tải.
- Đo: (a) thời gian từ lúc container chết tới khi quorum 3/4 tiếp tục commit block (dựa vào timestamp block cuối trước/sau); (b) TPS trong giai đoạn suy giảm so với baseline.
- Đếm số `VIEW-CHANGE` log (`pbftService.js:69,81`, endpoint `GET /pbft/status`), phân loại nguyên nhân (timeout tự nhiên vs do kill).
- Trong mỗi lần view-change, kiểm tra log `finalizeBlock` call site — xác nhận không có 2 lệnh commit cho cùng 1 block height (đúng nghĩa C2 dưới điều kiện động, khác với check tĩnh ở Bảng III).
- Lặp lại kịch bản kill **≥5 lần** (kill node khác nhau mỗi lần, hoặc cùng 1 node nhưng thời điểm ngẫu nhiên) để có mean ± std recovery time và TPS degradation.

**Số liệu kỳ vọng:** Bảng recovery time (mean ± std), TPS trước/sau (mean ± std), và số liệu "0 double-commit trong N lần view-change" như bằng chứng runtime cho C2.

## B. Thí nghiệm cần chạy lại nhiều lần để có standard deviation/CI

| Vị trí trong bài | Số liệu hiện tại | Vấn đề thống kê | Cần chạy lại thế nào |
|---|---|---|---|
| Bảng IV (dòng 310-325), RQ4 | Mean 0.483ms, p50 0.461, p95 0.592, p99 0.726, max 25.5ms | Dòng 306: *"pool 10×3,000 = 30,000 per-block samples"* — 10 lần chạy bị gộp chung thành 1 phân phối, nên percentile là percentile của toàn bộ pool, không phải trung bình của 10 lần chạy riêng. Không biết mean/p99 dao động bao nhiêu giữa các lần chạy | Giữ 10 run riêng biệt (không pool), tính mean/median/p99 cho từng run, rồi báo cáo mean ± std giữa 10 run (ví dụ "mean digest cost = 0.483 ± 0.02 ms across 10 runs"). Việc pool có thể giữ để vẽ histogram tổng, nhưng số báo cáo chính trong Bảng IV nên có cột std. |
| Hình 1 (tn6_scaling_full, dòng 328-333) và Hình 2 (tn6_scaling_smt, dòng 336-341) | p50/p99 tại mỗi mốc state size (100→100,000 records) | Không có mô tả số lần lặp — nhiều khả năng mỗi điểm trên đường cong chỉ đo 1 lần (không thấy error bar hay số run nào được nêu ở dòng 308) | Với mỗi mốc state size trong sweep, chạy lại ≥10 lần độc lập (mỗi lần restart process để tránh JIT warm-up cộng dồn sai lệch), lấy mean ± std hoặc vẽ error bar (shaded region) trên đồ thị log-log. Áp dụng cho cả baseline (full-state digest) và SMT. |
| "400x speedup at 100,000 records" (dòng 54, 308, abstract dòng 36) | 1 con số điểm, không có khoảng tin cậy | Speedup = tỷ số 2 số liệu chưa có std (baseline p99 / SMT p99) → sai số truyền (error propagation) chưa được tính | Sau khi có ≥10 lần lặp cho cả baseline và SMT tại 100,000 records (theo mục trên), tính speedup ratio kèm CI (ví dụ dùng bootstrap trên các cặp run) → báo cáo "400x (95% CI: […, …])" thay vì số điểm đơn. |
| RQ2 (dòng 298) — *"The full audit evaluates 46 modules... in under 30 ms wall-clock"* | 1 con số duy nhất | 1 lần đo — cần lấy trung bình và độ lệch chuẩn | Chạy lại audit script ≥20 lần liên tiếp (cold start mỗi lần), báo cáo mean ± std hoặc ít nhất min–max, vì đây là con số dùng để khẳng định "audits all four invariants in under 30 ms" — tuyên bố về worst-case/tất cả các lần, nên cần biết max trong nhiều lần chạy, không chỉ 1 lần. |
| "amortised over 200,000 invocations it contributes under 0.001 ms per block" (dòng 306, C3 dispatch overhead) | 1 số trung bình amortized | Không có std | Đo lại cùng lúc với thí nghiệm digest cost (giữ log riêng phần dispatch), lấy mean ± std qua ≥10 run độc lập giống Bảng IV. |
