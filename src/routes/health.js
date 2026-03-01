'use strict';
const express = require('express');
const { logError, logInfo } = require('../utils/logger');
const { METRICS } = require('../config/global');

/**
 * Health & utility routes
 * GET  /health              — liveness check
 * GET  /metrics             — TPS, latency, mempool size (dùng cho benchmark)
 * GET  /database/info       — storage stats
 * POST /transaction/broadcast
 *
 * @param {import('../node/blockchainNode')} blockchainNode
 */
module.exports = (blockchainNode) => {
    const router = express.Router();

    // ─────────────────────────────────────────────────────────────────────
    // GET /health
    // ─────────────────────────────────────────────────────────────────────
    router.get('/health', (req, res) => {
        res.json({
            success: true,
            nodeId: blockchainNode.nodeId,
            port: blockchainNode.port,
            status: 'healthy',
            timestamp: Date.now()
        });
    });

    // ─────────────────────────────────────────────────────────────────────
    // GET /metrics
    // Tổng hợp số liệu cho benchmark script và monitoring realtime.
    //
    // Response format:
    // {
    //   nodeId, timestamp,
    //   blockchain: { totalBlocks, lastBlockIndex, lastBlockTimestamp },
    //   mempool:    { pendingTxCount },
    //   tps:        { windowMs, confirmedTxCount, estimatedTps },
    //   latency:    { avgMs, samples }          ← avg(committedAt - submittedAt)
    // }
    //
    // Cách đo latency:
    //   - TX.submittedAt set khi createTransaction() (mempool entry time)
    //   - TX.committedAt set khi block được commit (_handlePBFTCommit)
    //   - Latency = committedAt - submittedAt (ms)
    // ─────────────────────────────────────────────────────────────────────
    router.get('/metrics', (req, res) => {
        try {
            const blocks = blockchainNode.blockchain.blocks;
            const now = Date.now();
            const windowMs = METRICS?.TPS_WINDOW_MS ?? 10000;

            // TPS: đếm TX trong blocks commit trong rolling window
            const recentBlocks = blocks.filter(b =>
                b.timestamp && (now - b.timestamp) <= windowMs
            );
            const confirmedTxCount = recentBlocks.reduce(
                (sum, b) => sum + (Array.isArray(b.transactions) ? b.transactions.length : 0),
                0
            );
            const estimatedTps = +(confirmedTxCount / (windowMs / 1000)).toFixed(4);

            // Latency từ TX timestamps (10 blocks cuối)
            const last10Blocks = blocks.slice(-10);
            const latencySamples = [];
            for (const b of last10Blocks) {
                if (!Array.isArray(b.transactions)) continue;
                for (const tx of b.transactions) {
                    if (tx.committedAt != null && tx.submittedAt != null) {
                        latencySamples.push(tx.committedAt - tx.submittedAt);
                    }
                }
            }
            const avgLatencyMs = latencySamples.length > 0
                ? +(latencySamples.reduce((s, v) => s + v, 0) / latencySamples.length).toFixed(2)
                : null;

            // Mempool pending count
            let pendingTxCount = 0;
            try {
                const mpInfo = blockchainNode.mempool.getMempoolInfo
                    ? blockchainNode.mempool.getMempoolInfo()
                    : {};
                if (!(mpInfo instanceof Promise)) {
                    pendingTxCount = Object.keys(mpInfo?.transactions ?? {}).length;
                }
            } catch (_) { /* ignore */ }

            const lastBlock = blocks.length > 0 ? blocks[blocks.length - 1] : null;

            res.json({
                success: true,
                nodeId: blockchainNode.nodeId,
                timestamp: now,
                blockchain: {
                    totalBlocks: blocks.length,
                    lastBlockIndex: lastBlock?.index ?? -1,
                    lastBlockTimestamp: lastBlock?.timestamp ?? null
                },
                mempool: { pendingTxCount },
                tps: {
                    windowMs,
                    confirmedTxCount,
                    estimatedTps
                },
                latency: {
                    avgMs: avgLatencyMs,
                    samples: latencySamples.length
                }
            });
        } catch (error) {
            logError('❌ Error computing metrics:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ─────────────────────────────────────────────────────────────────────
    // GET /database/info
    // ─────────────────────────────────────────────────────────────────────
    router.get('/database/info', async (req, res) => {
        try {
            const storage = blockchainNode.storage;
            const [wallets, blocks, mempoolTransactions, nodes] = await Promise.all([
                storage.getWallets().catch(() => []),
                storage.getBlocks().catch(() => []),
                storage.getMempoolTransactions().catch(() => []),
                storage.getNodes().catch(() => [])
            ]);

            res.json({
                success: true,
                database: {
                    wallets: wallets.length,
                    blocks: blocks.length,
                    mempoolTransactions: mempoolTransactions.length,
                    networkNodes: nodes.length,
                    path: storage.dataPath
                }
            });
        } catch (error) {
            logError('❌ Error getting database info:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ─────────────────────────────────────────────────────────────────────
    // POST /transaction/broadcast
    // ─────────────────────────────────────────────────────────────────────
    router.post('/transaction/broadcast', async (req, res) => {
        try {
            const { transaction } = req.body;

            if (!transaction) {
                return res.status(400).json({ success: false, error: 'Transaction is required' });
            }

            if (!blockchainNode.walletService.validateTransactionStructure(transaction)) {
                return res.status(400).json({ success: false, error: 'Invalid transaction structure' });
            }

            await blockchainNode.mempool.addTransaction(transaction);
            await blockchainNode.gossipService.broadcastNewTransaction(transaction);

            logInfo(`📤 ${blockchainNode.nodeId}: Transaction broadcasted: ${transaction.hash?.substring(0, 20)}...`);

            res.json({
                success: true,
                message: 'Transaction broadcasted successfully',
                transaction: {
                    hash: transaction.hash,
                    from: transaction.from,
                    to: transaction.to,
                    amount: transaction.amount
                }
            });
        } catch (error) {
            logError('❌ Error broadcasting transaction:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    return router;
};
