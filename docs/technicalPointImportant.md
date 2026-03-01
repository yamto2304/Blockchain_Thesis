# Điểm Kỹ Thuật Quan Trọng – VANET Blockchain Foundation

> **Mục đích:** Ghi lại các lỗ hổng đã phát hiện trong quá trình phát triển, nguyên nhân gốc rễ, và cách khắc phục. Tài liệu này hướng đến người đọc không nhất thiết phải hiểu code.
>
> **Cập nhật lần cuối:** 2026-02-27 (v2.3 – Hash Recomputation Fix)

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

---

## CHI TIẾT TỪNG LỖ HỔNG

> Format mỗi mục: **📅 Ngày phát hiện | Ngày vá** ghi cuối mỗi section.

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

