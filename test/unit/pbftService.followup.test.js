'use strict';
/**
 * 2026-10-17 — Test cho đợt sửa sau review:
 *   #1  HEARTBEAT view cũ bị từ chối (không làm mới liveness)
 *   #2  _computePrimary luôn round-robin (jail-aware rotation đã tắt; jail đã gỡ 2026-10-18)
 *   #3  Quorum = 2f+1 phiếu khớp (theo paper) khi WEIGHTED_QUORUM_ENABLED=false;
 *       (2026-10-18: test computeWeightsAtHeight tăng dần chuyển sang cooperationService.weightSnapshot.test.js — C5)
 *   #5  validatePeerBlocksPBFT: loại proof dạng chuỗi, trùng nodeId, ngoài validator, thiếu view/sequence
 *   #6  watchdog: không tự leo thang view đích (v3.1 T-60; trước đây RE-FIRE + trần); HEARTBEAT huỷ báo động giả WATCHDOG_SILENCE;
 *       timing ép kiểu Number
 */
process.env.BENCHMARK = '1'; // tắt logInfo cho output test gọn

const test = require('node:test');
const assert = require('node:assert/strict');
const PBFTService = require('../../src/consensus/pbftService');
const CryptoService = require('../../src/service/cryptoService');
const CooperationService = require('../../src/service/cooperationService');
const Blockchain = require('../../src/core/blockchain');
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

function signedHeartbeat(view, senderId) {
    const payload = { type: 'HEARTBEAT', view, sequence: 0, senderId, timestamp: Date.now() };
    return { ...payload, signature: sign(payload, senderId) };
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ─── #1 HEARTBEAT view cũ ─────────────────────────────────────────────────────

test('#1: HEARTBEAT của view cũ (chữ ký hợp lệ từ Primary cũ) bị từ chối, không làm mới liveness', () => {
    const svc = makeService('3');
    svc.view = 1;                  // cụm đã đổi sang view 1 (Primary = idx 1 = node '2')
    svc._lastPrimaryLiveness = 0;
    const r = svc.onHeartbeat(signedHeartbeat(0, '1'), keys['1'].publicKey);
    assert.equal(r.accepted, false);
    assert.match(r.reason, /current view/);
    assert.equal(svc._lastPrimaryLiveness, 0);

    // Heartbeat đúng view từ đúng Primary vẫn được chấp nhận
    const ok = svc.onHeartbeat(signedHeartbeat(1, '2'), keys['2'].publicKey);
    assert.equal(ok.accepted, true);
    assert.ok(svc._lastPrimaryLiveness > 0);
});

// ─── #2 round-robin ───────────────────────────────────────────────────────────

test('#2: _computePrimary luôn round-robin kể cả khi có cooperationService và có evidence on-chain', () => {
    const coop = new CooperationService({ nodeId: '2', cryptoService: crypto, blockchain: { batteryStateStore: null } });
    // 2026-10-18: jail đã gỡ — evidence on-chain không ảnh hưởng thứ tự Primary
    const chain = { blocks: [{ index: 0, evidence: [] }, { index: 1, evidence: [{ type: 'PRIMARY_EQUIVOCATION', offender: '2', view: 1, sequence: 1 }] }] };
    const svc = makeService('2', { cooperationService: coop, blockchain: chain });
    for (let v = 0; v < 8; v++) assert.equal(svc._computePrimary(v), v % 4);
});

// ─── #3 quorum + snapshot tăng dần ────────────────────────────────────────────

test('#3: quorum = 2f+1 phiếu, bỏ qua weightSnapshot khi WEIGHTED_QUORUM_ENABLED=false', () => {
    const svc = makeService('2');
    svc.pendingBlock = { weightSnapshot: { '1': 1.0 } }; // trọng số lệch: node '1' chiếm toàn bộ
    assert.equal(svc._quorumCheck(['1']).reached, false);       // 1 node không tự đạt quorum
    assert.equal(svc._quorumCheck(['1', '2']).reached, false);
    assert.equal(svc._quorumCheck(['2', '3', '4']).reached, true); // 3 node weight 0 vẫn đạt 2f+1
});

// ─── #5 validatePeerBlocksPBFT ────────────────────────────────────────────────

function pbftChain(proofIds, { asStrings = false, dropView = false } = {}) {
    const genesis = { index: 0, previousHash: '0000000000000000', hash: 'GENESIS', transactions: [] };
    const block = { index: 1, previousHash: 'GENESIS', merkleRoot: '', timestamp: 1, transactions: [], view: 0, sequence: 1 };
    if (dropView) delete block.view;
    block.hash = computeBlockHash(block);
    const commit = { type: 'COMMIT', view: 0, sequence: 1, blockHash: block.hash };
    block.commitProofs = asStrings
        ? proofIds
        : proofIds.map(id => ({ nodeId: id, signature: keys[id] ? sign(commit, id) : 'sig' }));
    return [genesis, block];
}
const peerPublicKeys = new Map(Object.entries(keys).map(([id, k]) => [id, k.publicKey]));
const opts = { cryptoService: crypto, peerPublicKeys };

test('#5: chuỗi hợp lệ với 3 proof của 3 validator khác nhau vẫn được chấp nhận', () => {
    assert.equal(new Blockchain().validatePeerBlocksPBFT(pbftChain(['1', '2', '3']), 4, opts), true);
});

test('#5: 3 proof của CÙNG 1 node bị từ chối (loại trùng nodeId)', () => {
    assert.equal(new Blockchain().validatePeerBlocksPBFT(pbftChain(['1', '1', '1']), 4, opts), false);
    assert.equal(new Blockchain().validatePeerBlocksPBFT(pbftChain(['1', '1', '1']), 4, {}), false);
});

test('#5: proof dạng chuỗi (không chữ ký) bị từ chối', () => {
    assert.equal(new Blockchain().validatePeerBlocksPBFT(pbftChain(['1', '2', '3'], { asStrings: true }), 4, opts), false);
});

test('#5: proof từ nodeId ngoài KNOWN_VALIDATORS không được đếm', () => {
    assert.equal(new Blockchain().validatePeerBlocksPBFT(pbftChain(['1', '2', '99']), 4, {}), false);
});

test('#5: khối thiếu view/sequence bị từ chối khi verify chữ ký', () => {
    assert.equal(new Blockchain().validatePeerBlocksPBFT(pbftChain(['1', '2', '3'], { dropView: true }), 4, opts), false);
});

// ─── #6 watchdog ──────────────────────────────────────────────────────────────

test('#6: timing truyền dạng chuỗi được ép về Number', () => {
    const svc = makeService('2', { heartbeatIntervalMs: '3000', watchdogTimeoutMs: '15000', watchdogCheckIntervalMs: '1000' });
    assert.equal(svc.heartbeatIntervalMs, 3000);
    assert.equal(svc.watchdogTimeoutMs, 15000);
    assert.equal(svc.watchdogCheckIntervalMs, 1000);
});

test('#6: HEARTBEAT hợp lệ huỷ báo động giả WATCHDOG_SILENCE nhưng KHÔNG huỷ APPHASH_DIVERGENCE', () => {
    const svc = makeService('3');
    svc._viewChangeInFlight = true;
    svc._viewChangeInFlightReason = 'WATCHDOG_SILENCE';
    svc._pendingViewChangeTarget = 1;
    assert.equal(svc.onHeartbeat(signedHeartbeat(0, '1'), keys['1'].publicKey).accepted, true);
    assert.equal(svc._viewChangeInFlight, false);
    assert.equal(svc._pendingViewChangeTarget, null);

    const svc2 = makeService('3');
    svc2._triggerViewChangeFromRejection('APPHASH_DIVERGENCE');
    assert.equal(svc2.onHeartbeat(signedHeartbeat(0, '1'), keys['1'].publicKey).accepted, true);
    assert.equal(svc2._viewChangeInFlight, true);
    assert.equal(svc2._pendingViewChangeTarget, 1);
});

test('#6 (v3.1 T-60, O-26): watchdog KHÔNG tự leo thang view đích khi đang đổi view (bỏ RE-FIRE + trần view+8)', async () => {
    // Trước T-60: nhánh RE-FIRE tăng view đích mỗi watchdogTimeoutMs, trần view + 8 rồi dừng hẳn. Nay theo §4.5.2
    // leo thang chỉ do timer chờ NEW-VIEW (nhân đôi T) — test trong pbftService.viewChangeLiveness.test.js.
    const svc = makeService('3', { watchdogTimeoutMs: 10, watchdogCheckIntervalMs: 5 });
    svc.view = 20;
    svc._viewChangeInFlight = true;
    svc._viewChangeInFlightReason = 'WATCHDOG_SILENCE';
    svc._pendingViewChangeTarget = 21;
    svc._lastViewChangeAttemptAt = 0;
    svc._lastPrimaryLiveness = 0;
    svc.startWatchdog();
    await sleep(40);
    svc.stopWatchdog();
    assert.equal(svc._pendingViewChangeTarget, 21);
});
