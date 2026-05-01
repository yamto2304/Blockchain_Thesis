'use strict';

/**
 * RQ2 — TPS Scaling với n validators (n = 4, 7, 10)
 *
 * Metric: transactions per second = TX_committed / elapsed_time(s)
 * Mỗi block chứa BATCH_SIZE TX; chạy ROUNDS rounds, tính throughput.
 * Baseline so sánh: Hyperledger Besu QBFT ~150 TPS (n=4, LAN).
 *
 * Kết quả quan trọng: do PBFT là O(n²) message complexity,
 * TPS giảm khi n tăng — phù hợp với lý thuyết PBFT [Castro & Liskov].
 *
 * Paper citation: Section 6.2, Table 4, RQ2.
 */

const { createCluster } = require('./utils/clusterFactory');
const { printHeader, printTable, latencyStats, saveJSON, printInfo } = require('./utils/reporter');

const ROUNDS     = 30;
const WARMUP     = 5;
const BATCH_SIZE = 10;  // TX per block (matching prototype default)

const CONFIGS = [
    { n: 4,  label: 'n=4  (f=1)' },
    { n: 7,  label: 'n=7  (f=2)' },
    { n: 10, label: 'n=10 (f=3)' },
];

// Besu QBFT reference (LAN, n=4): từ báo cáo Hyperledger Besu benchmarking
const BESU_QBFT_REFERENCE_TPS = 150;

async function benchmarkN(cfg) {
    printInfo(`Chạy n=${cfg.n}...`);
    const cluster = createCluster({ n: cfg.n, useWeightedCS: false });

    const txs = Array.from({ length: BATCH_SIZE }, (_, k) => ({
        hash: `tx-k${k}`, from: 'A', to: 'B', amount: 1, timestamp: Date.now(),
    }));

    const t0 = Date.now();
    const allLatencies = await cluster.runRounds(ROUNDS, BATCH_SIZE);
    const elapsed = (Date.now() - t0) / 1000; // seconds

    const measurement = allLatencies.slice(WARMUP);
    const totalTX     = (ROUNDS - WARMUP) * BATCH_SIZE;
    const tps         = (totalTX / elapsed).toFixed(1);
    const latStats    = latencyStats(measurement);

    return { n: cfg.n, label: cfg.label, tps, elapsed: elapsed.toFixed(2), latStats, totalTX, latencies: measurement };
}

async function main() {
    printHeader('RQ2', 'TPS Scaling với n Validators (PoC-BFT)');

    const results = [];
    for (const cfg of CONFIGS) {
        results.push(await benchmarkN(cfg));
    }

    printTable(
        `RQ2 Results — TX/block=${BATCH_SIZE}, rounds=${ROUNDS} (warmup=${WARMUP})`,
        ['Config', 'TPS', 'Latency p50 (ms)', 'Total TX', 'Time (s)'],
        results.map(r => [r.label, r.tps, r.latStats.p50, r.totalTX, r.elapsed])
    );

    console.log(`\n  Baseline reference: Hyperledger Besu QBFT n=4 ≈ ${BESU_QBFT_REFERENCE_TPS} TPS`);
    const n4 = results.find(r => r.n === 4);
    const comparable = parseFloat(n4?.tps) >= BESU_QBFT_REFERENCE_TPS * 0.5;
    console.log(`  PoC-BFT n=4 TPS = ${n4?.tps} → ${comparable ? '✅ Within 2×' : '⚠️  Below'} Besu baseline`);
    console.log(`  Note: PoC-BFT thêm CS incentive + privacy layer không có trong Besu QBFT`);

    const out = {
        rq: 'RQ2',
        setup: { rounds: ROUNDS, warmup: WARMUP, batchSize: BATCH_SIZE },
        results,
        baseline: { system: 'Hyperledger Besu QBFT', n: 4, tps: BESU_QBFT_REFERENCE_TPS, source: 'Hyperledger benchmark reports' },
    };
    saveJSON('rq2_tps', out);
    return out;
}

module.exports = { main };
if (require.main === module) main().catch(console.error);
