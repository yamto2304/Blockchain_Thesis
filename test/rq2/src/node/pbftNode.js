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

const fs = require('fs');
const path = require('path');
const BlockchainNode = require('./blockchainNode');
const PBFTService = require('../consensus/pbftService');
const CryptoService = require('../service/cryptoService');
// v3.1 (D2, 2026-10-25): PoC-BFT tách khỏi luồng đồng thuận — PBFTNode không import / không tạo CooperationService.
//   Mã PoC-BFT giữ nguyên để triển khai lại sau (service/cooperationService.js, nhánh cooperationService trong
//   PBFTService, _exchangeCSCertificates bên dưới). Bật lại: import + tạo + truyền vào PBFTService như trước, và đưa
//   weightSnapshot / weightSnapshotHeight trở lại computeBlockHash (utils/blockHash.js).
const { logInfo, logError, setLogLevel } = require('../utils/logger');
const { writeFileAtomicSync } = require('../utils/helper'); // v3.1 (O-21): ghi node-key.json atomic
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
    setLogLevel(argv['log-level']); // v3.1 (fix O-10): logger.js giờ có setLogLevel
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
 * Ghi đè handleNewBlock(): khối qua gossip NEW_BLOCK không được nối trực tiếp, chỉ kích hoạt sync có kiểm chứng (v3.1, O-07).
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
			// v3.1 (O-28): giao dịch hợp đồng không thực thi được với trạng thái đã commit không vào mempool (CheckTx)
			this.mempool.setTxChecker((tx) => this.executionEngine.checkTransaction(tx));

		} catch (error) {
			logError(`[PBFTNode] Failed to initialize Execution Layer:`, error.message);
			throw error;
		}
		
		try {
			// === PBFT Service (DI) ===
			logInfo(`[PBFTNode] Creating CryptoService...`);
			this.cryptoServiceInstance = new CryptoService();

			// v3.1 (D2, 2026-10-25): không tạo CooperationService và không truyền vào PBFTService — PoC-BFT tách khỏi
			//   luồng đồng thuận (không tính / ghi / kiểm bảng trọng số ở mỗi khối, không trao đổi chứng chỉ CS lúc khởi
			//   động: _exchangeCSCertificates chỉ chạy khi this.cooperationService có giá trị). Trước đây (từ 2026-08-30)
			//   service được tạo ở đây và tiêm vào PBFTService.
			this.cooperationService = null;

			logInfo(`[PBFTNode] Creating PBFTService with executionInterface: ${!!this.executionEngine}`);
			this.pbftService = new PBFTService({
				nodeId,
				cryptoService: this.cryptoServiceInstance,
				totalNodes: pbftConfig.totalNodes,
				viewTimeout: pbftConfig.viewTimeout ?? PBFT_CONFIG?.VIEW_TIMEOUT_MS ?? 5000,
				executionInterface: this.executionEngine,
				blockchain: this.blockchain,
			});
			logInfo(`[PBFTNode] PBFTService created successfully`);

			// 2026-10-17: KHÔNG nối ledger strike vào reliabilityScore nữa. (1) Không có tác dụng lên
			// quorum: computeWeightsAtHeight() không dùng _computeReliabilityScore (chỉ computeNodeCS dùng).
			// (2) Ledger strike là state cục bộ, không tất định giữa các node — đưa vào trọng số sẽ làm
			// bảng trọng số lệch nhau và _verifyWeightSnapshot từ chối mọi khối. Bật lại khi strike on-chain.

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
                    // 2026-10-17 (A2): có khối PREPARED cần đề xuất lại → propose kể cả khi mempool rỗng
                    const reproposal = this.pbftService.hasPendingReproposal();
                    if (txs.length > 0 || reproposal) {
                        logInfo(`[PBFTNode] Auto re-proposal after view change (${txs.length} TX in mempool${reproposal ? ', re-proposing PREPARED block' : ''})`);
                        try { await this.proposeBlock(); }
                        catch (err) { logError(`[PBFTNode] Auto re-proposal failed:`, err.message); }
                    }
                }
            },
            // 2026-10-17 (A1): nhận khối ở độ cao cao hơn đỉnh chuỗi local → đồng bộ từ peer
            onNeedSync: () => this._catchUpFromPeers(),
            // v3.1 (O-18): ≥ f+1 validator đã ở view cao hơn → lấy NEW-VIEW của view đó từ peer
            onNeedNewView: (view) => this._fetchNewViewFromPeers(view),
            // v3.1 (O-22): ghi atomic trạng thái an toàn TRƯỚC khi gửi phiếu (ném lỗi → phiếu không được gửi)
            onPersistState: (state) => this.storage.saveConsensusStateSync(state),
            // v3.1 (T-60, O-27): backup "đang chờ yêu cầu" khi mempool còn giao dịch (đã qua CheckTx / recheck, O-28)
            hasPendingRequests: () => (this.mempool?.transactions?.size || 0) > 0,
        });

        // v3.1 (O-22): nạp view / khoá / phiếu đã ký trước khi xử lý thông điệp nào. File hỏng → dừng khởi động
        //   (loadConsensusStateSync ném lỗi) thay vì chạy tiếp với trạng thái trống.
        const savedConsensusState = this.storage.loadConsensusStateSync();
        if (savedConsensusState) this.pbftService.restorePersistentState(savedConsensusState);

        // v3.1 (fix O-02): dùng lại khóa đã lưu thay vì sinh mới mỗi lần khởi động
        const keyPair = this._loadOrCreateNodeKey();
        this._nodePrivateKey = keyPair.privateKey;
        this._nodePublicKey = keyPair.publicKey;
        // 2026-10-17 (E1 fix): PBFTService tự ký các thông điệp nó tự sinh (VIEW-CHANGE, HEARTBEAT)
        this.pbftService.setSigningKey(keyPair.privateKey);

        this.peerPublicKeys = new Map();
        this.peerPublicKeys.set(nodeId, keyPair.publicKey);
        // 2026-10-17 (B2): PBFTService verify chữ ký trong evidence bằng cùng bảng khóa (truyền tham chiếu —
        // các khóa trao đổi sau đó được thấy ngay)
        this.pbftService.setPeerPublicKeys(this.peerPublicKeys);

        // 2026-10-17: mọi đường đồng bộ chuỗi (startup, gossip sync, POST /blockchain/sync) dùng
        // kiểm tra PBFT (tính lại hash + ≥2f+1 commitProofs có verify ECDSA). Trước đây các đường này
        // chỉ kiểm tra liên kết.
        this.blockchain.peerChainValidator = (peerBlocks) => this.blockchain.validatePeerBlocksPBFT(
            peerBlocks,
            this.pbftService.totalNodes,
            { cryptoService: this.cryptoServiceInstance, peerPublicKeys: this.peerPublicKeys }
        );
        // 2026-10-17: khối nhận qua sync được thực thi bằng ĐÚNG đường commit của khối commit qua PBFT
        // (_finalizeCommittedBlock → finalizeBlock), thay cho rebuildState toàn chuỗi — giữ C2 của paper:
        // state chỉ đổi qua f_commit, gọi từ một chỗ duy nhất trong composition root.
        this.blockchain.onSyncedBlock = async (block) => {
            await this._finalizeCommittedBlock(block);
            await this._updateMempoolAfterCommit(block);
        };

        // ── Byzantine mode ───────────────────────────────────────────────────────
        this._byzantineMode = pbftConfig.byzantine || false;
        if (this._byzantineMode) {
            logInfo(`[PBFTNode] ${nodeId} running in BYZANTINE mode (fault injection enabled)`);
        }

        // v3.x ADDITION: deterministic appHash fault injector.
        // Reads process.env.INJECT_APPHASH_FAULT_AT_BLOCK at boot.
        // Numeric value -> arm at that block index; empty/non-numeric -> disarmed.
        // Logged UNCONDITIONALLY so the next run is self-verifying.
        const _injEnvRaw = (typeof process !== 'undefined' && process.env && process.env.INJECT_APPHASH_FAULT_AT_BLOCK) || '';
        const _injMatch = _injEnvRaw.match(/^(\d+)$/);
        this._appHashInjectBlock = _injMatch ? parseInt(_injMatch[1], 10) : null;
        if (this._appHashInjectBlock !== null) {
            logInfo(`[FAULT INJECTOR ARMED] targeting block #${this._appHashInjectBlock} on ${this.nodeId} (env INJECT_APPHASH_FAULT_AT_BLOCK=${_injEnvRaw})`);
        } else {
            logInfo(`[FAULT INJECTOR DISARMED] env INJECT_APPHASH_FAULT_AT_BLOCK='${_injEnvRaw}' on ${this.nodeId} (empty/non-numeric = no inject)`);
        }

        logInfo(`PBFTNode ${nodeId} initialized (PBFT mode, n=${pbftConfig.totalNodes})`);
    }
	
	/**
	 * Mount PBFT routes sau khi pbftService đã được tạo
	 */
	_mountPBFTRoutes() {
		if (!this.pbftService) {
			logError(`[PBFTNode] Cannot mount PBFT routes right now: pbftService is undefined`);
			if (!this._pbftRoutesDeferred) {
				this._pbftRoutesDeferred = true;
				setImmediate(() => {
					this._pbftRoutesDeferred = false;
					if (this.pbftService) this._mountPBFTRoutes();
				});
			}
			return;
		}

		// 2026-10-17: chỉ mount 1 lần (trước đây được gọi cả từ constructor lẫn từ setImmediate
		// của setupApiRoutes → router /pbft bị mount 2 lần).
		if (this._pbftRoutesMounted) return;
		this._pbftRoutesMounted = true;

		const pbftRoutes = require('../routes/pbft')(this.pbftService, this);
		this.app.use('/pbft', pbftRoutes);
		logInfo(`[PBFTNode] PBFT routes mounted at /pbft (after PBFTService creation)`);
		// 2026-10-17: bỏ các route app-level trùng lặp (/pbft/publicKey, /pbft/cs-certificate, /metrics)
		// từng được đăng ký lại ở đây. /pbft/publicKey đã có ở setupApiRoutes(); /pbft/cs-certificate
		// do router xử lý (exportCSCertificate); /metrics do routes/health.js xử lý.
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

		// 2026-10-17 fix: bỏ route app-level /pbft/cs-certificate (gọi getCSCertificate không tồn tại
		// nên luôn trả success:false và che route đúng trong routes/pbft.js dùng exportCSCertificate),
		// và bỏ /metrics trùng (routes/health.js đã đăng ký trước nên route này không bao giờ chạy).

		// ── PBFT routes – mount ngay neu pbftService ready, neu chua thi defer 1 lan ───
		// Race-fix 2026-08-29: BlockchainNode parent.start() calls setupApiRoutes() while PBFTNode
		//    child constructor is still mid-initialization (parent setupApiRoutes fires BEFORE the
		//    `this.pbftService = new PBFTService(...)` line at 186 of pbftNode.js). Without defer,
		//    this guard logged "routes not mounted" permanently. With setImmediate, the deferred
		//    retry runs after the current tick so child ctor has assigned this.pbftService.
		if (!this.pbftService) {
			logError(`[PBFTNode] setupApiRoutes called before pbftService ready, deferring mount with setImmediate`);
			if (!this._pbftRoutesDeferred) {
				this._pbftRoutesDeferred = true;
				setImmediate(() => {
					this._pbftRoutesDeferred = false;
					this._mountPBFTRoutes();
				});
			}
			return;
		}

		this._mountPBFTRoutes();
	}

	/**
	 * Lấy public key của sender; nếu chưa có thì thử trao đổi khóa lại với các peer
	 * (giới hạn 1 lần / 2 giây) rồi tra lại — 2026-10-17 (E1 fix).
	 * Thay cho trust-fallback cũ: thay vì chấp nhận thông điệp không xác thực khi thiếu key,
	 * node chủ động lấy key còn thiếu.
	 * @param {string} senderId
	 * @returns {Promise<string|null>}
	 */
	async _ensureSenderKey(senderId) {
		const existing = this.peerPublicKeys.get(senderId);
		if (existing) return existing;

		const now = Date.now();
		// 2000 ms (v3.0 R-03, tự đặt — user duyệt giữ 2026-10-18; docker2o không có vì chấp nhận thông điệp
		//   không chữ ký): khoảng cách tối thiểu giữa 2 lần tải lại public key của peer chưa biết.
		//   Mục đích: chữ ký bắt buộc (C-01) cần tải lại khóa, nhưng không gọi HTTP theo mỗi thông điệp đến.
		if (!this._keyRefetchPromise || now - (this._keyRefetchAt || 0) > 2000) {
			this._keyRefetchAt = now;
			const peers = this.gossipService.getPeers ? this.gossipService.getPeers() : (this.gossipService.nodes || []);
			logInfo(`[PBFTNode] ${this.nodeId}: unknown public key for ${senderId}, re-fetching peer keys`);
			this._keyRefetchPromise = this._exchangePeerPublicKeys(peers).catch(() => 0);
		}
		await this._keyRefetchPromise;
		return this.peerPublicKeys.get(senderId) || null;
	}

    /**
     * Override gossip listeners để thêm PBFT_MESSAGE handler.
     */
    setupGossipListeners() {
        super.setupGossipListeners();

        this.gossipService.on('PBFT_MESSAGE', async (gossipData) => {
            try {
                const message = gossipData?.data ?? gossipData;
                if (!message || !message.type) {
                    logError('[PBFTNode] Received invalid PBFT_MESSAGE (no type)');
                    return;
                }

                // 2026-10-17: thiếu key thì lấy lại thay vì xử lý không xác thực
                const senderPubKey = await this._ensureSenderKey(message.senderId);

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
                    case 'NEW-VIEW':
                        // v3.1 (O-18): Castro & Liskov 1999 §4.4 — vào view mới khi NEW-VIEW hợp lệ
                        this.pbftService.onNewView(message, senderPubKey);
                        break;
                    case 'HEARTBEAT':
                        // RQ6: HEARTBEAT from Primary → reset liveness.
                        // Không tham gia consensus, không tính quorum.
                        this.pbftService.onHeartbeat(message, senderPubKey);
                        break;
                    case 'EVIDENCE':
                        // 2026-10-17 (B2): evidence tự kiểm chứng (chữ ký của kẻ vi phạm) — verify trong onEvidence
                        this.pbftService.onEvidence(message);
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

		const peers = allPeers.filter(p => !this._isSelfPeer(p)); // v3.1 (fix O-12)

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
                // 2026-10-17: chỉ nối thêm khối mới, thực thi qua finalizeBlock (xem Blockchain.syncFromPeer)
                const appended = await this.blockchain.syncFromPeer(peerBlocks);
                logInfo(`[PBFTNode] ${this.nodeId}: PBFT startup sync ${appended ? 'complete' : 'appended nothing'} – ${this.blockchain.blocks.length} blocks (all commitProofs verified)`);
            } else {
                logError(`[PBFTNode] ${this.nodeId}: Peer chain FAILED PBFT validation (insufficient commitProofs), rejecting sync`);
            }
        } catch (error) {
            logError(`[PBFTNode] ${this.nodeId}: Startup sync failed:`, error.message);
        }
    }
	
	// pbftNode.js – thêm method mới
	/**
	 * Khóa ECDSA của node, lưu bền tại `<dataPath>/node-key.json` (v3.1, fix O-02).
	 *
	 * Trước đây sinh mới mỗi lần khởi động: commitProofs node này đã ký trước khi restart không còn verify
	 * được bằng public key mới, nên sync có thể từ chối chuỗi hợp lệ. File hỏng hoặc khóa không ký/verify
	 * được → giữ bản cũ (đổi tên `.invalid-<thời điểm>`) và sinh khóa mới.
	 * Giới hạn: khóa riêng lưu dạng PEM rõ trên đĩa (chmod 600 trên POSIX), chưa mã hóa.
	 * @returns {{ publicKey: string, privateKey: string }}
	 */
	_loadOrCreateNodeKey() {
		const keyFile = path.join(this.storage.dataPath, 'node-key.json');
		const usable = (k) => {
			if (!k || typeof k.publicKey !== 'string' || typeof k.privateKey !== 'string') return false;
			try {
				const probe = `node-key-probe:${this.nodeId}`;
				return this.cryptoServiceInstance.verifyMessage(probe, this.cryptoServiceInstance.signMessage(probe, k.privateKey), k.publicKey);
			} catch (_) {
				return false;
			}
		};
		try {
			if (fs.existsSync(keyFile)) {
				const stored = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
				if (usable(stored)) {
					logInfo(`[PBFTNode] ${this.nodeId}: loaded node key from ${keyFile}`);
					return { publicKey: stored.publicKey, privateKey: stored.privateKey };
				}
				const bad = `${keyFile}.invalid-${Date.now()}`;
				fs.renameSync(keyFile, bad);
				logError(`[PBFTNode] ${this.nodeId}: node key file unusable, moved to ${bad}; generating a new key`);
			}
		} catch (err) {
			logError(`[PBFTNode] ${this.nodeId}: cannot read node key (${err.message}); generating a new key`);
		}
		const keyPair = this.cryptoServiceInstance.generateKeyPair();
		try {
			// v3.1 (O-21): ghi atomic — crash giữa lúc ghi không để lại file cụt (trước đây file cụt bị đổi tên
			//   .invalid-* và node sinh khóa mới, làm commitProofs cũ không verify được)
			writeFileAtomicSync(keyFile, JSON.stringify({ nodeId: this.nodeId, publicKey: keyPair.publicKey, privateKey: keyPair.privateKey }), { mode: 0o600 });
			logInfo(`[PBFTNode] ${this.nodeId}: generated new node key, saved to ${keyFile}`);
		} catch (err) {
			logError(`[PBFTNode] ${this.nodeId}: cannot persist node key (${err.message}); key valid only for this run`);
		}
		return keyPair;
	}

	/**
	 * Peer có phải chính node này không (v3.1, fix O-12): hostname `node<id>` (Docker), hoặc địa chỉ
	 * loopback cùng port HTTP của node. Trước đây ba chỗ lọc dùng ba quy tắc khác nhau dựa trên chuỗi
	 * con 'localhost' / `node${id}` (khớp nhầm cả `node1` với `node10`).
	 * @param {string|{url: string}} peer
	 * @returns {boolean}
	 */
	_isSelfPeer(peer) {
		try {
			const u = new URL(String(peer?.url || peer));
			const host = u.hostname.toLowerCase();
			if (host === `node${String(this.nodeId).toLowerCase()}`) return true;
			const loopback = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
			return loopback && Number(u.port) === Number(this.port);
		} catch (_) {
			return false;
		}
	}

	async ensurePeerPublicKeys(peers, maxAttempts = 10, delayMs = 2000) {
		logInfo(`[PBFTNode] ${this.nodeId}: Ensuring peer public keys (${maxAttempts} attempts)...`);
		
		// v3.1 (fix O-12): trước đây bỏ MỌI peer chứa 'localhost' → chạy nhiều node trên một máy thì không lấy được khóa nào
		const otherPeers = peers.filter(p => !this._isSelfPeer(p));
		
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
		const otherPeers = peers.filter(p => !this._isSelfPeer(p)); // v3.1 (fix O-12)
		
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
     * Ghi đè handleNewBlock: khối nhận qua gossip `NEW_BLOCK` KHÔNG được nối trực tiếp (v3.1, fix O-07).
     *
     * Trước đây khối được nối nếu `validateSingleBlock(…,'pbft')` qua — hàm này chỉ ĐẾM commitProofs (không
     * verify chữ ký, không tính lại hash, không kiểm lastAppHash) rồi addBlock mà không finalizeBlock →
     * ai gọi được `POST /gossip/blocks` là chèn được khối giả và đi vòng đường commit duy nhất (C2).
     * Giờ `NEW_BLOCK` chỉ là tín hiệu "có khối mới": nếu cao hơn đỉnh chuỗi local thì kéo chuỗi từ peer qua
     * `_catchUpFromPeers` (validatePeerChain verify ECDSA commitProofs + syncFromPeer → _finalizeCommittedBlock).
     */
    async handleNewBlock(blockData) {
        const index = Number(blockData?.index);
        if (!Number.isInteger(index) || index < this.blockchain.blocks.length) return;
        logInfo(`[PBFTNode] ${this.nodeId}: NEW_BLOCK #${index} via gossip ignored as a block; triggering verified catch-up sync`);
        try {
            await this._catchUpFromPeers();
        } catch (error) {
            logError(`[PBFTNode] ${this.nodeId}: catch-up after NEW_BLOCK failed:`, error.message);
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
            const txs = this._selectTransactionsForBlock(1);
            const block = this.blockchain.createPBFTBlock(txs);
            block.transactions = []; // Corrupt: drop transactions
            const prevBlock = this.blockchain.getPreviousBlock();
            const lastAppHash = prevBlock?.appHash ?? null;
            const message = await this.pbftService.propose(block, this._nodePrivateKey, lastAppHash);
            logInfo(`[Byzantine] ${this.nodeId} proposed CORRUPT block ${block.index}`);
            return message;
        }

        // 2026-10-17 fix: (1) lấy giao dịch theo FIFO và bỏ giao dịch đã commit;
        // (2) createPBFTBlock không đào PoW — block.hash = digest PBFT, gán trong propose().
        // v3.1 (O-28): chỉ đưa vào khối giao dịch thực thi được (chạy thử tuần tự như processProposal); giao dịch
        //   lỗi bị bỏ khỏi khối để không làm cả khối bị loại. Trước đây một giao dịch hỏng ở đầu mempool chặn mọi
        //   lần đề xuất. Số giao dịch tối đa mỗi khối giữ nguyên 10.
        const txs = await this._selectExecutableTransactions(10);
        if (txs.length === 0 && !this.pbftService.hasPendingReproposal()) {
            logInfo(`[PBFTNode] ${this.nodeId}: no executable transaction in mempool — not proposing`);
            return null;
        }
        const block = this.blockchain.createPBFTBlock(txs);
        block.proposer = this.nodeId;
		block.createdAt = Date.now();
		
        const prevBlock = this.blockchain.getPreviousBlock();
        const lastAppHash = prevBlock?.appHash ?? null;

        const message = await this.pbftService.propose(block, this._nodePrivateKey, lastAppHash);
        logInfo(`[PBFTNode] ${this.nodeId} proposed block ${block.index}`);
        return message;
    }

    /**
     * Chọn tối đa `limit` giao dịch cho khối mới: FIFO theo timestamp (SortedMempool),
     * bỏ các giao dịch đã nằm trên chuỗi (2026-10-17).
     * @param {number} limit
     * @returns {Object[]}
     */
    _selectTransactionsForBlock(limit) {
        const candidates = this.mempool?.getTransactions
            ? this.mempool.getTransactions(this.mempool.transactions?.size || limit)
            : [];
        return candidates
            .filter(tx => !this.blockchain.hasTransaction(tx.hash))
            .slice(0, limit);
    }

    /**
     * v3.1 (O-28): tối đa `limit` giao dịch thực thi được, theo thứ tự FIFO — ExecutionEngine chạy thử tuần tự
     * (PrepareProposal của CometBFT), bỏ giao dịch lỗi hoặc xung đột với giao dịch đứng trước trong cùng khối.
     * Giao dịch bị bỏ vẫn ở mempool: nếu không còn thực thi được với trạng thái đã commit thì bước kiểm lại sau
     * commit (`_updateMempoolAfterCommit`) loại nó ở mọi node.
     * @param {number} limit
     * @returns {Promise<Object[]>}
     */
    async _selectExecutableTransactions(limit) {
        const candidates = this._selectTransactionsForBlock(this.mempool?.transactions?.size || 0);
        const { accepted, rejected } = await this.executionEngine.selectExecutableTransactions(candidates, limit);
        for (const r of rejected) {
            logInfo(`[PBFTNode] ${this.nodeId}: leaving transaction ${String(r.tx?.hash).slice(0, 16)}… out of the block (${r.reason})`);
        }
        return accepted;
    }

    /**
     * Chỗ gọi f_commit DUY NHẤT (C2 của paper: "the single authorised commit call site resides in the
     * composition root"). Dùng chung cho khối commit qua PBFT (_handlePBFTCommit) và khối nhận qua sync
     * (Blockchain.onSyncedBlock) — 2026-10-17. Thêm đường commit mới thì gọi hàm này, không gọi
     * executionEngine.finalizeBlock trực tiếp.
     * @param {Object} block - khối đã được mạng commit (≥2f+1 COMMIT)
     */
    async _finalizeCommittedBlock(block) {
        return this.executionEngine.finalizeBlock(block, block.contractResults || []);
    }

    /**
     * Sau khi một khối được commit (qua PBFT hoặc sync): bỏ giao dịch đã lên chuỗi khỏi mempool, rồi kiểm lại các
     * giao dịch còn lại với trạng thái mới (v3.1, O-28) — giao dịch không còn thực thi được (vd. pin vừa được người
     * khác thuê trong khối này) bị loại ở MỌI node, nên mempool các node không lệch nhau.
     * @param {Object} block
     */
    async _updateMempoolAfterCommit(block) {
        if (Array.isArray(block.transactions) && block.transactions.length > 0) {
            await this.mempool.removeMinedTransactions(block.transactions.map(tx => tx.hash));
        }
        await this.mempool.recheck();
    }

    /**
     * 2026-10-17 (A1): đồng bộ bắt kịp khi phát hiện tụt chuỗi (PRE-PREPARE/commit ở độ cao cao hơn).
     * Nhẹ hơn syncOnStartup (không trao đổi khóa lại). Giới hạn 1 lần / 5 giây.
     * Chuỗi peer phải qua validatePeerChain (commit certificate) và chỉ được NỐI THÊM (syncFromPeer).
     */
    async _catchUpFromPeers() {
        const now = Date.now();
        // 5000 ms (v3.0 A1/C-16, tự đặt — user duyệt giữ 2026-10-18; docker2o chỉ sync lúc khởi động):
        //   khoảng cách tối thiểu giữa 2 lần catch-up. Mục đích: node tụt chuỗi tự bắt kịp mà không tải
        //   lại chuỗi theo mỗi thông điệp ở độ cao cao hơn.
        if (this._catchUpRunning || now - (this._lastCatchUpAt || 0) < 5000) return;
        this._catchUpRunning = true;
        this._lastCatchUpAt = now;
        try {
            const peers = (this.gossipService.getPeers ? this.gossipService.getPeers() : (this.gossipService.nodes || []))
                .filter(p => !this._isSelfPeer(p)); // v3.1 (O-12)
            for (const peer of peers) {
                try {
                    const res = await fetch(`${peer.url || peer}/blockchain`);
                    if (!res.ok) continue;
                    const peerBlocks = (await res.json())?.blockchain?.blocks;
                    if (!Array.isArray(peerBlocks) || peerBlocks.length <= this.blockchain.blocks.length) continue;
                    if (!this.blockchain.validatePeerChain(peerBlocks)) continue;
                    if (await this.blockchain.syncFromPeer(peerBlocks)) {
                        logInfo(`[PBFTNode] ${this.nodeId}: caught up to ${this.blockchain.blocks.length} blocks from ${peer.url || peer}`);
                        return;
                    }
                } catch (err) {
                    logError(`[PBFTNode] ${this.nodeId}: catch-up from ${peer.url || peer} failed:`, err.message);
                }
            }
        } finally {
            this._catchUpRunning = false;
        }
    }

    /**
     * v3.1 (O-18): lấy NEW-VIEW (view ≥ `view`) từ peer qua GET /pbft/new-view. NEW-VIEW tự kiểm chứng
     * (chữ ký Primary + V gồm q VIEW-CHANGE có chữ ký) nên lấy từ peer nào cũng được; onNewView kiểm tra đầy đủ.
     * PBFTService chỉ gửi một yêu cầu mỗi lúc (_requestNewView).
     * @param {number} view
     * @returns {Promise<boolean>} true nếu đã vào view mới
     */
    async _fetchNewViewFromPeers(view) {
        const peers = (this.gossipService.getPeers ? this.gossipService.getPeers() : (this.gossipService.nodes || []))
            .filter(p => !this._isSelfPeer(p)); // v3.1 (O-12)
        for (const peer of peers) {
            try {
                const res = await fetch(`${peer.url || peer}/pbft/new-view`);
                if (!res.ok) continue;
                const msg = (await res.json())?.newView;
                if (!msg || !Number.isInteger(msg.newView) || msg.newView < view) continue;
                const senderPubKey = await this._ensureSenderKey(msg.senderId);
                const r = this.pbftService.onNewView(msg, senderPubKey);
                if (r.accepted) {
                    logInfo(`[PBFTNode] ${this.nodeId}: entered view ${msg.newView} with NEW-VIEW from ${peer.url || peer}`);
                    return true;
                }
                logError(`[PBFTNode] ${this.nodeId}: NEW-VIEW from ${peer.url || peer} rejected: ${r.reason}`);
            } catch (err) {
                logError(`[PBFTNode] ${this.nodeId}: fetching NEW-VIEW from ${peer.url || peer} failed:`, err.message);
            }
        }
        return false;
    }

    /**
     * Callback khi PBFTService commit một block.
     */
    async _handlePBFTCommit(block) {
        try {
            const commitTime = Date.now();
            // 2026-10-17 fix: KHÔNG ghi committedAt vào từng giao dịch trong khối nữa — việc đó
            // đổi JSON của giao dịch sau khi khối đã được ký, làm computeBlockHash và Merkle proof
            // tính lại bị lệch. Thời điểm commit được lưu ở cấp khối (không nằm trong hash).
            block.committedAt = commitTime;

            // ── Record latency for TN3 ────────────────────────────────────────
            const latencyMs = commitTime - (block.createdAt || commitTime);
            logInfo(`[LATENCY] block=${block.index} node=${this.nodeId} latency=${latencyMs}ms`);

            // 2026-10-17 (A1): khối commit phải nối đúng đỉnh chuỗi local (đường sync có thể đã nối khối
            //   này trước) — không thì không thực thi, không nối, tránh chuỗi hỏng / thực thi 2 lần.
            const tip = this.blockchain.getPreviousBlock();
            if (block.index !== tip.index + 1 || block.previousHash !== tip.hash) {
                if (block.index <= tip.index && this.blockchain.blocks[block.index]?.hash === block.hash) {
                    logInfo(`[PBFTNode] Block ${block.index} already on chain (synced) — skip`);
                } else {
                    logError(`[PBFTNode] Committed block ${block.index} does not extend local tip ${tip.index} — not appending; catching up from peers`);
                    this._catchUpFromPeers();
                }
                return;
            }

            // 2026-10-17: finalize TRƯỚC khi lưu, để block.appHash có mặt trong bản lưu xuống đĩa
            await this._finalizeCommittedBlock(block);
            this.blockchain.addBlock(block);
            await this.blockchain.saveToStorage();

            // 2026-10-17 fix: trước đây gọi this.mempool.removeTransactions — hàm KHÔNG tồn tại trên
            // SortedMempool, nên giao dịch đã commit không bao giờ rời mempool và bị đề xuất lại.
            await this._updateMempoolAfterCommit(block);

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
			// 2026-10-17 (A2): khối PREPARED chờ đề xuất lại không cần đủ TX
			if (txs.length >= txThreshold || this.pbftService.hasPendingReproposal()) {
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
        // Always release the deferred PBFT_MESSAGE queue after key exchange attempt,
        // regardless of success. Keeping _peerKeysReady=false forever causes the
        // watchdog to fire view-changes that can never complete (no messages processed).
        if (node.gossipService && typeof node.gossipService.markPeerKeysReady === 'function') {
            node.gossipService.markPeerKeysReady(true);
            logInfo(`[PBFTNode] ${nodeId}: markPeerKeysReady(true) called — deferred queue released`);
        }

        // Start auto-proposal
        node.startAutoProposal(3000, 1);

        // ── RQ6 fix: start watchdog (mọi node) + heartbeat sender (mọi node) ──
        // Watchdog chạy độc lập với block state, phát hiện Primary im lặng
        // trong idle gap giữa 2 round (khoảng "mù" mà view-change timer cũ
        // không bắt được).
        // 2026-10-17 (E3 fix): heartbeat sender chạy trên MỌI node — sendHeartbeat() tự
        // kiểm tra isPrimary() mỗi tick, nên Primary mới sau view-change cũng phát heartbeat.
        // Trước đây chỉ Primary lúc boot chạy loop này.
        node.pbftService.startWatchdog();
        node.pbftService.startHeartbeatSender(node._nodePrivateKey);

        // ── Graceful shutdown ─────────────────────────────────────────────────
        const shutdown = () => {
            logInfo(`[PBFTNode] ${nodeId} shutting down...`);
            node.stopAutoProposal();
            node.pbftService.stopHeartbeatSender();
            node.pbftService.stopWatchdog();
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