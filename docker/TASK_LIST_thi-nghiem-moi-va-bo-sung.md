# Task list — 2 thí nghiệm mới (ưu tiên) + thí nghiệm cũ cần chạy lại lấy CI (bổ sung sau)

Yêu cầu gốc: *"cần chạy mới 2 thí nghiệm và chạy lại một số thí nghiệm cũ để lấy giá trị tin cậy. Ưu tiên thí nghiệm mới để hoàn thiện bài trước, nếu kịp thì bổ sung số liệu thống kê sau."*

Nguồn: [Cac-thi-nghiem-can-chay-moi-va-bo-sung.md](Cac-thi-nghiem-can-chay-moi-va-bo-sung.md) (gọi tắt **[Moi-doc]**)

Format mỗi mục: **Task đo → Hiện trạng (đã có gì / thiếu gì) → Cần làm → Dẫn chứng (mục/dòng trong file Word)**.

---

## NHÓM A — 2 thí nghiệm mới (ƯU TIÊN, làm trước)

Cả 2 đều là thí nghiệm Docker multi-node — dùng hạ tầng `docker/` sẵn có (`docker-compose.yml`, `scripts/configure-network.sh`, `scripts/start-node.sh`). Đây chính là 2 mục đã có trong task list trước ([TASK_LIST_docker-remeasure.md](TASK_LIST_docker-remeasure.md) mục 6 và mục 7), nay được **file Word mới nêu chi tiết hơn** — task list này thay thế 2 mục đó bằng bản chi tiết.

### A1. C4-extended — Digest agreement dưới network loss thật

**Hiện trạng:** Chưa từng đo qua Docker (xác nhận lại: không route/script nào trong `docker/` gọi `/health/database/info` để so sánh `appHash` giữa node). C4 hiện tại chỉ được test bằng scenario runner tổng hợp (in-process, không phải container thật).

**Cần làm (theo yêu cầu chi tiết mới, chặt hơn bản cũ):**
1. Script so sánh `appHash` giữa 4 node qua `GET /health/database/info`
2. Chạy riêng biệt 3 mức loss: `NET_LOSS_PCT` = 1%, 2%, 3% (**tách biến loss khỏi delay** — nghĩa là giữ delay cố định, chỉ đổi loss giữa 3 lần chạy, không trộn chung với việc đổi profile delay ở mục network profile)
3. Mỗi mức loss chạy tải liên tục **≥30 phút** (không phải bơm 1 đợt TX rồi dừng như `run-tn3.ps1` hiện tại) — đếm mismatch tự nhiên qua log `REJECT`/view-change (`pbftService.js:205-306`)
4. Nếu 0 mismatch tự nhiên (nhiều khả năng đúng) → chủ động patch 1 node để tạo lệch state có chủ đích (giống kịch bản mutation M-C4 nhưng chạy live) — **đây là điểm cần confirm riêng vì thay đổi logic hệ thống**, không phải chỉ đo đạc
5. Đo detection latency: từ lúc backup nhận block lệch tới lúc log REJECT xuất hiện
6. Lặp **≥5 lần** mỗi kịch bản injected fault để có mean ± std detection latency

**Số liệu kỳ vọng:** DDR/FPR trên mạng thật (đối chiếu DDR=1.0 của scenario runner) + bảng detection latency (mean ± std, ms) theo mức loss.

**Dẫn chứng:**
- [Moi-doc] mục "A.1", trích nguyên văn vấn đề: *"all 19 deterministic scenarios (13 divergence, 6 clean) are correctly classified, yielding DDR = 1.0 and FPR = 0.0"* — nhưng *"computed by a scenario runner that drives the real execution engine"*, không phải mạng thật (paper dòng 296, 298)
- Keyword: `NET_LOSS_PCT`, `appHash`, `GET /health/database/info`, `pbftService.js:205-306`, mutation M-C4, DDR/FPR

### A2. RQ6 — Fault tolerance thực nghiệm động (kill node + kiểm tra C2 dưới view-change)

**Hiện trạng:** Chưa đo. Fault tolerance hiện tại chỉ có mutation testing tĩnh (Bảng III, source-level, không chạy runtime).

**Cần làm (chi tiết mới):**
1. Baseline: chạy N=4, đo TPS ổn định trong 5 phút
2. Ở phút thứ 2, `docker kill` 1 container (f=1), tiếp tục tải
3. Đo (a) thời gian từ container chết tới khi quorum 3/4 tiếp tục commit (dựa vào timestamp block cuối trước/sau); (b) TPS trong giai đoạn suy giảm so với baseline
4. Đếm `VIEW-CHANGE` log (`pbftService.js:69,81`, `GET /pbft/status`), phân loại nguyên nhân (timeout tự nhiên vs do kill)
5. **Điểm mới quan trọng so với bản cũ**: mỗi lần view-change, kiểm tra log tại call site `finalizeBlock` — xác nhận **không có 2 lệnh commit cho cùng 1 block height** (đây là kiểm chứng C2 — single-point state transition — dưới điều kiện động, khác hẳn check tĩnh ở Bảng III)
6. Lặp kịch bản kill **≥5 lần** (đổi node bị kill mỗi lần, hoặc cùng node nhưng thời điểm ngẫu nhiên) để có mean ± std recovery time và TPS degradation

**Số liệu kỳ vọng:** Bảng recovery time (mean ± std), TPS trước/sau (mean ± std), và phát biểu "0 double-commit trong N lần view-change" làm bằng chứng runtime cho C2.

**Dẫn chứng:**
- [Moi-doc] mục "A.2": *"Bảng III (mutant detection) chỉ test tĩnh (source-level mutation). Chưa có bằng chứng runtime khi 1 node chết giữa lúc chạy, và đặc biệt: liệu C2 (single-point state transition) có bị vi phạm trong lúc view-change (nguy cơ double-commit khi đổi primary)"*
- Keyword: `docker kill`, `finalizeBlock`, `VIEW-CHANGE`, C2 single-point state transition, Bảng III

---

## NHÓM B — Thí nghiệm cũ chạy lại để có std/CI (BỔ SUNG SAU, chỉ làm nếu kịp)

**Khác biệt quan trọng với Nhóm A:** đây **không phải thí nghiệm Docker multi-node** — cả 5 mục đều là benchmark in-process trên máy đơn (paper mô tả "pool 10×3,000 = 30,000 per-block samples", "cold start", "audit script" — không nhắc container/network). Đã kiểm tra: **không có script tương ứng trong `docker/`** (không có `tn6_scaling_full`/`tn6_scaling_smt`, không có audit-script cho "46 modules", không có digest-cost/dispatch benchmark riêng). Script gốc tạo ra các số liệu này (nếu còn) nằm ngoài `docker/` — **chưa xác định vị trí**, cần tìm trong `src/` gốc khi bắt đầu nhóm này (việc đó sẽ cần đọc >5 file, phải hỏi confirm theo CLAUDE.md trước khi quét).

### B1. Bảng IV (RQ4) — Digest cost: pool 10 run thành 1 phân phối, mất thông tin std giữa các run

**Hiện trạng:** Mean 0.483ms, p50 0.461, p95 0.592, p99 0.726, max 25.5ms — nhưng 10 lần chạy bị **pool chung** thành 1 tập 30.000 mẫu rồi mới tính percentile, nên không biết mean/p99 dao động ra sao *giữa* 10 lần chạy.

**Cần làm:** Giữ 10 run riêng biệt (không pool), tính mean/median/p99 **cho từng run**, báo cáo mean ± std giữa 10 run (vd. "mean digest cost = 0.483 ± 0.02 ms across 10 runs"). Có thể giữ bản pool để vẽ histogram tổng, nhưng số chính trong Bảng IV cần thêm cột std.

**Dẫn chứng:** [Moi-doc] mục "B", hàng "Bảng IV (dòng 310-325), RQ4" — trích: *"pool 10×3,000 = 30,000 per-block samples" (dòng 306) — 10 lần chạy bị gộp chung thành 1 phân phối*

### B2. Hình 1 (tn6_scaling_full) & Hình 2 (tn6_scaling_smt) — không rõ số lần lặp mỗi điểm trên đường cong

**Hiện trạng:** p50/p99 tại mỗi mốc state size (100 → 100.000 records), nhiều khả năng mỗi điểm chỉ đo 1 lần — không có error bar, không nêu số run (paper dòng 308 không đề cập).

**Cần làm:** Với mỗi mốc state size, chạy lại **≥10 lần độc lập** (mỗi lần restart process để tránh JIT warm-up cộng dồn sai lệch), lấy mean ± std hoặc vẽ error bar (shaded region) trên đồ thị log-log. Áp dụng cho cả baseline (full-state digest) và SMT.

**Dẫn chứng:** [Moi-doc] mục "B", hàng "Hình 1... và Hình 2..." (dòng 328-333, 336-341)

### B3. "400x speedup at 100,000 records" — chưa có khoảng tin cậy

**Hiện trạng:** 1 con số điểm (baseline p99 / SMT p99), chưa tính sai số truyền (error propagation) vì cả 2 số liệu gốc đều chưa có std.

**Cần làm:** Sau khi có ≥10 lần lặp cho cả baseline và SMT tại 100.000 records (B2), tính speedup ratio kèm CI (vd. bootstrap trên các cặp run) → báo cáo "400x (95% CI: […, …])" thay vì số điểm đơn. **Phụ thuộc B2 — không làm được trước B2.**

**Dẫn chứng:** [Moi-doc] mục "B", hàng *"400x speedup at 100,000 records"* (dòng 54, 308, abstract dòng 36)

### B4. RQ2 — "audit 46 modules... in under 30ms wall-clock" — 1 lần đo duy nhất

**Hiện trạng:** 1 con số duy nhất, không mean/std.

**Cần làm:** Chạy lại audit script **≥20 lần liên tiếp** (cold start mỗi lần), báo cáo mean ± std hoặc ít nhất min–max. Lưu ý: đây là tuyên bố "under 30ms" mang tính worst-case/toàn bộ các lần, nên **max** trong nhiều lần chạy quan trọng hơn mean.

**Dẫn chứng:** [Moi-doc] mục "B", hàng "RQ2 (dòng 298)" — trích nguyên văn: *"The full audit evaluates 46 modules... in under 30 ms wall-clock"*

### B5. C3 dispatch overhead amortized — "under 0.001 ms per block" — chưa có std

**Hiện trạng:** 1 số trung bình amortized qua 200.000 invocations, không std.

**Cần làm:** Đo lại **cùng lúc** với thí nghiệm digest cost ở B1 (giữ log riêng phần dispatch), lấy mean ± std qua ≥10 run độc lập giống Bảng IV. **Có thể gộp thực hiện chung với B1**, không cần chạy tách.

**Dẫn chứng:** [Moi-doc] mục "B", hàng cuối — trích: *"amortised over 200,000 invocations it contributes under 0.001 ms per block"* (dòng 306, C3 dispatch overhead)

---

## Quan hệ với task list trước

Task list này **thay thế** mục 6 (C4) và mục 7 (Fault tolerance) trong [TASK_LIST_docker-remeasure.md](TASK_LIST_docker-remeasure.md) bằng bản chi tiết hơn (A1, A2). Các mục còn lại của file cũ (TPS, TX latency, network profile, digest overhead RQ4-extended trên Docker, resource capping) **không đổi**, vẫn còn hiệu lực — chưa rõ có nằm trong đợt "chạy mới" lần này hay để sau, cần bạn xác nhận (xem câu hỏi cuối).

## Việc cần quyết định trước khi bắt đầu implement

1. **A1 bước 4**: có đồng ý inject fault chủ động cho C4 nếu 0 mismatch tự nhiên (khả năng cao sẽ xảy ra)?
2. **Nhóm B**: script gốc (tn6_scaling, audit 46-modules, digest-cost benchmark) nằm ở đâu — cần tìm trong `src/` khi bắt đầu, việc quét sẽ đọc >5 file nên cần confirm riêng lúc đó (theo CLAUDE.md).
3. **Phạm vi đợt này**: chỉ làm A1 + A2 trước, hay có gộp thêm các mục còn lại từ [TASK_LIST_docker-remeasure.md](TASK_LIST_docker-remeasure.md) (TPS, TX latency, network profile, RQ4-overhead, resource capping) vào cùng đợt chạy Docker này?
