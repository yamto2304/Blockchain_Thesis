const sha256 = require('js-sha256')
const { getMerkleProof, verifyMerkleProof } = require('./merkle')

class Block {

  constructor(previousHash = "0000000000000000", index = 0) {
    this.index = index
    this.previousHash = previousHash
    this.hash = ""
    this.nonce = 0
    this.transactions = []
    this.timestamp = Date.now()
    this.merkleRoot = this.calculateMerkleRoot()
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
   * Tính toán hash của block
   * @returns {string} Hash của block
   */
  get key() {
    return JSON.stringify(this.transactions) + this.index + this.previousHash + this.nonce + this.timestamp + this.merkleRoot
  }
}

module.exports = { Block }