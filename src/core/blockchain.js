let sha256 = require('js-sha256')
const { Block } = require('./block')
const { GENESIS_PREVIOUS_HASH } = require('../config/global')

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
                console.log(`✅ Node ${this.nodeId} restored ${this.blocks.length} blocks from storage`)
            } else {
                console.log(`📭 Node ${this.nodeId}: No blocks found in storage, starting fresh`)
            }

            // Khôi phục blockchain state
            const state = await this.storage.loadState()
            if (state) {
                console.log(`✅ Node ${this.nodeId}: Blockchain state restored from storage`)
            }

        } catch (error) {
            console.error(`❌ Error restoring blockchain for node ${this.nodeId}:`, error)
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
            
            console.log(`✅ Node ${this.nodeId}: Blockchain state saved to storage`)

        } catch (error) {
            console.error(`❌ Error saving blockchain for node ${this.nodeId}:`, error)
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
                console.log(`✅ Node ${this.nodeId}: Block ${block.index} saved to storage`)
            }).catch(error => {
                console.error(`❌ Error saving block ${block.index} for node ${this.nodeId}:`, error)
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

        while (!hash.startsWith("000")) {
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
            difficulty: 3,
            currentNonce: this.blocks.length > 0 ? this.blocks[this.blocks.length - 1].nonce : 0,
            blockTimeTarget: 60000,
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
                console.log(`🔄 Node ${this.nodeId}: Peer has ${peerBlocks.length} blocks, I have ${this.blocks.length}`)
                
                // Kiểm tra tính hợp lệ của peer blocks
                if (this.validatePeerBlocks(peerBlocks)) {
                    this.blocks = peerBlocks
                    synced = true
                    console.log(`✅ Node ${this.nodeId}: Synced with peer data`)
                } else {
                    console.log(`⚠️  Node ${this.nodeId}: Peer data validation failed`)
                }
            }
            
            return synced
        } catch (error) {
            console.error(`❌ Error syncing with peer data for node ${this.nodeId}:`, error)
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
            console.error('❌ Error validating peer blocks:', error)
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
                console.log('❌ Block validation failed: Invalid block object');
                return false;
            }

            // Kiểm tra các field bắt buộc
            if (block.index === undefined || !block.previousHash || !block.timestamp) {
                console.log('❌ Block validation failed: Missing required fields (index, previousHash, timestamp)');
                return false;
            }

            // Kiểm tra transactions
            if (!Array.isArray(block.transactions)) {
                console.log('❌ Block validation failed: Transactions must be an array');
                return false;
            }

            // Kiểm tra index
            if (block.index < 0) {
                console.log('❌ Block validation failed: Invalid block index');
                return false;
            }

            // Kiểm tra previousHash format
            if (typeof block.previousHash !== 'string' || block.previousHash.length !== 64) {
                console.log('❌ Block validation failed: Invalid previousHash format');
                return false;
            }

            // Kiểm tra timestamp
            if (typeof block.timestamp !== 'number' || block.timestamp <= 0) {
                console.log('❌ Block validation failed: Invalid timestamp');
                return false;
            }

            console.log(`✅ Block structure validation passed: Block ${block.index}`);
            return true;
        } catch (error) {
            console.error('❌ Error validating block structure:', error);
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
                console.log('❌ Block validation failed: Invalid block object');
                return false;
            }

            // Kiểm tra các field bắt buộc
            if (!block.hash || !block.previousHash || block.index === undefined) {
                console.log('❌ Block validation failed: Missing required fields');
                return false;
            }

            // Kiểm tra genesis block
            if (block.index === 0) {
                if (block.previousHash !== GENESIS_PREVIOUS_HASH) {
                    console.log('❌ Block validation failed: Invalid genesis block previousHash');
                    return false;
                }
            } else {
                // Kiểm tra block không phải genesis
                if (block.index <= 0) {
                    console.log('❌ Block validation failed: Invalid block index');
                    return false;
                }

                // Kiểm tra previousHash có khớp với block trước đó không
                if (this.blocks.length > 0) {
                    const lastBlock = this.blocks[this.blocks.length - 1];
                    if (block.previousHash !== lastBlock.hash) {
                        console.log(`❌ Block validation failed: Previous hash mismatch. Expected: ${lastBlock.hash}, Got: ${block.previousHash}`);
                        return false;
                    }
                    
                    if (block.index !== lastBlock.index + 1) {
                        console.log(`❌ Block validation failed: Index mismatch. Expected: ${lastBlock.index + 1}, Got: ${block.index}`);
                        return false;
                    }
                }
            }

            // Kiểm tra hash có đúng format không (có đủ số 0 ở đầu)
            if (!block.hash.startsWith('0000')) {
                console.log('❌ Block validation failed: Hash does not meet difficulty requirement');
                return false;
            }

            console.log(`✅ Block validation passed: Block ${block.index} (${block.hash.substring(0, 20)}...)`);
            return true;
        } catch (error) {
            console.error('❌ Error validating single block:', error);
            return false;
        }
    }


}

module.exports = Blockchain