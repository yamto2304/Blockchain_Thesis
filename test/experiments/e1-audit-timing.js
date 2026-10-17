'use strict';

/**
 * E1 — Kiểm toán tuân thủ trên hệ thống tham chiếu (requirement/v3.1/Bo-sung-thuc-nghiem.md §2).
 *
 *   S1–S3  chạy C1a, C1b, C2, C3a, C3b (test/rq2/analyzer.js) và 19 kịch bản C4 (test/rq2/c4_scenario_runner.js)
 *          trên test/rq2/src; thêm C5 (cây test/unit, kịch bản mở rộng của mutant M5).
 *   S4     lặp toàn bộ kiểm toán RUNS lần × ITERATIONS vòng; ghi trung bình, độ lệch chuẩn, min/max;
 *          đo riêng thời gian từng tiêu chí sau khi đồ thị được dựng (Bảng 2).
 *   S5     xuất JSON từng tiêu chí vào test/results/runs/<runId>/.
 *
 * Tham số (nguồn):
 *   RUNS = 4, ITERATIONS = 80           — §2.2 S4 và §10.2 ("tối thiểu 4 lần chạy độc lập × 80 vòng")
 *   COV_GATE_PERCENT = 5                — §10.2 ("CoV trong lượt < 5 % là điều kiện nhận số liệu")
 *   CI_GATE_MS = 30                     — Bảng 12 (audit time < 30 ms)
 * Không có warm-up: §10.2 chỉ bắt buộc warm-up cho microbenchmark; vòng đầu của mỗi lượt vẫn được tính.
 *
 * Chạy: node test/experiments/e1-audit-timing.js
 */

process.env.BENCHMARK = '1'; // tắt logInfo của src khi nạp module thực thi

const path = require('path');
const { auditSrcDir, auditTestDir } = require('../rq2/analyzer');
const { evaluateScenarios } = require('../rq2/c4_scenario_runner');
const { startRun, stats, REPO_ROOT } = require('./lib/provenance');

const RUNS = 4;
const ITERATIONS = 80;
const COV_GATE_PERCENT = 5;
const CI_GATE_MS = 30;

const SRC_DIR = path.join(REPO_ROOT, 'test', 'rq2', 'src');
const TEST_DIR = path.join(REPO_ROOT, 'test', 'unit');
const STATIC_PHASES = ['graph', 'C1a', 'C1b', 'C2', 'C3a', 'C3b'];

async function oneAudit() {
    const timings = {};
    const t0 = process.hrtime.bigint();
    const audit = auditSrcDir(SRC_DIR, { timings });
    const t1 = process.hrtime.bigint();
    const c4 = await evaluateScenarios(SRC_DIR);
    const t2 = process.hrtime.bigint();
    const c5 = auditTestDir(TEST_DIR, SRC_DIR);
    const t3 = process.hrtime.bigint();
    timings.static = Number(t1 - t0) / 1e6;
    timings.C4 = Number(t2 - t1) / 1e6;
    timings.C5 = Number(t3 - t2) / 1e6;
    timings.totalC1toC4 = Number(t2 - t0) / 1e6;
    return { audit, c4, c5, timings };
}

async function main() {
    const run = startRun('E1', {
        srcDir: path.relative(REPO_ROOT, SRC_DIR),
        testDir: path.relative(REPO_ROOT, TEST_DIR),
        runs: { value: RUNS, source: 'Bo-sung-thuc-nghiem.md §2.2 S4, §10.2' },
        iterationsPerRun: { value: ITERATIONS, source: 'Bo-sung-thuc-nghiem.md §2.2 S4, §10.2' },
        covGatePercent: { value: COV_GATE_PERCENT, source: 'Bo-sung-thuc-nghiem.md §10.2' },
        ciGateMs: { value: CI_GATE_MS, source: 'Bo-sung-thuc-nghiem.md Bảng 12' },
        warmup: 'none (§10.2 requires warm-up only for microbenchmarks)',
    });

    let last = null;
    const perRun = [];
    const pooled = { totalC1toC4: [], static: [], C4: [], C5: [] };
    for (const k of STATIC_PHASES) pooled[k] = [];

    for (let r = 0; r < RUNS; r++) {
        const totals = [];
        for (let i = 0; i < ITERATIONS; i++) {
            last = await oneAudit();
            totals.push(last.timings.totalC1toC4);
            for (const k of Object.keys(pooled)) pooled[k].push(last.timings[k] ?? 0);
        }
        const s = stats(totals);
        perRun.push({ run: r + 1, ...s, covGatePassed: s.cvPercent < COV_GATE_PERCENT });
    }

    const { audit, c4, c5 } = last;
    const rel = (f) => path.relative(SRC_DIR, f).split(path.sep).join('/');
    run.write('c1.json', {
        criterion: 'C1', modules: audit.allFiles.length, interLayerEdges: audit.interLayerEdges,
        c1a_violations: audit.c1_violations, c1a_violation_details: audit.c1_violation_details,
        c1b_violations: audit.c1b_violations, c1b_violation_details: audit.c1b_violation_details,
        edges: audit.edges.filter(e => e.fromLayer >= 0 && e.toLayer >= 0 && e.fromLayer !== e.toLayer)
            .map(e => ({ from: rel(e.from), fromLayer: e.fromLayer, to: rel(e.to), toLayer: e.toLayer })),
    });
    run.write('c2.json', { criterion: 'C2', illegalCommitSites: audit.c2_illegal_sites, writeSetViolations: audit.c2_writeset_violations });
    run.write('c3.json', {
        criterion: 'C3', c3a_violations: audit.c3_violations, c3a_violation_details: audit.c3_violation_details,
        c3b_violations: audit.c3_surface_violations.length, c3b_violation_details: audit.c3_surface_violations,
    });
    run.write('c4.json', {
        criterion: 'C4', scenarios: c4.results.length, divergence: c4.totalDivergence, clean: c4.totalClean,
        DDR: c4.DDR, FPR: c4.FPR, allCorrect: c4.allCorrect, results: c4.results,
    });
    run.write('c5.json', { criterion: 'C5', ...c5 });

    const phaseStats = Object.fromEntries(Object.entries(pooled).map(([k, v]) => [k, stats(v)]));
    const allRunsPassCov = perRun.every(r => r.covGatePassed);
    run.write('timing.json', { unit: 'ms', perRun, pooled: phaseStats, allRunsPassCovGate: allRunsPassCov });

    const summary = {
        modules: audit.allFiles.length,
        interLayerEdges: audit.interLayerEdges,
        violations: {
            C1a: audit.c1_violations, C1b: audit.c1b_violations, C2: audit.c2_illegal_sites + audit.c2_writeset_violations,
            C3a: audit.c3_violations, C3b: audit.c3_surface_violations.length, C5: c5.c5_violations,
        },
        C4: { DDR: c4.DDR, FPR: c4.FPR, scenarios: c4.results.length },
        auditTimeMs: { mean: phaseStats.totalC1toC4.mean, std: phaseStats.totalC1toC4.std, min: phaseStats.totalC1toC4.min, max: phaseStats.totalC1toC4.max },
        // Bảng 12 chỉ ghi "audit time < 30 ms", không nói theo trung bình hay max → báo cả hai
        ciGate: { thresholdMs: CI_GATE_MS, meanPassed: phaseStats.totalC1toC4.mean < CI_GATE_MS, maxPassed: phaseStats.totalC1toC4.max < CI_GATE_MS },
        covGatePassedAllRuns: allRunsPassCov,
    };
    run.finish(summary);

    const f = (x) => x.toFixed(3);
    console.log(`E1 run ${run.runId} → ${path.relative(REPO_ROOT, run.dir)}`);
    console.log(`  modules=${summary.modules} interLayerEdges=${summary.interLayerEdges}`);
    console.log(`  violations ${JSON.stringify(summary.violations)}`);
    console.log(`  C4 scenarios=${c4.results.length} DDR=${c4.DDR.toFixed(3)} FPR=${c4.FPR.toFixed(3)}`);
    for (const r of perRun) console.log(`  run ${r.run}: mean=${f(r.mean)} std=${f(r.std)} min=${f(r.min)} max=${f(r.max)} ms CoV=${r.cvPercent.toFixed(2)}% ${r.covGatePassed ? 'OK' : 'FAIL (CoV ≥ 5%)'}`);
    console.log(`  audit C1–C4 (pooled ${RUNS}×${ITERATIONS}): mean=${f(phaseStats.totalC1toC4.mean)} max=${f(phaseStats.totalC1toC4.max)} ms; CI gate < ${CI_GATE_MS} ms: mean ${summary.ciGate.meanPassed ? 'PASS' : 'FAIL'}, max ${summary.ciGate.maxPassed ? 'PASS' : 'FAIL'}`);
    console.log(`  per phase mean (ms): ${['graph', ...STATIC_PHASES.slice(1), 'C4', 'C5'].map(k => `${k}=${f(phaseStats[k].mean)}`).join(' ')}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
