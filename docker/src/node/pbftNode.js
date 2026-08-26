#!/usr/bin/env node
'use strict';

/**
 * pbftNode.js – PBFT Node entry point
 * 
 * CLI Arguments (yargs):
 *   --id           : Node ID (required)
 *   --name         : Node name (required)
 *   --p2p-port     : P2P port (default: 4000)
 *   --http-port    : HTTP API port (default: 5000)
 *   --metrics-port : Metrics port (default: 6000)
 *   --peers        : Comma-separated peer addresses (required)
 *   --byzantine    : Enable Byzantine behavior (optional)
 *   --log-level    : Log level (default: info)
 *   --data-dir     : Data directory (default: ./data)
 */

const BlockchainNode = require('./blockchainNode');
const PBFTService = require('../consensus/pbftService');
const CryptoService = require('../service/cryptoService');
const { logInfo, logError, setLogLevel } = require('../utils/logger');
const { PBFT: PBFT_CONFIG } = require('../config/global');
const ContractRegistry = require('../execution/contractRegistry');
const { SmartContractEngine } = require('../execution/smartContractEngine');
const BatteryNFTContract = require('../execution/contracts/batteryNFTContract');
const batterySchemas = require('../execution/contracts/batterySchema');
const { TX_TYPE } = require('../execution/batteryNFT');
const { ExecutionEngine } = require('../execution/executionEngine');
const BatteryStateStore = require('../execution/batteryStateStore');

// ─── CLI Argument Parsing ──────────────────────────────────────────────────────
const yargs = require('yargs');
const argv = yargs
    .option('id', {
        type: 'string',
        demandOption: true,
        describe: 'Node ID (must be unique in cluster)',
    })
    .option('name', {
        type: 'string',
        demandOption: true,
        describe: 'Node name (human-readable)',
    })
    .option('p2p-port', {
        type: 'number',
        default: 4000,
        describe: 'P2P gossip port',
    })
    .option('http-port', {
        type: 'number',
        default: 5000,
        describe: 'HTTP API port',
    })
    .option('metrics-port', {
        type: 'number',
        default: 6000,
        describe: 'Prometheus metrics port',
    })
    .option('peers', {
        type: 'string',
        demandOption: true,
        describe: 'Comma-separated peer addresses (e.g., node1:4000,node2:4000)',
    })
    .option('byzantine', {
        type: 'boolean',
        default: false,
        describe: 'Enable Byzantine behavior (fault injection)',
    })
    .option('log-level', {
        type: 'string',
        default: 'info',
        choices: ['error', 'warn', 'info', 'debug'],
        describe: 'Log level',
    })
    .option('data-dir', {
        type: 'string',
        default: './data',
        describe: 'Directory for persistent data',
    })
    .option('total-nodes', {
        type: 'number',
        default: 4,
        describe: 'Total nodes in PBFT cluster (n=4 for f=1)',
    })
    .option('view-timeout', {
        type: 'number',
        default: 5000,
        describe: 'View change timeout in ms',
    })
    .help()
    .argv;

// ─── Apply log level ──────────────────────────────────────────────────────────
if (argv['log-level']) {
    // setLogLevel(argv['log-level']);
}

// ─── Parse peers ──────────────────────────────────────────────────────────────
const peerUrls = argv.peers.split(',').map(p => {
    const trimmed = p.trim();
    // Convert "node1:4000" → "http://node1:4000"
    let url = trimmed.startsWith('http') ? trimmed : `http://${trimmed}`;
    // Nếu chứa :4000, thay thành :5000
    if (url.includes(':4000')) {
        url = url.replace(':4000', ':5000');
    }
    return url;
});

logInfo(`   PBFT Node ${argv.id} (${argv.name}) starting...`);
logInfo(`   HTTP:  http://0.0.0.0:${argv['http-port']}`);
logInfo(`   P2P:   ${argv['p2p-port']}`);
logInfo(`   Peers: ${argv.peers}`);
logInfo(`   Byzantine: ${argv.byzantine}`);
logInfo(`   Data dir: ${argv['data-dir']}`);
logInfo(`   Total nodes: ${argv['total-nodes']}`);

// ─── PBFTNode Class Definition ──────────────────────────────────────────────

/**
 * PBFTNode – Full node sử dụng PBFT consensus thay thế PoW.
 *
 * Extends BlockchainNode, thêm PBFTService thông qua Dependency Injection.
 * Ghi đè handleNewBlock() để validate bằng commitProofs thay vì PoW difficulty.
 *
 * Tham khảo: Castro & Liskov (1999) – PBFT, OSDI
 *
 * @class PBFTNode
 * @extends BlockchainNode
 */
class PBFTNode extends BlockchainNode {
    /**
     * @param {string} nodeId - ID của node
     * @param {number} port   - Port Express server
     * @param {string[]} [initialPeers=[]] - URL của các peer ban đầu
     * @param {Object} pbftConfig - PBFT configuration
     * @param {number} pbftConfig.totalNodes - Tổng số nodes trong PBFT cluster
     * @param {number} [pbftConfig.viewTimeout=5000] - ms timeout trước view change
     */
    constructor(nodeId, port = 3000, initialPeers = [], pbftConfig = {}) {
        super(nodeId, port, initialPeers);

        if (!pbftConfig.totalNodes) {
            throw new Error('PBFTNode: pbftConfig.totalNodes is required (min 4)');
        }

        try {
			// === Execution Layer (L3) setup ===
			logInfo(`[PBFTNode] Creating BatteryStateStore...`);
			const stateStore = new BatteryStateStore();
			this.blockchain.batteryStateStore = stateStore;

			logInfo(`[PBFTNode] Creating ContractRegistry...`);
			const contractRegistry = new ContractRegistry();
			
			logInfo(`[PBFTNode] Creating BatteryNFTContract...`);
			const batteryContract = new BatteryNFTContract(batterySchemas);
			
			logInfo(`[PBFTNode] Registering contract types...`);
			Object.values(TX_TYPE).forEach(type => contractRegistry.register(type, batteryContract));
			
			logInfo(`[PBFTNode] Creating SmartContractEngine...`);
			this.contractEngine = new SmartContractEngine(contractRegistry, stateStore);
			
			logInfo(`[PBFTNode] Creating ExecutionEngine...`);
			this.executionEngine = new ExecutionEngine({
				contractEngine: this.contractEngine,
				stateStore,
			});
			logInfo(`[PBFTNode] ExecutionEngine created successfully`);

			this.blockchain.onBlocksRestored = (blocks) => this.executionEngine.rebuildState(blocks);

		} catch (error) {
			logError(`[PBFTNode] Failed to initialize Execution Layer:`, error.message);
			throw error;
		}
		
		try {
			// === PBFT Service (DI) ===
			logInfo(`[PBFTNode] Creating CryptoService...`);
			this.cryptoServiceInstance = new CryptoService();
			
			logInfo(`[PBFTNode] Creating PBFTService with executionInterface: ${!!this.executionEngine}`);
			this.pbftService = new PBFTService({
				nodeId,
				cryptoService: this.cryptoServiceInstance,
				totalNodes: pbftConfig.totalNodes,
				viewTimeout: pbftConfig.viewTimeout ?? PBFT_CONFIG?.VIEW_TIMEOUT_MS ?? 5000,
				executionInterface: this.executionEngine,
			});
			logInfo(`[PBFTNode] PBFTService created successfully`);

		} catch (error) {
			logError(`[PBFTNode] Failed to initialize PBFT Service:`, error.message);
			throw error;
		}
		
		this._mountPBFTRoutes();
		
        // Kết nối PBFTService callbacks với node handlers
        this.pbftService.setCallbacks({
            onBlockCommitted: (block) => this._handlePBFTCommit(block),
            onSendMessage: (message) => this._broadcastPBFTMessage(message),
            onViewChanged: async (newView, newPrimaryIdx) => {
                logInfo(`[PBFTNode] View changed: ${newView}, new primary index: ${newPrimaryIdx}`);
                if (this.pbftService.isPrimary()) {
                    const txs = this.mempool?.getTransactions?.(1) ?? [];
                    if (txs.length > 0) {
                        logInfo(`[PBFTNode] Auto re-proposal after view change (${txs.length} TX in mempool)`);
                        try { await this.proposeBlock(); }
                        catch (err) { logError(`[PBFTNode] Auto re-proposal failed:`, err.message); }
                    }
                }
            }
        });

        const keyPair = this.cryptoServiceInstance.generateKeyPair();
        this._nodePrivateKey = keyPair.privateKey;
        this._nodePublicKey = keyPair.publicKey;

        this.peerPublicKeys = new Map();
        this.peerPublicKeys.set(nodeId, keyPair.publicKey);

        // ── Byzantine mode ───────────────────────────────────────────────────────
        this._byzantineMode = pbftConfig.byzantine || false;
        if (this._byzantineMode) {
            logInfo(`[PBFTNode] ${nodeId} running in BYZANTINE mode (fault injection enabled)`);
        }

        logInfo(`PBFTNode ${nodeId} initialized (PBFT mode, n=${pbftConfig.totalNodes})`);
    }
	
	/**
	 * Mount PBFT routes sau khi pbftService đã được tạo
	 */
	_mountPBFTRoutes() {
		if (!this.pbftService) {
			logError(`[PBFTNode] Cannot mount PBFT routes: pbftService is undefined`);
			return;
		}
		
		const pbftRoutes = require('../routes/pbft')(this.pbftService, this);
		this.app.use('/pbft', pbftRoutes);
		logInfo(`[PBFTNode] PBFT routes mounted at /pbft (after PBFTService creation)`);

		// ── Public key endpoint ────────────────────────────────────────────────
		this.app.get('/pbft/publicKey', (req, res) => {
			res.json({
				success: true,
				nodeId: this.nodeId,
				publicKey: this._nodePublicKey,
				byzantine: this._byzantineMode,
			});
		});

		// ── CS Certificate endpoint ─────────────────────────────────────────────
		this.app.get('/pbft/cs-certificate', (req, res) => {
			if (this.cooperationService && this.cooperationService.getCSCertificate) {
				const cert = this.cooperationService.getCSCertificate(this.nodeId);
				if (cert) {
					res.json({ success: true, certificate: cert });
					return;
				}
			}
			res.json({ success: false, message: 'No CS certificate available' });
		});

		// ── Metrics endpoint ────────────────────────────────────────────────────
		this.app.get('/metrics', (req, res) => {
			const status = this.pbftService ? this.pbftService.getStatus() : null;
			const chainLength = this.blockchain.blocks?.length || 0;
			res.json({
				nodeId: this.nodeId,
				byzantine: this._byzantineMode,
				chainLength,
				pbft: status,
				mempoolSize: this.mempool?.size?.() || 0,
				timestamp: Date.now(),
			});
		});
	}
	
    /**
     * Thiết lập thêm PBFT routes khi setup API
     */
    setupApiRoutes() {
		// Gọi parent để mount routes cơ bản (blockchain, mempool, wallet, gossip, nodes, health)
		super.setupApiRoutes();
		
		// ── Public key endpoint – mount NGAY, không phụ thuộc pbftService ──
		this.app.get('/pbft/publicKey', (req, res) => {
			res.json({
				success: true,
				nodeId: this.nodeId,
				publicKey: this._nodePublicKey,
				byzantine: this._byzantineMode,
			});
		});

		// ── CS Certificate endpoint ─────────────────────────────────────────────
		this.app.get('/pbft/cs-certificate', (req, res) => {
			if (this.cooperationService && this.cooperationService.getCSCertificate) {
				const cert = this.cooperationService.getCSCertificate(this.nodeId);
				if (cert) {
					res.json({ success: true, certificate: cert });
					return;
				}
			}
			res.json({ success: false, message: 'No CS certificate available' });
		});

		// ── Metrics endpoint ────────────────────────────────────────────────────
		this.app.get('/metrics', (req, res) => {
			const status = this.pbftService ? this.pbftService.getStatus() : null;
			const chainLength = this.blockchain.blocks?.length || 0;
			res.json({
				nodeId: this.nodeId,
				byzantine: this._byzantineMode,
				chainLength,
				pbft: status,
				mempoolSize: this.mempool?.size?.() || 0,
				timestamp: Date.now(),
			});
		});

		// ── PBFT routes – chỉ mount khi pbftService tồn tại ──────────────────
		if (!this.pbftService) {
			logError(`[PBFTNode] PBFT service is undefined, routes not mounted`);
			return;
		}

		const pbftRoutes = require('../routes/pbft')(this.pbftService, this);
		this.app.use('/pbft', pbftRoutes);
		logInfo(`[PBFTNode] PBFT routes mounted at /pbft`);
	}

    /**
     * Override gossip listeners để thêm PBFT_MESSAGE handler.
     */
    setupGossipListeners() {
        super.setupGossipListeners();

        this.gossipService.on('PBFT_MESSAGE', (gossipData) => {
            try {
                const message = gossipData?.data ?? gossipData;
                if (!message || !message.type) {
                    logError('[PBFTNode] Received invalid PBFT_MESSAGE (no type)');
                    return;
                }

                const senderPubKey = this.peerPublicKeys.get(message.senderId) || null;

                // ── Byzantine mode: drop 20% of messages ──────────────────────
                if (this._byzantineMode && Math.random() < 0.2) {
                    logInfo(`[Byzantine] ${this.nodeId} DROPPING PBFT ${message.type} from ${message.senderId}`);
                    return;
                }

                logInfo(`[PBFTNode] Received PBFT ${message.type} from ${message.senderId}`);

                switch (message.type) {
                    case 'PRE-PREPARE':
                        this.pbftService.onPrePrepare(message, senderPubKey, this._nodePrivateKey)
                            .catch(err => logError('[PBFTNode] onPrePrepare error:', err.message));
                        break;
                    case 'PREPARE':
                        this.pbftService.onPrepare(message, senderPubKey, this._nodePrivateKey);
                        break;
                    case 'COMMIT':
                        this.pbftService.onCommit(message, senderPubKey);
                        break;
                    case 'VIEW-CHANGE':
                        this.pbftService.onViewChange(message, senderPubKey);
                        break;
                    default:
                        logError(`[PBFTNode] Unknown PBFT message type: ${message.type}`);
                }
            } catch (err) {
                logError('[PBFTNode] Error processing PBFT_MESSAGE:', err);
            }
        });

        logInfo(`[PBFTNode] PBFT_MESSAGE gossip listener registered`);
    }

    /**
     * Override syncOnStartup để dùng PBFT chain validation.
     */
    async syncOnStartup() {
        const allPeers = this.gossipService.getPeers
        ? this.gossipService.getPeers()
        : (this.gossipService.nodes || []);

		// CHỈ lọc bỏ chính node, KHÔNG lọc localhost
		const peers = allPeers.filter(p => {
			const peerUrl = p.url || p;
			const isSelf = peerUrl.includes(`node${this.nodeId}`) || 
						  (peerUrl.includes('localhost') && this.nodeId === '1');
			return !isSelf;
		});

		if (peers.length === 0) {
			logInfo(`[PBFTNode] ${this.nodeId}: No peers to sync from on startup`);
			return;
		}

		logInfo(`[PBFTNode] ${this.nodeId}: PBFT startup sync – checking ${peers.length} peer(s)...`);

        let keysExchanged = false;
		for (let attempt = 1; attempt <= 5; attempt++) {
			logInfo(`[PBFTNode] ${this.nodeId}: Key exchange attempt ${attempt}/5...`);
			await this._exchangePeerPublicKeys(peers);
			
			// Kiểm tra xem đã có keys chưa
			const hasKeys = this.peerPublicKeys.size > 1;
			if (hasKeys) {
				keysExchanged = true;
				logInfo(`[PBFTNode] ${this.nodeId}: Keys exchanged successfully (${this.peerPublicKeys.size} keys)`);
				break;
			}
			// Đợi 2s trước khi retry
			await new Promise(resolve => setTimeout(resolve, 2000));
		}

		if (!keysExchanged) {
			logInfo(`[PBFTNode] ${this.nodeId}: Warning - no peer public keys after 5 attempts, continuing without signature verification`);
		}

        if (this.cooperationService) {
            await this._exchangeCSCertificates(peers);
        }

        // Fetch block count từ tất cả peers
        const results = await Promise.allSettled(
            peers.map(async peer => {
                try {
					let peerUrl = peer.url;
					if (peerUrl.includes(':4000')) {
						peerUrl = peerUrl.replace(':4000', ':5000');
					}
                    const res = await fetch(`${peer.url}/blockchain/info`);
                    if (!res.ok) return null;
                    const data = await res.json();
                    return { peer, totalBlocks: data?.blockchain?.totalBlocks ?? 0 };
                } catch {
                    return null;
                }
            })
        );

        let bestPeer = null;
        let bestLength = this.blockchain.blocks.length;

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
            logInfo(`[PBFTNode] ${this.nodeId}: Chain up to date (${this.blockchain.blocks.length} blocks)`);
            return;
        }

        try {
            logInfo(`[PBFTNode] ${this.nodeId}: Downloading PBFT chain from ${bestPeer.url} (${bestLength} blocks > local ${this.blockchain.blocks.length})`);
            const res = await fetch(`${bestPeer.url}/blockchain`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();

            const peerBlocks = data?.blockchain?.blocks;
            if (!peerBlocks) throw new Error('No blocks in peer response');

            const validationOptions = {
                cryptoService: this.cryptoServiceInstance,
                peerPublicKeys: this.peerPublicKeys
            };

            if (this.blockchain.validatePeerBlocksPBFT(peerBlocks, this.pbftService.totalNodes, validationOptions)) {
                this.blockchain.blocks = peerBlocks;
                await this.blockchain.saveToStorage();
                logInfo(`[PBFTNode] ${this.nodeId}: PBFT startup sync complete – ${this.blockchain.blocks.length} blocks (all commitProofs verified)`);
            } else {
                logError(`[PBFTNode] ${this.nodeId}: Peer chain FAILED PBFT validation (insufficient commitProofs), rejecting sync`);
            }
        } catch (error) {
            logError(`[PBFTNode] ${this.nodeId}: Startup sync failed:`, error.message);
        }
    }
	
	// pbftNode.js – thêm method mới
	async ensurePeerPublicKeys(peers, maxAttempts = 10, delayMs = 2000) {
		logInfo(`[PBFTNode] ${this.nodeId}: Ensuring peer public keys (${maxAttempts} attempts)...`);
		
		// Lọc bỏ chính node, KHÔNG lọc localhost
		const otherPeers = peers.filter(p => {
			const peerUrl = p.url || p;
			const isSelf = peerUrl.includes(`node${this.nodeId}`) || 
						  (peerUrl.includes('localhost') && this.nodeId === '1');
			return !isSelf;
		});
		
		logInfo(`[PBFTNode] ${this.nodeId}: Found ${otherPeers.length} other peers (excluding self)`);
		
		if (otherPeers.length === 0) {
			logInfo(`[PBFTNode] ${this.nodeId}: No other peers found for key exchange.`);
			return false;
		}
		
		for (let attempt = 1; attempt <= maxAttempts; attempt++) {
			await this._exchangePeerPublicKeys(otherPeers);
			
			const peerKeyCount = this.peerPublicKeys.size - 1;
			if (peerKeyCount >= otherPeers.length) {
				logInfo(`[PBFTNode] ${this.nodeId}: All ${peerKeyCount} peer public keys fetched successfully!`);
				return true;
			}
			
			logInfo(`[PBFTNode] ${this.nodeId}: Attempt ${attempt}/${maxAttempts}: ${peerKeyCount}/${otherPeers.length} keys fetched, retrying in ${delayMs}ms...`);
			await new Promise(resolve => setTimeout(resolve, delayMs));
		}
		
		logError(`[PBFTNode] ${this.nodeId}: Failed to fetch all peer public keys after ${maxAttempts} attempts.`);
		return false;
	}

    /**
     * Fetch public keys từ tất cả peers và register vào peerPublicKeys.
     */
    async _exchangePeerPublicKeys(peers) {
		// Chỉ lọc bỏ chính node dựa trên nodeId
		const otherPeers = peers.filter(p => {
			const peerUrl = p.url || p;
			// Chỉ bỏ qua nếu URL chứa nodeId của chính node
			const isSelf = peerUrl.includes(`node${this.nodeId}`) || 
						  (peerUrl.includes('localhost') && this.nodeId === '1');
			return !isSelf;
		});
		
		logInfo(`[PBFTNode] ${this.nodeId}: Fetching public keys from ${otherPeers.length} peers...`);
		
		const results = await Promise.allSettled(
			otherPeers.map(async peer => {
				try {
					let peerUrl = peer.url || peer;
					// Nếu URL là localhost, thay bằng hostname để container có thể gọi
					if (peerUrl.includes('localhost')) {
						// Giả định nodeId từ URL (node1 → port 5001, node2 → port 5002)
						// Hoặc dùng hostname từ docker-compose
					}
					// Đổi port nếu cần
					if (peerUrl.includes(':4000')) {
						peerUrl = peerUrl.replace(':4000', ':5000');
					}
					const url = `${peerUrl}/pbft/publicKey`;
					logInfo(`[PBFTNode] ${this.nodeId}: Fetching key from ${url}`);
					
					const res = await fetch(url);
					if (!res.ok) {
						logInfo(`[PBFTNode] ${this.nodeId}: Failed to fetch key from ${peerUrl} (HTTP ${res.status})`);
						return null;
					}
					const data = await res.json();
					if (data?.success && data.nodeId && data.publicKey) {
						logInfo(`[PBFTNode] ${this.nodeId}: Successfully fetched key for ${data.nodeId}`);
						return { nodeId: data.nodeId, publicKey: data.publicKey };
					}
					logInfo(`[PBFTNode] ${this.nodeId}: Invalid response from ${peerUrl}`);
					return null;
				} catch (err) {
					logInfo(`[PBFTNode] ${this.nodeId}: Error fetching key from ${peer.url}: ${err.message}`);
					return null;
				}
			})
		);

		let registered = 0;
		for (const result of results) {
			if (result.status === 'fulfilled' && result.value) {
				const { nodeId, publicKey } = result.value;
				if (!this.peerPublicKeys.has(nodeId)) {
					this.peerPublicKeys.set(nodeId, publicKey);
					registered++;
					logInfo(`[PBFTNode] ${this.nodeId}: Registered public key for ${nodeId}`);
				}
			}
		}

		logInfo(`[PBFTNode] ${this.nodeId}: Registered ${registered} new peer public key(s). Total keys: ${this.peerPublicKeys.size}`);
		return registered;
	}

    /**
     * Fetch CS certificates từ tất cả peers và import vào cooperationService.
     */
    async _exchangeCSCertificates(peers) {
        const results = await Promise.allSettled(
            peers.map(async peer => {
                try {
					let peerUrl = peer.url;
					if (peerUrl.includes(':4000')) {
						peerUrl = peerUrl.replace(':4000', ':5000');
					}
                    const res = await fetch(`${peer.url}/pbft/cs-certificate`);
                    if (!res.ok) return null;
                    const data = await res.json();
                    if (data?.success && data.certificate) {
                        return data.certificate;
                    }
                    return null;
                } catch {
                    return null;
                }
            })
        );

        let imported = 0;
        for (const result of results) {
            if (result.status !== 'fulfilled' || !result.value) continue;

            const cert = result.value;
            if (!cert.nodeId || cert.nodeCS === undefined) continue;

            const issuerPublicKey = this.peerPublicKeys.get(cert.nodeId);
            const { valid, reason } = this.cooperationService.verifyCSCertificate(cert, issuerPublicKey);

            if (!valid) {
                logInfo(`[PBFTNode] ${this.nodeId}: CS cert from ${cert.nodeId} rejected – ${reason}`);
                continue;
            }

            this.cooperationService.importExternalCS(cert.nodeId, cert.nodeCS, cert.nodeId);
            imported++;
        }

        if (imported > 0) {
            logInfo(`[PBFTNode] ${this.nodeId}: Imported ${imported} CS certificate(s) from peers`);
        }
    }

    /**
     * Ghi đè handleNewBlock để dùng PBFT validation thay vì PoW.
     */
    async handleNewBlock(blockData) {
        try {
            logInfo(`[PBFTNode] ${this.nodeId}: Received new block ${blockData.index} via non-PBFT channel (gossip bridge)`);

            const isValid = this.blockchain.validateSingleBlock(
                blockData,
                'pbft',
                this.pbftService.totalNodes
            );

            if (isValid) {
                this.blockchain.addBlock(blockData);
                await this.blockchain.saveToStorage();
                logInfo(`[PBFTNode] Block ${blockData.index} added (PBFT-validated)`);
            } else {
                logError(`[PBFTNode] Block ${blockData.index} failed PBFT validation, rejecting`);
            }
        } catch (error) {
            logError(`[PBFTNode] Error processing block:`, error);
        }
    }

    /**
     * Primary propose block mới vào PBFT consensus round.
     */
    async proposeBlock() {
        if (!this.pbftService.isPrimary()) {
            throw new Error(`${this.nodeId} is not the current PBFT Primary`);
        }

        // ── Byzantine mode: propose invalid block ────────────────────────────
        if (this._byzantineMode && Math.random() < 0.1) {
            logInfo(`[Byzantine] ${this.nodeId} proposing INVALID block (fault injection)`);
            const txs = this.mempool.getTransactions ? this.mempool.getTransactions(1) : [];
            const block = this.blockchain.getNextBlock(txs);
            block.transactions = []; // Corrupt: drop transactions
            const prevBlock = this.blockchain.getPreviousBlock();
            const lastAppHash = prevBlock?.appHash ?? null;
            const message = await this.pbftService.propose(block, this._nodePrivateKey, lastAppHash);
            logInfo(`[Byzantine] ${this.nodeId} proposed CORRUPT block ${block.index}`);
            return message;
        }

        const txs = this.mempool?.transactions 
        ? Array.from(this.mempool.transactions.values()).slice(0, 10)
        : [];
        const block = this.blockchain.getNextBlock(txs);
        block.proposer = this.nodeId;
		block.createdAt = Date.now();
		
        const prevBlock = this.blockchain.getPreviousBlock();
        const lastAppHash = prevBlock?.appHash ?? null;

        const message = await this.pbftService.propose(block, this._nodePrivateKey, lastAppHash);
        logInfo(`[PBFTNode] ${this.nodeId} proposed block ${block.index}`);
        return message;
    }

    /**
     * Callback khi PBFTService commit một block.
     */
    async _handlePBFTCommit(block) {
        try {
            const commitTime = Date.now();
            if (Array.isArray(block.transactions)) {
                for (const tx of block.transactions) {
                    if (tx.committedAt === null || tx.committedAt === undefined) {
                        tx.committedAt = commitTime;
                    }
                }
            }

            // ── Record latency for TN3 ────────────────────────────────────────
            const latencyMs = commitTime - (block.createdAt || commitTime);
            logInfo(`[LATENCY] block=${block.index} node=${this.nodeId} latency=${latencyMs}ms`);

            this.blockchain.addBlock(block);
            await this.blockchain.saveToStorage();
            await this.executionEngine.finalizeBlock(block, block.contractResults || []);

            if (block.transactions && this.mempool.removeTransactions) {
                this.mempool.removeTransactions(block.transactions.map(tx => tx.hash));
            }

            logInfo(`[PBFTNode] Block ${block.index} committed to chain`);
        } catch (error) {
            logError(`[PBFTNode] Error committing block:`, error);
        }
    }

    /**
     * Broadcast PBFT message đến tất cả peers qua gossip.
     */
    async _broadcastPBFTMessage(message) {
        try {
            const gossipMsg = {
                type: 'PBFT_MESSAGE',
                data: message,
                timestamp: Date.now(),
                senderId: this.nodeId
            };
            await this.gossipService.broadcast(gossipMsg);
        } catch (error) {
            logError(`[PBFTNode] Failed to broadcast PBFT message:`, error);
        }
    }

    /**
     * Đăng ký public key của peer node.
     */
    registerPeerPublicKey(nodeId, publicKey) {
        this.peerPublicKeys.set(nodeId, publicKey);
        logInfo(`[PBFTNode] Registered public key for peer ${nodeId}`);
    }

    /**
     * Bắt đầu auto-proposal loop.
     */
    startAutoProposal(intervalMs = 3000, txThreshold = 1) {
		this.stopAutoProposal();
		logInfo(`[PBFTNode] T5: Auto-proposal started (interval=${intervalMs}ms, threshold=${txThreshold} TX)`);
		this._autoProposalTimer = setInterval(async () => {
			const isPrimary = this.pbftService.isPrimary();
			const isActive = this.pbftService.isActive;
			
			// Lấy transactions từ mempool (dùng Map)
			const txs = this.mempool?.transactions 
				? Array.from(this.mempool.transactions.values()) 
				: [];
			
			logInfo(`[PBFTNode] T5: Check - isPrimary=${isPrimary}, isActive=${isActive}, txs=${txs.length}`);
			
			if (!isPrimary) return;
			if (isActive) return;
			if (txs.length >= txThreshold) {
				logInfo(`[PBFTNode] T5: Proposing block with ${txs.length} TX...`);
				try { await this.proposeBlock(); }
				catch (err) { logError(`[PBFTNode] T5: Auto-proposal failed:`, err.message); }
			} else {
				logInfo(`[PBFTNode] T5: Not enough TX (${txs.length} < ${txThreshold})`);
			}
		}, intervalMs);
	}

    /** Dừng auto-proposal loop */
    stopAutoProposal() {
        if (this._autoProposalTimer) {
            clearInterval(this._autoProposalTimer);
            this._autoProposalTimer = null;
            logInfo(`[PBFTNode] T5: Auto-proposal stopped`);
        }
    }

    /**
     * Lấy thông tin PBFT status
     */
    getPBFTStatus() {
        return this.pbftService.getStatus();
    }
}

// ─── Main Entry Point ─────────────────────────────────────────────────────────

async function main() {
    try {
        const nodeId = argv.id;
        const port = argv['http-port'];
        const initialPeers = peerUrls;

        const pbftConfig = {
            totalNodes: argv['total-nodes'],
            viewTimeout: argv['view-timeout'],
            byzantine: argv.byzantine,
        };

        const node = new PBFTNode(nodeId, port, initialPeers, pbftConfig);

        // Start server
        await node.start();

        // ─── Đợi cluster stabilize và exchange keys ──────────────────────────
        logInfo(`[PBFTNode] ${nodeId}: Waiting 5s for cluster to stabilize...`);
        await new Promise(resolve => setTimeout(resolve, 5000));

        const peers = node.gossipService.getPeers ? 
            node.gossipService.getPeers() : 
            (node.gossipService.nodes || []);

        if (peers.length > 0) {
            // Retry exchange keys với backoff
            const success = await node.ensurePeerPublicKeys(peers, 10, 2000);
            if (!success) {
                logError(`[PBFTNode] ${nodeId}: Continuing without peer public keys - signature verification will fail!`);
            }
        } else {
            logInfo(`[PBFTNode] ${nodeId}: No peers found for key exchange.`);
        }

        // Start auto-proposal
        node.startAutoProposal(3000, 1);

        // ── Graceful shutdown ─────────────────────────────────────────────────
        const shutdown = () => {
            logInfo(`[PBFTNode] ${nodeId} shutting down...`);
            node.stopAutoProposal();
            process.exit(0);
        };

        process.on('SIGTERM', shutdown);
        process.on('SIGINT', shutdown);

        logInfo(`[PBFTNode] ${nodeId} ready on port ${port}`);

        // Keep process alive
        await new Promise(() => {});
    } catch (error) {
        logError(`[PBFTNode] Fatal error:`, error);
        process.exit(1);
    }
}

// ─── Run if called directly ──────────────────────────────────────────────────

if (require.main === module) {
    main();
}

module.exports = PBFTNode;