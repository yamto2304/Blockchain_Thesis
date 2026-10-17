'use strict';
/**
 * L3 — thực thi giao dịch pin:
 *   - MINT rồi DEPOSIT cùng một pin trong CÙNG khối (TX sau thấy state của TX trước, dry-run không ghi store)
 *   - TX pin thiếu timestamp bị từ chối (không fallback Date.now())
 * Chuyển nguyên văn từ pbftService.security.test.js (mục "L3 + chữ ký giao dịch pin") ngày 2026-10-18: đây là
 * test của L3, không phải test của L2 — giữ C5 (test L2 không import L3).
 */
process.env.BENCHMARK = '1'; // tắt logInfo cho output test gọn

const test = require('node:test');
const assert = require('node:assert/strict');

test('L3: MINT rồi DEPOSIT cùng một pin trong CÙNG khối thực thi được (TX sau thấy state của TX trước)', async () => {
    const ContractRegistry = require('../../src/execution/contractRegistry');
    const { SmartContractEngine } = require('../../src/execution/smartContractEngine');
    const BatteryStateStore = require('../../src/execution/batteryStateStore');
    const BatteryNFTContract = require('../../src/execution/contracts/batteryNFTContract');
    const schemas = require('../../src/execution/contracts/batterySchema');

    const registry = new ContractRegistry();
    const contract = new BatteryNFTContract(schemas);
    ['BATTERY_MINT', 'BATTERY_DEPOSIT'].forEach(t => registry.register(t, contract));
    const store = new BatteryStateStore();
    const engine = new SmartContractEngine(registry, store);

    const block = { transactions: [
        { hash: 'm', txType: 'BATTERY_MINT', timestamp: 10, batteryData: { batteryId: 'B1', ownerNodeId: 'v1', nominalCapacity: 50, maxCycle: 500, manufacturer: 'X' } },
        { hash: 'd', txType: 'BATTERY_DEPOSIT', timestamp: 11, batteryData: { batteryId: 'B1', stationNodeId: 's1', slotId: 'slot-0' } },
    ] };
    const results = await engine.executeBlock(block);
    assert.equal(results.length, 2);
    assert.equal(results[1].stateChange.depositStatus, 'deposited');
    assert.equal(store.size, 0, 'dry-run không ghi vào store thật');
});

test('L3: TX pin thiếu timestamp bị từ chối (không fallback Date.now())', () => {
    const BatteryNFTContract = require('../../src/execution/contracts/batteryNFTContract');
    const contract = new BatteryNFTContract(require('../../src/execution/contracts/batterySchema'));
    const r = contract.execute({ txType: 'BATTERY_MINT', batteryData: {} }, null);
    assert.equal(r.valid, false);
    assert.equal(r.reason, 'MISSING_TX_TIMESTAMP');
});
