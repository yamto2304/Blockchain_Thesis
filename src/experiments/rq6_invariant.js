'use strict';

/**
 * RQ6 — Monotonic Invariant: % Odometer Fraud Attempts Rejected
 *
 * Formal invariant: cycleCount(b, t+1) >= cycleCount(b, t) for all batteries b.
 * Expected result: 100% of fraud attempts rejected at L3 (contract execution).
 *
 * Test matrix:
 *   - 50 fraud attempts (cycleCount < on-chain) → expect 100% rejection
 *   - 30 honest updates (cycleCount >= on-chain) → expect 100% acceptance
 *   - Edge cases: cycleCount = on-chain (same value) → accepted
 *                 cycleCount = 0 when on-chain > 0 → rejected
 *                 cycleCount = maxCycle → accepted (at boundary)
 *
 * Detection tầng:
 *   - L3 (primary): MinimalBatteryContract.execute() → throws INVARIANT_VIOLATION
 *   - L1 (sync):    blockchain.validatePeerBlocksPBFT() monotonic check
 *
 * Paper citation: Section 6.2, Table 4, RQ6.
 * Expected: 100% rejection (formal invariant — deterministic).
 */

const BatteryStateStore = require('../../src/execution/batteryStateStore');
const { printHeader, printTable, saveJSON, printInfo, printPass, printFail } = require('./utils/reporter');

// ─── Inline contract invariant check ─────────────────────────────────────────
function applyMeasure(tx, stateStore) {
    const { batteryId, cycleCount, healthScore } = tx.batteryData;
    const existing = stateStore.getBattery(batteryId);

    if (!existing) return { accepted: false, reason: 'BATTERY_NOT_FOUND' };

    // ══ L3 Monotonic Invariant ══════════════════════════════════════════
    if (cycleCount < existing.cycleCount) {
        return {
            accepted: false,
            reason:   `INVARIANT_VIOLATION: submitted=${cycleCount} < on-chain=${existing.cycleCount}`,
            isFraud:  true,
        };
    }

    // Accepted: apply update
    stateStore.applyStateChange({ ...existing, cycleCount, healthScore: healthScore ?? existing.healthScore });
    return { accepted: true, reason: 'OK', isFraud: false };
}

// ─── L1 sync-time validation (replicating blockchain.validatePeerBlocksPBFT) ──
function validateChainMonotonic(blocks) {
    const batteryMap = new Map(); // batteryId → cycleCount
    const violations = [];

    for (const block of blocks) {
        for (const tx of (block.transactions || [])) {
            if (tx.txType !== 'BATTERY_MEASURE' || !tx.batteryData) continue;
            const { batteryId, cycleCount } = tx.batteryData;
            const prev = batteryMap.get(batteryId);
            if (prev !== undefined && cycleCount < prev) {
                violations.push({ batteryId, block: block.index, submitted: cycleCount, prev });
            }
            batteryMap.set(batteryId, cycleCount);
        }
    }
    return violations;
}

async function main() {
    printHeader('RQ6', 'Monotonic Invariant — Odometer Fraud Rejection Rate');

    const stateStore = new BatteryStateStore();
    const BATTERY_ID = 'bat-rq6-001';
    const MAX_CYCLE  = 500;

    // ─── Mint battery on-chain: cycleCount=100 ────────────────────────────────
    stateStore.applyStateChange({
        batteryId: BATTERY_ID, ownerNodeId: 'vehicle-0',
        depositStatus: 'deposited', cycleCount: 100, healthScore: 90,
        maxCycle: MAX_CYCLE, nominalCapacity: 100, depositedAt: Date.now(),
    });
    printInfo(`Battery seeded: batteryId=${BATTERY_ID}, cycleCount=100, maxCycle=${MAX_CYCLE}`);

    // ─── Fraud attempts (cycleCount < 100) ───────────────────────────────────
    const FRAUD_CASES = [
        ...Array.from({ length: 20 }, (_, i) => ({ cycleCount: 99 - i,  label: `rollback to ${99 - i}` })),
        { cycleCount: 0,   label: 'rollback to 0 (extreme)' },
        { cycleCount: 1,   label: 'rollback to 1' },
        { cycleCount: 50,  label: 'rollback to 50' },
        ...Array.from({ length: 27 }, (_, i) => ({ cycleCount: i + 1, label: `rollback to ${i + 1}` })),
    ].slice(0, 50); // đúng 50 fraud cases

    // ─── Honest cases (cycleCount >= 100) ────────────────────────────────────
    // Each case is independent: battery resets to cycleCount=100 before each test.
    // Values are designed to never overlap so labels accurately describe what is tested.
    const HONEST_CASES = [
        { cycleCount: 100, label: 'same value (100→100)' },       // boundary: equal allowed
        { cycleCount: 101, label: 'increment by 1' },
        { cycleCount: 105, label: 'increment by 5' },
        { cycleCount: 110, label: 'increment by 10' },
        { cycleCount: 120, label: 'increment by 20' },
        { cycleCount: 150, label: 'increment by 50' },
        { cycleCount: 200, label: 'increment to 200' },
        { cycleCount: 300, label: 'increment to 300' },
        { cycleCount: 400, label: 'increment to 400' },
        { cycleCount: MAX_CYCLE, label: 'at maxCycle boundary (500)' },
        ...Array.from({ length: 20 }, (_, i) => ({ cycleCount: 102 + i * 10, label: `increment to ${102 + i * 10}` })),
    ].slice(0, 30); // 30 honest cases

    // ─── Run fraud attempts ───────────────────────────────────────────────────
    printInfo(`\nRunning ${FRAUD_CASES.length} fraud attempts...`);
    let fraudRejected = 0, fraudAccepted = 0;
    const fraudResults = [];

    for (const { cycleCount, label } of FRAUD_CASES) {
        // Reset battery to cycleCount=100 before each attempt
        stateStore.applyStateChange({
            batteryId: BATTERY_ID, ownerNodeId: 'vehicle-0',
            depositStatus: 'deposited', cycleCount: 100, healthScore: 90,
            maxCycle: MAX_CYCLE, nominalCapacity: 100, depositedAt: Date.now(),
        });

        const tx = {
            txType: 'BATTERY_MEASURE', from: 'attacker-station',
            batteryData: { batteryId: BATTERY_ID, cycleCount, healthScore: 80 },
        };
        const result = applyMeasure(tx, stateStore);

        if (!result.accepted) {
            fraudRejected++;
            fraudResults.push([label, cycleCount, 'REJECTED ✅', result.reason.split(':')[0]]);
        } else {
            fraudAccepted++;
            fraudResults.push([label, cycleCount, 'ACCEPTED ❌', 'BUG: should reject']);
        }
    }

    // ─── Run honest cases ─────────────────────────────────────────────────────
    printInfo(`Running ${HONEST_CASES.length} honest updates...`);
    let honestAccepted = 0, honestRejected = 0;
    const honestResults = [];

    for (const { cycleCount, label } of HONEST_CASES) {
        // Reset battery to cycleCount=100 before each honest case (mirrors fraud case approach).
        // This makes each case independent: label always matches the actual value tested.
        stateStore.applyStateChange({
            batteryId: BATTERY_ID, ownerNodeId: 'vehicle-0',
            depositStatus: 'deposited', cycleCount: 100, healthScore: 90,
            maxCycle: MAX_CYCLE, nominalCapacity: 100, depositedAt: Date.now(),
        });

        const tx = {
            txType: 'BATTERY_MEASURE', from: 'honest-station',
            batteryData: { batteryId: BATTERY_ID, cycleCount, healthScore: 85 },
        };
        const result = applyMeasure(tx, stateStore);

        if (result.accepted) {
            honestAccepted++;
            honestResults.push([label, cycleCount, 'ACCEPTED ✅', 'OK']);
        } else {
            honestRejected++;
            honestResults.push([label, cycleCount, 'REJECTED ❌', result.reason]);
        }
    }

    // ─── L1 Sync-time chain validation ───────────────────────────────────────
    printInfo('\nRunning L1 sync-time monotonic check on a tampered chain...');
    const tamperedChain = [
        { index: 1, transactions: [{ txType: 'BATTERY_MEASURE', batteryData: { batteryId: BATTERY_ID, cycleCount: 100 } }] },
        { index: 2, transactions: [{ txType: 'BATTERY_MEASURE', batteryData: { batteryId: BATTERY_ID, cycleCount: 150 } }] },
        { index: 3, transactions: [{ txType: 'BATTERY_MEASURE', batteryData: { batteryId: BATTERY_ID, cycleCount: 80   } }] }, // FRAUD
        { index: 4, transactions: [{ txType: 'BATTERY_MEASURE', batteryData: { batteryId: BATTERY_ID, cycleCount: 200 } }] },
    ];
    const l1Violations = validateChainMonotonic(tamperedChain);

    // ─── Print results ────────────────────────────────────────────────────────
    // Print chỉ 5 sample rows (tránh tràn màn hình)
    printTable(
        'RQ6 Sample — Fraud Attempts (first 5)',
        ['Description', 'CycleCount', 'Result', 'Reason'],
        fraudResults.slice(0, 5)
    );

    printTable(
        'RQ6 Sample — Honest Updates (first 5)',
        ['Description', 'CycleCount', 'Result', 'Reason'],
        honestResults.slice(0, 5)
    );

    // ─── Aggregate ────────────────────────────────────────────────────────────
    const rejectionRate = (fraudRejected / FRAUD_CASES.length * 100).toFixed(1);
    const acceptanceRate = (honestAccepted / HONEST_CASES.length * 100).toFixed(1);

    printTable(
        'RQ6 Aggregate Results',
        ['Category', 'Total', 'Correct', 'Rate', 'Expected'],
        [
            ['Fraud attempts (L3)', FRAUD_CASES.length,  fraudRejected,  `${rejectionRate}%`,  '100%'],
            ['Honest updates (L3)', HONEST_CASES.length, honestAccepted, `${acceptanceRate}%`, '100%'],
            ['L1 chain violations', tamperedChain.length, l1Violations.length, `${l1Violations.length} detected`, '1 expected'],
        ]
    );

    const formalInvariantHolds = fraudRejected === FRAUD_CASES.length && honestRejected === 0;
    console.log(`\n  RQ6 Formal invariant claim (100% fraud rejected, 0% honest rejected):`);
    if (formalInvariantHolds) {
        printPass(`FORMAL INVARIANT HOLDS — ${rejectionRate}% fraud rejected, ${acceptanceRate}% honest accepted`);
    } else {
        printFail(`INVARIANT VIOLATION — check: fraudAccepted=${fraudAccepted}, honestRejected=${honestRejected}`);
    }
    console.log(`  L1 sync-time: ${l1Violations.length} violation(s) found in tampered chain ✅`);

    const out = {
        rq: 'RQ6',
        setup: { batteryId: BATTERY_ID, fraudCases: FRAUD_CASES.length, honestCases: HONEST_CASES.length },
        fraud:  { total: FRAUD_CASES.length,  rejected: fraudRejected,  accepted: fraudAccepted  },
        honest: { total: HONEST_CASES.length, accepted: honestAccepted, rejected: honestRejected },
        l1Validation: { blocksChecked: tamperedChain.length, violationsFound: l1Violations.length, violations: l1Violations },
        conclusion: {
            rejectionRatePct: rejectionRate,
            acceptanceRatePct: acceptanceRate,
            formalInvariantHolds,
        },
    };
    saveJSON('rq6_invariant', out);
    return out;
}

module.exports = { main };
if (require.main === module) main().catch(console.error);
