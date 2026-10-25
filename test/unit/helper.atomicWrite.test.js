'use strict';
/**
 * v3.1 (O-19, O-20, O-21) — utils/helper.js: ghi atomic (file tạm → fsync → rename), hàng đợi ghi theo file,
 * đọc JSON có cách ly file hỏng. Dùng thư mục tạm của hệ điều hành.
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeFileAtomic, writeFileAtomicSync, readJsonOrQuarantine } = require('../../src/utils/helper');

function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-'));
}

test('nhiều lần ghi song song vào cùng file: chạy lần lượt, nội dung cuối = lần gọi cuối, không sót file tạm', async () => {
    const dir = tmpDir();
    const file = path.join(dir, 'blocks.json');
    const writes = [];
    for (let i = 0; i < 20; i++) writes.push(writeFileAtomic(file, JSON.stringify({ i, pad: 'x'.repeat(i * 50) })));
    await Promise.all(writes);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).i, 19);
    assert.deepEqual(fs.readdirSync(dir), ['blocks.json']);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('một lần ghi lỗi không chặn các lần ghi sau trong hàng đợi', async () => {
    const dir = tmpDir();
    const file = path.join(dir, 'state.json');
    fs.mkdirSync(`${file}.tmp`);                                   // file tạm bị chiếm bởi thư mục → lần ghi đầu lỗi
    await assert.rejects(writeFileAtomic(file, '{"a":1}'));
    fs.rmSync(`${file}.tmp`, { recursive: true, force: true });
    await writeFileAtomic(file, '{"a":2}');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).a, 2);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('crash trước rename (file tạm cụt sót lại) không đụng tới file đã ghi', async () => {
    const dir = tmpDir();
    const file = path.join(dir, 'blocks.json');
    await writeFileAtomic(file, '[{"index":0}]');
    fs.writeFileSync(`${file}.tmp`, '[{"index":0},{"ind');          // mô phỏng crash giữa lúc ghi file tạm
    assert.deepEqual(await readJsonOrQuarantine(file, null), [{ index: 0 }]);
    writeFileAtomicSync(file, '[{"index":0},{"index":1}]');        // lần ghi sau ghi đè file tạm cũ
    assert.equal((await readJsonOrQuarantine(file, null)).length, 2);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('đọc: thiếu file → fallback; JSON hỏng → fallback và file bị đổi tên .corrupt-* (không âm thầm)', async () => {
    const dir = tmpDir();
    const file = path.join(dir, 'blocks.json');
    assert.deepEqual(await readJsonOrQuarantine(file, []), []);
    fs.writeFileSync(file, '[{"index":0},{"ind');
    assert.deepEqual(await readJsonOrQuarantine(file, []), []);
    const left = fs.readdirSync(dir);
    assert.equal(left.length, 1);
    assert.match(left[0], /^blocks\.json\.corrupt-\d+$/);
    fs.rmSync(dir, { recursive: true, force: true });
});
