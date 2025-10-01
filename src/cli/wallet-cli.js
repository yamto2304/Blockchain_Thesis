#!/usr/bin/env node

/**
 * Wallet CLI Interface
 * Giao diện terminal để thao tác với wallet và giao dịch
 * 
 * Usage: node src/cli/wallet-cli.js
 */

const readline = require('readline');
const axios = require('axios');
const { logInfo, logError } = require('../utils/logger');

class WalletCLI {
  constructor(nodeUrl = 'http://localhost:3000') {
    this.baseUrl = nodeUrl;
    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });
    
    this.currentWallet = null;
    this.wallets = [];
  }

  /**
   * Khởi động CLI
   */
  async start() {
    logInfo('🏦 === VANET BLOCKCHAIN WALLET CLI ===');
    logInfo(`🔗 Connecting to blockchain node: ${this.baseUrl}`);
    
    try {
      // Test connection
      await this.testConnection();
      logInfo('✅ Connected to blockchain node successfully!');
      
      // Load existing wallets
      await this.loadWallets();
      
      // Show main menu
      this.showMainMenu();
      
    } catch (error) {
      logError('❌ Failed to connect to blockchain node:', error.message);
      logInfo(`💡 Make sure blockchain node is running on ${this.baseUrl}`);
      process.exit(1);
    }
  }

  /**
   * Test kết nối với blockchain node
   */
  async testConnection() {
    try {
      const response = await axios.get(`${this.baseUrl}/`);
      if (response.status === 200) {
        return true;
      }
    } catch (error) {
      throw new Error('Blockchain node not accessible');
    }
  }

  /**
   * Load danh sách wallets hiện có
   */
  async loadWallets() {
    try {
      const response = await axios.get(`${this.baseUrl}/wallet/list`);
      if (response.data.success) {
        this.wallets = response.data.wallets;
        logInfo(`📚 Loaded ${this.wallets.length} existing wallets`);
      }
    } catch (error) {
      logInfo('⚠️  No existing wallets found');
    }
  }

  /**
   * Hiển thị menu chính
   */
  showMainMenu() {
    logInfo('\n📋 === MAIN MENU ===');
    logInfo(`🔗 Connected to: ${this.baseUrl}`);
    logInfo('1. 🆕 Create new wallet');
    logInfo('2. 📚 List all wallets');
    logInfo('3. 🔍 Select wallet');
    logInfo('4. 💰 Check balance');
    logInfo('5. 📤 Send transaction');
    logInfo('6. 📊 View mempool');
    logInfo('7. 🔗 View network nodes');
    logInfo('8. 🔄 Switch node');
    logInfo('9. 🚪 Exit');
    
    this.rl.question('\n👉 Select option (1-9): ', (answer) => {
      this.handleMainMenuChoice(answer.trim());
    });
  }

  /**
   * Xử lý lựa chọn menu chính
   */
  async handleMainMenuChoice(choice) {
    switch (choice) {
      case '1':
        await this.createWallet();
        break;
      case '2':
        await this.listWallets();
        break;
      case '3':
        await this.selectWallet();
        break;
      case '4':
        await this.checkBalance();
        break;
      case '5':
        await this.sendTransaction();
        break;
      case '6':
        await this.viewMempool();
        break;
      case '7':
        await this.viewNetworkNodes();
        break;
      case '8':
        await this.switchNode();
        break;
      case '9':
        this.exit();
        break;
      default:
        logInfo('❌ Invalid option. Please select 1-9.');
        this.showMainMenu();
    }
  }

  /**
   * Tạo wallet mới
   */
  async createWallet() {
    logInfo('\n🆕 === CREATE NEW WALLET ===');
    
    this.rl.question('Enter wallet name (or press Enter for auto-generate): ', async (walletName) => {
      try {
        const response = await axios.post(`${this.baseUrl}/wallet/create`, {
          walletName: walletName.trim() || `wallet_${Date.now()}`
        });

        if (response.data.success) {
          const wallet = response.data.wallet;
          logInfo('✅ Wallet created successfully!');
          logInfo(`   Name: ${wallet.name}`);
          logInfo(`   Address: ${wallet.address}`);
          logInfo(`   Balance: ${wallet.balance} coins`);
          logInfo(`   Public Key: ${wallet.publicKey.substring(0, 50)}...`);
          logInfo(`   Private Key: ${wallet.privateKey.substring(0, 50)}...`);
          
          // Auto-select new wallet
          this.currentWallet = wallet;
          this.wallets.push(wallet);
          
          logInfo('🎯 New wallet auto-selected!');
        } else {
          logInfo('❌ Failed to create wallet:', response.data.error);
        }
      } catch (error) {
        logError('❌ Error creating wallet:', error.message);
      }
      
      this.showMainMenu();
    });
  }

  /**
   * Liệt kê tất cả wallets
   */
  async listWallets() {
    logInfo('\n📚 === ALL WALLETS ===');
    
    if (this.wallets.length === 0) {
      logInfo('📭 No wallets found. Create one first!');
    } else {
      this.wallets.forEach((wallet, index) => {
        const isSelected = this.currentWallet && this.currentWallet.address === wallet.address;
        const balance = wallet.balance || 0;
        const walletName = wallet.name || 'Unknown';
        logInfo(`${index + 1}. 🏦 ${walletName} - ${wallet.address.substring(0, 20)}... - 💰 ${balance} coins ${isSelected ? '✅ (SELECTED)' : ''}`);
      });
    }
    
    this.showMainMenu();
  }

  /**
   * Chọn wallet để sử dụng
   */
  async selectWallet() {
    logInfo('\n🔍 === SELECT WALLET ===');
    
    if (this.wallets.length === 0) {
      logInfo('📭 No wallets available. Create one first!');
      this.showMainMenu();
      return;
    }

    this.wallets.forEach((wallet, index) => {
      const walletName = wallet.name || 'Unknown';
      logInfo(`${index + 1}. 🏦 ${walletName} - ${wallet.address.substring(0, 20)}...`);
    });

    this.rl.question('\n👉 Select wallet number: ', (answer) => {
      const index = parseInt(answer) - 1;
      
      if (index >= 0 && index < this.wallets.length) {
        this.currentWallet = this.wallets[index];
        const walletName = this.currentWallet.name || 'Unknown';
        logInfo(`✅ Selected wallet: 🏦 ${walletName} - ${this.currentWallet.address.substring(0, 20)}...`);
      } else {
        logInfo('❌ Invalid wallet number');
      }
      
      this.showMainMenu();
    });
  }

  /**
   * Kiểm tra balance
   */
  async checkBalance() {
    logInfo('\n💰 === CHECK BALANCE ===');
    
    if (!this.currentWallet) {
      logInfo('❌ No wallet selected. Please select a wallet first.');
      this.showMainMenu();
      return;
    }

    try {
      const response = await axios.get(`${this.baseUrl}/wallet/${this.currentWallet.address}/balance`);
      
      if (response.data.success) {
        logInfo(`📊 Wallet: ${this.currentWallet.address.substring(0, 20)}...`);
        logInfo(`💰 Balance: ${response.data.balance}`);
      } else {
        logInfo('❌ Failed to get balance:', response.data.error);
      }
    } catch (error) {
      logInfo('⚠️  Balance service not available (will be implemented with blockchain state)');
      logInfo('💡 For now, balance is managed by blockchain state, not wallet service');
    }
    
    this.showMainMenu();
  }

  /**
   * Gửi giao dịch
   */
  async sendTransaction() {
    logInfo('\n📤 === SEND TRANSACTION ===');
    
    if (!this.currentWallet) {
      logInfo('❌ No wallet selected. Please select a wallet first.');
      this.showMainMenu();
      return;
    }

    this.rl.question('Enter recipient address: ', async (toAddress) => {
      this.rl.question('Enter amount: ', async (amount) => {
        try {
          const response = await axios.post(`${this.baseUrl}/wallet/transaction`, {
            fromAddress: this.currentWallet.address,
            toAddress: toAddress.trim(),
            amount: parseInt(amount)
          });

          if (response.data.success) {
            logInfo('✅ Transaction created and signed successfully!');
            logInfo(`   Hash: ${response.data.transaction.hash.substring(0, 20)}...`);
            logInfo(`   From: ${response.data.transaction.from.substring(0, 20)}...`);
            logInfo(`   To: ${response.data.transaction.to.substring(0, 20)}...`);
            logInfo(`   Amount: ${response.data.transaction.amount}`);
            
            if (response.data.mempool) {
              logInfo(`   Mempool: ${response.data.mempool.status}`);
              if (response.data.mempool.status === 'added') {
                logInfo('   📦 Transaction added to mempool - waiting for mining');
              }
            }
          } else {
            logInfo('❌ Failed to create transaction:', response.data.error);
          }
        } catch (error) {
          logError('❌ Error creating transaction:', error.message);
        }
        
        this.showMainMenu();
      });
    });
  }

  /**
   * Xem mempool
   */
  async viewMempool() {
    logInfo('\n📊 === MEMPOOL STATUS ===');
    
    try {
      const response = await axios.get(`${this.baseUrl}/mempool`);
      
      if (response.data.success) {
        const mempool = response.data.mempool;
        const totalTransactions = mempool.size || 0;
        const pendingTransactions = mempool.sortedSize || 0;
        const maxSize = mempool.maxSize || 10000;
        const utilization = maxSize > 0 ? Math.round((totalTransactions / maxSize) * 100) : 0;
        
        logInfo(`📦 Total Transactions: ${totalTransactions}`);
        logInfo(`⏳ Pending: ${pendingTransactions}`);
        logInfo(`📏 Max Size: ${maxSize}`);
        logInfo(`📊 Utilization: ${utilization}%`);
        
        if (totalTransactions > 0) {
          logInfo('\n💡 Transactions are waiting to be mined!');
          logInfo('⛏️  Use mining node to mine blocks: npm run mining:cli');
          
          // Hiển thị danh sách transactions
          if (mempool.transactions && Object.keys(mempool.transactions).length > 0) {
            logInfo('\n📋 === TRANSACTIONS IN MEMPOOL ===');
            Object.entries(mempool.transactions).forEach(([hash, tx], index) => {
              logInfo(`${index + 1}. ${hash.substring(0, 20)}... - ${tx.from?.substring(0, 10)}... -> ${tx.to?.substring(0, 10)}... (${tx.amount})`);
            });
          }
        } else {
          logInfo('\n📭 No transactions in mempool');
        }
      } else {
        logInfo('❌ Failed to get mempool info');
      }
    } catch (error) {
      logError('❌ Error getting mempool info:', error.message);
    }
    
    this.showMainMenu();
  }


  /**
   * Xem network nodes
   */
  async viewNetworkNodes() {
    logInfo('\n🔗 === NETWORK NODES ===');
    
    try {
      const response = await axios.get(`${this.baseUrl}/nodes`);
      
      if (response.data && response.data.length > 0) {
        logInfo(`🌐 Total Nodes: ${response.data.length}`);
        response.data.forEach((node, index) => {
          logInfo(`${index + 1}. ${node.url} (${node.type})`);
        });
      } else {
        logInfo('📭 No network nodes found');
        logInfo('💡 Use /nodes/register to add nodes');
      }
    } catch (error) {
      logError('❌ Error getting network nodes:', error.message);
    }
    
    this.showMainMenu();
  }

  /**
   * Chuyển đổi node
   */
  async switchNode() {
    logInfo('\n🔄 === SWITCH NODE ===');
    logInfo(`Current node: ${this.baseUrl}`);
    
    this.rl.question('Enter new node URL or port (e.g., 3001, http://localhost:3002): ', async (input) => {
      try {
        let newUrl = input.trim();
        
        // Parse input
        if (/^\d+$/.test(newUrl)) {
          newUrl = `http://localhost:${newUrl}`;
        } else if (!newUrl.startsWith('http://') && !newUrl.startsWith('https://')) {
          if (newUrl.includes(':')) {
            newUrl = `http://${newUrl}`;
          } else {
            newUrl = `http://localhost:${newUrl}`;
          }
        }
        
        logInfo(`🔄 Switching to: ${newUrl}`);
        
        // Test connection to new node
        const oldUrl = this.baseUrl;
        this.baseUrl = newUrl;
        
        try {
          await this.testConnection();
          logInfo('✅ Successfully connected to new node!');
          
          // Reload wallets from new node
          await this.loadWallets();
          
          // Clear current wallet selection
          this.currentWallet = null;
          
          logInfo('🔄 Node switched successfully!');
          this.showMainMenu();
          
        } catch (error) {
          // Revert to old URL if connection failed
          this.baseUrl = oldUrl;
          logError('❌ Failed to connect to new node:', error.message);
          logInfo(`🔄 Reverted to: ${this.baseUrl}`);
          this.showMainMenu();
        }
        
      } catch (error) {
        logError('❌ Error switching node:', error.message);
        this.showMainMenu();
      }
    });
  }

  /**
   * Thoát CLI
   */
  exit() {
    logInfo('\n👋 Goodbye! Thanks for using VANET Blockchain Wallet CLI');
    this.rl.close();
    process.exit(0);
  }
}

// Khởi động CLI nếu file được chạy trực tiếp
if (require.main === module) {
  // Lấy URL từ tham số dòng lệnh
  let nodeUrl = process.argv[2] || 'http://localhost:3000';
  
  // Nếu chỉ có port (số), chuyển thành URL đầy đủ
  if (/^\d+$/.test(nodeUrl)) {
    nodeUrl = `http://localhost:${nodeUrl}`;
  } else if (!nodeUrl.startsWith('http://') && !nodeUrl.startsWith('https://')) {
    if (nodeUrl.includes(':')) {
      nodeUrl = `http://${nodeUrl}`;
    } else {
      nodeUrl = `http://localhost:${nodeUrl}`;
    }
  }
  
  const cli = new WalletCLI(nodeUrl);
  cli.start();
}

module.exports = WalletCLI;
