'use strict';
/**
 * v3.1 (O-18) — NEW-VIEW theo Castro & Liskov 1999 (docs/refer-docs/bfs.pdf):
 *   §4.4   Primary của v+1 gom 2f VIEW-CHANGE của node khác + của chính nó thành V, tính O, gửi NEW-VIEW.
 *          Backup chấp nhận khi chữ ký đúng, mọi VIEW-CHANGE trong V hợp lệ, và O khớp O tự tính lại.
 *          VIEW-CHANGE mang checkpoint (n, C) = khối cuối đã commit + commitProofs.
 *   §4.5.1 Không nhận PRE-PREPARE của view v' > 0 khi chưa có NEW-VIEW cho v'.
 *   §4.5.2 Đủ 2f+1 VIEW-CHANGE mà hết T chưa có NEW-VIEW → VIEW-CHANGE cho v+2.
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
function makeService(nodeId, blocks = [GENESIS]) {
    const svc = new PBFTService({ nodeId, cryptoService: crypto, totalNodes: 4, blockchain: { blocks: blocks.map(b => JSON.parse(JSON.stringify(b))) } });
    svc.setSigningKey(keys[nodeId].privateKey);
    svc.setPeerPublicKeys(pubKeys);
    const sent = [];
    svc.setCallbacks({ onSendMessage: (m) => sent.push(m) });
    services.push(svc);
    return { svc, sent };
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
/** Prepared cert hợp lệ (PRE-PREPARE của primary view `view` + 2 PREPARE). */
function certFor(block, view, sequence) {
    const blockHash = computeBlockHash(block);
    const primaryId = IDS[view % 4];
    return {
        view, sequence, blockHash, block,
        prePrepare: { senderId: primaryId, signature: sign({ type: 'PRE-PREPARE', view, sequence, blockHash }, primaryId) },
        prepares: IDS.filter(id => id !== primaryId).slice(0, 2)
            .map(id => ({ senderId: id, signature: sign({ type: 'PREPARE', view, sequence, blockHash }, id) })),
    };
}
/** Khối đã commit kèm commitProofs của `signers` (dùng làm checkpoint). */
function committedBlock(index, previousHash, { view = 0, sequence = index, signers = ['1', '2', '3'] } = {}) {
    const b = { index, previousHash, transactions: [{ hash: `tx-c${index}` }], timestamp: 100 + index, view, sequence, evidence: [] };
    b.hash = computeBlockHash(b);
    b.commitProofs = signers.map(id => ({ nodeId: id, signature: sign({ type: 'COMMIT', view, sequence, blockHash: b.hash }, id) }));
    return b;
}
/** VIEW-CHANGE có chữ ký do chính service của node `id` tạo (đúng định dạng thật). */
function vcFrom(id, newView, blocks = [GENESIS]) {
    return makeService(id, blocks).svc._buildViewChange(newView, 'TEST');
}
/** Primary `primaryId` nhận `vcs` → NEW-VIEW. */
function newViewFrom(primaryId, newView, vcs, blocks = [GENESIS]) {
    const p = makeService(primaryId, blocks);
    for (const vc of vcs) p.svc.onViewChange(vc, keys[vc.senderId].publicKey);
    return { ...p, nv: p.sent.find(m => m.type === 'NEW-VIEW' && m.newView === newView) };
}
/** Primary ký lại NEW-VIEW đã bị sửa (mô phỏng Primary Byzantine). */
function resign(nv, svc) {
    const m = JSON.parse(JSON.stringify(nv));
    m.signature = sign(svc._newViewPayload(m), m.senderId);
    return m;
}

const X = { index: 1, previousHash: 'G', transactions: [{ hash: 'tx-X' }], timestamp: 1 };
const Y = { index: 1, previousHash: 'G', transactions: [{ hash: 'tx-Y' }], timestamp: 2 };

// ─── §4.4: Primary gửi NEW-VIEW, backup vào view qua NEW-VIEW ─────────────────

test('§4.4: Primary của v+1 có 2f VIEW-CHANGE của node khác → gửi NEW-VIEW (V gồm cả VIEW-CHANGE của nó) và vào view', () => {
    const { svc, nv } = newViewFrom('2', 1, [vcFrom('3', 1), vcFrom('4', 1)]);
    assert.ok(nv, 'phải gửi NEW-VIEW');
    assert.equal(svc.view, 1);
    assert.deepEqual(nv.viewChanges.map(v => v.senderId).sort(), ['2', '3', '4'], 'V có VIEW-CHANGE của Primary ("or would have sent")');
    assert.equal(nv.o, null, 'không có khối PREPARED → O rỗng');
});

test('§4.4: backup đủ 2f+1 VIEW-CHANGE nhưng CHƯA vào view; vào view khi nhận NEW-VIEW hợp lệ', () => {
    const { svc } = makeService('3');
    for (const id of ['1', '4']) svc.onViewChange(vcFrom(id, 1), keys[id].publicKey);
    svc.startViewChange(undefined, 1, 'TEST');
    assert.equal(svc.viewChangeVotes.get(1).size, 3);
    assert.equal(svc.view, 0, 'chờ NEW-VIEW');
    const { nv } = newViewFrom('2', 1, [vcFrom('1', 1), vcFrom('4', 1)]);
    const r = svc.onNewView(nv, keys['2'].publicKey);
    assert.equal(r.accepted, true);
    assert.equal(svc.view, 1);
});

test('§4.4: node không gửi VIEW-CHANGE (lỡ phiếu) vẫn vào view nhờ V trong NEW-VIEW', () => {
    const { svc } = makeService('1');
    const { nv } = newViewFrom('2', 1, [vcFrom('3', 1), vcFrom('4', 1)]);
    assert.equal(svc.onNewView(nv, keys['2'].publicKey).accepted, true);
    assert.equal(svc.view, 1);
});

// ─── NEW-VIEW giả / sai ───────────────────────────────────────────────────────

test('NEW-VIEW từ node không phải Primary của view đó bị từ chối', () => {
    const { nv } = newViewFrom('2', 1, [vcFrom('3', 1), vcFrom('4', 1)]);
    const forged = { ...JSON.parse(JSON.stringify(nv)), senderId: '3' };
    forged.signature = sign(makeService('1').svc._newViewPayload(forged), '3');
    const r = makeService('1').svc.onNewView(forged, keys['3'].publicKey);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /not primary/);
});

test('NEW-VIEW Primary tự dựng với V < 2f+1 (tấn công liveness) bị từ chối', () => {
    const { svc, nv } = newViewFrom('2', 1, [vcFrom('3', 1), vcFrom('4', 1)]);
    const short = JSON.parse(JSON.stringify(nv));
    short.viewChanges = short.viewChanges.filter(v => v.senderId === '2' || v.senderId === '3');
    const r = makeService('1').svc.onNewView(resign(short, svc), keys['2'].publicKey);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /need 3/);
});

test('NEW-VIEW có VIEW-CHANGE giả mạo hoặc trùng người gửi trong V bị từ chối', () => {
    const { svc, nv } = newViewFrom('2', 1, [vcFrom('3', 1), vcFrom('4', 1)]);
    const fake = JSON.parse(JSON.stringify(nv));
    fake.viewChanges.find(v => v.senderId === '4').reason = 'EDITED';
    const r1 = makeService('1').svc.onNewView(resign(fake, svc), keys['2'].publicKey);
    assert.equal(r1.accepted, false);
    assert.match(r1.reason, /invalid VIEW-CHANGE from 4/);

    const dup = JSON.parse(JSON.stringify(nv));
    dup.viewChanges = [...dup.viewChanges.filter(v => v.senderId !== '4'), dup.viewChanges.find(v => v.senderId === '3')];
    const r2 = makeService('1').svc.onNewView(resign(dup, svc), keys['2'].publicKey);
    assert.equal(r2.accepted, false);
    assert.match(r2.reason, /duplicate/);
});

test('NEW-VIEW bị sửa trên đường truyền (không ký lại) → chữ ký Primary sai', () => {
    const { nv } = newViewFrom('2', 1, [vcFrom('3', 1), vcFrom('4', 1)]);
    const tampered = JSON.parse(JSON.stringify(nv));
    tampered.viewChanges = tampered.viewChanges.slice(0, 2);
    const r = makeService('1').svc.onNewView(tampered, keys['2'].publicKey);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /invalid signature/);
});

// ─── O: backup tự tính lại ────────────────────────────────────────────────────

async function lockedOnX(nodeId) {
    const node = makeService(nodeId);
    const pp = signedPrePrepare({ ...X });
    await node.svc.onPrePrepare(pp, keys['1'].publicKey, keys[nodeId].privateKey);
    const other = nodeId === '2' ? '4' : '2';
    node.svc.onPrepare(signedPrepare(pp.blockHash, other), keys[other].publicKey, keys[nodeId].privateKey);
    assert.ok(node.svc._lock);
    return { ...node, xHash: pp.blockHash };
}

test('§4.4: Primary Byzantine giấu khối đã PREPARED (O rỗng trong khi V có cert) → NEW_VIEW_O_MISMATCH', async () => {
    const locked = await lockedOnX('3');
    const { svc, nv } = newViewFrom('2', 1, [locked.svc._buildViewChange(1, 'TEST'), vcFrom('4', 1)]);
    assert.equal(nv.o.blockHash, locked.xHash, 'Primary trung thực: O = X');

    const hidden = JSON.parse(JSON.stringify(nv));
    hidden.o = null;
    const r = makeService('1').svc.onNewView(resign(hidden, svc), keys['2'].publicKey);
    assert.equal(r.accepted, false);
    assert.equal(r.reason, 'NEW_VIEW_O_MISMATCH');

    const swapped = JSON.parse(JSON.stringify(nv));
    swapped.o = { ...swapped.o, blockHash: computeBlockHash(Y) };
    assert.equal(makeService('1').svc.onNewView(resign(swapped, svc), keys['2'].publicKey).reason, 'NEW_VIEW_O_MISMATCH');
});

test('§4.4: backup KHÔNG khoá vẫn phát hiện Primary đề xuất khối khác O → NEW_VIEW_O_VIOLATION', async () => {
    const locked = await lockedOnX('3');
    const { nv } = newViewFrom('2', 1, [locked.svc._buildViewChange(1, 'TEST'), vcFrom('4', 1)]);
    const backup = makeService('1');                       // chưa từng thấy X, không khoá gì
    assert.equal(backup.svc.onNewView(nv, keys['2'].publicKey).accepted, true);
    const r = await backup.svc.onPrePrepare(signedPrePrepare({ ...Y }, { view: 1, sequence: 1, senderId: '2' }), keys['2'].publicKey, keys['1'].privateKey);
    assert.equal(r.reason, 'NEW_VIEW_O_VIOLATION');
    assert.ok(backup.sent.some(m => m.type === 'VIEW-CHANGE' && m.newView === 2), 'bỏ phiếu đổi view ngay');

    const ok = await makeService('4').svc.onNewView(nv, keys['2'].publicKey);
    assert.equal(ok.accepted, true);
});

test('§4.4: O chọn cert có view CAO NHẤT ở độ cao min-s+1', () => {
    const lowX = certFor({ ...X }, 0, 1);
    const highY = certFor({ ...Y }, 1, 2);
    const vcs = [{ prepared: lowX, checkpoint: null }, { prepared: highY, checkpoint: null }, { prepared: null, checkpoint: null }];
    const { o, minS } = makeService('1').svc._computeNewViewO(vcs);
    assert.equal(minS, 0);
    assert.equal(o.blockHash, highY.blockHash);
});

// ─── checkpoint (n, C) ────────────────────────────────────────────────────────

const B1 = committedBlock(1, 'G');

test('checkpoint: VIEW-CHANGE mang khối cuối đã commit; commitProofs < q hoặc khối bị sửa → VIEW-CHANGE bị từ chối', () => {
    const vc = vcFrom('3', 1, [GENESIS, B1]);
    assert.equal(vc.checkpoint.index, 1);
    const { svc } = makeService('2');
    assert.equal(svc.onViewChange(vc, keys['3'].publicKey).accepted, true);

    const weak = makeService('3', [GENESIS, committedBlock(1, 'G', { signers: ['1', '3'] })]).svc._buildViewChange(1, 'TEST');
    const r = makeService('2').svc.onViewChange(weak, keys['3'].publicKey);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /commit proofs/);

    // Byzantine tự nâng độ cao checkpoint (ký đúng payload của nó) — hash không khớp nội dung
    const liar = makeService('3', [GENESIS, { ...B1, index: 50 }]).svc._buildViewChange(1, 'TEST');
    assert.match(makeService('2').svc.onViewChange(liar, keys['3'].publicKey).reason, /does not match/);
});

test('checkpoint: cert ở độ cao ≤ min-s bị bỏ qua — khối cũ đã nằm dưới checkpoint không được đề xuất lại', () => {
    const staleZ = certFor({ index: 1, previousHash: 'G', transactions: [{ hash: 'tx-Z' }], timestamp: 3 }, 0, 1);
    const vcs = [{ checkpoint: null, prepared: staleZ }, { checkpoint: B1, prepared: null }, { checkpoint: null, prepared: null }];
    const { o, minS } = makeService('1').svc._computeNewViewO(vcs);
    assert.equal(minS, 1);
    assert.equal(o, null);
});

test('checkpoint: Primary thấp hơn min-s không đề xuất, đồng bộ trước', async () => {
    const p = makeService('2');   // chuỗi chỉ có genesis
    let needSync = 0;
    p.svc.setCallbacks({ onNeedSync: () => { needSync++; } });
    p.svc.onViewChange(vcFrom('3', 1, [GENESIS, B1]), keys['3'].publicKey);
    p.svc.onViewChange(vcFrom('4', 1, [GENESIS, B1]), keys['4'].publicKey);
    assert.equal(p.svc.view, 1);
    assert.ok(needSync >= 1);
    await assert.rejects(p.svc.propose({ index: 1, previousHash: 'G', transactions: [], timestamp: 5 }, keys['2'].privateKey), /below NEW-VIEW checkpoint/);
});

test('NEW-VIEW gửi mỗi khối một bản (checkpoint/prepared trùng nhau gộp theo hash) và mở gói lại đúng', async () => {
    const locked = await lockedOnX('3');
    const { svc, nv } = newViewFrom('2', 1, [locked.svc._buildViewChange(1, 'TEST'), vcFrom('4', 1, [GENESIS, B1]), vcFrom('1', 1, [GENESIS, B1])], [GENESIS, B1]);
    assert.equal(Object.keys(nv.checkpoints).length, 1);
    const unpacked = svc._unpackNewView(nv);
    for (const vc of unpacked) assert.equal(svc._verifyViewChange(vc, 1).ok, true);
});

// ─── §4.5.1 / §4.5.2 ──────────────────────────────────────────────────────────

test('§4.5.1: PRE-PREPARE của view mới đến trước NEW-VIEW được giữ lại, xử lý sau khi nhận NEW-VIEW', async () => {
    const backup = makeService('3');
    const pp = signedPrePrepare({ ...Y }, { view: 1, sequence: 1, senderId: '2' });
    const early = await backup.svc.onPrePrepare(pp, keys['2'].publicKey, keys['3'].privateKey);
    assert.equal(early.accepted, false);
    assert.equal(backup.svc.view, 0);
    const { nv } = newViewFrom('2', 1, [vcFrom('1', 1), vcFrom('4', 1)]);
    backup.svc.onNewView(nv, keys['2'].publicKey);
    await new Promise(r => setImmediate(r));
    assert.ok(backup.sent.some(m => m.type === 'PREPARE' && m.view === 1), 'PRE-PREPARE đã buffer được chấp nhận sau NEW-VIEW');
});

test('§4.5.1: ở view > 0 không có NEW-VIEW thì không nhận PRE-PREPARE', async () => {
    const { svc } = makeService('3');
    svc.view = 1; // giả lập node ở view 1 mà không có NEW-VIEW
    const r = await svc.onPrePrepare(signedPrePrepare({ ...Y }, { view: 1, sequence: 1, senderId: '2' }), keys['2'].publicKey, keys['3'].privateKey);
    assert.match(r.reason, /NO_NEW_VIEW/);
});

test('§4.5.2: đủ 2f+1 VIEW-CHANGE mà hết T chưa có NEW-VIEW → VIEW-CHANGE cho v+2', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { svc, sent } = makeService('3');
    for (const id of ['1', '4']) svc.onViewChange(vcFrom(id, 1), keys[id].publicKey);
    svc.startViewChange(undefined, 1, 'TEST');
    assert.equal(sent.filter(m => m.type === 'VIEW-CHANGE' && m.newView === 2).length, 0);
    t.mock.timers.tick(svc.viewTimeout);
    assert.equal(sent.filter(m => m.type === 'VIEW-CHANGE' && m.newView === 2).length, 1);
    assert.equal(svc.view, 0);
});
