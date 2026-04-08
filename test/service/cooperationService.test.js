'use strict';

/**
 * Unit Tests – CooperationService
 *
 * 16 test cases:
 *   T1-T5:   computeBatteryCS
 *   T6-T8:   computeNodeCS (on_chain / external_capped / none)
 *   T9-T10:  computeWeightsAtHeight
 *   T11-T12: importExternalCS (cap + on-chain override)
 *   T13-T16: exportCSCertificate / verifyCSCertificate
 */

const CooperationService = require('../../src/service/cooperationService');
const BatteryStateStore  = require('../../src/execution/batteryStateStore');

// ─── Mock CryptoService ─────────────────────────────────────────────────────
const mockCrypto = {
    signMessage:   jest.fn(() => 'mock-sig'),
    verifyMessage: jest.fn(() => true),
};

// ─── Factory helpers ────────────────────────────────────────────────────────

function makeStore() {
    return new BatteryStateStore();
}

/**
 * Fake blockchain với batteryStateStore pre-populated.
 */
function makeBlockchain(store) {
    return { batteryStateStore: store, blocks: [] };
}

function makeCS(storeOverride) {
    const store = storeOverride || makeStore();
    return new CooperationService({
        nodeId:        'node-test',
        cryptoService: mockCrypto,
        blockchain:    makeBlockchain(store),
    });
}

function makeMintBlock(index, batteryId, nodeId, cycleCount = 0, healthScore = 100) {
    return {
        index,
        transactions: [{
            txType: 'BATTERY_MINT',
            batteryData: {
                batteryId, ownerNodeId: nodeId,
                initialCycleCount: cycleCount, initialHealthScore: healthScore,
                nominalCapacity: 75, maxCycle: 500, manufacturer: 'CATL',
            },
            timestamp: Date.now(), from: 'station-1',
        }],
    };
}

function makeDepositBlock(index, batteryId) {
    return {
        index,
        transactions: [{
            txType: 'BATTERY_DEPOSIT',
            batteryData: { batteryId, stationNodeId: 'station-1' },
            timestamp: Date.now(), from: 'node-v1', to: 'station-1',
        }],
    };
}

// ═══════════════════════════════════════════════════════════════════════════
describe('CooperationService – computeBatteryCS', () => {
    let cs;
    beforeEach(() => { cs = makeCS(); });

    // ── T1 ──────────────────────────────────────────────────────────────────
    test('T1: Pin mới (cycle=0, health=100, max=500) → 1.0', () => {
        expect(cs.computeBatteryCS({ cycleCount: 0, maxCycle: 500, healthScore: 100 })).toBe(1.0);
    });

    // ── T2 ──────────────────────────────────────────────────────────────────
    test('T2: Pin 50% chu kỳ, SoH 80% → 0.4', () => {
        expect(cs.computeBatteryCS({ cycleCount: 250, maxCycle: 500, healthScore: 80 })).toBeCloseTo(0.4);
    });

    // ── T3 ──────────────────────────────────────────────────────────────────
    test('T3: Pin hết vòng đời (cycle=maxCycle) → 0.0', () => {
        expect(cs.computeBatteryCS({ cycleCount: 500, maxCycle: 500, healthScore: 20 })).toBe(0.0);
    });

    // ── T4 ──────────────────────────────────────────────────────────────────
    test('T4: cycleCount > maxCycle → 0.0', () => {
        expect(cs.computeBatteryCS({ cycleCount: 600, maxCycle: 500, healthScore: 90 })).toBe(0.0);
    });

    // ── T5 ──────────────────────────────────────────────────────────────────
    test('T5: healthScore out of range → throw Error', () => {
        expect(() => cs.computeBatteryCS({ cycleCount: 10, maxCycle: 500, healthScore: 150 }))
            .toThrow('healthScore must be in [0, 100]');
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('CooperationService – computeNodeCS', () => {
    // ── T6 ──────────────────────────────────────────────────────────────────
    test('T6: Có on-chain data → source = on_chain', () => {
        const store = makeStore();
        store.applyBlock(makeMintBlock(1, 'BAT-1', 'node-v1', 0, 100));
        store.applyBlock(makeDepositBlock(2, 'BAT-1')); // status = deposited
        const cs = makeCS(store);
        const blockchain = cs.blockchain;
        blockchain.blocks = []; // not needed since we bypass scan

        const result = cs.computeNodeCS('node-v1');
        expect(result.source).toBe('on_chain');
        expect(result.nodeCS).toBeGreaterThan(0);
        expect(result.activeBatteries).toBe(1);
    });

    // ── T7 ──────────────────────────────────────────────────────────────────
    test('T7: Không có on-chain data, có cert còn hạn → source = external_capped', () => {
        const cs = makeCS();
        cs.importExternalCS('node-new', 0.8, 'station-old-zone');
        const result = cs.computeNodeCS('node-new');
        expect(result.source).toBe('external_capped');
        expect(result.nodeCS).toBeLessThanOrEqual(0.3); // capped
    });

    // ── T8 ──────────────────────────────────────────────────────────────────
    test('T8: Không có gì → nodeCS = 0, source = none', () => {
        const cs = makeCS();
        const result = cs.computeNodeCS('node-unknown');
        expect(result.nodeCS).toBe(0);
        expect(result.source).toBe('none');
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('CooperationService – computeWeightsAtHeight', () => {
    // ── T9 ──────────────────────────────────────────────────────────────────
    test('T9: computeWeightsAtHeight – tổng weights = 1.0', () => {
        const store = makeStore();
        // 2 nodes, mỗi node có 1 battery deposited
        const block1 = {
            index: 1,
            transactions: [
                { txType: 'BATTERY_MINT', batteryData: { batteryId: 'B1', ownerNodeId: 'n1',
                    initialCycleCount: 0, initialHealthScore: 100, maxCycle: 500,
                    nominalCapacity: 75, manufacturer: 'X' }, timestamp: 1, from: 's1' },
                { txType: 'BATTERY_MINT', batteryData: { batteryId: 'B2', ownerNodeId: 'n2',
                    initialCycleCount: 100, initialHealthScore: 80, maxCycle: 500,
                    nominalCapacity: 75, manufacturer: 'X' }, timestamp: 1, from: 's1' },
            ],
        };
        const block2 = { index: 2, transactions: [
            { txType: 'BATTERY_DEPOSIT', batteryData: { batteryId: 'B1', stationNodeId: 's1' }, timestamp: 2, from: 'n1', to: 's1' },
            { txType: 'BATTERY_DEPOSIT', batteryData: { batteryId: 'B2', stationNodeId: 's1' }, timestamp: 2, from: 'n2', to: 's1' },
        ]};
        store.applyBlock(block1);
        store.applyBlock(block2);

        const blockchain = { batteryStateStore: store, blocks: [block1, block2] };
        const cs = new CooperationService({ nodeId: 'n1', cryptoService: mockCrypto, blockchain });

        const weights = cs.computeWeightsAtHeight(2);
        const total = Object.values(weights).reduce((s, v) => s + v, 0);
        expect(total).toBeCloseTo(1.0);
    });

    // ── T10 ─────────────────────────────────────────────────────────────────
    test('T10: computeWeightsAtHeight – tất cả CS = 0 → equal weights', () => {
        // Store rỗng → không có deposits → CS = 0
        const store = makeStore();
        const blockchain = { batteryStateStore: store, blocks: [] };
        const cs = new CooperationService({ nodeId: 'n1', cryptoService: mockCrypto, blockchain });

        const weights = cs.computeWeightsAtHeight(0);
        // Không có owner nào → empty object (equal weight fallback cho 0 nodes)
        expect(Object.keys(weights).length).toBe(0);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('CooperationService – importExternalCS (Fix B)', () => {
    // ── T11 ─────────────────────────────────────────────────────────────────
    test('T11: importExternalCS với CS cao → bị cap tại 0.3', () => {
        const cs = makeCS();
        cs.importExternalCS('node-x', 0.95, 'old-station');
        const ext = cs.externalCSStore.get('node-x');
        expect(ext.cappedCS).toBeLessThanOrEqual(0.3);
        expect(ext.originalCS).toBe(0.95);
    });

    // ── T12 ─────────────────────────────────────────────────────────────────
    test('T12: importExternalCS khi node đã có on-chain deposited batteries → ignored', () => {
        const store = makeStore();
        store.applyBlock(makeMintBlock(1, 'BAT-1', 'node-v1'));
        store.applyBlock(makeDepositBlock(2, 'BAT-1'));

        const cs = makeCS(store);
        cs.importExternalCS('node-v1', 0.9, 'old-station'); // should be ignored

        expect(cs.externalCSStore.has('node-v1')).toBe(false);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('CooperationService – Certificate', () => {
    // ── T13 ─────────────────────────────────────────────────────────────────
    test('T13: exportCSCertificate → cert có đủ fields, expiresAt > now', () => {
        const cs = makeCS();
        const cert = cs.exportCSCertificate('node-test', 'fake-priv-key');
        expect(cert.nodeId).toBe('node-test');
        expect(cert.nodeCS).toBeDefined();
        expect(cert.timestamp).toBeLessThanOrEqual(Date.now());
        expect(cert.expiresAt).toBeGreaterThan(Date.now());
        expect(cert.signature).toBe('mock-sig');
    });

    // ── T14 ─────────────────────────────────────────────────────────────────
    test('T14: verifyCSCertificate – cert hợp lệ → { valid: true }', () => {
        const cs = makeCS();
        const cert = cs.exportCSCertificate('node-test', 'fake-priv-key');
        mockCrypto.verifyMessage.mockReturnValueOnce(true);
        const result = cs.verifyCSCertificate(cert, 'fake-pub-key');
        expect(result.valid).toBe(true);
    });

    // ── T15 ─────────────────────────────────────────────────────────────────
    test('T15: verifyCSCertificate – cert hết hạn → { valid: false, reason: "expired" }', () => {
        const cs = makeCS();
        const expiredCert = {
            nodeId: 'node-test', nodeCS: 0.5, signature: 'sig',
            timestamp: Date.now() - 600000,
            expiresAt: Date.now() - 1, // đã hết hạn
        };
        const result = cs.verifyCSCertificate(expiredCert, 'pub-key');
        expect(result.valid).toBe(false);
        expect(result.reason).toBe('expired');
    });

    // ── T16 ─────────────────────────────────────────────────────────────────
    test('T16: verifyCSCertificate – signature không hợp lệ → { valid: false }', () => {
        const cs = makeCS();
        const cert = {
            nodeId: 'node-test', nodeCS: 0.5, signature: 'bad-sig',
            timestamp: Date.now(),
            expiresAt: Date.now() + 300000,
        };
        mockCrypto.verifyMessage.mockReturnValueOnce(false);
        const result = cs.verifyCSCertificate(cert, 'pub-key');
        expect(result.valid).toBe(false);
        expect(result.reason).toBe('invalid signature');
        // Restore
        mockCrypto.verifyMessage.mockReturnValue(true);
    });
});
