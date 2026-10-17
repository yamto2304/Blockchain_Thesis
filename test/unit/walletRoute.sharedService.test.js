'use strict';
/**
 * Router /wallet dùng chung WalletService của node (fix O-05): khi được truyền instance thì không tạo
 * instance riêng và không ghi đè walletService của gossip; không truyền thì giữ hành vi cũ (lightNode).
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const WalletService = require('../../src/service/walletService');

test('router /wallet dùng chung WalletService được truyền vào và không ghi đè walletService của gossip', () => {
    const shared = Object.create(WalletService.prototype);
    let setCalls = 0;
    const gossip = { setWalletService: () => { setCalls++; } };
    require('../../src/routes/wallet')(null, null, 't', gossip, shared);
    assert.equal(setCalls, 0);
    // không truyền instance → giữ hành vi cũ (lightNode): tự tạo và gắn vào gossip
    require('../../src/routes/wallet')(null, null, 't', gossip);
    assert.equal(setCalls, 1);
});
