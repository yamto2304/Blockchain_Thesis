'use strict';
process.env.BENCHMARK = '1';

/**
 * RQ2: Throughput Scaling (TPS) under Edge Topology
 *
 * Merged từ:
 *   - test/benchmark v1: N=[4,7,10,20,100], time-window 5s, PoC-BFT vs PBFT
 *   - src/experiments v2: N sweep 7 points, batch sweep, mixed workload, CV retry,
 *                         saturation detection, Besu baseline reference
 *
 * Kết quả:
 *   - RQ2.a: N sweep [4,7,10,20,100] (giữ từ v1) — PoC-BFT vs PBFT
 *   - RQ2.b: Batch size sweep {1,5,10,25,50,100,200} tại N=7 — saturation point
 *   - RQ2.c: Mixed workload (40% MEASURE + 30% DEPOSIT + 20% RENT + 10% MINT) tại N=7
 *   - CV retry: re-run nếu CV > 30%
 *
 * Paper citation: Section 6.2, Table 4–6, Figure RQ2.
 *
 * Limitations:
 *   - In-process simulation, không có real network I/O
 *   - TPS là upper bound của protocol engine, không phải deployed VANET performance
 *   - Relative comparison PoC-BFT vs PBFT trong cùng điều kiện vẫn có giá trị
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
const WINDOW_MS    = 5000; // time window per run (v1 approach cho N sweep)
const TX_PER_BLOCK = 2000; // TX per block — realistic VANET batch size

const ROUNDS      = 100;   // total rounds per run (v2 approach cho batch/workload sweep)
const WARMUP      = 20;    // bỏ warmup rounds
const REPEAT_RUNS = 5;     // repeat mỗi config → đo variance
const CV_THRESHOLD = 0.30; // coefficient of variation — re-run nếu vượt ngưỡng

// N sweep: giữ [4,7,10,20,100] từ v1 (rộng hơn v2's [4,7,10,13,16,19,22])
const N_CONFIGS  = [4, 7, 10, 20, 100];
const BATCH_SWEEP = [1, 5, 10, 25, 50, 100, 200];

const BESU_QBFT_REFERENCE_TPS = 150;
const IN_PROCESS_DISCLAIMER =
    'DISCLAIMER: TPS là in-process simulation, không có real network I/O. ' +
    'Absolute values không so sánh được với production (e.g. Besu QBFT ~150 TPS on LAN). ' +
    'Relative comparison PoC-BFT vs PBFT trong cùng điều kiện vẫn có giá trị.';

// ─── Mock infrastructure ──────────────────────────────────────────────────────
const mockCrypto = { signMessage: () => 'sig', verifyMessage: () => true };
const mockExec   = {
    processProposal: async () => ({ valid: true, contractResults: [] }),
    finalizeBlock:   async () => ({ appHash: 'h' }),
};

function makeWeights(N, isPoC) {
    const w = {};
    if (isPoC) {
        w['node-0'] = 0.35; w['node-1'] = 0.35;
        const remain = 0.30 / (N - 2 || 1);
        for (let i = 2; i < N; i++) w[`node-${i}`] = remain;
    } else {
        for (let i = 0; i < N; i++) w[`node-${i}`] = 1 / N;
    }
    return w;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const arrayMean = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
const arrayStd  = arr => {
    if (arr.length < 2) return 0;
    const m = arrayMean(arr);
    return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1));
};

function percentile(sorted, p) {
    return sorted[Math.min(Math.floor(sorted.length * p), sorted.length - 1)];
}

// ─── Plain TX batch ───────────────────────────────────────────────────────────
function makePlainBatch(size, blockIndex) {
    return Array.from({ length: size }, (_, k) => ({
        hash: `tx-${blockIndex}-${k}`, from: 'bench-sender', to: 'bench-receiver',
        amount: 1, timestamp: Date.now(),
    }));
}

// ─── Mixed workload (40% MEASURE + 30% DEPOSIT + 20% RENT + 10% MINT) ────────
function makeMixedBatch(size, blockIndex) {
    const txs = [];
    const batchTs = Date.now();
    for (let k = 0; k < size; k++) {
        const roll = k / size;
        const batteryId = `bat-${blockIndex}-${k}`;
        if (roll < 0.10) {
            txs.push({
                hash: `tx-mint-${blockIndex}-${k}`, from: 'manufacturer', to: 'node-0',
                timestamp: batchTs, txType: 'BATTERY_MINT',
                batteryData: { batteryId, ownerNodeId: 'node-0', nominalCapacity: 100, maxCycle: 500,
                               manufacturer: 'BenchCo', initialCycleCount: 0, initialHealthScore: 100 },
            });
        } else if (roll < 0.40) {
            txs.push({
                hash: `tx-dep-${blockIndex}-${k}`, from: 'node-0', to: 'station-1',
                timestamp: batchTs, txType: 'BATTERY_DEPOSIT',
                batteryData: { batteryId, stationNodeId: 'station-1' },
            });
        } else if (roll < 0.60) {
            txs.push({
                hash: `tx-rent-${blockIndex}-${k}`, from: 'station-1', to: 'node-0',
                timestamp: batchTs, txType: 'BATTERY_RENT',
                batteryData: { batteryId, renterNodeId: 'node-0' },
            });
        } else {
            txs.push({
                hash: `tx-meas-${blockIndex}-${k}`, from: 'station-1', to: 'node-0',
                timestamp: batchTs, txType: 'BATTERY_MEASURE',
                batteryData: { batteryId, cycleCount: 10 + blockIndex, healthScore: 95 },
            });
        }
    }
    return txs;
}

// ─── Run one consensus round ──────────────────────────────────────────────────
// Early-break quorum simulation: dừng thu thập prepare/commit ngay khi đạt 2/3
// weight threshold. Phản ánh đúng đặc tính PoC-BFT (node weight cao → quorum nhanh)
// và PBFT uniform (phải thu thập nhiều node hơn để đạt 2/3).
async function runOneRound(nodes, N, weights, txs) {
    const [primary, ...backups] = nodes;
    const block = {
        index: primary.sequence + 1, previousHash: '0'.repeat(64), merkleRoot: 'mr',
        timestamp: Date.now(), transactions: txs,
        nonce: 0, hash: '', view: null, sequence: null, proposer: null, commitProofs: [],
        weightSnapshot: weights, weightSnapshotHeight: 0,
    };

    const QUORUM = 2 / 3;
    // Primary tự vote cho chính mình trong cả hai protocol
    let prepareWeight = weights[primary.nodeId] ?? (1 / N);
    const quorumReached = () => prepareWeight >= QUORUM;

    const t0 = performance.now();
    const prePrep = await primary.propose(block, 'key', null);

    // Pre-Prepare: thu thập prepare từ backups, dừng ngay khi đủ quorum weight
    const prepares = [];
    for (const backup of backups) {
        if (quorumReached()) break;
        const r = await backup.onPrePrepare(
            { ...prePrep, block: JSON.parse(JSON.stringify(block)) }, null, 'key'
        );
        if (r.accepted && r.prepare) {
            prepares.push({ ...r.prepare, senderId: backup.nodeId });
            prepareWeight += weights[backup.nodeId] ?? (1 / N);
        }
    }
    for (const prep of prepares) primary.onPrepare(prep, null, 'key');

    // Commit: early-break đã có sẵn khi r.committed = true
    let committed = false;
    for (let i = 0; i < N; i++) {
        const r = primary.onCommit({
            type: 'COMMIT', view: primary.view, sequence: primary.sequence,
            blockHash: prePrep.blockHash, senderId: `node-${i}`, signature: 'sig',
        }, null);
        if (r && r.committed) { committed = true; break; }
    }
    const t1 = performance.now();
    for (const node of nodes) node._resetRoundState();
    return { committed, latency: t1 - t0 };
}

// ─── RQ2.a: N sweep via time-window (giữ approach v1) ────────────────────────
async function measureTPSWindow(N, isPoC) {
    const nodes = Array.from({ length: N }, (_, i) =>
        new PBFTService({
            nodeId: `node-${i}`, cryptoService: mockCrypto,
            totalNodes: N, viewTimeout: 0, executionInterface: mockExec,
        })
    );
    const weights  = makeWeights(N, isPoC);
    let txCount    = 0;
    const latencies = [];
    const deadline  = Date.now() + WINDOW_MS;

    // Pre-generate batch một lần, reuse mọi round — tránh GC pressure từ 2000 objects/round
    const reusableBatch = makePlainBatch(TX_PER_BLOCK, 0);

    while (Date.now() < deadline) {
        const { committed, latency } = await runOneRound(nodes, N, weights, reusableBatch);
        if (committed) { latencies.push(latency); txCount += TX_PER_BLOCK; }
    }

    latencies.sort((a, b) => a - b);
    return {
        tps:      (txCount / WINDOW_MS * 1000).toFixed(1),
        medianMs: latencies.length ? percentile(latencies, 0.50).toFixed(3) : 'N/A',
        p99Ms:    latencies.length ? percentile(latencies, 0.99).toFixed(3) : 'N/A',
    };
}

// ─── Round-based single run (cho batch sweep & workload comparison) ───────────
async function runRoundBased({ N, batchSize, isPoC, workload = 'plain' }) {
    const nodes = Array.from({ length: N }, (_, i) =>
        new PBFTService({
            nodeId: `node-${i}`, cryptoService: mockCrypto,
            totalNodes: N, viewTimeout: 0, executionInterface: mockExec,
        })
    );
    const weights = makeWeights(N, isPoC);
    const latencies = [];
    let measureStart = null;

    for (let i = 0; i < ROUNDS; i++) {
        if (i === WARMUP) measureStart = Date.now();
        const txs = workload === 'mixed'
            ? makeMixedBatch(batchSize, i)
            : makePlainBatch(batchSize, i);
        const { latency } = await runOneRound(nodes, N, weights, txs);
        latencies.push(latency);
    }

    const elapsed    = (Date.now() - measureStart) / 1000;
    const measurement = latencies.slice(WARMUP);
    const totalTX    = (ROUNDS - WARMUP) * batchSize;
    const tps        = totalTX / elapsed;

    measurement.sort((a, b) => a - b);
    const p95 = percentile(measurement, 0.95);
    return { tps, p95, elapsed };
}

// ─── CV-based retry ───────────────────────────────────────────────────────────
async function runWithRetry(runFn, params, label) {
    let results = [];
    for (let r = 0; r < REPEAT_RUNS; r++) results.push((await runFn(params)).tps);
    const initialCv = arrayStd(results) / arrayMean(results);
    if (initialCv > CV_THRESHOLD) {
        process.stdout.write(`  ⚠️  CV=${(initialCv*100).toFixed(0)}% > ${CV_THRESHOLD*100}% for ${label} — re-running\n`);
        results = [];
        for (let r = 0; r < REPEAT_RUNS; r++) results.push((await runFn(params)).tps);
    }
    const finalCv = arrayStd(results) / arrayMean(results);
    return { meanTps: arrayMean(results), stdTps: arrayStd(results), cv: finalCv };
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    console.log('='.repeat(80));
    console.log('RQ2: Throughput Scaling Under Edge Topology (PoC-BFT vs PBFT)');
    console.log(`     RQ2.a: N=[${N_CONFIGS.join(',')}] via ${WINDOW_MS/1000}s window, ${TX_PER_BLOCK} tx/block`);
    console.log(`     RQ2.b: Batch sweep ${JSON.stringify(BATCH_SWEEP)} @ N=7`);
    console.log(`     RQ2.c: Mixed workload vs plain @ N=7`);
    console.log('='.repeat(80) + '\n');

    // ── RQ2.a: N sweep ─────────────────────────────────────────────────────────
    console.log('── RQ2.a: N sweep (PoC-BFT vs PBFT, time-window approach) ──');
    console.log('N    | Consensus Protocol     | TPS         | Median (ms) | p99 (ms)');
    console.log('-----|------------------------|-------------|-------------|----------');

    const jsonRows = [];
    for (const N of N_CONFIGS) {
        const rPbft = await measureTPSWindow(N, false);
        console.log(`${String(N).padEnd(5)}| Standard PBFT          | ${rPbft.tps.padEnd(12)}| ${rPbft.medianMs.padEnd(12)}| ${rPbft.p99Ms} ms`);
        jsonRows.push({ N, protocol: 'PBFT',    tps: parseFloat(rPbft.tps), medianMs: parseFloat(rPbft.medianMs), p99Ms: parseFloat(rPbft.p99Ms) });

        const rPoc = await measureTPSWindow(N, true);
        console.log(`${String(N).padEnd(5)}| PoC-BFT (CS-Weighted)  | ${rPoc.tps.padEnd(12)}| ${rPoc.medianMs.padEnd(12)}| ${rPoc.p99Ms} ms`);
        jsonRows.push({ N, protocol: 'PoC-BFT', tps: parseFloat(rPoc.tps), medianMs: parseFloat(rPoc.medianMs), p99Ms: parseFloat(rPoc.p99Ms) });
        console.log('-'.repeat(75));
    }

    // ── RQ2.b: Batch size sweep (N=7, PoC-BFT) ─────────────────────────────────
    console.log('\n── RQ2.b: Batch size sweep (N=7, PoC-BFT, round-based) ──');
    console.log('Batch | Mean TPS    | ±σ          | CV%   | p95 lat (ms)');
    console.log('------|-------------|-------------|-------|-------------');

    const batchRows = [];
    for (const batchSize of BATCH_SWEEP) {
        const p95List   = [];
        const runFnWithP95 = async (params) => {
            const res = await runRoundBased(params);
            p95List.push(res.p95);
            return res;
        };
        const label = `batch=${batchSize}`;
        const { meanTps, stdTps, cv } = await runWithRetry(
            runFnWithP95, { N: 7, batchSize, isPoC: true, workload: 'plain' }, label
        );
        const meanP95 = arrayMean(p95List.slice(-REPEAT_RUNS));
        batchRows.push({ batchSize, meanTps, stdTps, cv, meanP95 });
        console.log(`${String(batchSize).padEnd(6)}| ${meanTps.toFixed(1).padEnd(12)}| ±${stdTps.toFixed(1).padEnd(11)}| ${(cv*100).toFixed(1).padEnd(6)}| ${meanP95.toFixed(1)}`);
    }

    // Saturation detection
    let saturationBatch = null;
    for (let i = 1; i < batchRows.length; i++) {
        if (batchRows[i].meanTps / batchRows[i-1].meanTps < 1.05) {
            saturationBatch = batchRows[i].batchSize; break;
        }
    }
    if (saturationBatch) {
        console.log(`\n  Saturation point at batch_size=${saturationBatch} (TPS gain <5%)`);
    } else {
        console.log(`\n  No saturation up to batch_size=${BATCH_SWEEP[BATCH_SWEEP.length-1]}.`);
        console.log('  Note: TPS scaling is CPU-bound; real network I/O would saturate much earlier.');
    }

    // ── RQ2.c: Mixed workload vs plain ─────────────────────────────────────────
    console.log('\n── RQ2.c: Mixed vs plain workload (N=7, PoC-BFT, batch=10) ──');
    const workloadComp = {};
    for (const workload of ['plain', 'mixed']) {
        process.stdout.write(`  workload=${workload}...`);
        const { meanTps, stdTps, cv } = await runWithRetry(
            runRoundBased, { N: 7, batchSize: 10, isPoC: true, workload }, `workload=${workload}`
        );
        workloadComp[workload] = { meanTps, stdTps, cv };
        process.stdout.write(` TPS=${meanTps.toFixed(1)}\n`);
    }
    const workloadImpact = (((workloadComp.mixed.meanTps - workloadComp.plain.meanTps) / workloadComp.plain.meanTps) * 100).toFixed(1);
    console.log(`  Plain: ${workloadComp.plain.meanTps.toFixed(1)} TPS | Mixed: ${workloadComp.mixed.meanTps.toFixed(1)} TPS | Δ=${workloadImpact}%`);

    // ── Baseline & disclaimer ───────────────────────────────────────────────────
    const pocN4 = jsonRows.find(r => r.N === 4 && r.protocol === 'PoC-BFT');
    console.log(`\n  Baseline: Hyperledger Besu QBFT n=4 ≈ ${BESU_QBFT_REFERENCE_TPS} TPS`);
    if (pocN4) console.log(`  PoC-BFT n=4 = ${pocN4.tps.toFixed(1)} TPS → ${(pocN4.tps / BESU_QBFT_REFERENCE_TPS * 100).toFixed(0)}% of Besu baseline`);
    console.log(`\n  ⚠️  ${IN_PROCESS_DISCLAIMER}`);

    // ── Export JSON ─────────────────────────────────────────────────────────────
    const tlScatter = batchRows.map(r => ({ batchSize: r.batchSize, tps: parseFloat(r.meanTps.toFixed(1)), p95LatencyMs: parseFloat(r.meanP95.toFixed(1)) }));

    const out = {
        rq: 'RQ2',
        version: 'merged-v1v2',
        setup: { windowMs: WINDOW_MS, txPerBlock: TX_PER_BLOCK, rounds: ROUNDS, warmup: WARMUP, repeatRuns: REPEAT_RUNS, nConfigs: N_CONFIGS, batchSweep: BATCH_SWEEP },
        nSweep: { rows: jsonRows },
        batchSweep: batchRows,
        workloadComparison: { plain: workloadComp.plain, mixed: workloadComp.mixed, mixedVsPlainPct: parseFloat(workloadImpact) },
        throughputLatencyScatter: tlScatter,
        saturationBatch,
        baseline: { system: 'Hyperledger Besu QBFT', n: 4, tps: BESU_QBFT_REFERENCE_TPS },
        disclaimer: IN_PROCESS_DISCLAIMER,
        timestamp: new Date().toISOString(),
    };

    if (process.env.BENCH_JSON_OUT) {
        fs.writeFileSync(process.env.BENCH_JSON_OUT, JSON.stringify({ rq: 'RQ2', rows: jsonRows }, null, 2));
    }
    const resultsDir = path.join(__dirname, 'results');
    if (!fs.existsSync(resultsDir)) fs.mkdirSync(resultsDir, { recursive: true });
    fs.writeFileSync(path.join(resultsDir, 'rq2_throughput.json'), JSON.stringify(out, null, 2));
    return out;
}

module.exports = { main };
if (require.main === module) main().catch(console.error);
