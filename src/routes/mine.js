const express = require('express');
const router = express.Router();

module.exports = (blockchain, transactions) => {
  // DEPRECATED: Mining functionality has been moved to dedicated mining nodes
  // This endpoint is kept for backward compatibility but redirects to mining node info
  
  router.get('/mine', async (req, res) => {
    try {
      console.log('⚠️  DEPRECATED: Mining endpoint called on regular node');
      console.log('💡 Mining has been moved to dedicated mining nodes');
      
      // Lấy mempool từ app
      const mempool = req.app.locals.mempool;
      
      if (!mempool) {
        return res.status(500).json({ 
          success: false, 
          error: 'Mempool not available' 
        });
      }

      // Lấy transactions từ mempool (BƯỚC 5: Block Creation)
      const transactionsToMine = await mempool.getTransactionsForMining(100);
      
      if (transactionsToMine.length === 0) {
        return res.json({
          success: true,
          message: 'No transactions to mine',
          block: null,
          transactionsMined: 0,
          notice: 'Mining has been moved to dedicated mining nodes. Use mining-node.js for mining operations.'
        });
      }

      console.log(`⛏️  Mining block with ${transactionsToMine.length} transactions (DEPRECATED)`);

      // Tạo block mới với transactions từ mempool
      let block = blockchain.getNextBlock(transactionsToMine);
      
      // Thêm block vào blockchain (BƯỚC 7: Block Validation and Addition)
      blockchain.addBlock(block);
      
      // Lưu blockchain state vào file storage
      try {
        await blockchain.saveToStorage();
        console.log('💾 Blockchain state saved to file storage');
      } catch (storageError) {
        console.error('⚠️  Warning: Could not save blockchain state:', storageError.message);
      }
      
      // Xóa transactions đã được mining khỏi mempool
      const transactionHashes = transactionsToMine.map(tx => tx.hash);
      await mempool.removeMinedTransactions(transactionHashes);
      
      // Clear old transactions array (backward compatibility)
      transactions.length = 0;
      
      console.log(`✅ Block ${block.index} mined successfully (DEPRECATED)`);
      console.log(`   • Transactions: ${transactionsToMine.length}`);
      console.log(`   • Block hash: ${block.hash.substring(0, 10)}...`);
      console.log(`   • Previous hash: ${block.previousHash.substring(0, 10)}...`);

      res.json({
        success: true,
        block,
        transactionsMined: transactionsToMine.length,
        mempoolStatus: await mempool.getMempoolInfo(),
        notice: 'Mining has been moved to dedicated mining nodes. Use mining-node.js for mining operations.',
        miningNodeInfo: {
          description: 'Dedicated mining nodes for VANET blockchain',
          usage: 'node mining-node.js [nodeId] [port]',
          cli: 'node src/cli/mining-cli.js [nodeId] [port]',
          npmScripts: [
            'npm run mining:1 (mining-node-1 on port 3000)',
            'npm run mining:2 (mining-node-2 on port 3001)',
            'npm run mining:3 (mining-node-3 on port 3002)'
          ]
        }
      });

    } catch (error) {
      console.error('❌ Mining error:', error);
      res.status(500).json({ 
        success: false, 
        error: error.message 
      });
    }
  });

  // Thêm endpoint thông tin về mining nodes
  router.get('/mining-info', (req, res) => {
    res.json({
      success: true,
      message: 'Mining functionality has been moved to dedicated mining nodes',
      miningNodes: {
        description: 'Dedicated mining nodes for VANET blockchain',
        purpose: 'Specialized nodes for mining operations (not vehicles)',
        usage: 'node mining-node.js [nodeId] [port]',
        cli: 'node src/cli/mining-cli.js [nodeId] [port]',
        npmScripts: [
          'npm run mining:1 (mining-node-1 on port 3000)',
          'npm run mining:2 (mining-node-2 on port 3001)', 
          'npm run mining:3 (mining-node-3 on port 3002)'
        ],
        features: [
          'Proof of Work (PoW) consensus',
          'Configurable mining difficulty',
          'Mining rewards',
          'Dedicated mining CLI',
          'RESTful API for mining operations'
        ]
      }
    });
  });

  return router;
};
