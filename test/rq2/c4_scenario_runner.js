'use strict';

/*
 * c4_scenario_runner.js — Execution Correctness Verifiability (C4)
 * ---------------------------------------------------------------------------
 * This runner replaces the previously *declared* C4 result with an actually
 * computed Divergence Detection Rate (DDR) and False-Positive Rate (FPR).
 *
 * It drives the REAL ExecutionEngine + BatteryStateStore from ../src, so the
 * appHash is produced by production code (ExecutionEngine._computeStateRoot:
 * sha256 over batteries sorted by batteryId), not a re-implementation.
 *
 * The cross-node verification mirrors the real PBFT check in
 * src/consensus/pbftService.js (handlePrePrepare):
 *
 *     if (lastAppHash !== null && localAppHash !== null
 *         && localAppHash !== lastAppHash) -> REJECT
 *
 * Each scenario builds two independent nodes (Primary, Backup). The Primary
 * publishes lastAppHash = its appHash; the Backup recomputes localAppHash from
 * its own (possibly diverged) execution and applies the comparison above.
 *
 *   - DDR  = (true divergence events correctly rejected) / (total divergences)
 *   - FPR  = (clean events incorrectly rejected)         / (total clean cases)
 *
 * A conforming system requires DDR = 1.0 and FPR = 0.0 over the scenario set.
 * The scenarios are deterministic (no randomness) so the run is reproducible.
 *
 * SCOPE NOTE (honesty): this is validation over a finite, deterministic set of
 * 19 divergence scenarios spanning five mutation axes. It is evidence by
 * scenario coverage, NOT a completeness proof over all possible divergences.
 */

const fs = require('fs');
const path = require('path');

// Execution modules are loaded from a source tree (default ./src) so the same 19
// scenarios can also be evaluated on a mutated copy (experiment E2, mutant M6) —
// see evaluateScenarios(srcDir). CLI behaviour and output file are unchanged.
const DEFAULT_SRC_DIR = path.join(__dirname, 'src');
function loadExecution(srcDir) {
    const { ExecutionEngine } = require(path.join(srcDir, 'execution', 'executionEngine'));
    const BatteryStateStore = require(path.join(srcDir, 'execution', 'batteryStateStore'));
    // BatteryStateStore is exported as a bare class via module.exports = ...
    return { ExecutionEngine, StateStore: BatteryStateStore.BatteryStateStore || BatteryStateStore };
}

// A dummy contract engine — finalizeBlock() never calls it (it only consumes
// the contractResults we pass in), but the constructor requires it truthy.
const DUMMY_CONTRACT_ENGINE = { executeBlock: async () => [] };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// A fixed, deterministic battery record (no Date.now(), no Math.random()).
function battery(id, owner, cycleCount, healthScore, extra = {}) {
    return {
        batteryId: id,
        ownerNodeId: owner,
        ownerStealth: null,
        nominalCapacity: 75,
        maxCycle: 500,
        manufacturer: 'ACME',
        createdAt: 1700000000000,
        cycleCount,
        healthScore,
        lastStation: null,
        lastMeasuredAt: 1700000000000,
        depositStatus: 'active',
        currentStation: null,
        ...extra,
    };
}

// Compute the appHash for a list of battery records by driving the REAL
// ExecutionEngine.finalizeBlock() over a fresh state store.
async function appHashFor(records, { ExecutionEngine, StateStore } = loadExecution(DEFAULT_SRC_DIR)) {
    const store = new StateStore();
    const engine = new ExecutionEngine({ contractEngine: DUMMY_CONTRACT_ENGINE, stateStore: store });
    const block = { index: 1 };
    const contractResults = records.map((r) => ({ stateChange: r }));
    const { appHash } = await engine.finalizeBlock(block, contractResults);
    return appHash;
}

// Mirror of the production backup-side verification (pbftService.handlePrePrepare).
// Returns true if the backup REJECTS (i.e. detects divergence).
function backupRejects(lastAppHash, localAppHash) {
    if (lastAppHash === null) return false;          // genesis / first block -> skip check
    if (localAppHash === null) return false;          // nothing to compare against yet
    return localAppHash !== lastAppHash;              // diverge -> reject
}

// ---------------------------------------------------------------------------
// Scenario set: 6 clean (FPR axis) + 13 divergence (DDR axis) = 19
// Each scenario yields { primaryRecords, backupRecords, lastAppHashNull }.
// "expectDivergence" is the ground truth.
// ---------------------------------------------------------------------------

const BASE = [
    battery('BAT-001', 'node-A', 10, 95.5),
    battery('BAT-002', 'node-B', 20, 88.0),
    battery('BAT-003', 'node-C', 30, 76.25),
];

function clone(records) {
    return records.map((r) => ({ ...r }));
}

const scenarios = [
    // ---- Group 1: CLEAN / no divergence (must NOT reject) -> FPR axis ----
    {
        id: 'S01', axis: 'control', name: 'match-single-record',
        expectDivergence: false, lastAppHashNull: false,
        primary: [battery('BAT-001', 'node-A', 10, 95.5)],
        backup: [battery('BAT-001', 'node-A', 10, 95.5)],
    },
    {
        id: 'S02', axis: 'control', name: 'match-multi-record',
        expectDivergence: false, lastAppHashNull: false,
        primary: clone(BASE), backup: clone(BASE),
    },
    {
        id: 'S03', axis: 'control', name: 'genesis-skip (lastAppHash=null)',
        expectDivergence: false, lastAppHashNull: true,
        primary: clone(BASE), backup: [battery('BAT-001', 'node-Z', 999, 1.0)],
    },
    {
        id: 'S04', axis: 'control', name: 'empty-state-match',
        expectDivergence: false, lastAppHashNull: false,
        primary: [], backup: [],
    },
    {
        id: 'S05', axis: 'control', name: 'insertion-order-independence',
        expectDivergence: false, lastAppHashNull: false,
        primary: [BASE[0], BASE[1], BASE[2]].map((r) => ({ ...r })),
        backup: [BASE[2], BASE[0], BASE[1]].map((r) => ({ ...r })), // reordered -> same canonical hash
    },
    {
        id: 'S06', axis: 'control', name: 'idempotent-reapply-same-change',
        expectDivergence: false, lastAppHashNull: false,
        primary: clone(BASE),
        backup: [...clone(BASE), { ...BASE[0] }], // re-apply BAT-001 (last-write-wins, same value)
    },

    // ---- Group 2: DIVERGENCE (must reject) -> DDR axis, 5 mutation axes ----
    // Axis 1: cycleCount
    {
        id: 'S07', axis: 'cycleCount', name: 'cycleCount +1',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).map((r, i) => (i === 0 ? { ...r, cycleCount: r.cycleCount + 1 } : r)),
    },
    {
        id: 'S08', axis: 'cycleCount', name: 'cycleCount tampered to 999',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).map((r, i) => (i === 1 ? { ...r, cycleCount: 999 } : r)),
    },
    // Axis 2: healthScore
    {
        id: 'S09', axis: 'healthScore', name: 'healthScore delta',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).map((r, i) => (i === 2 ? { ...r, healthScore: 70.0 } : r)),
    },
    {
        id: 'S10', axis: 'healthScore', name: 'healthScore float precision drift',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).map((r, i) => (i === 0 ? { ...r, healthScore: 95.5000001 } : r)),
    },
    // Axis 3: ownerNodeId (RENT divergence)
    {
        id: 'S11', axis: 'ownerNodeId', name: 'owner reassigned (RENT)',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).map((r, i) => (i === 0 ? { ...r, ownerNodeId: 'node-X' } : r)),
    },
    {
        id: 'S12', axis: 'ownerNodeId', name: 'owner set vs null',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).map((r, i) => (i === 1 ? { ...r, ownerNodeId: null } : r)),
    },
    // Axis 4: record-set membership
    {
        id: 'S13', axis: 'membership', name: 'phantom extra battery on backup',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: [...clone(BASE), battery('BAT-004', 'node-D', 5, 99.0)],
    },
    {
        id: 'S14', axis: 'membership', name: 'dropped battery on backup',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).slice(0, 2),
    },
    // Axis 5: status / nested field
    {
        id: 'S15', axis: 'status', name: 'depositStatus active vs slashed',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).map((r, i) => (i === 2 ? { ...r, depositStatus: 'slashed' } : r)),
    },
    {
        id: 'S16', axis: 'status', name: 'currentStation divergence',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).map((r, i) => (i === 0 ? { ...r, currentStation: 'ST-7' } : r)),
    },
    // Extra divergences to round out the five axes (structural / multi-field)
    {
        id: 'S17', axis: 'membership', name: 'id swap causing serialization shift',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).map((r, i) => (i === 0 ? { ...r, batteryId: 'BAT-009' } : r)),
    },
    {
        id: 'S18', axis: 'capacity', name: 'nominalCapacity divergence',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).map((r, i) => (i === 1 ? { ...r, nominalCapacity: 80 } : r)),
    },
    {
        id: 'S19', axis: 'multi-field', name: 'simultaneous multi-field divergence',
        expectDivergence: true, lastAppHashNull: false,
        primary: clone(BASE),
        backup: clone(BASE).map((r, i) =>
            (i === 0 ? { ...r, cycleCount: 11, healthScore: 94.0, ownerNodeId: 'node-Y' } : r)),
    },
];

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

/**
 * Evaluate the 19 scenarios against the execution modules of `srcDir`.
 * @returns {Promise<{results, truePositives, falseNegatives, trueNegatives, falsePositives,
 *                    totalDivergence, totalClean, DDR, FPR, allCorrect}>}
 */
async function evaluateScenarios(srcDir = DEFAULT_SRC_DIR) {
    const mods = loadExecution(srcDir);
    const results = [];
    let truePositives = 0;   // divergence correctly rejected
    let falseNegatives = 0;  // divergence missed
    let trueNegatives = 0;   // clean correctly accepted
    let falsePositives = 0;  // clean incorrectly rejected
    let totalDivergence = 0;
    let totalClean = 0;

    for (const s of scenarios) {
        const primaryHash = await appHashFor(s.primary, mods);
        const backupHash = await appHashFor(s.backup, mods);
        const lastAppHash = s.lastAppHashNull ? null : primaryHash;
        const rejected = backupRejects(lastAppHash, backupHash);

        let outcome;
        if (s.expectDivergence) {
            totalDivergence++;
            if (rejected) { truePositives++; outcome = 'TP (divergence rejected)'; }
            else { falseNegatives++; outcome = 'FN (divergence MISSED)'; }
        } else {
            totalClean++;
            if (rejected) { falsePositives++; outcome = 'FP (clean wrongly rejected)'; }
            else { trueNegatives++; outcome = 'TN (clean accepted)'; }
        }

        const correct = s.expectDivergence ? rejected : !rejected;
        results.push({
            id: s.id,
            axis: s.axis,
            name: s.name,
            expectDivergence: s.expectDivergence,
            primaryAppHash: primaryHash ? primaryHash.slice(0, 16) + '…' : null,
            backupAppHash: backupHash ? backupHash.slice(0, 16) + '…' : null,
            rejected,
            outcome,
            correct,
        });
    }

    const DDR = totalDivergence > 0 ? truePositives / totalDivergence : 1.0;
    const FPR = totalClean > 0 ? falsePositives / totalClean : 0.0;
    const allCorrect = results.every((r) => r.correct);
    return { results, truePositives, falseNegatives, trueNegatives, falsePositives, totalDivergence, totalClean, DDR, FPR, allCorrect };
}

async function main() {
    const { results, truePositives, falseNegatives, trueNegatives, falsePositives, totalDivergence, totalClean, DDR, FPR, allCorrect }
        = await evaluateScenarios(DEFAULT_SRC_DIR);

    console.log('='.repeat(70));
    console.log('   C4: Execution Correctness Verifiability — Scenario Validation');
    console.log('='.repeat(70) + '\n');
    console.log('  appHash computed by REAL ExecutionEngine._computeStateRoot (../src)');
    console.log('  Verification mirrors pbftService.handlePrePrepare reject branch\n');
    for (const r of results) {
        const flag = r.correct ? 'OK ' : 'XX ';
        console.log(`  [${flag}] ${r.id} (${r.axis}) ${r.name} -> ${r.outcome}`);
    }
    console.log('\n  ' + '-'.repeat(60));
    console.log(`  Total scenarios          : ${results.length}`);
    console.log(`  Divergence scenarios     : ${totalDivergence}  (TP=${truePositives}, FN=${falseNegatives})`);
    console.log(`  Clean scenarios          : ${totalClean}  (TN=${trueNegatives}, FP=${falsePositives})`);
    console.log(`  Divergence Detection Rate: ${DDR.toFixed(3)}`);
    console.log(`  False-Positive Rate      : ${FPR.toFixed(3)}`);
    console.log(`  Verdict                  : ${allCorrect ? 'PASS' : 'FAIL'}`);
    console.log('='.repeat(70));

    const logData = {
        metadata: {
            timestamp: new Date().toISOString(),
            description: 'C4 validated over a finite, deterministic divergence-scenario set '
                + '(evidence by scenario coverage, not a completeness proof).',
            appHashSource: 'src/execution/executionEngine.js::_computeStateRoot',
            verificationSource: 'src/consensus/pbftService.js::handlePrePrepare',
        },
        totalScenarios: results.length,
        divergenceScenarios: totalDivergence,
        cleanScenarios: totalClean,
        truePositives,
        falseNegatives,
        trueNegatives,
        falsePositives,
        divergenceDetectionRate: Number(DDR.toFixed(6)),
        falsePositiveRate: Number(FPR.toFixed(6)),
        verdict: allCorrect ? 'PASS' : 'FAIL',
        mutationAxes: ['cycleCount', 'healthScore', 'ownerNodeId', 'membership', 'status/multi-field'],
        scenarios: results,
    };

    const outPath = path.join(__dirname, '..', 'results', 'c4_scenario_logs.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(logData, null, 4));
    console.log(`\n[+] C4 scenario logs written to: ${outPath}`);

    if (!allCorrect) process.exitCode = 1;
}

module.exports = { evaluateScenarios, SCENARIO_COUNT: scenarios.length };

if (require.main === module) {
    main().catch((e) => { console.error(e); process.exit(1); });
}
