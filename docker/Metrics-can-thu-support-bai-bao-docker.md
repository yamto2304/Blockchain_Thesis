# Metrics cần thu để support bài báo với việc sử dụng docker đo multi-node experiment

> Tài liệu TPS hướng dẫn "đo TPS thế nào". Còn đo để đạt các mục tiêu dưới đây:
> - Sub-10ms budget và overhead 0.48ms/block có còn đúng khi chạy thật trên nhiều node với delay mạng thực tế (50–200ms), không phải in-process trên 1 máy?
> - C4 (cross-node digest agreement) có hoạt động đúng khi divergence xảy ra tự nhiên trên mạng thật, không chỉ trong scenario runner tổng hợp?
> - Framework có scale được khi N tăng (PBFT có message complexity O(n²)) không?
> - Framework có còn đúng dưới lỗi/Byzantine node trên hạ tầng triển khai thật không?

## 1. Bẫy cần tránh khi đo multi-node (bổ sung so với bẫy TPS)

Ngoài 3 bẫy đã nêu (Submitted≠Committed, đo dưới tải, đồng hồ), multi-node thêm các bẫy sau:

1. **Đồng bộ đồng hồ giữa các container**: `Date.now()` trên 4 container khác nhau có thể lệch vài ms dù cùng host, do scheduling của Docker daemon. Nếu tính `latency = committedAt(node B) − submittedAt(node A)` mà không kiểm tra NTP/clock skew giữa container, con số latency dưới ngưỡng netem-delay sẽ âm hoặc vô nghĩa. Cách kiểm tra: `docker exec node1 date +%s%N` và `docker exec node2 date +%s%N` gần như đồng thời, so lệch.
2. **Netem có thật sự áp dụng chưa**: đã nêu trong tài liệu TPS nhưng cần lặp lại kiểm tra trước mỗi lần chạy, không chỉ 1 lần đầu — Docker container restart có thể mất cấu hình `tc qdisc`.
3. **Warm-up chưa đồng nhất giữa các node**: nếu node1 khởi động trước node2–4 vài giây, block đầu tiên có thể bị lệch view/timeout giả tạo. Cần log thời điểm mỗi node vào trạng thái READY và loại bỏ N block đầu khỏi phân tích.
4. **Resource contention ở tầng host, không phải container**: nếu chạy cả 4+ container PBFT node trên cùng 1 CPU vật lý mà không giới hạn `--cpus`, CPU của host sẽ là nút thắt thật sự, và kết quả "overhead do network delay" thực chất là "overhead do CPU tranh chấp" — cần tách 2 nguyên nhân bằng cách chạy baseline (0 container khác) và bão hòa (N container) riêng.
5. **Không lặp lại (single-run bias)**: chạy một lần rồi báo cáo là không đủ — network delay có variance tự nhiên (netem thêm cả jitter). Cần ≥5 lần lặp cho mỗi cấu hình để tính CI, giống điểm yếu đã nêu ở Bảng IV (30.000 mẫu nhưng chỉ 1 run) trong bài trước.
6. **Version/commit không nhất quán giữa 4 node**: nếu build lại image giữa các lần chạy mà không pin digest/commit hash, kết quả giữa các test không so sánh được. Ghi `docker images --digests` vào log mỗi lần chạy.

## 2. Bảng đầy đủ chỉ số cần thu, map trực tiếp vào claim của bài báo

### A. Nhóm hỗ trợ RQ4 (Architectural Overhead) — điểm yếu lớn nhất hiện tại vì chỉ đo in-process

| Chỉ số | Định nghĩa | Cách đo trong codebase | Claim trong paper được support |
|---|---|---|---|
| Digest cost thật trên container | Thời gian tính `appHash` đo bằng `process.hrtime` bên trong container, không phải máy dev | Log `[LATENCY]` sẵn có ở `pbftNode.js:724`, filter riêng phần digest nếu tách được | Kiểm chứng con số 0.48ms/0.73ms (p99) ở Bảng IV có đứng vững khi chạy Docker (overhead ảo hoá, CPU cap) |
| End-to-end block latency dưới network delay thật | `committedAt − submittedAt`, đo trên 4 profile netem (0/5-2-0/15-5-1/30-10-3ms) | `health.js:71-73`, log `[LATENCY]` mỗi lần commit | Trả lời câu hỏi: budget sub-10ms còn giữ được không khi cộng cả network delay thực tế 50–200ms như comment VANET gợi ý trong `global.js`? Đây là câu hỏi RQ4 hiện tại chưa trả lời vì mới đo in-process |
| Tỷ lệ overhead kiến trúc / tổng latency | (digest cost + C3 dispatch overhead) ÷ tổng block latency dưới điều kiện mạng thật | Tính từ 2 chỉ số trên | Củng cố luận điểm "architecture-attributable overhead is negligible" — hiện tại luận điểm này chỉ đúng trong điều kiện lý tưởng (in-process), cần chứng minh nó vẫn nhỏ tương đối dù network delay chiếm phần lớn latency |
| Overhead dưới resource capping | Digest cost khi container bị giới hạn `--cpus=0.5 --memory=256m` (mô phỏng OBU/RSU) | So sánh với baseline không giới hạn | Trả lời câu hỏi generalizability: overhead có tăng phi tuyến khi phần cứng yếu (thiết bị VANET thật) không |

### B. Nhóm hỗ trợ C4 (Cross-Node Digest Agreement) — hiện tại C4 chỉ được test bằng scenario runner tổng hợp, chưa test trên mạng thật

| Chỉ số | Định nghĩa | Cách đo | Claim được support |
|---|---|---|---|
| appHash consistency thực đo trên 4 node | So sánh `appHash` của cùng block giữa 4 node qua `GET /health/database/info` | `health.js:122`, `blockchainStorage.js`, `block.js` (`appHash`) | Chứng minh DDR=1.0/FPR=0.0 không chỉ đúng trong scenario runner giả lập mà còn đúng khi chạy container thật với network jitter/loss thật — đóng góp trực tiếp bằng chứng thực nghiệm mạnh hơn cho C4 |
| Số lần mismatch tự nhiên xảy ra dưới network loss | Đếm số block mà backup phát hiện `appHash` không khớp, dưới `NET_LOSS_PCT` 1–3% | Log `REJECT`/`view-change` trong `pbftService.js` | Nếu 0 mismatch xảy ra tự nhiên dưới điều kiện thực tế, cần chủ động inject fault (patch 1 node để state khác biệt có chủ đích) để tạo test case thật thay vì chỉ dựa vào scenario runner — làm rõ ranh giới giữa "tested in isolation" và "tested end-to-end" |
| Thời gian phát hiện divergence (detection latency) | Từ lúc backup nhận block tới lúc log `REJECT` | Timestamp log `pbftService.js:205-306` | Bổ sung một chỉ số C4 mà bài báo hiện chưa có: không chỉ "có phát hiện được không" (DDR) mà còn "phát hiện nhanh đến mức nào" trong điều kiện mạng thật |

### C. Nhóm hỗ trợ Scalability (được nêu là future work, đồng thời cũng đúng chỗ để trả lời reviewer câu hỏi PBFT O(n²))

| Chỉ số | Định nghĩa | Cách đo | Claim được support |
|---|---|---|---|
| TPS theo N node | Throughput end-to-end khi N = 4, 5, 6, 7 | Thêm service `node5..node7` vào compose, `--total-nodes N` | Trực tiếp trả lời "Future work: multi-node measurement" đã hứa trong Conclusion — biến future work thành kết quả thật |
| Latency theo N node | `committedAt − submittedAt` trung bình/p99 theo N | Cùng cơ chế TPS end-to-end | Kiểm chứng độ phức tạp thông điệp O(n²) của PBFT có phản ánh đúng trong thực nghiệm không — nếu latency tăng đúng theo lý thuyết, đây là bằng chứng khẳng định tính đúng đắn implementation |
| Số message PBFT mỗi block theo N | Đếm log `PRE-PREPARE`/`PREPARE`/`COMMIT` gửi đi | Log `pbftService.js:205-306` | Cho phép vẽ đường cong thực nghiệm so với O(n²) lý thuyết — biểu đồ này rất mạnh để đưa vào Evaluation, tương tự Hình 2/3 hiện có |

### D. Nhóm hỗ trợ Fault Tolerance / robustness của C2–C4 dưới lỗi thật

| Chỉ số | Định nghĩa | Cách đo | Claim được support |
|---|---|---|---|
| Thời gian recovery sau khi kill 1 node (f=1) | Từ lúc container chết tới khi quorum 3/4 tiếp tục commit | Kill container, đo timestamp block cuối trước/sau | Bổ sung bằng chứng thực nghiệm cho robustness của C2/C3 khi Byzantine/crash fault xảy ra thật, thay vì chỉ mutation testing tĩnh (Bảng III hiện tại) |
| TPS suy giảm khi mất 1 node | So TPS baseline (N=4) và TPS khi 1 node chết (chạy với 3/4) | Cùng công thức TPS end-to-end | Cho thấy chi phí thực tế của fault tolerance — dữ liệu định lượng còn thiếu trong bản hiện tại |
| View-change count & nguyên nhân | Đếm log `VIEW-CHANGE`, phân loại do timeout tự nhiên hay do fault injection | `pbftService.js:69,81`, `GET /pbft/status` | Làm rõ liệu C2 (single-point state transition) có bị vi phạm trong quá trình view-change (nguy cơ double-commit khi đổi primary) — đây là edge case quan trọng chưa được test trong Bảng III (chỉ test tĩnh, không test dynamic view-change) |

## 3. Thiết kế thí nghiệm cụ thể (test matrix nên chạy, ánh xạ trực tiếp vào Evaluation section)

| Test | Mục tiêu | Cách làm | Mục trong paper nên bổ sung |
|---|---|---|---|
| RQ4-extended: Overhead thật trên Docker | Kiểm chứng 0.48ms/block vẫn nhỏ khi cộng network delay thật | 4 profile netem (0 / 5-2-0 / 15-5-1 / 30-10-3ms), mở rộng thêm profile 50-20-1 và 150-50-3 để phủ dải VANET thực tế theo comment trong `global.js` | Thêm vào RQ4, có thể làm Bảng V: "Digest overhead as % of total latency under network profile X" |
| C4-extended: Digest agreement dưới network loss thật | Chứng minh DDR=1.0 không chỉ trong scenario runner mà cả container thật | Chạy 19 kịch bản tương tự Bảng III nhưng trên 4 container thật, có `NET_LOSS_PCT` 1-3% | Bổ sung vào Section V-C (RQ2/Realizability) như một validation layer thứ hai, tăng độ tin cậy claim DDR=1.0 |
| RQ5 (mới): Scalability | Trả lời trực tiếp future work đã hứa | N = 4,5,6,7 node, cùng tải TX/s, đo TPS/latency/message count | Thêm hẳn 1 RQ5 mới, với 1 hình vẽ tương tự Hình 2 (log-log latency vs N) |
| RQ6 (mới, hoặc gộp vào Threats to Validity): Fault tolerance thực nghiệm | Bổ sung bằng chứng runtime cho robustness ngoài mutation testing tĩnh | Kill 1/4 container giữa lúc đang chạy tải, đo recovery time + TPS degradation | Có thể đặt trong phần Threats to Validity (đang thiếu, như đã chỉ ra ở lần review trước) để trả lời câu hỏi "điều gì xảy ra khi hệ thống chịu lỗi thật, không chỉ mutation tĩnh" |
| Resource capping: mô phỏng thiết bị VANET yếu | Trả lời câu hỏi generalizability tới phần cứng thực tế OBU/RSU | `--cpus=0.5 --memory=256m`, lặp lại baseline | Có thể gộp vào RQ4-extended như một biến thứ hai (network delay × resource cap), làm hình heatmap 2 chiều nếu muốn mạnh hơn |
