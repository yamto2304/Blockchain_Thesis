'use strict';

/**
 * reporter.js — Định dạng và lưu kết quả benchmark.
 *
 * Output:
 *   - ASCII table ra console (phù hợp copy vào paper)
 *   - JSON file vào experiments/results/ (dùng cho plot)
 */

const fs   = require('fs');
const path = require('path');

const RESULTS_DIR = path.join(__dirname, '..', 'results');

// Đảm bảo thư mục results tồn tại
if (!fs.existsSync(RESULTS_DIR)) fs.mkdirSync(RESULTS_DIR, { recursive: true });

// ─── Percentile helper ───────────────────────────────────────────────────────
/**
 * Tính percentile từ array số (không cần sort trước).
 * @param {number[]} arr
 * @param {number}   p   — 0..100
 */
function percentile(arr, p) {
    if (!arr || arr.length === 0) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const idx    = Math.ceil((p / 100) * sorted.length) - 1;
    return sorted[Math.max(0, idx)];
}

function mean(arr) {
    if (!arr || arr.length === 0) return 0;
    return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function stddev(arr) {
    if (!arr || arr.length < 2) return 0;
    const m = mean(arr);
    return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1));
}

// ─── Table printer ───────────────────────────────────────────────────────────
/**
 * In ASCII table ra console.
 * @param {string}     title
 * @param {string[]}   headers
 * @param {Array[]}    rows    — mỗi phần tử là array giá trị tương ứng headers
 */
function printTable(title, headers, rows) {
    const colWidths = headers.map((h, i) =>
        Math.max(h.length, ...rows.map(r => String(r[i]).length))
    );

    const sep  = '┼─' + colWidths.map(w => '─'.repeat(w)).join('─┼─') + '─┼';
    const top  = '┌─' + colWidths.map(w => '─'.repeat(w)).join('─┬─') + '─┐';
    const bot  = '└─' + colWidths.map(w => '─'.repeat(w)).join('─┴─') + '─┘';
    const mid  = '├─' + colWidths.map(w => '─'.repeat(w)).join('─┼─') + '─┤';
    const row  = (cells) => '│ ' + cells.map((c, i) => String(c).padEnd(colWidths[i])).join(' │ ') + ' │';

    const titleBar = `┌${'─'.repeat(top.length - 2)}┐`;
    const titlePad = title.padEnd(top.length - 4);

    console.log('\n' + titleBar);
    console.log(`│ ${titlePad} │`);
    console.log(top.replace('┌', '├'));
    console.log(row(headers));
    console.log(mid);
    rows.forEach(r => console.log(row(r)));
    console.log(bot);
}

// ─── Latency stats formatter ─────────────────────────────────────────────────
/**
 * Tính stats từ mảng latency (ms) và trả về object.
 */
function latencyStats(samples) {
    return {
        n:    samples.length,
        mean: mean(samples).toFixed(1),
        std:  stddev(samples).toFixed(1),
        p50:  percentile(samples, 50).toFixed(1),
        p95:  percentile(samples, 95).toFixed(1),
        p99:  percentile(samples, 99).toFixed(1),
        min:  Math.min(...samples).toFixed(1),
        max:  Math.max(...samples).toFixed(1),
    };
}

// ─── JSON save ───────────────────────────────────────────────────────────────
/**
 * Lưu kết quả ra file JSON trong results/
 * @param {string} filename  — ví dụ 'rq1_latency'
 * @param {Object} data
 */
function saveJSON(filename, data) {
    const fpath = path.join(RESULTS_DIR, `${filename}.json`);
    fs.writeFileSync(fpath, JSON.stringify({ ...data, timestamp: new Date().toISOString() }, null, 2));
    console.log(`  💾 Saved: experiments/results/${filename}.json`);
}

// ─── Section header ──────────────────────────────────────────────────────────
function printHeader(rq, title) {
    const line = '═'.repeat(60);
    console.log(`\n╔${line}╗`);
    console.log(`║  ${rq}: ${title}`.padEnd(line.length + 2) + '║');
    console.log(`╚${line}╝`);
}

function printPass(msg) { console.log(`  ✅ ${msg}`); }
function printFail(msg) { console.log(`  ❌ ${msg}`); }
function printInfo(msg) { console.log(`  ℹ️  ${msg}`); }

module.exports = {
    percentile,
    mean,
    stddev,
    latencyStats,
    printTable,
    saveJSON,
    printHeader,
    printPass,
    printFail,
    printInfo,
};
