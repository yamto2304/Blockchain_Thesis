'use strict';

/**
 * Main evaluation script for PoC-BFT (Phase 4).
 * Runs all research questions (RQ1-RQ6) and attack scenarios,
 * compiling a massive output for the paper.
 */

const rq1 = require('./rq1_latency').main;
const rq2 = require('./rq2_tps').main;
const rq3 = require('./rq3_stealth_overhead').main;
const rq4 = require('./rq4_cs_convergence').main;
const rq5 = require('./rq5_slashing').main;
const rq6 = require('./rq6_invariant').main;
const sybil = require('./attack_sybil').main;
const wash  = require('./attack_wash_trading').main;

async function runAll() {
    console.log('===============================================================');
    console.log('🚀 Phase 4: BENCHMARK & EVALUATION STARTED');
    console.log('===============================================================');
    
    await rq1();
    await rq2();
    await rq3();
    await rq4();
    await rq5();
    await rq6();
    await sybil();
    await wash();
    
    console.log('\n===============================================================');
    console.log('✅ ALL EVALUATIONS COMPLETED. Results saved to experiments/results/');
    console.log('===============================================================');
}

runAll().catch(console.error);
