'use strict';

/**
 * clusterFactory.js — Tạo cụm PBFT chạy in-process cho benchmark.
 *
 * Thay vì khởi động HTTP servers, tất cả nodes chạy trong cùng một process.
 * Gossip được mô phỏng bằng direct function calls với tuỳ chọn inject delay.
 *
 * Design:
 *   - N PBFTService instances, mỗi cái có ExecutionEngine + BatteryStateStore riêng
 *   - onSendMessage() route message đến đúng handler của các node khác
 *   - onBlockCommitted() ghi latency và gọi finalizeBlock()
 *
 * Lý do không dùng real CryptoService (RSA key gen):
 *   - Tạo key ECDSA mất 10–50ms/key pair → nhiễu latency measurement
 *   - Benchmark tập trung đo consensus latency, không phải crypto latency
 *   - RQ3 (stealth overhead) dùng real crypto trong script riêng
 *
 * Usage:
 *   const { createCluster } = require('./clusterFactory');
 *   const cluster = await createCluster({ n: 4, networkLatencyMs: 50 });
 *   const { latency } = await cluster.runOneRound(block);
 */

const PBFTService     = require('../../../src/consensus/pbftService');
const { ExecutionEngine }   = require('../../../src/execution/executionEngine');
const { SmartContractEngine } = require('../../../src/execution/smartContractEngine');
const ContractRegistry      = require('../../../src/execution/contractRegistry');
const BatteryStateStore     = require('../../../src/execution/batteryStateStore');
const CooperationService    = require('../../../src/service/cooperationService');

// ─── Mock CryptoService ──────────────────────────────────────────────────────
// Trả về constant để tránh overhead key gen; verifyMessage luôn = true.
// Phù hợp cho RQ1, RQ2, RQ4, RQ5, RQ6 (không đo crypto overhead).
const MOCK_CRYPTO = {
    signMessage:    () => 'benchmark-mock-sig',
    verifyMessage:  () => true,
    signTransaction:()  => 'benchmark-mock-sig',
    hashTransaction:()  => 'benchmark-mock-hash',
    generateKeyPair:()  => ({ privateKey: 'mock-priv', publicKey: 'mock-pub' }),
};

// ─── Minimal BatteryNFTContract (không cần zod / batterySchema) ──────────────
class MinimalBatteryContract {
    /**
     * Xử lý tất cả TX type của battery.
     * Chỉ enforce monotonic invariant trên cycleCount (dùng cho RQ6).
     */
    execute(tx, stateStore) {
        if (!tx || !tx.txType || !tx.batteryData) return { success: true, stateChange: null };
        const d = tx.batteryData;
        // Use tx.timestamp for determinism: primary and backup must produce identical
        // stateChange objects when executing the same TX. Wall-clock Date.now() diverges
        // between nodes by Δt → JSON mismatch → EXECUTION_RESULTS_MISMATCH.
        const ts = tx.timestamp ?? 0;

        switch (tx.txType) {
            case 'BATTERY_MINT': {
                const battery = {
                    batteryId:       d.batteryId,
                    ownerNodeId:     d.ownerNodeId || tx.from,
                    nominalCapacity: d.nominalCapacity || 100,
                    maxCycle:        d.maxCycle || 500,
                    manufacturer:    d.manufacturer || 'BenchCo',
                    cycleCount:      d.initialCycleCount || 0,
                    healthScore:     d.initialHealthScore || 100,
                    depositStatus:   'active',
                    currentStation:  null,
                    depositedAt:     null,
                    lastMeasuredAt:  ts,
                    createdAt:       ts,
                };
                return { success: true, stateChange: battery };
            }
            case 'BATTERY_MEASURE': {
                const existing = stateStore.getBattery(d.batteryId);
                if (existing && d.cycleCount < existing.cycleCount) {
                    // ─── Monotonic invariant violated ───────────────────────
                    throw new Error(
                        `INVARIANT_VIOLATION: cycleCount ${d.cycleCount} < on-chain ${existing.cycleCount} for battery ${d.batteryId}`
                    );
                }
                const updated = existing
                    ? { ...existing, cycleCount: d.cycleCount, healthScore: d.healthScore ?? existing.healthScore, lastMeasuredAt: ts }
                    : null;
                return { success: true, stateChange: updated };
            }
            case 'BATTERY_DEPOSIT': {
                const b = stateStore.getBattery(d.batteryId);
                if (!b) return { success: false, stateChange: null };
                return { success: true, stateChange: { ...b, depositStatus: 'deposited', currentStation: d.stationNodeId, depositedAt: ts } };
            }
            case 'BATTERY_RETURN': {
                const b = stateStore.getBattery(d.batteryId);
                if (!b) return { success: false, stateChange: null };
                return { success: true, stateChange: { ...b, depositStatus: 'returned', currentStation: null } };
            }
            case 'BATTERY_RENT': {
                const b = stateStore.getBattery(d.batteryId);
                if (!b) return { success: false, stateChange: null };
                return { success: true, stateChange: { ...b, depositStatus: 'rented', ownerNodeId: d.renterNodeId || b.ownerNodeId } };
            }
            case 'BATTERY_SLASH': {
                const b = stateStore.getBattery(d.batteryId);
                if (!b) return { success: false, stateChange: null };
                return { success: true, stateChange: { ...b, isSlashed: true, slashedAt: ts } };
            }
            default:
                return { success: true, stateChange: null };
        }
    }
}

// ─── Minimal SmartContractEngine (không phụ thuộc ContractRegistry động) ─────
class MinimalContractEngine {
    constructor(stateStore) {
        this.stateStore = stateStore;
        this.contract   = new MinimalBatteryContract();
    }

    async executeBlock(block) {
        const results = [];
        for (const tx of (block.transactions || [])) {
            try {
                const result = this.contract.execute(tx, this.stateStore);
                results.push({ txHash: tx.hash, ...result });
            } catch (err) {
                throw err; // propagate invariant violations
            }
        }
        return results;
    }
}

// ─── Delay helper ─────────────────────────────────────────────────────────────
const delay = (ms) => ms > 0 ? new Promise(r => setTimeout(r, ms)) : Promise.resolve();

// ─── Minimal Blockchain mock (cho CooperationService + appHash lookup) ───────
function makeMockBlockchain(stateStore) {
    return {
        blocks:           [],
        batteryStateStore: stateStore,
        getPreviousBlock: function () { return this.blocks[this.blocks.length - 1] || null; },
        addBlock:         function (block) { this.blocks.push(block); },
    };
}

// ─── Node factory ─────────────────────────────────────────────────────────────
function buildNode(nodeId, totalNodes, opts = {}) {
    const stateStore      = new BatteryStateStore();
    const blockchain      = makeMockBlockchain(stateStore);
    const contractEngine  = new MinimalContractEngine(stateStore);
    const executionEngine = new ExecutionEngine({ contractEngine, stateStore });

    // Wire rebuild callback
    blockchain.onBlocksRestored = (blocks) => executionEngine.rebuildState(blocks);

    let cooperationService = null;
    if (opts.useWeightedCS) {
        cooperationService = new CooperationService({
            nodeId,
            cryptoService: MOCK_CRYPTO,
            blockchain,
        });

        // Mock CS scores: node-0 (primary) gets highest weight to simulate stable primary
        // selection. Distribution is skewed (not uniform) so PoC-BFT is meaningfully
        // different from PBFT round-robin: node-0 stays primary across all rounds.
        // Without this, computeNodeCS() returns 0 for all nodes (empty stateStore)
        // → normalizeWeights falls back to equal weight → PoC-BFT ≡ PBFT.
        const mockCS = opts.mockCSScores ?? null; // allow caller to inject custom scores
        cooperationService.computeWeightsAtHeight = function() {
            const nodeIds = Array.from({ length: totalNodes }, (_, i) => `node-${i}`);
            if (mockCS) {
                const total = nodeIds.reduce((s, id) => s + (mockCS[id] ?? 1), 0);
                return Object.fromEntries(nodeIds.map(id => [id, (mockCS[id] ?? 1) / total]));
            }
            // Default skewed distribution: node-0 holds ~40% weight, rest share 60%
            // Rationale: simulates a well-established primary with long deposit history
            const scores = nodeIds.map((id, i) => i === 0 ? totalNodes * 2 : 1);
            const total  = scores.reduce((a, b) => a + b, 0);
            return Object.fromEntries(nodeIds.map((id, i) => [id, scores[i] / total]));
        };
    }

    const pbft = new PBFTService({
        nodeId,
        cryptoService:     MOCK_CRYPTO,
        totalNodes,
        viewTimeout:       99999999, // disable timer trong benchmark để tránh noise
        executionInterface: executionEngine,
        cooperationService,
        blockchain,
    });

    return { nodeId, pbft, executionEngine, stateStore, blockchain, cooperationService };
}

// ─── InProcessCluster ────────────────────────────────────────────────────────
class InProcessCluster {
    /**
     * @param {Object[]} nodes          — array of node objects
     * @param {number}   networkLatencyMs — ms delay mỗi message hop
     */
    constructor(nodes, networkLatencyMs = 0) {
        this.nodes             = nodes;
        this.networkLatencyMs  = networkLatencyMs;
        this.roundLatencies    = [];
        this.committedBlocks   = [];
        this.blockIndex        = 1;

        this._wireGossip();
    }

    /**
     * Wire onSendMessage: khi node i gửi message, route đến tất cả node j ≠ i.
     */
    _wireGossip() {
        for (let i = 0; i < this.nodes.length; i++) {
            const sender = this.nodes[i];
            sender.pbft.onSendMessage = async (message) => {
                for (let j = 0; j < this.nodes.length; j++) {
                    if (j === i) continue;
                    await delay(this.networkLatencyMs);
                    await this._deliverMessage(this.nodes[j], message);
                }
            };
        }
    }

    /**
     * Deliver một message đến đúng handler của node nhận.
     */
    async _deliverMessage(node, message) {
        try {
            switch (message.type) {
                case 'PRE-PREPARE':
                    await node.pbft.onPrePrepare(message, null, 'mock-priv');
                    break;
                case 'PREPARE':
                    node.pbft.onPrepare(message, null, 'mock-priv');
                    break;
                case 'COMMIT':
                    node.pbft.onCommit(message, null);
                    break;
                case 'VIEW-CHANGE':
                    node.pbft.onViewChange(message, null);
                    break;
            }
        } catch (err) {
            // Lỗi processing (e.g. duplicate, wrong view) — ignore trong benchmark
        }
    }

    /**
     * Tìm primary node (node có isPrimary() === true).
     */
    getPrimary() {
        return this.nodes.find(n => n.pbft.isPrimary());
    }

    /**
     * Tạo block tối giản với transactions cho round hiện tại.
     * @param {Object[]} transactions
     */
    makeBlock(transactions = []) {
        const prev = this.nodes[0].blockchain.blocks.at(-1);
        return {
            index:        this.blockIndex,
            previousHash: prev?.hash ?? '0'.repeat(64),
            merkleRoot:   '',
            timestamp:    Date.now(),
            transactions,
            nonce:        0,
            hash:         '',
        };
    }

    /**
     * Chạy một round consensus, trả về { latency, block }.
     * @param {Object[]} transactions — TX trong block
     * @returns {Promise<{ latency: number, block: Object }>}
     */
    runOneRound(transactions = []) {
        return new Promise(async (resolve, reject) => {
            const startTime = performance.now();
            const block     = this.makeBlock(transactions);
            const primary   = this.getPrimary();

            if (!primary) {
                return reject(new Error('No primary found in cluster'));
            }

            // Set commit callback (sẽ được gọi bởi node đầu tiên đạt quorum)
            let resolved = false;
            for (const node of this.nodes) {
                node.pbft.onBlockCommitted = async (committedBlock) => {
                    if (resolved) return;
                    resolved = true;

                    const latency = performance.now() - startTime; // sub-ms resolution
                    this.roundLatencies.push(latency);

                    // Finalize state trên TẤT CẢ nodes
                    for (const n of this.nodes) {
                        try {
                            n.blockchain.addBlock(committedBlock);
                            await n.executionEngine.finalizeBlock(committedBlock, committedBlock.contractResults || []);
                        } catch (_) {}
                    }

                    this.committedBlocks.push(committedBlock);
                    this.blockIndex++;

                    // Reset state cho round tiếp theo
                    for (const n of this.nodes) {
                        if (n.pbft.isActive) n.pbft._resetRoundState();
                    }

                    resolve({ latency, block: committedBlock });
                };
            }

            try {
                // Pass null for lastAppHash in benchmark: in-process message delivery
                // is not strictly ordered — backup nodes may receive PRE-PREPARE before
                // their blockchain.blocks is updated by the commit callback of the prior
                // round, causing false APPHASH_DIVERGENCE rejections. AppHash continuity
                // is a production safety check; the benchmark measures consensus throughput,
                // not cross-round state continuity.
                await primary.pbft.propose(block, 'mock-priv', null);
            } catch (err) {
                resolved = true;
                reject(err);
            }
        });
    }

    /**
     * Chạy N rounds, trả về array latencies.
     */
    async runRounds(n, txPerBlock = 0) {
        const results = [];
        for (let i = 0; i < n; i++) {
            const txs = txPerBlock > 0
                ? Array.from({ length: txPerBlock }, (_, k) => ({
                    hash: `tx-${i}-${k}`,
                    from: 'bench-sender',
                    to:   'bench-receiver',
                    amount: 1,
                    timestamp: Date.now(),
                }))
                : [];
            const r = await this.runOneRound(txs);
            results.push(r.latency);
        }
        return results;
    }

    /**
     * Apply battery state trực tiếp vào TẤT CẢ nodes (tránh phải chạy MINT qua consensus).
     * Dùng cho benchmark setup nhanh.
     */
    applyBatteryState(batteryObj) {
        for (const node of this.nodes) {
            node.stateStore.applyStateChange(batteryObj);
        }
    }

    /**
     * Clear tất cả timers và detach callbacks để Node.js event loop có thể exit.
     * Gọi sau khi cluster không còn cần dùng nữa.
     */
    destroy() {
        for (const node of this.nodes) {
            node.pbft._stopViewChangeTimer();
            node.pbft.onBlockCommitted = null;
            node.pbft.onSendMessage    = null;
        }
    }

    getLatencyStats() {
        const s = this.roundLatencies;
        if (s.length === 0) return {};
        const sorted = [...s].sort((a, b) => a - b);
        const p = (pct) => sorted[Math.ceil(pct / 100 * sorted.length) - 1];
        return {
            n:    s.length,
            mean: (s.reduce((a, b) => a + b, 0) / s.length).toFixed(1),
            p50:  p(50).toFixed(1),
            p95:  p(95).toFixed(1),
            p99:  p(99).toFixed(1),
            min:  Math.min(...s).toFixed(1),
            max:  Math.max(...s).toFixed(1),
        };
    }
}

// ─── Public factory ───────────────────────────────────────────────────────────
/**
 * Tạo InProcessCluster.
 *
 * @param {Object} opts
 * @param {number} opts.n                 — Số nodes (min 4)
 * @param {number} [opts.networkLatencyMs=0] — Delay mô phỏng VANET (ms)
 * @param {boolean}[opts.useWeightedCS=false] — Kích hoạt CS-weighted quorum
 * @returns {InProcessCluster}
 */
function createCluster(opts = {}) {
    const n = opts.n || 4;
    if (n < 4) throw new Error('Cluster requires n >= 4 (minimum for f=1)');

    const nodes = Array.from({ length: n }, (_, i) =>
        buildNode(`node-${i}`, n, opts)
    );
    return new InProcessCluster(nodes, opts.networkLatencyMs || 0);
}

module.exports = { createCluster, InProcessCluster, MOCK_CRYPTO };
// InProcessCluster.destroy() clears all viewChangeTimers + callbacks so the
// Node.js event loop can exit cleanly after a benchmark run.
