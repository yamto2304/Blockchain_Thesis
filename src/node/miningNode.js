const Blockchain = require('../core/blockchain');
const Mempool = require('../core/mempool');
const { Block } = require('../core/block');
const Transaction = require('../core/transaction');
const BlockchainStorage = require('../core/blockchainStorage');
const GossipService = require('../network/broadcast/protocols/gossip/gossipService');
const sha256 = require('js-sha256');
const { MINING, NODE } = require('../config/global');

/**
 * MiningNode: Node chuyên dụng cho mining trong VANET blockchain
 * - Chỉ thực hiện mining, không tham gia giao dịch
 * - Được thiết kế cho các node cố định (không phải phương tiện)
 * - Tối ưu hóa cho việc đào block với PoW consensus
 */
class MiningNode {
    constructor(nodeId, port = 1000) {
        this.nodeId = nodeId;
        this.port = port;
        this.isMining = false;
        this.miningInterval = null;
        this.difficulty = MINING.DEFAULT_DIFFICULTY; // Số lượng số 0 cần thiết ở đầu hash
        this.miningReward = MINING.DEFAULT_REWARD; // Phần thưởng mining
        this.minerAddress = null; // Địa chỉ nhận phần thưởng mining
        
        // Khởi tạo blockchain và mempool
        this.blockchain = new Blockchain();
        this.mempool = new Mempool();
        this.storage = new BlockchainStorage(nodeId);
        
        // Khởi tạo Gossip Service để nhận transactions từ các node khác
        this.gossipService = new GossipService([], {
            retryAttempts: 3,
            retryDelay: 1000,
            heartbeatInterval: 30000,
            selfUrl: `http://localhost:${port}` // Full URL của mining node
        });
        
        // Thiết lập storage cho blockchain và mempool
        this.blockchain.setStorage(this.storage, nodeId);
        this.mempool.setStorage(this.storage, nodeId);
        
        // Thiết lập event listeners cho Gossip Service
        this.setupGossipListeners();
        
        console.log(`⛏️  MiningNode ${nodeId} initialized on port ${port}`);
    }

    /**
     * Thiết lập event listeners cho Gossip Service
     */
    setupGossipListeners() {
        // Lắng nghe transactions mới từ các node khác
        this.gossipService.on('new_transaction', async (transactionData) => {
            try {
                console.log(`🌐 MiningNode ${this.nodeId}: Received transaction from network: ${transactionData.hash?.substring(0, 20)}...`);
                
                // Thêm transaction vào mempool
                this.mempool.addTransaction(transactionData);
                console.log(`📦 MiningNode ${this.nodeId}: Transaction added to mempool`);
                
                // Lưu mempool vào storage
                await this.mempool.saveToStorage();
                
            } catch (error) {
                console.error(`❌ MiningNode ${this.nodeId}: Error processing incoming transaction:`, error);
            }
        });
        
        // Lắng nghe blocks mới từ các node khác
        this.gossipService.on('new_block', async (blockData) => {
            try {
                console.log(`🌐 MiningNode ${this.nodeId}: Received new block from network: ${blockData.hash?.substring(0, 20)}...`);
                
                // Validate và thêm block vào blockchain
                const isValid = this.blockchain.validatePeerBlocks([blockData]);
                if (isValid) {
                    this.blockchain.addBlock(blockData);
                    await this.blockchain.saveToStorage();
                    console.log(`✅ MiningNode ${this.nodeId}: New block added to blockchain`);
                } else {
                    console.log(`❌ MiningNode ${this.nodeId}: Invalid block received, rejecting`);
                }
                
            } catch (error) {
                console.error(`❌ MiningNode ${this.nodeId}: Error processing incoming block:`, error);
            }
        });
        
        // Lắng nghe message_received để xử lý tất cả messages
        this.gossipService.on('message_received', async (message) => {
            try {
                if (message.type === 'NEW_TRANSACTION') {
                    console.log(`🌐 MiningNode ${this.nodeId}: Processing NEW_TRANSACTION message`);
                    
                    // Thêm transaction vào mempool
                    this.mempool.addTransaction(message.data);
                    console.log(`📦 MiningNode ${this.nodeId}: Transaction added to mempool from message`);
                    
                    // Lưu mempool vào storage
                    await this.mempool.saveToStorage();
                }
            } catch (error) {
                console.error(`❌ MiningNode ${this.nodeId}: Error processing message:`, error);
            }
        });
    }

    /**
     * Khởi động mining node
     */
    async start() {
        try {
            // Khôi phục blockchain từ storage
            await this.blockchain.restoreFromStorage();
            
            // Khôi phục mempool từ storage
            await this.mempool.restoreFromStorage();
            
            // Khôi phục difficulty từ storage
            const state = await this.storage.loadState();
            if (state && state.difficulty) {
                this.difficulty = state.difficulty;
                console.log(`⚙️  MiningNode ${this.nodeId}: Difficulty restored from storage: ${this.difficulty}`);
            } else {
                console.log(`⚙️  MiningNode ${this.nodeId}: Using default difficulty: ${this.difficulty}`);
            }
            
            // Khởi động Gossip Service
            await this.gossipService.start();
            console.log(`🌐 MiningNode ${this.nodeId}: Gossip Service started`);
            
            // Thông báo sự tồn tại của mining node đến các peers
            await this.announceMiningNode();
            
            // Kiểm tra và tạo genesis block nếu cần
            if (this.blockchain.blocks.length === 0) {
                console.log(`🆕 Creating genesis block for ${this.nodeId}...`);
                const genesisBlock = new Block();
                this.blockchain.addBlock(genesisBlock);
                await this.blockchain.saveToStorage();
                console.log(`✅ Genesis block created and saved for ${this.nodeId}`);
            }
            
            console.log(`🚀 MiningNode ${this.nodeId} started successfully`);
            console.log(`📊 Blockchain height: ${this.blockchain.blocks.length}`);
            console.log(`📦 Mempool size: ${this.mempool.transactions.length}`);
            console.log(`⚙️  Difficulty: ${this.difficulty}`);
            console.log(`💰 Mining reward: ${this.miningReward} coins`);
            
            return true;
        } catch (error) {
            console.error(`❌ Error starting MiningNode ${this.nodeId}:`, error);
            throw error;
        }
    }

    /**
     * Dừng mining node
     */
    async stop() {
        try {
            this.stopMining();
            
            // Dừng Gossip Service
            if (this.gossipService) {
                await this.gossipService.stop();
                console.log(`🌐 MiningNode ${this.nodeId}: Gossip Service stopped`);
            }
            
            // Lưu trạng thái cuối cùng
            await this.blockchain.saveToStorage();
            await this.mempool.saveToStorage();
            
            console.log(`🛑 MiningNode ${this.nodeId} stopped successfully`);
            return true;
        } catch (error) {
            console.error(`❌ Error stopping MiningNode ${this.nodeId}:`, error);
            throw error;
        }
    }

    /**
     * Thiết lập địa chỉ nhận phần thưởng mining
     * @param {string} address - Địa chỉ ví nhận phần thưởng
     */
    setMinerAddress(address) {
        this.minerAddress = address;
        console.log(`💰 MiningNode ${this.nodeId}: Miner address set to ${address.substring(0, 20)}...`);
    }

    /**
     * Kết nối với các node khác để nhận transactions
     * @param {Array} peerNodes - Danh sách các node peers
     */
    connectToPeers(peerNodes) {
        if (this.gossipService && peerNodes.length > 0) {
            peerNodes.forEach(peer => {
                this.gossipService.addPeer(peer);
            });
            console.log(`🌐 MiningNode ${this.nodeId}: Connected to ${peerNodes.length} peer nodes`);
        }
    }

    /**
     * Lấy Gossip Service instance
     * @returns {GossipService}
     */
    getGossipService() {
        return this.gossipService;
    }

    /**
     * Thông báo sự tồn tại của mining node đến các peers
     */
    async announceMiningNode() {
        try {
            const miningNodeInfo = {
                nodeId: this.nodeId,
                url: `http://localhost:${this.port}`,
                type: 'mining',
                port: this.port,
                capabilities: ['mining', 'block_creation', 'transaction_processing']
            };

            // Tạo PEER_ANNOUNCEMENT message
            const message = {
                type: 'PEER_ANNOUNCEMENT',
                data: {
                    peer: miningNodeInfo,
                    timestamp: Date.now()
                },
                timestamp: Date.now(),
                senderId: this.nodeId
            };

            // Broadcast message đến tất cả peers
            await this.gossipService.broadcast(message);
            console.log(`📢 MiningNode ${this.nodeId}: Announced presence to network`);
            
        } catch (error) {
            console.error(`❌ MiningNode ${this.nodeId}: Error announcing presence:`, error);
        }
    }

    /**
     * Bắt đầu quá trình mining (một lần)
     */
    startMining() {
        if (this.isMining) {
            console.log(`⚠️  MiningNode ${this.nodeId}: Already mining`);
            return;
        }

        if (!this.minerAddress) {
            console.log(`❌ MiningNode ${this.nodeId}: No miner address set`);
            return;
        }

        this.isMining = true;
        console.log(`⛏️  MiningNode ${this.nodeId}: Starting mining with difficulty ${this.difficulty}`);
        
        // Mining một lần duy nhất
        this.mineBlock();
    }

    /**
     * Dừng quá trình mining
     */
    stopMining() {
        if (!this.isMining) {
            return;
        }

        this.isMining = false;
        if (this.miningInterval) {
            clearInterval(this.miningInterval);
            this.miningInterval = null;
        }
        
        console.log(`⛏️  MiningNode ${this.nodeId}: Mining stopped`);
    }

    /**
     * Thực hiện mining một block
     */
    async mineBlock() {
        try {
            // Tạo block mới với transactions từ mempool (có thể rỗng)
            const transactions = Array.from(this.mempool.transactions.values());
            
            // Thêm mining reward transaction chỉ khi có reward
            if (this.miningReward > 0) {
                const rewardTransaction = new Transaction(
                    'system', // Từ hệ thống
                    this.minerAddress, // Đến miner
                    this.miningReward // Số tiền thưởng
                );
                transactions.unshift(rewardTransaction);
                console.log(`💰 MiningNode ${this.nodeId}: Adding mining reward transaction (${this.miningReward} coins)`);
            } else {
                console.log(`⚠️  MiningNode ${this.nodeId}: No mining reward set, skipping reward transaction`);
            }

            // Tạo block mới
            const newBlock = this.blockchain.getNextBlock(transactions);
            
            // Validate block structure trước khi mine
            if (!this.blockchain.validateBlock(newBlock)) {
                console.log(`❌ MiningNode ${this.nodeId}: Block structure validation failed, skipping mining`);
                return;
            }
            
            // Thực hiện PoW mining
            const minedBlock = await this.performProofOfWork(newBlock);
            
            if (minedBlock) {
                // Thêm block vào blockchain
                this.blockchain.addBlock(minedBlock);
                
                // Xóa các transactions đã được mine khỏi mempool
                // Lấy tất cả transactions từ mempool (không bao gồm reward transaction)
                const mempoolTransactions = Array.from(this.mempool.transactions.values());
                this.mempool.clearMinedTransactions(mempoolTransactions);
                console.log(`🧹 MiningNode ${this.nodeId}: Cleared ${mempoolTransactions.length} transactions from mempool`);
                
                console.log(`🎉 MiningNode ${this.nodeId}: Block ${minedBlock.index} mined successfully!`);
                console.log(`🔗 Hash: ${minedBlock.hash}`);
                console.log(`⛏️  Nonce: ${minedBlock.nonce}`);
                console.log(`📊 Transactions: ${minedBlock.transactions.length}`);
                
                // **QUAN TRỌNG: Broadcast block mới đến toàn mạng**
                console.log(`📊 MiningNode ${this.nodeId}: Current peers: ${this.gossipService.getPeers().length}`);
                await this.gossipService.broadcastNewBlock(minedBlock);
                console.log(`🌐 MiningNode ${this.nodeId}: New block broadcasted to network`);
                
                // Lưu trạng thái
                await this.blockchain.saveToStorage();
                await this.mempool.saveToStorage();
                
                // Dừng mining sau khi mine xong một block
                this.isMining = false;
                console.log(`✅ MiningNode ${this.nodeId}: Mining completed, ready for next mining session`);
            } else {
                // Dừng mining nếu không mine được
                this.isMining = false;
                console.log(`⚠️  MiningNode ${this.nodeId}: Mining failed, stopped`);
            }
            
        } catch (error) {
            console.error(`❌ MiningNode ${this.nodeId}: Error mining block:`, error);
        }
    }

    /**
     * Thực hiện Proof of Work
     * @param {Block} block - Block cần mine
     * @returns {Promise<Block>} Block đã được mine
     */
    async performProofOfWork(block) {
        const target = '0'.repeat(this.difficulty);
        let nonce = 0;
        const maxNonce = MINING.MAX_NONCE; // Giới hạn nonce từ config
        
        console.log(`⛏️  MiningNode ${this.nodeId}: Starting PoW with difficulty ${this.difficulty}`);
        
        while (nonce < maxNonce && this.isMining) {
            block.nonce = nonce;
            block.timestamp = Date.now();
            block.hash = this.generateHash(block);
            
            if (block.hash.startsWith(target)) {
                console.log(`✅ MiningNode ${this.nodeId}: Valid hash found after ${nonce} attempts`);
                return block;
            }
            
            nonce++;
            
            // Log tiến độ theo interval từ config
            if (nonce % MINING.NONCE_LOG_INTERVAL === 0) {
                console.log(`⛏️  MiningNode ${this.nodeId}: Tried ${nonce} nonces...`);
            }
        }
        
        if (nonce >= maxNonce) {
            console.log(`⚠️  MiningNode ${this.nodeId}: Max nonce reached, block not mined`);
        }
        
        return null;
    }

    /**
     * Tạo hash cho block
     * @param {Block} block - Block cần hash
     * @returns {string} Hash của block
     */
    generateHash(block) {
        return sha256(block.key);
    }

    /**
     * Thêm transaction vào mempool
     * @param {Transaction} transaction - Transaction cần thêm
     */
    addTransaction(transaction) {
        this.mempool.addTransaction(transaction);
        console.log(`📝 MiningNode ${this.nodeId}: Transaction added to mempool`);
    }

    /**
     * Lấy thông tin trạng thái mining node
     * @returns {Object} Thông tin trạng thái
     */
    getStatus() {
        return {
            nodeId: this.nodeId,
            port: this.port,
            isMining: this.isMining,
            difficulty: this.difficulty,
            miningReward: this.miningReward,
            minerAddress: this.minerAddress,
            blockchainHeight: this.blockchain.blocks.length,
            mempoolSize: this.mempool.transactions.length,
            lastBlockHash: this.blockchain.blocks.length > 0 ? 
                this.blockchain.blocks[this.blockchain.blocks.length - 1].hash : null
        };
    }

    /**
     * Lấy blockchain
     * @returns {Array} Danh sách blocks
     */
    getBlockchain() {
        return this.blockchain.blocks;
    }

    /**
     * Lấy mempool
     * @returns {Array} Danh sách transactions
     */
    getMempool() {
        return this.mempool.transactions;
    }

    /**
     * Thiết lập độ khó mining
     * @param {number} difficulty - Độ khó mới
     */
    setDifficulty(difficulty) {
        this.difficulty = difficulty;
        console.log(`⚙️  MiningNode ${this.nodeId}: Difficulty set to ${difficulty}`);
    }

    /**
     * Thiết lập phần thưởng mining
     * @param {number} reward - Phần thưởng mới
     */
    setMiningReward(reward) {
        this.miningReward = reward;
        console.log(`💰 MiningNode ${this.nodeId}: Mining reward set to ${reward}`);
    }
}

module.exports = MiningNode;
