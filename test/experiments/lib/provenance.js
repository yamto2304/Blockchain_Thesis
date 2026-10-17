'use strict';

/**
 * Hồ sơ chạy (run provenance) cho các thực nghiệm — requirement/v3.1/Bo-sung-thuc-nghiem.md §1.3, §11.2:
 * mỗi lần chạy ghi mã lần chạy, commit mã nguồn, cấu hình đầy đủ, thời điểm, cấu hình máy, và kết quả
 * JSON theo từng tiêu chí vào một thư mục có dấu thời gian.
 *
 * Cấu hình máy ghi hai phần:
 *   - documented: tham chiếu bảng cấu hình chính thức (docs/environment/moi-truong-trien-khai.md §2);
 *   - measured:   đọc trực tiếp lúc chạy (os.cpus, os.totalmem, process.version) để phát hiện chạy nhầm máy.
 *
 * Thư mục kết quả: test/results/runs/<runId>/ — không ghi đè các file kết quả có sẵn trong test/results/.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const RUNS_DIR = path.join(REPO_ROOT, 'test', 'results', 'runs');
const MACHINE_DOC = 'docs/environment/moi-truong-trien-khai.md';

function git(cmd) {
    try { return execSync(`git ${cmd}`, { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); }
    catch (_) { return null; }
}

function measuredMachine() {
    const cpus = os.cpus();
    return {
        cpuModel: cpus[0]?.model?.trim() ?? null,
        logicalCpus: cpus.length,
        totalMemGiB: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
        platform: os.platform(),
        osRelease: os.release(),
        arch: os.arch(),
        node: process.version,
    };
}

/**
 * Bắt đầu một lần chạy: tạo thư mục kết quả và ghi provenance.json.
 * @param {string} experimentId - ví dụ 'E1', 'E2', 'E4'
 * @param {Object} config - toàn bộ tham số của lần chạy, mỗi tham số kèm nguồn (xem các script gọi)
 * @returns {{ runId: string, dir: string, write: (name: string, data: Object) => string, finish: (summary: Object) => void }}
 */
function startRun(experimentId, config) {
    const startedAt = new Date();
    const stamp = startedAt.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const runId = `${experimentId}-${stamp}`;
    const dir = path.join(RUNS_DIR, runId);
    fs.mkdirSync(dir, { recursive: true });

    const dirtyFiles = (git('status --porcelain') || '').split('\n').filter(Boolean);
    const provenance = {
        runId,
        experimentId,
        startedAt: startedAt.toISOString(),
        source: {
            commit: git('rev-parse HEAD'),
            branch: git('rev-parse --abbrev-ref HEAD'),
            dirty: dirtyFiles.length > 0,
            dirtyFileCount: dirtyFiles.length,
        },
        machine: { documented: `${MACHINE_DOC} §2 (Bảng cấu hình phần cứng)`, measured: measuredMachine() },
        config,
        command: process.argv.slice(1).map(a => path.relative(REPO_ROOT, a) || a).join(' '),
    };
    const write = (name, data) => {
        const p = path.join(dir, name);
        fs.writeFileSync(p, JSON.stringify(data, null, 2));
        return p;
    };
    write('provenance.json', provenance);
    return {
        runId, dir, write,
        finish(summary) {
            provenance.finishedAt = new Date().toISOString();
            provenance.summary = summary;
            write('provenance.json', provenance);
        },
    };
}

/** Thống kê mô tả (trung bình, độ lệch chuẩn mẫu, CoV, phân vị) — cùng công thức với test/rq3/rq3_overhead.js. */
function stats(arr) {
    const a = [...arr].sort((x, y) => x - y);
    const n = a.length;
    const mean = a.reduce((s, x) => s + x, 0) / n;
    const variance = n > 1 ? a.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1) : 0;
    const std = Math.sqrt(variance);
    const pct = (p) => a[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))];
    return {
        n, mean, std, cvPercent: mean > 0 ? (std / mean) * 100 : 0,
        p50: pct(0.50), p95: pct(0.95), p99: pct(0.99), min: a[0], max: a[n - 1],
    };
}

module.exports = { startRun, stats, REPO_ROOT, RUNS_DIR, MACHINE_DOC };
