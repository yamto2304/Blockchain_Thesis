'use strict';
/**
 * v3.1 (T-48) — liveness của đổi view theo Castro & Liskov 1999 §4.5.2 (docs/refer-docs/bfs.pdf):
 *   (1) hết T mà chưa có NEW-VIEW → VIEW-CHANGE v+2, lần chờ kế tiếp là 2T; T về giá trị gốc khi commit được khối
 *   (2) nhận f+1 VIEW-CHANGE hợp lệ của node khác cho view > view hiện tại → gửi VIEW-CHANGE cho view nhỏ nhất,
 *       kể cả khi timer chưa hết hạn
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const PBFTService = require('../../src/consensus/pbftService');
const CryptoService = require('../../src/service/cryptoService');
const { computeBlockHash } = require('../../src/utils/blockHash');

const crypto = new CryptoService();
const IDS = ['1', '2', '3', '4'];
const keys = Object.fromEntries(IDS.map(id => [id, crypto.generateKeyPair()]));
const pubKeys = new Map(IDS.map(id => [id, keys[id].publicKey]));
const sign = (obj, id) => crypto.signMessage(JSON.stringify(obj), keys[id].privateKey);
const GENESIS = { index: 0, hash: 'G', evidence: [] };

const services = [];
function makeService(nodeId) {
    const svc = new PBFTService({ nodeId, cryptoService: crypto, totalNodes: 4, blockchain: { blocks: [{ ...GENESIS }] } });
    svc.setSigningKey(keys[nodeId].privateKey);
    svc.setPeerPublicKeys(pubKeys);
    const sent = [];
    svc.setCallbacks({ onSendMessage: (m) => sent.push(m) });
    services.push(svc);
    return { svc, sent };
}
test.after(() => services.forEach(s => { s._stopViewChangeTimer(); s._stopNewViewTimer(); }));

function vc(newView, senderId) {
    const payload = { type: 'VIEW-CHANGE', newView, senderId, reason: 'TEST' };
    return { ...payload, checkpoint: null, prepared: null, signature: sign(payload, senderId) };
}
const sentVC = (sent, view) => sent.filter(m => m.type === 'VIEW-CHANGE' && m.newView === view);

// ─── (2) quy tắc f+1 ──────────────────────────────────────────────────────────

test('§4.5.2 f+1: 1 VIEW-CHANGE của node khác chưa đủ; f+1 = 2 thì node tham gia đổi view dù timer chưa hết', () => {
    const { svc, sent } = makeService('3');
    svc.onViewChange(vc(1, '1'), keys['1'].publicKey);
    assert.equal(sentVC(sent, 1).length, 0);
    svc.onViewChange(vc(1, '4'), keys['4'].publicKey);
    const mine = sentVC(sent, 1);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].reason, 'F_PLUS_ONE_JOIN');
    assert.equal(svc.viewChangeVotes.get(1).size, 3, 'phiếu của chính node được cộng → đủ q, chờ NEW-VIEW');
});

test('§4.5.2 f+1: gửi VIEW-CHANGE cho view NHỎ NHẤT trong tập', () => {
    const { svc, sent } = makeService('3');
    svc.onViewChange(vc(3, '1'), keys['1'].publicKey);
    svc.onViewChange(vc(2, '4'), keys['4'].publicKey);
    assert.equal(sentVC(sent, 2).length, 1);
    assert.equal(sentVC(sent, 3).length, 0);
});

test('§4.5.2 f+1: một node Byzantine gửi VIEW-CHANGE (kể cả nhiều view) không kéo được node khác', () => {
    const { svc, sent } = makeService('3');
    for (const v of [1, 5, 99]) svc.onViewChange(vc(v, '1'), keys['1'].publicKey);
    assert.equal(sent.filter(m => m.type === 'VIEW-CHANGE').length, 0);
    assert.equal(svc.view, 0);
});

test('§4.5.2 f+1: không gửi lại VIEW-CHANGE đã gửi, không lùi về view thấp hơn view đã gửi', () => {
    const { svc, sent } = makeService('3');
    svc.startViewChange(undefined, 2, 'TEST');                   // đã gửi cho view 2
    svc.onViewChange(vc(1, '1'), keys['1'].publicKey);
    svc.onViewChange(vc(1, '4'), keys['4'].publicKey);           // f+1 cho view 1 < 2 → không lùi
    assert.equal(sentVC(sent, 1).length, 0);
    svc.onViewChange(vc(2, '1'), keys['1'].publicKey);
    svc.onViewChange(vc(2, '4'), keys['4'].publicKey);
    assert.equal(sentVC(sent, 2).length, 1, 'không gửi lại cho view 2');
});

// ─── (1) timer 2T ─────────────────────────────────────────────────────────────

test('§4.5.2 2T: hết T → VIEW-CHANGE v+2; lần chờ NEW-VIEW kế tiếp là 2T rồi 4T', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { svc, sent } = makeService('1');                     // '1' không là Primary của view 1, 2, 3 → luôn chờ NEW-VIEW
    const T = svc.viewTimeout;
    svc.onViewChange(vc(1, '2'), keys['2'].publicKey);
    svc.onViewChange(vc(1, '4'), keys['4'].publicKey);          // + phiếu tham gia của '1' = q → bật timer T
    t.mock.timers.tick(T);
    assert.equal(sentVC(sent, 2).length, 1);
    assert.equal(svc._newViewTimeoutMs, 2 * T);

    svc.onViewChange(vc(2, '2'), keys['2'].publicKey);
    svc.onViewChange(vc(2, '4'), keys['4'].publicKey);          // q cho view 2 → timer 2T
    t.mock.timers.tick(T);
    assert.equal(sentVC(sent, 3).length, 0, 'chưa hết 2T');
    t.mock.timers.tick(T);
    assert.equal(sentVC(sent, 3).length, 1);
    assert.equal(svc._newViewTimeoutMs, 4 * T);
    assert.equal(svc.view, 0);
});

test('§4.5.2 2T: commit được khối → T về viewTimeout', async () => {
    const { svc } = makeService('3');
    svc._newViewTimeoutMs = 4 * svc.viewTimeout;
    const block = { index: 1, previousHash: 'G', transactions: [{ hash: 'tx-X' }], timestamp: 1 };
    const blockHash = computeBlockHash(block);
    const pp = { type: 'PRE-PREPARE', view: 0, sequence: 1, blockHash, block, senderId: '1',
                 signature: sign({ type: 'PRE-PREPARE', view: 0, sequence: 1, blockHash }, '1') };
    await svc.onPrePrepare(pp, keys['1'].publicKey, keys['3'].privateKey);
    const prepare = { type: 'PREPARE', view: 0, sequence: 1, blockHash, senderId: '2' };
    svc.onPrepare({ ...prepare, signature: sign({ type: 'PREPARE', view: 0, sequence: 1, blockHash }, '2') }, keys['2'].publicKey, keys['3'].privateKey);
    for (const id of ['1', '2']) {
        const c = { type: 'COMMIT', view: 0, sequence: 1, blockHash, senderId: id };
        svc.onCommit({ ...c, signature: sign({ type: 'COMMIT', view: 0, sequence: 1, blockHash }, id) }, keys[id].publicKey);
    }
    assert.equal(svc._newViewTimeoutMs, svc.viewTimeout);
});

// ─── v3.1 T-60: timer tiến triển (O-27), gửi lại VIEW-CHANGE (§6.1), V có VIEW-CHANGE của Primary ─────────────

function withPending(svc, initial = true) {
    const state = { pending: initial };
    svc.setCallbacks({ hasPendingRequests: () => state.pending });
    return state;
}
function signedHeartbeat(view, senderId) {
    const payload = { type: 'HEARTBEAT', view, sequence: 0, senderId, timestamp: Date.now() };
    return { ...payload, signature: sign(payload, senderId) };
}
/** NEW-VIEW của Primary `primaryId` cho `newView`, V gồm VIEW-CHANGE của `voters` + của Primary. */
function newViewFrom(primaryId, newView, voters) {
    const p = makeService(primaryId);
    for (const id of voters) p.svc.onViewChange(vc(newView, id), keys[id].publicKey);
    return { primary: p.svc, nv: p.sent.find(m => m.type === 'NEW-VIEW' && m.newView === newView) };
}

test('O-27: Primary vẫn gửi HEARTBEAT nhưng không đề xuất khi backup có giao dịch chờ → hết T thì VIEW-CHANGE (REQUEST_TIMEOUT)', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { svc, sent } = makeService('3');
    withPending(svc, true);
    svc._tickProgressTimer();                                    // nhịp watchdog: đang chờ yêu cầu → bật timer
    t.mock.timers.tick(svc.viewTimeout - 1);
    assert.equal(svc.onHeartbeat(signedHeartbeat(0, '1'), keys['1'].publicKey).accepted, true, 'Primary vẫn "sống"');
    assert.equal(sentVC(sent, 1).length, 0);
    t.mock.timers.tick(1);
    const mine = sentVC(sent, 1);
    assert.equal(mine.length, 1, 'heartbeat không huỷ được timer tiến triển');
    assert.equal(mine[0].reason, 'REQUEST_TIMEOUT');
    assert.equal(svc._newViewTimeoutMs, svc.viewTimeout, 'view đầu, chưa đổi view → không nhân đôi');
});

test('timer tiến triển: không có việc chờ, hoặc node là Primary → không bật', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const backup = makeService('3');
    withPending(backup.svc, false);
    backup.svc._tickProgressTimer();
    const primary = makeService('1');                            // Primary của view 0
    withPending(primary.svc, true);
    primary.svc._tickProgressTimer();
    t.mock.timers.tick(backup.svc.viewTimeout * 4);
    assert.equal(backup.sent.length + primary.sent.length, 0);
});

test('§4.5.2: vào view mới bằng NEW-VIEW mà không commit được khối nào trước hạn T → VIEW-CHANGE v+1, lần chờ sau 2T', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { nv } = newViewFrom('2', 1, ['3', '4']);
    const { svc, sent } = makeService('1');                      // '1' không là Primary của view 1
    withPending(svc, true);
    assert.equal(svc.onNewView(nv, keys['2'].publicKey).accepted, true);
    assert.equal(svc.view, 1);
    t.mock.timers.tick(svc.viewTimeout);
    assert.equal(sentVC(sent, 2).length, 1);
    assert.equal(svc._newViewTimeoutMs, 2 * svc.viewTimeout);
});

test('§6.1: chưa có NEW-VIEW → gửi lại VIEW-CHANGE (thông điệp mới, cùng view đích) sau mỗi T; dừng khi vào view', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { svc, sent } = makeService('1');
    svc._suspectPrimary('WATCHDOG_SILENCE', 1);
    assert.equal(sentVC(sent, 1).length, 1);
    t.mock.timers.tick(svc.viewTimeout);
    assert.equal(sentVC(sent, 1).length, 2, 'gửi lại sau T');
    assert.notEqual(sentVC(sent, 1)[0], sentVC(sent, 1)[1], 'tạo thông điệp mới (gossip loại trùng theo nội dung)');
    const { nv } = newViewFrom('2', 1, ['3', '4']);
    assert.equal(svc.onNewView(nv, keys['2'].publicKey).accepted, true);
    t.mock.timers.tick(svc.viewTimeout * 4);
    assert.equal(sentVC(sent, 1).length, 2, 'đã vào view 1 → không gửi lại nữa');
});

test('§6.1: nghi ngờ bị huỷ bởi HEARTBEAT hợp lệ (báo động giả WATCHDOG_SILENCE) → không gửi lại VIEW-CHANGE', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { svc, sent } = makeService('3');
    svc._suspectPrimary('WATCHDOG_SILENCE', 1);
    assert.equal(svc.onHeartbeat(signedHeartbeat(0, '1'), keys['1'].publicKey).accepted, true);
    t.mock.timers.tick(svc.viewTimeout * 3);
    assert.equal(sentVC(sent, 1).length, 1);
});

// ─── §4.4: đã gửi VIEW-CHANGE thì không nhận thông điệp của view cũ (2026-11-04, cụm Docker 6a) ─────────────────

const ppHash = computeBlockHash({ index: 1, previousHash: 'G', transactions: [{ hash: 'tx-L' }], timestamp: 1 });
function signedVote(type, view, senderId, blockHash = ppHash) {
    const payload = { type, view, sequence: 1, blockHash };
    return { ...payload, senderId, signature: sign(payload, senderId) };
}

test('§4.4: đã gửi VIEW-CHANGE → PRE-PREPARE / PREPARE / COMMIT của view cũ bị bỏ, cờ đổi view giữ nguyên', async () => {
    const { svc } = makeService('3');
    svc._suspectPrimary('REQUEST_TIMEOUT', 1);
    const block = { index: 1, previousHash: 'G', transactions: [{ hash: 'tx-L' }], timestamp: 1 };
    const pp = { ...signedVote('PRE-PREPARE', 0, '1'), block };
    const rPP = await svc.onPrePrepare(pp, keys['1'].publicKey, keys['3'].privateKey);
    const rP = svc.onPrepare(signedVote('PREPARE', 0, '2'), keys['2'].publicKey, keys['3'].privateKey);
    const rC = svc.onCommit(signedVote('COMMIT', 0, '4'), keys['4'].publicKey);
    for (const r of [rPP, rP, rC]) {
        assert.equal(r.accepted, false);
        assert.match(r.reason, /VIEW-CHANGE to view 1 already sent/);
    }
    assert.equal(svc._viewChangeInFlight, true);
});

test('§4.4 + §6.1: VIEW-CHANGE bị mất, PREPARE đến muộn của view cũ không chặn được việc gửi lại VIEW-CHANGE', async (t) => {
    // Tái hiện 6a (results/fault-tolerance/20261104_010156): node đã nhận PRE-PREPARE, hết giờ → gửi VIEW-CHANGE,
    // rồi PREPARE muộn của view cũ tới trước hạn gửi lại (trước fix: đạt PREPARED → tắt cờ đổi view → không gửi lại)
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { svc, sent } = makeService('3');
    const block = { index: 1, previousHash: 'G', transactions: [{ hash: 'tx-L' }], timestamp: 1 };
    assert.equal((await svc.onPrePrepare({ ...signedVote('PRE-PREPARE', 0, '1'), block }, keys['1'].publicKey, keys['3'].privateKey)).accepted, true);
    svc._suspectPrimary('ROUND_TIMEOUT', 1);
    assert.equal(sentVC(sent, 1).length, 1);
    for (const id of ['1', '2', '4']) svc.onPrepare(signedVote('PREPARE', 0, id), keys[id].publicKey, keys['3'].privateKey);
    t.mock.timers.tick(svc.viewTimeout);
    assert.equal(sentVC(sent, 1).length, 2, 'vẫn gửi lại VIEW-CHANGE sau T');
});

test('§4.4: nghi ngờ bị huỷ bởi HEARTBEAT (báo động giả WATCHDOG_SILENCE) → nhận lại thông điệp của view hiện tại', () => {
    const { svc } = makeService('3');
    svc._suspectPrimary('WATCHDOG_SILENCE', 1);
    assert.equal(svc.onPrepare(signedVote('PREPARE', 0, '2'), keys['2'].publicKey, keys['3'].privateKey).accepted, false);
    assert.equal(svc.onHeartbeat(signedHeartbeat(0, '1'), keys['1'].publicKey).accepted, true);
    assert.equal(svc.onPrepare(signedVote('PREPARE', 0, '2'), keys['2'].publicKey, keys['3'].privateKey).accepted, true);
});

test('§4.4: đã gửi VIEW-CHANGE cho view 2 rồi vào view 1 bằng NEW-VIEW → tham gia view 1 bình thường', () => {
    const { nv } = newViewFrom('2', 1, ['3', '4']);
    const { svc } = makeService('1');
    svc._suspectPrimary('NEW_VIEW_TIMEOUT', 2);
    assert.equal(svc.onNewView(nv, keys['2'].publicKey).accepted, true);
    assert.equal(svc.view, 1);
    assert.equal(svc.onPrepare(signedVote('PREPARE', 1, '3'), keys['3'].publicKey, keys['1'].privateKey).accepted, true);
});

test('E2: NEW-VIEW mà V không có VIEW-CHANGE của chính Primary bị từ chối', () => {
    const { primary, nv } = newViewFrom('2', 1, ['1', '3']);
    const noPrimary = JSON.parse(JSON.stringify(nv));
    // V = {1, 3, 4}: đủ q = 3 người gửi khác nhau nhưng thiếu VIEW-CHANGE của Primary '2'
    noPrimary.viewChanges = [...noPrimary.viewChanges.filter(v => v.senderId !== '2'), vc(1, '4')];
    noPrimary.signature = sign(primary._newViewPayload(noPrimary), '2');
    const r = makeService('3').svc.onNewView(noPrimary, keys['2'].publicKey);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /does not contain the VIEW-CHANGE of primary 2/);
});
