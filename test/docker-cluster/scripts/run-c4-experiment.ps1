# run-c4-experiment.ps1
# C4-extended: Digest agreement (appHash consistency) dưới network loss + delay thật
#
# Dùng:
#   .\scripts\run-c4-experiment.ps1                  # full run: delay{5,15,30} x loss{1,2,3} x 5 repeats natural, x5 inject
#   .\scripts\run-c4-experiment.ps1 -DryRun           # 1 delay level, 1 loss level, 1 repeat, 2 phut — verify pipeline
#   .\scripts\run-c4-experiment.ps1 -EnableContinuousByzantine  # test jail threshold (Byzantine liên tục)
#
# Cấu hình thời lượng (precedence, mức sau đè mức trước):
#   1. CLI: -DurationMinutes <N>
#   2. Biến môi trường host: $env:DURATION_MINUTES
#   3. File .env ở thư mục gốc:        DURATION_MINUTES=<N>
#   4. -DryRun luôn ép về 2 phút (override tất cả)
#   5. Mặc định cuối cùng: 30 phút
#
# CHANGELOG (bugfix 2026-08-30):
#   - Thêm ma trận sweep $DelayLevels x $LossLevels (trước đây NET_DELAY_MS bị
#     hardcode = 15 ở dòng gọi Invoke-C4Scenario, chỉ $LossLevels được sweep).
#     Output dir giờ là: results/c4-extended/<ts>/delay{D}ms/loss{L}pct/{natural,injected}_rep{N}/
#   - Apply-Netem: $NodeNetemTable trước đây có DelayBase/JitterBase TUYỆT ĐỐI
#     theo từng node, nên override hoàn toàn tham số $DelayMs truyền vào —
#     sweep delay vô tác dụng. Sửa thành DelayOffsetMs/JitterOffsetMs TƯƠNG ĐỐI,
#     cộng vào $DelayMs/$JitterMs của scenario hiện tại, để vẫn giữ tính
#     heterogeneous giữa các node NHƯNG sweep vẫn có tác dụng thật.
#   - Thêm Get-HonestChainHeight + recoveryTimeMs: gọi TRƯỚC docker compose down
#     (khi cluster còn sống) để phân biệt run "treo vĩnh viễn" (chain height dừng
#     đúng tại khối lỗi) với run "tự phục hồi" (chain height tiếp tục tăng sau
#     điểm mismatch) — hai trường hợp trước đây "trông giống nhau" nếu chỉ nhìn
#     blocksChecked.
#
# M3 merge 2026-08-30 (từ bản 1a):
#   - Factor-based NodeNetemTable: thay vì offset tuyệt đối (±5ms), dùng factor
#     nhân (1.0, 1.1, 0.9, 1.05) để variance scale theo delay sweep — realistic hơn.
#   - Jitter tự động tính = delay/3 (thay vì hardcode 5ms) — realistic hơn.
#   - Thêm switch -EnableContinuousByzantine: forward INJECT_APPHASH_FAULT_MODE=continuous
#     để test jail threshold (node Byzantine liên tục, không chỉ 1 lần).

param(
    [switch]$DryRun,
    [int[]]$LossLevels = @(1, 2, 3),
    [int[]]$DelayLevels = @(5, 15, 30),
    [int]$DurationMinutes = 0,
    [int]$NaturalRepeats = 5,
    [int]$InjectRepeats  = 5,
    [int]$InjectBlockStart = 5,
    [int]$TxIntervalMs = 500,
    [switch]$EnableContinuousByzantine
)

$ErrorActionPreference = "Continue"

# ─────────────────────────────────────────────────────────────────────────
# RQ6 fix (2026-08-28): tự re-encode `.env` thành UTF-8 không BOM.
# PowerShell `Set-Content` / `>` mặc định ghi UTF-16 LE có BOM, khiến
# docker compose báo: `failed to read ... .env: line 1: unexpected character`.
# Docker compose đọc `.env` để substitute ${VAR:-default} trong docker-compose.yml —
# nếu `.env` lỗi encoding, MỌI `docker compose down/up/logs` đều fail dù nội dung
# file nhìn có vẻ đúng.
# ─────────────────────────────────────────────────────────────────────────
function Repair-EnvEncoding {
    param([string]$Path)
    if (-not (Test-Path $Path)) { return }
    try {
        $bytes = [System.IO.File]::ReadAllBytes($Path)
        if ($bytes.Length -lt 2) { return }
        $hasUtf8Bom    = ($bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
        $hasUtf16LeBom = ($bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE)
        $hasUtf16BeBom = ($bytes[0] -eq 0xFE -and $bytes[1] -eq 0xFF)
        $hasBom = $hasUtf8Bom -or $hasUtf16LeBom -or $hasUtf16BeBom
        if (-not $hasBom) { return }
        $content = if ($hasUtf16LeBom) {
            [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::Unicode)
        } elseif ($hasUtf16BeBom) {
            [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::BigEndianUnicode)
        } elseif ($hasUtf8Bom) {
            [System.IO.File]::ReadAllText($Path, [System.Text.UTF8Encoding]::new($true))
        } else {
            [System.IO.File]::ReadAllText($Path)
        }
        if ($content.Length -gt 0 -and [int]$content[0] -eq 0xFEFF) {
            $content = $content.Substring(1)
        }
        $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
        [System.IO.File]::WriteAllText($Path, $content, $utf8NoBom)
        Write-Host "  [env-fix] Re-encoded $Path → UTF-8 no BOM (had BOM)" -ForegroundColor Cyan
    } catch {
        Write-Host "  [env-fix WARN] Could not re-encode $Path : $_" -ForegroundColor Yellow
    }
}

foreach ($envPath in @(".env", "../.env", "./test/docker-cluster/.env")) {
    Repair-EnvEncoding -Path $envPath
}

# ─────────────────────────────────────────────────────────────────────────
# Đọc DurationMinutes: CLI > host env > .env > default
# ─────────────────────────────────────────────────────────────────────────
function Resolve-DurationMinutes {
    param([int]$CliValue)

    # 1. CLI explicitly passed (PSBoundParameters.ContainsKey phân biệt "không truyền" vs "truyền 0")
    if ($PSBoundParameters.ContainsKey('DurationMinutes') -and $CliValue -gt 0) {
        Write-Host "  [cfg] DurationMinutes = $CliValue (from CLI)" -ForegroundColor DarkGray
        return $CliValue
    }
    # 2. Host env
    if ($env:DURATION_MINUTES -and $env:DURATION_MINUTES -gt 0) {
        $v = [int]$env:DURATION_MINUTES
        Write-Host "  [cfg] DurationMinutes = $v (from `$env:DURATION_MINUTES)" -ForegroundColor DarkGray
        return $v
    }
    # 3. .env ở thư mục gốc (cùng cấp docker-compose.yml)
    foreach ($candidate in @(".env", "../.env", "./test/docker-cluster/.env")) {
        if (Test-Path $candidate) {
            $lines = Get-Content $candidate -ErrorAction SilentlyContinue
            foreach ($line in $lines) {
                # Tolerant parser: trim whitespace + quotes + CRLF, match key=value
                $clean = $line.Trim() -replace '^"', '' -replace '"$', ''
                if ($clean -match '^\s*DURATION_MINUTES\s*=\s*(.+?)\s*$') {
                    $rawVal = $Matches[1].Trim() -replace '^"', '' -replace '"$', ''
                    $val = 0
                    if ([int]::TryParse($rawVal, [ref]$val) -and $val -gt 0) {
                        Write-Host "  [cfg] DurationMinutes = $val (from $candidate)" -ForegroundColor DarkGray
                        return $val
                    }
                }
            }
        }
    }
    # 4. Default
    Write-Host "  [cfg] DurationMinutes = 2 (default — không có CLI/env/.env)" -ForegroundColor DarkGray
    return 2
}

if ($DryRun) {
    Write-Host "*** DRY-RUN MODE: 1 delay level, 1 loss level, 1 repeat natural+inject, 2 phut ***" -ForegroundColor Magenta
    $DelayLevels    = @($DelayLevels[0])
    $LossLevels     = @($LossLevels[0])
    $NaturalRepeats = 1
    $InjectRepeats  = 1
    $DurationMinutes = 2
} else {
    $DurationMinutes = Resolve-DurationMinutes -CliValue $DurationMinutes
}

$RunTimestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$OutRoot = "results/c4-extended/$RunTimestamp"
New-Item -ItemType Directory -Force -Path $OutRoot | Out-Null

$NodeUrls = @(
    "http://localhost:5001",
    "http://localhost:5002",
    "http://localhost:5003",
    "http://localhost:5004"
)

# ─────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────

function Test-NetemApplied {
    param([string]$ContainerName, [int]$ExpectedLossPct)
    $out = docker exec $ContainerName tc qdisc show dev eth0 2>&1
    if ($out -notmatch "netem") {
        Write-Host "  [WARN] netem NOT applied on $ContainerName : $out" -ForegroundColor Yellow
        return $false
    }
    if ($ExpectedLossPct -eq 0) {
        if ($out -match "loss") {
            Write-Host "  [WARN] $ContainerName expected 0% loss but tc reports a loss clause: $out" -ForegroundColor Yellow
            return $false
        }
        return $true
    }
    # Parse "loss 1%" hoặc "loss 1.5%" — chấp nhận cả int lẫn float
    if ($out -match "loss\s+([\d.]+)\s*%") {
        $actual = [double]$matches[1]
        if ([math]::Abs($actual - [double]$ExpectedLossPct) -gt 0.01) {
            Write-Host "  [WARN] $ContainerName expected ${ExpectedLossPct}% loss but tc reports ${actual}% : $out" -ForegroundColor Yellow
            return $false
        }
        return $true
    }
    Write-Host "  [WARN] $ContainerName expected ${ExpectedLossPct}% loss but no loss clause found: $out" -ForegroundColor Yellow
    return $false
}

# ─────────────────────────────────────────────────────────────────────────
# Áp dụng netem TRỰC TIẾP qua docker exec + tc qdisc replace (idempotent).
# Lý do: PowerShell $env:NET_LOSS_PCT không truyền chắc chắn vào container nếu
# docker-compose cache config từ .env (đặc biệt khi .env có BOM khiến compose
# parse fail hoàn toàn) — quan sát: loss=1% repeat 1-5 PASS, sang loss=2% thì
# tc vẫn báo "loss 1%". Fix: KHÔNG phụ thuộc container start script. Sau khi
# containers lên, gọi trực tiếp `tc qdisc replace` với giá trị EXPLICIT —
# không qua env var, không qua start-node.sh, idempotent trên mọi trạng thái.
# ─────────────────────────────────────────────────────────────────────────
# M1 fix 2026-08-29: heterogeneous netem — simulate real VANET where each RSU has different RTT.
# Bugfix 2026-08-30: bảng này TRƯỚC ĐÂY dùng DelayBase/JitterBase TUYỆT ĐỐI,
# nên bất kể $DelayMs sweep truyền vào Apply-Netem là bao nhiêu, giá trị thật
# sự áp lên container luôn bị bảng này ghi đè cứng (15/20/10/18ms) — sweep
# delay hoàn toàn vô tác dụng. Sửa thành OFFSET tương đối cộng vào $DelayMs/
# $JitterMs của scenario hiện tại, để vẫn giữ tính heterogeneous giữa các node
# NHƯNG sweep {5,15,30}ms vẫn phản ánh đúng lên baseline thật.
#
# M3 merge 2026-08-30 (từ bản 1a): chuyển từ OFFSET sang FACTOR để variance
# scale theo delay sweep — realistic hơn cho mô hình mạng (RTT thường tỷ lệ
# với khoảng cách, không phải tuyệt đối).
$NodeNetemTable = @{
    "pbft-node1" = @{ DelayFactor = 1.00; JitterFactor = 1.00; Note = "baseline" }
    "pbft-node2" = @{ DelayFactor = 1.10; JitterFactor = 1.20; Note = "suburban (10% slower)" }
    "pbft-node3" = @{ DelayFactor = 0.90; JitterFactor = 0.80; Note = "highway (10% faster)" }
    "pbft-node4" = @{ DelayFactor = 1.05; JitterFactor = 1.00; Note = "edge (5% slower)" }
}

function Apply-Netem {
    param(
        [int]$LossPct,
        [int]$DelayMs = 15,
        [int]$JitterMs = 5,
        [string[]]$ContainerNames = @("pbft-node1","pbft-node2","pbft-node3","pbft-node4")
    )
    $allOk = $true
    foreach ($c in $ContainerNames) {
        # M3: per-container RTT factor relative to sweep's $DelayMs/$JitterMs
        # Net loss remains the SAME for all 4 (LossPct passed in) so we still measure the
        # same loss level; only delay/jitter differ.
        $entry = $NodeNetemTable[$c]
        if ($null -eq $entry) {
            $nodeDelay = $DelayMs
            $nodeJitter = $JitterMs
            $note = "default (no table entry)"
        } else {
            $nodeDelay  = [int][Math]::Max(1, [Math]::Round([double]$DelayMs  * $entry.DelayFactor))
            $nodeJitter = [int][Math]::Max(0, [Math]::Round([double]$JitterMs * $entry.JitterFactor))
            $note = "$($entry.Note) (delayFactor=$($entry.DelayFactor))"
        }
        $netemArgs = "delay ${nodeDelay}ms ${nodeJitter}ms distribution normal"
        if ($LossPct -gt 0) { $netemArgs += " loss ${LossPct}%" }
        $cmd = "tc qdisc replace dev eth0 root netem $netemArgs"
        Write-Host "  [apply] $c :: $cmd ($note)" -ForegroundColor DarkGray
        $out = docker exec $c sh -c $cmd 2>&1
        if ($LASTEXITCODE -ne 0) {
            Write-Host "  [apply FAIL] $c :: exit=$LASTEXITCODE :: $out" -ForegroundColor Red
            $allOk = $false
            continue
        }
        # Readback assertion ngay — fail fast
        $readback = docker exec $c tc qdisc show dev eth0 2>&1
        if ($LossPct -eq 0) {
            if ($readback -match "loss") {
                Write-Host "  [apply READBACK FAIL] $c expected 0% loss but found: $readback" -ForegroundColor Red
                $allOk = $false
            }
        } else {
            if ($readback -match "loss\s+([\d.]+)\s*%") {
                $actual = [double]$matches[1]
                if ([math]::Abs($actual - [double]$LossPct) -gt 0.01) {
                    Write-Host "  [apply READBACK FAIL] $c expected ${LossPct}% loss but got ${actual}% :: $readback" -ForegroundColor Red
                    $allOk = $false
                }
            } else {
                Write-Host "  [apply READBACK FAIL] $c expected ${LossPct}% loss but no loss clause: $readback" -ForegroundColor Red
                $allOk = $false
            }
        }
    }
    return $allOk
}

function Get-DatabaseInfo {
    param([string]$BaseUrl)
    try {
        return Invoke-RestMethod -Uri "$BaseUrl/database/info" -Method Get -TimeoutSec 5
    } catch {
        return $null
    }
}

# ─────────────────────────────────────────────────────────────────────────
# Bugfix 2026-08-30 (colleague review, điểm 2): "honest chain height" —
# chiều cao chain thật sự đạt tới, đo NGAY TRƯỚC `docker compose down` (khi
# cluster còn sống, còn container để query REST). KHÔNG đặt trong
# analyze-c4-experiment.ps1 vì lúc đó cluster đã down, không còn gì để query.
# Endpoint đúng là /database/info -> database.blocks (đã dùng sẵn trong
# run-c4-backup-scenario.ps1) — KHÔNG phải /api/v1/blockchain/height (endpoint
# này không tồn tại trong codebase).
# "Honest" = giá trị đa số (mode) trong các node còn trả lời được; nếu không
# có đa số rõ ràng (toàn bộ khác nhau) thì lấy max để không đánh giá thấp
# tiến trình thật của cluster.
# ─────────────────────────────────────────────────────────────────────────
function Get-HonestChainHeight {
    param([string[]]$Urls = $NodeUrls)
    $heights = @{}
    foreach ($url in $Urls) {
        $info = Get-DatabaseInfo -BaseUrl $url
        if ($info -and $info.success -and $info.database -and $null -ne $info.database.blocks) {
            $heights[$url] = [int]$info.database.blocks
        }
    }
    if ($heights.Count -eq 0) { return $null }
    $grouped = $heights.Values | Group-Object | Sort-Object @{Expression='Count'; Descending=$true}, @{Expression='Name'; Descending=$true}
    return [PSCustomObject]@{
        height        = [int]$grouped[0].Name
        respondingCnt = $heights.Count
        perNode       = $heights
    }
}

function Send-Transaction {
    param([string]$BaseUrl, [int]$Seq)
    $body = @{
        fromAddress = "node1"
        toAddress   = "node$(($Seq % 4) + 1)"
        amount      = $Seq
    } | ConvertTo-Json
    try {
        Invoke-RestMethod -Uri "$BaseUrl/transactions" -Method Post -Body $body -ContentType "application/json" -TimeoutSec 5 | Out-Null
        return $true
    } catch {
        return $false
    }
}

# So sánh appHash của cùng 1 block index giữa 4 node.
function Compare-AppHashAtIndex {
    param([int]$Index)
    $hashes = @{}
    foreach ($url in $NodeUrls) {
        try {
            $r = Invoke-RestMethod -Uri "$url/database/appHash/$Index" -Method Get -TimeoutSec 5
            if ($r.success) { $hashes[$url] = $r.appHash }
        } catch { }
    }
    if ($hashes.Count -lt 4) { return $null }
    $distinct = $hashes.Values | Select-Object -Unique
    if ($distinct.Count -le 1) {
        return @{ index = $Index; mismatch = $false }
    }
    return @{ index = $Index; mismatch = $true; hashes = $hashes }
}

# ─────────────────────────────────────────────────────────────────────────
# Chạy 1 kịch bản (1 delay level, 1 loss level, 1 repeat, optional inject)
# ─────────────────────────────────────────────────────────────────────────
function Invoke-C4Scenario {
    param(
        [int]$DelayMs,
        [int]$LossPct,
        [int]$RepeatIdx,
        [string]$OutDir,
        [Nullable[int]]$InjectAtBlock = $null
    )

    Write-Host "`n=== C4 scenario: delay=${DelayMs}ms loss=$LossPct% repeat=$RepeatIdx inject=$InjectAtBlock ===" -ForegroundColor Yellow
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

    docker compose down 2>&1 | Out-Null
    # Bugfix 2026-08-30: trước đây $env:NET_DELAY_MS bị hardcode = 15 tại đây,
    # bất kể tham số sweep nào được truyền vào — giờ dùng đúng $DelayMs của
    # scenario hiện tại (tới từ vòng lặp $DelayLevels bên dưới).
    #
    # M3 merge 2026-08-30: Jitter tự động tính = delay/3 (thay vì hardcode 5ms)
    # để realistic hơn.
    $jitterMs = [int][Math]::Max(1, [Math]::Round([double]$DelayMs / 3.0))
    $env:NET_DELAY_MS  = $DelayMs
    $env:NET_JITTER_MS = $jitterMs
    $env:NET_LOSS_PCT  = $LossPct

    # PRE-arm inject env BEFORE `up -d` so docker-compose / `INJECT_APPHASH_FAULT_AT_BLOCK:-` interpolates into container process.env at start, not after.
    if ($null -ne $InjectAtBlock) {
        Write-Host "  [0] Arming fault injection on node1 (Primary @ view 0) at block #$InjectAtBlock ..."
        $env:INJECT_APPHASH_FAULT_AT_BLOCK = "$InjectAtBlock"
    } else {
        Write-Host "  [0] No fault injection this scenario" -ForegroundColor DarkGray
        Remove-Item Env:\INJECT_APPHASH_FAULT_AT_BLOCK -ErrorAction SilentlyContinue
    }

    # M3 merge 2026-08-30: Continuous Byzantine flag — forward INJECT_APPHASH_FAULT_MODE=continuous
    # Nếu node-side chưa support, INJECT_APPHASH_FAULT_AT_BLOCK vẫn hoạt động như cũ.
    if ($EnableContinuousByzantine) {
        Write-Host "  [0] EnableContinuousByzantine ON (INJECT_APPHASH_FAULT_MODE=continuous)" -ForegroundColor Magenta
        $env:INJECT_APPHASH_FAULT_MODE = "continuous"
    } else {
        Remove-Item Env:\INJECT_APPHASH_FAULT_MODE -ErrorAction SilentlyContinue
    }

    docker compose up -d 2>&1 | Out-Null
    Write-Host "  [1] Waiting 15s for cluster stabilize..."
    Start-Sleep -Seconds 15

    # 1b. Áp dụng netem TRỰC TIẾP qua docker exec + tc qdisc replace — single source of truth
    if (-not (Apply-Netem -LossPct $LossPct -DelayMs $DelayMs -JitterMs $jitterMs)) {
        Write-Host "  [ABORT] Apply-Netem failed — delay=${DelayMs}ms loss=${LossPct}% chua that su duoc ap dung, huy scenario" -ForegroundColor Red
        docker compose down 2>&1 | Out-Null
        return $null
    }

    # 2. Verify netem thực sự áp dụng ĐÚNG % loss trên cả 4 container
    $netemOk = $true
    foreach ($c in @("pbft-node1", "pbft-node2", "pbft-node3", "pbft-node4")) {
        if (-not (Test-NetemApplied -ContainerName $c -ExpectedLossPct $LossPct)) { $netemOk = $false }
    }
    if (-not $netemOk) {
        Write-Host "  [ABORT] netem verification failed — ket qua se khong tin cay, huy scenario nay" -ForegroundColor Red
        docker compose down 2>&1 | Out-Null
        return $null
    }

    # 3. Bơm tải liên tục trong $DurationMinutes phút, theo dõi appHash mỗi block mới
    $endTime = (Get-Date).AddMinutes($DurationMinutes)
    $seq = 0
    $checkedUpTo = -1
    $mismatches = @()
    # Bugfix 2026-08-30 (điểm 2): theo dõi mốc thời gian để tính recoveryTimeMs
    # sau này — thời điểm mismatch đầu tiên, và thời điểm block cuối cùng được
    # xác nhận (committed) trong toàn bộ run, đo bằng đồng hồ của script này
    # (không phụ thuộc timestamp trong log).
    $firstMismatchAt = $null
    $lastBlockCommitAt = $null

    while ((Get-Date) -lt $endTime) {
        Send-Transaction -BaseUrl $NodeUrls[0] -Seq $seq | Out-Null
        $seq++

        $info = Get-DatabaseInfo -BaseUrl $NodeUrls[0]
        if ($info -and $info.lastBlock) {
            $latestIndex = $info.lastBlock.index
            for ($i = $checkedUpTo + 1; $i -le $latestIndex; $i++) {
                $cmp = Compare-AppHashAtIndex -Index $i
                if ($null -ne $cmp) {
                    $checkedUpTo = $i
                    $lastBlockCommitAt = Get-Date
                    if ($cmp.mismatch) {
                        Write-Host "  [MISMATCH] block #$i appHash diverge giua cac node" -ForegroundColor Red
                        $mismatches += $cmp
                        if ($null -eq $firstMismatchAt) { $firstMismatchAt = Get-Date }
                    }
                }
            }
        }

        Start-Sleep -Milliseconds $TxIntervalMs
    }

    # 3b. Bugfix 2026-08-30 (điểm 2): honest chain height PHẢI đo ở đây, TRƯỚC
    # `docker compose down` — sau khi down thì không còn container nào để query
    # REST nữa. recoveryTimeMs = null nếu KHÔNG có mismatch (không cần phục hồi),
    # hoặc nếu có mismatch nhưng chain không committed thêm block nào sau đó
    # (treo vĩnh viễn trong suốt run). Ngược lại = thời gian từ mismatch đầu
    # tiên tới lần commit cuối cùng quan sát được (bằng chứng chain đã tiếp
    # tục tăng sau khi diverge, tức "tự phục hồi").
    $honestChain = Get-HonestChainHeight -Urls $NodeUrls
    $recoveryTimeMs = $null
    $recovered = $false
    if ($mismatches.Count -gt 0 -and $null -ne $firstMismatchAt) {
        if ($null -ne $lastBlockCommitAt -and $lastBlockCommitAt -gt $firstMismatchAt) {
            $recoveryTimeMs = [math]::Round(($lastBlockCommitAt - $firstMismatchAt).TotalMilliseconds, 0)
            $recovered = $true
        } else {
            $recovered = $false  # chain dừng lại đúng tại/trước điểm mismatch = "treo vĩnh viễn" trong run này
        }
    }

    # 4. Thu log + đếm "AppHash divergence" (log thật, không phải chữ REJECT)
    foreach ($n in 1..4) {
        docker compose logs "node$n" 2>&1 | Out-File "$OutDir/node${n}.log" -Encoding utf8
    }

    $divergenceLines = @()
    foreach ($n in 1..4) {
        $lines = Select-String -Path "$OutDir/node${n}.log" -Pattern "AppHash divergence" -ErrorAction SilentlyContinue
        foreach ($l in $lines) { $divergenceLines += $l.Line }
    }
    $divergenceLines | Out-File "$OutDir/appHash_divergence.log" -Encoding utf8

    $result = [PSCustomObject]@{
        delayMs              = $DelayMs
        lossPct              = $LossPct
        repeat               = $RepeatIdx
        injectAtBlock        = $InjectAtBlock
        durationMinutes      = $DurationMinutes
        txSent               = $seq
        blocksChecked        = $checkedUpTo + 1
        naturalOrInjectedMismatches = $mismatches.Count
        divergenceLogCount   = $divergenceLines.Count
        mismatchDetails      = $mismatches
        honestChainHeight    = if ($honestChain) { $honestChain.height } else { $null }
        honestChainRespondingNodes = if ($honestChain) { $honestChain.respondingCnt } else { 0 }
        recovered            = $recovered
        recoveryTimeMs       = $recoveryTimeMs
    }
    $result | ConvertTo-Json -Depth 6 | Out-File "$OutDir/result.json" -Encoding utf8

    docker compose down 2>&1 | Out-Null
    return $result
}

# ─────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "C4-extended: Digest agreement under real network delay x loss" -ForegroundColor Cyan
Write-Host "Delay levels: $($DelayLevels -join ', ')ms  |  Loss levels: $($LossLevels -join ', ')%  |  Duration/run: ${DurationMinutes}min  |  Natural x $NaturalRepeats  |  Inject x $InjectRepeats  |  ContinuousByzantine=$EnableContinuousByzantine" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

$allResults = @()

# ── Phase 1 — natural mismatch (KHÔNG inject), N repeat cho MỖI (delay, loss) ──
foreach ($delay in $DelayLevels) {
    foreach ($loss in $LossLevels) {
        for ($rep = 1; $rep -le $NaturalRepeats; $rep++) {
            $dir = "$OutRoot/delay${delay}ms/loss${loss}pct/natural_rep${rep}"
            $r = Invoke-C4Scenario -DelayMs $delay -LossPct $loss -RepeatIdx $rep -OutDir $dir
            if ($r) { $allResults += $r }
        }
    }
}

# ── Phase 2 — injected fault, N repeat cho MỖI (delay, loss) ──
foreach ($delay in $DelayLevels) {
    foreach ($loss in $LossLevels) {
        for ($rep = 1; $rep -le $InjectRepeats; $rep++) {
            $dir = "$OutRoot/delay${delay}ms/loss${loss}pct/injected_rep${rep}"
            $injectBlock = $InjectBlockStart + ($rep - 1) * 3
            $r = Invoke-C4Scenario -DelayMs $delay -LossPct $loss -RepeatIdx $rep -OutDir $dir -InjectAtBlock $injectBlock
            if ($r) { $allResults += $r }
        }
    }
}

$allResults | ConvertTo-Json -Depth 6 | Out-File "$OutRoot/summary.json" -Encoding utf8
Write-Host "`n============================================================" -ForegroundColor Cyan
Write-Host "C4-extended hoan tat. Ket qua: $OutRoot" -ForegroundColor Green
Write-Host "Chay scripts/analyze-c4-experiment.ps1 de tinh FPR/DDR + detection latency." -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Cyan