'use strict';

/**
 * Execution Layer (L3) — Public API
 *
 * Layer này chịu trách nhiệm:
 *   - Contract execution (SmartContractEngine, ContractRegistry)
 *   - Battery state management (BatteryStateStore, BatteryNFT)
 *   - Block proposal validation và state finalization (ExecutionEngine)
 *
 * Dependency: L3 → L1 (core) only. L2 (consensus) chỉ biết ExecutionEngine qua interface.
 *
 * @module execution
 */

const { ExecutionEngine } = require('./executionEngine');
const { SmartContractEngine, ContractError } = require('./smartContractEngine');
const ContractRegistry = require('./contractRegistry');
const BatteryStateStore = require('./batteryStateStore');
const { TX_TYPE, createBatteryNFT } = require('./batteryNFT');

module.exports = {
    ExecutionEngine,
    SmartContractEngine,
    ContractError,
    ContractRegistry,
    BatteryStateStore,
    TX_TYPE,
    createBatteryNFT,
};
