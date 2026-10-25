# v3.1 — Các thay đổi cần đưa vào paper / luận văn

**Cập nhật:** 2026-10-25 (lần 2; bản trước 2026-10-24 thay cho `cap-nhat-paper-O18-O23.md`)
**Phạm vi:** toàn bộ v3.1 so với v3.0 (bản dùng cho paper).
**Trạng thái mã nguồn:**
- O-01 … O-17 và thực nghiệm bổ sung E1, E2, E4: đã commit (`4883a78`, 2026-10-18).
- O-18 … O-28, T-48 … T-61 (gồm D2): **chưa commit** (nhánh `complete-thesis-after-paper`), 13 file trong `src/`, +1304 / −278 dòng.

**Nguồn học thuật:** Castro & Liskov 1999, *Practical Byzantine Fault Tolerance*, OSDI '99 (`docs/refer-docs/bfs.pdf`).
**Chi tiết kỹ thuật:** `docs/project-docs/technicalPointImportant.md` (O-xx, D2), `architecture.md` §8.4–§8.10, `task_list.md` (T-xx), Phụ lục A của file này (đánh giá review liveness), [`response-D-ket-qua-ma-nguon.md`](response-D-ket-qua-ma-nguon.md). Thực nghiệm netem: [`../phase2/netem-runs.md`](../phase2/netem-runs.md).

> Repo không có `paper-main.tex`, nên tài liệu xếp theo chủ đề, chưa ánh xạ được tới số mục của paper.

---

## 0. Kết quả rà soát (2026-10-25)

### 0.1 Đã kiểm, khớp

| Hạng mục | Kết quả |
|---|---|
| Unit test | `npm test` **150 / 150**, **24 tệp** (Node 22.23.4). 87 test lúc đầu đợt O-18 + **63** test mới |
| Kiến trúc | Analyzer (bản sao tạm): **46 module, 38 cạnh liên tầng** (khớp bài báo; 39 từ v3.0 tới trước D2), C1a / C1b / C2 / C2 write-set / C3 / C3 method surface PASS |
| C4 | Runner C4 (bản sao tạm): **19/19**, TP 13, FN 0, TN 6, FP 0 → DDR 1,000, FPR 0,000 |
| `test/rq2/src` | Trùng `src/` (`diff -rq` không khác) |
| Tài liệu | `architecture.md`, `api_reference.md`, `data-flow-diagrams.md`, `smart-contract.md` không còn nhắc cơ chế đã bỏ (`VIEW SYNC`, RE-FIRE, `_vcPrepared`, lưu `blocks.json`, `weightSnapshot` trong hash) |
| Cụm 4 node thật (Windows, không netem) | Đổi view qua NEW-VIEW; khởi động lại giữ khoá / view; `chain.db` bị cắt cụt → SQLite khôi phục từ WAL; kill Primary khi có tải → phát hiện sau 5 s, đổi view và commit trong 12 s; không có đổi view thừa; sau D2 commit bình thường với hash 8 trường |

### 0.2 Phát hiện khi rà soát

| # | Phát hiện | Ảnh hưởng tới paper | Đề xuất |
|---|---|---|---|
| R1 | **E1, E2, E4 đo ngày 2026-10-18 trên Node 20, trên mã trước O-18 … O-28 và D2** (lúc đó 39 cạnh). Từ đó `src/` đổi +1304 / −278 dòng, định dạng khối đổi, máy dev lên Node 22 | Thời gian kiểm toán (E1), mutant trên mã thật (E2), pipeline (E4) có thể khác; số cạnh nay là 38 | **Chạy lại E1, E2, E4** (và runner C4, mutation) trên commit cuối |
| R2 | `readJsonOrQuarantine` (`src/utils/helper.js`) không còn được `src/` dùng sau T-57; chỉ còn test của nó | Không | Giữ hoặc xoá — user quyết định |
| R3 | `CLAUDE.md` còn ghi "Current version: v3.0" | Không | User cập nhật nếu muốn |
| R4 | Chưa build image `node:22-alpine` có `better-sqlite3` (T-58) | Chặn thực nghiệm netem | Làm trước khi sang máy Linux |
| R5 | Chưa chạy netem; kịch bản Primary Byzantine (giấu khối, NEW-VIEW giả, kiểm duyệt) mới kiểm bằng unit test; chưa đo kích thước NEW-VIEW (O-25) | Ghi vào "threats to validity" nếu báo cáo trước khi chạy netem | T-34 / T-44, T-64 |

---

## 1. Tóm tắt thay đổi theo chủ đề

| Chủ đề | Trước (v3.0) | Sau (v3.1) | Mục |
|---|---|---|---|
| **Đổi view PBFT** | Mỗi node tự đếm 2f+1 VIEW-CHANGE rồi tự vào view; không có NEW-VIEW | VIEW-CHANGE mang checkpoint (n, C) + tập P; Primary mới gửi NEW-VIEW {V, O}; backup tự kiểm V, tự tính lại O; không nhận PRE-PREPARE khi chưa có NEW-VIEW | O-18, O-23 — §2.2 |
| **Liveness đổi view** | Watchdog 15 s cố định + nhánh RE-FIRE, trần view + 8 rồi dừng hẳn; heartbeat đủ để giữ Primary | Một cơ chế leo thang §4.5.2: timer chờ NEW-VIEW + timer tiến triển (heartbeat không huỷ), nhân đôi T, không trần; quy tắc f+1; gửi lại VIEW-CHANGE (§6.1) | T-48, T-60, O-26, O-27 — §2.3 |
| **An toàn qua restart** | View, khoá, phiếu đã ký chỉ trong RAM → node khởi động lại có thể tạo fork / ký đôi | Ghi atomic xuống đĩa **trước** khi gửi phiếu; nạp lại khi khởi động; không ký phiếu mâu thuẫn | O-22 — §2.4 |
| **Mempool / khối** | Một giao dịch hợp đồng hết hợp lệ làm cả khối bị loại, chặn mọi đề xuất | Khối chỉ chứa giao dịch thực thi được: CheckTx khi vào mempool, chọn khi dựng khối, recheck sau mỗi khối | O-28 — §2.5 |
| **Lưu trữ** | File JSON ghi đè trực tiếp; JSON hỏng bị đọc thành rỗng; ghi lại cả chuỗi mỗi khối | Sổ cái trong **SQLite** (WAL, synchronous FULL, mỗi khối một dòng); khóa / trạng thái đồng thuận là file JSON ghi atomic | O-19 … O-21, T-57 — §2.6 |
| **PoC-BFT** | Primary tính / ghi `weightSnapshot` mỗi khối, backup kiểm lại; `CooperationService` tiêm vào đồng thuận; hash 10 trường; 39 cạnh | Tách khỏi luồng đồng thuận (không import / không inject, **giữ mã**); hash **8 trường**; **38 cạnh**, khớp bài báo | D2 (T-61) — §2.7 |
| **Vận hành / bảo mật** (2026-10-18) | 17 vấn đề O-01 … O-17 | 14 đã sửa; O-11, O-14, O-16 để nguyên theo user (O-11, O-14 không còn ảnh hưởng sau D2) | §2.1 |
| **Môi trường** | Node 20.18.0 trên máy dev | Node 22.23.4 (cùng nhánh với container `node:22-alpine`); `npm test` dùng glob; thêm `better-sqlite3` | §2.8 |

---

## 2. Chi tiết

### 2.1 Sửa lỗi vận hành và bảo mật O-01 … O-17 (2026-10-18, đã commit)

| Mục | Thay đổi | Mức |
|---|---|---|
| O-07 | Khối nhận qua gossip `NEW_BLOCK` không được nối trực tiếp; chỉ kích hoạt đồng bộ có kiểm commit certificate (trước đây chèn được khối giả) | Critical |
| O-13 | Quorum q = ⌈(n+f+1)/2⌉ cho PREPARE, COMMIT, VIEW-CHANGE, prepared cert, sync (= 2f+1 khi n = 3f+1) | Cao |
| O-02 | Khóa ECDSA của node lưu bền (`node-key.json`), dùng lại khi khởi động | Trung bình |
| O-08 | Node tụt view bắt kịp khi ≥ f+1 validator ở view cao hơn (từ O-18: qua NEW-VIEW lấy từ peer) | Trung bình |
| O-15 | Mốc watchdog đặt khi bật watchdog (trước đây cả cụm đổi view lúc khởi động) | Trung bình |
| O-17 | Tiêu chí C5: tách test tích hợp đặt sai tên module → C5 = 0 | Trung bình |
| O-01, O-03, O-04, O-05, O-06, O-09, O-10, O-12 | Peer URL, tên biến môi trường compose, tiêm lỗi, router ví, lock file Docker, gossip giao dịch pin, `--log-level`, peer `localhost` | Thấp – Trung bình |
| O-11, O-14, O-16 | **Không sửa** theo user: quorum trọng số PoC-BFT (cờ tắt), chứng chỉ CS tự cấp, `--view-timeout` che env. Sau D2, O-11 và O-14 thuộc phần mã PoC-BFT không chạy | — |

Chỗ cần sửa trong paper: phần mô tả quorum (nếu ghi "2f+1" cho n bất kỳ), phần đồng bộ chuỗi.

### 2.2 NEW-VIEW (O-18) và O-23 — Castro & Liskov 1999 §4.4, §4.5.1

- VIEW-CHANGE ⟨v+1, n, C, P, i⟩: `checkpoint` = khối cuối đã commit kèm `commitProofs` (n, C — commit certificate của khối thay cho thông điệp CHECKPOINT); `prepared` = khối đang khoá + prepared cert (P). Node nhận kiểm chữ ký, checkpoint (≥ q COMMIT hợp lệ, hash khớp nội dung) và cert; sai phần nào loại cả phiếu.
- Primary của v+1 có q − 1 VIEW-CHANGE của node khác → thêm VIEW-CHANGE của mình → tính O (min-s = checkpoint cao nhất; xét độ cao min-s + 1; có cert → khối của cert view cao nhất; không → O rỗng) → gửi NEW-VIEW.
- Backup chỉ vào view khi NEW-VIEW hợp lệ: đúng Primary, chữ ký, mọi VIEW-CHANGE trong V hợp lệ, ≥ q người gửi, **V có VIEW-CHANGE của Primary**, **O khớp O tự tính**. Khác → `NEW_VIEW_O_MISMATCH`.
- §4.5.1: không nhận PRE-PREPARE ở view > 0 khi chưa có NEW-VIEW; khối khác O ở độ cao của O → `NEW_VIEW_O_VIOLATION`.
- Node lỡ NEW-VIEW lấy qua `GET /pbft/new-view` của peer (NEW-VIEW tự kiểm chứng).
- O-23: `block.view` / `block.sequence` lấy theo PRE-PREPARE đã ký (không nằm trong hash khối; trước đây Primary ghi sai được, làm commitProofs không verify được).
- Đánh đổi: backup vào view muộn hơn 1 bước truyền tin; NEW-VIEW mang tối đa vài khối (mỗi khối 1 bản).

Đối chiếu nhận xét phản biện ban đầu:

| Nhận xét | Kết quả |
|---|---|
| Không có tập V để kiểm leader mới | Có V; backup tự kiểm từng VIEW-CHANGE |
| Leader Byzantine tự dựng NEW-VIEW giả (tấn công liveness) | Bị từ chối (thiếu V, chữ ký sai, VIEW-CHANGE sửa / trùng, thiếu VIEW-CHANGE của Primary) |
| Leader giấu / đổi khối đã prepared → fork, double-spend | `NEW_VIEW_O_MISMATCH`, `NEW_VIEW_O_VIOLATION`; checkpoint phải có commitProofs nên không khai cao được; khoá A2 là lớp thứ hai |

### 2.3 Liveness đổi view — §4.5.2, §6.1 (T-48, T-60; O-26, O-27)

- **Một cơ chế leo thang:** watchdog chỉ khởi động lần nghi ngờ đầu (`WATCHDOG_SILENCE`); bỏ nhánh RE-FIRE và trần view + 8 (trước đây có thể dừng cả cụm, phải khởi động lại bằng tay).
- **Timer chờ NEW-VIEW:** đủ 2f+1 VIEW-CHANGE mà hết T chưa có NEW-VIEW → VIEW-CHANGE v+2; lần chờ sau 2T, 4T, … **không trần**.
- **Timer tiến triển:** backup "đang chờ yêu cầu" (§4.4 — mempool có giao dịch, hoặc khối O chưa commit) mà hết T không commit được khối → VIEW-CHANGE (`REQUEST_TIMEOUT`). **Heartbeat không huỷ** → Primary còn sống nhưng không đề xuất (kiểm duyệt) vẫn bị thay. Chạy tiếp sau NEW-VIEW tới lần commit đầu trong view mới; hết hạn trước đó → nhân đôi T. T về giá trị gốc khi commit.
- **Quy tắc f+1:** nhận VIEW-CHANGE hợp lệ của ≥ f+1 node khác cho view cao hơn → gửi VIEW-CHANGE cho view nhỏ nhất (`F_PLUS_ONE_JOIN`).
- **Gửi lại VIEW-CHANGE** sau mỗi T tới khi có NEW-VIEW (§6.1).
- Tham số do user chọn: T = `viewTimeout` 5000 ms; chu kỳ gửi lại = T hiện tại; không trần.
- Kiểm chứng: kill Primary khi có giao dịch chờ → backup phát hiện sau 5 s, sang view 1 và commit trong 12 s (watchdog cần 15 s chỉ để phát hiện); kịch bản đầy đủ không có đổi view thừa.

### 2.4 An toàn qua restart (O-22) — dựa trên §4.2, §4.5.1

- `data/<id>/consensus-state.json`: view, sequence, khoá + prepared cert, phiếu cuối đã ký theo loại, NEW-VIEW của view hiện tại.
- Kiểm không mâu thuẫn → ghi atomic, đồng bộ → **rồi mới** gửi PRE-PREPARE / PREPARE / COMMIT. Ghi lỗi → không gửi.
- Khởi động: nạp trước khi xử lý thông điệp; file hỏng hoặc của node khác → node dừng.
- Lỗi đã được **tái hiện bằng test** trước khi sửa (quên khoá → chấp nhận Y sau khi khoá X; ký PREPARE thứ hai cùng vị trí).
- Bài báo không bàn khôi phục (§4: "We omit discussion of how nodes recover from faults"); node quên trạng thái bị tính là node lỗi. Bài TOCS 2002 chưa có trong refer-docs.

### 2.5 Khối chỉ chứa giao dịch thực thi được (O-28)

- Lỗi: giao dịch hợp đồng hết hợp lệ (vd. thuê pin đã có người thuê) làm `executeBlock` ném lỗi cho cả khối; giao dịch nằm mãi ở đầu mempool (FIFO) → mọi lần đề xuất thất bại, kể cả ở Primary trung thực, không cần node Byzantine.
- Sửa ở 3 chỗ: khi vào mempool (CheckTx); khi Primary dựng khối (chạy thử tuần tự, bỏ giao dịch lỗi / xung đột, tối đa 10 giao dịch); sau mỗi khối ở mọi node (recheck từng giao dịch độc lập → các node loại cùng một tập).
- Mô hình chọn (user): loại giao dịch lỗi khỏi khối — như Bitcoin và CheckTx / PrepareProposal / recheck của CometBFT; không theo mô hình "giao dịch thất bại vẫn lên chuỗi" của Ethereum. Giữ bất biến "khối và chuỗi chỉ chứa giao dịch hợp lệ" (backup vốn đã từ chối khối có giao dịch lỗi).
- L2 không đổi; mempool (L1) nhận hàm kiểm qua callback; không thêm cạnh liên tầng.

### 2.6 Lưu trữ (O-19 … O-21, T-57)

| Dữ liệu | Lưu ở | Ghi | Khi hỏng |
|---|---|---|---|
| Khối, state, mempool, wallets, nodes | **SQLite** `data/<id>/chain.db` (`better-sqlite3` 13.0.3); bảng `blocks` mỗi khối một dòng, bảng `kv` | Transaction; `journal_mode = WAL`, `synchronous = FULL` (fsync khi commit); lưu chuỗi chỉ ghi khối mới + khối đỉnh (O(1)) | `quick_check` khi mở; hỏng → cách ly `chain.db.corrupt-*`, DB rỗng, đồng bộ lại từ peer |
| `consensus-state.json` | File JSON | Ghi atomic (file tạm → fsync → rename), đồng bộ | Node dừng |
| `node-key.json`, file ví | File JSON | Ghi atomic (khóa node quyền 0o600) | Như trước |

- Dữ liệu JSON của bản trước được nhập vào `chain.db` một lần (file cũ đổi tên `.migrated`).
- `Blockchain.addBlock` không còn tự lưu song song với caller (O-20).
- Không chọn Lowdb: vẫn là 1 file JSON ghi lại toàn bộ, không fsync (thư viện steno), chỉ hỗ trợ ESM.
- Trạng thái đồng thuận để riêng khỏi `chain.db` vì chính sách khi hỏng khác (sổ cái lấy lại được từ peer; khoá / phiếu đã ký thì không).

### 2.7 PoC-BFT tách khỏi luồng đồng thuận (D2, T-61, 2026-10-25)

Theo request D2 của bên luận văn (luận văn bỏ PoC-BFT); user chọn "không import, không inject, **giữ mã** để triển khai sau".

| Phần | Thay đổi |
|---|---|
| `PBFTNode` | Không import / không tạo `CooperationService` → không truyền vào `PBFTService`, không trao đổi chứng chỉ CS lúc khởi động |
| `StationNode` | Vẫn tạo `CooperationService` cho route `/battery`, **không inject** vào `PBFTService` (nếu còn inject, khối do trạm đề xuất mang trường không được băm) |
| Khối và hash | Bỏ `weightSnapshot`, `weightSnapshotHeight` → `computeBlockHash` còn **8 trường**: `index`, `previousHash`, `merkleRoot`, `timestamp`, `transactions`, `contractResults`, `lastAppHash`, `evidence` |
| Giữ nguyên | `service/cooperationService.js` (L4), nhánh trọng số trong `PBFTService` (không chạy), cấu hình `POC_BFT` (`KNOWN_VALIDATORS` vẫn là danh sách validator của PBFT), endpoint `/pbft/cs-certificate` (503 trên `PBFTNode`) và `/pbft/consensus-mode` (luôn `equal_weight_pbft`), test L4 của `CooperationService` (7) |
| Kiến trúc | Bỏ cạnh `node/pbftNode → service/cooperationService` → **38 cạnh**, khớp bài báo; 46 module không đổi |

Bật lại PoC-BFT: nối lại `CooperationService` vào `PBFTService` **và** đưa hai trường trở lại `computeBlockHash`. Chi tiết và số liệu trả về: [`response-D-ket-qua-ma-nguon.md`](response-D-ket-qua-ma-nguon.md).

Chỗ cần sửa trong paper / luận văn: số cạnh liên tầng (38), danh sách trường băm khối (8), cách mô tả "Cooperation Score" ở L4 (module còn, không tham gia đồng thuận — bên luận văn quyết định, checklist D13).

### 2.8 Môi trường

- Máy dev: Node 20.18.0 → **22.23.4** (2026-10-24), cùng nhánh 22 với container `node:22-alpine`. Lần chạy E1, E2, E4 ngày 2026-10-18 dùng Node 20.
- `npm test` = `node --test "test/unit/*.test.js"` (Node 22 không nhận đường dẫn thư mục).
- Dependency mới: `better-sqlite3` (gốc và `test/docker-cluster/`).

---

## 3. Số liệu

| Chỉ số | v3.0 / đầu v3.1 | Hiện tại | Ghi chú |
|---|---|---|---|
| Unit test | 82 (v3.0) → 87 (2026-10-18) | **150** (24 tệp) | 63 test mới (bảng dưới); 8 test cũ viết lại theo hành vi mới (3 `lock`, 4 `viewSync`, 1 `followup`); `blockchainStorage.atomicWrite` (3) thay bằng `blockchainStorage.sqlite` (8) |
| Module / cạnh liên tầng | 46 / 39 | **46 / 38** | O-18 … O-28 không thêm import giữa các tầng (L2 dùng callback); D2 bỏ cạnh `node/pbftNode → service/cooperationService` |
| C1–C3 | PASS | **PASS** | |
| C4 | 19/19, DDR 1,000, FPR 0,000 | **19/19, DDR 1,000, FPR 0,000** | |
| Trường băm khối | 10 | **8** | D2 bỏ `weightSnapshot`, `weightSnapshotHeight` |
| Loại thông điệp đồng thuận | PRE-PREPARE, PREPARE, COMMIT, VIEW-CHANGE, HEARTBEAT, EVIDENCE | **+ NEW-VIEW** | |
| Điểm cuối `/pbft` | 10 | **11** | + `GET /pbft/new-view`. 9 dùng cho đồng thuận; `cs-certificate`, `consensus-mode` là PoC-BFT, giữ mã nhưng không tham gia |
| REST khác | — | `POST /transactions` có thêm lỗi `Transaction not executable` | O-28 |
| Dữ liệu mỗi node | `blocks.json`, `mempool.json`, `state.json`, … | `chain.db` (SQLite) + `consensus-state.json` + `node-key.json` | |

Test mới (đợt O-18 … D2, tổng 63):

| File | Số test | Kiểm |
|---|---|---|
| `pbftService.newView.test.js` | 17 | V, O, checkpoint, NEW-VIEW giả, O giấu / đổi, §4.5.1, timer §4.5.2 |
| `pbftService.viewChangeLiveness.test.js` | 12 | Timer 2T, f+1, timer tiến triển (O-27), gửi lại VIEW-CHANGE, V có VIEW-CHANGE của Primary |
| `pbftService.persistState.test.js` | 8 | Tái hiện O-22 (2), khoá / phiếu qua restart, thứ tự ghi–gửi, ghi lỗi |
| `blockchainStorage.sqlite.test.js` | 8 | Lưu khối O(1), kv, nhập JSON cũ, DB hỏng, WAL / FULL |
| `smartContractEngine.selectExecutable.test.js` | 5 | Tái hiện O-28, chọn giao dịch thực thi được, checkTransaction |
| `blockchainStorage.consensusState.test.js` | 4 | Ghi / đọc trạng thái đồng thuận, file hỏng |
| `helper.atomicWrite.test.js` | 4 | Ghi atomic, hàng đợi, cách ly JSON hỏng |
| `sortedMempool.txChecker.test.js` | 3 | CheckTx, recheck |
| `blockHash.fields.test.js` | 2 | Hash đúng 8 trường; khối không còn `weightSnapshot` (D2) |

### 3.1 Thực nghiệm bổ sung đã chạy (2026-10-18 — cần chạy lại, xem R1)

Lần chạy `E1-20261018T114843Z`, `E2-20261018T114841Z`, `E4-20261018T114848Z` (chi tiết `task_list.md` T-29, T-30, T-32), trên mã trước O-18 và Node 20:

| Thực nghiệm | Kết quả lúc đó |
|---|---|
| E1 — thời gian kiểm toán C1–C4 | 46 module, **39 cạnh** (mã lúc đó), C1–C5 = 0 vi phạm, C4 19/19, DDR 1,000, FPR 0,000; trung bình 14,4 ms, max 39,2 ms; CoV 7,4–20,5 % (không đạt < 5 %) |
| E2 — mutation | Đường chéo 6/6 (M1–M6, M7 tạm bỏ); 30/30 mutant trên mã thật |
| E4 / B3 — chi phí | Digest 0,56 ms (p95 0,76, p99 1,10); pipeline A p50 1,05 ms, p99 2,43 ms, 897 blk/s; Wilcoxon p = 0,002 |

---

## 4. Ảnh hưởng tới thực nghiệm

| Thực nghiệm | Ảnh hưởng | Việc cần làm |
|---|---|---|
| E1, E2, E4 | Mã, định dạng khối, số cạnh (39 → 38) và Node đổi sau lần chạy | Chạy lại trên commit cuối (R1) |
| E6 / kill-primary / fault tolerance | Backup vào view muộn 1 bước (NEW-VIEW); có tải thì đổi view sớm hơn (timer tiến triển 5 s thay cho watchdog 15 s); f+1 làm hội tụ nhanh hơn; không còn RE-FIRE | Chạy lại trên máy Linux có netem (T-44); kill / restart dùng `docker kill` + `docker start` để giữ `chain.db` và `consensus-state.json` |
| Độ trễ commit / TPS | Thêm ghi đồng bộ có fsync: trạng thái đồng thuận 2 lần mỗi khối mỗi node; SQLite 1 transaction mỗi lần lưu chuỗi (thay cho ghi lại cả `blocks.json`); Primary không còn tính bảng trọng số mỗi khối (D2) | Đo lại nếu paper báo độ trễ / TPS (T-56) |
| E5 (C4 trên mạng) | Mempool từ chối giao dịch hợp đồng không thực thi được | Kịch bản tải dùng giao dịch hợp đồng hợp lệ |
| Tương thích | Định dạng VIEW-CHANGE đổi, thêm NEW-VIEW, hash khối 8 trường, lưu trữ SQLite → mọi node cùng phiên bản, dữ liệu tạo trước D2 không dùng lại được | Ghi trong phần triển khai |

---

## 5. Lệch so với bài báo và giới hạn còn lại

**Lệch có chủ đích** (ghi trong mã và tài liệu):
- Commit certificate của từng khối thay cho thông điệp CHECKPOINT; chưa có garbage collection / water mark (§4.3, §4.2 — O-24, chờ chọn k).
- O chỉ xét độ cao min-s + 1 (mỗi lúc 1 khối đang dở); "null request" thay bằng "Primary đề xuất khối mới".
- O là khối phải đề xuất lại; Primary gửi PRE-PREPARE riêng sau NEW-VIEW (thêm 1 bước truyền tin; backup ép khớp O).
- Vẫn nhận thông điệp view cũ sau khi gửi VIEW-CHANGE (§4.4) để heartbeat huỷ được báo động giả của watchdog — đề xuất giữ (D4.2), chờ user xác nhận.
- Timer trong round (sau PRE-PREPARE) giữ T cố định; nhân đôi áp cho timer chờ NEW-VIEW và timer tiến triển.
- Chữ ký số cho mọi thông điệp, không dùng MAC (§5.2).

**Giới hạn:**
- Chưa có NACK / gửi lại cho thông điệp ngoài VIEW-CHANGE (§6.1).
- NEW-VIEW sai không tạo evidence on-chain (T-52).
- NEW-VIEW chưa đo kích thước so với giới hạn 100 KB của body-parser (O-25; khối tối đa 10 giao dịch nên rủi ro thấp).
- Chuỗi đọc từ `chain.db` lúc khởi động chưa được kiểm hash / liên kết (D3, T-63).
- Xoá cả thư mục dữ liệu của node → node mất trạng thái (= node lỗi theo mô hình bài báo).
- Kịch bản Primary Byzantine mới kiểm bằng unit test; chưa chạy trên netem.

---

## 6. Gợi ý câu chữ

**Không nên** viết "full PBFT" / "complete Castro–Liskov". **Nên** viết:

> *EN — đồng thuận:* The consensus layer implements PBFT following Castro and Liskov (1999) with the complete view-change protocol of §4.4: VIEW-CHANGE messages carry a checkpoint (the last committed block with its commit certificate) and the prepared set P; the new primary multicasts a NEW-VIEW message containing V and O; backups validate every message in V, recompute O independently, and enter the new view only after accepting a valid NEW-VIEW (§4.5.1). Because at most one block is in flight, O covers only the height following the checkpoint, and per-block commit certificates replace CHECKPOINT messages; garbage collection (§4.3) and the optimisations of §5 are out of scope. Liveness follows §4.5.2 with a single escalation path: a backup that is waiting for a pending request starts a timer; if no block is committed before it expires the backup starts a view change, and the wait doubles for each consecutive view change that makes no progress. Heartbeats only prove that the primary is alive, not that it makes progress, so they do not cancel this timer. View-change messages are retransmitted until a matching NEW-VIEW arrives (§6.1). Each replica atomically persists its safety state (view, locked block, last signed votes) before sending a vote, so a restarted replica never casts a vote that conflicts with one it sent before the restart.

> *EN — giao dịch, khối và lưu trữ:* Blocks contain only executable transactions: transactions are checked on mempool admission, filtered when the primary builds a block, and rechecked on every node after each commit. The block digest covers eight fields (index, previous hash, Merkle root, timestamp, transactions, contract results, last application hash and evidence). Each node stores its ledger in an embedded SQLite database (WAL journal, synchronous = FULL), one row per block, so appending a block is a single durable transaction; the database is integrity-checked on open, and a node with a corrupted database quarantines it and resynchronises from peers under commit-certificate validation. The consensus safety state and node keys are kept in separate JSON files written atomically.

> *VI — đồng thuận:* Tầng đồng thuận cài đặt PBFT theo Castro & Liskov (1999) với giao thức đổi view §4.4 đầy đủ: VIEW-CHANGE mang checkpoint (khối cuối đã commit kèm chứng chỉ commit) và tập P; Primary mới gửi NEW-VIEW gồm V và O; backup tự kiểm V, tự tính lại O và chỉ vào view mới khi NEW-VIEW hợp lệ (§4.5.1). Do mỗi lúc chỉ có một khối đang dở, O chỉ xét độ cao kế tiếp checkpoint và chứng chỉ commit của khối thay cho thông điệp CHECKPOINT; garbage collection (§4.3) và các tối ưu §5 không thuộc phạm vi. Tính sống theo §4.5.2 với một cơ chế leo thang duy nhất: backup có yêu cầu đang chờ bật timer, hết hạn mà không commit được khối thì đổi view, thời gian chờ nhân đôi sau mỗi lần đổi view không tiến triển. Heartbeat chỉ chứng minh Primary còn sống, không chứng minh Primary làm việc, nên không huỷ được timer này. VIEW-CHANGE được gửi lại tới khi có NEW-VIEW (§6.1). Mỗi node ghi atomic trạng thái an toàn (view, khối đang khoá, phiếu đã ký) trước khi gửi phiếu, nên node khởi động lại không bỏ phiếu mâu thuẫn với phiếu trước đó.

> *VI — giao dịch, khối và lưu trữ:* Khối chỉ chứa giao dịch thực thi được: giao dịch được kiểm khi vào mempool, được lọc khi Primary dựng khối, và được kiểm lại ở mọi node sau mỗi khối. Giá trị băm của khối phủ tám trường (chỉ số, giá trị băm khối trước, gốc Merkle, thời điểm, danh sách giao dịch, kết quả hợp đồng, appHash của khối trước và bằng chứng vi phạm). Mỗi node lưu sổ cái trong cơ sở dữ liệu SQLite nhúng (nhật ký WAL, synchronous = FULL), mỗi khối một dòng nên thêm một khối là một transaction bền vững; cơ sở dữ liệu được kiểm toàn vẹn khi mở, nếu hỏng thì bị cách ly và node đồng bộ lại từ peer có kiểm chứng chỉ commit. Trạng thái an toàn của đồng thuận và khóa node nằm trong các file JSON riêng, ghi atomic.

**Mục giới hạn:** checkpoint / GC và water mark (§4.3, §4.2); NACK cho thông điệp ngoài VIEW-CHANGE (§6.1); vẫn nhận thông điệp view cũ sau khi gửi VIEW-CHANGE (§4.4); NEW-VIEW sai không tạo evidence; kịch bản Byzantine trong đổi view mới được kiểm bằng unit test.

**Trích dẫn:** Castro & Liskov 1999 (đã có). Phần lưu trạng thái qua restart có thể dẫn thêm Castro & Liskov 2002, *Practical Byzantine Fault Tolerance and Proactive Recovery*, ACM TOCS 20(4) — chưa có trong refer-docs, cần đọc trước khi trích. Phần mempool (CheckTx / recheck / PrepareProposal) nếu muốn dẫn nguồn thì cần đặc tả CometBFT trong refer-docs.

---

## 7. Việc còn mở

Thứ tự đề xuất (khớp `response-D-ket-qua-ma-nguon.md`):

| # | Việc | Chờ |
|---|---|---|
| 1 | Commit toàn bộ thay đổi chưa commit (T-36, D5) | User |
| 2 | D1 — appHash theo canonical JSON (T-62) | File `request-C-apphash-canonical-json.md` trong repo |
| 3 | D3 — kiểm chuỗi khi khởi động (T-63) | Sau D1 |
| 4 | D4.1 — water mark (T-47 / O-24) | User chọn k (200 hoặc 256) |
| 5 | D4.2 — ngừng nhận thông điệp view cũ | User xác nhận giữ lệch (đề xuất) |
| 6 | D4.6 — `limit` body-parser (T-64 / O-25) | Đo NEW-VIEW, user chọn số KB |
| 7 | T-58 — build `node:22-alpine` có `better-sqlite3` | Bật Docker Desktop |
| 8 | Chạy lại E1, E2, E4, runner C4, mutation trên commit cuối (R1) | Sau 1–6 |
| 9 | T-34 / T-44 — E5, E6, B2 trên máy Linux có netem | Sau 7, máy Linux |
| 10 | T-56 — đo chi phí fsync | — |
| 11 | R2 — giữ hay xoá `readJsonOrQuarantine` | User |
| — | Không làm (đề xuất): D4.3, D4.4, D4.5, D4.7 — ghi vào giới hạn | — |

---

## Phụ lục A — Đánh giá nhận xét review về liveness PBFT và kế hoạch (gộp từ `ke-hoach-pbft-liveness.md`, 2026-10-24)

**Nguồn:** Castro & Liskov 1999 §4.2, §4.4, §4.5.2, §6.1. **Vấn đề ghi nhận:** `technicalPointImportant.md` O-24 … O-28. **Task:** T-47 … T-53 (Bước 9), T-59, T-60 (Bước 11).

### A.1 Trạng thái

| Nhóm | Nội dung | Trạng thái |
|---|---|---|
| 0 | Giao dịch "đầu độc" (O-28) — tiên quyết của timer tiến triển | ✅ T-59 (§2.5) |
| A | Một cơ chế leo thang §4.5.2 (O-26, O-27): watchdog chỉ lần nghi ngờ đầu, timer tiến triển, timer sau NEW-VIEW tới lần commit đầu | ✅ T-60 (§2.3) |
| B | Gửi lại VIEW-CHANGE (§6.1) | ✅ T-60; NACK cho thông điệp khác chưa làm |
| E2 | V phải có VIEW-CHANGE của Primary | ✅ T-60 |
| C | Water mark cho `sequence` (O-24) | ⏳ Chờ chọn k — mục 4 của §7 |
| D | Ngừng nhận thông điệp view cũ sau khi gửi VIEW-CHANGE | ⏳ Đề xuất giữ lệch — mục 5 của §7 |
| E1, E3, E4 | PRE-PREPARE trong NEW-VIEW; evidence cho NEW-VIEW sai; `limit` body-parser | ⏳ Tùy chọn; E4 = mục 6 của §7 |

### A.2 Kết quả kiểm tra từng nhận xét (trên mã ngày 2026-10-24, trước T-60 — số dòng là của bản đó)

Ký hiệu: ✅ đúng · 🟡 đúng một phần.

| # | Nhận xét | Kết luận | Bằng chứng / ghi chú |
|---|---|---|---|
| H1 | Hai cơ chế leo thang view song song; RE-FIRE tăng view đích mỗi 15 s, trần view + 8 rồi dừng hẳn | ✅ (🟡 ở ý "dừng vĩnh viễn") | `pbftService.js:1702-1736`, `VIEW_ESCALATION_CAP = 8` (`:1717`). Hai cơ chế dùng chung `_pendingViewChangeTarget` → có thể lệch view đích; khi 2T > 15 s RE-FIRE luôn đi trước. Cụm chỉ dừng hẳn khi các node lệch đích, không đích nào đủ q và tất cả chạm trần — hiếm nhưng có thể khi mạng xấu kéo dài. → O-26 |
| H2 | Timer dừng quá sớm sau khi vào view mới | ✅, **nặng hơn nhận xét** | `_enterView` dừng timer (`:2151`). Ngoài trường hợp Primary mới im sau NEW-VIEW, còn lỗ rộng hơn: Primary gửi heartbeat nhưng không đề xuất dù backup có giao dịch chờ → không timer nào chạy, cụm đứng yên (kiểm duyệt). → O-27 |
| H3 | Không gửi lại VIEW-CHANGE (§6.1); mất gói 1–3% của netem có tác động thực tế | 🟡 cơ chế đúng, tác động thấp hơn mô tả | Gossip đi qua HTTP/TCP (TCP tự gửi lại gói mất), thử lại 3 lần cách 1000 ms × lần thử (`blockchainNode.js:42-43`), timeout 5000 ms, có chuyển tiếp qua node khác → mất gói chủ yếu làm thông điệp đến chậm. Bỏ RE-FIRE thì cần gửi lại VIEW-CHANGE (RE-FIRE đang gián tiếp bù) |
| M1 | Không có water mark cho `sequence` (§4.2) | ✅ | `onPrePrepare` không kiểm `sequence`; `_canSign` (O-22) từ chối vị trí thấp hơn phiếu đã ký → node kẹt tới lần đổi view kế. → O-24 |
| M2 | Vẫn nhận thông điệp view cũ sau khi gửi VIEW-CHANGE (§4.4) | ✅ | Lệch có chủ đích để heartbeat huỷ nghi ngờ sai của watchdog |
| L1 | Primary gửi PRE-PREPARE riêng sau NEW-VIEW thay vì đưa vào O | ✅ | Thêm 1 bước truyền tin, an toàn vì backup ép khớp O |
| L2 | Backup không kiểm V có VIEW-CHANGE của Primary | ✅ | Đã sửa (E2) |
| L3 | NEW-VIEW sai không tạo evidence (T-52) | ✅ | |
| L4 | NEW-VIEW so với giới hạn 100 KB của body-parser | ✅ | `bodyParser.json()` không đặt `limit` (`blockchainNode.js:305`); khối tối đa 10 giao dịch (`pbftNode.js:818`). → O-25 |

### A.3 Kế hoạch cho các nhóm chưa làm

**C — Water mark (O-24, T-47):**

| Bước | Thay đổi | Dựa trên |
|---|---|---|
| C1 | h = `sequence` của khối cuối đã commit (commit certificate đóng vai stable checkpoint, như min-s của O-18); H = h + k | §4.2 điều kiện 4, §4.3 |
| C2 | `onPrePrepare`, `onPrepare`, `onCommit` từ chối `sequence ∉ (h, H]` | §4.2, §4.3 |
| C3 | NEW-VIEW: `sequence` của khối đề xuất lại nằm trong (min-s, H] | §4.4 |

Cần: chọn **k** (200 — ví dụ §4.3; hoặc 256 — thực nghiệm §7.1). Lưu ý: `sequence` của các Primary không liên tục với độ cao khối (mỗi node tự tăng) → rà cách đánh `sequence` sau đổi view trước khi áp, để không chặn nhầm Primary trung thực.

**D — Ngừng nhận thông điệp view cũ (T-50):** làm đúng §4.4 thì node nghi oan (watchdog báo nhầm khi mạng chậm) ngừng tham gia view hiện tại và không quay lại cho tới khi cụm đổi view → cụm chạy với n − 1 node, thêm một lỗi là dừng. Sau T-60, một node nghi oan đơn lẻ không kéo được cụm, nên **đề xuất giữ lệch** (heartbeat huỷ báo động giả). Chờ user xác nhận.

**E — Tùy chọn:**

| Mục | Việc | Cần |
|---|---|---|
| E1 | Đưa PRE-PREPARE của khối trong O vào NEW-VIEW; backup gửi PREPARE ngay (bớt 1 bước truyền tin) | Đổi định dạng NEW-VIEW |
| E3 | Evidence on-chain cho NEW-VIEW sai (T-52) | Evidence phải mang cả NEW-VIEW (nặng) |
| E4 | `limit` tường minh cho `bodyParser.json()` (O-25) | Đo NEW-VIEW với khối 10 giao dịch, user chọn số KB |

### A.4 Quyết định của user

| Ở đâu | Con số / lựa chọn | Quyết định (2026-10-24) |
|---|---|---|
| A | Trần thời gian chờ | **Không trần** (theo §4.5.2); chỉ còn giới hạn nền tảng 2147483647 ms của `setTimeout` |
| A (timer tiến triển) | T | **`viewTimeout` = 5000 ms** (`src/node/pbftNode.js` `--view-timeout`, giá trị thực chạy) |
| B | Chu kỳ gửi lại VIEW-CHANGE | **T hiện tại** của timer chờ NEW-VIEW (nhân đôi theo §4.5.2) |
| 0 | Giao dịch lỗi | **Loại khỏi khối** (khối và chuỗi chỉ chứa giao dịch hợp lệ) |
| C | k | Chưa chọn |
| E4 | `limit` (KB) | Chưa chọn |
