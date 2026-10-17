# run-fault-tolerance-experiment.ps1
# Fault tolerance thực nghiệm động (kill 1 node giữa tải, đo recovery + C2 double-commit check)
#
# Dùng:
#   .\scripts\run-fault-tolerance-experiment.ps1                # full run: 5 lần lặp
#   .\scripts\run-fault-tolerance-experiment.ps1 -DryRun         # 1 lần lặp, baseline ngắn — verify pipeline trước
#
# RQ6 fix (2026-08-28): bug idle-timer trong pbftService.js đã được vá bằng
#   HEARTBEAT + Watchdog độc lập với round state. Kill primary KHÔNG còn treo
#   vĩnh viễn — 3 backup sẽ phát hiện Primary im lặng qua Watchdog (silent ≥
#   8s) → view-change. -KillPrimaryToo giờ là default, không phải opt-in.
#
# Log cần thiết (đã có trong source mới):
#   [LATENCY] block=... node=... latency=...ms                  pbftNode.js:724
#   [PBFTNode] Block N committed to chain                        pbftNode.js:734
#   [PBFT] Starting VIEW-CHANGE view A → B                       pbftService.js (startViewChange)
#   [PBFT] VIEW-CHANGE COMMITTED: view A → B                     pbftService.js (onViewChange)
#   [PBFT] HEARTBEAT epochMs=N view=V seq=S from=node            pbftService.js (sendHeartbeat)
#   [PBFT] WATCHDOG FIRED epochMs=N at nodeId: ...               pbftService.js (startWatchdog)
#   [PBFT] AppHash divergence epochMs=N at ...                   pbftService.js (onPrePrepare)

param(
    [switch]$DryRun,
    [int]$Repeats = 5,
    [double]$BaselineMinutes = 5,
    [double]$KillAtMinute = 2,
    [int]$KillAfterBlocks = 10,
    [double]$PostKillObserveMinutes = 3,
    [int]$TxIntervalMs = 500,
    # RQ6: kill-primary mặc định BẬT vì bug idle-timer đã fix.
    [switch]$KillPrimaryToo = $true,
    # Override HEARTBEAT/WATCHDOG nếu muốn test nhanh (DryRun tự set)
    [int]$HeartbeatIntervalMs = 0,
    [int]$WatchdogTimeoutMs = 0
)

$ErrorActionPreference = "Continue"

if ($DryRun) {
    Write-Host "*** DRY-RUN MODE: 1 lan lap, baseline ngan ***" -ForegroundColor Magenta
    $Repeats = 1
    $BaselineMinutes = 1
    $KillAtMinute = 0.5
    $PostKillObserveMinutes = 1
    # 2026-10-18: bỏ ép heartbeat/watchdog 1000/4000 ms cho dry-run. Ở docker2o (bản chạy dữ liệu paper)
    #   giá trị này không có tác dụng (compose truyền tên không có tiền tố PBFT_) → thực chạy 5000/15000.
}

# ── Resolve timing: CLI > .env > default ────────────────────────────────────
function Resolve-Int {
    param([string]$Name, [int]$Cli, [int]$Default)
    if ($Cli -gt 0) { return $Cli }
    $envVal = [Environment]::GetEnvironmentVariable($Name)
    if ($envVal -and [int]$envVal -gt 0) { return [int]$envVal }
    foreach ($candidate in @(".env", "../.env", "./test/docker-cluster/.env")) {
        if (Test-Path $candidate) {
            $line = Get-Content $candidate -ErrorAction SilentlyContinue |
                Where-Object { $_ -match "^\s*$Name\s*=" } | Select-Object -First 1
            if ($line) {
                $v = [int](($line -replace "^\s*$Name\s*=\s*", '').Trim())
                if ($v -gt 0) { return $v }
            }
        }
    }
    return $Default
}

# 2026-10-18: mặc định 5000/15000/1000 ms = giá trị thực chạy ở docker2o (bản chạy dữ liệu paper):
#   docker2o ghi 2000/8000 và check = watchdog/8 nhưng compose truyền tên không có tiền tố PBFT_ nên code
#   bỏ qua, dùng mặc định src/config/global.js (PBFT.HEARTBEAT_INTERVAL_MS / WATCHDOG_TIMEOUT_MS /
#   WATCHDOG_CHECK_INTERVAL_MS). Paper không ghi các con số này.
if ($HeartbeatIntervalMs -le 0) { $HeartbeatIntervalMs = Resolve-Int -Name "HEARTBEAT_INTERVAL_MS" -Cli 0 -Default 5000 }
if ($WatchdogTimeoutMs -le 0)    { $WatchdogTimeoutMs    = Resolve-Int -Name "WATCHDOG_TIMEOUT_MS"    -Cli 0 -Default 15000 }

# Propagate xuống docker compose
$env:HEARTBEAT_INTERVAL_MS       = $HeartbeatIntervalMs
$env:WATCHDOG_TIMEOUT_MS          = $WatchdogTimeoutMs
$env:WATCHDOG_CHECK_INTERVAL_MS  = 1000

$RunTimestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$OutRoot = "results/fault-tolerance/$RunTimestamp"
New-Item -ItemType Directory -Force -Path $OutRoot | Out-Null

$NodeUrls = @{
    1 = "http://localhost:5001"
    2 = "http://localhost:5002"
    3 = "http://localhost:5003"
    4 = "http://localhost:5004"
}
$ContainerNames = @{
    1 = "pbft-node1"; 2 = "pbft-node2"; 3 = "pbft-node3"; 4 = "pbft-node4"
}

# ─────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────

function Send-Transaction {
    param([string]$BaseUrl, [int]$Seq)
    $body = @{ fromAddress = "node1"; toAddress = "node$(($Seq % 4) + 1)"; amount = $Seq } | ConvertTo-Json
    try {
        Invoke-RestMethod -Uri "$BaseUrl/transactions" -Method Post -Body $body -ContentType "application/json" -TimeoutSec 5 | Out-Null
        return $true
    } catch { return $false }
}

function Get-AliveMetrics {
    param([int[]]$AliveNodeIds)
    foreach ($id in $AliveNodeIds) {
        try {
            $m = Invoke-RestMethod -Uri "$($NodeUrls[$id])/metrics" -Method Get -TimeoutSec 3
            return $m
        } catch { continue }
    }
    return $null
}

# v3.0 (F-04): view hiện tại lấy từ GET /pbft/status (response.status.view).
# Trước đây đọc $m.pbft.view từ /metrics — /metrics không có trường pbft nên nhánh phát hiện
# VIEW-CHANGE không bao giờ kích hoạt.
function Get-AliveView {
    param([int[]]$AliveNodeIds)
    foreach ($id in $AliveNodeIds) {
        try {
            $s = Invoke-RestMethod -Uri "$($NodeUrls[$id])/pbft/status" -Method Get -TimeoutSec 3
            if ($s -and $s.status) { return [int]$s.status.view }
        } catch { continue }
    }
    return $null
}

function Get-TPS {
    param([int[]]$AliveNodeIds)
    $m = Get-AliveMetrics -AliveNodeIds $AliveNodeIds
    if ($m -and $m.tps) { return $m.tps.estimatedTps }
    return $null
}

# ─────────────────────────────────────────────────────────────────────────
# Chạy 1 lần lặp: baseline -> kill 1 node (có thể là Primary) -> recovery
# ─────────────────────────────────────────────────────────────────────────
function Invoke-FaultToleranceRun {
    param(
        [int]$RepeatIdx,
        [int]$KillNodeId,
        [string]$OutDir
    )

    $killWasPrimary = ($KillNodeId -eq 1)
    Write-Host "`n=== Fault tolerance run #$RepeatIdx — kill node$KillNodeId (primary=$killWasPrimary) ===" -ForegroundColor Yellow
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

    docker compose down 2>&1 | Out-Null
    $env:NET_DELAY_MS = 15; $env:NET_JITTER_MS = 5; $env:NET_LOSS_PCT = 1
    docker compose up -d 2>&1 | Out-Null
    Write-Host "  [1] Waiting 30s for cluster stabilize..."
    Start-Sleep -Seconds 30

    $allNodeIds = @(1, 2, 3, 4)
    $seq = 0
    $tpsBaseline = @()
    $tpsPostKill = @()
    $killTimestamp = $null
    $lastBlockBeforeKill = $null
    $recoveryDetectedAt = $null
    $lastBlockAfterKillFirst = $null
    $viewChangeStartedAt = $null

    # ── Baseline phase ──────────────────────────────────────────────────
    $baselineEnd = (Get-Date).AddMinutes($BaselineMinutes)
    $killTime = (Get-Date).AddMinutes($KillAtMinute)
    $observeEnd = (Get-Date).AddMinutes($BaselineMinutes + $PostKillObserveMinutes)
    $killed = $false
    $aliveIds = $allNodeIds

    Write-Host "  [2] Running load, will kill node$KillNodeId at T+${KillAtMinute}min OR after block #$KillAfterBlocks..."

    while ((Get-Date) -lt $observeEnd) {
        $now = Get-Date
        Send-Transaction -BaseUrl $NodeUrls[$aliveIds[0]] -Seq $seq | Out-Null
        $seq++

        if (-not $killed) {
            # Kill khi đạt $KillAfterBlocks block; $KillAtMinute chỉ là safety ceiling.
            $mBefore = Get-AliveMetrics -AliveNodeIds $allNodeIds
            $currentBlock = if ($mBefore) { $mBefore.blockchain.lastBlockIndex } else { -1 }
            $ceilingReached = $now -ge $killTime
            if ($currentBlock -ge $KillAfterBlocks -or $ceilingReached) {
                if ($currentBlock -lt $KillAfterBlocks) {
                    Write-Host "  [WARN] Kill ceiling reached truoc khi dat $KillAfterBlocks block (hien tai: $currentBlock)" -ForegroundColor Yellow
                }
                $lastBlockBeforeKill = $currentBlock

                Write-Host "  [KILL] docker kill $($ContainerNames[$KillNodeId]) (sau block #$currentBlock) ..." -ForegroundColor Red
                docker kill $ContainerNames[$KillNodeId] 2>&1 | Out-Null
                $killTimestamp = Get-Date
                $killed = $true
                $aliveIds = $allNodeIds | Where-Object { $_ -ne $KillNodeId }
            }
        }

        $tps = Get-TPS -AliveNodeIds $aliveIds
        if ($null -ne $tps) {
            if ($killed) { $tpsPostKill += $tps } else { $tpsBaseline += $tps }
        }

        # Sau khi kill, đo cả 2 metric:
        #   1) view-change latency (nếu kill Primary) — recovery KHÔNG CẦN block mới
        #   2) block-commit recovery — block mới được commit bởi quorum 3/4
        if ($killed -and $null -eq $viewChangeStartedAt -and $killWasPrimary) {
            $liveView = Get-AliveView -AliveNodeIds $aliveIds
            if ($null -ne $liveView -and $liveView -gt 0) {
                $viewChangeStartedAt = Get-Date
                $vcSeconds = ($viewChangeStartedAt - $killTimestamp).TotalSeconds
                Write-Host "  [VIEW-CHANGE] quorum da chuyen sang view $liveView sau ${vcSeconds}s" -ForegroundColor Cyan
            }
        }
        if ($killed -and $null -eq $recoveryDetectedAt) {
            $mAfter = Get-AliveMetrics -AliveNodeIds $aliveIds
            if ($mAfter -and $mAfter.blockchain.lastBlockIndex -gt $lastBlockBeforeKill) {
                $recoveryDetectedAt = Get-Date
                $lastBlockAfterKillFirst = $mAfter.blockchain.lastBlockIndex
                $recoverySeconds = ($recoveryDetectedAt - $killTimestamp).TotalSeconds
                Write-Host "  [RECOVERY] quorum 3/4 tiep tuc commit sau ${recoverySeconds}s (block #$lastBlockAfterKillFirst)" -ForegroundColor Green
            }
        }

        Start-Sleep -Milliseconds $TxIntervalMs
    }

    # ── Thu log toàn bộ 4 node (kể cả node đã bị kill, log vẫn còn tới lúc chết) ──
    foreach ($n in 1..4) {
        docker compose logs "node$n" 2>&1 | Out-File "$OutDir/node${n}.log" -Encoding utf8
    }

    # ── Đếm VIEW-CHANGE + WATCHDOG + HEARTBEAT ──
    $viewChangeStarts  = 0
    $viewChangeCommits = 0
    $watchdogFires     = 0
    $heartbeatsSent    = 0
    foreach ($n in 1..4) {
        $log = "$OutDir/node${n}.log"
        if (-not (Test-Path $log)) { continue }
        $viewChangeStarts  += (Select-String -Path $log -Pattern "Starting VIEW-CHANGE"        -ErrorAction SilentlyContinue).Count
        $viewChangeCommits += (Select-String -Path $log -Pattern "VIEW-CHANGE COMMITTED"        -ErrorAction SilentlyContinue).Count
        $watchdogFires     += (Select-String -Path $log -Pattern "WATCHDOG FIRED"               -ErrorAction SilentlyContinue).Count
        $heartbeatsSent    += (Select-String -Path $log -Pattern "\[PBFT\] HEARTBEAT epochMs=" -ErrorAction SilentlyContinue).Count
    }

    # ── View-change latency từ log (parse epochMs): killTimestamp → VIEW-CHANGE COMMITTED ──
    # Cú pháp log mới: "[PBFT] VIEW-CHANGE COMMITTED: view X → Y" + "🐕 [PBFT] WATCHDOG FIRED epochMs=N ..."
    # Để tính latency chính xác, dùng epochMs của dòng WATCHDOG FIRED đầu tiên trên
    # node còn sống, fallback về "VIEW-CHANGE COMMITTED" nếu không có WATCHDOG.
    $vcLatencyFromLog = $null
    if ($killWasPrimary) {
        $firstFiredEpoch = $null
        foreach ($n in $aliveIds) {
            $log = "$OutDir/node${n}.log"
            if (-not (Test-Path $log)) { continue }
            $fired = Select-String -Path $log -Pattern "WATCHDOG FIRED epochMs=(\d+)" -ErrorAction SilentlyContinue
            foreach ($f in $fired) {
                if ($f.Line -match "WATCHDOG FIRED epochMs=(\d+)") {
                    $epoch = [int64]$Matches[1]
                    if ($null -eq $firstFiredEpoch -or $epoch -lt $firstFiredEpoch) {
                        $firstFiredEpoch = $epoch
                    }
                }
            }
        }
        # killTimestamp trong PowerShell có ms-resolution; convert sang epochMs tương đối.
        # Vì log dùng Date.now() epochMs còn killTimestamp là .NET DateTime, ta tính
        # latency từ difference giữa 2 epochMs (cùng clock domain).
        if ($null -ne $firstFiredEpoch) {
            $firstFiredLocal = (Get-Date "1970-01-01").AddMilliseconds($firstFiredEpoch)
            $vcLatencyFromLog = ($firstFiredLocal - $killTimestamp).TotalSeconds
        }
    }

    # ── C2 double-commit check: cùng 1 node log "committed to chain" cho cùng 1 block index >1 lần. ──
    $doubleCommitViolations = @()
    foreach ($n in 1..4) {
        $log = "$OutDir/node${n}.log"
        if (-not (Test-Path $log)) { continue }
        $commitLines = Select-String -Path $log -Pattern "Block (\d+) committed to chain"
        $indexCounts = @{}
        foreach ($l in $commitLines) {
            if ($l.Line -match "Block (\d+) committed to chain") {
                $idx = $Matches[1]
                if (-not $indexCounts.ContainsKey($idx)) { $indexCounts[$idx] = 0 }
                $indexCounts[$idx]++
            }
        }
        foreach ($idx in $indexCounts.Keys) {
            if ($indexCounts[$idx] -gt 1) {
                $doubleCommitViolations += "node${n}: block $idx committed $($indexCounts[$idx]) times"
            }
        }
    }

    if ($doubleCommitViolations.Count -gt 0) {
        Write-Host "  [C2 VIOLATION] Double-commit phat hien:" -ForegroundColor Red
        $doubleCommitViolations | ForEach-Object { Write-Host "    - $_" -ForegroundColor Red }
    } else {
        Write-Host "  [C2 OK] Khong phat hien double-commit trong run nay." -ForegroundColor Green
    }

    $recoverySec = if ($recoveryDetectedAt) { ($recoveryDetectedAt - $killTimestamp).TotalSeconds } else { $null }
    $vcSec       = if ($viewChangeStartedAt) { ($viewChangeStartedAt - $killTimestamp).TotalSeconds } else { $null }
    $meanTpsBaseline = if ($tpsBaseline.Count -gt 0) { ($tpsBaseline | Measure-Object -Average).Average } else { $null }
    $meanTpsPostKill = if ($tpsPostKill.Count -gt 0) { ($tpsPostKill | Measure-Object -Average).Average } else { $null }

    docker compose up -d $ContainerNames[$KillNodeId] 2>&1 | Out-Null

    $result = [PSCustomObject]@{
        repeat                  = $RepeatIdx
        killNodeId              = $KillNodeId
        killedWasPrimary        = $killWasPrimary
        lastBlockBeforeKill     = $lastBlockBeforeKill
        lastBlockAfterKillFirst = $lastBlockAfterKillFirst
        recoverySeconds         = $recoverySec
        viewChangeSeconds       = $vcSec
        viewChangeLatencyFromLog = $vcLatencyFromLog
        meanTpsBaseline         = $meanTpsBaseline
        meanTpsPostKill         = $meanTpsPostKill
        viewChangeStarts        = $viewChangeStarts
        viewChangeCommits       = $viewChangeCommits
        watchdogFires           = $watchdogFires
        heartbeatsSent          = $heartbeatsSent
        doubleCommitViolations  = $doubleCommitViolations
        txSent                  = $seq
    }
    $result | ConvertTo-Json -Depth 6 | Out-File "$OutDir/result.json" -Encoding utf8

    docker compose down 2>&1 | Out-Null
    return $result
}

# ─────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "Fault tolerance thuc nghiem dong (RQ6: HEARTBEAT + Watchdog)" -ForegroundColor Cyan
Write-Host "Repeats: $Repeats  |  Baseline: ${BaselineMinutes}min  |  Kill at: T+${KillAtMinute}min OR block>=$KillAfterBlocks" -ForegroundColor Cyan
Write-Host "Heartbeat: ${HeartbeatIntervalMs}ms  |  Watchdog timeout: ${WatchdogTimeoutMs}ms" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

$allResults = @()

# RQ6: kill-primary mặc định BẬT — bug idle-timer đã fix bằng HEARTBEAT + Watchdog.
# Trước đây cần -KillPrimaryToo opt-in vì 5/5 lần kill-primary không recover.
# Rotation: xen kẽ primary / backup để có số liệu cả 2 loại kill.
$killTargets = @(1, 2, 1, 3, 1, 4, 1, 2)
if (-not $KillPrimaryToo) {
    Write-Host "*** -KillPrimaryToo=false: chi kill backup (de so sanh voi baseline cu, KHONG phaii RQ6 fix verification) ***" -ForegroundColor DarkGray
    $killTargets = @(2, 3, 4, 2, 3, 4, 2, 3)
}

for ($rep = 1; $rep -le $Repeats; $rep++) {
    $killNode = $killTargets[($rep - 1) % $killTargets.Count]
    $dir = "$OutRoot/rep${rep}_kill-node${killNode}"
    $r = Invoke-FaultToleranceRun -RepeatIdx $rep -KillNodeId $killNode -OutDir $dir
    if ($r) { $allResults += $r }
}

$allResults | ConvertTo-Json -Depth 6 | Out-File "$OutRoot/summary.json" -Encoding utf8

# ── Tổng hợp ──
$recoveries        = $allResults | Where-Object { $null -ne $_.recoverySeconds }         | ForEach-Object { $_.recoverySeconds }
$viewChangeLatency = $allResults | Where-Object { $null -ne $_.viewChangeSeconds }       | ForEach-Object { $_.viewChangeSeconds }
$vcFromLog         = $allResults | Where-Object { $null -ne $_.viewChangeLatencyFromLog } | ForEach-Object { $_.viewChangeLatencyFromLog }
$primaryKills      = $allResults | Where-Object { $_.killedWasPrimary }
$primaryKillsCount = ($primaryKills | Measure-Object).Count
$primaryRecovered  = ($primaryKills | Where-Object { $null -ne $_.recoverySeconds } | Measure-Object).Count
$totalDoubleCommit = ($allResults | ForEach-Object { $_.doubleCommitViolations.Count } | Measure-Object -Sum).Sum
$totalWatchdogFires = ($allResults | ForEach-Object { $_.watchdogFires }                | Measure-Object -Sum).Sum
$totalHeartbeats    = ($allResults | ForEach-Object { $_.heartbeatsSent }               | Measure-Object -Sum).Sum

Write-Host "`n============================================================" -ForegroundColor Cyan
if ($recoveries.Count -gt 0) {
    $meanRec = ($recoveries | Measure-Object -Average).Average
    $stdRec  = [math]::Sqrt((($recoveries | ForEach-Object { [math]::Pow($_ - $meanRec, 2) } | Measure-Object -Sum).Sum) / $recoveries.Count)
    Write-Host ("Block-commit recovery time: mean={0:N2}s std={1:N2}s (n={2})" -f $meanRec, $stdRec, $recoveries.Count) -ForegroundColor Green
}
if ($viewChangeLatency.Count -gt 0) {
    $meanVc = ($viewChangeLatency | Measure-Object -Average).Average
    Write-Host ("View-change latency (Primary killed): mean={0:N2}s (n={1})" -f $meanVc, $viewChangeLatency.Count) -ForegroundColor Cyan
}
if ($vcFromLog.Count -gt 0) {
    $meanVcLog = ($vcFromLog | Measure-Object -Average).Average
    Write-Host ("View-change latency from log (epochMs): mean={0:N2}s (n={1})" -f $meanVcLog, $vcFromLog.Count) -ForegroundColor Cyan
}
Write-Host ("Primary kills: {0}/{1} recovered (RQ6 = $primaryRecovered/$primaryKillsCount)" -f $primaryRecovered, $primaryKillsCount) -ForegroundColor $(if ($primaryRecovered -eq $primaryKillsCount -and $primaryKillsCount -gt 0) { "Green" } else { "Yellow" })
Write-Host ("Watchdog fired: $totalWatchdogFires  |  Heartbeats sent: $totalHeartbeats") -ForegroundColor DarkGray
Write-Host ("Tong double-commit violations qua $Repeats lan: $totalDoubleCommit") -ForegroundColor $(if ($totalDoubleCommit -eq 0) { "Green" } else { "Red" })
Write-Host "Ket qua: $OutRoot" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan