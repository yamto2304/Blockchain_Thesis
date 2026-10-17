# run-tn3.ps1
# Thí nghiệm 3 - Đo latency PBFT trên các profile mạng V2X

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "TN3 - PBFT Multi-Node Latency Experiment" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

# Tạo thư mục
$dirs = @("logs", "results", "logs/baseline", "logs/vehicular-ideal", "logs/vehicular-realistic", "logs/vehicular-stressed")
$dirs += @("results/baseline", "results/vehicular-ideal", "results/vehicular-realistic", "results/vehicular-stressed")
foreach ($d in $dirs) { New-Item -ItemType Directory -Force -Path $d | Out-Null }

# Danh sách profiles
$profiles = @(
    @{name="baseline"; delay=0; jitter=0; loss=0},
    @{name="vehicular-ideal"; delay=5; jitter=2; loss=0},
    @{name="vehicular-realistic"; delay=15; jitter=5; loss=1},
    @{name="vehicular-stressed"; delay=30; jitter=10; loss=3}
)

# Số transactions mỗi profile
$TX_COUNT = 10
# Thời gian chờ để PBFT commit (giây)
$WAIT_TIME = 30

foreach ($p in $profiles) {
    Write-Host "`n============================================================" -ForegroundColor Yellow
    Write-Host "Running profile: $($p.name)" -ForegroundColor Yellow
    Write-Host "  delay=$($p.delay)ms, jitter=$($p.jitter)ms, loss=$($p.loss)%" -ForegroundColor Yellow
    Write-Host "============================================================" -ForegroundColor Yellow

    # 1. Dừng containers
    Write-Host "[1/6] Stopping containers..."
    docker-compose down 2>&1 | Out-Null

    # 2. Set environment variables cho profile
    Write-Host "[2/6] Setting network profile..."
    $env:NET_DELAY_MS = $p.delay
    $env:NET_JITTER_MS = $p.jitter
    $env:NET_LOSS_PCT = $p.loss

    # 3. Chạy containers
    Write-Host "[3/6] Starting containers..."
    docker-compose up -d 2>&1 | Out-Null

    # 4. Đợi cluster stabilize (30s)
    Write-Host "[4/6] Waiting 30s for cluster to stabilize..."
    Start-Sleep -Seconds 30

    # 5. Gửi transactions
    Write-Host "[5/6] Sending $TX_COUNT transactions..."
    $txHashes = @()
    for ($i = 1; $i -le $TX_COUNT; $i++) {
        $body = "{`"fromAddress`":`"node1`",`"toAddress`":`"node$i`",`"amount`":$($i * 10)}"
        try {
            $result = Invoke-RestMethod -Uri "http://localhost:5001/transactions" -Method Post -Body $body -ContentType "application/json" -ErrorAction Stop
            $txHashes += $result.transaction.hash
            Write-Host "  [$i/$TX_COUNT] TX added: $($result.transaction.hash.Substring(0,16))..."
        } catch {
            Write-Host "  [$i/$TX_COUNT] Failed to send transaction: $_" -ForegroundColor Red
        }
        Start-Sleep -Milliseconds 100
    }

    # 6. Đợi PBFT commit
    Write-Host "[6/6] Waiting ${WAIT_TIME}s for PBFT consensus..."
    Start-Sleep -Seconds $WAIT_TIME

    # 7. Thu thập dữ liệu
    Write-Host "`n[7/7] Collecting data..."

    # 7a. Logs từ tất cả nodes
    docker-compose logs node1 > "logs/$($p.name)/node1.log"
    docker-compose logs node2 > "logs/$($p.name)/node2.log"
    docker-compose logs node3 > "logs/$($p.name)/node3.log"
    docker-compose logs node4 > "logs/$($p.name)/node4.log"

    # 7b. Trích xuất LATENCY logs (dùng findstr)
    Select-String -Path "logs/$($p.name)/node1.log" -Pattern "LATENCY" | ForEach-Object { $_.Line } > "logs/$($p.name)/node1_latency.log"
    Select-String -Path "logs/$($p.name)/node2.log" -Pattern "LATENCY" | ForEach-Object { $_.Line } > "logs/$($p.name)/node2_latency.log"
    Select-String -Path "logs/$($p.name)/node3.log" -Pattern "LATENCY" | ForEach-Object { $_.Line } > "logs/$($p.name)/node3_latency.log"
    Select-String -Path "logs/$($p.name)/node4.log" -Pattern "LATENCY" | ForEach-Object { $_.Line } > "logs/$($p.name)/node4_latency.log"

    # 7c. Metrics
    try { Invoke-RestMethod -Uri "http://localhost:5001/metrics" | ConvertTo-Json -Depth 10 | Out-File "results/$($p.name)/node1_metrics.json" } catch {}
    try { Invoke-RestMethod -Uri "http://localhost:5002/metrics" | ConvertTo-Json -Depth 10 | Out-File "results/$($p.name)/node2_metrics.json" } catch {}
    try { Invoke-RestMethod -Uri "http://localhost:5003/metrics" | ConvertTo-Json -Depth 10 | Out-File "results/$($p.name)/node3_metrics.json" } catch {}
    try { Invoke-RestMethod -Uri "http://localhost:5004/metrics" | ConvertTo-Json -Depth 10 | Out-File "results/$($p.name)/node4_metrics.json" } catch {}

    # 7d. Blockchain info
    try { Invoke-RestMethod -Uri "http://localhost:5001/blockchain/info" | ConvertTo-Json -Depth 10 | Out-File "results/$($p.name)/blockchain_info.json" } catch {}

    # 7e. Số blocks đã commit
    $bc = Invoke-RestMethod -Uri "http://localhost:5001/blockchain/info"
    $blocks = $bc.blockchain.totalBlocks
    Write-Host "  Total blocks committed: $blocks (genesis + $($blocks - 1) new blocks)"

    # Dừng containers cho profile tiếp theo
    docker-compose down 2>&1 | Out-Null
}

Write-Host "`n============================================================" -ForegroundColor Cyan
Write-Host "✅ TN3 Experiment Completed!" -ForegroundColor Green
Write-Host "Logs saved to logs/" -ForegroundColor Green
Write-Host "Results saved to results/" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Cyan