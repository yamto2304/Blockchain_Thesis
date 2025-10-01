#!/usr/bin/env node

/**
 * Mining Node CLI Interface
 * Giao diện terminal để quản lý mining node
 * 
 * Usage: node src/cli/mining-cli.js [nodeId] [port]
 */

const readline = require('readline');
const axios = require('axios');
const { MINING_PORT, NODE, VALIDATION } = require('../config/global');
const { logInfo, logError } = require('../utils/logger');

class MiningCLI {
  constructor(nodeId = NODE.DEFAULT_MINING_NODE_ID, port = MINING_PORT) {
    this.nodeId = nodeId;
    this.port = port;
    this.baseUrl = `http://localhost:${port}`;
    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });
    
    this.isConnected = false;
  }

  /**
   * Khởi động CLI
   */
  async start() {
    logInfo('⛏️  === VANET MINING NODE CLI ===');
    logInfo(`🔗 Connecting to mining node ${this.nodeId} on port ${this.port}...`);
    
    try {
      // Test connection
      await this.testConnection();
      logInfo('✅ Connected to mining node successfully!');
      this.isConnected = true;
      
      // Show main menu
      this.showMainMenu();
      
    } catch (error) {
      logError('❌ Failed to connect to mining node:', error.message);
      logInfo('💡 Make sure mining node is running on the specified port');
      process.exit(1);
    }
  }

  /**
   * Test kết nối với mining node
   */
  async testConnection() {
    try {
      const response = await axios.get(`${this.baseUrl}/mining/status`);
      if (response.status === 200) {
        return true;
      }
    } catch (error) {
      throw new Error('Mining node not accessible');
    }
  }

  /**
   * Hiển thị menu chính
   */
  showMainMenu() {
    logInfo('\n📋 === MINING NODE MENU ===');
    logInfo('1. 📊 View mining status');
    logInfo('2. ⛏️  Start mining');
    logInfo('3. 🛑 Stop mining');
    logInfo('4. 💰 Set miner address');
    logInfo('5. ⚙️  Set mining difficulty');
    logInfo('6. 🎁 Set mining reward');
    logInfo('7. 📈 View mining stats');
    logInfo('8. 🔑 View mining wallet');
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
        await this.viewMiningStatus();
        break;
      case '2':
        await this.startMining();
        break;
      case '3':
        await this.stopMining();
        break;
      case '4':
        await this.setMinerAddress();
        break;
      case '5':
        await this.setMiningDifficulty();
        break;
      case '6':
        await this.setMiningReward();
        break;
      case '7':
        await this.viewMiningStats();
        break;
      case '8':
        await this.viewMiningWallet();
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
   * Xem trạng thái mining
   */
  async viewMiningStatus() {
    try {
      const response = await axios.get(`${this.baseUrl}/mining/status`);
      const status = response.data.data;
      
      logInfo('\n📊 === MINING STATUS ===');
      logInfo(`Node ID: ${status.nodeId}`);
      logInfo(`Port: ${status.port}`);
      logInfo(`Mining: ${status.isMining ? '🟢 Active' : '🔴 Inactive'}`);
      logInfo(`Difficulty: ${status.difficulty}`);
      logInfo(`Mining Reward: ${status.miningReward} coins`);
      logInfo(`Miner Address: ${status.minerAddress || 'Not set'}`);
      logInfo(`Blockchain Height: ${status.blockchainHeight}`);
      logInfo(`Mempool Size: ${status.mempoolSize}`);
      logInfo(`Last Block Hash: ${status.lastBlockHash ? status.lastBlockHash.substring(0, 20) + '...' : 'None'}`);
      
      // Hiển thị thông tin wallet nếu có
      if (status.minerAddress) {
        try {
          const walletResponse = await axios.get(`${this.baseUrl}/mining/balance`);
          const walletData = walletResponse.data.data;
          logInfo(`Miner Balance: ${walletData.balance} coins`);
        } catch (error) {
          logInfo(`Miner Balance: Unable to retrieve`);
        }
      }
      
    } catch (error) {
      logError('❌ Error getting mining status:', error.response?.data?.error || error.message);
    }
    
    this.showMainMenu();
  }

  /**
   * Bắt đầu mining
   */
  async startMining() {
    try {
      this.rl.question('Enter miner address (optional, press Enter to use auto-created wallet): ', async (address) => {
        try {
          const requestData = address.trim() ? { minerAddress: address.trim() } : {};
          const response = await axios.post(`${this.baseUrl}/mining/start`, requestData);
          
          logInfo('✅', response.data.message);
          logInfo(`Mining: ${response.data.data.isMining ? '🟢 Active' : '🔴 Inactive'}`);
          logInfo(`Miner Address: ${response.data.data.minerAddress}`);
          logInfo(`Difficulty: ${response.data.data.difficulty}`);
          
          if (!address.trim()) {
            logInfo('💡 Using auto-created mining wallet');
          }
          
        } catch (error) {
          logError('❌ Error starting mining:', error.response?.data?.error || error.message);
        }
        
        this.showMainMenu();
      });
    } catch (error) {
      logError('❌ Error:', error.message);
      this.showMainMenu();
    }
  }

  /**
   * Dừng mining
   */
  async stopMining() {
    try {
      const response = await axios.post(`${this.baseUrl}/mining/stop`);
      
      logInfo('✅', response.data.message);
      logInfo(`Mining: ${response.data.data.isMining ? '🟢 Active' : '🔴 Inactive'}`);
      
    } catch (error) {
      logError('❌ Error stopping mining:', error.response?.data?.error || error.message);
    }
    
    this.showMainMenu();
  }

  /**
   * Thiết lập địa chỉ miner
   */
  async setMinerAddress() {
    try {
      this.rl.question('Enter miner address: ', async (address) => {
        if (!address.trim()) {
          logInfo('❌ Address cannot be empty');
          this.showMainMenu();
          return;
        }
        
        try {
          const response = await axios.post(`${this.baseUrl}/mining/set-miner`, {
            address: address.trim()
          });
          
          logInfo('✅', response.data.message);
          logInfo(`Miner Address: ${response.data.data.minerAddress}`);
          
        } catch (error) {
          logError('❌ Error setting miner address:', error.response?.data?.error || error.message);
        }
        
        this.showMainMenu();
      });
    } catch (error) {
      logError('❌ Error:', error.message);
      this.showMainMenu();
    }
  }

  /**
   * Thiết lập độ khó mining
   */
  async setMiningDifficulty() {
    try {
      this.rl.question(`Enter mining difficulty (${VALIDATION.MIN_DIFFICULTY}-${VALIDATION.MAX_DIFFICULTY}): `, async (difficulty) => {
        const diff = parseInt(difficulty);
        
        if (isNaN(diff) || diff < VALIDATION.MIN_DIFFICULTY || diff > VALIDATION.MAX_DIFFICULTY) {
          logInfo(`❌ Difficulty must be a number between ${VALIDATION.MIN_DIFFICULTY} and ${VALIDATION.MAX_DIFFICULTY}`);
          this.showMainMenu();
          return;
        }
        
        try {
          const response = await axios.post(`${this.baseUrl}/mining/set-difficulty`, {
            difficulty: diff
          });
          
          logInfo('✅', response.data.message);
          logInfo(`Difficulty: ${response.data.data.difficulty}`);
          
        } catch (error) {
          logError('❌ Error setting difficulty:', error.response?.data?.error || error.message);
        }
        
        this.showMainMenu();
      });
    } catch (error) {
      logError('❌ Error:', error.message);
      this.showMainMenu();
    }
  }

  /**
   * Thiết lập phần thưởng mining
   */
  async setMiningReward() {
    try {
      this.rl.question(`Enter mining reward (${VALIDATION.MIN_REWARD}-${VALIDATION.MAX_REWARD}): `, async (reward) => {
        const rewardAmount = parseFloat(reward);
        
        if (isNaN(rewardAmount) || rewardAmount < VALIDATION.MIN_REWARD || rewardAmount > VALIDATION.MAX_REWARD) {
          logInfo(`❌ Reward must be a number between ${VALIDATION.MIN_REWARD} and ${VALIDATION.MAX_REWARD}`);
          this.showMainMenu();
          return;
        }
        
        try {
          const response = await axios.post(`${this.baseUrl}/mining/set-reward`, {
            reward: rewardAmount
          });
          
          logInfo('✅', response.data.message);
          logInfo(`Mining Reward: ${response.data.data.miningReward} coins`);
          
        } catch (error) {
          logError('❌ Error setting reward:', error.response?.data?.error || error.message);
        }
        
        this.showMainMenu();
      });
    } catch (error) {
      logError('❌ Error:', error.message);
      this.showMainMenu();
    }
  }



  /**
   * Xem thống kê mining
   */
  async viewMiningStats() {
    try {
      const response = await axios.get(`${this.baseUrl}/mining/stats`);
      const stats = response.data.data;
      
      logInfo('\n📈 === MINING STATISTICS ===');
      logInfo(`Blockchain Height: ${stats.blockchainHeight}`);
      logInfo(`Total Transactions: ${stats.totalTransactions}`);
      logInfo(`Pending Transactions: ${stats.pendingTransactions}`);
      logInfo(`Total Mining Rewards: ${stats.totalMiningRewards} coins`);
      logInfo(`Mining Status: ${stats.isMining ? '🟢 Active' : '🔴 Inactive'}`);
      logInfo(`Difficulty: ${stats.difficulty}`);
      logInfo(`Mining Reward: ${stats.miningReward} coins`);
      logInfo(`Miner Address: ${stats.minerAddress || 'Not set'}`);
      logInfo(`Miner Balance: ${stats.minerBalance || 0} coins`);
      logInfo(`Has Wallet: ${stats.hasWallet ? '✅ Yes' : '❌ No'}`);
      
    } catch (error) {
      logError('❌ Error getting mining stats:', error.response?.data?.error || error.message);
    }
    
    this.showMainMenu();
  }

  /**
   * Xem thông tin wallet của mining node
   */
  async viewMiningWallet() {
    try {
      const response = await axios.get(`${this.baseUrl}/mining/wallet`);
      const walletData = response.data.data;
      
      if (walletData.success) {
        const wallet = walletData.wallet;
        logInfo('\n🔑 === MINING WALLET INFO ===');
        logInfo(`Wallet Name: ${wallet.name}`);
        logInfo(`Address: ${wallet.address}`);
        logInfo(`Public Key: ${wallet.publicKey.substring(0, 20)}...`);
        logInfo(`Balance: ${wallet.balance} coins`);
        logInfo(`Created At: ${wallet.createdAt}`);
        logInfo(`Node ID: ${walletData.nodeId}`);
      } else {
        logInfo('\n❌ No mining wallet found');
        logInfo('💡 The mining node will automatically create a wallet when needed');
      }
      
    } catch (error) {
      logError('❌ Error getting mining wallet:', error.response?.data?.error || error.message);
    }
    
    this.showMainMenu();
  }



  /**
   * Thoát CLI
   */
  exit() {
    logInfo('\n👋 Goodbye! Mining node CLI closed.');
    this.rl.close();
    process.exit(0);
  }
}

// Khởi động CLI nếu file được chạy trực tiếp
if (require.main === module) {
  const args = process.argv.slice(2);
  const nodeId = args[0] || NODE.DEFAULT_MINING_NODE_ID;
  const port = parseInt(args[1]) || MINING_PORT;
  
  const cli = new MiningCLI(nodeId, port);
  cli.start().catch(logError);
}

module.exports = MiningCLI;
