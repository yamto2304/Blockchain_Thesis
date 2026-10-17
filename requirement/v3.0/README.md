# v3.0 — Hardening đồng thuận, lõi chuỗi và thực thi (big refactor)

**Mục tiêu:** cải tiến `src/` về tính an toàn và đúng đắn của giao thức: xác thực chặt thông điệp đồng thuận, phát hiện và xử phạt primary sai qua bằng chứng ghi trên chuỗi, liveness giữa các round, đồng bộ chuỗi an toàn, thực thi tất định. Kèm theo là các sửa lỗi ở mempool, Merkle, ví và REST API.

**Phiên bản trước:** v2.5
**Ngày:** 2026-10-18
**Trạng thái:** ✅ Đã triển khai (2026-10-18). Tiến độ chi tiết: [`task_list.md`](task_list.md)
**Phạm vi mã:** `src/` và bản sao `test/rq2/src/` (giữ trùng với `src/`)

---

## 1. Tổng quan

19 file trong `src/` thay đổi, không thêm và không xóa module (vẫn 46 module). Kèm theo 8 file unit test mới (82 test).

| File (`src/…`) | Số dòng hiện tại → sau v3.0 | Mức độ |
|---|---|---|
| `consensus/pbftService.js` | 801 → 2007 | Viết lại gần như toàn bộ (gồm F-01…F-03) |
| `node/pbftNode.js` | 541 → 1029 | Viết lại gần như toàn bộ |
| `core/blockchain.js` | 518 → 655 | Lớn |
| `node/blockchainNode.js` | 485 → 577 | Lớn |
| `network/broadcast/protocols/gossip/gossipService.js` | 868 → 958 | Vừa |
| `core/sortedMempool.js` | 344 → 399 | Vừa |
| `service/cooperationService.js` | 341 → 417 | Vừa |
| `routes/health.js` | 185 → 237 | Vừa |
| `config/global.js` | 74 → 117 | Vừa |
| `routes/pbft.js` | 214 → 229 | Nhỏ |
| `execution/batteryStateStore.js` | 248 → 273 | Nhỏ |
| `routes/wallet.js` | 351 → 365 | Nhỏ |
| `core/merkle.js` | 54 → 60 | Nhỏ |
| `execution/executionEngine.js` | 133 → 151 | Nhỏ |
| `execution/smartContractEngine.js` | 106 → 118 | Nhỏ |
| `service/cryptoService.js` | 149 → 155 | Nhỏ |
| `service/walletService.js` | 679 → 692 | Nhỏ |
| `execution/contracts/batteryNFTContract.js` | 282 → 287 | Nhỏ |
| `utils/blockHash.js` | 70 → 77 | Nhỏ, nhưng đổi định dạng hash khối |

---

## 2. Danh sách thay đổi theo tầng

Ký hiệu: **[HV]** đổi hành vi giao thức · **[API]** đổi API hoặc interface · **[CFG]** cấu hình · **[MỚI]** tính năng mới · **[FIX]** sửa lỗi · **[BC]** không tương thích ngược (xem mục 3).

### 2.1. L2 — `consensus/pbftService.js`

Hiện tại: 3 pha PBFT cơ bản; quorum có trọng số; chữ ký chỉ được verify khi có public key; VIEW-CHANGE không ký; không có heartbeat/watchdog. Primary được chọn theo CS cao nhất khi `KNOWN_VALIDATORS` có dữ liệu, ngược lại round-robin.

| # | Thay đổi | Loại |
|---|---|---|
| C-01 | Xác thực chặt `_authenticate`: người gửi phải thuộc `KNOWN_VALIDATORS`; bắt buộc có public key và chữ ký hợp lệ (`requireSignatures = true` mặc định, `false` chỉ dùng trong test). Thiếu khóa hoặc chữ ký thì từ chối. | [HV] [MỚI] [BC] |
| C-02 | VIEW-CHANGE và HEARTBEAT luôn được ký bằng khóa gắn qua `setSigningKey()`. Payload VIEW-CHANGE có `reason`; payload HEARTBEAT có `timestamp`. | [HV] [API] |
| C-03 | Khóa loại trùng `messageLog` chỉ ghi **sau** khi xác thực, để thông điệp giả mạo không chặn được thông điệp thật. | [FIX] |
| C-04 | Primary = `view % n` (round-robin thuần). Bỏ chọn primary theo CS trong `isPrimary()`. Đổi quy ước `_getNodeIndex` cho nodeId dạng số. | [HV] [BC] |
| C-05 | PRE-PREPARE chỉ được nhận từ primary của view. Phát hiện equivocation: hai PRE-PREPARE cùng `(view, seq)` khác digest. | [HV] [MỚI] |
| C-06 | Chỉ đếm phiếu PREPARE/COMMIT **khớp digest** của khối đã chấp nhận. `commitProofs` chỉ gồm các phiếu khớp. | [HV] |
| C-07 | Quorum mặc định **2f+1 phiếu**; quorum có trọng số chỉ dùng khi bật `WEIGHTED_QUORUM_ENABLED`. | [HV] [CFG] |
| C-08 | Backup tự tính lại `weightSnapshot` và so với khối; độ cao snapshot = `block.index − 1 − WEIGHT_SNAPSHOT_DELAY`. | [HV] |
| C-09 | `block.hash` = digest đồng thuận (`computeBlockHash`), gán ở cả primary lẫn backup. | [HV] [BC] |
| C-10 | `lastAppHash` nằm trong khối và trong hash khối, nên được ký và được quorum xác nhận. Backup so `block.lastAppHash` với appHash local; primary gửi `null` không né được kiểm tra. Kiểm tra hash khối diễn ra **trước** kiểm tra appHash. | [HV] |
| C-11 | **Evidence on-chain + jail:** bằng chứng `PRIMARY_EQUIVOCATION` và `BAD_APPHASH` tự kiểm chứng bằng chữ ký của kẻ vi phạm. Luồng: pool → gossip thông điệp `EVIDENCE` → ghi vào `block.evidence` → backup verify trước khi PREPARE. Node có bằng chứng trong `JAIL_BLOCKS` khối gần nhất bị jail: mất lượt primary, vẫn bỏ phiếu. Tới lượt primary bị jail thì các node VIEW-CHANGE ngay (`JAILED_PRIMARY`). Nếu > f node bị jail thì bỏ qua jail. | [HV] [MỚI] |
| C-12 | **HEARTBEAT + watchdog** giữa các round: chỉ primary của view hiện tại gửi; chỉ nhận heartbeat của view hiện tại, có chữ ký, `timestamp` lệch ≤ 2 × watchdog. Watchdog bỏ phiếu VIEW-CHANGE khi primary im lặng, có giới hạn leo thang view (`this.view + 8`). | [MỚI] |
| C-13 | Từ chối PRE-PREPARE vì `APPHASH_DIVERGENCE` / `PRIMARY_EQUIVOCATION` thì tự bỏ 1 phiếu VIEW-CHANGE ngay. Phiếu của chính node được cộng trực tiếp. `startViewChange(key, targetView, reason)` nhận view đích. | [HV] [API] |
| C-14 | Thông điệp của view tương lai được buffer (tối đa 500) và replay sau khi đổi view; được xác thực lúc replay. | [FIX] |
| C-15 | Dọn nhật ký và phiếu theo cửa sổ 10 sequence gần nhất. | [MỚI] |
| C-16 | **Khóa khối qua view-change:** khối đề xuất phải nối đúng đỉnh chuỗi local (tụt chuỗi thì gọi `onNeedSync`). Node khóa khối đã PREPARED; VIEW-CHANGE mang prepared certificate; primary mới đề xuất lại đúng khối đã khóa, kèm `justification`. Node đang khóa chỉ mở khóa khi có certificate ở view cao hơn. | [HV] [MỚI] [API] |
| C-17 | API mới: `setSigningKey`, `setPeerPublicKeys`, `onEvidence`, `getStrikeCount`; callback mới `onNeedSync` trong `setCallbacks`. | [API] |
| C-18 | Log phục vụ đo phát hiện lệch trạng thái: `AppHash divergence … detectionLatencyMs=…`, `REJECT-TRIGGERED VIEW-CHANGE`, `[PBFT][evidence] …`. | [MỚI] |

### 2.2. L1 — `core/`

| # | File | Thay đổi | Loại |
|---|---|---|---|
| K-01 | `blockchain.js` | `createPBFTBlock()` tạo khối không đào PoW; PoW chỉ còn cho genesis. | [HV] [MỚI] |
| K-02 | `blockchain.js` | `hasTransaction(hash)`: chỉ mục hash giao dịch đã commit, cập nhật tăng dần. | [MỚI] |
| K-03 | `blockchain.js` | Đồng bộ chuỗi **chỉ nối thêm**: `validatePeerChain` rồi `syncFromPeer`. Phần đầu chuỗi peer phải trùng chuỗi local; mỗi khối mới phải có `lastAppHash` bằng appHash local; mỗi khối được thực thi qua hook `onSyncedBlock` (đường `finalizeBlock`). Khối đã commit không bao giờ bị thay. Hook mới: `peerChainValidator`, `onSyncedBlock`. | [HV] [API] |
| K-04 | `blockchain.js` | `validatePeerBlocksPBFT`: proof phải có dạng `{nodeId, signature}`, mỗi nodeId một lần, nodeId thuộc `KNOWN_VALIDATORS`; khối phải có `view`/`sequence` để verify chữ ký COMMIT. | [HV] |
| K-05 | `merkle.js` | Merkle proof đẩy nguyên lá lẻ lên tầng trên, khớp với `calculateMerkleRoot`. | [FIX] |
| K-06 | `sortedMempool.js` | Chuẩn hóa `from`/`to` từ `fromAddress`/`toAddress`; tự sinh hash khi thiếu; giao dịch trùng hash không chèn thêm vào mảng sắp xếp; từ chối hash đã commit (`setCommittedTxChecker`). | [HV] [API] |

### 2.3. L3 — `execution/`

| # | File | Thay đổi | Loại |
|---|---|---|---|
| E-01 | `smartContractEngine.js` | Overlay `pendingStates`: giao dịch sau trong cùng khối thấy state do giao dịch trước tạo ra. `execute(tx, pendingStates)` có thêm tham số. | [HV] [API] |
| E-02 | `contracts/batteryNFTContract.js` | Bắt buộc `tx.timestamp` (`MISSING_TX_TIMESTAMP`), không fallback `Date.now()`. | [HV] [BC] |
| E-03 | `executionEngine.js` | Tiêm lỗi appHash qua env `INJECT_APPHASH_FAULT_AT_BLOCK` / `INJECT_APPHASH_FAULT_MODE`, phục vụ thực nghiệm phát hiện lệch trạng thái. | [MỚI] (xem mục 5) |
| E-04 | `batteryStateStore.js` | `getSnapshotAtHeight` dựng snapshot tăng dần, có cache. | [HV] (hiệu năng) |

### 2.4. L4 — `service/`

| # | File | Thay đổi | Loại |
|---|---|---|---|
| S-01 | `cryptoService.js` | `hashTransaction` băm thêm `txType` + `batteryData` khi giao dịch có các trường này, nên chữ ký bảo vệ cả payload pin. Giao dịch thường giữ nguyên công thức. | [HV] [BC] |
| S-02 | `cooperationService.js` | Thêm `electWeightedPrimaryIndex` (chưa dùng ở runtime) và `setStrikeCountProvider`; `_computeReliabilityScore` đọc số strike khi có provider. | [MỚI] |
| S-03 | `walletService.js` | Chuẩn hóa `from`/`to` từ `fromAddress`/`toAddress` khi nhận giao dịch qua gossip. | [FIX] |

### 2.5. L0 — `network/broadcast/protocols/gossip/gossipService.js`

| # | Thay đổi | Loại |
|---|---|---|
| N-01 | Message ID loại trùng = `type_senderId_` + 16 hex đầu của SHA-256(`{type, senderId, data}`), thay cho `type_senderId_timestamp`. Bản lặp với timestamp khác vẫn bị loại. | [HV] |
| N-02 | Khi forward chỉ gửi tới `GOSSIP_FANOUT` peer (mặc định 2), chọn bằng xáo trộn tất định theo message ID. | [HV] [CFG] |
| N-03 | Hàng đợi `PBFT_MESSAGE` (tối đa 200) giữ thông điệp tới khi node có public key của peer (`markPeerKeysReady`). | [MỚI] [API] |

### 2.6. L5 và composition root

| # | File | Thay đổi | Loại |
|---|---|---|---|
| R-01 | `node/pbftNode.js` | Composition root tạo `CooperationService` và tiêm vào L2 (thêm cạnh `node → service/cooperationService`). Gắn `setSigningKey`, `setPeerPublicKeys`, `peerChainValidator`, `onSyncedBlock`, `onNeedSync`. | [HV] [API] |
| R-02 | `node/pbftNode.js` | `_finalizeCommittedBlock` là call site **duy nhất** của `finalizeBlock`, dùng chung cho khối commit qua PBFT và khối nhận qua sync. `finalizeBlock` chạy trước `addBlock`. Giao dịch đã commit bị xóa khỏi mempool bằng `removeMinedTransactions` (hiện gọi hàm không tồn tại `removeTransactions`). `committedAt` ghi ở cấp khối, không ghi vào giao dịch. | [FIX] [HV] |
| R-03 | `node/pbftNode.js` | Chọn giao dịch theo FIFO, bỏ giao dịch đã commit. Gặp người gửi chưa có khóa thì lấy lại public key (tối đa 1 lần / 2 s). Trao đổi khóa có retry. | [HV] |
| R-04 | `node/pbftNode.js` | Entrypoint CLI `main()` dùng `yargs` (`--id`, `--peers`, `--byzantine`, `--view-timeout`…), chế độ Byzantine, khởi auto-proposal + heartbeat + watchdog. | [MỚI] (xem mục 5) |
| R-05 | `node/blockchainNode.js` | Thêm `POST /transactions`, `GET /transactions`; gắn `setCommittedTxChecker`; đồng bộ qua `validatePeerChain` + `syncFromPeer`; truyền `gossipService` cho router `/wallet`. | [API] [HV] |
| R-06 | `routes/health.js` | `/metrics` tính độ trễ theo `block.committedAt`; `GET /database/info` trả thêm `lastBlock {index, hash, appHash}`; thêm `GET /database/appHash/:index`. | [API] [MỚI] |
| R-07 | `routes/pbft.js` | `/propose` có `await`; đổi định dạng response `GET /pbft/status`; `/cs-certificate` dùng `exportCSCertificate`; `/consensus-mode` phản ánh cờ `WEIGHTED_QUORUM_ENABLED`. | [API] [FIX] [BC] |
| R-08 | `routes/wallet.js` | Khởi tạo `WalletService` đúng thứ tự tham số `(nodeId, mempool, blockchain)`; `/wallet/transaction` và `/wallet/send-anonymous` thêm vào mempool và broadcast. | [FIX] [API] |

### 2.7. Dùng chung

| # | File | Thay đổi | Loại |
|---|---|---|---|
| M-01 | `utils/blockHash.js` | `computeBlockHash` thêm 2 trường `lastAppHash`, `evidence` (từ 8 lên 10 trường). | [HV] [BC] |
| M-02 | `config/global.js` | `PBFT.*_MS` đọc env `PBFT_*` có kiểm tra; thêm `HEARTBEAT_INTERVAL_MS` (5000), `WATCHDOG_TIMEOUT_MS` (15000), `WATCHDOG_CHECK_INTERVAL_MS` (1000, sàn 500); `POC_BFT.WEIGHTED_QUORUM_ENABLED = false`, `JAIL_BLOCKS = 100`; `KNOWN_VALIDATORS = {'1','2','3','4'}` (hiện là `{}`). | [CFG] [BC] |

### 2.8. Sửa lỗi bổ sung trong v3.0 (từ mục 6)

| # | Sửa cho | File | Thay đổi | Loại |
|---|---|---|---|---|
| F-01 | P-02, P-04 | `consensus/pbftService.js` | `_getNodeIndex(nodeId)` = vị trí của `String(nodeId)` trong danh sách `KNOWN_VALIDATORS` **đã sắp theo số** (cùng cách sắp với `electWeightedPrimaryIndex`); không có trong danh sách thì trả `-1`. Bỏ toàn bộ nhánh suy index từ chuỗi (`parseInt − 1`, regex `(\d+)$`). `_computePrimary` giữ `view % n`. | [HV] [BC] |
| F-02 | P-03, P-04 | `consensus/pbftService.js` | Constructor kiểm tra: `KNOWN_VALIDATORS` không rỗng, số phần tử = `totalNodes`, `nodeId` thuộc danh sách. Sai thì ném lỗi rõ ràng (ví dụ `nodeId "node-0" is not in KNOWN_VALIDATORS [1,2,3,4]`). `StationNode` kế thừa `PBFTNode` nên cũng phải dùng nodeId trong danh sách. | [HV] [BC] |
| F-03 | P-01 | `consensus/pbftService.js` | `getStatus().currentPrimaryNode` trả **nodeId thật** của primary (phần tử thứ `primaryIdx` của danh sách validator đã sắp), thay cho chuỗi `node-${primaryIdx}`. Giữ `primaryIndex` (0-based). | [FIX] [API] |
| F-04 | P-05 | script thực nghiệm `run-fault-tolerance-experiment.ps1` (khi chuyển ra ngoài) | Lấy view hiện tại từ `GET /pbft/status` và đọc `response.status.view`, thay cho `pbft.view` từ `/metrics`. | [FIX] |
| F-05 | — | `test/` | Thêm test cho F-01…F-03: ánh xạ nodeId → index, nodeId ngoài danh sách bị từ chối lúc khởi tạo, `currentPrimaryNode` đúng nodeId. 75 test hiện có giữ nguyên (đều dùng nodeId `"1"`…`"4"`, `totalNodes: 4`, nên không bị ảnh hưởng). | [MỚI] |

### 2.9. Unit test mới

8 file, 82 test, viết bằng `node:test`, đặt trong `test/unit/`: `blockchain.sync`, `cooperationService.electPrimary`, `pbftService.apphash`, `pbftService.evidence`, `pbftService.followup`, `pbftService.lock`, `pbftService.security` (giữ nguyên nội dung và framework, quyết định 2026-10-18) và `pbftService.nodeIndex` (mới, F-05). `npm test` = `node --test test/unit/`.

---

## 3. Thay đổi không tương thích ngược

### 3.1. `GET /pbft/status` đổi định dạng response (R-07)

Trước:
```json
{ "success": true, "pbft": { "view": 0, "sequence": 5, "isPrimary": true, ... } }
```
Sau:
```json
{ "success": true, "status": { "view": 0, "sequence": 5, "isPrimary": true, ... }, "nodeId": "1" }
```
Client đang đọc `response.pbft.view` sẽ nhận `undefined` và phải đổi sang `response.status.view`. Các trường bên trong (`getStatus()`) giữ nguyên, chỉ lớp bọc ngoài đổi tên, và có thêm `nodeId`. Ngoài ra, khi chưa có PBFT service, route trả lỗi 500 thay vì ném exception. Hiện trong repo không có script nào gọi endpoint này. Chỉ `docs/project-docs/api_reference.md` mô tả định dạng cũ, cần cập nhật theo.

### 3.2. Quy ước nodeId → index (C-04, C-01, M-02, F-01, F-02)

`_getNodeIndex` quyết định node nào là primary (`index == view % n`). Sau v3.0, index là **vị trí của nodeId trong `KNOWN_VALIDATORS` đã sắp theo số** (F-01). Với cấu hình mặc định `{'1','2','3','4'}`:

| nodeId | Hiện tại | Sau v3.0 |
|---|---|---|
| `"1"` … `"4"` | 1 … 4 | **0 … 3** |
| số `1` … `4` | 1 … 4 | **0 … 3** (giống chuỗi) |
| `"node-0"` … `"node-3"` | 0 … 3 | **không hợp lệ** (`-1`; node không khởi động được, F-02) |
| `"0"`, `"node-3000"`, tên bất kỳ khác | 0, 3000… | **không hợp lệ** (`-1`) |

Hệ quả:
- Hiện tại, với nodeId `"1"`…`"4"`, node `"4"` có index 4, không bao giờ bằng `view % 4`, nên không bao giờ làm primary, và view 0 không có primary. Sau v3.0 thì `"1"` là primary của view 0, `"2"` của view 1… Đây là sửa lỗi, nhưng đổi kết quả với cùng cấu hình.
- Node validator (gồm cả `StationNode`) **phải** đặt nodeId thuộc `KNOWN_VALIDATORS`, và số phần tử của danh sách phải bằng `totalNodes`; nếu không, node dừng ngay lúc khởi tạo với thông báo lỗi (F-02). Muốn dùng tên khác thì sửa `KNOWN_VALIDATORS`. Thứ tự luân phiên primary đi theo thứ tự đã sắp của danh sách.
- `GET /pbft/status` trả `currentPrimaryNode` là nodeId thật (ví dụ `"1"`), không còn `"node-0"` (F-03).

### 3.3. Các thay đổi khác cần lưu ý

| Thay đổi | Ảnh hưởng |
|---|---|
| Định dạng hash khối (M-01, C-09, K-01) | Chuỗi đã lưu trong `data/` không qua được kiểm tra khi đồng bộ. Phải xóa dữ liệu khi nâng cấp. |
| Chữ ký bắt buộc (C-01) | Node chưa trao đổi được public key sẽ không xử lý được thông điệp đồng thuận (trước đây bỏ qua verify). |
| `hashTransaction` của giao dịch pin (S-01) | Hash, và do đó chữ ký, của giao dịch pin đổi so với bản cũ. |
| `tx.timestamp` bắt buộc với giao dịch pin (E-02) | Giao dịch pin thiếu `timestamp` bị hợp đồng từ chối. |
| Quorum mặc định 2f+1 (C-07) | Kết quả đồng thuận không còn phụ thuộc trọng số CS, trừ khi bật cờ. |

---

## 4. Ảnh hưởng ngoài `src/`

| Khu vực | Việc cần làm |
|---|---|
| `test/rq2/src/` | Chép lại y hệt `src/` sau khi đổi. |
| `test/rq2/analyzer.js` | Chạy lại. Kỳ vọng: 46 module, **39 cạnh liên tầng** (thêm `node/pbftNode → service/cooperationService`), C1–C3 = 0 vi phạm. |
| `test/rq1/mutation_runner_real.js` | Mutant chèn vào `pbftService.js`, `blockchain.js`, `executionEngine.js` theo chuỗi neo trong code. Sau khi viết lại, phải kiểm từng neo. |
| `test/rq2/c4_scenario_runner.js` | Giao dịch pin phải có `timestamp` (E-02). Chạy lại. |
| `test/rq3/rq3_overhead.js` | Chạy lại để kiểm còn hoạt động. |
| `package.json` gốc | Thêm `yargs` nếu giữ R-04. Thêm script chạy unit test mới. |
| `app.js`, `wallet-cli.js` | Chạy thử sau R-05 và M-02. |
| `data/` | Xóa dữ liệu chuỗi cũ (mục 3.3). |
| `docs/project-docs/` | Cập nhật `architecture.md`, `api_reference.md` (gồm mục 3.1 và `currentPrimaryNode` của F-03), `data-flow-diagrams.md`, `smart-contract.md`, `technicalPointImportant.md`. |

---

## 5. Quyết định

| # | Câu hỏi | Trạng thái |
|---|---|---|
| D-1 | Unit test: giữ `node:test` hay viết lại sang Jest? | ✅ Giữ nguyên `node:test` (2026-10-18) |
| D-2 | Mã phục vụ thực nghiệm (entrypoint CLI `yargs` và chế độ Byzantine ở R-04, tiêm lỗi appHash ở E-03): giữ trong `src/` hay tách ra script riêng? | ✅ Giữ nguyên trong `src/` (2026-10-18) |
| D-3 | Sửa các vấn đề ở mục 6 trong v3.0 hay để bản sau? | ✅ Sửa P-01…P-05 ngay trong v3.0 (2026-10-18), xem F-01…F-05 ở mục 2.8 |

---

## 6. Vấn đề phát hiện trong mã v3.0 (✅ đã sửa: F-01…F-05)

Kiểm tra quanh hai điểm không tương thích ở mục 3.1 và 3.2 (2026-10-18), bằng đọc code và chạy thử `_getNodeIndex`, `getStatus()`.

| # | Vấn đề | Hệ quả | Mức độ | Đề xuất |
|---|---|---|---|---|
| P-01 | `getStatus().currentPrimaryNode` tạo chuỗi `node-${primaryIdx}`. Với nodeId `"1"`…`"4"`, view 0 trả `"node-0"`, trong khi primary thật là node `"1"`. | `GET /pbft/status` báo sai tên primary (lệch 1 so với nodeId). Ai đọc trường này để biết node nào cần kill/kiểm tra sẽ chọn nhầm. | Trung bình | Trả nodeId thật: `KNOWN_VALIDATORS` sắp theo số, lấy phần tử `primaryIdx`. |
| P-02 | `_getNodeIndex` không nhất quán: số `1` → 1 nhưng chuỗi `"1"` → 0; `"node-1"` → 1 nhưng `"1"` → 0. | Hiện mọi nơi gọi đều truyền chuỗi số nên chưa lỗi, nhưng chỉ cần một caller truyền number hoặc dùng tên `node-X` là index lệch 1, đồng nghĩa sai primary. | Trung bình (lỗi tiềm ẩn) | Một quy tắc duy nhất: index = vị trí của nodeId trong `KNOWN_VALIDATORS` đã sắp; nodeId không có trong danh sách thì trả `-1`. |
| P-03 | NodeId lạ (`"abc"`, `"0"`, `"node-0"`) đều rơi về index 0, trùng với validator `"1"`. Khởi động không kiểm tra nodeId có thuộc `KNOWN_VALIDATORS`. | Node cấu hình sai tên vẫn tự coi mình là primary ở view 0 và đề xuất khối. Các node khác từ chối vì không phải validator, nên an toàn không bị phá, nhưng log nhiễu và khó phát hiện cấu hình sai. | Thấp | Kiểm tra nodeId ∈ `KNOWN_VALIDATORS` lúc khởi động `PBFTNode`; không thuộc thì dừng với thông báo rõ. Cùng hướng sửa với P-02. |
| P-04 | Index được suy ra từ chính chuỗi nodeId (`"k"` → k−1), không từ `KNOWN_VALIDATORS`. Nếu đổi danh sách thành ví dụ `{'2','3','4','5'}` với n = 4 thì không node nào có index 0 (view 0 không có primary), còn `"5"` có index 4, không bao giờ làm primary. | Đổi danh sách validator làm hỏng luân phiên primary mà không báo lỗi. | Trung bình | Như P-02. |
| P-05 | Script thực nghiệm `run-fault-tolerance-experiment.ps1` (sẽ chuyển ra ngoài) đọc `$mLive.pbft.view` từ response của `GET /metrics`. `/metrics` không có trường `pbft`, cả trước lẫn sau v3.0. Route `/metrics` cũ có trường này bị route khác đăng ký trước che mất nên không bao giờ chạy, và đã bị xóa trong v3.0. | Nhánh phát hiện VIEW-CHANGE trong script không bao giờ kích hoạt. | Thấp (script, không phải `src/`) | Khi chuyển script: gọi `GET /pbft/status` và đọc `response.status.view` (định dạng mới, mục 3.1). |

Ngoài các mục trên, không thấy lỗi nào khác liên quan hai điểm này: mọi nơi trong mã mới so sánh primary (`isPrimary`, kiểm tra người gửi PRE-PREPARE, HEARTBEAT, evidence, prepared certificate, jail) đều đi qua cùng `_getNodeIndex` + `_computePrimary`, nên nhất quán với nhau khi nodeId là `"1"`…`"n"`. Trong repo không có mã nào đọc response `GET /pbft/status` theo định dạng cũ.
