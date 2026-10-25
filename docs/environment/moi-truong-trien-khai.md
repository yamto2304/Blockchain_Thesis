# Môi trường và công nghệ triển khai

## 1. Biến môi trường của mã nguồn

### 1.1. Biến được mã nguồn (`src/`) đọc trực tiếp

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PBFT_VIEW_TIMEOUT_MS` | 5000 | Thời gian chờ trước khi đổi view. Chỉ có tác dụng khi tạo `PBFTNode` không truyền `viewTimeout`. Khi chạy bằng `src/node/pbftNode.js` (gồm cụm Docker), tham số `--view-timeout` (mặc định 5000) luôn được dùng trước, nên biến này bị bỏ qua |
| `PBFT_HEARTBEAT_INTERVAL_MS` | 5000 | Chu kỳ primary gửi heartbeat |
| `PBFT_WATCHDOG_TIMEOUT_MS` | 15000 | Không nhận được heartbeat quá ngưỡng này thì kích hoạt view change |
| `PBFT_WATCHDOG_CHECK_INTERVAL_MS` | 1000 (tối thiểu 500) | Chu kỳ watchdog kiểm tra |
| `GOSSIP_FANOUT` | 2 | Số peer được chọn khi chuyển tiếp một thông điệp gossip |
| `NODE_ID` | ngẫu nhiên | Định danh node trong gossip |
| `PORT` | 3000 | Cổng dự phòng khi chưa có `selfUrl` |
| `LOG_LEVEL` | — | Bằng `debug` thì gossip ghi log chi tiết. Mức log chung của node đặt bằng tham số `--log-level` (`error` / `warn` / `info` / `debug`, mặc định `info`); trong cụm Docker, `start-node.sh` truyền `LOG_LEVEL` vào tham số này |
| `BENCHMARK` | — | Bằng `1` thì tắt log mức info (dùng khi đo và khi chạy kiểm thử) |
| `INJECT_APPHASH_FAULT_AT_BLOCK` | rỗng | Cố ý làm sai AppHash tại block N (thí nghiệm C4) |
| `INJECT_APPHASH_FAULT_MODE` | rỗng | Bằng `continuous` thì làm sai ở mọi block có chỉ số ≥ N; nếu không thì chỉ làm sai đúng block N |

### 1.2. Biến được dùng trong cụm Docker

Các biến này được script khởi động của container chuyển thành tham số dòng lệnh hoặc đưa cho `tc netem`.

| Biến | Giá trị | Ý nghĩa |
|---|---|---|
| `NODE_ID`, `NODE_NAME`, `NODE_IP` | 1–4, node1–4, 172.20.0.11–14 | Danh tính của node (`NODE_IP` chỉ được in ra log; địa chỉ IP thật do `ipv4_address` trong compose gán) |
| `PEERS` | 3 node còn lại, cổng 4000 | Danh sách peer |
| `HTTP_PORT` | 5000 | Cổng duy nhất node lắng nghe: API REST và mọi thông điệp giữa các node (host ánh xạ ra 5001–5004) |
| `P2P_PORT` / `METRICS_PORT` | 4000 / 6000 | Chỉ được khai báo và in ra log, không có máy chủ nào lắng nghe; địa chỉ `nodeX:4000` trong `PEERS` được đổi thành `:5000` |
| `TOTAL_NODES` | 4 | Tổng số node, tức N |
| `BYZANTINE` | không đặt | Nếu đặt thì node chạy ở chế độ Byzantine |
| `WAIT_FOR_PEERS` | không đặt | Số giây chờ các peer khởi động |
| `NET_DELAY_MS` / `NET_JITTER_MS` / `NET_LOSS_PCT` | node1: 5/2/0 · node2: 10/5/1 · node3: 15/5/1 · node4: 20/10/2 | Hồ sơ mạng mặc định khi khởi động container; thí nghiệm C4 ghi đè trực tiếp bằng `tc qdisc replace` theo ma trận {5, 15, 30} ms × {1, 2, 3}% |
| `NET_INTERFACE` | eth0 | Card mạng áp netem |
| `PBFT_HEARTBEAT_INTERVAL_MS` / `PBFT_WATCHDOG_TIMEOUT_MS` / `PBFT_WATCHDOG_CHECK_INTERVAL_MS` | 5000 / 15000 / 1000 | Chu kỳ heartbeat / ngưỡng watchdog / chu kỳ kiểm tra của PBFT |
| `LOG_LEVEL` | info | Truyền vào `--log-level` của node |
| `INJECT_APPHASH_FAULT_AT_BLOCK` / `INJECT_APPHASH_FAULT_MODE` | rỗng (chỉ node1) | Tiêm lỗi AppHash cho thí nghiệm C4; script `run-c4-experiment.ps1` đặt giá trị khi chạy |
| `TZ` | UTC | Múi giờ |
| `DURATION_MINUTES` | 2 | Thời lượng mỗi lần chạy thí nghiệm |

## 2. Nội dung bổ sung cho mục "Môi trường và công nghệ triển khai"

**Môi trường phần cứng.** Toàn bộ quá trình phát triển và thực nghiệm được thực hiện trên một máy tính cá nhân có cấu hình như Bảng 4.x.

| Thành phần | Cấu hình |
|---|---|
| CPU | Intel Core i5-12600K (thế hệ 12), 10 lõi (6 P-core + 4 E-core) / 16 luồng, xung cơ bản 3,7 GHz, L2 10 MB, L3 20 MB |
| RAM | 32 GB DDR4 2666 MHz (2 × 16 GB) |
| Lưu trữ | SSD NVMe Samsung 256 GB; HDD Toshiba 1 TB |
| Hệ điều hành | Windows 11 Pro 64-bit (build 22000) |
| Ảo hoá container | Docker Desktop 27.5.1, Docker Compose v2.32.4, backend WSL 2 |
| Node.js trên máy host | v22.23.4 từ 2026-10-24 (chạy bộ kiểm thử đơn vị; cài qua winget `OpenJS.NodeJS.22`). Trước đó v20.18.0 — các lần chạy E1/E2/E4 ngày 2026-10-18 dùng bản này |
| Node.js trong container | node:22-alpine |

**Công nghệ triển khai.** Hệ thống được cài đặt bằng Node.js và chạy trong container Docker dựng từ image node:22-alpine. Tầng API và kênh truyền giữa các node dùng giao thức HTTP: Express.js làm máy chủ HTTP; node-fetch làm client HTTP cho việc lan truyền thông điệp gossip; hàm `fetch` có sẵn của Node.js được dùng cho trao đổi khóa công khai và đồng bộ chuỗi trong node PBFT. Chữ ký ECDSA trên đường cong secp256k1 và hàm băm SHA-256 dùng mô-đun crypto có sẵn của Node.js; cây Merkle dùng thư viện js-sha256; các phép toán trên điểm của đường cong cho tiện ích Stealth Address dùng thư viện tiny-secp256k1; lược đồ kiểu của dữ liệu pin được kiểm tra bằng thư viện Zod. Hệ thống không phụ thuộc vào nền tảng, framework hay thư viện mạng ngang hàng blockchain nào. Bộ kiểm thử dùng trình chạy kiểm thử có sẵn của Node.js (node:test). Để mô phỏng một mạng nhiều node, môi trường thực nghiệm sử dụng Docker triển khai 4 node độc lập, chịu được tối đa f = 1 node Byzantine theo đúng cấu hình PBFT đã trình bày ở Chương 3. Ảnh container cài thêm gói `iproute2` để dùng công cụ `tc netem`. Phụ thuộc runtime được cài bằng `npm ci --only=production`, do đó các phiên bản thư viện được cố định theo `package-lock.json`.

**Cấu hình cụm thực nghiệm.** Cụm gồm 4 container chạy cùng một ảnh, nối với nhau qua một mạng bridge riêng có dải địa chỉ 172.20.0.0/16. Mỗi node có một địa chỉ IP cố định (172.20.0.11–14) và lắng nghe trên một cổng HTTP duy nhất (5000), dùng chung cho API REST và cho mọi thông điệp giữa các node (lan truyền giao dịch, thông điệp đồng thuận PBFT, đồng bộ chuỗi). Mỗi node nhận danh tính và danh sách peer qua biến môi trường. Khi khởi động, script đầu vào chuyển các biến này thành tham số dòng lệnh cho tiến trình node. Mỗi container được cấp quyền `NET_ADMIN` để áp suy giảm mạng bằng `tc netem`. Trong thí nghiệm kiểm tra C4 dưới điều kiện mạng thực, độ trễ được quét ở ba mức {5, 15, 30} ms, kết hợp với ba mức mất gói {1%, 2%, 3%}, tạo thành 9 tổ hợp; mỗi tổ hợp lặp 5 lần, mỗi lần tiêm một lỗi digest, tổng cộng 45 lỗi được tiêm. Jitter bằng một phần ba độ trễ, theo phân phối chuẩn. Để mô phỏng tính không đồng nhất của liên kết vô tuyến trong VANET, độ trễ và jitter của từng node được nhân với một hệ số riêng (Bảng 4.y); tỉ lệ mất gói giống nhau ở cả bốn node. Các tham số thời gian của PBFT dùng giá trị mặc định của hệ thống: thời gian chờ đổi view 5 s, chu kỳ heartbeat 5 s, ngưỡng watchdog 15 s, chu kỳ kiểm tra 1 s. Ba giá trị sau có thể ghi đè qua biến môi trường mà không cần sửa mã nguồn; thời gian chờ đổi view ghi đè qua tham số dòng lệnh `--view-timeout`. Bốn container không bị giới hạn CPU/RAM riêng mà dùng chung tài nguyên của máy ảo WSL 2. Với cấu hình mặc định, máy ảo này dùng được 16 luồng và khoảng 16 GB RAM.

| Node | IP | Hệ số độ trễ | Hệ số jitter |
|---|---|---|---|
| node1 | 172.20.0.11 | 1,00 | 1,00 |
| node2 | 172.20.0.12 | 1,10 | 1,20 |
| node3 | 172.20.0.13 | 0,90 | 0,80 |
| node4 | 172.20.0.14 | 1,05 | 1,00 |
