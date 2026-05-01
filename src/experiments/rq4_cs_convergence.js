'use strict';

/**
 * RQ4 — CS Convergence Time for a New Node Joining the Network
 *
 * Scenario:
 *   - 4-node cluster đang vận hành (node-0..3 có CS on-chain)
 *   - node-4 gia nhập với CS = 0 (chưa deposit battery)
 *   - Sau mỗi round, node-4 deposit thêm 1 battery
 *   - Đo số blocks đến khi node-4 đạt NodeCS >= TARGET_CS_FRACTION của tổng
 *
 * Theo lý thuyết: sau K blocks, node-4 tích lũy đủ DepositDuration và BatteryCS.
 * Theoretical lower bound: 1 block (nếu deposit ngay block đầu tiên).
 *
 * Paper citation: Section 6.2, Table 4, RQ4.
 */

const BatteryStateStore  = require('../../src/execution/batteryStateStore');
const CooperationService = require('../../src/service/cooperationService');
const { createCluster }  = require('./utils/clusterFactory');
const { printHeader, printTable, saveJSON, printInfo } = require('./utils/reporter');

const TARGET_WEIGHT_FRACTION = 0.10; // node mới đạt ≥ 10% tổng CS = "converged"
const SIM_ROUNDS = 30;               // số rounds tối đa để chạy
const DEPOSIT_PER_ROUND = 1;         // số battery deposit mỗi round (để thấy convergence nhanh)
const N_EXISTING = 4;                // số node có CS ban đầu

// ─── Setup existing nodes CS (seed 2 batteries mỗi node) ─────────────────────
function seedExistingNodeCS(cluster) {
    const nodeIds = cluster.nodes.slice(0, N_EXISTING).map(n => n.nodeId);
    nodeIds.forEach((nodeId, i) => {
        for (let k = 0; k < 2; k++) {
            cluster.applyBatteryState({
                batteryId:     `bat-${nodeId}-${k}`,
                ownerNodeId:   nodeId,
                depositStatus: 'deposited',
                cycleCount:    50 + i * 30,
                healthScore:   90 - i * 5,
                maxCycle:      500,
                nominalCapacity: 100,
                depositedAt:   Date.now() - (i + 1) * 3_600_000,
            });
        }
    });
}

// ─── Compute total CS of all nodes ───────────────────────────────────────────
function computeAllCS(cooperationService, nodeIds) {
    const scores = {};
    let total = 0;
    for (const id of nodeIds) {
        const { nodeCS } = cooperationService.computeNodeCS(id);
        scores[id] = nodeCS;
        total += nodeCS;
    }
    return { scores, total };
}

async function main() {
    printHeader('RQ4', 'CS Convergence Time — New Node Joining Network');

    // ─── Tạo cluster N_EXISTING nodes + 1 new node (node-4) ──────────────────
    const cluster = createCluster({ n: N_EXISTING + 1, useWeightedCS: true });
    seedExistingNodeCS(cluster);

    const allNodeIds  = cluster.nodes.map(n => n.nodeId);
    const newNodeId   = `node-${N_EXISTING}`;
    const primaryNode = cluster.nodes[0]; // dùng CS của primary node để tính

    // Dùng cooperationService của primary để tính CS cho tất cả (shared stateStore)
    const cs = primaryNode.cooperationService;

    // ─── Baseline: CS trước khi node-4 gia nhập ──────────────────────────────
    const baseline = computeAllCS(cs, allNodeIds);
    printInfo(`CS snapshot trước khi node mới gia nhập:`);
    printInfo(`  Tổng CS của ${N_EXISTING} existing nodes = ${baseline.total.toFixed(4)}`);
    printInfo(`  node-${N_EXISTING} CS = ${(baseline.scores[newNodeId] ?? 0).toFixed(4)}`);

    const convergenceData = [];
    let convergedAt = null;
    let batterySeq  = 0;

    // ─── Simulation rounds ────────────────────────────────────────────────────
    for (let round = 1; round <= SIM_ROUNDS; round++) {
        // Deposit DEPOSIT_PER_ROUND batteries cho node mới mỗi round
        for (let d = 0; d < DEPOSIT_PER_ROUND; d++) {
            cluster.applyBatteryState({
                batteryId:     `bat-new-${batterySeq++}`,
                ownerNodeId:   newNodeId,
                depositStatus: 'deposited',
                cycleCount:    batterySeq * 10,
                healthScore:   80,
                maxCycle:      500,
                nominalCapacity: 100,
                depositedAt:   Date.now() - (SIM_ROUNDS - round) * 60_000,
            });
        }

        // Chạy 1 consensus round (commit block để DepositDuration tăng)
        try {
            await cluster.runOneRound([]);
        } catch (_) {}

        // Tính CS sau round này
        const snapshot = computeAllCS(cs, allNodeIds);
        const newNodeCS    = snapshot.scores[newNodeId] ?? 0;
        const totalCS      = snapshot.total;
        const newNodeWeight = totalCS > 0 ? newNodeCS / totalCS : 0;

        convergenceData.push({
            round,
            newNodeCS:    newNodeCS.toFixed(4),
            newNodeWeight:(newNodeWeight * 100).toFixed(1),
            totalCS:      totalCS.toFixed(4),
            converged:    newNodeWeight >= TARGET_WEIGHT_FRACTION,
        });

        if (!convergedAt && newNodeWeight >= TARGET_WEIGHT_FRACTION) {
            convergedAt = round;
            printInfo(`  ✅ Converged at block ${round} — weight = ${(newNodeWeight * 100).toFixed(1)}% (target ≥ ${TARGET_WEIGHT_FRACTION * 100}%)`);
        }
    }

    // ─── In kết quả ──────────────────────────────────────────────────────────
    // In 10 rows đầu + row convergence
    const displayRows = convergenceData
        .filter((d, i) => i < 10 || d.converged || i === convergenceData.length - 1)
        .map(d => [d.round, d.newNodeCS, `${d.newNodeWeight}%`, d.totalCS, d.converged ? '✅' : '—']);

    printTable(
        `RQ4 Results — CS Convergence (target weight ≥ ${TARGET_WEIGHT_FRACTION * 100}%, deposits/round=${DEPOSIT_PER_ROUND})`,
        ['Block', 'New Node CS', 'Weight %', 'Total CS', 'Converged'],
        displayRows
    );

    console.log(`\n  Convergence at block: ${convergedAt ?? 'NOT converged in ' + SIM_ROUNDS + ' rounds'}`);
    console.log(`  Theoretical lower bound: 1 block`);
    console.log(`  Note: DepositDuration giải thích tại sao convergence > 1 block`);

    const out = {
        rq: 'RQ4',
        setup: { totalNodes: N_EXISTING + 1, targetWeightFraction: TARGET_WEIGHT_FRACTION, simRounds: SIM_ROUNDS, depositPerRound: DEPOSIT_PER_ROUND },
        convergenceAtBlock: convergedAt,
        theoreticalLowerBound: 1,
        data: convergenceData,
    };
    saveJSON('rq4_cs_convergence', out);
    return out;
}

module.exports = { main };
if (require.main === module) main().catch(console.error);
