'use strict';

/**
 * RQ1 — Consensus Latency: PoC-BFT (weighted CS) vs Standard PBFT (equal weight)
 *
 * Hypothesis: Khi CS phân bố heterogeneous, primary có CS cao hơn sẽ bị thay thế
 * ít hơn, giảm view change frequency và commit latency trung bình.
 *
 * Setup: 4-node cluster (n=4, f=1), ROUNDS=60, 30 warmup.
 * Metric: p50 / p95 / p99 commit latency (ms).
 * Baseline: equal_weight_pbft (cooperationService = null).
 *
 * Paper citation: Section 6.2, Table 4, RQ1.
 */

'use strict';

const { createCluster }  = require('./utils/clusterFactory');
const { printHeader, printTable, latencyStats, saveJSON, printInfo } = require('./utils/reporter');

const ROUNDS   = 60; // tổng số rounds
const WARMUP   = 10; // bỏ qua N rounds đầu (JIT warmup)
const N_NODES  = 4;

// Inject VANET-like network latency (ms). Set 0 để đo thuần consensus overhead.
const NETWORK_LATENCY_MS = 0;

// ─── Seed battery state để CS heterogeneous ──────────────────────────────────
// node-0: battery mới (CS cao) → more likely Primary
// node-1: battery trung bình
// node-2, node-3: không có battery → CS=0, equal weight fallback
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

// ─── Run experiment ───────────────────────────────────────────────────────────
async function runMode(label, opts) {
    printInfo(`Đang chạy ${label} (${ROUNDS} rounds, warmup=${WARMUP})...`);

    const cluster = createCluster(opts);
    if (opts.useWeightedCS) seedBatteries(cluster);

    const allLatencies = await cluster.runRounds(ROUNDS);
    const measurement  = allLatencies.slice(WARMUP); // bỏ warmup

    const stats = latencyStats(measurement);
    printInfo(`${label}: mean=${stats.mean}ms, p50=${stats.p50}ms, p95=${stats.p95}ms (n=${stats.n})`);
    return { label, latencies: measurement, stats };
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    printHeader('RQ1', 'Consensus Latency — PoC-BFT vs Standard PBFT');

    const pocBft = await runMode('PoC-BFT (weighted CS)', {
        n: N_NODES, networkLatencyMs: NETWORK_LATENCY_MS, useWeightedCS: true,
    });

    const stdPbft = await runMode('PBFT (equal weight)', {
        n: N_NODES, networkLatencyMs: NETWORK_LATENCY_MS, useWeightedCS: false,
    });

    // ─── Kết quả ──────────────────────────────────────────────────────────────
    const improvement = (
        ((parseFloat(stdPbft.stats.p50) - parseFloat(pocBft.stats.p50)) /
          parseFloat(stdPbft.stats.p50)) * 100
    ).toFixed(1);

    printTable(
        `RQ1 Results — n=${N_NODES}, f=${Math.floor((N_NODES-1)/3)}, rounds=${ROUNDS - WARMUP}`,
        ['Mode', 'Mean (ms)', 'p50 (ms)', 'p95 (ms)', 'p99 (ms)', 'Min', 'Max'],
        [
            [pocBft.label,  pocBft.stats.mean,  pocBft.stats.p50,  pocBft.stats.p95,  pocBft.stats.p99,  pocBft.stats.min,  pocBft.stats.max],
            [stdPbft.label, stdPbft.stats.mean, stdPbft.stats.p50, stdPbft.stats.p95, stdPbft.stats.p99, stdPbft.stats.min, stdPbft.stats.max],
        ]
    );

    const noveltyClaim = parseFloat(pocBft.stats.p50) <= parseFloat(stdPbft.stats.p50);
    console.log(`\n  Performance novelty claim: PoC-BFT p50 latency ≤ PBFT p50 → ${noveltyClaim ? '✅ SUPPORTED' : '⚠️  NOT SUPPORTED'}`);
    console.log(`  Improvement: ${improvement}% reduction in p50 latency`);

    const out = {
        rq: 'RQ1',
        setup: { n: N_NODES, f: Math.floor((N_NODES-1)/3), rounds: ROUNDS, warmup: WARMUP, networkLatencyMs: NETWORK_LATENCY_MS },
        pocBft:  { ...pocBft.stats,  latencies: pocBft.latencies },
        stdPbft: { ...stdPbft.stats, latencies: stdPbft.latencies },
        conclusion: {
            p50ImprovementPct: improvement,
            noveltyClaim,
            note: 'In local benchmark (no real network), latency difference reflects CS-based primary stability vs round-robin.',
        },
    };
    saveJSON('rq1_latency', out);
    return out;
}

module.exports = { main };
if (require.main === module) main().catch(console.error);
