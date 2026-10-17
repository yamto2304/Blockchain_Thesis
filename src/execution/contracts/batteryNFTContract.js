'use strict';

/**
 * BatteryNFTContract – Application-level smart contract cho Battery NFT.
 *
 * Contract này chạy TRONG PBFT consensus pipeline, được execute bởi SmartContractEngine
 * TRƯỚC KHI block được finalize. Tất cả handlers là pure function — không mutate state,
 * luôn return object mới để hỗ trợ rollback nếu PBFT reject block.
 *
 * Business rules được enforce ở đây (không phải ở Zod schema):
 *   - cycleCount monotonic non-decreasing (MONOTONIC_VIOLATION)
 *   - batteryId unique khi MINT (BATTERY_ALREADY_EXISTS)
 *   - battery phải tồn tại trước khi MEASURE/DEPOSIT/RENT/RETURN/SLASH
 *   - status state machine (chỉ deposit battery đang idle, v.v.)
 *   - fraudCycle < trueCycle khi SLASH
 *
 * @class BatteryNFTContract
 * @module execution/contracts/batteryNFTContract
 */

const { EventEmitter } = require('events');

class BatteryNFTContract extends EventEmitter {
    /**
     * @param {Object} schemas - Zod schemas inject qua DI (từ batterySchema.js)
     */
    constructor(schemas) {
        super();
        this.schemas = schemas;
    }

    // ════════════════════════════════════════════════════════════════════
    // Entry point duy nhất
    // ════════════════════════════════════════════════════════════════════

    /**
     * Execute contract logic cho một transaction.
     *
     * @param {Object} tx           - Transaction object (có txType, batteryData)
     * @param {Object|null} currentState - Battery state hiện tại từ BatteryStateStore
     * @returns {{ valid: boolean, reason?: string, stateChange?: Object, events?: Array }}
     */
    execute(tx, currentState) {
        // 2026-10-17: thực thi tất định — bắt buộc tx.timestamp, không fallback Date.now()
        // (mỗi node gọi Date.now() ở thời điểm khác nhau → stateChange khác nhau → lệch appHash).
        if (!Number.isFinite(tx.timestamp)) {
            return { valid: false, reason: 'MISSING_TX_TIMESTAMP' };
        }
        switch (tx.txType) {
            case 'BATTERY_MINT':    return this._handleMint(tx, currentState);
            case 'BATTERY_DEPOSIT': return this._handleDeposit(tx, currentState);
            case 'BATTERY_MEASURE': return this._handleMeasure(tx, currentState);
            case 'BATTERY_RETURN':  return this._handleReturn(tx, currentState);
            case 'BATTERY_RENT':    return this._handleRent(tx, currentState);
            case 'BATTERY_SLASH':   return this._handleSlash(tx, currentState);
            default:
                return { valid: false, reason: `UNKNOWN_TX_TYPE: ${tx.txType}` };
        }
    }

    // ════════════════════════════════════════════════════════════════════
    // Handlers (pure functions)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Mint battery NFT mới.
     * Rule: batteryId phải chưa tồn tại (currentState === null).
     */
    _handleMint(tx, currentState) {
        const parsed = this._validateSchema('BATTERY_MINT', tx.batteryData);
        if (!parsed.success) return { valid: false, reason: parsed.reason };

        if (currentState !== null) {
            return { valid: false, reason: 'BATTERY_ALREADY_EXISTS' };
        }

        const d = parsed.data;
        const now = tx.timestamp;

        const stateChange = {
            batteryId:       d.batteryId,
            ownerNodeId:     d.ownerNodeId,
            ownerStealth:    d.ownerStealth    || null,
            nominalCapacity: d.nominalCapacity,
            maxCycle:        d.maxCycle,
            manufacturer:    d.manufacturer,
            createdAt:       d.createdAt       || now,
            cycleCount:      d.initialCycleCount,
            healthScore:     d.initialHealthScore,
            lastStation:     d.stationNodeId   || null,
            lastMeasuredAt:  d.createdAt       || now,
            depositStatus:   'active',
            currentStation:  null,
            depositedAt:     null,
        };

        return {
            valid: true,
            stateChange,
            events: [{ type: 'BATTERY_MINTED', batteryId: d.batteryId, ownerNodeId: d.ownerNodeId }],
        };
    }

    /**
     * Deposit battery vào station.
     * Rule: battery phải tồn tại, status phải là 'active' hoặc 'returned'.
     */
    _handleDeposit(tx, currentState) {
        const parsed = this._validateSchema('BATTERY_DEPOSIT', tx.batteryData);
        if (!parsed.success) return { valid: false, reason: parsed.reason };

        if (currentState === null) {
            return { valid: false, reason: 'BATTERY_NOT_FOUND' };
        }

        const DEPOSITABLE = ['active', 'returned'];
        if (!DEPOSITABLE.includes(currentState.depositStatus)) {
            return { valid: false, reason: `INVALID_STATUS_FOR_DEPOSIT: current=${currentState.depositStatus}` };
        }

        const d = parsed.data;
        const stateChange = {
            ...currentState,
            depositStatus:  'deposited',
            currentStation: d.stationNodeId,
            depositedAt:    tx.timestamp,
        };

        return {
            valid: true,
            stateChange,
            events: [{ type: 'BATTERY_DEPOSITED', batteryId: d.batteryId, stationNodeId: d.stationNodeId }],
        };
    }

    /**
     * Measure battery (station oracle update cycleCount + healthScore).
     * Rule: battery phải tồn tại. cycleCount MONOTONIC NON-DECREASING.
     */
    _handleMeasure(tx, currentState) {
        const parsed = this._validateSchema('BATTERY_MEASURE', tx.batteryData);
        if (!parsed.success) return { valid: false, reason: parsed.reason };

        if (currentState === null) {
            return { valid: false, reason: 'BATTERY_NOT_FOUND' };
        }

        const d = parsed.data;

        // Enforce MONOTONIC NON-DECREASING invariant: cycleCount không được giảm
        if (d.cycleCount < currentState.cycleCount) {
            return { valid: false, reason: 'MONOTONIC_VIOLATION' };
        }

        const stateChange = {
            ...currentState,
            cycleCount:    d.cycleCount,
            healthScore:   d.healthScore,
            lastStation:   tx.from || currentState.lastStation,
            lastMeasuredAt: d.measuredAt,
        };

        return {
            valid: true,
            stateChange,
            events: [{ type: 'BATTERY_MEASURED', batteryId: d.batteryId, cycleCount: d.cycleCount, healthScore: d.healthScore }],
        };
    }

    /**
     * Return battery từ station về owner.
     * Rule: battery phải tồn tại, status phải là 'deposited' hoặc 'rented'.
     */
    _handleReturn(tx, currentState) {
        const parsed = this._validateSchema('BATTERY_RETURN', tx.batteryData);
        if (!parsed.success) return { valid: false, reason: parsed.reason };

        if (currentState === null) {
            return { valid: false, reason: 'BATTERY_NOT_FOUND' };
        }

        const RETURNABLE = ['deposited', 'rented'];
        if (!RETURNABLE.includes(currentState.depositStatus)) {
            return { valid: false, reason: `INVALID_STATUS_FOR_RETURN: current=${currentState.depositStatus}` };
        }

        const d = parsed.data;
        const stateChange = {
            ...currentState,
            depositStatus:  'returned',
            currentStation: null,
        };

        return {
            valid: true,
            stateChange,
            events: [{ type: 'BATTERY_RETURNED', batteryId: d.batteryId, stationNodeId: d.stationNodeId }],
        };
    }

    /**
     * Rent battery cho vehicle.
     * Rule: battery phải tồn tại, status phải là 'deposited'.
     */
    _handleRent(tx, currentState) {
        const parsed = this._validateSchema('BATTERY_RENT', tx.batteryData);
        if (!parsed.success) return { valid: false, reason: parsed.reason };

        if (currentState === null) {
            return { valid: false, reason: 'BATTERY_NOT_FOUND' };
        }

        if (currentState.depositStatus !== 'deposited') {
            return { valid: false, reason: `BATTERY_NOT_AVAILABLE_FOR_RENT: current=${currentState.depositStatus}` };
        }

        const d = parsed.data;
        const stateChange = {
            ...currentState,
            depositStatus: 'rented',
            ownerNodeId:   d.renterNodeId,
        };

        return {
            valid: true,
            stateChange,
            events: [{ type: 'BATTERY_RENTED', batteryId: d.batteryId, renterNodeId: d.renterNodeId }],
        };
    }

    /**
     * Slash station gian lận.
     * Rule: battery phải tồn tại. fraudCycle < trueCycle.
     */
    _handleSlash(tx, currentState) {
        const parsed = this._validateSchema('BATTERY_SLASH', tx.batteryData);
        if (!parsed.success) return { valid: false, reason: parsed.reason };

        if (currentState === null) {
            return { valid: false, reason: 'BATTERY_NOT_FOUND' };
        }

        const d = parsed.data;

        if (d.fraudCycle >= d.trueCycle) {
            return { valid: false, reason: 'INVALID_SLASH' };
        }

        const stateChange = {
            ...currentState,
            isSlashed:  true,
            slashedAt:  tx.timestamp,
            slashedBy:  d.reporterNodeId,
        };

        return {
            valid: true,
            stateChange,
            events: [{ type: 'BATTERY_SLASHED', batteryId: d.batteryId, reporterNodeId: d.reporterNodeId }],
        };
    }

    // ════════════════════════════════════════════════════════════════════
    // Helper
    // ════════════════════════════════════════════════════════════════════

    /**
     * Validate batteryData bằng Zod schema tương ứng.
     * @param {string} txType
     * @param {*} data
     * @returns {{ success: boolean, data?: Object, reason?: string }}
     */
    _validateSchema(txType, data) {
        const schema = this.schemas[txType];
        if (!schema) return { success: false, reason: `NO_SCHEMA_FOR: ${txType}` };

        const result = schema.safeParse(data || {});
        if (!result.success) {
            const issues = result.error.issues || result.error.errors || [];
            const fieldErrors = issues.map(e => `${(e.path || []).join('.')}: ${e.message}`).join('; ');
            return { success: false, reason: `SCHEMA_VALIDATION_FAILED: ${fieldErrors}` };
        }
        return { success: true, data: result.data };
    }
}

module.exports = BatteryNFTContract;
