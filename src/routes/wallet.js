const express = require('express');
const router = express.Router();
const WalletService = require('../service/walletService');

// Create a single instance to share across all requests
const walletService = new WalletService();

console.log('🔧 WalletService initialized with ID:', walletService.constructor.name);

// Tạo ví mới
router.post('/create', (req, res) => {
  try {
    console.log('Request body:', req.body);
    console.log('🔍 WalletService instance (create):', walletService);
    console.log('📊 Wallets before creation:', walletService.wallets.size);
    
    const userId = req.body?.userId || 'user_' + Date.now();
    
    const result = walletService.createWallet(userId);
    console.log('📊 Wallets after creation:', walletService.wallets.size);
    
    res.json(result);
  } catch (error) {
    console.error('Lỗi tạo ví:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Lấy danh sách ví - PHẢI ĐẶT TRƯỚC /:address
router.get('/list', (req, res) => {
  try {
    const result = walletService.getWallets();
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

// Tìm ví theo userId - PHẢI ĐẶT TRƯỚC /:address
router.get('/user/:userId', (req, res) => {
  try {
    const { userId } = req.params;
    const result = walletService.findWalletByUserId(userId);
    res.json(result);
  } catch (error) {
    console.error('Lỗi tìm ví:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Test ECDSA signature
router.post('/test-signature', (req, res) => {
  try {
    const { message } = req.body;
    if (!message) {
      return res.status(400).json({ success: false, error: 'message is required' });
    }

    // Tạo wallet mới để test
    const wallet = walletService.createWallet('test_user');
    if (!wallet.success) {
      return res.status(500).json(wallet);
    }

    console.log('🔑 Private key length:', wallet.wallet.privateKey.length);
    console.log('🔑 Public key length:', wallet.wallet.publicKey.length);

    // Ký message
    const signature = walletService.cryptoService.signMessage(message, wallet.wallet.privateKey);
    console.log('✍️ Signature created:', signature ? 'YES' : 'NO');
    
    // Xác thực signature
    const isValid = walletService.cryptoService.verifyMessage(message, signature, wallet.wallet.publicKey);
    console.log('✅ Verification result:', isValid);
    
    // Lấy thông tin crypto
    const cryptoInfo = walletService.cryptoService.getCryptoInfo();

    res.json({
      success: true,
      message,
      signature,
      isValid,
      cryptoInfo,
      wallet: {
        address: wallet.wallet.address,
        publicKey: wallet.wallet.publicKey.substring(0, 50) + '...',
        privateKeyLength: wallet.wallet.privateKey.length
      }
    });
  } catch (error) {
    console.error('❌ Lỗi test signature:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Lấy thông tin ví - PHẢI ĐẶT SAU /list và /user/:userId
router.get('/:address', (req, res) => {
  try {
    const { address } = req.params;
    const result = walletService.getWallet(address);
    res.json(result);
  } catch (error) {
    console.error('Lỗi lấy ví:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Lấy balance
router.get('/:address/balance', (req, res) => {
  try {
    const { address } = req.params;
    const balance = walletService.getBalance(address);
    res.json({ success: true, balance });
  } catch (error) {
    console.error('Lỗi lấy balance:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Tạo giao dịch
router.post('/transaction', (req, res) => {
  try {
    const { fromAddress, toAddress, amount } = req.body;
    
    if (!fromAddress || !toAddress || !amount) {
      return res.status(400).json({ 
        success: false, 
        error: 'fromAddress, toAddress, and amount are required' 
      });
    }

    const result = walletService.createTransaction(fromAddress, toAddress, parseInt(amount));
    res.json(result);
  } catch (error) {
    console.error('Lỗi tạo giao dịch:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Xác thực giao dịch
router.post('/verify', (req, res) => {
  try {
    const { transaction } = req.body;
    if (!transaction) {
      return res.status(400).json({ success: false, error: 'transaction is required' });
    }

    const result = walletService.verifyTransaction(transaction);
    res.json(result);
  } catch (error) {
    console.error('Lỗi xác thực giao dịch:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router; 