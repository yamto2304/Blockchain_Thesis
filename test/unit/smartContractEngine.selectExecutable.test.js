'use strict';
/**
 * v3.1 (O-28) — L3: giao dịch "đầu độc" không còn làm cả khối bị loại.
 *   - tái hiện: một giao dịch hợp đồng không thực thi được làm executeBlock (processProposal) ném lỗi cho CẢ khối
 *   - selectExecutable: chạy thử tuần tự như executeBlock, bỏ giao dịch lỗi / xung đột trong cùng khối;
 *     danh sách được chọn chạy lại bằng executeBlock không ném lỗi
 *   - checkTransaction: kiểm một giao dịch độc lập với trạng thái đã commit (CheckTx / recheck)
 * Mọi thao tác là dry-run: store thật không bị ghi.
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const ContractRegistry = require('../../src/execution/contractRegistry');
const { SmartContractEngine, ContractError } = require('../../src/execution/smartContractEngine');
const BatteryStateStore = require('../../src/execution/batteryStateStore');
const BatteryNFTContract = require('../../src/execution/contracts/batteryNFTContract');
const schemas = require('../../src/execution/contracts/batterySchema');

function makeEngine() {
    const registry = new ContractRegistry();
    const contract = new BatteryNFTContract(schemas);
    ['BATTERY_MINT', 'BATTERY_DEPOSIT'].forEach(t => registry.register(t, contract));
    const store = new BatteryStateStore();
    return { engine: new SmartContractEngine(registry, store), store };
}
const mint = (hash, batteryId, ts = 10) => ({ hash, txType: 'BATTERY_MINT', timestamp: ts, batteryData: { batteryId, ownerNodeId: 'v1', nominalCapacity: 50, maxCycle: 500, manufacturer: 'X' } });
const deposit = (hash, batteryId, ts = 11) => ({ hash, txType: 'BATTERY_DEPOSIT', timestamp: ts, batteryData: { batteryId, stationNodeId: 's1', slotId: 'slot-0' } });
const transfer = (hash) => ({ hash, from: 'a', to: 'b', amount: 1, timestamp: 12 });

test('O-28 (tái hiện): một giao dịch không thực thi được làm executeBlock ném lỗi cho CẢ khối', async () => {
    const { engine } = makeEngine();
    const block = { transactions: [deposit('poison', 'NO_SUCH_BATTERY'), mint('m1', 'B1')] };
    await assert.rejects(engine.executeBlock(block), (err) => err instanceof ContractError && /BATTERY_NOT_FOUND/.test(err.message));
});

test('selectExecutable bỏ giao dịch lỗi, giữ phần còn lại; executeBlock trên danh sách được chọn không ném lỗi', async () => {
    const { engine, store } = makeEngine();
    const txs = [deposit('poison', 'NO_SUCH_BATTERY'), mint('m1', 'B1'), transfer('t1'), deposit('d1', 'B1')];
    const { accepted, rejected } = await engine.selectExecutable(txs);
    assert.deepEqual(accepted.map(t => t.hash), ['m1', 't1', 'd1'], 'd1 thấy được pin do m1 tạo trong cùng khối');
    assert.deepEqual(rejected.map(r => r.tx.hash), ['poison']);
    assert.match(rejected[0].reason, /BATTERY_NOT_FOUND/);
    const results = await engine.executeBlock({ transactions: accepted });
    assert.equal(results.length, 2);
    assert.equal(store.size, 0, 'dry-run không ghi vào store thật');
});

test('selectExecutable: hai giao dịch xung đột trong cùng khối → giữ cái đứng trước; mỗi cái riêng lẻ vẫn hợp lệ với trạng thái đã commit', async () => {
    const { engine } = makeEngine();
    const a = mint('a', 'B2', 10);
    const b = mint('b', 'B2', 11);
    const { accepted, rejected } = await engine.selectExecutable([a, b]);
    assert.deepEqual(accepted.map(t => t.hash), ['a']);
    assert.match(rejected[0].reason, /BATTERY_ALREADY_EXISTS/);
    // b không bị loại khỏi mempool lúc này (checkTransaction độc lập vẫn ok) — chỉ bị loại sau khi a được commit
    assert.deepEqual(await engine.checkTransaction(b), { ok: true });
});

test('selectExecutable dừng khi đủ `limit` giao dịch được chọn', async () => {
    const { engine } = makeEngine();
    const txs = [deposit('poison', 'X'), mint('m1', 'C1'), mint('m2', 'C2'), mint('m3', 'C3')];
    const { accepted } = await engine.selectExecutable(txs, 2);
    assert.deepEqual(accepted.map(t => t.hash), ['m1', 'm2']);
});

test('checkTransaction: kiểm độc lập với trạng thái đã commit; giao dịch không có contract luôn hợp lệ', async () => {
    const { engine, store } = makeEngine();
    const bad = await engine.checkTransaction(deposit('d', 'NOPE'));
    assert.equal(bad.ok, false);
    assert.match(bad.reason, /BATTERY_NOT_FOUND/);
    assert.deepEqual(await engine.checkTransaction(mint('m', 'D1')), { ok: true });
    assert.deepEqual(await engine.checkTransaction(transfer('t')), { ok: true });
    assert.equal(store.size, 0);
});
