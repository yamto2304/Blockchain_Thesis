'use strict';

/**
 * Unit Tests – BatteryNFT + blockchain.js invariant checks
 *
 * 9 test cases:
 *   T1-T5: createBatteryNFT + applyMeasurement các trường hợp
 *   T6-T7: validateSingleBlock BATTERY_MEASURE invariant (Fix D)
 *   T8-T9: validatePeerBlocksPBFT BATTERY_MEASURE invariant (Fix C)
 */

const { createBatteryNFT, applyMeasurement, TX_TYPE } = require('../../src/core/batteryNFT');
const { Blockchain } = require('../../src/core');
const { GENESIS_PREVIOUS_HASH } = require('../../src/config/global');
const { computeBlockHash } = require('../../src/utils/blockHash');

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeValidBattery() {
    return createBatteryNFT({
        batteryId:       'BAT-TEST-001',
        ownerNodeId:     'node-vehicle-1',
        nominalCapacity: 75,
        maxCycle:        500,
        manufacturer:    'CATL',
        initialCycleCount:  50,
        initialHealthScore: 95,
        stationNodeId:   'station-1',
    });
}

function makeGenesis() {
    return {
        index: 0,
        previousHash: GENESIS_PREVIOUS_HASH,
        hash: 'a'.repeat(64),
        transactions: [],
        merkleRoot: '',
        timestamp: 1000000,
        commitProofs: [],
    };
}

function makeValidPBFTBlock(index, prevHash, txs = [], proofCount = 3) {
    const block = {
        index,
        previousHash: prevHash,
        merkleRoot: '',
        timestamp: 1000000 + index * 1000,
        transactions: txs,
        view: 0,
        sequence: index,
        commitProofs: Array.from({ length: proofCount }, (_, i) => `node-${i}-sig`),
    };
    block.hash = computeBlockHash(block);
    return block;
}

function makeBatteryMeasureTx(batteryId, cycleCount) {
    return {
        txType: TX_TYPE.BATTERY_MEASURE,
        batteryData: { batteryId, cycleCount, healthScore: 88 },
        from: 'station-1',
        timestamp: Date.now(),
    };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('BatteryNFT – createBatteryNFT', () => {
    // ── T1 ──────────────────────────────────────────────────────────────────
    test('T1: createBatteryNFT với input hợp lệ → object có đủ fields, cycleCount=initial', () => {
        const b = makeValidBattery();
        expect(b.batteryId).toBe('BAT-TEST-001');
        expect(b.ownerNodeId).toBe('node-vehicle-1');
        expect(b.cycleCount).toBe(50);
        expect(b.healthScore).toBe(95);
        expect(b.maxCycle).toBe(500);
        expect(b.depositStatus).toBe('active');
        expect(b.currentStation).toBeNull();
    });
});

describe('BatteryNFT – applyMeasurement invariant', () => {
    // ── T2 ──────────────────────────────────────────────────────────────────
    test('T2: applyMeasurement – cycleCount tăng → OK, return updated battery', () => {
        const b = makeValidBattery(); // cycleCount = 50
        const updated = applyMeasurement(b, { cycleCount: 100, healthScore: 90 }, 'station-1');
        expect(updated).not.toBeNull();
        expect(updated.cycleCount).toBe(100);
        expect(updated.healthScore).toBe(90);
    });

    // ── T3 ──────────────────────────────────────────────────────────────────
    test('T3: applyMeasurement – cycleCount không đổi → OK (không sạc thêm)', () => {
        const b = makeValidBattery(); // cycleCount = 50
        const updated = applyMeasurement(b, { cycleCount: 50, healthScore: 94 }, 'station-1');
        expect(updated).not.toBeNull();
        expect(updated.cycleCount).toBe(50);
    });

    // ── T4 ──────────────────────────────────────────────────────────────────
    test('T4: applyMeasurement – cycleCount GIẢM → null (invariant violation)', () => {
        const b = makeValidBattery(); // cycleCount = 50
        const updated = applyMeasurement(b, { cycleCount: 30, healthScore: 90 }, 'station-1');
        expect(updated).toBeNull();
    });

    // ── T5 ──────────────────────────────────────────────────────────────────
    test('T5: applyMeasurement – healthScore out of range → null', () => {
        const b = makeValidBattery();
        expect(applyMeasurement(b, { cycleCount: 60, healthScore: 150 }, 'station-1')).toBeNull();
        expect(applyMeasurement(b, { cycleCount: 60, healthScore: -1  }, 'station-1')).toBeNull();
    });
});

describe('BatteryNFT – validateSingleBlock invariant check (Fix D)', () => {
    let blockchain;

    beforeEach(() => {
        blockchain = new Blockchain();
        blockchain.blocks = [];
    });

    // ── T6 ──────────────────────────────────────────────────────────────────
    test('T6: validateSingleBlock – block có MEASURE TX hợp lệ (cycleCount tăng) → true', () => {
        // Trực tiếp set batteryStateStore (bypass addBlock để tránh PoW generateHash)
        blockchain.batteryStateStore.applyBlock({
            index: 0,
            transactions: [{
                txType: TX_TYPE.BATTERY_MINT,
                batteryData: {
                    batteryId: 'BAT-ABC', ownerNodeId: 'node-1',
                    initialCycleCount: 50, initialHealthScore: 90,
                    nominalCapacity: 75, maxCycle: 500, manufacturer: 'CATL',
                },
                timestamp: Date.now(), from: 'station-1',
            }],
        });

        // Set blocks array manually để validateSingleBlock pass chain check
        blockchain.blocks = [{
            index: 0, hash: GENESIS_PREVIOUS_HASH,
            previousHash: GENESIS_PREVIOUS_HASH, transactions: [], timestamp: 1,
        }];

        // Block cần validate: MEASURE TX hợp lệ (100 > 50)
        const measureBlock = {
            index: 1, hash: 'h'.repeat(64), previousHash: GENESIS_PREVIOUS_HASH,
            transactions: [makeBatteryMeasureTx('BAT-ABC', 100)],
            commitProofs: ['p1', 'p2', 'p3'], timestamp: 2,
        };

        const result = blockchain.validateSingleBlock(measureBlock, 'pbft', 4);
        expect(result).toBe(true);
    });

    // ── T7 ──────────────────────────────────────────────────────────────────
    test('T7: validateSingleBlock – block có MEASURE TX vi phạm invariant (cycleCount giảm) → false', () => {
        // Setup: MINT battery với cycleCount = 150
        blockchain.batteryStateStore.applyBlock({
            index: 0,
            transactions: [{
                txType: TX_TYPE.BATTERY_MINT,
                batteryData: {
                    batteryId: 'BAT-XYZ', ownerNodeId: 'node-1',
                    initialCycleCount: 150, initialHealthScore: 80,
                    nominalCapacity: 75, maxCycle: 500, manufacturer: 'CATL',
                },
                timestamp: Date.now(), from: 'station-1',
            }],
        });

        blockchain.blocks = [{
            index: 0, hash: GENESIS_PREVIOUS_HASH,
            previousHash: GENESIS_PREVIOUS_HASH, transactions: [], timestamp: 1,
        }];

        // Block với MEASURE TX vi phạm (100 < 150)
        const measureBlock = {
            index: 1, hash: 'h'.repeat(64), previousHash: GENESIS_PREVIOUS_HASH,
            transactions: [makeBatteryMeasureTx('BAT-XYZ', 100)],
            commitProofs: ['p1', 'p2', 'p3'], timestamp: 2,
        };

        const result = blockchain.validateSingleBlock(measureBlock, 'pbft', 4);
        expect(result).toBe(false);
    });
});


describe('BatteryNFT – validatePeerBlocksPBFT invariant check (Fix C)', () => {
    let blockchain;

    beforeEach(() => {
        blockchain = new Blockchain();
        blockchain.blocks = [];
    });

    // ── T8 ──────────────────────────────────────────────────────────────────
    test('T8: validatePeerBlocksPBFT – MEASURE TX với cycleCount giảm → false (Fix C)', () => {
        const genesis = makeGenesis();

        // Block 1: cycleCount = 100
        const block1 = makeValidPBFTBlock(1, genesis.hash, [
            makeBatteryMeasureTx('BAT-FRAUD', 100)
        ], 3);

        // Block 2: cycleCount = 50 (giảm → fraud!)
        const block2 = makeValidPBFTBlock(2, block1.hash, [
            makeBatteryMeasureTx('BAT-FRAUD', 50)
        ], 3);

        const result = blockchain.validatePeerBlocksPBFT([genesis, block1, block2], 4);
        expect(result).toBe(false);
    });

    // ── T9 ──────────────────────────────────────────────────────────────────
    test('T9: validatePeerBlocksPBFT – MEASURE TX với cycleCount tăng → true (Fix C)', () => {
        const genesis = makeGenesis();

        const block1 = makeValidPBFTBlock(1, genesis.hash, [
            makeBatteryMeasureTx('BAT-OK', 100)
        ], 3);

        const block2 = makeValidPBFTBlock(2, block1.hash, [
            makeBatteryMeasureTx('BAT-OK', 150)
        ], 3);

        const result = blockchain.validatePeerBlocksPBFT([genesis, block1, block2], 4);
        expect(result).toBe(true);
    });
});
