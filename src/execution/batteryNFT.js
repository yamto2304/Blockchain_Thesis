'use strict';

/**
 * BatteryNFT – Digital twin cho battery vật lý trong VANET Battery Sharing.
 *
 * Mỗi pin vật lý ↔ một BatteryNFT on-chain. Non-fungible: mỗi batteryId unique.
 * Invariant cốt lõi: cycleCount MONOTONIC NON-DECREASING (không bao giờ giảm).
 *
 * Transactions được ghi vào blockchain thông thường với thêm field txType + batteryData.
 * Business rules (cycleCount monotonic, ownership checks) được enforce bởi
 * BatteryNFTContract trong SmartContractEngine, không phải tại đây.
 *
 * @module execution/batteryNFT
 */

// ═══════════════════════════════════════════════════════════════════════
// TX_TYPE enum
// ═══════════════════════════════════════════════════════════════════════

/**
 * Các loại battery transaction. Thêm vào TX object qua field txType.
 * @readonly
 * @enum {string}
 */
const TX_TYPE = {
    BATTERY_MINT:    'BATTERY_MINT',    // Station tạo NFT mới (xác nhận pin tồn tại)
    BATTERY_DEPOSIT: 'BATTERY_DEPOSIT', // Vehicle gửi pin vào station
    BATTERY_RENT:    'BATTERY_RENT',    // Xe thuê pin từ station
    BATTERY_RETURN:  'BATTERY_RETURN',  // Xe trả pin về station
    BATTERY_MEASURE: 'BATTERY_MEASURE', // Station cập nhật cycleCount + healthScore
    BATTERY_SLASH:   'BATTERY_SLASH',   // Phạt station gian lận (báo cáo fraud)
};

// ═══════════════════════════════════════════════════════════════════════
// BatteryNFT Object Structure (JSDoc only – không có class, chỉ plain object)
// ═══════════════════════════════════════════════════════════════════════
/**
 * @typedef {Object} BatteryNFT
 *
 * === Immutable sau khi MINT ===
 * @property {string}      batteryId        - Manufacturer serial number (unique primary key)
 * @property {string}      ownerNodeId      - nodeId của vehicle sở hữu hiện tại
 * @property {string|null} ownerStealth     - OTA stealth address của owner (privacy)
 * @property {number}      nominalCapacity  - Dung lượng (kWh) theo spec nhà sản xuất
 * @property {number}      maxCycle         - Chu kỳ sạc tối đa nhà sản xuất
 * @property {string}      manufacturer     - Tên nhà sản xuất
 * @property {number}      createdAt        - Timestamp tạo NFT
 *
 * === Mutable – chỉ station oracle được write ===
 * @property {number}      cycleCount       - MONOTONIC NON-DECREASING invariant: chỉ được tăng, không được giảm
 * @property {number}      healthScore      - 0–100, State of Health
 * @property {string|null} lastStation      - nodeId của station đo lần cuối
 * @property {number|null} lastMeasuredAt   - Timestamp đo lần cuối
 *
 * === Status ===
 * @property {string}      depositStatus    - 'active'|'deposited'|'rented'|'returned'|'withdrawn'
 * @property {string|null} currentStation   - nodeId station đang giữ (nếu deposited)
 * @property {number|null} depositedAt      - Timestamp lúc deposit gần nhất
 */

// ═══════════════════════════════════════════════════════════════════════
// Factory
// ═══════════════════════════════════════════════════════════════════════

/**
 * Tạo BatteryNFT object mới (chưa on-chain – caller phải broadcast BATTERY_MINT TX).
 *
 * @param {Object} params
 * @param {string} params.batteryId
 * @param {string} params.ownerNodeId
 * @param {string} [params.ownerStealth]
 * @param {number} params.nominalCapacity
 * @param {number} params.maxCycle
 * @param {string} params.manufacturer
 * @param {number} [params.initialCycleCount=0]
 * @param {number} [params.initialHealthScore=100]
 * @param {string} [params.stationNodeId]  - Station phải ký mint TX
 * @returns {BatteryNFT}
 */
function createBatteryNFT({
    batteryId,
    ownerNodeId,
    ownerStealth  = null,
    nominalCapacity,
    maxCycle,
    manufacturer,
    initialCycleCount  = 0,
    initialHealthScore = 100,
    stationNodeId      = null,
}) {
    if (!batteryId)        throw new Error('batteryId is required');
    if (!ownerNodeId)      throw new Error('ownerNodeId is required');
    if (!nominalCapacity)  throw new Error('nominalCapacity is required');
    if (!maxCycle || maxCycle <= 0) throw new Error('maxCycle must be positive');
    if (!manufacturer)     throw new Error('manufacturer is required');
    if (initialHealthScore < 0 || initialHealthScore > 100)
        throw new Error('initialHealthScore must be in [0, 100]');

    const now = Date.now();
    return {
        // Immutable
        batteryId,
        ownerNodeId,
        ownerStealth,
        nominalCapacity,
        maxCycle,
        manufacturer,
        createdAt: now,
        // Mutable
        cycleCount:    initialCycleCount,
        healthScore:   initialHealthScore,
        lastStation:   stationNodeId,
        lastMeasuredAt: now,
        // Status
        depositStatus:  'active',
        currentStation: null,
        depositedAt:    null,
    };
}

module.exports = { TX_TYPE, createBatteryNFT };
