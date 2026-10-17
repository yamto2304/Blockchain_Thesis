const express = require('express');
const bodyParser = require('body-parser');
const fetch = require('node-fetch');
const { Block, Blockchain, Transaction } = require('../core');
const GossipService = require('../network/broadcast/protocols/gossip/gossipService');
const SortedMempool = require('../core/sortedMempool');
const BlockchainStorage = require('../core/blockchainStorage');
const WalletService = require('../service/walletService');
const { PORT, GENESIS_PREVIOUS_HASH, MINING_PORT } = require('../config/global');
const { logInfo, logError } = require('../utils/logger');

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
        // Truyền blockchain vào WalletService để tính balance từ confirmed transactions
        this.walletService = new WalletService(nodeId, this.mempool, this.blockchain);

        // === EXPRESS SERVER ===
        this.app = express();
        this.server = null;

        // === GOSSIP SERVICE ===
        // Convert string URLs to objects with url property
        // v3.1 (fix O-01): app.js truyền sẵn dạng {url} — không bọc thêm (trước đây thành {url: {url}} → "[object Object]")
        const formattedPeers = initialPeers.map(peer => (typeof peer === 'string' ? { url: peer } : peer));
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

        logInfo(`🔧 BlockchainNode ${nodeId} initialized on port ${port}`);
    }

    /**
     * Thiết lập storage cho blockchain và mempool
     */
    setupStorage() {
        this.blockchain.setStorage(this.storage, this.nodeId);
        this.mempool.setStorage(this.storage, this.nodeId);
        // 2026-10-17: mempool từ chối giao dịch đã nằm trên chuỗi (chống phát lại / đề xuất lại)
        this.mempool.setCommittedTxChecker((txHash) => this.blockchain.hasTransaction(txHash));
        logInfo(`🗄️  Storage initialized for ${this.nodeId}`);
    }

    /**
     * Khởi tạo blockchain từ storage hoặc tạo mới
     */
    async initializeBlockchain() {
        try {
            logInfo(`🔄 Initializing blockchain for ${this.nodeId}...`);
            await this.blockchain.restoreFromStorage();
            await this.mempool.restoreFromStorage();

            if (this.blockchain.blocks.length === 0) {
                logInfo(`🆕 Creating new blockchain for ${this.nodeId}...`);
                // Genesis block với timestamp cố định để tất cả nodes có cùng genesis
                const genesisBlock = new Block(GENESIS_PREVIOUS_HASH, 0);
                genesisBlock.timestamp = 1640995200000; // 2022-01-01 00:00:00 UTC
                genesisBlock.merkleRoot = genesisBlock.calculateMerkleRoot();
                // Dùng generateHash() để đảm bảo genesis hash đáp ứng PoW difficulty
                genesisBlock.hash = this.blockchain.generateHash(genesisBlock);
                this.blockchain.addBlock(genesisBlock);
                await this.blockchain.saveToStorage();
                logInfo(`✅ ${this.nodeId}: New blockchain created and saved`);
            } else {
                logInfo(`✅ ${this.nodeId}: Blockchain restored from storage`);
            }

            const info = this.blockchain.getInfo();
            logInfo(`📊 Blockchain Info for ${this.nodeId}:`);
            logInfo(`   • Total Blocks: ${info.totalBlocks}`);
            logInfo(`   • Last Block Index: ${info.lastBlockIndex}`);
            logInfo(`   • Last Block Hash: ${info.lastBlockHash ? info.lastBlockHash.substring(0, 20) + '...' : 'None'}`);

        } catch (error) {
            logError(`❌ Error initializing blockchain for ${this.nodeId}:`, error);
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
            logInfo(`🔄 Node ${this.nodeId}: Received blockchain sync request from ${data.peer.url}`);
            const localInfo = this.blockchain.getInfo();

            if (data.blockchainInfo.totalBlocks > localInfo.totalBlocks) {
                logInfo(`🔄 Node ${this.nodeId}: Peer has more blocks, requesting full blockchain sync...`);

                const response = await fetch(`${data.peer.url}/blockchain`);
                const peerBlockchain = await response.json();

                if (peerBlockchain.success && peerBlockchain.blockchain && peerBlockchain.blockchain.blocks) {
                    const peerBlocks = peerBlockchain.blockchain.blocks;
                    logInfo(`📥 Node ${this.nodeId}: Received ${peerBlocks.length} blocks from peer`);

                    // 2026-10-17: validatePeerChain dùng kiểm tra PBFT nếu node đã gắn (PBFTNode);
                    // syncFromPeer chỉ nối thêm khối mới qua đường commit (finalizeBlock). Trước đây chỉ kiểm tra liên kết.
                    if (!this.blockchain.validatePeerChain(peerBlocks)) {
                        logInfo(`❌ Node ${this.nodeId}: Peer blockchain validation failed, rejecting sync`);
                    } else if (await this.blockchain.syncFromPeer(peerBlocks)) {
                        logInfo(`✅ Node ${this.nodeId}: Blockchain synced successfully (${this.blockchain.blocks.length} blocks)`);
                    } else {
                        logInfo(`⚠️  Node ${this.nodeId}: Nothing appended from peer chain (diverged prefix, C4 mismatch, or not longer)`);
                    }
                }
            }
        } catch (error) {
            logError(`❌ Node ${this.nodeId}: Blockchain sync failed:`, error.message);
        }
    }

    /**
     * Xử lý mempool sync request
     */
    async handleMempoolSyncRequest(data) {
        try {
            logInfo(`📦 Node ${this.nodeId}: Received mempool sync request from ${data.peer.url}`);
            const localMempoolInfo = await this.mempool.getMempoolInfo();
            const localTxCount = localMempoolInfo.transactions ? Object.keys(localMempoolInfo.transactions).length : 0;
            const peerTxCount = data.mempoolInfo.transactions ? Object.keys(data.mempoolInfo.transactions).length : 0;

            if (peerTxCount > localTxCount) {
                logInfo(`🔄 Node ${this.nodeId}: Peer has more transactions, syncing mempool...`);
                if (data.mempoolInfo.transactions) {
                    for (const [txHash, transaction] of Object.entries(data.mempoolInfo.transactions)) {
                        if (!localMempoolInfo.transactions || !localMempoolInfo.transactions[txHash]) {
                            await this.mempool.addTransaction(transaction);
                            logInfo(`📦 Node ${this.nodeId}: Added transaction ${txHash.substring(0, 20)}... to mempool`);
                        }
                    }
                    await this.mempool.saveToStorage();
                    logInfo(`✅ Node ${this.nodeId}: Mempool synced successfully`);
                }
            } else if (localTxCount > peerTxCount) {
                logInfo(`🔄 Node ${this.nodeId}: Local has more transactions, sending to peer...`);
                // Send local transactions to peer
                if (localMempoolInfo.transactions) {
                    for (const [txHash, transaction] of Object.entries(localMempoolInfo.transactions)) {
                        if (!data.mempoolInfo.transactions || !data.mempoolInfo.transactions[txHash]) {
                            await this.gossipService.broadcastNewTransaction(transaction);
                            logInfo(`📤 Node ${this.nodeId}: Sent transaction ${txHash.substring(0, 20)}... to peer`);
                        }
                    }
                }
            } else {
                logInfo(`✅ Node ${this.nodeId}: Mempool already in sync with peer`);
            }
        } catch (error) {
            logError(`❌ Node ${this.nodeId}: Mempool sync failed:`, error.message);
        }
    }

    /**
     * Xử lý block mới
     */
    async handleNewBlock(blockData) {
        try {
            logInfo(`🆕 Node ${this.nodeId}: Received new block ${blockData.hash?.substring(0, 20)}... (height: ${blockData.index})`);

            const isValid = this.blockchain.validateSingleBlock(blockData);
            if (isValid) {
                this.blockchain.addBlock(blockData);
                await this.blockchain.saveToStorage();
                logInfo(`✅ Node ${this.nodeId}: New block added to blockchain`);
            } else {
                logInfo(`❌ Node ${this.nodeId}: Invalid block received, rejecting`);
            }
        } catch (error) {
            logError(`❌ Node ${this.nodeId}: Error processing incoming block:`, error);
        }
    }

    /**
     * Xử lý transaction mới
     */
    async handleNewTransaction(transactionData) {
        try {
            logInfo(`🌐 Node ${this.nodeId}: Received transaction from network: ${transactionData.hash?.substring(0, 20)}...`);

            const result = await this.walletService.handleIncomingTransaction(transactionData);
            if (result.success) {
                logInfo(`✅ Node ${this.nodeId}: Transaction processed successfully`);
            } else {
                logError(`❌ Node ${this.nodeId}: Transaction processing failed:`, result.error);
            }
        } catch (error) {
            logError(`❌ Node ${this.nodeId}: Error processing incoming transaction:`, error);
        }
    }

    /**
     * Xử lý peer announcement
     */
    async handlePeerAnnouncement(peer) {
        try {
            logInfo(`🌐 Node ${this.nodeId}: New peer announced: ${peer.nodeId} (${peer.type})`);

            if (peer.type === 'mining') {
                logInfo(`🔗 Node ${this.nodeId}: Auto-connecting to mining node ${peer.nodeId}`);
                this.gossipService.addPeer(peer);
                await this.announceNode();
                logInfo(`✅ Node ${this.nodeId}: Successfully connected to mining node ${peer.nodeId}`);
            }
        } catch (error) {
            logError(`❌ Node ${this.nodeId}: Error connecting to new peer:`, error);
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
            logInfo(`📢 Node ${this.nodeId}: Announced presence to network`);

        } catch (error) {
            logError(`❌ Node ${this.nodeId}: Error announcing presence:`, error);
        }
    }

    /**
     * Thiết lập API routes – mỗi domain có route file riêng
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

        // Root endpoint
        this.app.get('/', (req, res) => {
            res.json({ message: 'Welcome Blockchain', nodeId: this.nodeId, port: this.port });
        });
		
		// ─── POST /transactions ──────────────────────────────────────────────────
		this.app.post('/transactions', async (req, res) => {
			try {
				const { fromAddress, toAddress, amount, data } = req.body;

				if (!fromAddress || !toAddress || amount === undefined) {
					return res.status(400).json({
						success: false,
						error: 'Missing required fields: fromAddress, toAddress, amount'
					});
				}

				const crypto = require('crypto');
				const tx = {
					id: `tx-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
					// 2026-08-30 fix (lệch field fromAddress/toAddress vs from/to):
					// Object này KHÔNG chỉ được add vào mempool cục bộ mà còn được
					// gossip nguyên vẹn tới các peer (xem broadcastNewTransaction bên
					// dưới). Trước fix, tx chỉ có fromAddress/toAddress; mempool.
					// addTransactionInternal() có tự chuẩn hóa thêm from/to, nhưng
					// CHỈ áp dụng cho bản lưu nội bộ trong Map của chính node này —
					// object `tx` gốc dùng để broadcast không được cập nhật. Kết quả:
					// mọi peer nhận qua gossip đều validate theo from/to (xem
					// walletService.validateTransactionStructure) và luôn thấy
					// undefined → reject 100% transaction gossip, mempool backup
					// luôn trống, khiến backup không bao giờ tự propose block được
					// sau view-change. Fix tại nguồn: điền cả 2 quy ước ngay khi tạo,
					// để BẤT KỲ đâu tx này đi tới (mempool nội bộ, gossip broadcast,
					// hay đưa vào block để hash/execute) đều thấy đủ field.
					fromAddress,
					toAddress,
					from: fromAddress,
					to: toAddress,
					amount: Number(amount),
					data: data || '',
					timestamp: Date.now(),
					status: 'pending',
					hash: crypto.createHash('sha256')
						.update(`${fromAddress}${toAddress}${amount}${Date.now()}`)
						.digest('hex')
				};

				// Kiểm tra transaction hợp lệ
				if (!tx.fromAddress || !tx.toAddress || !tx.amount || tx.amount <= 0) {
					return res.status(400).json({
						success: false,
						error: 'Invalid transaction: missing required fields or amount <= 0'
					});
				}

				// Gọi mempool.addTransaction
				const result = await this.mempool.addTransaction(tx);
				
				if (result && result.success === false) {
					return res.status(400).json({ success: false, error: result.error });
				}

				await this.gossipService.broadcastNewTransaction(tx);
				logInfo(`[BlockchainNode] Transaction added: ${tx.hash.substring(0, 16)}...`);

				res.json({
					success: true,
					transaction: tx,
					mempoolSize: this.mempool.size ? this.mempool.size() : this.mempool.transactions?.size || 0
				});
			} catch (error) {
				logError('[BlockchainNode] Error adding transaction:', error);
				res.status(500).json({ success: false, error: error.message });
			}
		});

		// ─── GET /transactions ──────────────────────────────────────────────────
		this.app.get('/transactions', (req, res) => {
			try {
				const txs = this.mempool.getTransactions ? 
					this.mempool.getTransactions(100) : 
					Array.from(this.mempool.transactions?.values?.() || []);
				res.json({
					success: true,
					transactions: txs,
					count: txs.length,
					nodeId: this.nodeId
				});
			} catch (error) {
				res.status(500).json({ success: false, error: error.message });
			}
		});
		
        // === Domain routes ===
        this.app.use('/blockchain', require('../routes/blockchain')(this.blockchain, this.nodeId));
        this.app.use('/mempool', require('../routes/mempool')(this.mempool, this.nodeId));
        this.app.use('/wallet', require('../routes/wallet')(this.blockchain, this.mempool, this.nodeId, this.gossipService, this.walletService)); // v3.1 (O-05): dùng chung WalletService
        this.app.use('/gossip', require('../routes/gossip')(this.gossipService));
        this.app.use('/nodes', require('../routes/nodes')(this.gossipService));

        // === Utility routes (health, database, transaction broadcast) ===
        const healthRoutes = require('../routes/health')(this);
        this.app.use(healthRoutes);
    }

    /**
     * Khởi động node
     */
    async start() {
        if (this.isRunning) {
            logInfo(`⚠️  Node ${this.nodeId} is already running`);
            return;
        }

        try {
            // Khởi tạo blockchain
            await this.initializeBlockchain();

            // Khởi động GossipService
            await this.gossipService.start();

            // Khởi động Express server
            this.server = this.app.listen(this.port, async () => {
                logInfo(`🚀 BlockchainNode started successfully!`);
                logInfo(`   📍 Port: ${this.port}`);
                logInfo(`   🆔 Node ID: ${this.nodeId}`);
                logInfo(`   🌐 URL: http://localhost:${this.port}`);
                logInfo(`   📁 Storage: ${this.storage.dataPath}`);

                // Thông báo sự tồn tại của node
                await this.announceNode();

                // Auto-sync blockchain từ peers khi startup
                await this.syncOnStartup();

                this.isRunning = true;
            });

        } catch (error) {
            logError(`❌ Error starting BlockchainNode ${this.nodeId}:`, error);
            throw error;
        }
    }

    /**
     * Tự động đồng bộ blockchain khi node khởi động
     * Kiểm tra tất cả peers, nếu peer có blockchain dài hơn thì sync về
     */
    async syncOnStartup() {
        const peers = this.gossipService.getPeers ? this.gossipService.getPeers() : (this.gossipService.nodes || []);

        if (peers.length === 0) {
            logInfo(`📭 ${this.nodeId}: No peers to sync from on startup`);
            return;
        }

        logInfo(`🔄 ${this.nodeId}: Checking ${peers.length} peer(s) for longer blockchain...`);

        let bestBlocks = null;
        let bestLength = this.blockchain.blocks.length;

        // Parallelism: fetch all peer infos at once
        const results = await Promise.allSettled(
            peers.map(async peer => {
                try {
                    const res = await fetch(`${peer.url}/blockchain/info`);
                    if (!res.ok) return null;
                    const data = await res.json();
                    return { peer, totalBlocks: data?.blockchain?.totalBlocks ?? 0 };
                } catch {
                    return null;
                }
            })
        );

        // Tìm peer có blockchain dài nhất
        let bestPeer = null;
        for (const result of results) {
            if (result.status === 'fulfilled' && result.value) {
                const { peer, totalBlocks } = result.value;
                if (totalBlocks > bestLength) {
                    bestLength = totalBlocks;
                    bestPeer = peer;
                }
            }
        }

        if (!bestPeer) {
            logInfo(`✅ ${this.nodeId}: Local blockchain is up to date (${this.blockchain.blocks.length} blocks)`);
            return;
        }

        // Download full blockchain từ best peer
        try {
            logInfo(`📥 ${this.nodeId}: Syncing from ${bestPeer.url} (${bestLength} blocks > local ${this.blockchain.blocks.length})`);
            const res = await fetch(`${bestPeer.url}/blockchain`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();

            if (data?.blockchain?.blocks && this.blockchain.validatePeerChain(data.blockchain.blocks)) {
                // 2026-10-17: chỉ nối thêm, qua đường commit (xem Blockchain.syncFromPeer)
                const appended = await this.blockchain.syncFromPeer(data.blockchain.blocks);
                logInfo(`${appended ? '✅' : '⚠️ '} ${this.nodeId}: Startup sync ${appended ? 'complete' : 'appended nothing'} – now at ${this.blockchain.blocks.length} blocks`);
            } else {
                logInfo(`⚠️  ${this.nodeId}: Peer blockchain validation failed on startup sync`);
            }
        } catch (error) {
            logError(`❌ ${this.nodeId}: Startup sync failed:`, error.message);
        }
    }

    /**
     * Dừng node
     */
    async stop() {
        if (!this.isRunning) {
            logInfo(`⚠️  Node ${this.nodeId} is not running`);
            return;
        }

        try {
            // Dừng Express server
            if (this.server) {
                this.server.close();
                logInfo(`🛑 Express server stopped for ${this.nodeId}`);
            }

            // Dừng GossipService
            await this.gossipService.stop();
            logInfo(`🛑 GossipService stopped for ${this.nodeId}`);

            this.isRunning = false;
            logInfo(`✅ Node ${this.nodeId} stopped successfully`);

        } catch (error) {
            logError(`❌ Error stopping BlockchainNode ${this.nodeId}:`, error);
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

