const express = require('express');
const { logError } = require('../utils/logger');

/**
 * Mempool routes: GET /mempool
 * @param {import('../core/sortedMempool')} mempool
 * @param {string} nodeId
 */
module.exports = (mempool, nodeId) => {
    const router = express.Router();

    /**
     * GET /mempool
     * Trả về danh sách transactions đang chờ trong mempool
     */
    router.get('/', (req, res) => {
        try {
            const transactions = Array.from(mempool.transactions.values());
            res.json({
                success: true,
                mempool: {
                    transactions: transactions,
                    size: transactions.length
                },
                nodeId: nodeId
            });
        } catch (error) {
            logError('❌ Error getting mempool:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    return router;
};
