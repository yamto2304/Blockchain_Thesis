'use strict';

/*
 * extended_mutation_runner.js — Robustness battery for the static analyzer.
 *
 * Adds adversarial mutants on top of the basic anti-example matrix to probe
 * the limits of the import/call-site checks: path-traversal obfuscation,
 * whitespace/newline evasion, comment false-positive traps, valid downward
 * skips, and destructuring imports.
 *
 * v4.1 fix (addresses reviewer point (e)): the C2 detector now tolerates
 * whitespace AND newlines between the receiver, the dot, and the method name,
 * by normalising line breaks before matching. The previous version both used a
 * malformed injection (a literal "\\n" two-char sequence) and a regex that
 * could not span a real newline, so M-C2-Spacing reported c2_caught=false even
 * though it was labelled a True Positive. Both are corrected here.
 */

const fs = require('fs');
const path = require('path');

const BASE_DIR = path.resolve(__dirname, 'synthetic_baseline');

const SYNTHETIC_LAYER_MAP = {
    'L0_network.js': 0,
    'L1_core.js': 1,
    'L2_consensus.js': 2,
    'L3_execution.js': 3,
    'L4_service.js': 4,
    'L5_api.js': 5,
};

// The single authorised commit locus in the synthetic baseline: the execution
// module defines finalizeBlock; the consensus module is the sole cross-boundary
// caller. Any OTHER module calling finalizeBlock is illegal (C2 violation).
const C2_AUTHORISED = new Set(['L3_execution.js', 'L2_consensus.js']);

function createBaseline(dirPath) {
    if (fs.existsSync(dirPath)) {
        fs.rmSync(dirPath, { recursive: true, force: true });
    }
    fs.mkdirSync(dirPath, { recursive: true });

    fs.writeFileSync(path.join(dirPath, 'L0_network.js'), `// L0 Network\nmodule.exports = {};\n`);
    fs.writeFileSync(path.join(dirPath, 'L1_core.js'), `// L1 Core\nconst network = require('./L0_network.js');\nmodule.exports = {};\n`);
    fs.writeFileSync(path.join(dirPath, 'L2_consensus.js'), `// L2 Consensus\nconst core = require('./L1_core.js');\nmodule.exports = {};\n`);
    fs.writeFileSync(path.join(dirPath, 'L3_execution.js'), `// L3 Execution\nconst consensus = require('./L2_consensus.js');\nmodule.exports = { finalizeBlock: () => {} };\n`);
    fs.writeFileSync(path.join(dirPath, 'L4_service.js'), `// L4 Service\nconst exec = require('./L3_execution.js');\nmodule.exports = {};\n`);
    fs.writeFileSync(path.join(dirPath, 'L5_api.js'), `// L5 API\nconst srv = require('./L4_service.js');\nmodule.exports = {};\n`);
}

// Robust C2 detector: strip comments, then collapse all whitespace runs
// (including real newlines) to a single space before matching member-access
// calls to finalizeBlock. This catches "obj  .\n  finalizeBlock (x)" style
// evasions while leaving commented occurrences untouched.
function countIllegalFinalizeCalls(rawContent) {
    const noComments = rawContent.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    const normalised = noComments.replace(/\s+/g, ' ');
    const matches = normalised.match(/\.\s*finalizeBlock\s*\(/g);
    return matches ? matches.length : 0;
}

function analyzeDirectory(dirPath) {
    const files = fs.readdirSync(dirPath).map((f) => path.join(dirPath, f));
    const c1_violations = [];
    const c2_violations = [];
    const c3_violations = [];

    for (const file of files) {
        const fileName = path.basename(file);
        const content = fs.readFileSync(file, 'utf8');

        // C2 Check (robust to whitespace/newlines)
        if (!C2_AUTHORISED.has(fileName)) {
            const n = countIllegalFinalizeCalls(content);
            if (n > 0) c2_violations.push({ file: fileName, matched: n });
        }

        // C1 & C3 Check: extract requires on comment-stripped content
        const stripped = content.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
        const requireRegex = /require\(['"]([^'"]+)['"]\)/g;
        let match;
        while ((match = requireRegex.exec(stripped)) !== null) {
            let depName = match[1];
            if (depName.startsWith('.')) {
                depName = path.basename(path.resolve(dirPath, depName)); // resolve obfuscated paths
            }
            const fromL = SYNTHETIC_LAYER_MAP[fileName];
            const toL = SYNTHETIC_LAYER_MAP[depName];
            if (fromL !== undefined && toL !== undefined) {
                if (fromL < toL) c1_violations.push({ from: fileName, to: depName, fromL, toL });
                if (fromL === 2 && toL === 3) c3_violations.push({ from: fileName, to: depName });
            }
        }
    }

    return {
        c1_caught: c1_violations.length > 0,
        c2_caught: c2_violations.length > 0,
        c3_caught: c3_violations.length > 0,
        details: { c1: c1_violations, c2: c2_violations, c3: c3_violations },
    };
}

const mutationLogs = [];

// 1. Baseline
const baselineDir = path.join(BASE_DIR, 'baseline');
createBaseline(baselineDir);
mutationLogs.push({ mutant: 'Baseline', type: 'Control', expect: 'none', result: analyzeDirectory(baselineDir) });

// 2. M-C1 (Basic Upward)
const mC1Dir = path.join(BASE_DIR, 'M-C1');
createBaseline(mC1Dir);
fs.appendFileSync(path.join(mC1Dir, 'L1_core.js'), `\nrequire('./L3_execution.js');\n`);
mutationLogs.push({ mutant: 'M-C1 (Upward L1->L3)', type: 'True Positive', expect: 'c1', result: analyzeDirectory(mC1Dir) });

// 3. M-C2 (Basic Illegal Call)
const mC2Dir = path.join(BASE_DIR, 'M-C2');
createBaseline(mC2Dir);
fs.appendFileSync(path.join(mC2Dir, 'L0_network.js'), `\nexecutionEngine.finalizeBlock();\n`);
mutationLogs.push({ mutant: 'M-C2 (Illegal Call)', type: 'True Positive', expect: 'c2', result: analyzeDirectory(mC2Dir) });

// 4. M-C3 (Direct Import L2->L3)
const mC3Dir = path.join(BASE_DIR, 'M-C3');
createBaseline(mC3Dir);
fs.appendFileSync(path.join(mC3Dir, 'L2_consensus.js'), `\nrequire('./L3_execution.js');\n`);
mutationLogs.push({ mutant: 'M-C3 (Direct L2->L3)', type: 'True Positive', expect: 'c1+c3', result: analyzeDirectory(mC3Dir) });

// === EXPANDED ROBUSTNESS CASES ===

// 5. M-C1-Obfuscated (Path Traversal Trick)
const mC1Obf = path.join(BASE_DIR, 'M-C1-Obfuscated');
createBaseline(mC1Obf);
fs.appendFileSync(path.join(mC1Obf, 'L1_core.js'), `\nrequire('./../M-C1-Obfuscated/L3_execution.js');\n`);
mutationLogs.push({ mutant: 'M-C1-Obfuscated (Path Evasion)', type: 'True Positive (Robustness)', expect: 'c1', result: analyzeDirectory(mC1Obf) });

// 6. M-C2-Spacing (Whitespace + REAL newline evasion) — fixed: real newline injection
const mC2Space = path.join(BASE_DIR, 'M-C2-Spacing');
createBaseline(mC2Space);
// Inject a genuine cross-line member access: "executionEngine .\n  finalizeBlock   (data);"
fs.appendFileSync(path.join(mC2Space, 'L1_core.js'), `\nexecutionEngine  .\n  finalizeBlock   (data);\n`);
mutationLogs.push({ mutant: 'M-C2-Spacing (Whitespace Evasion)', type: 'True Positive (Robustness)', expect: 'c2', result: analyzeDirectory(mC2Space) });

// 7. M-C2-Comment (False Positive Trap)
const mC2Comment = path.join(BASE_DIR, 'M-C2-Comment');
createBaseline(mC2Comment);
fs.appendFileSync(path.join(mC2Comment, 'L1_core.js'), `\n// Do NOT call executionEngine.finalizeBlock() here!\n/* another.finalizeBlock() */\n`);
mutationLogs.push({ mutant: 'M-C2-Comment (False Positive Trap)', type: 'True Negative (Should NOT catch)', expect: 'none', result: analyzeDirectory(mC2Comment) });

// 8. M-C1-SkipLayer (Valid Relaxed Layering)
const mSkip = path.join(BASE_DIR, 'M-C1-SkipLayer');
createBaseline(mSkip);
fs.appendFileSync(path.join(mSkip, 'L3_execution.js'), `\nrequire('./L0_network.js'); // L3->L0 is downward, so it's valid\n`);
mutationLogs.push({ mutant: 'M-C1-SkipLayer (Valid Downward Skip)', type: 'True Negative (Should NOT catch)', expect: 'none', result: analyzeDirectory(mSkip) });

// 9. M-C3-Destructuring (Import Evasion)
const mC3Destruct = path.join(BASE_DIR, 'M-C3-Destructuring');
createBaseline(mC3Destruct);
fs.appendFileSync(path.join(mC3Destruct, 'L2_consensus.js'), `\nconst { func } = require('./L3_execution.js');\n`);
mutationLogs.push({ mutant: 'M-C3-Destructuring (Syntax Evasion)', type: 'True Positive (Robustness)', expect: 'c1+c3', result: analyzeDirectory(mC3Destruct) });

// --- Self-check: assert each robustness case matches its expectation ---
function caught(result) {
    const set = [];
    if (result.c1_caught) set.push('c1');
    if (result.c2_caught) set.push('c2');
    if (result.c3_caught) set.push('c3');
    return set.join('+') || 'none';
}
let allPass = true;
for (const m of mutationLogs) {
    const got = caught(m.result);
    m.matchesExpectation = (got === m.expect);
    if (!m.matchesExpectation) allPass = false;
}

const outPath = path.join(__dirname, '..', 'results', 'extended_mutation_logs.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify({ allRobustnessChecksPass: allPass, cases: mutationLogs }, null, 4));

console.log('='.repeat(70));
console.log('   Extended Mutation Robustness Battery (9 cases)');
console.log('='.repeat(70) + '\n');
for (const m of mutationLogs) {
    const flag = m.matchesExpectation ? 'OK ' : 'XX ';
    console.log(`  [${flag}] ${m.mutant}  expect=${m.expect}  got=${caught(m.result)}`);
}
console.log(`\n  Robustness verdict: ${allPass ? 'PASS (all cases match expectation)' : 'FAIL'}`);
console.log(`\n[+] Extended mutation logs written to: ${outPath}`);
console.log('='.repeat(70));

if (!allPass) process.exitCode = 1;
