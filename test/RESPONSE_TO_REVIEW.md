# Phản hồi review — testv4 & main.tex

Tài liệu này ánh xạ từng điểm trong `review.txt` (và gợi ý trong `Improve1.txt`)
sang thay đổi cụ thể đã thực hiện trong artifact `testv4` và bài báo `main.tex`.

---

## 1. C1 — Định nghĩa rộng hơn metric (lateral violation)

**Review:** Định nghĩa C1 bao gồm cả "lateral violation" (rò rỉ trách nhiệm ngữ
nghĩa) nhưng metric chỉ đo import → mismatch.

**Gợi ý (Improve1):** thu hẹp định nghĩa, hoặc tách C1a/C1b.

**Đã làm:** Tách thành **C1a** (structural dependency integrity — ma trận phụ
thuộc tam giác dưới) và **C1b** (responsibility-leakage *proxy* dựa trên import:
không module tầng dưới L0/L1/L2 nào import module L3 cụ thể). Bài báo nói rõ
rằng phát hiện rò rỉ trách nhiệm ngữ nghĩa **nằm ngoài phạm vi** và C1b chỉ là
proxy dựa trên import, không phải phân tích ngữ nghĩa.
- `analyzer.js`: đánh giá C1a và C1b riêng biệt, báo cáo trong `audit_results.json`.

## 2. C2 — Claim "đúng một hàm mutate state" nhưng chỉ đếm call-site; quá nhiều file được phép

**Review:** Định nghĩa nói "exactly one function mutates state" nhưng metric chỉ
đếm call-site; analyzer cho phép quá nhiều file (pbftNode, pbftService,
blockchainNode, executionEngine).

**Gợi ý:** hoặc tăng evidence (AST write-set / runtime instrumentation /
capability), hoặc hạ claim xuống "absence of unauthorized direct commit
invocations".

**Đã làm:** Hạ claim đúng như gợi ý, **kèm** một bằng chứng bổ sung:
- Tập được phép thu hẹp còn **`{executionEngine.js (định nghĩa), pbftNode.js
  (caller duy nhất)}`** — xác minh từ source thật: `finalizeBlock` được định
  nghĩa ở `src/execution/executionEngine.js` và chỉ được gọi ở
  `src/node/pbftNode.js`. pbftService/blockchainNode **không** gọi (chỉ có
  comment).
- Thêm **write-set proxy**: kiểm tra không module nào ngoài L3 gọi trực tiếp các
  API mutate state-store (`applyStateChange`/`applyBlock`).
- Bài báo nêu rõ: tính duy nhất đầy đủ (full uniqueness) qua AST/runtime là
  *future work*.

## 3. C3 — Định nghĩa "interface isolation" nhưng metric chỉ kiểm tra vắng import

**Review:** Định nghĩa nói "exclusively through abstract interface" nhưng metric
chỉ kiểm tra vắng import trực tiếp.

**Gợi ý:** đổi định nghĩa cho khớp metric, hoặc tăng metric (whitelist method
surface / proxy enforcement / typed contract).

**Đã làm:** Cả hai hướng:
- Định nghĩa C3 đổi thành "vắng import cụ thể trực tiếp qua biên L2–L3" + xác
  nhận bề mặt phương thức; tính độc quyền hành vi (behavioural exclusivity) ghi
  rõ ngoài phạm vi.
- Metric thêm **kiểm tra method-surface whitelist**: mọi lời gọi L2→L3 chỉ nằm
  trong `{processProposal, finalizeBlock}` (`analyzer.js`, trường
  `c3.surfaceViolations`).

## 4. C4 — DDR/FPR theo kịch bản nhưng trình bày như completeness proof

**Review:** DDR/FPR là scenario-based nhưng dễ bị hiểu là chứng minh đầy đủ.

**Gợi ý:** viết trung thực "validated over 19 deterministic divergence scenarios".

**Đã làm:** Bài báo và artifact đều ghi rõ đây là **bằng chứng phủ kịch bản, KHÔNG
phải completeness proof**: 19 kịch bản tất định (13 divergence trên 5 trục +
6 control sạch), DDR=1.0, FPR=0.0.

---

## 5. Các điểm Mục IV (thực nghiệm)

### (c) C4 HARDCODED PASS — điểm yếu lớn nhất
**Đã sửa triệt để.** `analyzer.js` không còn ghi cứng `totalScenarios:19, DDR:1.0`.
Thay vào đó, **`c4_scenario_runner.js`** (script mới, trung tâm) chạy
**ExecutionEngine + BatteryStateStore THẬT** từ `./src`, sinh 19 kịch bản và
tính DDR/FPR thực, ghi `results/c4_scenario_logs.json`. `analyzer.js` chỉ **đọc**
file này; nếu chưa chạy, C4 báo "NOT RUN" thay vì giả PASS.

### (b) RQ2 không reproducible (zip thiếu src/)
**Đã sửa.** Bundle nguyên `src/` (46 module) vào artifact. `analyzer.js`
self-contained (`SRC_DIR=./src`), audit tái lập chỉ từ artifact.

### (a) RQ1 hẹp
Bổ sung **nine-case robustness battery** (`extended_mutation_runner.js`), gồm cả
biến thể né-tránh-khoảng-trắng.

### (e) M-C2-Spacing FAIL nhưng gắn nhãn True Positive
**Đã sửa.** Matcher whitespace-robust: chuẩn hoá `\s+`→space rồi khớp
`/\.\s*finalizeBlock\s*\(/`. Tất cả 9 ca robustness PASS (bao gồm ca né khoảng
trắng trước đây fail).

### (d) Versioning dirty
**Đã đồng bộ toàn bộ:**
- Overhead (RQ3) — **đo lại theo giao thức thống kê chặt chẽ:** không còn báo
  cáo một con số trần. `rq3_overhead.js` nay lấy mẫu từng lần băm appHash
  (**10 lần lặp × 3.000 mẫu = 30.000 mẫu gộp**, sau warm-up 2.000 lần) và báo
  cáo đầy đủ: mean **0.356 ms**, median 0.340 ms, **IQR 0.033 ms** (độ phân tán
  bền vững), std 0.063 ms, p95 0.446 ms, **p99 0.610 ms**. Độ ổn định của trung
  bình giữa các lần chạy: mean = 0.356 ± 0.010 ms (**CV của trung bình ≈ 2.7%**)
  → trả lời trực tiếp "chạy bao nhiêu lần / có giống nhau / độ lệch chuẩn".
  Std (0.063) lớn hơn IQR do đuôi phải thưa từ GC/scheduling; đã nêu rõ con số
  tuyệt đối phụ thuộc phần cứng, điểm vững chắc là **biên độ an toàn** (p99 vẫn
  ~16× dưới ngân sách 10 ms).
- **Bỏ con số p99 = 2.86 ms** trong bản cũ: nó là literal không có script nào
  sinh ra (và mâu thuẫn với mean ~0.36 ms). Thay bằng p99 đo thật = 0.610 ms.
- Tách bạch tất định vs ngẫu nhiên: RQ1/RQ2/C4 là **tất định** (chạy lại cho kết
  quả bit-identical, không có phương sai); chỉ RQ3 (thời gian) là ngẫu nhiên nên
  mới cần thống kê.
- analyzer LOC: bài báo ghi "≈ 270 lines" (khớp thực tế).
- inter-layer edges: **38** (sửa từ 34 sai) — số đo thực từ source.
- RQ numbering: script là `rq3_overhead.js`, nhãn "RQ3" (khớp bài báo); README
  mô tả RQ1–RQ3 (bỏ nhầm lẫn RQ1–RQ7).
- Conclusion: "**four** anti-example mutants" (sửa từ "six" sai) + nine-case
  robustness battery.

---

## Thứ tự chạy pipeline (đã kiểm chứng)

> **Cập nhật 2026-06-22:** các script đã được tổ chức lại vào `rq1/`, `rq2/`,
> `rq3/` (xem `test/README.md` mục "Layout"). Lệnh dưới đây là đường dẫn hiện
> tại; nội dung tường thuật phía trên giữ tên file gốc tại thời điểm review.

```
node rq1/mutation_runner.js
node rq1/extended_mutation_runner.js
node rq2/c4_scenario_runner.js      # phải chạy trước analyzer
node rq3/rq3_overhead.js            # phải chạy trước analyzer
node rq2/analyzer.js
```
Kết quả: 46 module, 38 inter-layer edges, C1a/C1b/C2/C3/C4 đều PASS; C4 19 kịch
bản (13 div + 6 clean) DDR=1.0 FPR=0.0; 9/9 robustness PASS; overhead mean 0.356 ms (p99 0.610 ms, CV của trung bình 2.7%).
