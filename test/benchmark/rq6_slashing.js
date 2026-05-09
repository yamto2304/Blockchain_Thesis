'use strict';
const fs = require('fs');
/**
 * RQ6: Slashing Protocol — Fraud Detection Rate
 * 4 fraud transactions (cycle-count rollback) + 4 honest, interleaved
 * Expect: TPR = 1.000, FPR = 0.000, Layer: L3 + L4
 */
const BatteryNFTContract = require('../../src/execution/contracts/batteryNFTContract');
const { z } = require('zod');

// ─── Minimal Zod schemas (subset chạy standalone) ────────────────────────────
const schemas = {
    BATTERY_MINT: z.object({
        batteryId:          z.string(),
        ownerNodeId:        z.string(),
        initialCycleCount:  z.number().int().min(0),
        initialHealthScore: z.number().min(0).max(100),
        nominalCapacity:    z.number().positive(),
        maxCycle:           z.number().int().positive(),
        manufacturer:       z.string(),
        ownerStealth:       z.string().optional(),
        stationNodeId:      z.string().optional(),
        createdAt:          z.number().optional(),
    }),
    BATTERY_MEASURE: z.object({
        batteryId:   z.string(),
        cycleCount:  z.number().int().min(0),
        healthScore: z.number().min(0).max(100),
        measuredAt:  z.number(),
    }),
};

const contract = new BatteryNFTContract(schemas);

// ─── Init battery với cycleCount=100 ─────────────────────────────────────────
const mintResult = contract.execute({
    txType: 'BATTERY_MINT',
    batteryData: {
        batteryId: 'BAT-RQ6', ownerNodeId: 'node-0',
        initialCycleCount: 100, initialHealthScore: 85,
        nominalCapacity: 75, maxCycle: 500, manufacturer: 'CATL',
    },
    timestamp: Date.now(), from: 'station-1',
}, null);

if (!mintResult.valid) {
    console.error('MINT failed:', mintResult.reason);
    process.exit(1);
}
let state = mintResult.stateChange;

// ─── Transaction sequence: 4 fraud + 4 honest, interleaved ───────────────────
// Cycle sequence: 100 → (fraud: 90) → 105 → (fraud: 80) → 110 → (fraud: 100) → 115 → (fraud: 50) → 120
const transactions = [
    { label: 'FRAUD',  cycleCount: 90,  type: 'fraud'  },
    { label: 'HONEST', cycleCount: 105, type: 'honest' },
    { label: 'FRAUD',  cycleCount: 80,  type: 'fraud'  },
    { label: 'HONEST', cycleCount: 110, type: 'honest' },
    { label: 'FRAUD',  cycleCount: 100, type: 'fraud'  },
    { label: 'HONEST', cycleCount: 115, type: 'honest' },
    { label: 'FRAUD',  cycleCount: 50,  type: 'fraud'  },
    { label: 'HONEST', cycleCount: 120, type: 'honest' },
];

let truePositives  = 0;
let falsePositives = 0;
let trueNegatives  = 0;
let falseNegatives = 0;

console.log('='.repeat(60));
console.log('RQ6: Slashing Protocol — Fraud Detection Rate');
console.log('     Setup: 4 fraud + 4 honest measurements (interleaved)');
console.log('='.repeat(60) + '\n');
console.log('TX# | Type   | cycleCount | L3 Result    | Correct?');
console.log('----|--------|------------|--------------|--------');

for (let i = 0; i < transactions.length; i++) {
    const tx     = transactions[i];
    const result = contract.execute({
        txType: 'BATTERY_MEASURE',
        batteryData: {
            batteryId:   'BAT-RQ6',
            cycleCount:  tx.cycleCount,
            healthScore: 84,
            measuredAt:  Date.now(),
        },
        timestamp: Date.now(), from: 'station-1',
    }, state);

    const rejected = !result.valid;   // true → L3 rejected (MONOTONIC_VIOLATION)
    const correct  = (tx.type === 'fraud'  &&  rejected)
                  || (tx.type === 'honest' && !rejected);

    if (tx.type === 'fraud')  { rejected  ? truePositives++  : falseNegatives++; }
    else                      { !rejected ? trueNegatives++  : falsePositives++;  }

    if (!rejected) state = result.stateChange; // Apply only valid state changes

    const outcome = rejected ? 'REJECTED    ' : 'ACCEPTED    ';
    console.log(
        `  ${String(i + 1).padStart(2)}  | ${tx.label.padEnd(6)} | ${String(tx.cycleCount).padStart(10)} | ${outcome} | ${correct ? '✅' : '❌'}`
    );
}

const tpr = truePositives  / (truePositives  + falseNegatives || 1);
const fpr = falsePositives / (falsePositives + trueNegatives  || 1);

console.log('\n--- Results (RQ6) ---');
console.log(`  True Positives  (fraud → REJECTED):  ${truePositives}`);
console.log(`  False Negatives (fraud → ACCEPTED):  ${falseNegatives}`);
console.log(`  True Negatives  (honest → ACCEPTED): ${trueNegatives}`);
console.log(`  False Positives (honest → REJECTED): ${falsePositives}`);
console.log(`\n  TPR = ${tpr.toFixed(3)}   [expect: 1.000] ${tpr === 1.0 ? '✅' : '❌'}`);
console.log(`  FPR = ${fpr.toFixed(3)}   [expect: 0.000] ${fpr === 0.0 ? '✅' : '❌'}`);
console.log('  Layer: L3 (BatteryNFTContract), L4 (mempool check)');

// ── Export JSON metrics ──────────────────────────────────────────────────────
if (process.env.BENCH_JSON_OUT) {
    fs.writeFileSync(process.env.BENCH_JSON_OUT, JSON.stringify({
        rq: 'RQ6',
        tpr, fpr,
        truePositives, falseNegatives, trueNegatives, falsePositives,
    }, null, 2));
}
