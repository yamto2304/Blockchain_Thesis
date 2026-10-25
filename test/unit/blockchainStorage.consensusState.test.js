'use strict';
/**
 * v3.1 (O-22) — BlockchainStorage.saveConsensusStateSync / loadConsensusStateSync và ghi atomic (bước S1 của O-19).
 * Dùng thư mục tạm của hệ điều hành, không đụng data/ của repo.
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const BlockchainStorage = require('../../src/core/blockchainStorage');

/** Storage trỏ vào thư mục tạm (bỏ qua constructor để không tạo data/<id>/ trong repo). */
function tmpStorage() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbft-state-'));
    const storage = Object.create(BlockchainStorage.prototype);
    storage.dataPath = dir;
    return { storage, dir };
}

test('chưa có file → null (node mới)', () => {
    const { storage, dir } = tmpStorage();
    assert.equal(storage.loadConsensusStateSync(), null);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('ghi rồi đọc lại đúng nội dung; ghi đè không để lại file tạm', () => {
    const { storage, dir } = tmpStorage();
    storage.saveConsensusStateSync({ nodeId: '3', view: 1, lock: null });
    storage.saveConsensusStateSync({ nodeId: '3', view: 2, lock: { height: 5 } });
    assert.deepEqual(storage.loadConsensusStateSync(), { nodeId: '3', view: 2, lock: { height: 5 } });
    assert.deepEqual(fs.readdirSync(dir), ['consensus-state.json']);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('file hỏng → ném lỗi, KHÔNG trả trạng thái rỗng', () => {
    const { storage, dir } = tmpStorage();
    fs.writeFileSync(storage.consensusStateFile(), '{"nodeId":"3","view":');
    assert.throws(() => storage.loadConsensusStateSync(), /corrupt/);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('file tạm sót lại từ lần ghi dở (crash trước rename) không ảnh hưởng bản đã ghi', () => {
    const { storage, dir } = tmpStorage();
    storage.saveConsensusStateSync({ nodeId: '3', view: 4 });
    fs.writeFileSync(`${storage.consensusStateFile()}.tmp`, '{"nodeId":"3","vi');   // crash giữa lúc ghi file tạm
    assert.deepEqual(storage.loadConsensusStateSync(), { nodeId: '3', view: 4 });
    storage.saveConsensusStateSync({ nodeId: '3', view: 5 });                      // lần ghi sau ghi đè file tạm cũ
    assert.equal(storage.loadConsensusStateSync().view, 5);
    fs.rmSync(dir, { recursive: true, force: true });
});
