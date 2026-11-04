# Điểm Kỹ Thuật Quan Trọng – VANET Blockchain Foundation

> **Mục đích:** Ghi lại các lỗ hổng đã phát hiện trong quá trình phát triển, nguyên nhân gốc rễ, và cách khắc phục. Tài liệu này hướng đến người đọc không nhất thiết phải hiểu code.
>
> **Cập nhật lần cuối:** 2026-06-22 (IS-7 — RQ1 mutation testing mở rộng sang codebase thật + đo lường E1/E2 extractor limitations + reorganize test/ theo rq1/rq2/rq3)

---

## TÓM TẮT CÁC LỖ HỔNG

> **Format:** Mỗi lỗ hổng ghi rõ ngày phát hiện và ngày vá để tránh dùng tài liệu outdated. Nếu một mục thiếu ngày — mục đó đang được kiểm tra hoặc chưa xác nhận.

### Lỗ Hổng Kiến Trúc (Design / Consensus)

| # | Tên lỗ hổng | Mức độ | Ngày phát hiện | Ngày vá |
|---|---|---|---|---|
| 1 | Không tương thích giữa Genesis Block (PoW) và PBFT Validation | 🟡 Trung bình | 2026-02-22 | 2026-02-22 (xử lý sẵn trong thiết kế) |
| 2 | Sync Chain dùng Longest Chain Rule – không verify PBFT commitProofs khi sync | 🔴 Nghiêm trọng | 2026-02-22 | 2026-02-22 |
| 3 | Broadcast PBFT không đến đích – không có gossip listener trong PBFTNode | 🔴 Nghiêm trọng | 2026-02-22 | 2026-02-22 |
| 4 | Balance lưu cứng trong file – không phản ánh thực trạng blockchain | 🔴 Nghiêm trọng | 2026-02-21 | 2026-02-21 |
| 5 | PoW Difficulty không nhất quán – block hợp lệ bị từ chối | 🔴 Nghiêm trọng | 2026-02-21 | 2026-02-21 |
| 6 | PBFT_MESSAGE không đăng ký trong MESSAGE_TYPES – Layer 0 validate reject | 🔴 Nghiêm trọng | 2026-02-23 | 2026-02-23 |
| 7 | `commitProofs` chỉ lưu nodeId strings, không verify ECDSA khi sync | 🔴 Nghiêm trọng | 2026-02-26 | 2026-02-26 (v2.1) |
| 8 | `messageHistory` không có TTL cleanup – memory leak khi chạy dài | 🟡 Trung bình | 2026-02-26 | 2026-02-26 (v2.1) |
| 9 | PBFT message đến sai view bị reject hàn, không có buffer | 🟡 Trung bình | 2026-02-26 | 2026-02-26 (v2.1) |
| 10 | Block trong pipeline bị drop sau View Change, không auto re-propose | 🟡 Trung bình | 2026-02-26 | 2026-02-26 (v2.1) |
| **11** | **TX hash/sign không đúng chuẩn: sign raw JSON, hash include signature** | 🟡 Trung bình | 2026-02-27 | 2026-02-27 (v2.2) |
| **12** | **`validatePeerBlocksPBFT()` không recompute hash trước khi verify commitProofs** | 🟠 Cao | 2026-02-27 | 2026-02-27 (v2.3) |
| **13** | **`peerPublicKeys` không có validator whitelist — attacker có thể tự register key** | 🟠 Cao | 2026-02-27 | ⚠️ #13A ✅ vá (v2.3.1) / #13B ❌ mở |

### Việc Cần Thực Hiện (Need Implement)

| # | Tên | Mức độ | Ngày ghi nhận | Trạng thái |
|---|---|---|---|---|
| TODO-1 | Benchmark script `benchmark/poc_bft_eval.js` (RQ1 + RQ6) | 🔴 Cao | 2026-04-02 | ❌ Chưa implement |
| TODO-2 | Điền `KNOWN_VALIDATORS` trong `global.js` trước benchmark | 🔴 Cao | 2026-04-02 | ⏳ Operational step |

### v2.4 Architecture Issues (IS series)

| # | Tên vấn đề | Mức độ | Ngày phát hiện | Trạng thái |
|---|---|---|---|---|
| IS-1 | Consensus (pbftService) gọi trực tiếp contractEngine.executeBlock() — vi phạm SoC | 🔴 Critical | 2026-04-08 | ✅ Fixed (Bước 3+4, v2.4) |
| IS-2 | SmartContractEngine, BatteryNFT, BatteryStateStore, ContractRegistry nằm sai trong `src/core/` | 🟠 High | 2026-04-08 | ✅ Fixed (Bước 2, v2.4) |
| IS-3 | `blockchain.js` (L1 Core) phụ thuộc BatteryStateStore (L3 Execution concern) | 🟠 High | 2026-04-08 | ✅ Fixed (Bước 5, v2.4) |
| IS-4 | `src/contract/` không thuộc rõ layer nào ("floating layer") | 🟡 Medium | 2026-04-08 | ✅ Fixed (Bước 2, v2.4) |
| IS-5 | Không có AppHash / StateRoot sau mỗi block execution | 🟡 Medium | 2026-04-08 | ✅ Fixed (Bước 7, v2.4) |
| IS-6 | `pbftNode.js` dùng `this.blockchain.batteryStateStore` sau khi T-12 đã xóa field này khỏi `Blockchain` class | 🔴 Critical | 2026-04-09 | ✅ Fixed (2026-04-09) |
| IS-7 | RQ1 (paper Section IV) chỉ mutate synthetic 6-module baseline, chưa chứng minh bắt lỗi trên codebase thật 46-module | 🟡 Trung bình | 2026-06-21 | ✅ Fixed (2026-06-21, Nhóm A — `test/mutation_runner_real.js`) |

**IS-6 Detail (phát hiện 2026-04-09 khi review v2.4):**

`pbftNode.js` constructor (dòng 47, 52) vẫn dùng `this.blockchain.batteryStateStore` để khởi tạo `SmartContractEngine` và `ExecutionEngine`. Nhưng sau T-12, `Blockchain` class đã xóa `this.batteryStateStore` — field này là `undefined`.

**Hậu quả runtime (không bị tests phát hiện vì test dùng mock):**
- `ExecutionEngine` constructor throw ngay: `"ExecutionEngine: stateStore is required"`
- `stationNode.js` lines 108, 161, 238, 278 — `this.blockchain.batteryStateStore.getBattery()` → TypeError
- `cooperationService.js` lines 75, 132, 289, 319 — `this.blockchain.batteryStateStore.*` → TypeError
- `routes/station.js` và `routes/battery.js` — `node.blockchain?.batteryStateStore` trả về `undefined` → route crash

**Fix đã áp dụng (2026-04-09):**  
`pbftNode.js` constructor tự tạo `const stateStore = new BatteryStateStore()` sau đó:
1. Truyền `stateStore` vào `SmartContractEngine` và `ExecutionEngine` trực tiếp
2. Gán `this.blockchain.batteryStateStore = stateStore` (bridge) để `stationNode`, `cooperationService`, `routes` tiếp tục dùng được
3. Gán `blockchain.onBlocksRestored` callback SAU khi `executionEngine` đã được tạo

19 integration tests mới trong `test/node/pbftNode.init.test.js` verify toàn bộ wiring. Tổng tests: 212/212 pass.

---

**IS-1 Fix Detail (Bước 4):**  
`pbftService.js` đã refactor: xóa `contractEngine`, thay bằng `this.exec` (duck-type `executionInterface`).  
- `propose()`: `contractEngine.executeBlock()` → `this.exec.processProposal(block)`, lấy `result.contractResults`  
- `onPrePrepare()`: tương tự, so sánh `localResult.contractResults` thay vì raw array  
- `pbftNode.js`: ExecutionEngine khởi tạo **trước** PBFTService, truyền qua constructor field `executionInterface`  
- `executionEngine.js`: thêm `reason` field trong error response của `processProposal()`  

### Lỗi Kỹ Thuật (Implementation Bugs)

| # | Tên lỗi | Mức độ | Ngày phát hiện | Ngày vá |
|---|---|---|---|---|
| B1 | PoW difficulty mismatch (3 vs 4) trong `validateSingleBlock` | 🔴 Critical | 2026-02-21 | 2026-02-21 |
| B2 | Genesis block hash không qua PoW validation | 🔴 Critical | 2026-02-21 | 2026-02-21 |
| B3 | `logInfo` not defined trong `app.js` – crash khi khởi động | 🔴 Critical | 2026-02-21 | 2026-02-21 |
| B4 | Balance hardcode = 100 trong wallet response | 🔴 Critical | 2026-02-21 | 2026-02-21 |
| B5 | Nodes route dùng legacy `BlockchainNode` instantiation trực tiếp | 🟡 High | 2026-02-21 | 2026-02-21 |
| B6 | God Object `BlockchainNode` – inline routes 148 dòng | 🟡 High | 2026-02-21 | 2026-02-21 |
| B7 | `logInfo` dùng cho error messages trong `validateSingleBlock` | 🟢 Medium | 2026-02-21 | 2026-02-21 |
| B8 | Console logs xuất hiện trong Unit Tests | 🟢 Medium | 2026-02-21 | 2026-02-21 |
| B9 | `MinimalBatteryContract` dùng `Date.now()` cho timestamp fields — non-deterministic giữa primary và backup → `EXECUTION_RESULTS_MISMATCH` | 🔴 Critical | 2026-05-01 | 2026-05-01 ✅ |
| B10 | Mixed workload TX (DEPOSIT/MEASURE/RENT) fail silently vì battery chưa tồn tại trong stateStore → RQ2.c kết quả không hợp lệ | 🔴 Critical | 2026-05-01 | 2026-05-01 ✅ |
| B11 | `computeWeightsAtHeight` override gọi `normalizeWeights()` với stateStore rỗng → totalCS=0 → equal-weight fallback → PoC-BFT ≡ PBFT trong RQ2.a | 🔴 Critical | 2026-05-01 | 2026-05-01 ✅ |
| B12 | REPEAT_RUNS=3 không đủ — CV đến 43% tại n=19, kết quả không ổn định thống kê | 🟠 High | 2026-05-01 | 2026-05-01 ✅ (tăng lên 5, thêm CV re-run) |
| B13 | False `APPHASH_DIVERGENCE` trong benchmark: backup node nhận PRE-PREPARE round N+1 trước khi commit callback của round N kịp `addBlock()` vào local chain → `prevBlock.appHash = null` → mismatch | 🟡 Medium | 2026-05-01 | 2026-05-01 ✅ (pass `null` lastAppHash trong benchmark) |
| B14 | **Kẹt đổi view sau khi tắt Primary** (cụm Docker 6a, `test/docker-cluster/results/fault-tolerance/20261104_010156`): node2 gửi VIEW-CHANGE view 2 (gói bị mất tới node3), 1 s sau PREPARE đến muộn của view 1 đưa node2 tới PREPARED → `_viewChangeInFlight = false` (`_evaluatePrepare`) → `_scheduleViewChangeResend` bỏ qua, không gửi lại → node3 (Primary view 2) dừng ở 2/3 phiếu, node2 lên view 3 một mình, node3/node4 không có timer leo thang → không commit khối nào sau block 10. Lệch Castro & Liskov 1999 §4.4 ("stops accepting messages other than checkpoint, view-change, and new-view") | 🟠 High | 2026-11-04 | 2026-11-04 ✅ (`_leftCurrentView()`: bỏ PRE-PREPARE/PREPARE/COMMIT của view hiện tại khi đã gửi VIEW-CHANGE; 4 test mới trong `pbftService.viewChangeLiveness.test.js`; đã chạy lại trên cụm Docker: `fault-tolerance/20261104_014059` và `20261104_014616` phục hồi 5/5 lần, 0 double-commit — chạy với `PEERS` dùng IP tạm, xem B15) |
| B15 | **Tra DNS tên node đã chết làm chậm gửi tin trong cụm Docker** (`fault-tolerance/20261104_011618`): `dns.lookup` (getaddrinfo, chạy trên threadpool libuv) cho tên của container đã dừng mất ~4,95 s; các lookup đang chờ chiếm threadpool nên lookup tên node còn sống cũng chậm theo (đo trong container: `dns.lookup('node3')` 4753 ms, `dns.resolve4('node3')` 4 ms). Hệ quả: sau khi tắt node, gửi tin qua `gossipService.js` (node-fetch) bị trễ, cụm không commit được khối. **Tạm thời:** `test/docker-cluster/docker-compose.yml` đổi `PEERS` sang IP tĩnh (dòng đánh dấu `# TẠM`). Hướng sửa đề xuất (chờ duyệt): lookup không chặn bằng `dns.resolve4/6` cho tên peer, truyền `agent` có `lookup` riêng vào các lời gọi fetch trong `gossipService.js`; sau đó hoàn tác IP và chạy lại bài chịu lỗi | 🟠 High | 2026-11-04 | chưa fix (đang dùng IP tạm) |

---

## CHI TIẾT TỪNG LỖ HỔNG

> Format mỗi mục: **📅 Ngày phát hiện | Ngày vá** ghi cuối mỗi section.

### IS-7 — RQ1 (Soundness) chỉ verify trên synthetic baseline, chưa verify trên codebase thật

**Mức độ:** 🟡 Trung bình — không phải bug runtime, là gap về rigor học thuật trong validation framework (paper Section IV).

#### Bối cảnh

RQ1 trong paper (`paper/main.txt` dòng 463-493) chứng minh soundness bằng cách cấy 4 mutant (M-C1..M-C4) và kiểm tra analyzer có bắt được không. Trước fix này, `mutation_runner.js` và `extended_mutation_runner.js` chỉ cấy mutant vào một baseline **6-module synthetic** tự viết (`L0_network.js`...`L5_api.js`), hoàn toàn tách biệt với `src/` — bản 46-module thật mà RQ2 (`analyzer.js`) audit.

#### Vấn đề

- RQ1 chứng minh đúng **logic detection trên ví dụ tối giản**, chưa chứng minh **analyzer áp dụng đúng trên codebase thật** khi lỗi xuất hiện ở đó.
- M-C4 (appHash bypass) trong `mutation_runner.js` không chạy thật — kết quả `c4_caught: true` là **hardcode**, không phải output của một engine thực thi mutant (vi phạm tuyên bố phương pháp luận "we re-run the full validation framework and observe which checks fire").
- C1/C2/C3 detection logic bị viết trùng lặp giữa `mutation_runner.js`, `extended_mutation_runner.js`, và `analyzer.js` — rủi ro drift (ví dụ bản basic không robust với whitespace/newline evasion mà bản extended đã sửa).

#### Cách khắc phục đã áp dụng (Nhóm A — đóng gap "framework bắt lỗi trên codebase thật")

File mới `mutation_runner_real.js`: với mỗi criterion C1-C4, copy `src/` (46-module thật) ra thư mục tạm, cấy 1 mutant tối giản vào đúng vị trí thật, chạy lại logic phát hiện, ghi log, rồi xóa thư mục tạm (không sửa `src/` thật).

| Mutant | Target file thật | Kết quả |
|---|---|---|
| M-C1-real | `core/blockchain.js` (L1→L3 upward) | detected=true |
| M-C2-real | `routes/blockchain.js` (illegal finalizeBlock call) | detected=true |
| M-C3-real | `consensus/pbftService.js` (L2→L3 direct import) | detected=true |
| M-C4-real | `execution/executionEngine.js` (appHash bypass, patch `_computeStateRoot`) | detected=false (đúng kỳ vọng — chứng minh mutant disable đúng cơ chế check) |

Refactor `analyzer.js`: tách logic quét C1/C2/C3 thành hàm `auditSrcDir(srcDir)` tái sử dụng được — `mutation_runner_real.js` gọi lại đúng hàm này trên thư mục tạm, loại bỏ trùng lặp detection logic giữa RQ1 và RQ2.

M-C4-real chạy qua `ExecutionEngine` thật được load từ bản copy (không hardcode): patch `_computeStateRoot()` luôn trả hash cố định, sau đó dựng 1 scenario divergence thật (cycleCount khác giữa primary/backup) và xác nhận divergence không còn bị `backupRejects()` phát hiện — đúng là một mutant thật.

**Giới hạn còn lại (Nhóm A):** chỉ đại diện 1 vị trí/criterion trên codebase thật, chưa test các biến thể evasion thực tế khác mà paper chưa tự khai báo (ví dụ re-export trung gian nhiều hop) — phạm vi này cố ý không mở rộng thêm, để tránh tập hợp mở không có tiêu chí dừng.

#### Đo lường 2 hạn chế extractor đã được paper tự khai báo (E1, E2 — 2026-06-22)

Paper (`main.txt` dòng 453-461, Section IV Setup) tự khai báo 3 hạn chế lý thuyết của regex-based extractor — *"path aliases are not resolved, conditional imports are not statically visible, and compile-time resolution in languages like Rust cannot be observed"* — nhưng kết luận "none of these patterns appear [in the reference codebase]" **chưa được kiểm chứng bằng thực nghiệm**, chỉ là khẳng định lý thuyết.

Đã bổ sung 2 probe vào `mutation_runner_real.js` để đo lường 2/3 hạn chế đó trên chính codebase thật (hạn chế thứ 3 — compile-time resolution ở Rust/C++ — không áp dụng vì hệ thống dùng Node.js):

| Probe | Hạn chế paper khai báo | Cách cấy | Kết quả thật |
|---|---|---|---|
| E1-PathAlias | "path aliases are not resolved" | C1 violation (L1→L3) viết qua module alias trung gian (`require(aliasPath)` với `aliasPath` lấy từ `pathAlias.js`) | **detected=false** |
| E2-DynamicImport | "conditional imports are not statically visible" | C1 violation viết qua `require(variable)` thay vì `require('literal-string')` | **detected=false** |

**Kết luận đo lường:** cả 2 case đều không bị bắt — đúng khớp với dự đoán lý thuyết của paper. Đây là kết quả thật, không phải giả định: **quyết định không sửa `analyzer.js`** để vá 2 hạn chế này (giữ regex extractor đơn giản, không thêm dependency ngoài — đúng trade-off paper đã chọn ở dòng 457-458: *"Replacing the regex pass with an AST-level parser would eliminate all three limitations at the cost of external dependencies"*). Vì không sửa code, **không cập nhật paper** — tuyên bố hiện tại trong paper (dòng 453-461) vẫn đúng và không cần đổi.

**Ý nghĩa của việc đo lường (dù không fix):** chuyển 2 hạn chế từ "giả định lý thuyết chưa kiểm chứng" thành "đã đo lường thực nghiệm trên codebase thật, kết quả khớp dự đoán" — tăng độ tin cậy của tuyên bố trong paper mà không cần thay đổi gì. Log chi tiết: `test/results/mutation_logs_real.json` (entries `E1-PathAlias`, `E2-DynamicImport`).

**Reorganize thư mục (2026-06-22):** để tránh nhầm lẫn giữa `mutation_runner.js` (RQ1 trên baseline synthetic) và `mutation_runner_real.js` (RQ1 trên codebase thật) khi nằm chung 1 thư mục, toàn bộ script được tách theo từng RQ:
- `test/rq1/` — `mutation_runner.js`, `extended_mutation_runner.js`, `mutation_runner_real.js`, `synthetic_baseline/`
- `test/rq2/` — `analyzer.js`, `c4_scenario_runner.js`, `src/` (46-module reference codebase)
- `test/rq3/` — `rq3_overhead.js`
- `test/results/` giữ chung ở cấp ngoài vì `analyzer.js` tổng hợp output từ cả 3 RQ.

Xem `test/README.md` (mục "Layout" và "Why `mutation_runner.js` and `mutation_runner_real.js` are two separate files") để biết lý do tách 2 file mutation runner và đường dẫn chạy lệnh mới.

📅 Phát hiện: 2026-06-21 | Vá: 2026-06-21 (`mutation_runner_real.js` [NEW], refactor `analyzer.js`) | Reorganize: 2026-06-22

---

### B10 — Mixed workload TX fail silently (no pre-minted state)

**Mức độ:** 🔴 Critical — kết quả RQ2.c không hợp lệ

BATTERY_DEPOSIT, BATTERY_MEASURE, BATTERY_RENT trong `makeMixedBatch()` cần battery đã tồn tại trong `stateStore`. Khi stateStore rỗng, `MinimalBatteryContract` trả về `{ success: false, stateChange: null }` nhưng không throw — TX bị treat là no-op. Block vẫn commit với TPS đo được, nhưng workload thực tế gần như toàn bộ là no-op, không phải mixed contract execution. RQ2.c đo overhead của "TX có txType nhưng không làm gì" thay vì overhead thực của contract execution.

**Fix:** `preMintBatteries()` trong `runOnce()` khi `workload === 'mixed'` — inject state trực tiếp vào tất cả nodes qua `applyBatteryState()` trước khi chạy rounds.

📅 Phát hiện: 2026-05-01 | Vá: 2026-05-01

---

### B11 — computeWeightsAtHeight override → PoC-BFT ≡ PBFT trong benchmark

**Mức độ:** 🔴 Critical — so sánh RQ2.a không có ý nghĩa

`buildNode()` override `computeWeightsAtHeight` để tránh phụ thuộc lịch sử blockchain. Nhưng implementation gọi `this.normalizeWeights(nodeIds)` → `computeNodeCS(id)` → `getBatteriesByOwner(id)` → trả về `[]` (mock stateStore rỗng) → `totalCS=0` → equal-weight fallback → mọi node weight = 1/N → PoC-BFT hoạt động giống hệt PBFT round-robin. Overhead% = 0% hoặc noise.

**Fix:** Override thay bằng skewed weight distribution cứng: node-0 giữ `n×2` raw score, các node còn lại giữ `1` raw score → node-0 luôn là primary (CS-weighted) vs PBFT rotate round-robin → đây mới là so sánh có ý nghĩa.

📅 Phát hiện: 2026-05-01 | Vá: 2026-05-01

---

### B9 — Non-deterministic timestamps trong MinimalBatteryContract → EXECUTION_RESULTS_MISMATCH

**Mức độ:** 🔴 Critical (block không commit được khi chạy mixed workload trong RQ2 benchmark)

**Nguyên nhân:**  
`MinimalBatteryContract.execute()` (trong `clusterFactory.js`) dùng `Date.now()` trực tiếp cho các field `lastMeasuredAt`, `createdAt`, `depositedAt`, `slashedAt` trong `stateChange`. Primary tính lúc t₁, backup tính lúc t₁+Δ (vài ms sau khi nhận PRE-PREPARE) → `stateChange` object khác nhau → `JSON.stringify(localResult.contractResults) !== JSON.stringify(block.contractResults)` → `EXECUTION_RESULTS_MISMATCH` → backup từ chối block → consensus không đạt quorum.

**Triệu chứng:**
```
❌ [PBFT] Execution results mismatch at backup node-1
❌ [PBFT] Execution results mismatch at backup node-2
...
```
Lỗi chỉ xuất hiện khi TX có `txType` (BATTERY_MINT, BATTERY_MEASURE, BATTERY_DEPOSIT, BATTERY_SLASH). Plain TX `{hash, from, to, amount}` không trigger `stateChange` → không bị ảnh hưởng.

**Fix đã áp dụng (2026-05-01):**  
Thay `Date.now()` bằng `tx.timestamp` — timestamp đã được primary đưa vào TX trước khi broadcast. Vì backup nhận TX từ block của primary (không tự tạo), `tx.timestamp` là giá trị xác định giữa tất cả nodes. Đây là pattern chuẩn của deterministic VM (Cosmos SDK, EVM đều dùng block.timestamp thay vì wall clock).

**Files sửa:**  
- `src/experiments/utils/clusterFactory.js` — `MinimalBatteryContract.execute()`: `Date.now()` → `tx.timestamp ?? 0`  
- `src/experiments/rq2_tps.js` — `makeMixedBatch()`: cố định `batchTs = Date.now()` một lần cho toàn batch, tất cả TX dùng chung giá trị này

📅 Phát hiện: 2026-05-01 | Vá: 2026-05-01

---

### Lỗ hổng 1 — Genesis Block & Chuyển đổi từ PoW sang PBFT

**Mức độ:** 🟡 Trung bình (tiềm ẩn, nhưng đã được xử lý đúng trong thiết kế)

#### Bối cảnh

Trong hệ thống blockchain, mỗi chain đều cần một **block khởi đầu (Genesis Block)** — block đầu tiên không có "block cha". Đây là điểm tham chiếu chung cho toàn mạng.

Khi hệ thống chuyển từ cơ chế đồng thuận cũ (Proof-of-Work – PoW) sang cơ chế mới (PBFT), đặt ra câu hỏi: **Genesis Block được tạo theo chuẩn PoW — nó có được chấp nhận trong chế độ PBFT không?**

#### Câu hỏi cụ thể

- Trong PBFT, mỗi block phải có **commit signatures** từ ≥ 2/3 số nodes để được xác thực.
- Genesis Block **không thể** có các signatures này (vì khi khởi tạo, mạng chưa tồn tại).
- Nếu PBFT kiểm tra Genesis Block theo cùng tiêu chuẩn → hệ thống sẽ **từ chối block khởi đầu** → toàn bộ chain bị coi là không hợp lệ.

#### Nguyên nhân tiềm ẩn

Đây là vấn đề kiến trúc khi thiết kế hệ thống lai (PoW genesis + PBFT cho các block sau): hai cơ chế có quy tắc xác thực khác nhau, không thể áp dụng cùng một tiêu chí.

#### Cách khắc phục đã áp dụng

Thiết kế PBFT validation **áp dụng ngoại lệ cho Genesis Block**: block đầu tiên (index = 0) chỉ cần kiểm tra địa chỉ "block cha" đúng với giá trị cố định toàn mạng — không yêu cầu commit signatures. Tất cả các block từ index = 1 trở đi phải có đủ signatures PBFT.

**Kết quả:** Toàn mạng chia sẻ cùng Genesis Block hợp lệ, và PBFT hoạt động bình thường từ block tiếp theo.

> 📅 **Phát hiện:** 2026-02-22 | **Vá:** 2026-02-22 (xử lý sẵn trong thiết kế ban đầu)

---

### Lỗ hổng 2 — Sync Chain dùng "Longest Chain Rule" trong môi trường PBFT

**Mức độ:** 🔴 Nghiêm trọng

#### Bối cảnh

Khi một node mới gia nhập mạng blockchain (hoặc khi một node khởi động lại sau khi offline), nó cần **đồng bộ dữ liệu** (sync) từ các node khác. Câu hỏi đặt ra: dữ liệu từ node nào là "đúng"?

Trong blockchain truyền thống (PoW như Bitcoin), quy tắc đơn giản: **chain dài nhất là chain đúng** (Longest Chain Rule). Lý do: chain dài hơn đồng nghĩa với nhiều "công sức tính toán" (mining) hơn.

#### Vấn đề

Khi chuyển sang **PBFT**, quy tắc này **không còn đúng nữa**. Lý do:

1. **PBFT không có fork** — mạng đồng thuận theo cơ chế biểu quyết, chỉ tồn tại **một phiên bản chain duy nhất** tại mọi thời điểm.
2. **Chain dài hơn không đồng nghĩa với chain đúng** — kẻ xấu có thể tạo ra một chain giả với nhiều blocks hơn nhưng không có signatures xác thực hợp lệ.
3. **Tiêu chí đúng trong PBFT là:** mỗi block phải có đủ commit signatures từ ít nhất 2f+1 nodes (trong đó f là số nodes có thể bị lỗi/tấn công).

#### Hậu quả nếu không vá

Một attacker có thể:
1. Tạo một blockchain giả với nhiều blocks hơn chain thật.
2. Khi một node mới join mạng, dùng Longest Chain Rule → node mới bị "lừa" nhận chain giả.
3. Chain giả không có commitProofs hợp lệ, nhưng hệ thống **không kiểm tra** điều này khi sync.
4. **Node bị cô lập** khỏi phiên bản blockchain thật của mạng.

#### Cách khắc phục đã áp dụng

Khi PBFT Node thực hiện sync, quy trình xác thực được bổ sung thêm bước: **kiểm tra từng block trong chain nhận được có đủ commit signatures hợp lệ không**. Chỉ khi TẤT CẢ blocks (trừ Genesis) đều có đủ signatures thì chain mới được chấp nhận, bất kể độ dài.

**Kết quả:** Attacker không thể "inject" chain giả vào node mới join mạng, dù chain giả dài hơn chain thật.

> 📅 **Phát hiện:** 2026-02-22 | **Vá:** 2026-02-22 (`blockchain.validatePeerBlocksPBFT()` + `PBFTNode.syncOnStartup()` override)

---

### Lỗ hổng 3 — Broadcast PBFT không đến đích: Message bị bỏ qua

**Mức độ:** 🔴 Nghiêm trọng (Protocol-breaking)

#### Bối cảnh

Trong PBFT, quá trình đồng thuận diễn ra qua **3 vòng giao tiếp** giữa các nodes:
1. **PRE-PREPARE**: Node chủ (Primary) gửi block đề xuất cho tất cả nodes.
2. **PREPARE**: Mỗi node phản hồi xác nhận đã nhận block.
3. **COMMIT**: Sau khi đủ phiếu PREPARE, mỗi node gửi phiếu COMMIT.

Toàn bộ 3 vòng này được truyền qua hệ thống **Gossip** — cơ chế mạng P2P lan truyền thông điệp đến tất cả nodes.

#### Vấn đề

Khi Primary Node broadcast thông điệp PBFT (PRE-PREPARE), hệ thống Gossip **gửi thành công đến tất cả peers**. Tuy nhiên, khi peer nodes nhận được thông điệp, chúng **không biết cần làm gì với nó**.

**Nguyên nhân kỹ thuật (đơn giản hóa):** Hệ thống Gossip hoạt động như một "hòm thư tập thể". Mỗi loại thư (message type) cần có người nhận chỉ định để đọc. Các loại thư cũ (sync blockchain, block mới, transaction mới) đều đã có người nhận. Nhưng loại thư mới **"PBFT_MESSAGE"** — được thêm khi implement PBFT — **không có ai đăng ký nhận**. Kết quả: thư được bỏ vào hòm, nhưng không ai đọc.

#### Hậu quả

- Primary Node broadcast PRE-PREPARE ✅
- Gossip lan truyền thành công đến tất cả ✅
- Các node nhận được "phong bì" ✅
- Nhưng "phong bì" bị bỏ qua, không mở ra ❌
- Không có PREPARE votes → không bao giờ đạt đủ votes → block không bao giờ được commit ❌
- **Toàn bộ PBFT consensus bị tê liệt hoàn toàn trong môi trường đa-node thực tế.**

#### Cách khắc phục đã áp dụng

PBFT Node đăng ký thêm **một "người nhận" mới** cho loại thư PBFT, với logic xử lý rõ ràng: nhận PRE-PREPARE → forward vào giai đoạn PREPARE; nhận PREPARE → tích lũy phiếu; nhận COMMIT → kiểm tra đủ phiếu và commit block. Vòng đồng thuận được khép kín hoàn toàn.

**Kết quả:** Toàn bộ 3 pha PBFT hoạt động qua mạng P2P, không chỉ trong phạm vi một node đơn.

> 📅 **Phát hiện:** 2026-02-22 | **Vá:** 2026-02-22 (`PBFTNode.setupGossipListeners()` override thêm handler `PBFT_MESSAGE`)

---

### Lỗ hổng 6 — PBFT_MESSAGE Chưa Đăng Ký Trong MESSAGE_TYPES (Layer 0 Critical)

**Mức độ:** 🔴 Nghiêm trọng (Protocol-silent — lỗi không sinh error log)

#### Bối cảnh

Hệ thống Gossip kiểm tra **loại message** trước khi xử lý bằng hàm `validateMessage()`. Hàm này đối chiếu message type với danh sách `MESSAGE_TYPES` trong `broadcastService.js`. Nếu không có trong danh sách — message bị **từ chối ngay lập tức, im lặng**.

#### Vấn đề

`PBFT_MESSAGE` dùng để truyền thông điệp PBFT (PRE-PREPARE, PREPARE, COMMIT, VIEW-CHANGE) **chưa được thêm vào `MESSAGE_TYPES`**. Kết quả:

1. Primary broadcast `PBFT_MESSAGE` qua Gossip ✅
2. Gossip nhận message từ mạng ✅
3. `validateMessage()` kiểm tra: "PBFT_MESSAGE không có trong danh sách" → **reject** ❌
4. Message bị bỏ trước cả bước dedup và routing ❌
5. Event `PBFT_MESSAGE` không emit → PBFTNode listener không được gọi ❌

#### Mối quan hệ với Lỗ hổng 3

Lỗ hổng 3 (không có listener) và Lỗ hổng 6 (chưa đăng ký trong TYPE list) là **hai tầng block độc lập** trên cùng pipeline. Nếu chỉ vá Lỗ hổng 3 mà bỏ qua Lỗ hổng 6 → message vẫn bị chặn từ Layer 0 trước khi đến Layer 3. Cả hai phải được vá đồng thời.

#### Điều nguy hiểm: Không có error log

Lỗi này **không tạo ra bất kỳ error log nào**. `validateMessage()` trả về `false` một cách im lặng. Developer có thể tốn nhiều giờ debug mà không biết nguyên nhân.

#### Cách khắc phục

- Thêm `PBFT_MESSAGE: 'PBFT_MESSAGE'` vào enum `MESSAGE_TYPES` (`broadcastService.js`)
- Thêm `case MESSAGE_TYPES.PBFT_MESSAGE:` vào switch `handleMessageByType()` (`gossipService.js`) → emit event
- Dedup **tự động** qua `messageHistory` đã có (key: `type_senderId_timestamp`)

**Kết quả:** Message pipeline khép kín từ Layer 0 đến Layer 3 (Consensus). Không còn silent reject.

> 📅 **Phát hiện:** 2026-02-23 | **Vá:** 2026-02-23 (`broadcastService.js` + `gossipService.js`)

---

### Lỗ hổng 4 — Balance Lưu Cứng Trong File

**Mức độ:** 🔴 Nghiêm trọng

#### Bối cảnh & Vấn đề

Phiên bản cũ lưu số dư tài khoản (balance) trong file JSON với giá trị cố định `100`. Khi người dùng nhận thêm tiền hoặc chi tiêu, file không được cập nhật tự động — gây ra số dư hiển thị sai hoàn toàn so với thực tế.

Đây vi phạm nguyên tắc cơ bản của blockchain: **blockchain mới là nguồn sự thật duy nhất (source of truth)**. Số dư của một địa chỉ phải được tính bằng cách tổng hợp toàn bộ giao dịch liên quan trên chain.

#### Hậu quả

- Người dùng A nhận 50 coin → số dư hiển thị vẫn là 100 (giá trị cũ trong file)
- Người dùng B gửi một giao dịch → hệ thống báo lỗi hoặc cho phép chi tiêu quá số dư thực
- Không có khả năng audit → không thể kiểm chứng

#### Cách khắc phục

Balance được **tính toán trực tiếp từ blockchain** mỗi khi có yêu cầu: xét toàn bộ lịch sử giao dịch đã được xác nhận, cộng nhận, trừ chi. File JSON chỉ lưu **khóa mã hóa** (private key, public key) — không lưu balance.

> 📅 **Phát hiện:** 2026-02-21 | **Vá:** 2026-02-21 (`blockchain.calculateBalance()`)

---

### Lỗ hổng 5 — PoW Difficulty Không Nhất Quán

**Mức độ:** 🔴 Nghiêm trọng

#### Bối cảnh & Vấn đề

Proof-of-Work yêu cầu block hash phải bắt đầu bằng một số lượng ký tự `0` nhất định (gọi là "difficulty"). Hệ thống cũ định nghĩa difficulty ở 3 nơi khác nhau với các giá trị khác nhau (`3` ở nơi này, `4` ở nơi kia).

Kết quả: block được tạo ra với difficulty `3` bị node khác từ chối vì node đó yêu cầu difficulty `4`. Hoặc ngược lại: block không hợp lệ được chấp nhận vì threshold quá thấp.

#### Hậu quả

- Nodes trong cùng mạng không thể đồng thuận: mỗi node có tiêu chí xác thực khác nhau.
- Block hợp lệ bị reject → mạng bị chia cắt (network partition).
- Tiềm ẩn nguy cơ double-spend nếu hai phần mạng tồn tại song song.

#### Cách khắc phục

Tập trung toàn bộ cấu hình vào **một file duy nhất** (`global.js`). Mọi module trong hệ thống đều import giá trị từ nguồn duy nhất này — không còn giá trị hardcode rải rác.

> 📅 **Phát hiện:** 2026-02-21 | **Vá:** 2026-02-21 (`config/global.js` `DEFAULT_DIFFICULTY=4`)

---

## LỖI KỸ THUẬT ĐÃ SỬA (Implementation Bugs)

> **Phân loại:** Các lỗi phát hiện trong quá trình post-review – không phải lỗ hổng kiến trúc mà là lỗi code cụ thể. Tất cả đã được fix và xác nhận qua kiểm tra code ngày 2026-02-26.

---

### Bug B1 — PoW Difficulty Mismatch (3 vs 4) trong `validateSingleBlock`

**Mức độ:** 🔴 Critical

#### Vấn đề

`validateSingleBlock()` trong `blockchain.js` dùng giá trị `difficulty = 3` hardcode để kiểm tra hash prefix, trong khi genesis block và mining dùng `difficulty = 4`. Kết quả: block hợp lệ bị reject hoặc block không hợp lệ được chấp nhận.

#### Cách khắc phục

Tập trung difficulty vào `config/global.js` (`MINING.DEFAULT_DIFFICULTY = 4`). `blockchain.js` import và dùng `DIFFICULTY` từ config:

```javascript
const { MINING } = require('../config/global');
const DIFFICULTY = MINING.DEFAULT_DIFFICULTY;  // Nguồn duy nhất
const DIFFICULTY_PREFIX = '0'.repeat(DIFFICULTY);
```

> 📅 **Phát hiện:** 2026-02-21 | **Vá:** 2026-02-21 (`config/global.js` + `blockchain.js`)

---

### Bug B2 — Genesis Block Hash Không Qua PoW Validation

**Mức độ:** 🔴 Critical

#### Vấn đề

Genesis block được tạo nhưng hash không đáp ứng PoW difficulty requirement (không bắt đầu bằng đủ số `0`). Khi validation chạy, genesis block bị reject → toàn bộ chain invalid.

#### Cách khắc phục

`Blockchain.addBlock()` gọi `generateHash(block)` để mining genesis block đúng chuẩn PoW. Hash được lưu vào `GENESIS_PREVIOUS_HASH` config để đảm bảo nhất quán toàn mạng.

> 📅 **Phát hiện:** 2026-02-21 | **Vá:** 2026-02-21 (`blockchain.js addBlock()` + `config/global.js`)

---

### Bug B3 — `logInfo` Not Defined trong `app.js` (Crash on Startup)

**Mức độ:** 🔴 Critical

#### Vấn đề

`app.js` sử dụng `logInfo` và `logError` nhưng không import từ `logger.js`. Node crash ngay khi khởi động với `ReferenceError: logInfo is not defined`.

#### Cách khắc phục

Thêm import đúng vào đầu `app.js`:

```javascript
const { logInfo, logError } = require('./src/utils/logger');
```

> 📅 **Phát hiện:** 2026-02-21 | **Vá:** 2026-02-21 (`app.js` line 5)

---

### Bug B4 — Balance Hardcode = 100 trong Wallet Response

**Mức độ:** 🔴 Critical  
*(Liên quan đến Lỗ hổng 4 – được ghi chi tiết ở trên)*

#### Vấn đề

API `/wallet/:address/balance` trả về `balance: 100` hardcode từ file JSON, bất kể trạng thái thực tế của blockchain. Đây là biểu hiện cụ thể của Lỗ hổng 4 (Balance lưu cứng trong file).

#### Cách khắc phục

WalletService được inject `blockchain` qua constructor. Balance tính động bằng `blockchain.calculateBalance(address)` mỗi khi có yêu cầu.

> 📅 **Phát hiện:** 2026-02-21 | **Vá:** 2026-02-21 (`blockchain.calculateBalance()` + `walletService` DI)

---

### Bug B5 — Nodes Route Dùng Legacy `BlockchainNode` Instantiation

**Mức độ:** 🟡 High

#### Vấn đề

`routes/nodes.js` tạo `BlockchainNode` instance trực tiếp thay vì nhận qua dependency injection. Dẫn đến route nodes không có quyền truy cập vào blockchain state thực của node đang chạy.

#### Cách khắc phục

Routes nhận `node` instance làm tham số (DI pattern). `setupApiRoutes()` truyền `this` vào từng route file:

```javascript
const nodesRoutes = require('../routes/nodes')(this);
this.app.use('/nodes', nodesRoutes);
```

> 📅 **Phát hiện:** 2026-02-21 | **Vá:** 2026-02-21 (`routes/nodes.js` + `blockchainNode.setupApiRoutes()`)

---

### Bug B6 — God Object `BlockchainNode` (Inline Routes 148 Dòng)

**Mức độ:** 🟡 High

#### Vấn đề

`blockchainNode.js` chứa 148 dòng inline route definitions trực tiếp trong `setupApiRoutes()`, biến class thành God Object vi phạm Single Responsibility Principle. Khó test, khó mở rộng.

#### Cách khắc phục

Tách routes ra 6 file riêng theo domain:

```
src/routes/
├── blockchain.js  ├── wallet.js  ├── pbft.js
├── gossip.js      ├── mempool.js ├── health.js
└── nodes.js
```

`setupApiRoutes()` chỉ còn mount các router:

```javascript
this.app.use('/blockchain', blockchainRoutes(this.blockchain));
this.app.use('/wallet', walletRoutes(this.walletService));
// ...
```

> 📅 **Phát hiện:** 2026-02-21 | **Vá:** 2026-02-21 (tách `blockchainNode.js` từ 534 → 416 dòng)

---

### Bug B7 — `logInfo` Dùng Cho Error Messages trong `validateSingleBlock`

**Mức độ:** 🟢 Medium

#### Vấn đề

Các message báo lỗi trong `validateSingleBlock()` được gọi bằng `logInfo()` thay vì `logError()`. Khi validation fail, log xuất ra như thông tin bình thường, khó phát hiện lỗi khi debug.

#### Cách khắc phục

Thay tất cả `logInfo('❌ ...')` bằng `logError('❌ ...')` trong `validateSingleBlock()`:

```javascript
// Trước:
logInfo('❌ Block validation failed: Invalid block object');
// Sau:
logError('Block validation failed: Invalid block object');
```

> 📅 **Phát hiện:** 2026-02-21 | **Vá:** 2026-02-21 (`blockchain.js validateSingleBlock()`)

---

### Bug B8 — Console Logs Xuất Hiện Trong Unit Tests

**Mức độ:** 🟢 Medium

#### Vấn đề

Mỗi lần chạy test suite, hàng trăm dòng log từ `logInfo/logError` được in ra console, làm nhiễu output của Jest và khó đọc kết quả test.

#### Cách khắc phục

Tạo `jest.setup.js` để mock tất cả console methods:

```javascript
jest.spyOn(console, 'log').mockImplementation(() => {});
jest.spyOn(console, 'error').mockImplementation(() => {});
jest.spyOn(console, 'warn').mockImplementation(() => {});
```

Và cấu hình trong `package.json`:

```json
"jest": { "setupFiles": ["./jest.setup.js"] }
```

> 📅 **Phát hiện:** 2026-02-21 | **Vá:** 2026-02-21 (`jest.setup.js` + `package.json`)

---

## NGUYÊN TẮC RÚT RA

Từ các lỗ hổng trên, một số nguyên tắc kiến trúc quan trọng được xác lập:

| # | Nguyên tắc | Giải thích | Rút ra từ lỗ hổng |
|---|---|---|---|
| **1** | **Consensus dictates validation** | Cơ chế đồng thuận quyết định hoàn toàn cách xác thực block. Khi thay đổi consensus, toàn bộ logic xác thực phải được xem xét lại — kể cả trường hợp đặc biệt như Genesis Block. | #1 |
| **2** | **No silent assumptions** | Không được giả định rằng behavior cũ vẫn đúng trong môi trường mới. Ví dụ: Longest Chain Rule đúng trong PoW nhưng sai hoàn toàn trong PBFT. | #2 |
| **3** | **Message contracts phải hoàn chỉnh** | Khi thêm một loại message mới vào hệ thống, phải đảm bảo có "receiver" tương ứng ở mọi node cần xử lý. Một message không có receiver = message không tồn tại. | #3 |
| **4** | **Single source of truth** | Dữ liệu quan trọng (balance, difficulty, cấu hình) phải có **một** nguồn duy nhất. Nhiều nguồn = inconsistency = lỗi. | #4, #5 |
| **5** | **Backward compatibility có giới hạn** | Giữ code cũ để tương thích hệ thống là tốt, nhưng phải đánh dấu rõ ràng là deprecated và không dùng cho logic mới. | #1, #5 |
| **6** | **Message type registration trước khi dùng** | Mọi message type mới cần đăng ký trước trong enum trung tâm (MESSAGE_TYPES). Nếu không, framework validation sẽ reject mọi message đó mà không có error log rõ ràng. | #6 |

---

## BENCHMARK & ĐO LƯỜNG HIỆU NĂNG

> 📅 **Thêm vào:** 2026-02-23

### Phương pháp đo TPS và Latency

**TPS (Transactions Per Second):** đo trong khoảng thời gian cố định (rolling window 10 giây) bằng cách đếm số TX trong các block commit trong khoảng thời gian đó, sau đó chia cho số giây.

**Latency (E2E):** đo từ lúc TX vào mempool đến khi TX được commit vào block:
- `submittedAt`: set ngay khi TX được tạo bằng `createTransaction()`
- `committedAt`: set bởi `_handlePBFTCommit()` khi block được commit
- `latency = committedAt - submittedAt` (ms)

**Endpoint cho benchmark script:**

| Endpoint | Dữ liệu trả về | Thêm vào |
|---|---|---|
| `GET /metrics` | TPS (10s window), latency trung bình, mempool size, block count | 2026-02-23 |
| `GET /pbft/status` | View number, primary node, sequence, prepare/commit votes, pendingBlock | 2026-02-22 (mở rộng 2026-02-23) |
| `GET /health` | Node liveness (healthcheck trước benchmark) | 2026-02-21 |

### Cấu hình Benchmark vs VANET

| Tham số | Benchmark (localhost) | VANET thực tế | Config key |
|---|---|---|---|
| View Change timeout | 2000 ms | 10000–30000 ms | `PBFT.VIEW_TIMEOUT_MS` |
| TPS rolling window | 10000 ms | 30000–60000 ms | `METRICS.TPS_WINDOW_MS` |
| Network latency ước tính | < 1 ms | 50–500 ms | — |
| Nodes | 4 (f=1) | 4–10 (f=1–3) | `PBFT.TOTAL_NODES` |

> Các tham số này được điều chỉnh trong `src/config/global.js` mà không cần sửa code.

---

## V2.1 IMPROVEMENTS (2026-02-26)

> Các cải thiện này fix 6 limitations đã được phát hiện trong quá trình phân tích kỹ thuật sâu.
> **121 tests pass (11 suites)** sau khi apply tất cả changes.

### T1 – commitProofs lưu Đầy Đủ ECDSA Signature

**File thay đổi:** `pbftService.js`, `blockchain.js`, `pbftNode.js`

**Vấn đề:** `block.commitProofs` chỉ lưu `Array<string>` (nodeId). `validatePeerBlocksPBFT()` chỉ check count, không verify ECDSA → dễ forge.

**Giải pháp:**
- `commitProofs` bây giờ là `Array<{nodeId, signature}>` (ECDSA signature của `COMMIT:view:seq:blockHash`)
- Thêm `commitSignatures Map` trong `PBFTService` để track signatures theo `"vsKey:nodeId"`
- `validatePeerBlocksPBFT()` nhận optional `{ cryptoService, peerPublicKeys }` — verify signature nếu được cung cấp
- **Backward-compatible:** proof là string → chỉ count (format cũ), proof là object → verify sig
- `PBFTNode.syncOnStartup()` truyền `cryptoService + peerPublicKeys` vào validation

**Kết quả:** commitProofs có thể được verify cryptographically, loại bỏ khả năng forge bằng cách biết nodeIds.

---

### T2 – PBFT Message Buffer (Future-View Messages)

**File thay đổi:** `pbftService.js`

**Vấn đề:** Message đến với view lớn hơn view hiện tại (future view) bị reject ngay lập tức.

**Giải pháp:**
- Thêm `messageBuffer Map` (key: `"view:seq:type"`, value: `Array<{message, senderPubKey, myPrivKey}>`)
- Message đến future view → buffer thay vì reject
- Message đến stale view → vẫn reject (quá hạn)
- `_flushBufferedMessages(newView)` được gọi sau view change commit → replay tất cả messages đã buffer
- `_resetRoundState()` clear cả `commitSignatures` và `messageBuffer`

---

### T3 – messageHistory TTL Cleanup

**File thay đổi:** `gossipService.js`

**Vấn đề:** `messageHistory` Map tăng vô hạn — memory leak khi chạy dài dài.

**Giải pháp:**
- `_startMessageHistoryCleanup()`: `setInterval` mỗi TTL ms (mặc định 60s) xóa entries đã hết hạn
- Gọi trong `start()`, dừng trong `stop()` và `cleanup()`
- `_stopMessageHistoryCleanup()` đảm bảo không leak timer

**Bonus:** Message cũ (quá 60s) sẽ được xóa khỏi dedup Map → nếu cùng message được broadcast lại sau partition recovery, sẽ được xử lý lại thay vì drop.

---

### T4 – Auto Re-proposal Sau View Change

**File thay đổi:** `pbftNode.js`

**Vấn đề:** Sau view change, Primary mới phải gọi `proposeBlock()` thủ công — transactions delay không cần thiết.

**Giải pháp:** `onViewChanged` callback cầp nhật thành `async`: nếu node là Primary mới và mempool có TX → tự động gọi `proposeBlock()`. TX trong block cũ không bị mất (vẫn trong mempool).

---

### T5 – Auto-proposal Loop (Timer + Mempool Threshold)

**File thay đổi:** `pbftNode.js`, `routes/pbft.js`

**Vấn đề:** `proposeBlock()` chỉ được trigger thủ công — không có auto tạo block khi mempool đầy.

**Giải pháp:**
- `PBFTNode.startAutoProposal(intervalMs, txThreshold)`: `setInterval` kiểm tra mỗi `intervalMs` ms, nếu đang là Primary + không active + mempool ≥ threshold → propose
- `PBFTNode.stopAutoProposal()`: dừng timer
- API: `POST /pbft/auto-propose/start` và `POST /pbft/auto-propose/stop` (configurable `intervalMs`, `txThreshold`)
- Benchmark script có thể gọi `/auto-propose/start` thay vì loop thủ công

---

### T6 – SortedMempool JSDoc Clarification

**File thay đổi:** `sortedMempool.js`

**Vấn đề:** Tên "Sorted" gây hiểu nhầm là có fee-based priority.

**Giải pháp:** Cập nhật JSDoc: "time-ordered transaction pool (FIFO by submission timestamp)". Không thay đổi logic.

> **Trong luận văn:** dùng thuật ngữ "time-ordered mempool (FIFO by submission timestamp)" thay vì "SortedMempool".

---

### Kết quả v2.1

| Metric | Trước v2.1 | Sau v2.1 |
|---|---|---|
| Tests | 117 pass | **121 pass** (+4 assertions mới trong T14) |
| commitProofs format | `Array<string>` | `Array<{nodeId, signature}>` |
| ECDSA verify khi sync | ❌ Không | ✅ Có (backward-compatible) |
| Message buffer | ❌ Không | ✅ Có (future-view) |
| messageHistory TTL cleanup | ❌ Không | ✅ Có (60s interval) |
| Auto re-proposal sau view change | ❌ Không | ✅ Có |
| Auto-proposal loop | ❌ Không | ✅ Có (API + timer) |
| SortedMempool terminology | Ambiguous | ✅ Clarified (FIFO) |

---

## V2.3 — Hash Recomputation Fix (2026-02-27)

### Lỗ hổng 12 — `validatePeerBlocksPBFT()` Tin Tưởng `block.hash` Mù Quáng

**Mức độ:** 🟠 Cao (Attack vector thực tế, khó phát hiện)

#### Bối cảnh

Khi một node sync blockchain từ peer (qua `syncOnStartup()`), hàm `validatePeerBlocksPBFT()` thực hiện hai kiểm tra chính:
1. **Chain linkage:** `block.previousHash` khớp với `block.hash` của block trước.
2. **commitProofs:** Mỗi block có đủ `≥ 2f+1` COMMIT signatures.

Vấn đề: bước (2) verify signature dùng `block.hash` — giá trị lưu sẵn trong block — **mà không kiểm tra xem `block.hash` có thực sự khớp với nội dung block không**.

#### Tấn công có thể xảy ra

Một peer độc hại có thể gửi block với:
- `block.transactions` = giao dịch **giả** (e.g. chuyển tiền cho kẻ tấn công)
- `block.hash` = hash của **nội dung gốc** (hợp lệ)
- `block.commitProofs` = COMMIT signatures được ký trên `block.hash` đó (hợp lệ)

Kết quả: chain linkage pass ✅, commitProofs verify pass ✅, nhưng **transactions trong block là giả** ❌.

> **Tóm tắt:** block.hash không phải là hash của block hiện tại → commitProofs xác thực "nội dung giả" → node bị lừa nhận block thao túng.

#### Nguyên nhân gốc rễ: Thiếu Shared Hash Utility

Hàm `_hashBlock()` (compute hash từ content) chỉ nằm trong `pbftService.js`. `blockchain.js` không có access — nên không thể recompute độc lập. Thêm vào đó, block hash trong code cũ có **hai đường tính khác nhau**:
- **PoW path** (`blockchain.generateHash()`): dùng `js-sha256(block.key)` — key là chuỗi nối nhiều fields
- **PBFT path** (`pbftService._hashBlock()`): dùng `crypto.sha256(JSON.stringify({5 fields}))`

→ Hai function khác nhau = hai hash khác nhau cho cùng một block = không thể cross-validate.

#### Cách khắc phục đã áp dụng

**Bước 1 — Tạo shared utility `src/utils/blockHash.js`:**

```javascript
// single source of truth cho PBFT block hash
const crypto = require('crypto');
function computeBlockHash(block) {
    const data = JSON.stringify({
        index:        block.index,
        previousHash: block.previousHash,
        merkleRoot:   block.merkleRoot ?? '',
        timestamp:    block.timestamp,
        transactions: block.transactions ?? [],
    });
    return crypto.createHash('sha256').update(data).digest('hex');
}
module.exports = { computeBlockHash };
```

**Bước 2 — `pbftService.js` dùng shared utility:**

```diff
- const crypto = require('crypto');
+ const { computeBlockHash } = require('../utils/blockHash');

  _hashBlock(block) {
-     const data = JSON.stringify({ index, previousHash, merkleRoot, timestamp, transactions });
-     return crypto.createHash('sha256').update(data).digest('hex');
+     return computeBlockHash(block);  // wrapper — nhất quán với blockchain.js
  }
```

**Bước 3 — `blockchain.js` recompute trước khi verify:**

```javascript
// validatePeerBlocksPBFT() — thêm TRƯỚC bước check commitProofs
const recomputedHash = computeBlockHash(block);
if (block.hash !== recomputedHash) {
    logError(`❌ [PBFT sync] Block ${block.index}: hash mismatch`);
    return false;  // reject ngay — commitProofs không đáng tin nữa
}
// Sau đó mới verify commitProofs dùng block.hash (đã xác nhận đúng)
```

**Lưu ý thiết kế:** Genesis block (index = 0) vẫn dùng PoW hash (intentional exception, không áp dụng recompute check).

**Bước 4 — Test coverage:**

| Test | Mô tả | Expected |
|---|---|---|
| T5 | `block.hash` bị tamper → reject dù đủ commitProofs | `false` |
| T6 | `block.hash` đúng (recomputed) + đủ commitProofs → accept | `true` |

**Kết quả:** Node không thể bị lừa nhận block với transactions giả. `computeBlockHash()` là single source of truth cho PBFT block hash.

> 📅 **Phát hiện:** 2026-02-27 | **Vá:** 2026-02-27 (`src/utils/blockHash.js` [NEW] + `pbftService.js` + `blockchain.js` + 2 tests mới T5/T6)

---

## Lỗ hổng 13 — `peerPublicKeys` Không Có Validator Whitelist

**Mức độ:** 🟠 Cao | **Trạng thái:** ❌ Chưa vá — open issue cho prototype scope

#### Bối cảnh

`PBFTNode` duy trì một Map `peerPublicKeys: Map<nodeId, PEM pubKey>` để lookup public key khi verify COMMIT signatures. Map này được populate thủ công qua `registerPeerPublicKey(nodeId, publicKey)` — không có cơ chế kiểm tra xem node đăng ký có phải là validator hợp lệ trong PBFT committee không.

#### Hai vấn đề độc lập

**Vấn đề A — Liveness failure: ✅ Đã vá (v2.3.1)**

Khi node khởi động, `peerPublicKeys` chỉ có **1 entry** (key của chính node đó, từ constructor line 72). Trong `validatePeerBlocksPBFT()`, proof từ peer có `nodeId` không có trong registry bị **silently skip** (`continue`). Kết quả:

```
validSigCount = 0  →  0 < requiredProofs (3)  →  block reject
```

Mọi block từ peer đều bị reject kể cả block hợp lệ 100% — `syncOnStartup()` không bao giờ thành công. Đây là **liveness failure**: hệ thống hoạt động đúng về security nhưng không đồng bộ được.

**Fix (v2.3.1):** Tự động exchange public keys trong `syncOnStartup()` trước khi validate chain:
- **`GET /pbft/publicKey`** [mới]: trả về `{ nodeId, publicKey }` của node
- **`PBFTNode._exchangePeerPublicKeys(peers)`** [mới]: fetch key từ tất cả peers song song, register vào `peerPublicKeys` Map
- **`syncOnStartup()`**: gọi `_exchangePeerPublicKeys()` trước khi download chain

```
startup:
  [0] _exchangePeerPublicKeys() → fetch /pbft/publicKey từ mọi peer → register keys
  [1] fetch /blockchain/info từ mọi peer → chọn best peer
  [2] download chain → validatePeerBlocksPBFT() (peerPublicKeys bây giờ đầy đủ) → sync
```

Peer offline hoặc không hỗ trợ `/pbft/publicKey`: bỏ qua (graceful degradation), sig verify fallback về count-only.

**Vấn đề B — Security gap (attacker self-register): ❌ Vẫn mở**

Ngây cả khi registry đầy đủ, không có gì ngăn attacker:
1. Tạo key pair tùy ý
2. Register key đó vào victim node: `node.registerPeerPublicKey('fake-node', attackerPubKey)`
3. Self-sign COMMIT message với `attackerPubKey` → `validSigCount++`

Không có kiểm tra nào xác nhận rằng key trong registry là của **validator được ủy quyền trong PBFT committee**.

#### Hướng fix (cho production / prototype hoàn chỉnh)

```javascript
// global.js — thêm sau khi collect public keys từ 4 nodes
PBFT: {
    KNOWN_VALIDATORS: {
        'node-0': '-----BEGIN PUBLIC KEY-----\n...',
        'node-1': '-----BEGIN PUBLIC KEY-----\n...',
        'node-2': '-----BEGIN PUBLIC KEY-----\n...',
        'node-3': '-----BEGIN PUBLIC KEY-----\n...',
    }
}

// pbftNode.js constructor — thay empty Map
this.peerPublicKeys = new Map(Object.entries(PBFT_CONFIG.KNOWN_VALIDATORS || {}));
// Không có registerPeerPublicKey() trong production — chỉ dùng whitelist
```

`validatePeerBlocksPBFT()` sau đó chỉ accept proof từ nodeId có trong `KNOWN_VALIDATORS` — attacker không thể inject key lạ.

#### Tại sao chưa vá

Cần public key thực của 4 nodes → phải chạy nodes, lấy key từ `/wallet/info`, hardcode vào `global.js`. Với prototype 4-node localhost: **khả thi nhưng chưa ưu tiên** — cần làm trước khi evaluation benchmark.

> 📅 **Phát hiện:** 2026-02-27 | **Vá:** ❌ Chưa vá | **Ưu tiên:** Cần fix trước benchmark evaluation

---

## V2.3 — PoC-BFT Extension (2026-03-30)

> Phiên bản 2.3 implement **Proof-of-Contribution BFT (PoC-BFT)** — mở rộng PBFT với weighted voting dựa trên Contribution Score (CS) của battery NFTs.
>
> **172 tests pass (16 suites)** sau khi apply tất cả changes.

### 4 Critical Fixes – Tổng Quan

| Fix | Tên | File thay đổi | Bảo vệ chống |
|---|---|---|---|
| **A** | Weight Snapshot trong Block Hash | `blockHash.js`, `pbftService.js` | Primary fake weights cho validators khác |
| **B** | CS Capping (External Cert) | `cooperationService.js` | Byzantine RSU forging inflated CS |
| **C** | Monotonic Invariant (Peer Sync) | `blockchain.js` | Attacker giảm cycleCount qua peer sync |
| **D** | BatteryStateStore (O(1) Lookup) | `blockchain.js`, `batteryStateStore.js` | CPU bottleneck O(N) block scan |

---

### Fix A — Weight Snapshot Tham Gia Vào Block Hash

**Mức độ:** 🟠 Cao (Consensus divergence attack)

#### Vấn đề

Trong weighted PBFT, Primary node tính bảng CS weights và embed vào block header để validators dùng khi tính quorum. Nếu `weightSnapshot` không tham gia vào `block.hash`, Primary có thể gửi block với snapshot A đến Validator 1 và snapshot B đến Validator 2. Hai validators dùng weights khác nhau → không bao giờ đạt quorum trên cùng giá trị → **liveness failure**.

#### Cách khắc phục

`computeBlockHash()` trong `blockHash.js` bổ sung `weightSnapshot` và `weightSnapshotHeight` vào JSON được hash. Hệ quả: nếu Primary thay đổi snapshot sau khi ký, block.hash sẽ không còn khớp với commitProofs → tất cả validators reject tại bước hash verification trong `onPrePrepare()`.

Null-safe: blocks cũ không có snapshot fields sẽ hash `null`, đảm bảo backward compatibility.

```javascript
// blockHash.js – thêm 2 fields vào hash input
JSON.stringify({
    index, previousHash, merkleRoot, timestamp, transactions,
    weightSnapshot:       block.weightSnapshot       ?? null,  // ★ Fix A
    weightSnapshotHeight: block.weightSnapshotHeight ?? null,  // ★ Fix A
})
```

`pbftService.propose()` embed snapshot TRƯỚC KHI tính hash:

```javascript
block.weightSnapshot       = cooperationService.computeWeightsAtHeight(snapshotHeight);
block.weightSnapshotHeight = snapshotHeight;
const blockHash = this._hashBlock(block);  // hash bao gồm snapshot
```

> 📅 **Vá:** 2026-03-30 (`blockHash.js` + `pbftService.js`)

---

### Fix B — CS Capping: Bảo Vệ Chống Byzantine RSU

**Mức độ:** 🟠 Cao (Byzantine attack vector)

#### Vấn đề

Khi vehicle di chuyển sang zone mới, nó mang theo CS certificate từ zone cũ. Nếu RSU zone cũ là Byzantine, nó có thể cấp certificate với `nodeCS = 1.0` (tối đa). Vehicle dùng certificate này để chiếm quorum trong zone mới với weight tùy ý.

#### Cách khắc phục: `cooperationService.js` – Fix B

Hai quy tắc trong `importExternalCS()`:

1. **On-chain ưu tiên tuyệt đối:** Nếu node đã có batteries deposited on-chain → ignore cert, tính từ chain.
2. **Cap tại `HANDOFF_CS_CAP = 0.3`:** External CS bị giới hạn, dù cert ghi bất cứ giá trị nào.

```javascript
const CAP = POC_BFT.HANDOFF_CS_CAP; // 0.3
externalCSStore.set(nodeId, { cappedCS: Math.min(externalNodeCS, CAP), ... });
```

**Phân tích bảo mật:** Với 4 validators, node mới có capped CS 0.3 → weight ≈ 0.3/(0.3+0.7×3) ≈ 12.5% → không thể đơn độc đạt quorum 2/3.

> 📅 **Vá:** 2026-03-30 (`cooperationService.js`, `config/global.js`)

---

### Fix C — Monotonic Invariant: Kiểm Tra Khi Sync Từ Peer

**Mức độ:** 🔴 Nghiêm trọng (Chain tampering via sync)

#### Vấn đề

`cycleCount` của battery NFT chỉ được tăng theo thời gian (vì pin không thể tự trẻ lại). Nếu attacker tạo chain với block chứa TX giảm `cycleCount` và inject vào node qua sync, node sẽ accept chain giả mạo này mà không phát hiện.

#### Cách khắc phục: `blockchain.validatePeerBlocksPBFT()`

Thêm accumulated `batteryStateMap` (riêng biệt với `this.batteryStateStore`, tránh side effects):

```javascript
const batteryStateMap = new Map(); // batteryId → cycleCount (tích lũy qua blocks)
for (const tx of block.transactions) {
    if (tx.txType === 'BATTERY_MEASURE') {
        const prev = batteryStateMap.get(batteryId) ?? 0;
        if (cycleCount < prev) {
            return false; // REJECT TOÀN BỘ CHAIN
        }
        batteryStateMap.set(batteryId, cycleCount);
    }
}
```

> 📅 **Vá:** 2026-03-30 (`blockchain.js validatePeerBlocksPBFT()`)

---

### Fix D — BatteryStateStore: O(1) Lookup Thay Vì O(N) Scan

**Mức độ:** 🟠 Cao (Performance / CPU bottleneck)

#### Vấn đề

Mỗi block proposal cần biết current trạng thái của tất cả batteries để tính CS. Cách cũ: scan toàn bộ chain để tìm TX liên quan → O(N blocks × M txs/block). Với chain dài → hàng giây chờ đợi mỗi lần propose hoặc validate.

#### Giải pháp: `BatteryStateStore` (Derived State Index)

```javascript
class BatteryStateStore {
    batteries  = new Map(); // batteryId → BatteryNFT object
    ownerIndex = new Map(); // ownerNodeId → Set<batteryId>
    lastAppliedHeight = -1; // idempotent guard

    applyBlock(block) { /* skip nếu block.index <= lastAppliedHeight */ }
    getBattery(id) { }          // O(1)
    getBatteriesByOwner(id) { } // O(k)
    getSnapshotAtHeight(h, bc) { } // rebuild tạm thời, dùng cho Fix A
}
```

**Rebuild khi restart (derived state pattern):**

```javascript
// blockchain.js restoreFromStorage()
this.batteryStateStore = new BatteryStateStore();
for (const block of this.blocks) {
    this.batteryStateStore.applyBlock(block); // O(total_txs), chỉ làm 1 lần lúc startup
}
```

**Incremental update** mỗi block commit: `addBlock()` gọi `batteryStateStore.applyBlock(block)` — O(txs trong block đó).

> 📅 **Vá:** 2026-03-30 (`batteryStateStore.js` [NEW] + `blockchain.js`)

---

### Kết quả v2.3

| Metric | Trước v2.3 | Sau v2.3 |
|---|---|---|
| Tests | 131 pass (12 suites) | **172 pass (16 suites)** (+41 tests mới) |
| Battery state lookup | O(N) chain scan | **O(1) BatteryStateStore** |
| Weight snapshot | Không có | **Embed vào block hash (tamper-proof)** |
| External CS safety | Không giới hạn | **Capped tại 0.3 (Byzantine RSU protection)** |
| cycleCount invariant | Không kiểm tra | **Enforced tại sync + validateSingleBlock** |
| CS-based primary election | Không có | **CooperationService.electPrimary()** |
| Consensus mode | equal_weight_pbft | **weighted_poc_bft (fallback: equal)** |

**Files mới:**
- `src/core/batteryStateStore.js` – O(1) state index
- `src/core/batteryNFT.js` – Battery NFT + TX_TYPE enum
- `src/service/cooperationService.js` – CS computation + cert
- `src/node/stationNode.js` – Station oracle node
- `src/routes/battery.js` – Battery REST API (7 endpoints)

**Files sửa đổi:** `blockHash.js`, `blockchain.js`, `pbftService.js`, `pbft.js` routes, `global.js`, `src/core/index.js`

> 📅 **Version:** v2.3 | **Ngày:** 2026-03-30

---

## VIỆC CẦN THỰC HIỆN (Need Implement)

> Các mục dưới đây là những task còn lại chưa hoàn thành tính đến 2026-04-02. Chuyển từ `gap_analysis_v2.3.md`.

---

### [TODO-1] Benchmark Script (`benchmark/poc_bft_eval.js`) — ⚠️ NEED IMPLEMENT

**Mức độ ưu tiên:** 🔴 Cao – bắt buộc cho Section 5 (Evaluation) của luận văn.

**Spec yêu cầu** (task.md Phase 5):
```
benchmark/
  poc_bft_eval.js    ← Script đánh giá hiệu năng
  results.json       ← Output kết quả
```

**Cần đo 2 research questions:**
- **RQ1:** Weighted vs Equal-weight consensus latency (avg, p50, p95, TPS) – so sánh 2 chế độ trên cùng workload 1000 TX
- **RQ6:** Odometer Fraud Rejection rate – gửi 100 MEASURE TX với `cycleCount` giảm, expect 100% bị reject

**Thực tế hiện tại:**
- Thư mục `benchmark/` không tồn tại
- Endpoint `/health/metrics` có sẵn để đọc số liệu runtime
- `getConsensusMode()` trả về `'weighted_poc_bft'` / `'equal_weight_pbft'` để phân biệt chế độ

**Hướng implement:**
1. Tạo `benchmark/poc_bft_eval.js` – Node.js script, không cần framework
2. RQ1: Spawn 2 cluster (weighted vs equal-weight), gửi 1000 TX mỗi cluster, đo latency từ submit → block commit
3. RQ6: Dùng cluster có `batteryStateStore`, gửi 100 MEASURE TX với `cycleCount < currentCycleCount`, verify tất cả bị reject tại `validateSingleBlock`
4. Output `benchmark/results.json`

> 📅 **Phát hiện:** 2026-04-02 | **Trạng thái:** ❌ Chưa implement

#### Metrics cần đo — Định nghĩa chính xác

| Metric | Định nghĩa | Cách đo trong project |
|---|---|---|
| **Throughput (TPS)** | Số giao dịch được xác nhận thành công / giây | `tx_confirmed / (end_time - start_time)` |
| **Latency** | Thời gian từ lúc TX submit đến khi commit vào block | `timestamp(commit) - timestamp(submit)` |
| **Execution Time** | Thời gian hệ thống xử lý hoàn chỉnh một TX (bao gồm consensus) | Đo từ khi PBFT propose đến khi block committed |
| **Scalability** | Throughput/Latency thay đổi khi tăng số node | Chạy với 4, 7, 10 nodes → so sánh TPS |
| **Fault Tolerance** | Hệ thống có tiếp tục khi f node lỗi không | Kill 1 node → hệ thống 3f+1 vẫn chạy? |
| **Stealth TX Overhead** | Chi phí thêm khi dùng anonymous TX so với TX thường | `Latency(stealth) - Latency(normal)` và `size(stealth TX) - size(normal TX)` |

#### 4 kịch bản thực nghiệm

**Kịch bản 1 – Throughput vs. Transaction Load**
- Setup: 4 nodes (1 Primary + 3 Backup), localhost
- Biến độc lập: số TX = 10, 50, 100, 200, 500
- Đo: TPS, tỉ lệ TX thành công, latency trung bình
- Lặp lại 3 lần mỗi điểm, lấy trung bình

**Kịch bản 2 – Scalability (tăng số node)**
- Setup: 4 → 7 → 10 nodes, cố định 100 TX/lần
- Đo: TPS, latency, số PBFT message phát sinh
- Kỳ vọng: TPS giảm khi n tăng vì O(n²) messages

**Kịch bản 3 – Fault Tolerance**
- Kill 1 node (f=1) → verify hệ thống vẫn commit block
- Kill 2 nodes (vượt f) → verify hệ thống dừng đúng
- Verify View Change trigger đúng

**Kịch bản 4 – Anonymous Transaction Overhead**
- 100 TX thường vs 100 Stealth TX → so sánh latency + kích thước TX (bytes)
- Đo thời gian scan blockchain (receiver scan N blocks)

#### Cần thêm vào hệ thống để đo được
- `txSubmittedAt` và `txCommittedAt` timestamp trong Transaction object
- Logger trong PBFTService: log thời gian từ propose → commit

#### Trình bày kết quả trong luận văn
1. Mô tả môi trường thực nghiệm: CPU, RAM, OS, số node, loại mạng
2. Bảng số liệu thô và số liệu trung bình sau nhiều lần chạy
3. Biểu đồ tối thiểu: TPS vs. #TX (kịch bản 1), Latency vs. #Nodes (kịch bản 2)
4. So sánh với tài liệu: PBFT (Hyperledger Fabric) ~1000 TPS trong lab — giải thích tại sao thấp hơn là bình thường

> 📚 **Tài liệu cite:**
> - Dabbagh et al. (2021) – framework metrics và benchmark comparison
> - Dinh et al. (2017) – BLOCKBENCH framework
> - Hao et al. (2018) – kết quả PBFT vs PoW benchmark

#### Câu hỏi phản biện cần chuẩn bị

> *"PBFT có độ phức tạp O(n²) messages. Trong VANET khi xe di chuyển liên tục ra/vào vùng phủ sóng giữa chừng của pha PREPARE — hệ thống PBFT xử lý thế nào? View-change protocol có đủ nhanh không?"*

> *"Scan blockchain là O(n) với n = số block. Khi VANET có hàng nghìn TX/ngày, thời gian scan tăng tuyến tính — bạn xử lý vấn đề performance này thế nào?"*

> *"Kết quả TPS của bạn thấp hơn Hyperledger Fabric trong nghiên cứu của Hao et al. (2018). Bạn có thể giải thích tại sao và trong điều kiện nào hệ thống của bạn sẽ cho kết quả tương đương không?"*

---

### [TODO-2] Điền `KNOWN_VALIDATORS` Trước Benchmark — ⚠️ NEED IMPLEMENT

**Mức độ ưu tiên:** 🔴 Cao – bắt buộc để weighted PBFT hoạt động đúng nghĩa trong benchmark.

**Vấn đề:**
`POC_BFT.KNOWN_VALIDATORS = {}` (rỗng) trong `src/config/global.js` → `isPrimary()` fallback về round-robin thay vì CS-based election → benchmark không đo được weighted election behavior.

**Quy trình thực hiện (manual, chỉ làm được sau khi start nodes):**
```bash
# Bước 1: Start 4 nodes (port 3001-3004)

# Bước 2: Lấy nodeId + publicKey từ mỗi node
curl http://localhost:3001/pbft/publicKey
curl http://localhost:3002/pbft/publicKey
curl http://localhost:3003/pbft/publicKey
curl http://localhost:3004/pbft/publicKey
# → mỗi response: { nodeId: "...", publicKey: "-----BEGIN PUBLIC KEY-----..." }

# Bước 3: Điền vào src/config/global.js
KNOWN_VALIDATORS: {
  "<nodeId-3001>": "-----BEGIN PUBLIC KEY-----...",
  "<nodeId-3002>": "-----BEGIN PUBLIC KEY-----...",
  "<nodeId-3003>": "-----BEGIN PUBLIC KEY-----...",
  "<nodeId-3004>": "-----BEGIN PUBLIC KEY-----..."
}

# Bước 4: Restart tất cả nodes
```

**Lý do không tự động hóa được:** `nodeId` và `publicKey` được generate tại runtime (ECDSA keypair), không có giá trị cố định để hard-code trước khi deploy.

> 📅 **Phát hiện:** 2026-04-02 | **Trạng thái:** ⏳ Operational step – thực hiện khi setup benchmark cluster

---

## [v3.0] Vấn đề A — Tách chuỗi khi đổi Primary (A1 + A2) — CẦN REVIEW LẠI

> 📅 **Phát hiện & sửa:** 2026-10-17 (có trong `src/` từ v3.0) | **Mức độ:** 🔴 Critical (an toàn — có thể tách chuỗi) | **Trạng thái:** ✅ Đã fix, ⏳ **user cần review lại**

### Vấn đề (ví dụ cụ thể)
1. Primary (node 1) đề xuất khối 10 = **X**. Cả 4 node gửi COMMIT cho X.
2. Node 2 nhận đủ 3 COMMIT → **ghi X**. Node 3, 4 mất gói tin → chưa ghi.
3. Node 1 chết → đổi view. Code cũ xoá khối đang dở (`_resetRoundState` → `pendingBlock = null`) → Primary mới không biết X.
4. Primary mới đề xuất khối 10 khác = **Y** → node 3, 4 ghi Y.
5. **Chuỗi tách đôi:** node 2 có X, node 3/4 có Y. Tệ hơn: node 2 còn nối Y vào sau X thành khối 11 vì backup không kiểm tra khối có nối đúng đỉnh chuỗi.

Kịch bản này đúng là thứ thí nghiệm **kill-primary** tạo ra (kill đúng lúc đang commit).

### A1 — Khối phải nối đúng đỉnh chuỗi
- `PBFTService._checkExtendsTip()`: PRE-PREPARE chỉ được chấp nhận khi `block.index = tip.index + 1` và `block.previousHash = tip.hash`. Sai → từ chối (`NOT_EXTENDING_TIP`).
- Khối ở độ cao cao hơn → node biết mình tụt chuỗi → callback `onNeedSync` → `PBFTNode._catchUpFromPeers()` (tối đa 1 lần / 5 s; chuỗi peer phải qua commit certificate và chỉ được nối thêm qua `Blockchain.syncFromPeer`).
- `PBFTNode._handlePBFTCommit()`: khối commit không nối đúng đỉnh → không thực thi, không nối (tránh thực thi 2 lần khi đường sync đã nối trước).
- **Tác dụng:** không *ngăn* được tách chuỗi, nhưng làm nó **lộ ra** thay vì chuỗi hỏng âm thầm.

### A2 — Khoá khối đang dở qua view-change (ngăn tách chuỗi)
**Cơ sở:** Castro & Liskov 1999 §4.4 (VIEW-CHANGE mang tập *P* = PRE-PREPARE + 2f PREPARE cho khối đã PREPARED; Primary mới đề xuất lại khối PREPARED có view cao nhất) + quy tắc *lock* của Tendermint (Buchman, Kwon, Milosevic 2018). Rút gọn vì mỗi lúc chỉ có 1 khối đang dở → **không có thông điệp NEW-VIEW riêng**. *(v3.1, 2026-10-21: đã thêm NEW-VIEW — xem O-18. Primary mới đề xuất lại theo O của NEW-VIEW thay cho `_vcPrepared`/`_recordViewChangePrepared` ở bảng dưới; khoá giữ nguyên làm lớp bảo vệ thứ hai.)*

| Bước | Code |
|---|---|
| Node đạt PREPARED trên X → **khoá X** (`_lock`), kèm *prepared cert* (PRE-PREPARE của Primary + 2f PREPARE của backup khác, đều có chữ ký) | `_evaluatePrepare`, `_buildPreparedCert` |
| VIEW-CHANGE mang `prepared` = X + cert. Digest của X nằm trong phần được ký (`preparedHash`) → node trung gian không tráo được | `startViewChange`, `_viewChangePayload` |
| Node nhận VIEW-CHANGE kiểm tra cert (chữ ký thật), giữ cert có view cao nhất. Phiếu đến muộn cho view hiện tại vẫn được đọc để lấy cert | `onViewChange`, `_recordViewChangePrepared`, `_verifyPreparedCert` |
| Primary mới **đề xuất lại đúng X** (cùng nội dung → cùng blockHash), kèm `justification` = cert. Propose kể cả khi mempool rỗng | `propose` (`_pickReproposal`), `hasPendingReproposal`, pbftNode auto-proposal |
| Node đang khoá X **từ chối khối khác** ở cùng độ cao, trừ khi PRE-PREPARE kèm cert hợp lệ của khối đó ở **view cao hơn** (unlock) | `onPrePrepare` (`LOCKED_ON_OTHER_BLOCK`) |
| Khoá tự bỏ khi chuỗi local đã có khối ở độ cao đó | `_activeLock`, `_evaluateCommit` |

**Vì sao an toàn:** X đã commit ở bất kỳ node nào ⇒ ≥ 3 node đã PREPARED X ⇒ ≥ 2 node trung thực đang khoá X ⇒ Y không thể gom đủ 3 phiếu, kể cả khi Primary mới gian lận.

### Side effect cần biết
- VIEW-CHANGE nặng hơn (mang cả khối) và **định dạng chữ ký VIEW-CHANGE đổi** khi có khối đang khoá → 4 node phải chạy cùng phiên bản.
- Lưu thêm chữ ký PREPARE (`_prepareSigs`, được dọn theo `_pruneLogs`).
- Node khoá "nhầm" (X chưa commit ở đâu cả, mạng đã chọn Y) có thể chậm 1 khối rồi bắt kịp qua A1/sync.
- Không đổi cách chọn Primary (vẫn round-robin), không thêm import (vẫn **39 cạnh**), vẫn 1 chỗ gọi `finalizeBlock`, L2 vẫn chỉ gọi `processProposal`.

### Test
`test/unit/pbftService.lock.test.js` (9 test: A1 ×2, A2 ×7). Toàn bộ `test/unit` (`npm test`): 82/82 pass (2026-10-18, v3.0).

### Điểm nên review lại
1. Kịch bản kill-primary thật trên cụm 4 node (`test/docker-cluster/`): có còn chuỗi lệch giữa các node không (so `/database/appHash/:index` và hash từng khối).
2. Hành vi khi node bị khoá nhầm: có bắt kịp sau 1 khối không (log `NOT_EXTENDING_TIP` → `caught up`).
3. Chưa làm phần **checkpoint/garbage-collection** của Castro §4.3 (`_pruneLogs` chỉ giữ cửa sổ 10 sequence) và quy tắc liveness §4.5.2 (f+1 VIEW-CHANGE, nhân đôi timeout) — watchdog/escalation hiện tại là cơ chế riêng.

---

## [v3.0] Ánh xạ nodeId → index và trạng thái primary (P-01 … P-05)

> 📅 **Phát hiện:** 2026-10-18 | **Trạng thái:** ✅ Đã fix trong v3.0 (F-01 … F-04), có test `test/unit/pbftService.nodeIndex.test.js` (7 test)

| # | Vấn đề | Mức độ | Fix |
|---|---|---|---|
| P-01 | `GET /pbft/status` báo `currentPrimaryNode = "node-{index}"`, lệch 1 so với nodeId thật (`"node-0"` trong khi primary là `"1"`) | Trung bình | F-03: trả nodeId thật |
| P-02 | `_getNodeIndex` không nhất quán (`1` → 1 nhưng `"1"` → 0; `"node-1"` → 1) | Trung bình (tiềm ẩn) | F-01: index = vị trí trong `KNOWN_VALIDATORS` đã sắp; ngoài danh sách → `-1` |
| P-03 | nodeId lạ (`"0"`, `"node-0"`, `"abc"`) rơi về index 0, tự coi là primary view 0 | Thấp | F-02: constructor `PBFTService` từ chối nodeId ngoài danh sách |
| P-04 | Index suy từ chuỗi nodeId nên đổi `KNOWN_VALIDATORS` làm hỏng luân phiên primary mà không báo lỗi | Trung bình | F-01 + F-02: danh sách là nguồn duy nhất; số phần tử phải = `totalNodes` |
| P-05 | Script fault-tolerance đọc `pbft.view` từ `/metrics` (trường không tồn tại) nên không bao giờ phát hiện view-change | Thấp | F-04: `test/docker-cluster/scripts/run-fault-tolerance-experiment.ps1` đọc `status.view` từ `GET /pbft/status` |

**Lưu ý vận hành:** node validator (kể cả `StationNode`) phải chạy với `--id` thuộc `KNOWN_VALIDATORS` (mặc định `"1"`…`"4"`), nếu không node dừng ngay lúc khởi tạo.

---

## [v3.0] Vấn đề còn mở phát hiện khi chuyển mã (2026-10-18)

| # | Vấn đề | Mức độ | Trạng thái |
|---|---|---|---|
| O-01 | `app.js` đẩy peer dạng `{url}` vào `initialPeers`, còn `BlockchainNode` lại bọc thêm `{url: peer}` → URL thành `[object Object]`, gossip/sync tới peer luôn lỗi `Only absolute URLs are supported`. Có từ trước v3.0. | Trung bình (chỉ ảnh hưởng `app.js`, không ảnh hưởng `pbftNode.js` CLI) | ✅ Đã fix 2026-10-18 (v3.1): `BlockchainNode` chỉ bọc `{url}` khi peer là chuỗi |
| O-02 | Khóa ECDSA của node sinh lại mỗi lần khởi động, nhưng `commitProofs` được verify bằng public key **hiện tại**. Khối có người ký đã khởi động lại sẽ mất chữ ký hợp lệ; < 2f+1 chữ ký còn lại thì sync từ chối chuỗi. | Trung bình | ✅ Đã fix 2026-10-18 (v3.1): `PBFTNode._loadOrCreateNodeKey` lưu khóa ở `data/<id>/node-key.json` và dùng lại khi khởi động (file bị `.gitignore`; khóa riêng PEM rõ, chưa mã hóa). Đã chạy 4 node: public key giữ nguyên sau restart |
| O-03 | `test/docker-cluster/docker-compose.yml` đặt `HEARTBEAT_INTERVAL_MS` / `WATCHDOG_TIMEOUT_MS` / `WATCHDOG_CHECK_INTERVAL_MS`, nhưng code đọc tên có tiền tố `PBFT_` → giá trị 2000/8000 không có tác dụng, thực tế vẫn 5000/15000. | Thấp (ảnh hưởng cấu hình thực nghiệm) | ✅ Đã fix 2026-10-18 (v3.1): compose đặt `PBFT_HEARTBEAT_INTERVAL_MS` / `PBFT_WATCHDOG_TIMEOUT_MS` / `PBFT_WATCHDOG_CHECK_INTERVAL_MS` (tên biến phía host giữ nguyên). Mặc định đặt 5000/15000/1000 ms = giá trị thực chạy ở docker2o (bản chạy dữ liệu paper; paper không ghi số, docker2o ghi 2000/8000 nhưng không có tác dụng). `run-fault-tolerance-experiment.ps1` cũng về 5000/15000/1000, bỏ ép 1000/4000 ở DryRun (2026-10-18) |
| O-04 | `INJECT_APPHASH_FAULT_MODE` (chế độ tiêm lỗi liên tục) được code đọc nhưng compose không chuyển biến này vào container → `-EnableContinuousByzantine` không có tác dụng. | Thấp | ✅ Đã fix 2026-10-18 (v3.1): compose chuyển `INJECT_APPHASH_FAULT_MODE` vào container |
| O-05 | Router `/wallet` tạo `WalletService` riêng và gọi `gossipService.setWalletService(...)`, ghi đè instance `BlockchainNode` đã gắn → giao dịch đến qua gossip được xử lý bởi instance của router. | Thấp | ✅ Đã fix 2026-10-18 (v3.1): router `/wallet` nhận `WalletService` của node (tham số thứ 5) và không gọi `setWalletService` khi dùng chung; `lightNode` giữ hành vi cũ |
| O-06 | `test/docker-cluster/package-lock.json` và `test/docker-cluster/.env` bị `.gitignore` (quy tắc `package-lock.json`, `.env` toàn repo). `Dockerfile` dùng `npm ci` nên cần lock file; clone repo mới sẽ không build được image. | Thấp | ✅ Đã fix 2026-10-18 (v3.1): `.gitignore` có ngoại lệ `!test/docker-cluster/package-lock.json`; `.env` vẫn bị ignore. Lock file cần được `git add` |
| O-07 | **Chèn khối giả qua `NEW_BLOCK`.** `POST /gossip/blocks` (endpoint mở, `src/routes/gossip.js:180-198`) phát khối tùy ý dạng `NEW_BLOCK`. Mọi node nhận gọi `PBFTNode.handleNewBlock` (`src/node/pbftNode.js:711-731`) → `validateSingleBlock(…,'pbft')` (`src/core/blockchain.js:540-598`), hàm này chỉ kiểm tra liên kết với đỉnh chuỗi và **đếm** `commitProofs` ≥ 2f+1, không verify chữ ký, không tính lại `computeBlockHash`, không kiểm tra `lastAppHash`. Sau đó `addBlock` + lưu, **không gọi `finalizeBlock`** → khối giả lên chuỗi và state không được thực thi (đi vòng qua đường commit duy nhất của C2). Phát hiện 2026-10-18 khi trả lời request A. | **Critical** | ✅ Đã fix 2026-10-18 (v3.1): `PBFTNode.handleNewBlock` không nối khối; khối có `index` ≥ độ dài chuỗi chỉ kích hoạt `_catchUpFromPeers()` (validatePeerChain + syncFromPeer). Đã chạy 4 node: khối giả bơm qua `POST /gossip/blocks` không lên node nào |
| O-08 | Node khởi động lại có `view = 0` (view/sequence chỉ nằm trong RAM), trong khi cụm có thể đang ở view k > 0. Theo code: PRE-PREPARE của view k bị đưa vào buffer view tương lai (`onPrePrepare`), heartbeat của primary view k bị từ chối vì `view !== this.view` (`onHeartbeat`), và VIEW-CHANGE của node này cho view ≤ k bị node khác bỏ qua → không thấy cơ chế nào đưa node về view hiện tại của cụm cho tới lần đổi view kế tiếp. | Trung bình | ✅ Đã fix 2026-10-18 (v3.1): `PBFTService._noteHigherView` / `_enterView`: ≥ f+1 validator có thông điệp đã ký ở view ≥ v thì chuyển sang v (Castro & Liskov §4.5.2). Đã chạy 4 node: kill primary → cụm sang view 1 → node khởi động lại ở view 0 tự `VIEW SYNC` lên view 1 và commit các khối tiếp theo. Giới hạn: khi cụm nhàn rỗi chỉ có heartbeat của primary nên node bắt kịp ở vòng đồng thuận kế tiếp |
| O-09 | Giao dịch pin do `StationNode` tạo (`receiveBattery`, `measureBattery`, `mintBattery`, `rentBattery`, `detectSlashing`; `src/node/stationNode.js:139,190,220,257,310`) và route `POST /battery/:id/return`, `POST /station/release-battery` chỉ `mempool.addTransaction` cục bộ, không `broadcastNewTransaction` → chỉ lên khối khi chính trạm là primary. | Thấp (StationNode không chạy trong cụm Docker) | ✅ Đã fix 2026-10-18 (v3.1): `StationNode._submitStationTx` (mempool + gossip); `SortedMempool.validateTransaction` và `WalletService.validateTransactionStructure` nhận `amount = 0` khi có `txType` |
| O-10 | `--log-level` không có tác dụng: `pbftNode.js` import `setLogLevel` nhưng `logger.js` không export hàm này, và lời gọi bị comment (`src/node/pbftNode.js:23,96-97`). Chỉ `BENCHMARK=1` tắt được `logInfo`. | Thấp | ✅ Đã fix 2026-10-18 (v3.1): `logger.setLogLevel` (error < warn < info < debug, mặc định debug); `pbftNode.js` gọi theo `--log-level` |
| O-11 | Bật `WEIGHTED_QUORUM_ENABLED` hiện không an toàn. (1) `computeWeightsAtHeight` lấy trọng số theo `ownerNodeId` của pin (chủ xe), không giới hạn trong `KNOWN_VALIDATORS`, không có trần mỗi node: validator có thể có weight 0 (treo) hoặc ≥ 2/3 (tự commit một mình) (`src/service/cooperationService.js:129-157`). (2) Hai fallback trọng số đều không khớp nhau: `1/số chủ pin` và `1/totalNodes` (`src/consensus/pbftService.js:1970-1973`). (3) Ngưỡng là `>= 2/3` trên số thực (Tendermint dùng `> 2/3` trên voting power số nguyên) (`:1987-1995`). (4) Chỉ PREPARE/COMMIT dùng trọng số; VIEW-CHANGE (`:1726`), prepared cert (`:749`) và kiểm tra `commitProofs` khi sync (`src/core/blockchain.js:400-415`) vẫn đếm phiếu, nên khối commit với < 2f+1 chữ ký sẽ bị node khác từ chối khi sync. (5) Trong cụm Docker không có giao dịch pin lên chuỗi (O-09), nên snapshot luôn `{}` và bật cờ cho kết quả giống hệt PBFT. Phát hiện 2026-10-18. | Cao (khi bật cờ) | ⏳ Chưa fix (cờ đang tắt; PoC-BFT tạm bỏ 2026-10-18) |
| O-12 | `PBFTNode.ensurePeerPublicKeys` bỏ mọi peer có URL chứa `localhost` (coi là chính mình, `src/node/pbftNode.js:562-567`). Chạy nhiều node trên một máy với peer `localhost:<port>` thì node không lấy được public key nào và bỏ qua PREPARE/COMMIT. Dùng `127.0.0.1:<port>` thì chạy được. Không ảnh hưởng cụm Docker (peer là `nodeN`). | Thấp | ✅ Đã fix 2026-10-18 (v3.1): `PBFTNode._isSelfPeer`: hostname `node<id>` hoặc loopback cùng port HTTP; dùng cho cả 4 chỗ lọc peer. Đã chạy 4 node với peer `localhost:<port>` |
| O-13 | Chế độ đếm phiếu dùng ngưỡng `2f+1` với `f = ⌊(n−1)/3⌋` (`src/consensus/pbftService.js:144,1726,1993`; `src/core/blockchain.js:379,595`). Ngưỡng này chỉ an toàn khi n = 3f+1. Với n = 5 hoặc 6 (f = 1), 2f+1 = 3: hai quorum 3 node có thể giao nhau ở đúng 1 node Byzantine (n = 5) hoặc không giao nhau (n = 6) → hai khối khác nhau cùng được commit. Ngưỡng đúng là ⌈(n+f+1)/2⌉. Hiện chưa xảy ra vì `KNOWN_VALIDATORS` cố định 4 node. Phát hiện 2026-10-18. | Cao (khi n ≠ 3f+1) | ✅ Đã fix 2026-10-18 (v3.1): `PBFTService.quorum = ⌈(n+f+1)/2⌉` cho PREPARE, COMMIT, VIEW-CHANGE, prepared cert; `blockchain.js` (sync, `validateSingleBlock`) dùng cùng công thức. n = 4 vẫn là 3 |
| O-14 | Chứng chỉ CS là tự cấp: lúc khởi động `importExternalCS(cert.nodeId, cert.nodeCS, cert.nodeId)` (`src/node/pbftNode.js`, `_exchangeCSCertificates`) dùng chính node được chứng nhận làm bên cấp, không phải RSU/trạm thứ ba. CS từ ngoài bị chặn trần 0.3 và hiện không vào quorum. Phát hiện 2026-10-18. | Thấp (chỉ ảnh hưởng PoC) | ⏳ Chưa fix |
| O-15 | Mốc im lặng của watchdog (`_lastPrimaryLiveness`) đặt lúc tạo `PBFTService`, trong khi `main()` chờ ≥ 5 s + trao đổi khóa rồi mới `startWatchdog()` → khi `WATCHDOG_TIMEOUT_MS` ngắn hơn khoảng chờ đó, cả cụm VIEW-CHANGE (`WATCHDOG_SILENCE`) ngay khi khởi động dù primary còn sống. Thấy khi chạy thử 4 node với 4000 ms; ảnh hưởng E6-S5 (quét {4000, 8000, 16000} ms, `requirement/v3.1/Bo-sung-thuc-nghiem.md` §7.2). Phát hiện 2026-10-18 khi chạy 4 node. | Trung bình (sai kết quả E6) | ✅ Đã fix 2026-10-18 (v3.1): `startWatchdog()` đặt lại mốc. Đã chạy 4 node: không còn đổi view lúc khởi động |
| O-16 | `PBFT_VIEW_TIMEOUT_MS` bị bỏ qua khi chạy bằng `src/node/pbftNode.js`: yargs luôn đặt `--view-timeout` mặc định 5000 (`src/node/pbftNode.js:89-92`) và `main()` truyền giá trị này vào `pbftConfig.viewTimeout` (`:1005`), được dùng trước `PBFT_CONFIG.VIEW_TIMEOUT_MS` (`:206`). Muốn đổi thời gian chờ đổi view trong cụm Docker phải thêm `--view-timeout` vào `start-node.sh`. Giá trị thực chạy vẫn là 5000 nên không làm sai số liệu. Phát hiện 2026-10-18 khi rà `docs/environment/moi-truong-trien-khai.md`. | Thấp | ⏳ Chưa fix |
| O-17 | **C5 trên cây test thật: 6 vi phạm.** C5 (test của module L2 không được import module L3 cụ thể; mutant M5 của E2) được thêm vào analyzer (`auditTestDir`, `test/rq2/analyzer.js`). Chạy trên `test/unit/`: `pbftService.followup.test.js` import `execution/batteryStateStore`; `pbftService.security.test.js` import `execution/contractRegistry`, `smartContractEngine`, `batteryStateStore`, `contracts/batteryNFTContract`, `contracts/batterySchema`. Đây là test tích hợp đặt dưới tên module L2. RQ1 yêu cầu hệ tham chiếu thỏa C1–C5, nên cần quyết định: tách các test này ra (đặt tên theo module L3 hoặc thành test tích hợp riêng), hay giới hạn phạm vi C5. Phát hiện 2026-10-18 khi chạy E1. | Trung bình (ảnh hưởng kết luận RQ1) | ✅ Đã fix 2026-10-18 (user chọn tách test): 2 test `computeWeightsAtHeight` chuyển sang `cooperationService.weightSnapshot.test.js` (L4), 2 test L3 chuyển sang `smartContractEngine.batteryTx.test.js` (L3), nguyên văn. C5 = 0; `npm test` vẫn 87/87. C5 xác định tầng của test theo tên file, nên file không theo quy ước `<module>.<chủ đề>.test.js` bị bỏ qua (ghi là unmapped) |
| O-18 | **Thiếu NEW-VIEW (Castro & Liskov 1999 §4.4).** Node tự đếm q VIEW-CHANGE rồi tự vào view mới (`_tallyViewChange`, `src/consensus/pbftService.js:1651-1672`); primary mới đề xuất lại khối từ prepared cert nó thấy (`_pickReproposal`, `:709-717`) nhưng không gửi tập V (q VIEW-CHANGE đã ký) và O. Hệ quả: (1) backup chưa khoá không kiểm tra được primary mới có bỏ qua prepared cert hay không, không có bằng chứng vi phạm, chỉ mất một view; (2) node lỡ phiếu VIEW-CHANGE chỉ vào được view mới qua f+1 (O-08) ở vòng sau; (3) VIEW-CHANGE không mang khối đã commit cuối (tương đương checkpoint *n*, *C*). An toàn hiện dựa vào khoá A2, chỉ đúng nếu khoá không bị mất (xem O-22). Phát hiện 2026-10-21 (nhận xét phản biện). | Cao (tuân thủ giao thức, khả kiểm) | ✅ Đã fix 2026-10-21 (v3.1) theo `docs/refer-docs/bfs.pdf` §4.4, §4.5.1, §4.5.2: VIEW-CHANGE mang checkpoint (khối cuối đã commit + `commitProofs`) và prepared cert, kiểm tra đầy đủ khi nhận; primary mới gửi NEW-VIEW {V, O} (`_sendNewView`, `_computeNewViewO`); backup chỉ vào view khi NEW-VIEW hợp lệ và O khớp O tự tính (`onNewView`); không nhận PRE-PREPARE ở view > 0 khi chưa có NEW-VIEW; khối khác O ở độ cao của O bị từ chối (`NEW_VIEW_O_VIOLATION`); timer chờ NEW-VIEW → VIEW-CHANGE v+2 (2026-10-22, T-48: thêm nhân đôi 2T và quy tắc f+1 của §4.5.2); bắt kịp view (O-08) lấy NEW-VIEW qua `GET /pbft/new-view`. Test: `pbftService.newView.test.js` (17), sửa 3 test `lock` + 4 test `viewSync` theo hành vi mới; `npm test` 104/104. Đã chạy 4 node (bản sao tạm, peer `127.0.0.1`): kill primary → NEW-VIEW (|V| = 3, min-s = 1) → cả 3 node vào view 1, commit tiếp 4 khối; node 1 khởi động lại lấy NEW-VIEW từ peer, vào view 1, chuỗi trùng hash với cụm. **Chưa làm** (lệch bài báo, có ghi trong code): checkpoint/GC (§4.3), ngừng nhận thông điệp view v sau khi gửi VIEW-CHANGE (§4.4 — giữ cơ chế huỷ báo động giả của heartbeat; an toàn vẫn được khoá A2 + kiểm tra đỉnh chuỗi A1 bảo vệ), evidence cho NEW-VIEW sai. Kịch bản kill primary đúng lúc đang có khối PREPARED (O khác rỗng) mới kiểm bằng unit test, chưa tái hiện trên cụm |
| O-19 | **Ghi JSON không atomic.** `BlockchainStorage.save*` dùng `fs.writeFile` ghi đè trực tiếp (`src/core/blockchainStorage.js:42,69,97,133,159`): crash giữa chừng để lại `blocks.json` cụt. `load*` nuốt mọi lỗi (kể cả JSON hỏng) và trả rỗng (`:53-61`, `:80-89`, `:108-125`, `:144-151`) → node âm thầm khởi động với chuỗi rỗng, không báo hỏng dữ liệu. Mỗi khối ghi lại toàn bộ chuỗi (O(n) mỗi lần). `walletService.js:150,612` cùng kiểu ghi. Phát hiện 2026-10-21. | Cao | ✅ Đã fix 2026-10-21 (v3.1): `src/utils/helper.js` — `writeFileAtomic` (file tạm → fsync → rename → fsync thư mục, hàng đợi theo file), `writeFileAtomicSync`, `readJsonOrQuarantine` (thiếu file → mặc định; JSON hỏng → đổi tên `.corrupt-*` + log lỗi). Áp dụng cho `blocks.json`, `mempool.json`, `state.json`, `wallets.json`, `nodes.json` (`BlockchainStorage`), file ví (`WalletService`), `consensus-state.json`, `node-key.json`. `blocks.json` hỏng → node chạy từ chuỗi rỗng và đồng bộ lại từ peer. Test: `helper.atomicWrite.test.js` (4), `blockchainStorage.atomicWrite.test.js` (3). Analyzer (bản sao tạm): 46 module, 39 cạnh, C1–C3 PASS. Đã chạy 4 node (bản sao tạm): cắt cụt `blocks.json` của node 3 lúc đang tắt → khởi động lại log `is corrupt — moved to blocks.json.corrupt-…`, nạp `consensus-state.json` (view 1, có khoá), đồng bộ lại từ peer và commit tiếp; 4 node cùng 7 khối, cùng hash đỉnh. **2026-10-24 (T-57, góp ý phản biện "JSON → SQLite / Lowdb"):** dữ liệu sổ cái (khối, state, mempool, wallets, nodes) chuyển sang SQLite `data/<id>/chain.db` (`better-sqlite3` 13.0.3; WAL + synchronous FULL; mỗi khối một dòng → lưu O(1), hết ghi lại cả chuỗi); DB hỏng → `chain.db.corrupt-*`, tạo DB rỗng, đồng bộ lại từ peer; file JSON cũ được nhập một lần rồi đổi tên `.migrated`. Test `blockchainStorage.sqlite.test.js` (8); chạy 4 node (Node 22): đủ kịch bản đổi view / restart, `chain.db` bị cắt cụt nhưng WAL còn → SQLite tự khôi phục, 4 node cùng hash đỉnh. Không chọn Lowdb: chỉ là 1 file JSON ghi lại toàn bộ mỗi lần, không fsync (thư viện steno), pure ESM. Khóa node, ví, `consensus-state.json` vẫn là file JSON ghi atomic. Còn lại: `updateBalance` / `saveToMempool` của storage là đọc–sửa–ghi không khoá (gọi song song có thể mất cập nhật; `WalletService.updateBalance` đã deprecated) |
| O-20 | **Ghi song song cùng file.** `Blockchain.addBlock` gọi `saveToStorage()` không `await` (`src/core/blockchain.js:116-121`), ngay sau đó `_handlePBFTCommit` lại `await saveToStorage()` (`src/node/pbftNode.js:908-909`) → hai `writeFile` cùng lúc lên `blocks.json` và `state.json`, thứ tự hoàn tất không xác định. Mempool cũng ghi lại cả file ở mỗi thay đổi (`src/core/sortedMempool.js:173,243,281,335`). Phát hiện 2026-10-21. | Trung bình | ✅ Đã fix 2026-10-21 (v3.1): bỏ lần lưu không `await` trong `Blockchain.addBlock` (mọi caller tự `await saveToStorage()` — đã rà `pbftNode`, `blockchainNode`, `miningNode`, `routes/mine.js`); các lần ghi cùng file còn lại đi qua hàng đợi của `writeFileAtomic` nên chạy lần lượt |
| O-21 | `node-key.json` ghi bằng `writeFileSync` không atomic (`src/node/pbftNode.js:596`). File cụt → bị đổi tên `.invalid-*` và sinh khóa mới (`:586-588`) → mất tác dụng của O-02 (commitProofs cũ không verify được). Chỉ xảy ra ở lần ghi đầu. Phát hiện 2026-10-21. | Thấp | ✅ Đã fix 2026-10-21 (v3.1): `_loadOrCreateNodeKey` ghi bằng `writeFileAtomicSync(…, { mode: 0o600 })` |
| O-22 | **Trạng thái đồng thuận chỉ nằm trong RAM** (view, khoá A2 + prepared cert, phiếu đã ký, khoá dedup). Node trung thực khởi động lại quên khoá → lập luận an toàn A2 ("≥ f+1 node trung thực đang khoá X") không còn đúng; với n = 4: node Byzantine + node vừa khởi động lại + node chưa khoá = 3 = q phiếu cho Y ≠ X → tách chuỗi. Node khởi động lại cũng có thể ký PREPARE/COMMIT khác cho cùng (view, sequence) → bị coi là equivocation. Castro & Liskov giả định replica không lỗi giữ được trạng thái. Suy ra từ code, chưa tái hiện. Phát hiện 2026-10-21. | Cao | ✅ Đã fix 2026-10-21 (v3.1, user chọn cách A — lưu trạng thái). **Đã xác nhận lỗi bằng test**: node khởi động lại không có trạng thái lưu chấp nhận Y sau khi đã khoá X, và ký PREPARE thứ hai cho cùng (view, sequence). Sửa: `data/<id>/consensus-state.json` (view, sequence, khoá + cert, `lastSigned`, NEW-VIEW) ghi atomic **trước** khi gửi PRE-PREPARE / PREPARE / COMMIT (`PBFTService._persist` qua callback `onPersistState` → `BlockchainStorage.saveConsensusStateSync`); ghi lỗi → không gửi phiếu; `_canSign` chặn ký mâu thuẫn; `restorePersistentState` lúc khởi động; file hỏng → node dừng. Cơ sở: Castro & Liskov 1999 §4.2, §4.5.1 (bài báo không bàn khôi phục; bài TOCS 2002 chưa có trong refer-docs). Test: `pbftService.persistState.test.js` (8), `blockchainStorage.consensusState.test.js` (4). Đã chạy 4 node (bản sao tạm): backup ở view 1 bị kill rồi khởi động lại nạp `view=1, lock=#5, newView=yes` từ đĩa, nhận ngay PRE-PREPARE view 1 và commit khối kế tiếp cùng cụm (không phải lấy lại NEW-VIEW); node bị kill ở view 0 nạp view 0 rồi lấy NEW-VIEW từ peer như O-18; 4 node cùng hash đỉnh chuỗi. Khoá trong file có thể là độ cao đã commit (không ghi lại lúc commit) — vô hại, `_activeLock` tự bỏ. Giới hạn: xóa cả `data/<id>/` vẫn mất trạng thái (= node lỗi theo mô hình bài báo) |
| O-24 | **Không giới hạn `sequence` của PRE-PREPARE** (thiếu water mark h < n ≤ H, Castro & Liskov 1999 §4.2: *"prevents a faulty primary from exhausting the space of sequence numbers by selecting a very large one"*). `onPrePrepare` nhận mọi `sequence` rồi gán `this.sequence = sequence` (`src/consensus/pbftService.js`, đoạn "Chấp nhận: lưu pending block"). Primary Byzantine gửi `sequence` rất lớn (vd. gần `Number.MAX_SAFE_INTEGER`) → các Primary sau đề xuất tiếp từ số đó (mất chính xác số nguyên), và `_canSign` (O-22) chặn mọi phiếu có `sequence` nhỏ hơn trong cùng view. Đổi view thì hết (so sánh theo view trước). Phát hiện 2026-10-22 khi rà PBFT theo bài báo. | Trung bình (liveness, cần Primary Byzantine) | ⏳ Chưa fix. Hướng: h = `sequence` của khối cuối đã commit, H = h + k; k cần user chọn (bài báo: ví dụ k = 200 với checkpoint mỗi 100 yêu cầu ở §4.3; thực nghiệm §7.1 dùng 256 với checkpoint mỗi 128) |
| O-25 | **NEW-VIEW có thể vượt giới hạn body 100 KB.** Thông điệp đồng thuận đi qua gossip HTTP, được parse bằng `bodyParser.json()` mặc định (`src/node/blockchainNode.js:305`, giới hạn mặc định của body-parser là 100 KB). NEW-VIEW (O-18) mang khối checkpoint và khối đang khoá (mỗi khối một bản) cùng q VIEW-CHANGE; VIEW-CHANGE mang 2 khối; PRE-PREPARE kèm `justification` cũng mang 2 khối. Khối nhiều giao dịch có thể làm các thông điệp này bị từ chối → đổi view không hoàn tất. Chưa đo kích thước khối thực tế trong các lần chạy; chạy 4 node local (vài giao dịch mỗi khối) không gặp. 2026-10-24 (review): khối lấy tối đa 10 giao dịch (`src/node/pbftNode.js:818`) nên rủi ro thấp, nhưng nên đặt `limit` tường minh. Phát hiện 2026-10-24 khi rà chuẩn bị chạy netem. | Trung bình (liveness khi tải cao) | ⏳ Cần confirm: đo kích thước NEW-VIEW / PRE-PREPARE ở tải của E5/E6; tìm `PayloadTooLarge` / `too large` trong log. Hướng sửa (cần user duyệt vì là con số): đặt `limit` cho `bodyParser.json()`, hoặc gửi NEW-VIEW chỉ kèm hash khối và để node lấy khối qua HTTP |
| O-26 | **Hai cơ chế leo thang view chạy song song, một cơ chế có trần cứng.** Ngoài timer chờ NEW-VIEW (nhân đôi T, §4.5.2, T-48), watchdog vẫn giữ nhánh RE-FIRE (`src/consensus/pbftService.js:1702-1736`): khi đang có VIEW-CHANGE chưa xong mà Primary vẫn im, cứ sau `watchdogTimeoutMs` (15000 ms, cố định) kể từ lần thử trước lại tăng view đích thêm 1; vượt `this.view + 8` (`VIEW_ESCALATION_CAP`, `:1717`, đặt từ 2026-08-29) thì dừng hẳn ("Pause escalation, require cluster intervention"). Hai timer đặt chung `_pendingViewChangeTarget` / `_lastViewChangeAttemptAt` nhưng chu kỳ khác nhau → có thể đề xuất view đích khác nhau; khi 2T vượt 15 s thì RE-FIRE luôn đi trước, nên nhân đôi T thực tế bị lấn. Timer 2T không có trần nhưng chỉ chạy khi node đã gom đủ q VIEW-CHANGE cho đích của mình; nếu các node lệch đích và đều chạm trần RE-FIRE thì không còn cơ chế nào leo thang → cụm dừng tới khi khởi động lại bằng tay. Bài báo §4.5.2: thời gian chờ tăng theo hàm mũ, không trần. Phát hiện 2026-10-24 (nhận xét review, đã kiểm trên mã). | Cao (liveness, đúng điều kiện netem kéo dài) | ✅ Đã fix 2026-10-24 (v3.1, T-60): bỏ nhánh RE-FIRE và trần `view + 8`; watchdog chỉ khởi động lần nghi ngờ đầu (`_suspectPrimary`); leo thang chỉ do timer chờ NEW-VIEW và timer tiến triển (nhân đôi T, không trần — user chọn); gửi lại VIEW-CHANGE sau mỗi T (§6.1, `_scheduleViewChangeResend`). Test: `pbftService.viewChangeLiveness.test.js` (12), test RE-FIRE cũ trong `pbftService.followup.test.js` đổi thành "watchdog không tự leo thang". Cụm 4 node: kill Primary → đúng 1 lần đổi view, không có đổi view / gửi lại thừa khi cụm chạy bình thường |
| O-27 | **Không phát hiện Primary không tiến triển sau khi vào view mới / Primary "im lặng có heartbeat".** Timer chờ NEW-VIEW dừng ngay trong `_enterView` (`pbftService.js:2151`), trong khi bài báo §4.5.2 để timer chạy tới khi "executes a request in the new view". Sau đó chỉ còn timer trong round (chỉ bật khi đã có PRE-PREPARE / propose, `:1034`, `:1317`) và watchdog (T cố định 15 s, chỉ xét heartbeat). Hệ quả: (1) Primary mới gửi NEW-VIEW rồi im → chỉ watchdog 15 s phát hiện, không nhân đôi; (2) **mở rộng hơn nhận xét review:** Primary (Byzantine) vẫn gửi HEARTBEAT nhưng không bao giờ đề xuất khối dù backup có giao dịch chờ trong mempool → heartbeat làm mới `_lastPrimaryLiveness` (`onHeartbeat`), không timer nào chạy → cụm đứng yên vô thời hạn (kiểm duyệt giao dịch). Bài báo: backup bật timer khi "received a valid request and has not executed it". `PBFTService` không biết mempool (L2 không import L1). Phát hiện 2026-10-24. | Cao (liveness khi có Primary Byzantine) | ✅ Đã fix 2026-10-24 (v3.1, T-60): timer tiến triển ở backup (`_tickProgressTimer` / `_startProgressTimer`) chạy khi "đang chờ yêu cầu" (mempool có giao dịch qua callback `hasPendingRequests`, hoặc khối O chưa commit), T = `viewTimeout` 5000 ms (user chọn), hết hạn → VIEW-CHANGE (`REQUEST_TIMEOUT`); heartbeat không huỷ; chạy tiếp sau khi vào view mới tới lần commit đầu (hết hạn trước đó → nhân đôi T). Phụ thuộc O-28 (đã fix) để không đổi view oan vì giao dịch lỗi. Cụm 4 node: kill Primary rồi gửi giao dịch → backup phát hiện sau 5 s (`REQUEST_TIMEOUT`), sang view 1 và commit trong 12 s (watchdog cần 15 s) |
| O-28 | **Giao dịch "đầu độc" chặn mọi đề xuất.** Giao dịch chỉ rời mempool khi đã commit (`removeMinedTransactions`, `src/node/pbftNode.js:959`). Khi Primary đề xuất, `processProposal` → `SmartContractEngine.executeBlock` ném `ContractError` nếu **một** giao dịch hợp đồng không thực thi được ở state hiện tại (`src/execution/smartContractEngine.js:102`, vd. thuê pin đã có người thuê — hợp lệ lúc vào mempool nhưng hết hợp lệ lúc thực thi) → cả khối bị loại, `propose` ném lỗi ("Auto-proposal failed", `pbftNode.js:1016`), giao dịch vẫn ở đầu mempool (chọn FIFO, `_selectTransactionsForBlock`) → mọi lần đề xuất sau đều thất bại, kể cả ở Primary trung thực và sau đổi view. Suy ra từ mã, chưa tái hiện. Là điều kiện tiên quyết của timer "đang chờ yêu cầu" (O-27, nhóm A3 trong `requirement/v3.1/cap-nhat-paper-v3.1.md` — Phụ lục A): nếu không sửa, timer đó sẽ đổi view liên tục. Phát hiện 2026-10-24. | Cao (liveness, không cần node Byzantine) | ✅ Đã fix 2026-10-24 (v3.1, user chọn mô hình "loại khỏi khối" — khối và chuỗi chỉ chứa giao dịch hợp lệ). Đã tái hiện bằng test (`executeBlock` ném lỗi cho cả khối). Sửa ở 3 chỗ: vào mempool (`SortedMempool.setTxChecker` ← `ExecutionEngine.checkTransaction`), Primary dựng khối (`PBFTNode._selectExecutableTransactions` ← `selectExecutableTransactions`, chạy thử tuần tự, bỏ TX lỗi / xung đột, tối đa 10 TX), sau mỗi khối commit ở mọi node (`_updateMempoolAfterCommit` → `SortedMempool.recheck`, kiểm từng TX độc lập). Test: `smartContractEngine.selectExecutable.test.js` (5), `sortedMempool.txChecker.test.js` (3); `npm test` 142/142; analyzer 46 / 39, C1–C3 PASS. Chưa có tài liệu CometBFT trong refer-docs — đối chiếu dựa trên mô tả CheckTx / recheck / PrepareProposal |
| D2 | **PoC-BFT tách khỏi luồng đồng thuận** (request D2 bên luận văn, 2026-10-25 — luận văn bỏ PoC-BFT). Trước đó mỗi khối: Primary tính và ghi `weightSnapshot` / `weightSnapshotHeight` (nằm trong `computeBlockHash`), backup tính lại và từ chối nếu lệch, `PBFTNode` tạo + tiêm `CooperationService` và trao đổi chứng chỉ CS lúc khởi động, `StationNode` cũng tiêm service vào `PBFTService`. | — (thay đổi phạm vi) | ✅ Đã làm 2026-10-25 (user chọn "không import / không inject, giữ mã"): `PBFTNode` bỏ import và không tạo `CooperationService` (→ không trao đổi chứng chỉ CS); `StationNode` vẫn tạo service cho route `/battery` nhưng **không inject** vào `PBFTService` (nếu còn inject, khối sẽ mang trường không được băm); `computeBlockHash` còn **8 trường** (bỏ `weightSnapshot`, `weightSnapshotHeight`); `propose` bỏ nhánh gán `null` cho hai trường. Giữ nguyên: `service/cooperationService.js`, nhánh `cooperationService` trong `PBFTService` (không chạy), `_exchangeCSCertificates`, cấu hình `POC_BFT` (trong đó `KNOWN_VALIDATORS` vẫn là danh sách validator của PBFT), endpoint `/pbft/cs-certificate` (503 trên `PBFTNode`) và `/pbft/consensus-mode` (luôn `equal_weight_pbft`), test L4 của `CooperationService`. Bật lại PoC-BFT: import + tạo + truyền vào `PBFTService`, đưa hai trường trở lại `computeBlockHash`. Kết quả: analyzer **46 module, 38 cạnh** (khớp bài báo), C1–C3 PASS; C4 19/19, DDR 1,000, FPR 0,000; `npm test` 150/150 (thêm `blockHash.fields.test.js`); cụm 4 node commit và đổi view bình thường. O-11 (quorum trọng số) và O-14 (CS tự cấp) không còn ảnh hưởng hệ thống đang chạy |
| O-23 | `block.view` / `block.sequence` không nằm trong `computeBlockHash` và backup giữ nguyên giá trị Primary ghi trong khối, trong khi `commitProofs` ký trên `(view, sequence, blockHash)` của PRE-PREPARE. Primary Byzantine ghi sai hai trường này → khối commit có `commitProofs` không verify được theo chính khối đó (sync `validatePeerBlocksPBFT` và checkpoint của VIEW-CHANGE đều từ chối). Phát hiện 2026-10-21 khi làm O-18. | Trung bình | ✅ Đã fix 2026-10-21 (v3.1): `onPrePrepare` gán `block.view`/`block.sequence` theo PRE-PREPARE đã ký, cùng chỗ gán `block.hash` |


## [v3.0] Tham số tự đặt — trạng thái duyệt (2026-10-18)

Các con số dưới đây không có trong paper và docker2o (tính năng chưa tồn tại lúc đó). Mỗi chỗ trong code có comment ghi mục đích và nguồn gốc.

| Tham số | Vị trí | Mục đích | Trạng thái |
|---|---|---|---|
| `KEEP = 10` | `PBFTService._pruneLogs` | Giữ log/phiếu 10 sequence gần nhất, chặn bộ nhớ tăng vô hạn | Đã duyệt giữ |
| `MAX_BUFFERED = 500` | `PBFTService._bufferMessage` | Giới hạn bộ đệm thông điệp future-view chưa xác thực (C-14) | Đã duyệt giữ |
| `2000` ms | `PBFTNode._ensureSenderKey` | Khoảng tối thiểu giữa 2 lần tải lại public key (R-03, do C-01 bắt buộc chữ ký) | Đã duyệt giữ |
| `5000` ms | `PBFTNode._catchUpFromPeers` | Khoảng tối thiểu giữa 2 lần catch-up khi tụt chuỗi (A1, C-16) | Đã duyệt giữ |
| ~~`JAIL_BLOCKS = 100`~~ | `config/global.js` `POC_BFT`, `PBFTService` | Độ dài jail theo evidence (C-11) | **Đã gỡ 2026-10-18** cùng toàn bộ cơ chế jail — xem mục "Jail (đã gỡ)" bên dưới |
| ~~`MAX_EVIDENCE_PER_BLOCK = 10`~~ | `PBFTService` | Giới hạn số evidence trong một khối | **Đã bỏ 2026-10-18** — xem ý tưởng tương lai bên dưới |

**Ý tưởng tương lai (mức Thấp): giới hạn số evidence mỗi khối.** Từ 2026-10-18, Primary đưa toàn bộ evidence hợp lệ trong pool vào khối và backup chấp nhận khối với số evidence bất kỳ (mỗi evidence vẫn được kiểm tra chữ ký). Với N = 4 hiếm khi có nhiều evidence cùng lúc nên không ảnh hưởng thực nghiệm. Rủi ro còn lại: Primary xấu có thể nhồi nhiều evidence để các backup tốn công kiểm tra chữ ký. Nếu triển khai lại: thêm giới hạn ở `_selectEvidenceForBlock` (phía Primary) và `_verifyBlockEvidence` (phía backup), với con số cần có nguồn hoặc được duyệt (CLAUDE.md §5.1).

## Jail (đã gỡ 2026-10-18) — thiết kế, lý do gỡ, cách triển khai lại

**Trạng thái:** đã gỡ khỏi `src/` để có phiên bản ổn định, bám sát paper. Paper (Sec. *Consensus Protocol Parameters*) chỉ mô tả *"rotating the primary role to the next replica in a fixed round-robin order"*, không có hình phạt. Mức: Thấp (cải thiện liveness, không ảnh hưởng an toàn). Có thể cân nhắc triển khai lại sau.

**Hiện tại (sau khi gỡ):** Primary = `view mod n` (`PBFTService._computePrimary`). Evidence (`PRIMARY_EQUIVOCATION`, `BAD_APPHASH`) vẫn được phát hiện, gossip, ghi vào `block.evidence` và backup kiểm tra trước khi PREPARE, nhưng **không phạt**: node vi phạm vẫn được lượt Primary. Khi tới lượt node lỗi, cụm phải chờ timeout (`VIEW_TIMEOUT_MS` 5 s hoặc `WATCHDOG_TIMEOUT_MS` 15 s) mới đổi view.

### Lịch sử

| Phiên bản | Cơ chế | Vấn đề |
|---|---|---|
| docker2o (bản chạy dữ liệu paper) | Ledger strike cục bộ: 2f+1 VIEW-CHANGE cùng `reason=APPHASH_DIVERGENCE` → 1 strike; ≥ `BYZANTINE_JAIL_THRESHOLD` (2) strike trong `BYZANTINE_STRIKE_WINDOW_MS` (10 phút) → bị loại khỏi vòng quay qua `CooperationService.electWeightedPrimaryIndex` | Không tất định giữa các node (thứ tự phiếu, restart, `Date.now()` riêng) → node có thể bất đồng "ai là Primary", từ chối PRE-PREPARE hợp lệ; strike hết hạn làm Primary đổi không qua view-change; strike chỉ là "lời khai" |
| v3.0 (2026-10-17, B3 / C-11) | Jail suy ra từ evidence on-chain trong `JAIL_BLOCKS` (100) khối gần nhất; `_computePrimary` giữ round-robin, lượt của node bị jail bị bỏ qua bằng VIEW-CHANGE ngay | Tất định, nhưng không có trong paper; con số 100 tự đặt, không có nguồn |
| 2026-10-18 | Gỡ jail | — |

### Thiết kế jail v3.0 (để triển khai lại)

Cơ sở: CometBFT `spec/consensus/evidence.md` cho phần evidence ("evidence in itself does not punish" — hình phạt do ứng dụng quyết định). Hình phạt jail là thiết kế riêng: N = 4 không cho phép loại hẳn validator như Cosmos `x/slashing` (n = 3 → f = 0).

1. **Cấu hình:** `POC_BFT.JAIL_BLOCKS` trong `config/global.js`; `this.JAIL_BLOCKS` trong constructor `PBFTService`.
2. **Chỉ mục:** `_scanChainEvidence()` lưu thêm `heightsByOffender: Map<index, number[]>` (độ cao các khối chứa evidence chống từng validator).
3. **`_jailedIndices()`:** validator có evidence ở độ cao `h` với `tip − h < JAIL_BLOCKS` → bị jail. Nếu số node bị jail > f → trả tập rỗng (fail-safe liveness, vượt giả định BFT). `_isJailed(idx)` = `_jailedIndices().has(idx)`.
4. **`_skipJailedPrimary()`:** Primary của view hiện tại bị jail → `_triggerViewChangeFromRejection('JAILED_PRIMARY')` (không chờ timeout).
5. **Sáu điểm kiểm tra:**
   - `propose()`: node tự thấy mình bị jail → không đề xuất (throw);
   - `onPrePrepare()`: Primary bị jail → từ chối (`JAILED_PRIMARY`) + `_skipJailedPrimary()`;
   - `sendHeartbeat()`: Primary bị jail không phát heartbeat (để watchdog của node lệch chuỗi vẫn phát hiện);
   - `onHeartbeat()`: heartbeat của Primary bị jail không làm mới liveness;
   - watchdog tick: sau `_promoteAppHashSuspects()`, gọi `_skipJailedPrimary()`;
   - cuối `_enterView()` (sau `onViewChanged`): gọi `_skipJailedPrimary()`.
6. **An toàn:** node lệch chuỗi (chưa thấy evidence) cùng lắm chấp nhận đề xuất của Primary bị jail cùng tối đa f node khác → không đủ quorum → không ảnh hưởng an toàn.
7. **Test cũ (đã xóa, lấy lại từ git history trước 2026-10-18 nếu cần):** 5 test nhóm "B3" trong `test/unit/pbftService.evidence.test.js` (từ chối PRE-PREPARE + VIEW-CHANGE ngay; hết hạn theo số khối; > f bị jail thì bỏ qua; đổi sang view có Primary bị jail; không propose/không heartbeat).

**Khi triển khai lại:**
- Con số `JAIL_BLOCKS` phải có nguồn hoặc được user duyệt (CLAUDE.md §5.1).
- Ghi rõ trong luận văn/paper là phần mở rộng ngoài round-robin của paper.
- Chạy lại Exp 5 thì diễn biến view change sau mỗi lần tiêm lỗi AppHash sẽ khác: tiêm lỗi → evidence `BAD_APPHASH` → node bị jail.
- Phần dư trong `cooperationService.js` (`electWeightedPrimaryIndex`, `setStrikeCountProvider`) từ thời docker2o hiện không được runtime dùng. Dọn hoặc tái sử dụng tùy thiết kế mới.

## [v3.1] D1 — appHash theo canonical JSON (2026-11-02)

**Trước:** `_computeStateRoot` sắp bản ghi pin theo `batteryId` bằng `localeCompare` rồi `JSON.stringify(mảng)` → khóa bên trong mỗi bản ghi giữ thứ tự chèn, thứ tự phụ thuộc locale, `NaN` thành `null`, `undefined` bị bỏ ngầm. Lệch với `paper-main.tex` (AppHash Verification Protocol: "Keys are sorted lexicographically…").

**Sau:**
- `canonicalJSON()` trong `src/utils/blockHash.js` (không tạo module mới → vẫn 46 module, 38 cạnh liên tầng). `computeBlockHash` không đổi.
- `_computeStateRoot` = `sha256(canonicalJSON(Object.fromEntries(stateStore.batteries)))`. Chỉ băm `batteries` (`ownerIndex` suy ra từ `batteries`; `lastAppliedHeight` chỉ chống áp dụng lặp). State rỗng → sha256 của `"{}"` (trước: `"[]"`).
- `SmartContractEngine.execute` gọi `canonicalJSON(stateChange)`; lỗi → `ContractError('NON_CANONICAL_STATE: …')`. Vì `execute` là điểm chung của `checkTransaction`, `selectExecutable`, `executeBlock` nên giao dịch bị loại ở mempool, khi dựng khối và ở `processProposal`, trước khi bỏ phiếu, ở mọi node như nhau. Khóa có giá trị `undefined` vẫn được bỏ qua (không ném lỗi) để không đổi hành vi với giao dịch thiếu trường tùy chọn.

**Gotchas:**
- Không dựng object đã sắp rồi `JSON.stringify`: JS luôn xếp khóa dạng số nguyên (`"9"`, `"10"`) lên trước theo thứ tự số. `canonicalJSON` tự ghép chuỗi.
- **Không tương thích dữ liệu cũ:** appHash mọi khối đổi → xóa `data/<id>/chain.db` và `consensus-state.json` của mọi node trước khi chạy bản mới.
- Số đo chi phí `_computeStateRoot` trước D1 (vd. `test/experiments/e4-overhead-pipeline.js` S1) đo trên hàm cũ → cần đo lại (chưa đo).

**Ngoài phạm vi (user quyết định 2026-11-02):** lỗi khác phát sinh trong `finalizeBlock` (bug, phần cứng…) vẫn rơi vào nhánh catch trả `appHash: null`; khối được lưu với appHash rỗng và backup bỏ qua đối chiếu ở khối kế tiếp (`pbftService.js` — điều kiện `localAppHash !== null`). Mức độ: Thấp (với dữ liệu hợp lệ, đường này không còn do `canonicalJSON` gây ra). Trạng thái: không fix — thuộc hướng nghiên cứu khác.

**Test:** `test/unit/canonicalJSON.test.js` (6).
