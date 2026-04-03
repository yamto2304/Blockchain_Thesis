'use strict';

/**
 * Shared PBFT block hash utility.
 *
 * Đây là single source of truth cho việc tính SHA-256 digest của một PBFT block.
 * Cả PBFTService (ký/verify consensus messages) và Blockchain (validatePeerBlocksPBFT)
 * đều phải dùng hàm này để đảm bảo nhất quán.
 *
 * Lưu ý:
 *   - CHỈ dùng cho PBFT blocks (index > 0).
 *   - Genesis block (index = 0) vẫn dùng generateHash() (PoW path) vì không có PBFT fields.
 *   - Field order trong JSON.stringify phải giữ cố định — thay đổi thứ tự sẽ
 *     tạo ra hash khác và phá vỡ signature verification toàn bộ mạng.
 *
 * @module utils/blockHash
 */

const crypto = require('crypto');

/**
 * Tính SHA-256 digest của PBFT block data.
 *
 * Fields được hash (theo thứ tự cố định):
 *   index, previousHash, merkleRoot, timestamp, transactions,
 *   weightSnapshot, weightSnapshotHeight
 *
 * ★ Fix A: weightSnapshot + weightSnapshotHeight tham gia vào hash.
 * Hệ quả: nếu Primary fake weightSnapshot, block.hash sẽ không khớp
 * → tất cả validators reject block tại onPrePrepare() hash verification.
 * Null-safe: backward compatible với blocks cũ (không có snapshot field).
 *
 * @param {Object} block
 * @param {number}   block.index
 * @param {string}   block.previousHash
 * @param {string}   [block.merkleRoot]
 * @param {number}   block.timestamp
 * @param {Array}    block.transactions
 * @param {Object|null} [block.weightSnapshot]         - ★ Fix A: CS weights tại propose time
 * @param {number|null} [block.weightSnapshotHeight]   - ★ Fix A: Block height của snapshot
 * @returns {string} hex digest (64 chars)
 */
function computeBlockHash(block) {
    const data = JSON.stringify({
        index:               block.index,
        previousHash:        block.previousHash,
        merkleRoot:          block.merkleRoot ?? '',
        timestamp:           block.timestamp,
        transactions:        block.transactions ?? [],
        weightSnapshot:      block.weightSnapshot      ?? null,  // ★ Fix A
        weightSnapshotHeight: block.weightSnapshotHeight ?? null, // ★ Fix A
    });
    return crypto.createHash('sha256').update(data).digest('hex');
}

module.exports = { computeBlockHash };
