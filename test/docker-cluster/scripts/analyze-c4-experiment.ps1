# analyze-c4-experiment.ps1
# Analyze C4-extended results: FPR (natural), DDR (injected), detection latency.
#
# All comments are ASCII-only to avoid Windows PowerShell 5.1 encoding issues
# that misinterpret multi-byte UTF-8 chars (Vietnamese diacritics) and break
# the parser with a missing-brace error.
#
# Definitions:
#   FPR (natural) = false_positives / blocks_checked
#       false_positives = blocks flagged as mismatch across nodes (no fault injected)
#       blocks_checked  = total block indices polled via /database/appHash/:index
#
#   DDR (injected) = detected / injected
#       injected = runs where node1.log contains "FAULT INJECTED" line
#       detected = runs where >=1 "AppHash divergence epochMs=N" appears AFTER the
#                  injected epochMs (in any node's log)
#
#   pipelineLatencyMs = injectEpoch -> detectEpoch (wall-clock gap between the
#       fault being written into a block and *any* node's log line reporting
#       AppHash divergence). This is END-TO-END latency: it also includes the
#       time the primary spends waiting for the NEXT block to be proposed
#       (since the corrupted lastAppHash is only actually broadcast in that
#       next block's PRE-PREPARE), so it should NOT be reported as "the
#       algorithm's detection speed".
#
#   mechanismLatencyMs = parsed directly from `detectionLatencyMs=` inside every
#       "AppHash divergence" log line (pbftService.js: tReject - tReceipt, i.e.
#       time from PRE-PREPARE receipt to the internal digest-compare/reject
#       decision). This is the number that should be cited as the Section IV-D
#       detection mechanism's own latency (typically ~0-2ms) - it excludes
#       block-production cadence. A run typically re-triggers this check many
#       times (once per rejected PRE-PREPARE/HEARTBEAT while the Byzantine
#       primary keeps proposing), so ALL matching lines across ALL 4 node logs
#       are collected, not just the first one - taking only the first event
#       per run throws away most of the samples and understates n.
#
#   networkRecoveryTimeMs = time from detection (first "AppHash divergence"
#       log, epochMs-precision) until the network's liveness is restored,
#       whichever of these two milestones is reached first:
#         (a) ALL THREE honest nodes (node2, node3, node4) have logged
#             "COMMITTED! Block N" for some N past the divergent block - i.e.
#             the point at which the slowest of the three honest nodes has
#             caught up, not just the first one to commit; or
#         (b) a "VIEW-CHANGE COMMITTED" line appears (a new primary has been
#             elected) - this can happen before any new block is produced,
#             and still counts as liveness being restored (the cluster has a
#             working leader again, block production resumes right after).
#       Whichever milestone's timestamp is earlier is used, and which one it
#       was is recorded (networkRecoveryMilestone). Timestamps are parsed at
#       whole-second granularity (the container logs do not carry a ms-level
#       epochMs field on COMMITTED!/VIEW-CHANGE COMMITTED lines), so this
#       number is only as precise as +/-1s.
#
# Bugfix (2026-08-30, colleague review):
#   - Renamed/split `detectionLatency` into `pipelineLatency` + `mechanismLatency`
#     so the two are never confused again; both are kept (pipelineLatency answers
#     "how long did the user-visible symptom take to show up", mechanismLatency
#     answers "how fast is the appHash cross-check itself").
#   - Runs are now grouped by (delayMs, lossPct) to match the new sweep matrix
#     produced by run-c4-experiment.ps1 (results/.../delay{D}ms/loss{L}pct/...).
#     Falls back to lossPct-only grouping if no delay{D}ms folder is found in
#     the path (old flat runs, or -RunDir pointed at a pre-sweep result set).
#   - Surfaces honestChainHeight / recoveryTimeMs / recovered from each
#     result.json (written by run-c4-experiment.ps1 BEFORE `docker compose down`,
#     since after down there is no container left to query) so a run that
#     stalled forever at the injected block can be told apart from a run that
#     kept committing blocks afterwards, which used to look identical if you
#     only looked at blocksChecked.
#   - Added networkRecoveryTimeMs: parsed from COMMITTED! Block N logs in
#     node2/3/4, measuring time from detection to first honest commit after
#     divergence. This is the true "network liveness recovery time" for
#     Section IV-D evaluation.
#
# Use:
#   .\scripts\analyze-c4-experiment.ps1
#   .\scripts\analyze-c4-experiment.ps1 -RunDir "results/c4-extended/<ts>"

param(
    [string]$RunDir
)

$ErrorActionPreference = "Continue"

if (-not $RunDir) {
    $c4Root = "results/c4-extended"
    if (-not (Test-Path $c4Root)) {
        Write-Host "Not found $c4Root - run-c4-experiment.ps1 has not been executed yet." -ForegroundColor Red
        exit 1
    }
    $latest = Get-ChildItem -Path $c4Root -Directory | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $latest) {
        Write-Host "No runs in $c4Root." -ForegroundColor Red
        exit 1
    }
    $RunDir = $latest.FullName
    Write-Host "No -RunDir - using latest: $RunDir" -ForegroundColor DarkGray
}

if (-not (Test-Path $RunDir)) {
    Write-Host "RunDir does not exist: $RunDir" -ForegroundColor Red
    exit 1
}

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "C4-extended: Result analysis" -ForegroundColor Cyan
Write-Host "RunDir: $RunDir" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

# ----------------------------------------------------------------------
# Helper: pull delayMs (if present) and lossPct out of a scenario dir's path.
# Expected new layout: <RunDir>/delay{D}ms/loss{L}pct/{natural,injected}_rep{N}
# Falls back to old flat layout: <RunDir>/loss{L}pct/{natural,injected}_rep{N}
# (delayMs = $null in that case, and result.json's own delayMs field, if any,
# is preferred when available).
# ----------------------------------------------------------------------
function Get-DelayAndLossFromPath {
    param([System.IO.DirectoryInfo]$RepeatDir)
    $lossDir  = $RepeatDir.Parent
    $delayDir = if ($lossDir) { $lossDir.Parent } else { $null }

    $lossPct = $null
    if ($lossDir -and $lossDir.Name -match 'loss(\d+)pct') { $lossPct = [int]$Matches[1] }

    $delayMs = $null
    if ($delayDir -and $delayDir.Name -match 'delay(\d+)ms') { $delayMs = [int]$Matches[1] }

    return [PSCustomObject]@{ delayMs = $delayMs; lossPct = $lossPct }
}

function Read-ResultJson {
    param([string]$Path)
    if (-not (Test-Path $Path)) { return $null }
    $raw = [System.IO.File]::ReadAllText($Path)
    if ($raw.Length -gt 0 -and [int]$raw[0] -eq 0xFEFF) { $raw = $raw.Substring(1) }
    try { return $raw | ConvertFrom-Json } catch { return $null }
}

function Format-GroupKey {
    param($DelayMs, $LossPct)
    if ($null -eq $DelayMs) { return "loss=${LossPct}pct" }
    return "delay=${DelayMs}ms,loss=${LossPct}pct"
}

# ----------------------------------------------------------------------
# Helper: parse timestamp from log line
# ----------------------------------------------------------------------
function Get-TimestampFromLine {
    param([string]$Line)
    # Try to parse ISO format: 2026-08-30T10:15:30.123Z or similar
    if ($Line -match '\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z)?)\]?') {
        try {
            $ts = $Matches[1] -replace 'T', ' '
            return [DateTime]::ParseExact($ts, "yyyy-MM-dd HH:mm:ss.fff", [System.Globalization.CultureInfo]::InvariantCulture)
        } catch {
            try {
                return [DateTime]::ParseExact($Matches[1].Substring(0, 19), "yyyy-MM-dd HH:mm:ss", [System.Globalization.CultureInfo]::InvariantCulture)
            } catch { return $null }
        }
    }
    # Fallback: try to find any timestamp pattern
    if ($Line -match '(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})') {
        try {
            return [DateTime]::ParseExact($Matches[1], "yyyy-MM-dd HH:mm:ss", [System.Globalization.CultureInfo]::InvariantCulture)
        } catch { return $null }
    }
    return $null
}

# ----------------------------------------------------------------------
# Helper: parse block number from a COMMITTED! log line
# ----------------------------------------------------------------------
function Get-BlockNumberFromCommittedLine {
    param([string]$Line)
    if ($Line -match 'COMMITTED!\s+Block\s+(\d+)') {
        return [int]$Matches[1]
    }
    return $null
}

# ----------------------------------------------------------------------
# 1. FPR from natural runs (no inject) - per (delay, loss) level
# ----------------------------------------------------------------------
Write-Host ""
Write-Host "--- FPR (natural, no inject) per delay x loss level ---" -ForegroundColor Yellow

$naturalDirs = Get-ChildItem -Path $RunDir -Directory -Recurse |
    Where-Object { $_.Name -like "natural_rep*" }

$fprByGroup = @{}
if ($naturalDirs.Count -eq 0) {
    Write-Host "  (no natural_rep* runs found)" -ForegroundColor DarkGray
}

foreach ($d in $naturalDirs) {
    $resultFile = Join-Path $d.FullName "result.json"
    $r = Read-ResultJson -Path $resultFile
    if ($null -eq $r) { continue }

    $pathInfo = Get-DelayAndLossFromPath -RepeatDir $d
    $delayMs  = if ($null -ne $r.delayMs) { [int]$r.delayMs } else { $pathInfo.delayMs }
    $lossPct  = if ($null -ne $r.lossPct) { [int]$r.lossPct } else { $pathInfo.lossPct }
    $key = Format-GroupKey -DelayMs $delayMs -LossPct $lossPct

    if (-not $fprByGroup.ContainsKey($key)) {
        $fprByGroup[$key] = [PSCustomObject]@{
            delayMs               = $delayMs
            lossPct               = $lossPct
            repeats               = 0
            blocksChecked         = 0
            falsePositives        = 0
            fpr                   = $null
            honestChainHeightMean = $null
            honestChainHeightMin  = $null
            perRepeat             = @()
        }
    }
    $entry = $fprByGroup[$key]
    $entry.repeats        += 1
    $entry.blocksChecked  += [int]$r.blocksChecked
    $entry.falsePositives += [int]$r.naturalOrInjectedMismatches
    $perFpr = if ($r.blocksChecked -gt 0) {
        [double]$r.naturalOrInjectedMismatches / [double]$r.blocksChecked
    } else { $null }
    $entry.perRepeat += [PSCustomObject]@{
        repeat            = $r.repeat
        blocksChecked     = [int]$r.blocksChecked
        falsePositives    = [int]$r.naturalOrInjectedMismatches
        fpr               = $perFpr
        honestChainHeight = $r.honestChainHeight
    }
}

$fprRows = @()
foreach ($key in ($fprByGroup.Keys | Sort-Object)) {
    $e = $fprByGroup[$key]
    $e.fpr = if ($e.blocksChecked -gt 0) {
        [math]::Round([double]$e.falsePositives / [double]$e.blocksChecked, 6)
    } else { $null }
    # honestChainHeight mean/min at the group level, derived from the
    # per-repeat values already collected above (avoids keeping a second
    # duplicate accumulator array alongside perRepeat).
    $heightValues = @($e.perRepeat | Where-Object { $null -ne $_.honestChainHeight } | ForEach-Object { [double]$_.honestChainHeight })
    $e.honestChainHeightMean = if ($heightValues.Count -gt 0) { [math]::Round((($heightValues | Measure-Object -Average).Average), 2) } else { $null }
    $e.honestChainHeightMin  = if ($heightValues.Count -gt 0) { ($heightValues | Measure-Object -Minimum).Minimum } else { $null }
    $fprRows += $e
    Write-Host ("  delay={0}  loss={1}%  repeats={2}  blocksChecked={3}  falsePositives={4}  FPR={5}  honestChainHeight(mean/min)={6}/{7}" -f `
        $e.delayMs, $e.lossPct, $e.repeats, $e.blocksChecked, $e.falsePositives, $e.fpr, $e.honestChainHeightMean, $e.honestChainHeightMin)
}

# ----------------------------------------------------------------------
# 2. Detection latency from injected runs (pipeline + mechanism + network recovery)
# ----------------------------------------------------------------------
Write-Host ""
Write-Host "--- Detection latency (injected): pipeline vs mechanism vs network recovery ---" -ForegroundColor Yellow

function Get-EpochMsFromLine {
    param([string]$Line)
    if ($Line -match 'epochMs=(\d+)') {
        return [int64]$Matches[1]
    }
    return $null
}

function Get-MechanismLatencyMsFromLine {
    # Parses the pbftService.js in-line figure: `detectionLatencyMs=N` which is
    # tReject - tReceipt (PRE-PREPARE receipt -> reject decision), i.e. the
    # algorithm's own reaction time, NOT the block-production cadence.
    param([string]$Line)
    if ($Line -match 'detectionLatencyMs=(\d+)') {
        return [int64]$Matches[1]
    }
    return $null
}

# Helper: earliest COMMITTED! block strictly after a given block number, on a
# SINGLE node's log. Used as a building block by Get-AllThreeHonestCommitTime
# below - this alone is NOT "network recovered", since one honest node
# catching up says nothing about whether the other two did.
function Get-FirstCommitAfterBlockForNode {
    param([string]$LogPath, [int]$AfterBlock)
    if (-not (Test-Path $LogPath)) { return $null }
    $earliestTime = $null
    $lines = Select-String -Path $LogPath -Pattern "COMMITTED!\s+Block\s+(\d+)" -ErrorAction SilentlyContinue
    foreach ($l in $lines) {
        $blockNum = [int]$l.Matches[0].Groups[1].Value
        if ($blockNum -gt $AfterBlock) {
            $ts = Get-TimestampFromLine -Line $l.Line
            if ($null -ne $ts -and ($null -eq $earliestTime -or $ts -lt $earliestTime)) {
                $earliestTime = $ts
            }
        }
    }
    return $earliestTime
}

# Milestone (a): ALL THREE honest nodes have each committed some block past
# $AfterBlock. Returns the timestamp of whichever of the three catches up
# LAST (max of their individual earliest-qualifying-commit timestamps) - that
# is the actual moment cluster-wide liveness is restored, not just the first
# of the three to move. Returns $null if any of the three never commits again
# (chain stalled for that node within the captured log window).
function Get-AllThreeHonestCommitTime {
    param(
        [string]$DirPath,
        [int]$AfterBlock,
        [string[]]$HonestNodes = @("node2", "node3", "node4")
    )
    $perNodeTimes = @()
    foreach ($node in $HonestNodes) {
        $logPath = Join-Path $DirPath "${node}.log"
        $t = Get-FirstCommitAfterBlockForNode -LogPath $logPath -AfterBlock $AfterBlock
        if ($null -eq $t) { return $null }  # this honest node never caught up -> not all three
        $perNodeTimes += $t
    }
    return ($perNodeTimes | Measure-Object -Maximum).Maximum
}

# Milestone (b): first "VIEW-CHANGE COMMITTED" (new primary elected) on any of
# the honest nodes, at or after $AfterTime. Elects-a-new-leader is a valid,
# often-earlier sign that network liveness has been restored, even before the
# new leader has actually produced its first block yet.
function Get-FirstViewChangeCommittedTime {
    param(
        [string]$DirPath,
        [DateTime]$AfterTime,
        [string[]]$HonestNodes = @("node2", "node3", "node4")
    )
    $earliestTime = $null
    foreach ($node in $HonestNodes) {
        $logPath = Join-Path $DirPath "${node}.log"
        if (-not (Test-Path $logPath)) { continue }
        $lines = Select-String -Path $logPath -Pattern "VIEW-CHANGE COMMITTED" -ErrorAction SilentlyContinue
        foreach ($l in $lines) {
            $ts = Get-TimestampFromLine -Line $l.Line
            if ($null -ne $ts -and $ts -ge $AfterTime) {
                if ($null -eq $earliestTime -or $ts -lt $earliestTime) { $earliestTime = $ts }
            }
        }
    }
    return $earliestTime
}

$injectedDirs = Get-ChildItem -Path $RunDir -Directory -Recurse |
    Where-Object { $_.Name -like "injected_rep*" }

$pipelineLatencies    = @()
$mechanismLatencies   = @()
$networkRecoveryTimes = @()
$detectionPerRun = @()

foreach ($d in $injectedDirs) {
    $pathInfo = Get-DelayAndLossFromPath -RepeatDir $d
    $resultFile = Join-Path $d.FullName "result.json"
    $rjson = Read-ResultJson -Path $resultFile
    $delayMs = if ($rjson -and $null -ne $rjson.delayMs) { [int]$rjson.delayMs } else { $pathInfo.delayMs }
    $lossPct = if ($rjson -and $null -ne $rjson.lossPct) { [int]$rjson.lossPct } else { $pathInfo.lossPct }

    $node1Log = Join-Path $d.FullName "node1.log"
    if (-not (Test-Path $node1Log)) {
        Write-Host "  [SKIP] $($d.Name): node1.log not found" -ForegroundColor Yellow
        $detectionPerRun += [PSCustomObject]@{
            dir = $d.Name; delayMs = $delayMs; lossPct = $lossPct
            injected = $false; detected = $false
            pipelineLatencyMs = $null; mechanismLatencyMs = $null
            networkRecoveryTimeMs = $null; networkRecoveryBlock = $null
            honestChainHeight = $null; recovered = $null; recoveryTimeMs = $null
            reason = "no node1.log"
        }
        continue
    }

    $injectLines = Select-String -Path $node1Log -Pattern "FAULT INJECTED"
    if ($injectLines.Count -eq 0) {
        Write-Host "  [MISS] $($d.Name): node1.log does not contain FAULT INJECTED (injector code not running?)" -ForegroundColor Red
        $detectionPerRun += [PSCustomObject]@{
            dir = $d.Name; delayMs = $delayMs; lossPct = $lossPct
            injected = $false; detected = $false
            pipelineLatencyMs = $null; mechanismLatencyMs = $null
            networkRecoveryTimeMs = $null; networkRecoveryBlock = $null
            honestChainHeight = if ($rjson) { $rjson.honestChainHeight } else { $null }
            recovered = if ($rjson) { $rjson.recovered } else { $null }
            recoveryTimeMs = if ($rjson) { $rjson.recoveryTimeMs } else { $null }
            reason = "no producer log"
        }
        continue
    }
    $injectEpoch = Get-EpochMsFromLine -Line $injectLines[0].Line
    if ($null -eq $injectEpoch) {
        Write-Host "  [SKIP] $($d.Name): cannot parse epochMs from FAULT INJECTED line" -ForegroundColor Yellow
        continue
    }

    # --- Parse detection events ---
    # earliestDetection/detectionTimestamp/detectBlock still track the FIRST
    # divergence event only (needed for pipelineLatency and as the recovery
    # clock's start point). runMechanismLatencies collects EVERY divergence
    # event's detectionLatencyMs in this run - the internal digest-compare
    # reaction time is re-measured on every rejected message, not just once,
    # so throwing away all but the first sample (the old behaviour) discarded
    # most of the evidence and made mechanismLatency stats look thinner/less
    # reliable than the mechanism actually is.
    $earliestDetection = $null
    $detectionTimestamp = $null
    $detectBlock = $null
    $runMechanismLatencies = @()

    foreach ($n in 1..4) {
        $log = Join-Path $d.FullName "node${n}.log"
        if (-not (Test-Path $log)) { continue }
        $lines = Select-String -Path $log -Pattern "AppHash divergence"
        foreach ($l in $lines) {
            $epoch = Get-EpochMsFromLine -Line $l.Line
            if ($null -eq $epoch -or $epoch -lt $injectEpoch) { continue }

            $lat = Get-MechanismLatencyMsFromLine -Line $l.Line
            if ($null -ne $lat) { $runMechanismLatencies += $lat }

            if ($null -eq $earliestDetection -or $epoch -lt $earliestDetection) {
                $earliestDetection = $epoch
                $detectionTimestamp = Get-TimestampFromLine -Line $l.Line
                # Try to extract block number from the divergence log (older
                # log formats may carry it; current pbftService.js logs
                # "seq=" instead, so this stays null and the rjson.injectAtBlock
                # fallback below is what actually resolves it in practice).
                if ($l.Line -match 'block=(\d+)') {
                    $detectBlock = [int]$Matches[1]
                }
            }
        }
    }

    if ($null -eq $earliestDetection) {
        Write-Host "  [MISS] $($d.Name): injected @${injectEpoch}ms but no node detected divergence" -ForegroundColor Red
        $detectionPerRun += [PSCustomObject]@{
            dir = $d.Name; delayMs = $delayMs; lossPct = $lossPct
            injected = $true; detected = $false
            pipelineLatencyMs = $null; mechanismLatencyMs = $null; mechanismLatencySampleCount = 0
            networkRecoveryTimeMs = $null; networkRecoveryBlock = $null; networkRecoveryMilestone = $null
            honestChainHeight = if ($rjson) { $rjson.honestChainHeight } else { $null }
            recovered = if ($rjson) { $rjson.recovered } else { $null }
            recoveryTimeMs = if ($rjson) { $rjson.recoveryTimeMs } else { $null }
            reason = "no divergence detected"
        }
        continue
    }

    $pipelineLatencyMs = $earliestDetection - $injectEpoch
    $pipelineLatencies += $pipelineLatencyMs
    # Every sample from this run feeds the global pool (true per-event stats)...
    $mechanismLatencies += $runMechanismLatencies
    # ...while the per-run record keeps the run's own mean, so grouping by
    # (delay, loss) still averages "one number per run" rather than letting
    # runs with more divergence events dominate the group mean.
    $runMechanismLatencyMeanMs = if ($runMechanismLatencies.Count -gt 0) {
        ($runMechanismLatencies | Measure-Object -Average).Average
    } else { $null }

    # --- Network recovery time: detection -> first of two liveness milestones ---
    # (a) ALL THREE honest nodes have committed a block past the divergent one, or
    # (b) a new primary has been elected (VIEW-CHANGE COMMITTED).
    # Whichever happens first is the recovery point; both are checked and the
    # earlier of the two (if either exists) is used.
    $networkRecoveryTimeMs = $null
    $networkRecoveryBlock = $null
    $networkRecoveryMilestone = $null

    $divergentBlock = if ($detectBlock) { $detectBlock } else {
        if ($rjson -and $rjson.injectAtBlock) { [int]$rjson.injectAtBlock } else { $null }
    }

    if ($null -ne $detectionTimestamp) {
        $allThreeTime = $null
        if ($null -ne $divergentBlock) {
            $allThreeTime = Get-AllThreeHonestCommitTime -DirPath $d.FullName -AfterBlock $divergentBlock
        }
        $viewChangeTime = Get-FirstViewChangeCommittedTime -DirPath $d.FullName -AfterTime $detectionTimestamp

        $candidates = @()
        if ($null -ne $allThreeTime)   { $candidates += [PSCustomObject]@{ t = $allThreeTime;   milestone = "all_three_honest_commit" } }
        if ($null -ne $viewChangeTime) { $candidates += [PSCustomObject]@{ t = $viewChangeTime;  milestone = "view_change_committed" } }

        if ($candidates.Count -gt 0) {
            $winner = $candidates | Sort-Object t | Select-Object -First 1
            $networkRecoveryTimeMs = [int64]($winner.t - $detectionTimestamp).TotalMilliseconds
            $networkRecoveryMilestone = $winner.milestone
            if ($winner.milestone -eq "all_three_honest_commit") {
                # Recover the actual block number for reporting (max across the
                # three honest nodes' first-qualifying commit, matching the
                # timestamp already picked above).
                $blockCandidates = @()
                foreach ($node in @("node2","node3","node4")) {
                    $logPath = Join-Path $d.FullName "${node}.log"
                    $lines = Select-String -Path $logPath -Pattern "COMMITTED!\s+Block\s+(\d+)" -ErrorAction SilentlyContinue
                    foreach ($l in $lines) {
                        $bn = [int]$l.Matches[0].Groups[1].Value
                        if ($bn -gt $divergentBlock) {
                            $ts = Get-TimestampFromLine -Line $l.Line
                            if ($ts -eq $winner.t) { $blockCandidates += $bn }
                        }
                    }
                }
                $networkRecoveryBlock = if ($blockCandidates.Count -gt 0) { ($blockCandidates | Measure-Object -Maximum).Maximum } else { $null }
            }
            $networkRecoveryTimes += $networkRecoveryTimeMs
        }
    }

    $detectionPerRun += [PSCustomObject]@{
        dir = $d.Name; delayMs = $delayMs; lossPct = $lossPct
        injected = $true; detected = $true
        pipelineLatencyMs = $pipelineLatencyMs
        mechanismLatencyMs = $runMechanismLatencyMeanMs
        mechanismLatencySampleCount = $runMechanismLatencies.Count
        injectEpoch = $injectEpoch; detectEpoch = $earliestDetection
        detectBlock = $detectBlock
        networkRecoveryTimeMs = $networkRecoveryTimeMs
        networkRecoveryBlock = $networkRecoveryBlock
        networkRecoveryMilestone = $networkRecoveryMilestone
        honestChainHeight = if ($rjson) { $rjson.honestChainHeight } else { $null }
        recovered = if ($rjson) { $rjson.recovered } else { $null }
        recoveryTimeMs = if ($rjson) { $rjson.recoveryTimeMs } else { $null }
    }
    Write-Host ("  {0}: inject={1} detect={2} pipeline={3}ms mechanism(mean/n)={4}ms/{5} netRecovery={6}ms via {7} (block {8})" -f `
        $d.Name, $injectEpoch, $earliestDetection, $pipelineLatencyMs, `
        $runMechanismLatencyMeanMs, $runMechanismLatencies.Count, $networkRecoveryTimeMs, $networkRecoveryMilestone, $networkRecoveryBlock)
}

# ----------------------------------------------------------------------
# 3. DDR - Detection Rate = detected / injected (cluster-wide)
# ----------------------------------------------------------------------
Write-Host ""
Write-Host "--- DDR (Detection Rate, cluster-wide) ---" -ForegroundColor Yellow

$injectedCount = ($detectionPerRun | Where-Object { $_.injected }).Count
$detectedCount = ($detectionPerRun | Where-Object { $_.injected -and $_.detected }).Count
$ddr = if ($injectedCount -gt 0) {
    [math]::Round([double]$detectedCount / [double]$injectedCount, 4)
} else { $null }
Write-Host ("  injected={0}  detected={1}  DDR={2}" -f $injectedCount, $detectedCount, $ddr)

# ----------------------------------------------------------------------
# 3b. Recovery summary (colleague review, point 2): tells apart "stalled
#     forever at the injected block" vs "self-healed and kept committing".
# ----------------------------------------------------------------------
Write-Host ""
Write-Host "--- Recovery summary (injected runs) ---" -ForegroundColor Yellow
$recoveredRuns = $detectionPerRun | Where-Object { $_.injected -and $_.recovered -eq $true }
$stalledRuns   = $detectionPerRun | Where-Object { $_.injected -and $_.detected -and $_.recovered -eq $false }
Write-Host ("  recovered (chain kept committing after mismatch) = {0}" -f $recoveredRuns.Count)
Write-Host ("  stalled   (chain never committed again after mismatch) = {0}" -f $stalledRuns.Count)
if ($recoveredRuns.Count -gt 0) {
    $meanRecoveryMs = ($recoveredRuns | Where-Object { $null -ne $_.recoveryTimeMs } | ForEach-Object { $_.recoveryTimeMs } | Measure-Object -Average).Average
    Write-Host ("  mean recoveryTimeMs (recovered runs only) = {0:N0}" -f $meanRecoveryMs)
}

# ----------------------------------------------------------------------
# 3c. Network recovery time summary
# ----------------------------------------------------------------------
Write-Host ""
Write-Host "--- Network liveness recovery time (detection -> honest commit) ---" -ForegroundColor Yellow
$validRecovery = $detectionPerRun | Where-Object { $_.detected -and $null -ne $_.networkRecoveryTimeMs }
if ($validRecovery.Count -gt 0) {
    $recoveryValues = $validRecovery | ForEach-Object { [double]$_.networkRecoveryTimeMs }
    $meanRecovery = ($recoveryValues | Measure-Object -Average).Average
    $stdRecovery = [math]::Sqrt((($recoveryValues | ForEach-Object { [math]::Pow($_ - $meanRecovery, 2) }) | Measure-Object -Sum).Sum / $recoveryValues.Count)
    Write-Host ("  n={0}  mean={1:N2}ms  std={2:N2}ms  min={3}ms  max={4}ms" -f `
        $validRecovery.Count, $meanRecovery, $stdRecovery, ($recoveryValues | Measure-Object -Minimum).Minimum, ($recoveryValues | Measure-Object -Maximum).Maximum)
} else {
    Write-Host "  (no network recovery data available)" -ForegroundColor DarkGray
}

# ----------------------------------------------------------------------
# 4. DDR per (delay, loss) level
# ----------------------------------------------------------------------
Write-Host ""
Write-Host "--- DDR per delay x loss level ---" -ForegroundColor Yellow
$ddrByGroup = @{}
foreach ($rec in $detectionPerRun) {
    $key = Format-GroupKey -DelayMs $rec.delayMs -LossPct $rec.lossPct
    if (-not $ddrByGroup.ContainsKey($key)) {
        $ddrByGroup[$key] = [PSCustomObject]@{
            delayMs = $rec.delayMs; lossPct = $rec.lossPct
            injected = 0; detected = 0; ddr = $null
            pipelineLatencies = @(); mechanismLatencies = @()
            networkRecoveryTimes = @()
            recovered = 0; stalled = 0
            recoveryTimes = @(); recoveryTimeMeanMs = $null
        }
    }
    $e = $ddrByGroup[$key]
    if ($rec.injected) {
        $e.injected += 1
        if ($rec.detected) {
            $e.detected += 1
            if ($null -ne $rec.pipelineLatencyMs)  { $e.pipelineLatencies  += [double]$rec.pipelineLatencyMs }
            if ($null -ne $rec.mechanismLatencyMs) { $e.mechanismLatencies += [double]$rec.mechanismLatencyMs }
            if ($null -ne $rec.networkRecoveryTimeMs) { $e.networkRecoveryTimes += [double]$rec.networkRecoveryTimeMs }
            if ($rec.recovered -eq $true) {
                $e.recovered += 1
                if ($null -ne $rec.recoveryTimeMs) { $e.recoveryTimes += [double]$rec.recoveryTimeMs }
            }
            elseif ($rec.recovered -eq $false) { $e.stalled += 1 }
        }
    }
}
foreach ($key in ($ddrByGroup.Keys | Sort-Object)) {
    $e = $ddrByGroup[$key]
    $e.ddr = if ($e.injected -gt 0) { [math]::Round([double]$e.detected / [double]$e.injected, 4) } else { $null }
    $meanPipeline  = if ($e.pipelineLatencies.Count -gt 0)  { ($e.pipelineLatencies  | Measure-Object -Average).Average } else { $null }
    $meanMechanism = if ($e.mechanismLatencies.Count -gt 0) { ($e.mechanismLatencies | Measure-Object -Average).Average } else { $null }
    $meanNetworkRecovery = if ($e.networkRecoveryTimes.Count -gt 0) { ($e.networkRecoveryTimes | Measure-Object -Average).Average } else { $null }
    $e.recoveryTimeMeanMs = if ($e.recoveryTimes.Count -gt 0) { [math]::Round((($e.recoveryTimes | Measure-Object -Average).Average), 0) } else { $null }
    Write-Host ("  delay={0}  loss={1}%  injected={2}  detected={3}  DDR={4}  recovered={5}  stalled={6}  pipelineMeanMs={7}  mechanismMeanMs={8}  netRecoveryMeanMs={9}  recoveryTimeMeanMs={10}" -f `
        $e.delayMs, $e.lossPct, $e.injected, $e.detected, $e.ddr, $e.recovered, $e.stalled, 
        $meanPipeline, $meanMechanism, $meanNetworkRecovery, $e.recoveryTimeMeanMs)
}

# ----------------------------------------------------------------------
# 5. Output summary
# ----------------------------------------------------------------------
function Get-LatencyStats {
    param([double[]]$Values)
    if ($Values.Count -eq 0) { return $null }
    $mean = ($Values | Measure-Object -Average).Average
    $std  = [math]::Sqrt((($Values | ForEach-Object { [math]::Pow($_ - $mean, 2) } | Measure-Object -Sum).Sum) / $Values.Count)
    return [PSCustomObject]@{
        n       = $Values.Count
        meanMs  = [math]::Round($mean, 2)
        stdMs   = [math]::Round($std, 2)
        minMs   = ($Values | Measure-Object -Minimum).Minimum
        maxMs   = ($Values | Measure-Object -Maximum).Maximum
        samples = $Values
    }
}

$summary = [PSCustomObject]@{
    runDir           = $RunDir
    fprByGroup       = $fprRows
    ddr              = $ddr
    ddrInputs        = @{ injected = $injectedCount; detected = $detectedCount }
    ddrByGroup       = @($ddrByGroup.Values | Sort-Object delayMs, lossPct)
    recoverySummary  = [PSCustomObject]@{
        recoveredCount = $recoveredRuns.Count
        stalledCount   = $stalledRuns.Count
    }
    # pipelineLatency: injectEpoch -> detectEpoch wall clock gap (includes
    # block-production cadence). Kept for continuity with prior reports, but
    # should NOT be cited as "the mechanism's" detection speed - see header.
    pipelineLatency  = Get-LatencyStats -Values $pipelineLatencies
    # mechanismLatency: the actual Section IV-D appHash cross-check reaction
    # time, parsed straight out of pbftService.js's own detectionLatencyMs=
    # figure. This is the number to cite for the algorithm's detection speed.
    mechanismLatency = Get-LatencyStats -Values $mechanismLatencies
    # networkRecoveryTime: time from detection to first honest commit after
    # divergence. This measures how fast the network liveness recovers.
    networkRecoveryTime = Get-LatencyStats -Values $networkRecoveryTimes
    perRunDetection  = $detectionPerRun
}

$summary | ConvertTo-Json -Depth 8 | Out-File (Join-Path $RunDir "analysis_summary.json") -Encoding utf8

Write-Host ""
Write-Host "=== Latency Summary ===" -ForegroundColor Green
if ($pipelineLatencies.Count -gt 0) {
    $ps = Get-LatencyStats -Values $pipelineLatencies
    Write-Host ("  pipelineLatency (inject->detect, includes block cadence): mean={0:N2}ms, std={1:N2}ms, n={2}" -f $ps.meanMs, $ps.stdMs, $ps.n)
}
if ($mechanismLatencies.Count -gt 0) {
    $ms = Get-LatencyStats -Values $mechanismLatencies
    Write-Host ("  mechanismLatency (PRE-PREPARE receipt->reject, Section IV-D): mean={0:N2}ms, std={1:N2}ms, n={2}" -f $ms.meanMs, $ms.stdMs, $ms.n)
}
if ($networkRecoveryTimes.Count -gt 0) {
    $nr = Get-LatencyStats -Values $networkRecoveryTimes
    Write-Host ("  networkRecoveryTime (detection->honest commit, liveness recovery): mean={0:N2}ms, std={1:N2}ms, n={2}" -f $nr.meanMs, $nr.stdMs, $nr.n)
}

Write-Host ""
Write-Host "Saved: $RunDir/analysis_summary.json" -ForegroundColor Green
Write-Host "  - fprByGroup          : FPR = false_positives/blocks_checked (natural), grouped by delay x loss" -ForegroundColor DarkGray
Write-Host "  - ddr                 : DDR = detected/injected cluster-wide" -ForegroundColor DarkGray
Write-Host "  - ddrByGroup          : DDR per delay x loss level + recovered/stalled + latency means" -ForegroundColor DarkGray
Write-Host "  - recoverySummary     : count of injected runs that self-healed vs stalled forever" -ForegroundColor DarkGray
Write-Host "  - pipelineLatency     : mean/std/min/max inject-to-detect wall clock gap (NOT algorithm speed)" -ForegroundColor DarkGray
Write-Host "  - mechanismLatency    : mean/std/min/max of the appHash cross-check's own reaction time (Section IV-D)" -ForegroundColor DarkGray
Write-Host "  - networkRecoveryTime : mean/std/min/max from detection to first honest commit (network liveness recovery)" -ForegroundColor DarkGray