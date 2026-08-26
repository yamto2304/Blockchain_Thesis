# Cách đo TPS trong codebase này (3 cách)

## 1. Ba cách đo TPS

| Cách đo | Làm thế nào | Chỗ trong code |
|---|---|---|
| **TPS window (tức thời)** | Gọi `GET /metrics` → đọc `tps.estimatedTps = confirmedTxCount / 10s` (số TX đóng vào block trong rolling window 10s) | `src/routes/health.js:49`, config `METRICS.TPS_WINDOW_MS = 10000` trong `src/config/global.js:43` |
| **TPS end-to-end (bền vững)** | Script bơm N giao dịch qua `POST /wallet/transaction` (đã ký, hỗ trợ cross-node) hoặc `POST /health/transaction/broadcast`, đo ΔT từ TX đầu được submit tới TX cuối được commit → `TPS = N_committed / ΔT`. Kiểm chứng bằng `GET /metrics` → `blockchain.lastBlockIndex` + `tps.confirmedTxCount`, hoặc trừ `lastBlockTimestamp` giữa 2 lần gọi | `src/routes/wallet.js:146`, `src/routes/health.js:151`, `src/routes/blockchain.js` |
| **TPS trần lý thuyết** | Hệ thống propose block định kỳ qua `POST /pbft/auto-propose/start` với `{intervalMs, txThreshold}` (mặc định 3000ms, ≥1 TX). Trần TPS ≈ (số TX/batch) ÷ intervalMs. Muốn TPS cao hơn: giảm `intervalMs`, tăng `txThreshold`, bơm nhiều TX hơn mỗi chu kỳ | `src/routes/pbft.js:166`, `src/node/pbftNode.js:768`, `PBFT.MIN_TX_TO_PROPOSE` trong `global.js` |

## 2. Ba bẫy khi đo TPS

*(đã nêu trong tài liệu benchmark chuẩn "Why blockchain performance is hard to measure" – a16z)*

1. **Submitted ≠ Committed**: phân biệt TPS "nhận vào mempool" (bơm nhanh tới đâu được) và TPS "đóng block" (mới là throughput thật). Đo cả hai.
2. **Đo dưới tải**: nếu bơm TX chậm hơn năng lực hệ thống, con số TPS đo được chỉ là tốc độ bơm. Muốn đo trần thật phải bơm bão hòa tới khi mempool bắt đầu tồn đọng.
3. **Đồng hồ**: mọi timestamp dùng `Date.now()` (độ phân giải ms). Trên 1 PC thì OK; nếu chạy nhiều máy phải đồng bộ NTP, nếu không latency sẽ sai lệch.

## 3. Bảng đầy đủ các chỉ số đo được (đều có endpoint/file thật trong code)

### Hiệu năng

| Chỉ số | Định nghĩa | Cách đo trong codebase này | Điểm cụ thể trong code |
|---|---|---|---|
| TPS / throughput | TX confirmed mỗi giây | `GET /metrics` → `tps.estimatedTps`; hoặc tự tính N TX / ΔT | `src/routes/health.js:49`; window 10s: `global.js:43` |
| TX latency | `committedAt − submittedAt` của từng TX | `GET /metrics` → `latency.avgMs` (10 block cuối); log `[LATENCY] block=... latency=...ms` bắn ra mỗi lần commit | `health.js:71-73`; `pbftNode.js:724`; `submittedAt` tạo ở `transaction.js:49`, `committedAt` set ở `pbftNode.js:716` |
| Block interval & batch size | Khoảng cách giữa 2 block + số TX/block | So sánh `lastBlockTimestamp` qua `/metrics`; chỉnh nhịp bằng `POST /pbft/auto-propose/start {intervalMs, txThreshold}` | `pbft.js:166-173`, `pbftNode.js:768` |
| Finality time | Thời gian từ submit TX → block được commit vĩnh viễn (PBFT final ngay sau quorum, không fork/orphan) | Chính là TX latency ở trên; sau COMMIT là final | `pbftService.js:10-14` (3 pha) |

### Đồng thuận & mạng

| Chỉ số | Định nghĩa | Cách đo | Điểm cụ thể |
|---|---|---|---|
| Thời lượng từng phase PBFT | PRE-PREPARE → PREPARE → COMMIT (3 pha, quorum 2f+1 = 3/4 node) | Mỗi phase đều có log (📤 `[PBFT] PRE-PREPARE`...); thêm timestamp vào log hoặc đọc log 4 node để tách thời gian phase | `src/consensus/pbftService.js:205-306`, `pbftNode.js:700` |
| View change | Số lần primary bị thay + thời gian recovery khi timeout | Đếm log `VIEW-CHANGE`; gọi `GET /pbft/status`; timeout mặc định `VIEW_TIMEOUT_MS = 5000` | `pbftService.js:69,81`, `global.js` (PBFT), `routes/pbft.js:24` |
| Propagation thật giữa node | Delay mạng liên container | `tc netem` đã cài sẵn (`cap_add NET_ADMIN` + script cấu hình); kiểm tra bằng `docker exec node1 tc qdisc show dev eth0`, đo bằng `ping` / `iperf3` giữa `172.20.0.x`; block arrival skew = chênh lệch thời điểm nhận block giữa các node | `scripts/configure-network.sh` (tc netem delay/jitter/loss), `start-node.sh:15`, `docker-compose.yml` (`NET_DELAY_MS` 5/10/15/20, `NET_LOSS_PCT` 0-2) |
| Độ tin cậy gossip | % TX broadcast thành công khi có loss, duplicate, retry | Fast lỗi sau đó bật `NET_LOSS_PCT` (1-3%); đếm log broadcast/retry | `gossipService.js:242` (retryDelay), routes `gossip.js` |

### Hệ thống, tin cậy, mở rộng

| Chỉ số | Định nghĩa | Cách đo | Điểm cụ thể |
|---|---|---|---|
| Mempool backlog & tốc độ tiêu thụ | TX chờ xử lý tăng/giảm thế nào theo thời gian → cho biết điểm nghẽn | Gọi `GET /metrics` → `mempool.pendingTxCount` định kỳ 1s, vẽ đồ thị; API riêng `GET /mempool` | `health.js:76-82`, `src/core/sortedMempool.js` (`getMempoolInfo`, pruning theo `maxAge` ở dòng 234) |
| Tài nguyên hệ thống | CPU, RAM, network I/O mỗi container | `docker stats --no-stream` (hoặc `docker stats` realtime); giới hạn bằng `--cpus`, `memory:` trong compose để mô phỏng thiết bị xe yếu | ngoài container; compose có sẵn volume log/results |
| Fault tolerance / Byzantine | Hệ còn sống không khi 1 node fail (f=1); TPS suy giảm ra sao; time recovery | Kill 1 container → đo view-change + quorum 3/4; chạy node Byzantine bằng biến môi trường `BYZANTINE=1` (`start-node.sh` truyền `--byzantine`) | `start-node.sh:20`, `pbftNode.js:498` (`ensurePeerPublicKeys`/retry), `PBFT.TOTAL_NODES=4` |
| Scalability theo số node | TPS/latency thay đổi khi N tăng (PBFT có độ phức tạp message O(n²)) | Thêm service `node5..node7` vào compose, `--total-nodes N` (mặc định 4, tối đa 100) | `global.js` PBFT section, `pbftNode.js` option `--total-nodes` |
| Storage & state consistency | Kích thước DB tăng theo block; state sau execution đồng nhất giữa các node không | `GET /health/database/info`; so sánh `appHash` trong block (tính bởi ExecutionEngine sau finalize) giữa 4 node | `health.js:122`, `src/core/blockchainStorage.js`, `block.js` (`appHash`) |

**Nền tảng lý thuyết của bộ tiêu chí này:**
- Blockbench (Dinh et al., 2017 — throughput, latency, scalability, fault-tolerance khi stress-test từng tầng riêng lẻ) — [Blockbench GitHub / paper](https://github.com/ooibc88/blockbench)
- Hyperledger Caliper (throughput + latency + CPU utilization) — IBM developer tutorial / LF blog
- Hyperledger Blockchain Performance Metrics White Paper (TPS theo network size, latency) — LF Decentralized Trust

## 4. Vì sao delay đang = 0 và cách làm cho đo được

Codebase đã có sẵn bộ công cụ chèn trễ (`tc netem` qua `scripts/configure-network.sh`, kích hoạt khi `NET_DELAY_MS > 0` trong `start-node.sh`, container có `cap_add: NET_ADMIN`), nhưng:

- Trên 1 PC, bridge Docker giữa 4 container có latency thật chỉ ~chục µs – 1ms, nên log `[LATENCY]` (đo `commitTime − block.createdAt` trên node propose) ra vài ms → hiển thị 0.
- Profile baseline trong `run-tn3.ps1` đặt `delay=0` và các profile kia mới 5–30ms — quá thấp so với VANET thực tế (comment trong `global.js` cũng gợi ý 50–200ms cho VANET thật, `VIEW_TIMEOUT_MS=10000+`).

**Cách khắc phục:**

1. Kiểm tra netem đã áp thật chưa: `docker exec node1 tc qdisc show dev eth0` → phải thấy dòng `netem delay 5.0ms ...`.
2. Nâng dải delay lên 50–200ms + jitter + loss (netem còn hỗ trợ reorder, duplicate, corruption), hoặc dùng Pumba chèn theo thời gian thực.
3. Giới hạn CPU/mem từng container (`--cpus=0.5`, `memory=256m`) để mô phỏng thiết bị xe (OBD/RSU) — lúc này CPU contention mới tạo ra latency thật.
4. Đo delay giữa node với node (không phải host↔container): `docker exec node1 ping node2`.

## 5. Thiết kế thí nghiệm gợi ý (tương thích script có sẵn)

| Test | Mục tiêu | Cách làm |
|---|---|---|
| Baseline perf | Đường cong TPS–latency | Bơm 200 TX với rate tăng dần (10 → 50 → 100 → 200 TX/s), scrape `GET /metrics` mỗi 1s |
| Network profiles | Ảnh hưởng delay/loss | Dùng đúng 4 profile của `run-tn3.ps1` (baseline / 5-2-0 / 15-5-1 / 30-10-3), mở rộng tới 100–200ms |
| Fault injection | Chịu lỗi, view-change | Kill 1 trong 4 container → đo thời gian recovery + TPS suy giảm |
| Scalability | Chi phí đồng thuận khi N tăng | 4 → 7 node, cùng tải, so TPS/latency |
| Resource capping | Ảnh hưởng của thiết bị yếu | Giới hạn CPU/mem như trên, lặp lại baseline |

Mỗi test: thu thập latency + tps + pendingTxCount vào CSV, phân tích p50/p95/p99 bằng đúng logic của `analyze-tn3.ps1` (script này đã tính mean/min/max/p50/p95/p99 từ log latency).
