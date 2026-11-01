# v3.1 Task List

**Mục tiêu:**
1. Sửa các vấn đề còn mở O-01…O-15 trong [`docs/project-docs/technicalPointImportant.md`](../../docs/project-docs/technicalPointImportant.md).
2. Chuẩn bị bộ thực nghiệm bổ sung theo [`Bo-sung-thuc-nghiem.md`](Bo-sung-thuc-nghiem.md).
3. (Bổ sung 2026-10-21 … 24) Xử lý nhận xét phản biện về PBFT và lưu trữ: NEW-VIEW (O-18), lưu trạng thái đồng thuận (O-22), liveness §4.5.2 / §6.1 (O-26, O-27), giao dịch "đầu độc" (O-28), lưu trữ atomic → SQLite (O-19 … O-21, T-57). Tổng hợp cho paper: [`cap-nhat-paper-v3.1.md`](cap-nhat-paper-v3.1.md).

**Phiên bản trước:** v3.0 (commit `2719f1d`)
**Ngày:** 2026-10-18
**Cập nhật lần cuối:** 2026-10-24

---

## Bước 0 — Yêu cầu

- [x] **T-01** Chuyển `Bo-sung-thuc-nghiem.docx` sang [`Bo-sung-thuc-nghiem.md`](Bo-sung-thuc-nghiem.md) (đủ 11 mục, phụ lục A, 14 bảng).
- [x] **T-02** Ghi các phần cần netem để chạy ở máy khác: [`netem-runs.md`](../phase2/netem-runs.md) (E5, E6, B2, PF-2; yêu cầu máy; checklist mỗi lần chạy; những gì cần mang về).
- [x] **T-03** Chốt 6 điểm lệch giữa tài liệu thực nghiệm và code (ghi chú ngay trong [`Bo-sung-thuc-nghiem.md`](Bo-sung-thuc-nghiem.md)):
  - [x] 39 cạnh: Bảng 2 sửa 38 → 39, kèm danh sách đủ 39 cạnh (cạnh thêm số 25: `node/pbftNode → service/cooperationService`); chú thích trong `test/rq2/analyzer.js`.
  - [x] "Ngưỡng weighted 2/3" ở Phụ lục A thuộc PoC-BFT: giữ nguyên, ghi chú PoC mới ở dạng khung, chưa triển khai.
  - [x] Số kỳ vọng: giữ nguyên, ghi chú có thể thay đổi vì mã nguồn đã đổi.
  - [x] Cấu hình máy: lấy từ `docs/environment/moi-truong-trien-khai.md`; sửa §1.3 và Phụ lục A (bản gốc ghi "Node.js v22, 8 nhân", thực tế host Node v20.18.0, i5-12600K 10 lõi / 16 luồng).
  - [x] C5 / C6: "C6" là gõ nhầm của C5 (user xác nhận); đã sửa ở tiêu đề và RQ1.
  - [x] M7: **tạm bỏ**, triển khai sau khi PoC-BFT hoàn chỉnh; ngưỡng đường chéo E2 tạm hiểu là 6/6 (M1–M6).
  - [x] Số liệu lệch với cấu hình hiện tại: Phụ lục A cập nhật watchdog/heartbeat/check thành 15.000 / 5.000 / 1.000 ms (bản gốc 8.000 / 2.000 / 1.000); Bảng 7 ghi chú "≈ 9 s với cấu hình 8 s" không còn áp dụng.

## Bước 1 — Sửa mã nguồn (mục O)

| Task | Mục | Thay đổi | File |
|---|---|---|---|
| ✅ **T-04** | O-07 (Critical) | Khối nhận qua gossip `NEW_BLOCK` không được nối trực tiếp; khối có `index` ≥ độ dài chuỗi chỉ kích hoạt `_catchUpFromPeers()` (verify ECDSA `commitProofs`, nối qua `finalizeBlock`) | `node/pbftNode.js` |
| ✅ **T-05** | O-02 | Khóa ECDSA của node lưu ở `data/<id>/node-key.json` và dùng lại khi khởi động (`_loadOrCreateNodeKey`); file hỏng thì đổi tên `.invalid-*` và sinh khóa mới | `node/pbftNode.js`, `.gitignore` |
| ✅ **T-06** | O-08 | Bắt kịp view: ≥ f+1 validator có thông điệp đã ký ở view cao hơn thì chuyển view (`_noteHigherView`, `_enterView`; Castro & Liskov §4.5.2) | `consensus/pbftService.js` |
| ✅ **T-07** | O-13 | Quorum q = ⌈(n+f+1)/2⌉ cho PREPARE, COMMIT, VIEW-CHANGE, prepared cert, sync (= 2f+1 khi n = 3f+1) | `consensus/pbftService.js`, `core/blockchain.js` |
| ✅ **T-08** | O-15 (mới) | `startWatchdog()` đặt lại mốc im lặng; trước đây cả cụm đổi view lúc khởi động khi `WATCHDOG_TIMEOUT_MS` ngắn hơn khoảng chờ khởi động (thấy với 4000 ms; ảnh hưởng E6-S5) | `consensus/pbftService.js` |
| ✅ **T-09** | O-09 | Trạm gossip giao dịch pin (`_submitStationTx`); mempool và ví nhận `amount = 0` khi có `txType` | `node/stationNode.js`, `routes/battery.js`, `routes/station.js`, `core/sortedMempool.js`, `service/walletService.js` |
| ✅ **T-10** | O-05 | Router `/wallet` dùng chung `WalletService` của node | `routes/wallet.js`, `node/blockchainNode.js` |
| ✅ **T-11** | O-12 | `_isSelfPeer`: hostname `node<id>` hoặc loopback cùng port; dùng cho cả 4 chỗ lọc peer | `node/pbftNode.js` |
| ✅ **T-12** | O-10 | `logger.setLogLevel`; `--log-level` có tác dụng | `utils/logger.js`, `node/pbftNode.js` |
| ✅ **T-13** | O-01 | Chỉ bọc `{url}` khi peer là chuỗi | `node/blockchainNode.js` |
| ✅ **T-14** | O-03, O-04 | Compose đặt `PBFT_HEARTBEAT_INTERVAL_MS` / `PBFT_WATCHDOG_TIMEOUT_MS` / `PBFT_WATCHDOG_CHECK_INTERVAL_MS` (mặc định 5000/15000/1000 ms theo docker2o); chuyển `INJECT_APPHASH_FAULT_MODE` vào container | `test/docker-cluster/docker-compose.yml` |
| ✅ **T-15** | O-06 | `.gitignore` cho phép `test/docker-cluster/package-lock.json`; thêm `**/node-key.json` | `.gitignore` |
| ✅ **T-16** | — | Đồng bộ `test/rq2/src/` = `src/` | `test/rq2/src/` |

Không sửa:
- **O-11** (quorum trọng số không an toàn nếu bật): để nguyên theo quyết định của user; cờ `WEIGHTED_QUORUM_ENABLED` vẫn `false`.
- **O-14** (chứng chỉ CS tự cấp): chỉ ghi nhận, chỉ ảnh hưởng PoC.
- **O-16** (`PBFT_VIEW_TIMEOUT_MS` bị `--view-timeout` mặc định che khi chạy bằng `pbftNode.js`): để nguyên theo quyết định của user; giá trị thực chạy vẫn là 5000 ms.

## Bước 2 — Test

- [x] **T-17** Thêm 5 file unit test, đặt tên theo chức năng:

  | File | Số test | Kiểm |
  |---|---|---|
  | `pbftService.viewSync.test.js` | 5 | O-08 |
  | `pbftService.quorumSize.test.js` | 1 | O-13 |
  | `sortedMempool.contractTx.test.js` | 2 | O-09 |
  | `logger.level.test.js` | 1 | O-10 |
  | `walletRoute.sharedService.test.js` | 1 | O-05 |

- [x] **T-18** `npm test`: **92 / 92 pass**.

## Bước 3 — Kiểm chứng

- [x] **T-19** Chạy 4 tiến trình node thật trên máy (peer `localhost:<port>`, watchdog 4 s, chạy ở bản sao tạm):
  - cả 4 node commit cùng chuỗi (O-12);
  - không đổi view lúc khởi động (O-15);
  - khối giả bơm qua `POST /gossip/blocks` không lên node nào (O-07);
  - kill primary thì cụm sang view 1;
  - node khởi động lại giữ nguyên public key (O-02), tự `VIEW SYNC` từ view 0 lên view 1 và commit các khối tiếp theo (O-08).
- [x] **T-20** `test/rq2/analyzer.js` (bản sao tạm): 46 module, **39 cạnh liên tầng**, C1–C3 = 0 vi phạm.
- [x] **T-21** `test/rq2/c4_scenario_runner.js` (bản sao tạm): 19/19 kịch bản, DDR 1.000, FPR 0.000.
- [x] **T-22** `test/rq1/mutation_runner_real.js` (bản sao tạm): 6/6 khớp kỳ vọng.
- [x] **T-23** `test/rq3/rq3_overhead.js` (bản sao tạm): PASS (0,39 ms/block; worst-case 0,69 ms so với ngân sách 10 ms).
- [ ] **T-24** Build và chạy cụm Docker từ `test/docker-cluster/`. Cần máy có netem, xem [`netem-runs.md`](../phase2/netem-runs.md).

## Bước 4 — Tài liệu

- [x] **T-25** `technicalPointImportant.md`: trạng thái O-01…O-15, thêm O-14, O-15.
- [x] **T-26** `architecture.md` (§4 cây test, §8.3 quorum, §8.4 bắt kịp view và mốc watchdog, §8.9 `NEW_BLOCK` và khóa node), `api_reference.md` (`POST /gossip/blocks`, giao dịch pin, `requiredVotes`), `data-flow-diagrams.md` (bỏ "broadcast NEW_BLOCK" sau commit, vốn đã sai từ v3.0), `project_design_report.md` (changelog, L8).

## Bước 5 — PoC-BFT (thử rồi bỏ)

- [x] **T-27** Thử quorum theo voting power số nguyên cho PoC-BFT, rồi **reset toàn bộ** theo quyết định của user.
  - Lý do bỏ: với n = 3f+1 và trần mỗi node < 1/3, kết quả trùng 2f+1 phiếu; diff lớn.
  - Thiết kế và lỗi bắt buộc phải tránh khi làm lại (snapshot giả mạo qua prepared cert / sync) được ghi trong memory của Claude, không có trong repo.

## Bước 6 — Thực nghiệm bổ sung (theo `Bo-sung-thuc-nghiem.md` §11.1)

Thứ tự theo tài liệu: E1 → E7 → E2 → E4 → E3 → E5 → E6 → B1–B3.
Mã thực nghiệm mới nằm ở `test/experiments/`. Kết quả mỗi lần chạy nằm ở `test/results/runs/<runId>/`, gồm `provenance.json` và các JSON theo tiêu chí. Các file kết quả cũ trong `test/results/` không bị ghi đè.

**Lần chạy hiện hành:** `E1-20261018T114843Z`, `E2-20261018T114841Z`, `E4-20261018T114848Z`. Các thư mục cũ hơn đã bị thay thế:
- `E1-20261018T111252Z`: trước khi tách test cho C5;
- `E2-20261018T090909Z`, `E2-20261018T112812Z`, `E2-20261018T112843Z`: mutant M4 sai cú pháp;
- `E4-20261018T110838Z`: B3 mới có 5 lần chạy.

- [x] **T-28** Hạ tầng chung:
  - [x] Hồ sơ chạy: [`test/experiments/lib/provenance.js`](../../test/experiments/lib/provenance.js). Ghi mã lần chạy, commit, nhánh, trạng thái dirty, cấu hình (mỗi tham số kèm nguồn) và cấu hình máy: bảng chính thức ở `docs/environment/moi-truong-trien-khai.md` §2, cộng giá trị đọc lúc chạy.
  - [x] Preflight PF-1…PF-4: [`test/docker-cluster/scripts/preflight.ps1`](../../test/docker-cluster/scripts/preflight.ps1). Đã kiểm cú pháp; **chưa chạy thử** vì cần máy có netem (T-34).
- [x] **T-29** E1, [`test/experiments/e1-audit-timing.js`](../../test/experiments/e1-audit-timing.js). Lần chạy `E1-20261018T114843Z`:
  - 46 module, 39 cạnh; C1a/C1b/C2/C3a/C3b/**C5** = 0 vi phạm; C4 19/19, DDR 1,000, FPR 0,000.
  - Thời gian kiểm toán C1–C4 (4 × 80 vòng): trung bình 14,4 ms, max 39,2 ms. Cổng CI < 30 ms: theo trung bình đạt, theo max không đạt.
  - **CoV của cả 4 lượt từ 7,4 đến 20,5 %**, không đạt điều kiện < 5 % (§10.2).
  - Theo từng pha (ms, trung bình): dựng đồ thị 9,6; C2 4,3; C5 2,6; C4 0,44; C3b 0,05; C1a, C1b, C3a < 0,01.
  - Phải sửa nhỏ để đo được: analyzer chạy từng tiêu chí thành một pha riêng (`auditSrcDir(srcDir, { timings })`), thêm `auditTestDir` (C5); runner C4 export `evaluateScenarios(srcDir)`. Đã so: analyzer và runner C4 cho đúng JSON và output như bản cũ trên cùng mã.
- [x] **T-30** E4, B3, [`test/experiments/e4-overhead-pipeline.js`](../../test/experiments/e4-overhead-pipeline.js), chạy trên mã thật (không dùng mock như `test/rq3`). Lần chạy `E4-20261018T114848Z`:
  - Digest (500 bản ghi, 20 lượt × 3000 mẫu): trung bình 0,56 ms; p95 0,76 ms; p99 1,10 ms. CoV < 5 %: 0/20 lượt.
  - Điều phối I2,3: 2,6 ns/block, max 15 ns.
  - Pipeline 200 block × 10 tx, mỗi biến thể **10 lần chạy** (user quyết định; tài liệu ghi 5):

    | Biến thể | p50 | p99 | Thông lượng |
    |---|---|---|---|
    | A | 1,05 ms | 2,43 ms | 897 blk/s |
    | C | 0,009 ms | 0,021 ms | 105 302 blk/s |
    | B | 0,005 ms | 0,023 ms | 131 331 blk/s |

  - Δ(A−C) = 1,11 ms/block; Δ(C−B) = 0,0022 ms/block. p99 của A < 10 ms: đạt.
  - B3, Wilcoxon exact (n = 10): p = 0,002 cho cả A↔C lẫn C↔B, có ý nghĩa thống kê.
- [ ] **T-31** E7, B1 (so sánh với dependency-cruiser, Semgrep, ArchUnit): **TẠM DỪNG theo user (2026-10-18), làm sau.**
  - Đã gỡ toàn bộ code liên quan khỏi repo:
    - `test/experiments/e7-expressiveness.js`, `test/experiments/lib/javaSlice.js`;
    - `test/experiments/e7-tools/` (script cài, luật dependency-cruiser, luật Semgrep, project ArchUnit/Maven);
    - devDependency `dependency-cruiser` trong `package.json`;
    - kết quả `E7-B1-*`.
    `lib/mutants.js` được giữ vì E2 dùng.
  - Công cụ đã cài trên máy vẫn còn: semgrep (pip), `temurin21-jdk`, `maven` (scoop), `dependency-cruiser` trong `node_modules`.
  - **Kết quả đo được trước khi dừng**, để dùng khi làm lại. Cả 3 công cụ chạy trên cùng bộ lỗi M1–M4, M6, mỗi lỗi 5 lần:
    - **dependency-cruiser 17.4.3:** mã hóa được C1a, C1b, C3a và bắt được M1, M3. Không mã hóa được C2, C3b (ngôn ngữ luật chỉ nói về cạnh import), khớp kỳ vọng Bảng 8.
    - **Semgrep 1.181.0:** mã hóa được C1a, C1b, C3a. **Cũng mã hóa được C2 và C3b** ở cùng mức chính xác với khung (theo tên phương thức và tên tệp), bắt được M2, M4. Điều này **trái với kỳ vọng "Không" ở Bảng 8**.
    - **ArchUnit 1.3.0**, chạy trên một bản slice Java thu nhỏ vì ArchUnit không đọc được JS: mã hóa được C1a, C1b, C3a, C2, C3b, và bắt M1–M4. Bắt được C2/C3b là nhờ Java có kiểu tĩnh (biết kiểu của đối tượng nhận), **trái với kỳ vọng "Không" ở Bảng 8**.
    - Không công cụ tĩnh nào bắt được M6 (C4). FPR = 0 cho mọi công cụ.
    - McNemar trên nhóm {M2, M4, M6}, so khung với từng công cụ: dependency-cruiser p = 0,0001; Semgrep p = 0,0625; ArchUnit p = 0,0625.
    - Thời gian mỗi lần kiểm: khung 6 ms; dependency-cruiser 435 ms; Semgrep 2,8 s; ArchUnit 4,1 s.
  - **Ghi chú khi làm lại:**
    - dependency-cruiser 18.x đòi Node ≥ 22, nên dùng 17.x trên Node v20.18.0.
    - Semgrep trên Windows:
      - mẫu đường dẫn có neo (`/src/core/`) không khớp, phải dùng `core/`;
      - `metavariable-regex` so khớp neo ở đầu chuỗi;
      - nếu thư mục nằm dưới `test/` hoặc bị `.gitignore` thì phải thêm `--no-git-ignore --x-ignore-semgrepignore-files`, nếu không Semgrep quét 0 file mà không báo lỗi.
    - ArchUnit cần một bản Java thu nhỏ; trong ArchUnit 1.3.0, `negate()` trả về `Predicate`, phải dùng `DescribedPredicate.not(...)`.
- [x] **T-32** E2, [`test/experiments/e2-mutation-soundness.js`](../../test/experiments/e2-mutation-soundness.js). Lần chạy `E2-20261018T114841Z`:
  - Baseline tổng hợp 6 module (bố cục tầng thật, cùng analyzer) sạch; baseline thật không có vi phạm C1–C5.
  - Đường chéo **6/6** (M1–M5 trên baseline tổng hợp, M6 trên bản sao mã thật vì C4 cần `ExecutionEngine` thật); M7 tạm bỏ.
  - Cross-firing đúng Bảng 3: M1 → {C1a, C1b}; M3 → {C1a, C1b, C3a}; M2, M4, M5, M6 chỉ kiểm tra đích; đồ thị import không đổi ở M2, M4, M5, M6. M6: DDR giảm về 0.
  - M4 dùng lời gọi `this.exec._computeStateRoot()`. Nếu dùng `applyStateChange` thì C2 (write-set) cũng kích hoạt.
  - Chiến dịch 30 mutant trên mã thật (10 cạnh đi lên, 10 caller trái phép, 10 import L2→L3; seed `1792314549030`): **30/30 = 100 %** (ngưỡng ≥ 90 %), 30/30 quy đúng tệp bị tiêm. Chạy lại cùng seed cho kết quả giống hệt.
- [ ] **T-33** E3: để sau (theo user). Cần 3 codebase, bộ tách import cho Go (máy chưa có Go), hai người gán lớp.
- [ ] **T-34** E5, E6, B2 trên máy có netem, xem [`netem-runs.md`](../phase2/netem-runs.md). Máy Windows này không chạy được.
  - Đã chuẩn bị: `preflight.ps1` (T-28).
  - Còn thiếu: cách dừng nút đúng 3 vị trí của E6 (giữa vòng, giữa hai vòng, mempool rỗng); chưa viết vì không chạy thử được trên máy này.

**Kết quả lệch kỳ vọng của tài liệu** (đã ghi chú số kỳ vọng có thể thay đổi):

| Chỉ số | Kỳ vọng | Đo được | Ghi chú |
|---|---|---|---|
| Thời gian kiểm toán | ≈ 8,3 ms | 14,4 ms | Dựng đồ thị (đọc file) chiếm 9,6 ms |
| Digest | ≈ 0,28 ms | 0,56 ms | Mã thật với bản ghi pin đầy đủ; `test/rq3` dùng mock nên nhỏ hơn |
| CoV < 5 % | — | không lượt nào đạt (E1, E4) | Máy có tiến trình khác chạy; §1.3 yêu cầu "không có tiến trình cạnh tranh" |
| Biến thể A | p50 ≈ 0,91, p99 ≈ 2,86 ms | p50 1,05, p99 2,43 ms | |
| Δ(B−C) | ≈ 0,011 ms | 0,0022 ms | Lần chạy 5 lượt trước đó đo được 0,0107 ms; giá trị rất nhỏ, dao động theo tải máy |
| C2 / C3b trên Semgrep, ArchUnit (Bảng 8) | Không | Mã hóa được | T-31, xem ghi chú phía trên |

## Bước 7 — Việc của user

- [x] **T-35** `git add test/docker-cluster/package-lock.json` (đã bỏ ignore ở T-15).
- [ ] **T-36** Commit thay đổi v3.1.
- [x] **T-38** Quyết định O-17: user chọn tách test → đã tách, C5 = 0 (xem O-17).

## Bước 8 — NEW-VIEW (O-18, 2026-10-21)

Nguồn: Castro & Liskov 1999, OSDI '99 (`docs/refer-docs/bfs.pdf`) §4.4, §4.5.1, §4.5.2. Kế hoạch đánh giá: S (ghi atomic, O-19…O-21) → P (lưu trạng thái đồng thuận, O-22) → N (NEW-VIEW); user chọn làm N trước, S/P để sau.

- [x] **T-39** NEW-VIEW: checkpoint + prepared cert trong VIEW-CHANGE, primary gửi {V, O}, backup tự tính lại O, §4.5.1, timer §4.5.2, bắt kịp view qua `GET /pbft/new-view`; sửa kèm O-23 (`block.view`/`sequence` theo PRE-PREPARE). File: `consensus/pbftService.js`, `node/pbftNode.js`, `routes/pbft.js`.
- [x] **T-40** Test: thêm `pbftService.newView.test.js` (17); cập nhật 3 test `pbftService.lock.test.js`, 4 test `pbftService.viewSync.test.js` theo hành vi mới. `npm test`: **104 / 104 pass**.
- [x] **T-41** Đồng bộ `test/rq2/src/` = `src/` (`diff -rq` không khác). Không thêm import → vẫn 39 cạnh.
- [x] **T-42** Chạy 4 node thật (bản sao tạm): kill primary → NEW-VIEW → view 1, commit tiếp; node khởi động lại lấy NEW-VIEW từ peer và bắt kịp chuỗi.
- [x] **T-43** Tài liệu: `architecture.md` §8.1/§8.3/§8.4/§8.5 + cây test, `api_reference.md` (`POST /pbft/view-change`, `GET /pbft/new-view`), `data-flow-diagrams.md` §2.2, `project_design_report.md` (changelog), `technicalPointImportant.md` (O-18, O-23, Vấn đề A).
- [ ] **T-44** Chạy lại thực nghiệm view-change trên cụm Docker (E6, kill-primary) để đo độ trễ đổi view mới (thêm 1 bước NEW-VIEW). Cần máy có netem.
- [x] **T-45** Ghi atomic (O-19, O-20, O-21): `utils/helper.js` (`writeFileAtomic` có hàng đợi theo file, `writeFileAtomicSync`, `readJsonOrQuarantine`); `BlockchainStorage` ghi / đọc mọi file JSON qua helper, file hỏng bị cách ly `.corrupt-*`; bỏ lần lưu không `await` trong `Blockchain.addBlock`; `node-key.json` và file ví ghi atomic. File: `utils/helper.js`, `core/blockchainStorage.js`, `core/blockchain.js`, `node/pbftNode.js`, `service/walletService.js`. Test: `helper.atomicWrite.test.js` (4), `blockchainStorage.atomicWrite.test.js` (3); `npm test` **123 / 123**. Analyzer (bản sao tạm): 46 module, 39 cạnh, C1–C3 PASS. Chạy 4 node: `blocks.json` bị cắt cụt → node cách ly file, đồng bộ lại từ peer, cùng hash đỉnh với cụm.
- [x] **T-46** O-22 (user chọn cách A): lưu view, sequence, khoá, `lastSigned`, NEW-VIEW vào `data/<id>/consensus-state.json` (ghi atomic, trước khi gửi phiếu); `_canSign` chặn ký mâu thuẫn; nạp lại lúc khởi động, file hỏng → dừng. File: `consensus/pbftService.js`, `core/blockchainStorage.js`, `node/pbftNode.js`, `.gitignore`. Test: `pbftService.persistState.test.js` (8, gồm 2 test tái hiện lỗi), `blockchainStorage.consensusState.test.js` (4); `npm test` **116 / 116**. `test/rq2/src` đồng bộ; import mới duy nhất là `fs` (built-in) → vẫn 39 cạnh. Chạy 4 node: backup khởi động lại ở view 1 nạp view/khoá/NEW-VIEW từ đĩa và commit tiếp cùng cụm.

## Bước 9 — PBFT còn thiếu so với Castro & Liskov 1999 (rà 2026-10-22)

Nguồn: `docs/refer-docs/bfs.pdf`. Rà từng mục §4.1–§6.1 trên mã sau Bước 8. **2026-10-24:** đánh giá nhận xét review và kế hoạch chi tiết cho T-47, T-49, T-50, T-52 + vấn đề mới O-26, O-27 ở [`cap-nhat-paper-v3.1.md` — Phụ lục A](cap-nhat-paper-v3.1.md).

| Task | Thiếu gì (mục bài báo) | Hậu quả | Cần quyết định |
|---|---|---|---|
| **T-47** | Water mark h < n ≤ H cho `sequence` của PRE-PREPARE (§4.2) — **O-24** | Primary Byzantine gửi `sequence` rất lớn → cả cụm bị đẩy theo, phiếu sau có thể bị chặn tới lần đổi view kế | Chọn k (H = h + k). Bài báo: k = 200 với checkpoint mỗi 100 yêu cầu (§4.3); thực nghiệm §7.1: 256 với checkpoint mỗi 128 |
| ✅ **T-48** | Timeout 2T khi chờ NEW-VIEW + quy tắc f+1 VIEW-CHANGE (§4.5.2) | Đổi view hội tụ chậm khi mạng chập chờn hoặc chỉ vài node nghi Primary | **Xong 2026-10-22:** `_startNewViewTimer` nhân đôi T (`_newViewTimeoutMs`, về `viewTimeout` khi commit); `_maybeJoinViewChange` (≥ f+1 VIEW-CHANGE của node khác → gửi cho view nhỏ nhất, `F_PLUS_ONE_JOIN`). Nhân đôi chỉ áp cho timer chờ NEW-VIEW. Test `pbftService.viewChangeLiveness.test.js` (6); `npm test` 129 / 129; `test/rq2/src` đồng bộ. Chạy 4 node: kill Primary → node 2, 3 VIEW-CHANGE do watchdog, node 4 tham gia ngay theo f+1 (trước khi watchdog của nó hết hạn); mỗi node chỉ 1 lần bắt đầu đổi view, không đổi view thừa; 4 node cùng hash đỉnh |
| ✅ **T-49** (phần VIEW-CHANGE, xong ở T-60) | Gửi lại VIEW-CHANGE tới khi có NEW-VIEW; gửi lại thông điệp mất bằng NACK (§6.1) — NACK chưa làm | Gossip không đảm bảo tới nơi; mất gói chỉ phục hồi qua timeout → view kế | Chu kỳ gửi lại (bài báo không ghi số) |
| **T-50** | Ngừng nhận thông điệp của view v sau khi gửi VIEW-CHANGE (§4.4) | Đang lệch có chủ đích để heartbeat huỷ được báo động giả; an toàn do khoá A2 giữ | Có đổi cơ chế huỷ báo động giả không |
| **T-51** | Checkpoint / GC (§4.3): thông điệp CHECKPOINT, stable checkpoint, cắt log theo checkpoint | Log dọn theo cửa sổ 10 sequence tự đặt; commit certificate của khối đang đóng vai checkpoint | Dùng chung tham số với T-47; khối lượng lớn nhất |
| **T-52** | Evidence on-chain cho NEW-VIEW sai | NEW-VIEW sai chỉ bị từ chối, không có bằng chứng như equivocation | Evidence phải mang cả NEW-VIEW (nặng) |
| **T-53** | Client chờ f+1 reply giống nhau (§4.1) | Ví / API đọc từ 1 node → node Byzantine trả kết quả sai được | Ngoài phạm vi L2; hướng thay thế: client tự kiểm `commitProofs` |

Có trong bài báo nhưng không cần làm: tối ưu §5 (MAC, thực thi tạm, read-only) — chỉ là hiệu năng; proactive recovery — thuộc bài TOCS 2002; §4.6 (giá trị không tất định do Primary chọn) — đã kiểm, `block.timestamp` không dùng khi thực thi.

Ngoài PBFT:

| Task | Việc | Ghi chú |
|---|---|---|
| **T-54** | Kiểm tra hash / liên kết từng khối của `blocks.json` khi khởi động | Nhỏ, không cần số mới (commitProofs chưa verify được lúc khởi động vì chưa có public key của peer) |
| ~~**T-55**~~ | ~~`blocks.json` dạng append-only (JSONL)~~ | Thay bằng T-57 (SQLite, mỗi khối một dòng) |
| **T-56** | Đo chi phí fsync của O-22 trên 4 node local (độ trễ commit trước / sau) | Không cần netem; số liệu cho paper |

Thứ tự đề xuất: T-48 → T-47 (chờ k) → T-56.

## Bước 10 — Lưu trữ SQLite (góp ý phản biện, 2026-10-24)

- [x] **T-57** Dữ liệu sổ cái chuyển từ file JSON sang SQLite (`better-sqlite3` 13.0.3; user chọn sau khi so với Lowdb). `data/<id>/chain.db`: bảng `blocks(idx, hash, data)` (mỗi khối một dòng, lưu O(1)), `kv(key, value)` (state, mempool, wallets, nodes); `journal_mode = WAL`, `synchronous = FULL`; `quick_check` khi mở, DB hỏng → `.corrupt-*` + DB rỗng; nhập file JSON cũ một lần (`.migrated`). `consensus-state.json`, `node-key.json`, ví giữ là file JSON atomic. API `BlockchainStorage` giữ nguyên (thêm `close()`, `databaseFile()`). File: `core/blockchainStorage.js`, `package.json`, `test/docker-cluster/package.json` + lock, `.gitignore`. Test: `blockchainStorage.sqlite.test.js` (8) thay `blockchainStorage.atomicWrite.test.js` (3); `npm test` **134 / 134** (Node 22.23.4). Analyzer (bản sao tạm): 46 module, 39 cạnh, C1–C3 PASS. Chạy 4 node (Node 22, bản sao tạm): kill Primary → NEW-VIEW → view 1, commit tiếp; node 1 khởi động lại lấy NEW-VIEW từ peer; node 3 bị cắt `chain.db` còn 300 byte (WAL còn nguyên) → SQLite khôi phục từ WAL, nạp 6 khối, commit tiếp; cuối cùng 4 node cùng 7 khối, cùng hash đỉnh. DB hỏng hẳn mới kiểm bằng unit test.
- [ ] **T-58** Build image `node:22-alpine` có `better-sqlite3` (bật Docker Desktop): nếu không có bản dựng sẵn cho musl thì thêm `python3 make g++` vào `apk add` của Dockerfile. Làm trước khi mang code sang máy Linux.

## Bước 11 — Liveness PBFT theo review (2026-10-24, kế hoạch: [`cap-nhat-paper-v3.1.md` — Phụ lục A](cap-nhat-paper-v3.1.md))

Quyết định của user: T của timer "đang chờ yêu cầu" = `viewTimeout` 5000 ms; chu kỳ gửi lại VIEW-CHANGE = T hiện tại; không trần thời gian chờ; nhóm 0 theo mô hình "loại giao dịch lỗi khỏi khối".

- [x] **T-59** Nhóm 0 — giao dịch "đầu độc" (O-28): CheckTx khi vào mempool, chọn TX thực thi được khi dựng khối, recheck mempool sau mỗi khối ở mọi node. File: `execution/smartContractEngine.js`, `execution/executionEngine.js`, `core/sortedMempool.js`, `node/pbftNode.js`. Test: `smartContractEngine.selectExecutable.test.js` (5), `sortedMempool.txChecker.test.js` (3); `npm test` **142 / 142**; analyzer 46 / 39, C1–C3 PASS; `test/rq2/src` đồng bộ.
- [x] **T-60** Nhóm A + B + E2 — một cơ chế leo thang §4.5.2 (O-26, O-27), gửi lại VIEW-CHANGE (§6.1, T-49), V phải có VIEW-CHANGE của Primary. Watchdog chỉ khởi động lần nghi ngờ đầu (bỏ RE-FIRE + trần view+8); timer tiến triển ở backup khi có yêu cầu chờ (T = 5000 ms, heartbeat không huỷ, chạy tiếp sau NEW-VIEW tới lần commit đầu, nhân đôi T, không trần); gửi lại VIEW-CHANGE mỗi T; `onNewView` yêu cầu V có VIEW-CHANGE của Primary. File: `consensus/pbftService.js`, `node/pbftNode.js`. Test: `pbftService.viewChangeLiveness.test.js` 6 → 12, test RE-FIRE ở `followup` viết lại; `npm test` **148 / 148**; analyzer 46 / 39, C1–C3 PASS; `test/rq2/src` đồng bộ. Cụm 4 node: kịch bản đầy đủ không có đổi view thừa; kill Primary khi có giao dịch chờ → `REQUEST_TIMEOUT` sau 5 s, sang view 1 và commit trong 12 s.

## Bước 12 — Request D từ bên luận văn (2026-10-25)

Yêu cầu: [`request-D-viec-phia-ma-nguon.md`](request-D-viec-phia-ma-nguon.md). Kết quả trả về: [`response-D-ket-qua-ma-nguon.md`](response-D-ket-qua-ma-nguon.md).

- [x] **T-61** D2 — PoC-BFT tách khỏi luồng đồng thuận (user: không import / không inject, giữ mã): `PBFTNode` bỏ import / không tạo `CooperationService`; `StationNode` không inject vào `PBFTService`; `computeBlockHash` còn 8 trường (bỏ `weightSnapshot*`). Test mới `blockHash.fields.test.js` (2); `npm test` **150 / 150** (24 tệp); analyzer **46 module, 38 cạnh** (khớp bài báo), C1–C3 PASS; C4 19/19, DDR 1,000, FPR 0,000; `test/rq2/src` đồng bộ; cụm 4 node chạy bình thường.
- [x] **T-62** D1 — appHash canonical JSON (2026-11-02): `canonicalJSON()` trong `src/utils/blockHash.js`; `_computeStateRoot` = sha256(canonicalJSON(batteries)); `SmartContractEngine.execute` loại `stateChange` không chuẩn tắc (`NON_CANONICAL_STATE`). Test mới `canonicalJSON.test.js` (6); `npm test` **156 / 156**; analyzer **46 module, 38 cạnh**, C1–C3 PASS, C4 19/19, DDR 1,000, FPR 0,000; `test/rq2/src` đồng bộ. Chưa: đo lại chi phí `_computeStateRoot`, chạy lại cụm Docker (cần xóa `chain.db` + `consensus-state.json`).
- [ ] **T-63** D3 — kiểm chuỗi khi khởi động (= T-54), sau D1.
- [ ] **T-64** D4.6 — đo kích thước NEW-VIEW (khối 10 giao dịch), user chọn `limit` body-parser.
