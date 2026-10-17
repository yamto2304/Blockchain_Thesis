/**
 * SortedMempool – Time-ordered transaction pool (FIFO by submission timestamp).
 *
 * "Sorted" đề cập đến cơ chế internal: duy trì một sorted array để lấy TX
 * theo thứ tự timestamp ascending (cũ nhất trước — first-in-first-out).
 *
 * KHÔNG có fee-based priority ordering.
 * Để reference trong báo cáo/luận văn: "time-ordered mempool (FIFO by submission timestamp)".
 *
 * Storage: Map<hash, tx> cho O(1) lookup + sortedArray cho O(n) insert.
 */

const { logInfo, logError } = require('../utils/logger');

class SortedMempool {
  constructor() {
    this.transactions = new Map()        // Map để tra cứu nhanh O(1) theo transaction hash
    this.sortedTransactions = []         // Array sắp xếp theo timestamp ASC (cũ nhất trước = FIFO)
    this.storage = null                  // BlockchainStorage instance để lưu/đọc dữ liệu từ file
    this.nodeId = null                   // ID của node sở hữu mempool này
    this.isCommittedTx = null            // (hash) => boolean — 2026-10-17: từ chối giao dịch đã có trên chuỗi

    this.maxSize = 10000                 // Số lượng transaction tối đa trong mempool
    this.cleanupInterval = 60000         // Khoảng thời gian tự động dọn dẹp (60 giây)
    this.maxAge = 3600000                // Tuổi tối đa của transaction trước khi bị xóa (1 giờ)
    this.autoCleanupEnabled = false      // Tắt auto cleanup mặc định để tránh vòng lặp trong test

    this.stats = {
      totalAdded: 0,                     // Tổng số transaction đã thêm vào mempool
      totalRemoved: 0,                   // Tổng số transaction đã xóa khỏi mempool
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
   * Gắn hàm kiểm tra giao dịch đã commit (thường là blockchain.hasTransaction) — 2026-10-17.
   * Giao dịch đã nằm trên chuỗi sẽ không được thêm lại vào mempool (chống phát lại).
   * @param {(hash: string) => boolean} fn
   */
  setCommittedTxChecker(fn) {
    this.isCommittedTx = typeof fn === 'function' ? fn : null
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

      logInfo(`✅ Node ${this.nodeId}: Sorted Mempool restored with ${this.transactions.size} transactions`)
      this.logStats()
    } catch (error) {
      logError(`❌ Error restoring sorted mempool for node ${this.nodeId}:`, error)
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
      logError(`❌ Error saving sorted mempool for node ${this.nodeId}:`, error)
      return false
    }
  }

  /**
   * Thêm transaction vào mempool (internal method)
   */
  async addTransactionInternal(transaction, shouldSave = true) {
    try {
      // Chuẩn hóa transaction: hỗ trợ cả from/to và fromAddress/toAddress
	  const normalizedTx = {
		...transaction,
		from: transaction.from || transaction.fromAddress,
		to: transaction.to || transaction.toAddress,
	  };
	  // Validate transaction
      if (!this.validateTransaction(normalizedTx)) {
        throw new Error('Invalid transaction structure')
      }

      // Check mempool size
      if (this.transactions.size >= this.maxSize) {
        throw new Error('Mempool is full')
      }
	  
	  // Đảm bảo có hash
	  if (!normalizedTx.hash) {
		const crypto = require('crypto');
		normalizedTx.hash = crypto.createHash('sha256')
			.update(`${normalizedTx.from}${normalizedTx.to}${normalizedTx.amount}${Date.now()}`)
			.digest('hex');
	  }

      // Add timestamp nếu chưa có
      if (!normalizedTx.timestamp) {
        normalizedTx.timestamp = Date.now()
      }

      // 2026-10-17: giao dịch đã commit → từ chối (chống phát lại)
      if (this.isCommittedTx && this.isCommittedTx(normalizedTx.hash)) {
        return { success: false, error: 'Transaction already committed' }
      }
      // 2026-10-17: đã có trong mempool → bỏ qua (trước đây sortedTransactions bị chèn bản trùng)
      if (this.transactions.has(normalizedTx.hash)) {
        return {
          success: true,
          duplicate: true,
          message: 'Transaction already in mempool',
          mempoolSize: this.transactions.size,
          timestamp: this.transactions.get(normalizedTx.hash).timestamp
        }
      }

      // Add to Map for quick lookup
      this.transactions.set(normalizedTx.hash, normalizedTx);

      // Add to sorted array theo timestamp (cũ nhất trước)
      const item = {
        transaction: normalizedTx,
        timestamp: normalizedTx.timestamp
      }

      // Insert vào vị trí đúng để duy trì thứ tự (timestamp cũ nhất trước)
      let insertIndex = this.sortedTransactions.length
      for (let i = 0; i < this.sortedTransactions.length; i++) {
        if (this.sortedTransactions[i].timestamp > normalizedTx.timestamp) {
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
        timestamp: normalizedTx.timestamp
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
  async addTransaction(tx) {
    return await this.addTransactionInternal(tx, true)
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
	 * Lấy transactions từ mempool (alias cho getTransactionsForMining)
	 * @param {number} maxTransactions - Số lượng tối đa transactions cần lấy
	 * @returns {Array} Danh sách transactions theo thứ tự FIFO
	 */
	getTransactions(maxTransactions = 100) {
		// Lấy từ đầu sorted array (timestamp cũ nhất trước = FIFO)
		const items = this.sortedTransactions.slice(0, maxTransactions);
		return items.map(item => item.transaction);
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

      logInfo(`✅ Node ${this.nodeId}: Removed ${removedCount} mined transactions from sorted mempool`)
      return removedCount
    } catch (error) {
      logError(`❌ Error removing mined transactions for node ${this.nodeId}:`, error)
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

      logInfo(`✅ Node ${this.nodeId}: Cleaned up ${removedCount} old transactions`)
      return removedCount
    } catch (error) {
      logError(`❌ Error cleaning up sorted mempool for node ${this.nodeId}:`, error)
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

      logInfo(`✅ Node ${this.nodeId}: Sorted Mempool reset`)
      return true
    } catch (error) {
      logError(`❌ Error resetting sorted mempool for node ${this.nodeId}:`, error)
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

    // Support cả two naming conventions: from/to và fromAddress/toAddress
    const from = transaction.from || transaction.fromAddress;
    const to = transaction.to || transaction.toAddress;
    const amount = transaction.amount;

    if (!from || !to || amount === undefined || amount === null) {
        return false;
    }

    // v3.1 (fix O-09): giao dịch hợp đồng (có txType, vd. BATTERY_*) mang amount = 0 — trước đây bị loại
    //   ở đây nên StationNode không đưa được giao dịch pin nào vào mempool (kể cả mempool của chính nó).
    const isContractTx = typeof transaction.txType === 'string' && transaction.txType.length > 0;
    if (!Number.isFinite(amount) || amount < 0 || (!isContractTx && amount === 0)) {
      return false
    }

    return true
  }

  /**
   * Log statistics
   */
  logStats() {
    logInfo(`📊 Sorted Mempool Stats for Node ${this.nodeId}:`)
    logInfo(`   Total: ${this.transactions.size}/${this.maxSize}`)
    logInfo(`   Sorted Array: ${this.sortedTransactions.length}`)
    logInfo(`   Added: ${this.stats.totalAdded}, Removed: ${this.stats.totalRemoved}`)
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
    logInfo(`🗄️  Sorted Mempool storage closed for node ${this.nodeId}`)
  }
}

module.exports = SortedMempool
