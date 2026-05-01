'use strict';

/**
 * RQ2 — TPS Scaling v2
 *
 * Cải thiện so với v1:
 *   - RQ2.a: N sweep {4,7,10,13,16,19,22} — đủ 7 points để fit O(n²)
 *   - RQ2.b: Batch size sweep {1,5,10,25,50,100} tại N=7 — tìm saturation point
 *   - RQ2.c: PoC-BFT (useWeightedCS=true) vs PBFT (false) tại mỗi N — fair comparison
 *   - RQ2.d: Mixed workload (MEASURE/DEPOSIT/RENT/MINT) thay vì uniform TX
 *   - Throughput-latency scatter data (TPS achieved + p95 latency đồng thời)
 *   - Baseline: Hyperledger Besu QBFT ~150 TPS (n=4, LAN)
 *
 * TPS calculation: committed TPS = (measurement_TX) / (measurement_elapsed_s)
 * Warmup rounds excluded from both TX count và elapsed time.
 *
 * Paper citation: Section 6.2, Table 4–6, Figure 3, RQ2.
 */

const { createCluster } = require('./utils/clusterFactory');
const { printHeader, printTable, latencyStats, saveJSON, printInfo } = require('./utils/reporter');

// ─── Config ──────────────────────────────────────────────────────────────────
const ROUNDS      = 100;
const WARMUP      = 20;
const REPEAT_RUNS = 5;    // ≥5 để CV có ý nghĩa thống kê; outlier re-run nếu CV>30%
const CV_THRESHOLD = 0.30; // coefficient of variation — re-run nếu vượt ngưỡng

const N_CONFIGS = [4, 7, 10, 13, 16, 19, 22];  // 7 points — đủ fit O(n²) curve

const BATCH_SWEEP = [1, 5, 10, 25, 50, 100, 200];

const BESU_QBFT_REFERENCE_TPS = 150;

// Disclaimer bắt buộc in kèm kết quả — giải thích tại sao TPS cao hơn Besu
const IN_PROCESS_DISCLAIMER =
    'DISCLAIMER: TPS reported is in-process simulation without real network I/O or disk. ' +
    'Absolute values are not comparable to production systems (e.g. Besu QBFT ~150 TPS on LAN). ' +
    'Relative comparison between PoC-BFT and PBFT under identical in-process conditions remains valid.';

// ─── Helpers ──────────────────────────────────────────────────────────────────
function arrayMean(arr) {
    return arr.reduce((a, b) => a + b, 0) / arr.length;
}
function arrayStd(arr) {
    if (arr.length < 2) return 0;
    const m = arrayMean(arr);
    return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1));
}

// Re-run config nếu CV (stddev/mean) vượt threshold — loại bỏ noisy outlier runs.
// cv trong kết quả trả về luôn phản ánh batch CUỐI (sau retry nếu có), không phải batch đầu.
async function runWithRetry(runFn, params, label) {
    let results = [];
    for (let r = 0; r < REPEAT_RUNS; r++) {
        results.push((await runFn(params)).tps);
    }
    const initialCv = arrayStd(results) / arrayMean(results);
    if (initialCv > CV_THRESHOLD) {
        printInfo(`  ⚠️  CV=${(initialCv * 100).toFixed(0)}% > ${CV_THRESHOLD * 100}% for ${label} — discarding, re-running ${REPEAT_RUNS} times`);
        results = [];
        for (let r = 0; r < REPEAT_RUNS; r++) {
            results.push((await runFn(params)).tps);
        }
    }
    // cv phải được tính từ results cuối — nếu chỉ lưu initialCv sẽ báo CV sai khi đã retry
    const finalCv = arrayStd(results) / arrayMean(results);
    if (initialCv > CV_THRESHOLD) {
        printInfo(`  ℹ️  After retry: CV=${(finalCv * 100).toFixed(0)}% for ${label}`);
    }
    return { meanTps: arrayMean(results), stdTps: arrayStd(results), cv: finalCv, initialCv, runs: results };
}

// ─── Mixed workload generator ─────────────────────────────────────────────────
// Distribution: 40% MEASURE + 30% DEPOSIT + 20% RENT + 10% MINT
// All TXs in a block share the same timestamp so deterministic re-execution
// on backup nodes produces identical stateChange objects (no wall-clock drift).
function makeMixedBatch(size, blockIndex) {
    const txs = [];
    const batchTs = Date.now(); // single timestamp for entire block
    for (let k = 0; k < size; k++) {
        const roll = k / size;
        const batteryId = `bat-${blockIndex}-${k}`;

        if (roll < 0.10) {
            // 10% MINT
            txs.push({
                hash:        `tx-mint-${blockIndex}-${k}`,
                from:        'manufacturer',
                to:          'node-0',
                timestamp:   batchTs,
                txType:      'BATTERY_MINT',
                batteryData: {
                    batteryId,
                    ownerNodeId:      'node-0',
                    nominalCapacity:  100,
                    maxCycle:         500,
                    manufacturer:     'BenchCo',
                    initialCycleCount: 0,
                    initialHealthScore: 100,
                },
            });
        } else if (roll < 0.40) {
            // 30% DEPOSIT
            txs.push({
                hash:        `tx-dep-${blockIndex}-${k}`,
                from:        'node-0',
                to:          'station-1',
                timestamp:   batchTs,
                txType:      'BATTERY_DEPOSIT',
                batteryData: { batteryId, stationNodeId: 'station-1' },
            });
        } else if (roll < 0.60) {
            // 20% RENT
            txs.push({
                hash:        `tx-rent-${blockIndex}-${k}`,
                from:        'station-1',
                to:          'node-0',
                timestamp:   batchTs,
                txType:      'BATTERY_RENT',
                batteryData: { batteryId, renterNodeId: 'node-0' },
            });
        } else {
            // 40% MEASURE (remaining)
            txs.push({
                hash:        `tx-meas-${blockIndex}-${k}`,
                from:        'station-1',
                to:          'node-0',
                timestamp:   batchTs,
                txType:      'BATTERY_MEASURE',
                batteryData: { batteryId, cycleCount: 10 + blockIndex, healthScore: 95 },
            });
        }
    }
    return txs;
}

// Plain uniform TX (tương thích ngược với v1 cho baseline)
function makePlainBatch(size, blockIndex) {
    return Array.from({ length: size }, (_, k) => ({
        hash:      `tx-${blockIndex}-${k}`,
        from:      'bench-sender',
        to:        'bench-receiver',
        amount:    1,
        timestamp: Date.now(),
    }));
}

// ─── Pre-mint batteries cho mixed workload ────────────────────────────────────
// DEPOSIT/MEASURE/RENT/SLASH TXs cần battery đã tồn tại trong stateStore.
// applyBatteryState() inject trực tiếp vào tất cả nodes (bypass consensus)
// để setup nhanh — đây là mock setup, không phải protocol path.
function preMintBatteries(cluster, batchSize, numBlocks) {
    const batchTs = Date.now();
    for (let block = 0; block < numBlocks; block++) {
        for (let k = 0; k < batchSize; k++) {
            cluster.applyBatteryState({
                batteryId:       `bat-${block}-${k}`,
                ownerNodeId:     'node-0',
                nominalCapacity: 100,
                maxCycle:        500,
                manufacturer:    'BenchCo',
                cycleCount:      0,
                healthScore:     100,
                depositStatus:   'deposited',       // ready for MEASURE/RENT
                currentStation:  'station-1',
                depositedAt:     batchTs,
                lastMeasuredAt:  batchTs,
                createdAt:       batchTs,
            });
        }
    }
}

// ─── Single benchmark run ─────────────────────────────────────────────────────
async function runOnce({ n, batchSize, useWeightedCS, workload = 'plain' }) {
    const cluster = createCluster({ n, useWeightedCS });

    // Pre-mint đủ batteries cho tất cả rounds trong mixed workload
    if (workload === 'mixed') {
        preMintBatteries(cluster, batchSize, ROUNDS);
    }

    const allLatencies = [];
    let measureStart = null;

    for (let i = 0; i < ROUNDS; i++) {
        if (i === WARMUP) measureStart = Date.now(); // start timer after warmup
        const txs = workload === 'mixed'
            ? makeMixedBatch(batchSize, i)
            : makePlainBatch(batchSize, i);
        const { latency } = await cluster.runOneRound(txs);
        allLatencies.push(latency);
    }
    // elapsed covers only measurement rounds (excludes warmup overhead)
    const elapsed = (Date.now() - measureStart) / 1000;

    const measurement = allLatencies.slice(WARMUP);
    const totalTX     = (ROUNDS - WARMUP) * batchSize;
    const tps         = totalTX / elapsed;     // committed TPS over measurement window
    const stats       = latencyStats(measurement);

    cluster.destroy(); // clear viewChangeTimers so Node.js event loop can exit
    return { tps, elapsed, stats, totalTX };
}

// ─── RQ2.a — N sweep (PoC-BFT vs PBFT, plain workload) ──────────────────────
async function runNSweep() {
    printInfo('RQ2.a — N sweep: PoC-BFT vs PBFT @ plain workload...');
    const rows = [];

    for (const n of N_CONFIGS) {
        for (const useWeightedCS of [false, true]) {
            const mode  = useWeightedCS ? 'PoC-BFT' : 'PBFT';
            const label = `n=${n} ${mode}`;
            printInfo(`  ${label}...`);
            const { meanTps, stdTps, cv } = await runWithRetry(
                runOnce, { n, batchSize: 10, useWeightedCS, workload: 'plain' }, label
            );
            rows.push({ n, mode, meanTps, stdTps, cv, useWeightedCS });
        }
    }
    return rows;
}

// ─── RQ2.b — Batch size sweep (N=7, PoC-BFT, plain workload) ────────────────
async function runBatchSweep() {
    printInfo('RQ2.b — Batch size sweep: N=7 PoC-BFT...');
    const rows = [];

    for (const batchSize of BATCH_SWEEP) {
        const label = `batch=${batchSize}`;
        printInfo(`  ${label}...`);
        // Collect p95 in parallel with TPS across runs
        const p95List = [];
        const runFnWithP95 = async (params) => {
            const res = await runOnce(params);
            p95List.push(parseFloat(res.stats.p95));
            return res;
        };
        const { meanTps, stdTps, cv } = await runWithRetry(
            runFnWithP95, { n: 7, batchSize, useWeightedCS: true, workload: 'plain' }, label
        );
        const meanP95 = arrayMean(p95List.slice(-REPEAT_RUNS)); // use last REPEAT_RUNS after any retry
        rows.push({ batchSize, meanTps, stdTps, cv, meanP95 });
    }
    return rows;
}

// ─── RQ2.c — Mixed workload vs plain (N=7, PoC-BFT, batch=10) ───────────────
async function runWorkloadComparison() {
    printInfo('RQ2.c — Mixed vs plain workload @ N=7 PoC-BFT...');
    const results = {};

    for (const workload of ['plain', 'mixed']) {
        printInfo(`  workload=${workload}...`);
        const { meanTps, stdTps, cv } = await runWithRetry(
            runOnce, { n: 7, batchSize: 10, useWeightedCS: true, workload }, `workload=${workload}`
        );
        results[workload] = { meanTps, stdTps, cv };
    }
    return results;
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    printHeader('RQ2', 'TPS Scaling v2 — PoC-BFT vs PBFT, N/Batch Sweep, Mixed Workload');

    // ── RQ2.a ──
    const nSweepRows = await runNSweep();

    // Group by mode để print
    const pbftRows   = nSweepRows.filter(r => !r.useWeightedCS);
    const pocbftRows = nSweepRows.filter(r => r.useWeightedCS);

    // Compute overhead% per N
    const overheadRows = N_CONFIGS.map(n => {
        const pbft   = pbftRows.find(r => r.n === n);
        const pocbft = pocbftRows.find(r => r.n === n);
        const ov     = pbft && pocbft
            ? (((pocbft.meanTps - pbft.meanTps) / pbft.meanTps) * 100).toFixed(1)
            : 'N/A';
        return [
            n,
            pbft   ? pbft.meanTps.toFixed(1)   : '-',
            pbft   ? `±${pbft.stdTps.toFixed(1)}`   : '-',
            pocbft ? pocbft.meanTps.toFixed(1)  : '-',
            pocbft ? `±${pocbft.stdTps.toFixed(1)}`  : '-',
            `${ov}%`,
        ];
    });

    printTable(
        `RQ2.a — N Sweep (batch=10, rounds=${ROUNDS}, warmup=${WARMUP}, repeat=${REPEAT_RUNS})`,
        ['N', 'PBFT TPS', '±σ', 'PoC-BFT TPS', '±σ', 'Overhead%'],
        overheadRows
    );
    console.log('  Note (thesis): At N=4, view=0 → node-0 is primary in both PBFT and PoC-BFT;');
    console.log('  measurable difference requires view-change events not simulated in this benchmark.');
    console.log('  Overhead% reflects scheduling variance, not weighted-quorum overhead.');

    // ── RQ2.b ──
    const batchRows = await runBatchSweep();

    printTable(
        `RQ2.b — Batch Size Sweep (N=7, PoC-BFT, rounds=${ROUNDS})`,
        ['Batch Size', 'Mean TPS', '±σ', 'CV%', 'p95 Latency (ms)'],
        batchRows.map(r => [r.batchSize, r.meanTps.toFixed(1), `±${r.stdTps.toFixed(1)}`, `${(r.cv * 100).toFixed(1)}%`, r.meanP95.toFixed(1)])
    );

    // Saturation detection (TPS gain < 5% vs previous batch → diminishing returns)
    let saturationBatch = null;
    for (let i = 1; i < batchRows.length; i++) {
        const gain = batchRows[i].meanTps / batchRows[i - 1].meanTps;
        if (gain < 1.05) { saturationBatch = batchRows[i].batchSize; break; }
    }
    if (saturationBatch) {
        console.log(`\n  Saturation point detected at batch_size=${saturationBatch} (TPS gain <5%)`);
    } else {
        const maxBatch = BATCH_SWEEP[BATCH_SWEEP.length - 1];
        console.log(`\n  No saturation detected up to batch_size=${maxBatch}.`);
        console.log('  Note (thesis): TPS scaling is CPU-bound in this in-process simulation;');
        console.log('  real network I/O would impose saturation at much lower batch sizes.');
    }

    // ── RQ2.c ──
    const workloadComp = await runWorkloadComparison();
    const plainTps     = workloadComp.plain.meanTps;
    const mixedTps     = workloadComp.mixed.meanTps;
    const workloadImpact = (((mixedTps - plainTps) / plainTps) * 100).toFixed(1);
    printTable(
        'RQ2.c — Workload Comparison (N=7, PoC-BFT, batch=10)',
        ['Workload', 'Mean TPS', '±σ', 'CV%', 'vs Plain'],
        [
            ['plain', plainTps.toFixed(1), `±${workloadComp.plain.stdTps.toFixed(1)}`, `${(workloadComp.plain.cv * 100).toFixed(1)}%`, '—'],
            ['mixed', mixedTps.toFixed(1),  `±${workloadComp.mixed.stdTps.toFixed(1)}`,  `${(workloadComp.mixed.cv * 100).toFixed(1)}%`,  `${workloadImpact}%`],
        ]
    );

    // ── Baseline comparison + disclaimer ──
    const pocbftN4 = pocbftRows.find(r => r.n === 4);
    console.log(`\n  Baseline reference: Hyperledger Besu QBFT n=4 ≈ ${BESU_QBFT_REFERENCE_TPS} TPS`);
    if (pocbftN4) {
        const ratio = (pocbftN4.meanTps / BESU_QBFT_REFERENCE_TPS * 100).toFixed(0);
        console.log(`  PoC-BFT n=4 TPS = ${pocbftN4.meanTps.toFixed(1)} → ${ratio}% of Besu baseline`);
    }
    console.log(`\n  ⚠️  ${IN_PROCESS_DISCLAIMER}`);

    // ── Throughput-latency scatter data (for Figure 3) ──
    const tlScatter = batchRows.map(r => ({
        batchSize:   r.batchSize,
        tps:         parseFloat(r.meanTps.toFixed(1)),
        p95LatencyMs: parseFloat(r.meanP95.toFixed(1)),
    }));

    // ── Save JSON ──
    const out = {
        rq: 'RQ2',
        version: 2,
        setup: {
            rounds: ROUNDS,
            warmup: WARMUP,
            repeatRuns: REPEAT_RUNS,
            nConfigs:   N_CONFIGS,
            batchSweep: BATCH_SWEEP,
        },
        nSweep: {
            pbft:   pbftRows.map(r => ({ n: r.n, meanTps: r.meanTps, stdTps: r.stdTps })),
            pocBft: pocbftRows.map(r => ({ n: r.n, meanTps: r.meanTps, stdTps: r.stdTps })),
        },
        batchSweep: batchRows.map(r => ({ ...r, initialCv: r.initialCv ?? r.cv })),
        workloadComparison: {
            plain: workloadComp.plain,
            mixed: workloadComp.mixed,
            mixedVsPlainPct: parseFloat(workloadImpact),
        },
        throughputLatencyScatter: tlScatter,
        saturationBatch,
        baseline: {
            system: 'Hyperledger Besu QBFT',
            n: 4,
            tps: BESU_QBFT_REFERENCE_TPS,
            source: 'Hyperledger benchmark reports',
        },
        disclaimer: IN_PROCESS_DISCLAIMER,
    };
    saveJSON('rq2_tps', out);
    return out;
}

module.exports = { main };
if (require.main === module) main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
