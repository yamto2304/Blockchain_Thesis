# v3.1 — Các phần cần chạy trên máy có netem

Máy hiện tại (Windows + Docker Desktop/WSL2) có kernel không kèm `sch_netem`. Vì vậy `tc qdisc ... netem` báo lỗi, hoặc chạy được mà không có tác dụng. Mọi phần dưới đây phải chạy trên **máy Linux** (máy thật hoặc VM) có netem.

Nguồn yêu cầu: [`Bo-sung-thuc-nghiem.md`](../v3.1/Bo-sung-thuc-nghiem.md), mục 1.3, 6, 7, 9.2 và Phụ lục A.

---

## 1. Phần nào cần netem

| Thí nghiệm | Cần netem? | Lý do | Script hiện có |
|---|---|---|---|
| **E5** — C4 trên mạng 4 nút (mục 6) | **Có, toàn bộ** | Lưới trễ {5, 15, 30} ms × mất gói {1, 2, 3} %, jitter 2–10 ms, 5 lần lặp mỗi ô; 45 lần tiêm lỗi; chạy sạch để đo phân kỳ tự nhiên | `test/docker-cluster/scripts/run-c4-experiment.ps1` (`-DelayLevels`, `-LossLevels`, `-NaturalRepeats`, `-InjectRepeats`, `-InjectBlockStart`) |
| **E6** — chịu lỗi nút (mục 7) | **Có** | Script đặt sẵn trễ 15 ms / jitter 5 / mất gói 1 % (`run-fault-tolerance-experiment.ps1:151`). Compose cũng áp netem lúc khởi động (xem mục 2) | `test/docker-cluster/scripts/run-fault-tolerance-experiment.ps1` (`-Repeats`, `-KillAfterBlocks`, `-KillPrimaryToo`, `-WatchdogTimeoutMs`, `-HeartbeatIntervalMs`) |
| **B2** — AppHash như tính năng giao thức (mục 9.2) | Gián tiếp | Chấm trên dữ liệu chạy của E5, không cần lần chạy riêng | — |
| Preflight **PF-2** (mục 1.3) | **Có** | Đối chiếu `tc qdisc show` trên từng nút | Đã có phần đọc lại trong `run-c4-experiment.ps1:163,248` và `scripts/configure-network.sh` |
| Hồ sơ tham số mạng ở Phụ lục A, hồ sơ xe ở `run-tn3.ps1` (vehicular-ideal/realistic/stressed) | Có | Đặt `NET_DELAY_MS` / `NET_LOSS_PCT` | `test/docker-cluster/run-tn3.ps1` |

**Chạy được trên máy hiện tại, không cần netem:** E1, E2, E3, E4, E7, B1, B3. Đây là các thí nghiệm phân tích tĩnh hoặc đo trong tiến trình (`test/rq1`, `test/rq2`, `test/rq3`).

---

## 2. Lưu ý: chính cụm Docker cũng dùng netem lúc khởi động

`docker-compose.yml` đặt cứng `NET_DELAY_MS` khác nhau cho từng nút: 5, 10, 15, 20 ms (`docker-compose.yml:20,54,87,120`). Khi `NET_DELAY_MS > 0`, `start-node.sh` gọi `configure-network.sh`. Script này dùng `set -e` và thoát với lỗi nếu `tc` không áp dụng được. Hệ quả:
- Trên máy không có netem: container không khởi động được, hoặc chạy mà không có trễ.
- Tài liệu yêu cầu "cùng một giá trị cho cả bốn nút trong mỗi điều kiện" (mục 6.2-S1). Giá trị cứng theo từng nút trong compose không đáp ứng điều này. `run-c4-experiment.ps1` áp lại netem trực tiếp bằng `docker exec … tc qdisc replace`, nên ghi đè được. Với E6 thì cần kiểm tra lại.

---

## 3. Yêu cầu của máy chạy

- [ ] Linux có module `sch_netem`. Kiểm tra: `sudo modprobe sch_netem && sudo tc qdisc add dev lo root netem delay 1ms && tc qdisc show dev lo && sudo tc qdisc del dev lo root`
- [ ] Docker Engine + Docker Compose v2; container cần `cap_add: NET_ADMIN` (compose đã có)
- [ ] PowerShell 7 (`pwsh`) để chạy các script `.ps1`, hoặc chuyển chúng sang bash
- [ ] File `.sh` phải là LF (không phải CRLF)
- [ ] `test/docker-cluster/package-lock.json` phải có trong bản copy. File này bị `.gitignore` (O-06) mà `Dockerfile` dùng `npm ci`, nên clone mới sẽ không build được

---

## 4. Phải sửa trước khi mang code đi chạy

**Đã sửa (v3.1, 2026-10-18):**
- **O-03:** compose dùng `PBFT_HEARTBEAT_INTERVAL_MS` / `PBFT_WATCHDOG_TIMEOUT_MS` / `PBFT_WATCHDOG_CHECK_INTERVAL_MS`. Heartbeat/watchdog/check mặc định 5000/15000/1000 ms — giá trị thực chạy ở docker2o (paper không ghi số), nên số liệu E6 cũ (watchdog 15 s) so trực tiếp được.
- **O-04:** `INJECT_APPHASH_FAULT_MODE` đã được chuyển vào container.
- **O-02:** khóa node lưu ở `/app/data/<id>/node-key.json`. Compose **không mount** `/app/data`, nên `docker kill` rồi `docker start` cùng container thì khóa còn; `docker compose down` hoặc xóa container thì mất.
- **O-08:** nút khởi động lại tự lên view của cụm khi thấy ≥ f+1 validator ở view cao hơn. *Từ 2026-10-21 (O-18): không còn log `VIEW SYNC`; nút lấy NEW-VIEW từ peer — log `fetching NEW-VIEW from peers` rồi `entered view N with NEW-VIEW from …`.*
- **O-15:** watchdog không còn đổi view lúc khởi động.
- **O-06:** `.gitignore` đã cho phép `test/docker-cluster/package-lock.json`. Bạn cần `git add` file này trước khi clone sang máy khác.

**Thay đổi 2026-10-21 / 22 ảnh hưởng tới lần chạy netem** (chi tiết: [`cap-nhat-paper-v3.1.md`](../v3.1/cap-nhat-paper-v3.1.md)):

| Thay đổi | Cần làm / cần biết khi chạy |
|---|---|
| **Mã chưa commit** (NEW-VIEW, O-22, ghi atomic, §4.5.2) | Commit và push trước khi clone sang máy Linux; ghi `git rev-parse HEAD` vào hồ sơ lần chạy. Số liệu E6 cũ không so trực tiếp được với bản này |
| **O-18 NEW-VIEW** | Backup vào view muộn hơn 1 bước truyền tin. Nhãn log `VIEW-CHANGE COMMITTED: view a → b` giữ nguyên nên `rq6-run.ps1`, `analyze-c4-experiment.ps1` vẫn đọc được. Mỗi node phải chạy cùng phiên bản (định dạng VIEW-CHANGE đổi) |
| **NEW-VIEW mang khối** | NEW-VIEW chứa khối checkpoint và khối đang khoá (mỗi khối 1 bản). Gossip đi qua `bodyParser.json()` mặc định 100 KB. Khối lớn (tải cao) có thể làm NEW-VIEW vượt giới hạn → đổi view không xong. Sau mỗi lần chạy: `grep -i "too large\|PayloadTooLarge" logs/` |
| **O-22** `consensus-state.json` ở `/app/data/<id>/` (compose không mount) | Kịch bản kill/restart phải dùng `docker kill` + `docker start` cùng container. `docker compose down` / xoá container → node mất khoá và phiếu đã ký (theo mô hình bài báo là node lỗi) |
| **O-22 fsync mỗi phiếu** | Độ trễ commit phụ thuộc tốc độ đĩa → ghi loại đĩa (SSD/HDD, `lsblk -d -o name,rota`) vào hồ sơ máy |
| **§4.5.2 / §6.1 (T-48, T-60)** | Node tham gia đổi view khi ≥ f+1 node khác đã gửi VIEW-CHANGE (log `F_PLUS_ONE_JOIN`); timer chờ NEW-VIEW và timer tiến triển nhân đôi T, không trần (log `next wait …ms`); không còn RE-FIRE / "Pause escalation" của watchdog. **Mới (T-60):** có giao dịch chờ mà Primary không commit trong 5 s → `REQUEST_TIMEOUT` (sớm hơn watchdog 15 s) — kịch bản kill Primary khi đang có tải sẽ đổi view nhanh hơn bản cũ; VIEW-CHANGE được gửi lại mỗi T (log `re-sending VIEW-CHANGE`). Giao dịch hợp đồng không thực thi được bị mempool từ chối (`Transaction not executable`). Thời điểm đổi view trong E6 khác bản cũ |
| **Lưu trữ: SQLite (T-57, chốt 2026-10-24)** | Sổ cái ở `/app/data/<id>/chain.db` (`better-sqlite3`). Image phải build được `better-sqlite3` trên `node:22-alpine` — kiểm trước ở máy Windows (T-58); nếu cần, Dockerfile thêm `python3 make g++`. Không trộn số liệu với bản JSON. Kill/restart dùng `docker kill` + `docker start` để giữ `chain.db` và `consensus-state.json` |

**Còn phải làm:**

| # | Việc | Ảnh hưởng nếu không làm |
|---|---|---|
| PF-1…PF-4 | **Đã có** [`test/docker-cluster/scripts/preflight.ps1`](../../test/docker-cluster/scripts/preflight.ps1) (2026-10-18), mới kiểm cú pháp, **chưa chạy thử**. Lần đầu trên máy netem cần chạy thử với một lần chạy sạch rồi một lần có tiêm lỗi. Script ra exit 1 nếu có bước không đạt. Ví dụ: `./scripts/preflight.ps1 -ExpectedEnv @{ PBFT_WATCHDOG_TIMEOUT_MS = '15000' } -ExpectedLossPct 2 -ExpectInjectArmed -CheckCleanBaseline -OutFile results/preflight.json`. Chưa được gọi tự động từ `run-c4-experiment.ps1` / `run-fault-tolerance-experiment.ps1` | Không có bằng chứng cấu hình cho từng lần chạy, nên số liệu không được dùng (mục 11.2) |
| E6-S1 | Chưa có cách dừng nút đúng 3 vị trí: (a) giữa vòng, (b) giữa hai vòng, (c) mempool rỗng. Script hiện chỉ dừng theo `KillAfterBlocks` | Thiếu 2 trong 3 kịch bản của Bảng 7 |
| E5-S1 | Cả 4 nút phải cùng một giá trị trễ/mất gói | Xem mục 2 |

---

## 5. Checklist mỗi lần chạy (mục 1.3)

- [ ] **PF-1:** `docker exec pbft-nodeN env` khớp giá trị mong muốn (trễ, mất gói, watchdog, tiêm lỗi)
- [ ] **PF-2:** `docker exec pbft-nodeN tc qdisc show dev eth0` trên cả 4 nút đúng cặp trễ/mất gói của ô thí nghiệm
- [ ] **PF-3:** lần chạy có tiêm lỗi phải có dòng `[FAULT INJECTOR ARMED] targeting block #…` trong log (`src/node/pbftNode.js:291`); thấy `[FAULT INJECTOR DISARMED]` thì loại lần chạy
- [ ] **PF-4:** baseline sạch (không tiêm) đạt chuẩn trước mọi lần tiêm
- [ ] Dùng `tc qdisc replace` (idempotent), không để qdisc cũ sót lại giữa các ô

---

## 6. Mang về những gì

- Thư mục kết quả có dấu thời gian: `test/docker-cluster/results/…` và `test/docker-cluster/logs/…`
- Hồ sơ máy:
  - `uname -a`, `lscpu`, `free -g`
  - `docker version`, `docker compose version`, `tc -V`
  - `node -v` trong container
  - Loại đĩa (`lsblk -d -o name,rota`) — O-22 ghi đồng bộ mỗi phiếu
- Commit mã nguồn đã dùng (`git rev-parse HEAD`) và toàn bộ cấu hình của lần chạy (env, netem, tải)
- Đầu ra preflight PF-1…PF-4 của từng lần chạy
