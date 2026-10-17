'use strict';

/**
 * CooperationService – Tính Contribution Score (CS) cho PoC-BFT.
 *
 * Hai tầng CS:
 *   - BatteryCS: chất lượng pin vật lý [0, 1]
 *   - NodeCS:    trọng số voting của node trong PBFT [0, ∞)
 *
 * v2.3: externalCSStore riêng (thay csCache cũ), on-chain data ưu tiên tuyệt đối,
 *        CS từ external certificate bị cap tại HANDOFF_CS_CAP = 0.3 (chống Byzantine RSU).
 * v2.3.1: dùng batteryStateStore thay vì scan O(N blocks).
 *
 * @module service/cooperationService
 */

const { POC_BFT } = require('../config/global');

class CooperationService {
    /**
     * @param {Object} opts
     * @param {string} opts.nodeId           - ID của node hiện tại
     * @param {Object} opts.cryptoService    - CryptoService instance
     * @param {Object} opts.blockchain       - Blockchain instance (có batteryStateStore)
     */
    constructor({ nodeId, cryptoService, blockchain }) {
        if (!nodeId)        throw new Error('CooperationService: nodeId is required');
        if (!cryptoService) throw new Error('CooperationService: cryptoService is required');
        if (!blockchain)    throw new Error('CooperationService: blockchain is required');

        this.nodeId        = nodeId;
        this.cryptoService = cryptoService;
        this.blockchain    = blockchain;

        // v2.3: Store riêng cho external CS từ CS handoff certificate (không dùng csCache với TTL)
        // On-chain data luôn override external cert.
        this.externalCSStore = new Map(); // nodeId → { cappedCS, expiresAt, issuer, ... }
    }

    // ════════════════════════════════════════════════════════════════════
    // Core CS Computation
    // ════════════════════════════════════════════════════════════════════

    /**
     * Tính BatteryCS của một pin cụ thể.
     *
     * BatteryCS(b) = (1 − cycleCount / maxCycle) × (healthScore / 100)
     *
     * @param {Object} battery - BatteryNFT object với cycleCount, maxCycle, healthScore
     * @returns {number} ∈ [0.0, 1.0]
     */
    computeBatteryCS(battery) {
        const { cycleCount, maxCycle, healthScore } = battery;

        if (!maxCycle || maxCycle <= 0) throw new Error('maxCycle must be positive');
        if (healthScore < 0 || healthScore > 100) throw new Error('healthScore must be in [0, 100]');
        if (cycleCount >= maxCycle) return 0.0;

        return (1 - cycleCount / maxCycle) * (healthScore / 100);
    }

    /**
     * Tính NodeCS (voting weight) của một node.
     *
     * NodeCS(v) = α × Σ_b BatteryCS(b) + β × DepositDuration(v) × λ + γ × ReliabilityScore(v)
     *
     * v2.3.1: dùng batteryStateStore.getBatteriesByOwner() thay vì scan chain O(N).
     * v2.3: Ưu tiên on-chain data, fallback external cert (capped tại HANDOFF_CS_CAP).
     *
     * @param {string} nodeId
     * @returns {Object} { nodeId, nodeCS, batteryCS, depositDuration, reliabilityScore,
     *                     activeBatteries, source, computedAt }
     */
    computeNodeCS(nodeId) {
        const batteries = this.blockchain.batteryStateStore
            ? this.blockchain.batteryStateStore.getBatteriesByOwner(nodeId)
            : [];
        const deposited = batteries.filter(b => b.depositStatus === 'deposited');

        if (deposited.length > 0) {
            // On-chain data ưu tiên tuyệt đối (v2.3)
            const { ALPHA, BETA, GAMMA, LAMBDA } = POC_BFT.CS_WEIGHTS;
            const batteryCS = deposited.reduce((s, b) => s + this.computeBatteryCS(b), 0);
            const depositDuration   = this._computeDepositDuration(nodeId);
            const reliabilityScore  = this._computeReliabilityScore(nodeId);
            const nodeCS = ALPHA * batteryCS
                         + BETA  * depositDuration * LAMBDA
                         + GAMMA * reliabilityScore;
            return {
                nodeId, nodeCS, batteryCS,
                depositDuration, reliabilityScore,
                activeBatteries: deposited.length,
                source: 'on_chain',
                computedAt: Date.now(),
            };
        }

        // Fallback: external cert (capped tại HANDOFF_CS_CAP, time-limited) (v2.3)
        const ext = this.externalCSStore.get(nodeId);
        if (ext && Date.now() < ext.expiresAt) {
            return {
                nodeId, nodeCS: ext.cappedCS,
                batteryCS: ext.cappedCS,
                depositDuration: 0, reliabilityScore: 0,
                activeBatteries: 0,
                source: 'external_capped',
                computedAt: Date.now(),
            };
        }

        return {
            nodeId, nodeCS: 0,
            batteryCS: 0, depositDuration: 0, reliabilityScore: 0,
            activeBatteries: 0,
            source: 'none',
            computedAt: Date.now(),
        };
    }

    /**
     * Tính normalized weights tại height cụ thể.
     * Dùng BatteryStateStore.getSnapshotAtHeight() – chỉ gọi khi Primary propose block.
     *
     * v2.3: Tất cả validators phải dùng cùng bảng weight — embed vào block header để đảm bảo determinism.
     *
     * @param {number} height
     * @returns {Object} { nodeId: weight } – tổng = 1.0
     */
    computeWeightsAtHeight(height) {
        if (!this.blockchain.batteryStateStore) return {};

        const snap = this.blockchain.batteryStateStore.getSnapshotAtHeight(
            height, this.blockchain
        );

        const rawScores = {};
        for (const [ownerId] of snap.ownerIndex) {
            const deposited = snap.getBatteriesByOwner(ownerId)
                .filter(b => b.depositStatus === 'deposited');
            rawScores[ownerId] = deposited.reduce(
                (s, b) => s + this.computeBatteryCS(b), 0
            );
        }

        const total = Object.values(rawScores).reduce((s, v) => s + v, 0);
        const allOwners = Object.keys(rawScores);

        if (total === 0 || allOwners.length === 0) {
            // Equal weight fallback – đảm bảo liveness khi mạng mới
            const eq = allOwners.length > 0 ? 1.0 / allOwners.length : 0;
            return Object.fromEntries(allOwners.map(id => [id, eq]));
        }

        return Object.fromEntries(
            Object.entries(rawScores).map(([id, raw]) => [id, raw / total])
        );
    }

    /**
     * Convert raw NodeCS thành normalized weights [0,1].
     *
     * Equal-weight fallback khi tất cả CS = 0 (mạng mới, chưa ai deposit).
     * Nếu không handle, PBFT sẽ không thể đạt quorum vì 0 ≥ 2/3 là false.
     *
     * @param {string[]} nodeIds
     * @returns {Map<string, number>} tổng tất cả weights = 1.0
     */
    normalizeWeights(nodeIds) {
        if (!nodeIds || nodeIds.length === 0) return new Map();

        const rawScores = nodeIds.map(id => ({
            nodeId: id,
            raw: this.computeNodeCS(id).nodeCS,
        }));
        const totalCS = rawScores.reduce((sum, s) => sum + s.raw, 0);

        if (totalCS === 0) {
            // Equal weight fallback
            const eq = 1.0 / nodeIds.length;
            return new Map(nodeIds.map(id => [id, eq]));
        }

        return new Map(rawScores.map(s => [s.nodeId, s.raw / totalCS]));
    }

    /**
     * Chọn Primary node dựa trên CS cao nhất.
     * Tie-breaking: alphabetical order (deterministic cho consensus).
     *
     * @param {string[]} validatorNodeIds
     * @returns {string} nodeId của Primary
     */
    /**
     * Election theo VIEW, có jail-awareness — dùng riêng cho PBFT leader ROTATION.
     *
     * KHÁC electPrimary() bên dưới: electPrimary() chọn 1 node CS cao nhất và
     * KHÔNG phụ thuộc view — phù hợp cho ngữ cảnh CS certificate/handoff, nhưng
     * dùng nó làm Primary-selector cho PBFT sẽ biến Primary thành "lãnh đạo
     * thường trực" (không xoay vòng theo view nữa), phá vỡ mô hình view-based
     * rotation mà toàn bộ phần còn lại của pbftService.js dựa vào (HEARTBEAT
     * expectedPrimaryIdx, log VIEW-CHANGE COMMITTED, v.v. đều dùng `view % n`).
     *
     * Thuật toán ở đây: round-robin THEO VIEW như PBFT gốc, chỉ khác là loại tạm
     * (jail) các index đã được caller đánh dấu là đã nhiều lần bị minh chứng lỗi
     * (`isJailedFn`). Đây là hàm THUẦN (pure) của (view, isJailedFn) — mọi node
     * correct gọi cùng input sẽ luôn ra cùng kết quả, điều kiện bắt buộc để giữ
     * an toàn BFT (mọi node phải đồng thuận về "ai là Primary hiện tại").
     *
     * Fail-safe: nếu isJailedFn loại bỏ hết toàn bộ validator (không nên xảy ra
     * trừ khi > f node cùng bị nghi ngờ — vượt giả định BFT), vẫn quay lại
     * round-robin đầy đủ để không làm treo liveness của cả cụm.
     *
     * @param {string[]} validatorNodeIds - danh sách nodeId (được sort để đảm bảo
     *   thứ tự xác định — không phụ thuộc thứ tự Object.keys() của caller)
     * @param {number} view
     * @param {(idx:number) => boolean} [isJailedFn] - trả true nếu index bị loại
     *   khỏi vòng quay Primary ở thời điểm gọi
     * @returns {number} index (0-based, theo thứ tự đã sort) của Primary cho view này
     */
    electWeightedPrimaryIndex(validatorNodeIds, view, isJailedFn = () => false) {
        if (!validatorNodeIds || validatorNodeIds.length === 0) return 0;

        const sorted = [...validatorNodeIds].sort((a, b) => {
            const na = parseInt(a, 10), nb = parseInt(b, 10);
            if (!isNaN(na) && !isNaN(nb)) return na - nb;
            return String(a).localeCompare(String(b));
        });

        const allIdx = sorted.map((_, idx) => idx);
        const eligible = allIdx.filter(idx => !isJailedFn(idx));
        const pool = eligible.length > 0 ? eligible : allIdx; // fail-safe liveness

        return pool[view % pool.length];
    }

    /**
     * Chọn Primary node dựa trên CS cao nhất.
     * Tie-breaking: alphabetical order (deterministic cho consensus).
     *
     * LƯU Ý: hàm này KHÔNG xoay theo view — dùng cho CS certificate/handoff,
     * KHÔNG dùng để chọn Primary PBFT (xem electWeightedPrimaryIndex ở trên).
     *
     * @param {string[]} validatorNodeIds
     * @returns {string} nodeId của Primary
     */
    electPrimary(validatorNodeIds) {
        if (!validatorNodeIds || validatorNodeIds.length === 0) return this.nodeId;
        if (validatorNodeIds.length === 1) return validatorNodeIds[0];

        let bestId = validatorNodeIds[0];
        let bestCS = this.computeNodeCS(validatorNodeIds[0]).nodeCS;

        for (let i = 1; i < validatorNodeIds.length; i++) {
            const cs = this.computeNodeCS(validatorNodeIds[i]).nodeCS;
            if (cs > bestCS || (cs === bestCS && validatorNodeIds[i] < bestId)) {
                bestCS = cs;
                bestId = validatorNodeIds[i];
            }
        }
        return bestId;
    }

    // ════════════════════════════════════════════════════════════════════
    // CS Certificate – Handoff (v2.3: cross-zone vehicle mobility support)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Tạo signed CS certificate để transfer NodeCS khi vehicle di chuyển giữa zones.
     *
     * @param {string} nodeId
     * @param {string} privateKey - PEM private key của node
     * @returns {Object} cert
     */
    exportCSCertificate(nodeId, privateKey) {
        const { nodeCS } = this.computeNodeCS(nodeId);
        const timestamp = Date.now();
        const expiresAt = timestamp + POC_BFT.HANDOFF_CS_TTL_MS;

        const payload = JSON.stringify({ nodeId, nodeCS, timestamp, expiresAt });
        const signature = privateKey
            ? this.cryptoService.signMessage(payload, privateKey)
            : null;

        return { nodeId, nodeCS, timestamp, expiresAt, signature };
    }

    /**
     * Verify certificate nhận được từ peer.
     *
     * @param {Object} cert - Certificate object
     * @param {string} issuerPublicKey - PEM public key của issuer
     * @returns {{ valid: boolean, reason?: string }}
     */
    verifyCSCertificate(cert, issuerPublicKey) {
        if (!cert) return { valid: false, reason: 'missing cert' };

        // 1. Verify expiry
        if (!cert.expiresAt || Date.now() >= cert.expiresAt) {
            return { valid: false, reason: 'expired' };
        }

        // 2. Check nodeCS >= 0
        if (cert.nodeCS === undefined || cert.nodeCS < 0) {
            return { valid: false, reason: 'invalid nodeCS' };
        }

        // 3. Verify ECDSA signature
        if (issuerPublicKey && cert.signature) {
            try {
                const payload = JSON.stringify({
                    nodeId: cert.nodeId,
                    nodeCS: cert.nodeCS,
                    timestamp: cert.timestamp,
                    expiresAt: cert.expiresAt,
                });
                const valid = this.cryptoService.verifyMessage(payload, cert.signature, issuerPublicKey);
                if (!valid) return { valid: false, reason: 'invalid signature' };
            } catch {
                return { valid: false, reason: 'signature verification error' };
            }
        }

        return { valid: true };
    }

    /**
     * Import external CS từ certificate (khi vehicle mới join zone).
     *
     * v2.3: On-chain data ưu tiên tuyệt đối.
     *   - Nếu node đã có on-chain deposited batteries → ignore cert.
     *   - Cap external CS tại HANDOFF_CS_CAP = 0.3 chống Byzantine RSU.
     *
     * Security reasoning: Với 4 validators và honest nodes phân bố đều (~25% mỗi node),
     * node mới với capped CS 30% có weight ≈ 23% của tổng → không thể đơn độc qua quorum 2/3.
     *
     * @param {string} nodeId
     * @param {number} externalNodeCS
     * @param {string} [issuerNodeId]
     */
    importExternalCS(nodeId, externalNodeCS, issuerNodeId) {
        // On-chain data ưu tiên tuyệt đối – ignore cert nếu đã có on-chain activity
        if (this.blockchain.batteryStateStore) {
            const onChainBatteries = this.blockchain.batteryStateStore.getBatteriesByOwner(nodeId);
            if (onChainBatteries.filter(b => b.depositStatus === 'deposited').length > 0) {
                return; // ignored
            }
        }

        const CAP = POC_BFT.HANDOFF_CS_CAP; // 0.3
        this.externalCSStore.set(nodeId, {
            nodeId,
            cappedCS:   Math.min(externalNodeCS, CAP),
            originalCS: externalNodeCS,
            issuer:     issuerNodeId || null,
            importedAt: Date.now(),
            expiresAt:  Date.now() + POC_BFT.HANDOFF_CS_TTL_MS,
        });
    }

    // ════════════════════════════════════════════════════════════════════
    // Private helpers
    // ════════════════════════════════════════════════════════════════════

    /**
     * Tính tổng thời gian deposit của node (ms).
     * Simplified: đếm blocks từ BATTERY_DEPOSIT → BATTERY_RETURN events.
     * Default 0 nếu chưa có lịch sử (mạng mới).
     */
    _computeDepositDuration(nodeId) {
        // Simple implementation: scan batteryStateStore
        if (!this.blockchain.batteryStateStore) return 0;
        const batteries = this.blockchain.batteryStateStore.getBatteriesByOwner(nodeId);
        let totalMs = 0;
        for (const b of batteries) {
            if (b.depositedAt && (b.depositStatus === 'deposited' || b.depositStatus === 'returned')) {
                const end = (b.depositStatus === 'deposited') ? Date.now() : (b.lastMeasuredAt || Date.now());
                totalMs += Math.max(0, end - b.depositedAt);
            }
        }
        return totalMs;
    }

    /**
     * Gắn nguồn đếm strike Byzantine thật (thường là pbftService.getStrikeCount)
     * để _computeReliabilityScore() phản ánh đúng bằng chứng vi phạm thay vì hằng số.
     * @param {(nodeId:string) => number} fn - trả số strike còn hiệu lực của nodeId
     */
    setStrikeCountProvider(fn) {
        this._strikeCountProvider = fn;
    }

    /**
     * Reliability score: tỉ lệ lần node deposit mà condition thực tế khớp declared.
     * Default 1.0 khi chưa có lịch sử (mạng mới) HOẶC khi chưa gắn strike provider.
     * Range [0, 1].
     *
     * 2026-08-30: trước đây stub cố định `return 1.0` — nghĩa là dù bật CS-based
     * election, một node đã bị vote-out nhiều lần vì gửi appHash sai vẫn được tính
     * điểm reliability tối đa như node lành mạnh, vô hiệu hóa hoàn toàn mục đích của
     * GAMMA * reliabilityScore trong công thức NodeCS. Giờ đọc từ ledger thật (nếu
     * đã setStrikeCountProvider) — ledger đó (xem pbftService.js) chỉ tăng khi ≥2f+1
     * node độc lập cùng xác nhận reason='APPHASH_DIVERGENCE' cho cùng 1 lần đổi view,
     * nên an toàn trước 1 node đơn lẻ vu khống (điều kiện tương tự ngưỡng quorum của
     * chính view-change). Nếu chưa gắn provider (dùng CooperationService độc lập,
     * ngoài ngữ cảnh PBFT) → giữ nguyên hành vi cũ (1.0) để không phá vỡ pipeline
     * battery-CS hiện có ở nơi khác.
     */
    _computeReliabilityScore(nodeId) {
        if (typeof this._strikeCountProvider === 'function') {
            const strikes = this._strikeCountProvider(nodeId) || 0;
            return Math.max(0, 1 - strikes * 0.5); // 2 strike còn hiệu lực → 0
        }
        return 1.0;
    }
}

module.exports = CooperationService;
