# Bugfix changelog — 2026-08-28

Chỉ 4 file thay đổi. Copy đè vào đúng vị trí trong project `docker/`.

## 1. src/routes/health.js — GET /database/info crash mọi lần gọi
Bug: gọi `storage.getWallets()`, `storage.getBlocks()`, `storage.getMempoolTransactions()`,
`storage.getNodes()` — cả 4 method này KHÔNG tồn tại trên `BlockchainStorage`. Lỗi throw
đồng bộ ngay ở phần tử đầu mảng nên chỉ `getWallets` từng lộ ra trong log, 3 lỗi còn lại
chưa từng chạy tới. Hệ quả: `blocksChecked = 0` ở toàn bộ 8/8 lần chạy C4-extended.
Fix: trỏ đúng object thật cho từng loại dữ liệu (`walletService`, `blockchain.blocks`,
`mempool.getMempoolInfo()`, `gossipService.getPeers()`).

## 2. docker-compose.yml — 2 biến môi trường không tới container
- `INJECT_APPHASH_FAULT_AT_BLOCK`: node1 hoàn toàn không khai biến này trong `environment:`,
  nên biến host mà script set trước khi `docker-compose up` không bao giờ tới container.
  5/5 lần "injected" không hề có log "FAULT INJECTED"/"ARMED" — fault chưa từng được tiêm.
- `NET_LOSS_PCT`: cả 4 node hard-code SỐ TĨNH khác nhau (0/1/1/2), không đọc biến môi
  trường host. Nhãn "loss1pct/2pct/3pct" trong toàn bộ kết quả cũ là SAI — mạng áp dụng
  luôn là cấu hình cố định 0/1/1/2% bất kể tên thư mục kết quả.
Fix: đổi cả 5 dòng sang `${VAR:-default}` để giá trị host ghi đè đúng khi script set,
vẫn giữ default cũ nếu ai đó `docker-compose up` thủ công không qua script.

## 3. scripts/run-c4-experiment.ps1 — Test-NetemApplied không bắt được bug #2
Trước đây chỉ check chuỗi "netem" có xuất hiện trong `tc qdisc show`, không check đúng
% loss. Nên khi Bug NET_LOSS_PCT xảy ra, verification vẫn PASS im lặng. Fix: hàm giờ
nhận thêm `-ExpectedLossPct` và so khớp số % thực tế trong output `tc`, fail nếu lệch.

## 4. scripts/run-fault-tolerance-experiment.ps1 — kill theo mốc thời gian cố định
Trước đây kill primary/backup tại T+$KillAtMinute cố định, không quan tâm cụm đã confirm
được bao nhiêu block — nên 3/5 lần kill-primary trong dữ liệu cũ bị kill TRƯỚC khi có
block nào (lastBlockBeforeKill=0), không đại diện đúng kịch bản "kill giữa lúc chạy ổn
định". Fix: thêm tham số `-KillAfterBlocks` (mặc định 10) — kill ngay khi cụm đã confirm
đủ N block; `$KillAtMinute` lùi xuống làm trần an toàn (fallback) nếu vì lý do gì đó cụm
không đạt đủ block trong thời gian đó.
Thêm switch `-KillPrimaryToo` (mặc định TẮT) để chủ động bật lại việc kill primary
trong rotation nếu muốn có thêm số lần lặp cho thống kê 0/N — script giữ nguyên
comment gốc giải thích tại sao nhánh này bị tắt (bug idle-timer trong pbftService.js
CHƯA được sửa, xem mục "Chưa xử lý" bên dưới).

## Đã kiểm tra lại, KHÔNG phải bug (đính chính so với lượt trả lời trước)
`viewChangeCommits = 0` ở trial kill-backup thành công (014904) — tôi từng nghi đây là
bug đếm sai. Sau khi đọc lại `pbftService.js`, đây là hành vi ĐÚNG: kill backup không
làm primary chết, nên các node khác vẫn thấy primary sống bình thường; 3 lần
"viewChangeStarts" ghi nhận nhiều khả năng là timeout nhất thời do gossip trễ, bị huỷ
trước khi đủ 2f+1 phiếu để COMMIT, vì primary vẫn đang hoạt động. Không cần sửa gì ở đây.

## CHƯA XỬ LÝ — cần quyết định trước khi sửa
`src/consensus/pbftService.js`: `_startViewChangeTimer()` chỉ chạy trong lúc 1 round
đang active, không có idle timer giữa các round → nếu Primary chết ngay sau khi 1 round
vừa COMMIT xong, không node nào phát hiện được sự im lặng đó, cluster treo vĩnh viễn dù
vẫn còn đủ quorum 3/4. Đây chính là bug khiến 5/5 lần kill-primary trong dữ liệu cũ không
bao giờ recover. Code hiện tại (comment gốc của bạn trong script) đã ghi rõ: cần quyết
định thêm tham số idle-timeout riêng trước khi sửa, để tránh false-positive khi mempool
tạm rỗng (idle vì không có gì để làm, không phải vì Primary chết). Tôi CHƯA đụng vào
file này — đây là thay đổi hành vi giao thức, khác hẳn 4 fix ở trên (chỉ là wiring/đo
đạc), nên cần bạn xác nhận hướng thiết kế trước khi tôi sửa.
