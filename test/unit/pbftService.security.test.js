'use strict';
/**
 * 2026-10-17 — Test cho các bản sửa bảo mật và tính đúng đắn:
 *   E1/E3  : xác thực chặt thông điệp đồng thuận (VIEW-CHANGE ký kèm reason, HEARTBEAT ký kèm timestamp,
 *            từ chối sender lạ / thiếu khóa / không phải Primary)
 *   PBFT   : phát hiện equivocation, chỉ đếm phiếu khớp digest, block.hash = digest PBFT
 *   L1     : mempool loại trùng + từ chối TX đã commit, Merkle proof cho lá lẻ, đồng bộ chuỗi PBFT
 *   TX pin : chữ ký bao phủ batteryData (2026-10-18: test L3 chuyển sang smartContractEngine.batteryTx.test.js — C5)
 *
 * Dùng khóa ECDSA secp256k1 thật (CryptoService), không stub.
 */
process.env.BENCHMARK = '1'; // tắt logInfo cho output test gọn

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
const sign = (obj, id) => crypto.signMessage(JSON.stringify(obj), keys[id].privateKey);

function makeService(nodeId, extra = {}) {
    const svc = new PBFTService({ nodeId, cryptoService: crypto, totalNodes: 4, ...extra });
    svc.setSigningKey(keys[nodeId].privateKey);
    return svc;
}

// ─── E1: VIEW-CHANGE ──────────────────────────────────────────────────────────

test('E1: VIEW-CHANGE không chữ ký bị từ chối (đã bỏ trust-fallback)', () => {
    const svc = makeService('2');
    const r = svc.onViewChange({ type: 'VIEW-CHANGE', newView: 1, senderId: '3', reason: null, signature: null }, keys['3'].publicKey);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /missing signature/);
    assert.equal(svc.viewChangeVotes.get(1), undefined);
});

test('E1: VIEW-CHANGE có chữ ký hợp lệ (kèm reason) được đếm; sửa reason trên đường truyền → chữ ký sai', () => {
    const svc = makeService('2');
    const payload = { type: 'VIEW-CHANGE', newView: 1, senderId: '3', reason: 'APPHASH_DIVERGENCE' };
    const ok = svc.onViewChange({ ...payload, signature: sign(payload, '3') }, keys['3'].publicKey);
    assert.equal(ok.accepted, true);
    assert.equal(svc.viewChangeVotes.get(1).size, 1);

    const tampered = svc.onViewChange({ ...payload, senderId: '4', reason: 'ROUND_TIMEOUT', signature: sign({ ...payload, senderId: '4' }, '4') }, keys['4'].publicKey);
    assert.equal(tampered.accepted, false, 'reason bị sửa sau khi ký phải làm chữ ký mất hiệu lực');
});

test('E1: startViewChange tự ký bằng khóa đã gắn (setSigningKey), payload gồm reason', () => {
    const sent = [];
    const svc = makeService('2');
    svc.setCallbacks({ onSendMessage: (m) => sent.push(m) });
    svc.startViewChange(undefined, 1, 'WATCHDOG_SILENCE');
    const vc = sent.find(m => m.type === 'VIEW-CHANGE');
    assert.ok(vc.signature, 'VIEW-CHANGE do watchdog/timer sinh ra phải có chữ ký');
    const payload = JSON.stringify({ type: 'VIEW-CHANGE', newView: 1, senderId: '2', reason: 'WATCHDOG_SILENCE' });
    assert.equal(crypto.verifyMessage(payload, vc.signature, keys['2'].publicKey), true);
    assert.equal(svc.viewChangeVotes.get(1).size, 1, 'phiếu của chính node vẫn được đếm');
});

test('E1: 3 VIEW-CHANGE giả mạo (không chữ ký) từ 1 kẻ tấn công KHÔNG ép được đổi view', () => {
    const svc = makeService('2');
    for (const fakeSender of ['1', '3', '4']) {
        svc.onViewChange({ type: 'VIEW-CHANGE', newView: 1, senderId: fakeSender, reason: null, signature: null }, null);
    }
    assert.equal(svc.view, 0);
});

// ─── E1: Sybil / thiếu khóa / non-primary ─────────────────────────────────────

test('Sybil: PREPARE từ sender không thuộc KNOWN_VALIDATORS bị từ chối', () => {
    const svc = makeService('2');
    const r = svc.onPrepare({ type: 'PREPARE', view: 0, sequence: 1, blockHash: 'h', senderId: '99', signature: 'x' }, keys['3'].publicKey);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /not a known validator/);
});

test('E1: PREPARE từ validator nhưng chưa có public key bị từ chối (strict mode)', () => {
    const svc = makeService('2');
    const r = svc.onPrepare({ type: 'PREPARE', view: 0, sequence: 1, blockHash: 'h', senderId: '3', signature: 'x' }, null);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /missing sender public key/);
});

test('PRE-PREPARE từ node không phải Primary của view bị từ chối', async () => {
    const svc = makeService('3');
    const block = { index: 1, transactions: [], contractResults: [] };
    const blockHash = computeBlockHash(block);
    const payload = { type: 'PRE-PREPARE', view: 0, sequence: 1, blockHash };
    const r = await svc.onPrePrepare({ ...payload, block, senderId: '2', signature: sign(payload, '2'), lastAppHash: null }, keys['2'].publicKey, keys['3'].privateKey);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /non-primary/);
});

// ─── Equivocation + phiếu khớp digest ─────────────────────────────────────────

test('Equivocation: Primary gửi 2 digest khác nhau cho cùng (view, seq) → phát hiện + bỏ phiếu VIEW-CHANGE', async () => {
    const sent = [];
    const svc = makeService('2');
    svc.setCallbacks({ onSendMessage: (m) => sent.push(m) });

    const mk = (txs) => {
        const block = { index: 1, transactions: txs, contractResults: [] };
        const blockHash = computeBlockHash(block);
        const payload = { type: 'PRE-PREPARE', view: 0, sequence: 1, blockHash };
        return { ...payload, block, senderId: '1', signature: sign(payload, '1'), lastAppHash: null };
    };
    const first = await svc.onPrePrepare(mk([]), keys['1'].publicKey, keys['2'].privateKey);
    assert.equal(first.accepted, true);
    const second = await svc.onPrePrepare(mk([{ hash: 'other' }]), keys['1'].publicKey, keys['2'].privateKey);
    assert.equal(second.accepted, false);
    assert.equal(second.reason, 'PRIMARY_EQUIVOCATION');
    assert.ok(sent.some(m => m.type === 'VIEW-CHANGE' && m.reason === 'PRIMARY_EQUIVOCATION'));
});

test('PREPARE mang blockHash khác khối đã chấp nhận KHÔNG được tính vào quorum', async () => {
    const sent = [];
    const svc = makeService('2');
    svc.setCallbacks({ onSendMessage: (m) => sent.push(m) });

    const block = { index: 1, transactions: [], contractResults: [] };
    const blockHash = computeBlockHash(block);
    const pp = { type: 'PRE-PREPARE', view: 0, sequence: 1, blockHash };
    await svc.onPrePrepare({ ...pp, block, senderId: '1', signature: sign(pp, '1'), lastAppHash: null }, keys['1'].publicKey, keys['2'].privateKey);
    // Hiện có 2 phiếu PREPARE khớp digest (Primary '1' ngầm định + chính node '2') = 0.5 < 2/3

    const wrong = { type: 'PREPARE', view: 0, sequence: 1, blockHash: 'DIFFERENT_DIGEST' };
    const r = svc.onPrepare({ ...wrong, senderId: '3', signature: sign(wrong, '3') }, keys['3'].publicKey, keys['2'].privateKey);
    assert.equal(r.accepted, true);
    assert.equal(r.prepared, false, 'phiếu sai digest không được góp vào quorum');

    const right = { type: 'PREPARE', view: 0, sequence: 1, blockHash };
    const r2 = svc.onPrepare({ ...right, senderId: '4', signature: sign(right, '4') }, keys['4'].publicKey, keys['2'].privateKey);
    assert.equal(r2.prepared, true, 'phiếu đúng digest thứ 3 → PREPARED');
    assert.equal(r2.commit.blockHash, blockHash);
});

test('block.hash được gán bằng digest PBFT (computeBlockHash) ở cả primary lẫn backup', async () => {
    const primary = makeService('1');
    const sent = [];
    primary.setCallbacks({ onSendMessage: (m) => sent.push(m) });
    const block = { index: 1, previousHash: 'p', transactions: [], timestamp: 123 };
    const msg = await primary.propose(block);
    assert.equal(block.hash, msg.blockHash);
    assert.equal(block.hash, computeBlockHash(block));

    const backup = makeService('2');
    const received = JSON.parse(JSON.stringify(msg));
    received.block.hash = 'POW_OR_FORGED_HASH';
    const r = await backup.onPrePrepare(received, keys['1'].publicKey, keys['2'].privateKey);
    assert.equal(r.accepted, true);
    assert.equal(backup.pendingBlock.hash, msg.blockHash, 'backup ghi đè block.hash bằng digest đã kiểm chứng');
});

// ─── HEARTBEAT ────────────────────────────────────────────────────────────────

test('HEARTBEAT: chữ ký bao phủ timestamp — sửa timestamp để phát lại → bị từ chối', () => {
    const svc = makeService('2');
    const now = Date.now();
    const payload = { type: 'HEARTBEAT', view: 0, sequence: 0, senderId: '1', timestamp: now };
    const ok = svc.onHeartbeat({ ...payload, signature: sign(payload, '1') }, keys['1'].publicKey);
    assert.equal(ok.accepted, true);

    const replay = svc.onHeartbeat({ ...payload, timestamp: now + 5, signature: sign(payload, '1') }, keys['1'].publicKey);
    assert.equal(replay.accepted, false);
    assert.match(replay.reason, /invalid signature/);
});

test('HEARTBEAT: heartbeat quá cũ (dù chữ ký đúng) bị từ chối', () => {
    const svc = makeService('2');
    const old = Date.now() - 10 * 60 * 1000;
    const payload = { type: 'HEARTBEAT', view: 0, sequence: 0, senderId: '1', timestamp: old };
    const r = svc.onHeartbeat({ ...payload, signature: sign(payload, '1') }, keys['1'].publicKey);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /Stale/);
});

test('HEARTBEAT: không chữ ký / thiếu khóa bị từ chối (đã bỏ trust-fallback)', () => {
    const svc = makeService('2');
    const r = svc.onHeartbeat({ type: 'HEARTBEAT', view: 0, sequence: 0, senderId: '1', timestamp: Date.now(), signature: null }, null);
    assert.equal(r.accepted, false);
});

// ─── L1: mempool, Merkle, đồng bộ PBFT ────────────────────────────────────────

test('Mempool: loại trùng theo hash và từ chối TX đã commit', async () => {
    const SortedMempool = require('../../src/core/sortedMempool');
    const mp = new SortedMempool();
    const committed = new Set(['H_COMMITTED']);
    mp.setCommittedTxChecker((h) => committed.has(h));

    const tx = { hash: 'H1', from: 'a', to: 'b', amount: 1, timestamp: 1 };
    assert.equal((await mp.addTransactionInternal(tx, false)).success, true);
    const dup = await mp.addTransactionInternal({ ...tx }, false);
    assert.equal(dup.duplicate, true);
    assert.equal(mp.sortedTransactions.length, 1, 'mảng sắp xếp không còn bị chèn bản trùng');

    const r = await mp.addTransactionInternal({ ...tx, hash: 'H_COMMITTED' }, false);
    assert.equal(r.success, false);

    await mp.removeMinedTransactions(['H1']);
    assert.equal(mp.transactions.size, 0);
    assert.equal(mp.sortedTransactions.length, 0);
});

test('Blockchain.hasTransaction cập nhật theo chuỗi (nối thêm và thay chuỗi)', async () => {
    const Blockchain = require('../../src/core/blockchain');
    const bc = new Blockchain();
    bc.blocks = [{ index: 0, transactions: [] }];
    assert.equal(bc.hasTransaction('T1'), false);
    bc.blocks.push({ index: 1, transactions: [{ hash: 'T1' }] });
    assert.equal(bc.hasTransaction('T1'), true);
    // 2026-10-17: replaceChain đã bỏ (sync chỉ nối thêm — xem blockchain.sync.test.js); thay mảng trực tiếp
    // vẫn phải làm chỉ mục được dựng lại (đường khôi phục từ storage gán this.blocks)
    bc.blocks = [{ index: 0, transactions: [{ hash: 'T2' }] }];
    assert.equal(bc.hasTransaction('T1'), false);
    assert.equal(bc.hasTransaction('T2'), true);
});

test('Merkle proof cho lá lẻ khớp merkleRoot của khối', () => {
    const { Block } = require('../../src/core/block');
    const { getMerkleProof, verifyMerkleProof } = require('../../src/core/merkle');
    for (const n of [1, 3, 5, 6, 7]) {
        const block = new Block();
        block.setTransactions(Array.from({ length: n }, (_, i) => ({ id: i })));
        for (let i = 0; i < n; i++) {
            const proof = getMerkleProof(block.transactions, i);
            assert.equal(verifyMerkleProof(block.transactions[i], proof, block.merkleRoot), true, `n=${n}, i=${i}`);
        }
    }
});

test('validatePeerBlocksPBFT chấp nhận khối PBFT có block.hash = digest và ≥2f+1 COMMIT hợp lệ', () => {
    const Blockchain = require('../../src/core/blockchain');
    const bc = new Blockchain();
    const genesis = { index: 0, previousHash: '0000000000000000', hash: 'GENESIS', transactions: [] };
    const block = { index: 1, previousHash: 'GENESIS', merkleRoot: '', timestamp: 1, transactions: [], view: 0, sequence: 1 };
    block.hash = computeBlockHash(block);
    const commit = { type: 'COMMIT', view: 0, sequence: 1, blockHash: block.hash };
    block.commitProofs = ['1', '2', '3'].map(id => ({ nodeId: id, signature: sign(commit, id) }));
    const peerPublicKeys = new Map(Object.entries(keys).map(([id, k]) => [id, k.publicKey]));
    assert.equal(bc.validatePeerBlocksPBFT([genesis, block], 4, { cryptoService: crypto, peerPublicKeys }), true);

    // Sửa giao dịch sau khi ký (như việc ghi committedAt vào TX trước đây) → bị phát hiện
    block.transactions = [{ hash: 'x', committedAt: 999 }];
    assert.equal(bc.validatePeerBlocksPBFT([genesis, block], 4, { cryptoService: crypto, peerPublicKeys }), false);
});

test('hashTransaction: giao dịch pin băm cả txType + batteryData; giao dịch thường giữ công thức cũ', () => {
    const base = { from: 'a', to: 'b', amount: 0, timestamp: 1 };
    const plain = crypto.hashTransaction(base);
    assert.equal(plain, crypto.hash(JSON.stringify(base)), 'TX thường không đổi hash');

    const battery = { ...base, txType: 'BATTERY_MEASURE', batteryData: { batteryId: 'B1', cycleCount: 10 } };
    const tampered = { ...battery, batteryData: { batteryId: 'B1', cycleCount: 1 } };
    assert.notEqual(crypto.hashTransaction(battery), crypto.hashTransaction(tampered));
});
