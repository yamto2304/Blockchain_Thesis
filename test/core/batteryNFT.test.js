'use strict';

/**
 * Unit Tests – batteryNFT.js (v2.3.1 — sau khi validation logic đã move sang BatteryNFTContract)
 *
 * Scope của file này:
 *   T1: TX_TYPE enum có đủ 6 values
 *   T2: createBatteryNFT tạo đúng data structure với đủ fields
 *   T3: createBatteryNFT throw khi thiếu required fields
 *   T4: Không còn applyMeasurement export (đã move vào BatteryNFTContract)
 *   T5: Không còn validation logic trong module (business rules ở contract layer)
 *
 * Các tests liên quan đến cycleCount invariant tại blockchain-level (T6-T9 cũ)
 * đã được di chuyển vào test/contract/batteryContract.test.js (MEASURE tests).
 */

const batteryNFT = require('../../src/execution/batteryNFT');
const { TX_TYPE, createBatteryNFT } = batteryNFT;

// ════════════════════════════════════════════════════════════════════
// T1 – TX_TYPE enum
// ════════════════════════════════════════════════════════════════════

describe('TX_TYPE enum', () => {
    test('T1: TX_TYPE có đủ 6 values', () => {
        const expected = [
            'BATTERY_MINT',
            'BATTERY_DEPOSIT',
            'BATTERY_RENT',
            'BATTERY_RETURN',
            'BATTERY_MEASURE',
            'BATTERY_SLASH',
        ];
        for (const type of expected) {
            expect(TX_TYPE[type]).toBe(type);
        }
        expect(Object.keys(TX_TYPE)).toHaveLength(6);
    });
});

// ════════════════════════════════════════════════════════════════════
// T2-T3 – createBatteryNFT factory
// ════════════════════════════════════════════════════════════════════

describe('createBatteryNFT factory', () => {
    test('T2: createBatteryNFT với input hợp lệ → object có đủ immutable và mutable fields', () => {
        const b = createBatteryNFT({
            batteryId:          'BAT-001',
            ownerNodeId:        'vehicle-1',
            nominalCapacity:    60,
            maxCycle:           500,
            manufacturer:       'CATL',
            initialCycleCount:  50,
            initialHealthScore: 95,
            stationNodeId:      'station-1',
        });

        // Immutable fields
        expect(b.batteryId).toBe('BAT-001');
        expect(b.ownerNodeId).toBe('vehicle-1');
        expect(b.nominalCapacity).toBe(60);
        expect(b.maxCycle).toBe(500);
        expect(b.manufacturer).toBe('CATL');
        expect(b.createdAt).toBeDefined();

        // Mutable fields
        expect(b.cycleCount).toBe(50);
        expect(b.healthScore).toBe(95);
        expect(b.lastStation).toBe('station-1');
        expect(b.lastMeasuredAt).toBeDefined();

        // Status fields
        expect(b.depositStatus).toBe('active');
        expect(b.currentStation).toBeNull();
        expect(b.depositedAt).toBeNull();
    });

    test('T3: createBatteryNFT thiếu batteryId → throw Error', () => {
        expect(() => createBatteryNFT({
            ownerNodeId: 'v1', nominalCapacity: 60, maxCycle: 500, manufacturer: 'CATL',
        })).toThrow();
    });

    test('T3b: createBatteryNFT thiếu ownerNodeId → throw Error', () => {
        expect(() => createBatteryNFT({
            batteryId: 'BAT-001', nominalCapacity: 60, maxCycle: 500, manufacturer: 'CATL',
        })).toThrow();
    });
});

// ════════════════════════════════════════════════════════════════════
// T4 – Không còn applyMeasurement export
// ════════════════════════════════════════════════════════════════════

describe('batteryNFT module interface', () => {
    test('T4: applyMeasurement không còn được export (đã move vào BatteryNFTContract)', () => {
        expect(batteryNFT.applyMeasurement).toBeUndefined();
    });

    test('T5: Module chỉ export TX_TYPE và createBatteryNFT', () => {
        const exports = Object.keys(batteryNFT);
        expect(exports).toContain('TX_TYPE');
        expect(exports).toContain('createBatteryNFT');
        // Không có validation functions
        expect(exports).not.toContain('applyMeasurement');
        expect(exports).not.toContain('validateMeasurement');
    });
});
