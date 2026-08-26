'use strict';

const { logInfo, logError } = require('../utils/logger');
const { computeBlockHash } = require('../utils/blockHash');
const { POC_BFT } = require('../config/global');

/**
 * PBFTService – Practical Byzantine Fault Tolerance consensus engine.
 *
 * Giao thức 3 pha: PRE-PREPARE → PREPARE → COMMIT
 *
 * Tính chất:
 *   - Chịu f node lỗi Byzantine khi tổng n >= 3f + 1 nodes
 *   - Block finality ngay lập tức sau khi 2f+1 COMMIT votes
 *   - Mỗi message mang ECDSA digital signature (qua CryptoService)
 *   - View Change khi Primary không phản hồi trong timeout
 *
 * Tài liệu gốc: Castro & Liskov (1999), "Practical Byzantine Fault Tolerance", OSDI
 *
 * @class PBFTService
 */
class PBFTService {
    /**
     * @param {Object} opts
     * @param {string} opts.nodeId        - ID của node hiện tại
     * @param {Object} opts.cryptoService - CryptoService instance để sign/verify
     * @param {number} opts.totalNodes    - Tổng số nodes trong network
     * @param {number} [opts.viewTimeout=5000] - ms timeout trước khi trigger view change
     * @param {Object} [opts.cooperationService=null] - CooperationService instance (optional)
     *   Nếu null → fallback về equal-weight / round-robin (backward compat với 21 tests cũ)
     * @param {Object} [opts.blockchain=null] - Blockchain instance (để tính snapshotHeight)
     * @param {Object} [opts.executionInterface=null] - ExecutionEngine duck-type interface { processProposal, finalizeBlock }
     */
    constructor({ nodeId, cryptoService, totalNodes, viewTimeout = 5000,
                  cooperationService = null, blockchain = null,
                  executionInterface = null }) {
        if (!nodeId) throw new Error('PBFTService: nodeId is required');
        if (!cryptoService) throw new Error('PBFTService: cryptoService is required');
        if (!totalNodes || totalNodes < 4) throw new Error('PBFTService: totalNodes must be >= 4 (minimum for f=1)');

        this.nodeId              = nodeId;
        this.cryptoService        = cryptoService;
        this.totalNodes           = totalNodes;
        this.viewTimeout          = viewTimeout;
        this.cooperationService   = cooperationService; // v2.3: PoC-BFT weighted quorum
        this.blockchain           = blockchain;          // v2.3: dùng để tính weightSnapshotHeight
        this.exec                 = executionInterface;  // v2.4: ExecutionEngine duck-type — Consensus chỉ biết interface, không biết implementation (SoC)

        // f = max số node lỗi Byzantine có thể chịu được (n >= 3f+1)
        this.f = Math.floor((totalNodes - 1) / 3);

        // === PBFT State ===
        this.view = 0;          // View number hiện tại (tăng mỗi khi view change)
        this.sequence = 0;      // Sequence number của block request hiện tại
        this.isActive = false;  // Đang trong pha consensus hay không

        // === Message Logs ===
        // Tránh xử lý duplicate message; key = `view:seq:type:nodeId`
        this.messageLog = new Map();

        // === Vote Sets ===
        // prepareVotes[viewSeqKey] = Set of nodeIds đã gửi PREPARE
        this.prepareVotes = new Map();
        // commitVotes[viewSeqKey] = Set of nodeIds đã gửi COMMIT
        this.commitVotes = new Map();
        // commitSignatures["vsKey:nodeId"] = base64 ECDSA signature của COMMIT message
        // Được embed vào block.commitProofs để validator khác verify khi sync (v2.1)
        this.commitSignatures = new Map();
        // viewChangeVotes[newView] = Set of nodeIds đã gửi VIEW-CHANGE
        this.viewChangeVotes = new Map();

        // === Callbacks (set từ bên ngoài qua setCallbacks) ===
        this.onBlockCommitted = null;    // (block) => void — gọi khi block commit xong
        this.onSendMessage = null;       // (message) => void — gọi khi cần broadcast message
        this.onViewChanged = null;       // (newView, newPrimary) => void

        // === Pending block trong pha consensus ===
        this.pendingBlock = null;

        // === View Change timeout handle ===
        this._viewChangeTimer = null;

        // === Message buffer cho future-view messages (v2.1) ===
        // Key: "view:sequence:type", Value: Array<{message, senderPubKey, myPrivKey}>
        // Replay sau khi view change thay vì reject ngay lập tức
        this.messageBuffer = new Map();

        logInfo(`✅ PBFTService initialized: nodeId=${nodeId}, n=${totalNodes}, f=${this.f}, primary=${this._computePrimary(0)}`);
    }

    // ════════════════════════════════════════════════════════════════════
    // Helper methods
    // ════════════════════════════════════════════════════════════════════

    /**
     * Tính nodeId của Primary cho view v.
     * Primary = nodes[v mod n] (round-robin theo index).
     * Trong implementation đơn giản: primary = node số (v mod n).
     * Thực tế: caller cần cung cấp ordered node list.
     * @param {number} view
     * @returns {number} index của primary
     */
    _computePrimary(view) {
        return view % this.totalNodes;
    }

    /**
     * Kiểm tra node hiện tại có phải Primary không.
     * PrimaryIndex = view mod totalNodes, nodeIndex lấy từ nodeId suffix.
     * Convention nodeId: 'node-0', 'node-1', ... hoặc số nguyên
     */
    isPrimary() {
        // v2.3: CS-based election với KNOWN_VALIDATORS whitelist (PoC-BFT weighted primary selection)
        if (this.cooperationService) {
            const validators = Object.keys(POC_BFT.KNOWN_VALIDATORS || {});
            if (validators.length > 0) {
                // Có KNOWN_VALIDATORS → dùng CS-based election
                return this.cooperationService.electPrimary(validators) === this.nodeId;
            }
            // KNOWN_VALIDATORS rỗng → fallback round-robin (documented as Lỗ hổng 17)
        }
        // Backward compat: round-robin như PBFT gốc
        const primaryIdx = this._computePrimary(this.view);
        const myIdx = this._getNodeIndex(this.nodeId);
        return myIdx === primaryIdx;
    }

    _getNodeIndex(nodeId) {
        if (typeof nodeId === 'number') return nodeId;
        // Nếu nodeId là "1", "2", "3", "4" → ánh xạ về 0, 1, 2, 3
		const num = parseInt(String(nodeId), 10);
		if (!isNaN(num) && num > 0) {
			return num - 1;  // "1" → 0, "2" → 1, "3" → 2, "4" → 3
		}
        const match = String(nodeId).match(/(\d+)$/);
        return match ? parseInt(match[1], 10) : 0;
    }

    /** Tạo key duy nhất cho một (view, sequence) pair */
    _vsKey(view, seq) {
        return `${view}:${seq}`;
    }

    /**
     * Tạo message log key để detect duplicate
     * @param {string} type - Message type
     * @param {number} view
     * @param {number} seq
     * @param {string} senderId
     */
    _logKey(type, view, seq, senderId) {
        return `${type}:${view}:${seq}:${senderId}`;
    }

    /**
     * Tạo SHA-256 digest của block data (dùng để sign/verify).
     * Wrapper của computeBlockHash() từ shared utility — đảm bảo nhất quán
     * với validatePeerBlocksPBFT() trong Blockchain class.
     * @param {Object} block
     * @returns {string} hex digest
     */
    _hashBlock(block) {
        return computeBlockHash(block);
    }

    /**
     * Ký message bằng CryptoService
     * @param {string} payload  - chuỗi cần ký
     * @param {string} privKey  - PEM private key
     * @returns {string} base64 signature
     */
    signPayload(payload, privKey) {
        return this.cryptoService.signMessage(payload, privKey);
    }

    /**
     * Verify chữ ký message
     * @param {string} payload
     * @param {string} signature - base64
     * @param {string} pubKey    - PEM public key
     * @returns {boolean}
     */
    verifyPayload(payload, signature, pubKey) {
        try {
            return this.cryptoService.verifyMessage(payload, signature, pubKey);
        } catch {
            return false;
        }
    }

    /**
     * Đặt callbacks từ caller (BlockchainNode)
     * @param {Object} callbacks
     * @param {Function} [callbacks.onBlockCommitted]
     * @param {Function} [callbacks.onSendMessage]
     * @param {Function} [callbacks.onViewChanged]
     */
    setCallbacks({ onBlockCommitted, onSendMessage, onViewChanged }) {
        if (onBlockCommitted) this.onBlockCommitted = onBlockCommitted;
        if (onSendMessage) this.onSendMessage = onSendMessage;
        if (onViewChanged) this.onViewChanged = onViewChanged;
    }

    // ════════════════════════════════════════════════════════════════════
    // Pha 1 – PRE-PREPARE (Primary → All)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Primary gọi `propose()` để bắt đầu round consensus mới.
     * Tạo PRE-PREPARE message, ký, lưu vào pendingBlock và broadcast.
     *
     * @param {Object} block         - Block cần propose (chưa có hash PBFT)
     * @param {string} privateKey    - PEM private key của Primary
     * @param {string|null} lastAppHash - appHash của block liền trước (null nếu chưa có, e.g. sau genesis).
     *   Backup nodes sẽ so sánh với appHash tự tính để phát hiện execution state divergence.
     *   Based on TD-3 fix (v2.4): đưa appHash vào vòng kiểm chứng đồng thuận.
     * @returns {Object} PRE-PREPARE message
     * @throws {Error} Nếu node hiện tại không phải Primary
     */
    async propose(block, privateKey, lastAppHash = null) {
        if (!this.isPrimary()) {
            throw new Error(`PBFT: Only Primary can call propose(). Current primary index = ${this._computePrimary(this.view)}`);
        }
        if (this.isActive) {
            throw new Error('PBFT: Already in an active consensus round. Wait for current round to finish.');
        }

        this.sequence += 1;
        const vsKey = this._vsKey(this.view, this.sequence);

        // Gán PBFT metadata vào block
        block.view = this.view;
        block.sequence = this.sequence;
        block.proposer = this.nodeId;
        block.commitProofs = [];

        // v2.3: Primary embed weight snapshot vào block TRƯỚC KHI tính hash
        if (this.cooperationService && this.blockchain) {
            const snapshotHeight = Math.max(
                0,
                (this.blockchain.blocks?.length ?? 1) - 1 - POC_BFT.WEIGHT_SNAPSHOT_DELAY
            );
            block.weightSnapshot       = this.cooperationService.computeWeightsAtHeight(snapshotHeight);
            block.weightSnapshotHeight = snapshotHeight;
        } else {
            block.weightSnapshot       = block.weightSnapshot       ?? null;
            block.weightSnapshotHeight = block.weightSnapshotHeight ?? null;
        }

        // v2.4: Primary gọi ExecutionEngine.processProposal() TRƯỚC KHI tính hash
        // contractResults tham gia vào hash → backup nodes có thể independently verify
        // SoC: pbftService không biết SmartContractEngine, chỉ biết executionInterface
        if (this.exec) {
            try {
                const result = await this.exec.processProposal(block);
                if (!result.valid) {
                    throw new Error(result.reason ?? 'processProposal returned invalid');
                }
                block.contractResults = result.contractResults ?? [];
            } catch (err) {
                // TX invalid theo ExecutionEngine → không thể propose block này
                throw new Error(`Execution failed during propose: ${err.message}`);
            }
        } else {
            block.contractResults = block.contractResults ?? [];
        }

        // Block hash tính SAU KHI set contractResults (contractResults tham gia vào hash)
        const blockHash = this._hashBlock(block);

        const message = {
            type: 'PRE-PREPARE',
            view: this.view,
            sequence: this.sequence,
            blockHash,
            block,
            // v2.4 TD-3: appHash của block liền trước để backup nodes verify execution state
            // null = block đầu tiên sau genesis (skip verify phía backup)
            lastAppHash,
            senderId: this.nodeId,
            timestamp: Date.now()
        };

        // Ký toàn bộ payload (trừ chính signature)
        const payload = JSON.stringify({ type: message.type, view: message.view, sequence: message.sequence, blockHash });
        message.signature = this.signPayload(payload, privateKey);

        // Lưu pending block
        this.pendingBlock = block;
        this.isActive = true;
        this.prepareVotes.set(vsKey, new Set([this.nodeId])); // Primary implicitly votes PREPARE
        this.commitVotes.set(vsKey, new Set());

        logInfo(`📤 [PBFT] PRE-PREPARE: view=${this.view}, seq=${this.sequence}, blockHash=${blockHash.substring(0, 16)}...`);

        // Broadcast (nếu callback đã set)
        if (this.onSendMessage) this.onSendMessage(message);

        // Bắt đầu view-change timer
        this._startViewChangeTimer();

        return message;
    }

    // ════════════════════════════════════════════════════════════════════
    // Pha 2 – PREPARE (Backup nhận PRE-PREPARE, broadcast PREPARE)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Backup node nhận PRE-PREPARE từ Primary, validate và broadcast PREPARE.
     *
     * @param {Object} message   - PRE-PREPARE message object
     * @param {string} senderPubKey - PEM public key của Primary
     * @param {string} myPrivKey    - PEM private key của node này (để ký PREPARE)
     * @returns {{ accepted: boolean, prepare?: Object, reason?: string }}
     */
    async onPrePrepare(message, senderPubKey, myPrivKey) {
        const { type, view, sequence, blockHash, block, senderId, signature, lastAppHash } = message;

        // Kiểm tra type
        if (type !== 'PRE-PREPARE') return { accepted: false, reason: 'Wrong message type' };

        // Kiểm tra view number
        if (view !== this.view) {
            return { accepted: false, reason: `View mismatch: expected ${this.view}, got ${view}` };
        }

        // Kiểm tra duplicate
        const logKey = this._logKey('PRE-PREPARE', view, sequence, senderId);
        if (this.messageLog.has(logKey)) {
            return { accepted: false, reason: 'Duplicate PRE-PREPARE, ignoring' };
        }
        this.messageLog.set(logKey, true);

        // Verify signature
        const payload = JSON.stringify({ type: 'PRE-PREPARE', view, sequence, blockHash });
        if (senderPubKey && !this.verifyPayload(payload, signature, senderPubKey)) {
            return { accepted: false, reason: 'Invalid PRE-PREPARE signature' };
        }

        // v2.4 TD-3: Verify execution state continuity — appHash cross-node check.
        // Backup node lấy appHash của block liền trước từ local chain,
        // so sánh với lastAppHash Primary công bố trong PRE-PREPARE.
        // Nếu diverge → Primary đang chạy trên execution state khác → reject.
        // lastAppHash = null → block đầu tiên sau genesis, skip kiểm tra (Option A).
        if (lastAppHash !== null && this.exec) {
            const prevBlock = this.blockchain?.blocks?.at(-1) ?? null;
            const localAppHash = prevBlock?.appHash ?? null;
            if (localAppHash !== null && localAppHash !== lastAppHash) {
                logError(`[PBFT] AppHash divergence at ${this.nodeId}: local=${localAppHash.slice(0, 16)}… primary=${lastAppHash.slice(0, 16)}…`);
                return { accepted: false, reason: 'APPHASH_DIVERGENCE' };
            }
        }

        // v2.4: Backup gọi ExecutionEngine.processProposal() để independently verify
        // Đây là điểm cốt lõi của smart contract enforcement by consensus:
        // mỗi validator independently verify contract output, không tin Primary
        // SoC: pbftService không biết SmartContractEngine, chỉ biết executionInterface
        if (this.exec) {
            let localResult;
            try {
                localResult = await this.exec.processProposal(block);
            } catch (err) {
                // ExecutionEngine báo lỗi → reject block
                logError(`[PBFT] processProposal failed at backup ${this.nodeId}: ${err.message}`);
                return { accepted: false, reason: `EXECUTION_INVALID: ${err.message}` };
            }

            if (!localResult.valid) {
                logError(`[PBFT] processProposal invalid at backup ${this.nodeId}: ${localResult.reason}`);
                return { accepted: false, reason: `EXECUTION_INVALID: ${localResult.reason}` };
            }

            // So sánh contractResults của Primary với kết quả backup tự tính
            // Dùng JSON comparison đơn giản — pure function đảm bảo determinism
            const primaryResults = JSON.stringify(block.contractResults ?? []);
            const localResults   = JSON.stringify(localResult.contractResults ?? []);
            if (primaryResults !== localResults) {
                logError(`[PBFT] Execution results mismatch at backup ${this.nodeId}`);
                return { accepted: false, reason: 'EXECUTION_RESULTS_MISMATCH' };
            }
        }

        // Verify blockHash matches block content (bao gồm contractResults đã verify)
        const computedHash = this._hashBlock(block);
        if (computedHash !== blockHash) {
            return { accepted: false, reason: 'Block hash mismatch in PRE-PREPARE' };
        }

        // Chấp nhận: lưu pending block và khởi tạo vote sets
        this.pendingBlock = block;
        this.sequence = sequence;
        this.isActive = true;

        const vsKey = this._vsKey(view, sequence);
        if (!this.prepareVotes.has(vsKey)) this.prepareVotes.set(vsKey, new Set());
        if (!this.commitVotes.has(vsKey)) this.commitVotes.set(vsKey, new Set());

        // Primary's PRE-PREPARE implicitly counts as its PREPARE vote
        this.prepareVotes.get(vsKey).add(senderId);

        // Tạo PREPARE message
        const prepareMsg = {
            type: 'PREPARE',
            view,
            sequence,
            blockHash,
            senderId: this.nodeId,
            timestamp: Date.now()
        };
        const preparePayload = JSON.stringify({ type: 'PREPARE', view, sequence, blockHash });
        prepareMsg.signature = myPrivKey ? this.signPayload(preparePayload, myPrivKey) : null;

        logInfo(`📥 [PBFT] PRE-PREPARE accepted from ${senderId}. Broadcasting PREPARE. view=${view}, seq=${sequence}`);

        // Node counts its own PREPARE vote
        this.prepareVotes.get(vsKey).add(this.nodeId);

        if (this.onSendMessage) this.onSendMessage(prepareMsg);
        this._startViewChangeTimer();

        return { accepted: true, prepare: prepareMsg };
    }

    // ════════════════════════════════════════════════════════════════════
    // Pha 2 cont. – Accumulate PREPARE votes
    // ════════════════════════════════════════════════════════════════════

    /**
     * Nhận PREPARE message từ một node bất kỳ.
     * Khi đủ 2f+1 votes → trạng thái PREPARED, broadcast COMMIT.
     *
     * @param {Object} message      - PREPARE message
     * @param {string} senderPubKey - PEM public key của sender
     * @param {string} myPrivKey    - PEM private key để ký COMMIT
     * @returns {{ accepted: boolean, prepared?: boolean, commit?: Object, reason?: string }}
     */
    onPrepare(message, senderPubKey, myPrivKey) {
        const { type, view, sequence, blockHash, senderId, signature } = message;

        if (type !== 'PREPARE') return { accepted: false, reason: 'Wrong message type' };
        if (view !== this.view) return { accepted: false, reason: `View mismatch: ${view} !== ${this.view}` };

        // Duplicate check
        const logKey = this._logKey('PREPARE', view, sequence, senderId);
        if (this.messageLog.has(logKey)) return { accepted: false, reason: 'Duplicate PREPARE' };
        this.messageLog.set(logKey, true);

        // Verify signature
        if (senderPubKey) {
            const payload = JSON.stringify({ type: 'PREPARE', view, sequence, blockHash });
            if (!this.verifyPayload(payload, signature, senderPubKey)) {
                return { accepted: false, reason: 'Invalid PREPARE signature' };
            }
        }

        const vsKey = this._vsKey(view, sequence);
        if (!this.prepareVotes.has(vsKey)) this.prepareVotes.set(vsKey, new Set());
        this.prepareVotes.get(vsKey).add(senderId);

        // v2.3: Weighted quorum thay vì plain vote count (PoC-BFT)
        const votingNodeIds = Array.from(this.prepareVotes.get(vsKey));
        const weightSum = votingNodeIds.reduce(
            (sum, nId) => sum + this._getWeightFromBlock(this.pendingBlock, nId),
            0.0
        );
        const QUORUM = POC_BFT.WEIGHTED_QUORUM; // 2/3

        logInfo(`📊 [PBFT] PREPARE from ${senderId}: weightSum=${weightSum.toFixed(3)} (threshold=${QUORUM}, view=${view}, seq=${sequence})`);

        // Kiểm tra đủ quorum chưa (tránh phát lặp lại nếu đã PREPARED)
        if (!this.preparedStates) this.preparedStates = new Set();
        const preparedKey = `${view}-${sequence}`;
        if (weightSum >= QUORUM && !this.preparedStates.has(preparedKey)) {
            this.preparedStates.add(preparedKey);
            logInfo(`✅ [PBFT] PREPARED state reached! view=${view}, seq=${sequence}`);
            this._stopViewChangeTimer();

            // Broadcast COMMIT
            const commitMsg = {
                type: 'COMMIT',
                view,
                sequence,
                blockHash,
                senderId: this.nodeId,
                timestamp: Date.now()
            };
            const commitPayload = JSON.stringify({ type: 'COMMIT', view, sequence, blockHash });
            commitMsg.signature = myPrivKey ? this.signPayload(commitPayload, myPrivKey) : null;

            // Node counts its own COMMIT vote
            this.commitVotes.get(vsKey).add(this.nodeId);
            this.commitSignatures.set(`${vsKey}:${this.nodeId}`, commitMsg.signature);

            if (this.onSendMessage) this.onSendMessage(commitMsg);

            return { accepted: true, prepared: true, commit: commitMsg };
        }

        return { accepted: true, prepared: false };
    }

    // ════════════════════════════════════════════════════════════════════
    // Pha 3 – COMMIT
    // ════════════════════════════════════════════════════════════════════

    /**
     * Nhận COMMIT message. Khi đủ 2f+1 → block committed (finality).
     *
     * @param {Object} message      - COMMIT message
     * @param {string} senderPubKey - PEM public key của sender
     * @returns {{ accepted: boolean, committed?: boolean, block?: Object, reason?: string }}
     */
    onCommit(message, senderPubKey) {
        const { type, view, sequence, blockHash, senderId, signature } = message;

        if (type !== 'COMMIT') return { accepted: false, reason: 'Wrong message type' };
        if (view !== this.view) return { accepted: false, reason: `View mismatch: ${view} !== ${this.view}` };

        // Duplicate check
        const logKey = this._logKey('COMMIT', view, sequence, senderId);
        if (this.messageLog.has(logKey)) return { accepted: false, reason: 'Duplicate COMMIT' };
        this.messageLog.set(logKey, true);

        // Verify signature
        if (senderPubKey) {
            const payload = JSON.stringify({ type: 'COMMIT', view, sequence, blockHash });
            if (!this.verifyPayload(payload, signature, senderPubKey)) {
                return { accepted: false, reason: 'Invalid COMMIT signature' };
            }
        }

        const vsKey = this._vsKey(view, sequence);
        if (!this.commitVotes.has(vsKey)) this.commitVotes.set(vsKey, new Set());
        this.commitVotes.get(vsKey).add(senderId);

        // Lưu signature để embed vào block.commitProofs (v2.1: ECDSA verify khi sync)
        if (signature) {
            this.commitSignatures.set(`${vsKey}:${senderId}`, signature);
        }

        // v2.3: Weighted quorum cho COMMIT phase (PoC-BFT)
        const votingNodeIds = Array.from(this.commitVotes.get(vsKey));
        const weightSum = votingNodeIds.reduce(
            (sum, nId) => sum + this._getWeightFromBlock(this.pendingBlock, nId),
            0.0
        );
        const QUORUM = POC_BFT.WEIGHTED_QUORUM; // 2/3

        logInfo(`📊 [PBFT] COMMIT from ${senderId}: weightSum=${weightSum.toFixed(3)} (threshold=${QUORUM})`);

        if (weightSum >= QUORUM && this.pendingBlock) {
            logInfo(`🎉 [PBFT] COMMITTED! Block ${this.pendingBlock.index} committed. view=${view}, seq=${sequence}`);
            this._stopViewChangeTimer();

            // Ghi commitProofs vào block: Array<{nodeId, signature}> (v2.1: dùng để verify ECDSA khi sync)
            const committedBlock = this.pendingBlock;
            committedBlock.commitProofs = Array.from(this.commitVotes.get(vsKey)).map(nId => ({
                nodeId: nId,
                signature: this.commitSignatures.get(`${vsKey}:${nId}`) || null
            }));

            // Reset state cho round tiếp theo
            this._resetRoundState();

            if (this.onBlockCommitted) this.onBlockCommitted(committedBlock);
            return { accepted: true, committed: true, block: committedBlock };
        }

        return { accepted: true, committed: false };
    }

    // ════════════════════════════════════════════════════════════════════
    // View Change – Xử lý Primary fail
    // ════════════════════════════════════════════════════════════════════

    /**
     * Bắt đầu View Change khi timeout (không nhận được progress từ Primary).
     * Broadcast VIEW-CHANGE message với newView = this.view + 1.
     * @param {string} [myPrivKey] - PEM private key để ký
     * @returns {Object} VIEW-CHANGE message
     */
    startViewChange(myPrivKey) {
        const newView = this.view + 1;
        logInfo(`⚠️  [PBFT] Starting VIEW-CHANGE: view ${this.view} → ${newView} (timeout or explicit trigger)`);

        const message = {
            type: 'VIEW-CHANGE',
            newView,
            senderId: this.nodeId,
            timestamp: Date.now()
        };

        const payload = JSON.stringify({ type: 'VIEW-CHANGE', newView, senderId: this.nodeId });
        message.signature = myPrivKey ? this.signPayload(payload, myPrivKey) : null;

        if (this.onSendMessage) this.onSendMessage(message);
        return message;
    }

    /**
     * Nhận VIEW-CHANGE vote từ một node.
     * Khi đủ 2f+1 votes → chuyển sang view mới, bầu Primary mới.
     *
     * @param {Object} message      - VIEW-CHANGE message
     * @param {string} [senderPubKey]
     * @returns {{ accepted: boolean, viewChanged?: boolean, newView?: number }}
     */
    onViewChange(message, senderPubKey) {
        const { type, newView, senderId, signature } = message;

        if (type !== 'VIEW-CHANGE') return { accepted: false, reason: 'Wrong message type' };
        if (newView <= this.view) return { accepted: false, reason: `New view ${newView} <= current view ${this.view}` };

        // Verify signature
        if (senderPubKey) {
            const payload = JSON.stringify({ type: 'VIEW-CHANGE', newView, senderId });
            if (!this.verifyPayload(payload, signature, senderPubKey)) {
                return { accepted: false, reason: 'Invalid VIEW-CHANGE signature' };
            }
        }

        if (!this.viewChangeVotes.has(newView)) this.viewChangeVotes.set(newView, new Set());
        this.viewChangeVotes.get(newView).add(senderId);

        const voteCount = this.viewChangeVotes.get(newView).size;
        const required = 2 * this.f + 1;

        logInfo(`📊 [PBFT] VIEW-CHANGE for view ${newView}: ${voteCount}/${required} votes`);

        if (voteCount >= required) {
            // Chuyển sang view mới
            const oldView = this.view;
            this.view = newView;
            this._stopViewChangeTimer();
            this._resetRoundState();

            const newPrimaryIdx = this._computePrimary(newView);
            logInfo(`🔄 [PBFT] VIEW-CHANGE COMMITTED: view ${oldView} → ${newView}. New primary index: ${newPrimaryIdx}`);

            // v2.1: Flush các messages đã buffer cho view mới (replay future-view messages)
            this._flushBufferedMessages(newView);

            if (this.onViewChanged) this.onViewChanged(newView, newPrimaryIdx);
            return { accepted: true, viewChanged: true, newView, newPrimaryIdx };
        }

        return { accepted: true, viewChanged: false };
    }

    // ════════════════════════════════════════════════════════════════════
    // View Change Timer
    // ════════════════════════════════════════════════════════════════════

    _startViewChangeTimer() {
        this._stopViewChangeTimer();
        this._viewChangeTimer = setTimeout(() => {
            logInfo(`⏰ [PBFT] View-change timeout fired. view=${this.view}`);
            this.startViewChange();
        }, this.viewTimeout);
    }

    _stopViewChangeTimer() {
        if (this._viewChangeTimer) {
            clearTimeout(this._viewChangeTimer);
            this._viewChangeTimer = null;
        }
    }

    // ════════════════════════════════════════════════════════════════════
    // State management
    // ════════════════════════════════════════════════════════════════════

    _resetRoundState() {
        this.pendingBlock = null;
        this.isActive = false;
        this.commitSignatures.clear(); // clear ECDSA commit signatures (v2.1)
        this.messageBuffer.clear();    // clear future-view message buffer (v2.1)
        // Giữ prepareVotes/commitVotes cho audit log, nhưng clear old entries
        // (trong production nên dùng checkpoint protocol)
        logInfo(`[PBFT] Round state reset. Ready for next round.`);
    }

    // ════════════════════════════════════════════════════════════════════
    // Message Buffer – future-view messages (v2.1)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Buffer một message cho future view để replay sau khi view change.
     * @param {number} view - View của message
     * @param {number} sequence
     * @param {string} type - message.type
     * @param {Object} message
     * @param {string} senderPubKey
     * @param {string} [myPrivKey]
     */
    _bufferMessage(view, sequence, type, message, senderPubKey, myPrivKey) {
        const bufKey = `${view}:${sequence}:${type}`;
        if (!this.messageBuffer.has(bufKey)) this.messageBuffer.set(bufKey, []);
        this.messageBuffer.get(bufKey).push({ message, senderPubKey, myPrivKey });
        logInfo(`[PBFT][msg-buffer] Buffered future ${type} for view=${view}, seq=${sequence}`);
    }

    /**
     * Replay tất cả messages đã buffer cho view mới sau view change.
     * Được gọi ngay sau khi view change được committed.
     * @param {number} newView
     */
    _flushBufferedMessages(newView) {
        let flushed = 0;
        for (const [bufKey, entries] of this.messageBuffer.entries()) {
            const [viewStr, , type] = bufKey.split(':');
            if (parseInt(viewStr) !== newView) continue;
            for (const { message, senderPubKey, myPrivKey } of entries) {
                try {
                    if (type === 'PRE-PREPARE') this.onPrePrepare(message, senderPubKey, myPrivKey);
                    else if (type === 'PREPARE') this.onPrepare(message, senderPubKey, myPrivKey);
                    else if (type === 'COMMIT') this.onCommit(message, senderPubKey);
                    flushed++;
                } catch (err) {
                    logError(`[PBFT][msg-buffer] Error flushing buffered ${type}:`, err.message);
                }
            }
            this.messageBuffer.delete(bufKey);
        }
        if (flushed > 0) logInfo(`[PBFT][msg-buffer] Flushed ${flushed} buffered messages for view=${newView}`);
    }

    /** 
     * Trả về trạng thái đầy đủ của PBFT service.
     * Được dùng bởi GET /pbft/status và benchmark scripts.
     *
     * Response format:
     * {
     *   nodeId:             string   — ID của node này
     *   view:               number   — View number hiện tại (tăng mỗi view change)
     *   sequence:           number   — Sequence number của block đã propose gần nhất
     *   isPrimary:          boolean  — Node này có phải Primary không
     *   primaryIndex:       number   — Index (0-based) của Primary trong view hiện tại
     *   currentPrimaryNode: string   — Tên Primary theo convention "node-{idx}"
     *   isActive:           boolean  — Đang trong consensus round hay không
     *   totalNodes:         number   — Tổng số nodes trong cluster
     *   f:                  number   — Số node Byzantine tối đa có thể chịu
     *   requiredVotes:      number   — Votes cần để đạt consensus (2f+1)
     *   hasPendingBlock:    boolean  — Có block đang chờ commit không
     *   pendingBlockIndex:  number|null  — Block index đang trong consensus (null nếu không active)
     *   pendingBlockSeq:    number|null  — PBFT sequence của block đang chờ
     *   currentPrepareVotes: number  — Số PREPARE votes đã nhận trong round hiện tại
     *   currentCommitVotes:  number  — Số COMMIT votes đã nhận trong round hiện tại
     * }
     */
    getStatus() {
        const vsKey = this._vsKey(this.view, this.sequence);
        const prepareCount = this.prepareVotes.has(vsKey)
            ? this.prepareVotes.get(vsKey).size
            : 0;
        const commitCount = this.commitVotes.has(vsKey)
            ? this.commitVotes.get(vsKey).size
            : 0;
        const primaryIdx = this._computePrimary(this.view);

        return {
            nodeId: this.nodeId,
            view: this.view,
            sequence: this.sequence,
            isPrimary: this.isPrimary(),
            primaryIndex: primaryIdx,
            currentPrimaryNode: `node-${primaryIdx}`,
            isActive: this.isActive,
            totalNodes: this.totalNodes,
            f: this.f,
            requiredVotes: 2 * this.f + 1,
            hasPendingBlock: this.pendingBlock !== null,
            pendingBlockIndex: this.pendingBlock ? (this.pendingBlock.index ?? null) : null,
            pendingBlockSeq: this.isActive ? this.sequence : null,
            currentPrepareVotes: prepareCount,
            currentCommitVotes: commitCount,
            consensusMode: this.getConsensusMode(),              // v2.3: PoC-BFT mode indicator
            weightedQuorum: POC_BFT.WEIGHTED_QUORUM              // v2.3: threshold cho weighted quorum
        };
    }

    /**
     * Trả về weight của một node từ block.weightSnapshot (v2.3: PoC-BFT weighted quorum).
     * Nếu block không có snapshot (null) → fallback equal weight 1/n.
     *
     * @param {Object|null} block
     * @param {string} nodeId
     * @returns {number} weight ∈ [0, 1]
     */
    _getWeightFromBlock(block, nodeId) {
        if (!block?.weightSnapshot) return 1.0 / this.totalNodes;
        return block.weightSnapshot[nodeId] ?? 0.0;
    }

    /**
     * Trả về consensus mode hiện tại.
     * @returns {'weighted_poc_bft'|'equal_weight_pbft'}
     */
    getConsensusMode() {
        return this.cooperationService ? 'weighted_poc_bft' : 'equal_weight_pbft';
    }
}

module.exports = PBFTService;
