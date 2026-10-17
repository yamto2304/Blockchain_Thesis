'use strict';
/**
 * 2026-10-17 — Test cho vấn đề B:
 *   B1  lastAppHash nằm trong khối (được ký, được quorum xác nhận); sửa trên đường truyền bị phát hiện
 *       là "hash mismatch" chứ không vu oan được Primary; Primary không né kiểm tra bằng lastAppHash=null
 *   B2  Evidence on-chain tự kiểm chứng: PRIMARY_EQUIVOCATION, BAD_APPHASH; pool → khối → backup verify
 *   B3  (2026-10-18) Không có jail: evidence on-chain chống Primary không làm nó mất lượt (round-robin thuần theo paper)
 * Dùng khóa ECDSA thật (CryptoService), không stub chữ ký.
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const PBFTService = require('../../src/consensus/pbftService');
const CryptoService = require('../../src/service/cryptoService');
const { computeBlockHash } = require('../../src/utils/blockHash');

const crypto = new CryptoService();
const keys = {
    '1': crypto.generateKeyPair(),
    '2': crypto.generateKeyPair(),
    '3': crypto.generateKeyPair(),
    '4': crypto.generateKeyPair(),
};
const pubKeys = new Map(Object.entries(keys).map(([id, k]) => [id, k.publicKey]));
const sign = (obj, id) => crypto.signMessage(JSON.stringify(obj), keys[id].privateKey);

function makeService(nodeId, { blocks = [{ index: 0, appHash: null, evidence: [] }], exec = null } = {}) {
    const blockchain = { blocks };
    const svc = new PBFTService({ nodeId, cryptoService: crypto, totalNodes: 4, blockchain, executionInterface: exec });
    svc.setSigningKey(keys[nodeId].privateKey);
    svc.setPeerPublicKeys(pubKeys);
    const sent = [];
    svc.setCallbacks({ onSendMessage: (m) => sent.push(m) });
    return { svc, sent, blockchain };
}

/** PRE-PREPARE có chữ ký thật của `senderId` cho khối `block` (blockHash = computeBlockHash(block)). */
function signedPrePrepare(block, { view = 0, sequence = 1, senderId = '1' } = {}) {
    const blockHash = computeBlockHash(block);
    const signature = sign({ type: 'PRE-PREPARE', view, sequence, blockHash }, senderId);
    return { type: 'PRE-PREPARE', view, sequence, blockHash, block, senderId, signature };
}

/** Evidence equivocation hợp lệ: offender ký 2 digest khác nhau cho cùng (view, sequence). */
function equivocationEvidence(offender, view, sequence = 1) {
    const mk = (d) => ({ blockHash: d, signature: sign({ type: 'PRE-PREPARE', view, sequence, blockHash: d }, offender) });
    return { type: 'PRIMARY_EQUIVOCATION', offender, view, sequence, a: mk('a'.repeat(64)), b: mk('b'.repeat(64)) };
}

const execOk = { processProposal: async () => ({ valid: true, contractResults: [] }) };
const chainWithAppHash = (appHash) => [{ index: 0, appHash: null, evidence: [] }, { index: 1, appHash, lastAppHash: null, evidence: [] }];

// ─── B1 ───────────────────────────────────────────────────────────────────────

test('B1: lastAppHash tham gia computeBlockHash', () => {
    const a = computeBlockHash({ index: 2, transactions: [], lastAppHash: 'X' });
    const b = computeBlockHash({ index: 2, transactions: [], lastAppHash: 'Y' });
    assert.notEqual(a, b);
});

test('B1: node trung gian sửa block.lastAppHash → "hash mismatch", KHÔNG vu oan Primary (không VIEW-CHANGE)', async () => {
    const { svc, sent } = makeService('2', { blocks: chainWithAppHash('REAL'), exec: execOk });
    const msg = signedPrePrepare({ index: 2, transactions: [], lastAppHash: 'REAL' });
    msg.block.lastAppHash = 'FAKE';                        // sửa trên đường truyền, blockHash + chữ ký giữ nguyên
    const r = await svc.onPrePrepare(msg, keys['1'].publicKey, keys['2'].privateKey);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /hash mismatch/);
    assert.equal(sent.filter(m => m.type === 'VIEW-CHANGE').length, 0);
    assert.equal(svc._appHashSuspects.size, 0);
});

test('B1: Primary gửi lastAppHash=null để né kiểm tra → vẫn APPHASH_DIVERGENCE khi local có appHash', async () => {
    const { svc } = makeService('2', { blocks: chainWithAppHash('REAL'), exec: execOk });
    const r = await svc.onPrePrepare(signedPrePrepare({ index: 2, transactions: [], lastAppHash: null }), keys['1'].publicKey, keys['2'].privateKey);
    assert.equal(r.reason, 'APPHASH_DIVERGENCE');
});

test('B1: lastAppHash đúng → chấp nhận; propose() đưa lastAppHash vào khối trước khi tính hash', async () => {
    const backup = makeService('2', { blocks: chainWithAppHash('REAL'), exec: execOk });
    const r = await backup.svc.onPrePrepare(signedPrePrepare({ index: 2, transactions: [], lastAppHash: 'REAL' }), keys['1'].publicKey, keys['2'].privateKey);
    assert.equal(r.accepted, true);

    const primary = makeService('1', { blocks: chainWithAppHash('REAL') });
    const msg = await primary.svc.propose({ index: 2, transactions: [] }, keys['1'].privateKey, 'REAL');
    assert.equal(msg.block.lastAppHash, 'REAL');
    assert.equal(msg.blockHash, computeBlockHash(msg.block));
});

// ─── B2: equivocation ────────────────────────────────────────────────────────

test('B2: 2 PRE-PREPARE có chữ ký khác digest → evidence PRIMARY_EQUIVOCATION vào pool + gossip', async () => {
    const { svc, sent } = makeService('2');
    await svc.onPrePrepare(signedPrePrepare({ index: 1, transactions: [], timestamp: 1 }), keys['1'].publicKey, keys['2'].privateKey);
    const r = await svc.onPrePrepare(signedPrePrepare({ index: 1, transactions: [], timestamp: 2 }), keys['1'].publicKey, keys['2'].privateKey);
    assert.equal(r.reason, 'PRIMARY_EQUIVOCATION');
    assert.equal(svc._evidencePool.size, 1);
    const ev = [...svc._evidencePool.values()][0];
    assert.equal(ev.type, 'PRIMARY_EQUIVOCATION');
    assert.equal(ev.offender, '1');
    assert.equal(svc._verifyEvidence(ev).ok, true);
    assert.ok(sent.some(m => m.type === 'EVIDENCE'));
});

test('B2: evidence giả (chữ ký không phải của offender / offender không phải Primary) bị từ chối', () => {
    const { svc } = makeService('3');
    const forged = equivocationEvidence('1', 0);
    forged.b.signature = sign({ type: 'PRE-PREPARE', view: 0, sequence: 1, blockHash: forged.b.blockHash }, '2');
    assert.equal(svc.onEvidence({ type: 'EVIDENCE', evidence: forged }).accepted, false);

    const notPrimary = equivocationEvidence('2', 0);   // '2' không phải Primary của view 0
    assert.equal(svc.onEvidence({ type: 'EVIDENCE', evidence: notPrimary }).accepted, false);

    assert.equal(svc.onEvidence({ type: 'EVIDENCE', evidence: equivocationEvidence('1', 0) }).accepted, true);
    assert.equal(svc.onEvidence({ type: 'EVIDENCE', evidence: equivocationEvidence('1', 0) }).accepted, false, 'trùng → bỏ qua');
});

// ─── B2: BAD_APPHASH ─────────────────────────────────────────────────────────

test('B2: PRE-PREPARE lệch appHash → evidence BAD_APPHASH khi khối cùng độ cao commit với lastAppHash khác', async () => {
    const { svc, blockchain } = makeService('2', { blocks: chainWithAppHash('REAL'), exec: execOk });
    await svc.onPrePrepare(signedPrePrepare({ index: 2, transactions: [], lastAppHash: 'CORRUPT' }), keys['1'].publicKey, keys['2'].privateKey);
    assert.equal(svc._appHashSuspects.size, 1);

    svc._promoteAppHashSuspects();                         // khối 2 chưa commit → chưa thành evidence
    assert.equal(svc._evidencePool.size, 0);

    blockchain.blocks.push({ index: 2, lastAppHash: 'REAL', appHash: 'NEXT', evidence: [] }); // commit ở view sau
    svc._promoteAppHashSuspects();
    assert.equal(svc._evidencePool.size, 1);
    const ev = [...svc._evidencePool.values()][0];
    assert.equal(ev.type, 'BAD_APPHASH');
    assert.equal(ev.offender, '1');
});

test('B2: node có state HỎNG không vu oan được Primary lành mạnh (khối commit cùng lastAppHash)', async () => {
    const { svc, blockchain } = makeService('3', { blocks: chainWithAppHash('CORRUPTED_LOCAL'), exec: execOk });
    await svc.onPrePrepare(signedPrePrepare({ index: 2, transactions: [], lastAppHash: 'REAL' }), keys['1'].publicKey, keys['3'].privateKey);
    assert.equal(svc._appHashSuspects.size, 1);
    blockchain.blocks.push({ index: 2, lastAppHash: 'REAL', appHash: 'NEXT', evidence: [] });
    svc._promoteAppHashSuspects();
    assert.equal(svc._evidencePool.size, 0);
});

// ─── B2: evidence trong khối ─────────────────────────────────────────────────

test('B2: Primary đưa evidence trong pool vào khối; backup verify và chấp nhận', async () => {
    const ev = equivocationEvidence('4', 3);               // '4' là Primary của view 3
    const primary = makeService('1');
    assert.equal(primary.svc.onEvidence({ type: 'EVIDENCE', evidence: ev }).accepted, true);
    const msg = await primary.svc.propose({ index: 1, transactions: [] }, keys['1'].privateKey, null);
    assert.equal(msg.block.evidence.length, 1);

    const backup = makeService('2');
    const r = await backup.svc.onPrePrepare(msg, keys['1'].publicKey, keys['2'].privateKey);
    assert.equal(r.accepted, true);
});

test('B2: backup từ chối khối chứa evidence không hợp lệ hoặc đã có trên chuỗi', async () => {
    const bad = equivocationEvidence('4', 3);
    bad.a.signature = bad.b.signature;                     // chữ ký không khớp digest a
    const backup = makeService('2');
    const r1 = await backup.svc.onPrePrepare(signedPrePrepare({ index: 1, transactions: [], evidence: [bad] }), keys['1'].publicKey, keys['2'].privateKey);
    assert.match(r1.reason, /INVALID_EVIDENCE/);

    const ev = equivocationEvidence('4', 3);
    const onChain = makeService('2', { blocks: [{ index: 0, evidence: [] }, { index: 1, evidence: [ev] }] });
    const r2 = await onChain.svc.onPrePrepare(
        signedPrePrepare({ index: 2, transactions: [], evidence: [ev] }, { sequence: 2 }), keys['1'].publicKey, keys['2'].privateKey);
    assert.match(r2.reason, /duplicate evidence/);
    // pool cũng không đưa lại evidence đã lên chuỗi
    onChain.svc._evidencePool.set(onChain.svc._evidenceId(ev), ev);
    assert.equal(onChain.svc._selectEvidenceForBlock().length, 0);
});

// ─── B3: không có jail (2026-10-18) ─────────────────────────────────────────

function chainWithEvidenceAgainst(offender, evidenceHeight, tipHeight) {
    const blocks = [];
    for (let i = 0; i <= tipHeight; i++) {
        blocks.push({ index: i, evidence: i === evidenceHeight ? [{ type: 'PRIMARY_EQUIVOCATION', offender, view: 0, sequence: i }] : [] });
    }
    return blocks;
}

test('B3: evidence on-chain chống Primary không làm nó mất lượt — round-robin thuần theo paper', () => {
    const chain = () => chainWithEvidenceAgainst('1', 1, 3);
    // Primary '1' vẫn phát heartbeat
    const self = makeService('1', { blocks: chain() });
    self.svc.sendHeartbeat();
    assert.equal(self.sent.filter(m => m.type === 'HEARTBEAT').length, 1);
    // backup vẫn nhận heartbeat của nó
    const backup = makeService('2', { blocks: chain() });
    const payload = { type: 'HEARTBEAT', view: 0, sequence: 0, senderId: '1', timestamp: Date.now() };
    const r = backup.svc.onHeartbeat({ ...payload, signature: sign(payload, '1') }, keys['1'].publicKey);
    assert.equal(r.accepted, true);
    // thứ tự Primary không đổi
    for (let v = 0; v < 8; v++) assert.equal(backup.svc._computePrimary(v), v % 4);
});
