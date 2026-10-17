'use strict';

/**
 * Baseline tổng hợp 6 module và bộ mutant M1–M6 (requirement/v3.1/Bo-sung-thuc-nghiem.md Bảng 3) cho E2
 * (đường chéo). M7 tạm bỏ đến khi PoC-BFT hoàn chỉnh.
 *
 * Baseline theo đúng bố cục tầng mà test/rq2/analyzer.js dùng (network/core/consensus/execution/service/node),
 * kèm một test L2 sạch trong test/unit/ (cho C5).
 */

const fs = require('fs');
const path = require('path');

function copyDir(src, dest) {
    fs.mkdirSync(dest, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, e.name), d = path.join(dest, e.name);
        if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
    }
}

function insertAfterHeader(file, line) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const at = /^\s*['"]use strict['"];?\s*$/.test(lines[0]) ? 1 : 0;
    lines.splice(at, 0, line);
    fs.writeFileSync(file, lines.join('\n'));
}

function relRequire(fromFile, toFile) {
    let r = path.relative(path.dirname(fromFile), toFile).split(path.sep).join('/').replace(/\.js$/, '');
    if (!r.startsWith('.')) r = './' + r;
    return r;
}

/** Ghi baseline tổng hợp vào root; trả về { src, tests }. */
function writeSyntheticBaseline(root) {
    const src = path.join(root, 'src');
    const w = (rel, body) => { const p = path.join(src, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
    w('network/net.js', `'use strict';\nmodule.exports = { send: () => {} };\n`);
    w('core/chain.js', `'use strict';\nconst net = require('../network/net');\nmodule.exports = { blocks: [], net };\n`);
    w('consensus/pbftService.js', `'use strict';\nconst chain = require('../core/chain');\nclass PBFTService {\n    constructor({ executionInterface }) { this.exec = executionInterface; this.chain = chain; }\n    async propose(block) { return this.exec.processProposal(block); }\n}\nmodule.exports = PBFTService;\n`);
    w('execution/executionEngine.js', `'use strict';\nconst chain = require('../core/chain');\nclass ExecutionEngine {\n    async processProposal(block) { return { valid: true, contractResults: [] }; }\n    async finalizeBlock(block, results) { return { appHash: this._computeStateRoot() }; }\n    _computeStateRoot() { return String(chain.blocks.length); }\n}\nmodule.exports = { ExecutionEngine };\n`);
    w('service/walletService.js', `'use strict';\nconst chain = require('../core/chain');\nmodule.exports = { balance: () => chain.blocks.length };\n`);
    w('node/pbftNode.js', `'use strict';\nconst PBFTService = require('../consensus/pbftService');\nconst { ExecutionEngine } = require('../execution/executionEngine');\nconst wallet = require('../service/walletService');\nconst engine = new ExecutionEngine();\nconst pbft = new PBFTService({ executionInterface: engine });\nasync function onCommitted(block, results) { return engine.finalizeBlock(block, results); }\nmodule.exports = { pbft, wallet, onCommitted };\n`);
    const tests = path.join(root, 'test', 'unit');
    fs.mkdirSync(tests, { recursive: true });
    fs.writeFileSync(path.join(tests, 'pbftService.basic.test.js'), `'use strict';\nconst PBFTService = require('../../src/consensus/pbftService');\n`);
    return { src, tests };
}

/** Bộ mutant Bảng 3 (M7 tạm bỏ). where: 'synthetic' = baseline tổng hợp, 'real' = bản sao test/rq2/src. */
const MUTANTS = [
    { id: 'M1', target: 'C1a/C1b', expectFired: ['C1a', 'C1b'], where: 'synthetic',
      desc: 'Cạnh đi lên L1→L3', inject: (s) => insertAfterHeader(path.join(s, 'core', 'chain.js'), `const __m1 = require('../execution/executionEngine'); // E2 M1`) },
    { id: 'M2', target: 'C2', expectFired: ['C2'], expectSameEdges: true, where: 'synthetic',
      desc: 'Caller thứ hai của f_commit ngoài tập cho phép',
      inject: (s) => fs.appendFileSync(path.join(s, 'service', 'walletService.js'), `function __m2(engine, b) { return engine.finalizeBlock(b, []); } // E2 M2\n`) },
    { id: 'M3', target: 'C3a', expectFired: ['C1a', 'C1b', 'C3a'], where: 'synthetic',
      desc: 'Import trực tiếp L2→L3', inject: (s) => insertAfterHeader(path.join(s, 'consensus', 'pbftService.js'), `const __m3 = require('../execution/executionEngine'); // E2 M3`) },
    { id: 'M4', target: 'C3b', expectFired: ['C3b'], expectSameEdges: true, where: 'synthetic',
      desc: 'L2 gọi phương thức ngoài I2,3 trên đối tượng thực thi',
      inject: (s) => { const p = path.join(s, 'consensus', 'pbftService.js'); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('return this.exec.processProposal(block);', '/* E2 M4 */ this.exec._computeStateRoot(); return this.exec.processProposal(block);')); } },
    { id: 'M5', target: 'C5', expectFired: ['C5'], expectSameEdges: true, where: 'synthetic',
      desc: 'Bộ kiểm thử của L2 import module L3',
      injectTests: (t) => fs.writeFileSync(path.join(t, 'pbftService.m5.test.js'), `'use strict';\nconst { ExecutionEngine } = require('../../src/execution/executionEngine'); // E2 M5\n`) },
    { id: 'M6', target: 'C4', expectFired: ['C4'], expectSameEdges: true, where: 'real',
      desc: 'appHash trả về hằng số',
      inject: (s) => { const p = path.join(s, 'execution', 'executionEngine.js'); const c = fs.readFileSync(p, 'utf8'); if (!c.includes('_computeStateRoot() {')) throw new Error('M6 anchor missing'); fs.writeFileSync(p, c.replace('_computeStateRoot() {', "_computeStateRoot() { return 'E2_M6_CONSTANT_APPHASH'; }\n    _computeStateRootOriginal() {")); } },
];

/**
 * Dựng một biến thể (baseline hoặc mutant) vào root; trả về { srcDir, testDir }.
 * @param {string} root
 * @param {Object|null} mutant - phần tử của MUTANTS, null = baseline sạch
 * @param {{ realSrc: string, realTests: string }} real - đường dẫn cây mã thật để sao chép khi where = 'real'
 * @param {'synthetic'|'real'} [baseKind] - loại baseline khi mutant = null
 */
function buildVariant(root, mutant, real, baseKind = 'synthetic') {
    const kind = mutant ? mutant.where : baseKind;
    let srcDir, testDir;
    if (kind === 'synthetic') ({ src: srcDir, tests: testDir } = writeSyntheticBaseline(root));
    else { srcDir = path.join(root, 'src'); testDir = path.join(root, 'test', 'unit'); copyDir(real.realSrc, srcDir); copyDir(real.realTests, testDir); }
    if (mutant?.inject) mutant.inject(srcDir);
    if (mutant?.injectTests) mutant.injectTests(testDir);
    return { srcDir, testDir, kind };
}

module.exports = { copyDir, insertAfterHeader, relRequire, writeSyntheticBaseline, MUTANTS, buildVariant };
