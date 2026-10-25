# preflight.ps1 — Bước xác minh cấu hình PF-1…PF-4 trước mỗi lần đo trên cụm Docker
# (requirement/v3.1/Bo-sung-thuc-nghiem.md §1.3, §11.2). Chạy từ thư mục test/docker-cluster/, SAU khi cụm
# đã lên và netem đã được áp. Kết quả ghi ra JSON; exit code 1 nếu có bước không đạt → lần chạy đó không được dùng.
#
#   PF-1  biến môi trường trong từng container khớp giá trị mong muốn (-ExpectedEnv)
#   PF-2  `tc qdisc show dev eth0` trên từng nút có netem với đúng mất gói (-ExpectedLossPct) và trễ
#         (-ExpectedDelayMs: hashtable tên container → ms; bỏ trống thì chỉ kiểm có netem)
#   PF-3  lần chạy có tiêm lỗi (-ExpectInjectArmed): log node tiêm phải có "[FAULT INJECTOR ARMED]"
#   PF-4  baseline sạch (-CheckCleanBaseline): cả 4 nút cùng đỉnh chuỗi và không có "AppHash divergence" trong log
#
# Cần máy Linux có netem (xem requirement/phase2/netem-runs.md). CHƯA chạy thử trên máy thật: máy phát triển
# (Windows + WSL 2) không có netem.
#
# Ví dụ:
#   ./scripts/preflight.ps1 -ExpectedEnv @{ PBFT_WATCHDOG_TIMEOUT_MS = '15000' } -ExpectedLossPct 2 `
#       -ExpectInjectArmed -InjectContainer pbft-node1 -OutFile results/preflight.json

param(
    [string[]]$Containers = @('pbft-node1', 'pbft-node2', 'pbft-node3', 'pbft-node4'),
    [int[]]$HostPorts = @(5001, 5002, 5003, 5004),
    [hashtable]$ExpectedEnv = @{},
    [double]$ExpectedLossPct = -1,
    [hashtable]$ExpectedDelayMs = @{},
    [switch]$ExpectInjectArmed,
    [string]$InjectContainer = 'pbft-node1',
    [switch]$CheckCleanBaseline,
    [string]$OutFile = ''
)

$ErrorActionPreference = 'Continue'
$report = [ordered]@{ timestamp = (Get-Date).ToUniversalTime().ToString('o'); checks = @(); passed = $true }

function Add-Check($id, $target, $ok, $detail) {
    $script:report.checks += [ordered]@{ id = $id; target = $target; ok = [bool]$ok; detail = $detail }
    if (-not $ok) { $script:report.passed = $false }
    $mark = if ($ok) { 'OK  ' } else { 'FAIL' }
    Write-Host "  [$mark] $id $target - $detail"
}

Write-Host '=== Preflight PF-1..PF-4 ==='

# PF-1
foreach ($c in $Containers) {
    if ($ExpectedEnv.Count -eq 0) { break }
    $envLines = docker exec $c env 2>&1
    foreach ($k in $ExpectedEnv.Keys) {
        $line = $envLines | Where-Object { $_ -like "$k=*" } | Select-Object -First 1
        $actual = if ($line) { $line.Substring($k.Length + 1) } else { '<unset>' }
        Add-Check 'PF-1' "$c $k" ($actual -eq [string]$ExpectedEnv[$k]) "expected '$($ExpectedEnv[$k])', got '$actual'"
    }
}

# PF-2
foreach ($c in $Containers) {
    $q = (docker exec $c tc qdisc show dev eth0 2>&1) -join ' '
    $hasNetem = $q -match 'netem'
    Add-Check 'PF-2' "$c netem" $hasNetem $q
    if ($hasNetem -and $ExpectedLossPct -ge 0) {
        $m = [regex]::Match($q, 'loss\s+([0-9.]+)%')
        $loss = if ($m.Success) { [double]$m.Groups[1].Value } else { 0 }
        Add-Check 'PF-2' "$c loss" ($loss -eq $ExpectedLossPct) "expected $ExpectedLossPct%, got $loss%"
    }
    if ($hasNetem -and $ExpectedDelayMs.ContainsKey($c)) {
        $m = [regex]::Match($q, 'delay\s+([0-9.]+)ms')
        $delay = if ($m.Success) { [double]$m.Groups[1].Value } else { -1 }
        Add-Check 'PF-2' "$c delay" ($delay -eq [double]$ExpectedDelayMs[$c]) "expected $($ExpectedDelayMs[$c])ms, got ${delay}ms"
    }
}

# PF-3
if ($ExpectInjectArmed) {
    $logs = (docker logs $InjectContainer 2>&1) -join "`n"
    $armed = $logs -match '\[FAULT INJECTOR ARMED\]'
    $disarmed = $logs -match '\[FAULT INJECTOR DISARMED\]'
    Add-Check 'PF-3' $InjectContainer ($armed -and -not $disarmed) "ARMED=$armed DISARMED=$disarmed"
}

# PF-4
if ($CheckCleanBaseline) {
    $tips = @()
    for ($i = 0; $i -lt $HostPorts.Count; $i++) {
        try {
            $bc = Invoke-RestMethod -Uri "http://localhost:$($HostPorts[$i])/blockchain" -TimeoutSec 10
            $blocks = $bc.blockchain.blocks
            $tips += "$($blocks.Count):$($blocks[-1].hash)"
        } catch { $tips += "error:$($_.Exception.Message)" }
    }
    $sameTip = (@($tips | Select-Object -Unique).Count -eq 1) -and -not ($tips[0] -like 'error:*')
    Add-Check 'PF-4' 'chain tips' $sameTip ($tips -join ' | ')
    foreach ($c in $Containers) {
        $n = @((docker logs $c 2>&1) | Select-String -SimpleMatch 'AppHash divergence').Count
        Add-Check 'PF-4' "$c divergence" ($n -eq 0) "AppHash divergence lines: $n"
    }
}

if ($OutFile) {
    $dir = Split-Path -Parent $OutFile
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
    $report | ConvertTo-Json -Depth 6 | Out-File -Encoding utf8 $OutFile
    Write-Host "  report: $OutFile"
}
if ($report.passed) { Write-Host 'Preflight PASSED'; exit 0 } else { Write-Host 'Preflight FAILED - do not use this run'; exit 1 }
