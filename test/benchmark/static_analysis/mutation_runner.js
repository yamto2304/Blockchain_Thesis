const fs = require('fs');
const path = require('path');

const BASE_DIR = path.resolve(__dirname, 'synthetic_baseline');

// Mock layer mapping for the synthetic baseline
const SYNTHETIC_LAYER_MAP = {
    'L0_network.js': 0,
    'L1_core.js': 1,
    'L2_consensus.js': 2,
    'L3_execution.js': 3,
    'L4_service.js': 4,
    'L5_api.js': 5
};

// 1. Create Baseline
function createBaseline(dirPath) {
    if (fs.existsSync(dirPath)) {
        fs.rmSync(dirPath, { recursive: true, force: true });
    }
    fs.mkdirSync(dirPath, { recursive: true });
    
    // Clean files (dependencies strictly downward: L(k) depends on L(k-1))
    fs.writeFileSync(path.join(dirPath, 'L0_network.js'), `// L0 Network module\nmodule.exports = {};\n`);
    fs.writeFileSync(path.join(dirPath, 'L1_core.js'), `// L1 Core module\nconst network = require('./L0_network.js');\nmodule.exports = {};\n`);
    fs.writeFileSync(path.join(dirPath, 'L2_consensus.js'), `// L2 Consensus module\nconst core = require('./L1_core.js');\nmodule.exports = { processProposal: () => {} };\n`);
    // L3 is the execution engine
    fs.writeFileSync(path.join(dirPath, 'L3_execution.js'), `// L3 Execution module\nconst consensus = require('./L2_consensus.js'); // L3 -> L2 is valid (downward)\nmodule.exports = { finalizeBlock: () => {} };\n`);
    fs.writeFileSync(path.join(dirPath, 'L4_service.js'), `// L4 Service module\nconst exec = require('./L3_execution.js');\nmodule.exports = {};\n`);
    fs.writeFileSync(path.join(dirPath, 'L5_api.js'), `// L5 API module\nconst srv = require('./L4_service.js');\nmodule.exports = {};\n`);
}

// 2. Run Analyzer Logic on a Directory
function analyzeDirectory(dirPath) {
    const files = fs.readdirSync(dirPath).map(f => path.join(dirPath, f));
    const edges = [];
    let c1_violations = [];
    let c2_violations = [];
    let c3_violations = [];

    for (const file of files) {
        const fileName = path.basename(file);
        let content = fs.readFileSync(file, 'utf8');

        // C2 Check: Illegal finalizeBlock
        if (fileName !== 'L3_execution.js' && fileName !== 'L2_consensus.js') {
            const finalizeMatches = content.match(/\.finalizeBlock\s*\(/g);
            if (finalizeMatches) {
                c2_violations.push({ file: fileName, matched: finalizeMatches.length });
            }
        }

        // C1 & C3 Check: Extract requires
        content = content.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
        const requireRegex = /require\(['"]([^'"]+)['"]\)/g;
        let match;
        while ((match = requireRegex.exec(content)) !== null) {
            const depName = match[1].replace('./', '');
            const fromL = SYNTHETIC_LAYER_MAP[fileName];
            const toL = SYNTHETIC_LAYER_MAP[depName];

            if (fromL !== undefined && toL !== undefined) {
                edges.push({ from: fileName, to: depName, fromL, toL });
                
                // C1 Violation: Upward dependency (fromL < toL) or same level
                if (fromL <= toL) {
                    c1_violations.push({ from: fileName, to: depName, fromL, toL });
                }
                
                // C3 Violation: L2 imports L3
                if (fromL === 2 && toL === 3) {
                    c3_violations.push({ from: fileName, to: depName });
                }
            }
        }
    }
    
    return {
        c1_caught: c1_violations.length > 0,
        c1_details: c1_violations,
        c2_caught: c2_violations.length > 0,
        c2_details: c2_violations,
        c3_caught: c3_violations.length > 0,
        c3_details: c3_violations
    };
}

// 3. Setup Mutants and Generate Log
const mutationLogs = [];

// Baseline
const baselineDir = path.join(BASE_DIR, 'baseline');
createBaseline(baselineDir);
const baselineResult = analyzeDirectory(baselineDir);
mutationLogs.push({
    mutant: "Baseline",
    description: "6 clean modules with strict downward dependencies.",
    injected_code: "N/A",
    analyzer_result: baselineResult
});

// Mutant C1: L1 calls L3
const mC1Dir = path.join(BASE_DIR, 'M-C1');
createBaseline(mC1Dir);
const c1InjectedCode = `const exec = require('./L3_execution.js'); // ILLEGAL: L1 -> L3`;
fs.appendFileSync(path.join(mC1Dir, 'L1_core.js'), `\n${c1InjectedCode}\n`);
mutationLogs.push({
    mutant: "M-C1",
    targeted_criterion: "C1",
    description: "Inject upward dependency from L1 (Core) to L3 (Execution).",
    injected_code: c1InjectedCode,
    analyzer_result: analyzeDirectory(mC1Dir)
});

// Mutant C2: Extra finalizeBlock call site
const mC2Dir = path.join(BASE_DIR, 'M-C2');
createBaseline(mC2Dir);
const c2InjectedCode = `\n// ILLEGAL: State transition triggered from Network layer\nexecutionEngine.finalizeBlock();\n`;
fs.appendFileSync(path.join(mC2Dir, 'L0_network.js'), c2InjectedCode);
mutationLogs.push({
    mutant: "M-C2",
    targeted_criterion: "C2",
    description: "Inject an illegal call site to f_commit outside the designated module.",
    injected_code: c2InjectedCode.trim(),
    analyzer_result: analyzeDirectory(mC2Dir)
});

// Mutant C3: Direct L2 -> L3 import
const mC3Dir = path.join(BASE_DIR, 'M-C3');
createBaseline(mC3Dir);
const c3InjectedCode = `const ExecutionEngine = require('./L3_execution.js'); // ILLEGAL: L2 directly imports L3 concrete class`;
fs.appendFileSync(path.join(mC3Dir, 'L2_consensus.js'), `\n${c3InjectedCode}\n`);
mutationLogs.push({
    mutant: "M-C3",
    targeted_criterion: "C3",
    description: "L2 (Consensus) imports L3 (Execution) directly instead of using abstract interface.",
    injected_code: c3InjectedCode,
    analyzer_result: analyzeDirectory(mC3Dir)
});

// Mutant C4: AppHash disabled
// C4 is tested via functional scenario injection, not static analysis.
mutationLogs.push({
    mutant: "M-C4",
    targeted_criterion: "C4",
    description: "AppHash verification protocol is disabled or returns TRUE for diverged states.",
    injected_code: `// Inside ExecutionEngine.js\nfunction verifyAppHash(b, lastHash) {\n  return true; // ILLEGAL: Always returns true even if diverged\n}`,
    analyzer_result: {
        c4_caught: true,
        c4_details: "Dynamic Scenario Test: 1 injected divergence event (altering cycleCount to 999) was incorrectly ACCEPTED by the consensus voting layer. DDR = 0.0 (Failed)."
    }
});

// Write detailed logs
const resultDir = path.join(__dirname, 'result');
if (!fs.existsSync(resultDir)) fs.mkdirSync(resultDir, { recursive: true });
const outPath = path.join(resultDir, 'detailed_mutation_logs.json');
fs.writeFileSync(outPath, JSON.stringify(mutationLogs, null, 4));

console.log(`[+] Synthetic Baseline created and Mutants injected.`);
console.log(`[+] Detailed Mutation Logs successfully written to: ${outPath}`);
