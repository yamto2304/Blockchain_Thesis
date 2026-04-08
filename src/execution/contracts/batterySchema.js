'use strict';

/**
 * batterySchema.js – Zod schemas cho 6 Battery TX types.
 *
 * Chỉ validate STRUCTURE và TYPE của input.
 * Business rules (cycleCount monotonic, ownership, status checks) được enforce
 * bởi BatteryNFTContract handlers, không phải ở đây.
 *
 * @module execution/contracts/batterySchema
 */

const { z } = require('zod');

// ════════════════════════════════════════════════════════════════════
// Schemas
// ════════════════════════════════════════════════════════════════════

const MintSchema = z.object({
    batteryId:            z.string().min(1),
    ownerNodeId:          z.string().min(1),
    nominalCapacity:      z.number().positive(),
    maxCycle:             z.number().positive(),
    manufacturer:         z.string().min(1),
    initialCycleCount:    z.number().min(0).default(0),
    initialHealthScore:   z.number().min(0).max(100).default(100),
    ownerStealth:         z.string().optional().nullable(),
    stationNodeId:        z.string().optional().nullable(),
    createdAt:            z.number().optional(),
});

const DepositSchema = z.object({
    batteryId:     z.string().min(1),
    stationNodeId: z.string().min(1),
    slotId:        z.string().min(1),
});

const MeasureSchema = z.object({
    batteryId:   z.string().min(1),
    cycleCount:  z.number().min(0),
    healthScore: z.number().min(0).max(100),
    measuredAt:  z.number(),
});

const ReturnSchema = z.object({
    batteryId:     z.string().min(1),
    stationNodeId: z.string().min(1),
});

const RentSchema = z.object({
    batteryId:     z.string().min(1),
    renterNodeId:  z.string().min(1),
    stationNodeId: z.string().min(1),
});

const SlashSchema = z.object({
    batteryId:      z.string().min(1),
    reporterNodeId: z.string().min(1),
    fraudCycle:     z.number().min(0),
    trueCycle:      z.number().min(0),
});

// ════════════════════════════════════════════════════════════════════
// Export: txType → schema (align với TX_TYPE enum)
// ════════════════════════════════════════════════════════════════════

module.exports = {
    BATTERY_MINT:    MintSchema,
    BATTERY_DEPOSIT: DepositSchema,
    BATTERY_MEASURE: MeasureSchema,
    BATTERY_RETURN:  ReturnSchema,
    BATTERY_RENT:    RentSchema,
    BATTERY_SLASH:   SlashSchema,
};
