#!/usr/bin/env node

/**
 * Wallet CLI Interface
 * Giao diện terminal để thao tác với wallet và giao dịch
 * 
 * Usage: node src/cli/wallet-cli.js
 */

const readline = require('readline');
const axios = require('axios');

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
    console.log('🏦 === VANET BLOCKCHAIN WALLET CLI ===');
    console.log(`🔗 Connecting to blockchain node: ${this.baseUrl}`);
    
    try {
      // Test connection
      await this.testConnection();
      console.log('✅ Connected to blockchain node successfully!');
      
      // Load existing wallets
      await this.loadWallets();
      
      // Show main menu
      this.showMainMenu();
      
    } catch (error) {
      console.error('❌ Failed to connect to blockchain node:', error.message);
      console.log(`💡 Make sure blockchain node is running on ${this.baseUrl}`);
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
        console.log(`📚 Loaded ${this.wallets.length} existing wallets`);
      }
    } catch (error) {
      console.log('⚠️  No existing wallets found');
    }
  }

  /**
   * Hiển thị menu chính
   */
  showMainMenu() {
    console.log('\n📋 === MAIN MENU ===');
    console.log(`🔗 Connected to: ${this.baseUrl}`);
    console.log('1. 🆕 Create new wallet');
    console.log('2. 📚 List all wallets');
    console.log('3. 🔍 Select wallet');
    console.log('4. 💰 Check balance');
    console.log('5. 📤 Send transaction');
    console.log('6. 📊 View mempool');
    console.log('7. ⛏️  Mine block');
    console.log('8. 🔗 View network nodes');
    console.log('9. 🔄 Switch node');
    console.log('10. 🚪 Exit');
    
    this.rl.question('\n👉 Select option (1-10): ', (answer) => {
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
        await this.mineBlock();
        break;
      case '8':
        await this.viewNetworkNodes();
        break;
      case '9':
        await this.switchNode();
        break;
      case '10':
        this.exit();
        break;
      default:
        console.log('❌ Invalid option. Please select 1-10.');
        this.showMainMenu();
    }
  }

  /**
   * Tạo wallet mới
   */
  async createWallet() {
    console.log('\n🆕 === CREATE NEW WALLET ===');
    
    this.rl.question('Enter wallet name (or press Enter for auto-generate): ', async (walletName) => {
      try {
        const response = await axios.post(`${this.baseUrl}/wallet/create`, {
          walletName: walletName.trim() || `wallet_${Date.now()}`
        });

        if (response.data.success) {
          const wallet = response.data.wallet;
          console.log('✅ Wallet created successfully!');
          console.log(`   Name: ${wallet.name}`);
          console.log(`   Address: ${wallet.address}`);
          console.log(`   Balance: ${wallet.balance} coins`);
          console.log(`   Public Key: ${wallet.publicKey.substring(0, 50)}...`);
          console.log(`   Private Key: ${wallet.privateKey.substring(0, 50)}...`);
          
          // Auto-select new wallet
          this.currentWallet = wallet;
          this.wallets.push(wallet);
          
          console.log('🎯 New wallet auto-selected!');
        } else {
          console.log('❌ Failed to create wallet:', response.data.error);
        }
      } catch (error) {
        console.error('❌ Error creating wallet:', error.message);
      }
      
      this.showMainMenu();
    });
  }

  /**
   * Liệt kê tất cả wallets
   */
  async listWallets() {
    console.log('\n📚 === ALL WALLETS ===');
    
    if (this.wallets.length === 0) {
      console.log('📭 No wallets found. Create one first!');
    } else {
      this.wallets.forEach((wallet, index) => {
        const isSelected = this.currentWallet && this.currentWallet.address === wallet.address;
        const balance = wallet.balance || 0;
        const walletName = wallet.name || 'Unknown';
        console.log(`${index + 1}. 🏦 ${walletName} - ${wallet.address.substring(0, 20)}... - 💰 ${balance} coins ${isSelected ? '✅ (SELECTED)' : ''}`);
      });
    }
    
    this.showMainMenu();
  }

  /**
   * Chọn wallet để sử dụng
   */
  async selectWallet() {
    console.log('\n🔍 === SELECT WALLET ===');
    
    if (this.wallets.length === 0) {
      console.log('📭 No wallets available. Create one first!');
      this.showMainMenu();
      return;
    }

    this.wallets.forEach((wallet, index) => {
      const walletName = wallet.name || 'Unknown';
      console.log(`${index + 1}. 🏦 ${walletName} - ${wallet.address.substring(0, 20)}...`);
    });

    this.rl.question('\n👉 Select wallet number: ', (answer) => {
      const index = parseInt(answer) - 1;
      
      if (index >= 0 && index < this.wallets.length) {
        this.currentWallet = this.wallets[index];
        const walletName = this.currentWallet.name || 'Unknown';
        console.log(`✅ Selected wallet: 🏦 ${walletName} - ${this.currentWallet.address.substring(0, 20)}...`);
      } else {
        console.log('❌ Invalid wallet number');
      }
      
      this.showMainMenu();
    });
  }

  /**
   * Kiểm tra balance
   */
  async checkBalance() {
    console.log('\n💰 === CHECK BALANCE ===');
    
    if (!this.currentWallet) {
      console.log('❌ No wallet selected. Please select a wallet first.');
      this.showMainMenu();
      return;
    }

    try {
      const response = await axios.get(`${this.baseUrl}/wallet/${this.currentWallet.address}/balance`);
      
      if (response.data.success) {
        console.log(`📊 Wallet: ${this.currentWallet.address.substring(0, 20)}...`);
        console.log(`💰 Balance: ${response.data.balance}`);
      } else {
        console.log('❌ Failed to get balance:', response.data.error);
      }
    } catch (error) {
      console.log('⚠️  Balance service not available (will be implemented with blockchain state)');
      console.log('💡 For now, balance is managed by blockchain state, not wallet service');
    }
    
    this.showMainMenu();
  }

  /**
   * Gửi giao dịch
   */
  async sendTransaction() {
    console.log('\n📤 === SEND TRANSACTION ===');
    
    if (!this.currentWallet) {
      console.log('❌ No wallet selected. Please select a wallet first.');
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
            console.log('✅ Transaction created and signed successfully!');
            console.log(`   Hash: ${response.data.transaction.hash.substring(0, 20)}...`);
            console.log(`   From: ${response.data.transaction.from.substring(0, 20)}...`);
            console.log(`   To: ${response.data.transaction.to.substring(0, 20)}...`);
            console.log(`   Amount: ${response.data.transaction.amount}`);
            
            if (response.data.mempool) {
              console.log(`   Mempool: ${response.data.mempool.status}`);
              if (response.data.mempool.status === 'added') {
                console.log('   📦 Transaction added to mempool - waiting for mining');
              }
            }
          } else {
            console.log('❌ Failed to create transaction:', response.data.error);
          }
        } catch (error) {
          console.error('❌ Error creating transaction:', error.message);
        }
        
        this.showMainMenu();
      });
    });
  }

  /**
   * Xem mempool
   */
  async viewMempool() {
    console.log('\n📊 === MEMPOOL STATUS ===');
    
    try {
      const response = await axios.get(`${this.baseUrl}/mempool`);
      
      if (response.data.success) {
        const mempool = response.data.mempool;
        console.log(`📦 Total Transactions: ${mempool.totalTransactions}`);
        console.log(`⏳ Pending: ${mempool.pendingTransactions}`);
        console.log(`📏 Max Size: ${mempool.maxSize}`);
        console.log(`📊 Utilization: ${mempool.utilization}%`);
        
        if (mempool.totalTransactions > 0) {
          console.log('\n💡 Transactions are waiting to be mined!');
        } else {
          console.log('\n📭 No transactions in mempool');
        }
      } else {
        console.log('❌ Failed to get mempool info');
      }
    } catch (error) {
      console.error('❌ Error getting mempool info:', error.message);
    }
    
    this.showMainMenu();
  }

  /**
   * Mining block
   */
  async mineBlock() {
    console.log('\n⛏️  === MINE BLOCK ===');
    
    try {
      console.log('⛏️  Mining in progress...');
      console.log('💡 This will process all pending transactions in mempool');
      
      const response = await axios.get(`${this.baseUrl}/mine`);
      
      if (response.data.success) {
        const block = response.data.block;
        console.log('✅ Block mined successfully!');
        console.log(`   Block Index: ${block.index}`);
        console.log(`   Block Hash: ${block.hash.substring(0, 20)}...`);
        console.log(`   Transactions: ${response.data.transactionsMined}`);
        console.log(`   Previous Hash: ${block.previousHash.substring(0, 20)}...`);
        
        if (response.data.mempoolStatus) {
          console.log(`   📊 Mempool: ${response.data.mempoolStatus.pendingTransactions} pending`);
        }
        
        console.log('\n💰 Transaction balances will be updated after mining!');
        console.log('💡 Check balance again to see the changes');
      } else {
        console.log('❌ Mining failed:', response.data.error);
      }
    } catch (error) {
      console.error('❌ Error during mining:', error.message);
    }
    
    this.showMainMenu();
  }

  /**
   * Xem network nodes
   */
  async viewNetworkNodes() {
    console.log('\n🔗 === NETWORK NODES ===');
    
    try {
      const response = await axios.get(`${this.baseUrl}/nodes`);
      
      if (response.data && response.data.length > 0) {
        console.log(`🌐 Total Nodes: ${response.data.length}`);
        response.data.forEach((node, index) => {
          console.log(`${index + 1}. ${node.url} (${node.type})`);
        });
      } else {
        console.log('📭 No network nodes found');
        console.log('💡 Use /nodes/register to add nodes');
      }
    } catch (error) {
      console.error('❌ Error getting network nodes:', error.message);
    }
    
    this.showMainMenu();
  }

  /**
   * Chuyển đổi node
   */
  async switchNode() {
    console.log('\n🔄 === SWITCH NODE ===');
    console.log(`Current node: ${this.baseUrl}`);
    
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
        
        console.log(`🔄 Switching to: ${newUrl}`);
        
        // Test connection to new node
        const oldUrl = this.baseUrl;
        this.baseUrl = newUrl;
        
        try {
          await this.testConnection();
          console.log('✅ Successfully connected to new node!');
          
          // Reload wallets from new node
          await this.loadWallets();
          
          // Clear current wallet selection
          this.currentWallet = null;
          
          console.log('🔄 Node switched successfully!');
          this.showMainMenu();
          
        } catch (error) {
          // Revert to old URL if connection failed
          this.baseUrl = oldUrl;
          console.error('❌ Failed to connect to new node:', error.message);
          console.log(`🔄 Reverted to: ${this.baseUrl}`);
          this.showMainMenu();
        }
        
      } catch (error) {
        console.error('❌ Error switching node:', error.message);
        this.showMainMenu();
      }
    });
  }

  /**
   * Thoát CLI
   */
  exit() {
    console.log('\n👋 Goodbye! Thanks for using VANET Blockchain Wallet CLI');
    this.rl.close();
    process.exit(0);
  }
}

// Khởi động CLI nếu file được chạy trực tiếp
if (require.main === module) {
  const cli = new WalletCLI();
  cli.start();
}

module.exports = WalletCLI;
