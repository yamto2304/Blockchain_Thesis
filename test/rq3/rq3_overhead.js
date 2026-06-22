'use strict';

/*
 * rq3_overhead.js — RQ3: Architectural Overhead Benchmark
 * ---------------------------------------------------------------------------
 * Measures the two architecture-attributable runtime costs mandated by the
 * criteria: (i) the abstract L2->L3 interface dispatch (C3) and (ii) the
 * per-block SHA-256 appHash digest over the application state (C4).
 *
 * Naming note: this is RQ3 in the paper (Section IV). Earlier drafts labelled
 * it "RQ4"; the label is corrected here for consistency.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Deterministic mock state store (500 records) — fixed values for reproducibility.
const mockStateStore = {};
for (let i = 0; i < 500; i++) {
    mockStateStore[`BAT-${i}`] = {
        batteryId: `BAT-${i}`,
        ownerNodeId: `node-${i % 10}`,
        cycleCount: (i * 7) % 500,
        healthScore: 80 + (i % 20),
        nominalCapacity: 75,
        measuredAt: 1700000000000 + i,
    };
}

class ExecutionEngine {
    processProposal(block) { return true; }
    finalizeBlock(block, results) { return 'hash'; }
}
const L3_Concrete = new ExecutionEngine();
const InterfaceWrapper = {
    processProposal: (b) => L3_Concrete.processProposal(b),
    finalizeBlock: (b, r) => L3_Concrete.finalizeBlock(b, r),
};

function computeAppHash(stateStore) {
    const keys = Object.keys(stateStore).sort();
    let str = '{';
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        str += `"${k}":${JSON.stringify(stateStore[k])}${i < keys.length - 1 ? ',' : ''}`;
    }
    str += '}';
    return crypto.createHash('sha256').update(str).digest('hex');
}

// ---------------------------------------------------------------------------
// Statistical measurement protocol
// ---------------------------------------------------------------------------
// Timing is the only stochastic part of the evaluation (the structural and
// scenario checks are deterministic and bit-identical across runs). We therefore
// report it with an explicit protocol and full dispersion statistics rather than
// a single number:
//   * PER-CALL DISTRIBUTION: time each individual appHash digest (N_SAMPLES
//     calls) to obtain mean, sample standard deviation, coefficient of
//     variation (CV), and the p50/p95/p99 tail.
//   * REPRODUCIBILITY: repeat the whole measurement R_REPEAT times and report
//     the standard deviation of the per-repetition means, which quantifies how
//     stable the *average* is from run to run.

const WARMUP_CALLS = 2000;
const N_SAMPLES = 0;        // (pooled sampling used instead; see below)
const R_REPEAT = 10;        // independent repetitions for reproducibility
const REPEAT_SAMPLES = 3000;

function stats(arr) {
    const a = [...arr].sort((x, y) => x - y);
    const n = a.length;
    const mean = a.reduce((s, x) => s + x, 0) / n;
    const variance = n > 1 ? a.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1) : 0;
    const std = Math.sqrt(variance);
    const pct = (p) => a[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))];
    const p25 = pct(0.25), p75 = pct(0.75);
    return {
        n, mean, std,
        cvPercent: mean > 0 ? (std / mean) * 100 : 0,
        p25, p50: pct(0.50), p75, iqr: p75 - p25,
        p95: pct(0.95), p99: pct(0.99),
        min: a[0], max: a[n - 1],
    };
}

// Time each individual call (digest is ~0.5 ms, far above timer resolution).
function samplePerCall(fn, n) {
    const t = new Array(n);
    for (let i = 0; i < n; i++) {
        const s = process.hrtime.bigint();
        fn();
        const e = process.hrtime.bigint();
        t[i] = Number(e - s) / 1e6; // ms
    }
    return t;
}

// Amortised timing for sub-resolution operations (interface dispatch).
function measureAmortised(fn, iterations = 100000) {
    const s = process.hrtime.bigint();
    for (let i = 0; i < iterations; i++) fn();
    const e = process.hrtime.bigint();
    return Number(e - s) / 1e6 / iterations;
}

console.log('='.repeat(70));
console.log('   RQ3: Architectural Overhead Benchmark (statistical)');
console.log('='.repeat(70) + '\n');

console.log(`Warming up JIT compiler (${WARMUP_CALLS} calls)...`);
samplePerCall(() => computeAppHash(mockStateStore), WARMUP_CALLS);
measureAmortised(() => { InterfaceWrapper.processProposal({}); InterfaceWrapper.finalizeBlock({}, null); }, WARMUP_CALLS);

// Collect a large POOLED sample across all repetitions so the dispersion
// statistics (std, p95, p99) are stable rather than dominated by a single
// run's transient scheduling spikes. Each repetition also yields its own mean,
// from which we derive the run-to-run stability of the average.
console.log(`Sampling per-call appHash digest cost (${R_REPEAT} reps x ${REPEAT_SAMPLES} = ${R_REPEAT * REPEAT_SAMPLES} pooled samples)...`);
const pooled = [];
const repMeans = [];
for (let r = 0; r < R_REPEAT; r++) {
    const s = samplePerCall(() => computeAppHash(mockStateStore), REPEAT_SAMPLES);
    pooled.push(...s);
    repMeans.push(s.reduce((a, x) => a + x, 0) / s.length);
}
const digest = stats(pooled);
const repro = stats(repMeans);

// Interface dispatch is below single-call timer resolution; measure amortised.
const dispatchMs = measureAmortised(() => {
    InterfaceWrapper.processProposal({});
    InterfaceWrapper.finalizeBlock({}, null);
}, 200000);

const totalMeanOverheadMs = digest.mean + dispatchMs;
const budget = 10.0;
const status = (digest.p99 + dispatchMs) < budget ? 'PASS' : 'FAIL';

const f = (x, d = 4) => Number(x.toFixed(d));

console.log('\nResults — per-block appHash digest (ms):');
console.log(`  mean   = ${f(digest.mean)}   std = ${f(digest.std)}   CV = ${f(digest.cvPercent, 2)}%`);
console.log(`  p50    = ${f(digest.p50)}   p95 = ${f(digest.p95)}   p99 = ${f(digest.p99)}`);
console.log(`  min    = ${f(digest.min)}   max = ${f(digest.max)}`);
console.log(`\nReproducibility of the mean over ${R_REPEAT} runs:`);
console.log(`  mean-of-means = ${f(repro.mean)}   std-of-means = ${f(repro.std, 5)}   CV = ${f(repro.cvPercent, 2)}%`);
console.log(`\nInterface dispatch (amortised): ${f(dispatchMs, 6)} ms/block (negligible)`);
console.log(`\nTotal mean architectural overhead: ${f(totalMeanOverheadMs)} ms/block`);
console.log(`Worst-case (digest p99 + dispatch): ${f(digest.p99 + dispatchMs)} ms  vs  budget ${budget} ms -> [${status}]`);

const outPath = path.join(__dirname, '..', 'results', 'rq3_overhead_logs.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify({
    rq: 'RQ3',
    hardware: 'Node.js v22, single thread, Linux container (hardware-dependent)',
    protocol: {
        warmupCalls: WARMUP_CALLS,
        perCallSamples: R_REPEAT * REPEAT_SAMPLES,
        reproRepetitions: R_REPEAT,
        repetitionSampleSize: REPEAT_SAMPLES,
        timer: 'process.hrtime.bigint (ns resolution)',
    },
    appHashDigestMs: {
        mean: digest.mean, std: digest.std, cvPercent: digest.cvPercent,
        p25: digest.p25, p50: digest.p50, p75: digest.p75, iqr: digest.iqr,
        p95: digest.p95, p99: digest.p99,
        min: digest.min, max: digest.max,
    },
    reproducibility: {
        repetitions: R_REPEAT,
        meanOfMeansMs: repro.mean,
        stdOfMeansMs: repro.std,
        cvOfMeansPercent: repro.cvPercent,
    },
    interfaceDispatchMs: dispatchMs,
    interfaceDispatchNote: 'amortised over 200k calls; below single-call timer resolution (negligible, <0.001 ms)',
    totalMeanOverheadMs,
    worstCaseP99PlusDispatchMs: digest.p99 + dispatchMs,
    budgetMs: budget,
    status,
    note: `per-call distribution over N=${N_SAMPLES} samples; mean reproduced across ${R_REPEAT} independent runs. Figures are hardware-dependent.`,
}, null, 4));

console.log(`\n[+] Overhead logs exported to: ${outPath}`);
console.log('='.repeat(70));
