'use strict';
/**
 * 2026-10-17 — Đồng bộ chuỗi từ peer (Blockchain.syncFromPeer), bám paper:
 *   C2  khối nhận qua sync được thực thi bằng đường commit (onSyncedBlock → finalizeBlock), không rebuildState
 *   C4  header.lastAppHash của khối mới phải bằng appHash local (tự tính) của khối trước
 *   PBFT safety: không thay phần chuỗi đã commit; chỉ nối thêm
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const Blockchain = require('../../src/core/blockchain');

/** Chuỗi giả: appHash(i) = 'S<i>', header.lastAppHash(i) = appHash(i−1). */
function chain(n, tag = 'A') {
    const blocks = [{ index: 0, previousHash: '0', hash: 'G', appHash: null, transactions: [] }];
    for (let i = 1; i <= n; i++) {
        blocks.push({
            index: i, previousHash: blocks[i - 1].hash, hash: `${tag}${i}`,
            lastAppHash: blocks[i - 1].appHash, appHash: `PEER_${i}`, transactions: [],
        });
    }
    return blocks;
}
const clone = (x) => JSON.parse(JSON.stringify(x));

/** Blockchain local + hook finalize giả: appHash local = 'S<index>' (như ExecutionEngine tự tính). */
function localNode(localBlocks) {
    const bc = new Blockchain();
    bc.blocks = clone(localBlocks);
    const finalized = [];
    bc.onSyncedBlock = async (block) => { finalized.push(block.index); block.appHash = `S${block.index}`; };
    return { bc, finalized };
}

/** Chuỗi peer nhất quán với cách local tự tính appHash ('S<i>'). */
function consistentPeer(n) {
    const blocks = chain(n);
    for (let i = 1; i <= n; i++) {
        blocks[i].lastAppHash = i === 1 ? null : `S${i - 1}`;
        blocks[i].appHash = `S${i}`;
    }
    return blocks;
}

test('sync: chỉ nối khối mới, mỗi khối đi qua onSyncedBlock (finalizeBlock) đúng 1 lần, theo thứ tự', async () => {
    const peer = consistentPeer(5);
    const { bc, finalized } = localNode(peer.slice(0, 3));
    assert.equal(await bc.syncFromPeer(clone(peer)), true);
    assert.equal(bc.blocks.length, 6);
    assert.deepEqual(finalized, [3, 4, 5]);
    // khối đã có local không bị thay object
    assert.equal(bc.blocks[2].hash, 'A2');
});

test('sync: appHash của khối nhận về là giá trị TỰ TÍNH tại local, không lấy giá trị peer gửi', async () => {
    const peer = consistentPeer(3);
    peer[3].appHash = 'PEER_CLAIMED';
    const { bc } = localNode(peer.slice(0, 1));
    await bc.syncFromPeer(clone(peer));
    assert.equal(bc.blocks[3].appHash, 'S3');
});

test('sync: từ chối khi phần đầu chuỗi peer khác chuỗi local (không thay khối đã commit)', async () => {
    const { bc, finalized } = localNode(consistentPeer(3));
    const forked = consistentPeer(5);
    forked[2].hash = 'FORK2';
    assert.equal(await bc.syncFromPeer(clone(forked)), false);
    assert.equal(bc.blocks.length, 4);
    assert.equal(finalized.length, 0);
});

test('sync C4: header.lastAppHash ≠ appHash local của khối trước → dừng, không nối tiếp', async () => {
    const peer = consistentPeer(5);
    peer[4].lastAppHash = 'WRONG';                  // khối 4 khai appHash(3) sai
    const { bc, finalized } = localNode(peer.slice(0, 2));
    assert.equal(await bc.syncFromPeer(clone(peer)), true);   // khối 2, 3 vẫn nối được
    assert.deepEqual(finalized, [2, 3]);
    assert.equal(bc.blocks.length, 4);
});

test('sync: chuỗi peer không dài hơn → không làm gì', async () => {
    const peer = consistentPeer(3);
    const { bc, finalized } = localNode(peer);
    assert.equal(await bc.syncFromPeer(clone(peer)), false);
    assert.equal(finalized.length, 0);
});

test('sync: không có onSyncedBlock (node không chạy PBFT) → giữ hành vi cũ: thay chuỗi', async () => {
    const bc = new Blockchain();
    bc.blocks = clone(chain(1));
    const peer = clone(chain(3, 'B'));
    assert.equal(await bc.syncFromPeer(peer), true);
    assert.equal(bc.blocks, peer);
});
