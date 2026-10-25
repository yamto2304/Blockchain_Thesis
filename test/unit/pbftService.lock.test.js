'use strict';
/**
 * 2026-10-17 — Vấn đề A (tách chuỗi khi đổi Primary):
 *   A1  khối đề xuất phải nối đúng đỉnh chuỗi local; tụt chuỗi → onNeedSync
 *   A2  khoá khối PREPARED qua view-change; VIEW-CHANGE mang prepared cert; Primary mới đề xuất lại đúng
 *       khối đó; node đang khoá từ chối khối khác ở cùng độ cao trừ khi có cert ở view cao hơn
 * Based on Castro & Liskov 1999 §4.4 + quy tắc lock của Tendermint (Buchman et al. 2018).
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const PBFTService = require('../../src/consensus/pbftService');
const CryptoService = require('../../src/service/cryptoService');
const { computeBlockHash } = require('../../src/utils/blockHash');

const crypto = new CryptoService();
const keys = Object.fromEntries(['1', '2', '3', '4'].map(id => [id, crypto.generateKeyPair()]));
const pubKeys = new Map(Object.entries(keys).map(([id, k]) => [id, k.publicKey]));
const sign = (obj, id) => crypto.signMessage(JSON.stringify(obj), keys[id].privateKey);
const GENESIS = { index: 0, hash: 'G', evidence: [] };

const services = [];
function makeService(nodeId, blocks = [GENESIS]) {
    const svc = new PBFTService({ nodeId, cryptoService: crypto, totalNodes: 4, blockchain: { blocks: blocks.map(b => ({ ...b })) } });
    svc.setSigningKey(keys[nodeId].privateKey);
    svc.setPeerPublicKeys(pubKeys);
    const sent = [];
    let needSync = 0;
    svc.setCallbacks({ onSendMessage: (m) => sent.push(m), onNeedSync: () => { needSync++; } });
    services.push(svc);
    return { svc, sent, needSync: () => needSync };
}
test.after(() => services.forEach(s => { s._stopViewChangeTimer(); s._stopNewViewTimer(); }));

/** v3.1 (O-18): Primary `primaryId` của `newView` nhận các VIEW-CHANGE `vcs` và gửi NEW-VIEW (Castro & Liskov 1999 §4.4). */
function newViewFrom(primaryId, newView, vcs) {
    const p = makeService(primaryId);
    for (const vc of vcs) p.svc.onViewChange(vc, keys[vc.senderId].publicKey);
    const nv = p.sent.find(m => m.type === 'NEW-VIEW' && m.newView === newView);
    assert.ok(nv, `primary ${primaryId} phải gửi NEW-VIEW cho view ${newView}`);
    return { ...p, nv };
}

function signedPrePrepare(block, { view = 0, sequence = 1, senderId = '1' } = {}) {
    const blockHash = computeBlockHash(block);
    return { type: 'PRE-PREPARE', view, sequence, blockHash, block, senderId,
             signature: sign({ type: 'PRE-PREPARE', view, sequence, blockHash }, senderId) };
}
function signedPrepare(blockHash, senderId, { view = 0, sequence = 1 } = {}) {
    const p = { type: 'PREPARE', view, sequence, blockHash, senderId };
    return { ...p, signature: sign({ type: 'PREPARE', view, sequence, blockHash }, senderId) };
}
function signedViewChange(newView, senderId, prepared = null) {
    const msg = { type: 'VIEW-CHANGE', newView, senderId, reason: 'WATCHDOG_SILENCE', prepared };
    const payload = { type: 'VIEW-CHANGE', newView, senderId, reason: 'WATCHDOG_SILENCE' };
    if (prepared) payload.preparedHash = prepared.blockHash;
    return { ...msg, signature: sign(payload, senderId) };
}

const X = { index: 1, previousHash: 'G', transactions: [{ hash: 'tx-X' }], timestamp: 1 };
const Y = { index: 1, previousHash: 'G', transactions: [{ hash: 'tx-Y' }], timestamp: 2 };

/** Backup `nodeId` đạt PREPARED trên X ở view 0 (PRE-PREPARE từ '1' + PREPARE từ 1 backup khác). */
async function preparedOnX(nodeId) {
    const node = makeService(nodeId);
    const pp = signedPrePrepare({ ...X });
    await node.svc.onPrePrepare(pp, keys['1'].publicKey, keys[nodeId].privateKey);
    const other = nodeId === '2' ? '4' : '2';
    node.svc.onPrepare(signedPrepare(pp.blockHash, other), keys[other].publicKey, keys[nodeId].privateKey);
    return { ...node, xHash: pp.blockHash };
}

// ─── A1 ───────────────────────────────────────────────────────────────────────

test('A1: khối không nối đúng đỉnh chuỗi (index/previousHash) bị từ chối', async () => {
    const { svc } = makeService('2', [GENESIS, { index: 1, hash: 'H1' }]);
    const sameHeight = await svc.onPrePrepare(signedPrePrepare({ index: 1, previousHash: 'G', transactions: [] }), keys['1'].publicKey, keys['2'].privateKey);
    assert.match(sameHeight.reason, /NOT_EXTENDING_TIP/);
    const wrongParent = await svc.onPrePrepare(signedPrePrepare({ index: 2, previousHash: 'OTHER', transactions: [] }, { sequence: 2 }), keys['1'].publicKey, keys['2'].privateKey);
    assert.match(wrongParent.reason, /previousHash/);
    const ok = await svc.onPrePrepare(signedPrePrepare({ index: 2, previousHash: 'H1', transactions: [] }, { sequence: 3 }), keys['1'].publicKey, keys['2'].privateKey);
    assert.equal(ok.accepted, true);
});

test('A1: khối ở độ cao cao hơn → node biết mình tụt chuỗi, gọi onNeedSync', async () => {
    const node = makeService('2');
    const r = await node.svc.onPrePrepare(signedPrePrepare({ index: 5, previousHash: 'H4', transactions: [] }), keys['1'].publicKey, keys['2'].privateKey);
    assert.match(r.reason, /NOT_EXTENDING_TIP/);
    assert.equal(node.needSync(), 1);
});

// ─── A2 ───────────────────────────────────────────────────────────────────────

test('A2: đạt PREPARED → khoá khối, kèm prepared cert hợp lệ (PRE-PREPARE + 2f PREPARE)', async () => {
    const { svc, xHash } = await preparedOnX('3');
    assert.ok(svc._lock);
    assert.equal(svc._lock.height, 1);
    assert.equal(svc._lock.blockHash, xHash);
    assert.ok(svc._lock.cert);
    assert.equal(svc._verifyPreparedCert({ ...svc._lock.cert, block: svc._lock.block }).ok, true);
});

test('A2: prepared cert bị sửa (khối khác / thiếu PREPARE) không qua kiểm tra', async () => {
    const { svc } = await preparedOnX('3');
    const cert = { ...svc._lock.cert, block: svc._lock.block };
    assert.equal(svc._verifyPreparedCert({ ...cert, block: { ...Y } }).ok, false);
    assert.equal(svc._verifyPreparedCert({ ...cert, prepares: cert.prepares.slice(0, 1) }).ok, false);
});

test('A2: VIEW-CHANGE mang khối đang khoá (digest nằm trong phần ký)', async () => {
    const { svc, sent, xHash } = await preparedOnX('3');
    svc.startViewChange(undefined, 1, 'WATCHDOG_SILENCE');
    const vc = sent.find(m => m.type === 'VIEW-CHANGE');
    assert.ok(vc.prepared);
    assert.equal(vc.prepared.blockHash, xHash);
    const verifier = makeService('4').svc;
    assert.equal(verifier.onViewChange(vc, keys['3'].publicKey).accepted, true);
    // tráo prepared trên đường truyền → chữ ký VIEW-CHANGE sai
    const tampered = { ...vc, prepared: { ...vc.prepared, blockHash: 'f'.repeat(64) } };
    assert.equal(makeService('4').svc.onViewChange(tampered, keys['3'].publicKey).accepted, false);
});

test('A2: node đang khoá X từ chối khối Y khác ở cùng độ cao trong view mới', async () => {
    const { svc } = await preparedOnX('3');
    // V không chứa VIEW-CHANGE của '3' → O rỗng, Primary được đề xuất khối mới; khoá vẫn chặn Y (lớp bảo vệ thứ hai)
    const { nv } = newViewFrom('2', 1, [signedViewChange(1, '1'), signedViewChange(1, '4')]);
    assert.equal(nv.o, null);
    assert.equal(svc.onNewView(nv, keys['2'].publicKey).accepted, true);
    assert.equal(svc.view, 1);
    const r = await svc.onPrePrepare(signedPrePrepare({ ...Y }, { view: 1, sequence: 2, senderId: '2' }), keys['2'].publicKey, keys['3'].privateKey);
    assert.equal(r.reason, 'LOCKED_ON_OTHER_BLOCK');
});

test('A2: Primary mới đề xuất lại đúng khối X (nhận qua VIEW-CHANGE), node đang khoá chấp nhận', async () => {
    const locked = await preparedOnX('3');
    locked.svc.startViewChange(undefined, 1, 'WATCHDOG_SILENCE');
    const vcFrom3 = locked.sent.find(m => m.type === 'VIEW-CHANGE');

    // Primary của view 1 là '2' — chưa từng thấy X; có 2f VIEW-CHANGE của node khác → gửi NEW-VIEW, O = X
    const p = newViewFrom('2', 1, [vcFrom3, signedViewChange(1, '4')]);
    assert.equal(p.svc.view, 1);
    assert.equal(p.nv.o.blockHash, locked.xHash);
    assert.equal(p.svc.hasPendingReproposal(), true);

    const msg = await p.svc.propose({ index: 1, previousHash: 'G', transactions: [{ hash: 'tx-NEW' }], timestamp: 9 }, keys['2'].privateKey, null);
    assert.equal(msg.blockHash, locked.xHash, 'đề xuất lại đúng X, không phải khối mới');
    assert.ok(msg.justification);

    assert.equal(locked.svc.onNewView(p.nv, keys['2'].publicKey).accepted, true);
    const r = await locked.svc.onPrePrepare(msg, keys['2'].publicKey, keys['3'].privateKey);
    assert.equal(r.accepted, true);
});

test('A2: node khoá khối cũ được mở khoá khi PRE-PREPARE kèm prepared cert ở view CAO HƠN', async () => {
    // '3' khoá X ở view 0
    const locked = await preparedOnX('3');
    // Ở view 1 (Primary '2') Y đạt PREPARED tại các node khác — dựng cert cho Y ở view 1
    const yBlock = { ...Y };
    const yHash = computeBlockHash(yBlock);
    const certY = {
        view: 1, sequence: 2, blockHash: yHash, block: yBlock,
        prePrepare: { senderId: '2', signature: sign({ type: 'PRE-PREPARE', view: 1, sequence: 2, blockHash: yHash }, '2') },
        prepares: ['1', '4'].map(id => ({ senderId: id, signature: sign({ type: 'PREPARE', view: 1, sequence: 2, blockHash: yHash }, id) })),
    };
    // v3.1 (O-18): NEW-VIEW cho view 5 (Primary idx 1 = '2'); V có VIEW-CHANGE của '1' mang cert Y (view 1)
    //   → O = Y; node khoá X (view 0) vào view 5 qua NEW-VIEW
    const { nv } = newViewFrom('2', 5, [signedViewChange(5, '1', certY), signedViewChange(5, '4')]);
    assert.equal(nv.o.blockHash, yHash);
    assert.equal(locked.svc.onNewView(nv, keys['2'].publicKey).accepted, true);
    assert.equal(locked.svc.view, 5);
    const pp = signedPrePrepare(yBlock, { view: 5, sequence: 3, senderId: '2' });
    pp.justification = certY;
    const r = await locked.svc.onPrePrepare(pp, keys['2'].publicKey, keys['3'].privateKey);
    assert.equal(r.accepted, true);
    assert.equal(locked.svc._lock, null);
});

test('A2: khoá tự bỏ khi chuỗi local đã có khối ở độ cao bị khoá', async () => {
    const { svc } = await preparedOnX('3');
    assert.ok(svc._activeLock());
    svc.blockchain.blocks.push({ index: 1, hash: 'X1' });
    assert.equal(svc._activeLock(), null);
});
