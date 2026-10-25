'use strict';
/**
 * v3.1 (D2, 2026-10-25) — computeBlockHash băm đúng 8 trường: index, previousHash, merkleRoot, timestamp,
 * transactions, contractResults, lastAppHash, evidence. weightSnapshot / weightSnapshotHeight (PoC-BFT) đã bỏ khỏi
 * hash và khỏi khối; PBFTService không có CooperationService thì propose() không ghi hai trường đó.
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeBlockHash } = require('../../src/utils/blockHash');
const PBFTService = require('../../src/consensus/pbftService');
const CryptoService = require('../../src/service/cryptoService');

const base = () => ({
    index: 1, previousHash: 'G', merkleRoot: 'M', timestamp: 1,
    transactions: [{ hash: 't1' }], contractResults: [], lastAppHash: null, evidence: [],
});

test('computeBlockHash phụ thuộc đúng 8 trường; weightSnapshot / weightSnapshotHeight không còn tham gia', () => {
    const h0 = computeBlockHash(base());
    const changes = {
        index: 2, previousHash: 'X', merkleRoot: 'N', timestamp: 2,
        transactions: [{ hash: 't2' }], contractResults: [{ txHash: 't1', stateChange: { a: 1 }, events: [] }],
        lastAppHash: 'APP', evidence: [{ type: 'X' }],
    };
    assert.equal(Object.keys(changes).length, 8);
    for (const [field, value] of Object.entries(changes)) {
        assert.notEqual(computeBlockHash({ ...base(), [field]: value }), h0, `${field} phải nằm trong hash`);
    }
    assert.equal(computeBlockHash({ ...base(), weightSnapshot: { '1': 1 }, weightSnapshotHeight: 7 }), h0);
    for (const ignored of ['view', 'sequence', 'hash', 'commitProofs', 'appHash', 'proposer']) {
        assert.equal(computeBlockHash({ ...base(), [ignored]: 'anything' }), h0, `${ignored} không nằm trong hash`);
    }
});

test('PBFTService không có CooperationService (mặc định từ D2): khối đề xuất không mang weightSnapshot', async () => {
    const crypto = new CryptoService();
    const key = crypto.generateKeyPair();
    const svc = new PBFTService({ nodeId: '1', cryptoService: crypto, totalNodes: 4, blockchain: { blocks: [{ index: 0, hash: 'G' }] } });
    svc.setSigningKey(key.privateKey);
    const msg = await svc.propose({ index: 1, previousHash: 'G', transactions: [], timestamp: 5 }, key.privateKey);
    svc._stopViewChangeTimer();
    assert.ok(!('weightSnapshot' in msg.block));
    assert.ok(!('weightSnapshotHeight' in msg.block));
    assert.equal(msg.blockHash, computeBlockHash(msg.block));
});
