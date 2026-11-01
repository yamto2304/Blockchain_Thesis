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
const { canonicalJSON } = require('../utils/blockHash');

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
     * @param {Map<string, Object>} [pendingStates] - trạng thái đã thay đổi bởi các TX trước
     *   trong CÙNG khối (2026-10-17). Không truyền → đọc trạng thái đã commit.
     * @returns {{ success: boolean, stateChange?: Object, events?: Array }}
     * @throws {ContractError}
     */
    async execute(tx, pendingStates = null) {
        try {
            const contract = this.registry.get(tx.txType);
            if (!contract) return { success: true }; // pass-through TX bình thường

            const batteryId = tx.batteryData?.batteryId;
            const currentState = (pendingStates && pendingStates.has(batteryId))
                ? pendingStates.get(batteryId)
                : this.stateStore.getBattery(batteryId);
            const result = contract.execute(tx, currentState);

            if (!result.valid) {
                throw new ContractError(result.reason);
            }

            // v3.1 (D1, 2026-11-02): stateChange phải tuần tự hóa chuẩn tắc được (cùng hàm với appHash), nếu
            //   không finalizeBlock sẽ không tính được appHash. Kiểm ở đây — điểm chung của checkTransaction
            //   (mempool), selectExecutable (dựng khối) và executeBlock (processProposal) — để giao dịch bị loại
            //   trước khi bỏ phiếu, ở mọi node như nhau.
            if (result.stateChange !== undefined) {
                try {
                    canonicalJSON(result.stateChange);
                } catch (e) {
                    throw new ContractError('NON_CANONICAL_STATE: ' + e.message);
                }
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
        // 2026-10-17 fix: các TX sau trong cùng khối phải thấy trạng thái do TX trước tạo ra
        // (vd. MINT rồi DEPOSIT cùng một pin). Trước đây mọi TX đều đọc trạng thái đã commit.
        // Overlay chỉ tồn tại trong lần chạy này — store thật không bị ghi (vẫn là dry-run).
        const pendingStates = new Map();
        for (const tx of (block.transactions || [])) {
            if (!tx || !tx.txType) continue;
            if (!this.registry.has(tx.txType)) continue; // skip non-contract TXs

            const result = await this.execute(tx, pendingStates); // throws ContractError nếu invalid
            if (result.stateChange && result.stateChange.batteryId) {
                pendingStates.set(result.stateChange.batteryId, result.stateChange);
            }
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

    /**
     * v3.1 (O-28): kiểm MỘT giao dịch độc lập với trạng thái đã commit (dry-run, không ghi store).
     * Dùng khi giao dịch vào mempool và khi kiểm lại mempool sau mỗi khối. Không phụ thuộc thứ tự giao dịch
     * trong mempool → mọi node có cùng trạng thái cho cùng kết quả.
     * Giao dịch không có contract → hợp lệ (pass-through như execute()).
     * @param {Object} tx
     * @returns {Promise<{ ok: boolean, reason?: string }>}
     */
    async checkTransaction(tx) {
        if (!tx || !tx.txType || !this.registry.has(tx.txType)) return { ok: true };
        try {
            await this.execute(tx, null);
            return { ok: true };
        } catch (err) {
            if (!(err instanceof ContractError)) throw err;
            return { ok: false, reason: err.message };
        }
    }

    /**
     * v3.1 (O-28): chọn giao dịch cho khối mới — chạy thử tuần tự với overlay giống hệt executeBlock(), bỏ giao
     * dịch lỗi (kể cả giao dịch xung đột với giao dịch đứng trước trong cùng khối). Danh sách `accepted` chạy lại
     * bằng executeBlock() sẽ không ném lỗi. Dry-run, không ghi store.
     * @param {Object[]} transactions - theo thứ tự ưu tiên (FIFO của mempool)
     * @param {number} [limit] - số giao dịch tối đa được chọn; không truyền → không giới hạn
     * @returns {Promise<{ accepted: Object[], rejected: Array<{ tx: Object, reason: string }> }>}
     */
    async selectExecutable(transactions, limit = Infinity) {
        const pendingStates = new Map();
        const accepted = [];
        const rejected = [];
        for (const tx of (transactions || [])) {
            if (accepted.length >= limit) break;
            if (!tx || !tx.txType || !this.registry.has(tx.txType)) { accepted.push(tx); continue; }
            try {
                const result = await this.execute(tx, pendingStates);
                if (result.stateChange && result.stateChange.batteryId) {
                    pendingStates.set(result.stateChange.batteryId, result.stateChange);
                }
                accepted.push(tx);
            } catch (err) {
                if (!(err instanceof ContractError)) throw err;
                rejected.push({ tx, reason: err.message });
            }
        }
        return { accepted, rejected };
    }
}

module.exports = { SmartContractEngine, ContractError };
