'use strict';

/**
 * E4 — Chi phí kiến trúc trên thời gian chạy (requirement/v3.1/Bo-sung-thuc-nghiem.md §5) và B3 — đối chiếu
 * với kiến trúc hợp nhất (§9.3). Chạy trên mã thật trong test/rq2/src (không dùng mock như test/rq3).
 *
 *   S1  microbenchmark digest: ExecutionEngine._computeStateRoot trên BatteryStateStore có DIGEST_RECORDS bản ghi;
 *       WARMUP_CALLS lần không ghi thời gian, rồi DIGEST_ROUNDS lượt × DIGEST_SAMPLES mẫu (process.hrtime);
 *       báo cáo trung bình, p95, p99, CoV trong từng lượt.
 *   S2  chi phí điều phối qua I2,3: DISPATCH_ROUNDS lượt, mỗi lượt khấu hao trên DISPATCH_CALLS lần gọi
 *       processProposal + finalizeBlock qua tham chiếu giao tiếp (như PBFTService giữ this.exec) tới engine rỗng.
 *   S3  ba biến thể pipeline kết thúc block, BLOCKS block × TX_PER_BLOCK giao dịch BATTERY_MINT:
 *         A — tuân thủ: exec.processProposal → exec.finalizeBlock (SmartContractEngine + ExecutionEngine thật);
 *         C — như A nhưng _computeStateRoot trả hằng số (cô lập chi phí C4);
 *         B — hợp nhất: gọi thẳng BatteryNFTContract.execute + store.applyStateChange, không giao tiếp, không digest.
 *       Báo cáo p50/p95/p99 theo block và blk/s.
 *   B3  mỗi biến thể chạy B3_RUNS lần (xen kẽ A, C, B); Wilcoxon ghép cặp (exact) trên trung bình mỗi lần chạy
 *       cho A↔C và C↔B.
 *
 * Tham số (nguồn):
 *   WARMUP_CALLS = 2000, DIGEST_SAMPLES = 3000, DIGEST_ROUNDS = 20  — §5.2 S1
 *   DISPATCH_ROUNDS = 20                                              — §5.2 S2
 *   DISPATCH_CALLS = 200000, DIGEST_RECORDS = 500                     — test/rq3/rq3_overhead.js:135, :20
 *   BLOCKS = 200, TX_PER_BLOCK = 10                                   — §5.2 S3
 *   B3_RUNS = 10 — user quyết định 2026-10-18 (§9.3 S1 ghi 5; với n = 5, Wilcoxon exact hai phía có p nhỏ nhất
 *                  0,0625 nên không thể đạt p < 0,05; n = 10 cho p nhỏ nhất ≈ 0,002)
 *   COV_GATE_PERCENT = 5, BUDGET_MS = 10                              — §10.2, §5.1/Bảng 5
 *   Giá trị bản ghi pin (nominalCapacity 75, maxCycle 500, 'ACME', thời điểm 1700000000000) — fixture của
 *   test/rq2/c4_scenario_runner.js (battery()).
 * Không có warm-up cho S3: §10.2 chỉ bắt buộc warm-up cho microbenchmark.
 *
 * Chạy: node test/experiments/e4-overhead-pipeline.js
 */

process.env.BENCHMARK = '1';

const path = require('path');
const { startRun, stats, REPO_ROOT } = require('./lib/provenance');

const SRC = path.join(REPO_ROOT, 'test', 'rq2', 'src');
const { ExecutionEngine } = require(path.join(SRC, 'execution', 'executionEngine'));
const BatteryStateStore = require(path.join(SRC, 'execution', 'batteryStateStore'));
const ContractRegistry = require(path.join(SRC, 'execution', 'contractRegistry'));
const { SmartContractEngine } = require(path.join(SRC, 'execution', 'smartContractEngine'));
const BatteryNFTContract = require(path.join(SRC, 'execution', 'contracts', 'batteryNFTContract'));
const batterySchemas = require(path.join(SRC, 'execution', 'contracts', 'batterySchema'));
const { TX_TYPE } = require(path.join(SRC, 'execution', 'batteryNFT'));

const WARMUP_CALLS = 2000, DIGEST_SAMPLES = 3000, DIGEST_ROUNDS = 20;
const DISPATCH_ROUNDS = 20, DISPATCH_CALLS = 200000, DIGEST_RECORDS = 500;
const BLOCKS = 200, TX_PER_BLOCK = 10, B3_RUNS = 10;
const COV_GATE_PERCENT = 5, BUDGET_MS = 10;
const FIXTURE = { nominalCapacity: 75, maxCycle: 500, manufacturer: 'ACME', ts: 1700000000000 };

const ms = (t0) => Number(process.hrtime.bigint() - t0) / 1e6;

function newExecution() {
    const store = new BatteryStateStore();
    const registry = new ContractRegistry();
    const contract = new BatteryNFTContract(batterySchemas);
    Object.values(TX_TYPE).forEach(t => registry.register(t, contract));
    const engine = new ExecutionEngine({ contractEngine: new SmartContractEngine(registry, store), stateStore: store });
    return { store, contract, engine };
}

function mintTx(id, owner) {
    return {
        txType: TX_TYPE.BATTERY_MINT, hash: `tx-${id}`, timestamp: FIXTURE.ts,
        batteryData: { batteryId: id, ownerNodeId: owner, nominalCapacity: FIXTURE.nominalCapacity, maxCycle: FIXTURE.maxCycle, manufacturer: FIXTURE.manufacturer },
    };
}

function workload() {
    const blocks = [];
    for (let b = 0; b < BLOCKS; b++) {
        const transactions = [];
        for (let i = 0; i < TX_PER_BLOCK; i++) transactions.push(mintTx(`BAT-${b}-${i}`, `node-${i % 4}`));
        blocks.push({ index: b + 1, transactions });
    }
    return blocks;
}

// ─── S1: digest ───────────────────────────────────────────────────────────────
async function digestBenchmark() {
    const { engine } = newExecution();
    const block = { index: 1, transactions: [] };
    for (let i = 0; i < DIGEST_RECORDS; i++) block.transactions.push(mintTx(`BAT-D-${i}`, `node-${i % 4}`));
    const res = await engine.processProposal(block);
    await engine.finalizeBlock(block, res.contractResults);
    if (engine.stateStore.batteries.size !== DIGEST_RECORDS) throw new Error('digest fixture not built');

    for (let i = 0; i < WARMUP_CALLS; i++) engine._computeStateRoot();
    const rounds = [];
    const pooled = [];
    for (let r = 0; r < DIGEST_ROUNDS; r++) {
        const s = [];
        for (let i = 0; i < DIGEST_SAMPLES; i++) { const t0 = process.hrtime.bigint(); engine._computeStateRoot(); s.push(ms(t0)); }
        pooled.push(...s);
        const st = stats(s);
        rounds.push({ round: r + 1, ...st, covGatePassed: st.cvPercent < COV_GATE_PERCENT });
    }
    return { records: DIGEST_RECORDS, pooled: stats(pooled), rounds };
}

// ─── S2: dispatch qua I2,3 ────────────────────────────────────────────────────
function dispatchBenchmark() {
    const noop = { processProposal(b) { return b; }, finalizeBlock(b, r) { return r; } };
    const holder = { exec: noop }; // như PBFTService giữ this.exec (duck type)
    const blk = {};
    for (let i = 0; i < WARMUP_CALLS; i++) { holder.exec.processProposal(blk); holder.exec.finalizeBlock(blk, null); }
    const perRound = [];
    for (let r = 0; r < DISPATCH_ROUNDS; r++) {
        const t0 = process.hrtime.bigint();
        for (let i = 0; i < DISPATCH_CALLS; i++) { holder.exec.processProposal(blk); holder.exec.finalizeBlock(blk, null); }
        perRound.push(Number(process.hrtime.bigint() - t0) / DISPATCH_CALLS); // ns per block (2 calls)
    }
    return { unit: 'ns/block', callsPerRound: DISPATCH_CALLS, ...stats(perRound), perRound };
}

// ─── S3: pipeline ─────────────────────────────────────────────────────────────
async function runVariant(variant, blocks) {
    const { store, contract, engine } = newExecution();
    if (variant === 'C') engine._computeStateRoot = () => 'E4_VARIANT_C_CONSTANT';
    const holder = { exec: engine };
    const perBlock = [];
    const t0 = process.hrtime.bigint();
    for (const block of blocks) {
        const tb = process.hrtime.bigint();
        if (variant === 'B') {
            for (const tx of block.transactions) {
                const r = contract.execute(tx, store.getBattery(tx.batteryData.batteryId));
                if (!r.valid) throw new Error(`variant B: ${r.reason}`);
                store.applyStateChange(r.stateChange);
            }
        } else {
            const res = await holder.exec.processProposal(block);
            if (!res.valid) throw new Error(`variant ${variant}: ${res.reason}`);
            await holder.exec.finalizeBlock(block, res.contractResults);
        }
        perBlock.push(ms(tb));
    }
    const totalMs = ms(t0);
    if (store.batteries.size !== BLOCKS * TX_PER_BLOCK) throw new Error(`variant ${variant}: state size ${store.batteries.size}`);
    const st = stats(perBlock);
    return { variant, totalMs, blocksPerSecond: BLOCKS / (totalMs / 1000), perBlock: st };
}

// Wilcoxon signed-rank (exact, hai phía) cho mẫu ghép cặp nhỏ
function wilcoxonExact(x, y) {
    const d = x.map((v, i) => v - y[i]).filter(v => v !== 0);
    const n = d.length;
    if (n === 0) return { n, W: 0, p: 1 };
    const order = d.map((v, i) => ({ a: Math.abs(v), i })).sort((p, q) => p.a - q.a);
    const ranks = new Array(n);
    for (let k = 0; k < n;) { let j = k; while (j + 1 < n && order[j + 1].a === order[k].a) j++; const r = (k + j + 2) / 2; for (let m = k; m <= j; m++) ranks[order[m].i] = r; k = j + 1; }
    const Wplus = d.reduce((s, v, i) => s + (v > 0 ? ranks[i] : 0), 0);
    let le = 0, ge = 0;
    const total = 2 ** n;
    for (let mask = 0; mask < total; mask++) {
        let w = 0;
        for (let i = 0; i < n; i++) if (mask & (1 << i)) w += ranks[i];
        if (w <= Wplus) le++;
        if (w >= Wplus) ge++;
    }
    return { n, Wplus, p: Math.min(1, 2 * Math.min(le, ge) / total), minAchievableP: Math.min(1, 2 / total) };
}

async function main() {
    const run = startRun('E4', {
        srcDir: path.relative(REPO_ROOT, SRC),
        digest: { warmupCalls: WARMUP_CALLS, rounds: DIGEST_ROUNDS, samplesPerRound: DIGEST_SAMPLES, records: DIGEST_RECORDS, source: '§5.2 S1; records: rq3_overhead.js:20' },
        dispatch: { rounds: DISPATCH_ROUNDS, callsPerRound: DISPATCH_CALLS, source: '§5.2 S2; calls: rq3_overhead.js:135' },
        pipeline: { blocks: BLOCKS, txPerBlock: TX_PER_BLOCK, txType: 'BATTERY_MINT', runsPerVariant: B3_RUNS, order: 'A, C, B interleaved per run', source: '§5.2 S3; runs: user decision 2026-10-18 (doc §9.3 S1 says 5)' },
        gates: { covPercent: COV_GATE_PERCENT, budgetMs: BUDGET_MS, source: '§10.2, Bảng 5' },
        fixture: { ...FIXTURE, source: 'test/rq2/c4_scenario_runner.js battery()' },
    });

    const digest = await digestBenchmark();
    const dispatch = dispatchBenchmark();

    const blocks = workload();
    const runs = { A: [], C: [], B: [] };
    for (let r = 0; r < B3_RUNS; r++) for (const v of ['A', 'C', 'B']) runs[v].push(await runVariant(v, blocks));

    const meanOf = (v) => runs[v].map(x => x.perBlock.mean);
    const agg = (v) => {
        const all = runs[v];
        return {
            p50: stats(all.map(x => x.perBlock.p50)).mean, p95: stats(all.map(x => x.perBlock.p95)).mean, p99: stats(all.map(x => x.perBlock.p99)).mean,
            meanPerBlockMs: stats(meanOf(v)).mean, blocksPerSecond: stats(all.map(x => x.blocksPerSecond)).mean,
        };
    };
    const variants = { A: agg('A'), C: agg('C'), B: agg('B') };
    const b3 = {
        deltaC4_AminusC_msPerBlock: variants.A.meanPerBlockMs - variants.C.meanPerBlockMs,
        deltaAbstraction_CminusB_msPerBlock: variants.C.meanPerBlockMs - variants.B.meanPerBlockMs,
        wilcoxon_A_vs_C: wilcoxonExact(meanOf('A'), meanOf('C')),
        wilcoxon_C_vs_B: wilcoxonExact(meanOf('C'), meanOf('B')),
    };

    run.write('digest.json', digest);
    run.write('dispatch.json', dispatch);
    run.write('pipeline.json', { variants, runs });
    run.write('b3.json', b3);
    const summary = {
        digestMsPerBlock: { mean: digest.pooled.mean, p95: digest.pooled.p95, p99: digest.pooled.p99, roundsPassingCovGate: `${digest.rounds.filter(r => r.covGatePassed).length}/${DIGEST_ROUNDS}` },
        dispatchNsPerBlock: { mean: dispatch.mean, std: dispatch.std, max: dispatch.max },
        variantA: variants.A, variantC: variants.C, variantB: variants.B,
        variantA_p99WithinBudget: variants.A.p99 < BUDGET_MS,
        b3,
    };
    run.finish(summary);

    const f = (x, d = 3) => Number(x).toFixed(d);
    console.log(`E4 run ${run.runId} → ${path.relative(REPO_ROOT, run.dir)}`);
    console.log(`  digest (${DIGEST_RECORDS} records): mean=${f(digest.pooled.mean, 4)} p95=${f(digest.pooled.p95, 4)} p99=${f(digest.pooled.p99, 4)} ms; rounds CoV<${COV_GATE_PERCENT}%: ${summary.digestMsPerBlock.roundsPassingCovGate}`);
    console.log(`  dispatch I2,3: mean=${f(dispatch.mean, 1)} std=${f(dispatch.std, 1)} max=${f(dispatch.max, 1)} ns/block`);
    for (const v of ['A', 'C', 'B']) console.log(`  variant ${v}: p50=${f(variants[v].p50)} p95=${f(variants[v].p95)} p99=${f(variants[v].p99)} ms/block, ${f(variants[v].blocksPerSecond, 0)} blk/s`);
    console.log(`  Δ(A−C) C4 cost = ${f(b3.deltaC4_AminusC_msPerBlock)} ms/block; Δ(C−B) abstraction cost = ${f(b3.deltaAbstraction_CminusB_msPerBlock, 4)} ms/block`);
    console.log(`  Wilcoxon (n=${B3_RUNS} runs): A vs C p=${f(b3.wilcoxon_A_vs_C.p, 4)}, C vs B p=${f(b3.wilcoxon_C_vs_B.p, 4)} (min achievable p=${f(b3.wilcoxon_A_vs_C.minAchievableP, 4)})`);
    console.log(`  variant A p99 < ${BUDGET_MS} ms budget: ${summary.variantA_p99WithinBudget ? 'PASS' : 'FAIL'}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
