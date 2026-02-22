const express = require('express');
const { logError, logInfo } = require('../utils/logger');

/**
 * Health & utility routes: GET /health, GET /database/info, POST /transaction/broadcast
 * @param {import('../node/blockchainNode')} blockchainNode
 */
module.exports = (blockchainNode) => {
    const router = express.Router();

    /**
     * GET /health
     * Kiểm tra trạng thái node
     */
    router.get('/health', (req, res) => {
        res.json({
            success: true,
            nodeId: blockchainNode.nodeId,
            port: blockchainNode.port,
            status: 'healthy',
            timestamp: Date.now()
        });
    });

    /**
     * GET /database/info
     * Thông tin về database (wallets, blocks, mempool, nodes)
     */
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

    /**
     * POST /transaction/broadcast
     * Nhận transaction từ client, add vào mempool và broadcast qua Gossip
     */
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
