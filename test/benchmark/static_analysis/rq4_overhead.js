const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// --- Mock Data for Benchmark ---
const mockStateStore = {};
for (let i = 0; i < 500; i++) {
    mockStateStore[`BAT-${i}`] = {
        batteryId: `BAT-${i}`,
        ownerNodeId: `node-${i % 10}`,
        cycleCount: Math.floor(Math.random() * 500),
        healthScore: 80 + Math.random() * 20,
        nominalCapacity: 75,
        measuredAt: Date.now()
    };
}

// 1. Interface Dispatch Benchmark
class ExecutionEngine {
    processProposal(block) { return true; }
    finalizeBlock(block, results) { return "hash"; }
}

// Abstract interface wrapper (Duck-typing enforcement)
const L3_Concrete = new ExecutionEngine();
const InterfaceWrapper = {
    processProposal: (b) => L3_Concrete.processProposal(b),
    finalizeBlock: (b, r) => L3_Concrete.finalizeBlock(b, r)
};

// 2. AppHash Digest Benchmark
function computeAppHash(stateStore) {
    // Optimized Canonical JSON for Node.js (avoids slow replacer array)
    const keys = Object.keys(stateStore).sort();
    let str = '{';
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        str += `"${k}":${JSON.stringify(stateStore[k])}${i < keys.length - 1 ? ',' : ''}`;
    }
    str += '}';
    return crypto.createHash('sha256').update(str).digest('hex');
}

// --- Benchmark Runner ---
function measure(fn, iterations = 1000) {
    const start = process.hrtime.bigint();
    for (let i = 0; i < iterations; i++) {
        fn();
    }
    const end = process.hrtime.bigint();
    return Number(end - start) / 1e6 / iterations; // Average ms per call
}

console.log('='.repeat(70));
console.log('   Paperv4 RQ4: Architectural Overhead Benchmark');
console.log('='.repeat(70) + '\n');

console.log('Warming up JIT compiler...');
measure(() => InterfaceWrapper.processProposal({}), 1000);
measure(() => computeAppHash(mockStateStore), 200);

console.log('Running Benchmarks (1,000 iterations each)...');
const interfaceOverheadMs = measure(() => {
    InterfaceWrapper.processProposal({});
    InterfaceWrapper.finalizeBlock({}, null);
}, 1000);

const hashOverheadMs = measure(() => {
    computeAppHash(mockStateStore);
}, 1000);

const totalOverheadMs = interfaceOverheadMs + hashOverheadMs;

console.log(`\nResults:`);
console.log(`  Abstract Interface Dispatch (L2->L3): ${interfaceOverheadMs.toFixed(4)} ms / block`);
console.log(`  SHA-256 AppHash Digest (500 records): ${hashOverheadMs.toFixed(4)} ms / block`);
console.log(`  Total Architectural Overhead:         ${totalOverheadMs.toFixed(4)} ms / block`);

const budget = 10.0;
const status = totalOverheadMs < budget ? 'PASS' : 'FAIL';
console.log(`\n  Vehicular Edge Budget: < ${budget} ms -> [${status}]`);

// Export JSON
const resultDir = path.join(__dirname, 'result');
if (!fs.existsSync(resultDir)) fs.mkdirSync(resultDir, { recursive: true });
const outPath = path.join(resultDir, 'rq4_overhead_logs.json');
fs.writeFileSync(outPath, JSON.stringify({
    rq: "RQ4",
    interfaceDispatchMs: interfaceOverheadMs,
    appHashDigestMs: hashOverheadMs,
    totalOverheadMs: totalOverheadMs,
    budgetMs: budget,
    status: status
}, null, 4));

console.log(`\n[+] Overhead logs exported to: ${outPath}`);
console.log('='.repeat(70));
