let sha256 = require('js-sha256')
const { Block } = require('./block')
const { GENESIS_PREVIOUS_HASH, MINING } = require('../config/global')
const { logInfo, logError } = require('../utils/logger');

const DIFFICULTY = MINING.DEFAULT_DIFFICULTY;
const DIFFICULTY_PREFIX = '0'.repeat(DIFFICULTY);

class Blockchain {

    constructor(genesisBlock = null) {
        this.blocks = []
        this.storage = null
        this.nodeId = null

        if (genesisBlock) {
            this.addBlock(genesisBlock)
        }
    }

    /**
     * Thiết lập storage và node ID
     */
    setStorage(storage, nodeId) {
        this.storage = storage
        this.nodeId = nodeId
    }

    /**
     * Khôi phục blockchain từ file storage
     */
    async restoreFromStorage() {
        if (!this.storage) {
            throw new Error('Storage not set')
        }

        try {
            // Khôi phục blocks
            this.blocks = await this.storage.loadBlocks()

            if (this.blocks.length > 0) {
                logInfo(`✅ Node ${this.nodeId} restored ${this.blocks.length} blocks from storage`)
            } else {
                logInfo(`📭 Node ${this.nodeId}: No blocks found in storage, starting fresh`)
            }

            // Khôi phục blockchain state
            const state = await this.storage.loadState()
            if (state) {
                logInfo(`✅ Node ${this.nodeId}: Blockchain state restored from storage`)
            }

        } catch (error) {
            logError(`❌ Error restoring blockchain for node ${this.nodeId}:`, error)
            throw error
        }
    }

    /**
     * Lưu blockchain state vào file storage
     */
    async saveToStorage() {
        if (!this.storage) {
            throw new Error('Storage not set')
        }

        try {
            // Lưu blocks
            await this.storage.saveBlocks(this.blocks)

            // Lưu blockchain state
            const state = this.getState()
            await this.storage.saveState(state)

            logInfo(`✅ Node ${this.nodeId}: Blockchain state saved to storage`)

        } catch (error) {
            logError(`❌ Error saving blockchain for node ${this.nodeId}:`, error)
            throw error
        }
    }

    addBlock(block) {
        if (this.blocks.length == 0) {
            // Genesis block: previousHash từ config, index = 0
            block.previousHash = GENESIS_PREVIOUS_HASH
            block.index = 0
            block.hash = this.generateHash(block)
        }
        this.blocks.push(block)

        // Lưu block mới vào storage nếu có (chỉ khi không phải là genesis block đã có)
        if (this.storage && this.blocks.length > 1) {
            this.saveToStorage().then(() => {
                logInfo(`✅ Node ${this.nodeId}: Block ${block.index} saved to storage`)
            }).catch(error => {
                logError(`❌ Error saving block ${block.index} for node ${this.nodeId}:`, error)
            })
        }
    }

    getNextBlock(transactions) {
        let block = new Block()
        transactions.forEach(function (transaction) {
            block.addTransaction(transaction)
        })

        let previousBlock = this.getPreviousBlock()
        block.index = this.blocks.length
        block.previousHash = previousBlock.hash
        block.hash = this.generateHash(block)

        return block
    }

    getPreviousBlock() {
        return this.blocks[this.blocks.length - 1]
    }

    generateHash(block) {
        let hash = sha256(block.key)

        while (!hash.startsWith(DIFFICULTY_PREFIX)) {
            block.nonce += 1
            hash = sha256(block.key)
        }

        return hash
    }

    /**
     * Lấy thông tin tổng quan blockchain
     */
    getInfo() {
        return {
            nodeId: this.nodeId,
            totalBlocks: this.blocks.length,
            lastBlockHash: this.blocks.length > 0 ? this.blocks[this.blocks.length - 1].hash : null,
            lastBlockIndex: this.blocks.length > 0 ? this.blocks[this.blocks.length - 1].index : -1,
            genesisBlockHash: this.blocks.length > 0 ? this.blocks[0].hash : null
        }
    }

    /**
     * Lấy blockchain state để lưu trữ
     */
    getState() {
        return {
            difficulty: DIFFICULTY,
            currentNonce: this.blocks.length > 0 ? this.blocks[this.blocks.length - 1].nonce : 0,
            totalBlocks: this.blocks.length,
            totalTransactions: this.blocks.reduce((total, block) => total + (block.transactions ? block.transactions.length : 0), 0),
            lastBlockHash: this.blocks.length > 0 ? this.blocks[this.blocks.length - 1].hash : '',
            lastBlockTimestamp: this.blocks.length > 0 ? this.blocks[this.blocks.length - 1].timestamp : 0,
            networkVersion: '1.0.0',
            consensusMechanism: 'PoW'
        }
    }

    /**
     * Đồng bộ với dữ liệu từ peer
     */
    async syncWithPeerData(peerBlocks, peerMempool) {
        try {
            let synced = false

            // So sánh số lượng blocks
            if (peerBlocks.length > this.blocks.length) {
                logInfo(`🔄 Node ${this.nodeId}: Peer has ${peerBlocks.length} blocks, I have ${this.blocks.length}`)

                // Kiểm tra tính hợp lệ của peer blocks
                if (this.validatePeerBlocks(peerBlocks)) {
                    this.blocks = peerBlocks
                    synced = true
                    logInfo(`✅ Node ${this.nodeId}: Synced with peer data`)
                } else {
                    logInfo(`⚠️  Node ${this.nodeId}: Peer data validation failed`)
                }
            }

            return synced
        } catch (error) {
            logError(`❌ Error syncing with peer data for node ${this.nodeId}:`, error)
            return false
        }
    }

    /**
     * Validate blocks từ peer
     */
    validatePeerBlocks(peerBlocks) {
        try {
            // Kiểm tra cơ bản
            if (!Array.isArray(peerBlocks) || peerBlocks.length === 0) {
                return false
            }

            // Kiểm tra genesis block
            if (peerBlocks[0].index !== 0 || peerBlocks[0].previousHash !== GENESIS_PREVIOUS_HASH) {
                return false
            }

            // Kiểm tra chain integrity
            for (let i = 1; i < peerBlocks.length; i++) {
                const currentBlock = peerBlocks[i]
                const previousBlock = peerBlocks[i - 1]

                if (currentBlock.previousHash !== previousBlock.hash || currentBlock.index !== i) {
                    return false
                }
            }

            return true
        } catch (error) {
            logError('❌ Error validating peer blocks:', error)
            return false
        }
    }

    /**
     * Validate block structure trước khi mine
     * @param {Object} block - Block cần validate
     * @returns {boolean} - True nếu block structure hợp lệ
     */
    validateBlock(block) {
        try {
            // Kiểm tra cơ bản
            if (!block || typeof block !== 'object') {
                logInfo('❌ Block validation failed: Invalid block object');
                return false;
            }

            // Kiểm tra các field bắt buộc
            if (block.index === undefined || !block.previousHash || !block.timestamp) {
                logInfo('❌ Block validation failed: Missing required fields (index, previousHash, timestamp)');
                return false;
            }

            // Kiểm tra transactions
            if (!Array.isArray(block.transactions)) {
                logInfo('❌ Block validation failed: Transactions must be an array');
                return false;
            }

            // Kiểm tra index
            if (block.index < 0) {
                logInfo('❌ Block validation failed: Invalid block index');
                return false;
            }

            // Kiểm tra previousHash format
            if (typeof block.previousHash !== 'string' || block.previousHash.length !== 64) {
                logInfo('❌ Block validation failed: Invalid previousHash format');
                return false;
            }

            // Kiểm tra timestamp
            if (typeof block.timestamp !== 'number' || block.timestamp <= 0) {
                logInfo('❌ Block validation failed: Invalid timestamp');
                return false;
            }

            logInfo(`✅ Block structure validation passed: Block ${block.index}`);
            return true;
        } catch (error) {
            logError('❌ Error validating block structure:', error);
            return false;
        }
    }

    /**
     * Validate một block đơn lẻ từ peer
     * @param {Object} block - Block cần validate
     * @returns {boolean} - True nếu block hợp lệ
     */
    validateSingleBlock(block) {
        try {
            // Kiểm tra cơ bản
            if (!block || typeof block !== 'object') {
                logError('Block validation failed: Invalid block object');
                return false;
            }

            // Kiểm tra các field bắt buộc
            if (!block.hash || !block.previousHash || block.index === undefined) {
                logError('Block validation failed: Missing required fields');
                return false;
            }

            // Kiểm tra genesis block
            if (block.index === 0) {
                if (block.previousHash !== GENESIS_PREVIOUS_HASH) {
                    logError('Block validation failed: Invalid genesis block previousHash');
                    return false;
                }
            } else {
                // Kiểm tra block không phải genesis
                if (block.index <= 0) {
                    logError('Block validation failed: Invalid block index');
                    return false;
                }

                // Kiểm tra previousHash có khớp với block trước đó không
                if (this.blocks.length > 0) {
                    const lastBlock = this.blocks[this.blocks.length - 1];
                    if (block.previousHash !== lastBlock.hash) {
                        logError(`❌ Block validation failed: Previous hash mismatch. Expected: ${lastBlock.hash}, Got: ${block.previousHash}`);
                        return false;
                    }

                    if (block.index !== lastBlock.index + 1) {
                        logError(`❌ Block validation failed: Index mismatch. Expected: ${lastBlock.index + 1}, Got: ${block.index}`);
                        return false;
                    }
                }
            }

            // Kiểm tra hash có đúng format không (có đủ số 0 ở đầu)
            if (!block.hash.startsWith(DIFFICULTY_PREFIX)) {
                logInfo(`❌ Block validation failed: Hash does not meet difficulty requirement (need ${DIFFICULTY} leading zeros)`);
                return false;
            }

            logInfo(`✅ Block validation passed: Block ${block.index} (${block.hash.substring(0, 20)}...)`);
            return true;
        } catch (error) {
            logError('❌ Error validating single block:', error);
            return false;
        }
    }

    /**
     * Tính balance của một địa chỉ dựa trên blockchain đã xác nhận
     * Đây là source of truth duy nhất cho balance – không dùng file JSON
     * @param {string} address - Địa chỉ cần tính balance
     * @returns {number} - Số dư hiện tại
     */
    calculateBalance(address) {
        let balance = 0;
        for (const block of this.blocks) {
            if (!Array.isArray(block.transactions)) continue;
            for (const tx of block.transactions) {
                if (tx.to === address) balance += tx.amount;
                if (tx.from === address) balance -= tx.amount;
            }
        }
        return balance;
    }

    /**
     * Lấy lịch sử giao dịch của một địa chỉ (đã xác nhận)
     * @param {string} address - Địa chỉ cần tra cứu
     * @returns {Array} - Danh sách transactions liên quan đến địa chỉ
     */
    getConfirmedTransactions(address) {
        const result = [];
        for (const block of this.blocks) {
            if (!Array.isArray(block.transactions)) continue;
            for (const tx of block.transactions) {
                if (tx.to === address || tx.from === address) {
                    result.push({ ...tx, blockIndex: block.index, blockHash: block.hash });
                }
            }
        }
        return result;
    }
}

module.exports = Blockchain
