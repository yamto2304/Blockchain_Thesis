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
#   mechanismLatencyMs = parsed directly from `detectionLatencyMs=` inside the
#       "AppHash divergence" log line itself (pbftService.js: tReject - tReceipt,
#       i.e. time from PRE-PREPARE receipt to the reject decision). This is the
#       number that should be cited as the Section IV-D detection mechanism's
#       own latency (typically ~1-2ms) — it excludes block-production cadence.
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
#
# Bugfix (2026-08-30, second pass - dry-run root cause):
#   - The 2026-08-30 --dry pilot showed result.json.recovered=false /
#     recoveryTimeMs=null on a run whose own node logs prove the honest
#     quorum kept committing blocks (up to block 13) after the injected
#     fault. Root cause: result.json's `recovered`/`recoveryTimeMs` are
#     computed by run-c4-experiment.ps1 by polling whether the FAULTED node
#     itself catches back up - which it structurally cannot do yet (there is
#     no state-sync/resync path in the current implementation; a node whose
#     local block.appHash was overwritten stays permanently out of sync).
#     That is a real, separate finding (worth reporting as a limitation) but
#     it is NOT the same question as "did the network as a whole keep making
#     progress", and should not be read as "the system stalled". Do NOT cite
#     result.json's recovered/recoveryTimeMs as a network-liveness metric -
#     they are kept below only for reference/diagnostics.
#   - This script now computes network-level liveness recovery itself,
#     directly from the four node logs, independent of result.json:
#       * Every "AppHash divergence" line is now collected (not just the
#         earliest one), and split into:
#           - quorum-side events: logged by a node OTHER than the one the
#             fault was injected on. These are fresh reactions by an honest
#             backup to a genuinely bad proposal, and are the right sample
#             for citing the Section IV-D detection mechanism's own speed.
#           - self-side events: logged by the injected node itself,
#             repeatedly comparing its own permanently-corrupted local block
#             against every subsequent (correct) primary. These recur
#             forever by construction and are diagnostic only, not fresh
#             measurements of detection speed - kept separate so they don't
#             quietly inflate/skew the headline mechanismLatency number.
#       * Quorum-side divergence lines are grouped into "episodes" (one
#         episode = the set of quorum nodes flagging the same seq, which
#         happens within a few ms of each other in practice). For each
#         episode we find the next block that reaches quorum (>=3 of 4 nodes
#         logging "COMMITTED! Block N ...") and report the gap as
#         networkRecoveryTimeMs for that episode.
#
#         Definition of networkRecoveryTimeMs (confirmed 2026-08-30 with
#         project owner): the elapsed time from the moment the faulty node
#         effectively goes down from the network's point of view - whether
#         that is a literal container kill (RQ1-Extended / C2, Table IV) or,
#         as in this C4 appHash-fault harness, the moment its proposal is
#         universally rejected and a view-change is triggered - to the
#         moment the remaining honest replicas have elected a working
#         primary AND that primary has successfully committed a block, i.e.
#         the network is back to normal operation as if the faulty node
#         were not there. This is the metric both Table IV's "Recovery
#         time" row and Table V's "Detection latency" column ultimately
#         want: "how long until the honest majority resumes making
#         progress" - NOT whether the faulty node itself rejoins (it does
#         not, see above).
#       * The fault-injected node is now auto-detected by scanning all four
#         node logs for "FAULT INJECTED" (previously hardcoded to node1.log),
#         so this also works for future sweeps that target a different node.
#   - COMMITTED! lines carry only a 1-second-resolution bracketed timestamp
#     (no epochMs=), which we parse as UTC (empirically confirmed to line up
#     with the epochMs= values used elsewhere in the same run to the
#     millisecond-vs-second rounding). This is precise enough for the
#     ~10-20s recovery windows observed in the dry-run pilot, but NOT for
#     sub-second claims - keep using detectionLatencyMs (mechanismLatency*)
#     for that. If a full sweep reports networkRecoveryTimeMs values in the
#     0-1000ms range (i.e. far below the ~15s watchdog timeout seen in the
#     pilot logs), treat that as a red flag to double-check against the raw
#     node logs before citing it - it likely means the "next quorum commit"
#     lookup matched a block that was already in flight before the episode
#     started, not one produced by the newly-elected primary. See the
#     Get-QuorumCommits usage below.
#   - New/renamed output fields (see bottom of file for the full legend):
#     mechanismLatencyQuorum, mechanismLatencySelf, networkRecoveryTime,
#     networkRecoverySummary. mechanismLatency (earliest-event-only) and
#     pipelineLatency are kept unchanged for continuity with prior reports.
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

function Get-LatencyStats {
    # Moved up from the old "5. Output summary" section because section 3b
    # (network-level liveness recovery) now needs it too, and PowerShell
    # executes function statements in file order - calling it before this
    # definition appeared would fail at runtime.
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
# 2. Detection latency from injected runs (pipeline + mechanism, split)
# ----------------------------------------------------------------------
Write-Host ""
Write-Host "--- Detection latency (injected): pipeline vs mechanism ---" -ForegroundColor Yellow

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

function Get-CommittedBlocksFromLog {
    # Parses "COMMITTED! Block N committed. view=V, seq=S" lines together with
    # the bracketed wall-clock timestamp at the start of the line, e.g.
    # "[2026-08-30 02:38:37]". That timestamp has been empirically confirmed
    # to be plain UTC (it lines up, to the second, with the epochMs= values
    # emitted elsewhere in the same run). Resolution is 1 second (no ms in
    # this particular log line) - fine for the ~10-20s recovery windows we
    # measure, not for sub-second claims.
    param([string]$LogPath, [int]$NodeId)
    $out = @()
    if (-not (Test-Path $LogPath)) { return $out }
    $lines = Select-String -Path $LogPath -Pattern 'COMMITTED! Block (\d+) committed\. view=(\d+), seq=(\d+)'
    foreach ($l in $lines) {
        if ($l.Line -match '\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\].*COMMITTED! Block (\d+) committed\. view=(\d+), seq=(\d+)') {
            $ts = [DateTime]::SpecifyKind([DateTime]::ParseExact($Matches[1], 'yyyy-MM-dd HH:mm:ss', [System.Globalization.CultureInfo]::InvariantCulture), [DateTimeKind]::Utc)
            $epochMs = [long]([DateTimeOffset]$ts).ToUnixTimeMilliseconds()
            $out += [PSCustomObject]@{
                epochMs = $epochMs
                block   = [int]$Matches[2]
                view    = [int]$Matches[3]
                seq     = [int]$Matches[4]
                node    = $NodeId
            }
        }
    }
    return $out
}

function Get-QuorumCommits {
    # A block counts as quorum-committed once at least $QuorumSize (2f+1=3 of
    # n=4) distinct nodes have logged COMMITTED! for it. Returns one row per
    # block that reached quorum, with the epoch of whichever node logged it
    # first (the moment the block first became canonical to any honest node).
    param([array]$AllCommits, [int]$QuorumSize = 3)
    $byBlock = @{}
    foreach ($c in $AllCommits) {
        if (-not $byBlock.ContainsKey($c.block)) { $byBlock[$c.block] = @() }
        $byBlock[$c.block] += $c
    }
    $rows = @()
    foreach ($blk in ($byBlock.Keys | Sort-Object)) {
        $entries = $byBlock[$blk]
        $distinctNodes = @($entries | Select-Object -ExpandProperty node -Unique)
        if ($distinctNodes.Count -ge $QuorumSize) {
            $earliest = ($entries | Measure-Object -Property epochMs -Minimum).Minimum
            $rows += [PSCustomObject]@{ block = $blk; quorumEpochMs = $earliest; nodes = $distinctNodes }
        }
    }
    return $rows
}

$injectedDirs = Get-ChildItem -Path $RunDir -Directory -Recurse |
    Where-Object { $_.Name -like "injected_rep*" }

$pipelineLatencies        = @()
$mechanismLatencies       = @()   # earliest-event-only, kept for continuity with prior reports
$quorumMechanismLatencies = @()   # ALL quorum-side events - cite THIS for Section IV-D detection speed
$selfMechanismLatencies   = @()   # ALL self-side (faulted node re-detecting its own permanent corruption) - diagnostic only
$networkRecoveryTimes = @()   # per-episode: quorum divergence -> next quorum-committed block
$detectionPerRun = @()

foreach ($d in $injectedDirs) {
    $pathInfo = Get-DelayAndLossFromPath -RepeatDir $d
    $resultFile = Join-Path $d.FullName "result.json"
    $rjson = Read-ResultJson -Path $resultFile
    $delayMs = if ($rjson -and $null -ne $rjson.delayMs) { [int]$rjson.delayMs } else { $pathInfo.delayMs }
    $lossPct = if ($rjson -and $null -ne $rjson.lossPct) { [int]$rjson.lossPct } else { $pathInfo.lossPct }

    # Auto-detect which node the fault was injected on by scanning all four
    # logs (do not assume node1 - a future sweep may target any node id).
    $injectEpoch = $null
    $injectedNodeId = $null
    foreach ($n in 1..4) {
        $log = Join-Path $d.FullName "node${n}.log"
        if (-not (Test-Path $log)) { continue }
        $injectLines = Select-String -Path $log -Pattern "FAULT INJECTED"
        if ($injectLines.Count -gt 0) {
            $e = Get-EpochMsFromLine -Line $injectLines[0].Line
            if ($null -ne $e) { $injectEpoch = $e; $injectedNodeId = $n; break }
        }
    }
    if ($null -eq $injectEpoch) {
        Write-Host "  [MISS] $($d.Name): no node*.log contains a FAULT INJECTED line with a parseable epochMs (injector not run, or pre-epochMs log format)" -ForegroundColor Red
        $detectionPerRun += [PSCustomObject]@{
            dir = $d.Name; delayMs = $delayMs; lossPct = $lossPct
            injected = $false; detected = $false; injectedNodeId = $null
            pipelineLatencyMs = $null; mechanismLatencyMs = $null
            honestChainHeight = if ($rjson) { $rjson.honestChainHeight } else { $null }
            reason = "no producer log / no epochMs in FAULT INJECTED line"
        }
        continue
    }

    # Collect EVERY "AppHash divergence" line from every node (not just the
    # earliest), and split quorum-side from self-side - see header comment.
    $allDivergence = @()
    foreach ($n in 1..4) {
        $log = Join-Path $d.FullName "node${n}.log"
        if (-not (Test-Path $log)) { continue }
        $lines = Select-String -Path $log -Pattern "AppHash divergence"
        foreach ($l in $lines) {
            $epoch = Get-EpochMsFromLine -Line $l.Line
            if ($null -eq $epoch -or $epoch -lt $injectEpoch) { continue }
            $seqVal = if ($l.Line -match 'seq=(\d+)') { [int]$Matches[1] } else { $null }
            $allDivergence += [PSCustomObject]@{
                epochMs = $epoch
                mechanismLatencyMs = Get-MechanismLatencyMsFromLine -Line $l.Line
                seq = $seqVal
                node = $n
                isSelf = ($n -eq $injectedNodeId)
            }
        }
    }
    $allDivergence = @($allDivergence | Sort-Object epochMs)

    if ($allDivergence.Count -eq 0) {
        Write-Host "  [MISS] $($d.Name): injected @${injectEpoch}ms (node $injectedNodeId) but no node detected divergence" -ForegroundColor Red
        $detectionPerRun += [PSCustomObject]@{
            dir = $d.Name; delayMs = $delayMs; lossPct = $lossPct
            injected = $true; detected = $false; injectedNodeId = $injectedNodeId
            pipelineLatencyMs = $null; mechanismLatencyMs = $null
            honestChainHeight = if ($rjson) { $rjson.honestChainHeight } else { $null }
            recoveredFieldFromResultJson = if ($rjson) { $rjson.recovered } else { $null }
            recoveryTimeMsFieldFromResultJson = if ($rjson) { $rjson.recoveryTimeMs } else { $null }
            recoveryEpisodes = @()
            reason = "no divergence detected"
        }
        continue
    }

    $earliestDetection = $allDivergence[0].epochMs
    $earliestMechanismLatencyMs = $allDivergence[0].mechanismLatencyMs
    $pipelineLatencyMs = $earliestDetection - $injectEpoch
    $pipelineLatencies += $pipelineLatencyMs
    if ($null -ne $earliestMechanismLatencyMs) { $mechanismLatencies += $earliestMechanismLatencyMs }

    foreach ($ev in $allDivergence) {
        if ($null -eq $ev.mechanismLatencyMs) { continue }
        if ($ev.isSelf) { $selfMechanismLatencies += [double]$ev.mechanismLatencyMs }
        else { $quorumMechanismLatencies += [double]$ev.mechanismLatencyMs }
    }

    # --- Network-level liveness recovery (honest quorum, NOT the faulted
    #     node's own resync - see header comment) --------------------------
    $quorumEvents = @($allDivergence | Where-Object { -not $_.isSelf })
    $episodes = @($quorumEvents | Group-Object seq | ForEach-Object {
        [PSCustomObject]@{ seq = $_.Name; startEpochMs = ($_.Group | Measure-Object epochMs -Minimum).Minimum }
    } | Sort-Object startEpochMs)

    $allCommits = @()
    foreach ($n in 1..4) {
        $allCommits += Get-CommittedBlocksFromLog -LogPath (Join-Path $d.FullName "node${n}.log") -NodeId $n
    }
    $quorumCommits = @(Get-QuorumCommits -AllCommits $allCommits | Sort-Object quorumEpochMs)

    $runRecoveryEpisodes = @()
    foreach ($ep in $episodes) {
        $nextCommit = $quorumCommits | Where-Object { $_.quorumEpochMs -ge $ep.startEpochMs } | Select-Object -First 1
        $recoveryMs = if ($nextCommit) { $nextCommit.quorumEpochMs - $ep.startEpochMs } else { $null }
        if ($null -ne $recoveryMs) { $networkRecoveryTimes += [double]$recoveryMs }
        $runRecoveryEpisodes += [PSCustomObject]@{
            seq = $ep.seq; startEpochMs = $ep.startEpochMs
            nextQuorumBlock = if ($nextCommit) { $nextCommit.block } else { $null }
            nextQuorumEpochMs = if ($nextCommit) { $nextCommit.quorumEpochMs } else { $null }
            networkRecoveryTimeMs = $recoveryMs
        }
    }

    $detectionPerRun += [PSCustomObject]@{
        dir = $d.Name; delayMs = $delayMs; lossPct = $lossPct
        injected = $true; detected = $true; injectedNodeId = $injectedNodeId
        pipelineLatencyMs = $pipelineLatencyMs
        mechanismLatencyMs = $earliestMechanismLatencyMs
        injectEpoch = $injectEpoch; detectEpoch = $earliestDetection
        divergenceEventCount = $allDivergence.Count
        quorumEventCount = $quorumEvents.Count
        selfEventCount = ($allDivergence.Count - $quorumEvents.Count)
        recoveryEpisodes = $runRecoveryEpisodes
        honestChainHeight = if ($rjson) { $rjson.honestChainHeight } else { $null }
        # result.json's own recovered/recoveryTimeMs measure whether the
        # FAULTED node resyncs (it does not, by design - see header comment).
        # Kept here only for reference; use recoveryEpisodes /
        # networkRecoveryTime for "did the network recover" claims.
        recoveredFieldFromResultJson = if ($rjson) { $rjson.recovered } else { $null }
        recoveryTimeMsFieldFromResultJson = if ($rjson) { $rjson.recoveryTimeMs } else { $null }
    }
    $recoveryMsList = ($runRecoveryEpisodes | ForEach-Object { $_.networkRecoveryTimeMs }) -join ','
    Write-Host ("  {0}: injectedNode={1} inject={2} detect={3} pipelineLatency={4}ms mechanismLatency={5}ms episodes={6} networkRecoveryMs=[{7}]" -f `
        $d.Name, $injectedNodeId, $injectEpoch, $earliestDetection, $pipelineLatencyMs, $earliestMechanismLatencyMs, $runRecoveryEpisodes.Count, $recoveryMsList)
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
# 3b. Network-level liveness recovery (honest quorum), per divergence
#     episode. This is NOT "did the faulted node itself resync" (see header
#     comment - it structurally does not, in the current implementation).
# ----------------------------------------------------------------------
Write-Host ""
Write-Host "--- Network-level liveness recovery (honest quorum, per episode) ---" -ForegroundColor Yellow
$runsWithEpisodes  = $detectionPerRun | Where-Object { $_.injected -and $_.detected -and $_.recoveryEpisodes -and $_.recoveryEpisodes.Count -gt 0 }
$allEpisodes       = @($runsWithEpisodes | ForEach-Object { $_.recoveryEpisodes })
$totalEpisodes     = $allEpisodes.Count
$recoveredEpisodes = @($allEpisodes | Where-Object { $null -ne $_.networkRecoveryTimeMs }).Count
$stalledEpisodes   = $totalEpisodes - $recoveredEpisodes
Write-Host ("  quorum divergence episodes observed = {0}" -f $totalEpisodes)
Write-Host ("  episodes followed by a quorum-committed block (network kept going) = {0}" -f $recoveredEpisodes)
Write-Host ("  episodes with no quorum-committed block afterwards (test window ended first, or a genuine stall) = {0}" -f $stalledEpisodes)
if ($networkRecoveryTimes.Count -gt 0) {
    $nrs = Get-LatencyStats -Values $networkRecoveryTimes
    Write-Host ("  networkRecoveryTimeMs: n={0} mean={1}ms std={2}ms min={3}ms max={4}ms" -f $nrs.n, $nrs.meanMs, $nrs.stdMs, $nrs.minMs, $nrs.maxMs)
}
Write-Host "  (result.json's own 'recovered'/'recoveryTimeMs' fields test whether the FAULTED node itself resyncs, which it cannot do yet - ignore them for network-liveness claims; see header comment)" -ForegroundColor DarkGray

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
            quorumMechanismLatencies = @(); selfMechanismLatencies = @()
            networkRecoveryTimes = @()
            episodesTotal = 0; episodesRecovered = 0; episodesStalled = 0
        }
    }
    $e = $ddrByGroup[$key]
    if ($rec.injected) {
        $e.injected += 1
        if ($rec.detected) {
            $e.detected += 1
            if ($null -ne $rec.pipelineLatencyMs)  { $e.pipelineLatencies  += [double]$rec.pipelineLatencyMs }
            if ($null -ne $rec.mechanismLatencyMs) { $e.mechanismLatencies += [double]$rec.mechanismLatencyMs }
            foreach ($ep in $rec.recoveryEpisodes) {
                $e.episodesTotal += 1
                if ($null -ne $ep.networkRecoveryTimeMs) {
                    $e.episodesRecovered += 1
                    $e.networkRecoveryTimes += [double]$ep.networkRecoveryTimeMs
                } else {
                    $e.episodesStalled += 1
                }
            }
        }
    }
}
foreach ($key in ($ddrByGroup.Keys | Sort-Object)) {
    $e = $ddrByGroup[$key]
    $e.ddr = if ($e.injected -gt 0) { [math]::Round([double]$e.detected / [double]$e.injected, 4) } else { $null }
    $meanPipeline  = if ($e.pipelineLatencies.Count -gt 0)  { ($e.pipelineLatencies  | Measure-Object -Average).Average } else { $null }
    $meanMechanism = if ($e.mechanismLatencies.Count -gt 0) { ($e.mechanismLatencies | Measure-Object -Average).Average } else { $null }
    $meanRecovery  = if ($e.networkRecoveryTimes.Count -gt 0) { ($e.networkRecoveryTimes | Measure-Object -Average).Average } else { $null }
    Write-Host ("  delay={0}  loss={1}%  injected={2}  detected={3}  DDR={4}  episodes={5} (recovered {6} / stalled {7})  pipelineMeanMs={8}  mechanismMeanMs={9}  networkRecoveryMeanMs={10}" -f `
        $e.delayMs, $e.lossPct, $e.injected, $e.detected, $e.ddr, $e.episodesTotal, $e.episodesRecovered, $e.episodesStalled, $meanPipeline, $meanMechanism, $meanRecovery)
}

# ----------------------------------------------------------------------
# 5. Output summary
# ----------------------------------------------------------------------
$summary = [PSCustomObject]@{
    runDir                  = $RunDir
    fprByGroup              = $fprRows
    ddr                     = $ddr
    ddrInputs               = @{ injected = $injectedCount; detected = $detectedCount }
    ddrByGroup              = @($ddrByGroup.Values | Sort-Object delayMs, lossPct)
    networkRecoverySummary  = [PSCustomObject]@{
        episodesTotal     = $totalEpisodes
        episodesRecovered = $recoveredEpisodes
        episodesStalled   = $stalledEpisodes
    }
    # pipelineLatency: injectEpoch -> detectEpoch wall clock gap for the
    # EARLIEST detecting node (includes block-production cadence). Kept for
    # continuity with prior reports; do not cite as "the mechanism's" speed.
    pipelineLatency         = Get-LatencyStats -Values $pipelineLatencies
    # mechanismLatency: same earliest-event-only sample as before, kept for
    # continuity. Prefer mechanismLatencyQuorum below for citing Section
    # IV-D's detection speed - it uses every quorum-side event, not just one.
    mechanismLatency        = Get-LatencyStats -Values $mechanismLatencies
    # mechanismLatencyQuorum: ALL divergence lines logged by a node OTHER
    # than the faulted one, across the whole run (not just the first). This
    # is the number to cite for "how fast does an honest backup reject a bad
    # proposal" (Section IV-D).
    mechanismLatencyQuorum  = Get-LatencyStats -Values $quorumMechanismLatencies
    # mechanismLatencySelf: divergence lines logged by the faulted node
    # itself, re-comparing its own permanently-corrupted local block against
    # every later (correct) primary. Diagnostic only - these are repeats of
    # the same underlying condition, not fresh reactions to a new fault, so
    # they should NOT be pooled into the headline detection-speed number.
    mechanismLatencySelf    = Get-LatencyStats -Values $selfMechanismLatencies
    # networkRecoveryTime: per quorum-divergence-episode, the time from the
    # faulty node effectively going down (proposal universally rejected /
    # view-change triggered here; a literal container kill in the Table IV
    # / C2 scenario) to the honest quorum electing a new primary AND that
    # primary successfully committing a block - i.e. the network is back to
    # normal, with or without the faulty node. This is "how long until the
    # honest majority resumes making progress", the number Table IV's
    # "Recovery time" and Table V's "Detection latency" both need.
    networkRecoveryTime  = Get-LatencyStats -Values $networkRecoveryTimes
    perRunDetection         = $detectionPerRun
}

$summary | ConvertTo-Json -Depth 8 | Out-File (Join-Path $RunDir "analysis_summary.json") -Encoding utf8

if ($pipelineLatencies.Count -gt 0) {
    $ps = Get-LatencyStats -Values $pipelineLatencies
    Write-Host ""
    Write-Host "=== pipelineLatencyMs summary (n=$($ps.n)) - inject-to-any-node-detects, includes block cadence ===" -ForegroundColor Green
    Write-Host ("  mean = {0:N2} ms, std = {1:N2} ms, min = {2} ms, max = {3} ms" -f $ps.meanMs, $ps.stdMs, $ps.minMs, $ps.maxMs)
}
if ($quorumMechanismLatencies.Count -gt 0) {
    $ms = Get-LatencyStats -Values $quorumMechanismLatencies
    Write-Host ""
    Write-Host "=== mechanismLatencyQuorum summary (n=$($ms.n)) - honest-backup PRE-PREPARE receipt to reject decision, cite THIS for Section IV-D ===" -ForegroundColor Green
    Write-Host ("  mean = {0:N2} ms, std = {1:N2} ms, min = {2} ms, max = {3} ms" -f $ms.meanMs, $ms.stdMs, $ms.minMs, $ms.maxMs)
}
if ($selfMechanismLatencies.Count -gt 0) {
    $ms2 = Get-LatencyStats -Values $selfMechanismLatencies
    Write-Host ""
    Write-Host "=== mechanismLatencySelf summary (n=$($ms2.n)) - faulted node re-detecting its own permanent divergence, DIAGNOSTIC ONLY ===" -ForegroundColor DarkGray
    Write-Host ("  mean = {0:N2} ms, std = {1:N2} ms, min = {2} ms, max = {3} ms" -f $ms2.meanMs, $ms2.stdMs, $ms2.minMs, $ms2.maxMs)
}
if ($networkRecoveryTimes.Count -gt 0) {
    $rs = Get-LatencyStats -Values $networkRecoveryTimes
    Write-Host ""
    Write-Host "=== networkRecoveryTimeMs summary (n=$($rs.n)) - quorum-divergence-episode to next quorum-committed block ===" -ForegroundColor Green
    Write-Host ("  mean = {0:N2} ms, std = {1:N2} ms, min = {2} ms, max = {3} ms" -f $rs.meanMs, $rs.stdMs, $rs.minMs, $rs.maxMs)
}

Write-Host ""
Write-Host "Saved: $RunDir/analysis_summary.json" -ForegroundColor Green
Write-Host "  - fprByGroup             : FPR = false_positives/blocks_checked (natural), grouped by delay x loss" -ForegroundColor DarkGray
Write-Host "  - ddr / ddrByGroup       : DDR = detected/injected, cluster-wide and per delay x loss level" -ForegroundColor DarkGray
Write-Host "  - networkRecoverySummary: count of quorum-divergence episodes that were followed by a quorum commit vs not" -ForegroundColor DarkGray
Write-Host "  - pipelineLatency        : mean/std/min/max inject-to-earliest-detect wall clock gap (NOT algorithm speed)" -ForegroundColor DarkGray
Write-Host "  - mechanismLatency       : earliest-event-only sample, kept for continuity - prefer mechanismLatencyQuorum" -ForegroundColor DarkGray
Write-Host "  - mechanismLatencyQuorum : ALL honest-backup reaction times - cite THIS for Section IV-D detection speed" -ForegroundColor DarkGray
Write-Host "  - mechanismLatencySelf   : faulted node's own repeated re-detections - diagnostic only, do not cite as detection speed" -ForegroundColor DarkGray
Write-Host "  - networkRecoveryTime : mean/std/min/max time for the honest quorum to resume committing after each episode" -ForegroundColor DarkGray
Write-Host "  - perRunDetection[].recoveredFieldFromResultJson / recoveryTimeMsFieldFromResultJson : raw pass-through from result.json - this measures the FAULTED NODE's own resync, which does not exist yet; do not use for network-liveness claims" -ForegroundColor DarkGray
