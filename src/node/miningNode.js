const express = require('express');
const Blockchain = require('../core/blockchain');
const BlockchainStorage = require('../core/blockchainStorage');
const SortedMempool = require('../core/sortedMempool');
const { Block } = require('../core/block');
const Transaction = require('../core/transaction');
const GossipService = require('../network/broadcast/protocols/gossip/gossipService');
const WalletService = require('../service/walletService');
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
        
        // Khởi tạo Express app
        this.app = express();
        this.server = null;
        
        // Khởi tạo blockchain và mempool
        this.blockchain = new Blockchain();
        this.mempool = new SortedMempool();
        this.storage = new BlockchainStorage(nodeId);
        
        // Khởi tạo WalletService cho mining node
        this.walletService = new WalletService(nodeId, this.mempool);
        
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
        
        // Thiết lập API routes
        this.setupApiRoutes();
        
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
        
        // Lắng nghe message_received để xử lý NEW_TRANSACTION messages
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
        
        
        // Lắng nghe peer announcement để tự động kết nối với regular nodes
        this.gossipService.on('peer_announced', async (peer) => {
            try {
                console.log(`🌐 MiningNode ${this.nodeId}: New peer announced: ${peer.nodeId} (${peer.type})`);
                
                // Nếu là regular node, tự động kết nối ngược lại
                if (peer.type === 'regular') {
                    console.log(`🔗 MiningNode ${this.nodeId}: Auto-connecting to regular node ${peer.nodeId}`);
                    
                    // Thêm peer vào danh sách peers của mining node
                    this.gossipService.addPeer(peer);
                    
                    // Gửi lại PEER_ANNOUNCEMENT của mining node cho regular node
                    await this.announceMiningNode();
                    
                    console.log(`✅ MiningNode ${this.nodeId}: Successfully connected to regular node ${peer.nodeId}`);
                }
            } catch (error) {
                console.error(`❌ MiningNode ${this.nodeId}: Error connecting to new peer:`, error);
            }
        });
    }

    /**
     * Thiết lập API routes cho mining node
     */
    setupApiRoutes() {
        // Middleware
        this.app.use(express.json());
        
        // Mining status endpoint
        this.app.get('/mining/status', (req, res) => {
            try {
                const status = this.getStatus();
                res.json({
                    success: true,
                    data: status
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Start mining endpoint
        this.app.post('/mining/start', (req, res) => {
            try {
                const { minerAddress } = req.body;
                
                if (minerAddress) {
                    this.setMinerAddress(minerAddress);
                }
                
                this.startMining();
                
                res.json({
                    success: true,
                    message: 'Mining started successfully',
                    data: this.getStatus()
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Stop mining endpoint
        this.app.post('/mining/stop', (req, res) => {
            try {
                this.stopMining();
                
                res.json({
                    success: true,
                    message: 'Mining stopped successfully',
                    data: this.getStatus()
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Set miner address endpoint
        this.app.post('/mining/set-miner', (req, res) => {
            try {
                const { address } = req.body;
                
                if (!address) {
                    return res.status(400).json({
                        success: false,
                        error: 'Address is required'
                    });
                }
                
                this.setMinerAddress(address);
                
                res.json({
                    success: true,
                    message: 'Miner address set successfully',
                    data: this.getStatus()
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Set difficulty endpoint
        this.app.post('/mining/set-difficulty', (req, res) => {
            try {
                const { difficulty } = req.body;
                
                if (typeof difficulty !== 'number' || difficulty < 1 || difficulty > 10) {
                    return res.status(400).json({
                        success: false,
                        error: 'Difficulty must be a number between 1 and 10'
                    });
                }
                
                this.setDifficulty(difficulty);
                
                res.json({
                    success: true,
                    message: 'Difficulty set successfully',
                    data: this.getStatus()
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Set mining reward endpoint
        this.app.post('/mining/set-reward', (req, res) => {
            try {
                const { reward } = req.body;
                
                if (typeof reward !== 'number' || reward < 0) {
                    return res.status(400).json({
                        success: false,
                        error: 'Reward must be a positive number'
                    });
                }
                
                this.setMiningReward(reward);
                
                res.json({
                    success: true,
                    message: 'Mining reward set successfully',
                    data: this.getStatus()
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Mining stats endpoint
        this.app.get('/mining/stats', async (req, res) => {
            try {
                const miningBalance = await this.getMiningBalance();
                const stats = {
                    blockchainHeight: this.blockchain.blocks.length,
                    totalTransactions: this.blockchain.blocks.reduce((total, block) => total + block.transactions.length, 0),
                    pendingTransactions: this.mempool.transactions.size,
                    totalMiningRewards: this.blockchain.blocks.reduce((total, block) => {
                        return total + block.transactions.filter(tx => tx.from === 'system').reduce((sum, tx) => sum + tx.amount, 0);
                    }, 0),
                    isMining: this.isMining,
                    difficulty: this.difficulty,
                    miningReward: this.miningReward,
                    minerAddress: this.minerAddress,
                    minerBalance: miningBalance,
                    hasWallet: !!this.minerAddress
                };
                
                res.json({
                    success: true,
                    data: stats
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Blockchain info endpoint (for peer sync)
        this.app.get('/blockchain/info', (req, res) => {
            try {
                const info = {
                    nodeId: this.nodeId,
                    port: this.port,
                    totalBlocks: this.blockchain.blocks.length,
                    blockchainHeight: this.blockchain.blocks.length,
                    lastBlockHash: this.blockchain.blocks.length > 0 ? 
                        this.blockchain.blocks[this.blockchain.blocks.length - 1].hash : null,
                    lastBlockIndex: this.blockchain.blocks.length > 0 ? 
                        this.blockchain.blocks[this.blockchain.blocks.length - 1].index : -1
                };
                
                res.json({
                    success: true,
                    blockchain: info  // GossipService expect 'blockchain' field
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Blockchain blocks endpoint (for peer sync)
        this.app.get('/blockchain/blocks', (req, res) => {
            try {
                res.json({
                    success: true,
                    data: this.blockchain.blocks
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Mempool endpoint (for peer sync) - tương thích với GossipService
        this.app.get('/mempool', (req, res) => {
            try {
                const transactions = Array.from(this.mempool.transactions.values());
                res.json({
                    success: true,
                    mempool: {
                        transactions: transactions,
                        size: transactions.length
                    }
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Mempool info endpoint (for detailed info)
        this.app.get('/mempool/info', (req, res) => {
            try {
                const info = {
                    nodeId: this.nodeId,
                    mempoolSize: this.mempool.transactions.size,
                    transactions: Array.from(this.mempool.transactions.values())
                };
                
                res.json({
                    success: true,
                    data: info
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Gossip receive endpoint (for peer communication)
        this.app.post('/gossip/receive', async (req, res) => {
            try {
                const message = req.body;
                
                // Xử lý message từ peers thông qua GossipService
                await this.gossipService.receive(message);
                
                res.json({
                    success: true,
                    message: 'Message received successfully'
                });
            } catch (error) {
                console.error(`❌ MiningNode ${this.nodeId}: Error processing gossip message:`, error);
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // Mining wallet info endpoint
        this.app.get('/mining/wallet', async (req, res) => {
            try {
                const walletInfo = await this.getMiningWallet();
                res.json({
                    success: true,
                    data: walletInfo
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });

        // Mining wallet balance endpoint
        this.app.get('/mining/balance', async (req, res) => {
            try {
                const balance = await this.getMiningBalance();
                res.json({
                    success: true,
                    data: {
                        balance: balance,
                        address: this.minerAddress,
                        nodeId: this.nodeId
                    }
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });

        // Health check endpoint
        this.app.get('/health', (req, res) => {
            res.json({
                success: true,
                message: 'Mining node is running',
                nodeId: this.nodeId,
                port: this.port
            });
        });
    }

    /**
     * Tự động tạo wallet cho mining node
     */
    async createMiningWallet() {
        try {
            const walletName = `${this.nodeId}-miner`;
            console.log(`🔑 MiningNode ${this.nodeId}: Creating mining wallet '${walletName}'...`);
            
            const result = await this.walletService.createWallet(walletName);
            if (result.success) {
                this.minerAddress = result.wallet.address;
                console.log(`✅ MiningNode ${this.nodeId}: Mining wallet created successfully`);
                console.log(`📍 Miner Address: ${this.minerAddress.substring(0, 20)}...`);
                console.log(`💰 Initial Balance: ${result.wallet.balance} coins`);
                return true;
            } else {
                console.error(`❌ MiningNode ${this.nodeId}: Failed to create mining wallet:`, result.error);
                return false;
            }
        } catch (error) {
            console.error(`❌ MiningNode ${this.nodeId}: Error creating mining wallet:`, error);
            return false;
        }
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
            
            // Tự động tạo wallet cho mining node nếu chưa có
            if (!this.minerAddress) {
                const walletCreated = await this.createMiningWallet();
                if (!walletCreated) {
                    console.warn(`⚠️  MiningNode ${this.nodeId}: Failed to create mining wallet, mining will not work properly`);
                }
            }
            
            // Khởi động HTTP server
            this.server = this.app.listen(this.port, () => {
                console.log(`🌐 MiningNode ${this.nodeId}: HTTP server started on port ${this.port}`);
            });
            
            // Khởi động Gossip Service
            await this.gossipService.start();
            console.log(`🌐 MiningNode ${this.nodeId}: Gossip Service started`);
            
            // Thông báo sự tồn tại của mining node đến các peers
            await this.announceMiningNode();
            
            // Kiểm tra và tạo genesis block nếu cần
            if (this.blockchain.blocks.length === 0) {
                console.log(`🆕 Creating genesis block for ${this.nodeId}...`);
                // Tạo genesis block với timestamp cố định để đảm bảo tất cả nodes có cùng hash
                const genesisBlock = new Block();
                genesisBlock.timestamp = 1640995200000; // 2022-01-01 00:00:00 UTC
                genesisBlock.merkleRoot = genesisBlock.calculateMerkleRoot();
                genesisBlock.hash = sha256(JSON.stringify({
                    index: genesisBlock.index,
                    previousHash: genesisBlock.previousHash,
                    timestamp: genesisBlock.timestamp,
                    nonce: genesisBlock.nonce,
                    merkleRoot: genesisBlock.merkleRoot
                }));
                this.blockchain.addBlock(genesisBlock);
                await this.blockchain.saveToStorage();
                console.log(`✅ Genesis block created and saved for ${this.nodeId}`);
            }
            
            console.log(`🚀 MiningNode ${this.nodeId} started successfully`);
            console.log(`📊 Blockchain height: ${this.blockchain.blocks.length}`);
            console.log(`📦 Mempool size: ${await this.mempool.getMempoolSize()}`);
            console.log(`⚙️  Difficulty: ${this.difficulty}`);
            console.log(`💰 Mining reward: ${this.miningReward} coins`);
            console.log(`🔑 Miner address: ${this.minerAddress ? this.minerAddress.substring(0, 20) + '...' : 'Not set'}`);
            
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
            
            // Dừng HTTP server
            if (this.server) {
                this.server.close();
                console.log(`🌐 MiningNode ${this.nodeId}: HTTP server stopped`);
            }
            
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
    async startMining() {
        if (this.isMining) {
            console.log(`⚠️  MiningNode ${this.nodeId}: Already mining`);
            return;
        }

        // Tự động tạo wallet nếu chưa có
        if (!this.minerAddress) {
            console.log(`🔑 MiningNode ${this.nodeId}: No miner address, creating wallet...`);
            const walletCreated = await this.createMiningWallet();
            if (!walletCreated) {
                console.log(`❌ MiningNode ${this.nodeId}: Failed to create mining wallet`);
                return;
            }
        }

        this.isMining = true;
        console.log(`⛏️  MiningNode ${this.nodeId}: Starting mining with difficulty ${this.difficulty}`);
        console.log(`🔑 Using miner address: ${this.minerAddress.substring(0, 20)}...`);
        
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
            const transactions = await this.mempool.getTransactionsForMining(100);
            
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
                const transactionHashes = transactions.map(tx => tx.hash).filter(hash => hash);
                await this.mempool.removeMinedTransactions(transactionHashes);
                console.log(`🧹 MiningNode ${this.nodeId}: Cleared ${transactionHashes.length} transactions from mempool`);
                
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
            mempoolSize: this.mempool.transactions.size,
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
        return Array.from(this.mempool.transactions.values());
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

    /**
     * Lấy thông tin wallet của mining node
     * @returns {Object} Thông tin wallet
     */
    async getMiningWallet() {
        try {
            if (!this.minerAddress) {
                return { success: false, error: 'No mining wallet found' };
            }

            const result = await this.walletService.getWallet(this.minerAddress);
            if (result.success) {
                return {
                    success: true,
                    wallet: result.wallet,
                    nodeId: this.nodeId
                };
            } else {
                return { success: false, error: 'Mining wallet not found' };
            }
        } catch (error) {
            console.error(`❌ MiningNode ${this.nodeId}: Error getting mining wallet:`, error);
            return { success: false, error: error.message };
        }
    }

    /**
     * Lấy balance của mining wallet
     * @returns {number} Balance hiện tại
     */
    async getMiningBalance() {
        try {
            if (!this.minerAddress) {
                return 0;
            }
            return await this.walletService.getBalance(this.minerAddress);
        } catch (error) {
            console.error(`❌ MiningNode ${this.nodeId}: Error getting mining balance:`, error);
            return 0;
        }
    }
}

// Entry point để chạy mining node trực tiếp
if (require.main === module) {
    const { NODE, MINING_PORT } = require('../config/global');
    
    async function startMiningNode() {
        try {
            console.log('⛏️  === VANET MINING NODE ===');
            console.log(`🚀 Starting mining node on port ${MINING_PORT}...`);
            
            // Khởi tạo mining node với nodeId và port
            const nodeId = NODE.DEFAULT_MINING_NODE_ID || 'mining-node-1';
            const miningNode = new MiningNode(nodeId, MINING_PORT);
            
            // Khởi động mining node
            await miningNode.start();
            
            console.log(`✅ Mining node started successfully on port ${MINING_PORT}`);
            console.log(`🔗 Access mining CLI: npm run mining:cli`);
            console.log(`📊 View status: http://localhost:${MINING_PORT}/mining/status`);
            
            // Xử lý tín hiệu dừng
            process.on('SIGINT', async () => {
                console.log('\n🛑 Shutting down mining node...');
                await miningNode.stop();
                process.exit(0);
            });
            
            process.on('SIGTERM', async () => {
                console.log('\n🛑 Shutting down mining node...');
                await miningNode.stop();
                process.exit(0);
            });
            
        } catch (error) {
            console.error('❌ Failed to start mining node:', error);
            process.exit(1);
        }
    }
    
    // Chạy mining node
    startMiningNode();
}

module.exports = MiningNode;
