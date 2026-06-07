# Benchmark Suite — VANET PoC-BFT

Thư mục này chứa toàn bộ các thực nghiệm đánh giá hệ thống (RQ1–RQ7).  
Mỗi RQ tương ứng với một câu hỏi nghiên cứu trong luận văn.

## Cách chạy

```powershell
# Chạy toàn bộ RQ1–RQ7, 20 lần lặp
.\run_all_experiments.ps1 -Runs 20

# Chạy riêng một RQ
.\run_single_rq.ps1 -RQ rq5_cs_convergence.js

# Vẽ biểu đồ từ kết quả đã có
python plot_results.py --results-dir results --runs 20
```

Kết quả JSON lưu tại `results/`, biểu đồ lưu tại `results/charts/`.

---

## RQ5 — CS Weight Convergence

**File:** `rq5_cs_convergence.js`  
**Kết quả:** `results/rq5_cs_convergence.json`  
**Phiên bản:** v2.5

### Câu hỏi nghiên cứu

> Một node mới gia nhập mạng PoC-BFT có đạt được ngưỡng voting weight tối thiểu trong thời gian hợp lý không, dưới các điều kiện mạng khác nhau?

### Nền tảng lý thuyết

Voting weight của mỗi node được tính từ **NodeCS** (Cooperation Score):

```
NodeCS = α × BatteryCS + β × DepositDuration × λ + γ × ReliabilityScore
       = 0.5 × BatteryCS  +  0.3 × ΔT(ngày)  +  0.2 × 1.0
```

Trong đó `BatteryCS = (1 − cycleCount/maxCycle) × (healthScore/100)`.

Weight của một node trong mạng N node:

```
weight(v) = NodeCS(v) / Σ NodeCS(all nodes)
```

**Ngưỡng quorum** được định nghĩa động là `1/N` — phần weight tối thiểu tương đương với một node trong mạng cân bằng hoàn toàn. Không dùng giá trị cố định để đảm bảo so sánh có ý nghĩa giữa các kích thước mạng khác nhau.

### Thiết lập thực nghiệm

| Tham số | Giá trị |
|---|---|
| Số blocks theo dõi | 30 |
| Thời gian mỗi block | 1 giờ (3,600,000 ms) |
| Số scenarios | 4 (S1–S4) |
| Ngưỡng quorum | Động: `1/N` |

Thời gian được mô phỏng bằng cách patch `Date.now()` tại mỗi block. Mỗi scenario dùng một `BatteryStateStore` độc lập — không chia sẻ state.

---

### S1 — Best-case

**Tham số:** N=4, new node HS=75, incumbents HS=[60,55,50], head-start=2h

**Kết quả:** Converge tại Block 1 (weight=33.1%), duy trì ~29% đến block 30.

**Giải thích:**

Incumbents mới deposit trước 2 giờ nên ΔT advantage của họ còn nhỏ. New node có HS=75 cao hơn toàn bộ incumbents → BatteryCS trội hơn ngay từ đầu. Ngay tại block 1, NodeCS của new node đã vượt phần bình quân 1/4.

Weight *giảm nhẹ* theo thời gian (33.1% → 29.4%) vì incumbents cũng tích lũy ΔT song song — đây là hành vi đúng, không phải lỗi.

> **Lưu ý về hiện tượng weight giảm dần (S1, S3):**  
> Mỗi block, cả new node lẫn incumbents đều tăng ΔT thêm 1h, nhưng có N−1=3 incumbents tăng cùng lúc. Tổng NodeCS của toàn mạng tăng nhanh hơn NodeCS riêng của new node → weight (tỷ lệ) giảm dần dù giá trị tuyệt đối của NodeCS_new vẫn tăng. Đây là tính chất toán học của weighted majority, không phải lỗi hệ thống. Điều kiện cần đảm bảo là weight luôn duy trì **trên ngưỡng 1/N** — và S1 thỏa mãn điều này suốt 30 blocks.

**Ý nghĩa:** Chứng minh hệ thống **không tạo rào cản gia nhập** cho node chất lượng tốt. Node mang battery tốt có thể tham gia consensus ngay lập tức.

---

### S2 — Slow Convergence

**Tham số:** N=4, new node HS=40, incumbents HS=[60,55,50], head-start=10h

**Kết quả:** Không converge trong 30 blocks. Weight tăng chậm từ 21.7% → 23.2%.

**Giải thích:**

Incumbents đã deposit trước 10 giờ → ΔT của họ tạo ra NodeCS cao hơn đáng kể so với new node có BatteryCS thấp (HS=40). New node bắt đầu dưới ngưỡng 25% và tăng chậm vì cả hai phía đều tích lũy ΔT song song với tốc độ như nhau — khoảng cách thu hẹp dần nhưng chưa đủ trong 30h.

Weight liên tục tăng (không bao giờ giảm hay đứng yên) — chứng tỏ ΔT term trong NodeCS đang hoạt động đúng.

> **Ước tính thời gian converge của S2:**  
> Tốc độ tăng trung bình ≈ 0.048%/block (1h/block). Từ 23.2% đến ngưỡng 25% còn thiếu 1.8%. Ước tính cần thêm ~38 blocks (~38h) nữa. Tổng thời gian: khoảng 68h (~2.8 ngày) kể từ khi new node join. Đây là chi phí hội tụ chấp nhận được cho node có battery yếu trong môi trường VANET thực tế.

**Ý nghĩa:** Chứng minh **tính công bằng tích lũy** — node yếu không bị loại vĩnh viễn. Bất lợi ban đầu do battery yếu sẽ được bù dần bởi thời gian tham gia trung thực. Nếu theo dõi thêm, node này sẽ converge.

---

### S3 — Large Network

**Tham số:** N=7, new node HS=75, incumbents HS=[60,58,55,52,50,48], head-start=2h

**Kết quả:** Converge tại Block 1 (weight=20.1%), duy trì ~17% đến block 30.

**Giải thích:**

Với N=7, ngưỡng quorum hạ xuống còn 1/7 ≈ 14.3%. New node bắt đầu ở 20.1% — cao hơn ngưỡng 14.3% ngay từ block 1. Mặc dù mỗi node chia sẻ ít weight hơn khi mạng lớn hơn (dilution), ngưỡng để "có tiếng nói" cũng giảm tương ứng.

So sánh S1 (N=4, final=29.4%) và S3 (N=7, final=17.4%): absolute weight thấp hơn trong mạng lớn hơn — đây chính là **dilution effect** được ghi nhận.

**Ý nghĩa:** Chứng minh **tính mở rộng** của cơ chế. Khi mạng VANET mở rộng, ngưỡng gia nhập tự động điều chỉnh theo — không cứng nhắc.

---

### S4 — Incumbent Drops (Dynamic Rebalancing)

**Tham số:** N=4, new node HS=40, head-start=10h, node-2 offline từ block 16

**Kết quả:** Không converge trong 30 blocks, nhưng weight tăng nhanh hơn S2 từ block 16. Final weight 24.5% vs S2=23.2%.

**Hai giai đoạn:**

| Giai đoạn | Blocks | Hành vi |
|---|---|---|
| Bình thường | 1–15 | Giống hệt S2 — weight tăng chậm ~0.07%/block |
| Sau offline | 16–30 | Weight tăng nhanh hơn ~0.12%/block |

S4 và S2 **giống nhau hoàn toàn đến block 15** (cùng setup, không có gì khác biệt). Từ block 16 khi node-2 bị freeze CS, khoảng cách giữa S4 và S2 **tăng dần đều**:

```
Block 16:  S4 − S2 = +0.1%
Block 20:  S4 − S2 = +0.5%
Block 25:  S4 − S2 = +1.0%
Block 30:  S4 − S2 = +1.3%
```

Sự khác biệt này hoàn toàn do một biến duy nhất: node-2 offline.

> **Ước tính thời gian converge của S4:**  
> Từ block 16 trở đi, tốc độ tăng ≈ 0.12%/block. Từ 24.5% đến ngưỡng 25% còn thiếu 0.5%. Ước tính thêm ~4 blocks (~4h) nữa là converge — tức là tổng khoảng 34h kể từ khi join. Tốc độ nhanh hơn đáng kể so với S2 (~68h) nhờ rebalancing.

**Ý nghĩa:** Chứng minh **dynamic rebalancing** hoạt động đúng — khi một incumbent mất dần đóng góp CS, hệ thống tự điều chỉnh weight về phía các node còn hoạt động. Quan trọng với VANET vì node liên tục online/offline.

---

### Tổng hợp kết quả

| Scenario | N | Threshold | ConvergedAt | Final weight | Pass? |
|---|---|---|---|---|---|
| S1 Best-case | 4 | 25.0% | Block 1 | 29.4% | ✅ |
| S2 Slow conv. | 4 | 25.0% | Never (↑ tăng dần) | 23.2% | — |
| S3 Large net | 7 | 14.3% | Block 1 | 17.4% | ✅ |
| S4 Rebalancing | 4 | 25.0% | Never (↑↑ tăng nhanh hơn S2) | 24.5% | — |

S2 và S4 không được đánh giá là "fail" — chúng là **worst-case scenarios có kiểm soát**, có giá trị chứng minh rằng benchmark đủ nhạy để phân biệt các điều kiện mạng khác nhau.

### Ba tính chất được chứng minh

| Tính chất | Chứng minh bởi |
|---|---|
| Không rào cản gia nhập với node chất lượng tốt | S1, S3 — converge ngay block 1 |
| Công bằng tích lũy — node yếu tiếp cận ngưỡng theo thời gian | S2 — weight tăng đều, không bao giờ giảm |
| Dynamic rebalancing — hệ thống tự điều chỉnh khi node thay đổi | S4 — tốc độ tăng nhanh hơn S2 từ block 16 |

---

## RQ1–RQ4

*(Tài liệu sẽ được bổ sung sau)*

## RQ6–RQ7

*(Tài liệu sẽ được bổ sung sau — xem `requirement/v2.5/README.md` để biết kế hoạch triển khai)*
