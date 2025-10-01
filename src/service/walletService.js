const CryptoService = require('./cryptoService');
const fs = require('fs').promises;
const path = require('path');

/**
 * WalletService: Quản lý ví và ký giao dịch với node-specific storage
 * - Tạo ví mới với key pair
 * - Ký và xác thực giao dịch
 * - Mỗi node có ví riêng, phù hợp với kiến trúc P2P
 */
class WalletService {
  constructor(nodeId, mempool = null) {
    this.cryptoService = new CryptoService();
    this.nodeId = nodeId;
    this.activeWallet = null;
    this.mempool = mempool;
    
    // Node-specific wallets path - mỗi node có ví riêng
    this.walletsPath = path.join(process.cwd(), 'data', nodeId, 'wallets');
    
    // Đảm bảo thư mục wallets tồn tại ngay khi khởi tạo (sync)
    this.ensureWalletsDirectorySync();
  }

  /**
   * Validate transaction structure (không cần blockchain)
   * @param {Object} transaction - Transaction cần validate
   * @returns {boolean} - True nếu transaction structure hợp lệ
   */
  validateTransactionStructure(transaction) {
    try {
      // Kiểm tra cơ bản
      if (!transaction || typeof transaction !== 'object') {
        console.log('❌ Transaction structure validation failed: Invalid transaction object');
        return false;
      }

      // Kiểm tra các field bắt buộc
      if (!transaction.from || !transaction.to || !transaction.amount || !transaction.timestamp) {
        console.log('❌ Transaction structure validation failed: Missing required fields');
        return false;
      }

      // Kiểm tra amount
      if (typeof transaction.amount !== 'number' || transaction.amount <= 0) {
        console.log('❌ Transaction structure validation failed: Invalid amount');
        return false;
      }

      // Kiểm tra timestamp
      if (typeof transaction.timestamp !== 'number' || transaction.timestamp <= 0) {
        console.log('❌ Transaction structure validation failed: Invalid timestamp');
        return false;
      }

      // Kiểm tra signature (nếu có)
      if (transaction.signature && typeof transaction.signature !== 'string') {
        console.log('❌ Transaction structure validation failed: Invalid signature format');
        return false;
      }

      // Kiểm tra hash (nếu có)
      if (transaction.hash && typeof transaction.hash !== 'string') {
        console.log('❌ Transaction structure validation failed: Invalid hash format');
        return false;
      }

      console.log(`✅ Transaction structure validation passed: ${transaction.from} -> ${transaction.to} (${transaction.amount})`);
      return true;
    } catch (error) {
      console.error('❌ Error validating transaction structure:', error);
      return false;
    }
  }

  /**
   * Đảm bảo thư mục wallets tồn tại
   */
  async ensureWalletsDirectory() {
    try {
      await fs.mkdir(this.walletsPath, { recursive: true });
      console.log(`📁 Global wallets directory: ${this.walletsPath}`);
    } catch (error) {
      console.error('❌ Error creating wallets directory:', error);
    }
  }

  /**
   * Đảm bảo thư mục wallets tồn tại (sync version)
   */
  ensureWalletsDirectorySync() {
    try {
      const fsSync = require('fs');
      if (!fsSync.existsSync(this.walletsPath)) {
        fsSync.mkdirSync(this.walletsPath, { recursive: true });
        console.log(`📁 Global wallets directory created: ${this.walletsPath}`);
      }
    } catch (error) {
      console.error('❌ Error creating wallets directory:', error);
    }
  }

  /**
   * Tạo ví mới
   * @param {string} walletName
   * @returns {Object} wallet info
   */
  async createWallet(walletName) {
    try {
      const keyPair = this.cryptoService.generateKeyPair();
      const address = this.cryptoService.generateAddress(keyPair.publicKey);
      
      const wallet = {
        name: walletName,
        address,
        publicKey: keyPair.publicKey,
        privateKey: keyPair.privateKey,
        balance: 100, // Balance ban đầu
        createdAt: new Date().toISOString(),
        lastUsed: new Date().toISOString()
      };

      // Lưu wallet vào file riêng (global storage)
      const walletFile = path.join(this.walletsPath, `${walletName}.json`);
      await fs.writeFile(walletFile, JSON.stringify(wallet, null, 2), 'utf8');
      
      console.log(`✅ Node ${this.nodeId}: Wallet '${walletName}' created successfully!`);
      console.log(`📍 Address: ${address.substring(0, 20)}...`);
      console.log(`💰 Initial Balance: ${wallet.balance} coins`);
      console.log(`📁 Saved to node storage: ${walletFile}`);
      
      return {
        success: true,
        wallet: {
          name: wallet.name,
          address: wallet.address,
          publicKey: wallet.publicKey,
          privateKey: wallet.privateKey,
          balance: wallet.balance,
          createdAt: wallet.createdAt
        }
      };
    } catch (error) {
      console.error(`❌ Node ${this.nodeId}: Error creating wallet:`, error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Lấy thông tin ví theo address
   * @param {string} address
   * @returns {Object}
   */
  async getWallet(address) {
    try {
      // Tìm wallet trong global storage
      const walletNames = await this.getAllWalletNames();
      
      for (const walletName of walletNames) {
        const wallet = await this.loadWallet(walletName);
        if (wallet && wallet.address === address) {
          return {
            success: true,
            wallet: {
              name: wallet.name,
              address: wallet.address,
              publicKey: wallet.publicKey,
              privateKey: wallet.privateKey,
              balance: wallet.balance,
              createdAt: wallet.createdAt
            }
          };
        }
      }

      return { success: false, error: 'Wallet not found' };
    } catch (error) {
      console.error('❌ Error getting wallet:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Load wallet theo tên
   * @param {string} walletName
   * @returns {Object} wallet hoặc null
   */
  async loadWallet(walletName) {
    try {
      const walletFile = path.join(this.walletsPath, `${walletName}.json`);
      const data = await fs.readFile(walletFile, 'utf8');
      return JSON.parse(data);
    } catch (error) {
      return null;
    }
  }

  /**
   * Lấy danh sách tất cả wallet names
   * @returns {Array} danh sách wallet names
   */
  async getAllWalletNames() {
    try {
      const files = await fs.readdir(this.walletsPath);
      const walletNames = files
        .filter(file => file.endsWith('.json'))
        .map(file => file.replace('.json', ''));
      
      return walletNames;
    } catch (error) {
      console.error('❌ Error getting wallet list:', error);
      return [];
    }
  }

  /**
   * Tạo giao dịch đã ký
   * @param {string} fromAddress
   * @param {string} toAddress
   * @param {number} amount
   * @returns {Object} signed transaction
   */
  async createSignedTransaction(fromAddress, toAddress, amount) {
    try {
      // Kiểm tra ví gửi
      const fromWallet = await this.getWallet(fromAddress);
      if (!fromWallet.success) {
        return { success: false, error: 'From wallet not found' };
      }

      // Kiểm tra ví nhận (có thể từ node khác)
      const toWallet = await this.getWallet(toAddress);
      if (!toWallet) {
        console.log(`ℹ️  Node ${this.nodeId}: Recipient wallet not found on this node (cross-node transaction)`);
      }

      // Kiểm tra balance
      const balance = await this.getBalance(fromAddress);
      if (balance < amount) {
        return { success: false, error: 'Insufficient balance' };
      }

      // Tạo transaction object
      const transaction = {
        from: fromAddress,
        to: toAddress,
        amount,
        timestamp: Date.now(),
        nonce: Date.now(), // Đơn giản hóa nonce
        nodeId: this.nodeId // Thêm thông tin node tạo transaction
      };

      // Ký transaction với private key (BƯỚC 1.2: Digital Signing)
      const signature = this.cryptoService.signTransaction(transaction, fromWallet.wallet.privateKey);
      transaction.signature = signature;
      
      // Tạo hash cho transaction
      transaction.hash = this.cryptoService.hashTransaction(transaction);

      // Validate transaction cơ bản (không cần blockchain)
      if (!this.validateTransactionStructure(transaction)) {
        return { success: false, error: 'Transaction structure validation failed' };
      }

      // Transaction sẽ được broadcast qua API endpoint
      // WalletService không trực tiếp gọi gossip service (Layer 0)
      console.log(`📤 Node ${this.nodeId}: Transaction ready for broadcast via API`);

      console.log(`✅ Node ${this.nodeId}: Giao dịch đã ký: ${fromAddress.substring(0, 10)}... -> ${toAddress.substring(0, 10)}... (${amount})`);
      console.log(`📄 Transaction created and signed successfully`);

      return {
        success: true,
        transaction,
        message: 'Transaction created successfully. Use API endpoint to broadcast.'
      };
    } catch (error) {
      console.error('❌ Error creating transaction:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Tạo giao dịch cross-node (convenience method)
   * @param {string} fromAddress
   * @param {string} toAddress
   * @param {number} amount
   * @returns {Object} signed transaction
   */
  async createCrossNodeTransaction(fromAddress, toAddress, amount) {
    return await this.createSignedTransaction(fromAddress, toAddress, amount);
  }

  /**
   * Xử lý transaction nhận từ node khác
   * @param {Object} transaction
   */
  async handleIncomingTransaction(transaction) {
    try {
      // 1. Validate transaction structure
      if (!this.validateTransactionStructure(transaction)) {
        console.error('❌ Invalid transaction structure:', transaction.hash);
        return { success: false, error: 'Invalid transaction structure' };
      }

      // 2. Validate signature (skip if no signature)
      if (transaction.signature) {
        // Try to get public key from wallet
        const fromWallet = await this.getWallet(transaction.from);
        if (fromWallet.success && fromWallet.wallet.publicKey) {
          const isValid = this.cryptoService.verifyTransaction(
            transaction, 
            transaction.signature, 
            fromWallet.wallet.publicKey
          );
          if (!isValid) {
            console.error('❌ Invalid transaction signature:', transaction.hash);
            return { success: false, error: 'Invalid signature' };
          }
        } else {
          console.log('⚠️ Cannot verify signature - wallet not found or no public key');
        }
      } else {
        console.log('⚠️ Transaction has no signature - skipping verification');
      }

      // 3. Thêm transaction vào mempool (quan trọng!)
      if (this.mempool && typeof this.mempool.addTransaction === 'function') {
        await this.mempool.addTransaction(transaction);
        console.log(`📦 Node ${this.nodeId}: Transaction added to mempool: ${transaction.hash?.substring(0, 20)}...`);
      } else {
        console.warn(`⚠️  Node ${this.nodeId}: No mempool available or addTransaction method not found`);
        console.log(`   Mempool type: ${typeof this.mempool}`);
        console.log(`   Mempool methods: ${this.mempool ? Object.getOwnPropertyNames(Object.getPrototypeOf(this.mempool)) : 'null'}`);
      }

      // 4. Kiểm tra ví nhận có tồn tại trên node này không
      const toWallet = await this.getWallet(transaction.to);
      if (!toWallet.success) {
        console.log(`ℹ️  Node ${this.nodeId}: Recipient wallet not found on this node`);
        // Không phải lỗi, chỉ là ví nhận không ở node này
        return { success: true, message: 'Transaction received and added to mempool' };
      }

      // 5. Cập nhật balance (nếu ví nhận ở node này)
      await this.updateBalance(transaction.to, transaction.amount);
      console.log(`✅ Node ${this.nodeId}: Balance updated for ${transaction.to}`);

      return { success: true, message: 'Transaction processed successfully' };
    } catch (error) {
      console.error('❌ Error handling incoming transaction:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Xác thực giao dịch (BƯỚC 4: Transaction Validation)
   * @param {Object} transaction
   * @returns {Object}
   */
  async verifyTransaction(transaction) {
    try {
      const fromWallet = await this.getWallet(transaction.from);
      if (!fromWallet.success) {
        return { success: false, error: 'From wallet not found' };
      }

      const isValid = this.cryptoService.verifyTransaction(
        transaction,
        transaction.signature,
        fromWallet.wallet.publicKey
      );

      return {
        success: isValid,
        isValid,
        error: isValid ? null : 'Invalid signature'
      };
    } catch (error) {
      console.error('❌ Error verifying transaction:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Lấy danh sách ví
   * @returns {Object}
   */
  async getWallets() {
    try {
      const walletNames = await this.getAllWalletNames();
      console.log(`🔍 Node ${this.nodeId}: Total wallets in global storage: ${walletNames.length}`);
      
      const wallets = [];
      for (const walletName of walletNames) {
        const wallet = await this.loadWallet(walletName);
        if (wallet) {
          wallets.push({
            name: wallet.name,
            address: wallet.address,
            publicKey: wallet.publicKey,
            balance: wallet.balance,
            createdAt: wallet.createdAt,
            lastUsed: wallet.lastUsed
          });
        }
      }

      const result = {
        success: true,
        wallets: wallets,
        total: wallets.length,
        nodeId: this.nodeId
      };
      
      console.log(`📦 Node ${this.nodeId}: Returning ${wallets.length} wallets from global storage`);
      return result;
    } catch (error) {
      console.error('❌ Error getting wallets:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Tìm ví theo userId
   * @param {string} userId
   * @returns {Object}
   */
  async findWalletByUserId(userId) {
    try {
      const wallet = await this.loadWallet(userId);
      
      if (wallet) {
        return {
          success: true,
          wallet: {
            name: wallet.name,
            address: wallet.address,
            publicKey: wallet.publicKey,
            balance: wallet.balance,
            createdAt: wallet.createdAt
          }
        };
      }

      return { success: false, error: 'Wallet not found' };
    } catch (error) {
      console.error('❌ Error finding wallet by userId:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Lấy balance của wallet
   * @param {string} address
   * @returns {number}
   */
  async getBalance(address) {
    try {
      const walletNames = await this.getAllWalletNames();
      
      for (const walletName of walletNames) {
        const wallet = await this.loadWallet(walletName);
        if (wallet && wallet.address === address) {
          return wallet.balance;
        }
      }
      
      return 0;
    } catch (error) {
      console.error('❌ Error getting balance:', error);
      return 0;
    }
  }

  /**
   * Cập nhật balance (sau khi mining)
   * @param {string} address
   * @param {number} amount
   */
  async updateBalance(address, amount) {
    try {
      const walletNames = await this.getAllWalletNames();
      
      for (const walletName of walletNames) {
        const wallet = await this.loadWallet(walletName);
        if (wallet && wallet.address === address) {
          wallet.balance = amount;
          wallet.lastUsed = new Date().toISOString();
          
          const walletFile = path.join(this.walletsPath, `${walletName}.json`);
          await fs.writeFile(walletFile, JSON.stringify(wallet, null, 2), 'utf8');
          
          console.log(`💰 Node ${this.nodeId}: Balance updated for ${address.substring(0, 10)}...: ${amount}`);
          return;
        }
      }
      
      console.error(`❌ Node ${this.nodeId}: Wallet not found for address ${address}`);
    } catch (error) {
      console.error('❌ Error updating balance:', error);
    }
  }

  /**
   * Đóng service (không cần thiết với file storage)
   */
  close() {
    // File storage không cần đóng connection
    console.log(`✅ Node ${this.nodeId}: WalletService closed`);
  }

  /**
   * Đăng nhập vào wallet cụ thể
   * @param {string} walletName hoặc address
   * @returns {Object} wallet info
   */
  async loginWallet(walletIdentifier) {
    try {
      // Tìm wallet theo name hoặc address
      const walletNames = await this.getAllWalletNames();
      let wallet = null;
      
      for (const walletName of walletNames) {
        const w = await this.loadWallet(walletName);
        if (w && (w.name === walletIdentifier || w.address === walletIdentifier)) {
          wallet = w;
          break;
        }
      }
      
      if (!wallet) {
        return { success: false, error: 'Wallet not found' };
      }
      
      // Lưu wallet đang active
      this.activeWallet = wallet;
      
      console.log(`✅ Node ${this.nodeId}: Logged into wallet '${wallet.name}'`);
      console.log(`📍 Address: ${wallet.address.substring(0, 20)}...`);
      console.log(`💰 Balance: ${wallet.balance} coins`);
      
      return {
        success: true,
        wallet: {
          name: wallet.name,
          address: wallet.address,
          publicKey: wallet.publicKey,
          balance: wallet.balance,
          createdAt: wallet.createdAt
        }
      };
    } catch (error) {
      console.error(`❌ Node ${this.nodeId}: Error logging into wallet:`, error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Lấy wallet đang active
   * @returns {Object} active wallet hoặc null
   */
  getActiveWallet() {
    return this.activeWallet || null;
  }

  /**
   * Đăng xuất khỏi wallet
   */
  logoutWallet() {
    this.activeWallet = null;
    console.log(`✅ Node ${this.nodeId}: Logged out of wallet`);
  }
}

module.exports = WalletService; 