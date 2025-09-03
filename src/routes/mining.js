const express = require('express');
const router = express.Router();

module.exports = (miningNode) => {
  console.log(`🔧 Mining routes initialized for node ${miningNode.nodeId}`);

  // Lấy trạng thái mining node
  router.get('/status', (req, res) => {
    try {
      const status = miningNode.getStatus();
      res.json({
        success: true,
        data: status
      });
    } catch (error) {
      console.error(`❌ Error getting mining status:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Bắt đầu mining
  router.post('/start', (req, res) => {
    try {
      const { minerAddress } = req.body;
      
      if (minerAddress) {
        miningNode.setMinerAddress(minerAddress);
      }
      
      if (!miningNode.minerAddress) {
        return res.status(400).json({
          success: false,
          error: 'Miner address is required. Please set minerAddress in request body.'
        });
      }
      
      miningNode.startMining();
      
      res.json({
        success: true,
        message: 'Mining started successfully',
        data: {
          isMining: miningNode.isMining,
          minerAddress: miningNode.minerAddress,
          difficulty: miningNode.difficulty
        }
      });
    } catch (error) {
      console.error(`❌ Error starting mining:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Dừng mining
  router.post('/stop', (req, res) => {
    try {
      miningNode.stopMining();
      
      res.json({
        success: true,
        message: 'Mining stopped successfully',
        data: {
          isMining: miningNode.isMining
        }
      });
    } catch (error) {
      console.error(`❌ Error stopping mining:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Thiết lập địa chỉ miner
  router.post('/set-miner', (req, res) => {
    try {
      const { address } = req.body;
      
      if (!address) {
        return res.status(400).json({
          success: false,
          error: 'Address is required'
        });
      }
      
      miningNode.setMinerAddress(address);
      
      res.json({
        success: true,
        message: 'Miner address set successfully',
        data: {
          minerAddress: miningNode.minerAddress
        }
      });
    } catch (error) {
      console.error(`❌ Error setting miner address:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Thiết lập độ khó mining
  router.post('/set-difficulty', (req, res) => {
    try {
      const { difficulty } = req.body;
      
      if (difficulty === undefined || difficulty < 1 || difficulty > 10) {
        return res.status(400).json({
          success: false,
          error: 'Difficulty must be between 1 and 10'
        });
      }
      
      miningNode.setDifficulty(difficulty);
      
      res.json({
        success: true,
        message: 'Mining difficulty updated successfully',
        data: {
          difficulty: miningNode.difficulty
        }
      });
    } catch (error) {
      console.error(`❌ Error setting difficulty:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Thiết lập phần thưởng mining
  router.post('/set-reward', (req, res) => {
    try {
      const { reward } = req.body;
      
      if (reward === undefined || reward < 0) {
        return res.status(400).json({
          success: false,
          error: 'Reward must be a positive number'
        });
      }
      
      miningNode.setMiningReward(reward);
      
      res.json({
        success: true,
        message: 'Mining reward updated successfully',
        data: {
          miningReward: miningNode.miningReward
        }
      });
    } catch (error) {
      console.error(`❌ Error setting reward:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Lấy blockchain
  router.get('/blockchain', (req, res) => {
    try {
      const blockchain = miningNode.getBlockchain();
      
      res.json({
        success: true,
        data: {
          blocks: blockchain,
          length: blockchain.length
        }
      });
    } catch (error) {
      console.error(`❌ Error getting blockchain:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Lấy mempool
  router.get('/mempool', (req, res) => {
    try {
      const mempool = miningNode.getMempool();
      
      res.json({
        success: true,
        data: {
          transactions: mempool,
          count: mempool.length
        }
      });
    } catch (error) {
      console.error(`❌ Error getting mempool:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Thêm transaction vào mempool
  router.post('/transactions', (req, res) => {
    try {
      const { from, to, amount } = req.body;
      
      if (!from || !to || !amount) {
        return res.status(400).json({
          success: false,
          error: 'from, to, and amount are required'
        });
      }
      
      const { Transaction } = require('../core/transaction');
      const transaction = new Transaction(from, to, amount);
      
      miningNode.addTransaction(transaction);
      
      res.json({
        success: true,
        message: 'Transaction added to mempool',
        data: {
          transaction: transaction,
          mempoolSize: miningNode.mempool.transactions.length
        }
      });
    } catch (error) {
      console.error(`❌ Error adding transaction:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Lấy block cụ thể
  router.get('/block/:index', (req, res) => {
    try {
      const index = parseInt(req.params.index);
      const blockchain = miningNode.getBlockchain();
      
      if (index < 0 || index >= blockchain.length) {
        return res.status(404).json({
          success: false,
          error: 'Block not found'
        });
      }
      
      res.json({
        success: true,
        data: {
          block: blockchain[index],
          index: index
        }
      });
    } catch (error) {
      console.error(`❌ Error getting block:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Lấy block mới nhất
  router.get('/latest-block', (req, res) => {
    try {
      const blockchain = miningNode.getBlockchain();
      
      if (blockchain.length === 0) {
        return res.status(404).json({
          success: false,
          error: 'No blocks found'
        });
      }
      
      const latestBlock = blockchain[blockchain.length - 1];
      
      res.json({
        success: true,
        data: {
          block: latestBlock,
          index: blockchain.length - 1
        }
      });
    } catch (error) {
      console.error(`❌ Error getting latest block:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Thống kê mining
  router.get('/stats', (req, res) => {
    try {
      const blockchain = miningNode.getBlockchain();
      const mempool = miningNode.getMempool();
      
      // Tính toán thống kê
      const totalTransactions = blockchain.reduce((sum, block) => sum + block.transactions.length, 0);
      const totalMiningRewards = blockchain.reduce((sum, block) => {
        return sum + block.transactions.filter(tx => tx.from === 'system').length * miningNode.miningReward;
      }, 0);
      
      res.json({
        success: true,
        data: {
          blockchainHeight: blockchain.length,
          totalTransactions: totalTransactions,
          pendingTransactions: mempool.length,
          totalMiningRewards: totalMiningRewards,
          isMining: miningNode.isMining,
          difficulty: miningNode.difficulty,
          miningReward: miningNode.miningReward,
          minerAddress: miningNode.minerAddress
        }
      });
    } catch (error) {
      console.error(`❌ Error getting mining stats:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  return router;
};
