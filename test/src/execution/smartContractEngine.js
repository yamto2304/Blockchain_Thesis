'use strict';

/**
 * SmartContractEngine – Dispatcher gọi contract.execute() cho từng TX trong block.
 *
 * Engine chạy TRONG PBFT consensus pipeline (được gọi bởi pbftNode._handlePBFTCommit
 * TRƯỚC KHI block được finalize). Nếu contract trả về valid=false → throw ContractError
 * → PBFT xử lý như block invalid.
 *
 * Pattern:
 *   - TX không có contract trong registry → pass-through (success=true, không gọi contract)
 *   - TX có contract → validate → nếu invalid: throw ContractError
 *   - Runtime error trong contract → wrap thành ContractError (không crash node)
 *
 * @module execution/smartContractEngine
 */

const { logError } = require('../utils/logger');

// ════════════════════════════════════════════════════════════════════
// ContractError
// ════════════════════════════════════════════════════════════════════

class ContractError extends Error {
    constructor(reason) {
        super(reason);
        this.name = 'ContractError';
        this.reason = reason;
    }
}

// ════════════════════════════════════════════════════════════════════
// SmartContractEngine
// ════════════════════════════════════════════════════════════════════

class SmartContractEngine {
    /**
     * @param {import('./contractRegistry')} contractRegistry
     * @param {import('./batteryStateStore')} stateStore - BatteryStateStore instance
     */
    constructor(contractRegistry, stateStore) {
        if (!contractRegistry) throw new Error('SmartContractEngine: contractRegistry is required');
        if (!stateStore) throw new Error('SmartContractEngine: stateStore is required');
        this.registry   = contractRegistry;
        this.stateStore = stateStore;
    }

    /**
     * Execute contract logic cho một TX.
     * TX không có contract → pass-through { success: true }.
     * TX có contract invalid → throw ContractError.
     *
     * @param {Object} tx
     * @returns {{ success: boolean, stateChange?: Object, events?: Array }}
     * @throws {ContractError}
     */
    async execute(tx) {
        try {
            const contract = this.registry.get(tx.txType);
            if (!contract) return { success: true }; // pass-through TX bình thường

            const currentState = this.stateStore.getBattery(tx.batteryData?.batteryId);
            const result = contract.execute(tx, currentState);

            if (!result.valid) {
                throw new ContractError(result.reason);
            }

            return { success: true, stateChange: result.stateChange, events: result.events };

        } catch (err) {
            if (err instanceof ContractError) throw err; // re-throw để PBFT handle
            // Runtime error không mong muốn — log nhưng không crash node
            logError('[ContractEngine] Unexpected runtime error:', err.message);
            throw new ContractError('CONTRACT_RUNTIME_ERROR: ' + err.message);
        }
    }

    /**
     * Execute contract logic cho tất cả TXs trong một block.
     * Gom stateChanges, bỏ qua TX không có contract.
     *
     * @param {Object} block - Block object có block.transactions[]
     * @returns {Array<{ txHash: string, stateChange: Object, events: Array }>}
     * @throws {ContractError} nếu bất kỳ TX nào invalid
     */
    async executeBlock(block) {
        const results = [];
        for (const tx of (block.transactions || [])) {
            if (!tx || !tx.txType) continue;
            if (!this.registry.has(tx.txType)) continue; // skip non-contract TXs

            const result = await this.execute(tx); // throws ContractError nếu invalid
            if (result.stateChange) {
                results.push({
                    txHash:      tx.hash,
                    stateChange: result.stateChange,
                    events:      result.events || [],
                });
            }
        }
        return results;
    }
}

module.exports = { SmartContractEngine, ContractError };
