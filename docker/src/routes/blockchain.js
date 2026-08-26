const express = require('express');
const { getMerkleProof, verifyMerkleProof } = require('../core');
const { logError } = require('../utils/logger');

/**
 * Blockchain routes
 * @param {import('../core/blockchain')} blockchain
 * @param {string} nodeId
 */
module.exports = (blockchain, nodeId) => {
  const router = express.Router();

  // ─────────────────────────────────────────────────
  // EXISTING: Full blockchain data
  // ─────────────────────────────────────────────────

  /**
   * GET /blockchain
   * Trả về toàn bộ blockchain (blocks + metadata)
   */
  router.get('/', (req, res) => {
    try {
      res.json({ success: true, blockchain, nodeId });
    } catch (error) {
      logError('❌ GET /blockchain:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  /**
   * GET /blockchain/info
   * Trả về thông tin tổng quan (không gửi full blocks)
   */
  router.get('/info', (req, res) => {
    try {
      res.json({ success: true, blockchain: blockchain.getInfo(), nodeId });
    } catch (error) {
      logError('❌ GET /blockchain/info:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // ─────────────────────────────────────────────────
  // NEW: Light Client – Balance & TX History
  // ─────────────────────────────────────────────────

  /**
   * GET /blockchain/balance/:address
   * Tính balance của địa chỉ từ confirmed blockchain transactions
   * Light client dùng endpoint này thay vì download full chain
   */
  router.get('/balance/:address', (req, res) => {
    try {
      const { address } = req.params;
      if (!address) return res.status(400).json({ success: false, error: 'address is required' });

      const balance = blockchain.calculateBalance(address);
      const latestBlock = blockchain.blocks[blockchain.blocks.length - 1];

      res.json({
        success: true,
        address,
        balance,
        confirmedAt: {
          blockIndex: latestBlock?.index ?? 0,
          blockHash: latestBlock?.hash ?? null,
          timestamp: Date.now()
        }
      });
    } catch (error) {
      logError('❌ GET /blockchain/balance/:address:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  /**
   * GET /blockchain/transactions/:address
   * Lịch sử giao dịch đã xác nhận của một địa chỉ
   */
  router.get('/transactions/:address', (req, res) => {
    try {
      const { address } = req.params;
      if (!address) return res.status(400).json({ success: false, error: 'address is required' });

      const txs = blockchain.getConfirmedTransactions(address);
      res.json({
        success: true,
        address,
        transactions: txs,
        count: txs.length
      });
    } catch (error) {
      logError('❌ GET /blockchain/transactions/:address:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // ─────────────────────────────────────────────────
  // NEW: Merkle Proof endpoints
  // ─────────────────────────────────────────────────

  /**
   * GET /blockchain/block/:index/merkle-proof/:txIndex
   * Lấy Merkle proof cho transaction txIndex trong block index
   * Light client dùng để verify 1 TX mà không cần download toàn bộ block
   */
  router.get('/block/:index/merkle-proof/:txIndex', (req, res) => {
    try {
      const blockIndex = parseInt(req.params.index);
      const txIndex = parseInt(req.params.txIndex);

      if (isNaN(blockIndex) || isNaN(txIndex)) {
        return res.status(400).json({ success: false, error: 'index and txIndex must be integers' });
      }

      const block = blockchain.blocks[blockIndex];
      if (!block) {
        return res.status(404).json({ success: false, error: `Block ${blockIndex} not found` });
      }

      if (!Array.isArray(block.transactions) || block.transactions.length === 0) {
        return res.status(404).json({ success: false, error: 'Block has no transactions' });
      }

      if (txIndex < 0 || txIndex >= block.transactions.length) {
        return res.status(400).json({
          success: false,
          error: `txIndex out of range. Block has ${block.transactions.length} transaction(s)`
        });
      }

      const proof = getMerkleProof(block.transactions, txIndex);
      res.json({
        success: true,
        blockIndex,
        txIndex,
        transaction: block.transactions[txIndex],
        merkleRoot: block.merkleRoot,
        proof,
        blockHash: block.hash
      });
    } catch (error) {
      logError('❌ GET /blockchain/block/:index/merkle-proof/:txIndex:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  /**
   * POST /blockchain/verify-transaction
   * Xác thực một transaction có tồn tại trong block bằng Merkle proof
   * Body: { transaction, proof, merkleRoot }
   */
  router.post('/verify-transaction', (req, res) => {
    try {
      const { transaction, proof, merkleRoot } = req.body;

      if (!transaction || !proof || !merkleRoot) {
        return res.status(400).json({
          success: false,
          error: 'transaction, proof, and merkleRoot are required'
        });
      }

      const isValid = verifyMerkleProof(transaction, proof, merkleRoot);
      res.json({ success: true, isValid });
    } catch (error) {
      logError('❌ POST /blockchain/verify-transaction:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  /**
   * GET /blockchain/block/:index/validate
   * Xác thực tính hợp lệ của block theo PoW difficulty
   */
  router.get('/block/:index/validate', (req, res) => {
    try {
      const blockIndex = parseInt(req.params.index);
      if (isNaN(blockIndex)) {
        return res.status(400).json({ success: false, error: 'index must be an integer' });
      }

      const block = blockchain.blocks[blockIndex];
      if (!block) {
        return res.status(404).json({ success: false, error: `Block ${blockIndex} not found` });
      }

      const isValid = blockchain.validateSingleBlock(block);
      res.json({ success: true, blockIndex, isValid, block });
    } catch (error) {
      logError('❌ GET /blockchain/block/:index/validate:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // ─────────────────────────────────────────────────
  // NEW: Manual Sync endpoint
  // ─────────────────────────────────────────────────

  /**
   * POST /blockchain/sync
   * Đồng bộ blockchain với peer data được gửi vào
   * Body: { peerBlocks, peerMempool? }
   */
  router.post('/sync', async (req, res) => {
    try {
      const { peerBlocks, peerMempool } = req.body;

      if (!Array.isArray(peerBlocks)) {
        return res.status(400).json({ success: false, error: 'peerBlocks array is required' });
      }

      const synced = await blockchain.syncWithPeerData(peerBlocks, peerMempool || []);
      res.json({
        success: true,
        synced,
        currentLength: blockchain.blocks.length,
        message: synced ? 'Blockchain updated from peer data' : 'Local blockchain kept (longer or equal)'
      });
    } catch (error) {
      logError('❌ POST /blockchain/sync:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  return router;
};
