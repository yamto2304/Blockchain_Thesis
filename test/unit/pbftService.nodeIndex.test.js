'use strict';
/**
 * v3.0 (F-01, F-02, F-03) — ánh xạ nodeId → index dựa trên danh sách KNOWN_VALIDATORS đã sắp.
 *   F-01  index = vị trí trong danh sách đã sắp; chuỗi và số như nhau; không phải validator → -1
 *   F-02  constructor từ chối nodeId ngoài danh sách, danh sách rỗng, hoặc số phần tử ≠ totalNodes
 *   F-03  getStatus().currentPrimaryNode là nodeId thật của primary
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const PBFTService = require('../../src/consensus/pbftService');
const CryptoService = require('../../src/service/cryptoService');
const { POC_BFT } = require('../../src/config/global');

const crypto = new CryptoService();
const make = (nodeId, totalNodes = 4) => new PBFTService({ nodeId, cryptoService: crypto, totalNodes });

/** Chạy fn với KNOWN_VALIDATORS tạm thời, rồi khôi phục. */
function withValidators(validators, fn) {
    const saved = POC_BFT.KNOWN_VALIDATORS;
    POC_BFT.KNOWN_VALIDATORS = validators;
    try { return fn(); } finally { POC_BFT.KNOWN_VALIDATORS = saved; }
}

test('F-01: nodeId "1".."4" → index 0..3; chuỗi và số cho cùng kết quả', () => {
    const svc = make('1');
    assert.deepEqual(['1', '2', '3', '4'].map(id => svc._getNodeIndex(id)), [0, 1, 2, 3]);
    assert.deepEqual([1, 2, 3, 4].map(id => svc._getNodeIndex(id)), [0, 1, 2, 3]);
});

test('F-01: nodeId không phải validator → -1 (không bao giờ trùng primary)', () => {
    const svc = make('1');
    for (const id of ['0', 'node-0', 'node-1', 'abc', '5', 0]) {
        assert.equal(svc._getNodeIndex(id), -1, `nodeId ${JSON.stringify(id)}`);
    }
});

test('F-01: mỗi view có đúng một primary, luân phiên theo thứ tự đã sắp', () => {
    const nodes = ['1', '2', '3', '4'].map(id => make(id));
    for (let view = 0; view < 8; view++) {
        nodes.forEach(n => { n.view = view; });
        const primaries = nodes.filter(n => n.isPrimary()).map(n => n.nodeId);
        assert.deepEqual(primaries, [String((view % 4) + 1)], `view ${view}`);
    }
});

test('F-01: danh sách validator tùy ý — index theo vị trí, không theo chuỗi nodeId', () => {
    withValidators({ '5': null, '2': null, '10': null, '3': null }, () => {
        const svc = make('5');
        // sắp theo số: 2, 3, 5, 10
        assert.deepEqual(['2', '3', '5', '10'].map(id => svc._getNodeIndex(id)), [0, 1, 2, 3]);
        svc.view = 2;
        assert.equal(svc.isPrimary(), true);
        assert.equal(svc.getStatus().currentPrimaryNode, '5');
    });
});

test('F-02: nodeId ngoài KNOWN_VALIDATORS bị từ chối lúc khởi tạo', () => {
    assert.throws(() => make('node-0'), /not in KNOWN_VALIDATORS/);
    assert.throws(() => make('0'), /not in KNOWN_VALIDATORS/);
});

test('F-02: KNOWN_VALIDATORS rỗng hoặc lệch totalNodes bị từ chối', () => {
    withValidators({}, () => assert.throws(() => make('1'), /KNOWN_VALIDATORS is empty/));
    assert.throws(() => make('1', 7), /has 4 entries but totalNodes=7/);
});

test('F-03: currentPrimaryNode là nodeId thật của primary', () => {
    const svc = make('2');
    assert.equal(svc.getStatus().currentPrimaryNode, '1');
    svc.view = 1;
    const status = svc.getStatus();
    assert.equal(status.currentPrimaryNode, '2');
    assert.equal(status.primaryIndex, 1);
    assert.equal(status.isPrimary, true);
});
