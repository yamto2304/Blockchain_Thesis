# Task list — Đối chiếu: Docker hiện tại vs. yêu cầu đo trong 2 tài liệu mới

Mục đích đo: **lấy số liệu cho bài báo**. Không mở rộng sang mục đích khác (không làm dashboard, không làm tool đo tổng quát).

Format mỗi mục: **Task đo → Docker hiện tại đã đo chưa/đo thế nào → Cần sửa gì nếu áp dụng tài liệu mới → Dẫn chứng (file, mục/chương, keyword để tự tra lại)**.

Nguồn: [Cach-do-TPS-trong-codebase-nay.md](Cach-do-TPS-trong-codebase-nay.md) (gọi tắt **[TPS-doc]**), [Metrics-can-thu-support-bai-bao-docker.md](Metrics-can-thu-support-bai-bao-docker.md) (gọi tắt **[Metrics-doc]**)

Cách xác nhận "Docker hiện tại đã đo chưa": đọc trực tiếp `docker/run-tn3.ps1`, `docker/scripts/run-experiment.sh`, `docker/scripts/aggregate-results.js`, `docker/docker-compose.yml`, `docker/results/aggregated.json` (kết quả 1 lần chạy thật đã có sẵn).

---

## 1. TPS (throughput) — chỉ đo TPS window + TPS end-to-end, **KHÔNG đo TPS saturation/trần lý thuyết**

**Docker hiện tại:** **Chưa đo.** `run-tn3.ps1` chỉ bơm TX rồi đợi cố định 30s, không tính TPS ở bước nào. Không có lệnh nào gọi `/metrics` để đọc `tps.estimatedTps`, không có công thức `N_committed / ΔT` trong bất kỳ script nào.

**Cần thêm mới:** script bơm N giao dịch (rate **cố định**, không tăng dần) qua `POST /wallet/transaction`, đo từ TX đầu submit tới TX cuối commit, tính `TPS = N_committed / ΔT`. Đồng thời scrape `GET /metrics` để lấy `tps.estimatedTps` (đo tức thời, window 10s) — đo **cả hai loại** vì đây là 2 con số khác nhau (nhận vào mempool vs. đóng block).

**Đã loại khỏi phạm vi (theo yêu cầu giảm tải):** TPS trần lý thuyết / saturation curve — tức là bơm với rate tăng dần (10→50→100→200 TX/s) tới khi mempool tồn đọng để tìm trần TPS thật. Chỉ đo TPS ở rate tải cố định, không dò trần.

**Dẫn chứng:**
- [TPS-doc] mục "1. Ba cách đo TPS" — 3 dòng: TPS window / TPS end-to-end / TPS trần lý thuyết (dòng 3 — saturation — đã loại)
- [TPS-doc] mục "2. Ba bẫy khi đo TPS" — bẫy #1 "Submitted ≠ Committed": phải đo cả TPS mempool và TPS đóng block, không chỉ 1 loại
- [TPS-doc] mục "5. Thiết kế thí nghiệm gợi ý", dòng "Baseline perf": *"Bơm 200 TX với rate tăng dần (10 → 50 → 100 → 200 TX/s)"* — đây là phần saturation curve đã loại
- Keyword để tra code: `estimatedTps`, `POST /wallet/transaction`, `TPS_WINDOW_MS`

---

## 2. TX latency (đã có, nhưng thiếu điều kiện đo đúng)

**Docker hiện tại:** **Đã đo.** `run-tn3.ps1` bắn TX, chờ 30s, grep log `[LATENCY]` ra file `logs/<profile>/nodeX_latency.log`, và `analyze-tn3.ps1` tính mean/p50/p95/p99. Có kết quả thật trong `docker/results/aggregated.json` (4 profile, 11 mẫu/profile, chạy **đúng 1 lần**).

**Cần sửa:** 3 điều kiện làm cho số liệu latency hiện tại **chưa đáng tin cậy**, phải sửa trước khi dùng lại cho paper:
1. Không kiểm tra `tc netem` có thật sự áp dụng hay không trước khi đo (có thể container restart làm mất cấu hình `tc qdisc`)
2. Không kiểm tra lệch đồng hồ giữa 4 container — nếu tính `latency = committedAt(node B) − submittedAt(node A)` mà 2 container lệch giờ vài ms, số latency dưới ngưỡng netem-delay sẽ sai/âm
3. Chỉ chạy 1 lần (11 mẫu), không đủ để tính CI — cần ≥5 lần lặp mỗi profile

**Dẫn chứng:**
- [Metrics-doc] mục "1. Bẫy cần tránh khi đo multi-node", bẫy #1 "Đồng bộ đồng hồ giữa các container" và bẫy #2 "Netem có thật sự áp dụng chưa"
- [Metrics-doc] bẫy #5 "Không lặp lại (single-run bias)" — nêu rõ dẫn chiếu "điểm yếu đã nêu ở Bảng IV (30.000 mẫu nhưng chỉ 1 run) trong bài trước"
- Keyword: `tc qdisc show dev eth0`, `date +%s%N`, `NET_DELAY_MS`

---

## 3. Network profile (dải delay mô phỏng VANET)

**Docker hiện tại:** **Đã có nhưng dải delay quá thấp.** `docker-compose.yml` gán delay cố định khác nhau cho từng node (node1=5ms, node2=10ms, node3=15ms, node4=20ms — theo quyết định của bạn, giữ nguyên vì mô phỏng xe ở vị trí khác nhau). `run-tn3.ps1` định nghĩa 4 profile: baseline(0) / vehicular-ideal(5-2-0) / vehicular-realistic(15-5-1) / vehicular-stressed(30-10-3).

**Cần thêm mới:** 2 profile mới ở mức cao hơn — 50-20-1ms và 150-50-3ms — để phủ dải VANET thực tế. Tài liệu chỉ rõ dải hiện tại (5–30ms) quá thấp so với comment gợi ý trong chính code (`global.js`) là 50–200ms cho VANET thật.

**Dẫn chứng:**
- [TPS-doc] mục "4. Vì sao delay đang = 0 và cách làm cho đo được" — dòng: *"Profile baseline trong run-tn3.ps1 đặt delay=0 và các profile kia mới 5–30ms — quá thấp so với VANET thực tế (comment trong global.js cũng gợi ý 50–200ms cho VANET thật, VIEW_TIMEOUT_MS=10000+)"*
- [Metrics-doc] mục "3. Thiết kế thí nghiệm cụ thể", dòng "RQ4-extended": *"mở rộng thêm profile 50-20-1 và 150-50-3 để phủ dải VANET thực tế theo comment trong global.js"*
- Keyword: `NET_DELAY_MS`, `VIEW_TIMEOUT_MS`, comment VANET trong `src/config/global.js`

---

## 4. Digest / architectural overhead trên container thật (RQ4-extended)

**Docker hiện tại:** **Chưa đo.** Con số 0.48ms/0.73ms (p99) hiện có trong paper (Bảng IV) được đo **in-process trên 1 máy dev**, không qua container, không cộng network delay thật. Docker hiện tại đo latency tổng (mục 2) nhưng không tách riêng phần "digest cost" khỏi phần network delay.

**Cần thêm mới:** đo digest cost thật bên trong container (dùng `process.hrtime`, tách riêng từ log `[LATENCY]` nếu tách được), rồi tính tỷ lệ `(digest cost + C3 dispatch overhead) ÷ tổng block latency` trên từng network profile (mục 3) — để trả lời câu hỏi liệu overhead kiến trúc có còn "nhỏ không đáng kể" khi network delay chiếm phần lớn latency thật, thay vì chỉ đúng trong điều kiện lý tưởng in-process.

**Dẫn chứng:**
- [Metrics-doc] mục "2.A — Nhóm hỗ trợ RQ4", dòng 1 "Digest cost thật trên container": *"Kiểm chứng con số 0.48ms/0.73ms (p99) ở Bảng IV có đứng vững khi chạy Docker"*
- [Metrics-doc] mục "2.A", dòng 3 "Tỷ lệ overhead kiến trúc / tổng latency": *"luận điểm 'architecture-attributable overhead is negligible' — hiện tại chỉ đúng trong điều kiện lý tưởng (in-process)"*
- Keyword: `process.hrtime`, `pbftNode.js:724`, Bảng IV trong paper

---

## 5. Resource capping (mô phỏng thiết bị VANET yếu)

**Docker hiện tại:** **Chưa có.** `docker-compose.yml` không có giới hạn `--cpus` hay `memory:` cho container nào.

**Cần thêm mới:** giới hạn tài nguyên container (`--cpus=0.5`, `memory=256m`) mô phỏng OBU/RSU, so sánh digest cost/overhead có/không giới hạn — đồng thời phải tách được "overhead do network delay" khỏi "overhead do CPU tranh chấp" bằng cách chạy 2 kịch bản riêng (không container khác cạnh tranh vs. bão hòa CPU).

**Dẫn chứng:**
- [TPS-doc] mục "4. Cách khắc phục", điểm 3: *"Giới hạn CPU/mem từng container (--cpus=0.5, memory=256m) để mô phỏng thiết bị xe (OBD/RSU) — lúc này CPU contention mới tạo ra latency thật"*
- [Metrics-doc] mục "1. Bẫy...", bẫy #4 "Resource contention ở tầng host, không phải container"
- [Metrics-doc] mục "2.A", dòng 4 "Overhead dưới resource capping"
- Keyword: `--cpus`, `memory:`, OBU/RSU

---

## 6. C4 — Cross-node digest agreement (appHash consistency)

**Docker hiện tại:** **Chưa từng đo qua Docker.** Không có route/script nào trong `docker/` gọi `/health/database/info` hay so sánh `appHash` giữa các node. C4 hiện tại chỉ được kiểm chứng bằng "scenario runner" — test in-process chạy tổng hợp trong `src/`, không qua container thật, không có network jitter/loss thật.

**Cần thêm mới:**
1. Script so sánh `appHash` của cùng 1 block giữa 4 node qua `GET /health/database/info`, chạy dưới `NET_LOSS_PCT` 1–3%, đếm số lần mismatch tự nhiên + log `REJECT`/view-change
2. Đo detection latency: từ lúc backup nhận block tới lúc log REJECT
3. **Cần quyết định riêng** (chưa làm ngay): nếu 0 mismatch xảy ra tự nhiên, có inject fault chủ động (patch 1 node để state khác biệt có chủ đích) không — đây là thay đổi logic hệ thống, không chỉ đo đạc thuần túy

**Dẫn chứng:**
- [Metrics-doc] mục "2.B — Nhóm hỗ trợ C4", tiêu đề: *"hiện tại C4 chỉ được test bằng scenario runner tổng hợp, chưa test trên mạng thật"*
- [Metrics-doc] mục "2.B", dòng 1: *"Chứng minh DDR=1.0/FPR=0.0 không chỉ đúng trong scenario runner giả lập mà còn đúng khi chạy container thật"*
- [Metrics-doc] mục "3. Thiết kế thí nghiệm", dòng "C4-extended": *"Chạy 19 kịch bản tương tự Bảng III nhưng trên 4 container thật, có NET_LOSS_PCT 1-3%"*
- Keyword: `appHash`, `GET /health/database/info`, DDR/FPR, Bảng III

---

## 7. Fault tolerance thực nghiệm (RQ6)

**Docker hiện tại:** **Chưa đo.** Không có script nào kill container để đo recovery. Việc chịu lỗi hiện tại chỉ được kiểm chứng bằng "mutation testing tĩnh" (Bảng III trong paper cũ), không phải chạy fault thật trên container.

**Cần thêm mới:** kill 1/4 container giữa lúc đang chạy tải, đo (a) thời gian recovery tới khi quorum 3/4 tiếp tục commit, (b) TPS suy giảm so với baseline N=4, (c) đếm view-change count và phân loại nguyên nhân (timeout tự nhiên vs. fault injection) — để làm rõ C2 (single-point state transition) có bị vi phạm khi đổi primary (nguy cơ double-commit) không.

**Dẫn chứng:**
- [Metrics-doc] mục "2.D — Nhóm hỗ trợ Fault Tolerance", dòng 1: *"Bổ sung bằng chứng thực nghiệm cho robustness của C2/C3 khi Byzantine/crash fault xảy ra thật, thay vì chỉ mutation testing tĩnh (Bảng III hiện tại)"*
- [Metrics-doc] mục "2.D", dòng 3 "View-change count & nguyên nhân": *"đây là edge case quan trọng chưa được test trong Bảng III (chỉ test tĩnh, không test dynamic view-change)"*
- Keyword: `VIEW-CHANGE`, quorum 3/4, C2 single-point state transition, Bảng III

---

## Các mục có trong tài liệu nhưng KHÔNG đo (ngoài phạm vi lần này)

### Loại theo yêu cầu giảm tải (2026-08-26)

- **TPS saturation curve / TPS trần lý thuyết** — bơm rate tăng dần (10→50→100→200 TX/s) tới khi mempool tồn đọng để tìm trần TPS thật. *[TPS-doc mục 1, dòng "TPS trần lý thuyết"; mục 5 dòng "Baseline perf"]*. Vẫn giữ TPS window + TPS end-to-end ở rate cố định (mục 1 trên).
- **Mempool backlog theo thời gian** — theo dõi `mempool.pendingTxCount` định kỳ 1s để vẽ đồ thị điểm nghẽn. *[TPS-doc mục 3, bảng "Hệ thống, tin cậy, mở rộng", dòng "Mempool backlog & tốc độ tiêu thụ"; keyword: `GET /mempool`, `sortedMempool.js`]*
- **Block interval & batch size table** — so sánh `lastBlockTimestamp` giữa các lần gọi `/metrics` để lập bảng khoảng cách giữa block + số TX/block. *[TPS-doc mục 3, bảng "Hiệu năng", dòng "Block interval & batch size"; keyword: `pbft.js:166-173`, `intervalMs`, `txThreshold`]*
- **RQ5: Scalability (N=4-7, TPS/latency/message count vs O(n²))** — thêm node5/6/7, đo TPS/latency/số message PBFT theo N để so với lý thuyết O(n²). *[TPS-doc mục 3, dòng "Scalability theo số node"; Metrics-doc mục 2.C toàn bộ, mục 3 dòng "RQ5 (mới): Scalability"; keyword: `--total-nodes`, `node5`, O(n²)]*

### Loại từ trước (không map trực tiếp vào RQ nào của paper)

- Độ tin cậy gossip / retry
- Storage & state consistency (kích thước DB) — khác appHash consistency đã đưa vào mục 6
- `BYZANTINE=1` flag test riêng — khác với "kill container" ở mục 7 (crash fault, có RQ6 rõ ràng)

Nếu bạn thấy mục nào trong đây thực ra cần cho paper, báo lại để thêm vào.

---

## Task list sau khi giảm tải — còn lại 7 mục để đo

1. TPS (window + end-to-end, rate cố định — không saturation)
2. TX latency (sửa 3 điều kiện đo đúng)
3. Network profile (thêm 2 profile cao hơn)
4. Digest / architectural overhead trên container (RQ4-extended)
5. Resource capping
6. C4 — Cross-node digest agreement
7. Fault tolerance thực nghiệm (RQ6)

---

## Việc cần quyết định trước khi bắt đầu implement (đều là quyết định về phạm vi/logic, không phải thứ tự chạy)

1. **Mục 4 (digest overhead)**: log `[LATENCY]` hiện tại có tách riêng được phần digest cost không, hay cần sửa `pbftNode.js` để thêm log chi tiết hơn?
2. **Mục 6 (C4)**: nếu 0 mismatch tự nhiên xảy ra dưới network loss thật, có inject fault chủ động không?
3. Xác nhận: danh sách "không đưa vào" ở trên có bỏ sót gì cần giữ lại không?
