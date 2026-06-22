'use strict';

/*
 * mutation_runner_real.js — RQ1 Soundness, extended to the real 46-module
 * reference codebase (test/rq2/src), closing the gap left by
 * mutation_runner.js and extended_mutation_runner.js, which only mutate a
 * synthetic 6-module baseline disjoint from the production source.
 *
 * Two independent batteries live in this file:
 *
 *   (A) M-C1..M-C4 — anti-example mutants, one representative injection site
 *       per criterion C1-C4. Answers: "does the framework catch a fault
 *       written in the straightforward way, on the real codebase?"
 *       For each we:
 *         1. copy test/rq2/src into a throwaway temp directory,
 *         2. inject one minimal, targeted fault into a real module,
 *         3. re-run the SAME detection logic used by RQ2 (rq2/analyzer.js's
 *            auditSrcDir) — or, for C4, drive the real ExecutionEngine
 *            through a divergence scenario,
 *         4. record whether the fault was caught,
 *         5. delete the temp directory (always, via try/finally).
 *
 *   (B) E1-PathAlias, E2-DynamicImport — extractor-limitation probes. The
 *       paper (Section IV, Setup) declares three known limitations of the
 *       regex-based import extractor: path aliases are not resolved,
 *       conditional/dynamic imports are not statically visible, and
 *       compile-time resolution in non-JS languages cannot be observed (not
 *       applicable here). E1 and E2 measure, on the real codebase, whether a
 *       genuine C1 violation written via each of the first two patterns is
 *       still caught. This is NOT a fix to the extractor (analyzer.js is
 *       unchanged) — it is a measurement of an already-declared limitation,
 *       replacing an untested theoretical claim with a quantified result.
 *
 * test/rq2/src/ and src/ are never modified. Only this script and its log
 * output (test/results/mutation_logs_real.json) are added to the repository.
 */

const fs = require('fs');
const path = require('path');
const { auditSrcDir } = require('../rq2/analyzer');

const REAL_SRC_DIR = path.resolve(__dirname, '..', 'rq2', 'src');
const TMP_ROOT = path.resolve(__dirname, '.tmp_mutants_real');
const RESULTS_DIR = path.resolve(__dirname, '..', 'results');

function copyDir(src, dest) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, entry.name);
        const d = path.join(dest, entry.name);
        if (entry.isDirectory()) copyDir(s, d);
        else fs.copyFileSync(s, d);
    }
}

async function withMutatedCopy(name, mutateFn, runFn) {
    const dir = path.join(TMP_ROOT, name);
    fs.rmSync(dir, { recursive: true, force: true });
    copyDir(REAL_SRC_DIR, dir);
    try {
        mutateFn(dir);
        return await runFn(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

function appendLine(filePath, line) {
    fs.appendFileSync(filePath, `\n${line}\n`);
}

function battery(id, owner, cycleCount, healthScore) {
    return {
        batteryId: id, ownerNodeId: owner, ownerStealth: null,
        nominalCapacity: 75, maxCycle: 500, manufacturer: 'ACME',
        createdAt: 1700000000000, cycleCount, healthScore,
        lastStation: null, lastMeasuredAt: 1700000000000,
        depositStatus: 'active', currentStation: null,
    };
}

function backupRejects(lastAppHash, localAppHash) {
    if (lastAppHash === null || localAppHash === null) return false;
    return localAppHash !== lastAppHash;
}

async function appHashFor(ExecutionEngine, StateStore, records) {
    const store = new StateStore();
    const engine = new ExecutionEngine({ contractEngine: { executeBlock: async () => [] }, stateStore: store });
    const block = { index: 1 };
    const contractResults = records.map((r) => ({ stateChange: r }));
    const { appHash } = await engine.finalizeBlock(block, contractResults);
    return appHash;
}

// ---------------------------------------------------------------------------
// M-C4-real: patch the real ExecutionEngine._computeStateRoot so it always
// returns a fixed hash, irrespective of state-store content. This disables
// appHash verification: a diverged backup will compute the SAME appHash as
// the primary, so the cross-node comparison can no longer detect divergence.
// We drive the mutated engine through one real divergence scenario (mirrors
// c4_scenario_runner.js's backupRejects check) and expect detection to FAIL
// — proving the mutant is a genuine fault, not a no-op.
// ---------------------------------------------------------------------------
function mutateExecutionEngine(dir) {
    const filePath = path.join(dir, 'execution', 'executionEngine.js');
    let content = fs.readFileSync(filePath, 'utf8');
    content = content.replace(
        '_computeStateRoot() {',
        "_computeStateRoot() { return 'FIXED_HASH_IGNORES_STATE'; }\n    _computeStateRootOriginal() {",
    );
    fs.writeFileSync(filePath, content);
}

async function runC4Scenario(dir) {
    const enginePath = path.join(dir, 'execution', 'executionEngine.js');
    const storePath = path.join(dir, 'execution', 'batteryStateStore.js');
    const { ExecutionEngine } = require(enginePath);
    const BatteryStateStoreModule = require(storePath);
    const StateStore = BatteryStateStoreModule.BatteryStateStore || BatteryStateStoreModule;

    const primary = [battery('BAT-001', 'node-A', 10, 95.5)];
    const backup = [{ ...primary[0], cycleCount: 999 }]; // genuine divergence
    const primaryHash = await appHashFor(ExecutionEngine, StateStore, primary);
    const backupHash = await appHashFor(ExecutionEngine, StateStore, backup);
    const rejected = backupRejects(primaryHash, backupHash);
    return { primaryHash, backupHash, divergenceDetected: rejected };
}

async function main() {
    const mutationLogs = [];

    // M-C1-real: upward L1(core) -> L3(execution) dependency in a real core module.
    {
        const injected = `const exec = require('../execution/executionEngine.js'); // ILLEGAL: L1 -> L3 (M-C1-real)`;
        const result = await withMutatedCopy(
            'M-C1-real',
            (dir) => appendLine(path.join(dir, 'core', 'blockchain.js'), injected),
            (dir) => auditSrcDir(dir),
        );
        mutationLogs.push({
            mutant: 'M-C1-real',
            targeted_criterion: 'C1',
            target_file: 'src/core/blockchain.js',
            injected_code: injected,
            expected_outcome: 'detected',
            expected_detected: true,
            detected: result.c1_violations > 0,
            details: result.c1_violation_details,
        });
    }

    // M-C2-real: unauthorised finalizeBlock call site in a real L5 route module.
    {
        const injected = `executionEngine.finalizeBlock(); // ILLEGAL: unauthorised call site (M-C2-real)`;
        const result = await withMutatedCopy(
            'M-C2-real',
            (dir) => appendLine(path.join(dir, 'routes', 'blockchain.js'), injected),
            (dir) => auditSrcDir(dir),
        );
        mutationLogs.push({
            mutant: 'M-C2-real',
            targeted_criterion: 'C2',
            target_file: 'src/routes/blockchain.js',
            injected_code: injected,
            expected_outcome: 'detected',
            expected_detected: true,
            detected: result.c2_illegal_sites > 0,
            details: { illegalSites: result.c2_illegal_sites },
        });
    }

    // M-C3-real: direct L2(consensus) -> L3(execution) concrete import in pbftService.js.
    {
        const injected = `const { ExecutionEngine } = require('../execution/executionEngine.js'); // ILLEGAL: L2 -> L3 direct (M-C3-real)`;
        const result = await withMutatedCopy(
            'M-C3-real',
            (dir) => appendLine(path.join(dir, 'consensus', 'pbftService.js'), injected),
            (dir) => auditSrcDir(dir),
        );
        mutationLogs.push({
            mutant: 'M-C3-real',
            targeted_criterion: 'C3',
            target_file: 'src/consensus/pbftService.js',
            injected_code: injected,
            expected_outcome: 'detected',
            expected_detected: true,
            detected: result.c1_violations > 0 || result.c3_violations > 0,
            details: { c1: result.c1_violation_details, c3: result.c3_violation_details },
        });
    }

    // M-C4-real: appHash bypass in the real ExecutionEngine — expected to evade detection.
    {
        const injected = `_computeStateRoot() { return 'FIXED_HASH_IGNORES_STATE'; } // ILLEGAL: appHash bypass (M-C4-real)`;
        const scenario = await withMutatedCopy('M-C4-real', mutateExecutionEngine, runC4Scenario);
        mutationLogs.push({
            mutant: 'M-C4-real',
            targeted_criterion: 'C4',
            target_file: 'src/execution/executionEngine.js',
            injected_code: injected,
            expected_outcome: 'NOT detected (mutant disables the only divergence check)',
            expected_detected: false,
            detected: scenario.divergenceDetected,
            details: scenario,
        });
    }

    // E1-PathAlias: same C1 violation as M-C1-real (upward L1->L3), but written
    // via a path alias instead of a relative path. The paper declares "path
    // aliases are not resolved" as a known extractor limitation (Section IV,
    // Setup) — this measures whether that theoretical claim holds in practice
    // on the real codebase. Aliasing is simulated by requiring through an
    // intermediate module that re-exports the path string, since the bundled
    // codebase has no build-time alias resolver (webpack/tsconfig) configured.
    {
        const injected = `const aliasPath = require('../config/pathAlias.js').EXECUTION_ENGINE; const exec = require(aliasPath); // ILLEGAL: L1 -> L3 via path alias (E1-PathAlias)`;
        const result = await withMutatedCopy(
            'E1-PathAlias',
            (dir) => {
                fs.writeFileSync(
                    path.join(dir, 'config', 'pathAlias.js'),
                    "module.exports = { EXECUTION_ENGINE: '../execution/executionEngine.js' };\n",
                );
                appendLine(path.join(dir, 'core', 'blockchain.js'), injected);
            },
            (dir) => auditSrcDir(dir),
        );
        mutationLogs.push({
            probe: 'E1-PathAlias',
            answers: 'paper limitation: "path aliases are not resolved"',
            targeted_criterion: 'C1',
            target_file: 'src/core/blockchain.js',
            injected_code: injected,
            expected_outcome: 'NOT detected (regex extractor cannot follow indirection through an alias module)',
            expected_detected: false,
            detected: result.c1_violations > 0,
            details: result.c1_violation_details,
        });
    }

    // E2-DynamicImport: same C1 violation, but the path is built at runtime
    // (require(variable) instead of require('literal-string')). The paper
    // declares "conditional imports are not statically visible" — dynamic
    // requires are the sharpest case of that limitation, since the regex
    // extractor only matches a quoted string literal inside require(...).
    {
        const injected = `const target = '../execution/executionEngine.js'; const exec = require(target); // ILLEGAL: L1 -> L3 via dynamic require (E2-DynamicImport)`;
        const result = await withMutatedCopy(
            'E2-DynamicImport',
            (dir) => appendLine(path.join(dir, 'core', 'blockchain.js'), injected),
            (dir) => auditSrcDir(dir),
        );
        mutationLogs.push({
            probe: 'E2-DynamicImport',
            answers: 'paper limitation: "conditional imports are not statically visible"',
            targeted_criterion: 'C1',
            target_file: 'src/core/blockchain.js',
            injected_code: injected,
            expected_outcome: 'NOT detected (regex extractor only matches a string literal inside require())',
            expected_detected: false,
            detected: result.c1_violations > 0,
            details: result.c1_violation_details,
        });
    }

    fs.mkdirSync(RESULTS_DIR, { recursive: true });
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });

    const outPath = path.join(RESULTS_DIR, 'mutation_logs_real.json');
    fs.writeFileSync(outPath, JSON.stringify(mutationLogs, null, 4));

    console.log('='.repeat(70));
    console.log('   RQ1 Soundness — Real-Codebase Battery (4 mutants + 2 extractor probes)');
    console.log('='.repeat(70) + '\n');
    let allMatch = true;
    for (const m of mutationLogs) {
        const name = m.mutant || m.probe;
        const matches = m.detected === m.expected_detected;
        if (!matches) allMatch = false;
        console.log(`  [${matches ? 'OK ' : 'XX '}] ${name}  target=${m.target_file}  detected=${m.detected}  expected_detected=${m.expected_detected}`);
    }
    console.log(`\n  Verdict: ${allMatch ? 'PASS (all cases match expectation)' : 'FAIL'}`);
    console.log(`\n[+] Real-codebase mutation/probe logs written to: ${outPath}`);
    console.log('='.repeat(70));

    if (!allMatch) process.exitCode = 1;
}

main().catch((err) => {
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
    console.error('[FATAL]', err);
    process.exitCode = 1;
});
