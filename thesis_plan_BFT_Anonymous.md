# KẾ HOẠCH TRIỂN KHAI LUẬN VĂN THẠC SĨ

> **Đề tài:** "Anonymous Transactions in VANET Blockchains with BFT Consensus"  
> **Ngày cập nhật:** 22/02/2026  
> **Phiên bản:** Foundation v1.1.0 → Thesis v2.0  
> **Ngôn ngữ:** Node.js (CommonJS)

---

## GIAI ĐOẠN 1: Triển khai BFT Consensus

### 1.1 Lý thuyết nền tảng: PoW vs PBFT

Để hiểu tại sao phải chuyển từ PoW sang PBFT, cần nắm rõ bản chất khác biệt của hai giao thức. Đây không chỉ là thay thế một module — đây là thay đổi toàn bộ triết lý đạt đồng thuận.

| Tiêu chí | Proof-of-Work (PoW) | PBFT (BFT Consensus) |
|---|---|---|
| **Cơ chế đạt đồng thuận** | Competition: node đua nhau giải puzzle hash | Voting: đa số (2f+1) node phải đồng ý |
| **Block finality** | Probabilistic – cần đợi nhiều block (~6 block Bitcoin) | Deterministic – block commit ngay lập tức, không rollback |
| **Leader (ai đề xuất block)** | Bất kỳ ai giải được puzzle trước | Primary (proposer) chọn round-robin |
| **Fault tolerance** | Chịu 51% attack (nếu >51% hashrate trung thực) | Chịu f node Byzantine nếu n ≥ 3f+1 |
| **Số node tối thiểu** | Không giới hạn (decentralized) | Ít nhất 4 node (để chịu 1 faulty node: 3×1+1=4) |
| **Scalability** | Tốt cho mạng lớn, nhiều node | Phù hợp mạng nhỏ (VANET ≤ 20 node), O(n²) messages |
| **Energy** | Tiêu tốn điện (computational waste) | Hiệu quả năng lượng |
| **Phù hợp VANET?** | ❌ Latency cao, finality chậm | ✅ Latency thấp (~ms), phù hợp real-time vehicle comm. |

---

### 1.2 Cơ chế hoạt động PBFT — 3 pha cốt lõi

PBFT hoạt động theo từng **round (view)**. Mỗi round có 1 **Primary node** đề xuất block, các **Backup node** vote. Cơ chế gồm 3 pha:

#### Pha 1 — PRE-PREPARE (Primary → tất cả Backup)

Primary nhận transaction từ mempool, tạo block đề xuất, gán sequence number, rồi broadcast PRE-PREPARE message đến tất cả node khác. Đây là bước "đặt vấn đề".

```
PRE-PREPARE = {
  type: "PRE-PREPARE",
  view_number: v,
  sequence_number: n,
  block_hash: digest,
  block_data: block,
  primary_signature: sig
}
```

#### Pha 2 — PREPARE (Backup → tất cả node)

Mỗi Backup nhận PRE-PREPARE, kiểm tra tính hợp lệ (chữ ký, view number, sequence), rồi broadcast PREPARE message của mình đến tất cả. Một node vào trạng thái **"prepared"** khi nhận được **2f+1 PREPARE messages** đều khớp hash.

```
PREPARE = {
  type: "PREPARE",
  view_number: v,
  sequence_number: n,
  block_hash: digest,
  node_id: id,
  signature: sig
}
```

#### Pha 3 — COMMIT (tất cả node → tất cả node)

Khi node đã "prepared", nó broadcast COMMIT message. Khi nhận đủ **2f+1 COMMIT messages** hợp lệ, node commit block vào chain — đây là **finality**, không bao giờ rollback.

```
COMMIT = {
  type: "COMMIT",
  view_number: v,
  sequence_number: n,
  block_hash: digest,
  node_id: id,
  signature: sig
}
```

```
Luồng tổng quát (n=4, f=1):

Client → [TX] → Primary
Primary → PRE-PREPARE → [Backup1, Backup2, Backup3]
Backup1 → PREPARE → [Primary, Backup2, Backup3]
Backup2 → PREPARE → [Primary, Backup1, Backup3]
Backup3 → PREPARE → [Primary, Backup1, Backup2]
... (mỗi node nhận 2f+1=3 PREPARE → trạng thái PREPARED)
Backup1 → COMMIT → [Primary, Backup2, Backup3]
... (mỗi node nhận 2f+1=3 COMMIT → COMMIT block vào chain)
```

> 📚 **Tài liệu gốc:** Castro & Liskov (1999), *"Practical Byzantine Fault Tolerance"*, OSDI — cite bắt buộc trong luận văn.

---

### 1.3 View Change — Xử lý Primary bị lỗi

Đây là subprotocol quan trọng thứ hai. Khi Backup **không nhận được PRE-PREPARE trong timeout**, nó gửi VIEW-CHANGE message để bầu Primary mới. Nếu **2f+1 node** đồng ý view change, Primary mới được bầu theo công thức:

```
primary_id = (current_view + 1) mod n
```

Trong scope luận văn: implement timeout cơ bản và view change đơn giản là đủ. Không cần implement đầy đủ checkpoint subprotocol.

---

### 1.4 Cấu trúc dữ liệu cần thay đổi

| Thành phần | PoW (Hiện tại) | PBFT (Cần làm) |
|---|---|---|
| **Block header** | `nonce`, `difficulty`, hash puzzle | `view`, `sequence`, `proposer_id`, `commitProofs[]` |
| **Consensus logic** | `mineBlock()` — solve hash | `pbft.propose()`, `onPrePrepare()`, `onPrepare()`, `onCommit()` |
| **Node state** | `isMining: bool` | `view`, `isPrimary`, `messageLog`, `preparedSet`, `commitSet` |
| **Network messages** | gossip broadcast block | typed PBFT messages với digital signature mỗi message |
| **Block validation** | check hash prefix (difficulty) | check 2f+1 commit signatures trong block header |

**Những gì GIỮ NGUYÊN từ PoW:**
- Block structure (chỉ thêm fields, không xóa cấu trúc cơ bản)
- SHA-256 hashing (dùng để hash block content)
- CryptoService — ECDSA secp256k1 (dùng để ký PBFT messages)
- Merkle Tree
- Mempool (SortedMempool)
- Light Node API
- Gossip transport layer (chỉ thêm PBFT message types)

---

### 1.5 Task Breakdown — Các việc cần làm

| # | Task | Ưu tiên | Ghi chú |
|---|---|---|---|
| 1 | Xóa `mineBlock()` và `nonce` khỏi Block class. Thêm PBFT fields vào block header: `view`, `sequence`, `proposer`, `commitProofs[]` | 🔴 Cốt lõi | Giữ nguyên hash function SHA-256 |
| 2 | Tạo `PBFTService` class: quản lý message log, trạng thái prepared/committed, đếm votes | 🔴 Cốt lõi | `src/consensus/pbftService.js` |
| 3 | Implement 3 pha: `propose()`, `onPrePrepare()`, `onPrepare()`, `onCommit()`. Mỗi message phải có ECDSA signature | 🔴 Cốt lõi | Tận dụng CryptoService có sẵn |
| 4 | View Change: timeout detection + VIEW-CHANGE message + new primary election | 🟡 Quan trọng | Cần cho fault tolerance demo |
| 5 | Tích hợp `PBFTService` vào `BlockchainNode` (hoặc tạo `pbftNode.js`) | 🔴 Cốt lõi | Thay thế vai trò của `miningNode.js` |
| 6 | Cập nhật routes `/gossip` để forward PBFT messages giữa nodes | 🔴 Cốt lõi | Thêm `/pbft/propose`, `/pbft/prepare`, `/pbft/commit` |
| 7 | Cập nhật block validation: thay check difficulty bằng check 2f+1 signatures | 🔴 Cốt lõi | Trong `validateSingleBlock()` |
| 8 | Viết unit tests cho PBFTService: test 3 pha, test fault (1 node fail), test view change | 🟡 Quan trọng | Cần ≥ 4 nodes trong test environment |
| 9 | Cập nhật GossipService: phân loại và route đúng PBFT message types | 🟡 Quan trọng | |

---

## GIAI ĐOẠN 2: Anonymous Transactions

> **Lưu ý quan trọng:** Giai đoạn này **độc lập hoàn toàn** với Giai đoạn 1. Có thể phát triển song song.

---

### 2.1 Tình trạng hiện tại trong project

Project hiện tại **CHƯA có bất kỳ tính năng anonymous nào**. Giao dịch lưu sender và receiver address dạng plaintext `SHA-256(publicKey)` — hoàn toàn traceable.

**Những thứ CÓ THỂ tái sử dụng:**
- `CryptoService` với secp256k1 ECDSA — có thể extend để thực hiện ECDH
- `WalletService` với key management — mở rộng để hỗ trợ scan key và view key
- Transaction structure — thêm fields cho stealth address (`ephemeralPubKey`, `isAnonymous`)

---

### 2.2 Lý thuyết: Các kỹ thuật Anonymous Transaction

| Kỹ thuật | Mục đích | Độ phức tạp | Ví dụ blockchain |
|---|---|---|---|
| **Stealth Address (ECDH)** | Ẩn địa chỉ receiver — mỗi TX dùng địa chỉ one-time khác nhau | ⭐⭐ Vừa phải — **khả thi nhất** | Monero, BitcoinPrivacy |
| Ring Signatures | Ẩn danh người ký — không biết ai trong nhóm đã ký TX | ⭐⭐⭐ Phức tạp | Monero (RingCT) |
| Zero-Knowledge Proof (zk-SNARK) | Chứng minh TX hợp lệ mà không lộ bất kỳ thông tin gì | ⭐⭐⭐⭐⭐ Rất phức tạp | Zcash |

> ✅ **Khuyến nghị:** Triển khai **Stealth Address**. Đây là kỹ thuật được mô tả rõ trong tài liệu (Bashir, 2023), khả thi trong timeline, và đủ đóng góp học thuật cho luận văn thạc sĩ.

---

### 2.3 Stealth Address — Lý thuyết chi tiết

Stealth Address giải quyết vấn đề **unlinkability của receiver**. Trong blockchain thông thường, nếu Alice luôn nhận tiền vào một địa chỉ cố định, observer có thể track toàn bộ thu nhập của Alice.

#### Cơ chế ECDH-based Stealth Address (từng bước):

**Bước 1 — Alice publish Stealth Address:**
```
Alice có:  scan_private = s,   scan_public  = S = s × G
           spend_private = p,  spend_public = P = p × G
Publish:   stealth_address = (S, P)
```

**Bước 2 — Bob gửi TX cho Alice (không cần biết địa chỉ thật):**
```
Bob tạo:   random r
           shared_secret = r × S  (= r × s × G, chỉ Bob và Alice tính được)
           one_time_address (OTA) = Hash(shared_secret) × G + P
           ephemeral_pubkey = R = r × G  (publish công khai)
TX chứa:   { destination: OTA, amount, ephemeralPubKey: R }
```

**Bước 3 — Alice scan blockchain để tìm TX của mình:**
```
Với mỗi TX có ephemeralPubKey R:
  shared_secret' = s × R  (= s × r × G = shared_secret ✓)
  candidate_OTA  = Hash(shared_secret') × G + P
  Nếu candidate_OTA === TX.destination → TX này là của Alice!
```

**Bước 4 — Alice spend TX:**
```
one_time_private = Hash(shared_secret) + p  (mod n)
Alice ký TX spend bằng one_time_private
```

**Tính chất bảo mật đảm bảo:**
- Observer thấy hàng triệu OTA khác nhau — không link được về Alice
- Chỉ Alice (biết `s`) mới tính được `shared_secret` và nhận diện TX
- Bob không biết địa chỉ thật của Alice — chỉ biết Stealth Address `(S, P)`
- Đây chính là **unlinkability** theo định nghĩa trong Bashir (2023)

> 📚 **Tài liệu:** Bashir (2023), *"Mastering Blockchain"*, Chapter 18 — Blockchain Privacy. Monero whitepaper (van Saberhagen, 2013) mô tả cơ chế đầy đủ.

---

### 2.4 Task Breakdown — Anonymous Transactions

| # | Task | Ưu tiên | Ghi chú |
|---|---|---|---|
| 1 | Mở rộng `WalletService`: tạo Stealth Wallet với 2 key pairs (scan key + spend key). Lưu trong JSON riêng | 🔴 Cốt lõi | Tận dụng ECDSA infrastructure có sẵn |
| 2 | Tạo `StealthService`: `generateOTA(scanPubKey, spendPubKey)` → `{oneTimeAddress, ephemeralPubKey}` | 🔴 Cốt lõi | `src/service/stealthService.js` |
| 3 | Implement `scanTransactions(blockchain, scanPrivKey, spendPubKey)` → danh sách TX thuộc về wallet | 🔴 Cốt lõi | Receiver scan toàn bộ blockchain |
| 4 | Cập nhật Transaction structure: thêm field `ephemeralPubKey` (optional) và `isAnonymous: bool` | 🔴 Cốt lõi | Backward compatible với TX thường |
| 5 | Cập nhật `calculateBalance()`: include cả stealth TX (qua scan) | 🔴 Cốt lõi | |
| 6 | Thêm route `POST /wallet/send-anonymous`: nhận stealth address `(S, P)`, tạo OTA, broadcast TX | 🔴 Cốt lõi | |
| 7 | Cập nhật `GET /wallet/balance`: thêm option scan stealth transactions | 🟡 Quan trọng | |
| 8 | Unit tests: test `generateOTA`, test scan (positive/negative), test spend OTA | 🟡 Quan trọng | |

> 💡 **Thư viện JS:** `noble-secp256k1` hỗ trợ EC point multiplication (`privKey × pubKey`) cần cho ECDH. Kiểm tra xem CryptoService hiện tại có expose point operations không — nếu có thể tận dụng luôn.

---

## PHƯƠNG PHÁP ĐÁNH GIÁ: Empirical Evaluation

> Phần này **độc lập với 2 giai đoạn trên**, nhưng cần cả 2 tính năng đã implement để đo đủ metrics.

---

### 3.1 Tổng quan phương pháp

**Empirical evaluation** là đo đạc trực tiếp hiệu suất thông qua các thí nghiệm được kiểm soát. Đây là cách tiếp cận của các nghiên cứu lớn nhất: BLOCKBENCH (Dinh et al., 2017) và Hyperledger Caliper.

Theo Dabbagh et al. (2021), framework đánh giá permissioned blockchain chuẩn gồm các metrics: **Execution Time, Latency, Throughput, Scalability, và Fault Tolerance** — đây chính là framework bạn sẽ áp dụng và cite trực tiếp.

---

### 3.2 Các Metrics cần đo — Định nghĩa chính xác

| Metric | Định nghĩa | Cách đo trong project |
|---|---|---|
| **Throughput (TPS)** | Số giao dịch được xác nhận thành công / giây | `tx_confirmed / (end_time - start_time)` |
| **Latency** | Thời gian từ lúc TX submit đến khi commit vào block | `timestamp(commit) - timestamp(submit)` |
| **Execution Time** | Thời gian hệ thống xử lý hoàn chỉnh một TX (bao gồm consensus) | Đo từ khi PBFT propose đến khi block committed |
| **Scalability** | Throughput/Latency thay đổi khi tăng số node | Chạy với 4, 7, 10 nodes → so sánh TPS |
| **Fault Tolerance** | Hệ thống có tiếp tục khi f node lỗi không | Kill 1 node → hệ thống 3f+1 vẫn chạy? |
| **Stealth TX Overhead** | Chi phí thêm khi dùng anonymous TX so với TX thường | `Latency(stealth) - Latency(normal)` và `size(stealth TX) - size(normal TX)` |

---

### 3.3 Thiết kế thí nghiệm — 4 kịch bản cụ thể

#### Kịch bản 1: Throughput vs. Transaction Load

**Mục tiêu:** Đo TPS của hệ thống PBFT khi tăng số lượng TX.

- Setup: 4 nodes (1 Primary + 3 Backup), chạy trên localhost
- Biến độc lập: số TX gửi = 10, 50, 100, 200, 500
- Đo: TPS, tỉ lệ TX thành công, latency trung bình
- Lặp lại: mỗi điểm đo 3 lần, lấy trung bình
- Tool: benchmark script Node.js gửi TX qua `POST /wallet/send`

#### Kịch bản 2: Scalability — Tăng số node

**Mục tiêu:** Đo TPS thay đổi thế nào khi thêm node vào mạng PBFT.

- Setup: 4 nodes → 7 nodes → 10 nodes
- Transaction load cố định: 100 TX mỗi lần
- Đo: TPS, latency, số PBFT message phát sinh
- Kết quả kỳ vọng: TPS giảm khi n tăng vì message complexity O(n²)

#### Kịch bản 3: Fault Tolerance

**Mục tiêu:** Chứng minh hệ thống tiếp tục hoạt động khi có node lỗi Byzantine.

- Setup: 4 nodes (f=1, n=3×1+1=4)
- Kill 1 node giữa chừng → hệ thống có commit được block tiếp theo không?
- Kill 2 nodes (vượt quá f) → hệ thống PHẢI dừng → xác nhận lý thuyết
- View Change có được trigger đúng không?

#### Kịch bản 4: Anonymous Transaction Overhead

**Mục tiêu:** Đo chi phí thực của tính năng Anonymous so với TX thường.

- 100 TX thường → đo latency trung bình
- 100 Stealth TX → đo latency trung bình
- So sánh kích thước TX (bytes) giữa 2 loại
- Đo thời gian scan blockchain (receiver scan N blocks để tìm TX)

---

### 3.4 Infrastructure Benchmark — Cách triển khai

**Cách đơn giản nhất: Tự viết benchmark script Node.js**

```javascript
// benchmark.js — ví dụ cơ bản
const autocannon = require('autocannon'); // npm install autocannon

// Hoặc tự viết:
async function benchmark(txCount) {
  const timestamps = [];
  const start = Date.now();

  for (let i = 0; i < txCount; i++) {
    const submitTime = Date.now();
    await fetch('http://localhost:3000/wallet/send', {
      method: 'POST',
      body: JSON.stringify({ to: receiver, amount: 1 })
    });
    // Poll /blockchain cho đến khi TX xuất hiện trong block
    const commitTime = await waitForCommit(txId);
    timestamps.push({ latency: commitTime - submitTime });
  }

  const totalTime = (Date.now() - start) / 1000;
  const tps = txCount / totalTime;
  const avgLatency = timestamps.reduce((s, t) => s + t.latency, 0) / txCount;

  return { tps, avgLatency };
}
```

**Cần thêm vào hệ thống để đo được:**
- `txSubmittedAt` và `txCommittedAt` timestamp trong Transaction object
- `GET /metrics` endpoint → trả về TPS hiện tại, latency trung bình, số block, số TX
- Logger trong PBFTService: log thời gian từ propose → commit

---

### 3.5 Trình bày kết quả trong luận văn

Hội đồng sẽ đánh giá cao nếu bạn trình bày đầy đủ theo cấu trúc sau:

1. **Mô tả môi trường thực nghiệm:** CPU, RAM, OS, số node, loại mạng (localhost/LAN)
2. **Bảng số liệu thô** (raw data) và số liệu trung bình sau nhiều lần chạy
3. **Biểu đồ tối thiểu:** TPS vs. #TX (kịch bản 1), Latency vs. #Nodes (kịch bản 2)
4. **So sánh với tài liệu:** PBFT (Hyperledger Fabric) đạt ~1000 TPS trong lab — bạn sẽ thấp hơn vì localhost; giải thích rõ điều này là bình thường
5. **Overhead Anonymous TX:** % overhead so với TX thường — đây là contribution định lượng rõ ràng

> 📚 **Tài liệu cite:**
> - Dabbagh et al. (2021) — framework metrics và benchmark comparison
> - Dinh et al. (2017) — BLOCKBENCH framework  
> - Hao et al. (2018) — kết quả PBFT vs PoW benchmark

---

### 3.6 Checklist hoàn chỉnh trước khi bảo vệ

| STT | Nội dung | Giai đoạn | Status |
|---|---|---|---|
| 1 | PBFT 3-phase hoạt động với 4 nodes | Giai đoạn 1 | ⬜ Chưa làm |
| 2 | View change khi Primary fail | Giai đoạn 1 | ⬜ Chưa làm |
| 3 | Block validation dựa vào 2f+1 signatures | Giai đoạn 1 | ⬜ Chưa làm |
| 4 | Stealth Address: `generateOTA()` hoạt động đúng | Giai đoạn 2 | ⬜ Chưa làm |
| 5 | Scan blockchain tìm TX của receiver | Giai đoạn 2 | ⬜ Chưa làm |
| 6 | Benchmark script đo TPS + Latency | Evaluation | ⬜ Chưa làm |
| 7 | Kết quả 4 kịch bản thực nghiệm với biểu đồ | Evaluation | ⬜ Chưa làm |
| 8 | Unit tests cho PBFT (≥ 15 tests) | Giai đoạn 1 | ⬜ Chưa làm |
| 9 | Unit tests cho StealthService (≥ 10 tests) | Giai đoạn 2 | ⬜ Chưa làm |
| 10 | Foundation tests vẫn pass 100% (regression) | Cả 2 | ✅ Pass |

---

## Câu hỏi phản biện cần chuẩn bị

> **PBFT:** *"PBFT có độ phức tạp O(n²) messages. Trong VANET khi xe di chuyển liên tục ra/vào vùng phủ sóng giữa chừng của pha PREPARE — hệ thống PBFT xử lý thế nào? View-change protocol có đủ nhanh không?"*

> **Stealth Address:** *"Scan blockchain là O(n) với n = số block. Khi VANET có hàng nghìn TX/ngày, thời gian scan tăng tuyến tính — bạn xử lý vấn đề performance này thế nào?"*

> **Evaluation:** *"Kết quả TPS của bạn thấp hơn Hyperledger Fabric trong nghiên cứu của Hao et al. (2018). Bạn có thể giải thích tại sao và trong điều kiện nào hệ thống của bạn sẽ cho kết quả tương đương không?"*
