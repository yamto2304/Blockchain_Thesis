'use strict';

/**
 * Tests cho ContractRegistry và SmartContractEngine.
 *
 * Sử dụng mock contract để isolate engine logic khỏi BatteryNFTContract.
 */

const ContractRegistry = require('../../src/execution/contractRegistry');
const { SmartContractEngine, ContractError } = require('../../src/execution/smartContractEngine');

// ─── Mock stateStore ────────────────────────────────────────────────
const mockStateStore = {
    getBattery: jest.fn().mockReturnValue(null),
};

// ─── Mock contract ──────────────────────────────────────────────────
const mockContract = {
    execute: jest.fn(),
};

beforeEach(() => {
    jest.clearAllMocks();
    mockStateStore.getBattery.mockReturnValue(null);
});

// ════════════════════════════════════════════════════════════════════
// ContractRegistry tests
// ════════════════════════════════════════════════════════════════════

describe('ContractRegistry', () => {
    test('1. register rồi get đúng txType → trả về đúng contract instance', () => {
        const registry = new ContractRegistry();
        registry.register('BATTERY_MINT', mockContract);
        expect(registry.get('BATTERY_MINT')).toBe(mockContract);
    });

    test('2. get txType không tồn tại → trả về null', () => {
        const registry = new ContractRegistry();
        expect(registry.get('UNKNOWN_TYPE')).toBeNull();
    });

    test('3. has() trả về true sau khi register', () => {
        const registry = new ContractRegistry();
        registry.register('BATTERY_MINT', mockContract);
        expect(registry.has('BATTERY_MINT')).toBe(true);
    });

    test('4. has() trả về false cho txType chưa register', () => {
        const registry = new ContractRegistry();
        expect(registry.has('BATTERY_MINT')).toBe(false);
    });

    test('5. register contractInstance không có execute() → throw Error', () => {
        const registry = new ContractRegistry();
        expect(() => registry.register('BATTERY_MINT', {})).toThrow();
    });
});

// ════════════════════════════════════════════════════════════════════
// SmartContractEngine tests
// ════════════════════════════════════════════════════════════════════

describe('SmartContractEngine', () => {
    let registry;
    let engine;

    beforeEach(() => {
        registry = new ContractRegistry();
        engine = new SmartContractEngine(registry, mockStateStore);
    });

    test('3. pass-through TX không có trong registry → { success: true }, không gọi contract', async () => {
        const tx = { txType: 'NORMAL_TRANSFER', hash: 'abc' };
        const result = await engine.execute(tx);
        expect(result).toEqual({ success: true });
        expect(mockContract.execute).not.toHaveBeenCalled();
    });

    test('4. valid contract TX → { success: true, stateChange }', async () => {
        const stateChange = { batteryId: 'bat-1', cycleCount: 10 };
        mockContract.execute.mockReturnValue({ valid: true, stateChange, events: [] });
        registry.register('BATTERY_MINT', mockContract);

        const tx = { txType: 'BATTERY_MINT', batteryData: { batteryId: 'bat-1' } };
        const result = await engine.execute(tx);

        expect(result.success).toBe(true);
        expect(result.stateChange).toBe(stateChange);
    });

    test('5. invalid contract TX → throw ContractError với đúng reason', async () => {
        mockContract.execute.mockReturnValue({ valid: false, reason: 'BATTERY_ALREADY_EXISTS' });
        registry.register('BATTERY_MINT', mockContract);

        const tx = { txType: 'BATTERY_MINT', batteryData: { batteryId: 'bat-1' } };
        await expect(engine.execute(tx)).rejects.toThrow(ContractError);
        await expect(engine.execute(tx)).rejects.toMatchObject({ reason: 'BATTERY_ALREADY_EXISTS' });
    });

    test('6. contract throw runtime error → wrap thành ContractError, không crash', async () => {
        mockContract.execute.mockImplementation(() => { throw new Error('unexpected null ref'); });
        registry.register('BATTERY_MINT', mockContract);

        const tx = { txType: 'BATTERY_MINT', batteryData: { batteryId: 'bat-1' } };
        await expect(engine.execute(tx)).rejects.toThrow(ContractError);
    });

    test('7. executeBlock() với 2 battery TX + 1 normal TX → array 2 stateChanges', async () => {
        const sc1 = { batteryId: 'bat-1', cycleCount: 0 };
        const sc2 = { batteryId: 'bat-2', cycleCount: 0 };
        mockContract.execute
            .mockReturnValueOnce({ valid: true, stateChange: sc1, events: [] })
            .mockReturnValueOnce({ valid: true, stateChange: sc2, events: [] });
        registry.register('BATTERY_MINT', mockContract);

        const block = {
            transactions: [
                { txType: 'BATTERY_MINT', batteryData: { batteryId: 'bat-1' }, hash: 'h1' },
                { txType: 'NORMAL_TRANSFER', amount: 10, hash: 'h2' },  // no contract
                { txType: 'BATTERY_MINT', batteryData: { batteryId: 'bat-2' }, hash: 'h3' },
            ]
        };

        const results = await engine.executeBlock(block);
        expect(results).toHaveLength(2);
        expect(results[0].stateChange).toBe(sc1);
        expect(results[1].stateChange).toBe(sc2);
    });
});
