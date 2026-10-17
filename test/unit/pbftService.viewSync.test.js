'use strict';
/**
 * Bắt kịp view của cụm (PBFTService._noteHigherView / _enterView — fix O-08):
 *   - ≥ f+1 validator có thông điệp ĐÃ KÝ ở view cao hơn → chuyển view; 1 validator thì không
 *   - chọn giá trị lớn thứ f+1 (một node báo view rất cao không kéo được tới đó)
 *   - chữ ký sai không được tính
 *   - thông điệp view tương lai đã buffer được xử lý lại sau khi chuyển view
 *   - HEARTBEAT view cao hơn cũng là bằng chứng
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const PBFTService = require('../../src/consensus/pbftService');
const CryptoService = require('../../src/service/cryptoService');

const crypto = new CryptoService();
const IDS = ['1', '2', '3', '4'];
const keys = Object.fromEntries(IDS.map(id => [id, crypto.generateKeyPair()]));
const sign = (obj, id) => crypto.signMessage(JSON.stringify(obj), keys[id].privateKey);

function makeService(nodeId) {
    const svc = new PBFTService({ nodeId, cryptoService: crypto, totalNodes: 4 });
    svc.setSigningKey(keys[nodeId].privateKey);
    svc.setPeerPublicKeys(new Map(IDS.map(id => [id, keys[id].publicKey])));
    return svc;
}

function signedPrepare(view, senderId, sequence = 1, blockHash = 'h'.repeat(64)) {
    const payload = { type: 'PREPARE', view, sequence, blockHash };
    return { ...payload, senderId, signature: sign(payload, senderId) };
}

test('PREPARE có chữ ký ở view cao hơn từ 1 validator KHÔNG đổi view; từ f+1 = 2 validator thì đổi', () => {
    const svc = makeService('1');
    assert.equal(svc.view, 0);
    svc.onPrepare(signedPrepare(3, '2'), keys['2'].publicKey);
    assert.equal(svc.view, 0, 'một validator (có thể Byzantine) không đủ để kéo view');
    svc.onPrepare(signedPrepare(3, '3'), keys['3'].publicKey);
    assert.equal(svc.view, 3);
});

test('chọn giá trị lớn thứ f+1 — một node báo view rất cao không kéo được tới view đó', () => {
    const svc = makeService('1');
    svc.onPrepare(signedPrepare(99, '2'), keys['2'].publicKey);  // Byzantine báo view 99
    svc.onPrepare(signedPrepare(2, '3'), keys['3'].publicKey);   // node trung thực ở view 2
    assert.equal(svc.view, 2);
});

test('thông điệp chữ ký sai không được tính', () => {
    const svc = makeService('1');
    const forged = { ...signedPrepare(3, '2'), signature: sign({ type: 'PREPARE', view: 3, sequence: 1, blockHash: 'x' }, '2') };
    svc.onPrepare(forged, keys['2'].publicKey);
    svc.onPrepare(signedPrepare(3, '3'), keys['3'].publicKey);
    assert.equal(svc.view, 0, 'chỉ 1 thông điệp hợp lệ');
});

test('thông điệp view tương lai đã buffer được xử lý lại sau khi bắt kịp view', () => {
    const svc = makeService('1');
    svc.onPrepare(signedPrepare(2, '2', 5), keys['2'].publicKey);
    svc.onPrepare(signedPrepare(2, '3', 5), keys['3'].publicKey);
    assert.equal(svc.view, 2);
    assert.equal(svc.messageBuffer.size, 0, 'buffer của view 2 đã được flush');
});

test('HEARTBEAT view cao hơn là bằng chứng; đủ f+1 thì heartbeat được nhận ở view mới', () => {
    const svc = makeService('3');
    svc.onPrepare(signedPrepare(1, '4'), keys['4'].publicKey);
    const payload = { type: 'HEARTBEAT', view: 1, sequence: 0, senderId: '2', timestamp: Date.now() }; // primary view 1 = '2'
    const r = svc.onHeartbeat({ ...payload, signature: sign(payload, '2') }, keys['2'].publicKey);
    assert.equal(svc.view, 1);
    assert.equal(r.accepted, true);
});
