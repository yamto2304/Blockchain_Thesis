# analyze-tn3.ps1
# Phân tích kết quả TN3

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "TN3 - Results Analysis" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

$profiles = @("baseline", "vehicular-ideal", "vehicular-realistic", "vehicular-stressed")
$results = @{}

foreach ($p in $profiles) {
    $logFile = "logs/$($p)/node1_latency.log"
    if (-not (Test-Path $logFile)) {
        Write-Host "⚠️  No log file for $p" -ForegroundColor Yellow
        continue
    }

    $latencies = @()
    Get-Content $logFile | ForEach-Object {
        if ($_ -match "latency=(\d+)ms") {
            $latencies += [int]$Matches[1]
        }
    }

    if ($latencies.Count -eq 0) {
        Write-Host "⚠️  No latency data for $p" -ForegroundColor Yellow
        continue
    }

    $latencies = $latencies | Sort-Object
    $n = $latencies.Count
    $mean = ($latencies | Measure-Object -Average).Average
    $p50 = $latencies[[math]::Floor($n * 0.5)]
    $p95 = $latencies[[math]::Floor($n * 0.95)]
    $p99 = $latencies[[math]::Floor($n * 0.99)]
    $max = $latencies[-1]
    $min = $latencies[0]

    $results[$p] = @{
        samples = $n
        mean = [math]::Round($mean, 2)
        p50 = $p50
        p95 = $p95
        p99 = $p99
        min = $min
        max = $max
    }
}

# Hiển thị bảng
Write-Host "`n=== Latency Results (ms) ===" -ForegroundColor Cyan
Write-Host ("{0,-20} {1,8} {2,8} {3,8} {4,8} {5,8} {6,8}" -f "Profile", "Samples", "Mean", "p50", "p95", "p99", "Max")
Write-Host ("{0,-20} {1,8} {2,8} {3,8} {4,8} {5,8} {6,8}" -f ("-"*20), ("-"*8), ("-"*8), ("-"*8), ("-"*8), ("-"*8), ("-"*8))

foreach ($p in $profiles) {
    if ($results.ContainsKey($p)) {
        $r = $results[$p]
        Write-Host ("{0,-20} {1,8} {2,8} {3,8} {4,8} {5,8} {6,8}" -f $p, $r.samples, $r.mean, $r.p50, $r.p95, $r.p99, $r.max)
    }
}

# Lưu kết quả
$results | ConvertTo-Json | Out-File "results/aggregated.json" -Encoding utf8
Write-Host "`n✅ Results saved to results/aggregated.json" -ForegroundColor Green