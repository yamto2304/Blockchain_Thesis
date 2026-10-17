'use strict';
/**
 * Kích thước quorum q = ⌈(n+f+1)/2⌉ (PBFTService.quorum — fix O-13): bằng 2f+1 khi n = 3f+1,
 * lớn hơn 2f+1 khi n ≠ 3f+1 (2f+1 cứng không an toàn với n = 5, 6).
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const PBFTService = require('../../src/consensus/pbftService');
const CryptoService = require('../../src/service/cryptoService');

test('quorum = ⌈(n+f+1)/2⌉; n = 4 vẫn là 3 (= 2f+1)', () => {
    const crypto = new CryptoService();
    const svc = new PBFTService({ nodeId: '1', cryptoService: crypto, totalNodes: 4 });
    assert.equal(svc.f, 1);
    assert.equal(svc.quorum, 3);
    assert.equal(svc.getStatus().requiredVotes, 3);
    const q = (n) => { const f = Math.floor((n - 1) / 3); return Math.ceil((n + f + 1) / 2); };
    assert.deepEqual([4, 5, 6, 7, 10].map(q), [3, 4, 4, 5, 7]); // 2f+1 cứng: 3, 3, 3, 5, 7
});
