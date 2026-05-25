const fs = require('fs');
const path = require('path');

const BASE_DIR = path.resolve(__dirname, 'synthetic_baseline');

const SYNTHETIC_LAYER_MAP = {
    'L0_network.js': 0,
    'L1_core.js': 1,
    'L2_consensus.js': 2,
    'L3_execution.js': 3,
    'L4_service.js': 4,
    'L5_api.js': 5
};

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

function analyzeDirectory(dirPath) {
    const files = fs.readdirSync(dirPath).map(f => path.join(dirPath, f));
    const edges = [];
    let c1_violations = [];
    let c2_violations = [];
    let c3_violations = [];

    for (const file of files) {
        const fileName = path.basename(file);
        let content = fs.readFileSync(file, 'utf8');

        // C2 Check: Strip comments FIRST to avoid false positives
        const strippedContent = content.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');

        if (fileName !== 'L3_execution.js' && fileName !== 'L2_consensus.js') {
            // Updated Regex to handle weird spacing: obj  .  finalizeBlock   (
            const finalizeMatches = strippedContent.match(/\.\s*finalizeBlock\s*\(/g);
            if (finalizeMatches) {
                c2_violations.push({ file: fileName, matched: finalizeMatches.length });
            }
        }

        // C1 & C3 Check: Extract requires on stripped content
        const requireRegex = /require\(['"]([^'"]+)['"]\)/g;
        let match;
        while ((match = requireRegex.exec(strippedContent)) !== null) {
            let depName = match[1];
            
            // Resolve obfuscated paths (e.g. ./../M-C1-Obfuscated/L3_execution.js)
            if (depName.startsWith('.')) {
                depName = path.basename(path.resolve(dirPath, depName));
            }

            const fromL = SYNTHETIC_LAYER_MAP[fileName];
            const toL = SYNTHETIC_LAYER_MAP[depName];

            if (fromL !== undefined && toL !== undefined) {
                edges.push({ from: fileName, to: depName, fromL, toL });
                
                if (fromL < toL) {
                    c1_violations.push({ from: fileName, to: depName, fromL, toL });
                }
                
                if (fromL === 2 && toL === 3) {
                    c3_violations.push({ from: fileName, to: depName });
                }
            }
        }
    }
    
    return {
        c1_caught: c1_violations.length > 0,
        c2_caught: c2_violations.length > 0,
        c3_caught: c3_violations.length > 0,
        details: { c1: c1_violations, c2: c2_violations, c3: c3_violations }
    };
}

const mutationLogs = [];

// 1. Baseline
const baselineDir = path.join(BASE_DIR, 'baseline');
createBaseline(baselineDir);
mutationLogs.push({ mutant: "Baseline", type: "Control", result: analyzeDirectory(baselineDir) });

// 2. M-C1 (Basic Upward)
const mC1Dir = path.join(BASE_DIR, 'M-C1');
createBaseline(mC1Dir);
fs.appendFileSync(path.join(mC1Dir, 'L1_core.js'), `\nrequire('./L3_execution.js');\n`);
mutationLogs.push({ mutant: "M-C1 (Upward L1->L3)", type: "True Positive", result: analyzeDirectory(mC1Dir) });

// 3. M-C2 (Basic Illegal Call)
const mC2Dir = path.join(BASE_DIR, 'M-C2');
createBaseline(mC2Dir);
fs.appendFileSync(path.join(mC2Dir, 'L0_network.js'), `\nexecutionEngine.finalizeBlock();\n`);
mutationLogs.push({ mutant: "M-C2 (Illegal Call)", type: "True Positive", result: analyzeDirectory(mC2Dir) });

// 4. M-C3 (Direct Import L2->L3)
const mC3Dir = path.join(BASE_DIR, 'M-C3');
createBaseline(mC3Dir);
fs.appendFileSync(path.join(mC3Dir, 'L2_consensus.js'), `\nrequire('./L3_execution.js');\n`);
mutationLogs.push({ mutant: "M-C3 (Direct L2->L3)", type: "True Positive", result: analyzeDirectory(mC3Dir) });

// === EXPANDED TEST CASES ===

// 5. M-C1-Obfuscated (Path Traversal Trick)
const mC1Obf = path.join(BASE_DIR, 'M-C1-Obfuscated');
createBaseline(mC1Obf);
fs.appendFileSync(path.join(mC1Obf, 'L1_core.js'), `\nrequire('./../M-C1-Obfuscated/L3_execution.js');\n`);
mutationLogs.push({ mutant: "M-C1-Obfuscated (Path Evasion)", type: "True Positive (Robustness)", result: analyzeDirectory(mC1Obf) });

// 6. M-C2-Spacing (Regex Evasion Trick)
const mC2Space = path.join(BASE_DIR, 'M-C2-Spacing');
createBaseline(mC2Space);
fs.appendFileSync(path.join(mC2Space, 'L1_core.js'), `\nexecutionEngine  .\\n  finalizeBlock   (data);\n`);
mutationLogs.push({ mutant: "M-C2-Spacing (Whitespace Evasion)", type: "True Positive (Robustness)", result: analyzeDirectory(mC2Space) });

// 7. M-C2-Comment (False Positive Trap)
const mC2Comment = path.join(BASE_DIR, 'M-C2-Comment');
createBaseline(mC2Comment);
fs.appendFileSync(path.join(mC2Comment, 'L1_core.js'), `\n// Do NOT call executionEngine.finalizeBlock() here!\n/* another.finalizeBlock() */\n`);
mutationLogs.push({ mutant: "M-C2-Comment (False Positive Trap)", type: "True Negative (Should NOT catch)", result: analyzeDirectory(mC2Comment) });

// 8. M-C1-SkipLayer (Valid Relaxed Layering)
const mSkip = path.join(BASE_DIR, 'M-C1-SkipLayer');
createBaseline(mSkip);
fs.appendFileSync(path.join(mSkip, 'L3_execution.js'), `\nrequire('./L0_network.js'); // L3->L0 is downward, so it's valid\n`);
mutationLogs.push({ mutant: "M-C1-SkipLayer (Valid Downward Skip)", type: "True Negative (Should NOT catch)", result: analyzeDirectory(mSkip) });

// 9. M-C3-Destructuring (Import Evasion)
const mC3Destruct = path.join(BASE_DIR, 'M-C3-Destructuring');
createBaseline(mC3Destruct);
fs.appendFileSync(path.join(mC3Destruct, 'L2_consensus.js'), `\nconst { func } = require('./L3_execution.js');\n`);
mutationLogs.push({ mutant: "M-C3-Destructuring (Syntax Evasion)", type: "True Positive (Robustness)", result: analyzeDirectory(mC3Destruct) });


const resultDir = path.join(__dirname, 'result');
if (!fs.existsSync(resultDir)) fs.mkdirSync(resultDir, { recursive: true });
const outPath = path.join(resultDir, 'extended_mutation_logs.json');
fs.writeFileSync(outPath, JSON.stringify(mutationLogs, null, 4));

console.log(`[+] Extended Mutation Logs (9 Test Cases) successfully written to: ${outPath}`);
