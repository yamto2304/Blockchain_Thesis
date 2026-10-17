'use strict';
/**
 * Giao dịch hợp đồng (có txType, vd. BATTERY_*) mang amount = 0 (fix O-09):
 * SortedMempool.validateTransaction và WalletService.validateTransactionStructure phải nhận;
 * giao dịch thường amount = 0, amount âm hoặc NaN vẫn bị loại.
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const SortedMempool = require('../../src/core/sortedMempool');
const WalletService = require('../../src/service/walletService');

const batteryTx = { from: '1', to: '2', amount: 0, timestamp: 1, txType: 'BATTERY_MINT', hash: 'h1' };
const plainTx = { from: '1', to: '2', amount: 0, timestamp: 1, hash: 'h2' };

test('SortedMempool nhận giao dịch pin amount = 0; loại giao dịch thường amount = 0, amount âm, NaN', () => {
    const mp = new SortedMempool();
    assert.equal(mp.validateTransaction(batteryTx), true);
    assert.equal(mp.validateTransaction(plainTx), false);
    assert.equal(mp.validateTransaction({ ...batteryTx, amount: -1 }), false);
    assert.equal(mp.validateTransaction({ ...batteryTx, amount: NaN }), false);
});

test('WalletService.validateTransactionStructure nhận giao dịch pin amount = 0, loại giao dịch thường amount = 0', () => {
    const ws = Object.create(WalletService.prototype);
    assert.equal(ws.validateTransactionStructure({ ...batteryTx }), true);
    assert.equal(ws.validateTransactionStructure({ ...plainTx }), false);
});
