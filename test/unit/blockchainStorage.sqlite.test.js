'use strict';
/**
 * v3.1 (2026-10-24, T-57) — BlockchainStorage lưu trong SQLite (better-sqlite3): chuỗi khối mỗi khối một dòng,
 * state / mempool / wallets / nodes trong bảng kv; nhập file JSON cũ; cách ly DB hỏng.
 * Dùng thư mục tạm của hệ điều hành, không đụng data/ của repo.
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const BlockchainStorage = require('../../src/core/blockchainStorage');

/** Storage trỏ vào thư mục tạm (bỏ qua constructor để không tạo data/<id>/ trong repo). */
function tmpStorage(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbft-sqlite-'))) {
    const storage = Object.create(BlockchainStorage.prototype);
    storage.dataPath = dir;
    return { storage, dir };
}
function cleanup(storage, dir) {
    storage.close();
    fs.rmSync(dir, { recursive: true, force: true });
}
const blk = (i, extra = {}) => ({ index: i, hash: `h${i}`, transactions: [{ hash: `tx-${i}` }], ...extra });

test('lưu / đọc chuỗi khối; mở lại (restart) vẫn còn; chỉ có chain.db trên đĩa', async () => {
    const { storage, dir } = tmpStorage();
    const chain = [blk(0), blk(1), blk(2)];
    assert.equal(await storage.saveBlocks(chain), true);
    chain.push(blk(3));
    await storage.saveBlocks(chain);
    storage.close();

    const { storage: reopened } = tmpStorage(dir);
    assert.deepEqual((await reopened.loadBlocks()).map(b => b.hash), ['h0', 'h1', 'h2', 'h3']);
    assert.deepEqual(fs.readdirSync(dir).filter(f => !f.startsWith('chain.db-')), ['chain.db']);
    cleanup(reopened, dir);
});

test('lần lưu sau chỉ ghi khối mới + khối đỉnh cũ; trường bổ sung vào khối đỉnh (vd. appHash) được lưu', async () => {
    const { storage, dir } = tmpStorage();
    const chain = [blk(0), blk(1), blk(2)];
    await storage.saveBlocks(chain);
    chain[2].appHash = 'APP2';                       // bổ sung sau lần lưu trước, hash không đổi
    chain.push(blk(3));
    const before = storage._db.prepare('SELECT total_changes() AS n').get().n;
    await storage.saveBlocks(chain);
    const written = storage._db.prepare('SELECT total_changes() AS n').get().n - before;
    assert.equal(written, 2, 'ghi đúng 2 dòng: khối đỉnh cũ (#2) và khối mới (#3)');
    assert.equal((await storage.loadBlocks())[2].appHash, 'APP2');
    cleanup(storage, dir);
});

test('chuỗi ngắn đi / bị thay (đường thay chuỗi của node không chạy PBFT) được ghi đúng', async () => {
    const { storage, dir } = tmpStorage();
    await storage.saveBlocks([blk(0), blk(1), blk(2), blk(3)]);
    await storage.saveBlocks([blk(0), blk(1, { hash: 'h1x' })]);
    assert.deepEqual((await storage.loadBlocks()).map(b => b.hash), ['h0', 'h1x']);
    cleanup(storage, dir);
});

test('mempool / state / wallets / nodes: lưu rồi đọc lại; chưa có → giá trị mặc định như trước', async () => {
    const { storage, dir } = tmpStorage();
    assert.equal((await storage.loadMempool()).size, 0);
    assert.equal((await storage.loadState()).consensusMechanism, 'PoW');
    assert.deepEqual(await storage.loadWallets(), []);
    assert.deepEqual(await storage.loadNodes(), []);
    await storage.saveMempool(new Map([['h1', { hash: 'h1' }]]));
    await storage.saveState({ totalBlocks: 7 });
    await storage.saveWallets([{ address: 'a' }]);
    await storage.saveNodes([{ url: 'http://n2' }]);
    assert.equal((await storage.loadMempool()).get('h1').hash, 'h1');
    assert.equal((await storage.loadState()).totalBlocks, 7);
    assert.deepEqual(await storage.loadWallets(), [{ address: 'a' }]);
    assert.deepEqual(await storage.loadNodes(), [{ url: 'http://n2' }]);
    cleanup(storage, dir);
});

test('nhập dữ liệu JSON của bản trước: blocks.json / mempool.json vào SQLite, file cũ đổi tên .migrated', async () => {
    const { storage, dir } = tmpStorage();
    fs.writeFileSync(path.join(dir, 'blocks.json'), JSON.stringify([blk(0), blk(1)]));
    fs.writeFileSync(path.join(dir, 'mempool.json'), JSON.stringify([['t1', { hash: 't1' }]]));
    assert.deepEqual((await storage.loadBlocks()).map(b => b.hash), ['h0', 'h1']);
    assert.equal((await storage.loadMempool()).get('t1').hash, 't1');
    const files = fs.readdirSync(dir);
    assert.ok(files.includes('blocks.json.migrated') && files.includes('mempool.json.migrated'));
    assert.ok(!files.includes('blocks.json'));
    cleanup(storage, dir);
});

test('file JSON cũ bị hỏng → cách ly .corrupt-*, không nhập', async () => {
    const { storage, dir } = tmpStorage();
    fs.writeFileSync(path.join(dir, 'blocks.json'), '[{"index":0},{"ind');
    assert.deepEqual(await storage.loadBlocks(), []);
    assert.ok(fs.readdirSync(dir).some(f => /^blocks\.json\.corrupt-\d+$/.test(f)));
    cleanup(storage, dir);
});

test('chain.db hỏng → cách ly chain.db.corrupt-*, mở DB mới rỗng (node đồng bộ lại chuỗi từ peer)', async () => {
    const { storage, dir } = tmpStorage();
    fs.writeFileSync(path.join(dir, 'chain.db'), 'this is not a sqlite database file, just garbage bytes');
    assert.deepEqual(await storage.loadBlocks(), []);
    assert.ok(fs.readdirSync(dir).some(f => /^chain\.db\.corrupt-\d+$/.test(f)));
    await storage.saveBlocks([blk(0)]);
    assert.equal((await storage.loadBlocks()).length, 1);
    cleanup(storage, dir);
});

test('cài đặt: journal_mode = WAL, synchronous = FULL (fsync mỗi lần commit)', () => {
    const { storage, dir } = tmpStorage();
    const db = storage._openDb();
    assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
    assert.equal(db.pragma('synchronous', { simple: true }), 2); // 2 = FULL
    assert.ok(db instanceof Database);
    cleanup(storage, dir);
});
