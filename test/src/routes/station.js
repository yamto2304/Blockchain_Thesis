'use strict';

/**
 * Station Routes – REST API cho Station-specific operations.
 *
 * Chỉ mount trên StationNode. Cung cấp visibility vào trạng thái vật lý của trạm
 * (slots, batteries đang chứa) và các thao tác station-level.
 *
 * Endpoints:
 *   GET  /station/slots           – Trạng thái tất cả slot vật lý
 *   GET  /station/batteries       – Danh sách batteries đang có mặt tại station
 *   POST /station/receive-battery – Station nhận battery vào slot (alias → receiveBattery)
 *   POST /station/release-battery – Station trả battery về cho owner (alias → BATTERY_RETURN TX)
 *
 * @module routes/station
 */

const express = require('express');
const { createTransaction } = require('../core/transaction');
const { TX_TYPE } = require('../execution/batteryNFT');
const { logError } = require('../utils/logger');

/**
 * @param {import('../node/stationNode')} node - StationNode instance
 */
module.exports = function stationRouter(node) {
    const router = express.Router();

    // ════════════════════════════════════════════════════════════════════
    // GET /station/slots
    // ════════════════════════════════════════════════════════════════════
    /**
     * Trả về trạng thái tất cả slot vật lý của station.
     * Response: { slots: [ { slotId, batteryId|null, occupied: bool } ] }
     */
    router.get('/slots', (req, res) => {
        try {
            const slots = [];
            for (const [slotId, batteryId] of node.slots) {
                slots.push({ slotId, batteryId: batteryId ?? null, occupied: batteryId !== null });
            }
            return res.json({
                success: true,
                stationId: node.nodeId,
                totalSlots: node.maxSlots,
                occupiedSlots: slots.filter(s => s.occupied).length,
                freeSlots: slots.filter(s => !s.occupied).length,
                slots,
            });
        } catch (err) {
            logError('[Station Route] /slots error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    // ════════════════════════════════════════════════════════════════════
    // GET /station/batteries
    // ════════════════════════════════════════════════════════════════════
    /**
     * Trả về danh sách on-chain state của các batteries đang có mặt tại station.
     * Lấy batteryId từ node.slots, sau đó resolve on-chain state từ batteryStateStore.
     */
    router.get('/batteries', (req, res) => {
        try {
            const store = node.blockchain?.batteryStateStore;
            if (!store) {
                return res.status(503).json({ success: false, error: 'BatteryStateStore not available' });
            }

            const batteries = [];
            for (const [slotId, batteryId] of node.slots) {
                if (batteryId === null) continue;
                const onChain = store.getBattery(batteryId);
                batteries.push({
                    slotId,
                    batteryId,
                    onChainState: onChain ?? null,
                });
            }

            return res.json({
                success: true,
                stationId: node.nodeId,
                count: batteries.length,
                batteries,
            });
        } catch (err) {
            logError('[Station Route] /batteries error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    // ════════════════════════════════════════════════════════════════════
    // POST /station/receive-battery
    // ════════════════════════════════════════════════════════════════════
    /**
     * Station nhận battery vào slot – alias cho StationNode.receiveBattery().
     * Body: { batteryId, ownerNodeId, slotId? }
     */
    router.post('/receive-battery', async (req, res) => {
        try {
            const { batteryId, ownerNodeId, slotId } = req.body;
            if (!batteryId || !ownerNodeId) {
                return res.status(400).json({ success: false, error: 'batteryId and ownerNodeId are required' });
            }

            const result = await node.receiveBattery(batteryId, ownerNodeId, slotId ?? null);
            return res.status(result.success ? 200 : 400).json(result);
        } catch (err) {
            logError('[Station Route] /receive-battery error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    // ════════════════════════════════════════════════════════════════════
    // POST /station/release-battery
    // ════════════════════════════════════════════════════════════════════
    /**
     * Station trả battery về cho owner – tạo BATTERY_RETURN TX + giải phóng slot.
     * Body: { batteryId, ownerNodeId }
     */
    router.post('/release-battery', async (req, res) => {
        try {
            const { batteryId, ownerNodeId } = req.body;
            if (!batteryId || !ownerNodeId) {
                return res.status(400).json({ success: false, error: 'batteryId and ownerNodeId are required' });
            }

            const store = node.blockchain?.batteryStateStore;
            if (!store) {
                return res.status(503).json({ success: false, error: 'BatteryStateStore not available' });
            }

            const battery = store.getBattery(batteryId);
            if (!battery) {
                return res.status(404).json({ success: false, error: `Battery ${batteryId} not found` });
            }

            // Tạo BATTERY_RETURN TX
            const tx = createTransaction({ from: node.nodeId, to: ownerNodeId, amount: 0 });
            tx.txType     = TX_TYPE.BATTERY_RETURN;
            tx.batteryData = { batteryId, stationNodeId: node.nodeId };
            if (node._nodePrivateKey) {
                tx.hash      = node.cryptoServiceInstance.hashTransaction(tx);
                tx.signature = node.cryptoServiceInstance.signTransaction(tx, node._nodePrivateKey);
            }

            // Giải phóng slot
            for (const [slotId, bId] of node.slots) {
                if (bId === batteryId) { node.slots.set(slotId, null); break; }
            }

            node.mempool.addTransaction(tx);
            return res.json({ success: true, txHash: tx.hash });
        } catch (err) {
            logError('[Station Route] /release-battery error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    return router;
};
