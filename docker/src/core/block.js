const sha256 = require('js-sha256')
const { getMerkleProof, verifyMerkleProof } = require('./merkle')

class Block {
  constructor(previousHash = "0000000000000000", index = 0) {
    this.index = index
    this.previousHash = previousHash
    this.hash = ""

    /**
     * @deprecated nonce chỉ dùng trong PoW (đã deprecated, sẽ xoá khi chuyển hẳn sang PBFT)
     * Giữ lại để backward-compat với genesis block và 78 tests cũ
     */
    this.nonce = 0

    this.transactions = []
    this.timestamp = Date.now()
    this.merkleRoot = this.calculateMerkleRoot()

    // ── PBFT Consensus Fields ──────────────────────────────────────────────
    // Chỉ set khi block được tạo qua PBFT (null = PoW block)
    this.view = null          // View number (round) của PBFT khi proposing
    this.sequence = null      // Sequence number trong view đó
    this.proposer = null      // nodeId của Primary node đề xuất block này
    this.commitProofs = []    // Array of { nodeId, signature } – 2f+1 COMMIT sigs

    // ── Execution Layer Fields (v2.4) ──────────────────────────────────────
    // Set bởi ExecutionEngine.finalizeBlock() SAU khi consensus commit.
    // Không tham gia vào computeBlockHash() — đây là post-execution metadata.
    this.appHash = null       // sha256(sorted battery state) sau mỗi finalizeBlock()
    // ──────────────────────────────────────────────────────────────────────
  }

  /**
   * Tính toán Merkle root từ danh sách transactions
   * @returns {string} Merkle root của block
   */
  calculateMerkleRoot() {
    let hashes = this.transactions.map(tx => sha256(JSON.stringify(tx)))
    if (hashes.length === 0) return ''
    while (hashes.length > 1) {
      let temp = []
      for (let i = 0; i < hashes.length; i += 2) {
        if (i + 1 < hashes.length) {
          temp.push(sha256(hashes[i] + hashes[i + 1]))
        } else {
          temp.push(hashes[i])
        }
      }
      hashes = temp
    }
    return hashes[0]
  }

  /**
   * Cập nhật Merkle root khi có sự thay đổi trong danh sách transactions
   * @returns {void}
   */
  updateMerkleRoot() {
    this.merkleRoot = this.calculateMerkleRoot()
  }

  /**
   * Lấy Merkle proof cho một transaction cụ thể
   * @param {Array} transactions - Danh sách transactions
   * @param {number} txIndex - Chỉ số của transaction cần lấy proof
   * @returns {Array} Merkle proof cho transaction
   */
  getMerkleProof(txIndex) {
    return getMerkleProof(this.transactions, txIndex)
  }

  /**
   * Xác thực Merkle proof cho một transaction
   * @param {Object} tx - Transaction cần xác thực
   * @param {Array<{hash: string, position: 'left' | 'right'}>} proof - Merkle proof cho transaction
   * @param {string} merkleRoot - Merkle root của block
   * @returns {boolean} Kết quả xác thực
   */
  verifyMerkleProof(tx, proof, merkleRoot) {
    return verifyMerkleProof(tx, proof, merkleRoot)
  }


  /**
   * Thêm một transaction mới vào block và cập nhật Merkle root
   * @param {Object} transaction - Transaction cần thêm vào block
   */
  addTransaction(transaction) {
    this.transactions.push(transaction)
    this.updateMerkleRoot()
  }

  /**
   * Thiết lập danh sách transactions mới và cập nhật Merkle root
   * @param {Array} transactions - Danh sách transactions mới
   */
  setTransactions(transactions) {
    this.transactions = transactions
    this.updateMerkleRoot()
  }

  /**
   * Tính toán hash của block.
   * Hash bao gồm PBFT fields khi đây là PBFT block (view !== null).
   * @returns {string} Chuỗi dữ liệu để hash
   */
  get key() {
    const pbftSuffix = this.view !== null
      ? `|view=${this.view}|seq=${this.sequence}|proposer=${this.proposer}`
      : '' // PoW block: không thêm PBFT suffix
    return JSON.stringify(this.transactions) + this.index + this.previousHash + this.nonce + this.timestamp + this.merkleRoot + pbftSuffix
  }
}

module.exports = { Block }