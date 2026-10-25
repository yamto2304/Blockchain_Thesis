const CryptoService = require('./cryptoService');
const StealthService = require('./stealthService');
const fs = require('fs').promises;
const path = require('path');
const { logInfo, logError, logWarning } = require('../utils/logger');
const { writeFileAtomic } = require('../utils/helper'); // v3.1 (O-19): file ví chứa khóa riêng — ghi atomic

/**
 * WalletService: Quản lý ví và ký giao dịch với node-specific storage
 * - Tạo ví mới với key pair
 * - Ký và xác thực giao dịch
 * - Mỗi node có ví riêng, phù hợp với kiến trúc P2P
 */
class WalletService {
  /**
   * @param {string} nodeId - ID của node
   * @param {import('../core/sortedMempool')} mempool - Mempool instance
   * @param {import('../core/blockchain')} blockchain - Blockchain instance (dùng tính balance)
   */
  constructor(nodeId, mempool = null, blockchain = null) {
    this.cryptoService = new CryptoService();
    this.nodeId = nodeId;
    this.activeWallet = null;
    this.mempool = mempool;
    this.blockchain = blockchain; // Source of truth cho balance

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
        logInfo('❌ Transaction structure validation failed: Invalid transaction object');
        return false;
      }

      // 2026-08-30 fix (lệch field fromAddress/toAddress vs from/to):
      // Một số nguồn tạo transaction (vd. POST /transactions ở blockchainNode.js)
      // dùng quy ước fromAddress/toAddress; hàm này trước đây CHỈ chấp nhận
      // from/to nên mọi transaction gossip đến từ nguồn đó bị reject 100%
      // ("Missing required fields") dù transaction hoàn toàn hợp lệ. Mirror
      // đúng logic chuẩn hóa đã có sẵn ở sortedMempool.js (addTransactionInternal)
      // để 2 nơi validate/lưu trữ luôn đồng nhất — chấp nhận cả 2 quy ước và
      // MUTATE object gốc để code phía sau (transaction.from/.to ở
      // handleIncomingTransaction, getWallet, updateBalance...) luôn thấy đủ field
      // bất kể transaction được tạo theo quy ước nào.
      if (!transaction.from && transaction.fromAddress) transaction.from = transaction.fromAddress;
      if (!transaction.to && transaction.toAddress) transaction.to = transaction.toAddress;

      // Kiểm tra các field bắt buộc
      // v3.1 (fix O-09): giao dịch hợp đồng (có txType, vd. BATTERY_*) mang amount = 0 — trước đây bị loại
      //   ở đây nên giao dịch pin gossip tới peer không vào được mempool. Ngữ nghĩa giao dịch pin do
      //   hợp đồng kiểm tra khi thực thi khối.
      const isContractTx = typeof transaction.txType === 'string' && transaction.txType.length > 0;
      if (!transaction.from || !transaction.to || transaction.amount == null || !transaction.timestamp) {
        logInfo('❌ Transaction structure validation failed: Missing required fields');
        return false;
      }

      // Kiểm tra amount
      if (!Number.isFinite(transaction.amount) || transaction.amount < 0 || (!isContractTx && transaction.amount === 0)) {
        logInfo('❌ Transaction structure validation failed: Invalid amount');
        return false;
      }

      // Kiểm tra timestamp
      if (typeof transaction.timestamp !== 'number' || transaction.timestamp <= 0) {
        logInfo('❌ Transaction structure validation failed: Invalid timestamp');
        return false;
      }

      // Kiểm tra signature (nếu có)
      if (transaction.signature && typeof transaction.signature !== 'string') {
        logInfo('❌ Transaction structure validation failed: Invalid signature format');
        return false;
      }

      // Kiểm tra hash (nếu có)
      if (transaction.hash && typeof transaction.hash !== 'string') {
        logInfo('❌ Transaction structure validation failed: Invalid hash format');
        return false;
      }

      logInfo(`✅ Transaction structure validation passed: ${transaction.from} -> ${transaction.to} (${transaction.amount})`);
      return true;
    } catch (error) {
      logError('❌ Error validating transaction structure:', error);
      return false;
    }
  }

  /**
   * Đảm bảo thư mục wallets tồn tại
   */
  async ensureWalletsDirectory() {
    try {
      await fs.mkdir(this.walletsPath, { recursive: true });
      logInfo(`📁 Global wallets directory: ${this.walletsPath}`);
    } catch (error) {
      logError('❌ Error creating wallets directory:', error);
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
        logInfo(`📁 Global wallets directory created: ${this.walletsPath}`);
      }
    } catch (error) {
      logError('❌ Error creating wallets directory:', error);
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

      // Balance không lưu cố định - được tính từ blockchain transactions
      const wallet = {
        name: walletName,
        address,
        publicKey: keyPair.publicKey,
        privateKey: keyPair.privateKey,
        createdAt: new Date().toISOString(),
        lastUsed: new Date().toISOString()
      };

      // Lưu wallet vào file riêng (global storage)
      const walletFile = path.join(this.walletsPath, `${walletName}.json`);
      await writeFileAtomic(walletFile, JSON.stringify(wallet, null, 2));

      logInfo(`✅ Node ${this.nodeId}: Wallet '${walletName}' created successfully!`);
      logInfo(`📍 Address: ${address.substring(0, 20)}...`);
      logInfo(`💡 Balance sẽ được tính từ blockchain transactions (hiện tại = 0)`);
      logInfo(`📁 Saved to node storage: ${walletFile}`);

      return {
        success: true,
        wallet: {
          name: wallet.name,
          address: wallet.address,
          publicKey: wallet.publicKey,
          privateKey: wallet.privateKey,
          balance: 0, // Ví mới chưa có transaction nào
          createdAt: wallet.createdAt
        }
      };
    } catch (error) {
      logError(`❌ Node ${this.nodeId}: Error creating wallet:`, error);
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
      logError('❌ Error getting wallet:', error);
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
      logError('❌ Error getting wallet list:', error);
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
        logInfo(`ℹ️  Node ${this.nodeId}: Recipient wallet not found on this node (cross-node transaction)`);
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

      // Bước 1: Hash content TX (hash-then-sign standard)
      transaction.hash = this.cryptoService.hashTransaction(transaction);

      // Bước 2: Ký transaction trên tx.hash (BƯỚC 1.2: Digital Signing)
      const signature = this.cryptoService.signTransaction(transaction, fromWallet.wallet.privateKey);
      transaction.signature = signature;

      // Validate transaction cơ bản (không cần blockchain)
      if (!this.validateTransactionStructure(transaction)) {
        return { success: false, error: 'Transaction structure validation failed' };
      }

      // Transaction sẽ được broadcast qua API endpoint
      // WalletService không trực tiếp gọi gossip service (Layer 0)
      logInfo(`📤 Node ${this.nodeId}: Transaction ready for broadcast via API`);

      logInfo(`✅ Node ${this.nodeId}: Giao dịch đã ký: ${fromAddress.substring(0, 10)}... -> ${toAddress.substring(0, 10)}... (${amount})`);
      logInfo(`📄 Transaction created and signed successfully`);

      return {
        success: true,
        transaction,
        message: 'Transaction created successfully. Use API endpoint to broadcast.'
      };
    } catch (error) {
      logError('❌ Error creating transaction:', error);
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
        logError('❌ Invalid transaction structure:', transaction.hash);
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
            logError('❌ Invalid transaction signature:', transaction.hash);
            return { success: false, error: 'Invalid signature' };
          }
        } else {
          logInfo('⚠️ Cannot verify signature - wallet not found or no public key');
        }
      } else {
        logInfo('⚠️ Transaction has no signature - skipping verification');
      }

      // 3. Thêm transaction vào mempool (quan trọng!)
      if (this.mempool && typeof this.mempool.addTransaction === 'function') {
        await this.mempool.addTransaction(transaction);
        logInfo(`📦 Node ${this.nodeId}: Transaction added to mempool: ${transaction.hash?.substring(0, 20)}...`);
      } else {
        logWarning(`⚠️  Node ${this.nodeId}: No mempool available or addTransaction method not found`);
        logInfo(`   Mempool type: ${typeof this.mempool}`);
        logInfo(`   Mempool methods: ${this.mempool ? Object.getOwnPropertyNames(Object.getPrototypeOf(this.mempool)) : 'null'}`);
      }

      // 4. Kiểm tra ví nhận có tồn tại trên node này không
      const toWallet = await this.getWallet(transaction.to);
      if (!toWallet.success) {
        logInfo(`ℹ️  Node ${this.nodeId}: Recipient wallet not found on this node`);
        // Không phải lỗi, chỉ là ví nhận không ở node này
        return { success: true, message: 'Transaction received and added to mempool' };
      }

      // 5. Cập nhật balance (nếu ví nhận ở node này)
      await this.updateBalance(transaction.to, transaction.amount);
      logInfo(`✅ Node ${this.nodeId}: Balance updated for ${transaction.to}`);

      return { success: true, message: 'Transaction processed successfully' };
    } catch (error) {
      logError('❌ Error handling incoming transaction:', error);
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
      logError('❌ Error verifying transaction:', error);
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
      logInfo(`🔍 Node ${this.nodeId}: Total wallets in global storage: ${walletNames.length}`);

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

      logInfo(`📦 Node ${this.nodeId}: Returning ${wallets.length} wallets from global storage`);
      return result;
    } catch (error) {
      logError('❌ Error getting wallets:', error);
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
      logError('❌ Error finding wallet by userId:', error);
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
      // Tính balance từ blockchain (source of truth)
      if (this.blockchain && typeof this.blockchain.calculateBalance === 'function') {
        const confirmedBalance = this.blockchain.calculateBalance(address);
        logInfo(`💰 Node ${this.nodeId}: Balance for ${address.substring(0, 10)}... = ${confirmedBalance} (from blockchain)`);
        return confirmedBalance;
      }

      // Fallback: đọc từ file nếu blockchain chưa được inject
      logWarning(`⚠️  Node ${this.nodeId}: blockchain not injected, using file-based balance (fallback)`);
      const walletNames = await this.getAllWalletNames();
      for (const walletName of walletNames) {
        const wallet = await this.loadWallet(walletName);
        if (wallet && wallet.address === address) {
          return wallet.balance || 0;
        }
      }
      return 0;
    } catch (error) {
      logError('❌ Error getting balance:', error);
      return 0;
    }
  }

  /**
   * @deprecated Balance được tính từ blockchain, không lưu vào file
   * Giữ lại để backward-compat với code cũ, nhưng không có tác dụng nữa
   */
  async updateBalance(address, amount) {
    logWarning(`⚠️  Node ${this.nodeId}: updateBalance() is deprecated. Balance is now derived from blockchain transactions.`);
    // Không còn lưu balance vào file – blockchain là source of truth
  }

  /**
   * Đóng service (không cần thiết với file storage)
   */
  close() {
    // File storage không cần đóng connection
    logInfo(`✅ Node ${this.nodeId}: WalletService closed`);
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

      logInfo(`✅ Node ${this.nodeId}: Logged into wallet '${wallet.name}'`);
      logInfo(`📍 Address: ${wallet.address.substring(0, 20)}...`);
      logInfo(`💰 Balance: ${wallet.balance} coins`);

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
      logError(`❌ Node ${this.nodeId}: Error logging into wallet:`, error);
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
    logInfo(`✅ Node ${this.nodeId}: Logged out of wallet`);
  }
  /**
   * Tạo Stealth Wallet với 2 key pairs (scan + spend).
   * Lưu vào file riêng: `{walletName}_stealth.json`
   *
   * Phân biệt với wallet thường:
   *   - Wallet thường: 1 key pair ECDSA (dùng CryptoService PEM format)
   *   - Stealth wallet: 2 key pairs secp256k1 raw scalar (hex format, dùng @noble/secp256k1)
   *
   * @param {string} walletName - Tên wallet stealth
   * @returns {Object} stealth wallet info (public keys only, không include private keys trong response)
   */
  async createStealthWallet(walletName) {
    try {
      const stealthKeys = StealthService.generateStealthWallet();

      const stealthWallet = {
        name: walletName,
        type: 'stealth',
        scanPubKey: stealthKeys.scanPubKey,
        scanPrivKey: stealthKeys.scanPrivKey,   // SENSITIVE: chỉ lưu local
        spendPubKey: stealthKeys.spendPubKey,
        spendPrivKey: stealthKeys.spendPrivKey,  // SENSITIVE: chỉ lưu local
        createdAt: new Date().toISOString()
      };

      const stealthFile = require('path').join(this.walletsPath, `${walletName}_stealth.json`);
      await writeFileAtomic(stealthFile, JSON.stringify(stealthWallet, null, 2));

      logInfo(`✅ Stealth wallet '${walletName}' created for node ${this.nodeId}`);

      // Chỉ trả về public info (private keys không expose qua API)
      return {
        success: true,
        stealthWallet: {
          name: walletName,
          type: 'stealth',
          scanPubKey: stealthKeys.scanPubKey,
          spendPubKey: stealthKeys.spendPubKey,
          createdAt: stealthWallet.createdAt
        }
      };
    } catch (error) {
      logError(`❌ createStealthWallet error:`, error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Lấy Stealth Address công khai của một wallet (để publish cho sender).
   * @param {string} walletName
   * @returns {{ scanPubKey: string, spendPubKey: string } | null}
   */
  async getStealthAddress(walletName) {
    try {
      const stealthFile = require('path').join(this.walletsPath, `${walletName}_stealth.json`);
      const raw = await require('fs').promises.readFile(stealthFile, 'utf8');
      const w = JSON.parse(raw);
      return { scanPubKey: w.scanPubKey, spendPubKey: w.spendPubKey };
    } catch {
      return null;
    }
  }

  /**
   * Load full stealth wallet (private keys included – chỉ dùng nội bộ).
   * @param {string} walletName
   * @returns {Object|null}
   */
  async _loadStealthWallet(walletName) {
    try {
      const stealthFile = require('path').join(this.walletsPath, `${walletName}_stealth.json`);
      const raw = await require('fs').promises.readFile(stealthFile, 'utf8');
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  /**
   * Scan blockchain tìm stealth TX thuộc về wallet.
   * @param {string} walletName - Tên stealth wallet của receiver
   * @returns {Array<Object>} - Danh sách stealth TX tìm được
   */
  async scanForStealthTX(walletName) {
    try {
      if (!this.blockchain) {
        return { success: false, error: 'Blockchain not available' };
      }

      const stealthWallet = await this._loadStealthWallet(walletName);
      if (!stealthWallet) {
        return { success: false, error: `Stealth wallet '${walletName}' not found` };
      }

      const txs = StealthService.scanTransactions(
        this.blockchain,
        stealthWallet.scanPrivKey,
        stealthWallet.spendPubKey
      );

      logInfo(`[WalletService] Stealth scan for '${walletName}': found ${txs.length} TX`);
      return { success: true, transactions: txs, count: txs.length };
    } catch (error) {
      logError(`❌ scanForStealthTX error:`, error);
      return { success: false, error: error.message };
    }
  }
}

module.exports = WalletService;

