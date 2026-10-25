'use strict';
/**
 * Bắt kịp view của cụm (PBFTService._noteHigherView — fix O-08; v3.1 O-18: qua NEW-VIEW):
 *   - ≥ f+1 validator có thông điệp ĐÃ KÝ ở view cao hơn → lấy NEW-VIEW từ peer (onNeedNewView); 1 validator thì không
 *   - chọn giá trị lớn thứ f+1 (một node báo view rất cao không kéo được tới đó)
 *   - chữ ký sai không được tính
 *   - chưa có NEW-VIEW thì KHÔNG tự đổi view (Castro & Liskov 1999 §4.5.1); có NEW-VIEW hợp lệ thì vào view và
 *     thông điệp view tương lai đã buffer được xử lý lại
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

const services = [];
function makeService(nodeId) {
    const svc = new PBFTService({ nodeId, cryptoService: crypto, totalNodes: 4 });
    svc.setSigningKey(keys[nodeId].privateKey);
    svc.setPeerPublicKeys(new Map(IDS.map(id => [id, keys[id].publicKey])));
    const requested = [];
    svc.setCallbacks({ onNeedNewView: async (view) => { requested.push(view); } });
    services.push(svc);
    return { svc, requested };
}
test.after(() => services.forEach(s => { s._stopViewChangeTimer(); s._stopNewViewTimer(); }));

function signedPrepare(view, senderId, sequence = 1, blockHash = 'h'.repeat(64)) {
    const payload = { type: 'PREPARE', view, sequence, blockHash };
    return { ...payload, senderId, signature: sign(payload, senderId) };
}

/** NEW-VIEW hợp lệ cho `newView`: các node khác gửi VIEW-CHANGE, Primary của view đó gom thành V. */
function buildNewView(newView) {
    const primaryId = IDS[newView % IDS.length];
    const sent = [];
    const primary = new PBFTService({ nodeId: primaryId, cryptoService: crypto, totalNodes: 4 });
    services.push(primary);
    primary.setSigningKey(keys[primaryId].privateKey);
    primary.setPeerPublicKeys(new Map(IDS.map(id => [id, keys[id].publicKey])));
    primary.setCallbacks({ onSendMessage: (m) => sent.push(m) });
    for (const id of IDS.filter(x => x !== primaryId).slice(0, 2)) {
        const voter = new PBFTService({ nodeId: id, cryptoService: crypto, totalNodes: 4 });
        services.push(voter);
        voter.setSigningKey(keys[id].privateKey);
        primary.onViewChange(voter.startViewChange(undefined, newView, 'TEST'), keys[id].publicKey);
    }
    return { nv: sent.find(m => m.type === 'NEW-VIEW'), primaryId };
}

test('PREPARE có chữ ký ở view cao hơn từ 1 validator KHÔNG làm gì; từ f+1 = 2 validator thì lấy NEW-VIEW (chưa đổi view)', () => {
    const { svc, requested } = makeService('1');
    assert.equal(svc.view, 0);
    svc.onPrepare(signedPrepare(3, '2'), keys['2'].publicKey);
    assert.deepEqual(requested, [], 'một validator (có thể Byzantine) không đủ');
    svc.onPrepare(signedPrepare(3, '3'), keys['3'].publicKey);
    assert.deepEqual(requested, [3]);
    assert.equal(svc.view, 0, 'chưa có NEW-VIEW thì không tự đổi view (§4.5.1)');
});

test('chọn giá trị lớn thứ f+1 — một node báo view rất cao không kéo được tới view đó', () => {
    const { svc, requested } = makeService('1');
    svc.onPrepare(signedPrepare(99, '2'), keys['2'].publicKey);  // Byzantine báo view 99
    svc.onPrepare(signedPrepare(2, '3'), keys['3'].publicKey);   // node trung thực ở view 2
    assert.deepEqual(requested, [2]);
});

test('thông điệp chữ ký sai không được tính', () => {
    const { svc, requested } = makeService('1');
    const forged = { ...signedPrepare(3, '2'), signature: sign({ type: 'PREPARE', view: 3, sequence: 1, blockHash: 'x' }, '2') };
    svc.onPrepare(forged, keys['2'].publicKey);
    svc.onPrepare(signedPrepare(3, '3'), keys['3'].publicKey);
    assert.equal(svc.view, 0, 'chỉ 1 thông điệp hợp lệ');
    assert.deepEqual(requested, []);
});

test('thông điệp view tương lai đã buffer được xử lý lại sau khi vào view bằng NEW-VIEW', () => {
    const { svc } = makeService('1');
    svc.onPrepare(signedPrepare(2, '2', 5), keys['2'].publicKey);
    svc.onPrepare(signedPrepare(2, '4', 5), keys['4'].publicKey);
    assert.equal(svc.view, 0);
    const { nv, primaryId } = buildNewView(2);
    assert.equal(svc.onNewView(nv, keys[primaryId].publicKey).accepted, true);
    assert.equal(svc.view, 2);
    assert.equal(svc.messageBuffer.size, 0, 'buffer của view 2 đã được flush');
});

test('HEARTBEAT view cao hơn là bằng chứng; đủ f+1 thì lấy NEW-VIEW, vào view rồi heartbeat được nhận', () => {
    const { svc, requested } = makeService('3');
    svc.onPrepare(signedPrepare(1, '4'), keys['4'].publicKey);
    const payload = { type: 'HEARTBEAT', view: 1, sequence: 0, senderId: '2', timestamp: Date.now() }; // primary view 1 = '2'
    const hb = { ...payload, signature: sign(payload, '2') };
    assert.equal(svc.onHeartbeat(hb, keys['2'].publicKey).accepted, false);
    assert.deepEqual(requested, [1]);
    const { nv } = buildNewView(1);
    assert.equal(svc.onNewView(nv, keys['2'].publicKey).accepted, true);
    assert.equal(svc.view, 1);
    assert.equal(svc.onHeartbeat(hb, keys['2'].publicKey).accepted, true);
});
