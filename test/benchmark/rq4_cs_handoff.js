'use strict';
const fs = require('fs');
/**
 * RQ4: CS Handoff Authentication Latency
 * 500 cross-zone handoff scenarios (sign + verify)
 * Expect: sign median ~0.5ms, verify median ~2.4ms, total median ~3.0ms
 */
const CooperationService = require('../../src/service/cooperationService');
const CryptoService      = require('../../src/service/cryptoService');
const BatteryStateStore  = require('../../src/execution/batteryStateStore');

const SCENARIOS = 500;

function percentile(sorted, p) {
    return sorted[Math.min(Math.floor(sorted.length * p), sorted.length - 1)];
}

function setupNode() {
    const crypto = new CryptoService();
    const { privateKey, publicKey } = crypto.generateKeyPair();

    const store = new BatteryStateStore();
    store.applyBlock({
        index: 1,
        transactions: [{
            txType: 'BATTERY_MINT',
            batteryData: {
                batteryId: 'BAT-HANDOFF', ownerNodeId: 'node-0',
                initialCycleCount: 50, initialHealthScore: 88,
                nominalCapacity: 75, maxCycle: 500, manufacturer: 'CATL',
            },
            timestamp: Date.now(), from: 's1',
        }],
    });
    store.applyBlock({
        index: 2,
        transactions: [{
            txType: 'BATTERY_DEPOSIT',
            batteryData: { batteryId: 'BAT-HANDOFF', stationNodeId: 'station-A' },
            timestamp: Date.now(), from: 'node-0', to: 'station-A',
        }],
    });

    const blockchain = { batteryStateStore: store, blocks: [] };
    const cs = new CooperationService({
        nodeId: 'node-0',
        cryptoService: crypto,
        blockchain,
    });

    return { cs, crypto, privateKey, publicKey };
}

async function main() {
    console.log('='.repeat(55));
    console.log('RQ4: CS Handoff Authentication Latency');
    console.log(`     ${SCENARIOS} cross-zone scenarios (secp256k1 ECDSA)`);
    console.log('='.repeat(55) + '\n');

    const { cs, privateKey, publicKey } = setupNode();

    const signMs   = [];
    const verifyMs = [];

    process.stdout.write('Running scenarios...');
    for (let i = 0; i < SCENARIOS; i++) {
        // Sign: Exit RSU generates CS Certificate
        const t0 = performance.now();
        const cert = cs.exportCSCertificate('node-0', privateKey);
        const t1 = performance.now();
        signMs.push(t1 - t0);

        // Verify: Entry RSU verifies certificate
        const t2 = performance.now();
        cs.verifyCSCertificate(cert, publicKey);
        const t3 = performance.now();
        verifyMs.push(t3 - t2);

        if ((i + 1) % 100 === 0) process.stdout.write(` ${i + 1}`);
    }
    console.log('\n');

    signMs.sort((a, b) => a - b);
    verifyMs.sort((a, b) => a - b);
    const totalMs = Array.from({ length: SCENARIOS }, (_, i) => signMs[i] + verifyMs[i]).sort((a, b) => a - b);

    const BUDGET = 5.0; // ms

    console.log('Sign (Exit RSU — exportCSCertificate):');
    console.log(`  median = ${percentile(signMs, 0.50).toFixed(3)} ms   [expect: ~0.5 ms]`);
    console.log(`  p99    = ${percentile(signMs, 0.99).toFixed(3)} ms   [expect: ~1.2 ms]`);
    console.log(`  mean   = ${(signMs.reduce((s,v)=>s+v,0)/signMs.length).toFixed(3)} ms`);

    console.log('\nVerify (Entry RSU — verifyCSCertificate):');
    console.log(`  median = ${percentile(verifyMs, 0.50).toFixed(3)} ms  [expect: ~2.4 ms]`);
    console.log(`  p99    = ${percentile(verifyMs, 0.99).toFixed(3)} ms  [expect: ~3.2 ms]`);
    console.log(`  mean   = ${(verifyMs.reduce((s,v)=>s+v,0)/verifyMs.length).toFixed(3)} ms`);

    const totalMedian = percentile(totalMs, 0.50);
    const totalP99    = percentile(totalMs, 0.99);
    console.log('\nTotal cross-zone migration latency:');
    console.log(`  median = ${totalMedian.toFixed(3)} ms  [expect: ~3.0 ms]`);
    console.log(`  p99    = ${totalP99.toFixed(3)} ms  [expect: ~3.2 ms]`);
    console.log(`  VANET budget: ${BUDGET} ms`);
    console.log(`  Pass: ${totalMedian < BUDGET ? '✅ YES' : '❌ NO'} (median ${totalMedian.toFixed(3)} < ${BUDGET} ms)`);

    // ── Export JSON metrics ──────────────────────────────────────────────────
    if (process.env.BENCH_JSON_OUT) {
        const signMean   = signMs.reduce((s, v) => s + v, 0) / signMs.length;
        const verifyMean = verifyMs.reduce((s, v) => s + v, 0) / verifyMs.length;
        fs.writeFileSync(process.env.BENCH_JSON_OUT, JSON.stringify({
            rq: 'RQ4',
            signMedian:   percentile(signMs,   0.50),
            signP99:      percentile(signMs,   0.99),
            signMean,
            verifyMedian: percentile(verifyMs, 0.50),
            verifyP99:    percentile(verifyMs, 0.99),
            verifyMean,
            totalMedian,
            totalP99,
            pass: totalMedian < BUDGET,
        }, null, 2));
    }
}

main().catch(console.error);
