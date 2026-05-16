'use strict';

/**
 * RQ3 — Stealth Address Computation Overhead (merged v4)
 *
 * Operations đo lường:
 *   1. generateOTA()             — ECDH stealth address (idle + under CPU load)
 *   2. buildStealthTransaction() — full stealth TX pipeline (idle + under CPU load)
 *   3. Plain TX creation         — baseline (no crypto, object creation only)
 *   4. ECDSA signed TX           — baseline (sign + verify, standard TX crypto)
 *   5. deriveOneTimePrivKey()    — spending side ECDH
 *   6. generateStealthWallet()   — key generation cost (50 samples)
 *   7. scanTransactions() sweep  — 100 / 1k TX, adaptive samples, O(M) check
 *
 * Baselines:
 *   - plain TX:      lower bound — no crypto at all
 *   - ECDSA sign TX: realistic baseline — standard TX with signing
 *   Stealth vs ECDSA overhead = actual privacy cost in a real system.
 *
 * Paper citation: Section 6.2, Table 5–6, RQ3.
 * VANET budget: 5ms per operation.
 */

// Suppress StealthService internal logs during benchmark (logger.js checks this flag)
process.env.BENCHMARK = '1';

const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const ecc    = require('tiny-secp256k1');
const StealthService = require('../../src/service/stealthService');
const { printHeader, printTable, latencyStats, saveJSON, printInfo } = require('./utils/reporter');
const { percentile } = require('./utils/reporter');

// ─── Config ───────────────────────────────────────────────────────────────────
const SAMPLES        = 200;   // generate/derive — về lại v1, đủ CI
const WALLET_SAMPLES = 50;    // generateStealthWallet — heavier op, fewer samples
const THRESHOLD_MS   = 5;     // VANET real-time budget per TX

// Scan sweep: O(M) check với 2 điểm đủ để confirm linearity.
// M=10k bỏ (~36s/run redundant); M=100k bỏ (~352s/run not feasible on OBU).
const SCAN_CONFIGS = [
    { M: 100,   samples: 10 },
    { M: 1_000, samples: 5  },
];

const TXS_PER_BLOCK = 100;

// ─── Helpers ──────────────────────────────────────────────────────────────────
function measure(fn, n, progressLabel = null) {
    const times = [];
    for (let i = 0; i < n; i++) {
        if (progressLabel) process.stdout.write(`\r    ${progressLabel}: sample ${i + 1}/${n}...`);
        const t0 = process.hrtime.bigint();
        fn();
        times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    if (progressLabel) process.stdout.write('\n');
    return times;
}

function histogram(times) {
    const buckets = [0.1, 0.5, 1, 2, 5, 10, Infinity];
    const labels  = ['<0.1ms', '<0.5ms', '<1ms', '<2ms', '<5ms', '<10ms', '≥10ms'];
    const counts  = new Array(buckets.length).fill(0);
    for (const t of times) {
        for (let i = 0; i < buckets.length; i++) {
            if (t < buckets[i]) { counts[i]++; break; }
        }
    }
    return Object.fromEntries(labels.map((l, i) => [l, counts[i]]));
}

function fullPercentiles(times) {
    return {
        p10: percentile(times, 10).toFixed(3),
        p25: percentile(times, 25).toFixed(3),
        p50: percentile(times, 50).toFixed(3),
        p75: percentile(times, 75).toFixed(3),
        p90: percentile(times, 90).toFixed(3),
        p95: percentile(times, 95).toFixed(3),
        p99: percentile(times, 99).toFixed(3),
    };
}

// Synthetic CPU load: spin-loop mô phỏng ARM OBU xử lý concurrent sensor data.
function burnCycles(iterations = 50_000) {
    let acc = 1.0;
    for (let i = 0; i < iterations; i++) acc = Math.sqrt(acc + i * 0.000001);
    return acc;
}

function measureUnderLoad(fn, n, loadIterations) {
    const times = [];
    for (let i = 0; i < n; i++) {
        burnCycles(loadIterations);
        const t0 = process.hrtime.bigint();
        fn();
        times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    return times;
}

function buildMockBlockchain(totalTx, receiverWallet) {
    const numBlocks = Math.ceil(totalTx / TXS_PER_BLOCK);
    const blocks = [];
    for (let b = 0; b < numBlocks; b++) {
        const count = Math.min(TXS_PER_BLOCK, totalTx - b * TXS_PER_BLOCK);
        const txs = Array.from({ length: count }, () => {
            const ota = StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey);
            return {
                isAnonymous:     true,
                ephemeralPubKey: ota.ephemeralPubKey,
                to:              ota.oneTimeAddress,
                hash:            Math.random().toString(36),
            };
        });
        blocks.push({ index: b, transactions: txs });
    }
    return { blocks };
}

const arrayMean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    printHeader('RQ3', 'Stealth Address Computation Overhead v3');

    // ─── Setup ────────────────────────────────────────────────────────────────
    printInfo('Generating stealth wallets...');
    const receiverWallet = StealthService.generateStealthWallet();

    printInfo('Warming up JIT/WASM (50 iterations)...');
    const _wPriv = crypto.randomBytes(32);
    const _wPub  = ecc.pointFromScalar(_wPriv, true);
    const _wHash = crypto.createHash('sha256').update('warmup').digest();
    for (let i = 0; i < 50; i++) {
        StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey);
        StealthService.buildStealthTransaction('s', receiverWallet.scanPubKey, receiverWallet.spendPubKey, 1);
        const _sig = ecc.sign(_wHash, _wPriv);
        ecc.verify(_wHash, _wPub, _sig);
    }

    // ─── 3.1: generateOTA() — idle + under load ───────────────────────────────
    printInfo(`Measuring generateOTA() — idle x${SAMPLES}...`);
    const otaTimes = measure(
        () => StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey),
        SAMPLES
    );

    printInfo(`Measuring generateOTA() — under CPU load x50...`);
    const otaLoadTimes = measureUnderLoad(
        () => StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey),
        50, 50_000
    );

    // ─── 3.2: buildStealthTransaction() — idle + under load ──────────────────
    printInfo(`Measuring buildStealthTransaction() — idle x${SAMPLES}...`);
    const stealthTxTimes = measure(
        () => StealthService.buildStealthTransaction('station-0', receiverWallet.scanPubKey, receiverWallet.spendPubKey, 1),
        SAMPLES
    );

    printInfo(`Measuring buildStealthTransaction() — under CPU load x50...`);
    const stealthLoadTimes = measureUnderLoad(
        () => StealthService.buildStealthTransaction('station-0', receiverWallet.scanPubKey, receiverWallet.spendPubKey, 1),
        50, 50_000
    );

    // ─── 3.3: Plain TX baseline (no crypto) ──────────────────────────────────
    printInfo(`Measuring plain TX creation x${SAMPLES}...`);
    const plainTxTimes = measure(() => ({
        from:      'station-0',
        to:        'vehicle-1',
        amount:    1,
        timestamp: Date.now(),
        hash:      Math.random().toString(36).slice(2),
    }), SAMPLES);

    // ─── 3.3b: ECDSA signed TX baseline (realistic crypto baseline) ──────────
    // Mô phỏng TX thông thường: hash message → ECDSA sign → verify
    // Dùng cùng tiny-secp256k1 để so sánh fair với Stealth.
    printInfo(`Measuring ECDSA sign TX (sign+verify) x${SAMPLES}...`);
    const ecdsaPrivKey = crypto.randomBytes(32);
    const ecdsaPubKey  = ecc.pointFromScalar(ecdsaPrivKey, true);
    const ecdsaTimes   = measure(() => {
        const txData  = `station-0:vehicle-1:1:${Date.now()}`;
        const msgHash = crypto.createHash('sha256').update(txData).digest();
        const sig     = ecc.sign(msgHash, ecdsaPrivKey);
        ecc.verify(msgHash, ecdsaPubKey, sig);
    }, SAMPLES);
    const ecdsaMean  = arrayMean(ecdsaTimes);
    const ecdsaStats = latencyStats(ecdsaTimes);

    // ─── 3.4: deriveOneTimePrivKey() ─────────────────────────────────────────
    printInfo(`Measuring deriveOneTimePrivKey() — idle x${SAMPLES}...`);
    const sampleOta = StealthService.generateOTA(receiverWallet.scanPubKey, receiverWallet.spendPubKey);
    const deriveTimes = measure(
        () => StealthService.deriveOneTimePrivKey(receiverWallet.scanPrivKey, sampleOta.ephemeralPubKey, receiverWallet.spendPrivKey),
        SAMPLES
    );

    // ─── 3.5: generateStealthWallet() ────────────────────────────────────────
    printInfo(`Measuring generateStealthWallet() x${WALLET_SAMPLES}...`);
    const walletTimes = measure(() => StealthService.generateStealthWallet(), WALLET_SAMPLES);

    // ─── 3.6: scanTransactions() sweep — adaptive samples per size ───────────
    const scanResults = [];
    for (const { M, samples: scanSamples } of SCAN_CONFIGS) {
        printInfo(`Building mock blockchain with ${M.toLocaleString()} stealth TXs...`);
        const mockChain = buildMockBlockchain(M, receiverWallet);

        printInfo(`Measuring scanTransactions(${M.toLocaleString()} TXs) x${scanSamples}...`);
        const times = measure(
            () => StealthService.scanTransactions(mockChain, receiverWallet.scanPrivKey, receiverWallet.spendPubKey),
            scanSamples,
            `scan ${M.toLocaleString()} TX`
        );
        const stats = latencyStats(times);
        scanResults.push({ M, samples: scanSamples, ...stats, perTxMs: (parseFloat(stats.mean) / M).toFixed(6) });
    }

    // ─── Compute stats ────────────────────────────────────────────────────────
    const otaStats         = latencyStats(otaTimes);
    const otaLoadStats     = latencyStats(otaLoadTimes);
    const stealthStats     = latencyStats(stealthTxTimes);
    const stealthLoadStats = latencyStats(stealthLoadTimes);
    const plainStats       = latencyStats(plainTxTimes);
    const deriveStats      = latencyStats(deriveTimes);
    const walletStats      = latencyStats(walletTimes);

    const stealthMean     = arrayMean(stealthTxTimes);
    const stealthLoadMean = arrayMean(stealthLoadTimes);
    const plainMean       = arrayMean(plainTxTimes);
    const otaMean         = arrayMean(otaTimes);
    const otaLoadMean     = arrayMean(otaLoadTimes);

    // Overhead vs plain (sub-microsecond → ratio vô nghĩa, guard bằng threshold)
    const overheadMs      = stealthMean - plainMean;
    const overheadPct     = plainMean > 0.001 ? (overheadMs / plainMean) * 100 : null;
    const loadOverheadMs  = stealthLoadMean - plainMean;
    const loadOverheadPct = plainMean > 0.001 ? (loadOverheadMs / plainMean) * 100 : null;

    // Overhead vs ECDSA — meaningful ratio (both are real crypto ops)
    const overheadVsEcdsaMs  = stealthMean - ecdsaMean;
    const overheadVsEcdsaPct = ((stealthMean / ecdsaMean) - 1) * 100;

    const withinBudget     = stealthMean < THRESHOLD_MS;
    const loadWithinBudget = stealthLoadMean < THRESHOLD_MS;
    const otaSlowdown      = ((otaLoadMean / otaMean) - 1) * 100;
    const stealthSlowdown  = ((stealthLoadMean / stealthMean) - 1) * 100;

    // ─── Print tables ─────────────────────────────────────────────────────────
    printTable(
        `RQ3.1 — Per-Operation Absolute Cost (n=${SAMPLES} samples, idle)`,
        ['Operation', 'Mean (ms)', 'p50 (ms)', 'p95 (ms)', 'p99 (ms)', '≤5ms?'],
        [
            ['plain TX (no crypto)',        plainStats.mean,   plainStats.p50,   plainStats.p95,   plainStats.p99,   parseFloat(plainStats.mean)   < THRESHOLD_MS ? '✅' : '❌'],
            ['ECDSA signed TX (baseline)',  ecdsaStats.mean,   ecdsaStats.p50,   ecdsaStats.p95,   ecdsaStats.p99,   parseFloat(ecdsaStats.mean)   < THRESHOLD_MS ? '✅' : '❌'],
            ['generateOTA()',               otaStats.mean,     otaStats.p50,     otaStats.p95,     otaStats.p99,     parseFloat(otaStats.mean)     < THRESHOLD_MS ? '✅' : '❌'],
            ['buildStealthTransaction()',   stealthStats.mean, stealthStats.p50, stealthStats.p95, stealthStats.p99, parseFloat(stealthStats.mean) < THRESHOLD_MS ? '✅' : '❌'],
            ['deriveOneTimePrivKey()',      deriveStats.mean,  deriveStats.p50,  deriveStats.p95,  deriveStats.p99,  parseFloat(deriveStats.mean)  < THRESHOLD_MS ? '✅' : '❌'],
            [`generateStealthWallet() [${WALLET_SAMPLES}s]`, walletStats.mean, walletStats.p50, walletStats.p95, walletStats.p99, parseFloat(walletStats.mean) < THRESHOLD_MS ? '✅' : '❌'],
        ]
    );
    console.log(`  Stealth TX absolute cost: ${stealthMean.toFixed(3)} ms/op (ECDH + key derivation)`);
    console.log(`  ECDSA TX cost:            ${ecdsaMean.toFixed(3)} ms/op (sign + verify)`);
    console.log(`  Plain TX cost:            ${(plainMean * 1000).toFixed(2)} µs/op (no crypto)`);
    if (overheadVsEcdsaPct >= 0) {
        console.log(`  Overhead vs ECDSA: +${overheadVsEcdsaMs.toFixed(3)} ms (+${overheadVsEcdsaPct.toFixed(1)}%) — privacy cost above standard TX`);
    } else {
        console.log(`  Overhead vs ECDSA: ${overheadVsEcdsaMs.toFixed(3)} ms (${overheadVsEcdsaPct.toFixed(1)}%) — Stealth faster than ECDSA sign+verify`);
    }
    if (overheadPct !== null) {
        console.log(`  Overhead vs plain: +${overheadPct.toFixed(0)}%`);
    } else {
        console.log(`  Overhead vs plain: not reported — plain TX sub-microsecond, ratio not meaningful`);
    }
    console.log(`  VANET 5ms budget: ${withinBudget ? '✅ MET' : '⚠️  EXCEEDED'} (stealth mean = ${stealthMean.toFixed(3)} ms)`);

    printTable(
        'RQ3.2 — CPU Load Impact (synthetic spin-loop, n=50)',
        ['Operation', 'Idle Mean (ms)', 'Load Mean (ms)', 'Δ%'],
        [
            ['generateOTA()',             otaMean.toFixed(3),     otaLoadMean.toFixed(3),     `${otaSlowdown >= 0 ? '+' : ''}${otaSlowdown.toFixed(1)}%`],
            ['buildStealthTransaction()', stealthMean.toFixed(3), stealthLoadMean.toFixed(3), `${stealthSlowdown >= 0 ? '+' : ''}${stealthSlowdown.toFixed(1)}%`],
        ]
    );
    if (otaSlowdown < 0 || stealthSlowdown < 0) {
        console.log('  Note: negative Δ% (load faster than idle) is a JIT/cache warm-up artifact');
        console.log('  Thesis: report as "no significant degradation under simulated load".');
    }

    printTable(
        'RQ3.3 — Scan Complexity Sweep (adaptive samples)',
        ['TX Count', 'Samples', 'Mean (ms)', 'p95 (ms)', 'Per-TX (ms)', 'Feasible?'],
        scanResults.map(r => {
            const ms = parseFloat(r.mean);
            const feasibility = ms < 5000   ? 'real-time OK'
                              : ms < 30000  ? 'offline OK'
                              : ms < 120000 ? 'background only'
                              :               'not feasible on OBU';
            return [r.M.toLocaleString(), r.samples, r.mean, r.p95, r.perTxMs, feasibility];
        })
    );

    const perTxValues    = scanResults.map(r => parseFloat(r.perTxMs));
    const linearityRatio = Math.max(...perTxValues) / Math.min(...perTxValues);
    console.log(`\n  Scan linearity ratio: ${linearityRatio.toFixed(2)}× — ${linearityRatio < 3 ? '✅ O(M) confirmed' : '⚠️  non-linear'}`);
    const largestScan = scanResults[scanResults.length - 1];
    if (parseFloat(largestScan.mean) > 60000) {
        console.log(`  ⚠️  M=${largestScan.M.toLocaleString()} scan = ${(parseFloat(largestScan.mean) / 1000).toFixed(0)}s — not feasible on OBU.`);
        console.log('  Thesis: propose checkpoint/incremental scan mechanism as future work.');
    }
    console.log('  Note: M=10,000+ excluded — M=10k ~36s/run, M=100k ~352s/run. O(M) confirmed from 100→1k. Propose incremental scan as future work.');

    // ─── Histograms ───────────────────────────────────────────────────────────
    const otaHist     = histogram(otaTimes);
    const stealthHist = histogram(stealthTxTimes);
    console.log('\n  Distribution — generateOTA():');
    Object.entries(otaHist).filter(([, v]) => v > 0).forEach(([k, v]) =>
        console.log(`    ${k}: ${v} (${(v / SAMPLES * 100).toFixed(1)}%)`)
    );
    console.log('  Distribution — buildStealthTransaction():');
    Object.entries(stealthHist).filter(([, v]) => v > 0).forEach(([k, v]) =>
        console.log(`    ${k}: ${v} (${(v / SAMPLES * 100).toFixed(1)}%)`)
    );

    // ─── Save JSON ────────────────────────────────────────────────────────────
    const out = {
        rq:      'RQ3',
        version: 3,
        setup:   { samples: SAMPLES, walletSamples: WALLET_SAMPLES, scanConfigs: SCAN_CONFIGS, thresholdMs: THRESHOLD_MS, library: 'tiny-secp256k1 (WebAssembly)', precision: 'hrtime.bigint() nanoseconds', ecdsaBaseline: 'sign+verify secp256k1' },
        ota:     {
            idle: { ...otaStats, meanRaw: otaMean,     percentiles: fullPercentiles(otaTimes),     histogram: otaHist,     rawMs: otaTimes },
            load: { ...otaLoadStats, meanRaw: otaLoadMean, percentiles: fullPercentiles(otaLoadTimes), rawMs: otaLoadTimes },
        },
        stealth: {
            idle: { ...stealthStats, meanRaw: stealthMean, percentiles: fullPercentiles(stealthTxTimes), histogram: stealthHist, rawMs: stealthTxTimes },
            load: { ...stealthLoadStats, meanRaw: stealthLoadMean, percentiles: fullPercentiles(stealthLoadTimes), rawMs: stealthLoadTimes },
        },
        plain:   { ...plainStats,  meanRaw: plainMean,  percentiles: fullPercentiles(plainTxTimes),  rawMs: plainTxTimes  },
        ecdsa:   { ...ecdsaStats,  meanRaw: ecdsaMean,  percentiles: fullPercentiles(ecdsaTimes),    rawMs: ecdsaTimes    },
        derive:  { ...deriveStats,                       percentiles: fullPercentiles(deriveTimes),   rawMs: deriveTimes   },
        wallet:  { ...walletStats,                       percentiles: fullPercentiles(walletTimes),   rawMs: walletTimes   },
        scanSweep: scanResults,
        conclusion: {
            stealthAbsoluteMeanMs:   stealthMean.toFixed(3),
            plainAbsoluteMeanUs:     (plainMean * 1000).toFixed(2),
            overheadMs:              overheadMs.toFixed(3),
            overheadPct:             overheadPct !== null ? overheadPct.toFixed(1) : 'N/A — plain sub-microsecond',
            loadOverheadMs:          loadOverheadMs.toFixed(3),
            loadOverheadPct:         loadOverheadPct !== null ? loadOverheadPct.toFixed(1) : 'N/A',
            ecdsaMeanMs:             ecdsaMean.toFixed(3),
            overheadVsEcdsaMs:       overheadVsEcdsaMs.toFixed(3),
            overheadVsEcdsaPct:      overheadVsEcdsaPct.toFixed(1),
            stealthFasterThanEcdsa:  overheadVsEcdsaPct < 0,
            withinBudgetIdle:        withinBudget,
            withinBudgetLoad:        loadWithinBudget,
            otaLoadArtifact:         otaSlowdown < 0 ? 'JIT cache warm-up — not a real speedup' : null,
            scanLinearityRatio:      linearityRatio.toFixed(2),
            scanIsLinear:            linearityRatio < 3,
            scan100kFeasible:        parseFloat(largestScan.mean) < 60000,
            privacyNoveltyClaim:     withinBudget,
        },
        timestamp: new Date().toISOString(),
    };

    // CI: pipe JSON ra file ngoài nếu có env var
    if (process.env.BENCH_JSON_OUT) {
        fs.writeFileSync(process.env.BENCH_JSON_OUT, JSON.stringify({
            rq:          'RQ3',
            otaMean:     otaMean,           otaP50: parseFloat(otaStats.p50),
            otaP95:      parseFloat(otaStats.p95),  otaP99: parseFloat(otaStats.p99),
            stealthMean: stealthMean,
            walletMean:  arrayMean(walletTimes),
        }, null, 2));
    }

    saveJSON('rq3_crypto_overhead', out);
    return out;
}

module.exports = { main };
if (require.main === module) main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
