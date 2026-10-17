let sha256 = require('js-sha256')
const { Block } = require('./block')
const { GENESIS_PREVIOUS_HASH, MINING, POC_BFT } = require('../config/global')
const { logInfo, logError } = require('../utils/logger');
const { computeBlockHash } = require('../utils/blockHash');

const DIFFICULTY = MINING.DEFAULT_DIFFICULTY;
const DIFFICULTY_PREFIX = '0'.repeat(DIFFICULTY);

class Blockchain {

    constructor(genesisBlock = null) {
        this.blocks = []
        this.storage = null
        this.nodeId = null
        // v2.4 (T-15): ExecutionEngine callback to rebuild state after blocks are loaded
        this.onBlocksRestored = null;

        // 2026-10-17: hook cho đồng bộ chuỗi từ peer.
        //   peerChainValidator(blocks) → boolean: PBFTNode gắn validatePeerBlocksPBFT (commitProofs + ECDSA).
        //                                Không gắn → dùng validatePeerBlocks (chỉ kiểm tra liên kết).
        //   onSyncedBlock(block):        PBFTNode gắn — thực thi khối nhận qua sync bằng ĐÚNG đường commit
        //                                (ExecutionEngine.finalizeBlock, f_commit của C2). Xem syncFromPeer().
        this.peerChainValidator = null;
        this.onSyncedBlock = null;

        // 2026-10-17: chỉ mục hash giao dịch đã commit (chống phát lại / đề xuất lại giao dịch cũ).
        //   Dựng lười trong hasTransaction(); tự dựng lại khi this.blocks bị thay mảng khác.
        this._txIndex = new Set();
        this._txIndexBlocks = null;
        this._txIndexLen = 0;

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
                logInfo(`✅ Node ${this.nodeId} restored ${this.blocks.length} blocks from storage`)
            } else {
                logInfo(`📭 Node ${this.nodeId}: No blocks found in storage, starting fresh`)
            }

            // v2.4 (T-15): ExecutionEngine rebuilds battery state from loaded blocks
            if (this.onBlocksRestored) {
                await this.onBlocksRestored(this.blocks);
            }

            // Khôi phục blockchain state
            const state = await this.storage.loadState()
            if (state) {
                logInfo(`✅ Node ${this.nodeId}: Blockchain state restored from storage`)
            }

        } catch (error) {
            logError(`❌ Error restoring blockchain for node ${this.nodeId}:`, error)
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

            logInfo(`✅ Node ${this.nodeId}: Blockchain state saved to storage`)

        } catch (error) {
            logError(`❌ Error saving blockchain for node ${this.nodeId}:`, error)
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
        // v2.4 (T-13): Battery state applied by ExecutionEngine.finalizeBlock() — not here

        // Lưu block mới vào storage nếu có (chỉ khi không phải là genesis block đã có)
        if (this.storage && this.blocks.length > 1) {
            this.saveToStorage().then(() => {
                logInfo(`✅ Node ${this.nodeId}: Block ${block.index} saved to storage`)
            }).catch(error => {
                logError(`❌ Error saving block ${block.index} for node ${this.nodeId}:`, error)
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

    /**
     * Tạo khối mới cho luồng PBFT — KHÔNG đào PoW (2026-10-17 fix).
     * block.hash để trống; PBFTService.propose() gán block.hash = computeBlockHash(block)
     * sau khi đã gắn view/sequence/weightSnapshot/contractResults.
     * @param {Object[]} transactions
     * @returns {Block}
     */
    createPBFTBlock(transactions) {
        const block = new Block()
        block.setTransactions(transactions)
        const previousBlock = this.getPreviousBlock()
        block.index = this.blocks.length
        block.previousHash = previousBlock.hash
        return block
    }

    getPreviousBlock() {
        return this.blocks[this.blocks.length - 1]
    }

    /**
     * Giao dịch có hash này đã nằm trong chuỗi chưa (2026-10-17).
     * Chỉ mục được cập nhật tăng dần khi chuỗi chỉ được nối thêm, và dựng lại toàn bộ
     * khi this.blocks bị thay bằng mảng khác (sync/restore).
     * @param {string} txHash
     * @returns {boolean}
     */
    hasTransaction(txHash) {
        if (!txHash) return false
        if (this._txIndexBlocks !== this.blocks || this._txIndexLen > this.blocks.length) {
            this._txIndex = new Set()
            this._txIndexBlocks = this.blocks
            this._txIndexLen = 0
        }
        for (let i = this._txIndexLen; i < this.blocks.length; i++) {
            for (const tx of (this.blocks[i].transactions || [])) {
                if (tx && tx.hash) this._txIndex.add(tx.hash)
            }
        }
        this._txIndexLen = this.blocks.length
        return this._txIndex.has(txHash)
    }

    /**
     * Kiểm tra chuỗi từ peer: dùng peerChainValidator nếu đã gắn (PBFT), nếu không thì
     * chỉ kiểm tra liên kết (2026-10-17).
     */
    validatePeerChain(peerBlocks) {
        if (typeof this.peerChainValidator === 'function') {
            return this.peerChainValidator(peerBlocks)
        }
        return this.validatePeerBlocks(peerBlocks)
    }

    /**
     * Đồng bộ chuỗi từ peer (2026-10-17). Gọi SAU validatePeerChain — commit certificate (≥2f+1
     * COMMIT có chữ ký) của từng khối đã được kiểm tra, tức mạng đã đạt COMMITTED cho các khối này.
     *
     * Có onSyncedBlock (node PBFT) → CHỈ NỐI THÊM:
     *   1. Phần đầu chuỗi peer phải trùng chuỗi local (cùng hash từng khối). Khác → từ chối: khối đã
     *      commit không bao giờ bị thay (tính chất an toàn của PBFT). Node đã lệch chuỗi phải xoá dữ
     *      liệu và đồng bộ lại từ đầu, thay vì âm thầm ghi đè.
     *   2. Mỗi khối mới, theo thứ tự:
     *      - C4: header.lastAppHash phải bằng appHash local của khối liền trước (giá trị node TỰ TÍNH).
     *        Lệch → dừng đồng bộ (state local khác mạng).
     *      - Thực thi qua onSyncedBlock → ExecutionEngine.finalizeBlock — đường commit duy nhất (C2);
     *        appHash của khối được tính lại tại local, không lấy giá trị peer gửi.
     *      - Nối vào chuỗi.
     *   Trước đây (bản 2026-10-17 trước) đường này thay cả chuỗi rồi rebuildState từ đầu — một đường thay
     *   đổi state thứ hai đi vòng qua finalizeBlock, đúng kiểu state-sync paper chỉ ra ở leaderberry.
     * Không có onSyncedBlock (node không chạy PBFT): giữ hành vi cũ — thay chuỗi.
     *
     * @param {Object[]} peerBlocks
     * @returns {Promise<boolean>} true nếu chuỗi local thay đổi
     */
    async syncFromPeer(peerBlocks) {
        if (typeof this.onSyncedBlock !== 'function') {
            this.blocks = peerBlocks
            if (this.storage) await this.saveToStorage()
            return true
        }

        const localLen = this.blocks.length
        if (!Array.isArray(peerBlocks) || peerBlocks.length <= localLen) return false
        for (let i = 0; i < localLen; i++) {
            if (peerBlocks[i]?.hash !== this.blocks[i].hash) {
                logError(`❌ [sync] Node ${this.nodeId}: peer chain diverges from local at block ${i} — refusing to replace committed blocks`)
                return false
            }
        }

        let appended = 0
        for (let i = localLen; i < peerBlocks.length; i++) {
            const block = peerBlocks[i]
            const tip = this.blocks[this.blocks.length - 1]
            // Đường commit PBFT có thể đã nối khối này trong lúc đang đồng bộ → dừng, không nối trùng
            if (block.index !== this.blocks.length || block.previousHash !== tip.hash) break

            const localAppHash = tip.appHash ?? null
            if (localAppHash !== null && (block.lastAppHash ?? null) !== localAppHash) {
                logError(`❌ [C4][sync] Node ${this.nodeId}: block ${block.index} lastAppHash=${String(block.lastAppHash).slice(0, 16)}… ≠ local appHash=${localAppHash.slice(0, 16)}… — stop syncing`)
                break
            }

            await this.onSyncedBlock(block)
            this.blocks.push(block)
            appended++
        }

        if (appended > 0 && this.storage) await this.saveToStorage()
        if (appended > 0) logInfo(`✅ [sync] Node ${this.nodeId}: appended ${appended} block(s) via finalizeBlock`)
        return appended > 0
    }

    /**
     * @deprecated generateHash() chị dùng trong PoW – sấp xoá.
     * PBFT không cần mining puzzle. Genesis block vẫn dùng hàm này để khởi tạo ban đầu.
     */
    generateHash(block) {
        let hash = sha256(block.key)

        while (!hash.startsWith(DIFFICULTY_PREFIX)) {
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
            difficulty: DIFFICULTY,
            currentNonce: this.blocks.length > 0 ? this.blocks[this.blocks.length - 1].nonce : 0,
            totalBlocks: this.blocks.length,
            totalTransactions: this.blocks.reduce((total, block) => total + (block.transactions ? block.transactions.length : 0), 0),
            lastBlockHash: this.blocks.length > 0 ? this.blocks[this.blocks.length - 1].hash : '',
            lastBlockTimestamp: this.blocks.length > 0 ? this.blocks[this.blocks.length - 1].timestamp : 0,
            networkVersion: '1.1.0',
            /** @deprecated consensusMechanism PoW đã deprecated – chuyển sang PBFT */
            consensusMechanism: 'PBFT (PoW deprecated)'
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
                logInfo(`🔄 Node ${this.nodeId}: Peer has ${peerBlocks.length} blocks, I have ${this.blocks.length}`)

                // Kiểm tra tính hợp lệ của peer blocks (2026-10-17: dùng validator PBFT nếu đã gắn)
                if (this.validatePeerChain(peerBlocks)) {
                    // 2026-10-17: chỉ nối thêm, qua đường commit (xem syncFromPeer)
                    synced = await this.syncFromPeer(peerBlocks)
                    if (synced) logInfo(`✅ Node ${this.nodeId}: Synced with peer data`)
                } else {
                    logInfo(`⚠️  Node ${this.nodeId}: Peer data validation failed`)
                }
            }

            return synced
        } catch (error) {
            logError(`❌ Error syncing with peer data for node ${this.nodeId}:`, error)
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
            logError('❌ Error validating peer blocks:', error)
            return false
        }
    }

    /**
     * Validate blocks từ peer trong PBFT mode.
     * Ngoài chain linkage, còn kiểm tra mỗi block (trừ genesis) có đủ commitProofs.
     * Nếu được cung cấp cryptoService và peerPublicKeys, sẽ verify ECDSA signature của từng proof (T1).
     *
     * @param {Object[]} peerBlocks - Danh sách blocks từ peer
     * @param {number} [totalNodes=4] - Tổng số nodes (để tính f)
     * @param {Object} [options={}]
     * @param {Object} [options.cryptoService] - CryptoService instance để verify ECDSA
     * @param {Map|Object} [options.peerPublicKeys] - Map hoặc Object: nodeId → publicKey
     * @returns {boolean}
     */
    validatePeerBlocksPBFT(peerBlocks, totalNodes = 4, options = {}) {
        try {
            // Bắt đầu bằng kiểm tra chain linkage (giống PoW)
            if (!this.validatePeerBlocks(peerBlocks)) {
                logError('❌ [PBFT sync] Chain linkage validation failed');
                return false;
            }

            const f = Math.floor((totalNodes - 1) / 3);
            const requiredProofs = Math.ceil((totalNodes + f + 1) / 2); // v3.1 (O-13): cùng quorum với PBFTService (= 2f+1 khi n = 3f+1)
            const { cryptoService, peerPublicKeys } = options;

            // v2.3: Accumulated batteryStateMap để check invariant khi sync từ peer.
            // KHÔNG dùng this.batteryStateStore vì chain peer chưa ở local.
            // Map này được build từ chính các blocks đang validate → self-contained.
            const batteryStateMap = new Map(); // batteryId → cycleCount

            // Kiểm tra commitProofs cho mỗi block (bỏ qua genesis index=0)
            for (let i = 1; i < peerBlocks.length; i++) {
                const block = peerBlocks[i];

                // ✅ FIX: Recompute hash từ content trước khi verify bất kỳ thứ gì
                // Chống tấn công: peer có thể gửi block với block.hash được điều chỉnh
                // trong khi commitProofs được ký trên hash đó vẫn có thể pass.
                const recomputedHash = computeBlockHash(block);
                if (block.hash !== recomputedHash) {
                    logError(`❌ [PBFT sync] Block ${block.index}: hash mismatch — stored=${block.hash?.substring(0, 16)}... recomputed=${recomputedHash.substring(0, 16)}...`);
                    return false;
                }

                // 2026-10-17 fix: chỉ đếm proof dạng {nodeId, signature}, mỗi nodeId MỘT lần, nodeId phải
                //   thuộc KNOWN_VALIDATORS (nếu đã cấu hình). Trước đây proof dạng chuỗi được đếm không verify
                //   và không loại trùng nodeId → 3 proof của cùng 1 node (hoặc 3 chuỗi bất kỳ) vẫn qua.
                //   Đây là cổng duy nhất cho mọi đường sync chuỗi (validatePeerChain).
                const validatorIds = Object.keys(POC_BFT.KNOWN_VALIDATORS || {});
                const isValidator = (id) => validatorIds.length === 0 || validatorIds.includes(String(id));
                const seenProofNodes = new Set();
                const proofs = (Array.isArray(block.commitProofs) ? block.commitProofs : []).filter(p => {
                    if (!p || typeof p !== 'object' || p.nodeId == null) return false;
                    const id = String(p.nodeId);
                    if (seenProofNodes.has(id) || !isValidator(id)) return false;
                    seenProofNodes.add(id);
                    return true;
                });

                if (proofs.length < requiredProofs) {
                    logError(`❌ [PBFT sync] Block ${block.index} has ${proofs.length} distinct validator commitProofs, need ${requiredProofs} (f=${f}, n=${totalNodes})`);
                    return false;
                }

                // T1: Verify ECDSA signature của từng proof nếu có cryptoService
                if (cryptoService && peerPublicKeys) {
                    // 2026-10-17: payload COMMIT cần view + sequence — thiếu thì không dựng lại được để verify
                    if (!Number.isInteger(block.view) || !Number.isInteger(block.sequence)) {
                        logError(`❌ [PBFT sync] Block ${block.index}: missing view/sequence, cannot verify COMMIT proofs`);
                        return false;
                    }
                    const blockHash = block.hash;
                    let validSigCount = 0;
                    for (const proof of proofs) {
                        const pubKey = (peerPublicKeys instanceof Map)
                            ? peerPublicKeys.get(proof.nodeId)
                            : peerPublicKeys[proof.nodeId];
                        if (!pubKey || !proof.signature) {
                            continue; // skip nếu thiếu thông tin (không có trong registry)
                        }
                        try {
                        const payload = JSON.stringify({ type: 'COMMIT', view: block.view, sequence: block.sequence, blockHash });
                            if (cryptoService.verifyMessage(payload, proof.signature, pubKey)) {
                                validSigCount++;
                            } else {
                                logError(`❌ [PBFT sync] Block ${block.index}: invalid COMMIT sig from ${proof.nodeId}`);
                            }
                        } catch (_) {
                            // sig verify error – skip entry này
                        }
                    }
                    if (validSigCount < requiredProofs) {
                        logError(`❌ [PBFT sync] Block ${block.index} has only ${validSigCount} valid sigs, need ${requiredProofs}`);
                        return false;
                    }
                }

                // v2.3: Battery monotonic invariant check qua accumulated map (self-contained, không dùng local store)
                for (const tx of (block.transactions || [])) {
                    if (tx.txType === 'BATTERY_MEASURE' && tx.batteryData) {
                        const { batteryId, cycleCount } = tx.batteryData;
                        if (!batteryId || cycleCount === undefined) {
                            logError(`❌ [sync] BATTERY_MEASURE TX thiếu batteryId/cycleCount tại block ${block.index}`);
                            return false;
                        }
                        const prev = batteryStateMap.get(batteryId) ?? 0;
                        if (cycleCount < prev) {
                            logError(`❌ [sync] Invariant violation block ${block.index}: ${batteryId} cycleCount ${cycleCount} < ${prev}`);
                            return false; // REJECT TOÀN BỘ CHAIN
                        }
                        batteryStateMap.set(batteryId, cycleCount);
                    }
                }
            }

            logInfo(`✅ [PBFT sync] All ${peerBlocks.length} blocks validated (commitProofs OK)`);
            return true;
        } catch (error) {
            logError('❌ Error validating peer blocks (PBFT):', error);
            return false;
        }
    }

    /**
     * Validate block structure trước khi mine
     * @param {Object} block - Block cần validate
     * @returns {boolean} - True nếu block structure hợp lệ
     */
    validateBlock(block) {
        try {
            // Kiểm tra cơ bảnddddddd   
            if (!block || typeof block !== 'object') {
                logInfo('❌ Block validation failed: Invalid block object');
                return false;
            }

            // Kiểm tra các field bắt buộc
            if (block.index === undefined || !block.previousHash || !block.timestamp) {
                logInfo('❌ Block validation failed: Missing required fields (index, previousHash, timestamp)');
                return false;
            }

            // Kiểm tra transactions
            if (!Array.isArray(block.transactions)) {
                logInfo('❌ Block validation failed: Transactions must be an array');
                return false;
            }

            // Kiểm tra index
            if (block.index < 0) {
                logInfo('❌ Block validation failed: Invalid block index');
                return false;
            }

            // Kiểm tra previousHash format
            if (typeof block.previousHash !== 'string' || block.previousHash.length !== 64) {
                logInfo('❌ Block validation failed: Invalid previousHash format');
                return false;
            }

            // Kiểm tra timestamp
            if (typeof block.timestamp !== 'number' || block.timestamp <= 0) {
                logInfo('❌ Block validation failed: Invalid timestamp');
                return false;
            }

            logInfo(`✅ Block structure validation passed: Block ${block.index}`);
            return true;
        } catch (error) {
            logError('❌ Error validating block structure:', error);
            return false;
        }
    }

    /**
     * Validate một block đơn lẻ từ peer.
     * Hỗ trợ hai mode:
     *   - 'pow'  (deprecated): kiểm tra hash prefix đổ khó. Chỉ dùng cho genesis block và tests cũ.
     *   - 'pbft' (default):    kiểm tra commitProofs >= 2f+1. Dùng cho tất cả PBFT block.
     * @param {Object} block - Block cần validate
     * @param {'pow'|'pbft'} [consensusMode='pbft'] - Mode kiểm tra consensus
     * @param {number} [totalNodes=4] - Tổng số nodes (dùng tính f trong PBFT)
     * @returns {boolean} - True nếu block hợp lệ
     */
    validateSingleBlock(block, consensusMode = 'pbft', totalNodes = 4) {
        try {
            // Kiểm tra cơ bản
            if (!block || typeof block !== 'object') {
                logError('Block validation failed: Invalid block object');
                return false;
            }

            // Kiểm tra các field bắt buộc
            if (!block.hash || !block.previousHash || block.index === undefined) {
                logError('Block validation failed: Missing required fields');
                return false;
            }

            // Kiểm tra genesis block
            if (block.index === 0) {
                if (block.previousHash !== GENESIS_PREVIOUS_HASH) {
                    logError('Block validation failed: Invalid genesis block previousHash');
                    return false;
                }
            } else {
                // Kiểm tra block không phải genesis
                if (block.index <= 0) {
                    logError('Block validation failed: Invalid block index');
                    return false;
                }

                // Kiểm tra previousHash có khớp với block trước đó không
                if (this.blocks.length > 0) {
                    const lastBlock = this.blocks[this.blocks.length - 1];
                    if (block.previousHash !== lastBlock.hash) {
                        logError(`❌ Block validation failed: Previous hash mismatch. Expected: ${lastBlock.hash}, Got: ${block.previousHash}`);
                        return false;
                    }

                    if (block.index !== lastBlock.index + 1) {
                        logError(`❌ Block validation failed: Index mismatch. Expected: ${lastBlock.index + 1}, Got: ${block.index}`);
                        return false;
                    }
                }
            }

            // ── Consensus-specific validation ──────────────────────────────────────────────────
            if (consensusMode === 'pow') {
                /**
                 * @deprecated PoW validation – giữ để backward-compat với genesis và tests cũ.
                 * Sẽ xoá khi tonàn bộ hệ thống chuyển sang PBFT.
                 */
                if (!block.hash.startsWith(DIFFICULTY_PREFIX)) {
                    logInfo(`❌ [PoW-deprecated] Block hash does not meet difficulty requirement`);
                    return false;
                }
            } else {
                // PBFT mode: kiểm tra commitProofs >= 2f+1
                const f = Math.floor((totalNodes - 1) / 3);
                const requiredProofs = Math.ceil((totalNodes + f + 1) / 2); // v3.1 (O-13): cùng quorum với PBFTService (= 2f+1 khi n = 3f+1)

                // Genesis block (index=0) không cần commitProofs (khởi tạo bằng PoW)
                if (block.index > 0) {
                    const proofCount = Array.isArray(block.commitProofs) ? block.commitProofs.length : 0;
                    if (proofCount < requiredProofs) {
                        logError(`❌ [PBFT] Block validation failed: insufficient commitProofs (${proofCount} < ${requiredProofs} required for ${totalNodes} nodes)`);
                        return false;
                    }
                }
            }
            // ──────────────────────────────────────────────────────────────────────

            // v2.4 (T-14): Battery monotonic invariant enforced by BatteryNFTContract in L3 (ExecutionEngine)

            logInfo(`✅ Block validation passed [${consensusMode}]: Block ${block.index} (${block.hash.substring(0, 20)}...)`);
            return true;
        } catch (error) {
            logError('❌ Error validating single block:', error);
            return false;
        }
    }

    /**
     * Tính balance của một địa chỉ dựa trên blockchain đã xác nhận
     * Đây là source of truth duy nhất cho balance – không dùng file JSON
     * @param {string} address - Địa chỉ cần tính balance
     * @returns {number} - Số dư hiện tại
     */
    calculateBalance(address) {
        let balance = 0;
        for (const block of this.blocks) {
            if (!Array.isArray(block.transactions)) continue;
            for (const tx of block.transactions) {
                if (tx.to === address) balance += tx.amount;
                if (tx.from === address) balance -= tx.amount;
            }
        }
        return balance;
    }

    /**
     * Lấy lịch sử giao dịch của một địa chỉ (đã xác nhận)
     * @param {string} address - Địa chỉ cần tra cứu
     * @returns {Array} - Danh sách transactions liên quan đến địa chỉ
     */
    getConfirmedTransactions(address) {
        const result = [];
        for (const block of this.blocks) {
            if (!Array.isArray(block.transactions)) continue;
            for (const tx of block.transactions) {
                if (tx.to === address || tx.from === address) {
                    result.push({ ...tx, blockIndex: block.index, blockHash: block.hash });
                }
            }
        }
        return result;
    }
}

module.exports = Blockchain
