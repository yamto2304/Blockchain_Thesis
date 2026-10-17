'use strict';
/**
 * CooperationService.computeWeightsAtHeight dựng snapshot tăng dần (cache trong BatteryStateStore.getSnapshotAtHeight):
 *   - kết quả giống hệt phát lại toàn bộ chuỗi
 *   - cache bị bỏ khi chuỗi bị thay (block neo đổi hash)
 * Chuyển nguyên văn từ pbftService.followup.test.js (#3 perf) ngày 2026-10-18: đây là test của L4
 * (CooperationService) dùng L3 (BatteryStateStore), không phải test của L2 — giữ C5 (test L2 không import L3).
 */
process.env.BENCHMARK = '1'; // tắt logInfo cho output test gọn

const test = require('node:test');
const assert = require('node:assert/strict');
const CryptoService = require('../../src/service/cryptoService');
const CooperationService = require('../../src/service/cooperationService');
const BatteryStateStore = require('../../src/execution/batteryStateStore');

const crypto = new CryptoService();

function mintBlock(index, prevHash, batteryId, owner, deposited) {
    const stateChange = {
        batteryId, ownerNodeId: owner, cycleCount: index, maxCycle: 1000, healthScore: 90,
        depositStatus: deposited ? 'deposited' : 'none',
    };
    const block = { index, previousHash: prevHash, transactions: [], contractResults: [{ stateChange }] };
    block.hash = `H${index}_${batteryId}_${owner}`;
    return block;
}

function buildChain(n) {
    const blocks = [{ index: 0, hash: 'GENESIS', transactions: [] }];
    for (let i = 1; i <= n; i++) {
        blocks.push(mintBlock(i, blocks[i - 1].hash, `B${i}`, String((i % 4) + 1), i % 3 !== 0));
    }
    return blocks;
}

// 2026-10-17: cache snapshot nằm trong BatteryStateStore.getSnapshotAtHeight (L3) — giữ C2 write-set
test('#3 perf: computeWeightsAtHeight tăng dần cho kết quả giống hệt phát lại toàn bộ chuỗi', () => {
    const bc = { blocks: buildChain(30), batteryStateStore: new BatteryStateStore() };
    const coop = new CooperationService({ nodeId: '1', cryptoService: crypto, blockchain: bc });
    // store mới mỗi lần = không có cache = phát lại toàn bộ chuỗi (hành vi cũ)
    const fresh = () => new CooperationService({ nodeId: '1', cryptoService: crypto, blockchain: { blocks: bc.blocks, batteryStateStore: new BatteryStateStore() } });

    for (const h of [0, 5, 6, 12, 12, 20, 30]) {
        assert.deepEqual(coop.computeWeightsAtHeight(h), fresh().computeWeightsAtHeight(h), `height ${h}`);
    }
    // Hỏi lại độ cao cũ hơn cache
    assert.deepEqual(coop.computeWeightsAtHeight(7), fresh().computeWeightsAtHeight(7));
    assert.ok(Object.keys(coop.computeWeightsAtHeight(30)).length > 0);
});

test('#3 perf: cache bị bỏ khi chuỗi bị thay (block neo đổi hash)', () => {
    const bc = { blocks: buildChain(10), batteryStateStore: new BatteryStateStore() };
    const coop = new CooperationService({ nodeId: '1', cryptoService: crypto, blockchain: bc });
    coop.computeWeightsAtHeight(8);

    // Thay chuỗi: từ block 3 trở đi khác (như sau replaceChain)
    const replaced = bc.blocks.slice(0, 3);
    for (let i = 3; i <= 10; i++) replaced.push(mintBlock(i, replaced[i - 1].hash, `X${i}`, '2', true));
    bc.blocks = replaced;

    const fresh = new CooperationService({ nodeId: '1', cryptoService: crypto, blockchain: { blocks: bc.blocks, batteryStateStore: new BatteryStateStore() } });
    assert.deepEqual(coop.computeWeightsAtHeight(9), fresh.computeWeightsAtHeight(9));
});
