'use strict';
const fs   = require('fs');
const path = require('path');

const logger = require('../../src/utils/logger');
const _noop  = () => {};
logger.logInfo    = _noop;
logger.logWarning = _noop;
logger.logDebug   = _noop;
logger.logSuccess = _noop;

/**
 * RQ5: CS Weight Convergence — New Node Joining a Network
 *
 * 4 scenarios kiểm tra hành vi hội tụ của CooperationService:
 *   S1 Baseline        — 4 node, new node có HS trung bình (65)
 *   S2 Weak node       — 4 node, new node có HS thấp (35)
 *   S3 Large network   — 7 node, 6 incumbents, dilution effect
 *   S4 Incumbent drops — 4 node, 1 incumbent offline từ block 16
 *
 * Ngưỡng quorum: động = 1/N (không hardcode 10%)
 * Kỳ vọng chung: new node đạt ≥ 1/N trước khi kết thúc 30 blocks
 */

const CooperationService = require('../../src/service/cooperationService');
const BatteryStateStore  = require('../../src/execution/batteryStateStore');

const BLOCKS        = 30;
const MS_PER_BLOCK  = 3_600_000;        // 1 giờ / block
const MS_PER_DAY    = 86_400_000;
const mockCrypto    = { signMessage: () => 'sig', verifyMessage: () => true };

// ─── Helper: mint + deposit một battery ──────────────────────────────────────
function mintAndDeposit(store, blockOffset, nodeData, timestamp) {
    store.applyBlock({
        index: blockOffset,
        transactions: [{
            txType: 'BATTERY_MINT',
            batteryData: {
                batteryId:          nodeData.batteryId,
                ownerNodeId:        nodeData.ownerNodeId,
                initialHealthScore: nodeData.initialHealthScore,
                initialCycleCount:  nodeData.initialCycleCount,
                nominalCapacity:    nodeData.nominalCapacity  ?? 72,
                maxCycle:           nodeData.maxCycle         ?? 500,
                manufacturer:       nodeData.manufacturer     ?? 'BYD',
            },
            timestamp, from: 'station-0',
        }],
    });
    store.applyBlock({
        index: blockOffset + 1,
        transactions: [{
            txType: 'BATTERY_DEPOSIT',
            batteryData: { batteryId: nodeData.batteryId, stationNodeId: 'station-0' },
            timestamp, from: nodeData.ownerNodeId, to: 'station-0',
        }],
    });
}

// ─── Core: chạy 1 scenario ───────────────────────────────────────────────────
/**
 * @param {object} cfg
 *   incumbents      — array of { batteryId, ownerNodeId, initialHealthScore, initialCycleCount }
 *   newNode         — { batteryId, ownerNodeId, initialHealthScore, initialCycleCount }
 *   headStartMs     — ms incumbents đã deposit trước khi new node join (default: BLOCKS * MS_PER_BLOCK)
 *   offlineNodeId   — (S4 only) nodeId bị simulate offline từ block offlineFromBlock
 *   offlineFromBlock— (S4 only) block index bắt đầu offline (default 16)
 */
function runScenario(cfg) {
    const {
        label,
        incumbents,
        newNode,
        headStartMs      = BLOCKS * MS_PER_BLOCK,
        offlineNodeId    = null,
        offlineFromBlock = 16,
    } = cfg;

    const N               = incumbents.length + 1;
    const quorumThreshold = 1 / N;
    const store           = new BatteryStateStore();

    // T0: thời điểm incumbents deposit (head-start trước new node)
    const T0       = 1_000_000_000_000 - headStartMs;
    const T_newDep = 1_000_000_000_000;  // new node join tại "hiện tại" giả lập

    // Mint + Deposit incumbents tại T0 (block index 1–2, 3–4, ...)
    let blockIdx = 1;
    for (const inc of incumbents) {
        mintAndDeposit(store, blockIdx, inc, T0);
        blockIdx += 2;
    }

    // Mint + Deposit new node tại T_newDep
    mintAndDeposit(store, blockIdx, newNode, T_newDep);
    blockIdx += 2;

    const blockchain = { batteryStateStore: store, blocks: [] };
    const cs         = new CooperationService({ nodeId: newNode.ownerNodeId, cryptoService: mockCrypto, blockchain });

    const allNodes = [...incumbents.map(i => i.ownerNodeId), newNode.ownerNodeId];

    const weightHistory       = [];
    const csHistory           = [];   // raw NodeCS per block
    let   convergenceAtBlock  = null;

    for (let block = 1; block <= BLOCKS; block++) {
        const simulatedNow = T_newDep + block * MS_PER_BLOCK;

        const _orig = Date.now;
        Date.now = () => simulatedNow;

        const rawScores = {};
        for (const nId of allNodes) {
            // S4: incumbent offline → CS bị freeze (không tăng ΔT)
            if (offlineNodeId && nId === offlineNodeId && block >= offlineFromBlock) {
                // Giữ nguyên CS từ block trước — dùng simulatedNow = thời điểm offline
                const frozenNow = T_newDep + (offlineFromBlock - 1) * MS_PER_BLOCK;
                Date.now = () => frozenNow;
                rawScores[nId] = cs.computeNodeCS(nId).nodeCS;
                Date.now = () => simulatedNow;
            } else {
                rawScores[nId] = cs.computeNodeCS(nId).nodeCS;
            }
        }

        Date.now = _orig;

        const total  = Object.values(rawScores).reduce((s, v) => s + v, 0);
        const newCS  = rawScores[newNode.ownerNodeId];
        const weight = total > 0 ? newCS / total : 1 / N;

        weightHistory.push(weight);
        csHistory.push({ block, newCS: +newCS.toFixed(6), total: +total.toFixed(6), weight: +weight.toFixed(6) });

        if (convergenceAtBlock === null && weight >= quorumThreshold) {
            convergenceAtBlock = block;
        }
    }

    const finalWeight    = weightHistory[weightHistory.length - 1];
    const converged      = convergenceAtBlock !== null;

    // S4: đo delta weight tại block offlineFromBlock
    let weightDeltaAtOffline = null;
    if (offlineNodeId && weightHistory.length >= offlineFromBlock) {
        weightDeltaAtOffline = +(
            weightHistory[offlineFromBlock - 1] - weightHistory[offlineFromBlock - 2]
        ).toFixed(6);
    }

    return {
        label,
        setup: {
            N,
            newNodeHS:     newNode.initialHealthScore,
            incumbentHS:   incumbents.map(i => i.initialHealthScore),
            headStartMs,
            offlineNodeId,
            offlineFromBlock: offlineNodeId ? offlineFromBlock : null,
        },
        quorumThreshold: +quorumThreshold.toFixed(6),
        weightHistory,
        csHistory,
        convergenceAtBlock,
        theoreticalLowerBound: 1,
        converged,
        finalWeightPct: +(finalWeight * 100).toFixed(4),
        weightDeltaAtOffline,
    };
}

// ─── Print helper ─────────────────────────────────────────────────────────────
function printScenario(result) {
    const { label, setup, quorumThreshold, weightHistory, convergenceAtBlock, converged, finalWeightPct, weightDeltaAtOffline } = result;

    console.log('\n' + '='.repeat(65));
    console.log(`  ${label}`);
    console.log(`  N=${setup.N} | newHS=${setup.newNodeHS} | incumbentHS=[${setup.incumbentHS}]`);
    if (setup.offlineNodeId) console.log(`  Offline: ${setup.offlineNodeId} from block ${setup.offlineFromBlock}`);
    console.log(`  Quorum threshold: ${(quorumThreshold * 100).toFixed(1)}% (1/${setup.N})`);
    console.log('='.repeat(65));
    console.log('Block |  ΔT_new (h) | NodeCS(new) |  Weight  | ≥quorum?');
    console.log('------|------------|-------------|----------|--------');

    for (let i = 0; i < weightHistory.length; i++) {
        const block   = i + 1;
        const w       = weightHistory[i];
        const cs      = result.csHistory[i];
        const dtHours = (block).toFixed(1);
        const above   = w >= quorumThreshold;
        console.log(
            `  ${String(block).padStart(3)}  |  ${String(dtHours).padStart(6)}h  | ${cs.newCS.toFixed(4).padStart(8)}    | ${(w * 100).toFixed(1).padStart(5)}%  | ${above ? '✅' : '❌'}`
        );
    }

    console.log('\n--- Summary ---');
    console.log(`  Convergence block (≥${(quorumThreshold * 100).toFixed(1)}%): ${convergenceAtBlock ?? 'Never'}`);
    console.log(`  Final weight at block ${BLOCKS}          : ${finalWeightPct.toFixed(2)}%`);
    if (weightDeltaAtOffline !== null) {
        console.log(`  Weight delta at offline block        : ${weightDeltaAtOffline >= 0 ? '+' : ''}${(weightDeltaAtOffline * 100).toFixed(3)}%`);
    }
    console.log(`  Novelty claim (converges ≥ 1/N)     : ${converged ? '✅ SUPPORTED' : '❌ NOT SUPPORTED'}`);
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    console.log('='.repeat(65));
    console.log('RQ5: CS Weight Convergence — New Entrant in PoC-BFT Network');
    console.log(`     ${BLOCKS} blocks × 1h/block | 4 scenarios`);
    console.log('='.repeat(65));

    // ── S1: Baseline — best-case: head-start ngắn (2h), new node HS cao ────────
    // Incumbents chỉ deposit trước 2h → ΔT advantage nhỏ.
    // New node HS=75 > incumbents → BatteryCS trội.
    // Kỳ vọng: converge ngay block 1 (best-case, VANET node chất lượng cao).
    const s1 = runScenario({
        label: 'S1 — Best-case (N=4, newHS=75, head-start=2h)',
        incumbents: [
            { batteryId: 'B-inc-0', ownerNodeId: 'node-0', initialHealthScore: 60, initialCycleCount: 200 },
            { batteryId: 'B-inc-1', ownerNodeId: 'node-1', initialHealthScore: 55, initialCycleCount: 220 },
            { batteryId: 'B-inc-2', ownerNodeId: 'node-2', initialHealthScore: 50, initialCycleCount: 250 },
        ],
        newNode:     { batteryId: 'B-new-s1', ownerNodeId: 'node-new', initialHealthScore: 75, initialCycleCount: 10 },
        headStartMs: 2 * MS_PER_BLOCK,    // 2h — head-start ngắn
    });
    printScenario(s1);

    // ── S2: Slow convergence — head-start vừa (10h), new node HS thấp ─────────
    // Incumbents deposit trước 10h → ΔT advantage vừa phải.
    // New node HS=40 (battery yếu) → BatteryCS thấp hơn incumbents.
    // Kỳ vọng: block 1 weight < 25%, tăng dần, converge trong 30 blocks nhờ ΔT tích lũy.
    const s2 = runScenario({
        label: 'S2 — Slow Convergence (N=4, newHS=40, head-start=10h)',
        incumbents: [
            { batteryId: 'B-inc-0', ownerNodeId: 'node-0', initialHealthScore: 60, initialCycleCount: 200 },
            { batteryId: 'B-inc-1', ownerNodeId: 'node-1', initialHealthScore: 55, initialCycleCount: 220 },
            { batteryId: 'B-inc-2', ownerNodeId: 'node-2', initialHealthScore: 50, initialCycleCount: 250 },
        ],
        newNode:     { batteryId: 'B-new-s2', ownerNodeId: 'node-new', initialHealthScore: 40, initialCycleCount: 10 },
        headStartMs: 10 * MS_PER_BLOCK,   // 10h — đủ để tạo ΔT advantage cho incumbents
    });
    printScenario(s2);

    // ── S3: Large network — N=7, head-start 2h, new node HS cao ──────────────
    // Threshold thấp hơn (1/7 ≈ 14.3%) nhưng nhiều cạnh tranh hơn.
    // Kỳ vọng: new node converge sớm (threshold dễ hơn mặc dù mạng lớn hơn).
    const s3 = runScenario({
        label: 'S3 — Large Network (N=7, newHS=75, head-start=2h)',
        incumbents: [
            { batteryId: 'B-inc-0', ownerNodeId: 'node-0', initialHealthScore: 60, initialCycleCount: 200 },
            { batteryId: 'B-inc-1', ownerNodeId: 'node-1', initialHealthScore: 58, initialCycleCount: 210 },
            { batteryId: 'B-inc-2', ownerNodeId: 'node-2', initialHealthScore: 55, initialCycleCount: 220 },
            { batteryId: 'B-inc-3', ownerNodeId: 'node-3', initialHealthScore: 52, initialCycleCount: 235 },
            { batteryId: 'B-inc-4', ownerNodeId: 'node-4', initialHealthScore: 50, initialCycleCount: 250 },
            { batteryId: 'B-inc-5', ownerNodeId: 'node-5', initialHealthScore: 48, initialCycleCount: 260 },
        ],
        newNode:     { batteryId: 'B-new-s3', ownerNodeId: 'node-new', initialHealthScore: 75, initialCycleCount: 10 },
        headStartMs: 2 * MS_PER_BLOCK,    // 2h
    });
    printScenario(s3);

    // ── S4: Incumbent offline từ block 16 ─────────────────────────────────────
    // Setup giống S2 (head-start 10h, HS thấp). Từ block 16, node-2 bị offline
    // → CS bị freeze, không tăng ΔT. Weight của new node tăng rõ.
    // Kỳ vọng: weight delta dương và đáng kể tại block 16.
    const s4 = runScenario({
        label: 'S4 — Incumbent Drops (N=4, newHS=40, node-2 offline from block 16)',
        incumbents: [
            { batteryId: 'B-inc-0', ownerNodeId: 'node-0', initialHealthScore: 60, initialCycleCount: 200 },
            { batteryId: 'B-inc-1', ownerNodeId: 'node-1', initialHealthScore: 55, initialCycleCount: 220 },
            { batteryId: 'B-inc-2', ownerNodeId: 'node-2', initialHealthScore: 50, initialCycleCount: 250 },
        ],
        newNode:          { batteryId: 'B-new-s4', ownerNodeId: 'node-new', initialHealthScore: 40, initialCycleCount: 10 },
        headStartMs:      10 * MS_PER_BLOCK,
        offlineNodeId:    'node-2',
        offlineFromBlock: 16,
    });
    printScenario(s4);

    // ── Cross-scenario summary ────────────────────────────────────────────────
    console.log('\n' + '='.repeat(65));
    console.log('  CROSS-SCENARIO SUMMARY');
    console.log('='.repeat(65));
    const scenarios = [s1, s2, s3, s4];
    console.log('Scenario | N | Threshold |  ConvergedAt  | FinalWeight | Pass?');
    console.log('---------|---|-----------|---------------|-------------|------');
    for (const s of scenarios) {
        const name     = s.label.split('—')[0].trim().padEnd(8);
        const thresh   = `${(s.quorumThreshold * 100).toFixed(1)}%`.padStart(9);
        const convAt   = (s.convergenceAtBlock !== null ? `Block ${s.convergenceAtBlock}` : 'Never').padStart(13);
        const finalW   = `${s.finalWeightPct.toFixed(2)}%`.padStart(11);
        const pass     = s.converged ? '✅' : '❌';
        console.log(`  ${name} | ${s.setup.N} | ${thresh}  | ${convAt}  | ${finalW}  | ${pass}`);
    }

    // S4-specific: kiểm tra weight tăng sau khi incumbent offline
    const s4Delta = s4.weightDeltaAtOffline;
    console.log(`\n  S4 weight delta at block ${s4.setup.offlineFromBlock}: ${s4Delta !== null ? (s4Delta >= 0 ? '+' : '') + (s4Delta * 100).toFixed(3) + '%' : 'N/A'}`);
    const s4Rebalanced = s4Delta !== null && s4Delta > 0;
    console.log(`  S4 dynamic rebalancing detected: ${s4Rebalanced ? '✅ YES' : '❌ NO (check offlineFromBlock logic)'}`);

    // ── Export JSON ───────────────────────────────────────────────────────────
    const out = {
        rq:        'RQ5',
        version:   '2.5',
        timestamp: new Date().toISOString(),
        setup: { blocks: BLOCKS, msPerBlock: MS_PER_BLOCK },
        scenarios: {
            S1_baseline:         s1,
            S2_weak_node:        s2,
            S3_large_network:    s3,
            S4_incumbent_offline: s4,
        },
        summary: {
            S1_converged:                   s1.converged,
            S1_convergenceAtBlock:          s1.convergenceAtBlock,
            S2_converged:                   s2.converged,
            S2_convergenceAtBlock:          s2.convergenceAtBlock,
            S3_converged:                   s3.converged,
            S3_convergenceAtBlock:          s3.convergenceAtBlock,
            S4_converged:                   s4.converged,
            S4_convergenceAtBlock:          s4.convergenceAtBlock,
            S4_weightIncreaseAtOfflineBlock: s4Rebalanced,
        },
    };

    if (process.env.BENCH_JSON_OUT) {
        fs.writeFileSync(process.env.BENCH_JSON_OUT, JSON.stringify({
            rq: 'RQ5',
            scenarios: out.scenarios,
            summary:   out.summary,
        }, null, 2));
    }

    const resultsDir = path.join(__dirname, 'results');
    if (!fs.existsSync(resultsDir)) fs.mkdirSync(resultsDir, { recursive: true });
    fs.writeFileSync(path.join(resultsDir, 'rq5_cs_convergence.json'), JSON.stringify(out, null, 2));

    console.log(`\n  Results written to: test/benchmark/results/rq5_cs_convergence.json`);
}

module.exports = { main, runScenario };
if (require.main === module) main().catch(console.error);
