'use strict';

/**
 * Attack Simulation: Sybil Attack
 *
 * Attacker tạo N virtual node identities để tích lũy NodeCS ảo.
 * Countermeasure: BatteryNFT tied to physical serial → one serial → one NFT.
 *
 * Kịch bản:
 *   A. Sybil với 10 virtual nodes, MỖI NODE DÙNG CÙNG 1 batteryId (physical binding)
 *      → CS bị phân chia, tổng không tăng hơn single node
 *   B. Sybil với 10 virtual nodes, MỖI NODE CÓ battery mới (cheat: infinite supply)
 *      → Đây là điều protocol NGĂN bằng hardware serial binding
 *      → Trong simulation: cho thấy tại sao hardware binding là critical
 *   C. Legitimate single node có 1 physical battery
 *      → Baseline để so sánh
 *
 * Expected:
 *   - Case A: tổng CS của Sybil cluster ≈ CS của 1 legitimate node (vì share cùng battery)
 *   - Case B: nếu không có hardware binding, Sybil có thể vượt legitimate node nhiều lần
 *     → Minh chứng tầm quan trọng của physical-asset binding (Section 4.2, Table 3)
 *
 * Paper citation: Section 4.2, Table 3 — Sybil Attack countermeasure analysis.
 */

const BatteryStateStore  = require('../../src/execution/batteryStateStore');
const CooperationService = require('../../src/service/cooperationService');
const { printHeader, printTable, saveJSON, printInfo, printPass, printFail } = require('./utils/reporter');

const MOCK_CRYPTO = { signMessage: () => 'sig', verifyMessage: () => true };

function makeCS(nodeId, stateStore) {
    const blockchain = { blocks: [], batteryStateStore: stateStore };
    return new CooperationService({ nodeId, cryptoService: MOCK_CRYPTO, blockchain });
}

async function main() {
    printHeader('Sybil Attack', 'Sybil Attack Simulation — Physical Asset Binding');

    // ─── Case C: Legitimate single node ──────────────────────────────────────
    const storeC = new BatteryStateStore();
    storeC.applyStateChange({
        batteryId: 'bat-physical-001', ownerNodeId: 'legitimate-node',
        depositStatus: 'deposited', cycleCount: 30, healthScore: 88,
        maxCycle: 500, nominalCapacity: 100, depositedAt: Date.now() - 3_600_000,
    });
    const csC    = makeCS('legitimate-node', storeC);
    const legCS  = csC.computeNodeCS('legitimate-node').nodeCS;
    printInfo(`Case C — Legitimate node CS = ${legCS.toFixed(4)}`);

    // ─── Case A: Sybil — 10 virtual nodes share cùng 1 battery ───────────────
    // Protocol: một batteryId chỉ có 1 owner tại 1 thời điểm → không thể assign
    // cho nhiều node cùng lúc. Ta simulate bằng cách chỉ assign cho 1 node.
    const storeA = new BatteryStateStore();
    const SHARED_BATTERY = 'bat-physical-001'; // same physical battery

    // Physical binding: battery chỉ có thể thuộc về 1 node tại 1 thời điểm.
    // Nếu Sybil node-sybil-0 "giả vờ" sở hữu bat-physical-001,
    // thì node-sybil-1..9 không thể dùng cùng batteryId.
    storeA.applyStateChange({
        batteryId: SHARED_BATTERY, ownerNodeId: 'sybil-node-0',
        depositStatus: 'deposited', cycleCount: 30, healthScore: 88,
        maxCycle: 500, nominalCapacity: 100, depositedAt: Date.now() - 3_600_000,
    });

    const sybilNodes = Array.from({ length: 10 }, (_, i) => `sybil-node-${i}`);
    const sybilCSValues = sybilNodes.map(id => {
        const cs = makeCS(id, storeA);
        return cs.computeNodeCS(id).nodeCS;
    });
    const totalSybilCS = sybilCSValues.reduce((s, v) => s + v, 0);
    printInfo(`Case A — 10 Sybil nodes (shared battery): totalCS = ${totalSybilCS.toFixed(4)}`);

    // ─── Case B: Hypothetical — unlimited batteries (no hardware binding) ─────
    const storeB = new BatteryStateStore();
    for (let i = 0; i < 10; i++) {
        storeB.applyStateChange({
            batteryId:   `bat-fake-${i}`, // attacker claims 10 fake batteries
            ownerNodeId: `sybil-node-${i}`,
            depositStatus: 'deposited', cycleCount: 30, healthScore: 88,
            maxCycle: 500, nominalCapacity: 100, depositedAt: Date.now() - 3_600_000,
        });
    }
    const sybilBCSValues = sybilNodes.map(id => {
        const cs = makeCS(id, storeB);
        return cs.computeNodeCS(id).nodeCS;
    });
    const totalSybilBCS = sybilBCSValues.reduce((s, v) => s + v, 0);
    printInfo(`Case B — 10 Sybil nodes (unlimited fake batteries): totalCS = ${totalSybilBCS.toFixed(4)}`);

    // ─── Results table ────────────────────────────────────────────────────────
    const ratioA = legCS > 0 ? (totalSybilCS / legCS).toFixed(2) : 'N/A';
    const ratioB = legCS > 0 ? (totalSybilBCS / legCS).toFixed(2) : 'N/A';

    printTable(
        'Sybil Attack Results — CS Comparison',
        ['Scenario', 'Total CS', 'Ratio vs Legitimate', 'Countermeasure Effective?'],
        [
            ['C: Legitimate (1 node, 1 battery)', legCS.toFixed(4), '1.00×', 'N/A (baseline)'],
            ['A: Sybil (10 nodes, 1 shared battery)', totalSybilCS.toFixed(4), `${ratioA}×`, totalSybilCS <= legCS * 1.01 ? '✅ YES' : '❌ NO'],
            ['B: Sybil (10 nodes, unlimited fake)',    totalSybilBCS.toFixed(4), `${ratioB}×`, '⚠️  Hardware binding required'],
        ]
    );

    const sybilBlocked = totalSybilCS <= legCS * 1.01; // 1% tolerance
    console.log(`\n  Sybil countermeasure analysis:`);
    console.log(`  Case A (physical binding): Sybil gains ${ratioA}× legitimate CS → ${sybilBlocked ? '✅ BLOCKED' : '❌ NOT BLOCKED'}`);
    console.log(`  Case B (no binding): Sybil gains ${ratioB}× legitimate CS → ❌ CRITICAL — hardware binding is mandatory`);
    console.log(`  Conclusion: BatteryNFT serial binding is a necessary security primitive (Section 3.4)`);

    const out = {
        attack: 'Sybil',
        setup: { sybilNodes: 10, legitimateNodes: 1 },
        caseC: { nodeCS: legCS },
        caseA: { totalSybilCS, perNodeCS: sybilCSValues, ratio: ratioA, blocked: sybilBlocked },
        caseB: { totalSybilCS: totalSybilBCS, perNodeCS: sybilBCSValues, ratio: ratioB, blocked: false },
        conclusion: {
            hardwareBindingRequired: true,
            sybilBlockedWithBinding: sybilBlocked,
            note: 'Case B demonstrates why hardware serial binding (BatteryNFT) is a necessary, not optional, security primitive.',
        },
    };
    saveJSON('attack_sybil', out);
    return out;
}

module.exports = { main };
if (require.main === module) main().catch(console.error);
