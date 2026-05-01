'use strict';

/**
 * RQ3 — Stealth Address Computation Overhead per Battery TX
 *
 * Metric: thời gian tạo stealth TX (generateOTA + buildStealthTransaction)
 *         vs thời gian tạo plain TX — đo N=200 lần mỗi loại.
 *
 * Stealth TX dùng ECDH trên secp256k1:
 *   - generateOTA(): ~0.5–2ms trên modern hardware
 *   - scanTransactions(): O(blocks × TXs) — đo riêng
 *
 * Paper citation: Section 6.2, Table 4, RQ3.
 * Privacy novelty claim: overhead < 5ms per TX (acceptable cho VANET).
 */

const StealthService = require('../../src/service/stealthService');
const { printHeader, printTable, latencyStats, saveJSON, printInfo } = require('./utils/reporter');

const SAMPLES = 200;
const THRESHOLD_MS = 5; // acceptable overhead theo VANET real-time constraints

// ─── Measure helper ───────────────────────────────────────────────────────────
function measure(fn, n) {
    const times = [];
    for (let i = 0; i < n; i++) {
        const t0 = process.hrtime.bigint();
        fn();
        const t1 = process.hrtime.bigint();
        times.push(Number(t1 - t0) / 1e6); // nanoseconds → ms
    }
    return times;
}

async function main() {
    printHeader('RQ3', 'Stealth Address Computation Overhead per Battery TX');

    // ─── Setup stealth wallets ────────────────────────────────────────────────
    printInfo('Generating stealth wallets...');
    const senderWallet   = StealthService.generateStealthWallet();
    const receiverWallet = StealthService.generateStealthWallet();

    // ─── Warmup ───────────────────────────────────────────────────────────────
    for (let i = 0; i < 10; i++) {
        StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey);
    }

    // ─── Benchmark: generateOTA() ─────────────────────────────────────────────
    printInfo(`Measuring generateOTA() x${SAMPLES}...`);
    const otaTimes = measure(() => {
        StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey);
    }, SAMPLES);

    // ─── Benchmark: buildStealthTransaction() ─────────────────────────────────
    printInfo(`Measuring buildStealthTransaction() x${SAMPLES}...`);
    const stealthTxTimes = measure(() => {
        StealthService.buildStealthTransaction(
            'station-node-0',
            receiverWallet.scanPubKey,
            receiverWallet.spendPubKey,
            1
        );
    }, SAMPLES);

    // ─── Benchmark: plain TX creation (baseline) ──────────────────────────────
    printInfo(`Measuring plain TX creation x${SAMPLES}...`);
    const plainTxTimes = measure(() => {
        const tx = {
            from:      'station-node-0',
            to:        'vehicle-node-1',
            amount:    1,
            timestamp: Date.now(),
            hash:      Math.random().toString(36).slice(2),
        };
        return tx;
    }, SAMPLES);

    // ─── Benchmark: deriveOneTimePrivKey() (Alice spending) ───────────────────
    printInfo(`Measuring deriveOneTimePrivKey() x${SAMPLES}...`);
    const sampleOta = StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey);
    const deriveTimes = measure(() => {
        StealthService.deriveOneTimePrivKey(
            receiverWallet.scanPrivKey,
            sampleOta.ephemeralPubKey,
            receiverWallet.spendPrivKey,
        );
    }, SAMPLES);

    // ─── Benchmark: scan 100 TX ───────────────────────────────────────────────
    printInfo('Building mock blockchain with 100 stealth TXs for scan benchmark...');
    const mockBlockchain = { blocks: [] };
    for (let b = 0; b < 10; b++) {
        const txs = Array.from({ length: 10 }, () => {
            const ota = StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey);
            return { isAnonymous: true, ephemeralPubKey: ota.ephemeralPubKey, to: ota.oneTimeAddress, hash: Math.random().toString(36) };
        });
        mockBlockchain.blocks.push({ index: b, transactions: txs });
    }

    printInfo(`Measuring scanTransactions() x10 (100 TX/scan)...`);
    const scanTimes = measure(() => {
        StealthService.scanTransactions(mockBlockchain, receiverWallet.scanPrivKey, receiverWallet.spendPubKey);
    }, 10);

    // ─── Compute stats ────────────────────────────────────────────────────────
    const otaStats      = latencyStats(otaTimes);
    const stealthStats  = latencyStats(stealthTxTimes);
    const plainStats    = latencyStats(plainTxTimes);
    const deriveStats   = latencyStats(deriveTimes);
    const scanStats     = latencyStats(scanTimes);

    const overhead_ms   = parseFloat(stealthStats.mean) - parseFloat(plainStats.mean);
    const withinBudget  = overhead_ms < THRESHOLD_MS;

    printTable(
        `RQ3 Results — ECDH Stealth Address Overhead (n=${SAMPLES} samples)`,
        ['Operation', 'Mean (ms)', 'p50 (ms)', 'p95 (ms)', 'p99 (ms)'],
        [
            ['generateOTA()',             otaStats.mean,     otaStats.p50,     otaStats.p95,     otaStats.p99],
            ['buildStealthTransaction()', stealthStats.mean, stealthStats.p50, stealthStats.p95, stealthStats.p99],
            ['Plain TX creation',         plainStats.mean,   plainStats.p50,   plainStats.p95,   plainStats.p99],
            ['deriveOneTimePrivKey()',     deriveStats.mean,  deriveStats.p50,  deriveStats.p95,  deriveStats.p99],
            [`scanTransactions(100 TXs)`, scanStats.mean,    scanStats.p50,    scanStats.p95,    scanStats.p99],
        ]
    );

    console.log(`\n  Overhead (stealth vs plain): ${overhead_ms.toFixed(2)} ms/TX`);
    console.log(`  VANET budget threshold: ${THRESHOLD_MS} ms`);
    console.log(`  Privacy novelty claim (overhead < ${THRESHOLD_MS}ms): ${withinBudget ? '✅ SUPPORTED' : '⚠️  EXCEEDED'}`);

    const out = {
        rq: 'RQ3',
        setup:  { samples: SAMPLES, thresholdMs: THRESHOLD_MS, library: '@noble/secp256k1 v1.7.1' },
        ota:    { ...otaStats,     rawMs: otaTimes },
        stealth:{ ...stealthStats, rawMs: stealthTxTimes },
        plain:  { ...plainStats,   rawMs: plainTxTimes },
        derive: { ...deriveStats,  rawMs: deriveTimes },
        scan:   { ...scanStats,    rawMs: scanTimes },
        conclusion: {
            overheadMs: overhead_ms.toFixed(2),
            withinBudget,
            privacyNoveltyClaim: withinBudget,
        },
    };
    saveJSON('rq3_stealth_overhead', out);
    return out;
}

module.exports = { main };
if (require.main === module) main().catch(console.error);
