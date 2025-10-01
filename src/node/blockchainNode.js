const express = require('express');
const bodyParser = require('body-parser');
const fetch = require('node-fetch');
const sha256 = require('js-sha256');
const { Block, Blockchain, Transaction } = require('../core');
const GossipService = require('../network/broadcast/protocols/gossip/gossipService');
const SortedMempool = require('../core/sortedMempool');
const BlockchainStorage = require('../core/blockchainStorage');
const WalletService = require('../service/walletService');
const { PORT, GENESIS_PREVIOUS_HASH, MINING_PORT } = require('../config/global');

/**
 * BlockchainNode: Full node với đầy đủ chức năng blockchain
 * - Lưu trữ toàn bộ blockchain
 * - Quản lý ví và giao dịch
 * - Tham gia gossip protocol
 * - Đồng bộ với các node khác
 * - Cung cấp API services
 */
class BlockchainNode {
    constructor(nodeId, port = 3000, initialPeers = []) {
        this.nodeId = nodeId;
        this.port = port;
        this.isRunning = false;
        
        // === CORE COMPONENTS ===
        this.blockchain = new Blockchain();
        this.mempool = new SortedMempool();
        this.storage = new BlockchainStorage(nodeId);
        this.walletService = new WalletService(nodeId, this.mempool);
        
        // === EXPRESS SERVER ===
        this.app = express();
        this.server = null;
        
        // === GOSSIP SERVICE ===
        // Convert string URLs to objects with url property
        const formattedPeers = initialPeers.map(peerUrl => ({ url: peerUrl }));
        this.gossipService = new GossipService(formattedPeers, {
            retryAttempts: 3,
            retryDelay: 1000,
            heartbeatInterval: 30000,
            selfUrl: `http://localhost:${port}`
        });
        
        // === INITIALIZATION ===
        this.setupStorage();
        this.setupGossipListeners();
        this.setupApiRoutes();
        
        console.log(`🔧 BlockchainNode ${nodeId} initialized on port ${port}`);
    }

    /**
     * Thiết lập storage cho blockchain và mempool
     */
    setupStorage() {
        this.blockchain.setStorage(this.storage, this.nodeId);
        this.mempool.setStorage(this.storage, this.nodeId);
        console.log(`🗄️  Storage initialized for ${this.nodeId}`);
    }

    /**
     * Khởi tạo blockchain từ storage hoặc tạo mới
     */
    async initializeBlockchain() {
        try {
            console.log(`🔄 Initializing blockchain for ${this.nodeId}...`);
            await this.blockchain.restoreFromStorage();
            await this.mempool.restoreFromStorage();
            
            if (this.blockchain.blocks.length === 0) {
                console.log(`🆕 Creating new blockchain for ${this.nodeId}...`);
                // Tạo genesis block với timestamp cố định để đảm bảo tất cả nodes có cùng hash
                const genesisBlock = new Block(GENESIS_PREVIOUS_HASH, 0);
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
                console.log(`✅ ${this.nodeId}: New blockchain created and saved`);
            } else {
                console.log(`✅ ${this.nodeId}: Blockchain restored from storage`);
            }
            
            const info = this.blockchain.getInfo();
            console.log(`📊 Blockchain Info for ${this.nodeId}:`);
            console.log(`   • Total Blocks: ${info.totalBlocks}`);
            console.log(`   • Last Block Index: ${info.lastBlockIndex}`);
            console.log(`   • Last Block Hash: ${info.lastBlockHash ? info.lastBlockHash.substring(0, 20) + '...' : 'None'}`);
            
        } catch (error) {
            console.error(`❌ Error initializing blockchain for ${this.nodeId}:`, error);
            // Fallback: tạo blockchain mới
            const fallbackGenesisBlock = new Block(GENESIS_PREVIOUS_HASH, 0);
            this.blockchain.addBlock(fallbackGenesisBlock);
        }
    }

    /**
     * Thiết lập gossip listeners
     */
    setupGossipListeners() {
        // Kết nối wallet service với gossip service
        this.gossipService.setWalletService(this.walletService);
        
        // Blockchain sync listener
        this.gossipService.on('blockchain_sync_request', async (data) => {
            await this.handleBlockchainSyncRequest(data);
        });

        // Mempool sync listener
        this.gossipService.on('mempool_sync_request', async (data) => {
            await this.handleMempoolSyncRequest(data);
        });

        // New block listener
        this.gossipService.on('new_block', async (blockData) => {
            await this.handleNewBlock(blockData);
        });

        // New transaction listener
        this.gossipService.on('new_transaction', async (transactionData) => {
            await this.handleNewTransaction(transactionData);
        });

        // Peer announcement listener
        this.gossipService.on('peer_announced', async (peer) => {
            await this.handlePeerAnnouncement(peer);
        });
    }

    /**
     * Xử lý blockchain sync request
     */
    async handleBlockchainSyncRequest(data) {
        try {
            console.log(`🔄 Node ${this.nodeId}: Received blockchain sync request from ${data.peer.url}`);
            const localInfo = this.blockchain.getInfo();
            
            if (data.blockchainInfo.totalBlocks > localInfo.totalBlocks) {
                console.log(`🔄 Node ${this.nodeId}: Peer has more blocks, requesting full blockchain sync...`);
                
                const response = await fetch(`${data.peer.url}/blockchain`);
                const peerBlockchain = await response.json();
                
                if (peerBlockchain.success && peerBlockchain.blockchain && peerBlockchain.blockchain.blocks) {
                    const peerBlocks = peerBlockchain.blockchain.blocks;
                    console.log(`📥 Node ${this.nodeId}: Received ${peerBlocks.length} blocks from peer`);
                    
                    if (this.blockchain.validatePeerBlocks(peerBlocks)) {
                        this.blockchain.blocks = peerBlocks;
                        await this.blockchain.saveToStorage();
                        console.log(`✅ Node ${this.nodeId}: Blockchain synced successfully (${peerBlocks.length} blocks)`);
                    } else {
                        console.log(`❌ Node ${this.nodeId}: Peer blockchain validation failed, rejecting sync`);
                    }
                }
            }
        } catch (error) {
            console.error(`❌ Node ${this.nodeId}: Blockchain sync failed:`, error.message);
        }
    }

    /**
     * Xử lý mempool sync request
     */
    async handleMempoolSyncRequest(data) {
        try {
            console.log(`📦 Node ${this.nodeId}: Received mempool sync request from ${data.peer.url}`);
            const localMempoolInfo = await this.mempool.getMempoolInfo();
            const localTxCount = localMempoolInfo.transactions ? Object.keys(localMempoolInfo.transactions).length : 0;
            const peerTxCount = data.mempoolInfo.transactions ? Object.keys(data.mempoolInfo.transactions).length : 0;
            
            if (peerTxCount > localTxCount) {
                console.log(`🔄 Node ${this.nodeId}: Peer has more transactions, syncing mempool...`);
                if (data.mempoolInfo.transactions) {
                    for (const [txHash, transaction] of Object.entries(data.mempoolInfo.transactions)) {
                        if (!localMempoolInfo.transactions || !localMempoolInfo.transactions[txHash]) {
                            await this.mempool.addTransaction(transaction);
                            console.log(`📦 Node ${this.nodeId}: Added transaction ${txHash.substring(0, 20)}... to mempool`);
                        }
                    }
                    await this.mempool.saveToStorage();
                    console.log(`✅ Node ${this.nodeId}: Mempool synced successfully`);
                }
            } else if (localTxCount > peerTxCount) {
                console.log(`🔄 Node ${this.nodeId}: Local has more transactions, sending to peer...`);
                // Send local transactions to peer
                if (localMempoolInfo.transactions) {
                    for (const [txHash, transaction] of Object.entries(localMempoolInfo.transactions)) {
                        if (!data.mempoolInfo.transactions || !data.mempoolInfo.transactions[txHash]) {
                            await this.gossipService.broadcastNewTransaction(transaction);
                            console.log(`📤 Node ${this.nodeId}: Sent transaction ${txHash.substring(0, 20)}... to peer`);
                        }
                    }
                }
            } else {
                console.log(`✅ Node ${this.nodeId}: Mempool already in sync with peer`);
            }
        } catch (error) {
            console.error(`❌ Node ${this.nodeId}: Mempool sync failed:`, error.message);
        }
    }

    /**
     * Xử lý block mới
     */
    async handleNewBlock(blockData) {
        try {
            console.log(`🆕 Node ${this.nodeId}: Received new block ${blockData.hash?.substring(0, 20)}... (height: ${blockData.index})`);
            
            const isValid = this.blockchain.validateSingleBlock(blockData);
            if (isValid) {
                this.blockchain.addBlock(blockData);
                await this.blockchain.saveToStorage();
                console.log(`✅ Node ${this.nodeId}: New block added to blockchain`);
            } else {
                console.log(`❌ Node ${this.nodeId}: Invalid block received, rejecting`);
            }
        } catch (error) {
            console.error(`❌ Node ${this.nodeId}: Error processing incoming block:`, error);
        }
    }

    /**
     * Xử lý transaction mới
     */
    async handleNewTransaction(transactionData) {
        try {
            console.log(`🌐 Node ${this.nodeId}: Received transaction from network: ${transactionData.hash?.substring(0, 20)}...`);
            
            const result = await this.walletService.handleIncomingTransaction(transactionData);
            if (result.success) {
                console.log(`✅ Node ${this.nodeId}: Transaction processed successfully`);
            } else {
                console.error(`❌ Node ${this.nodeId}: Transaction processing failed:`, result.error);
            }
        } catch (error) {
            console.error(`❌ Node ${this.nodeId}: Error processing incoming transaction:`, error);
        }
    }

    /**
     * Xử lý peer announcement
     */
    async handlePeerAnnouncement(peer) {
        try {
            console.log(`🌐 Node ${this.nodeId}: New peer announced: ${peer.nodeId} (${peer.type})`);
            
            if (peer.type === 'mining') {
                console.log(`🔗 Node ${this.nodeId}: Auto-connecting to mining node ${peer.nodeId}`);
                this.gossipService.addPeer(peer);
                await this.announceNode();
                console.log(`✅ Node ${this.nodeId}: Successfully connected to mining node ${peer.nodeId}`);
            }
        } catch (error) {
            console.error(`❌ Node ${this.nodeId}: Error connecting to new peer:`, error);
        }
    }

    /**
     * Thông báo sự tồn tại của node
     */
    async announceNode() {
        try {
            const nodeInfo = {
                nodeId: this.nodeId,
                url: `http://localhost:${this.port}`,
                type: 'regular',
                port: this.port,
                capabilities: ['wallet', 'transaction_processing', 'blockchain_sync']
            };

            const message = {
                type: 'PEER_ANNOUNCEMENT',
                data: {
                    peer: nodeInfo,
                    timestamp: Date.now()
                },
                timestamp: Date.now(),
                senderId: this.nodeId
            };

            await this.gossipService.broadcast(message);
            console.log(`📢 Node ${this.nodeId}: Announced presence to network`);
            
        } catch (error) {
            console.error(`❌ Node ${this.nodeId}: Error announcing presence:`, error);
        }
    }

    /**
     * Thiết lập API routes
     */
    setupApiRoutes() {
        // Middleware
        this.app.use(bodyParser.json());
        this.app.use(bodyParser.urlencoded({ extended: true }));

        // CORS
        this.app.use((req, res, next) => {
            res.header('Access-Control-Allow-Origin', '*');
            res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, X-Node-ID, X-Message-Type');
            res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
            if (req.method === 'OPTIONS') {
                res.sendStatus(200);
            } else {
                next();
            }
        });

        // Blockchain routes
        this.app.get('/blockchain', (req, res) => {
            res.json({
                success: true,
                blockchain: this.blockchain,
                nodeId: this.nodeId
            });
        });

        this.app.get('/blockchain/info', (req, res) => {
            const info = this.blockchain.getInfo();
            res.json({
                success: true,
                blockchain: info,
                nodeId: this.nodeId
            });
        });

        // Mempool routes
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

        // Wallet routes
        const walletRoutes = require('../routes/wallet')(this.blockchain, this.mempool, this.nodeId, this.gossipService);
        this.app.use('/wallet', walletRoutes);

        // Gossip routes
        const gossipRoutes = require('../routes/gossip')(this.gossipService);
        this.app.use('/gossip', gossipRoutes);

        // Nodes routes
        const nodesRoutes = require('../routes/nodes')(this.gossipService);
        this.app.use('/nodes', nodesRoutes);

        // Database info route
        this.app.get('/database/info', async (req, res) => {
            try {
                const wallets = await this.storage.getWallets();
                const blocks = await this.storage.getBlocks();
                const mempoolTransactions = await this.storage.getMempoolTransactions();
                const nodes = await this.storage.getNodes();
                
                res.json({
                    success: true,
                    database: {
                        wallets: wallets.length,
                        blocks: blocks.length,
                        mempoolTransactions: mempoolTransactions.length,
                        networkNodes: nodes.length,
                        path: this.storage.dbPath
                    }
                });
            } catch (error) {
                console.error('❌ Error getting database info:', error);
                res.status(500).json({ success: false, error: error.message });
            }
        });

        // Health check
        this.app.get('/health', (req, res) => {
            res.json({
                success: true,
                nodeId: this.nodeId,
                port: this.port,
                status: 'healthy',
                timestamp: Date.now()
            });
        });

        // Broadcast transaction endpoint (Layer 3 -> Layer 0)
        this.app.post('/transaction/broadcast', async (req, res) => {
            try {
                const { transaction } = req.body;
                
                if (!transaction) {
                    return res.status(400).json({
                        success: false,
                        error: 'Transaction is required'
                    });
                }

                // Validate transaction structure
                if (!this.walletService.validateTransactionStructure(transaction)) {
                    return res.status(400).json({
                        success: false,
                        error: 'Invalid transaction structure'
                    });
                }

                // Add to mempool
                await this.mempool.addTransaction(transaction);
                
                // Broadcast via gossip service (Layer 0)
                await this.gossipService.broadcastNewTransaction(transaction);
                
                res.json({
                    success: true,
                    message: 'Transaction broadcasted successfully',
                    transaction: {
                        hash: transaction.hash,
                        from: transaction.from,
                        to: transaction.to,
                        amount: transaction.amount
                    }
                });
            } catch (error) {
                console.error('❌ Error broadcasting transaction:', error);
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
    }

    /**
     * Khởi động node
     */
    async start() {
        if (this.isRunning) {
            console.log(`⚠️  Node ${this.nodeId} is already running`);
            return;
        }

        try {
            // Khởi tạo blockchain
            await this.initializeBlockchain();

            // Khởi động GossipService
            await this.gossipService.start();

            // Khởi động Express server
            this.server = this.app.listen(this.port, async () => {
                console.log(`🚀 BlockchainNode started successfully!`);
                console.log(`   📍 Port: ${this.port}`);
                console.log(`   🆔 Node ID: ${this.nodeId}`);
                console.log(`   🌐 URL: http://localhost:${this.port}`);
                console.log(`   📁 Storage: ${this.storage.dataPath}`);
                
                // Thông báo sự tồn tại của node
                await this.announceNode();
                
                this.isRunning = true;
            });

        } catch (error) {
            console.error(`❌ Error starting BlockchainNode ${this.nodeId}:`, error);
            throw error;
        }
    }

    /**
     * Dừng node
     */
    async stop() {
        if (!this.isRunning) {
            console.log(`⚠️  Node ${this.nodeId} is not running`);
            return;
        }

        try {
            // Dừng Express server
            if (this.server) {
                this.server.close();
                console.log(`🛑 Express server stopped for ${this.nodeId}`);
            }

            // Dừng GossipService
            await this.gossipService.stop();
            console.log(`🛑 GossipService stopped for ${this.nodeId}`);

            this.isRunning = false;
            console.log(`✅ Node ${this.nodeId} stopped successfully`);

        } catch (error) {
            console.error(`❌ Error stopping BlockchainNode ${this.nodeId}:`, error);
            throw error;
        }
    }

    /**
     * Lấy thông tin node
     */
    getInfo() {
        return {
            nodeId: this.nodeId,
            port: this.port,
            isRunning: this.isRunning,
            blockchain: this.blockchain.getInfo(),
            mempool: {
                size: this.mempool.transactions.size
            },
            peers: this.gossipService.nodes.length
        };
    }
}

module.exports = BlockchainNode;

