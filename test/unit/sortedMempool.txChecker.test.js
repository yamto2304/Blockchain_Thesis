'use strict';
/**
 * v3.1 (O-28) — SortedMempool: kiểm giao dịch thực thi được khi vào mempool (CheckTx) và kiểm lại sau mỗi khối
 * (recheck). Hàm kiểm do composition root gắn (setTxChecker) — mempool (L1) không import L3.
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const SortedMempool = require('../../src/core/sortedMempool');

const tx = (hash, extra = {}) => ({ hash, from: 'a', to: 'b', amount: 0, txType: 'BATTERY_MINT', timestamp: 100, ...extra });

test('giao dịch không thực thi được bị từ chối ngay khi vào mempool', async () => {
    const mp = new SortedMempool();
    mp.setTxChecker(async (t) => (t.hash === 'bad' ? { ok: false, reason: 'BATTERY_NOT_FOUND' } : { ok: true }));
    const r = await mp.addTransaction(tx('bad'));
    assert.equal(r.success, false);
    assert.match(r.error, /not executable: BATTERY_NOT_FOUND/);
    assert.equal((await mp.addTransaction(tx('good'))).success, true);
    assert.deepEqual([...mp.transactions.keys()], ['good']);
});

test('recheck sau khối: loại giao dịch không còn thực thi được với trạng thái mới, giữ phần còn lại', async () => {
    const mp = new SortedMempool();
    const invalidNow = new Set();
    mp.setTxChecker(async (t) => (invalidNow.has(t.hash) ? { ok: false, reason: 'BATTERY_ALREADY_EXISTS' } : { ok: true }));
    for (const h of ['x', 'y', 'z']) await mp.addTransaction(tx(h, { timestamp: 100 + h.charCodeAt(0) }));
    invalidNow.add('y');                                  // khối vừa commit làm 'y' hết hợp lệ
    assert.equal(await mp.recheck(), 1);
    assert.deepEqual([...mp.transactions.keys()].sort(), ['x', 'z']);
    assert.deepEqual(mp.sortedTransactions.map(i => i.transaction.hash), ['x', 'z']);
});

test('không gắn hàm kiểm → hành vi như trước (không kiểm, recheck không làm gì)', async () => {
    const mp = new SortedMempool();
    assert.equal((await mp.addTransaction(tx('t1'))).success, true);
    assert.equal(await mp.recheck(), 0);
    assert.equal(mp.transactions.size, 1);
});
