const CryptoService = require('./cryptoService');

/**
 * WalletService: Quản lý ví và giao dịch
 * - Tạo ví mới với key pair
 * - Quản lý balance
 * - Ký và xác thực giao dịch
 */
class WalletService {
  constructor() {
    this.cryptoService = new CryptoService();
    this.wallets = new Map(); // address -> wallet info
    this.balances = new Map(); // address -> balance
  }

  /**
   * Tạo ví mới
   * @param {string} userId
   * @returns {Object} wallet info
   */
  createWallet(userId) {
    const keyPair = this.cryptoService.generateKeyPair();
    const address = this.cryptoService.generateAddress(keyPair.publicKey);
    
    const wallet = {
      userId,
      address,
      publicKey: keyPair.publicKey,
      privateKey: keyPair.privateKey,
      createdAt: Date.now()
    };

    this.wallets.set(address, wallet);
    this.balances.set(address, 0);

    console.log(`✅ Tạo ví mới: ${address.substring(0, 10)}...`);
    console.log(`📊 Total wallets after creation: ${this.wallets.size}`);
    
    return {
      success: true,
      wallet: {
        address: wallet.address,
        publicKey: wallet.publicKey,
        privateKey: wallet.privateKey, // Thêm private key cho test
        balance: 0,
        createdAt: wallet.createdAt
      }
    };
  }

  /**
   * Lấy thông tin ví
   * @param {string} address
   * @returns {Object}
   */
  getWallet(address) {
    const wallet = this.wallets.get(address);
    if (!wallet) {
      return { success: false, error: 'Wallet not found' };
    }

    const balance = this.balances.get(address) || 0;
    
    return {
      success: true,
      wallet: {
        address: wallet.address,
        publicKey: wallet.publicKey,
        balance,
        createdAt: wallet.createdAt
      }
    };
  }

  /**
   * Lấy balance
   * @param {string} address
   * @returns {number}
   */
  getBalance(address) {
    return this.balances.get(address) || 0;
  }

  /**
   * Cập nhật balance
   * @param {string} address
   * @param {number} amount
   */
  updateBalance(address, amount) {
    const currentBalance = this.balances.get(address) || 0;
    this.balances.set(address, currentBalance + amount);
  }

  /**
   * Tạo giao dịch
   * @param {string} fromAddress
   * @param {string} toAddress
   * @param {number} amount
   * @returns {Object}
   */
  createTransaction(fromAddress, toAddress, amount) {
    // Kiểm tra ví gửi
    const fromWallet = this.wallets.get(fromAddress);
    if (!fromWallet) {
      return { success: false, error: 'From wallet not found' };
    }

    // Kiểm tra ví nhận
    const toWallet = this.wallets.get(toAddress);
    if (!toWallet) {
      return { success: false, error: 'To wallet not found' };
    }

    // Kiểm tra balance
    const balance = this.getBalance(fromAddress);
    if (balance < amount) {
      return { success: false, error: 'Insufficient balance' };
    }

    // Tạo transaction
    const transaction = {
      from: fromAddress,
      to: toAddress,
      amount,
      timestamp: Date.now()
    };

    // Ký transaction
    const signature = this.cryptoService.signTransaction(transaction, fromWallet.privateKey);
    transaction.signature = signature;
    transaction.hash = this.cryptoService.hashTransaction(transaction);

    // Cập nhật balance
    this.updateBalance(fromAddress, -amount);
    this.updateBalance(toAddress, amount);

    console.log(`✅ Giao dịch: ${fromAddress.substring(0, 10)}... -> ${toAddress.substring(0, 10)}... (${amount})`);

    return {
      success: true,
      transaction
    };
  }

  /**
   * Xác thực giao dịch
   * @param {Object} transaction
   * @returns {Object}
   */
  verifyTransaction(transaction) {
    const fromWallet = this.wallets.get(transaction.from);
    if (!fromWallet) {
      return { success: false, error: 'From wallet not found' };
    }

    const isValid = this.cryptoService.verifyTransaction(
      transaction,
      transaction.signature,
      fromWallet.publicKey
    );

    return {
      success: isValid,
      isValid,
      error: isValid ? null : 'Invalid signature'
    };
  }

  /**
   * Lấy danh sách ví
   * @returns {Object}
   */
  getWallets() {
    const wallets = [];
    console.log(`🔍 Total wallets in memory: ${this.wallets.size}`);
    
    for (const [address, wallet] of this.wallets) {
      const balance = this.balances.get(address) || 0;
      wallets.push({
        address: wallet.address,
        publicKey: wallet.publicKey,
        balance,
        createdAt: wallet.createdAt
      });
      console.log(`  - ${address.substring(0, 10)}... (balance: ${balance})`);
    }

    const result = {
      success: true,
      wallets
    };
    
    console.log(`📦 Returning ${wallets.length} wallets`);
    return result;
  }

  /**
   * Tìm ví theo userId
   * @param {string} userId
   * @returns {Object}
   */
  findWalletByUserId(userId) {
    for (const [address, wallet] of this.wallets) {
      if (wallet.userId === userId) {
        const balance = this.balances.get(address) || 0;
        return {
          success: true,
          wallet: {
            address: wallet.address,
            publicKey: wallet.publicKey,
            balance,
            createdAt: wallet.createdAt
          }
        };
      }
    }

    return { success: false, error: 'Wallet not found' };
  }
}

module.exports = WalletService; 