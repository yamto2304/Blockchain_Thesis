# THIẾT KẾ THỰC NGHIỆM

Khung kiểm chứng kiến trúc cho blockchain client xây từ đầu — Bộ tiêu chí C1–C4 và C5, kịch bản thí nghiệm, kết quả kỳ vọng và thiết kế so sánh baseline

> **Ghi chú (2026-10-18):** bản gốc ghi "C6" ở đây và ở RQ1. User xác nhận đó là gõ nhầm của **C5**: tiêu chí cách ly tầng áp dụng cho cây kiểm thử (mutant M5, Bảng 3).

*Phiên bản 1.0 — Tài liệu kế hoạch thực nghiệm*

Mục lục

1. Tổng quan thiết kế

1.1 Câu hỏi nghiên cứu

1.2 Đối tượng thí nghiệm

1.3 Môi trường chung

1.4 Bảng tổng hợp RQ – thí nghiệm – kết quả kỳ vọng

2. E1 — Kiểm toán tuân thủ trên hệ thống tham chiếu

2.1 Mục tiêu

2.2 Kịch bản

2.3 Kết quả kỳ vọng

3. E2 — Tính vững bằng kiểm thử đột biến

3.1 Mục tiêu

3.2 Kịch bản

3.3 Bộ mutant và kết quả kỳ vọng

4. E3 — Tái diễn trên các codebase độc lập

4.1 Mục tiêu

4.2 Kịch bản

4.3 Kết quả kỳ vọng

5. E4 — Chi phí kiến trúc trên thời gian chạy

5.1 Mục tiêu

5.2 Kịch bản

5.3 Kết quả kỳ vọng

6. E5 — C4 trên mạng bốn nút thật (trễ và mất gói)

6.1 Mục tiêu

6.2 Kịch bản

6.3 Kết quả kỳ vọng

7. E6 — Chị lỗi nút và cửa sổ phục hồi

7.1 Mục tiêu

7.2 Kịch bản

7.3 Kết quả kỳ vọng

8. E7 — Ranh giới khả diễn đạt trên công cụ phổ quát

8.1 Mục tiêu

8.2 Kịch bản

8.3 Kết quả kỳ vọng

9. Thí nghiệm so sánh với baseline

9.1 B1 — Đối chiếu với các công cụ kiểm tra tuân thủ phổ quát

9.2 B2 — Đối chiếu với cơ chế runtime có sẵn (AppHash như một tính năng giao thức)

9.3 B3 — Đối chiếu với kiến trúc hợp nhất (collapsed)

9.4 Tổng hợp kỳ vọng của cụm so sánh

10. Tiêu chí đánh giá và phân tích thống kê

10.1 Định nghĩa metric

10.2 Quy chế chạy và kiểm định

10.3 Bảng ngưỡng nghiệm thu tổng hợp

11. Thứ tự thực hiện, hồ sơ chạy và rủi ro

11.1 Thứ tự và phụ thuộc

11.2 Hồ sơ chạy (run provenance)

11.3 Rủi ro đã nhận diện và phương án

Phụ lục A. Tham số môi trường triển khai

<br>

# 1. Tổng quan thiết kế

Tài liệu này mô tả đầy đủ các thực nghiệm cần thực hiện để đánh giá bộ tiêu chí kiến trúc C1 (Toàn vẹn phụ thuộc liên lớp), C2 (Chuyển đổi trạng thái đơn điểm), C3 (Cô lập giao tiếp đồng thuận – thực thi) và C4 (Khả năng kiểm chứng tính đúng của thực thi), cùng khung kiểm chứng thực thi đi kèm. Mỗi thí nghiệm trình bày bốn thành phần: mục tiêu, điều kiện và kịch bản thi hành, kết quả kỳ vọng, và dữ liệu thu tập. Phần cuối tài liệu mô tả thiết kế thí nghiệm so sánh với ba nhóm baseline.

## 1.1 Câu hỏi nghiên cứu

- RQ1 — Tính khả thi (realizability): một hệ thống tham chiếu có thỏa đồng thời C1–C4 và C5 không, và việc kiểm chứng có hoàn tất tự động trong khoảng thời gian cho phép không?
- RQ2 — Tính vững (soundness): mỗi kiểm tra có phát hiện đúng lỗi kiến trúc mục tiêu của mình và giữ im lặng ngoài phạm vi khai báo không?
- RQ3 — Tính tái diễn và khái quát (generality): những khoảng trống mà C2, C3b và C4 gợi ý có tái diễn trên các codebase độc lập, khác ngôn ngữ và khác mô hình đồng thuận không?
- RQ4 — Chi phí kiến trúc (overhead): chi phí thời gian chạy do chính các tiêu chí tạo ra (giao tiếp trừu tượng và hàm băm trạng thái mỗi block) có đủ nhỏ để không ảnh hưởng ngân sách commit dưới 10 ms không?
- RQ5 — Độ vững khi chạy thật (runtime resilience): giao thức xác minh appHash có giữ đúng trên mạng bốn nút thật với trễ và mất gói, và cụm có phục hồi sau sự cố nút không?
- RQ6 — Ranh giới khả diễn đạt và lợi thế so với baseline: các kiểm tra mới nằm ngoài khả năng của công cụ kiểm tra tuân thủ phổ quát đến đâu, và lợi ích định lượng khi đối chiếu trực tiếp là gì?
## 1.2 Đối tượng thí nghiệm

Hệ thống tham chiếu là một blockchain client sáu lớp (L0 Mạng & P2P, L1 Lõi blockchain, L2 Đồng thuận, L3 Thực thi & Máy trạng thái, L4 Dịch vụ, L5 API) gồm 46 module nguồn, chạy đồng thuận PBFT với N = 4 bản sao, chịu f = 1 lỗi Byzantine theo ràng buộc N ≥ 3f + 1. Ranh giới L2–L3 là giao tiếp trừu tượng hai phương thức processProposal(block) và finalizeBlock(block, results); phương thức thứ hai đồng thời là hàm commit duy nhất f_commit của C2. Hàm băm trạng thái của C4 tính SHA-256 trên JSON chính tắc của kho trạng thái pin, được nhúng trong thông điệp PRE-PREPARE cho block b+1 và được mỗi bản sao đối chiếu trước khi tham gia vòng đồng thuận tiếp theo.

Khung kiểm chứng gồm một bộ phân tích tĩnh khoảng 270 dòng (đọc cây nguồn, dựng ma trận phụ thuộc liên lớp, kiểm các vị trí gọi f_commit và mặt phương thức trên đối tượng thực thi được tiêm vào), một bộ chạy kịch bản chạy thời gian thực cho C4, và các kịch bản tiêm lỗi triển khai trên Docker. Toàn bộ thí nghiệm dùng chung một bộ phân tích để bảo đảm số liệu đồng nhất giữa các lần đo.

## 1.3 Môi trường chung

Mọi thí nghiệm đo thời gian chạy trong tiến trình trên Node.js v22, CPU 8 nhân, RAM 32 GB, không có tiến trình cạnh tranh. Triển khai đa nút dùng bốn container trên mạng bridge 172.20.0.0/16 (node .11–.14), kỹ thuật netem (tc qdisc) để tạo trễ và mất gói. Mỗi lần chạy đều thực hiện bốn bước xác minh cấu hình (preflight) trước khi bắt đầu đo:

- PF-1: các biến môi trường bên trong container khớp giá trị mong muốn của lần chạy;
- PF-2: qdisc trên từng nút phản ánh đúng cặp trễ/mất-gói mục tiêu (đối chiếu đầu ra tc qdisc show);
- PF-3: với lần chạy có tiêm lỗi, log phải xuất hiện thông báo ARMED của cơ chế tiêm trước khi đo;
- PF-4: baseline sạch phải đạt chuẩn trước mọi lần tiêm lỗi (đối chứng âm).

> **Ghi chú (2026-10-18) — cấu hình máy thực tế**, lấy từ [`docs/environment/moi-truong-trien-khai.md`](../../docs/environment/moi-truong-trien-khai.md) mục 2.
> - **Máy phát triển và đo trong tiến trình** (E1, E2, E4, E7, B1, B3):
>   - CPU Intel Core i5-12600K, 10 lõi (6P + 4E) / 16 luồng, 3,7 GHz;
>   - RAM 32 GB DDR4 2666;
>   - Windows 11 Pro 64-bit (build 22000);
>   - **Node.js v20.18.0 trên host** (các lần chạy E1, E2, E4 ngày 2026-10-18). *Từ 2026-10-24 host nâng lên **Node.js v22.23.4**, cùng nhánh 22 với container — các lần chạy lại sau ngày này ghi Node 22.*
> - **Cụm container:** Docker Desktop 27.5.1, Compose v2.32.4, backend WSL 2 (16 luồng, khoảng 16 GB RAM cho máy ảo), image `node:22-alpine`.
> - Bản gốc ghi "Node.js v22, CPU 8 nhân", không khớp: các phép đo trong tiến trình chạy trên host (Node v20.18.0), chỉ container dùng Node 22. Máy này không có netem, nên E5/E6/B2 chạy ở máy khác ([`netem-runs.md`](../phase2/netem-runs.md)); cấu hình máy đó ghi riêng vào hồ sơ chạy.
Mọi lần chạy phát kết quả JSON theo từng tiêu chí vào thư mục kết quả có dấu thời gian; mỗi số liệu trong báo cáo phải truy vết được về mã lần chạy, phiên bản mã nguồn và cấu hình tương ứng.

## 1.4 Bảng tổng hợp RQ – thí nghiệm – kết quả kỳ vọng

> **Ghi chú (2026-10-18) — số kỳ vọng.** Mọi số kỳ vọng trong tài liệu này (Bảng 1, 2, 5, 6, 9, 12…, ví dụ 8,3 ms; 0,28 ms/block; 45/45; 2,1–5,4 s) được giữ nguyên từ bản trước. Các số này **có thể thay đổi** vì mã nguồn đã đổi ở v3.0 và v3.1, ví dụ quorum, đồng bộ view, xử lý `NEW_BLOCK` và mốc của watchdog đã sửa (xem `requirement/v3.1/task_list.md`). Cập nhật lại sau khi có số đo mới.

Bảng 1: Tổng hợp ánh xạ câu hỏi nghiên cứu, thí nghiệm và kỳ vọng cốt lõi.

| **RQ** | **Thí nghiệm** | **Chỉ số chính** | **Kỳ vọng cốt lõi** |
|---|---|---|---|
| RQ1 | E1 | Thời gian kiểm toán; số vi phạm C1–C4; DDR/FPR | Kiểm toán ≈ 8,3 ms; 0 vi phạm tĩnh; DDR = 1,0; FPR = 0 |
| RQ2 | E2 | Tỉ lệ mutant bị kiểm tra đích phát hiện; FPR; cross-firing | 100 % đường chéo; cross-firing khớp phân tích quan hệ giữa tiêu chí |
| RQ3 | E3 | Số codebase; hệ số κ; vi phạm theo từng tiêu chí | ≥ 3 codebase độc lập; κ ≥ 0,6; các khoảng trống tái diễn |
| RQ4 | E4 | ms/block (digest, dispatch); p99; blk/s | Digest ≈ 0,28 ms/block; dispatch < 200 ns; p99 < 10 ms |
| RQ5 | E5, E6 | DDR/FPR trên netem; detection latency; thời gian phục hồi | 45/45 lỗi tiêm bị phát hiện; FPR = 0; latency 2,1–5,4 s; recovery theo ngưỡng watchdog |
| RQ6 | E7, B1–B3 | Ma trận phủ công cụ × tiêu chí; effort; tỉ lệ phát hiện trên cùng bộ lỗi | C2, C3b, C4 ngoài khả năng luật trên đồ thị import; lợi thế định lượng ở B1–B3 |

<br>

# 2. E1 — Kiểm toán tuân thủ trên hệ thống tham chiếu

## 2.1 Mục tiêu

Chứng minh rằng bốn tiêu chí có thể được kiểm chứng đồng thời trên một mã nguồn thật, xác định thời gian kiểm toán để sử dụng như cổng CI, và thu số liệu đối chứng cho các thí nghiệm sau (E2, B1).

## 2.2 Kịch bản

- S1. Gán lớp cho 46 module theo sơ đồ sáu lớp; các module hạ tầng dùng chung được gắn nhãn SHARED và loại khỏi ma trận phụ thuộc (quy tắc đếm được khai báo tường minh trong cấu hình bộ phân tích).
- S2. Chạy bộ phân tích tĩnh: dựng đồ thị import, phân loại cạnh theo lớp, kiểm C1a (tam giác dưới), C1b (không import L3 từ lớp thấp hơn), C2 (không có caller f_commit ngoài tập cho phép; không có ghi trạng thái trực tiếp ngoài L3), C3a (không import L2→L3) và C3b (mặt phương thức trên đối tượng thực thi ⊆ {processProposal, finalizeBlock}).
- S3. Chạy 19 kịch bản thời gian thực cho C4 (13 kịch bản phân kỳ, 6 kịch bản sạch) qua bộ chạy kịch bản điều khiển mọi thực thi của engine.
- S4. Lặp toàn bộ kiểm toán 4 lần, mỗi lần 80 vòng lặp; ghi trung bình, độ lệch chuẩn, min/max.
- S5. Xuất kết quả JSON từng tiêu chí; đối chiếu với Bảng kỳ vọng 2.
## 2.3 Kết quả kỳ vọng

Bảng 2: Kỳ vọng cho kiểm toán tuân thủ trên hệ thống tham chiếu.

| **Hạng mục** | **Kỳ vọng** |
|---|---|
| C1a — ma trận phụ thuộc | Tam giác dưới nghiêm ngặt; 0 vi phạm trên **39** cạnh liên lớp, tất cả đi xuống |
| C1b — import L3 từ lớp thấp hơn | 0 vi phạm |
| C2 — vị trí gọi f_commit | 0 caller ngoài tập cho phép; 0 ghi trạng thái ngoài L3 |
| C3a/C3b — cô lập L2–L3 | 0 import trực tiếp L2→L3; mặt phương thức gọi từ L2 ⊆ {processProposal, finalizeBlock} |
| C4 — kịch bản phân kỳ | 19/19 phân loại đúng; DDR = 1,0; FPR = 0,0 |
| Thời gian kiểm toán đầy đủ | TB ≈ 8,3 ms (std ≈ 0,1 ms; khoảng 7,2–10,4 ms) — đủ dùng làm cổng CI |
| Chi phí kiểm tra từng tiêu chí | Tất cả dưới 1 ms sau khi đồ thị được dựng (chi phí một lần ≈ 25 ms cho dựng đồ thị) |

Ngưỡng nghiệm thu: toàn bộ giá trị số trong Bảng 2 phải đạt đúng; nếu một dòng lệch kỳ vọng, thực nghiệm dừng để phân tích nguyên nhân trước khi chuyển sang E2.

> **Cập nhật 2026-10-25 (D2) — về 38 cạnh.** PoC-BFT tách khỏi luồng đồng thuận: `PBFTNode` không import `CooperationService` nữa, nên cạnh số **25** (`node/pbftNode → service/cooperationService`) trong danh sách dưới không còn. Analyzer trên mã hiện tại: **46 module, 38 cạnh**, khớp số bản gốc. Các lần chạy E1, E2, E4 ngày 2026-10-18 vẫn là 39 cạnh (mã lúc đó).
>
> **Ghi chú (2026-10-18) — 39 cạnh liên lớp.**
> - Bản gốc ghi 38 cạnh, là số trước v3.0. Từ v3.0 có **39** cạnh. Cạnh thêm là số **25** trong danh sách dưới: `node/pbftNode → service/cooperationService` (composition root tạo `CooperationService` rồi tiêm vào PBFTService; mục R-01 của `requirement/v3.0/README.md`).
> - Danh sách lấy từ `auditSrcDir(test/rq2/src)` của `test/rq2/analyzer.js`. Analyzer gán `node/` và `routes/` vào L5; module `utils/` và `config/` là hạ tầng dùng chung, không tính.
> - Khi số cạnh đổi, chạy lại để lấy danh sách mới và so với bảng này.
>
> <details><summary>Danh sách 39 cạnh (đều đi xuống)</summary>
>
> | # | Từ (tầng) | Đến (tầng) |
> |---|---|---|
> | 1 | node/blockchainNode (L5) | core/blockchainStorage (L1) |
> | 2 | node/blockchainNode (L5) | core/index (L1) |
> | 3 | node/blockchainNode (L5) | core/sortedMempool (L1) |
> | 4 | node/blockchainNode (L5) | network/broadcast/protocols/gossip/gossipService (L0) |
> | 5 | node/blockchainNode (L5) | service/walletService (L4) |
> | 6 | node/lightNode (L5) | core/index (L1) |
> | 7 | node/lightNode (L5) | core/merkle (L1) |
> | 8 | node/lightNode (L5) | network/broadcast/protocols/gossip/gossipService (L0) |
> | 9 | node/lightNode (L5) | service/walletService (L4) |
> | 10 | node/miningNode (L5) | core/block (L1) |
> | 11 | node/miningNode (L5) | core/blockchain (L1) |
> | 12 | node/miningNode (L5) | core/blockchainStorage (L1) |
> | 13 | node/miningNode (L5) | core/sortedMempool (L1) |
> | 14 | node/miningNode (L5) | core/transaction (L1) |
> | 15 | node/miningNode (L5) | network/broadcast/protocols/gossip/gossipService (L0) |
> | 16 | node/miningNode (L5) | service/walletService (L4) |
> | 17 | node/pbftNode (L5) | consensus/pbftService (L2) |
> | 18 | node/pbftNode (L5) | execution/batteryNFT (L3) |
> | 19 | node/pbftNode (L5) | execution/batteryStateStore (L3) |
> | 20 | node/pbftNode (L5) | execution/contractRegistry (L3) |
> | 21 | node/pbftNode (L5) | execution/contracts/batteryNFTContract (L3) |
> | 22 | node/pbftNode (L5) | execution/contracts/batterySchema (L3) |
> | 23 | node/pbftNode (L5) | execution/executionEngine (L3) |
> | 24 | node/pbftNode (L5) | execution/smartContractEngine (L3) |
> | **25** | **node/pbftNode (L5)** | **service/cooperationService (L4)** — cạnh thêm từ v3.0 |
> | 26 | node/pbftNode (L5) | service/cryptoService (L4) |
> | 27 | node/stationNode (L5) | core/transaction (L1) |
> | 28 | node/stationNode (L5) | execution/batteryNFT (L3) |
> | 29 | node/stationNode (L5) | service/cooperationService (L4) |
> | 30 | routes/battery (L5) | core/transaction (L1) |
> | 31 | routes/battery (L5) | execution/batteryNFT (L3) |
> | 32 | routes/blockchain (L5) | core/index (L1) |
> | 33 | routes/gossip (L5) | network/broadcast/protocols/gossip/gossipService (L0) |
> | 34 | routes/mining (L5) | core/transaction (L1) |
> | 35 | routes/station (L5) | core/transaction (L1) |
> | 36 | routes/station (L5) | execution/batteryNFT (L3) |
> | 37 | routes/wallet (L5) | service/cryptoService (L4) |
> | 38 | routes/wallet (L5) | service/stealthService (L4) |
> | 39 | routes/wallet (L5) | service/walletService (L4) |
>
> </details>

# 3. E2 — Tính vững bằng kiểm thử đột biến

## 3.1 Mục tiêu

Kiểm chứng rằng mỗi kiểm tra phát hiện đúng lỗi kiến trúc mục tiêu, không kích hoạt ngoài phạm vi khai báo, và mẫu hình cross-firing giữa các kiểm tra khớp với phân tích quan hệ kéo theo (subsumption) giữa tiêu chí.

## 3.2 Kịch bản

- S1. Dựng baseline tổng hợp 6 module, kiểm chứng sạch đối với cả bốn tiêu chí trước khi tiêm lỗi.
- S2. Tiêm lần lượt từng mutant trong Bảng 3; sau mỗi lần tiêm chạy lại toàn bộ khung kiểm chứng; ghi kiểm tra nào kích hoạt.
- S3. Ghi cross-firing (các kiểm tra khác cùng kích hoạt) và đối chiếu với phân tích quan hệ giữa tiêu chí.
- S4. Chiến dịch mở rộng trên mã nguồn thật: chèn tối thiểu 30 mutant ngẫu nhiên thuộc các lớp cấu trúc (cạnh đi lên, caller trái phép, import xuyên biên), đo tỉ lệ phát hiện theo lớp lỗi và phân tích khả năng quy nguồn lỗi đơn nhất.
## 3.3 Bộ mutant và kết quả kỳ vọng

Bảng 3: Bộ mutant, kiểm tra đích và kỳ vọng phát hiện.

| **Mutant** | **Lỗi được tiêm** | **Kiểm tra đích** | **Kỳ vọng** |
|---|---|---|---|
| M1 | Cạnh đi lên L1→L3 | C1a/C1b | Phát hiện; cross-firing sang kiểm tra tam giác trên |
| M2 | Caller thứ hai của f_commit nằm ngoài tập cho phép | C2 | Phát hiện; đồ thị import KHÔNG đổi — chứng minh điểm mù của luật trên cạnh |
| M3 | Import trực tiếp L2→L3 | C3a | Phát hiện; cross-firing sang C1a/C1b |
| M4 | L2 gọi phương thức cụ thể ngoài I2,3 trên đối tượng thực thi | C3b | Phát hiện; tên phương thức khác nhưng không có cạnh import mới |
| M5 | Bộ kiểm thử của L2 import module L3 | C5 (kịch bản mở rộng) | Phát hiện bằng quét cây kiểm thử |
| M6 | appHash trả về hằng số | C4 (thời gian chạy) | Phát hiện qua kịch bản phân kỳ; không kiểm tra tĩnh nào kích hoạt |
| ~~M7 (khảo sát)~~ **TẠM BỎ** | Phá hỏng tính tất định của bảng trọng số (bỏ snapshot lag/trần chống thổi phồng) | C4 (thời gian chạy) | Bảng trọng số lệch giữa các nút dẫn tới appHash lệch → REJECT |

Ngưỡng nghiệm thu: 7/7 mutant được kiểm tra đích phát hiện (đường chéo đầy đủ); FPR = 0 trên baseline sạch; chiến dịch mở rộng đạt tỉ lệ phát hiện ≥ 90 % cho lớp lỗi cấu trúc; cross-firing không xuất hiện ở các cặp tiêu chí độc lập theo phân tích quan hệ.

> **Ghi chú (2026-10-18) — M7 tạm bỏ.**
> - M7 là mutant của PoC-BFT (bảng trọng số `weightSnapshot`). PoC-BFT hiện mới ở dạng khung, cờ `WEIGHTED_QUORUM_ENABLED = false`, nên M7 **tạm bỏ** và sẽ triển khai sau khi PoC-BFT được hoàn chỉnh.
> - Khi làm lại, cần chỉnh kỳ vọng theo code: snapshot lệch bị backup từ chối ngay khi nhận PRE-PREPARE với lý do `WEIGHT_SNAPSHOT_MISMATCH`, không qua appHash như bảng trên ghi.
> - Trong lúc M7 tạm bỏ:
>   - ngưỡng đường chéo ở trên hiểu là **6/6 (M1–M6)**;
>   - các chỗ khác nhắc M7 (E7-S4, B1-S1, Bảng 9, Bảng 12) chỉ tính M6.

# 4. E3 — Tái diễn trên các codebase độc lập

## 4.1 Mục tiêu

Xác định những khoảng trống mà C2, C3b và C4 nhắm tới có tái diễn ngoài hệ thống tham chiếu hay không, và bộ tiêu chí có áp dụng được cho mã nguồn khác ngôn ngữ, khác mô hình đồng thuận mà không chọn lọc thiên vị.

## 4.2 Kịch bản

- S1. Chọn tối thiểu 3 codebase from-scratch độc lập, phủ khoảng matures khác nhau và mô hình đồng thuận khác nhau (PoW/PoS/PoA giáo dục; dự án giáo dục quy mô trung với UTXO; engine BFT hướng sản xuất mô hình theo Tendermint, Go).
- S2. Hai thành viên không tham gia thiết kế bộ phân tích gán chỉ số lớp độc lập cho từng tệp; đo mức đồng thuận Cohen's κ; trường hợp lệch được phân xử bởi người thứ ba.
- S3. Kiểm C1 trên đồ thị import; kiểm C2–C4 trực tiếp trên mã nguồn: vị trí gọi hàm biến đổi trạng thái, mặt phương thức trên đối tượng thực thi, và sự tồn tại của trường/kịp xác minh digest liên nút.
- S4. Quy tắc N/A: tiêu chí không có mục tiêu trong codebase (không có lớp thực thi, không đa nút) được ghi N/A và không tính vào tỉ lệ vi phạm.
## 4.3 Kết quả kỳ vọng

Bảng 4: Kỳ vọng trạng thái C1–C4 trên các codebase độc lập.

| **Codebase** | **C1** | **C2** | **C3** | **C4** |
|---|---|---|---|---|
| BlockchainJS (PoW/PoS/PoA giáo dục) | 1 vi phạm | N/A — không có lớp thực thi | N/A | N/A |
| Blockchain-in-JS-from-scratch (UTXO, MongoDB) | 0 vi phạm — nhưng toàn bộ lớp thực thi vắng mặt, nên điểm nhập-kh-graph hoàn hảo không nói lên điều gì về tách biệt đồng thuận/thực thi | N/A | N/A | N/A |
| leaderberry (BFT hướng sản xuất, Go) | 14 vi phạm | 2 đường commit — đường thứ hai là khôi phục state-sync được tài liệu hóa là chủ ý | C3b đạt; C3a rỗng (không có gói thực thi cụ thể để import) | Trường AppHash tồn tại trong header nhưng engine không đọc/ghi; VerifyCommit chỉ kiểm chữ ký |

Ngưỡng nghiệm thu: κ ≥ 0,6; ít nhất một codebase có vi phạm C1 có thể đếm được; ít nhất một codebase có mục tiêu cho C2–C4 để chứng minh ba kiểm tra mới có ý nghĩa phân biệt ngoài hệ tham chiếu.

# 5. E4 — Chi phí kiến trúc trên thời gian chạy

## 5.1 Mục tiêu

Đo chi phí thời gian chạy mà chính các tiêu chí tạo ra — điều phối qua giao tiếp trừu tượng của C3 và hàm băm trạng thái của C4 — và kết luận khả năng áp dụng trong ngân sách commit dưới 10 ms.

## 5.2 Kịch bản

- S1. Microbenchmark hàm digest: gọi hàm 2.000 lần không ghi thời gian để buộc biên dịch JIT, sau đó gộp 20 lượt × 3.000 mẫu đo bằng process.hrtime độ phân giải nano-giây; báo cáo trung bình, p95, p99, hệ số biến thiên trong từng lượt.
- S2. Chi phí điều phối trừu tượng: đo 20 lượt trên đường gọi qua I2,3; báo cáo trung bình, std, max.
- S3. Ba biến thể pipeline kết thúc block, cùng khối lượng công việc 200 block × 10 giao dịch biến đổi trạng thái: Biến thể A tuân thủ đầy đủ; Biến thể C giống A nhưng hàm băm trạng thái trả hằng số (cô lập chi phí C4); Biến thể B hợp nhất — biến đổi trạng thái inline, không giao tiếp trừu tượng, không digest (chỉ dùng để phân rã, không phải cấu hình thật). Báo cáo p50/p95/p99 và blk/s.
- S4. Thời gian kiểm toán đầy đủ: 4 lần chạy độc lập × 80 vòng lặp (dùng lại dữ liệu E1-S4).
## 5.3 Kết quả kỳ vọng

Bảng 5: Kỳ vọng các đại lượng chi phí kiến trúc.

| **Đại lượng** | **Phương pháp** | **Kỳ vọng** |
|---|---|---|
| Digest mỗi block | Microbenchmark sau warm-up | ≈ 0,28 ms/block; CoV trong từng lượt < 3 %; p95/p99 dưới ngân sách 10 ms |
| Điều phối I2,3 | 20 lượt | 20–26 ns/block (std 36–54 ns; max < 200 ns) — không đáng kể |
| Kiểm toán đầy đủ | 4 × 80 vòng | ≈ 8,3 ms; khoảng 7,2–10,4 ms |
| Biến thể A (tuân thủ) | 200 block × 10 tx | p50 ≈ 0,91 ms; p99 ≈ 2,86 ms; ≈ 1.101 blk/s |
| Δ(C−A) — chi phí C4 | Hiệu số biến thể | ≈ 0,90 ms/block |
| Δ(B−C) — chi phí trừu tượng | Hiệu số biến thể | ≈ 0,011 ms/block (hàng chục micro-giây) |
| Biến thể C / B | 200 block × 10 tx | ≈ 37.276 blk/s / ≈ 317.327 blk/s (chỉ để phân rã) |

Cách đọc kết quả: hai chế độ đo được báo cáo cạnh nhau — chi phí thuần hàm (microbenchmark, ≈ 0,28 ms/block) và chi phí đường ống đầu-cuối (hiệu số biến thể, ≈ 0,90 ms/block gồm cả serialization và tích hợp). Kỳ vọng thống nhất: cả hai đều thấp hơn một bậc lớn so với RTT mạng tối thiểu của điều kiện triển khai (≥ 5 ms), nghĩa là chi phí kiến trúc không phải rào cản áp dụng. p99 của Biến thể A phải nằm trong ngân sách 10 ms của miền xe điện.

# 6. E5 — C4 trên mạng bốn nút thật (trễ và mất gói)

## 6.1 Mục tiêu

Xác định thỏa thuận digest liên nút có giữ đúng khi thông điệp đồng thuận đi qua mạng thật bị suy hao hay không; đo độ trễ phát hiện khi có tiêm lỗi; xác nhận không có phân kỳ tự nhiên trong chạy sạch.

## 6.2 Kịch bản

- S1. Triển khai bốn container trên mạng bridge; áp netem theo thiết kế nhân tố: trễ {5, 15, 30} ms × mất gói {1, 2, 3} %, cùng một giá trị mục tiêu cho cả bốn nút trong mỗi điều kiện (jitter 2–10 ms); mỗi tổ hợp lặp 5 lần.
- S2. Duy trì tải giao dịch liên tục trong suốt lần chạy; log mọi lệch appHash phía backup phát sinh tự nhiên (không tiêm).
- S3. Trong mỗi lần lặp, tiêm một lỗi digest chủ đích trên nút chính theo mốc block cấu hình (biến INJECT_APPHASH_FAULT_AT_BLOCK); tổng cộng 45 lần thử tiêm trên 9 điều kiện; bắt buộc bước preflight PF-1…PF-4 trước mỗi lần lặp.
- S4. Đo độ trễ phát hiện = khoảng thời gian từ thời điểm tiêm đến bản ghi REJECT tương ứng trên nút backup; ghi cả hành vi view-change đi kèm.
- S5. Phân tích thống kê: trung bình ± KTC 95 % cho từng điều kiện; kiểm định xu hướng Kendall τ của latency theo trễ và theo mất gói; Kruskal–Wallis giữa chín điều kiện; báo cáo phương sai giữa các lặp.
## 6.3 Kết quả kỳ vọng

Bảng 6: Kỳ vọng cho thực nghiệm mạng bốn nút.

| **Đại lượng** | **Kỳ vọng** |
|---|---|
| Lỗi tiêm được phát hiện | 45/45 trên cả chín điều kiện trễ/mất gói |
| Phân kỳ tự nhiên | 0 sự kiện trên toàn bộ block được giám sát (~1.500+ block trong chạy sạch) |
| Độ trễ phát hiện (trung bình) | Trong khoảng 2,1 s (5 ms/3 %) đến 5,4 s (30 ms/3 %); KTC 95 % cho từng điều kiện |
| Xu hướng | Không đơn điệu nghiêm ngặt theo từng trễ hay mất gói riêng lẻ; phương sai giữa các lặp chiếm ưu thế (Kendall τ không có ý nghĩa thống kê) |
| Hành vi giao thức | Nhánh REJECT phát APPHASH_DIVERGENCE và khởi động view-change, chặn phần mở rộng trạng thái phân kỳ |

# 7. E6 — Chị lỗi nút và cửa sổ phục hồi

## 7.1 Mục tiêu

Đặc tả khả năng phục hồi của cụm khi một nút bị dừng ở các vị trí khác nhau của vòng đồng thuận, và xây bản đồ cửa sổ liveness theo cấu hình watchdog — bảo đảm tuyên bố về view-change của bài báo chỉ đúng trong phạm vi được chứng minh.

## 7.2 Kịch bản

- S1. Ba vị trí dừng nút: (a) giữa vòng — sau PRE-PREPARE trước COMMIT; (b) giữa hai vòng — ngay sau một COMMIT hoàn tất; (c) khi mempool rỗng (nút chính nhàn rỗi).
- S2. Kích hoạt dừng theo mốc block thay vì mốc thời gian: dừng khi cụm đã xác nhận đủ 10 block (tham số KillAfterBlocks); thời gian tối đa chỉ là trần an toàn dự phòng.
- S3. Mỗi kịch bản lặp 5 lần; luân phiên vai trò nút bị dừng giữa primary và backup.
- S4. Đo: thời gian phát hiện, thời gian hoàn tất view-change, số block bỏ lỡ, thời gian phục hồi đầy đủ, và DDR của C4 vẫn nguyên vẹn sau phục hồi.
- S5. Lặp lại với ba cấu hình WATCHDOG_TIMEOUT_MS {4000, 8000, 16000} để vẽ quan hệ watchdog – recovery.
## 7.3 Kết quả kỳ vọng

Bảng 7: Kỳ vọng phục hồi theo vị trí dừng nút.

| **Kịch bản dừng** | **Cơ chế phát hiện** | **Kỳ vọng phục hồi** |
|---|---|---|
| Backup, giữa vòng | Timeout trong vòng | View-change hoàn tất; recovery < 2 × round timeout; primary không đổi |
| Primary, giữa vòng | Timeout trong vòng | View-change bầu primary mới; recovery < 2 × round timeout |
| Primary, giữa hai vòng | Watchdog/idle-detection | Recovery ≤ WATCHDOG_TIMEOUT_MS + thời gian một view-change (≤ ≈ 9 s với cấu hình 8 s); nếu vượt ngưỡng → ghi nhận là giới hạn liveness đã công bố. *Ghi chú 2026-10-18: "cấu hình 8 s" là giá trị cũ; `WATCHDOG_TIMEOUT_MS` đúng hiện tại là **15.000 ms** (Phụ lục A). Con số "≈ 9 s" ứng với 8 s nên không còn áp dụng; cập nhật sau khi đo lại. Công thức "≤ WATCHDOG_TIMEOUT_MS + một view-change" giữ nguyên.* |
| Mempool rỗng | — | Không sinh view-change giả; cụm giữ nguyên trạng thái (phân biệt nhàn rỗi và chết) |

Ngưỡng nghiệm thu: hai kịch bản trong-vòng phải phục hồi 5/5 lần; kịch bản giữa-hai-vòng phải đạt 5/5 với cơ chế phát hiện nhàn rỗi hoạt động đúng. Kết quả của kịch bản (b)/(c) quyết định phạm vi tuyên bố về view-change trong phần kết luận: chỉ tuyên bố đúng những cửa sổ đã được chứng minh.

# 8. E7 — Ranh giới khả diễn đạt trên công cụ phổ quát

> **Ghi chú (2026-10-18) — TẠM DỪNG E7 và B1 (§9.1) theo quyết định của user, làm sau.** Code đã được gỡ khỏi repo. Kết quả đo được trước khi dừng, cùng các lưu ý khi làm lại, nằm ở `requirement/v3.1/task_list.md`, mục T-31. Điểm chính: Semgrep (trên JS) và ArchUnit (trên slice Java) mã hóa được C2 và C3b, trái với kỳ vọng "Không" ở Bảng 8.

## 8.1 Mục tiêu

Thiết lập thực nghiệm ranh giới khả diễn đạt: ba điều kiện phụ thuộc-import (C1a, C1b, C3a) có mã hóa được trong các công cụ kiểm tra tuân thủ phổ quát hay không, và hai kiểm tra còn lại (C2, C3b) cùng bất biến thời gian chạy (C4) có vượt ra ngoài ngôn ngữ luật của các công cụ đó hay không.

## 8.2 Kịch bản

- S1. Mã hóa C1a, C1b, C3a lần lượt trong dependency-cruiser (luật forbidden cho từng lớp), Semgrep (mẫu cú pháp) và ArchUnit (bản slice Java thu nhỏ của kiến trúc); ghi số luật/dòng cấu hình, thời gian thiết lập và thời gian chạy.
- S2. Cố gắng mã hóa C2 (chỉ một hàm trong toàn bộ mã nguồn được phép gọi f_commit) và C3b (giới hạn mặt phương thức trên đối tượng được tiêm, không phân biệt được người nhận) trong cả ba công cụ; ghi lại nỗ lực và lý do kỹ thuật khi không khả thi (đối sánh theo tên phương thức không phân giải được định danh đối tượng nhận; tính phép gọi không đổi trên bất kỳ cạnh import nào).
- S3. Chạy bộ mutant M1–M4 (E2) qua từng công cụ: ghi phát hiện/bo qua cho từng lỗi.
- S4. C4 được phân loại ngoài phạm vi tĩnh từ đầu (bất biến liên nút); xác nhận bằng cách chạy toàn bộ công cụ trên mã nguồn đã tiêm M6/M7 — không công cụ nào phát hiện. *(M7 tạm bỏ đến khi PoC-BFT hoàn chỉnh — ghi chú dưới Bảng 3.)*
## 8.3 Kết quả kỳ vọng

Bảng 8: Ma trận phủ kỳ vọng: công cụ × tiêu chí (E7).

| **Tiêu chí** | **dependency-cruiser** | **Semgrep** | **ArchUnit** | **Khung đề xuất** |
|---|---|---|---|---|
| C1a/C1b | Mã hóa được | Mã hóa được | Mã hóa được | Kiểm được |
| C3a | Mã hóa được | Mã hóa được | Mã hóa được | Kiểm được |
| C2 — call-site đơn nhất | Không | Không (theo người nhận) | Không | Kiểm được |
| C3b — mặt phương thức trên đối tượng tiêm | Không | Không | Không | Kiểm được |
| C4 — thỏa thuận digest liên nút | Ngoài phạm vi tĩnh | Ngoài phạm vi tĩnh | Ngoài phạm vi tĩnh | Kiểm được (thời gian chạy) |

Ngưỡng nghiệm thu: hàng C1a/C1b/C3a đầy đủ cho cả ba công cụ; ba hàng dưới phải là Không/Ngoài phạm vi với lý do kỹ thuật được ghi lại (đối số về cặp chương trình bất khả phân biệt: hai chương trình cùng đồ thị import nhưng một tuân thủ, một vi phạm C2/C3b — mọi luật trên cạnh đều cho cùng phán quyết).

<br>

# 9. Thí nghiệm so sánh với baseline

Phần này thiết kế các thí nghiệm đối chiếu trực tiếp giữa khung kiểm chứng và ba nhóm baseline. Nguyên tắc chung: thiết kế cặp (paired) — cùng bộ lỗi, cùng khối lượng công việc, cùng phần cứng, cùng lượt chạy — để mọi chênh lệch phát hiện là do phương pháp, không do điều kiện. Mỗi baseline được cấu hình tốt nhất có thể bởi người thực hiện quen công cụ đó; công sức thiết lập được ghi nhận như một kết quả.

## 9.1 B1 — Đối chiếu với các công cụ kiểm tra tuân thủ phổ quát

> **Ghi chú (2026-10-18) — TẠM DỪNG cùng E7**, xem ghi chú đầu §8.

**Mục tiêu: định lượng chính xác những gì công cụ phổ quát bắt được và bỏ sót trên cùng bộ lỗi kiến trúc.**

- S1. Bộ lỗi dùng chung: mutant M1–M4 (lớp tĩnh) và M6–M7 (lớp thời gian chạy) từ E2, cùng baseline sạch; mỗi lỗi được tiêm độc lập 5 lần. *(M7 tạm bỏ đến khi PoC-BFT hoàn chỉnh — ghi chú dưới Bảng 3.)*
- S2. Baseline: dependency-cruiser với bộ luật tốt nhất từ E7; Semgrep với bộ mẫu tốt nhất; ArchUnit trên slice Java; khung kiểm chứng là đối tượng đo.
- S3. Đo cho từng công cụ: tỉ lệ phát hiện theo từng lỗi, FPR trên baseline sạch, công sức thiết lập (số luật, dòng cấu hình, giờ quy đổi), thời gian một lần kiểm.
- S4. Phân tích: chênh lệch tỉ lệ phát hiện giữa khung và từng baseline trên nhóm lỗi C2/C3b/C4 được kiểm nghiệm bằng McNemar trên cặp kết quả phát hiện/thất bại.
Bảng 9: Kỳ vọng so sánh B1 trên cùng bộ lỗi.

| **Khía cạnh** | **Baseline công cụ phổ quát** | **Khung kiểm chứng** |
|---|---|---|
| Lỗi lớp cấu trúc (M1, M3) | Phát hiện đầy đủ | Phát hiện đầy đủ (ngang bằng) |
| Lỗi call-site (M2) | 0 % — không đổi trên đồ thị import | 100 % (5/5 lần tiêm) |
| Lỗi method-surface (M4) | 0 % — tên phương thức không phân giải định danh đối tượng | 100 % (5/5 lần tiêm) |
| Lỗi thời gian chạy (M6, M7 — *M7 tạm bỏ*) | 0 % — ngoài phạm vi tĩnh | 100 % qua bộ kịch bản C4 |
| FPR trên baseline sạch | 0 | 0 |
| Công sức thiết lập | Đo được (luật/mẫu, giờ) | ≈ 270 LOC bộ phân tích, tái sử dụng liên ngôn ngữ ≈ 50 LOC/ngôn ngữ |
| Thời gian một lần kiểm | < 1 s | ≈ 8–30 ms |

## 9.2 B2 — Đối chiếu với cơ chế runtime có sẵn (AppHash như một tính năng giao thức)

**Mục tiêu: chứng minh giá trị gia tăng của việc nâng cơ chế xác minh digest từ 'tính năng của một giao thức cụ thể' lên 'bất biến có thể kiểm toán' — cùng cơ chế, khác cách đóng gói.**

- S1. Baseline là cấu hình mà trong đó digest được giao thức thực hiện nhưng không có định nghĩa metric, không có cổng CI, không có báo cáo theo tiêu chí và không có tài liệu hóa ranh giới bảo đảm; đối tượng đo là khung kiểm chứng với cùng kịch bản E5.
- S2. Sáu trục đối chiếu được chấm trên cùng dữ liệu chạy (bảng dưới).
Bảng 10: Đối chiếu theo trục giữa AppHash-nghề nghiệp như tính năng và bất biến kiểm chứng.

| **Trục** | **Tính năng giao thức (baseline)** | **Bất biến kiểm chứng (khung đề xuất)** |
|---|---|---|
| Định nghĩa metric | Ngầm trong mã giao thức | Công thức + ngưỡng nghiệm thu tường minh (mục 10) |
| Tích hợp CI-gate | Không — chỉ tồn tại khi giao thức chạy | Có; kiểm toán < 30 ms gắn pre-commit |
| Báo cáo/kiểm toán | Log runtime tự do | Kết quả JSON theo tiêu chí, truy vết lần chạy |
| Ranh giới bảo đảm | Không được tài liệu hóa | Bảng phát hiện/không phát hiện (threat model) |
| Tái đánh giá trên codebase khác | Thủ công, từng dự án | Chạy lại trực tiếp (E3) |
| Chi phí bổ sung | — | 0,28 ms/block (E4) — đã nằm trong ngân sách |

## 9.3 B3 — Đối chiếu với kiến trúc hợp nhất (collapsed)

**Mục tiêu: kết luận chi phí của tuân thủ kiến trúc so với thiết kế không có ranh giới, dùng lại thiết kế ba biến thể của E4.**

- S1. So sánh ghép cặp A↔C (cô lập chi phí C4) và C↔B (cô lập chi phí trừu tượng) trên cùng workload; mỗi biến thể 5 lần chạy. *Ghi chú 2026-10-18: đổi thành **10 lần chạy** theo quyết định của user. Với 5 lần, Wilcoxon ghép cặp exact hai phía có p nhỏ nhất là 0,0625 nên không thể đạt p < 0,05; với 10 lần, p nhỏ nhất ≈ 0,002.*
- S2. Kỳ vọng: chi phí tuân thủ quy về gần đúng chi phí digest (≈ 0,90 ms/block đầu-cuối; ≈ 0,28 ms/block thuần hàm); chi phí trừu tượng ≈ 0,011 ms/block — nhỏ hơn hai bậc so với RTT mạng tối thiểu; kết luận tuân thủ không tạo compromise hiệu năng đáng kể ở quy mô một tiến trình.
## 9.4 Tổng hợp kỳ vọng của cụm so sánh

Bảng 11: Tổng hợp lợi thế kỳ vọng sau B1–B3.

| **So sánh** | **Lợi thế kỳ vọng của khung kiểm chứng** |
|---|---|
| B1 — công cụ phổ quát | Phủ thêm ba lớp lỗi mà luật trên đồ thị import không thể hiện; cùng độ trễ bậc thấp hơn một |
| B2 — tính năng giao thức | Cùng cơ chế nhưng kiểm toán được: metric, CI-gate, ranh giới bảo đảm, tái đánh giá liên dự án |
| B3 — kiến trúc hợp nhất | Chi phí tuân thủ không đáng kể so với RTT mạng; p99 vẫn trong ngân sách 10 ms |

<br>

# 10. Tiêu chí đánh giá và phân tích thống kê

## 10.1 Định nghĩa metric

Tỉ lệ phát hiện phân kỳ (DDR) = N_reject,correct / N_diverge — số lần REJECT đúng chia cho tổng số sự kiện phân kỳ được tiêm.

Tỉ lệ dương giả (FPR) = N_reject,clean / N_clean — số lần REJECT phát sinh trên chạy sạch chia cho tổng số block được giám sát trong chạy sạch.

Các metric còn lại: detection latency (thời gian tiêm → bản ghi REJECT đầu tiên), audit time (một lượt kiểm toán đầy đủ), per-block overhead (digest và điều phối), mức đồng thuận gán lớp Cohen's κ, công sức port (LOC bộ tách import trên mỗi ngôn ngữ), effort thiết lập baseline (luật/mẫu/giờ).

## 10.2 Quy chế chạy và kiểm định

- Đo thời gian: tối thiểu 4 lần chạy độc lập × 80 vòng; CoV trong lượt < 5 % là điều kiện nhận số liệu; bắt buộc warm-up JIT cho mọi microbenchmark.
- Mạng: mỗi điều kiện 5 lặp; báo cáo trung bình ± KTC 95 %; kiểm định xu hướng Kendall τ theo từng trục; Kruskal–Wallis giữa các điều kiện; Wilcoxon ghép cặp cho B1/B3.
- Phát hiện nhị phân (E2, B1): McNemar trên cặp; báo cáo khoảng tin cậy Clopper–Pearson cho tỉ lệ phát hiện.
- Mức đồng thuận gán lớp: Cohen's κ, ngưỡng nghiệm thu 0,6; sai lệch phân xử bởi người thứ ba.
## 10.3 Bảng ngưỡng nghiệm thu tổng hợp

Bảng 12: Ngưỡng nghiệm thu theo từng trục đánh giá.

| **Trục** | **Chỉ số** | **Ngưỡng nghiệm thu** |
|---|---|---|
| Realizability (E1) | Vi phạm C1–C4; DDR/FPR; audit time | 0 vi phạm; 1,0 / 0,0; < 30 ms |
| Soundness (E2) | Đường chéo mutant; FPR | 7/7 (*6/6 trong lúc M7 tạm bỏ*); FPR = 0; ≥ 90 % chiến dịch mở rộng (lớp cấu trúc) |
| Generality (E3) | κ; số codebase có mục tiêu C2–C4 | κ ≥ 0,6; ≥ 1 codebase có đầy đủ mục tiêu |
| Overhead (E4) | Digest; dispatch; p99 biến thể A | ≈ 0,28 ms/block; < 200 ns; p99 < 10 ms |
| Runtime resilience (E5–E6) | DDR/FPR netem; recovery | 45/45 và FPR = 0; trong-vòng 5/5; giữa-hai-vòng ≤ watchdog + 1 view-change |
| Baseline (B1–B3) | Chênh lệch phát hiện; chi phí | McNemar có ý nghĩa trên nhóm lỗi C2/C3b/C4; chi phí tuân thủ ≈ chi phí digest |

# 11. Thứ tự thực hiện, hồ sơ chạy và rủi ro

## 11.1 Thứ tự và phụ thuộc

E1 (kiểm toán) → E7 (mã hóa công cụ) → E2 (mutant) → E4 (overhead) → E3 (codebase độc lập) → E5 (mạng thật) → E6 (chị lỗi nút) → B1–B3 (đối chiếu, dùng lại bộ lỗi và dữ liệu của các thí nghiệm trước). E1 là điều kiện tiên quyết: mọi thí nghiệm sau chỉ tiến hành khi kiểm toán sạch đạt kỳ vọng.

## 11.2 Hồ sơ chạy (run provenance)

- Mỗi lần chạy ghi: mã lần chạy, commit mã nguồn, cấu hình đầy đủ (env, netem, workload), thời điểm, và kết quả JSON theo tiêu chí. Mọi số liệu trích vào báo cáo phải truy vết được về đúng một lần chạy; số liệu từ các lần chạy không đạt preflight không được sử dụng.
- Kết quả tổng hợp do script aggregate tạo ra từ thư mục kết quả có dấu thời gian; không cộng thủ công.
## 11.3 Rủi ro đã nhận diện và phương án

Bảng 13: Rủi ro thi hành và phương án đối soát.

| **Rủi ro** | **Ảnh hưởng** | **Phương án** |
|---|---|---|
| Biến cấu hình không tới được container | Fault/netem không đúng như thiết kế; số liệu vô hiệu | Preflight PF-1/PF-3 bắt buộc; ghi log ARMED làm bằng chứng |
| qdisc cũ bị giữ lại giữa các lần chạy | Điều kiện mạng trộn lẫn giữa các ô thực nghiệm | Dùng tc qdisc replace bất biến (idempotent); PF-2 đối chiếu % thực tế |
| Dừng nút theo thời gian cố định | Kill trước khi có block; kịch bản không đại diện | Kích hoạt theo số block đã xác nhận (KillAfterBlocks) |
| Nhiễu đo thời gian (JIT, GC) | Sai lệch overhead | Warm-up bắt buộc; CoV gate; loại lượt lệch và ghi nhận |
| Gán lớp không nhất quán giữa người đánh giá | Kết quả E3 không tin cậy | Hai người gán độc lập + κ; phân xử người thứ ba |

# Phụ lục A. Tham số môi trường triển khai

Bảng 14: Tham số cấu hình chuẩn cho cụm bốn nút.

| **Nhóm** | **Tham số** | **Giá trị** |
|---|---|---|
| Runtime | Ngôn ngữ/phiên bản | Node.js v20.18.0 trên host (đo trong tiến trình, lần chạy 2026-10-18); từ 2026-10-24 host dùng v22.23.4; `node:22-alpine` trong container (bản gốc ghi: Node.js v22, container ≥ 16) |
| Phần cứng đo | CPU / RAM | Intel Core i5-12600K, 10 lõi / 16 luồng / 32 GB DDR4, không tiến trình cạnh tranh (bản gốc ghi: 8 nhân / 32 GB); nguồn: `docs/environment/moi-truong-trien-khai.md` |
| Topology | Số nút; mạng | 4 container; bridge 172.20.0.0/16 (node .11–.14) |
| Cổng | HTTP / P2P / metrics | 5000 (map 5001–5004) / 4000 / 6000 |
| Đồng thuận | Quorum | N = 4; 2f+1 = 3; ngưỡng weighted 2/3 khi bật trọng số (PoC-BFT — mới ở dạng khung, chưa triển khai; cờ `WEIGHTED_QUORUM_ENABLED = false`) |
| Bảo vệ liveness | Watchdog / heartbeat / check | **15.000 ms / 5.000 ms / 1.000 ms** (quét {4k, 8k, 16k} ở E6-S5). *Đã cập nhật 2026-10-18: bản gốc ghi 8.000 / 2.000 / 1.000 ms. Giá trị đúng theo `test/docker-cluster/docker-compose.yml` (`PBFT_WATCHDOG_TIMEOUT_MS` / `PBFT_HEARTBEAT_INTERVAL_MS` / `PBFT_WATCHDOG_CHECK_INTERVAL_MS`) và mặc định trong `src/config/global.js`; đây là giá trị thực chạy khi lấy dữ liệu paper (8000/2000 từng ghi trong compose nhưng sai tên biến nên không có tác dụng, xem O-03 trong `technicalPointImportant.md`).* |
| Mạng thực nghiệm | Lưới netem | Trễ {5, 15, 30} ms × mất gói {1, 2, 3} %; jitter 2–10 ms; 5 lặp/ô |
| Khối lượng công việc | Tải liên tục / benchmark pipeline | Giao dịch liên tục; 200 block × 10 tx cho E4 |
| Tiêm lỗi | Cơ chế | INJECT_APPHASH_FAULT_AT_BLOCK (mốc block; bắt buộc log ARMED) |
| Dừng nút | Cơ chế | KillAfterBlocks = 10; trần thời gian an toàn kèm theo |
