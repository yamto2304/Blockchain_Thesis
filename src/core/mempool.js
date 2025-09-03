/**
 * Mempool: Quản lý pool của unconfirmed transactions
 * Sử dụng file storage thay vì database để phù hợp với kiến trúc P2P
 */

class Mempool {
  constructor() {
    this.transactions = new Map()
    this.maxSize = 10000
    this.feeThreshold = 0
    this.storage = null
    this.nodeId = null
  }

  /**
   * Thiết lập storage và node ID
   */
  setStorage(storage, nodeId) {
    this.storage = storage
    this.nodeId = nodeId
  }

  /**
   * Khôi phục mempool từ file storage
   */
  async restoreFromStorage() {
    if (!this.storage) {
      throw new Error('Storage not set')
    }

    try {
      this.transactions = await this.storage.loadMempool()
      console.log(`✅ Node ${this.nodeId}: Mempool restored with ${this.transactions.size} transactions`)
    } catch (error) {
      console.error(`❌ Error restoring mempool for node ${this.nodeId}:`, error)
      this.transactions = new Map()
    }
  }

  /**
   * Lưu mempool vào file storage
   */
  async saveToStorage() {
    if (!this.storage) {
      throw new Error('Storage not set')
    }

    try {
      await this.storage.saveMempool(this.transactions)
      return true
    } catch (error) {
      console.error(`❌ Error saving mempool for node ${this.nodeId}:`, error)
      return false
    }
  }

  /**
   * Thêm transaction vào mempool
   */
  async addTransaction(transaction) {
    try {
      if (this.transactions.size >= this.maxSize) {
        throw new Error('Mempool is full')
      }

      this.transactions.set(transaction.hash, transaction)
      
      // Lưu vào storage
      if (this.storage) {
        await this.saveToStorage()
      }

      return {
        success: true,
        message: 'Transaction added to mempool',
        mempoolSize: this.transactions.size
      }
    } catch (error) {
      return {
        success: false,
        error: error.message
      }
    }
  }

  /**
   * Lấy transactions để mining
   */
  async getTransactionsForMining(maxTransactions = 100) {
    const transactions = Array.from(this.transactions.values())
    
    // Sắp xếp theo fee (nếu có) hoặc timestamp
    transactions.sort((a, b) => {
      if (a.fee && b.fee) {
        return b.fee - a.fee
      }
      return a.timestamp - b.timestamp
    })

    return transactions.slice(0, maxTransactions)
  }

  /**
   * Xóa transactions đã được mining
   */
  async removeMinedTransactions(minedTransactionHashes) {
    try {
      let removedCount = 0
      
      for (const hash of minedTransactionHashes) {
        if (this.transactions.delete(hash)) {
          removedCount++
        }
      }

      // Lưu vào storage
      if (this.storage) {
        await this.saveToStorage()
      }

      console.log(`✅ Node ${this.nodeId}: Removed ${removedCount} mined transactions from mempool`)
      return removedCount
    } catch (error) {
      console.error(`❌ Error removing mined transactions for node ${this.nodeId}:`, error)
      return 0
    }
  }

  /**
   * Lấy thông tin mempool
   */
  async getMempoolInfo() {
    const transactions = {};
    for (const [hash, tx] of this.transactions.entries()) {
      transactions[hash] = tx;
    }
    
    return {
      nodeId: this.nodeId,
      size: this.transactions.size,
      maxSize: this.maxSize,
      feeThreshold: this.feeThreshold,
      transactions: transactions
    }
  }

  /**
   * Lấy kích thước mempool
   */
  async getMempoolSize() {
    return this.transactions.size
  }

  /**
   * Dọn dẹp mempool (xóa transactions cũ)
   */
  async cleanup() {
    try {
      const now = Date.now()
      const maxAge = 24 * 60 * 60 * 1000 // 24 giờ
      let removedCount = 0

      for (const [hash, tx] of this.transactions.entries()) {
        if (now - tx.timestamp > maxAge) {
          this.transactions.delete(hash)
          removedCount++
        }
      }

      // Lưu vào storage
      if (this.storage) {
        await this.saveToStorage()
      }

      console.log(`✅ Node ${this.nodeId}: Cleaned up ${removedCount} old transactions`)
      return removedCount
    } catch (error) {
      console.error(`❌ Error cleaning up mempool for node ${this.nodeId}:`, error)
      return 0
    }
  }

  /**
   * Reset mempool
   */
  async reset() {
    try {
      this.transactions.clear()
      
      // Lưu vào storage
      if (this.storage) {
        await this.saveToStorage()
      }

      console.log(`✅ Node ${this.nodeId}: Mempool reset`)
      return true
    } catch (error) {
      console.error(`❌ Error resetting mempool for node ${this.nodeId}:`, error)
      return false
    }
  }

  /**
   * Đồng bộ với mempool từ peer
   */
  async syncWithPeerMempool(peerMempool) {
    try {
      if (!Array.isArray(peerMempool)) {
        return false
      }

      let syncedCount = 0
      
      for (const peerTx of peerMempool) {
        if (!this.transactions.has(peerTx.hash)) {
          this.transactions.set(peerTx.hash, peerTx)
          syncedCount++
        }
      }

      if (syncedCount > 0) {
        // Lưu vào storage
        if (this.storage) {
          await this.saveToStorage()
        }
        console.log(`✅ Node ${this.nodeId}: Synced ${syncedCount} transactions from peer`)
      }

      return syncedCount > 0
    } catch (error) {
      console.error(`❌ Error syncing with peer mempool for node ${this.nodeId}:`, error)
      return false
    }
  }

  /**
   * Đóng storage connection
   */
  /**
   * Xóa các transactions đã được mine khỏi mempool
   * @param {Array} minedTransactions - Danh sách transactions đã được mine
   * @returns {number} Số lượng transactions đã được xóa
   */
  clearMinedTransactions(minedTransactions) {
    if (!Array.isArray(minedTransactions)) {
      return 0;
    }
    
    let removedCount = 0;
    minedTransactions.forEach(tx => {
      if (this.transactions.has(tx.hash)) {
        this.transactions.delete(tx.hash);
        removedCount++;
        console.log(`🗑️  Node ${this.nodeId}: Removed mined transaction ${tx.hash.substring(0, 20)}... from mempool`);
      }
    });
    
    if (removedCount > 0) {
      console.log(`✅ Node ${this.nodeId}: Total ${removedCount} mined transactions removed from mempool`);
    }
    
    return removedCount;
  }

  close() {
    // Không cần đóng gì với file storage
    console.log(`🗄️  Mempool storage closed for node ${this.nodeId}`)
  }
}

module.exports = Mempool
