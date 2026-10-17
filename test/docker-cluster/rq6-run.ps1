# =============================================================================
# RQ6 / RQ1-Extended — Kill-Primary Fault Tolerance Harness  (v5)
# =============================================================================
#
# Bugfix (2026-08-30, v4 -> v5):
#   - v4 only ran ONE trial per invocation and required two interactive
#     Read-Host confirmations, so it could not produce the mean +/- std the
#     paper's Table IV needs. Added -Repeats (loops the whole kill/measure/
#     restart cycle N times); the run is now fully non-interactive (no
#     confirmation prompts at all - see next bugfix note) so a batch of
#     runs can be scripted unattended without a -Force flag.
#   - (2026-08-30, second pass) Removed both Read-Host confirmations
#     entirely instead of gating them behind -Force: the kill now always
#     proceeds automatically, 5s after the primary is detected (a fixed
#     settle delay so the pre-kill state is stable and comparable across
#     trials - the delay itself is NOT counted in RecoverySeconds, the
#     clock starts at the actual `docker kill` call). The post-kill restart
#     was already unconditional in v5 (no prompt there either) - it now
#     also runs immediately with no delay-then-ask step, straight into
#     Wait-ClusterReady so the next trial in a -Repeats batch can start as
#     soon as the cluster has reformed.
#   - v4's "recovery time" was never actually measured: SettleSeconds was a
#     fixed sleep duration supplied as a PARAMETER, then echoed back
#     unchanged into the CSV's SettleSeconds column - so every row simply
#     reported whatever number was passed in (120 by default), not a
#     measurement. Replaced with an actual poll loop that watches survivor
#     logs from the moment of the kill and records the wall-clock time to
#     the FIRST post-kill "COMMITTED! Block N" from any survivor - this is
#     the real "elapsed time between container termination and resumption
#     of block commitment" the Method paragraph asks for. -SettleSeconds is
#     kept only as the poll TIMEOUT (max time to wait before giving up).
#   - v4's Step 4 fetched survivor logs with `--tail 500`. Under sustained
#     transaction load, 500 lines can be entirely normal block-commit
#     chatter produced AFTER the actual "VIEW-CHANGE COMMITTED" line, which
#     then falls outside the tail window - this is almost certainly why the
#     one real run so far recorded ViewChangeOccurred=False while still
#     reporting a NewPrimary different from the killed node (the NewPrimary
#     came from a separate, coarser "isPrimary=true" status line that
#     survives truncation better). Fixed by fetching logs with
#     `--since <kill time>` instead, which captures everything regardless
#     of volume.
#   - Added: ViewChangeCount (not just a boolean), split into
#     ViewChangeTimeoutInduced / ViewChangeFailureInduced by looking for a
#     preceding "REJECT-TRIGGERED VIEW-CHANGE" line for the same view
#     transition (failure-induced = a bad proposal was rejected;
#     timeout-induced = the default, since killing a container produces no
#     app-level fault to reject, only silence).
#   - Added: DoubleFinalizeBlock detection - counts
#     "[ExecutionEngine] Block #N finalized" occurrences per block number on
#     each survivor; flags any block number that was finalized more than
#     once on the same node, which is exactly the live C2 violation the
#     Method paragraph's fourth measurement asks about.
#   - Removed throughput before/after measurement - out of scope per
#     project owner (2026-08-30); it added a instrumentation dependency
#     (transaction-rate polling) without being needed for the paper's
#     current claims. If you need it back, hook it in where "Throughput"
#     used to be recorded in v4's $record object.
#   - All per-trial rows are still written to individual CSVs (one per
#     trial, same naming pattern as v4) AND aggregated into one
#     timestamped summary CSV + JSON at the end of the run
#     (rq6_summary_<timestamp>.{csv,json}), matching the same
#     "timestamped output file" convention used by analyze-c4-experiment.ps1
#     so repeated batches don't overwrite each other's aggregate results.
#
# Use:
#   .\rq6-run.ps1                                   # 1 trial, fully automatic
#   .\rq6-run.ps1 -Repeats 10                       # 10 unattended trials
#   .\rq6-run.ps1 -KillNode pbft-node3 -Repeats 10 -SettleSeconds 60

[CmdletBinding()]
param(
    [string]$KillNode       = "",
    [int]$SettleSeconds     = 180,   # now a POLL TIMEOUT, not a fixed sleep - see header
    [string]$ResultsDir     = "",
    [int]$Repeats           = 1
    # No -Force switch: the run is always non-interactive (see header).
)

$ErrorActionPreference = "Stop"

# --- UTF-8 output ------------------------------------------------------------
try { $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

# --- ResultsDir resolution ----------------------------------------------------
if ([string]::IsNullOrEmpty($ResultsDir)) { $ResultsDir = ".\results" }
$resolvedPath = Resolve-Path $ResultsDir -ErrorAction SilentlyContinue
if ($resolvedPath) {
    $ResultsDir = [System.IO.Path]::GetFullPath($resolvedPath)
} else {
    $ResultsDir = [System.IO.Path]::GetFullPath($ResultsDir)
}
if (-not (Test-Path $ResultsDir)) {
    New-Item -ItemType Directory -Path $ResultsDir -Force | Out-Null
}

# --- Helpers -----------------------------------------------------------------
function Strip-Ansi([string]$s) {
    if (-not $s) { return $s }
    return ($s -replace "`e\[[0-9;]*m", '')
}

function Parse-LogTime([string]$line) {
    $clean = Strip-Ansi $line
    if ($clean -match '^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\]') {
        $ts = $Matches[1]
        try {
            return [datetime]::ParseExact($ts, "yyyy-MM-dd HH:mm:ss",
                   [System.Globalization.CultureInfo]::InvariantCulture,
                   [System.Globalization.DateTimeStyles]::AssumeUniversal -bor
                   [System.Globalization.DateTimeStyles]::AdjustToUniversal)
        } catch {}
        try {
            return [datetime]::ParseExact($ts, "yyyy-MM-dd HH:mm:ss", $null)
        } catch {}
    }
    return $null
}

function To-DockerSince([datetime]$dt) {
    return $dt.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
}

function Get-ContainerLogsSafe {
    # NOTE: docker container logs merges the container's stderr (used by logError()/
    # console.error() in the app, e.g. WATCHDOG FIRED lines) into this call via 2>&1.
    # With the script-wide $ErrorActionPreference = "Stop", PowerShell promotes each
    # merged stderr line into a terminating exception the instant it's produced -
    # which previously made this function throw right when a watchdog/error log
    # appeared, i.e. exactly the events we need to see. Relax EAP locally so
    # stderr is captured as plain text instead of blowing up the try block.
    #
    # v5: prefer -SinceArg over -Tail whenever both are given - see header
    # comment on why --tail truncation was hiding real events under load.
    param(
        [string]$ContainerName,
        [string]$SinceArg = $null,
        [int]$Tail = 0
    )
    $maxRetries = 3
    $retryDelay = 2
    $output = $null

    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        for ($i = 1; $i -le $maxRetries; $i++) {
            try {
                if ($SinceArg) {
                    $output = docker container logs $ContainerName --since="$SinceArg" 2>&1
                } elseif ($Tail -gt 0) {
                    $output = docker container logs $ContainerName --tail $Tail 2>&1
                } else {
                    $output = docker container logs $ContainerName 2>&1
                }
                return $output
            } catch {
                if ($i -eq $maxRetries) {
                    throw "Failed to get logs from $ContainerName after $maxRetries attempts"
                }
                Start-Sleep -Seconds $retryDelay
            }
        }
        return $null
    } finally {
        $ErrorActionPreference = $prevEAP
    }
}

function Find-PrimaryNode {
    Write-Host "  Detecting primary node..." -ForegroundColor Cyan

    $primaryNodes = @()
    $allNodes = @("pbft-node1","pbft-node2","pbft-node3","pbft-node4")
    $runningNodes = @()

    foreach ($n in $allNodes) {
        $status = docker container ls --filter "name=$n" --format "{{.Status}}" 2>$null
        if ($status) {
            $runningNodes += $n
        }
    }

    if ($runningNodes.Count -lt 3) {
        Write-Host "  Less than 3 nodes running!" -ForegroundColor Red
        return $null
    }

    foreach ($n in $runningNodes) {
        try {
            $logs = Get-ContainerLogsSafe -ContainerName $n -Tail 300
            if ($logs) {
                $logString = $logs | Out-String
                if ($logString -match 'isPrimary=true') {
                    Write-Host "  $n : isPrimary=true (PRIMARY)" -ForegroundColor Green
                    $primaryNodes += $n
                }
                if ($logString -match 'isPrimary=false') {
                    Write-Host "  $n : isPrimary=false (REPLICA)" -ForegroundColor Gray
                }
            }
        } catch {
            Write-Host "  Error checking $n" -ForegroundColor DarkYellow
        }
    }

    if ($primaryNodes.Count -eq 0) {
        Write-Host "  No isPrimary=true found, checking heartbeat patterns..." -ForegroundColor Yellow
        $heartbeatCounts = @{}
        foreach ($n in $runningNodes) {
            try {
                $logs = Get-ContainerLogsSafe -ContainerName $n -Tail 100
                if ($logs) {
                    $logString = $logs | Out-String
                    $heartbeatOut = $logString | Select-String "Sending HEARTBEAT|HEARTBEAT epochMs" | Measure-Object
                    $heartbeatCounts[$n] = $heartbeatOut.Count
                }
            } catch {}
        }
        if ($heartbeatCounts.Count -gt 0) {
            $maxHeartbeat = ($heartbeatCounts.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 1)
            Write-Host "  Primary hint from heartbeats: $($maxHeartbeat.Key)" -ForegroundColor Yellow
            return $maxHeartbeat.Key
        }
        return $null
    }

    return $primaryNodes[0]
}

function Wait-ClusterReady {
    # Polls until all 4 pbft-node* containers are Up AND at least one of
    # them is logging isPrimary=true, so the next trial in a -Repeats batch
    # starts from a clean, fully-formed cluster rather than mid-restart.
    param([int]$TimeoutSeconds = 60)
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $allNodes = @("pbft-node1","pbft-node2","pbft-node3","pbft-node4")
        $upCount = 0
        foreach ($n in $allNodes) {
            $status = docker container ls --filter "name=$n" --filter "status=running" --format "{{.Names}}" 2>$null
            if ($status) { $upCount += 1 }
        }
        if ($upCount -eq 4) {
            $primary = Find-PrimaryNode
            if ($primary) { return $true }
        }
        Start-Sleep -Seconds 2
    }
    return $false
}

# --- Recovery-time measurement (v5) ------------------------------------------
function Wait-ForRecoveryCommit {
    # Polls survivor logs (via --since the kill time) every $PollSeconds
    # until any survivor logs a "COMMITTED! Block N" event, and returns the
    # elapsed wall-clock seconds from $KillAt to that first observed commit.
    # This is the real "elapsed time between container termination and
    # resumption of block commitment by the remaining quorum" the Method
    # paragraph asks for - not a fixed sleep.
    param(
        [datetime]$KillAt,
        [string[]]$Survivors,
        [int]$TimeoutSeconds,
        [int]$PollSeconds = 2
    )
    $sinceArg = To-DockerSince $KillAt
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        foreach ($s in $Survivors) {
            try {
                $logs = Get-ContainerLogsSafe -ContainerName $s -SinceArg $sinceArg
                if ($logs) {
                    $logString = $logs | Out-String
                    if ($logString -match 'COMMITTED! Block (\d+) committed\. view=(\d+), seq=(\d+)') {
                        $elapsed = ((Get-Date) - $KillAt).TotalSeconds
                        return [PSCustomObject]@{
                            RecoverySeconds = [math]::Round($elapsed, 2)
                            FirstBlock      = [int]$Matches[1]
                            Node            = $s
                            TimedOut        = $false
                        }
                    }
                }
            } catch {}
        }
        Start-Sleep -Seconds $PollSeconds
    }
    return [PSCustomObject]@{
        RecoverySeconds = $null
        FirstBlock      = $null
        Node            = $null
        TimedOut        = $true
    }
}

function Get-ViewChangeEvents {
    # Scans one survivor's since-kill log text and returns every
    # "VIEW-CHANGE COMMITTED: view X -> Y" transition, classified as
    # failure-induced if a "REJECT-TRIGGERED VIEW-CHANGE" line proposing the
    # same X -> Y transition appears earlier in the same text, else
    # timeout-induced (the expected case for a plain container kill, which
    # produces silence rather than a rejected proposal).
    param([string]$LogText)
    $events = @()
    if (-not $LogText) { return $events }

    $rejectTransitions = New-Object System.Collections.Generic.HashSet[string]
    foreach ($m in [regex]::Matches($LogText, 'REJECT-TRIGGERED VIEW-CHANGE.*?proposing view (\d+)\s*(?:->|\u2192)\s*(\d+)')) {
        $rejectTransitions.Add("$($m.Groups[1].Value)->$($m.Groups[2].Value)") | Out-Null
    }

    foreach ($m in [regex]::Matches($LogText, 'VIEW-CHANGE COMMITTED:\s*view\s*(\d+)\s*(?:->|\u2192)\s*(\d+)')) {
        $key = "$($m.Groups[1].Value)->$($m.Groups[2].Value)"
        $events += [PSCustomObject]@{
            fromView         = [int]$m.Groups[1].Value
            toView           = [int]$m.Groups[2].Value
            failureInduced   = $rejectTransitions.Contains($key)
        }
    }
    return $events
}

function Get-DoubleFinalizeBlocks {
    # Counts "[ExecutionEngine] Block #N finalized" occurrences per block
    # number in one node's since-kill log text. Any N finalized more than
    # once ON THE SAME NODE is a live C2 violation (fcommit invoked twice
    # for the same block height) - static mutation testing cannot catch
    # this because it only fires under a real view-change race.
    param([string]$LogText)
    $counts = @{}
    if (-not $LogText) { return @() }
    foreach ($m in [regex]::Matches($LogText, '\[ExecutionEngine\] Block #(\d+) finalized')) {
        $n = [int]$m.Groups[1].Value
        if (-not $counts.ContainsKey($n)) { $counts[$n] = 0 }
        $counts[$n] += 1
    }
    return @($counts.GetEnumerator() | Where-Object { $_.Value -gt 1 } | ForEach-Object {
        [PSCustomObject]@{ block = $_.Key; count = $_.Value }
    })
}

# --- One kill/measure/restart trial ------------------------------------------
function Invoke-KillTrial {
    param(
        [string]$KillNode,
        [int]$SettleSeconds,
        [string]$ResultsDir,
        [int]$TrialIndex
    )

    Write-Host ""
    Write-Host "=================== RQ6 KILL-PRIMARY TRIAL $TrialIndex ===================" -ForegroundColor Cyan

    Write-Host "[Step 0] Cluster status:" -ForegroundColor Yellow
    docker container ls --format "{{.Names}}: {{.Status}}" | Select-String "pbft-node" | ForEach-Object { Write-Host "  $_" }

    Write-Host "[Step 1] Detecting primary node..." -ForegroundColor Yellow
    $detectedPrimary = Find-PrimaryNode
    if (-not $detectedPrimary) {
        Write-Host "  Cannot detect primary node - skipping trial." -ForegroundColor Red
        return $null
    }
    Write-Host "  Primary node detected: $detectedPrimary" -ForegroundColor Green

    $trialKillNode = $KillNode
    if ([string]::IsNullOrEmpty($trialKillNode)) {
        $trialKillNode = $detectedPrimary
        Write-Host "  Auto-selected primary for kill: $trialKillNode" -ForegroundColor Yellow
    } elseif ($trialKillNode -ne $detectedPrimary) {
        Write-Host "  You specified $trialKillNode but primary is $detectedPrimary - killing $trialKillNode as specified (non-interactive, no override)." -ForegroundColor Yellow
    }

    # Fully non-interactive: no confirmation prompts. A fixed 5s settle delay
    # after primary detection gives the cluster a moment to finish any
    # in-flight round before the kill, so the pre-kill state is stable and
    # comparable across trials. The recovery-time clock ($killAt) is started
    # only AFTER this delay, right at the actual `docker kill` call - the
    # delay itself is not part of the measured recovery time.
    Write-Host "  Waiting 5s settle delay before kill..." -ForegroundColor DarkGray
    Start-Sleep -Seconds 5

    $survivors = @("pbft-node1","pbft-node2","pbft-node3","pbft-node4") | Where-Object { $_ -ne $trialKillNode }

    $killAt = Get-Date
    Write-Host "[Step 2] Killing $trialKillNode at $($killAt.ToString('HH:mm:ss.fff'))..." -ForegroundColor Yellow
    docker kill $trialKillNode 2>&1 | Write-Host
    Start-Sleep -Seconds 2

    Write-Host "[Step 3] Polling survivors for the first post-kill commit (timeout ${SettleSeconds}s)..." -ForegroundColor Yellow
    $recovery = Wait-ForRecoveryCommit -KillAt $killAt -Survivors $survivors -TimeoutSeconds $SettleSeconds
    if ($recovery.TimedOut) {
        Write-Host "  NO commit observed from any survivor within ${SettleSeconds}s - treat as a stall for this trial." -ForegroundColor Red
    } else {
        Write-Host "  Recovered in $($recovery.RecoverySeconds)s - first post-kill commit: Block $($recovery.FirstBlock) on $($recovery.Node)" -ForegroundColor Green
    }

    Write-Host "[Step 4] Collecting view-change and double-commit evidence (since kill, all survivors)..." -ForegroundColor Yellow
    $sinceArg = To-DockerSince $killAt
    $allViewChanges = @()
    $allDoubleCommits = @()
    $newPrimary = $null
    foreach ($s in $survivors) {
        $logs = Get-ContainerLogsSafe -ContainerName $s -SinceArg $sinceArg
        $logString = if ($logs) { $logs | Out-String } else { "" }

        $allViewChanges += Get-ViewChangeEvents -LogText $logString
        $dbl = Get-DoubleFinalizeBlocks -LogText $logString
        foreach ($d in $dbl) { $allDoubleCommits += [PSCustomObject]@{ node = $s; block = $d.block; count = $d.count } }

        if (-not $newPrimary -and $logString -match 'isPrimary=true') { $newPrimary = $s }
    }

    $viewChangeCount           = $allViewChanges.Count
    $viewChangeFailureInduced  = @($allViewChanges | Where-Object { $_.failureInduced }).Count
    $viewChangeTimeoutInduced  = $viewChangeCount - $viewChangeFailureInduced
    $viewChangeOccurred        = $viewChangeCount -gt 0
    $doubleCommitDetected      = $allDoubleCommits.Count -gt 0

    if ($viewChangeOccurred) {
        Write-Host "  VIEW-CHANGE occurred: count=$viewChangeCount (timeout-induced=$viewChangeTimeoutInduced, failure-induced=$viewChangeFailureInduced)" -ForegroundColor Green
    } else {
        Write-Host "  NO VIEW-CHANGE observed in survivor logs since the kill." -ForegroundColor Red
    }
    if ($doubleCommitDetected) {
        Write-Host "  DOUBLE-COMMIT DETECTED (live C2 violation): $($allDoubleCommits | ConvertTo-Json -Compress)" -ForegroundColor Red
    } else {
        Write-Host "  No double-commit detected." -ForegroundColor Green
    }

    $csvPath = Join-Path $ResultsDir "rq6_kill_$($trialKillNode)_$(Get-Date -Format 'yyyyMMdd_HHmmss').csv"
    $record = [PSCustomObject]@{
        Timestamp_UTC             = To-DockerSince $killAt
        Timestamp_Local           = $killAt.ToString('yyyy-MM-dd HH:mm:ss.fff')
        TrialIndex                = $TrialIndex
        KilledContainer           = $trialKillNode
        PreKillPrimary            = $detectedPrimary
        RecoverySeconds           = $recovery.RecoverySeconds
        RecoveryTimedOut          = $recovery.TimedOut
        SettleSecondsTimeout      = $SettleSeconds
        ViewChangeOccurred        = $viewChangeOccurred
        ViewChangeCount           = $viewChangeCount
        ViewChangeTimeoutInduced  = $viewChangeTimeoutInduced
        ViewChangeFailureInduced  = $viewChangeFailureInduced
        NewPrimary                = if ($newPrimary) { $newPrimary } else { "" }
        DoubleCommitDetected      = $doubleCommitDetected
        DoubleCommitDetails       = if ($doubleCommitDetected) { ($allDoubleCommits | ConvertTo-Json -Compress) } else { "" }
        Survivors                 = ($survivors -join ';')
    }
    $record | Export-Csv -Path $csvPath -NoTypeInformation -Encoding UTF8
    Write-Host "  Trial result saved to: $csvPath" -ForegroundColor Green

    Write-Host "[Step 5] Restarting $trialKillNode and waiting for cluster to re-form..." -ForegroundColor Yellow
    docker start $trialKillNode 2>&1 | Write-Host
    $ready = Wait-ClusterReady -TimeoutSeconds 60
    if (-not $ready) {
        Write-Host "  WARNING: cluster did not report 4/4 up + a detectable primary within 60s after restart." -ForegroundColor Red
    }

    return $record
}

# --- MAIN SCRIPT -------------------------------------------------------------
Write-Host ""
Write-Host "=================== RQ6 KILL-PRIMARY RUN v5 ==================" -ForegroundColor Cyan
Write-Host "Repeats        : $Repeats"
Write-Host "SettleSeconds  : $SettleSeconds s (poll timeout, not a fixed sleep)"
Write-Host "ResultsDir     : $ResultsDir"
Write-Host "Started at     : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff')"

$allTrials = @()
for ($i = 1; $i -le $Repeats; $i++) {
    $rec = Invoke-KillTrial -KillNode $KillNode -SettleSeconds $SettleSeconds -ResultsDir $ResultsDir -TrialIndex $i
    if ($rec) { $allTrials += $rec }
}

if ($allTrials.Count -eq 0) {
    Write-Host ""
    Write-Host "No trials completed - nothing to summarise." -ForegroundColor Red
    exit 1
}

# --- Aggregate summary (timestamped, does not overwrite past summaries) -----
function Get-Stats {
    param([double[]]$Values)
    $v = @($Values | Where-Object { $null -ne $_ })
    if ($v.Count -eq 0) { return [PSCustomObject]@{ n = 0; meanMs = $null; stdMs = $null } }
    $mean = ($v | Measure-Object -Average).Average
    $std  = [math]::Sqrt((($v | ForEach-Object { [math]::Pow($_ - $mean, 2) } | Measure-Object -Sum).Sum) / $v.Count)
    return [PSCustomObject]@{ n = $v.Count; mean = [math]::Round($mean, 3); std = [math]::Round($std, 3) }
}

$recoveryStats   = Get-Stats -Values ($allTrials | Where-Object { -not $_.RecoveryTimedOut } | ForEach-Object { [double]$_.RecoverySeconds })
$viewChangeStats = Get-Stats -Values ($allTrials | ForEach-Object { [double]$_.ViewChangeCount })
$timeoutStats    = Get-Stats -Values ($allTrials | ForEach-Object { [double]$_.ViewChangeTimeoutInduced })
$failureStats    = Get-Stats -Values ($allTrials | ForEach-Object { [double]$_.ViewChangeFailureInduced })
$stalledTrials   = @($allTrials | Where-Object { $_.RecoveryTimedOut }).Count
$doubleCommitTrials = @($allTrials | Where-Object { $_.DoubleCommitDetected }).Count

$summaryTimestamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$summaryCsvPath  = Join-Path $ResultsDir "rq6_summary_${summaryTimestamp}.csv"
$summaryJsonPath = Join-Path $ResultsDir "rq6_summary_${summaryTimestamp}.json"

$allTrials | Export-Csv -Path $summaryCsvPath -NoTypeInformation -Encoding UTF8

$summary = [PSCustomObject]@{
    trials                  = $allTrials.Count
    stalledTrials           = $stalledTrials
    doubleCommitTrials      = $doubleCommitTrials
    recoverySecondsStats    = $recoveryStats
    viewChangeCountStats    = $viewChangeStats
    viewChangeTimeoutStats  = $timeoutStats
    viewChangeFailureStats  = $failureStats
    perTrial                = $allTrials
}
$summary | ConvertTo-Json -Depth 6 | Out-File $summaryJsonPath -Encoding utf8

Write-Host ""
Write-Host "=================== RQ6 BATCH SUMMARY ($($allTrials.Count) trials) ===================" -ForegroundColor Cyan
Write-Host ("  Recovery time (s): n={0} mean={1} std={2}  (stalled/timed-out trials excluded: {3})" -f $recoveryStats.n, $recoveryStats.mean, $recoveryStats.std, $stalledTrials)
Write-Host ("  View-change count per trial: mean={0} std={1}" -f $viewChangeStats.mean, $viewChangeStats.std)
Write-Host ("    of which timeout-induced:  mean={0} std={1}" -f $timeoutStats.mean, $timeoutStats.std)
Write-Host ("    of which failure-induced:  mean={0} std={1}" -f $failureStats.mean, $failureStats.std)
Write-Host ("  Double finalizeBlock at same height: {0} / {1} trials" -f $doubleCommitTrials, $allTrials.Count)
Write-Host ""
Write-Host "Saved: $summaryCsvPath" -ForegroundColor Green
Write-Host "Saved: $summaryJsonPath" -ForegroundColor Green
Write-Host ""
Write-Host "=================== RUN COMPLETE ===================" -ForegroundColor Cyan
