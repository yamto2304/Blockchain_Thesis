const fs = require('fs').promises
const path = require('path')
const { MINING } = require('../config/global')

/**
 * Blockchain Storage: Quản lý dữ liệu blockchain dựa trên file
 * Mỗi node có storage riêng, phù hợp với kiến trúc P2P
 */
class BlockchainStorage {
  constructor(nodeId) {
    this.nodeId = nodeId
    this.dataPath = path.join(__dirname, `../../data/${nodeId}/`)
    this.blocksFile = path.join(this.dataPath, 'blocks.json')
    this.mempoolFile = path.join(this.dataPath, 'mempool.json')
    this.stateFile = path.join(this.dataPath, 'state.json')
    this.walletsFile = path.join(this.dataPath, 'wallets.json')
    this.nodesFile = path.join(this.dataPath, 'nodes.json')
    
    // Tạo thư mục data nếu chưa có
    this.ensureDataDirectory()
  }

  /**
   * Đảm bảo thư mục data tồn tại
   */
  async ensureDataDirectory() {
    try {
      await fs.mkdir(this.dataPath, { recursive: true })
      console.log(`📁 Data directory created: ${this.dataPath}`)
    } catch (error) {
      console.error('❌ Error creating data directory:', error)
    }
  }

  /**
   * Lưu blocks vào file JSON
   */
  async saveBlocks(blocks) {
    try {
      const data = JSON.stringify(blocks, null, 2)
      await fs.writeFile(this.blocksFile, data, 'utf8')
      return true
    } catch (error) {
      console.error('❌ Error saving blocks:', error)
      return false
    }
  }

  /**
   * Đọc blocks từ file
   */
  async loadBlocks() {
    try {
      const data = await fs.readFile(this.blocksFile, 'utf8')
      return JSON.parse(data)
    } catch (error) {
      // File chưa tồn tại hoặc lỗi, trả về mảng rỗng
      return []
    }
  }

  /**
   * Lưu mempool vào file
   */
  async saveMempool(mempool) {
    try {
      const data = JSON.stringify(Array.from(mempool.entries()), null, 2)
      await fs.writeFile(this.mempoolFile, data, 'utf8')
      return true
    } catch (error) {
      console.error('❌ Error saving mempool:', error)
      return false
    }
  }

  /**
   * Đọc mempool từ file
   */
  async loadMempool() {
    try {
      const data = await fs.readFile(this.mempoolFile, 'utf8')
      const entries = JSON.parse(data)
      return new Map(entries)
    } catch (error) {
      // File chưa tồn tại hoặc lỗi, trả về Map rỗng
      return new Map()
    }
  }

  /**
   * Lưu blockchain state
   */
  async saveState(state) {
    try {
      const data = JSON.stringify(state, null, 2)
      await fs.writeFile(this.stateFile, data, 'utf8')
      return true
    } catch (error) {
      console.error('❌ Error saving state:', error)
      return false
    }
  }

  /**
   * Đọc blockchain state
   */
  async loadState() {
    try {
      const data = await fs.readFile(this.stateFile, 'utf8')
      return JSON.parse(data)
    } catch (error) {
      // Trả về state mặc định nếu file không tồn tại
      return {
        difficulty: MINING.DEFAULT_DIFFICULTY,
        currentNonce: 0,
        blockTimeTarget: MINING.TARGET_BLOCK_TIME,
        totalBlocks: 0,
        totalTransactions: 0,
        lastBlockHash: '',
        lastBlockTimestamp: 0,
        networkVersion: '1.0.0',
        consensusMechanism: 'PoW'
      }
    }
  }

  /**
   * Lưu wallets
   */
  async saveWallets(wallets) {
    try {
      const data = JSON.stringify(wallets, null, 2)
      await fs.writeFile(this.walletsFile, data, 'utf8')
      return true
    } catch (error) {
      console.error('❌ Error saving wallets:', error)
      return false
    }
  }

  /**
   * Đọc wallets
   */
  async loadWallets() {
    try {
      const data = await fs.readFile(this.walletsFile, 'utf8')
      return JSON.parse(data)
    } catch (error) {
      return []
    }
  }

  /**
   * Lưu network nodes
   */
  async saveNodes(nodes) {
    try {
      const data = JSON.stringify(nodes, null, 2)
      await fs.writeFile(this.nodesFile, data, 'utf8')
      return true
    } catch (error) {
      console.error('❌ Error saving nodes:', error)
      return false
    }
  }

  /**
   * Đọc network nodes
   */
  async loadNodes() {
    try {
      const data = await fs.readFile(this.nodesFile, 'utf8')
      return JSON.parse(data)
    } catch (error) {
      return []
    }
  }

  /**
   * Lưu toàn bộ blockchain data
   */
  async saveAll(blockchain, mempool, wallets, nodes) {
    const promises = [
      this.saveBlocks(blockchain.blocks),
      this.saveMempool(mempool),
      this.saveState(blockchain.getState()),
      this.saveWallets(wallets),
      this.saveNodes(nodes)
    ]
    
    try {
      await Promise.all(promises)
      console.log('✅ All blockchain data saved to files')
      return true
    } catch (error) {
      console.error('❌ Error saving all data:', error)
      return false
    }
  }

  /**
   * Backup toàn bộ data
   */
  async backup(backupPath) {
    try {
      const backupDir = path.join(backupPath, `backup-${this.nodeId}-${Date.now()}`)
      await fs.mkdir(backupDir, { recursive: true })
      
      // Copy tất cả files
      const files = [
        { src: this.blocksFile, dest: path.join(backupDir, 'blocks.json') },
        { src: this.mempoolFile, dest: path.join(backupDir, 'mempool.json') },
        { src: this.stateFile, dest: path.join(backupDir, 'state.json') },
        { src: this.walletsFile, dest: path.join(backupDir, 'wallets.json') },
        { src: this.nodesFile, dest: path.join(backupDir, 'nodes.json') }
      ]
      
      for (const file of files) {
        try {
          await fs.copyFile(file.src, file.dest)
        } catch (error) {
          // File có thể không tồn tại, bỏ qua
        }
      }
      
      console.log(`✅ Backup created: ${backupDir}`)
      return backupDir
    } catch (error) {
      console.error('❌ Error creating backup:', error)
      throw error
    }
  }

  /**
   * Xóa toàn bộ data (reset node)
   */
  async clearAll() {
    try {
      const files = [this.blocksFile, this.mempoolFile, this.stateFile, this.walletsFile, this.nodesFile]
      
      for (const file of files) {
        try {
          await fs.unlink(file)
        } catch (error) {
          // File có thể không tồn tại, bỏ qua
        }
      }
      
      console.log('🗑️  All blockchain data cleared')
      return true
    } catch (error) {
      console.error('❌ Error clearing data:', error)
      return false
    }
  }

  /**
   * Lấy thông tin storage
   */
  getStorageInfo() {
    return {
      nodeId: this.nodeId,
      dataPath: this.dataPath,
      files: {
        blocks: this.blocksFile,
        mempool: this.mempoolFile,
        state: this.stateFile,
        wallets: this.walletsFile,
        nodes: this.nodesFile
      }
    }
  }

  /**
   * Lấy wallet theo address
   */
  async getWalletByAddress(address) {
    try {
      const wallets = await this.loadWallets();
      return wallets.find(wallet => wallet.address === address) || null;
    } catch (error) {
      console.error('❌ Error getting wallet by address:', error);
      return null;
    }
  }

  /**
   * Lấy balance của wallet
   */
  async getBalance(address) {
    try {
      const wallets = await this.loadWallets();
      const wallet = wallets.find(w => w.address === address);
      return wallet ? wallet.balance : 0;
    } catch (error) {
      console.error('❌ Error getting balance:', error);
      return 0;
    }
  }

  /**
   * Cập nhật balance của wallet
   */
  async updateBalance(address, newBalance) {
    try {
      const wallets = await this.loadWallets();
      const walletIndex = wallets.findIndex(w => w.address === address);
      
      if (walletIndex !== -1) {
        wallets[walletIndex].balance = newBalance;
        await this.saveWallets(wallets);
        return true;
      }
      return false;
    } catch (error) {
      console.error('❌ Error updating balance:', error);
      return false;
    }
  }

  /**
   * Lưu transaction vào mempool
   */
  async saveToMempool(transaction) {
    try {
      const mempool = await this.loadMempool();
      const txId = transaction.hash || `tx-${Date.now()}`;
      mempool.set(txId, transaction);
      await this.saveMempool(mempool);
      return true;
    } catch (error) {
      console.error('❌ Error saving to mempool:', error);
      return false;
    }
  }
}

module.exports = BlockchainStorage
