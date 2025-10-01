const express = require('express');
const bodyParser = require('body-parser');
const fetch = require('node-fetch');
const { Block, Transaction } = require('../core');
const GossipService = require('../network/broadcast/protocols/gossip/gossipService');
const WalletService = require('../service/walletService');
const { getMerkleProof, verifyMerkleProof } = require('../core/merkle');
const { PORT, GENESIS_PREVIOUS_HASH, MINING_PORT } = require('../config/global');

/**
 * LightNode: Lightweight node cho VANET blockchain
 * - Chỉ lưu trữ block headers, không lưu toàn bộ blockchain
 * - SPV (Simplified Payment Verification) cho giao dịch
 * - Quản lý ví cơ bản
 * - Gửi giao dịch đến full nodes
 * - Xác minh giao dịch bằng Merkle proof
 * - Tối ưu cho thiết bị di động/phương tiện
 */
class LightNode {
    constructor(nodeId, port = 4000, fullNodePeers = []) {
        this.nodeId = nodeId;
        this.port = port;
        this.isRunning = false;
        
        // === LIGHTWEIGHT STORAGE ===
        this.blockHeaders = []; // Chỉ lưu headers
        this.utxos = new Map(); // Unspent Transaction Outputs
        this.walletService = new WalletService(nodeId, null, null);
        
        // === EXPRESS SERVER ===
        this.app = express();
        this.server = null;
        
        // === GOSSIP SERVICE (Lightweight) ===
        this.gossipService = new GossipService(fullNodePeers, {
            retryAttempts: 2,
            retryDelay: 500,
            heartbeatInterval: 60000, // Ít frequent hơn
            selfUrl: `http://localhost:${port}`
        });
        
        // === FULL NODE CONNECTIONS ===
        this.fullNodePeers = fullNodePeers;
        this.connectedFullNodes = new Map();
        
        // === INITIALIZATION ===
        this.setupGossipListeners();
        this.setupApiRoutes();
        
        console.log(`🔧 LightNode ${nodeId} initialized on port ${port}`);
    }

    /**
     * Khởi tạo light node từ full nodes
     */
    async initializeFromFullNodes() {
        try {
            console.log(`🔄 Initializing LightNode ${this.nodeId} from full nodes...`);
            
            // Kết nối với full nodes
            await this.connectToFullNodes();
            
            // Sync block headers
            await this.syncBlockHeaders();
            
            // Sync UTXOs cho ví local
            await this.syncUTXOs();
            
            console.log(`✅ LightNode ${this.nodeId} initialized successfully`);
            console.log(`   📊 Block Headers: ${this.blockHeaders.length}`);
            console.log(`   💰 UTXOs: ${this.utxos.size}`);
            
        } catch (error) {
            console.error(`❌ Error initializing LightNode ${this.nodeId}:`, error);
            throw error;
        }
    }

    /**
     * Kết nối với full nodes
     */
    async connectToFullNodes() {
        for (const peer of this.fullNodePeers) {
            try {
                const response = await fetch(`${peer.url}/health`);
                if (response.ok) {
                    this.connectedFullNodes.set(peer.url, peer);
                    console.log(`✅ Connected to full node: ${peer.url}`);
                }
            } catch (error) {
                console.warn(`⚠️  Failed to connect to full node ${peer.url}:`, error.message);
            }
        }
    }

    /**
     * Sync block headers từ full nodes
     */
    async syncBlockHeaders() {
        for (const [url, peer] of this.connectedFullNodes) {
            try {
                const response = await fetch(`${url}/blockchain/info`);
                const data = await response.json();
                
                if (data.success && data.blockchain) {
                    const blockchainInfo = data.blockchain;
                    console.log(`📥 Syncing headers from ${url}: ${blockchainInfo.totalBlocks} blocks`);
                    
                    // Fetch block headers (chỉ headers, không phải full blocks)
                    const blocksResponse = await fetch(`${url}/blockchain`);
                    const blocksData = await blocksResponse.json();
                    
                    if (blocksData.success && blocksData.blockchain && blocksData.blockchain.blocks) {
                        const blocks = blocksData.blockchain.blocks;
                        
                        // Chỉ lưu headers
                        for (const block of blocks) {
                            const header = {
                                index: block.index,
                                previousHash: block.previousHash,
                                hash: block.hash,
                                timestamp: block.timestamp,
                                merkleRoot: block.merkleRoot,
                                nonce: block.nonce
                            };
                            
                            // Kiểm tra xem header đã tồn tại chưa
                            const existingHeader = this.blockHeaders.find(h => h.index === header.index);
                            if (!existingHeader) {
                                this.blockHeaders.push(header);
                            }
                        }
                        
                        // Sắp xếp theo index
                        this.blockHeaders.sort((a, b) => a.index - b.index);
                        console.log(`✅ Synced ${this.blockHeaders.length} block headers from ${url}`);
                    }
                }
            } catch (error) {
                console.error(`❌ Error syncing headers from ${url}:`, error.message);
            }
        }
    }

    /**
     * Sync UTXOs cho ví local
     */
    async syncUTXOs() {
        try {
            // Lấy danh sách ví local
            const wallets = await this.walletService.getAllWallets();
            
            for (const wallet of wallets) {
                const address = wallet.address;
                console.log(`🔄 Syncing UTXOs for wallet ${address.substring(0, 10)}...`);
                
                // Tìm UTXOs cho địa chỉ này từ full nodes
                for (const [url, peer] of this.connectedFullNodes) {
                    try {
                        const response = await fetch(`${url}/wallet/balance/${address}`);
                        const data = await response.json();
                        
                        if (data.success) {
                            // Cập nhật UTXO
                            this.utxos.set(address, {
                                balance: data.balance,
                                lastUpdated: Date.now()
                            });
                            console.log(`✅ Wallet ${address}: ${data.balance} coins`);
                            break; // Chỉ cần một full node trả lời
                        }
                    } catch (error) {
                        console.warn(`⚠️  Error getting balance from ${url}:`, error.message);
                    }
                }
            }
        } catch (error) {
            console.error(`❌ Error syncing UTXOs:`, error.message);
        }
    }

    /**
     * Thiết lập gossip listeners
     */
    setupGossipListeners() {
        // Kết nối wallet service với gossip service
        this.gossipService.setWalletService(this.walletService);
        
        // New block header listener
        this.gossipService.on('new_block', async (blockData) => {
            await this.handleNewBlockHeader(blockData);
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
     * Xử lý block header mới
     */
    async handleNewBlockHeader(blockData) {
        try {
            console.log(`🆕 LightNode ${this.nodeId}: Received new block header ${blockData.hash?.substring(0, 20)}... (height: ${blockData.index})`);
            
            // Tạo header object
            const header = {
                index: blockData.index,
                previousHash: blockData.previousHash,
                hash: blockData.hash,
                timestamp: blockData.timestamp,
                merkleRoot: blockData.merkleRoot,
                nonce: blockData.nonce
            };
            
            // Kiểm tra xem header đã tồn tại chưa
            const existingHeader = this.blockHeaders.find(h => h.index === header.index);
            if (!existingHeader) {
                this.blockHeaders.push(header);
                this.blockHeaders.sort((a, b) => a.index - b.index);
                console.log(`✅ LightNode ${this.nodeId}: New block header added`);
            }
            
        } catch (error) {
            console.error(`❌ LightNode ${this.nodeId}: Error processing new block header:`, error);
        }
    }

    /**
     * Xử lý transaction mới
     */
    async handleNewTransaction(transactionData) {
        try {
            console.log(`🌐 LightNode ${this.nodeId}: Received transaction from network: ${transactionData.hash?.substring(0, 20)}...`);
            
            // Kiểm tra xem transaction có liên quan đến ví local không
            const isRelevant = await this.isTransactionRelevant(transactionData);
            
            if (isRelevant) {
                console.log(`📱 LightNode ${this.nodeId}: Transaction is relevant to local wallets`);
                // Cập nhật UTXOs nếu cần
                await this.updateLocalUTXOs(transactionData);
            }
            
        } catch (error) {
            console.error(`❌ LightNode ${this.nodeId}: Error processing transaction:`, error);
        }
    }

    /**
     * Kiểm tra xem transaction có liên quan đến ví local không
     */
    async isTransactionRelevant(transaction) {
        try {
            const wallets = await this.walletService.getAllWallets();
            const localAddresses = wallets.map(w => w.address);
            
            return localAddresses.includes(transaction.from) || localAddresses.includes(transaction.to);
        } catch (error) {
            console.error(`❌ Error checking transaction relevance:`, error);
            return false;
        }
    }

    /**
     * Cập nhật UTXOs local
     */
    async updateLocalUTXOs(transaction) {
        try {
            const wallets = await this.walletService.getAllWallets();
            const localAddresses = wallets.map(w => w.address);
            
            // Nếu transaction có liên quan đến ví local, sync lại balance
            if (localAddresses.includes(transaction.from) || localAddresses.includes(transaction.to)) {
                await this.syncUTXOs();
            }
        } catch (error) {
            console.error(`❌ Error updating local UTXOs:`, error);
        }
    }

    /**
     * Xử lý peer announcement
     */
    async handlePeerAnnouncement(peer) {
        try {
            console.log(`🌐 LightNode ${this.nodeId}: New peer announced: ${peer.nodeId} (${peer.type})`);
            
            if (peer.type === 'regular' || peer.type === 'mining') {
                console.log(`🔗 LightNode ${this.nodeId}: Connecting to ${peer.type} node ${peer.nodeId}`);
                this.gossipService.addPeer(peer);
                this.connectedFullNodes.set(peer.url, peer);
                console.log(`✅ LightNode ${this.nodeId}: Connected to ${peer.type} node ${peer.nodeId}`);
            }
        } catch (error) {
            console.error(`❌ LightNode ${this.nodeId}: Error connecting to peer:`, error);
        }
    }

    /**
     * Gửi transaction đến full nodes
     */
    async broadcastTransaction(transaction) {
        try {
            console.log(`📤 LightNode ${this.nodeId}: Broadcasting transaction to full nodes...`);
            
            const message = {
                type: 'NEW_TRANSACTION',
                data: transaction,
                timestamp: Date.now(),
                senderId: this.nodeId
            };
            
            await this.gossipService.broadcast(message);
            console.log(`✅ LightNode ${this.nodeId}: Transaction broadcasted successfully`);
            
        } catch (error) {
            console.error(`❌ LightNode ${this.nodeId}: Error broadcasting transaction:`, error);
            throw error;
        }
    }

    /**
     * Xác minh transaction bằng Merkle proof
     */
    async verifyTransactionWithMerkleProof(transaction, blockIndex) {
        try {
            // Tìm block header
            const blockHeader = this.blockHeaders.find(h => h.index === blockIndex);
            if (!blockHeader) {
                throw new Error(`Block header not found for index ${blockIndex}`);
            }
            
            // Lấy Merkle proof từ full node
            for (const [url, peer] of this.connectedFullNodes) {
                try {
                    const response = await fetch(`${url}/block/${blockIndex}/merkle-proof`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ transactionHash: transaction.hash })
                    });
                    
                    const data = await response.json();
                    if (data.success && data.merkleProof) {
                        // Verify Merkle proof
                        const isValid = verifyMerkleProof(transaction, data.merkleProof, blockHeader.merkleRoot);
                        return isValid;
                    }
                } catch (error) {
                    console.warn(`⚠️  Error getting Merkle proof from ${url}:`, error.message);
                }
            }
            
            return false;
        } catch (error) {
            console.error(`❌ Error verifying transaction with Merkle proof:`, error);
            return false;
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

        // Block headers info
        this.app.get('/headers', (req, res) => {
            res.json({
                success: true,
                headers: this.blockHeaders,
                count: this.blockHeaders.length,
                nodeId: this.nodeId
            });
        });

        // Latest header
        this.app.get('/headers/latest', (req, res) => {
            const latest = this.blockHeaders[this.blockHeaders.length - 1];
            res.json({
                success: true,
                header: latest,
                nodeId: this.nodeId
            });
        });

        // UTXOs info
        this.app.get('/utxos', (req, res) => {
            const utxos = Array.from(this.utxos.entries()).map(([address, data]) => ({
                address,
                balance: data.balance,
                lastUpdated: data.lastUpdated
            }));
            
            res.json({
                success: true,
                utxos: utxos,
                count: utxos.length,
                nodeId: this.nodeId
            });
        });

        // Wallet routes (lightweight)
        const walletRoutes = require('../routes/wallet')(null, null, this.nodeId, this.gossipService);
        this.app.use('/wallet', walletRoutes);

        // Transaction broadcast
        this.app.post('/transaction/broadcast', async (req, res) => {
            try {
                const { transaction } = req.body;
                
                if (!transaction) {
                    return res.status(400).json({
                        success: false,
                        error: 'Transaction is required'
                    });
                }
                
                await this.broadcastTransaction(transaction);
                
                res.json({
                    success: true,
                    message: 'Transaction broadcasted successfully',
                    transaction: transaction
                });
                
            } catch (error) {
                console.error(`❌ Error broadcasting transaction:`, error);
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });

        // Merkle proof verification
        this.app.post('/verify/merkle-proof', async (req, res) => {
            try {
                const { transaction, blockIndex } = req.body;
                
                if (!transaction || blockIndex === undefined) {
                    return res.status(400).json({
                        success: false,
                        error: 'Transaction and blockIndex are required'
                    });
                }
                
                const isValid = await this.verifyTransactionWithMerkleProof(transaction, blockIndex);
                
                res.json({
                    success: true,
                    isValid: isValid,
                    transaction: transaction,
                    blockIndex: blockIndex
                });
                
            } catch (error) {
                console.error(`❌ Error verifying Merkle proof:`, error);
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });

        // Health check
        this.app.get('/health', (req, res) => {
            res.json({
                success: true,
                nodeId: this.nodeId,
                port: this.port,
                type: 'light',
                status: 'healthy',
                blockHeaders: this.blockHeaders.length,
                utxos: this.utxos.size,
                connectedFullNodes: this.connectedFullNodes.size,
                timestamp: Date.now()
            });
        });
    }

    /**
     * Khởi động light node
     */
    async start() {
        if (this.isRunning) {
            console.log(`⚠️  LightNode ${this.nodeId} is already running`);
            return;
        }

        try {
            // Khởi tạo từ full nodes
            await this.initializeFromFullNodes();

            // Khởi động GossipService
            await this.gossipService.start();

            // Khởi động Express server
            this.server = this.app.listen(this.port, async () => {
                console.log(`🚀 LightNode started successfully!`);
                console.log(`   📍 Port: ${this.port}`);
                console.log(`   🆔 Node ID: ${this.nodeId}`);
                console.log(`   🌐 URL: http://localhost:${this.port}`);
                console.log(`   📊 Block Headers: ${this.blockHeaders.length}`);
                console.log(`   💰 UTXOs: ${this.utxos.size}`);
                console.log(`   🔗 Connected Full Nodes: ${this.connectedFullNodes.size}`);
                
                this.isRunning = true;
            });

        } catch (error) {
            console.error(`❌ Error starting LightNode ${this.nodeId}:`, error);
            throw error;
        }
    }

    /**
     * Dừng light node
     */
    async stop() {
        if (!this.isRunning) {
            console.log(`⚠️  LightNode ${this.nodeId} is not running`);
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
            console.log(`✅ LightNode ${this.nodeId} stopped successfully`);

        } catch (error) {
            console.error(`❌ Error stopping LightNode ${this.nodeId}:`, error);
            throw error;
        }
    }

    /**
     * Lấy thông tin light node
     */
    getInfo() {
        return {
            nodeId: this.nodeId,
            port: this.port,
            type: 'light',
            isRunning: this.isRunning,
            blockHeaders: this.blockHeaders.length,
            utxos: this.utxos.size,
            connectedFullNodes: this.connectedFullNodes.size,
            peers: this.gossipService.nodes.length
        };
    }
}

module.exports = LightNode;
