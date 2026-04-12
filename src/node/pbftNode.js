'use strict';

const BlockchainNode = require('./blockchainNode');
const PBFTService = require('../consensus/pbftService');
const CryptoService = require('../service/cryptoService');
const { logInfo, logError } = require('../utils/logger');
const { PBFT: PBFT_CONFIG } = require('../config/global');
const ContractRegistry = require('../execution/contractRegistry');
const { SmartContractEngine } = require('../execution/smartContractEngine');
const BatteryNFTContract = require('../execution/contracts/batteryNFTContract');
const batterySchemas = require('../execution/contracts/batterySchema');
const { TX_TYPE } = require('../execution/batteryNFT');
const { ExecutionEngine } = require('../execution/executionEngine');
const BatteryStateStore = require('../execution/batteryStateStore');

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

        // === Execution Layer (L3) setup ===
        // Khởi tạo trước PBFTService để truyền executionInterface qua constructor (SoC — v2.4)
        //
        // v2.4: BatteryStateStore thuộc về Execution Layer (L3), không phải Core (L1).
        // Sau T-12, Blockchain class không còn giữ batteryStateStore.
        // PBFTNode tạo stateStore riêng, sau đó gắn lên this.blockchain.batteryStateStore
        // để StationNode, CooperationService, và routes tiếp tục truy cập qua đường dẫn đó.
        const stateStore = new BatteryStateStore();
        this.blockchain.batteryStateStore = stateStore; // bridge: L1 ref → L3 instance

        const contractRegistry = new ContractRegistry();
        const batteryContract  = new BatteryNFTContract(batterySchemas);
        Object.values(TX_TYPE).forEach(type => contractRegistry.register(type, batteryContract));
        this.contractEngine = new SmartContractEngine(contractRegistry, stateStore);

        // ExecutionEngine là interface duy nhất giữa L2 (Consensus) và L3 (Execution)
        this.executionEngine = new ExecutionEngine({
            contractEngine: this.contractEngine,
            stateStore,
        });

        // Wire onBlocksRestored callback → ExecutionEngine rebuild state sau node restart (T-15)
        // Phải gán SAU khi executionEngine đã được khởi tạo
        this.blockchain.onBlocksRestored = (blocks) => this.executionEngine.rebuildState(blocks);

        // === PBFT Service (DI) ===
        // executionInterface truyền qua constructor — PBFTService chỉ biết duck type
        this.cryptoServiceInstance = new CryptoService();
        this.pbftService = new PBFTService({
            nodeId,
            cryptoService: this.cryptoServiceInstance,
            totalNodes: pbftConfig.totalNodes,
            // Ưu tiên: pbftConfig.viewTimeout > global PBFT_CONFIG > fallback 5000ms
            viewTimeout: pbftConfig.viewTimeout ?? PBFT_CONFIG?.VIEW_TIMEOUT_MS ?? 5000,
            executionInterface: this.executionEngine,
        });

        // Kết nối PBFTService callbacks với node handlers
        this.pbftService.setCallbacks({
            onBlockCommitted: (block) => this._handlePBFTCommit(block),
            onSendMessage: (message) => this._broadcastPBFTMessage(message),
            onViewChanged: async (newView, newPrimaryIdx) => {
                logInfo(`🔄 [PBFTNode] View changed: ${newView}, new primary index: ${newPrimaryIdx}`);
                // v2.1: Auto re-proposal sau view change — nếu node này là Primary mới và mempool không rỗng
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

        // Lưu key pair cho node này (dùng để ký PBFT messages)
        // Trong production: load từ persistent storage
        const keyPair = this.cryptoServiceInstance.generateKeyPair();
        this._nodePrivateKey = keyPair.privateKey;
        this._nodePublicKey = keyPair.publicKey;

        // Registry: nodeId → publicKey (cần thiết để verify messages)
        this.peerPublicKeys = new Map();
        this.peerPublicKeys.set(nodeId, keyPair.publicKey);

        logInfo(`✅ PBFTNode ${nodeId} initialized (PBFT mode, n=${pbftConfig.totalNodes})`);
    }

    /**
     * Thiết lập thêm PBFT routes khi setup API
     * Gọi sau khi super.setupApiRoutes()
     */
    setupApiRoutes() {
        super.setupApiRoutes();

        // Thêm PBFT routes
        const pbftRoutes = require('../routes/pbft')(this.pbftService, this);
        this.app.use('/pbft', pbftRoutes);

        logInfo(`[PBFTNode] PBFT routes mounted at /pbft`);
    }

    /**
     * Override gossip listeners để thêm PBFT_MESSAGE handler.
     *
     * Vấn đề gốc: BlockchainNode.setupGossipListeners() không có listener cho
     * 'PBFT_MESSAGE', nên khi Primary broadcast PRE-PREPARE qua gossip, các peer
     * nodes nhận được message nhưng không forward vào PBFTService.
     *
     * Fix: Gọi super() để giữ các listener cũ, sau đó đăng ký thêm 'PBFT_MESSAGE'.
     */
    setupGossipListeners() {
        // Giữ tất cả listeners của BlockchainNode (blockchain_sync, mempool_sync, new_block, ...)
        super.setupGossipListeners();

        // === PBFT_MESSAGE listener ===
        // Khi một peer broadcast PBFT message qua gossip, node này nhận và
        // chuyển vào đúng handler của PBFTService dựa trên message.type
        this.gossipService.on('PBFT_MESSAGE', (gossipData) => {
            try {
                const message = gossipData?.data ?? gossipData;
                if (!message || !message.type) {
                    logError('[PBFTNode] Received invalid PBFT_MESSAGE (no type)');
                    return;
                }

                // Lấy public key của sender nếu đã register
                const senderPubKey = this.peerPublicKeys.get(message.senderId) || null;

                logInfo(`[PBFTNode] Received PBFT ${message.type} from ${message.senderId}`);

                switch (message.type) {
                    case 'PRE-PREPARE':
                        // onPrePrepare là async (chạy contract) — fire-and-forget với error log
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
     * Override syncOnStartup để dùng PBFT chain validation thay vì Longest Chain Rule.
     *
     * Vấn đề gốc: blockchainNode.syncOnStartup() chọn chain dài nhất mà không
     * verify commitProofs. Trong PBFT không có fork nên chain dài nhất chưa chắc đúng —
     * mỗi block PHẢI có đủ 2f+1 commitProofs.
     *
     * Fix: Sau khi download chain từ peer, dùng blockchain.validatePeerBlocksPBFT()
     * để verify commitProofs của từng block trước khi accept.
     */
    async syncOnStartup() {
        const peers = this.gossipService.getPeers
            ? this.gossipService.getPeers()
            : (this.gossipService.nodes || []);

        if (peers.length === 0) {
            logInfo(`📭 [PBFTNode] ${this.nodeId}: No peers to sync from on startup`);
            return;
        }

        logInfo(`🔄 [PBFTNode] ${this.nodeId}: PBFT startup sync – checking ${peers.length} peer(s)...`);

        // ── Bước 0: Tự động exchange public keys với tất cả peers (fix #13A) ──────
        // Fetch /pbft/publicKey từ mỗi peer song song, register vào peerPublicKeys
        // để có thể verify ECDSA signatures trong commitProofs khi validate chain
        await this._exchangePeerPublicKeys(peers);

        // ── Bước 0b: Exchange CS certificates với peers (GAP-1) ─────────────────
        // Chỉ chạy nếu node có cooperationService (StationNode). Phải sau step 0
        // vì cần peerPublicKeys đã populate để verify ECDSA signature của cert.
        if (this.cooperationService) {
            await this._exchangeCSCertificates(peers);
        }

        // Fetch block count từ tất cả peers song song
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

        // Chọn peer có nhiều blocks nhất (điểm khởi đầu – vẫn cần verify sau)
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
            logInfo(`✅ [PBFTNode] ${this.nodeId}: Chain up to date (${this.blockchain.blocks.length} blocks)`);
            return;
        }

        // Download và PBFT-validate chain từ best peer
        try {
            logInfo(`📥 [PBFTNode] ${this.nodeId}: Downloading PBFT chain from ${bestPeer.url} (${bestLength} blocks > local ${this.blockchain.blocks.length})`);
            const res = await fetch(`${bestPeer.url}/blockchain`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();

            const peerBlocks = data?.blockchain?.blocks;
            if (!peerBlocks) throw new Error('No blocks in peer response');

            // v2.1: Truyền cryptoService + peerPublicKeys để verify ECDSA signatures trong commitProofs
            // peerPublicKeys đã được populate ở bước 0 (_exchangePeerPublicKeys)
            const validationOptions = {
                cryptoService: this.cryptoServiceInstance,
                peerPublicKeys: this.peerPublicKeys
            };

            // PBFT validation: chain linkage + commitProofs >= 2f+1 (+ sig verify nếu có keys)
            if (this.blockchain.validatePeerBlocksPBFT(peerBlocks, this.pbftService.totalNodes, validationOptions)) {
                this.blockchain.blocks = peerBlocks;
                await this.blockchain.saveToStorage();
                logInfo(`✅ [PBFTNode] ${this.nodeId}: PBFT startup sync complete – ${this.blockchain.blocks.length} blocks (all commitProofs verified)`);
            } else {
                logError(`⚠️  [PBFTNode] ${this.nodeId}: Peer chain FAILED PBFT validation (insufficient commitProofs), rejecting sync`);
            }
        } catch (error) {
            logError(`❌ [PBFTNode] ${this.nodeId}: Startup sync failed:`, error.message);
        }
    }

    /**
     * Fetch public keys từ tất cả peers và register vào peerPublicKeys.
     * Fix lỗ hổng #13A: auto key exchange trước khi validate chain.
     * @param {Array<{url: string}>} peers
     */
    async _exchangePeerPublicKeys(peers) {
        const results = await Promise.allSettled(
            peers.map(async peer => {
                try {
                    const res = await fetch(`${peer.url}/pbft/publicKey`);
                    if (!res.ok) return null;
                    const data = await res.json();
                    if (data?.success && data.nodeId && data.publicKey) {
                        return { nodeId: data.nodeId, publicKey: data.publicKey };
                    }
                    return null;
                } catch {
                    return null; // peer offline hoặc không hỗ trợ endpoint — bỏ qua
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
                }
            }
        }

        if (registered > 0) {
            logInfo(`🔑 [PBFTNode] ${this.nodeId}: Registered ${registered} peer public key(s) via auto key-exchange`);
        } else {
            logInfo(`⚠️  [PBFTNode] ${this.nodeId}: No peer public keys fetched — ECDSA sig verify will be skipped during sync`);
        }
    }

    /**
     * Fetch CS certificates từ tất cả peers và import vào cooperationService.
     * Implements GAP-1 – CS Handoff tự động khi node join zone.
     *
     * Điều kiện verify:
     *   - cert phải chưa hết hạn (verifyCSCertificate kiểm tra expiresAt)
     *   - Nếu đã có publicKey của peer → verify ECDSA signature
     *   - Nếu chưa có publicKey → skip verify (graceful degradation)
     *
     * @param {Array<{url: string}>} peers
     */
    async _exchangeCSCertificates(peers) {
        const results = await Promise.allSettled(
            peers.map(async peer => {
                try {
                    const res = await fetch(`${peer.url}/pbft/cs-certificate`);
                    if (!res.ok) return null;
                    const data = await res.json();
                    if (data?.success && data.certificate) {
                        return data.certificate;
                    }
                    return null;
                } catch {
                    return null; // peer offline hoặc không hỗ trợ endpoint — bỏ qua
                }
            })
        );

        let imported = 0;
        for (const result of results) {
            if (result.status !== 'fulfilled' || !result.value) continue;

            const cert = result.value;
            if (!cert.nodeId || cert.nodeCS === undefined) continue;

            // Verify signature nếu có publicKey của peer
            const issuerPublicKey = this.peerPublicKeys.get(cert.nodeId);
            const { valid, reason } = this.cooperationService.verifyCSCertificate(cert, issuerPublicKey);

            if (!valid) {
                logInfo(`⚠️  [PBFTNode] ${this.nodeId}: CS cert from ${cert.nodeId} rejected – ${reason}`);
                continue;
            }

            this.cooperationService.importExternalCS(cert.nodeId, cert.nodeCS, cert.nodeId);
            imported++;
        }

        if (imported > 0) {
            logInfo(`🤝 [PBFTNode] ${this.nodeId}: Imported ${imported} CS certificate(s) from peers`);
        } else {
            logInfo(`ℹ️  [PBFTNode] ${this.nodeId}: No CS certificates imported (peers offline, no cooperationService, or on-chain data takes priority)`);
        }
    }

    /**
     * Ghi đè handleNewBlock để dùng PBFT validation thay vì PoW.
     * Block hợp lệ khi có đủ commitProofs (2f+1 signatures).
     *
     * @param {Object} blockData - Block nhận từ network
     */
    async handleNewBlock(blockData) {
        try {
            logInfo(`🆕 [PBFTNode] ${this.nodeId}: Received new block ${blockData.index} via non-PBFT channel (gossip bridge)`);

            // Validate block dùng PBFT mode
            const isValid = this.blockchain.validateSingleBlock(
                blockData,
                'pbft',
                this.pbftService.totalNodes
            );

            if (isValid) {
                this.blockchain.addBlock(blockData);
                await this.blockchain.saveToStorage();
                logInfo(`✅ [PBFTNode] Block ${blockData.index} added (PBFT-validated)`);
            } else {
                logError(`❌ [PBFTNode] Block ${blockData.index} failed PBFT validation, rejecting`);
            }
        } catch (error) {
            logError(`❌ [PBFTNode] Error processing block:`, error);
        }
    }

    /**
     * Primary propose block mới vào PBFT consensus round.
     * Lấy transactions từ mempool, tạo block, gọi pbftService.propose().
     *
     * @returns {Object} PRE-PREPARE message
     */
    async proposeBlock() {
        if (!this.pbftService.isPrimary()) {
            throw new Error(`${this.nodeId} is not the current PBFT Primary`);
        }

        const txs = this.mempool.getTransactions
            ? this.mempool.getTransactions(10)
            : [];

        const block = this.blockchain.getNextBlock(txs);

        // Set PBFT metadata (proposer etc.)
        block.proposer = this.nodeId;

        // v2.4 TD-3: truyền appHash của block liền trước vào PRE-PREPARE
        // để backup nodes verify execution state continuity.
        // null khi chain chỉ có genesis (chưa có appHash), backup nodes sẽ skip check.
        const prevBlock = this.blockchain.getPreviousBlock();
        const lastAppHash = prevBlock?.appHash ?? null;

        const message = await this.pbftService.propose(block, this._nodePrivateKey, lastAppHash);
        logInfo(`📤 [PBFTNode] ${this.nodeId} proposed block ${block.index}`);
        return message;
    }

    /**
     * Callback khi PBFTService commit một block.
     * Thêm block vào blockchain và lưu storage.
     *
     * @param {Object} block - Block đã commit
     */
    async _handlePBFTCommit(block) {
        try {
            logInfo(`🎉 [PBFTNode] ${this.nodeId}: Committing PBFT block ${block.index}`);

            // Set committedAt cho tất cả TX trong block → benchmark đo latency
            const commitTime = block.timestamp ?? Date.now();
            if (Array.isArray(block.transactions)) {
                for (const tx of block.transactions) {
                    if (tx.committedAt === null || tx.committedAt === undefined) {
                        tx.committedAt = commitTime;
                    }
                }
            }

            // [v2.4] contractResults đã được execute + verify bởi tất cả validators
            // trong pha PRE-PREPARE (onPrePrepare).
            // ExecutionEngine.finalizeBlock() là điểm duy nhất apply state (v2.4 — SoC).
            this.blockchain.addBlock(block);
            await this.blockchain.saveToStorage();

            await this.executionEngine.finalizeBlock(block, block.contractResults || []);

            // Xóa các TX trong block khỏi mempool
            if (block.transactions && this.mempool.removeTransactions) {
                this.mempool.removeTransactions(block.transactions.map(tx => tx.hash));
            }

            logInfo(`✅ [PBFTNode] Block ${block.index} committed to chain`);
        } catch (error) {
            logError(`❌ [PBFTNode] Error committing block:`, error);
        }
    }

    /**
     * Broadcast PBFT message đến tất cả peers qua gossip.
     * @param {Object} message - PBFT message (PRE-PREPARE/PREPARE/COMMIT/VIEW-CHANGE)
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
            logError(`❌ [PBFTNode] Failed to broadcast PBFT message:`, error);
        }
    }

    /**
     * Đăng ký public key của peer node (cần để verify PBFT messages).
     * @param {string} nodeId
     * @param {string} publicKey - PEM public key
     */
    registerPeerPublicKey(nodeId, publicKey) {
        this.peerPublicKeys.set(nodeId, publicKey);
        logInfo(`[PBFTNode] Registered public key for peer ${nodeId}`);
    }

    // ════════════════════════════════════════════════════════════════════
    // T5 – Auto-proposal Loop
    // ════════════════════════════════════════════════════════════════════

    /**
     * Bắt đầu auto-proposal loop: propose block khi là Primary, không đang trong round,
     * và mempool có ít nhất txThreshold TX.
     *
     * @param {number} [intervalMs=3000] - Kiểm tra mỗi intervalMs ms
     * @param {number} [txThreshold=1]   - Số TX tối thiểu để propose
     */
    startAutoProposal(intervalMs = 3000, txThreshold = 1) {
        this.stopAutoProposal();
        logInfo(`[PBFTNode] T5: Auto-proposal started (interval=${intervalMs}ms, threshold=${txThreshold} TX)`);
        this._autoProposalTimer = setInterval(async () => {
            if (!this.pbftService.isPrimary()) return;
            if (this.pbftService.isActive) return; // đang trong round khác
            const txs = this.mempool?.getTransactions?.(txThreshold) ?? [];
            if (txs.length >= txThreshold) {
                try { await this.proposeBlock(); }
                catch (err) { logError(`[PBFTNode] T5: Auto-proposal failed:`, err.message); }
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

module.exports = PBFTNode;
