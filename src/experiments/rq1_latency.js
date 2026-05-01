'use strict';
process.env.BENCHMARK = '1'; // silence logInfo() trong pbftService và executionEngine

/**
 * RQ1 — Consensus Latency: PoC-BFT (weighted CS) vs Standard PBFT (equal weight)
 *
 * Hypothesis: CS-weighted primary selection giữ primary ổn định hơn round-robin,
 * giảm commit latency trung bình.
 *
 * Cải thiện so với v1 (2025-05-01):
 *   [1] ROUNDS=100, WARMUP=20 → 80 measurement samples/run
 *   [2] Network latency sweep: latencyMs ∈ {0, 10, 50, 100} ms (RQ1.b)
 *   [3] N sweep: N ∈ {4, 7, 10} (RQ1.a)
 *   [4] REPEAT_RUNS=5, report mean ± stddev across runs (bao gồm stdP99)
 *   [5] Jitter model: networkLatency ~ N(μ, σ=μ×0.3), Box-Muller
 *
 * Limitations (ghi nhan cho thesis):
 *   - In-process simulation, khong co real network I/O
 *   - p50 ~ 0ms tren Windows (timer resolution ~1ms); dung mean de so sanh
 *   - Jitter inject qua setTimeout per-message, khong phai per-round
 *   - [3.1] p99 voi latency cao (100ms) co CV~20% (stddev~8ms tren mean~40ms)
 *     -> khong the claim p99 chinh xac; chi report mean lam primary metric
 *   - [3.2] Overhead am (~-30% den -70%) den tu primary selection khac nhau:
 *     PoC-BFT giu node-0 lam primary co dinh (CS cao nhat),
 *     PBFT rotate primary theo round-robin -> overhead scheduling cao hon.
 *     Day KHONG phai do view change (khong co faulty node trong benchmark).
 *     Can giai thich artifact nay trong thesis Section 6.2.
 *   - noRegressionClaim: overhead < +REGRESSION_THRESHOLD_PCT (5%);
 *     overhead am la favorable, khong phai bug
 *
 * Paper citation: Section 6.2, Table 4, RQ1.
 */

const { createCluster } = require('./utils/clusterFactory');
const { printHeader, printTable, latencyStats, saveJSON, printInfo } = require('./utils/reporter');

// ─── Experiment parameters ────────────────────────────────────────────────────
const ROUNDS      = 100;  // tong rounds moi run; measurement = ROUNDS - WARMUP = 80
const WARMUP      = 20;   // bo warmup rounds (JIT can ~20 rounds de optimize)
const REPEAT_RUNS = 5;    // repeat moi config -> do variance across runs

const N_CONFIGS      = [4, 7, 10];
const LATENCY_CONFIGS = [0, 10, 50, 100]; // ms; 200ms bỏ do runtime quá dài

// Jitter CV = 0.3 → σ = 30% của μ (typical VANET coefficient of variation)
const JITTER_CV = 0.3;

// Regression threshold: PoC-BFT được coi là "no regression" nếu overhead < +5%
// Overhead âm = PoC-BFT nhanh hơn PBFT = favorable
const REGRESSION_THRESHOLD_PCT = 5;

// ─── Jitter model ─────────────────────────────────────────────────────────────
function sampleGaussian() {
    let u, v;
    do { u = Math.random(); } while (u === 0);
    do { v = Math.random(); } while (v === 0);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function createClusterWithJitter(n, muMs, useWeightedCS) {
    const cluster = createCluster({ n, networkLatencyMs: 0, useWeightedCS });
    if (muMs === 0) return cluster;

    const sigma = muMs * JITTER_CV;

    // Verify patch target exists — fail fast nếu clusterFactory refactor đổi tên
    if (typeof cluster._deliverMessage !== 'function') {
        throw new Error('Jitter patch failed: cluster._deliverMessage not found. Check clusterFactory.js');
    }

    const originalDeliver = cluster._deliverMessage.bind(cluster);
    cluster._deliverMessage = async (node, message) => {
        const jitterMs = Math.max(0, muMs + sigma * sampleGaussian());
        if (jitterMs > 0) await new Promise(r => setTimeout(r, jitterMs));
        return originalDeliver(node, message);
    };
    return cluster;
}

// ─── Battery seed ─────────────────────────────────────────────────────────────
function seedBatteries(cluster) {
    cluster.applyBatteryState({
        batteryId: 'bat-n0-01', ownerNodeId: 'node-0',
        depositStatus: 'deposited', cycleCount: 20, healthScore: 95,
        maxCycle: 500, nominalCapacity: 100, depositedAt: Date.now() - 3600_000,
    });
    cluster.applyBatteryState({
        batteryId: 'bat-n0-02', ownerNodeId: 'node-0',
        depositStatus: 'deposited', cycleCount: 50, healthScore: 85,
        maxCycle: 500, nominalCapacity: 100, depositedAt: Date.now() - 7200_000,
    });
    cluster.applyBatteryState({
        batteryId: 'bat-n1-01', ownerNodeId: 'node-1',
        depositStatus: 'deposited', cycleCount: 200, healthScore: 70,
        maxCycle: 500, nominalCapacity: 100, depositedAt: Date.now() - 1800_000,
    });
}

// ─── Single run ───────────────────────────────────────────────────────────────
async function runSingleRun(n, latencyMs, useWeightedCS) {
    const cluster = createClusterWithJitter(n, latencyMs, useWeightedCS);
    if (useWeightedCS) seedBatteries(cluster);
    const all = await cluster.runRounds(ROUNDS);
    cluster.destroy(); // clear viewChangeTimers so event loop stays clean between runs
    return all.slice(WARMUP);
}

// ─── Multi-run aggregate ──────────────────────────────────────────────────────
async function runConfig(label, n, latencyMs, useWeightedCS) {
    const runs = [];

    for (let r = 0; r < REPEAT_RUNS; r++) {
        process.stdout.write(`    run ${r + 1}/${REPEAT_RUNS}...`);
        const samples = await runSingleRun(n, latencyMs, useWeightedCS);
        const stats   = latencyStats(samples);
        // raw values (không qua toFixed) để tính aggregate chính xác
        const rawMean = samples.reduce((a, b) => a + b, 0) / samples.length;
        const rawP99  = parseFloat(stats.p99);
        const rawP50  = parseFloat(stats.p50);
        runs.push({ ...stats, rawMean, rawP99, rawP50 });
        process.stdout.write(` mean=${rawMean.toFixed(3)}ms p99=${stats.p99}ms\n`);
    }

    const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
    const std = (arr) => {
        const m = avg(arr);
        return arr.length > 1
            ? Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1))
            : 0;
    };

    const rawMeans = runs.map(r => r.rawMean);
    const rawP99s  = runs.map(r => r.rawP99);
    const rawP50s  = runs.map(r => r.rawP50);

    const avgRawMean = avg(rawMeans);

    return {
        label, n, latencyMs, useWeightedCS,
        avgRawMean,
        avgMean:  avgRawMean.toFixed(3),
        avgP50:   avg(rawP50s).toFixed(2),
        stdP50:   std(rawP50s).toFixed(2),
        avgP99:   avg(rawP99s).toFixed(1),
        stdP99:   std(rawP99s).toFixed(1),   // [FIX 2.2] thêm stdP99
        runs,
    };
}

// ─── Overhead calculation ─────────────────────────────────────────────────────
// [FIX 2.1] noRegressionClaim: overhead < REGRESSION_THRESHOLD_PCT
// Overhead âm = PoC-BFT nhanh hơn PBFT (favorable).
// Regression xảy ra khi overhead > +threshold (PoC-BFT chậm hơn đáng kể).
function calcOverhead(poc, pbft) {
    return pbft.avgRawMean > 0
        ? ((poc.avgRawMean - pbft.avgRawMean) / pbft.avgRawMean * 100)
        : 0;
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    printHeader('RQ1', 'Consensus Latency — PoC-BFT vs Standard PBFT (v2)');
    printInfo(`Setup: ROUNDS=${ROUNDS}, WARMUP=${WARMUP}, measurement=${ROUNDS - WARMUP} samples/run`);
    printInfo(`Repeat runs: ${REPEAT_RUNS} | Jitter: N(mu, sigma=mu*${JITTER_CV}) | Regression threshold: +${REGRESSION_THRESHOLD_PCT}%`);
    printInfo(`Note: p50~0ms on Windows (timer resolution ~1ms); use mean for comparison`);

    // ── RQ1.a: N sweep ────────────────────────────────────────────────────────
    printInfo('\n── RQ1.a: N sweep (latencyMs=0, CPU-only) ──');
    const rq1a = [];
    for (const n of N_CONFIGS) {
        printInfo(`  N=${n}:`);
        const poc  = await runConfig(`PoC-BFT n=${n}`, n, 0, true);
        const pbft = await runConfig(`PBFT    n=${n}`, n, 0, false);
        const overhead = calcOverhead(poc, pbft);
        rq1a.push({ n, poc, pbft, overheadPct: overhead.toFixed(1) });
    }

    printTable(
        `RQ1.a — N Sweep (latency=0ms, ${ROUNDS - WARMUP} samples × ${REPEAT_RUNS} runs)`,
        ['N', 'f', 'Mode', 'Mean (ms)', 'p50 (ms)', '±σ p50', 'p99 (ms)', '±σ p99', 'Overhead%'],
        rq1a.flatMap(({ n, poc, pbft, overheadPct }) => [
            [n, Math.floor((n-1)/3), 'PoC-BFT', poc.avgMean, poc.avgP50, `±${poc.stdP50}`, poc.avgP99, `±${poc.stdP99}`, `${overheadPct}%`],
            ['', '',                 'PBFT',    pbft.avgMean, pbft.avgP50, `±${pbft.stdP50}`, pbft.avgP99, `±${pbft.stdP99}`, '—'],
        ])
    );

    // ── RQ1.b: Latency sweep ──────────────────────────────────────────────────
    printInfo('\n── RQ1.b: Latency sweep (N=4, jitter model) ──');
    const rq1b = [];
    for (const latMs of LATENCY_CONFIGS) {
        printInfo(`  latency=${latMs}ms:`);
        const poc  = await runConfig(`PoC-BFT lat=${latMs}ms`, 4, latMs, true);
        const pbft = await runConfig(`PBFT    lat=${latMs}ms`, 4, latMs, false);
        const overhead = calcOverhead(poc, pbft);
        rq1b.push({ latMs, poc, pbft, overheadPct: overhead.toFixed(1) });
    }

    printTable(
        `RQ1.b — Latency Sweep (N=4, jitter sigma=mu*${JITTER_CV}, ${ROUNDS - WARMUP} samples x ${REPEAT_RUNS} runs)`,
        ['lat μ (ms)', 'σ (ms)', 'Mode', 'Mean (ms)', 'p50 (ms)', '±σ p50', 'p99 (ms)', '±σ p99', 'Overhead%'],
        rq1b.flatMap(({ latMs, poc, pbft, overheadPct }) => [
            [latMs, (latMs * JITTER_CV).toFixed(0), 'PoC-BFT', poc.avgMean, poc.avgP50, `±${poc.stdP50}`, poc.avgP99, `±${poc.stdP99}`, `${overheadPct}%`],
            ['',    '',                              'PBFT',    pbft.avgMean, pbft.avgP50, `±${pbft.stdP50}`, pbft.avgP99, `±${pbft.stdP99}`, '—'],
        ])
    );

    // ── Novelty claim ─────────────────────────────────────────────────────────
    // [FIX 2.1] noRegression: overhead phải < +threshold (không phải <= 5 bắt mọi âm)
    // Nếu overhead = +4.9% thì KHÔNG supported (gần ngưỡng, cần review)
    const allOverheads = [
        ...rq1a.map(r => parseFloat(r.overheadPct)),
        ...rq1b.map(r => parseFloat(r.overheadPct)),
    ];
    const maxOverhead   = Math.max(...allOverheads);
    const minOverhead   = Math.min(...allOverheads);
    // noRegression = không có config nào PoC-BFT chậm hơn PBFT quá threshold
    const noRegression  = allOverheads.every(v => v < REGRESSION_THRESHOLD_PCT);
    // noveltyClaim = PoC-BFT nhanh hơn PBFT ở ít nhất 1 config (overhead âm)
    const noveltyClaim  = minOverhead < 0;

    console.log('\n  -- Novelty Claim Summary --');
    console.log(`  Overhead range: ${minOverhead.toFixed(1)}% to ${maxOverhead.toFixed(1)}% (negative = PoC-BFT faster)`);
    console.log(`  Artifact note: advantage from primary stability (CS-fixed vs round-robin), not view change`);
    console.log(`  Regression threshold: +${REGRESSION_THRESHOLD_PCT}%`);
    console.log(`  No regression claim (max overhead < +${REGRESSION_THRESHOLD_PCT}%): ${noRegression ? '[SUPPORTED]' : '[NOT SUPPORTED]'}`);
    console.log(`  Performance advantage claim (PoC-BFT faster in >=1 config): ${noveltyClaim ? '[SUPPORTED]' : '[NOT SUPPORTED]'}`);

    const out = {
        rq: 'RQ1', version: 3,
        setup: {
            rounds: ROUNDS, warmup: WARMUP, measurementSamples: ROUNDS - WARMUP,
            repeatRuns: REPEAT_RUNS, jitterCV: JITTER_CV,
            regressionThresholdPct: REGRESSION_THRESHOLD_PCT,
            nConfigs: N_CONFIGS, latencyConfigs: LATENCY_CONFIGS,
            platformNote: 'Windows timer resolution ~1ms; p50 may show 0ms; use mean for comparison',
        },
        rq1a, rq1b,
        conclusion: {
            overheadRangePct: `${minOverhead.toFixed(1)}% to ${maxOverhead.toFixed(1)}%`,
            noRegressionClaim: noRegression,
            noveltyClaim,
        },
        timestamp: new Date().toISOString(),
    };
    saveJSON('rq1_latency', out);
    return out;
}

module.exports = { main };
if (require.main === module) main().catch(console.error).finally(() => process.exit(0));
