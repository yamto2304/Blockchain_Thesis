# run_all_experiments.ps1
# Chay toan bo 7 thuc nghiem (RQ1-RQ7) x N lan de lay so lieu thong ke
# Su dung: cd e:\Blockchain\conf\blockchain_conf; .\test\benchmark\run_all_experiments.ps1 -Runs 20

param(
    [int]$Runs = 20
)

$ErrorActionPreference = "Stop"
$GlobalStart = Get-Date

$BenchDir    = "test\benchmark"
$ResultsRoot = "test\benchmark\results"

# --- Danh sach thi nghiem ---------------------------------------------------
$experiments = @(
    @{ Id="RQ1"; File="rq1_consensus_latency.js";  Desc="Consensus Latency Distribution" },
    @{ Id="RQ2"; File="rq2_throughput.js";          Desc="Throughput Scaling (TPS)" },
    @{ Id="RQ3"; File="rq3_crypto_overhead.js";     Desc="Cryptographic Overhead (OTA)" },
    @{ Id="RQ4"; File="rq4_cs_handoff.js";          Desc="CS Handoff Authentication Latency" },
    @{ Id="RQ5"; File="rq5_cs_convergence.js";      Desc="CS Convergence (New Node)" },
    @{ Id="RQ6"; File="rq6_slashing.js";            Desc="Slashing Protocol - Fraud Detection" },
    @{ Id="RQ7"; File="rq7_monotonic_invariant.js"; Desc="Monotonic Invariant Completeness" }
)

Write-Host ""
Write-Host ("=" * 70) -ForegroundColor Cyan
Write-Host ("  PoC-BFT Experiment Suite -- RQ1-RQ7  x  {0} Runs" -f $Runs) -ForegroundColor Cyan
Write-Host ("=" * 70) -ForegroundColor Cyan
Write-Host ("  Start: {0}" -f $GlobalStart.ToString("yyyy-MM-dd HH:mm:ss"))
Write-Host ""

# --- Grand summary: [RQ][Run] = PASS/FAIL -----------------------------------
$GrandSummary = @{}
foreach ($exp in $experiments) { $GrandSummary[$exp.Id] = @() }

# =============================================================================
for ($run = 1; $run -le $Runs; $run++) {

    $RunStart = Get-Date
    $RunStamp = $RunStart.ToString("yyyyMMdd_HHmmss")
    $RunId    = "run_{0:D2}" -f $run
    $LogDir   = "$ResultsRoot\${RunId}_${RunStamp}"
    New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

    Write-Host ""
    Write-Host ("-" * 70) -ForegroundColor DarkCyan
    Write-Host ("  [{0}/{1}]  Folder: {2}" -f $run, $Runs, $LogDir) -ForegroundColor Cyan
    Write-Host ("-" * 70) -ForegroundColor DarkCyan

    foreach ($exp in $experiments) {
        $logFile  = "$LogDir\$($exp.Id)_result.txt"
        $jsonFile = "$LogDir\$($exp.Id)_metrics.json"

        Write-Host ("    [{0}] {1} ... " -f $exp.Id, $exp.Desc) -NoNewline -ForegroundColor Yellow

        $t0 = Get-Date
        try {
            $env:BENCH_JSON_OUT = $jsonFile
            $output  = node "$BenchDir\$($exp.File)" 2>&1
            $t1      = Get-Date
            $elapsed = [math]::Round(($t1 - $t0).TotalSeconds, 2)

            $output | Out-File -FilePath $logFile -Encoding UTF8
            $GrandSummary[$exp.Id] += [PSCustomObject]@{ Run=$run; Status="PASS"; Time=$elapsed }
            Write-Host ("OK ({0}s)" -f $elapsed) -ForegroundColor Green
        } catch {
            $t1      = Get-Date
            $elapsed = [math]::Round(($t1 - $t0).TotalSeconds, 2)
            "ERROR: $_" | Out-File -FilePath $logFile -Encoding UTF8
            $GrandSummary[$exp.Id] += [PSCustomObject]@{ Run=$run; Status="FAIL"; Time=$elapsed }
            Write-Host ("FAIL ({0}s)" -f $elapsed) -ForegroundColor Red
        } finally {
            Remove-Item Env:\BENCH_JSON_OUT -ErrorAction SilentlyContinue
        }
    }
}

# --- Tong ket ----------------------------------------------------------------
$GlobalEnd  = Get-Date
$TotalSecs  = [math]::Round(($GlobalEnd - $GlobalStart).TotalSeconds, 1)

Write-Host ""
Write-Host ("=" * 70) -ForegroundColor Cyan
Write-Host ("  GRAND SUMMARY  ({0} Runs Completed)" -f $Runs) -ForegroundColor Cyan
Write-Host ("=" * 70) -ForegroundColor Cyan

foreach ($exp in $experiments) {
    $rows  = $GrandSummary[$exp.Id]
    $pass  = ($rows | Where-Object { $_.Status -eq "PASS" }).Count
    $fail  = ($rows | Where-Object { $_.Status -eq "FAIL" }).Count
    $times = $rows | Where-Object { $_.Status -eq "PASS" } | Select-Object -ExpandProperty Time
    if ($times.Count -gt 0) {
        $avg = [math]::Round(($times | Measure-Object -Average).Average, 2)
        $min = [math]::Round(($times | Measure-Object -Minimum).Minimum, 2)
        $max = [math]::Round(($times | Measure-Object -Maximum).Maximum, 2)
        $timeInfo = "avg={0}s  min={1}s  max={2}s" -f $avg, $min, $max
    } else {
        $timeInfo = "no data"
    }
    $color = if ($fail -eq 0) { "Green" } else { "Red" }
    Write-Host ("  {0}  PASS={1}/{2}  FAIL={3}  | {4}" -f `
        $exp.Id.PadRight(4), $pass, $Runs, $fail, $timeInfo) -ForegroundColor $color
}

Write-Host ""
Write-Host ("  Total wall time : {0}s" -f $TotalSecs)
Write-Host ("  Results root    : {0}" -f $ResultsRoot)
Write-Host ("=" * 70) -ForegroundColor Cyan
Write-Host ""

# --- Ve bieu do thong ke -----------------------------------------------------
Write-Host "  Generating statistical charts..." -ForegroundColor Cyan
$plotScript = "$BenchDir\plot_results.py"
if (Test-Path $plotScript) {
    try {
        python $plotScript --results-dir $ResultsRoot --runs $Runs
        Write-Host ("  Charts saved to: {0}\charts\" -f $ResultsRoot) -ForegroundColor Green
    } catch {
        Write-Host ("  [WARN] Plot failed: {0}" -f $_) -ForegroundColor Yellow
        Write-Host "  Make sure Python + matplotlib is installed: pip install matplotlib numpy" -ForegroundColor Yellow
    }
} else {
    Write-Host "  [WARN] plot_results.py not found -- skipping charts." -ForegroundColor Yellow
}
Write-Host ""
