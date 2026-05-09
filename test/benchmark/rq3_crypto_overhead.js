'use strict';

/**
 * RQ3: Cryptographic Operations Overhead (secp256k1)
 *
 * Merged từ:
 *   - test/benchmark v1: generateOTA() + generateStealthWallet(), performance.now(), 200 samples
 *   - src/experiments v2: 5 operations, hrtime.bigint() (nanosecond precision),
 *                         plain TX baseline, overhead calculation, novelty claim
 *
 * Operations đo lường:
 *   1. generateOTA()             — ECDH stealth address (core operation)
 *   2. buildStealthTransaction() — full stealth TX pipeline
 *   3. Plain TX creation         — baseline (v2)
 *   4. deriveOneTimePrivKey()    — spending side ECDH (v2)
 *   5. scanTransactions(100 TXs) — receiver scan (v2)
 *   6. generateStealthWallet()   — key generation (v1, 50 samples)
 *
 * Paper citation: Section 6.2, Table 4, RQ3.
 * VANET budget: 5ms per operation.
 */

const fs   = require('fs');
const path = require('path');
const StealthService = require('../../src/service/stealthService');

const SAMPLES       = 200;
const WALLET_SAMPLES = 50;  // v1: generateStealthWallet benchmark
const THRESHOLD_MS  = 5;    // VANET edge budget (ms)

// ─── Measure helper: hrtime.bigint() → nanosecond precision (v2) ──────────────
function measure(fn, n) {
    const times = [];
    for (let i = 0; i < n; i++) {
        const t0 = process.hrtime.bigint();
        fn();
        const t1 = process.hrtime.bigint();
        times.push(Number(t1 - t0) / 1e6); // ns → ms
    }
    return times;
}

function percentile(sorted, p) {
    return sorted[Math.min(Math.floor(sorted.length * p), sorted.length - 1)];
}

function stats(times) {
    const sorted = [...times].sort((a, b) => a - b);
    const mean   = times.reduce((s, v) => s + v, 0) / times.length;
    return {
        mean: mean.toFixed(3),
        p50:  percentile(sorted, 0.50).toFixed(3),
        p95:  percentile(sorted, 0.95).toFixed(3),
        p99:  percentile(sorted, 0.99).toFixed(3),
        min:  sorted[0].toFixed(3),
        max:  sorted[sorted.length - 1].toFixed(3),
        rawMean: mean,
    };
}

async function main() {
    console.log('='.repeat(60));
    console.log('RQ3: Cryptographic Operations Overhead (secp256k1)');
    console.log(`     ${SAMPLES} samples each | hrtime.bigint() precision`);
    console.log(`     VANET budget: ${THRESHOLD_MS} ms`);
    console.log('='.repeat(60) + '\n');

    // ─── Setup ────────────────────────────────────────────────────────────────
    const senderWallet   = StealthService.generateStealthWallet();
    const receiverWallet = StealthService.generateStealthWallet();

    // Warmup: 10 runs không tính vào kết quả
    for (let i = 0; i < 10; i++) {
        StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey);
    }

    // ─── 1. generateOTA() ─────────────────────────────────────────────────────
    process.stdout.write(`Measuring generateOTA() x${SAMPLES}...`);
    const otaTimes = measure(() => {
        StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey);
    }, SAMPLES);
    process.stdout.write(' done\n');

    // ─── 2. buildStealthTransaction() ────────────────────────────────────────
    process.stdout.write(`Measuring buildStealthTransaction() x${SAMPLES}...`);
    const stealthTxTimes = measure(() => {
        StealthService.buildStealthTransaction(
            'station-node-0',
            receiverWallet.scanPubKey,
            receiverWallet.spendPubKey,
            1
        );
    }, SAMPLES);
    process.stdout.write(' done\n');

    // ─── 3. Plain TX creation (baseline, v2) ──────────────────────────────────
    process.stdout.write(`Measuring plain TX creation x${SAMPLES}...`);
    const plainTxTimes = measure(() => {
        const tx = {
            from: 'station-node-0', to: 'vehicle-node-1', amount: 1,
            timestamp: Date.now(), hash: Math.random().toString(36).slice(2),
        };
        return tx;
    }, SAMPLES);
    process.stdout.write(' done\n');

    // ─── 4. deriveOneTimePrivKey() (v2) ───────────────────────────────────────
    process.stdout.write(`Measuring deriveOneTimePrivKey() x${SAMPLES}...`);
    const sampleOta = StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey);
    const deriveTimes = measure(() => {
        StealthService.deriveOneTimePrivKey(
            receiverWallet.scanPrivKey,
            sampleOta.ephemeralPubKey,
            receiverWallet.spendPrivKey,
        );
    }, SAMPLES);
    process.stdout.write(' done\n');

    // ─── 5. scanTransactions(100 TXs) (v2) ───────────────────────────────────
    process.stdout.write('Building mock blockchain (100 stealth TXs)...');
    const mockBlockchain = { blocks: [] };
    for (let b = 0; b < 10; b++) {
        const txs = Array.from({ length: 10 }, () => {
            const ota = StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey);
            return { isAnonymous: true, ephemeralPubKey: ota.ephemeralPubKey, to: ota.oneTimeAddress, hash: Math.random().toString(36) };
        });
        mockBlockchain.blocks.push({ index: b, transactions: txs });
    }
    process.stdout.write(' done\n');
    process.stdout.write(`Measuring scanTransactions() x10 (100 TXs/scan)...`);
    const scanTimes = measure(() => {
        StealthService.scanTransactions(mockBlockchain, receiverWallet.scanPrivKey, receiverWallet.spendPubKey);
    }, 10);
    process.stdout.write(' done\n');

    // ─── 6. generateStealthWallet() (v1, 50 samples) ─────────────────────────
    process.stdout.write(`Measuring generateStealthWallet() x${WALLET_SAMPLES}...`);
    const walletTimes = measure(() => {
        StealthService.generateStealthWallet();
    }, WALLET_SAMPLES);
    process.stdout.write(' done\n\n');

    // ─── Results table ────────────────────────────────────────────────────────
    const otaStats     = stats(otaTimes);
    const stealthStats = stats(stealthTxTimes);
    const plainStats   = stats(plainTxTimes);
    const deriveStats  = stats(deriveTimes);
    const scanStats    = stats(scanTimes);
    const walletStats  = stats(walletTimes);

    const overhead_ms  = stealthStats.rawMean - plainStats.rawMean;
    const withinBudget = overhead_ms < THRESHOLD_MS;

    console.log('Operation                    | Mean (ms) | p50 (ms) | p95 (ms) | p99 (ms) | ≤5ms?');
    console.log('-----------------------------|-----------|----------|----------|----------|-----------');
    const rows = [
        ['generateOTA()',              otaStats],
        ['buildStealthTransaction()',  stealthStats],
        ['Plain TX creation',          plainStats],
        ['deriveOneTimePrivKey()',      deriveStats],
        ['scanTransactions(100 TXs)',  scanStats],
        [`generateStealthWallet() [${WALLET_SAMPLES}s]`, walletStats],
    ];
    for (const [name, s] of rows) {
        const pass = parseFloat(s.mean) < THRESHOLD_MS ? '✅' : '❌';
        console.log(`${name.padEnd(29)}| ${s.mean.padEnd(10)}| ${s.p50.padEnd(9)}| ${s.p95.padEnd(9)}| ${s.p99.padEnd(9)}| ${pass}`);
    }

    console.log(`\n  Overhead (stealth vs plain): ${overhead_ms.toFixed(3)} ms/TX`);
    console.log(`  VANET budget threshold:      ${THRESHOLD_MS} ms`);
    console.log(`  Privacy novelty claim (overhead < ${THRESHOLD_MS}ms): ${withinBudget ? '✅ SUPPORTED' : '⚠️  EXCEEDED'}`);
    console.log(`\n  [Note] generateOTA() v1 expected: mean ~0.65ms, p50 ~0.52ms, p95 ~0.58ms`);

    // ─── Export JSON ──────────────────────────────────────────────────────────
    const out = {
        rq: 'RQ3',
        version: 'merged-v1v2',
        setup:   { samples: SAMPLES, walletSamples: WALLET_SAMPLES, thresholdMs: THRESHOLD_MS, precision: 'hrtime.bigint() nanoseconds' },
        ota:     { ...otaStats,     rawMs: otaTimes },
        stealth: { ...stealthStats, rawMs: stealthTxTimes },
        plain:   { ...plainStats,   rawMs: plainTxTimes },
        derive:  { ...deriveStats,  rawMs: deriveTimes },
        scan:    { ...scanStats,    rawMs: scanTimes },
        wallet:  { ...walletStats,  rawMs: walletTimes },
        conclusion: {
            overheadMs: overhead_ms.toFixed(3),
            withinBudget,
            privacyNoveltyClaim: withinBudget,
        },
        timestamp: new Date().toISOString(),
    };

    if (process.env.BENCH_JSON_OUT) {
        fs.writeFileSync(process.env.BENCH_JSON_OUT, JSON.stringify({
            rq: 'RQ3',
            otaMean: otaStats.rawMean, otaP50: parseFloat(otaStats.p50),
            otaP95: parseFloat(otaStats.p95), otaP99: parseFloat(otaStats.p99),
            walletMean: walletStats.rawMean,
        }, null, 2));
    }
    const resultsDir = path.join(__dirname, 'results');
    if (!fs.existsSync(resultsDir)) fs.mkdirSync(resultsDir, { recursive: true });
    fs.writeFileSync(path.join(resultsDir, 'rq3_crypto_overhead.json'), JSON.stringify(out, null, 2));
    return out;
}

module.exports = { main };
if (require.main === module) main().catch(console.error);
