'use strict';
/**
 * v3.1 (D1, 2026-11-02) — appHash theo canonical JSON (paper-main.tex, AppHash Verification Protocol):
 *   - canonicalJSON: khóa sắp theo đơn vị mã UTF-16, không phụ thuộc thứ tự chèn; giá trị không chuẩn tắc → TypeError
 *   - ExecutionEngine._computeStateRoot: cùng dữ liệu, khác thứ tự chèn → cùng appHash; rebuildState cho cùng appHash
 *   - SmartContractEngine.execute: stateChange không chuẩn tắc bị loại trước khi bỏ phiếu (mempool, dựng khối, processProposal)
 */
process.env.BENCHMARK = '1'; // tắt logInfo cho output test gọn

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { canonicalJSON } = require('../../src/utils/blockHash');
const { ExecutionEngine } = require('../../src/execution/executionEngine');
const { SmartContractEngine } = require('../../src/execution/smartContractEngine');
const ContractRegistry = require('../../src/execution/contractRegistry');
const BatteryStateStore = require('../../src/execution/batteryStateStore');

const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

test('canonicalJSON: cùng nội dung, khác thứ tự chèn khóa (lồng nhiều mức) → cùng chuỗi', () => {
    const a = { b: 1, a: { y: [1, { q: 2, p: 1 }], x: 'v' } };
    const b = { a: { x: 'v', y: [1, { p: 1, q: 2 }] }, b: 1 };
    assert.equal(canonicalJSON(a), canonicalJSON(b));
    assert.equal(canonicalJSON(a), '{"a":{"x":"v","y":[1,{"p":1,"q":2}]},"b":1}');
});

test('canonicalJSON: mảng giữ thứ tự; khóa dạng số sắp theo UTF-16 ("10" trước "9"); bỏ khóa undefined', () => {
    assert.notEqual(canonicalJSON([1, 2]), canonicalJSON([2, 1]));
    assert.equal(canonicalJSON({ 9: 'a', 10: 'b', B: 1, a: 2 }), '{"10":"b","9":"a","B":1,"a":2}');
    assert.equal(canonicalJSON({ a: undefined, b: null }), '{"b":null}');
    assert.equal(canonicalJSON({}), '{}');
});

test('canonicalJSON: giá trị không chuẩn tắc → TypeError kèm đường dẫn khóa', () => {
    const bad = [
        [{ a: NaN }, '$.a'],
        [{ a: Infinity }, '$.a'],
        [{ a: [1, undefined] }, '$.a[1]'],
        [{ a: [1, , 3] }, '$.a[1]'], // eslint-disable-line no-sparse-arrays
        [{ a: 1n }, '$.a'],
        [{ a: () => 1 }, '$.a'],
        [{ a: new Map() }, '$.a'],
        [{ a: new Set() }, '$.a'],
        [{ a: new Date(0) }, '$.a'],
        [{ a: new (class X {})() }, '$.a'],
    ];
    for (const [value, path] of bad) {
        assert.throws(() => canonicalJSON(value), (e) => e instanceof TypeError && e.message.includes(path));
    }
});

function makeEngine() {
    const stateStore = new BatteryStateStore();
    const contractEngine = new SmartContractEngine(new ContractRegistry(), stateStore);
    return new ExecutionEngine({ contractEngine, stateStore });
}

const B1 = { batteryId: 'B1', ownerNodeId: 'v1', cycleCount: 3, healthScore: 97, depositStatus: 'active' };
const B2 = { batteryId: 'B2', ownerNodeId: 'v2', cycleCount: 0, healthScore: 100, depositStatus: 'rented' };
const reversedKeys = (o) => Object.fromEntries(Object.entries(o).reverse());

test('ExecutionEngine: cùng dữ liệu, khác thứ tự chèn bản ghi và khóa → cùng appHash; đổi một giá trị → appHash khác', async () => {
    const e1 = makeEngine();
    const e2 = makeEngine();
    const { appHash: h1 } = await e1.finalizeBlock({ index: 1 }, [{ stateChange: { ...B1 } }, { stateChange: { ...B2 } }]);
    const { appHash: h2 } = await e2.finalizeBlock({ index: 1 }, [{ stateChange: reversedKeys(B2) }, { stateChange: reversedKeys(B1) }]);
    assert.equal(h1, h2);
    assert.equal(h1, sha256(canonicalJSON({ B1, B2 })));

    const e3 = makeEngine();
    const { appHash: h3 } = await e3.finalizeBlock({ index: 1 }, [{ stateChange: { ...B1, healthScore: 96 } }, { stateChange: { ...B2 } }]);
    assert.notEqual(h3, h1);
});

test('ExecutionEngine: state rỗng → sha256("{}"); rebuildState sau khởi động lại cho cùng appHash', async () => {
    assert.equal(makeEngine()._computeStateRoot(), sha256('{}'));

    const live = makeEngine();
    const block = { index: 1, contractResults: [{ stateChange: { ...B1 } }, { stateChange: { ...B2 } }] };
    const { appHash } = await live.finalizeBlock(block, block.contractResults);

    const restarted = makeEngine();
    restarted.rebuildState([block]);
    assert.equal(restarted._computeStateRoot(), appHash);
});

test('SmartContractEngine: stateChange không chuẩn tắc bị loại ở mempool, khi dựng khối và ở processProposal', async () => {
    const registry = new ContractRegistry();
    registry.register('BAD', { execute: () => ({ valid: true, stateChange: { batteryId: 'X', healthScore: NaN }, events: [] }) });
    registry.register('OK', { execute: () => ({ valid: true, stateChange: { batteryId: 'Y', healthScore: 90 }, events: [] }) });
    const stateStore = new BatteryStateStore();
    const contractEngine = new SmartContractEngine(registry, stateStore);
    const exec = new ExecutionEngine({ contractEngine, stateStore });
    const bad = { hash: 'b', txType: 'BAD', batteryData: { batteryId: 'X' } };
    const ok = { hash: 'o', txType: 'OK', batteryData: { batteryId: 'Y' } };

    const checked = await contractEngine.checkTransaction(bad);
    assert.equal(checked.ok, false);
    assert.match(checked.reason, /^NON_CANONICAL_STATE: .*\$\.healthScore/);

    const { accepted, rejected } = await contractEngine.selectExecutable([bad, ok]);
    assert.deepEqual(accepted.map(t => t.hash), ['o']);
    assert.deepEqual(rejected.map(r => r.tx.hash), ['b']);

    const proposal = await exec.processProposal({ index: 1, transactions: [ok, bad] });
    assert.equal(proposal.valid, false);
    assert.match(proposal.reason, /^NON_CANONICAL_STATE/);
    assert.equal(stateStore.size, 0, 'không ghi vào store');
});
