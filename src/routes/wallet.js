const express = require('express');
const router = express.Router();
const WalletService = require('../service/walletService');

module.exports = (blockchain, mempool, nodeId, gossipService = null) => {
  // Create a single instance to share across all requests
  const walletService = new WalletService(nodeId, gossipService, mempool);

  console.log(`🔧 Node ${nodeId}: WalletService initialized with Gossip Service: ${gossipService ? 'Yes' : 'No'}`);

  // Kết nối wallet service với gossip service nếu có
  if (gossipService) {
    gossipService.setWalletService(walletService);
    console.log(`🔗 Node ${nodeId}: WalletService connected to GossipService for cross-node transactions`);
  }

  // Tạo ví mới
  router.post('/create', async (req, res) => {
    try {
      console.log(`🔍 Node ${nodeId}: Creating wallet...`);
      console.log('Request body:', req.body);
      
      const walletName = req.body?.walletName || 'wallet_' + Date.now();
      
      const result = await walletService.createWallet(walletName);
      
      if (result.success) {
        console.log(`✅ Node ${nodeId}: Wallet created successfully`);
      } else {
        console.log(`❌ Node ${nodeId}: Failed to create wallet:`, result.error);
      }
      
      res.json(result);
    } catch (error) {
      console.error(`❌ Node ${nodeId}: Error creating wallet:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Lấy danh sách ví - PHẢI ĐẶT TRƯỚC /:address
  router.get('/list', async (req, res) => {
    try {
      const result = await walletService.getWallets();
      console.log('📦 Wallet list result:', result);
      
      // Set cache control headers
      res.set({
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0'
      });
      
      res.json(result);
    } catch (error) {
      console.error('❌ Lỗi lấy danh sách ví:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Đăng nhập vào wallet
  router.post('/login', async (req, res) => {
    try {
      console.log(`🔍 Node ${nodeId}: Logging into wallet...`);
      const { walletName } = req.body;
      
      if (!walletName) {
        return res.status(400).json({ 
          success: false, 
          error: 'walletName is required' 
        });
      }
      
      const result = await walletService.loginWallet(walletName);
      res.json(result);
    } catch (error) {
      console.error(`❌ Node ${nodeId}: Error logging into wallet:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Đăng xuất khỏi wallet
  router.post('/logout', async (req, res) => {
    try {
      console.log(`🔍 Node ${nodeId}: Logging out of wallet...`);
      walletService.logoutWallet();
      
      res.json({
        success: true,
        message: 'Logged out successfully'
      });
    } catch (error) {
      console.error(`❌ Node ${nodeId}: Error logging out:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Lấy wallet đang active
  router.get('/active', async (req, res) => {
    try {
      const activeWallet = walletService.getActiveWallet();
      
      if (!activeWallet) {
        return res.json({
          success: false,
          message: 'No active wallet'
        });
      }
      
      res.json({
        success: true,
        wallet: {
          name: activeWallet.name,
          address: activeWallet.address,
          publicKey: activeWallet.publicKey,
          balance: activeWallet.balance,
          createdAt: activeWallet.createdAt
        }
      });
    } catch (error) {
      console.error(`❌ Node ${nodeId}: Error getting active wallet:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Lấy balance của wallet theo address
  router.get('/:address/balance', async (req, res) => {
    try {
      const { address } = req.params;
      console.log(`🔍 Node ${nodeId}: Getting balance for address: ${address.substring(0, 10)}...`);
      
      const balance = await walletService.getBalance(address);
      
      res.json({
        success: true,
        address: address,
        balance: balance
      });
    } catch (error) {
      console.error(`❌ Node ${nodeId}: Error getting balance:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Tạo giao dịch mới (BƯỚC 1: Initiation and Signing) - Hỗ trợ cross-node
  router.post('/transaction', async (req, res) => {
    try {
      console.log(`🔍 Node ${nodeId}: Creating transaction...`);
      const { fromAddress, toAddress, amount } = req.body;
      
      if (!fromAddress || !toAddress || !amount) {
        return res.status(400).json({
          success: false,
          error: 'fromAddress, toAddress, and amount are required'
        });
      }
      
      console.log(`📤 Transaction: ${fromAddress.substring(0, 10)}... -> ${toAddress.substring(0, 10)}... (${amount})`);
      
      // Tạo giao dịch đã ký (hỗ trợ cross-node)
      const result = await walletService.createSignedTransaction(fromAddress, toAddress, amount);
      
      if (result.success) {
        console.log(`✅ Node ${nodeId}: Transaction created successfully`);
        
        // Thêm vào mempool
        try {
          const mempool = req.app.locals.mempool;
          if (mempool) {
            mempool.addTransaction(result.transaction);
            console.log(`📦 Transaction added to mempool`);
            
            res.json({
              success: true,
              transaction: result.transaction,
              mempool: { status: 'added' },
              message: result.message || 'Transaction created and added to mempool'
            });
          } else {
            res.json({
              success: true,
              transaction: result.transaction,
              message: result.message || 'Transaction created but mempool not available'
            });
          }
        } catch (mempoolError) {
          console.error(`❌ Node ${nodeId}: Error adding to mempool:`, mempoolError);
          res.json({
            success: true,
            transaction: result.transaction,
            message: result.message || 'Transaction created but failed to add to mempool'
          });
        }
      } else {
        console.log(`❌ Node ${nodeId}: Failed to create transaction:`, result.error);
        res.status(400).json(result);
      }
    } catch (error) {
      console.error(`❌ Node ${nodeId}: Error creating transaction:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Gửi giao dịch cross-node (convenience endpoint)
  router.post('/send-cross-node', async (req, res) => {
    try {
      const { fromAddress, toAddress, amount } = req.body;
      
      if (!fromAddress || !toAddress || !amount) {
        return res.status(400).json({
          success: false,
          error: 'fromAddress, toAddress, and amount are required'
        });
      }

      const result = await walletService.createCrossNodeTransaction(fromAddress, toAddress, amount);
      
      if (result.success) {
        console.log(`✅ Node ${nodeId}: Cross-node transaction created successfully`);
      } else {
        console.log(`❌ Node ${nodeId}: Failed to create cross-node transaction:`, result.error);
      }
      
      res.json(result);
    } catch (error) {
      console.error(`❌ Node ${nodeId}: Error creating cross-node transaction:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  return router;
}; 