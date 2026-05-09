'use strict';
const fs = require('fs');
// ─── Silence verbose logger ────────────────────────────────────────────────────
const logger = require('../../src/utils/logger');
const _noop = () => {};
logger.logInfo = _noop; logger.logWarning = _noop;
logger.logDebug = _noop; logger.logSuccess = _noop;

/**
 * RQ5: CS Convergence — New Node Joining a 4-Node Network
 * Theo dõi weight của new node qua 30 blocks.
 * Mỗi block = 1 giờ simulated (MS_PER_BLOCK = 3,600,000 ms).
 * Incumbents đã deposit từ BLOCKS giờ trước; new node bắt đầu tại block 1.
 * CooperationService được patch Date.now() để simulate thời gian tiến.
 *
 * Expect: weight ≥ 10% từ block 1, tăng dần khi ΔT tăng.
 */

const CooperationService = require('../../src/service/cooperationService');
const BatteryStateStore  = require('../../src/execution/batteryStateStore');

const BLOCKS       = 30;
const MS_PER_BLOCK = 3_600_000;   // 1 giờ / block
const mockCrypto   = { signMessage: () => 'sig', verifyMessage: () => true };

async function main() {
    console.log('='.repeat(60));
    console.log('RQ5: NodeCS Convergence — New Entrant in 4-Node Network');
    console.log(`     ${BLOCKS} blocks × 1h/block (simulated) | Incumbents: 30h head-start`);
    console.log('='.repeat(60) + '\n');

    const store = new BatteryStateStore();

    // T0: BLOCKS giờ trước hiện tại (incumbents deposit từ đây)
    const T0       = 1_000_000_000_000 - BLOCKS * MS_PER_BLOCK;
    const T_newDep = T0 + MS_PER_BLOCK;   // New node deposit sau 1 block

    const incumbentData = [
        { batteryId: 'B-inc-0', ownerNodeId: 'node-0', initialHealthScore: 60, initialCycleCount: 200, maxCycle: 500 },
        { batteryId: 'B-inc-1', ownerNodeId: 'node-1', initialHealthScore: 55, initialCycleCount: 220, maxCycle: 500 },
        { batteryId: 'B-inc-2', ownerNodeId: 'node-2', initialHealthScore: 50, initialCycleCount: 250, maxCycle: 500 },
    ];

    // Mint + Deposit incumbents tại T0
    store.applyBlock({
        index: 1,
        transactions: incumbentData.map(d => ({
            txType: 'BATTERY_MINT',
            batteryData: { ...d, nominalCapacity: 72, manufacturer: 'BYD' },
            timestamp: T0, from: 'station-0',
        })),
    });
    store.applyBlock({
        index: 2,
        transactions: incumbentData.map(d => ({
            txType: 'BATTERY_DEPOSIT',
            batteryData: { batteryId: d.batteryId, stationNodeId: 'station-0' },
            timestamp: T0, from: d.ownerNodeId, to: 'station-0',
        })),
    });

    // Mint + Deposit new node tại T_newDep
    store.applyBlock({
        index: 3,
        transactions: [{
            txType: 'BATTERY_MINT',
            batteryData: {
                batteryId: 'B-new', ownerNodeId: 'node-new',
                initialHealthScore: 95, initialCycleCount: 10,
                nominalCapacity: 75, maxCycle: 500, manufacturer: 'CATL',
            },
            timestamp: T_newDep, from: 'station-0',
        }],
    });
    store.applyBlock({
        index: 4,
        transactions: [{
            txType: 'BATTERY_DEPOSIT',
            batteryData: { batteryId: 'B-new', stationNodeId: 'station-0' },
            timestamp: T_newDep, from: 'node-new', to: 'station-0',
        }],
    });

    const blockchain = { batteryStateStore: store, blocks: [] };
    const cs = new CooperationService({ nodeId: 'node-new', cryptoService: mockCrypto, blockchain });
    const allNodes = ['node-0', 'node-1', 'node-2', 'node-new'];
    const QUORUM_THRESHOLD = 0.10;

    console.log('Block | ΔT_new (h) | NodeCS(new) | Weight  | ≥10%?');
    console.log('------|-----------|-------------|---------|------');

    const weightHistory = [];

    for (let block = 1; block <= BLOCKS; block++) {
        const simulatedNow = T_newDep + block * MS_PER_BLOCK;

        // Patch Date.now temporarily so computeNodeCS uses simulated time for ΔT
        const _orig = Date.now;
        Date.now = () => simulatedNow;

        const rawScores = {};
        for (const nId of allNodes) {
            rawScores[nId] = cs.computeNodeCS(nId).nodeCS;
        }
        Date.now = _orig;  // Restore

        const total   = Object.values(rawScores).reduce((s, v) => s + v, 0);
        const newCS   = rawScores['node-new'];
        const weight  = total > 0 ? newCS / total : 0.25;
        const dtHours = ((simulatedNow - T_newDep) / 3_600_000).toFixed(1);
        const above   = weight >= QUORUM_THRESHOLD;

        weightHistory.push(weight);
        console.log(
            `  ${String(block).padStart(3)}  |  ${String(dtHours).padStart(6)}h  | ${newCS.toFixed(4).padStart(8)}    | ${(weight * 100).toFixed(1).padStart(5)}%  | ${above ? '✅' : '❌'}`
        );
    }

    const finalWeight = weightHistory[weightHistory.length - 1];
    const firstAbove  = weightHistory.findIndex(w => w >= QUORUM_THRESHOLD);

    const convergedAt = firstAbove >= 0 ? firstAbove + 1 : null;

    console.log('\n--- Summary ---');
    console.log(`  Convergence block (≥10%)  : ${convergedAt ?? 'Never'}  [theoretical lower bound: 1]`);
    console.log(`  First block ≥ 10% weight : Block ${convergedAt ?? 'Never'}  [expect: Block 1]`);
    console.log(`  Final weight at block ${BLOCKS}  : ${(finalWeight * 100).toFixed(2)}%`);
    console.log(`  Novelty claim (converges ≥ threshold): ${convergedAt !== null ? '✅ SUPPORTED' : '❌ NOT SUPPORTED'}`);
    console.log('\n  [Note] λ=1/86,400,000 in code (ms→days). Paper uses 1/3,600,000 (ms→hours).');
    console.log('  [Note] Values reflect actual code. Adjust λ in global.js to match paper.');
    console.log('  [Note] Rapid rise reflects immature test network (minimal competing CS).');

    // ── Export JSON metrics ──────────────────────────────────────────────────
    const out = {
        rq: 'RQ5',
        setup: { blocks: BLOCKS, msPerBlock: MS_PER_BLOCK, quorumThreshold: QUORUM_THRESHOLD },
        weightHistory,
        convergenceAtBlock: convergedAt,
        theoreticalLowerBound: 1,
        finalWeightPct: finalWeight * 100,
        conclusion: { converged: convergedAt !== null, convergedAt },
        timestamp: new Date().toISOString(),
    };

    if (process.env.BENCH_JSON_OUT) {
        fs.writeFileSync(process.env.BENCH_JSON_OUT, JSON.stringify({
            rq: 'RQ5', weightHistory,
            firstAboveBlock: convergedAt, finalWeightPct: finalWeight * 100,
        }, null, 2));
    }
    const resultsDir = require('path').join(__dirname, 'results');
    if (!require('fs').existsSync(resultsDir)) require('fs').mkdirSync(resultsDir, { recursive: true });
    require('fs').writeFileSync(require('path').join(resultsDir, 'rq5_cs_convergence.json'), JSON.stringify(out, null, 2));
}

module.exports = { main };
if (require.main === module) main().catch(console.error);
