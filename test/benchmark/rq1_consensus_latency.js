'use strict';
process.env.BENCHMARK = '1'; // silence logInfo() trong pbftService

/**
 * RQ1: Consensus Latency Distribution
 * So sánh phân phối độ trễ giữa PoC-BFT và Standard PBFT
 *
 * N sweep [4,7,10,20,100], REPEAT_RUNS=5, overhead% vs PBFT
 *
 * Paper citation: Section 6.2, Table 4, Figure RQ1.
 *
 * Limitations:
 *   - In-process simulation, không có real network I/O
 *   - p50 ~ 0ms trên Windows (timer resolution ~1ms); dùng mean để so sánh
 *   - Overhead âm = PoC-BFT nhanh hơn PBFT = favorable (do primary stability)
 */

const fs   = require('fs');
const path = require('path');
const PBFTService = require('../../src/consensus/pbftService');

// ─── Silence verbose logger ────────────────────────────────────────────────────
const logger = require('../../src/utils/logger');
const _noop = () => {};
logger.logInfo    = _noop; logger.logWarning = _noop;
logger.logDebug   = _noop; logger.logSuccess = _noop;

// ─── Config ───────────────────────────────────────────────────────────────────
const TOTAL_BLOCKS = 50;
const REPEAT_RUNS  = 5;
const WARMUP       = 10;

const N_CONFIGS            = [4, 7, 10, 20, 100];
const REGRESSION_THRESHOLD_PCT = 5;

// ─── Mock infrastructure ──────────────────────────────────────────────────────
const mockCrypto = { signMessage: () => 'sig', verifyMessage: () => true };
const mockExec   = {
    processProposal: async () => ({ valid: true, contractResults: [] }),
    finalizeBlock:   async () => ({ appHash: 'h-' + Math.random().toString(36).slice(2) }),
};

function makeBlock(index) {
    return {
        index, previousHash: '0'.repeat(64), merkleRoot: 'mr-' + index, timestamp: Date.now(),
        transactions: [{ hash: 'emptyhash-' + index }],
        nonce: 0, hash: '', view: null, sequence: null, proposer: null, commitProofs: [],
    };
}

function percentile(sorted, p) {
    return sorted[Math.min(Math.floor(sorted.length * p), sorted.length - 1)];
}

// ─── Single consensus round ───────────────────────────────────────────────────
async function runRound(nodes, N, isPoC) {
    const [primary, ...backups] = nodes;
    const block = makeBlock(primary.sequence + 1);

    let weights = {};
    if (isPoC) {
        weights['node-0'] = 0.001;
        weights['node-1'] = 0.35;
        weights['node-2'] = 0.349;
        const remain = (1 - 0.001 - 0.35 - 0.349) / (N - 3 || 1);
        for (let i = 3; i < N; i++) weights[`node-${i}`] = remain;
    } else {
        for (let i = 0; i < N; i++) weights[`node-${i}`] = 1 / N;
    }

    block.weightSnapshot = weights;
    block.weightSnapshotHeight = 0;

    const t0 = performance.now();

    const prePrep = await primary.propose(block, 'key', null);

    // Interleaved PRE-PREPARE/PREPARE: early-exit khi đủ quorum
    for (const backup of backups) {
        const blockCopy = { ...block, weightSnapshot: block.weightSnapshot };
        const r = await backup.onPrePrepare({ ...prePrep, block: blockCopy }, null, 'key');
        if (!r.accepted || !r.prepare) continue;
        const pr = primary.onPrepare({ ...r.prepare, senderId: backup.nodeId }, null, 'key');
        if (pr && pr.prepared) break;
    }

    for (let i = 0; i < N; i++) {
        const r = primary.onCommit({
            type: 'COMMIT', view: primary.view, sequence: primary.sequence,
            blockHash: prePrep.blockHash, senderId: `node-${i}`, signature: 'sig',
        }, null);
        if (r && r.committed) break;
    }

    const t1 = performance.now();
    for (const node of nodes) node._resetRoundState();
    return t1 - t0;
}

// ─── Single benchmark run ─────────────────────────────────────────────────────
async function runSingleRun(N, isPoC) {
    const nodes = Array.from({ length: N }, (_, i) =>
        new PBFTService({
            nodeId: `node-${i}`, cryptoService: mockCrypto,
            totalNodes: N, viewTimeout: 0, executionInterface: mockExec,
        })
    );
    const latencies = [];
    for (let i = 1; i <= TOTAL_BLOCKS; i++) {
        const ms = await runRound(nodes, N, isPoC);
        if (i > WARMUP) latencies.push(ms);
    }
    return latencies;
}

// ─── Multi-run aggregate ──────────────────────────────────────────────────────
async function runConfig(label, N, isPoC) {
    const allRuns = [];
    for (let r = 0; r < REPEAT_RUNS; r++) {
        process.stdout.write(`    run ${r + 1}/${REPEAT_RUNS}...`);
        const samples = await runSingleRun(N, isPoC);
        samples.sort((a, b) => a - b);
        const rawMean = samples.reduce((s, v) => s + v, 0) / samples.length;
        allRuns.push({
            rawMean,
            rawP99: percentile(samples, 0.99),
            rawP50: percentile(samples, 0.50),
            rawMin: samples[0],
            rawMax: samples[samples.length - 1],
        });
        process.stdout.write(` mean=${rawMean.toFixed(3)}ms\n`);
    }

    const avg = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
    const std = arr => {
        if (arr.length < 2) return 0;
        const m = avg(arr);
        return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1));
    };

    const avgRawMean = avg(allRuns.map(r => r.rawMean));
    return {
        label, N, isPoC,
        avgRawMean,
        avgMean: avgRawMean.toFixed(3),
        avgP50:  avg(allRuns.map(r => r.rawP50)).toFixed(3),
        stdP50:  std(allRuns.map(r => r.rawP50)).toFixed(3),
        avgP99:  avg(allRuns.map(r => r.rawP99)).toFixed(3),
        stdP99:  std(allRuns.map(r => r.rawP99)).toFixed(3),
        min:     Math.min(...allRuns.map(r => r.rawMin)).toFixed(3),
        max:     Math.max(...allRuns.map(r => r.rawMax)).toFixed(3),
    };
}

function calcOverhead(poc, pbft) {
    return pbft.avgRawMean > 0
        ? ((poc.avgRawMean - pbft.avgRawMean) / pbft.avgRawMean * 100)
        : 0;
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    console.log('='.repeat(80));
    console.log('RQ1: Consensus Latency Distribution (PoC-BFT vs PBFT)');
    console.log(`     N=${JSON.stringify(N_CONFIGS)}, ${TOTAL_BLOCKS} blocks/run (warmup=${WARMUP}), REPEAT_RUNS=${REPEAT_RUNS}`);
    console.log(`     Note: p50~0ms on Windows; use mean for comparison`);
    console.log('='.repeat(80) + '\n');

    console.log('N    | f | Mode                   | Mean (ms) | p50 (ms)  | ±σ p50   | p99 (ms)  | ±σ p99   | Overhead%');
    console.log('-----|---|------------------------|-----------|-----------|----------|-----------|----------|----------');

    const jsonRows = [];
    const rq1a    = [];

    for (const N of N_CONFIGS) {
        console.log(`  N=${N}:`);
        const poc  = await runConfig(`PoC-BFT n=${N}`, N, true);
        const pbft = await runConfig(`PBFT    n=${N}`, N, false);
        const overhead = calcOverhead(poc, pbft);
        rq1a.push({ N, poc, pbft, overheadPct: overhead.toFixed(1) });

        const f = Math.floor((N - 1) / 3);
        console.log(`${String(N).padEnd(5)}| ${f} | PoC-BFT (CS-Weighted)  | ${poc.avgMean.padEnd(10)}| ${poc.avgP50.padEnd(10)}| ±${poc.stdP50.padEnd(8)}| ${poc.avgP99.padEnd(10)}| ±${poc.stdP99.padEnd(8)}| ${overhead.toFixed(1)}%`);
        console.log(`${String(N).padEnd(5)}| ${f} | Standard PBFT          | ${pbft.avgMean.padEnd(10)}| ${pbft.avgP50.padEnd(10)}| ±${pbft.stdP50.padEnd(8)}| ${pbft.avgP99.padEnd(10)}| ±${pbft.stdP99.padEnd(8)}| —`);
        console.log('-'.repeat(108));

        // Schema chuẩn cho plot_results.py
        const toRow = (cfg, proto) => ({
            N, protocol: proto,
            mean: cfg.avgRawMean,
            p50:  parseFloat(cfg.avgP50),
            p99:  parseFloat(cfg.avgP99),
            min:  parseFloat(cfg.min),
            max:  parseFloat(cfg.max),
        });
        jsonRows.push(toRow(poc,  'PoC-BFT'));
        jsonRows.push(toRow(pbft, 'PBFT'));
    }

    // ── Novelty claim summary ─────────────────────────────────────────────────
    const overheads    = rq1a.map(r => parseFloat(r.overheadPct));
    const maxOverhead  = Math.max(...overheads);
    const minOverhead  = Math.min(...overheads);
    const noRegression = overheads.every(v => v < REGRESSION_THRESHOLD_PCT);
    const noveltyClaim = overheads.every(v => v < 0);

    console.log('\n── Novelty Claim Summary ──');
    console.log(`  Overhead range: ${minOverhead.toFixed(1)}% to ${maxOverhead.toFixed(1)}% (negative = PoC-BFT faster)`);
    console.log(`  Artifact note: advantage from primary stability (CS-fixed vs round-robin), not view change`);
    console.log(`  Regression threshold: +${REGRESSION_THRESHOLD_PCT}%`);
    console.log(`  No regression claim (overhead < +${REGRESSION_THRESHOLD_PCT}% at all N): ${noRegression ? '[SUPPORTED]' : '[NOT SUPPORTED]'}`);
    console.log(`  N sweep advantage claim (PoC-BFT faster at ALL N): ${noveltyClaim ? '[SUPPORTED]' : '[NOT SUPPORTED]'}`);

    // ── Export JSON ───────────────────────────────────────────────────────────
    const out = {
        rq: 'RQ1',
        setup: {
            totalBlocks: TOTAL_BLOCKS,
            warmup: WARMUP,
            measurementSamples: TOTAL_BLOCKS - WARMUP,
            repeatRuns: REPEAT_RUNS,
            regressionThresholdPct: REGRESSION_THRESHOLD_PCT,
            nConfigs: N_CONFIGS,
            platformNote: 'Windows timer resolution ~1ms; p50 may show 0ms; use mean for comparison',
        },
        rq1a,
        conclusion: {
            overheadRangePct: `${minOverhead.toFixed(1)}% to ${maxOverhead.toFixed(1)}%`,
            noRegressionClaim: noRegression,
            nSweepAdvantangeClaim: noveltyClaim,
        },
        timestamp: new Date().toISOString(),
    };

    if (process.env.BENCH_JSON_OUT) {
        fs.writeFileSync(process.env.BENCH_JSON_OUT, JSON.stringify({ rq: 'RQ1', rows: jsonRows }, null, 2));
    }
    const resultsDir = path.join(__dirname, 'results');
    if (!fs.existsSync(resultsDir)) fs.mkdirSync(resultsDir, { recursive: true });
    fs.writeFileSync(path.join(resultsDir, 'rq1_consensus_latency.json'), JSON.stringify(out, null, 2));
     return out;
}

module.exports = { main };
if (require.main === module) main().catch(console.error).finally(() => process.exit(0));
