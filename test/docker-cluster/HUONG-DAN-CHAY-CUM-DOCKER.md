# Hướng dẫn chạy cụm Docker (nhóm B1, B2)

Tài liệu này dùng để theo dõi tiến độ chạy các thực nghiệm trên cụm Docker. Tick `[x]` khi một bước đạt **tiêu chí thành công**.
Danh sách tổng của mọi test nằm ở [`test/CHECKLIST.md`](../CHECKLIST.md), mục B.
Nội dung lập từ việc đọc trực tiếp các script trong `test/docker-cluster/`, ngày 2026-11-03/04.

**Chạy ở đâu:** mọi lệnh chạy trong **PowerShell**, tại thư mục này:

```powershell
cd "C:\Users\Hoang Tuan\Desktop\MasterThesis\Blockchain\Foundation\test\docker-cluster"
Set-ExecutionPolicy -Scope Process Bypass   # chỉ áp dụng cho cửa sổ hiện tại, để chạy được .ps1
```

---

## 0. Bốn điều cần biết trước khi chạy

Các vấn đề phát hiện khi đọc script đã được ghi vào `docs/project-docs/technicalPointImportant.md`, mã B14–B18.

1. **Mọi bài chạy trên cụm đều cần netem**, kể cả nhóm B2.
   - Compose ghi cứng `NET_DELAY_MS` từ 5 đến 20 cho cả 4 node.
   - Khi giá trị này lớn hơn 0, `scripts/start-node.sh` luôn gọi `configure-network.sh`, và script đó chạy với `set -e`.
   - Hệ quả: nếu kernel không có netem, container thoát ngay khi vừa khởi động.
2. **Các script giấu lỗi.** Chúng gọi `docker compose up -d 2>&1 | Out-Null`, nên khi cụm không lên được thì script vẫn chạy tiếp như bình thường. Vì vậy luôn làm Bước 4 (dựng cụm thủ công) trước khi chạy bất kỳ script nào.
3. **Lần chạy ngày 2026-10-17 đã thất bại mà không báo lỗi.**
   - `results/fault-tolerance/20261017_135917/`: cả 4 file log đều rỗng, `heartbeatsSent=0`, `lastBlockBeforeKill=-1`.
   - `results/c4-extended/20261017_135803/summary.json`: rỗng.
   - Nghĩa là lúc đó cụm chưa từng chạy, và các kết quả này không dùng được.
4. **Biến môi trường và container bị giữ lại giữa các lần chạy.**
   - Các script đặt `$env:INJECT_APPHASH_FAULT_*`, `$env:NET_*`, `$env:HEARTBEAT_*` và `$env:WATCHDOG_*`, rồi để lại sau khi chạy xong.
   - Lần `docker compose up` kế tiếp trong cùng cửa sổ PowerShell sẽ nhận lại các biến này.
   - Sự cố thật ngày 2026-11-04: chạy 6a ngay sau C4 trong cùng cửa sổ. Biến `INJECT_APPHASH_FAULT_AT_BLOCK=5` còn sót, nên node1 bị tiêm lỗi và lần chạy 6a bị hỏng.
   - **Vì vậy luôn làm mục "🧹 Dọn dẹp trước mỗi lần chạy" (ngay bên dưới) trước mỗi lần chạy.**

---

## 🧹 Dọn dẹp trước mỗi lần chạy (BẮT BUỘC)

Làm mục này **trước mỗi** bước 4, 5a, 5c, 6a, 6b, 7 và 8, kể cả khi lần trước vừa chạy xong và trông có vẻ ổn.
Cách chắc chắn nhất là **mở một cửa sổ PowerShell mới** cho mỗi lần chạy, rồi vẫn làm đủ các lệnh dưới đây.

```powershell
cd "C:\Users\Hoang Tuan\Desktop\MasterThesis\Blockchain\Foundation\test\docker-cluster"
Set-ExecutionPolicy -Scope Process Bypass
[Environment]::CurrentDirectory = (Get-Location).Path        # tránh cảnh báo .env tìm nhầm trong system32

# 1. Xoá cụm cũ: container, mạng, dữ liệu chuỗi (/app/data nằm trong container) và netem
docker compose down --remove-orphans

# 2. Xoá các biến môi trường mà script để lại trong phiên PowerShell
Remove-Item env:INJECT_APPHASH_FAULT_AT_BLOCK, env:INJECT_APPHASH_FAULT_MODE, `
            env:NET_DELAY_MS, env:NET_JITTER_MS, env:NET_LOSS_PCT, `
            env:HEARTBEAT_INTERVAL_MS, env:WATCHDOG_TIMEOUT_MS, env:WATCHDOG_CHECK_INTERVAL_MS, `
            env:DURATION_MINUTES -ErrorAction SilentlyContinue
```

**Kiểm tra đã sạch:**

```powershell
Get-ChildItem env: | ? Name -match '^(INJECT_|NET_|HEARTBEAT_|WATCHDOG_|DURATION_)'
docker ps -a --filter "name=pbft-node"
```

- ✅ **Sạch:**
  - Lệnh thứ nhất **không in ra gì**.
  - Lệnh thứ hai chỉ in dòng tiêu đề (`CONTAINER ID   IMAGE ...`), không có container `pbft-node*` nào.
- ❌ **Chưa sạch:** còn biến hoặc container nào thì chạy lại 2 lệnh ở bước 1 và bước 2.

**Kiểm tra sau khi chạy (bước nào có tiêm lỗi hoặc không):** trong log node1 của lần chạy, dòng đầu tiên về bộ tiêm lỗi phải khớp với loại bài.

| Loại bài | Dòng phải có trong `node1.log` |
|---|---|
| Không tiêm lỗi: C4 tự nhiên, 6a/6b, 7, 8 | `[FAULT INJECTOR DISARMED]` |
| Có tiêm lỗi: C4 injected | `[FAULT INJECTOR ARMED] targeting block #N` |

Nếu thấy `ARMED` ở bài không tiêm lỗi, lần chạy đó bị nhiễm và **không dùng được**.

**Không cần xoá:**
- `results/` và `logs/`: đây chỉ là đầu ra. C4 và bài chịu lỗi tạo thư mục mới theo thời gian chạy (`<ts>`) cho mỗi lần.
- Ngoại lệ là TN3 (Bước 8): nó ghi đè `logs/<profile>/` và `results/<profile>/`. Muốn giữ số liệu TN3 cũ thì sao lưu trước khi chạy.

---

## Chuẩn bị môi trường

### [x] Bước 1: Bật Docker Desktop

```powershell
docker info --format "{{.ServerVersion}} | {{.KernelVersion}}"
```

- ✅ **Thành công:** in ra phiên bản và kernel.
- ❌ **Thất bại:** báo `error during connect ... dockerDesktopLinuxEngine`, nghĩa là engine chưa chạy.

### [x] Bước 2: Build image

```powershell
docker compose build
```

- ✅ **Thành công:**
  - Lệnh kết thúc không có `ERROR`.
  - `docker images` liệt kê `docker-cluster-node1` … `docker-cluster-node4`.
- Kiểm tra thêm `better-sqlite3` nạp được bên trong image:
  ```powershell
  docker run --rm --entrypoint node docker-cluster-node1 -e "const D=require('better-sqlite3');console.log('OK', new D(':memory:').prepare('select sqlite_version() v').get().v)"
  ```
  ✅ Thành công khi in ra `OK 3.x.x`.
- Muốn xem log đầy đủ khi build lỗi:
  ```powershell
  docker compose build node1 --progress plain
  ```

### [x] Bước 3: Kiểm tra máy có netem không

Lệnh này dùng image gốc `node:22-alpine`, nên chạy được cả khi Bước 2 chưa xong:

```powershell
docker run --rm --cap-add NET_ADMIN node:22-alpine sh -c "apk add -q --no-cache iproute2 && tc qdisc add dev eth0 root netem delay 10ms loss 1% && tc qdisc show dev eth0"
```

Giá trị `10ms` và `1%` ở đây chỉ để thử xem lệnh netem có chạy được không, không phải tham số thực nghiệm.

- ✅ **Thành công:** in ra dòng `qdisc netem ... delay 10ms loss 1%`.
- ❌ **Thất bại:** báo `Specified qdisc kind is unknown` hoặc `RTNETLINK answers: No such file or directory`, tức kernel không có netem. Khi đó thử `wsl --update` rồi khởi động lại Docker Desktop. Nếu vẫn lỗi, cần kernel có `CONFIG_NET_SCH_NETEM` hoặc máy Linux.

### [x] Bước 3b: Kiểm tra đồng hồ trong container

Lệnh này đo `Date.now()` trong container suốt 20 giây và đếm số lần đồng hồ nhảy quá 1 giây:

```powershell
docker run --rm node:22-alpine node -e "let p=Date.now(),j=0;const t=setInterval(()=>{const n=Date.now();if(Math.abs(n-p-200)>1000){j++;console.log('jump',n-p-200,'ms')}p=n},200);setTimeout(()=>{clearInterval(t);console.log('container',new Date().toISOString(),'jumps',j)},20000)"; (Get-Date).ToUniversalTime().ToString('o')
```

- ✅ **Thành công:**
  - Kết quả in `jumps 0`.
  - Giờ của container lệch giờ host (dòng in cuối) không quá vài giây.
- ❌ **Thất bại:** có các dòng `jump ±179xxx ms`. Khi đó mọi số đo theo thời gian (latency, recovery, watchdog) đều không tin cậy.
- **Khắc phục:**
  1. Kiểm tra giờ Windows so với giờ chuẩn:
     ```powershell
     w32tm /stripchart /computer:time.windows.com /samples:3 /dataonly
     ```
     ✅ Offset nằm trong khoảng ±1 s.
  2. Nếu offset lệch nhiều, đồng bộ lại giờ Windows. Chọn một trong hai cách:
     - Vào **Settings → Time & language → Date & time → Sync now**.
     - Hoặc mở PowerShell Administrator, chạy `net start w32time`, rồi `w32tm /resync /force`.
  3. Chạy `wsl --shutdown`, mở lại Docker Desktop, rồi chạy lại lệnh kiểm tra ở trên.

### [x] Bước 4: Dựng cụm thủ công và kiểm tra trước khi chạy script

▶ **Trước khi chạy:** làm mục 🧹 Dọn dẹp.

```powershell
docker compose up -d
docker compose ps
docker compose logs node1 | Select-String "configure-network|Starting PBFT"
```

- ✅ **Thành công:**
  - `docker compose ps` hiện 4 container `pbft-node1..4` ở trạng thái **Up**.
  - Log có dòng `[configure-network] VERIFY OK` và `Starting PBFT node...`.
- ❌ **Thất bại:** container ở trạng thái `Exited` hoặc `Restarting`. Xem nguyên nhân bằng `docker compose logs node1`.

Đợi khoảng 30 giây, rồi kiểm tra API và preflight:

```powershell
5001..5004 | % { Invoke-RestMethod "http://localhost:$_/pbft/status" | ConvertTo-Json -Compress }
.\scripts\preflight.ps1 -CheckCleanBaseline -OutFile results/preflight.json
```

- ✅ **Thành công:**
  - Cả 4 cổng đều trả về JSON.
  - Preflight in `[OK  ] PF-2 ... netem` cho từng node, `[OK  ] PF-4 chain tips`, và cuối cùng là **`Preflight PASSED`** (exit 0).
- ❌ **Thất bại:** có dòng `[FAIL]` hoặc in `Preflight FAILED - do not use this run`.
- Lưu ý: compose để mất gói khác nhau giữa các node (node1 0%, node2 1%, node3 1%, node4 2%), nên **không** truyền `-ExpectedLossPct` ở bước này.

Xong thì tắt cụm:

```powershell
docker compose down
```

---

## B1: C4-extended (`scripts/run-c4-experiment.ps1`)

Script tự dựng và tắt cụm cho từng kịch bản, tự áp netem bằng `docker exec ... tc qdisc replace`, và tự kiểm tra lại cấu hình sau khi áp.

### [x] Bước 5a: Chạy thử (DryRun)

▶ **Trước khi chạy:** làm mục 🧹 Dọn dẹp. **Sau khi chạy xong:** script để lại `INJECT_APPHASH_FAULT_AT_BLOCK`, nên phải dọn dẹp lại trước khi chạy bất kỳ bài nào khác.

Gồm 1 mức delay × 1 mức loss, 1 lần tự nhiên và 1 lần tiêm lỗi, mỗi lần 2 phút. Tổng khoảng 5–6 phút.

```powershell
.\scripts\run-c4-experiment.ps1 -DryRun
```

- ✅ **Thành công:**
  - Mỗi kịch bản có các dòng `[apply] pbft-nodeX :: tc qdisc replace ...`, và **không có** `[apply FAIL]`, `[apply READBACK FAIL]`, `[ABORT]` hay `[WARN] netem NOT applied`.
  - Cuối cùng in `C4-extended hoan tat. Ket qua: results/c4-extended/<ts>`.
  - Trong `results/c4-extended/<ts>/delay*/loss*/{natural,injected}_rep1/` có `result.json`, và các file `node1..4.log` **không rỗng**.
  - Trong `result.json`:
    - `honestChainRespondingNodes` = 4 và `blocksChecked` > 1.
    - Ở lần tiêm lỗi (injected): `divergenceLogCount` > 0.
  - `summary.json` không rỗng.

### [x] Bước 5b: Phân tích kết quả

```powershell
.\scripts\analyze-c4-experiment.ps1      # tự lấy lần chạy mới nhất, hoặc truyền -RunDir results/c4-extended/<ts>
```

- ✅ **Thành công:** in ra FPR (lần chạy tự nhiên), DDR (lần tiêm lỗi) và độ trễ phát hiện, đồng thời ghi `analysis_summary.json` vào thư mục của lần chạy đó.

### [ ] Bước 5c: Chạy đầy đủ

▶ **Trước khi chạy:** làm mục 🧹 Dọn dẹp. **Sau khi chạy xong:** dọn dẹp lại, vì lý do giống Bước 5a.

```powershell
.\scripts\run-c4-experiment.ps1
.\scripts\analyze-c4-experiment.ps1
```

- Gồm 3 mức delay × 3 mức loss × (5 lần tự nhiên + 5 lần tiêm lỗi) = **90 kịch bản**, mỗi kịch bản khoảng 2,5 phút. **Tổng khoảng 3,5–4 giờ.**
- Tiêu chí thành công giống Bước 5a, áp dụng cho mọi thư mục kịch bản.
- ⚠ Lệch về con số (chưa xử lý): chú thích đầu file ghi thời lượng mặc định 30 phút, nhưng code trả về 2 phút, và `.env` đặt `DURATION_MINUTES=2`. Lần chạy thực tế dùng **2 phút** cho mỗi kịch bản.

---

## B2: Chịu lỗi và TN3

### [x] Bước 6a: Chịu lỗi, chạy thử (`scripts/run-fault-tolerance-experiment.ps1 -DryRun`)

▶ **Trước khi chạy:** làm mục 🧹 Dọn dẹp. Bước này đặc biệt dễ bị nhiễm nếu chạy ngay sau C4 (sự cố ngày 2026-11-04).

Script tự dựng cụm, tắt node1 (primary) giữa lúc đang có tải, đo thời gian phục hồi và kiểm tra double-commit. Bản chạy thử gồm 1 lần lặp, khoảng 3 phút.

```powershell
.\scripts\run-fault-tolerance-experiment.ps1 -DryRun
```

- ✅ **Thành công:**
  - Lần lượt thấy các dòng `[KILL] docker kill pbft-node1`, `[VIEW-CHANGE] quorum da chuyen sang view N sau Xs`, `[RECOVERY] quorum 3/4 tiep tuc commit sau Xs` và `[C2 OK]`.
  - Cuối cùng in `Primary kills: 1/1 recovered` và `Tong double-commit violations ...: 0`.
  - Trong `results/fault-tolerance/<ts>/rep1_kill-node1/result.json`: `lastBlockBeforeKill` ≥ 0, `heartbeatsSent` > 0, `recoverySeconds` khác `null`.
  - Các file `node*.log` không rỗng.
- ❌ **Thất bại:** ra kết quả giống lần 2026-10-17, tức `-1`, `0`, `null` và log rỗng. Khi đó quay lại Bước 4.
- **Kiểm tra thêm:** `recoverySeconds` khác `null` mới chỉ chứng tỏ có **một** block được commit sau khi tắt node. Phải xem log để chắc các node còn sống **commit liên tục tới cuối log**, chứ không kẹt sau vài block.

### [x] Bước 6b: Chịu lỗi, chạy đầy đủ

▶ **Trước khi chạy:** làm mục 🧹 Dọn dẹp.

```powershell
.\scripts\run-fault-tolerance-experiment.ps1
```

- Gồm 5 lần lặp. Kết quả nằm ở `results/fault-tolerance/<ts>/summary.json`.
- Script tự xen kẽ node bị tắt qua 5 lần lặp: node1, node2, node1, node3, node1. Vì vậy chỉ có **3 lần tắt primary** (lần 1, 3, 5) và 2 lần tắt backup.
- ✅ **Thành công:**
  - In `Primary kills: 3/3 recovered`, có dòng tổng kết `Block-commit recovery time: mean=...`, và `Tong double-commit violations qua 5 lan: 0`.
  - Trong log, mỗi lần lặp đều có các node còn sống **tiếp tục commit tới cuối log**, không chỉ một block sau `[KILL]`, và chuỗi của các node đó khớp nhau.

### [ ] Bước 7: Kill primary RQ6 (`rq6-run.ps1`)

▶ **Trước khi chạy:** làm mục 🧹 Dọn dẹp. Script này không chạy `docker compose down`, nên nếu chưa dọn dẹp, nó sẽ dùng lại cụm cũ cùng dữ liệu chuỗi cũ.

Script này **không tự dựng cụm**, nên phải bật cụm trước:

```powershell
docker compose up -d; Start-Sleep 30
.\rq6-run.ps1                 # 1 lần thử; muốn nhiều lần thì dùng -Repeats N
docker compose down
```

- ✅ **Thành công:**
  - Lần lượt thấy `Primary node detected: pbft-nodeX`, `Recovered in Xs - first post-kill commit: Block N`, `VIEW-CHANGE occurred: count=...`, `No double-commit detected.` và `Trial result saved to: ...csv`.
  - Cuối cùng in bảng `RQ6 BATCH SUMMARY`, và tạo file `results/rq6_summary_<ts>.csv/.json`.
- ❌ **Thất bại:** báo `Cannot detect primary node - skipping trial`, hoặc `NO commit observed ... within 180s`.

### [ ] Bước 8: TN3 (`run-tn3.ps1`, sau đó `analyze-tn3.ps1`)

▶ **Trước khi chạy:** làm mục 🧹 Dọn dẹp. **Sau khi chạy xong:** dọn dẹp lại, vì script để lại `NET_LOSS_PCT` của profile cuối.

```powershell
.\run-tn3.ps1        # 4 profile, khoảng 5 phút
.\analyze-tn3.ps1
```

- ✅ **Thành công:**
  - Với mỗi profile: in đủ 10 dòng `[i/10] TX added: ...` (không có dòng đỏ `Failed`), sau đó in `Total blocks committed: N` với N > 1.
  - File `logs/<profile>/node*_latency.log` không rỗng.
  - Có `results/<profile>/node*_metrics.json`.
  - `analyze-tn3.ps1` ghi ra `results/aggregated.json`.
- Script này sẽ ghi đè các log và kết quả TN3 cũ trong `logs/` và `results/`.
- ⚠ Lệch giữa script và compose (chưa xử lý):
  - `run-tn3.ps1` đặt `NET_DELAY_MS` và `NET_JITTER_MS` cho từng profile, nhưng compose ghi cứng delay và jitter cho từng node. Chỉ có `NET_LOSS_PCT` là đọc từ biến môi trường.
  - Hệ quả: delay và jitter của các profile bị bỏ qua, chỉ có loss thay đổi theo profile. Riêng profile `baseline` vẫn chạy với delay từ 5 đến 20 ms.

### [-] Bước 9: `scripts/run-experiment.sh` — KHÔNG khuyến nghị chạy

- Script gọi `POST /benchmark/start`, nhưng endpoint này **không tồn tại** trong `src/`. Vì vậy nó không đo gì cả.
- Script **ghi đè `.env`** và làm mất dòng `DURATION_MINUTES=2`, nên sẽ ảnh hưởng tới B1.
- Delay và jitter cũng bị bỏ qua, giống TN3. Script cần bash để chạy.
- Script này đi cặp với `scripts/aggregate-results.js` (cả hai cùng dùng file `results/<profile>/node${i}.json`).

---

## Thứ tự nên làm

1. Bước 1 → 2 → 3 → 3b → 4. Không đi tiếp nếu Bước 3b còn nhảy đồng hồ, hoặc Bước 4 chưa in `Preflight PASSED`.
2. Chạy thử: 6a → 5a → 5b → 7 → 8. **Làm mục 🧹 Dọn dẹp giữa mọi lần chạy.**
3. Chạy đầy đủ (mất nhiều thời gian): 5c, rồi 6b.

## Nhật ký chạy

| Ngày | Bước | Kết quả | Ghi chú / thư mục kết quả |
|---|---|---|---|
| 2026-11-04 | 1 | OK | Docker 27.5.1, kernel 6.18.54.1-microsoft-standard-WSL2 |
| 2026-11-04 | 2 | LỖI | `npm ci`: better-sqlite3 cần python3/make/g++ (node-gyp) |
| 2026-11-04 | 2 | OK | Đã thêm `python3 make g++` vào Dockerfile; 4 image build xong; better-sqlite3 nạp được (SQLite 3.53.4) |
| 2026-11-04 | 3 | OK | netem chạy được (`delay 10ms loss 1%` readback OK) |
| 2026-11-04 | 5a+5b | Chạy được, có lưu ý | `results/c4-extended/20261104_002159`. Lần tự nhiên: 40 block, FP=0, 0 view-change. Lần tiêm lỗi: phát hiện 1/1, độ trễ cơ chế 1 ms. Lưu ý: `recovered=false`/`stalled` sai vì script chỉ hỏi node1 (B20); 19 view-change chưa rõ nguyên nhân |
| 2026-11-04 | 3b | LỖI | Đồng hồ container nhảy ±180 s mỗi ~5 s (B19). Cần xử lý trước khi chạy 5c/6/7 |
| 2026-11-04 | 3b | OK | Nguyên nhân: giờ Windows nhanh 179,8 s. Sau khi đồng bộ giờ Windows: offset +0,24 s, `jumps 0`, container lệch host 0,25 s |
| 2026-11-04 | 6a | KHÔNG HỢP LỆ | `fault-tolerance/20261104_004745`: node1 bị tiêm lỗi do biến `INJECT_*` còn sót từ C4 |
| 2026-11-04 | 6a | LỖI | `fault-tolerance/20261104_010156`: kẹt sau 1 block, các node bị chia view (B14) |
| 2026-11-04 | 6a | LỖI | `fault-tolerance/20261104_011618` (đã sửa §4.4, tên host): 0 block sau khi tắt node, tra DNS tên node chết làm chậm việc gửi |
| 2026-11-04 | 6a | OK (IP tạm) | `fault-tolerance/20261104_014059`: 16 block liên tục sau khi tắt node, 1 lần đổi view, 0 double-commit |
| 2026-11-04 | 6b | OK (IP tạm) | `results/fault-tolerance/20261104_014616`: 5/5 lần lặp phục hồi và chạy liên tục (79–81 block sau khi tắt node), 0 double-commit. Chạy với `PEERS` dùng IP tạm, cần chạy lại sau khi sửa phần tra tên DNS và hoàn tác IP. `meanTpsPostKill` chưa dùng được |
