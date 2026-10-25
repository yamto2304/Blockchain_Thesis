'use strict';
/**
 * v3.1 (O-22) — trạng thái an toàn PBFT lưu bền qua restart.
 * Based on Castro & Liskov 1999 (docs/refer-docs/bfs.pdf) §4.2 (replica không lỗi không gửi 2 PREPARE mâu thuẫn
 * cùng view, sequence) và §4.5.1 (replica trung thực mang tập P vào VIEW-CHANGE). "Restart" = tạo PBFTService mới
 * cho cùng nodeId; "đĩa" = bản JSON của trạng thái do onPersistState ghi ra.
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
/** Node với "đĩa" riêng; `disk.state` = bản đã ghi gần nhất; `events` ghi thứ tự persist / send. */
function makeNode(nodeId, { disk = { state: null }, restoreFrom = null, failPersist = false } = {}) {
    const svc = new PBFTService({ nodeId, cryptoService: crypto, totalNodes: 4, blockchain: { blocks: [{ ...GENESIS }] } });
    svc.setSigningKey(keys[nodeId].privateKey);
    svc.setPeerPublicKeys(pubKeys);
    const sent = [];
    const events = [];
    svc.setCallbacks({
        onSendMessage: (m) => { sent.push(m); events.push(`send:${m.type}`); },
        onPersistState: (s) => {
            if (failPersist) throw new Error('disk full');
            disk.state = JSON.parse(JSON.stringify(s));
            events.push('persist');
        },
    });
    if (restoreFrom) svc.restorePersistentState(JSON.parse(JSON.stringify(restoreFrom)));
    services.push(svc);
    return { svc, sent, events, disk };
}
test.after(() => services.forEach(s => { s._stopViewChangeTimer(); s._stopNewViewTimer(); }));

function signedPrePrepare(block, { view = 0, sequence = 1, senderId = '1' } = {}) {
    const blockHash = computeBlockHash(block);
    return { type: 'PRE-PREPARE', view, sequence, blockHash, block, senderId,
             signature: sign({ type: 'PRE-PREPARE', view, sequence, blockHash }, senderId) };
}
function signedPrepare(blockHash, senderId, { view = 0, sequence = 1 } = {}) {
    return { type: 'PREPARE', view, sequence, blockHash, senderId, signature: sign({ type: 'PREPARE', view, sequence, blockHash }, senderId) };
}
function plainViewChange(newView, senderId) {
    const payload = { type: 'VIEW-CHANGE', newView, senderId, reason: 'TEST' };
    return { ...payload, checkpoint: null, prepared: null, signature: sign(payload, senderId) };
}
/** NEW-VIEW của `primaryId` cho `newView`, V từ `voters` (VIEW-CHANGE không mang khối nào → O rỗng). */
function newViewFrom(primaryId, newView, voters) {
    const p = makeNode(primaryId);
    for (const id of voters) p.svc.onViewChange(plainViewChange(newView, id), keys[id].publicKey);
    return p.sent.find(m => m.type === 'NEW-VIEW');
}

const X = { index: 1, previousHash: 'G', transactions: [{ hash: 'tx-X' }], timestamp: 1 };
const Y = { index: 1, previousHash: 'G', transactions: [{ hash: 'tx-Y' }], timestamp: 2 };

/** Node '3' đạt PREPARED trên X ở view 0 → khoá X; trả về "đĩa" của nó. */
async function lockedOnX() {
    const n = makeNode('3');
    const pp = signedPrePrepare({ ...X });
    await n.svc.onPrePrepare(pp, keys['1'].publicKey, keys['3'].privateKey);
    n.svc.onPrepare(signedPrepare(pp.blockHash, '2'), keys['2'].publicKey, keys['3'].privateKey);
    assert.ok(n.svc._lock, 'đã khoá X');
    return n;
}

// ─── Tái hiện O-22 và bản sửa ─────────────────────────────────────────────────

test('O-22 (tái hiện): restart KHÔNG có trạng thái lưu → node quên khoá X, bỏ phiếu cho Y ở cùng độ cao', async () => {
    await lockedOnX();
    const fresh = makeNode('3');                                         // restart, không nạp gì
    const nv = newViewFrom('4', 3, ['1', '2']);                           // view 3: Primary '4', O rỗng
    assert.equal(fresh.svc.onNewView(nv, keys['4'].publicKey).accepted, true);
    const r = await fresh.svc.onPrePrepare(signedPrePrepare({ ...Y }, { view: 3, sequence: 1, senderId: '4' }), keys['4'].publicKey, keys['3'].privateKey);
    assert.equal(r.accepted, true, 'node đã quên khoá — đây là lỗ hổng O-22');
});

test('O-22: restart CÓ trạng thái lưu → vẫn khoá X, từ chối Y ở cùng độ cao', async () => {
    const before = await lockedOnX();
    const after = makeNode('3', { restoreFrom: before.disk.state });
    assert.equal(after.svc._lock.blockHash, computeBlockHash(X));
    const nv = newViewFrom('4', 3, ['1', '2']);
    assert.equal(after.svc.onNewView(nv, keys['4'].publicKey).accepted, true);
    const r = await after.svc.onPrePrepare(signedPrePrepare({ ...Y }, { view: 3, sequence: 1, senderId: '4' }), keys['4'].publicKey, keys['3'].privateKey);
    assert.equal(r.reason, 'LOCKED_ON_OTHER_BLOCK');
    // VIEW-CHANGE sau restart vẫn mang prepared cert của X (§4.5.1: tập P)
    const vc = after.svc._buildViewChange(4, 'TEST');
    assert.equal(vc.prepared?.blockHash, computeBlockHash(X));
});

test('O-22: sau restart không ký PREPARE khác digest cho cùng (view, sequence) — tránh thành equivocation', async () => {
    const before = makeNode('3');
    const ppX = signedPrePrepare({ ...X });
    assert.equal((await before.svc.onPrePrepare(ppX, keys['1'].publicKey, keys['3'].privateKey)).accepted, true);

    const ppY = signedPrePrepare({ ...Y });                               // Primary Byzantine gửi Y cùng (0, 1)
    const fresh = makeNode('3');
    assert.equal((await fresh.svc.onPrePrepare(ppY, keys['1'].publicKey, keys['3'].privateKey)).accepted, true,
        'không lưu: node ký PREPARE thứ hai cho (0, 1)');

    const after = makeNode('3', { restoreFrom: before.disk.state });
    const r = await after.svc.onPrePrepare(ppY, keys['1'].publicKey, keys['3'].privateKey);
    assert.equal(r.reason, 'CONFLICTS_WITH_SIGNED_VOTE');
    assert.equal(after.sent.filter(m => m.type === 'PREPARE').length, 0);
});

test('O-22: Primary khởi động lại không đề xuất trùng (view, sequence) đã ký', async () => {
    const before = makeNode('1');
    const m1 = await before.svc.propose({ ...X }, keys['1'].privateKey);
    assert.equal(m1.sequence, 1);
    const after = makeNode('1', { restoreFrom: before.disk.state });
    const m2 = await after.svc.propose({ ...Y }, keys['1'].privateKey);
    assert.equal(m2.sequence, 2, 'sequence nối tiếp phiếu đã ký, không ký lại (0, 1) với khối khác');
});

// ─── Thứ tự ghi / gửi, lỗi ghi ────────────────────────────────────────────────

test('trạng thái được ghi TRƯỚC khi gửi PREPARE và COMMIT', async () => {
    const n = makeNode('3');
    const pp = signedPrePrepare({ ...X });
    await n.svc.onPrePrepare(pp, keys['1'].publicKey, keys['3'].privateKey);
    n.svc.onPrepare(signedPrepare(pp.blockHash, '2'), keys['2'].publicKey, keys['3'].privateKey);
    assert.deepEqual(n.events.filter(e => e !== 'send:VIEW-CHANGE'), ['persist', 'send:PREPARE', 'persist', 'send:COMMIT']);
    assert.equal(n.disk.state.lastSigned.COMMIT.blockHash, pp.blockHash);
    assert.equal(n.disk.state.lock.blockHash, pp.blockHash);
});

test('ghi trạng thái lỗi → phiếu KHÔNG được gửi', async () => {
    const n = makeNode('3', { failPersist: true });
    const r = await n.svc.onPrePrepare(signedPrePrepare({ ...X }), keys['1'].publicKey, keys['3'].privateKey);
    assert.equal(r.reason, 'PERSIST_FAILED');
    assert.equal(n.sent.filter(m => m.type === 'PREPARE').length, 0);
    await assert.rejects(makeNode('1', { failPersist: true }).svc.propose({ ...X }, keys['1'].privateKey), /cannot persist/);
});

test('view và NEW-VIEW được nạp lại: restart ở view 1 nhận PRE-PREPARE view 1 mà không cần lấy lại NEW-VIEW', async () => {
    const before = makeNode('3');
    const nv = newViewFrom('2', 1, ['1', '4']);
    assert.equal(before.svc.onNewView(nv, keys['2'].publicKey).accepted, true);
    assert.equal(before.disk.state.view, 1);
    const after = makeNode('3', { restoreFrom: before.disk.state });
    assert.equal(after.svc.view, 1);
    const r = await after.svc.onPrePrepare(signedPrePrepare({ ...Y }, { view: 1, sequence: 1, senderId: '2' }), keys['2'].publicKey, keys['3'].privateKey);
    assert.equal(r.accepted, true);
});

test('trạng thái của node khác (sai thư mục dữ liệu) bị từ chối khi nạp', () => {
    const other = makeNode('2');
    assert.throws(() => makeNode('3', { restoreFrom: other.svc.getPersistentState() }), /belongs to node 2/);
});
