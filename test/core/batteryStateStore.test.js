'use strict';

/**
 * Unit Tests – BatteryStateStore
 *
 * Test incremental index (Fix D): applyBlock, idempotent guard,
 * getBattery, getBatteriesByOwner, getSnapshotAtHeight, rebuild.
 *
 * 7 test cases.
 */

const BatteryStateStore = require('../../src/core/batteryStateStore');

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeMintTx(batteryId, ownerNodeId, cycleCount = 0, healthScore = 100) {
    return {
        txType: 'BATTERY_MINT',
        batteryData: {
            batteryId,
            ownerNodeId,
            nominalCapacity: 75,
            maxCycle:        500,
            manufacturer:    'CATL',
            initialCycleCount:  cycleCount,
            initialHealthScore: healthScore,
            stationNodeId:   'station-1',
            createdAt:       Date.now(),
        },
        timestamp: Date.now(),
        from: 'station-1',
    };
}

function makeMeasureTx(batteryId, cycleCount, healthScore = 90) {
    return {
        txType: 'BATTERY_MEASURE',
        batteryData: { batteryId, cycleCount, healthScore, measuredAt: Date.now() },
        timestamp: Date.now(),
        from: 'station-1',
    };
}

function makeBlock(index, txs = []) {
    return { index, transactions: txs, hash: `hash-${index}` };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('BatteryStateStore', () => {
    let store;

    beforeEach(() => {
        store = new BatteryStateStore();
    });

    // ── T1 ──────────────────────────────────────────────────────────────────
    test('T1: applyBlock với BATTERY_MINT TX → batteries Map có entry', () => {
        const block = makeBlock(1, [makeMintTx('BAT-001', 'node-vehicle-1')]);
        store.applyBlock(block);

        expect(store.batteries.has('BAT-001')).toBe(true);
        const b = store.getBattery('BAT-001');
        expect(b.ownerNodeId).toBe('node-vehicle-1');
        expect(b.cycleCount).toBe(0);
        expect(b.healthScore).toBe(100);
        expect(b.depositStatus).toBe('active');
    });

    // ── T2 ──────────────────────────────────────────────────────────────────
    test('T2: applyBlock với BATTERY_MEASURE TX → cycleCount update', () => {
        store.applyBlock(makeBlock(1, [makeMintTx('BAT-001', 'node-vehicle-1')]));
        store.applyBlock(makeBlock(2, [makeMeasureTx('BAT-001', 150, 88)]));

        const b = store.getBattery('BAT-001');
        expect(b.cycleCount).toBe(150);
        expect(b.healthScore).toBe(88);
    });

    // ── T3 ──────────────────────────────────────────────────────────────────
    test('T3: applyBlock cùng index 2 lần → idempotent (chỉ apply 1 lần)', () => {
        const block = makeBlock(1, [makeMintTx('BAT-001', 'node-1')]);
        store.applyBlock(block);
        store.applyBlock(block); // same block again

        // Chỉ 1 battery trong store
        expect(store.batteries.size).toBe(1);
        expect(store.lastAppliedHeight).toBe(1);
    });

    // ── T4 ──────────────────────────────────────────────────────────────────
    test('T4: getBattery sau MINT → trả về đúng object', () => {
        store.applyBlock(makeBlock(1, [makeMintTx('BAT-XYZ', 'node-2', 50, 90)]));
        const b = store.getBattery('BAT-XYZ');

        expect(b).not.toBeNull();
        expect(b.batteryId).toBe('BAT-XYZ');
        expect(b.cycleCount).toBe(50);
        expect(b.healthScore).toBe(90);
        expect(b.maxCycle).toBe(500);
    });

    // ── T5 ──────────────────────────────────────────────────────────────────
    test('T5: getBatteriesByOwner → đúng danh sách', () => {
        store.applyBlock(makeBlock(1, [
            makeMintTx('BAT-A', 'node-vehicle-1'),
            makeMintTx('BAT-B', 'node-vehicle-1'),
            makeMintTx('BAT-C', 'node-vehicle-2'),
        ]));

        const v1Batteries = store.getBatteriesByOwner('node-vehicle-1');
        expect(v1Batteries).toHaveLength(2);
        const ids = v1Batteries.map(b => b.batteryId).sort();
        expect(ids).toEqual(['BAT-A', 'BAT-B']);

        const v2Batteries = store.getBatteriesByOwner('node-vehicle-2');
        expect(v2Batteries).toHaveLength(1);
        expect(v2Batteries[0].batteryId).toBe('BAT-C');
    });

    // ── T6 ──────────────────────────────────────────────────────────────────
    test('T6: getSnapshotAtHeight(1) → chỉ reflect blocks 0-1, không có block 2', () => {
        const blocks = [
            makeBlock(0, []),
            makeBlock(1, [makeMintTx('BAT-EARLY', 'node-1')]),
            makeBlock(2, [makeMintTx('BAT-LATE',  'node-2')]),
        ];

        // Fake blockchain object
        const fakeBlockchain = { blocks };

        const snap = store.getSnapshotAtHeight(1, fakeBlockchain);
        expect(snap.getBattery('BAT-EARLY')).not.toBeNull();
        expect(snap.getBattery('BAT-LATE')).toBeNull();   // block 2 chưa được include
    });

    // ── T7 ──────────────────────────────────────────────────────────────────
    test('T7: Simulate restart – rebuild từ blocks → state giống build từ đầu', () => {
        // Build original
        const txs = [
            makeMintTx('BAT-1', 'node-v1'),
            makeMintTx('BAT-2', 'node-v2'),
        ];
        const blocks = [
            makeBlock(0, []),
            makeBlock(1, txs),
            makeBlock(2, [makeMeasureTx('BAT-1', 80, 85)]),
        ];

        blocks.forEach(b => store.applyBlock(b));

        // Rebuild (simulate restart)
        const restored = new BatteryStateStore();
        blocks.forEach(b => restored.applyBlock(b));

        expect(restored.getBattery('BAT-1').cycleCount).toBe(80);
        expect(restored.getBattery('BAT-2').cycleCount).toBe(0);
        expect(restored.batteries.size).toBe(2);
        expect(restored.lastAppliedHeight).toBe(2);
    });
});
