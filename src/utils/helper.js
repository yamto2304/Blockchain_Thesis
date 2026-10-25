'use strict';

/**
 * Ghi / đọc file JSON an toàn khi crash — v3.1 (O-19, O-20, O-21, O-22).
 *
 * Ghi atomic: ghi ra file tạm cùng thư mục → fsync → rename đè file đích → fsync thư mục. Crash ở bất kỳ bước nào
 * để lại file cũ nguyên vẹn hoặc file mới đầy đủ, không có file cụt (rename trong cùng thư mục là thao tác
 * nguyên tử của hệ điều hành).
 * Hàng đợi theo file: các lần ghi bất đồng bộ vào cùng một file chạy lần lượt theo thứ tự gọi — không có hai lần
 * ghi chen nhau và dùng chung file tạm.
 * Đọc: thiếu file → giá trị mặc định (node mới); file hỏng → đổi tên `<file>.corrupt-<thời điểm>` (giữ lại để
 * kiểm tra), ghi log lỗi, trả giá trị mặc định — không âm thầm coi file hỏng như file trống.
 *
 * utils là hạ tầng dùng chung (tầng −1 trong test/rq2/analyzer.js) nên import từ mọi tầng không thêm cạnh liên tầng.
 *
 * @module utils/helper
 */

const fs = require('fs');
const path = require('path');
const { logError } = require('./logger');

/** fsync thư mục chứa file để bản ghi rename bền vững (Linux). Windows không mở được thư mục để fsync → bỏ qua. */
function fsyncDirSync(dir) {
    try {
        const dfd = fs.openSync(dir, 'r');
        try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
    } catch (_) { /* không hỗ trợ trên nền tảng này */ }
}

/**
 * Ghi atomic, đồng bộ. Lỗi được ném ra. Dùng khi caller cần chắc chắn dữ liệu đã trên đĩa trước bước kế tiếp
 * (trạng thái đồng thuận trước khi gửi phiếu, khóa node lúc khởi động).
 * @param {string} file
 * @param {string} data
 * @param {{ mode?: number }} [opts] - quyền file (vd. 0o600 cho khóa riêng)
 */
function writeFileAtomicSync(file, data, { mode } = {}) {
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    const fd = fs.openSync(tmp, 'w', mode);
    try {
        fs.writeFileSync(fd, data, 'utf8');
        fs.fsyncSync(fd);
    } finally {
        fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
    fsyncDirSync(dir);
}

const writeQueues = new Map(); // đường dẫn tuyệt đối → Promise của lần ghi cuối cùng đã xếp hàng

async function writeOnce(file, data, mode) {
    const dir = path.dirname(file);
    await fs.promises.mkdir(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    const handle = await fs.promises.open(tmp, 'w', mode);
    try {
        await handle.writeFile(data, 'utf8');
        await handle.sync();
    } finally {
        await handle.close();
    }
    await fs.promises.rename(tmp, file);
    fsyncDirSync(dir);
}

/**
 * Ghi atomic, bất đồng bộ, theo hàng đợi của từng file. Lỗi được ném ra (lần ghi lỗi không chặn các lần ghi sau).
 * @param {string} file
 * @param {string} data
 * @param {{ mode?: number }} [opts]
 * @returns {Promise<void>}
 */
function writeFileAtomic(file, data, { mode } = {}) {
    const key = path.resolve(file);
    const prev = writeQueues.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(() => writeOnce(file, data, mode));
    writeQueues.set(key, next);
    next.finally(() => { if (writeQueues.get(key) === next) writeQueues.delete(key); }).catch(() => {});
    return next;
}

/**
 * Đọc file JSON. Thiếu file → `fallback`. JSON hỏng → đổi tên `<file>.corrupt-<Date.now()>`, log lỗi, trả `fallback`.
 * Lỗi đọc khác (quyền, I/O) được ném ra.
 * @param {string} file
 * @param {*} fallback
 * @returns {Promise<*>}
 */
async function readJsonOrQuarantine(file, fallback) {
    let raw;
    try {
        raw = await fs.promises.readFile(file, 'utf8');
    } catch (err) {
        if (err.code === 'ENOENT') return fallback;
        throw err;
    }
    try {
        return JSON.parse(raw);
    } catch (err) {
        const quarantined = `${file}.corrupt-${Date.now()}`;
        try { await fs.promises.rename(file, quarantined); } catch (_) { /* vẫn trả fallback, log bên dưới */ }
        logError(`❌ ${file} is corrupt (${err.message}) — moved to ${quarantined}, starting from empty data`);
        return fallback;
    }
}

module.exports = { writeFileAtomicSync, writeFileAtomic, readJsonOrQuarantine };
