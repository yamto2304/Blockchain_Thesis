'use strict';

/*
 * analyzer.js — Architectural Conformance Audit (criteria C1–C4)
 * ---------------------------------------------------------------------------
 * Self-contained: audits the bundled reference codebase in ./src, so RQ2 is
 * reproducible from this archive alone (no external src/ needed).
 *
 * What each check measures, stated honestly to match the paper's metrics:
 *
 *   C1  Layer Dependency Integrity (STRUCTURAL):
 *         C1a  no reverse/same-level dependency  (matrix strictly lower-triangular)
 *         C1b  responsibility-leakage proxy: no module strictly below the
 *              execution layer (L0/L1/L2) imports a concrete execution (L3)
 *              module. This is a conservative, import-based proxy for the
 *              "lower layer reaches into application state" failure mode; it is
 *              NOT a semantic responsibility analysis.
 *
 *   C2  Single-Point State Transition (operationalised as the verifiable
 *       property "absence of UNAUTHORISED direct commit invocations"):
 *         - exactly one authorised caller of f_commit (finalizeBlock) across
 *           the L2->L3 boundary, plus the defining module; any other call site
 *           is illegal. Whitespace/newline-robust detection.
 *         - supporting write-set proxy: no module outside the execution layer
 *           calls a state-store mutation method directly.
 *       (The strong "exactly one mutation path" property would require AST-level
 *        write-set analysis or runtime capability restriction; see paper §IV.)
 *
 *   C3  Consensus-Execution Interface Isolation:
 *         - absence of direct concrete L3 imports in L2  (D_{2,3} = 0)
 *         - method-surface whitelist: every call L2 makes on the execution
 *           interface targets a declared method {processProposal, finalizeBlock}.
 *
 *   C4  Execution Correctness Verifiability:
 *         - read the COMPUTED divergence-scenario result from
 *           results/c4_scenario_logs.json (produced by c4_scenario_runner.js).
 *           No hard-coded pass: if the file is missing, C4 is reported NOT RUN.
 */

const fs = require('fs');
const path = require('path');

const SRC_DIR = path.resolve(__dirname, 'src');
const RESULTS_DIR = path.join(__dirname, '..', 'results');

// ---- Layer model (L0..L5); -1 = SHARED infrastructure (importable anywhere) ----
const LAYER_MAP = {
    network: 0, core: 1, consensus: 2, execution: 3, service: 4,
    routes: 5, node: 5, cli: 5, utils: -1, config: -1,
};
const EXECUTION_LAYER = 3;

// C2: the single authorised cross-boundary commit caller + the defining module.
const C2_DEFINER = 'executionEngine.js';       // defines f_commit
const C2_AUTHORISED_CALLER = 'pbftNode.js';     // sole authorised cross-boundary caller
// C3: declared abstract interface surface I_{2,3}
const INTERFACE_SURFACE = new Set(['processProposal', 'finalizeBlock']);

function getAllJsFiles(dir, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const f of fs.readdirSync(dir)) {
        const full = path.join(dir, f);
        if (fs.statSync(full).isDirectory()) getAllJsFiles(full, out);
        else if (full.endsWith('.js')) out.push(full);
    }
    return out;
}

function stripComments(s) { return s.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ''); }

/*
 * auditSrcDir(srcDir) — runs the C1/C2/C3 static checks against any source
 * tree laid out with the same layer convention (network/core/consensus/
 * execution/service/routes|node|cli/utils|config). Factored out so RQ1's
 * real-codebase mutation runner (mutation_runner_real.js) can reuse the exact
 * same detection logic on a mutated copy, instead of re-implementing it.
 */
function auditSrcDir(srcDir, opts = {}) {
    function getLayer(filePath) {
        const rel = path.relative(srcDir, filePath);
        const top = rel.split(path.sep)[0];
        return Object.prototype.hasOwnProperty.call(LAYER_MAP, top) ? LAYER_MAP[top] : null;
    }

    // Optional per-phase timing (experiment E1, Bảng 2 "chi phí kiểm tra từng tiêu chí"): when
    // opts.timings is an object, the ms spent in each phase is added to it. The checks run as separate
    // passes over the parsed files so each criterion can be timed after the graph is built; results are
    // identical to the earlier single-pass version.
    const timings = opts.timings || null;
    const clock = () => process.hrtime.bigint();
    const mark = (key, t0) => { if (timings) timings[key] = (timings[key] || 0) + Number(clock() - t0) / 1e6; };

    // ---- Phase 0: read + strip comments + build dependency edges from require() ----
    let t0 = clock();
    const allFiles = getAllJsFiles(srcDir);
    const edges = [];
    const parsed = [];
    for (const file of allFiles) {
        const raw = fs.readFileSync(file, 'utf8');
        const code = stripComments(raw);
        parsed.push({ file, code, fileName: path.basename(file), layer: getLayer(file) });

        const requireRegex = /require\(['"]([^'"]+)['"]\)/g;
        let match;
        while ((match = requireRegex.exec(code)) !== null) {
            const dep = match[1];
            if (!dep.startsWith('.')) continue;
            let resolved = path.resolve(path.dirname(file), dep) + (dep.endsWith('.js') ? '' : '.js');
            if (!fs.existsSync(resolved)) {
                const idx = path.join(path.dirname(resolved), path.basename(resolved, '.js'), 'index.js');
                if (fs.existsSync(idx)) resolved = idx;
            }
            if (fs.existsSync(resolved) && resolved.startsWith(srcDir)) {
                edges.push({ from: file, to: resolved, fromLayer: getLayer(file), toLayer: getLayer(resolved) });
            }
        }
    }
    mark('graph', t0);

    // ---- C2: unauthorised finalizeBlock calls (whitespace/newline-robust) + write-set proxy ----
    t0 = clock();
    let c2_illegal_sites = 0;
    let c2_writeset_violations = 0;
    for (const { file, code, fileName, layer } of parsed) {
        if (fileName !== C2_DEFINER && fileName !== C2_AUTHORISED_CALLER) {
            const normalised = code.replace(/\s+/g, ' ');
            const m = normalised.match(/\.\s*finalizeBlock\s*\(/g);
            if (m) {
                c2_illegal_sites += m.length;
                console.error(`[C2 Violation] Unauthorised finalizeBlock call in: ${path.relative(srcDir, file)}`);
            }
        }
        // write-set proxy: direct state-store mutation outside execution
        if (layer !== null && layer >= 0 && layer !== EXECUTION_LAYER) {
            const norm = code.replace(/\s+/g, ' ');
            const muts = norm.match(/\.\s*(applyStateChange|applyBlock)\s*\(/g);
            if (muts) {
                c2_writeset_violations += muts.length;
                console.error(`[C2 Write-set] Direct state mutation outside L3 in: ${path.relative(srcDir, file)}`);
            }
        }
    }
    mark('C2', t0);

    // ---- C3 method surface (C3b): L2 (consensus) calls on the execution interface ----
    t0 = clock();
    const c3_surface_violations = [];
    for (const { file, code, fileName, layer } of parsed) {
        if (layer !== 2) continue;
        const callRegex = /(?:this\.exec|executionInterface)\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/g;
        let cm;
        while ((cm = callRegex.exec(code)) !== null) {
            const method = cm[1];
            if (!INTERFACE_SURFACE.has(method)) {
                c3_surface_violations.push({ file: fileName, method });
                console.error(`[C3 Surface] L2 calls non-interface method '${method}' in: ${path.relative(srcDir, file)}`);
            }
        }
    }
    mark('C3b', t0);

    // ---- C1a ----
    t0 = clock();
    let c1_violations = 0;
    // Số cạnh liên tầng kỳ vọng trên src/ hiện tại: 38 (đều đi xuống, đều xuất phát từ L5 node/ hoặc routes/).
    //   v3.1 (D2, 2026-10-25): bỏ lại cạnh node/pbftNode → service/cooperationService (PoC-BFT tách khỏi đồng thuận,
    //   PBFTNode không import CooperationService) → về 38, khớp bài báo. Lịch sử bên dưới:
    //   38 trước v3.0; cạnh thêm từ v3.0 là node/pbftNode → service/cooperationService (composition root
    //   tạo CooperationService rồi tiêm vào PBFTService — requirement/v3.0/README.md R-01).
    //   Danh sách 39 cạnh (v3.0 … v3.1 trước D2): requirement/v3.1/Bo-sung-thuc-nghiem.md (ghi chú dưới Bảng 2) — bỏ cạnh số 25 thì ra 38.
    let interLayerEdges = 0;
    const c1_violation_details = [];
    for (const e of edges) {
        const { fromLayer: a, toLayer: b } = e;
        if (a !== null && b !== null && a >= 0 && b >= 0) {
            if (a !== b) interLayerEdges++;
            if (a < b) {
                c1_violations++;
                c1_violation_details.push({ from: path.relative(srcDir, e.from), to: path.relative(srcDir, e.to), fromLayer: a, toLayer: b });
            }
        }
    }
    mark('C1a', t0);

    // ---- C1b ----
    t0 = clock();
    let c1b_violations = 0;
    const c1b_violation_details = [];
    for (const e of edges) {
        const { fromLayer: a, toLayer: b } = e;
        if (a !== null && b !== null && a >= 0 && a < EXECUTION_LAYER && b === EXECUTION_LAYER) {
            c1b_violations++;
            c1b_violation_details.push({ from: path.relative(srcDir, e.from), to: path.relative(srcDir, e.to) });
        }
    }
    mark('C1b', t0);

    // ---- C3a ----
    t0 = clock();
    let c3_violations = 0;
    const c3_violation_details = [];
    for (const e of edges) {
        if (e.fromLayer === 2 && e.toLayer === 3) {
            c3_violations++;
            c3_violation_details.push({ from: path.relative(srcDir, e.from), to: path.relative(srcDir, e.to) });
        }
    }
    mark('C3a', t0);

    return {
        allFiles, edges, interLayerEdges,
        c1_violations, c1_violation_details,
        c1b_violations, c1b_violation_details,
        c2_illegal_sites, c2_writeset_violations,
        c3_violations, c3_violation_details, c3_surface_violations,
    };
}

/*
 * auditTestDir(testDir, srcDir) — C5 (requirement/v3.1/Bo-sung-thuc-nghiem.md, mutant M5): a test suite
 * of an L2 module must not import a concrete L3 module. The subject of a test file is the module named
 * by its first dot-segment (repo convention <module>.<topic>.test.js), located in srcDir by basename;
 * imported modules are classified by the folder right after "src/" in the require path.
 * Test files whose subject is not found in srcDir are listed as unmapped (not counted).
 */
function auditTestDir(testDir, srcDir) {
    const byBase = new Map();
    for (const f of getAllJsFiles(srcDir)) {
        const top = path.relative(srcDir, f).split(path.sep)[0];
        if (Object.prototype.hasOwnProperty.call(LAYER_MAP, top)) byBase.set(path.basename(f, '.js'), LAYER_MAP[top]);
    }
    const violations = [];
    const unmapped = [];
    let scanned = 0;
    for (const file of getAllJsFiles(testDir).filter(f => f.endsWith('.test.js'))) {
        scanned++;
        const subject = path.basename(file).split('.')[0];
        if (!byBase.has(subject)) { unmapped.push(path.basename(file)); continue; }
        const subjectLayer = byBase.get(subject);
        if (subjectLayer !== 2) continue;
        const code = stripComments(fs.readFileSync(file, 'utf8'));
        const re = /require\(['"]([^'"]+)['"]\)/g;
        let m;
        const seen = new Set();
        while ((m = re.exec(code)) !== null) {
            const parts = m[1].split('/');
            const i = parts.lastIndexOf('src');
            if (i < 0 || i + 1 >= parts.length) continue;
            const top = parts[i + 1];
            if (LAYER_MAP[top] === EXECUTION_LAYER && !seen.has(m[1])) {
                seen.add(m[1]);
                violations.push({ test: path.basename(file), subject, imports: parts.slice(i + 1).join('/') });
            }
        }
    }
    return { scanned, unmapped, c5_violations: violations.length, c5_violation_details: violations };
}

module.exports = { auditSrcDir, auditTestDir, LAYER_MAP, EXECUTION_LAYER, C2_DEFINER, C2_AUTHORISED_CALLER, INTERFACE_SURFACE };

if (require.main === module) {
    runCli();
}

function runCli() {

const audit = auditSrcDir(SRC_DIR);
const { allFiles, interLayerEdges } = audit;
const c1_violations = audit.c1_violations;
const c1b_violations = audit.c1b_violations;
const c2_illegal_sites = audit.c2_illegal_sites;
const c2_writeset_violations = audit.c2_writeset_violations;
const c3_violations = audit.c3_violations;
const c3_surface_violations = audit.c3_surface_violations;

console.log('='.repeat(70));
console.log('   Architectural Conformance Audit (Criteria C1-C4)');
console.log('='.repeat(70) + '\n');

// ---- C1a: structural lower-triangular ----
console.log('Evaluating C1a: Structural Layer Dependency Integrity...');
for (const v of audit.c1_violation_details) {
    console.error(`[C1a Violation] Upward L${v.fromLayer}->L${v.toLayer}: ${v.from} -> ${v.to}`);
}
if (c1_violations === 0) console.log('  [PASS] C1a: 0 upward/same-level dependencies (matrix lower-triangular).');

// ---- C1b: responsibility-leakage proxy (sub-L3 importing concrete L3) ----
console.log('\nEvaluating C1b: Responsibility-Leakage Proxy...');
for (const v of audit.c1b_violation_details) {
    console.error(`[C1b Violation] Sub-execution layer reaches into L3: ${v.from}`);
}
if (c1b_violations === 0) console.log('  [PASS] C1b: 0 lower-layer (L0/L1/L2) imports of concrete L3 modules.');

// ---- C2 ----
console.log('\nEvaluating C2: Single-Point State Transition (no unauthorised commit invocations)...');
if (c2_illegal_sites === 0) console.log(`  [PASS] C2: 0 unauthorised finalizeBlock call sites (sole authorised caller: ${C2_AUTHORISED_CALLER}).`);
if (c2_writeset_violations === 0) console.log('  [PASS] C2 (write-set proxy): 0 direct state-store mutations outside L3.');

// ---- C3 ----
console.log('\nEvaluating C3: Consensus-Execution Interface Isolation...');
for (const v of audit.c3_violation_details) {
    console.error(`[C3 Violation] L2 imports L3 directly: ${v.from} -> ${v.to}`);
}
if (c3_violations === 0) console.log('  [PASS] C3: 0 direct L2->L3 concrete imports (D_2,3 = 0).');
if (c3_surface_violations.length === 0) console.log('  [PASS] C3 (method surface): all L2->L3 calls confined to {processProposal, finalizeBlock}.');

// ---- C4: read computed scenario result (no hard-coded pass) ----
console.log('\nEvaluating C4: Execution Correctness Verifiability...');
let c4 = { status: 'NOT_RUN' };
const c4Path = path.join(RESULTS_DIR, 'c4_scenario_logs.json');
if (fs.existsSync(c4Path)) {
    try {
        const j = JSON.parse(fs.readFileSync(c4Path, 'utf8'));
        c4 = {
            status: j.verdict === 'PASS' && j.divergenceDetectionRate === 1 && j.falsePositiveRate === 0 ? 'PASS' : 'FAIL',
            totalScenarios: j.totalScenarios,
            divergenceScenarios: j.divergenceScenarios,
            cleanScenarios: j.cleanScenarios,
            divergenceDetectionRate: j.divergenceDetectionRate,
            falsePositiveRate: j.falsePositiveRate,
            source: 'computed by c4_scenario_runner.js',
        };
        console.log(`  [${c4.status}] C4: ${c4.totalScenarios} deterministic scenarios `
            + `(${c4.divergenceScenarios} divergence, ${c4.cleanScenarios} clean), `
            + `DDR=${c4.divergenceDetectionRate.toFixed(3)}, FPR=${c4.falsePositiveRate.toFixed(3)}.`);
    } catch (err) {
        console.error('  [WARN] Could not parse C4 results:', err.message);
    }
} else {
    console.log('  [NOT RUN] C4: results/c4_scenario_logs.json absent. Run: node c4_scenario_runner.js');
}

// ---- Overhead (RQ3): read measured result if present ----
let overhead = null;
const ohPath = path.join(RESULTS_DIR, 'rq3_overhead_logs.json');
if (fs.existsSync(ohPath)) {
    try { overhead = JSON.parse(fs.readFileSync(ohPath, 'utf8')); } catch (e) { /* ignore */ }
}

console.log('\nAudit Summary:');
console.log(`  Modules scanned:    ${allFiles.length}`);
console.log(`  Inter-layer edges:  ${interLayerEdges}`);
console.log(`  C1a status: ${c1_violations === 0 ? 'PASS' : 'FAIL'}`);
console.log(`  C1b status: ${c1b_violations === 0 ? 'PASS' : 'FAIL'}`);
console.log(`  C2  status: ${c2_illegal_sites === 0 && c2_writeset_violations === 0 ? 'PASS' : 'FAIL'}`);
console.log(`  C3  status: ${c3_violations === 0 && c3_surface_violations.length === 0 ? 'PASS' : 'FAIL'}`);
console.log(`  C4  status: ${c4.status}`);
console.log('='.repeat(70));

// ---- Export audit_results.json ----
const logData = {
    metadata: {
        timestamp: new Date().toISOString(),
        totalModulesScanned: allFiles.length,
        totalInterLayerEdges: interLayerEdges,
        analyzerSelfContained: true,
    },
    rq2_realizability_audit: {
        c1a: { violations: c1_violations, status: c1_violations === 0 ? 'PASS' : 'FAIL' },
        c1b: { violations: c1b_violations, status: c1b_violations === 0 ? 'PASS' : 'FAIL', note: 'import-based responsibility-leakage proxy, not semantic analysis' },
        c2: {
            illegalSites: c2_illegal_sites,
            writeSetViolations: c2_writeset_violations,
            authorisedCaller: C2_AUTHORISED_CALLER,
            status: c2_illegal_sites === 0 && c2_writeset_violations === 0 ? 'PASS' : 'FAIL',
            claim: 'absence of unauthorised direct commit invocations',
        },
        c3: {
            directImportsL2toL3: c3_violations,
            surfaceViolations: c3_surface_violations,
            status: c3_violations === 0 && c3_surface_violations.length === 0 ? 'PASS' : 'FAIL',
        },
        c4,
    },
    table3_mutant_detection_matrix: {
        'M-C1': { description: 'upward dep. L1->L3', caughtBy: ['C1a'] },
        'M-C2': { description: 'extra finalizeBlock', caughtBy: ['C2'] },
        'M-C3': { description: 'direct L2->L3 import', caughtBy: ['C1a', 'C3'] },
        'M-C4': { description: 'appHash disabled', caughtBy: ['C4'] },
    },
    rq3_architectural_overhead: overhead || { status: 'NOT_RUN', note: 'run rq3_overhead.js' },
};

fs.mkdirSync(RESULTS_DIR, { recursive: true });
const outPath = path.join(RESULTS_DIR, 'audit_results.json');
fs.writeFileSync(outPath, JSON.stringify(logData, null, 4));
console.log(`\n[+] Audit results written to: ${outPath}`);

}
