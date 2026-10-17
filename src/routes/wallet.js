const express = require('express');
const router = express.Router();
const WalletService = require('../service/walletService');
const { logInfo, logError } = require('../utils/logger');

module.exports = (blockchain, mempool, nodeId, gossipService = null, sharedWalletService = null) => {
  // Create a single instance to share across all requests
  // 2026-10-17 fix: constructor là (nodeId, mempool, blockchain) — trước đây truyền
  // (nodeId, gossipService, mempool) nên walletService.mempool = gossipService và
  // walletService.blockchain = mempool (getBalance rơi vào fallback đọc file).
  // v3.1 (fix O-05): dùng chung WalletService của node khi được truyền vào. Trước đây router luôn tạo
  //   instance riêng và setWalletService() ghi đè instance node đã gắn vào gossip → node có hai
  //   WalletService (ví đăng nhập ở router, giao dịch đến qua gossip xử lý ở instance khác).
  const walletService = sharedWalletService || new WalletService(nodeId, mempool, blockchain);

  logInfo(`🔧 Node ${nodeId}: WalletService initialized with Gossip Service: ${gossipService ? 'Yes' : 'No'}`);

  // Kết nối wallet service với gossip service nếu có (instance dùng chung đã được node gắn sẵn)
  if (gossipService && !sharedWalletService) {
    gossipService.setWalletService(walletService);
    logInfo(`🔗 Node ${nodeId}: WalletService connected to GossipService for cross-node transactions`);
  }

  // Tạo ví mới
  router.post('/create', async (req, res) => {
    try {
      logInfo(`🔍 Node ${nodeId}: Creating wallet...`);
      logInfo('Request body:', req.body);

      const walletName = req.body?.walletName || 'wallet_' + Date.now();

      const result = await walletService.createWallet(walletName);

      if (result.success) {
        logInfo(`✅ Node ${nodeId}: Wallet created successfully`);
      } else {
        logInfo(`❌ Node ${nodeId}: Failed to create wallet:`, result.error);
      }

      res.json(result);
    } catch (error) {
      logError(`❌ Node ${nodeId}: Error creating wallet:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Lấy danh sách ví - PHẢI ĐẶT TRƯỚC /:address
  router.get('/list', async (req, res) => {
    try {
      const result = await walletService.getWallets();
      logInfo('📦 Wallet list result:', result);

      // Set cache control headers
      res.set({
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0'
      });

      res.json(result);
    } catch (error) {
      logError('❌ Lỗi lấy danh sách ví:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Đăng nhập vào wallet
  router.post('/login', async (req, res) => {
    try {
      logInfo(`🔍 Node ${nodeId}: Logging into wallet...`);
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
      logError(`❌ Node ${nodeId}: Error logging into wallet:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Đăng xuất khỏi wallet
  router.post('/logout', async (req, res) => {
    try {
      logInfo(`🔍 Node ${nodeId}: Logging out of wallet...`);
      walletService.logoutWallet();

      res.json({
        success: true,
        message: 'Logged out successfully'
      });
    } catch (error) {
      logError(`❌ Node ${nodeId}: Error logging out:`, error);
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
      logError(`❌ Node ${nodeId}: Error getting active wallet:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Lấy balance của wallet theo address
  router.get('/:address/balance', async (req, res) => {
    try {
      const { address } = req.params;
      logInfo(`🔍 Node ${nodeId}: Getting balance for address: ${address.substring(0, 10)}...`);

      const balance = await walletService.getBalance(address);

      res.json({
        success: true,
        address: address,
        balance: balance
      });
    } catch (error) {
      logError(`❌ Node ${nodeId}: Error getting balance:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Tạo giao dịch mới (BƯỚC 1: Initiation and Signing) - Hỗ trợ cross-node
  router.post('/transaction', async (req, res) => {
    try {
      logInfo(`🔍 Node ${nodeId}: Creating transaction...`);
      const { fromAddress, toAddress, amount } = req.body;

      if (!fromAddress || !toAddress || !amount) {
        return res.status(400).json({
          success: false,
          error: 'fromAddress, toAddress, and amount are required'
        });
      }

      logInfo(`📤 Transaction: ${fromAddress.substring(0, 10)}... -> ${toAddress.substring(0, 10)}... (${amount})`);

      // Tạo giao dịch đã ký (hỗ trợ cross-node)
      const result = await walletService.createSignedTransaction(fromAddress, toAddress, amount);

      if (result.success) {
        logInfo(`✅ Node ${nodeId}: Transaction created successfully`);

        // Thêm vào mempool
        // 2026-10-17 fix: trước đây đọc req.app.locals.mempool — không được gán ở đâu, nên giao
        // dịch có ký không bao giờ vào mempool. Dùng mempool của router và broadcast qua gossip.
        try {
          if (mempool) {
            const addResult = await mempool.addTransaction(result.transaction);
            if (addResult && addResult.success === false) {
              return res.status(400).json({ success: false, error: addResult.error });
            }
            if (gossipService) {
              await gossipService.broadcastNewTransaction(result.transaction);
            }
            logInfo(`📦 Transaction added to mempool${gossipService ? ' and broadcast' : ''}`);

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
          logError(`❌ Node ${nodeId}: Error adding to mempool:`, mempoolError);
          res.json({
            success: true,
            transaction: result.transaction,
            message: result.message || 'Transaction created but failed to add to mempool'
          });
        }
      } else {
        logInfo(`❌ Node ${nodeId}: Failed to create transaction:`, result.error);
        res.status(400).json(result);
      }
    } catch (error) {
      logError(`❌ Node ${nodeId}: Error creating transaction:`, error);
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
        logInfo(`✅ Node ${nodeId}: Cross-node transaction created successfully`);
      } else {
        logInfo(`❌ Node ${nodeId}: Failed to create cross-node transaction:`, result.error);
      }

      res.json(result);
    } catch (error) {
      logError(`❌ Node ${nodeId}: Error creating cross-node transaction:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // ── STEALTH ADDRESS ROUTES ───────────────────────────────────────────────

  // Tạo Stealth Wallet (2 key pairs: scan + spend)
  router.post('/create-stealth-wallet', async (req, res) => {
    try {
      const { walletName } = req.body;
      if (!walletName) {
        return res.status(400).json({ success: false, error: 'walletName is required' });
      }
      const result = await walletService.createStealthWallet(walletName);
      res.json(result);
    } catch (error) {
      logError(`❌ Node ${nodeId}: Error creating stealth wallet:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Lấy Stealth Address công khai (để publish cho người gửi)
  router.get('/stealth-address/:walletName', async (req, res) => {
    try {
      const { walletName } = req.params;
      const stealthAddr = await walletService.getStealthAddress(walletName);
      if (!stealthAddr) {
        return res.status(404).json({ success: false, error: `Stealth wallet '${walletName}' not found` });
      }
      res.json({ success: true, walletName, stealthAddress: stealthAddr });
    } catch (error) {
      logError(`❌ Node ${nodeId}: Error getting stealth address:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Scan blockchain tìm stealth TX thuộc về wallet
  router.post('/scan-stealth', async (req, res) => {
    try {
      const { walletName } = req.body;
      if (!walletName) {
        return res.status(400).json({ success: false, error: 'walletName is required' });
      }
      // Inject blockchain vào walletService nếu chưa có
      if (!walletService.blockchain && blockchain) walletService.blockchain = blockchain;
      const result = await walletService.scanForStealthTX(walletName);
      res.json(result);
    } catch (error) {
      logError(`❌ Node ${nodeId}: Error scanning stealth TX:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  /**
   * POST /wallet/send-anonymous
   * Gửi Anonymous Transaction dùng Stealth Address.
   *
   * Body: {
   *   fromAddress:    string – địa chỉ gửi (regular)
   *   scanPubKey:     string – receiver's scan public key (hex)
   *   spendPubKey:    string – receiver's spend public key (hex)
   *   amount:         number
   * }
   */
  router.post('/send-anonymous', async (req, res) => {
    try {
      const { fromAddress, scanPubKey, spendPubKey, amount } = req.body;

      if (!fromAddress || !scanPubKey || !spendPubKey || !amount) {
        return res.status(400).json({
          success: false,
          error: 'fromAddress, scanPubKey, spendPubKey và amount là bắt buộc'
        });
      }

      // Kiểm tra balance
      const StealthService = require('../service/stealthService');
      const balance = await walletService.getBalance(fromAddress);
      if (balance < amount) {
        return res.status(400).json({ success: false, error: 'Insufficient balance' });
      }

      // Tạo stealth TX
      const stealthTx = StealthService.buildStealthTransaction(fromAddress, scanPubKey, spendPubKey, amount);

      // Lấy private key để ký (tìm wallet theo fromAddress)
      const fromWallet = await walletService.getWallet(fromAddress);
      if (!fromWallet.success) {
        return res.status(400).json({ success: false, error: 'Sender wallet not found on this node' });
      }

      // Ký TX
      const crypto = require('../service/cryptoService');
      const cs = new crypto();
      stealthTx.signature = cs.signTransaction(stealthTx, fromWallet.wallet.privateKey);
      stealthTx.hash = cs.hashTransaction(stealthTx);

      // Lưu vào mempool
      if (mempool && typeof mempool.addTransaction === 'function') {
        await mempool.addTransaction(stealthTx);
      }
      // 2026-10-17 fix: broadcast để các node khác (kể cả Primary) nhận được giao dịch ẩn danh
      if (gossipService) {
        await gossipService.broadcastNewTransaction(stealthTx);
      }

      logInfo(`✅ [AnonymousTX] Sent stealth TX from ${fromAddress.substring(0, 10)}... amount=${amount}`);

      res.json({
        success: true,
        message: 'Anonymous transaction created and added to mempool',
        transaction: {
          hash: stealthTx.hash,
          from: stealthTx.from,
          to: stealthTx.to,      // OTA (người ngoài không biết ai nhận)
          amount: stealthTx.amount,
          isAnonymous: true,
          timestamp: stealthTx.timestamp
        }
      });
    } catch (error) {
      logError(`❌ Node ${nodeId}: Error sending anonymous TX:`, error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  return router;
};

