'use strict';
const fs   = require('fs');
const path = require('path');

const SRC_DIR = path.resolve(__dirname, '../../../src');
const LAYER_MAP = {
    'network': 0, 'core': 1, 'consensus': 2, 'execution': 3,
    'service': 4, 'routes': 5, 'node': 5, 'cli': 5,
    'utils': -1, 'config': -1
};
const EXCLUDED = ['experiments', 'node_modules'];

function getAllJs(dir, list = []) {
    if (!fs.existsSync(dir)) return list;
    for (const f of fs.readdirSync(dir)) {
        const fp = path.join(dir, f);
        if (fs.statSync(fp).isDirectory()) {
            if (!EXCLUDED.includes(f)) getAllJs(fp, list);
        } else if (fp.endsWith('.js')) {
            list.push(fp);
        }
    }
    return list;
}

function getLayer(fp) {
    const rel = path.relative(SRC_DIR, fp);
    const top = rel.split(path.sep)[0];
    return LAYER_MAP.hasOwnProperty(top) ? LAYER_MAP[top] : null;
}

const files = getAllJs(SRC_DIR);
const edges = [];

for (const file of files) {
    let content = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    const re = /require\(['"]([^'"]+)['"]\)/g;
    let m;
    while ((m = re.exec(content)) !== null) {
        const dep = m[1];
        if (!dep.startsWith('.')) continue;
        let resolved = path.resolve(path.dirname(file), dep);
        if (!resolved.endsWith('.js')) resolved += '.js';
        if (!fs.existsSync(resolved)) {
            const idx = path.join(path.dirname(resolved), path.basename(resolved, '.js'), 'index.js');
            if (fs.existsSync(idx)) resolved = idx; else continue;
        }
        if (!resolved.startsWith(SRC_DIR)) continue;
        const fL = getLayer(file), tL = getLayer(resolved);
        if (fL !== null && tL !== null && fL >= 0 && tL >= 0 && fL !== tL) {
            edges.push({
                from:   path.relative(SRC_DIR, file),
                to:     path.relative(SRC_DIR, resolved),
                fromL:  fL,
                toL:    tL,
                upward: fL < tL
            });
        }
    }
}

const upward = edges.filter(e => e.upward);
console.log(`Total modules scanned : ${files.length}`);
console.log(`Total inter-layer edges: ${edges.length}`);
console.log(`Upward violations      : ${upward.length}`);
console.log('\nAll inter-layer edges:');
for (const e of edges) {
    const flag = e.upward ? ' ← UPWARD VIOLATION' : '';
    console.log(`  L${e.fromL} -> L${e.toL}${flag}  |  ${e.from}  =>  ${e.to}`);
}
