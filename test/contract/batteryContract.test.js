'use strict';

/**
 * Tests cho BatteryNFTContract — 11 test cases theo spec.
 *
 * Tất cả handlers là pure function: không mutate currentState, luôn return object mới.
 */

const BatteryNFTContract = require('../../src/execution/contracts/batteryNFTContract');
const schemas = require('../../src/execution/contracts/batterySchema');

let contract;

beforeEach(() => {
    contract = new BatteryNFTContract(schemas);
});

// ─── Helpers ─────────────────────────────────────────────────────────

function mintTx(overrides = {}) {
    return {
        txType: 'BATTERY_MINT',
        timestamp: Date.now(),
        batteryData: {
            batteryId:          'bat-001',
            ownerNodeId:        'vehicle-1',
            nominalCapacity:    60,
            maxCycle:           500,
            manufacturer:       'CATL',
            initialCycleCount:  0,
            initialHealthScore: 100,
            ...overrides,
        },
    };
}

function measureTx(batteryData = {}) {
    return {
        txType: 'BATTERY_MEASURE',
        from: 'station-1',
        timestamp: Date.now(),
        batteryData: {
            batteryId:   'bat-001',
            cycleCount:  150,
            healthScore: 95,
            measuredAt:  Date.now(),
            ...batteryData,
        },
    };
}

function existingBattery(overrides = {}) {
    return {
        batteryId:      'bat-001',
        ownerNodeId:    'vehicle-1',
        cycleCount:     100,
        healthScore:    95,
        depositStatus:  'active',
        currentStation: null,
        ...overrides,
    };
}

// ════════════════════════════════════════════════════════════════════
// MINT tests
// ════════════════════════════════════════════════════════════════════

describe('BatteryNFTContract — MINT', () => {
    test('1. MINT hợp lệ: currentState=null → valid=true, stateChange tạo battery mới', () => {
        const result = contract.execute(mintTx(), null);
        expect(result.valid).toBe(true);
        expect(result.stateChange).toBeDefined();
        expect(result.stateChange.batteryId).toBe('bat-001');
        expect(result.stateChange.ownerNodeId).toBe('vehicle-1');
        expect(result.stateChange.depositStatus).toBe('active');
    });

    test('2. MINT thiếu field bắt buộc (nominalCapacity) → valid=false, reason chứa field name', () => {
        const tx = mintTx({ nominalCapacity: undefined });
        delete tx.batteryData.nominalCapacity;
        const result = contract.execute(tx, null);
        expect(result.valid).toBe(false);
        expect(result.reason).toMatch(/nominalCapacity/i);
    });

    test('3. MINT batteryId đã tồn tại (currentState != null) → valid=false, BATTERY_ALREADY_EXISTS', () => {
        const result = contract.execute(mintTx(), existingBattery());
        expect(result.valid).toBe(false);
        expect(result.reason).toBe('BATTERY_ALREADY_EXISTS');
    });
});

// ════════════════════════════════════════════════════════════════════
// MEASURE tests
// ════════════════════════════════════════════════════════════════════

describe('BatteryNFTContract — MEASURE', () => {
    test('4. MEASURE tăng cycleCount (150 > 100) → valid=true, stateChange.cycleCount=150', () => {
        const result = contract.execute(measureTx({ cycleCount: 150 }), existingBattery({ cycleCount: 100 }));
        expect(result.valid).toBe(true);
        expect(result.stateChange.cycleCount).toBe(150);
    });

    test('5. MEASURE giảm cycleCount (80 < 100) ★ → valid=false, MONOTONIC_VIOLATION', () => {
        const result = contract.execute(measureTx({ cycleCount: 80 }), existingBattery({ cycleCount: 100 }));
        expect(result.valid).toBe(false);
        expect(result.reason).toBe('MONOTONIC_VIOLATION');
    });

    test('6. MEASURE bằng cycleCount (100 = 100) → valid=true (bằng nhau được phép)', () => {
        const result = contract.execute(measureTx({ cycleCount: 100 }), existingBattery({ cycleCount: 100 }));
        expect(result.valid).toBe(true);
    });

    test('7. MEASURE battery không tồn tại (currentState=null) → valid=false, BATTERY_NOT_FOUND', () => {
        const result = contract.execute(measureTx({ cycleCount: 150 }), null);
        expect(result.valid).toBe(false);
        expect(result.reason).toBe('BATTERY_NOT_FOUND');
    });
});

// ════════════════════════════════════════════════════════════════════
// SLASH tests
// ════════════════════════════════════════════════════════════════════

describe('BatteryNFTContract — SLASH', () => {
    const slashTx = (batteryData = {}) => ({
        txType: 'BATTERY_SLASH',
        timestamp: Date.now(),
        batteryData: {
            batteryId:      'bat-001',
            reporterNodeId: 'station-1',
            fraudCycle:     80,
            trueCycle:      100,
            ...batteryData,
        },
    });

    test('8. SLASH hợp lệ (fraudCycle=80 < trueCycle=100) → valid=true, stateChange.isSlashed=true', () => {
        const result = contract.execute(slashTx(), existingBattery());
        expect(result.valid).toBe(true);
        expect(result.stateChange.isSlashed).toBe(true);
        expect(result.stateChange.slashedBy).toBe('station-1');
    });

    test('9. SLASH invalid (fraudCycle=100 >= trueCycle=80) → valid=false, INVALID_SLASH', () => {
        const result = contract.execute(slashTx({ fraudCycle: 100, trueCycle: 80 }), existingBattery());
        expect(result.valid).toBe(false);
        expect(result.reason).toBe('INVALID_SLASH');
    });
});

// ════════════════════════════════════════════════════════════════════
// DEPOSIT test
// ════════════════════════════════════════════════════════════════════

describe('BatteryNFTContract — DEPOSIT', () => {
    test('10. DEPOSIT battery chưa mint (currentState=null) → valid=false, BATTERY_NOT_FOUND', () => {
        const tx = {
            txType: 'BATTERY_DEPOSIT',
            timestamp: Date.now(),
            batteryData: { batteryId: 'bat-001', stationNodeId: 'station-1', slotId: 'slot-0' },
        };
        const result = contract.execute(tx, null);
        expect(result.valid).toBe(false);
        expect(result.reason).toBe('BATTERY_NOT_FOUND');
    });
});

// ════════════════════════════════════════════════════════════════════
// Pure function check
// ════════════════════════════════════════════════════════════════════

describe('BatteryNFTContract — Pure function invariant', () => {
    test('11. _handleMeasure không mutate currentState', () => {
        const state = existingBattery({ cycleCount: 100 });
        const frozen = JSON.stringify(state);

        contract.execute(measureTx({ cycleCount: 150 }), state);

        expect(JSON.stringify(state)).toBe(frozen); // state không thay đổi
    });
});
