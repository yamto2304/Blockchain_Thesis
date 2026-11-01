'use strict';

/**
 * ExecutionEngine — Interface giữa Consensus Layer (L2) và Execution Layer (L3).
 *
 * Tương đương Cosmos ABCI:
 *   processProposal()  ← PrepareProposal / ProcessProposal (validate + dry-run)
 *   finalizeBlock()    ← FinalizeBlock (commit state sau khi consensus finalize)
 *
 * L2 (PBFTService) chỉ biết interface này (duck type), không import SmartContractEngine
 * hay BatteryStateStore trực tiếp.
 *
 * Dependency: ExecutionEngine → SmartContractEngine → ContractRegistry → BatteryStateStore
 *
 * @module execution/executionEngine
 */

const { logInfo, logError } = require('../utils/logger');
const { canonicalJSON } = require('../utils/blockHash');
const crypto = require('crypto');

class ExecutionEngine {
    /**
     * @param {Object} params
     * @param {import('./smartContractEngine').SmartContractEngine} params.contractEngine
     * @param {import('./batteryStateStore')} params.stateStore
     */
    constructor({ contractEngine, stateStore }) {
        if (!contractEngine) throw new Error('ExecutionEngine: contractEngine is required');
        if (!stateStore)      throw new Error('ExecutionEngine: stateStore is required');

        this.contractEngine = contractEngine;
        this.stateStore     = stateStore;
    }

    // ════════════════════════════════════════════════════════════════════
    // Primary interface — gọi bởi PBFTService (qua executionInterface)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Validate và dry-run contract execution cho một block đề xuất.
     * Gọi bởi primary TRƯỚC KHI propose, và bởi backup khi nhận PrePrepare.
     *
     * Tương đương: Cosmos ProcessProposal
     *
     * @param {Object} block - Block object có block.transactions[]
     * @returns {Promise<{ valid: boolean, stateRoot: string|null, contractResults: Array }>}
     */
    async processProposal(block) {
        try {
            const contractResults = await this.contractEngine.executeBlock(block);
            return {
                valid:           true,
                stateRoot:       null, // populated by _computeStateRoot() in finalizeBlock
                contractResults,
            };
        } catch (err) {
            logError('[ExecutionEngine] processProposal failed:', err.message);
            return {
                valid:           false,
                reason:          err.message,
                stateRoot:       null,
                contractResults: [],
            };
        }
    }

    /**
     * v3.1 (O-28): kiểm một giao dịch với trạng thái đã commit (dry-run). Gọi bởi composition root (PBFTNode) khi
     * giao dịch vào mempool và khi kiểm lại mempool sau mỗi khối. Không thuộc interface L2→L3 (C3).
     * Tương đương: CheckTx / recheck của mempool CometBFT.
     * @param {Object} tx
     * @returns {Promise<{ ok: boolean, reason?: string }>}
     */
    async checkTransaction(tx) {
        return this.contractEngine.checkTransaction(tx);
    }

    /**
     * v3.1 (O-28): chọn giao dịch thực thi được cho khối mới (chạy thử tuần tự, bỏ giao dịch lỗi). Gọi bởi PBFTNode
     * khi Primary dựng khối, trước PBFTService.propose() → processProposal() của khối không còn ném lỗi vì một giao
     * dịch hỏng. Tương đương: PrepareProposal của CometBFT.
     * @param {Object[]} transactions
     * @param {number} [limit]
     * @returns {Promise<{ accepted: Object[], rejected: Array<{ tx: Object, reason: string }> }>}
     */
    async selectExecutableTransactions(transactions, limit) {
        return this.contractEngine.selectExecutable(transactions, limit);
    }

    /**
     * Apply state changes vào BatteryStateStore và tính AppHash.
     * Gọi sau khi consensus finalize block (sau blockchain.addBlock()).
     *
     * Tương đương: Cosmos FinalizeBlock
     *
     * @param {Object} block           - Finalized block
     * @param {Array}  contractResults - Output từ processProposal()
     * @returns {Promise<{ appHash: string }>}
     */
    async finalizeBlock(block, contractResults) {
        try {
            for (const result of (contractResults || [])) {
                if (result && result.stateChange) {
                    this.stateStore.applyStateChange(result.stateChange);
                }
            }

            const appHash = this._computeStateRoot();
            const originalAppHash = appHash;
            block.appHash = appHash;

            logInfo(`[ExecutionEngine] Block #${block.index} finalized — appHash: ${appHash.slice(0, 16)}…`);

            // v3.x ADDITION: deterministic appHash fault injection.
            // When env INJECT_APPHASH_FAULT_AT_BLOCK=/^d+$/ and block.index matches,
            // overwrite block.appHash with a fake SHA256 so cross-node divergence detector fires.
            // 2026-10-17: INJECT_APPHASH_FAULT_MODE=continuous → tiêm ở MỌI khối có index ≥ N
            // (run-c4-experiment.ps1 -EnableContinuousByzantine đặt biến này; trước đây không được đọc).
            const injectAt = parseInt(process.env.INJECT_APPHASH_FAULT_AT_BLOCK || '', 10);
            const continuous = process.env.INJECT_APPHASH_FAULT_MODE === 'continuous';
            const shouldInject = Number.isFinite(injectAt) &&
                (continuous ? block.index >= injectAt : block.index === injectAt);
            if (shouldInject) {
                const corruptPayload = `FAULT_AT_BLOCK_${block.index}_${originalAppHash.slice(0, 8)}`;
                const corrupted = 'corrupted_' + crypto.createHash('sha256').update(corruptPayload).digest('hex').slice(0, 56);
                block.appHash = corrupted;
                logError(`[FAULT INJECTED] epochMs=${Date.now()} block #${block.index} appHash OVERRIDE: ${originalAppHash.slice(0, 16)}… → ${corrupted.slice(0, 16)}… (will diverge cross-node since only this node ran injector)`);
            }

            return { appHash: block.appHash };
        } catch (err) {
            logError('[ExecutionEngine] finalizeBlock failed:', err.message);
            return { appHash: null };
        }
    }

    /**
     * Rebuild state từ một mảng blocks sau khi node restart.
     * Gọi bởi pbftNode sau khi blockchain.restoreFromStorage() hoàn thành.
     *
     * @param {Object[]} blocks - Ordered array of finalized blocks
     */
    rebuildState(blocks) {
        for (const block of (blocks || [])) {
            this.stateStore.applyBlock(block);
        }
        logInfo(`[ExecutionEngine] State rebuilt from ${(blocks || []).length} blocks`);
    }

    // ════════════════════════════════════════════════════════════════════
    // Internal — AppHash computation (v2.4)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Tính StateRoot từ toàn bộ battery state hiện tại.
     * v3.1 (D1, 2026-11-02): appHash = SHA-256(canonicalJSON({ batteryId: battery })), băm trên byte UTF-8.
     * Based on [paper-main.tex, AppHash Verification Protocol, eq. appHash(b)].
     *
     * Chỉ băm stateStore.batteries: ownerIndex suy ra từ batteries, lastAppliedHeight chỉ chống áp dụng lặp.
     * State rỗng → sha256 của chuỗi "{}" (khác null = chưa tính).
     *
     * Trước D1 (v2.4): sort batteries by batteryId (localeCompare) → JSON.stringify(mảng) — khóa bên trong
     * mỗi bản ghi giữ thứ tự chèn. Không tương thích với chuỗi cũ: xóa chain.db + consensus-state.json.
     *
     * @returns {string} hex string (64 chars, sha256)
     */
    _computeStateRoot() {
        const state = Object.fromEntries(this.stateStore.batteries);
        return crypto.createHash('sha256').update(canonicalJSON(state), 'utf8').digest('hex');
    }
}

module.exports = { ExecutionEngine };
