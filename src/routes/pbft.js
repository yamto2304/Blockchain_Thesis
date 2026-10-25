'use strict';

const express = require('express');
const { logInfo, logError } = require('../utils/logger');

/**
 * PBFT Routes – nhận và forward PBFT protocol messages
 *
 * POST /pbft/propose     ← PRE-PREPARE từ Primary
 * POST /pbft/prepare     ← PREPARE từ backup node
 * POST /pbft/commit      ← COMMIT message
 * POST /pbft/view-change ← Trigger / nhận view change
 * GET  /pbft/new-view    ← NEW-VIEW của view hiện tại (v3.1, O-18)
 * GET  /pbft/status      ← Trạng thái hiện tại của PBFT
 *
 * @param {import('../consensus/pbftService')} pbftService
 * @param {import('../node/pbftNode')} node - PBFTNode instance (optional)
 */
module.exports = function pbftRoutes(pbftService, node = null) {
    const router = express.Router();

    // ──────────────────────────────────────────────────────────────────
    // GET /pbft/status
    // ──────────────────────────────────────────────────────────────────
    router.get('/status', (req, res) => {
        try {
            if (!pbftService || typeof pbftService.getStatus !== 'function') {
                return res.status(500).json({
                    success: false,
                    error: 'PBFT service not available',
                    nodeId: node?.nodeId || 'unknown'
                });
            }
            const status = pbftService.getStatus();
            res.json({ success: true, status, nodeId: node?.nodeId });
        } catch (error) {
            logError('[PBFT Route] Error getting status:', error.message);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ──────────────────────────────────────────────────────────────────
    // GET /pbft/publicKey
    // Trả về nodeId + publicKey của node này — dùng cho key exchange khi sync
    // Fix lỗ hổng #13A: peers tự fetch key của nhau trước khi validate chain
    // ──────────────────────────────────────────────────────────────────
    router.get('/publicKey', (req, res) => {
        try {
            if (!node || !node._nodePublicKey) {
                return res.status(500).json({
                    success: false,
                    error: 'Node public key not available'
                });
            }
            res.json({
                success: true,
                nodeId: node.nodeId,
                publicKey: node._nodePublicKey
            });
        } catch (error) {
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ──────────────────────────────────────────────────────────────────
    // POST /pbft/propose
    // Body: PRE-PREPARE message object (từ Primary node)
    // ──────────────────────────────────────────────────────────────────
    router.post('/propose', async (req, res) => {
        try {
            const message = req.body;
            if (!message || message.type !== 'PRE-PREPARE') {
                return res.status(400).json({ success: false, error: 'Expected PRE-PREPARE message' });
            }

            // Lấy public key của sender (Primary) từ peer registry
            const senderPubKey = node ? node.peerPublicKeys.get(message.senderId) : null;
            // Lấy private key của node này để ký PREPARE response
            const myPrivKey = node ? node._nodePrivateKey : null;

            // 2026-10-17 fix: onPrePrepare là async — thiếu await khiến result là Promise (result.accepted = undefined)
            const result = await pbftService.onPrePrepare(message, senderPubKey, myPrivKey);
            logInfo(`[PBFT Route] /propose: accepted=${result.accepted}, reason=${result.reason || 'ok'}`);

            res.json({ success: result.accepted, result });
        } catch (error) {
            logError('[PBFT Route] /propose error:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ──────────────────────────────────────────────────────────────────
    // POST /pbft/prepare
    // Body: PREPARE message object
    // ──────────────────────────────────────────────────────────────────
    router.post('/prepare', (req, res) => {
        try {
            const message = req.body;
            if (!message || message.type !== 'PREPARE') {
                return res.status(400).json({ success: false, error: 'Expected PREPARE message' });
            }

            const senderPubKey = node ? node.peerPublicKeys.get(message.senderId) : null;
            const myPrivKey = node ? node._nodePrivateKey : null;

            const result = pbftService.onPrepare(message, senderPubKey, myPrivKey);
            logInfo(`[PBFT Route] /prepare: accepted=${result.accepted}, prepared=${result.prepared}`);

            res.json({ success: result.accepted, result });
        } catch (error) {
            logError('[PBFT Route] /prepare error:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ──────────────────────────────────────────────────────────────────
    // POST /pbft/commit
    // Body: COMMIT message object
    // ──────────────────────────────────────────────────────────────────
    router.post('/commit', (req, res) => {
        try {
            const message = req.body;
            if (!message || message.type !== 'COMMIT') {
                return res.status(400).json({ success: false, error: 'Expected COMMIT message' });
            }

            const senderPubKey = node ? node.peerPublicKeys.get(message.senderId) : null;
            const result = pbftService.onCommit(message, senderPubKey);

            logInfo(`[PBFT Route] /commit: accepted=${result.accepted}, committed=${result.committed}`);
            res.json({ success: result.accepted, result });
        } catch (error) {
            logError('[PBFT Route] /commit error:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ──────────────────────────────────────────────────────────────────
    // POST /pbft/view-change
    // Body: VIEW-CHANGE message object (hoặc empty body để trigger locally)
    // ──────────────────────────────────────────────────────────────────
    router.post('/view-change', (req, res) => {
        try {
            const message = req.body;

            // Nếu body có message, xử lý incoming VIEW-CHANGE
            if (message && message.type === 'VIEW-CHANGE') {
                const senderPubKey = node ? node.peerPublicKeys.get(message.senderId) : null;
                const result = pbftService.onViewChange(message, senderPubKey);
                return res.json({ success: true, result });
            }

            // Nếu không có body: trigger view change từ local node
            const myPrivKey = node ? node._nodePrivateKey : null;
            const vcMessage = pbftService.startViewChange(myPrivKey);
            logInfo(`[PBFT Route] /view-change: triggered locally`);
            res.json({ success: true, viewChangeMessage: vcMessage });
        } catch (error) {
            logError('[PBFT Route] /view-change error:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ──────────────────────────────────────────────────────────────────
    // GET /pbft/new-view  (v3.1, O-18)
    // NEW-VIEW của view hiện tại (null ở view 0) — node bắt kịp view lấy về rồi tự kiểm tra (onNewView)
    // ──────────────────────────────────────────────────────────────────
    router.get('/new-view', (req, res) => {
        try {
            res.json({ success: true, view: pbftService.view, newView: pbftService.getNewViewMessage() });
        } catch (error) {
            logError('[PBFT Route] /new-view error:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ──────────────────────────────────────────────────────────────────
    // POST /pbft/auto-propose/start  (T5)
    // Body: { intervalMs?: number, txThreshold?: number }
    // ──────────────────────────────────────────────────────────────────
    router.post('/auto-propose/start', (req, res) => {
        if (!node || typeof node.startAutoProposal !== 'function') {
            return res.status(501).json({ success: false, error: 'Auto-proposal not supported (node is not a PBFTNode)' });
        }
        const intervalMs = parseInt(req.body?.intervalMs) || 3000;
        const txThreshold = parseInt(req.body?.txThreshold) || 1;
        node.startAutoProposal(intervalMs, txThreshold);
        res.json({ success: true, message: `Auto-proposal started`, intervalMs, txThreshold });
    });

    // ──────────────────────────────────────────────────────────────────
    // POST /pbft/auto-propose/stop  (T5)
    // ──────────────────────────────────────────────────────────────────
    router.post('/auto-propose/stop', (req, res) => {
        if (!node || typeof node.stopAutoProposal !== 'function') {
            return res.status(501).json({ success: false, error: 'Auto-proposal not supported' });
        }
        node.stopAutoProposal();
        res.json({ success: true, message: 'Auto-proposal stopped' });
    });

    // ──────────────────────────────────────────────────────────────────
    // GET /pbft/cs-certificate  (v2.3: CS handoff khi vehicle di chuyển giữa zones)
    // Xuất signed CS certificate của node này để chia sẻ với zone mới.
    // ──────────────────────────────────────────────────────────────────
    router.get('/cs-certificate', (req, res) => {
        try {
            if (!node?.cooperationService) {
                return res.status(503).json({
                    success: false,
                    error: 'CooperationService not available (non-station node or not initialized)',
                });
            }
            const cert = node.cooperationService.exportCSCertificate(
                node.nodeId,
                node._nodePrivateKey
            );
            return res.json({ success: true, certificate: cert });
        } catch (err) {
            logError('[PBFT Route] /cs-certificate error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
    });

    // ──────────────────────────────────────────────────────────────────
    // GET /pbft/consensus-mode  (v2.3: debug endpoint cho weighted quorum state)
    // ──────────────────────────────────────────────────────────────────
    router.get('/consensus-mode', (req, res) => {
        try {
            const mode = pbftService.getConsensusMode ? pbftService.getConsensusMode() : 'equal_weight_pbft';
            res.json({
                success: true,
                mode,
                nodeId: pbftService.nodeId,
                weightedQuorum: mode === 'weighted_poc_bft' ? (2/3) : null,
            });
        } catch (err) {
            res.status(500).json({ success: false, error: err.message });
        }
    });

    return router;
};
