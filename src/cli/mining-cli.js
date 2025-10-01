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
    console.log('⛏️  === VANET MINING NODE CLI ===');
    console.log(`🔗 Connecting to mining node ${this.nodeId} on port ${this.port}...`);
    
    try {
      // Test connection
      await this.testConnection();
      console.log('✅ Connected to mining node successfully!');
      this.isConnected = true;
      
      // Show main menu
      this.showMainMenu();
      
    } catch (error) {
      console.error('❌ Failed to connect to mining node:', error.message);
      console.log('💡 Make sure mining node is running on the specified port');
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
    console.log('\n📋 === MINING NODE MENU ===');
    console.log('1. 📊 View mining status');
    console.log('2. ⛏️  Start mining');
    console.log('3. 🛑 Stop mining');
    console.log('4. 💰 Set miner address');
    console.log('5. ⚙️  Set mining difficulty');
    console.log('6. 🎁 Set mining reward');
    console.log('7. 📈 View mining stats');
    console.log('8. 🔑 View mining wallet');
    console.log('9. 🚪 Exit');
    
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
        console.log('❌ Invalid option. Please select 1-9.');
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
      
      console.log('\n📊 === MINING STATUS ===');
      console.log(`Node ID: ${status.nodeId}`);
      console.log(`Port: ${status.port}`);
      console.log(`Mining: ${status.isMining ? '🟢 Active' : '🔴 Inactive'}`);
      console.log(`Difficulty: ${status.difficulty}`);
      console.log(`Mining Reward: ${status.miningReward} coins`);
      console.log(`Miner Address: ${status.minerAddress || 'Not set'}`);
      console.log(`Blockchain Height: ${status.blockchainHeight}`);
      console.log(`Mempool Size: ${status.mempoolSize}`);
      console.log(`Last Block Hash: ${status.lastBlockHash ? status.lastBlockHash.substring(0, 20) + '...' : 'None'}`);
      
      // Hiển thị thông tin wallet nếu có
      if (status.minerAddress) {
        try {
          const walletResponse = await axios.get(`${this.baseUrl}/mining/balance`);
          const walletData = walletResponse.data.data;
          console.log(`Miner Balance: ${walletData.balance} coins`);
        } catch (error) {
          console.log(`Miner Balance: Unable to retrieve`);
        }
      }
      
    } catch (error) {
      console.error('❌ Error getting mining status:', error.response?.data?.error || error.message);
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
          
          console.log('✅', response.data.message);
          console.log(`Mining: ${response.data.data.isMining ? '🟢 Active' : '🔴 Inactive'}`);
          console.log(`Miner Address: ${response.data.data.minerAddress}`);
          console.log(`Difficulty: ${response.data.data.difficulty}`);
          
          if (!address.trim()) {
            console.log('💡 Using auto-created mining wallet');
          }
          
        } catch (error) {
          console.error('❌ Error starting mining:', error.response?.data?.error || error.message);
        }
        
        this.showMainMenu();
      });
    } catch (error) {
      console.error('❌ Error:', error.message);
      this.showMainMenu();
    }
  }

  /**
   * Dừng mining
   */
  async stopMining() {
    try {
      const response = await axios.post(`${this.baseUrl}/mining/stop`);
      
      console.log('✅', response.data.message);
      console.log(`Mining: ${response.data.data.isMining ? '🟢 Active' : '🔴 Inactive'}`);
      
    } catch (error) {
      console.error('❌ Error stopping mining:', error.response?.data?.error || error.message);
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
          console.log('❌ Address cannot be empty');
          this.showMainMenu();
          return;
        }
        
        try {
          const response = await axios.post(`${this.baseUrl}/mining/set-miner`, {
            address: address.trim()
          });
          
          console.log('✅', response.data.message);
          console.log(`Miner Address: ${response.data.data.minerAddress}`);
          
        } catch (error) {
          console.error('❌ Error setting miner address:', error.response?.data?.error || error.message);
        }
        
        this.showMainMenu();
      });
    } catch (error) {
      console.error('❌ Error:', error.message);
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
          console.log(`❌ Difficulty must be a number between ${VALIDATION.MIN_DIFFICULTY} and ${VALIDATION.MAX_DIFFICULTY}`);
          this.showMainMenu();
          return;
        }
        
        try {
          const response = await axios.post(`${this.baseUrl}/mining/set-difficulty`, {
            difficulty: diff
          });
          
          console.log('✅', response.data.message);
          console.log(`Difficulty: ${response.data.data.difficulty}`);
          
        } catch (error) {
          console.error('❌ Error setting difficulty:', error.response?.data?.error || error.message);
        }
        
        this.showMainMenu();
      });
    } catch (error) {
      console.error('❌ Error:', error.message);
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
          console.log(`❌ Reward must be a number between ${VALIDATION.MIN_REWARD} and ${VALIDATION.MAX_REWARD}`);
          this.showMainMenu();
          return;
        }
        
        try {
          const response = await axios.post(`${this.baseUrl}/mining/set-reward`, {
            reward: rewardAmount
          });
          
          console.log('✅', response.data.message);
          console.log(`Mining Reward: ${response.data.data.miningReward} coins`);
          
        } catch (error) {
          console.error('❌ Error setting reward:', error.response?.data?.error || error.message);
        }
        
        this.showMainMenu();
      });
    } catch (error) {
      console.error('❌ Error:', error.message);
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
      
      console.log('\n📈 === MINING STATISTICS ===');
      console.log(`Blockchain Height: ${stats.blockchainHeight}`);
      console.log(`Total Transactions: ${stats.totalTransactions}`);
      console.log(`Pending Transactions: ${stats.pendingTransactions}`);
      console.log(`Total Mining Rewards: ${stats.totalMiningRewards} coins`);
      console.log(`Mining Status: ${stats.isMining ? '🟢 Active' : '🔴 Inactive'}`);
      console.log(`Difficulty: ${stats.difficulty}`);
      console.log(`Mining Reward: ${stats.miningReward} coins`);
      console.log(`Miner Address: ${stats.minerAddress || 'Not set'}`);
      console.log(`Miner Balance: ${stats.minerBalance || 0} coins`);
      console.log(`Has Wallet: ${stats.hasWallet ? '✅ Yes' : '❌ No'}`);
      
    } catch (error) {
      console.error('❌ Error getting mining stats:', error.response?.data?.error || error.message);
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
        console.log('\n🔑 === MINING WALLET INFO ===');
        console.log(`Wallet Name: ${wallet.name}`);
        console.log(`Address: ${wallet.address}`);
        console.log(`Public Key: ${wallet.publicKey.substring(0, 20)}...`);
        console.log(`Balance: ${wallet.balance} coins`);
        console.log(`Created At: ${wallet.createdAt}`);
        console.log(`Node ID: ${walletData.nodeId}`);
      } else {
        console.log('\n❌ No mining wallet found');
        console.log('💡 The mining node will automatically create a wallet when needed');
      }
      
    } catch (error) {
      console.error('❌ Error getting mining wallet:', error.response?.data?.error || error.message);
    }
    
    this.showMainMenu();
  }



  /**
   * Thoát CLI
   */
  exit() {
    console.log('\n👋 Goodbye! Mining node CLI closed.');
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
  cli.start().catch(console.error);
}

module.exports = MiningCLI;
