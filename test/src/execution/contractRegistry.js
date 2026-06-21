'use strict';

/**
 * ContractRegistry – Map từ txType → contract instance.
 *
 * Registry đơn giản dùng Map nội bộ. Không có side effects với các module khác.
 * SmartContractEngine lookup registry để biết TX nào cần chạy contract logic.
 *
 * @module execution/contractRegistry
 */

class ContractRegistry {
    constructor() {
        /** @type {Map<string, Object>} txType → contract instance */
        this._contracts = new Map();
    }

    /**
     * Đăng ký contract cho một txType.
     * @param {string} txType       - TX type string (ví dụ: 'BATTERY_MINT')
     * @param {Object} contractInstance - Contract instance có method execute()
     */
    register(txType, contractInstance) {
        if (!txType) throw new Error('ContractRegistry.register: txType is required');
        if (!contractInstance || typeof contractInstance.execute !== 'function') {
            throw new Error('ContractRegistry.register: contractInstance must have execute() method');
        }
        this._contracts.set(txType, contractInstance);
    }

    /**
     * Lấy contract instance theo txType.
     * @param {string} txType
     * @returns {Object|null}
     */
    get(txType) {
        return this._contracts.get(txType) ?? null;
    }

    /**
     * Kiểm tra txType có được đăng ký không.
     * @param {string} txType
     * @returns {boolean}
     */
    has(txType) {
        return this._contracts.has(txType);
    }
}

module.exports = ContractRegistry;
