# Danh mục test và kết quả đo — Foundation

Cập nhật 2026-11-05. Chỉ ghi nhận **Foundation hiện tại**, gồm cả các thay đổi chưa commit. Thư mục kết quả trước tháng 11 đã được xoá.

**Cột "Nguồn":**
- **docker2o**: test đã có ở `Downloads/docker2o` từ trước.
- **mới**: chỉ có ở Foundation, docker2o không có.

**Test dùng code nào:**
- Unit test và cụm Docker chạy trên `src/` gốc.
- `rq2/analyzer.js`, `rq2/c4_scenario_runner.js`, `rq1/mutation_runner_real.js` và `experiments/e1`, `e2`, `e4` chạy trên `test/rq2/src/` (bản sao giống hệt `src/`).
- `rq3/rq3_overhead.js`, `rq1/mutation_runner.js` và `rq1/extended_mutation_runner.js` **không dùng code dự án**: chúng tự tạo dữ liệu hoặc module giả.

---

## 1. Unit test — `test/unit/` (`npm test`)

**Kết quả:** **160/160 pass** (25 file), lần chạy cuối ngày 2026-11-04. Unit test chỉ cho kết quả pass/fail, không có số đo.

| File | Nguồn | Số test | Kiểm tra cái gì |
|---|---|---|---|
| `blockHash.fields.test.js` | mới | 2 | `computeBlockHash` phụ thuộc đúng 8 trường (index, previousHash, merkleRoot, timestamp, transactions, contractResults, lastAppHash, evidence); `weightSnapshot` không còn tham gia hash; PBFTService không có CooperationService thì khối đề xuất không mang `weightSnapshot` |
| `blockchain.sync.test.js` | mới | 6 | Đồng bộ chuỗi từ peer (`syncFromPeer`): chỉ nối khối mới; mỗi khối đi qua `onSyncedBlock` (tức `finalizeBlock`) **đúng 1 lần, đúng thứ tự** (C2); appHash do local tự tính, không lấy của peer; từ chối khi đầu chuỗi peer khác chuỗi local; `lastAppHash` ≠ appHash local của khối trước thì dừng (C4); chuỗi peer không dài hơn thì không làm gì; node không chạy PBFT giữ hành vi thay chuỗi |
| `blockchainStorage.consensusState.test.js` | mới | 4 | Lưu/đọc trạng thái đồng thuận: chưa có file thì trả `null`; ghi rồi đọc đúng, ghi đè không sót file tạm; file hỏng thì **ném lỗi** (không trả trạng thái rỗng); file tạm sót từ lần ghi dở không ảnh hưởng bản đã ghi |
| `blockchainStorage.sqlite.test.js` | mới | 8 | Storage SQLite: lưu/đọc chuỗi, còn sau restart; lần lưu sau chỉ ghi khối mới cộng khối đỉnh (giữ trường bổ sung như appHash); chuỗi ngắn đi hoặc bị thay được ghi đúng; mempool/state/wallets/nodes lưu và đọc lại; nhập dữ liệu JSON cũ (đổi tên `.migrated`); JSON cũ hỏng thì cách ly `.corrupt-*`; `chain.db` hỏng thì cách ly và mở DB rỗng; cấu hình `journal_mode = WAL`, `synchronous = FULL` |
| `canonicalJSON.test.js` | mới | 6 | `canonicalJSON`: khác thứ tự chèn khoá (lồng nhiều mức) cho cùng chuỗi; mảng giữ thứ tự; khoá số sắp theo UTF-16; bỏ khoá `undefined`; giá trị không chuẩn tắc thì `TypeError` kèm đường dẫn. `ExecutionEngine`: cùng dữ liệu, khác thứ tự thì cùng appHash, đổi một giá trị thì khác; state rỗng ra `sha256("{}")`; `rebuildState` cho cùng appHash. `SmartContractEngine`: stateChange không chuẩn tắc bị loại ở mempool, khi dựng khối và ở `processProposal` |
| `cooperationService.electPrimary.test.js` | docker2o (chỉ khác đường dẫn `require`) | 5 | Bầu primary có loại node bị jail: không ai bị jail thì khớp round-robin `view % n`; node bị jail bị loại khỏi vòng quay; nếu tất cả bị loại thì quay lại round-robin đầy đủ (không treo); hàm thuần (cùng input cho cùng output); điểm tin cậy dùng `strikeCountProvider` khi được gắn |
| `cooperationService.weightSnapshot.test.js` | mới | 2 | `computeWeightsAtHeight` tính tăng dần cho kết quả giống phát lại toàn chuỗi; cache bị bỏ khi chuỗi bị thay (khối neo đổi hash) |
| `helper.atomicWrite.test.js` | mới | 4 | Ghi file nguyên tử (file tạm → fsync → rename): nhiều lần ghi song song chạy lần lượt, nội dung cuối là của lần gọi cuối; một lần ghi lỗi không chặn hàng đợi; crash trước rename không làm hỏng file đã ghi; đọc file thiếu hoặc JSON hỏng thì fallback và đổi tên file hỏng `.corrupt-*` |
| `logger.level.test.js` | mới | 1 | `setLogLevel` chặn các mức thấp hơn mức đặt (error < warn < info < debug); giá trị lạ bị bỏ qua |
| `pbftService.apphash.test.js` | docker2o (đã sửa nhiều, khác 68 dòng) | 6 | Kiểm appHash phía backup (C4): `lastAppHash` khác appHash local thì REJECT PRE-PREPARE; REJECT do lệch appHash thì **tự bỏ phiếu VIEW-CHANGE ngay**, không chờ watchdog; 1 node Byzantine tự vu oan primary không đủ để ép đổi view; khớp thì accept; quên inject blockchain thì guard không được âm thầm cho qua; `weightSnapshot` rỗng thì fallback trọng số bằng nhau |
| `pbftService.evidence.test.js` | mới | 11 | `lastAppHash` nằm trong hash khối (được ký): node trung gian sửa nó thì bị báo "hash mismatch", không vu oan được primary; primary gửi `lastAppHash = null` để né kiểm tra vẫn bị `APPHASH_DIVERGENCE`. Evidence on-chain: `PRIMARY_EQUIVOCATION` (2 PRE-PREPARE ký khác digest), `BAD_APPHASH`; evidence giả bị từ chối; node có state hỏng không vu oan được primary lành; primary đưa evidence vào khối và backup kiểm chứng; khối chứa evidence sai hoặc trùng bị từ chối; evidence không làm primary mất lượt (round-robin thuần) |
| `pbftService.followup.test.js` | mới | 11 | HEARTBEAT của view cũ bị từ chối; `_computePrimary` luôn round-robin; quorum = 2f+1 phiếu khi tắt trọng số; `validatePeerBlocksPBFT`: nhận 3 proof của 3 validator khác nhau, loại proof trùng node, proof không chữ ký, proof ngoài danh sách validator, khối thiếu view/sequence; tham số thời gian dạng chuỗi được ép về Number; HEARTBEAT huỷ báo động giả `WATCHDOG_SILENCE` nhưng không huỷ `APPHASH_DIVERGENCE`; watchdog không tự leo thang view đích khi đang đổi view |
| `pbftService.lock.test.js` | mới | 9 | Khoá khối qua view-change (Castro & Liskov §4.4 + quy tắc lock của Tendermint): khối không nối đúng đỉnh bị từ chối; thấy khối ở độ cao cao hơn thì gọi `onNeedSync`; đạt PREPARED thì khoá kèm prepared cert; cert bị sửa không qua; VIEW-CHANGE mang khối đang khoá; node khoá X từ chối Y cùng độ cao; primary mới đề xuất lại X thì được chấp nhận; mở khoá khi có cert ở view cao hơn; khoá tự bỏ khi chuỗi đã có khối ở độ cao đó |
| `pbftService.newView.test.js` | mới | 17 | NEW-VIEW theo Castro & Liskov 1999 §4.4/§4.5.1/§4.5.2: primary v+1 gom VIEW-CHANGE rồi gửi NEW-VIEW; backup chỉ vào view khi nhận NEW-VIEW hợp lệ; node lỡ phiếu vẫn vào view nhờ V. Từ chối: NEW-VIEW không phải từ primary, V < 2f+1, V chứa VIEW-CHANGE giả hoặc trùng, NEW-VIEW bị sửa. Primary Byzantine giấu khối PREPARED (`NEW_VIEW_O_MISMATCH`, `NEW_VIEW_O_VIOLATION`); O chọn cert có view cao nhất. Checkpoint (commitProofs < q bị từ chối, cert dưới min-s bị bỏ, primary tụt thì đồng bộ trước); gói NEW-VIEW gộp khối trùng; PRE-PREPARE đến trước NEW-VIEW được giữ lại; view > 0 không có NEW-VIEW thì không nhận PRE-PREPARE; đủ 2f+1 VIEW-CHANGE mà hết T thì chuyển v+2 |
| `pbftService.nodeIndex.test.js` | mới | 7 | Ánh xạ nodeId sang index theo danh sách validator đã sắp: "1".."4" thành 0..3 (chuỗi hay số như nhau); không phải validator thì −1; mỗi view đúng một primary, luân phiên; index theo vị trí, không theo chuỗi; constructor từ chối nodeId ngoài danh sách, danh sách rỗng hoặc lệch `totalNodes`; `currentPrimaryNode` là nodeId thật |
| `pbftService.persistState.test.js` | mới | 8 | Trạng thái an toàn PBFT qua restart (§4.2, §4.5.1): không lưu thì quên khoá và bỏ phiếu khối khác (tái hiện lỗi); có lưu thì vẫn khoá; sau restart không ký PREPARE khác digest cho cùng (view, seq); primary restart không đề xuất trùng; trạng thái được ghi **trước** khi gửi PREPARE/COMMIT; ghi lỗi thì không gửi phiếu; nạp lại view và NEW-VIEW; từ chối trạng thái của node khác |
| `pbftService.quorumSize.test.js` | mới | 1 | Quorum q = ⌈(n+f+1)/2⌉; n = 4 thì q = 3 (= 2f+1) |
| `pbftService.security.test.js` | mới | 18 | Khoá ECDSA thật. VIEW-CHANGE không chữ ký bị từ chối; chữ ký bao phủ reason; tự ký khi đã gắn khoá; 3 VIEW-CHANGE giả từ một kẻ tấn công không ép được đổi view; PREPARE từ ngoài danh sách validator (Sybil) hoặc chưa có public key bị từ chối; PRE-PREPARE từ node không phải primary bị từ chối; equivocation bị phát hiện và kích hoạt VIEW-CHANGE; PREPARE khác digest không được tính vào quorum; `block.hash` = digest PBFT; HEARTBEAT: chữ ký bao phủ timestamp, heartbeat quá cũ hoặc không chữ ký bị từ chối; mempool loại trùng và từ chối TX đã commit; `hasTransaction` cập nhật theo chuỗi; Merkle proof cho lá lẻ; `validatePeerBlocksPBFT` nhận khối có ≥ 2f+1 COMMIT hợp lệ; hash giao dịch pin gồm `txType` và `batteryData` |
| `pbftService.viewChangeLiveness.test.js` | mới | 16 | Liveness của đổi view: tham gia khi có f+1 VIEW-CHANGE khác (chọn view nhỏ nhất; 1 node Byzantine không kéo được); không gửi trùng, không lùi view; timer T → 2T → 4T, về giá trị gốc khi commit được; `REQUEST_TIMEOUT` khi primary có heartbeat nhưng không đề xuất; vào view mới mà không commit trước hạn thì đổi view tiếp; §6.1 gửi lại VIEW-CHANGE mỗi T cho tới khi vào view, nhưng không gửi lại khi nghi ngờ đã bị heartbeat huỷ; **§4.4: đã gửi VIEW-CHANGE thì bỏ PRE-PREPARE/PREPARE/COMMIT của view cũ** (4 test sửa B14); NEW-VIEW thiếu VIEW-CHANGE của chính primary bị từ chối |
| `pbftService.viewSync.test.js` | mới | 5 | Bắt kịp view của cụm: chỉ khi ≥ f+1 validator có thông điệp đã ký ở view cao hơn thì mới lấy NEW-VIEW (1 validator thì không); chọn giá trị lớn thứ f+1; chữ ký sai không tính; thông điệp view tương lai đã buffer được xử lý lại sau khi vào view; HEARTBEAT view cao hơn cũng được tính làm bằng chứng |
| `smartContractEngine.batteryTx.test.js` | mới | 2 | MINT rồi DEPOSIT cùng một pin trong cùng khối thực thi được (TX sau thấy state của TX trước; dry-run không ghi store); TX pin thiếu timestamp bị từ chối |
| `smartContractEngine.selectExecutable.test.js` | mới | 5 | Tái hiện lỗi: một giao dịch lỗi làm cả khối bị loại. `selectExecutable` bỏ giao dịch lỗi, giữ phần còn lại; hai giao dịch xung đột trong cùng khối thì giữ cái đứng trước; dừng khi đủ `limit`; `checkTransaction` kiểm độc lập với state đã commit |
| `sortedMempool.contractTx.test.js` | mới | 2 | Mempool và `WalletService` nhận giao dịch pin có amount = 0; giao dịch thường có amount = 0, âm hoặc NaN bị loại |
| `sortedMempool.txChecker.test.js` | mới | 3 | Giao dịch không thực thi được bị từ chối khi vào mempool; sau mỗi khối kiểm lại và loại giao dịch không còn thực thi được; không gắn hàm kiểm thì giữ hành vi cũ |
| `walletRoute.sharedService.test.js` | mới | 1 | Router `/wallet` dùng chung `WalletService` của node, không ghi đè `walletService` của gossip |

---

## 2. Runner nghiên cứu — `test/rq1/`, `test/rq2/`, `test/rq3/`

Nguồn: **mới** (docker2o không có). Lần chạy: **2026-11-03 21:55**. Kết quả **ghi đè** vào `test/results/`.

| Runner | Phạm vi đo | File kết quả | Kết quả |
|---|---|---|---|
| `rq2/analyzer.js` | Audit tĩnh C1–C3 trên `test/rq2/src` (46 module). Không tự đo C4 và RQ3: chỉ **đọc lại** `c4_scenario_logs.json` và `rq3_overhead_logs.json` đang có trên đĩa | `audit_results.json` | 46 module, 38 cạnh; C1a, C1b, C2, C3 = 0 vi phạm; C4 PASS |
| `rq2/c4_scenario_runner.js` | 19 kịch bản C4 (13 phân kỳ, 6 sạch) trên `ExecutionEngine` thật, so appHash giữa primary và backup | `c4_scenario_logs.json` | DDR 1.0, FPR 0 |
| `rq1/mutation_runner.js` | 3 mutant M-C1/M-C2/M-C3 trên baseline tổng hợp 6 module (`rq1/synthetic_baseline/`) | `detailed_mutation_logs.json` | Mỗi mutant bị check đích bắt; M-C3 kích hoạt cả C1 và C3 |
| `rq1/extended_mutation_runner.js` | 9 mục trên baseline tổng hợp: baseline sạch, 3 mutant gốc, 5 mutant né tránh (đổi đường dẫn, khoảng trắng, bẫy comment, nhảy tầng hợp lệ, destructuring) | `extended_mutation_logs.json` | Đúng kỳ vọng cả 9 mục (bẫy comment và nhảy tầng hợp lệ không bị báo) |
| `rq1/mutation_runner_real.js` | 4 mutant trên bản sao tạm của `test/rq2/src` (code thật) | `mutation_logs_real.json` | M-C1/M-C2/M-C3-real bị phát hiện; M-C4-real (`_computeStateRoot` trả hằng số) **không** bị phát hiện, đúng kỳ vọng vì mọi node cùng ra một hash |
| `rq3/rq3_overhead.js` | Digest trên **store giả 500 object (6 trường) với hàm hash tự viết trong file**, **không gọi code thật**; 2.000 warm-up, 10 lần × 3.000 mẫu; chi phí gọi qua interface (200.000 lần gọi) | `rq3_overhead_logs.json` | Digest **0,287 ms** (p95 0,382; p99 0,565; CoV giữa các lần 2,56%); dispatch 9,3 ns |

⚠ Hai chỗ dễ nhầm trong `audit_results.json`:
- Phần `rq3_architectural_overhead` ghi **0,396 ms**, khác `rq3_overhead_logs.json` (0,287 ms). Analyzer chỉ chép file rq3 có trên đĩa lúc nó chạy ([analyzer.js:334-338](rq2/analyzer.js#L334-L338)); khi đó rq3 chưa chạy lại, nên nó chép số của file trước. Muốn hai file khớp: chạy `rq3_overhead.js` trước, rồi `analyzer.js`.
- Phần `table3_mutant_detection_matrix` **viết cứng trong code** ([analyzer.js:375-379](rq2/analyzer.js#L375-L379)), không phải kết quả chạy. Dòng "M-C4 caughtBy C4" ở đó không có giá trị đo. Kết quả mutant thật nằm ở `mutation_logs_real.json` và E2.

---

## 3. Thực nghiệm bổ sung — `test/experiments/`

Nguồn: **mới**. Thiết kế ở `requirement/v3.1/Bo-sung-thuc-nghiem.md`. Mỗi lần chạy ghi vào `test/results/runs/<runId>/`, có `provenance.json`. Cả ba chạy trên `test/rq2/src`. Lần chạy: **2026-11-03, khoảng 21:55–21:58**.

### E1 — `e1-audit-timing.js` → `runs/E1-20261103T145542Z/`
- **Phạm vi:** thời gian của **toàn bộ quy trình audit**: đọc file, dựng đồ thị import, kiểm C1–C5. 4 lần chạy × 80 vòng.
- **Kết quả:**
  - Tổng C1–C4: **15,41 ms**. Trung bình từng lần: 16,10 / 15,29 / 15,12 / 15,13; min 13,75; max 28,18.
  - Tách theo phần: dựng đồ thị 9,79 · kiểm tĩnh 14,65 · C4 0,76 · C5 2,85 ms.
  - 46 module, 38 cạnh; C1–C5 = 0 vi phạm; C4 DDR 1, FPR 0.
- ⚠ Gate CoV < 5% chỉ đạt ở lần 3 và 4 (lần 1: 12,3%; lần 2: 6,0%), do máy có tiến trình khác chạy cùng.

### E2 — `e2-mutation-soundness.js` → `runs/E2-20261103T145548Z/`
- **Phạm vi:** kiểm thử đột biến trên baseline tổng hợp và trên code thật.
- **Kết quả:**
  - Cả hai baseline (tổng hợp và thật) đều sạch.
  - Đường chéo **6/6**: M1 cạnh đi lên → C1a+C1b; M2 caller thứ hai của f_commit → C2; M3 import L2→L3 → C1a+C1b+C3a; M4 gọi phương thức ngoài I₂,₃ → C3b; M5 test L2 import L3 → C5; M6 appHash hằng số → C4, vì bộ kịch bản tụt DDR.
  - Chiến dịch **30 mutant ngẫu nhiên trên code thật 46 module** (10 cạnh đi lên, 10 caller trái phép, 10 import L2→L3): phát hiện 30/30, quy đúng nguồn 30/30 (seed 1793717748845).

### E4 — `e4-overhead-pipeline.js` → `runs/E4-20261103T145550Z/`
- **Phạm vi:** chi phí runtime trên **`ExecutionEngine` thật** (khác rq3, vốn dùng hash giả).
- **Kết quả:**

| Đại lượng | Cách đo | Kết quả |
|---|---|---|
| Digest (`_computeStateRoot`) | 500 bản ghi pin; 2.000 warm-up; 20 round × 3.000 mẫu | **2,519 ms** (p50 2,30; p95 3,93; p99 4,71) |
| Dispatch qua I₂,₃ | 20 round × 200.000 lần gọi | 4,5 ns/block (std 9,5; max 31,6) |
| Pipeline biến thể A (đầy đủ) | 200 khối × 10 TX `BATTERY_MINT`, 10 lần | p50 **5,47** · p95 **11,42** · p99 **14,11** ms; 179 khối/s |
| Biến thể C (digest trả hằng số) | như trên | p50 0,055 ms |
| Biến thể B (hợp nhất, không interface, không digest) | như trên | p50 0,007 ms |
| Chi phí C4 = A − C | hiệu số | **5,546 ms/khối** (Wilcoxon p = 0,002) |
| Chi phí trừu tượng = C − B | hiệu số | 0,056 ms/khối (p = 0,002) |

- ⚠ Gate CoV không đạt ở các round digest (CoV 10–25%).

### Chưa có kết quả
- **E3** (3 codebase độc lập): chưa làm.
- **E7/B1** (so với dependency-cruiser, Semgrep, ArchUnit): tạm dừng; không có code và không có kết quả trong `test/`.

---

## 4. Cụm Docker — `test/docker-cluster/`

### 4.1 Script

| Script | Nguồn | Khác docker2o ở đâu |
|---|---|---|
| `scripts/run-c4-experiment.ps1` | docker2o | Chỉ đường dẫn `.env` |
| `scripts/analyze-c4-experiment.ps1` | docker2o | Giống hệt |
| `scripts/run-fault-tolerance-experiment.ps1` | docker2o | **Đã sửa:** mặc định heartbeat/watchdog 5000/15000/1000 ms; bỏ chế độ ép watchdog trong DryRun; đọc view từ `/pbft/status` |
| `rq6-run.ps1` | docker2o | Giống hệt |
| `run-tn3.ps1`, `analyze-tn3.ps1` | docker2o | Giống hệt |
| `scripts/start-node.sh`, `scripts/configure-network.sh` | docker2o | Giống hệt |
| `scripts/aggregate-results.js`, `scripts/run-experiment.sh` | docker2o | Giống hệt. Gọi `/benchmark/start`, endpoint này không tồn tại, nên **không dùng** |
| `scripts/run-c4-experiment_V1.ps1`, `analyze-c4-experiment-bk.ps1`, `analyze-c4-experiment_v2.ps1` | docker2o | Bản cũ hoặc bản sao lưu, **không dùng** |
| `scripts/preflight.ps1` | mới | — |
| `Dockerfile` | docker2o | Thêm python3/make/g++ để build better-sqlite3 |
| `docker-compose.yml` | docker2o | `PEERS` đang dùng **IP tạm** (dòng đánh dấu `# TẠM`) |

### 4.2 C4 trên mạng 4 node — `scripts/run-c4-experiment.ps1` → `results/c4-extended/`
**Phạm vi:** tiêm lệch appHash vào node1 rồi xem các backup có phát hiện không, dưới netem delay {5, 15, 30} ms × loss {1, 2, 3}%. Mỗi kịch bản chạy 2 phút có tải giao dịch. Mỗi điều kiện gồm 5 lần tự nhiên và 5 lần tiêm lỗi.

| Thư mục | Thời gian | Dùng được? | Kết quả |
|---|---|---|---|
| `20261104_002159` | 2026-11-04 00:21 | **Không.** Đồng hồ máy còn lệch ±180 s | DryRun: phát hiện 1/1 |
| `20261104_003543` | 2026-11-04 00:35 | **Không.** Bị dừng giữa chừng, không có `summary.json` | — |
| `20261104_003833` | 2026-11-04 00:38–00:43 | DryRun hợp lệ | 2 kịch bản (5 ms/1%): 40 khối, FP 0; tiêm lỗi phát hiện 1/1 |
| **`20261104_033425`** | **2026-11-04 03:34–07:31** | **Lần chạy đầy đủ chính thức** (90 kịch bản) | Xem bên dưới |

Kết quả của `20261104_033425`:
- Phát hiện **45/45** lỗi tiêm; DDR 1.0 ở cả 9 điều kiện.
- **0** mismatch tự nhiên trên **1.677** khối (45 lần tự nhiên, mỗi lần 36–39 khối). Các khối **không độc lập**: chúng là các khối liên tiếp trong cùng một lần chạy.
- **Độ trễ cơ chế** (backup nhận PRE-PREPARE → phát hiện lệch): trung bình **1,05 ms** (std 1,07; max 9), n = 179. Một lần chỉ 3/4 node ghi nhận vì node3 mất gói.
- **Độ trễ toàn trình** (tiêm lỗi → REJECT): trung bình **3,24 s** (std 0,96; min 2,89; max 6,33), n = 45.
  - Lệch chỉ được phát hiện ở PRE-PREPARE của khối kế tiếp, mà primary đề xuất khối mỗi 3.000 ms ([pbftNode.js:1028](../src/node/pbftNode.js#L1028)), nên độ trễ chủ yếu là thời gian chờ đó.
  - 4 lần khoảng 6,3 s là do phải chờ thêm một chu kỳ đề xuất.
- Trung bình theo điều kiện (s): 5ms/1% 4,31 · 5/2 2,97 · 5/3 2,96 · 15/1 2,95 · 15/2 4,29 · 15/3 2,95 · 30/1 2,91 · 30/2 2,92 · 30/3 2,90.
- `networkRecoveryTime` = 0 ms ở cả 45 lần: giá trị thật **dưới 1 s**. Thời gian trong log chỉ chính xác đến giây, nên phép trừ ra 0.
- **Không dùng** `blocksChecked`, `recovered`, `recoveryTimeMs`, `stalled` của các lần tiêm lỗi. Script chỉ hỏi node1, mà node1 là node bị tiêm lỗi (B20).
- Sau view-change, node lỗi (node1) bị cô lập: nó tự đề xuất view 2 nhưng chỉ có 1/3 phiếu. Ba node trung thực chạy tiếp.

### 4.3 Chịu lỗi khi kill node — `scripts/run-fault-tolerance-experiment.ps1` → `results/fault-tolerance/`
**Phạm vi:** chạy baseline, kill một node khi chuỗi đạt khoảng 10 khối, rồi quan sát tiếp. Đo thời gian tới khối đầu tiên sau kill, số view-change và double-commit.

| Thư mục | Thời gian | Dùng được? | Kết quả |
|---|---|---|---|
| `20261104_004745` | 2026-11-04 00:47 | **Không.** node1 bị tiêm lỗi do biến `INJECT_*` còn sót từ C4 | — |
| `20261104_010156` | 2026-11-04 01:01 | **Không.** Kẹt sau 1 khối (lỗi B14, đã sửa sau lần này) | — |
| `20261104_011618` | 2026-11-04 01:16 | **Không.** 0 khối sau kill, do tra DNS tên node đã chết | — |
| **`20261104_014059`** | **2026-11-04 01:40** | **DryRun hợp lệ** | Kill primary (node1) sau khối 9: phục hồi 5,6 s; 3/3 view-change; 0 double-commit |
| **`20261104_014616`** | **2026-11-04 01:46** | **Lần chạy đầy đủ chính thức** (5 lần, kill node 1, 2, 1, 3, 1) | 5/5 phục hồi; kill primary: 3/3 lần, mỗi lần 11,2 s; kill backup: 5,6 s; 0 double-commit; 79–81 khối sau kill |

⚠ Lưu ý:
- `recoverySeconds` chỉ nhận các giá trị 5,6 hoặc 11,2. Đó là bước polling của script, không phải độ phân giải thật.
- `meanTpsPostKill` (khoảng 0,20) chưa dùng được.
- Hai lần hợp lệ chạy với `PEERS` dùng IP tạm.

### 4.4 RQ6: kill primary — `rq6-run.ps1` → `results/rq6_*`
- **Phạm vi:** kill primary rồi chờ commit đầu tiên tối đa 180 s; đếm view-change và double-commit. Script **không gửi giao dịch** và **không lưu log node**.
- **Lần chạy:** 2026-11-04 03:17–03:20 (`rq6_summary_20261104_032028.json/.csv`, `rq6_kill_pbft-node1_20261104_032026.csv`).
- **Kết quả:** 1 lần thử, kill node1. Có 3 view-change, primary mới là node2, 0 double-commit, nhưng **không có commit nào trong 180 s** (`RecoveryTimedOut`). Vì không có tải giao dịch, rất có thể cụm đứng do không có gì để commit, không phải lỗi phục hồi.

### 4.5 TN3: độ trễ theo profile mạng — `run-tn3.ps1` + `analyze-tn3.ps1`
- **Phạm vi:** 4 profile (baseline, vehicular-ideal, vehicular-realistic, vehicular-stressed). Mỗi profile chờ 30 s, gửi 10 giao dịch, chờ thêm 30 s, rồi đo độ trễ.
- **Lần chạy:** 2026-11-04 khoảng 03:21–03:29. Kết quả ở `results/<profile>/`, `results/aggregated.json`; log ở `logs/<profile>/`.
- **Kết quả:** 10/10 giao dịch được commit. Độ trễ trung bình: baseline 90,5 · ideal 75,5 · realistic 89 · stressed 79,5 ms.
- ⚠ **Mỗi profile chỉ có 2 mẫu.** Compose ghi cứng delay cho từng node, nên các profile **chỉ khác nhau ở loss**. Không dùng để so sánh các profile.

---

## 5. Số liệu trong paper và kết quả tương ứng hiện có

| Số trong paper | Kết quả hiện có | Ghi chú |
|---|---|---|
| 46 module, 38 cạnh | `audit_results.json`, E1 | Khớp |
| 19 kịch bản, DDR 1.0, FPR 0 | `c4_scenario_logs.json`, E1 | Khớp |
| Bảng mutant M-C1..M-C3 | `detailed_mutation_logs.json`, E2 | Khớp; E2 có thêm M4 (C3b), M5, M6 và 30 mutant trên code thật |
| Audit 8,31 ms | E1: 15,41 ms | Không có lần chạy nào trong `test/` ra 8,31 ms |
| Digest 0,28 ms | rq3 (hash giả): 0,287 ms · E4 (code thật): 2,519 ms | 0,28 ms tương ứng với **hàm hash giả** |
| Dispatch 20–26 ns | rq3: 9,3 ns · E4: 4,5 ns | Không có lần chạy nào ra 20–26 ns |
| 45/45 lỗi tiêm, 0 mismatch tự nhiên | `c4-extended/20261104_033425`: 45/45, 0 | Khớp |
| 1.544 khối giám sát | 1.677 khối | Khác |
| Độ trễ phát hiện 2,1–5,4 s | 2,90–4,31 s (trung bình theo điều kiện) | Khác |
| Bảng II (3 codebase ngoài) | — | Chưa có (E3) |
| Hình 2 (candlestick) | — | `test/` không có script vẽ; dữ liệu để vẽ lại nằm trong `analysis_summary.json` → `perRunDetection` |

---

## 6. Tài liệu cũ trong `test/docker-cluster/`

Các file sau được viết từ trước và **có thể lệch** so với script và code hiện tại:
- `Cac-thi-nghiem-can-chay-moi-va-bo-sung.md`
- `Cach-do-TPS-trong-codebase-nay.md`
- `Metrics-can-thu-support-bai-bao-docker.md`
- `TASK_LIST_docker-remeasure.md`
- `TASK_LIST_thi-nghiem-moi-va-bo-sung.md`
- `CHANGELOG_bugfix_2026-08-28.md`

Hướng dẫn chạy hiện hành: `HUONG-DAN-CHAY-CUM-DOCKER.md`. Phần "Nhật ký chạy" cuối file đó ghi lại từng lần chạy Docker.
