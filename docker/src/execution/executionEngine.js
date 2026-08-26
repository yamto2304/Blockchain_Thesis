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
            block.appHash = appHash;

            logInfo(`[ExecutionEngine] Block #${block.index} finalized — appHash: ${appHash.slice(0, 16)}…`);
            return { appHash };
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
     * Deterministic: sort entries by batteryId → JSON.stringify → sha256 → hex.
     *
     * Nếu state rỗng (không có battery nào) → trả về sha256 của chuỗi "[]"
     * để phân biệt với giá trị null (chưa tính).
     *
     * Spec v2.4: sort batteries by batteryId,
     * serialize với JSON.stringify, hash với sha256.
     *
     * @returns {string} hex string (64 chars, sha256)
     */
    _computeStateRoot() {
        const sorted = Array.from(this.stateStore.batteries.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([, battery]) => battery);
        return crypto.createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
    }
}

module.exports = { ExecutionEngine };
