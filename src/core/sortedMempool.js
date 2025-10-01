/**
 * SortedMempool: Mempool sử dụng sorted array với time-based ordering
 * Đơn giản, chỉ dựa trên thời gian
 */

class SortedMempool {
  constructor() {
    this.transactions = new Map()        // Map để tra cứu nhanh O(1) theo transaction hash
    this.sortedTransactions = []         // Array được sắp xếp theo timestamp để duy trì thứ tự FIFO
    this.storage = null                  // BlockchainStorage instance để lưu/đọc dữ liệu từ file
    this.nodeId = null                   // ID của node sở hữu mempool này
    
    this.maxSize = 10000                 // Số lượng transaction tối đa trong mempool
    this.cleanupInterval = 60000         // Khoảng thời gian tự động dọn dẹp (60 giây)
    this.maxAge = 3600000                // Tuổi tối đa của transaction trước khi bị xóa (1 giờ)
    this.autoCleanupEnabled = false       // Tắt auto cleanup mặc định để tránh vòng lặp
    
    this.stats = {
      totalAdded: 0,                     // Tổng số transaction đã thêm vào mempool
      totalRemoved: 0,                    // Tổng số transaction đã xóa khỏi mempool
      expiredCount: 0                    // Số transaction bị xóa do hết hạn
    }

    this.setupAutoCleanup()              // Thiết lập timer tự động dọn dẹp transactions cũ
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
      const transactions = await this.storage.loadMempool()
      
      // Rebuild sorted array từ stored transactions
      this.transactions.clear()
      this.sortedTransactions = []
      
      for (const [hash, transaction] of transactions.entries()) {
        await this.addTransactionInternal(transaction, false) // Không save lại
      }
      
      console.log(`✅ Node ${this.nodeId}: Sorted Mempool restored with ${this.transactions.size} transactions`)
      this.logStats()
    } catch (error) {
      console.error(`❌ Error restoring sorted mempool for node ${this.nodeId}:`, error)
      this.transactions = new Map()
      this.sortedTransactions = []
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
      console.error(`❌ Error saving sorted mempool for node ${this.nodeId}:`, error)
      return false
    }
  }

  /**
   * Thêm transaction vào mempool (internal method)
   */
  async addTransactionInternal(transaction, shouldSave = true) {
    try {
      // Validate transaction
      if (!this.validateTransaction(transaction)) {
        throw new Error('Invalid transaction structure')
      }
      
      // Check mempool size
      if (this.transactions.size >= this.maxSize) {
        throw new Error('Mempool is full')
      }
      
      // Add timestamp nếu chưa có
      if (!transaction.timestamp) {
        transaction.timestamp = Date.now()
      }
      
      // Add to Map for quick lookup
      this.transactions.set(transaction.hash, transaction)
      
      // Add to sorted array theo timestamp (cũ nhất trước)
      const item = {
        transaction: transaction,
        timestamp: transaction.timestamp
      }
      
      // Insert vào vị trí đúng để duy trì thứ tự (timestamp cũ nhất trước)
      let insertIndex = this.sortedTransactions.length
      for (let i = 0; i < this.sortedTransactions.length; i++) {
        if (this.sortedTransactions[i].timestamp > transaction.timestamp) {
          insertIndex = i
          break
        }
      }
      this.sortedTransactions.splice(insertIndex, 0, item)
      
      // Update statistics
      this.stats.totalAdded++
      
      // Save to storage if needed
      if (shouldSave && this.storage) {
        await this.saveToStorage()
      }
      
      return {
        success: true,
        message: 'Transaction added to sorted mempool',
        mempoolSize: this.transactions.size,
        timestamp: transaction.timestamp
      }
    } catch (error) {
      return {
        success: false,
        error: error.message
      }
    }
  }

  /**
   * Thêm transaction vào mempool (public method)
   */
  async addTransaction(transaction) {
    return await this.addTransactionInternal(transaction, true)
  }

  /**
   * Lấy transactions để mining theo thứ tự thời gian (FIFO)
   */
  async getTransactionsForMining(maxTransactions = 100) {
    // Lấy từ đầu sorted array (timestamp cũ nhất trước)
    const items = this.sortedTransactions.slice(0, maxTransactions)
    return items.map(item => item.transaction)
  }

  /**
   * Xóa transactions đã được mining
   */
  async removeMinedTransactions(minedTransactionHashes) {
    try {
      let removedCount = 0
      
      for (const hash of minedTransactionHashes) {
        const transaction = this.transactions.get(hash)
        if (transaction) {
          // Remove from Map
          this.transactions.delete(hash)
          
          // Remove from sorted array
          const index = this.sortedTransactions.findIndex(item => item.transaction.hash === hash)
          if (index !== -1) {
            this.sortedTransactions.splice(index, 1)
          }
          
          removedCount++
          this.stats.totalRemoved++
        }
      }
      
      // Save to storage
      if (this.storage) {
        await this.saveToStorage()
      }
      
      console.log(`✅ Node ${this.nodeId}: Removed ${removedCount} mined transactions from sorted mempool`)
      return removedCount
    } catch (error) {
      console.error(`❌ Error removing mined transactions for node ${this.nodeId}:`, error)
      return 0
    }
  }

  /**
   * Dọn dẹp transactions cũ
   */
  async cleanup() {
    try {
      const now = Date.now()
      let removedCount = 0
      
      // Check all transactions
      for (const [hash, transaction] of this.transactions.entries()) {
        if (now - transaction.timestamp > this.maxAge) {
          // Remove from Map
          this.transactions.delete(hash)
          
          // Remove from sorted array
          const index = this.sortedTransactions.findIndex(item => item.transaction.hash === hash)
          if (index !== -1) {
            this.sortedTransactions.splice(index, 1)
          }
          
          removedCount++
          this.stats.expiredCount++
        }
      }
      
      // Save to storage
      if (this.storage) {
        await this.saveToStorage()
      }
      
      console.log(`✅ Node ${this.nodeId}: Cleaned up ${removedCount} old transactions`)
      return removedCount
    } catch (error) {
      console.error(`❌ Error cleaning up sorted mempool for node ${this.nodeId}:`, error)
      return 0
    }
  }

  /**
   * Lấy thông tin mempool
   */
  async getMempoolInfo() {
    const transactions = {}
    for (const [hash, tx] of this.transactions.entries()) {
      transactions[hash] = tx
    }
    
    return {
      nodeId: this.nodeId,
      size: this.transactions.size,
      maxSize: this.maxSize,
      sortedSize: this.sortedTransactions.length,
      stats: this.stats,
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
   * Reset mempool
   */
  async reset() {
    try {
      this.transactions.clear()
      this.sortedTransactions = []
      
      // Reset stats
      this.stats = {
        totalAdded: 0,
        totalRemoved: 0,
        expiredCount: 0
      }
      
      // Save to storage
      if (this.storage) {
        await this.saveToStorage()
      }
      
      console.log(`✅ Node ${this.nodeId}: Sorted Mempool reset`)
      return true
    } catch (error) {
      console.error(`❌ Error resetting sorted mempool for node ${this.nodeId}:`, error)
      return false
    }
  }

  /**
   * Validate transaction structure
   */
  validateTransaction(transaction) {
    if (!transaction || typeof transaction !== 'object') {
      return false
    }
    
    if (!transaction.from || !transaction.to || !transaction.amount) {
      return false
    }
    
    if (typeof transaction.amount !== 'number' || transaction.amount <= 0) {
      return false
    }
    
    return true
  }

  /**
   * Log statistics
   */
  logStats() {
    console.log(`📊 Sorted Mempool Stats for Node ${this.nodeId}:`)
    console.log(`   Total: ${this.transactions.size}/${this.maxSize}`)
    console.log(`   Sorted Array: ${this.sortedTransactions.length}`)
    console.log(`   Added: ${this.stats.totalAdded}, Removed: ${this.stats.totalRemoved}`)
  }

  /**
   * Setup auto cleanup
   */
  setupAutoCleanup() {
    if (this.autoCleanupEnabled) {
      setInterval(async () => {
        await this.cleanup()
      }, this.cleanupInterval)
    }
  }

  /**
   * Close mempool
   */
  close() {
    console.log(`🗄️  Sorted Mempool storage closed for node ${this.nodeId}`)
  }
}

module.exports = SortedMempool
