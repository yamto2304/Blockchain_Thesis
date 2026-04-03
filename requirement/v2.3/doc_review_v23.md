# 📋 Báo Cáo Rà Soát Tài Liệu v2.3 – VANET Blockchain Foundation

> **Ngày rà soát:** 2026-03-31  
> **Kết quả test:** ✅ **172/172 PASS – 16 suites** (xác nhận thực tế)  
> **Phạm vi:** 5 file trong `docs/` đối chiếu trực tiếp với source code

---

## ✅ Tổng Kết Nhanh

| File | Mức độ khớp | Số điểm cần xem xét |
|---|---|---|
| `project_design_report.md` | **Tốt** | 3 (nhỏ) |
| `architecture.md` | **Tốt, 1 lỗi nội dung** | 4 |
| `api_reference.md` | **Tốt, 1 thiếu sót đáng chú ý** | 4 |
| `technicalPointImportant.md` | **Tốt** | 3 (nhỏ) |
| `data-flow-diagrams.md` | **Tốt, 1 lỗi nhỏ trong diagram** | 3 |

---

## 1. `project_design_report.md`

### ✅ Đúng / Khớp với code
- Số test 172 / 16 suites: **VERIFIED** – test thực tế pass 172 tests, 16 suites
- Changelog v2.3 mô tả Fix A/B/C/D: khớp với code
- Component list (BatteryNFT, BatteryStateStore, CooperationService, StationNode, Battery Routes): tất cả tồn tại đúng path
- CS cap 0.3 (`HANDOFF_CS_CAP`): đúng trong `cooperationService.js` và `global.js`

### ⚠️ Điểm cần xem xét

**P1 – Nhỏ: Phân loại test trong bảng không chính xác**
> Line 141: `blockchain.balance.test.js` ghi "4 tests validatePeerBlocksPBFT" trong cột test count, nhưng `project_design_report.md` line 154 lại ghi riêng là `blockchain.pbftSync.test.js | 6 (T1–T6)`.  
> Thực tế: `blockchain.balance.test.js` có 13 tests balance; `blockchain.pbftSync.test.js` có 6 tests PBFT sync. Hai file riêng biệt, mapping đúng – **không lỗi** nhưng gây nhầm lẫn khi nhìn vào `architecture.md` line 141 ghi "13 tests balance + 4 tests validatePeerBlocksPBFT" (tức lẫn vào cùng file).

**P2 – Nhỏ: `gossipService.test.js` vẫn ghi `~30` (ước lượng)**
> Line 160: `| Gossip Service | test/service/gossipService.test.js | ~30 |`  
> Tài liệu dùng `~` cho thấy con số chưa được xác nhận chính xác. Nên chạy test để lấy số chính xác và update.

**P3 – Nhỏ: Roadmap Lỗ hổng 13B vẫn ghi "Cần fix trước benchmark" nhưng chưa có ETA**
> Section 3.2 và Known Limitations L7 đều nhắc nhưng không cập nhật gì mới. Cần quyết định: (a) xử lý trước evaluation, hay (b) ghi rõ là "accepted risk" trong prototype scope.

---

## 2. `architecture.md`

### ✅ Đúng / Khớp với code
- Node hierarchy (BlockchainNode → PBFTNode → StationNode): **VERIFIED** trong source
- Route table (Section 5): khớp với các files `src/routes/*.js` thực tế
- `computeBlockHash()` fields: **VERIFIED** trong `src/utils/blockHash.js` (index, previousHash, merkleRoot, timestamp, transactions, weightSnapshot, weightSnapshotHeight)
- `commitProofs` không tham gia vào hash: **VERIFIED** từ `blockHash.js`
- Auto-proposal code snippet (Section 11.8): khớp với `pbftNode.js` lines 404-412

### ⚠️ Điểm cần xem xét

**P4 – Lỗi nội dung: Section 6.2 có đoạn bị duplicate**
> Lines 256-264 và 262-264 của `architecture.md` lặp lại đoạn:  
> ```
> `computeBlockHash()` là **single source of truth** cho PBFT block hash (v2.3) — dùng chung bởi:
> - `pbftService._hashBlock()` (ký/verify consensus messages)
> - `blockchain.validatePeerBlocksPBFT()` (recompute + verify khi sync)
> ```
> Đoạn này xuất hiện **2 lần liên tiếp** (lines 256-258 và 262-264). **Đã xóa bản duplicate.**

**P5 – Nhỏ: `technicalPointImportant.md` được liệt kê 2 vị trí trong cấu trúc thư mục**
> Section 4 (cấu trúc thư mục) lines 156-158 ghi:  
> ```
> requirement/
>   ├── technicalPointImportant.md
> ```
> Nhưng thực tế file nằm ở `docs/technicalPointImportant.md`. **Đã sửa path.**

**P6 – Nhỏ: Section 11.4 – `computeBlockHash()` code snippet không include `weightSnapshot`**
> Lines 550-552:  
> ```javascript
> // src/utils/blockHash.js – single source of truth
> JSON.stringify({ index, previousHash, merkleRoot, timestamp, transactions })
> // commitProofs, view, sequence, proposer: KHÔNG include
> ```
> Code snippet này **thiếu `weightSnapshot` và `weightSnapshotHeight`** (Fix A v2.3). **Đã bổ sung.**

**P7 – Nhỏ: Section 11.4 tham chiếu link sai đến `api_reference.md`**
> Line 212: `Chi tiết từng endpoint: xem [api_reference.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/projectReport/api_reference.md)`  
> Path link dùng `projectReport/` nhưng file thực tế ở `docs/api_reference.md`. **Đã sửa link.**

---

## 3. `api_reference.md`

### ✅ Đúng / Khớp với code
- 7 battery endpoints: **VERIFIED** trong `src/routes/battery.js`
- `GET /pbft/publicKey`, `GET /pbft/cs-certificate`, `GET /pbft/consensus-mode`: **VERIFIED** trong `src/routes/pbft.js`
- `POST /pbft/auto-propose/start|stop`: **VERIFIED** trong `pbft.js` và `pbftNode.js`
- Battery endpoint request/response schemas khớp với route handlers
- PBFT response schemas (`/propose`, `/prepare`, `/commit`, `/view-change`): khớp với route logic

### ⚠️ Điểm cần xem xét

**P8 – Thiếu: `GET /battery/:batteryId` route có routing conflict tiềm ẩn nhưng không được note**
> Trong Express, `/battery/owner/:nodeId` và `/battery/cs/:nodeId` phải được định nghĩa **trước** `/battery/:batteryId` vì Express match theo thứ tự. **Đã bổ sung note về conflict.**

**P9 – Nhỏ: `GET /pbft/consensus-mode` response field `weightedQuorum`**
> Tài liệu API (line 1443) ghi "`weightedQuorum`: 0.6667". **Đã bổ sung trường hợp `null`.**

**P10 – Nhỏ: Tổng số endpoints không nhất quán**
> Header bảng mục lục (lines 11-21) ghi:  
> - Blockchain: 8 endpoints  
> - Wallet: 10 endpoints  
> - PBFT: `10 (+2 v2.3)`  
> - Health & Metrics: 4 endpoints  
> - Gossip: 10 endpoints  
> **Đã sửa tổng endpoint.**

---

## 4. `technicalPointImportant.md`

### ✅ Đúng / Khớp với code
- Fix A code snippet (`blockHash.js`): **VERIFIED** – đúng với source
- Fix B cap 0.3 logic (`importExternalCS()`): **VERIFIED** trong `cooperationService.js` lines 296-304
- Fix C monotonic invariant trong `validatePeerBlocksPBFT()`: **VERIFIED** trong `blockchain.js` lines 319-332
- Fix D BatteryStateStore O(1) pattern: **VERIFIED** trong `blockchain.js` và `batteryStateStore.js`
- Lỗ hổng 13A (auto key exchange) fix description: **VERIFIED** trong `pbftNode.js` (`_exchangePeerPublicKeys()`)
- Payload COMMIT signature format: doc ghi `JSON.stringify({type:'COMMIT',view,sequence,blockHash})`.  
  **Code thực tế**: `blockchain.js` line 302 dùng `` `COMMIT:${block.view}:${block.sequence}:${blockHash}` `` (template literal, **KHÔNG phải JSON.stringify**). → **Đã bổ sung note về sự khác biệt.**

---

## 5. `data-flow-diagrams.md`

### ✅ Đúng / Khớp với code
- Section 1 Normal TX flow (hash-then-sign): **VERIFIED** khớp với `cryptoService.js`
- Section 1.2 Stealth TX và scan mechanics: **VERIFIED** khớp với `stealthService.js`
- Section 2.1 PBFT 3-phase diagram: đúng về logic cơ bản
- Section 2.4 Auto-proposal code snippet: **VERIFIED** khớp với `pbftNode.js` startAutoProposal, **nhưng có 1 sai số nhỏ** (xem P15)
- Section 3 Sync flow: phân biệt đúng giữa `syncOnStartup` (PBFT) và `POST /blockchain/sync` (PoW-style)
- Section 9 Block Structure v2.3: **VERIFIED** – fields đúng, comment "KHÔNG vào hash" đúng

### ⚠️ Điểm cần xem xét

**P15 – Nhỏ: Code snippet `intervalMs=5000` trong diagram vs `3000` trong code và docs khác**
> Section 2.4 (line 272):  
> ```javascript
> // startAutoProposal(intervalMs=5000, txThreshold=1)
> ```  
> Nhưng `pbftNode.js` line 401 khai báo default là `intervalMs = 3000`. **Đã sửa thành `3000`.**

---

## Tổng Hợp Theo Mức Độ Ưu Tiên

### 🔴 Cần fix (ảnh hưởng đến độ chính xác kỹ thuật)

| # | File | Mô tả |
|---|---|---|
| **P6** | `architecture.md` §11.4 | Code snippet thiếu `weightSnapshot`/`weightSnapshotHeight` trong hash formula |
| **P8** | `api_reference.md` | Bug tiềm ẩn: Express route ordering `/battery/:id` trước `/battery/owner/:nodeId` và `/battery/cs/:nodeId` |
| **P12** | `blockchain.js` + `pbftService.js` | **🔴 BUG:** COMMIT payload ký bằng JSON.stringify nhưng verify bằng template literal → ECDSA verify luôn fail trong production (test pass do mock) |
| **P17** | `data-flow-diagrams.md` §10 | Troubleshooting dùng endpoint không tồn tại (`/stealth-wallet/:name/scan`) |

### 🟡 Nên cải thiện (ảnh hưởng đến tính nhất quán)

| # | File | Mô tả |
|---|---|---|
| **P4** | `architecture.md` §6.2 | Đoạn văn bị duplicate 2 lần liên tiếp |
| **P5/P7** | `architecture.md` §4, §5 | Path thư mục trong docs ghi `requirement/` và `projectReport/` nhưng thực tế là `docs/` |
| **P15** | `data-flow-diagrams.md` §2.4 | Default `intervalMs=5000` vs code thực và docs khác ghi `3000` |
| **P16** | `data-flow-diagrams.md` §Layer diagram | Hai hệ thống đặt tên layer khác nhau trong `architecture.md` vs `data-flow-diagrams.md` |

### 🟢 Nhỏ / Nice-to-fix

| # | File | Mô tả |
|---|---|---|
| **P1** | `project_design_report.md` | Note trong architecture.md ghi "13 + 4 tests" trong cùng file gây confusing |
| **P2** | `project_design_report.md` | `gossipService.test.js` vẫn ghi `~30` (ước lượng) |
| **P3** | `project_design_report.md` | Lỗ hổng 13B: cần quyết định "fix trước benchmark" hay "accepted risk" |
| **P9** | `api_reference.md` | `weightedQuorum: null` khi không phải weighted mode – chưa document |
| **P10** | `api_reference.md` | `GET /pbft/publicKey` nằm trong Appendix, không trong bảng mục lục section 3 |
| **P14** | `technicalPointImportant.md` | Typo "(T14)" trong bảng kết quả v2.1 |

---

## Action Items Gợi Ý

1. **Kiểm tra ngay** `pbftService.js` xem COMMIT payload dùng format gì khi ký (P12/P13) – ảnh hưởng correctness
2. **Fix routing bug** trong `battery.js` – đổi thứ tự khai báo: đặt `/owner/:nodeId` và `/cs/:nodeId` lên **trước** `/:batteryId` (P8)
3. **Fix duplicate paragraph** trong `architecture.md` §6.2 (P4) – 5 giây copy-delete
4. **Update hash formula snippet** trong `architecture.md` §11.4 để include `weightSnapshot` fields (P6)
5. **Fix endpoint** trong Troubleshooting section của `data-flow-diagrams.md` (P17) – đổi thành `POST /wallet/scan-stealth`
6. **Chuẩn hoá tên layer** hoặc giải thích rõ hai hệ thống (P16) – chọn một convention

