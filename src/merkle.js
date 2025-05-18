const sha256 = require('js-sha256')

/**
 * Lấy Merkle proof cho một transaction cụ thể
 * @param {Array} transactions - Danh sách transactions
 * @param {number} txIndex - Chỉ số của transaction cần lấy proof
 * @returns {Array} Merkle proof cho transaction
 */
function getMerkleProof(transactions, txIndex) {
  if (txIndex < 0 || txIndex >= transactions.length) return []
  let hashes = transactions.map(tx => sha256(JSON.stringify(tx)))
  let proof = []
  let index = txIndex

  while (hashes.length > 1) {
    let temp = []
    for (let i = 0; i < hashes.length; i += 2) {
      let left = hashes[i]
      let right = (i + 1 < hashes.length) ? hashes[i + 1] : left
      if (i === index || i + 1 === index) {
        if (index % 2 === 0) {
          proof.push({ hash: right, position: 'right' })
        } else {
          proof.push({ hash: left, position: 'left' })
        }
        index = Math.floor(index / 2)
      }
      temp.push(sha256(left + right))
    }
    hashes = temp
  }
  return proof
}

/**
 * Xác thực Merkle proof cho một transaction
 * @param {Object} tx - Transaction cần xác thực
 * @param {Array<{hash: string, position: 'left' | 'right'}>} proof - Merkle proof cho transaction
 * @param {string} merkleRoot - Merkle root của block
 * @returns {boolean} Kết quả xác thực
 */
function verifyMerkleProof(tx, proof, merkleRoot) {
  let hash = sha256(JSON.stringify(tx))
  for (const node of proof) {
    if (node.position === 'right') {
      hash = sha256(hash + node.hash)
    } else {
      hash = sha256(node.hash + hash)
    }
  }
  return hash === merkleRoot
}

module.exports = { getMerkleProof, verifyMerkleProof }
