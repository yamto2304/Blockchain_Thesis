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
    // Internal — AppHash computation (IS-5)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Tính StateRoot từ toàn bộ battery state hiện tại.
     * Deterministic: sort by batteryId trước khi hash.
     *
     * Stub: trả về empty string — sẽ được implement đầy đủ ở T-16 (Sprint 2).
     *
     * @returns {string} hex string (sha256)
     */
    _computeStateRoot() {
        // T-16: implement sha256(JSON.stringify(sorted entries))
        return '';
    }
}

module.exports = { ExecutionEngine };
