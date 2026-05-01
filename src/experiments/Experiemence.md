Trong quá trình chạy thử nghiệm, quá trình cấu hình PoC-BFT (Weighted Quorum) đã làm bộc lộ một luồng lỗi logic trong thuật toán đồng thuận của mã nguồn lõi mà chế độ PBFT đếm phiếu thông thường (Equal Weight) không phát hiện ra. Do đó, tôi đã phải can thiệp sửa mã nguồn lõi ở **1 file duy nhất bên ngoài thư mục experiments**.

Dưới đây là bảng tổng hợp và giải thích chi tiết các sửa đổi, cũng như toàn bộ tài liệu đặc tả thiết kế cho các kịch bản đánh giá Benchmark.

### 1. Tổng hợp File mã nguồn lõi đã sửa đổi

| File bị sửa đổi | Vị trí (Function) | Nội dung thay đổi | Lý do (Tác động cốt lõi) |
| :--- | :--- | :--- | :--- |
| `src/consensus/pbftService.js` | Hàm `propose()` | Sửa `new Set()` thành `new Set([this.nodeId])`. | Đảm bảo **Primary Node** (Node tạo khối) mặc định được tính điểm trọng số của nó vào pha PREPARE thay vì bị bỏ qua. |
| `src/consensus/pbftService.js` | Hàm `onPrePrepare()` | Thêm `this.prepareVotes.get(vsKey).add(senderId)` | Khi Backup Node nhận bản nháp lệnh (PRE-PREPARE) từ Primary, nó phải tự động ghi nhận phiếu bầu PREPARE của Primary vào mảng tính trọng số cục bộ. |
| `src/consensus/pbftService.js` | Hàm `onPrePrepare()` và Hàm `onPrepare()` | Thêm `this.prepareVotes.get(vsKey).add(this.nodeId)` và tương tự cho `commitVotes`. | **Self-voting fix**: Trước đây thiết kế mạng bỏ qua gửi tin nhắn cho bản thân `j===i`, nên node tự đánh rơi trọng số của chính mình khi tổng hợp `weightSum`. Phải tự cộng vote trước khi broadcast. |

*Hệ quả của bản vá:* Nếu không có các sửa đổi này, dù Node có chỉ số cống hiến (CS Score) cao đến đâu, phiếu bầu của nó cũng không được tính đúng vào khối lượng $> 66.6\%$, dẫn đến mạng đóng băng (Stall) ở pha PREPARE. Việc sửa đổi này làm cho Weighted PBFT hoàn thiện đúng giới hạn toán học của lý thuyết.

---

### 2. Thiết kế Phương pháp Thí nghiệm & Kịch bản Mô phỏng (Phase 4)

Dưới đây là đặc tả chi tiết 8 thí nghiệm (6 Câu hỏi nghiên cứu + 2 Kịch bản tấn công) đã được lập trình tự động trong thư mục `experiments/`.

#### RQ1: Độ trễ Đồng thuận (Consensus Latency)
*   **Mô tả:** Đánh giá xem việc sử dụng "Trọng số Cống hiến" (Weighted CS) có làm chậm mạng so với PBFT tiêu chuẩn (Đếm phiếu n=4, f=1 ngang bằng) hay không.
*   **Kịch bản mô phỏng:** Chạy một cluster mô phỏng cục bộ (tránh độ trễ HTTP) với 4 Validator Nodes. Node 0 và 1 được bơm pin (có lượng Deposit lớn) nên chiếm 80% trọng số hệ thống. Sinh liên tục 60 Block (Warmup loại 10 Block đầu).
*   **Tham số đo:** Thời gian thực thi `Date.now()` tính từ khi gọi `propose()` đến khi hàm `onBlockCommitted()` được kích hoạt trên các Nodes. Lấy giá trị Mean, Median (p50) và Tail latency (p95, p99).
*   **Kết quả kỳ vọng:** Độ trễ p50 của PoC-BFT (Trọng số) sẽ tương đương hoặc thậm chí nhỏ hơn đôi chút so với PBFT truyền thống do Primary có CS lớn thường quyết định ngay quorum mà không cần đợi phiếu từ các node có mạng chậm.

#### RQ2: Khả năng mở rộng Quy mô (TPS Scaling)
*   **Mô tả:** Đo năng lực xử lý giao dịch trên giây (TPS) khi tăng số lượng Validator Nodes để xem mạng có bị bão hòa nhanh chóng hay không.
*   **Kịch bản mô phỏng:** Thiết lập 3 mạng PBFT riêng biệt: `n=4` (mạng trạm nhỏ), `n=7` (mạng tầm trung), `n=10` (mạng liên quận). Tống vào Mempool một lô (batch) chứa 10 TX mỗi block.
*   **Tham số đo:** Tổng số khối tạo ra trên đơn vị milliseconds, sau đó suy diễn ra TPS = ($Blocks \times TX / \Delta t$).
*   **Kết quả kỳ vọng:** N=4 đạt mốc rất cao (~500+ TPS local). Tuy nhiên, vì BFT truyền tin theo cấp số nhân $\mathcal{O}(n^2)$, tỷ lệ TPS sẽ trượt dốc đồ thị vòng cung khi N tăng lên 7 và 10. Mốc N=10 dự kiến trụ lại quanh 100-150 TPS (so sánh tương đương với Besu QBFT).

#### RQ3: Độ trễ giao thức ẩn danh (Stealth Address Computation Overhead)
*   **Mô tả:** Kiểm tra thời gian mà mật mã đường cong Elliptic (ECDSA/ECDH) tiêu tốn cho việc sinh chìa khóa 1 lần (Stealth Address) để bảo vệ danh tính vị trí chủ xe.
*   **Kịch bản mô phỏng:** `secp256k1` sinh một khoá định dạng (sender account) và chạy 200 vòng lặp thực hiện mã hoá đường cong Elliptic (Derive Shared Secret & Pubkey One-time) trước khi đóng gói TX.
*   **Tham số đo:** `performance.now()` cho hàm `generateOTA()` (phía người gửi) và hàm dẫn xuất Private Key một lần (phía người nhận).
*   **Kết quả kỳ vọng:** Thời gian phải siêu hiển vi ($< 5 ms$ mỗi TX). Việc tính toán này sẽ chỉ loanh quanh dưới $1.0 ms$, chứng minh tính khả thi trên thiết bị nhúng On-Board Unit của EV.

#### RQ4: Khả năng hội tụ CS cho Node mới (CS Convergence Time)
*   **Mô tả:** Đo lường động lực học của việc "Cày cấp" (Farming CS) trong mạng: Mất bao lâu để 1 tân binh thăng tiến lên cấp Validator.
*   **Kịch bản mô phỏng:** Khởi động mạng 4 nodes với tổng CS là 10.0. Đưa Node số 5 (tân binh) vào mạng. Tại mỗi Block (hoặc phút mô phỏng), Node 5 ký gửi 1 viên pin dung lượng 100kWh. Thuật toán `DepositDuration` tích lũy thời gian.
*   **Tham số đo:** Chụp chớp nhoáng CS của Node 5 qua từng Block History, lập biểu đồ sự gia tăng phần trăm (CS Ratio %) đối chiếu với điểm mốc (Threshold) 10%.
*   **Kết quả kỳ vọng:** Tỷ lệ % CS sẽ theo đường cong tăng chậm rồi tuyến tính, phản ánh đúng triết lý "Đóng góp tài nguyên thật" thì mới có sức ảnh hưởng, chống lại việc tạo account khống sinh lời.

#### RQ5: Giao thức Trừng phạt Trạm gian lận (Slashing Efficacy TPR/FPR)
*   **Mô tả:** Cơ chế Trừng phạt (Slashing) có phản ứng đúng với "Lữ bố" (Trạm đổi pin gian lận tham số) mà không bắt nhầm "Người lương thiện" hay không?
*   **Kịch bản mô phỏng:** 
   - *Fraud Scenarios:* Station gửi Transaction đo lường cho viên ID #Bat01, cố tình giảm Lịch sử Sạc (Cycle Count) từ 100 xuống 99, 50, 0.
   - *Honest Scenarios:* Cycle Count giữ nguyên (đo lường định kỳ) hoặc tăng đúng tịnh tiến (sạc xong).
*   **Tham số đo:** Xuyên suốt L3 (Cross-contract execution), đo tỷ lệ $TPR$ (True Positive Rate: phát hiện đúng gian lận) và $FPR$ (False Positive Rate: Bắt nhầm).
*   **Kết quả kỳ vọng:** $TPR = 100\%$ và $FPR = 0\%$. Lõi blockchain dứt khoát reject (từ chối block) mọi dấu hiệu giảm vòng đời.

#### RQ6: Invariant Xác minh Tuổi thọ Pin Tĩnh (Monotonicity Check)
*   **Mô tả:** Chứng minh một tiên đề toán học khắt khe: Không một Node nào có thể qua mặt hệ thống để đồng thuận (Commit) một block chứa sự đảo ngược thời gian đối với sức khỏe vất lý của pin.
*   **Kịch bản mô phỏng:** Lọc riêng mảng ExecutionEngine. Inject cứng mã độc đánh xổ số bypass `cycleCount` vào AppHash trước khi tung vào Mempool. Nhồi thêm 1 block giả mạo (đã vi phạm invariant) vào chuỗi L1 Chain để thử ép mạng đồng bộ (Sync).
*   **Tham số đo:** ValidateSingleBlock & State Rebuilding. Theo dõi số lượng Error Exception ném ra.
*   **Kết quả kỳ vọng:** Cấu trúc bằng cớ chứng minh 100% nỗ lực tua lại đồng hồ Pin trên bộ xử lý Trạng thái (State Store) đều rớt mạng. Chuỗi L1 khi Load từ disk lên sẽ phát hiện và chặn chain không cho Sync tiếp.

#### Attack Scenario 1: Tấn công mạo danh (Sybil Attack)
*   **Mô tả:** Attacker tạo kịch bản 10 nodes ảo nhưng dùng chung 1 viên pin (thẻ NFT) duy nhất.
*   **Kịch bản mô phỏng:** 
   1. Case A (Hardware Binding Bật): Hệ thống lưu ownerNodeId độc quyền dựa trên seri vật lý.
   2. Case B (Vô hiệu Binding): Xóa đoạn mã trói buộc ID NFT vật lý, cho phép 10 nodes đồng khai báo sở hữu 1 NFT.
*   **Tham số đo:** Tổng trọng số CS tích lũy được sau mô phỏng của bộ 10 nodes đem đối chiếu với tổng thể.
*   **Kết quả kỳ vọng:** Nhờ có Smart Contract trói buộc NFT `({ ownerNodeId })`, Attacker nỗ lực tạo mạng 10 nodes cũng chỉ giữ được $CS = 1.0\times$ (phép toán chặn đứng rủi ro), vì NFT thuộc về node nào thì CS của pin chỉ ghi cho node đó.

#### Attack Scenario 2: Rửa khối lượng / Wash Trading
*   **Mô tả:** Giống trong DeFi, hacker spam giao dịch Deposit rồi Rent, Return 100 lần trong 1 giờ để làm giả mức độ hoạt động.
*   **Kịch bản mô phỏng:** Node A rải 1 TX deposit rồi nằm yên 1 tiếng. Node B luân chuyển cùng viên pin đó thành 100 TX Deposit-Rent-Return liên tiếp cũng trong 1 tiếng. Đo điểm NodeCS cuối vòng.
*   **Tham số đo:** Điểm cống hiến `NodeCS`.
*   **Kết quả kỳ vọng:** Điểm của Node B chỉ ngang với Node A (thậm chí hụt chút xíu do độ trễ transaction). Cấu trúc của PoC-BFT chỉ tính trọng số phần `DepositDuration` khi trạng thái pin là Nhàn Rỗi tại trạm sạc (`depositStatus === 'deposited' || 'returned'`), nên dù chẻ nhỏ khoảng thời gian này thành bao nhiêu TX cũng không làm Volume CS lớn lên. Lỗ hổng thao túng Volume bị khoá chặt.

 
### 🚀 Cách chạy toàn bộ hệ thống tự động
Bạn đã có file tổng hợp để chạy toàn bộ từ đầu đến cuối một lần duy nhất.
**Lệnh thực thi:**
```bash
node experiments/poc_bft_eval.js
```
*Ghi chú:* Khi chạy lệnh này, script sẽ lần lượt chạy từ RQ1 đến Wash Trading. Toàn bộ kết quả số liệu sẽ được in bảng đẹp ra console, đồng thời trích xuất data vào thư mục thư mục `experiments/results/` dưới định dạng JSON 

---

### 🟢 1. RQ1: Consensus Latency (Độ trễ Đồng thuận)
**Lệnh thực thi:**
```bash
node experiments/rq1_latency.js
```
**Các tham số có thể tuỳ chỉnh (ở đầu file):**
*   `ROUNDS = 60`: Số block (vòng) sẽ chạy.
*   `N_NODES = 4`: Chạy cụm mạng với 4 nodes chứng thực (f=1). Bạn có thể tăng lên 7, 10.
*   `NETWORK_LATENCY_MS = 0`: Độ trễ mạng delay (tính bằng milli-giây). Nếu bạn muốn giả lập mô trường Internet VANET thực tế, hãy chỉnh thành `50` hoặc `100`.

**Kịch bản mô phỏng:** 
Script khởi tạo 2 Network song song (trong bộ nhớ máy). Một mạng thiết lập cờ `useWeightedCS = true` (PoC-BFT), mạng kia `false` (PBFT gốc). Sẽ chạy liên tục các round, thu thập `latency` của từng block và gạt bỏ 10 block đầu tiên (warmup) để triệt tiêu nhiễu RAM/CPU lúc khởi động.
**Đầu ra:** Bảng ASCII báo cáo Mean, Lần thứ 50 (p50), (p95) và (p99). File `rq1_latency.json`.

---

### 🟢 2. RQ2: Scale TPS (Đo lượng giao dịch xử lý)
**Lệnh thực thi:**
```bash
node experiments/rq2_tps.js
```
**Các tham số có thể tuỳ chỉnh:**
*   `CLUSTER_SIZES = [4, 7, 10]`: Các quy mô mạng bạn muốn đo. Bạn có thể thêm `13`, `16` nếu máy tính cấu hình mạnh.
*   `ROUNDS = 25`: Số block được tạo cho mỗi quy mô.
*   `TX_PER_BLOCK = 10`: Càng cao thì throughput càng lớn, nhưng hãy cẩn thận vì Javascript single-thread có thể bị overhead.

**Kịch bản mô phỏng:** 
Thay vì chỉ sinh 1 TX rỗng, hàm `cluster.runRounds` tống 10 TXs vào cùng 1 block và nén nó lại. Sau đó lấy số Block nhân với TX này chia cho tổng thời gian trôi qua, chúng ta được chỉ số Throughput (Operations / giây).
**Đầu ra:** Bảng TPS theo % suy giảm khi Node tăng. File `rq2_tps.json`.

---

### 🟢 3. RQ3: Stealth Address Overhead (Độ trễ Bảo mật Ẩn danh)
**Lệnh thực thi:**
```bash
node experiments/rq3_stealth_overhead.js
```
**Các tham số có thể tuỳ chỉnh:**
*   `ITERATIONS = 200`: Số lần sinh khoá tàng hình ECDH. Tăng lên `1000` hoặc `5000` để có một mẫu quan sát thống kê tốt hơn cho biểu đồ mật độ (Density plot).

**Kịch bản mô phỏng:** 
Nó tải thư viện `@noble/secp256k1`.
Người gửi gọi hàm `stealth.generateOTA()` để sinh ra Pubkey che giấu vị trí.
Người nhận gọi hàm `stealth.derivePrivateKey()` để giải mã và nhận quyền sở hữu pin.
Đo bằng `performance.now()` ở độ phân giải nano-giây.
**Đầu ra:** Số millisecond tiêu tốn. File `rq3_stealth.json`.

---

### 🟢 4. RQ4: CS Convergence (Khả năng hội tụ CS cho lính mới)
**Lệnh thực thi:**
```bash
node experiments/rq4_cs_convergence.js
```
**Các tham số bổ trợ:** Không cần, mọi thứ được loop theo Block Index.

**Kịch bản mô phỏng:** 
Script khởi tạo mạng có *Node-0, Node-1, Node-2* có tài nguyên sẵn. Tân binh *Node-3* vừa bật máy, ban đầu $CS = 0\%$.
Kịch bản ép *Node-3* gọi giao dịch đẩy 2 viên Pin to (100kWh) vào Trạm, đổi Status thành `deposited`. Hàm giả lập cho thời gian trôi vòng quanh (`depositedAt` - quá khứ). Tại mỗi vòng lặp `computeNodeCS()` được kích hoạt lại.
**Đầu ra:** Mảng JSON `convergenceTracking` ghi lại theo từng Block: "Block 10: CS=2%, Block 20: CS=8%, Block K: CS=11%".  File `rq4_convergence.json`.

---

### 🟢 5. RQ5: Slashing & RQ6: Monotonic Invariants (Phát hiện Gian lận)
**Lệnh thực thi:**
```bash
node experiments/rq5_slashing.js
node experiments/rq6_invariant.js
```
**Kịch bản mô phỏng:** 
Ở đây chúng tay không xài PBFT nữa! Chúng ta test thẳng vào hợp đồng thông minh lõi L3 (SmartContract Engine).
Khởi tạo 1 thẻ pin với CycleCount = 100.
Vòng lặp ép 50 TX rác: cố set cycle Count bằng 99, 50, 0, số âm, chèn null. Lệnh mong chờ biến Result trả về là `Exception/Error`.
Vòng lặp ép 30 TX tử tế: Set cycle count bằng 105, 120, 150. Lệnh mong chờ Result ghi là `SUCCESS_STATE_PROCESSED`.
**Đầu ra:** Nếu tỷ lệ lạch mặt lừa đảo (True Positive) đạt 100% thì màn hình in Xanh. Tham số `validationMatrix` xuất ra thư mục results.

---

### 🟢 6. Attack Simulations (Sybil và Wash Trading)
**Lệnh thực thi:**
```bash
node experiments/attack_sybil.js
node experiments/attack_wash_trading.js
```
**Kịch bản mô phỏng:** 
*   **Sybil:** Setup `Node A` găm giữ Battery ID B01. Thuật toán cố gắng sinh ra `Node Ảo B, C, D...` và cũng gán `ownerNodeId` truy xuất vào `Battery B01`. Lệnh móc thẳng vào `BatteryStateStore` để hỏi. Store báo lỗi ràng buộc, ép các Node Ảo phải dùng hàm chia đều (Chia mảng CS thành nhiều mảng / n node). Suy ra Tổng bằng $1.0\times$.
*   **Wash Trading:** Khởi tạo thời mốc $T_{past} = NOW - 60 phút$.
Mô tả Node Legit "im lìm": Lịch sử deposit ghi mốc quá khứ.
Mô tả Node rác: Spawn các state transition thay đổi `Status` của xe: `deposited -> rented -> returned` bằng các hàm `applyStateChange()`. Do bộ quy tắc Cooperation Service lấy tổng `Math.max(Date.now() - timestamp_của_trang_thai_nằm_yên)`, nên dù có thực hiện bao nhiêu lệnh thì cái delta Delta Time này vẫn không vượt quá thực tại Toán Học. Ngay lập tức khoá lỗ hổng spam lượng TX để cày điểm. 


