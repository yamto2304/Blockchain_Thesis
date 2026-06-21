'use strict';

/**
 * Battery Routes – REST API cho Battery NFT operations.
 *
 * Cần inject stationNode instance (có batteryStateStore và cooperationService).
 * Tất cả write operations (mint, deposit, measure) chỉ được gọi bởi StationNode.
 *
 * ⚠️ Route ordering quan trọng:
 *   GET /owner/:nodeId và GET /cs/:nodeId PHẢI được khai báo trước GET /:batteryId
 *   để tránh Express match sai (ví dụ: /battery/owner/v1 -> :batteryId='owner').
 *
 * Endpoints:
 *   POST /battery/mint          – Station mint battery NFT mới
 *   GET  /battery/owner/:nodeId – Lấy tất cả batteries của một node  [khai báo TRƯỚC /:id]
 *   GET  /battery/cs/:nodeId    – Lấy Contribution Score của một node [khai báo TRƯỚC /:id]
 *   GET  /battery/:id           – Lấy thông tin battery
 *   POST /battery/:id/deposit   – Vehicle gửi battery vào station
 *   POST /battery/:id/measure   – Station đo lường battery
 *   POST /battery/:id/rent      – Vehicle thuê battery từ station
 *   POST /battery/:id/return    – Station trả battery về cho owner
 *
 * @module routes/battery
 */

const express = require('express');

/**
 * @param {Object} node - StationNode hoặc PBFTNode instance (với batteryStateStore)
 */
module.exports = function batteryRouter(node) {
    const router = express.Router();

    // ─── Helpers ────────────────────────────────────────────────────────────

    const store = () => node.blockchain?.batteryStateStore;
    const cs    = () => node.cooperationService;

    // ════════════════════════════════════════════════════════════════════
    // POST /battery/mint
    // ════════════════════════════════════════════════════════════════════
    /**
     * Mint battery NFT mới lên chain.
     * Body: { batteryId, ownerNodeId, nominalCapacity, maxCycle, manufacturer,
     *         initialCycleCount?, initialHealthScore? }
     */
    router.post('/mint', async (req, res) => {
        try {
            if (!node.mintBattery) {
                return res.status(403).json({ success: false, error: 'Only StationNode can mint batteries' });
            }
            const { batteryId, ownerNodeId, nominalCapacity, maxCycle, manufacturer,
                    initialCycleCount = 0, initialHealthScore = 100 } = req.body;

            if (!batteryId || !ownerNodeId || !nominalCapacity || !maxCycle || !manufacturer) {
                return res.status(400).json({ success: false, error: 'Missing required fields' });
            }

            const result = await node.mintBattery({
                batteryId, ownerNodeId, nominalCapacity, maxCycle, manufacturer,
                initialCycleCount, initialHealthScore,
            });

            return res.status(result.success ? 201 : 400).json(result);
        } catch (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    // ════════════════════════════════════════════════════════════════════
    // GET /battery/owner/:nodeId
    // ⚠️ PHẢI khai báo TRƯỚC GET /:batteryId (Express first-match routing)
    // ════════════════════════════════════════════════════════════════════
    /**
     * Lấy tất cả batteries của một nodeId (O(k) với k = số batteries của node).
     */
    router.get('/owner/:nodeId', (req, res) => {
        try {
            const s = store();
            if (!s) return res.status(503).json({ success: false, error: 'BatteryStateStore not available' });

            const batteries = s.getBatteriesByOwner(req.params.nodeId);
            return res.json({
                success: true,
                nodeId: req.params.nodeId,
                count: batteries.length,
                batteries,
            });
        } catch (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    // ════════════════════════════════════════════════════════════════════
    // GET /battery/cs/:nodeId
    // ⚠️ PHẢI khai báo TRƯỚC GET /:batteryId (Express first-match routing)
    // ════════════════════════════════════════════════════════════════════
    /**
     * Lấy Contribution Score (CS) của một node.
     * Dùng để debug / monitor PoC-BFT weighted voting.
     */
    router.get('/cs/:nodeId', (req, res) => {
        try {
            const service = cs();
            if (!service) {
                return res.status(503).json({
                    success: false,
                    error: 'CooperationService not available (may be non-station node)',
                });
            }

            const csResult = service.computeNodeCS(req.params.nodeId);
            return res.json({ success: true, ...csResult });
        } catch (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    // ════════════════════════════════════════════════════════════════════
    // GET /battery/:batteryId
    // ════════════════════════════════════════════════════════════════════
    /**
     * Lấy thông tin battery từ batteryStateStore (O(1)).
     */
    router.get('/:batteryId', (req, res) => {
        try {
            const s = store();
            if (!s) return res.status(503).json({ success: false, error: 'BatteryStateStore not available' });

            const battery = s.getBattery(req.params.batteryId);
            if (!battery) return res.status(404).json({ success: false, error: 'Battery not found' });

            return res.json({ success: true, battery });
        } catch (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    // ════════════════════════════════════════════════════════════════════
    // POST /battery/:batteryId/deposit
    // ════════════════════════════════════════════════════════════════════
    /**
     * Vehicle gửi battery vào station.
     * Body: { ownerNodeId, slotId? }
     */
    router.post('/:batteryId/deposit', async (req, res) => {
        try {
            if (!node.receiveBattery) {
                return res.status(403).json({ success: false, error: 'Only StationNode can receive batteries' });
            }
            const { ownerNodeId, slotId } = req.body;
            if (!ownerNodeId) return res.status(400).json({ success: false, error: 'ownerNodeId is required' });

            const result = await node.receiveBattery(req.params.batteryId, ownerNodeId, slotId || null);
            return res.status(result.success ? 200 : 400).json(result);
        } catch (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    // ════════════════════════════════════════════════════════════════════
    // POST /battery/:batteryId/measure
    // ════════════════════════════════════════════════════════════════════
    /**
     * Station oracle đo lường battery và ký BATTERY_MEASURE TX.
     * Body: { cycleCount, healthScore }
     */
    router.post('/:batteryId/measure', async (req, res) => {
        try {
            if (!node.measureBattery) {
                return res.status(403).json({ success: false, error: 'Only StationNode can measure batteries' });
            }
            const { cycleCount, healthScore } = req.body;
            if (cycleCount === undefined || healthScore === undefined) {
                return res.status(400).json({ success: false, error: 'cycleCount and healthScore are required' });
            }

            const result = await node.measureBattery(req.params.batteryId, { cycleCount, healthScore });
            return res.status(result.success ? 200 : 400).json(result);
        } catch (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    // ════════════════════════════════════════════════════════════════════
    // POST /battery/:batteryId/rent
    // ════════════════════════════════════════════════════════════════════
    /**
     * Vehicle thuê battery từ station.
     * Body: { renterNodeId }
     */
    router.post('/:batteryId/rent', async (req, res) => {
        try {
            if (!node.rentBattery) {
                return res.status(403).json({ success: false, error: 'Only StationNode can process battery rentals' });
            }
            const { renterNodeId } = req.body;
            if (!renterNodeId) return res.status(400).json({ success: false, error: 'renterNodeId is required' });

            const result = await node.rentBattery(req.params.batteryId, renterNodeId);
            return res.status(result.success ? 200 : 400).json(result);
        } catch (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    // ════════════════════════════════════════════════════════════════════
    // POST /battery/:batteryId/return
    // ════════════════════════════════════════════════════════════════════
    /**
     * Station trả battery về cho owner sau khi sạc xong.
     * Body: { ownerNodeId }
     */
    router.post('/:batteryId/return', async (req, res) => {
        try {
            const { TX_TYPE } = require('../execution/batteryNFT');
            const { createTransaction } = require('../core/transaction');
            const { ownerNodeId } = req.body;
            if (!ownerNodeId) return res.status(400).json({ success: false, error: 'ownerNodeId is required' });

            const s = store();
            if (!s) return res.status(503).json({ success: false, error: 'BatteryStateStore not available' });

            const battery = s.getBattery(req.params.batteryId);
            if (!battery) return res.status(404).json({ success: false, error: 'Battery not found' });

            // Tạo BATTERY_RETURN TX
            const tx = createTransaction({ from: node.nodeId, to: ownerNodeId, amount: 0 });
            tx.txType     = TX_TYPE.BATTERY_RETURN;
            tx.batteryData = { batteryId: req.params.batteryId, stationNodeId: node.nodeId };
            if (node._nodePrivateKey) {
                tx.hash      = node.cryptoServiceInstance.hashTransaction(tx);
                tx.signature = node.cryptoServiceInstance.signTransaction(tx, node._nodePrivateKey);
            }

            // Release slot
            if (node.slots) {
                for (const [slotId, bId] of node.slots) {
                    if (bId === req.params.batteryId) { node.slots.set(slotId, null); break; }
                }
            }

            node.mempool.addTransaction(tx);
            return res.json({ success: true, txHash: tx.hash });
        } catch (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    return router;
};
