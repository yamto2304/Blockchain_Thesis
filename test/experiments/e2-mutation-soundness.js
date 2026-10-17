'use strict';

/**
 * E2 — Tính vững bằng kiểm thử đột biến (requirement/v3.1/Bo-sung-thuc-nghiem.md §3).
 *
 *   S1  dựng baseline tổng hợp 6 module theo đúng bố cục tầng mà analyzer dùng (network/core/consensus/
 *       execution/service/node) + một test L2 sạch; kiểm chứng sạch trước khi tiêm.
 *   S2  tiêm lần lượt M1–M5 (Bảng 3) vào baseline tổng hợp, M6 vào bản sao test/rq2/src (C4 cần
 *       ExecutionEngine thật); sau mỗi lần tiêm chạy lại toàn bộ khung kiểm chứng.
 *   S3  ghi cross-firing (các kiểm tra khác cùng kích hoạt) và đối chiếu với kỳ vọng ở Bảng 3.
 *   S4  chiến dịch trên mã thật (bản sao test/rq2/src): CAMPAIGN_SIZE mutant ngẫu nhiên thuộc 3 lớp cấu trúc
 *       (cạnh đi lên, caller trái phép của f_commit, import xuyên biên L2→L3); đo tỉ lệ phát hiện theo lớp
 *       và khả năng quy nguồn đơn nhất (chi tiết vi phạm chỉ ra đúng tệp bị tiêm).
 * M7 tạm bỏ đến khi PoC-BFT hoàn chỉnh (ghi chú dưới Bảng 3) → đường chéo tính trên M1–M6.
 *
 * Một kiểm tra "kích hoạt" khi số vi phạm của nó lớn hơn ở baseline sạch tương ứng (C4: DDR < 1 hoặc FPR > 0).
 * Cây test thật đã có sẵn vi phạm C5 (pbftService.followup / .security import module L3), nên C5 được so theo
 * hiệu số với baseline thật.
 *
 * Tham số (nguồn):
 *   CAMPAIGN_SIZE = 30 — §3.2 S4 ("tối thiểu 30 mutant"); chia đều 10 / 10 / 10 cho 3 lớp lỗi.
 *   DETECTION_TARGET = 0.90 — §3.2, Bảng 12 ("≥ 90 % cho lớp lỗi cấu trúc").
 *   seed: --seed <số> nếu có, nếu không lấy Date.now(); luôn ghi vào provenance để chạy lại được.
 *
 * Chạy: node test/experiments/e2-mutation-soundness.js [--seed N]
 */

process.env.BENCHMARK = '1';

const fs = require('fs');
const path = require('path');
const { auditSrcDir, auditTestDir, LAYER_MAP } = require('../rq2/analyzer');
const { evaluateScenarios } = require('../rq2/c4_scenario_runner');
const { startRun, REPO_ROOT } = require('./lib/provenance');
const { copyDir, insertAfterHeader, relRequire, writeSyntheticBaseline, MUTANTS: DIAGONAL, buildVariant } = require('./lib/mutants');

const CAMPAIGN_SIZE = 30;
const CLASSES = ['upward-edge', 'unauthorised-commit-caller', 'cross-boundary-import'];
const DETECTION_TARGET = 0.90;
const REAL_SRC = path.join(REPO_ROOT, 'test', 'rq2', 'src');
const REAL_TESTS = path.join(REPO_ROOT, 'test', 'unit');
const TMP_ROOT = path.join(__dirname, '.tmp-e2');
const CHECKS = ['C1a', 'C1b', 'C2', 'C3a', 'C3b', 'C4', 'C5'];

const argSeed = process.argv.indexOf('--seed');
const SEED = argSeed > 0 ? Number(process.argv[argSeed + 1]) : Date.now();

// mulberry32 — PRNG tất định theo seed (chỉ dùng để chọn vị trí tiêm)
function prng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// ─── Chạy toàn bộ khung kiểm chứng và tính kiểm tra nào kích hoạt ─────────────

async function runFramework(srcDir, testDir, { withC4 }) {
    const stderr = [];
    const orig = console.error;
    console.error = (...a) => stderr.push(a.join(' '));
    let audit, c5;
    try { audit = auditSrcDir(srcDir); c5 = auditTestDir(testDir, srcDir); } finally { console.error = orig; }
    const c4 = withC4 ? await evaluateScenarios(srcDir) : null;
    return {
        metrics: {
            C1a: audit.c1_violations, C1b: audit.c1b_violations,
            C2: audit.c2_illegal_sites + audit.c2_writeset_violations,
            C3a: audit.c3_violations, C3b: audit.c3_surface_violations.length,
            C4: c4 ? (c4.DDR < 1 || c4.FPR > 0 ? 1 : 0) : 0,
            C5: c5.c5_violations,
        },
        details: {
            c1a: audit.c1_violation_details, c1b: audit.c1b_violation_details, c3a: audit.c3_violation_details,
            c3b: audit.c3_surface_violations, c5: c5.c5_violation_details, stderr,
        },
        c4: c4 ? { DDR: c4.DDR, FPR: c4.FPR } : null,
        edgeSignature: audit.edges.map(e => `${path.relative(srcDir, e.from)}>${path.relative(srcDir, e.to)}`).sort().join('|'),
    };
}

const fired = (res, base) => CHECKS.filter(k => res.metrics[k] > base.metrics[k]);

// ─── S4: chiến dịch ngẫu nhiên trên mã thật ──────────────────────────────────

function layerFiles(srcDir) {
    const out = {};
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) { const top = path.relative(srcDir, p).split(path.sep)[0]; const L = LAYER_MAP[top]; if (L !== undefined && L >= 0) (out[L] = out[L] || []).push(p); } } };
    walk(srcDir);
    return out;
}

function planCampaign(rand, byLayer) {
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];
    const per = CAMPAIGN_SIZE / CLASSES.length;
    const plan = [];
    for (const cls of CLASSES) {
        for (let i = 0; i < per; i++) {
            if (cls === 'upward-edge') {
                const fromL = pick([0, 1, 2, 3, 4].filter(L => byLayer[L]?.length));
                const toL = pick([1, 2, 3, 4, 5].filter(L => L > fromL && byLayer[L]?.length));
                plan.push({ cls, from: pick(byLayer[fromL]), to: pick(byLayer[toL]), fromL, toL, expect: 'C1a' });
            } else if (cls === 'unauthorised-commit-caller') {
                const all = Object.values(byLayer).flat().filter(f => !['executionEngine.js', 'pbftNode.js'].includes(path.basename(f)));
                plan.push({ cls, from: pick(all), expect: 'C2' });
            } else {
                plan.push({ cls, from: pick(byLayer[2]), to: pick(byLayer[3]), fromL: 2, toL: 3, expect: 'C3a' });
            }
        }
    }
    return plan;
}

async function main() {
    const run = startRun('E2', {
        syntheticBaseline: '6 modules: network/core/consensus/execution/service/node + 1 clean L2 test (generated)',
        realSrc: path.relative(REPO_ROOT, REAL_SRC), realTests: path.relative(REPO_ROOT, REAL_TESTS),
        mutants: DIAGONAL.map(m => `${m.id} (${m.where})`), m7: 'shelved until PoC-BFT is complete (Bảng 3 note)',
        campaignSize: { value: CAMPAIGN_SIZE, source: 'Bo-sung-thuc-nghiem.md §3.2 S4 (≥ 30)', split: '10 per class' },
        detectionTarget: { value: DETECTION_TARGET, source: 'Bo-sung-thuc-nghiem.md §3.2, Bảng 12' },
        seed: { value: SEED, source: argSeed > 0 ? 'CLI --seed' : 'Date.now() (no seed given)' },
    });

    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
    try {
        // S1: baseline sạch
        const synBase = writeSyntheticBaseline(path.join(TMP_ROOT, 'synthetic-baseline'));
        const synBaseRes = await runFramework(synBase.src, synBase.tests, { withC4: false });
        const realBaseRes = await runFramework(REAL_SRC, REAL_TESTS, { withC4: true });
        const synClean = CHECKS.every(k => synBaseRes.metrics[k] === 0);

        // S2/S3: đường chéo
        const diagonal = [];
        for (const m of DIAGONAL) {
            const root = path.join(TMP_ROOT, m.id);
            const { srcDir, testDir } = buildVariant(root, m, { realSrc: REAL_SRC, realTests: REAL_TESTS });
            const base = m.where === 'synthetic' ? synBaseRes : realBaseRes;
            const res = await runFramework(srcDir, testDir, { withC4: m.where === 'real' });
            const f = fired(res, base);
            const targets = m.target.split('/');
            const detected = targets.some(t => f.includes(t));
            const sameEdges = res.edgeSignature === base.edgeSignature;
            diagonal.push({
                mutant: m.id, description: m.desc, baseline: m.where, target: m.target,
                fired: f, detected, expectedFired: m.expectFired,
                crossFiringMatchesExpectation: JSON.stringify([...f].sort()) === JSON.stringify([...m.expectFired].sort()),
                importGraphUnchanged: sameEdges, importGraphUnchangedExpected: !!m.expectSameEdges,
                c4: res.c4,
            });
        }

        // S4: chiến dịch
        const rand = prng(SEED);
        const campaignRoot = path.join(TMP_ROOT, 'campaign');
        copyDir(REAL_SRC, path.join(campaignRoot, 'probe'));
        const byLayerProbe = layerFiles(path.join(campaignRoot, 'probe'));
        const plan = planCampaign(rand, byLayerProbe).map(p => ({
            ...p,
            from: path.relative(path.join(campaignRoot, 'probe'), p.from),
            to: p.to ? path.relative(path.join(campaignRoot, 'probe'), p.to) : undefined,
        }));
        const campaign = [];
        for (let i = 0; i < plan.length; i++) {
            const p = plan[i];
            const srcDir = path.join(campaignRoot, `m${String(i + 1).padStart(2, '0')}`, 'src');
            copyDir(REAL_SRC, srcDir);
            const fromAbs = path.join(srcDir, p.from);
            if (p.cls === 'unauthorised-commit-caller') {
                fs.appendFileSync(fromAbs, `\nfunction __e2c${i}(engine, b) { return engine.finalizeBlock(b, []); } // E2 campaign\n`);
            } else {
                insertAfterHeader(fromAbs, `const __e2c${i} = require('${relRequire(fromAbs, path.join(srcDir, p.to))}'); // E2 campaign`);
            }
            const res = await runFramework(srcDir, REAL_TESTS, { withC4: false });
            const f = fired(res, realBaseRes);
            const fromRel = p.from.split(path.sep).join('/');
            const pointsAt = (list) => (list || []).some(d => (d.from || '').split(path.sep).join('/') === fromRel);
            const attributed = p.expect === 'C2'
                ? res.details.stderr.some(l => l.includes('[C2 Violation]') && l.split(path.sep).join('/').endsWith(fromRel))
                : p.expect === 'C1a' ? pointsAt(res.details.c1a) : pointsAt(res.details.c3a);
            campaign.push({ n: i + 1, class: p.cls, file: fromRel, target: p.to ? p.to.split(path.sep).join('/') : null,
                fromLayer: p.fromL, toLayer: p.toL, expectedCheck: p.expect, fired: f, detected: f.includes(p.expect), singleSourceAttribution: attributed });
            fs.rmSync(path.dirname(srcDir), { recursive: true, force: true });
        }

        const byClass = Object.fromEntries(CLASSES.map(c => {
            const rows = campaign.filter(r => r.class === c);
            const det = rows.filter(r => r.detected).length;
            return [c, { n: rows.length, detected: det, rate: det / rows.length, attributed: rows.filter(r => r.singleSourceAttribution).length }];
        }));
        const campaignDetected = campaign.filter(r => r.detected).length;

        run.write('baseline.json', { synthetic: { clean: synClean, metrics: synBaseRes.metrics }, real: { metrics: realBaseRes.metrics, c4: realBaseRes.c4, c5Details: realBaseRes.details.c5 } });
        run.write('diagonal.json', diagonal);
        run.write('campaign.json', { seed: SEED, byClass, rows: campaign });

        const diag = diagonal.filter(d => d.detected).length;
        const summary = {
            diagonal: `${diag}/${diagonal.length}`, m7: 'shelved',
            syntheticBaselineClean: synClean,
            realBaselineFPR: { C1toC4: ['C1a', 'C1b', 'C2', 'C3a', 'C3b', 'C4'].every(k => realBaseRes.metrics[k] === 0) ? 0 : 1, preexistingC5: realBaseRes.metrics.C5 },
            crossFiringMismatches: diagonal.filter(d => !d.crossFiringMatchesExpectation).map(d => ({ mutant: d.mutant, fired: d.fired, expected: d.expectedFired })),
            campaign: { size: campaign.length, detected: campaignDetected, rate: campaignDetected / campaign.length, target: DETECTION_TARGET, byClass, seed: SEED },
        };
        run.finish(summary);

        console.log(`E2 run ${run.runId} → ${path.relative(REPO_ROOT, run.dir)}`);
        console.log(`  synthetic baseline clean: ${synClean}; real baseline C1–C4 violations: ${summary.realBaselineFPR.C1toC4 ? 'YES' : 'none'}, pre-existing C5: ${realBaseRes.metrics.C5}`);
        for (const d of diagonal) console.log(`  ${d.mutant} (${d.baseline}) target=${d.target} fired=[${d.fired}] detected=${d.detected} crossFiring=${d.crossFiringMatchesExpectation ? 'as expected' : 'MISMATCH (expected ' + d.expectedFired + ')'} importGraphUnchanged=${d.importGraphUnchanged}${d.c4 ? ` DDR=${d.c4.DDR.toFixed(3)}` : ''}`);
        console.log(`  diagonal: ${summary.diagonal} (M7 shelved)`);
        console.log(`  campaign (seed ${SEED}): ${campaignDetected}/${campaign.length} = ${(100 * summary.campaign.rate).toFixed(1)}% (target ≥ ${DETECTION_TARGET * 100}%)`);
        for (const [c, v] of Object.entries(byClass)) console.log(`    ${c}: ${v.detected}/${v.n} detected, ${v.attributed}/${v.n} single-source attributed`);
    } finally {
        fs.rmSync(TMP_ROOT, { recursive: true, force: true });
    }
}

main().catch((e) => { console.error(e); process.exit(1); });
