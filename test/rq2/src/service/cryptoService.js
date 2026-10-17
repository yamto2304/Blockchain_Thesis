const crypto = require('crypto');

class CryptoService {
  constructor() {
    this.algorithm = 'sha256';
    this.signatureAlgorithm = 'SHA256';
    this.curve = 'secp256k1'; // Same curve as Bitcoin
  }

  /**
   * Tạo cặp khóa ECDSA
   * @returns {Object} {publicKey, privateKey}
   */
  generateKeyPair() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: this.curve,
      publicKeyEncoding: {
        type: 'spki',
        format: 'pem'
      },
      privateKeyEncoding: {
        type: 'sec1',
        format: 'pem'
      }
    });

    return { publicKey, privateKey };
  }

  /**
   * Tạo địa chỉ từ public key
   * @param {string} publicKey
   * @returns {string}
   */
  generateAddress(publicKey) {
    return crypto.createHash('sha256').update(publicKey).digest('hex');
  }

  /**
   * Ký transaction với ECDSA (hash-then-sign).
   * transaction.hash phải được tính trước bằng hashTransaction().
   * @param {Object} transaction - Đã có transaction.hash
   * @param {string} privateKey
   * @returns {string} base64 signature
   */
  signTransaction(transaction, privateKey) {
    // Sign trên tx.hash (pre-computed). Fall-back: tính lại nếu chưa có.
    const txHash = transaction.hash || this.hashTransaction(transaction);
    const sign = crypto.createSign(this.signatureAlgorithm);
    sign.update(txHash);
    return sign.sign(privateKey, 'base64');
  }

  /**
   * Xác thực signature với ECDSA (hash-then-sign).
   * Verify trên tx.hash — cùng cách signTransaction ký.
   * @param {Object} transaction - Đã có transaction.hash
   * @param {string} signature
   * @param {string} publicKey
   * @returns {boolean}
   */
  verifyTransaction(transaction, signature, publicKey) {
    const txHash = transaction.hash || this.hashTransaction(transaction);
    const verify = crypto.createVerify(this.signatureAlgorithm);
    verify.update(txHash);
    return verify.verify(publicKey, signature, 'base64');
  }

  /**
   * Hash data
   * @param {string} data
   * @returns {string}
   */
  hash(data) {
    return crypto.createHash(this.algorithm).update(data).digest('hex');
  }

  /**
   * Hash transaction – chỉ hash các content fields.
   * KHÔNG include `signature` — hash là fingerprint của content, stable trước/sau khi ký.
   * Công thức: SHA-256( JSON.stringify({from, to, amount, timestamp [, txType, batteryData]}) )
   *
   * 2026-10-17 fix: giao dịch BatteryNFT có thêm `txType` + `batteryData` trong phần được băm,
   * để chữ ký (ký trên tx.hash) bảo vệ cả payload pin. Trước đây sửa batteryData không làm
   * chữ ký mất hiệu lực. Giao dịch thường (không có txType) giữ nguyên công thức cũ.
   * @param {Object} transaction
   * @returns {string} 64-char hex
   */
  hashTransaction(transaction) {
    const content = {
      from: transaction.from,
      to: transaction.to,
      amount: transaction.amount,
      timestamp: transaction.timestamp
    };
    if (transaction.txType !== undefined) content.txType = transaction.txType;
    if (transaction.batteryData !== undefined) content.batteryData = transaction.batteryData;
    return this.hash(JSON.stringify(content));
  }

  /**
   * Hash block
   * @param {Object} block
   * @returns {string}
   */
  hashBlock(block) {
    const blockData = JSON.stringify({
      index: block.index,
      timestamp: block.timestamp,
      transactions: block.transactions,
      previousHash: block.previousHash,
      nonce: block.nonce
    });
    return this.hash(blockData);
  }

  /**
   * Lấy thông tin về curve và algorithm
   * @returns {Object}
   */
  getCryptoInfo() {
    return {
      algorithm: this.algorithm,
      signatureAlgorithm: this.signatureAlgorithm,
      curve: this.curve,
      description: 'ECDSA with secp256k1 curve (same as Bitcoin)'
    };
  }

  /**
   * Tạo signature cho message tùy ý
   * @param {string} message
   * @param {string} privateKey
   * @returns {string}
   */
  signMessage(message, privateKey) {
    const sign = crypto.createSign(this.signatureAlgorithm);
    sign.update(message);
    return sign.sign(privateKey, 'base64');
  }

  /**
   * Xác thực signature cho message
   * @param {string} message
   * @param {string} signature
   * @param {string} publicKey
   * @returns {boolean}
   */
  verifyMessage(message, signature, publicKey) {
    const verify = crypto.createVerify(this.signatureAlgorithm);
    verify.update(message);
    return verify.verify(publicKey, signature, 'base64');
  }
}

module.exports = CryptoService; 