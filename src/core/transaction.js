'use strict';

/**
 * Transaction factory.
 *
 * Backward compatible: TX thường chỉ cần { from, to, amount, timestamp, signature }.
 * Stealth TX thêm: { isAnonymous: true, ephemeralPubKey: '...' }
 *
 * Tài liệu: Bashir (2023) "Mastering Blockchain" Chapter 18
 */

/**
 * Tạo transaction object (cả thường lẫn stealth).
 *
 * @param {Object} opts
 * @param {string} opts.from            - Địa chỉ gửi
 * @param {string} opts.to              - Địa chỉ nhận (OTA nếu stealth)
 * @param {number} opts.amount          - Số tiền
 * @param {number} [opts.timestamp]     - Unix timestamp (default: Date.now())
 * @param {string} [opts.signature]     - ECDSA signature (set sau khi ký)
 * @param {string} [opts.hash]          - TX hash (set sau khi ký)
 * @param {string} [opts.nodeId]        - Node tạo TX
 * @param {number} [opts.nonce]         - Nonce
 *
 * === Stealth Address fields (optional) ===
 * @param {boolean} [opts.isAnonymous=false]      - True nếu là stealth TX
 * @param {string}  [opts.ephemeralPubKey=null]   - Ephemeral public key R (hex)
 *
 * @returns {Object} Transaction object
 */
function createTransaction({
  from,
  to,
  amount,
  timestamp = Date.now(),
  signature = null,
  hash = null,
  nodeId = null,
  nonce = null,
  // Stealth Address fields
  isAnonymous = false,
  ephemeralPubKey = null
}) {
  const tx = { from, to, amount, timestamp };

  // === Benchmark / Latency Tracking ===
  // submittedAt: thời điểm TX được gửi vào mempool (set tự động)
  // committedAt: thời điểm TX được commit vào block (set bởi addBlock hoặc _handlePBFTCommit)
  tx.submittedAt = Date.now(); // Timestamp khi TX được tạo/submit
  tx.committedAt = null;       // Null cho đến khi block được commit

  if (signature !== null) tx.signature = signature;
  if (hash !== null) tx.hash = hash;
  if (nodeId !== null) tx.nodeId = nodeId;
  if (nonce !== null) tx.nonce = nonce;

  // Stealth fields — chỉ thêm khi isAnonymous để giữ TX size nhỏ
  if (isAnonymous) {
    tx.isAnonymous = true;
    tx.ephemeralPubKey = ephemeralPubKey;
  }

  return tx;
}

module.exports = { createTransaction };