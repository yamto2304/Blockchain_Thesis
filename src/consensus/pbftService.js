'use strict';

const nodeCrypto = require('crypto');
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
                  executionInterface = null,
                  heartbeatIntervalMs = null,
                  watchdogTimeoutMs = null,
                  watchdogCheckIntervalMs = null,
                  requireSignatures = true }) {
        if (!nodeId) throw new Error('PBFTService: nodeId is required');
        if (!cryptoService) throw new Error('PBFTService: cryptoService is required');
        if (!totalNodes || totalNodes < 4) throw new Error('PBFTService: totalNodes must be >= 4 (minimum for f=1)');

        // v3.0 (F-01, F-02): danh sách validator đã sắp là nguồn DUY NHẤT của ánh xạ nodeId → index
        //   (index = vị trí trong danh sách; primary của view v = phần tử v mod n). Kiểm tra cấu hình ngay
        //   lúc khởi tạo thay vì để node cấu hình sai tự coi mình là primary.
        this._validators = PBFTService.sortValidatorIds(Object.keys(POC_BFT.KNOWN_VALIDATORS || {}));
        if (this._validators.length === 0) {
            throw new Error('PBFTService: POC_BFT.KNOWN_VALIDATORS is empty — configure the validator nodeIds');
        }
        if (this._validators.length !== totalNodes) {
            throw new Error(`PBFTService: KNOWN_VALIDATORS has ${this._validators.length} entries but totalNodes=${totalNodes}`);
        }
        if (!this._validators.includes(String(nodeId))) {
            throw new Error(`PBFTService: nodeId "${nodeId}" is not in KNOWN_VALIDATORS [${this._validators.join(',')}]`);
        }

        const { PBFT } = require('../config/global');

        this.nodeId              = nodeId;
        this.cryptoService        = cryptoService;
        this.totalNodes           = totalNodes;
        this.viewTimeout          = viewTimeout;
        this.cooperationService   = cooperationService; // v2.3: PoC-BFT weighted quorum
        this.blockchain           = blockchain;          // v2.3: dùng để tính weightSnapshotHeight
        this.exec                 = executionInterface;  // v2.4: ExecutionEngine duck-type — Consensus chỉ biết interface, không biết implementation (SoC)

        // ── RQ6 watchdog/heartbeat timings (env-overridable) ──
        // B2 fix 2026-08-29: 3-tier fallback chain. Container-level env wins over PBFT block, which
        //    itself wins over constructor arg. Old `?? PBFT.X` ignored env entirely (process.env lookup
        //    found HEARTBEAT_INTERVAL_MS=undefined -> literal "undefined" in watchdog log line 691).
        // 2026-10-17 fix: bỏ tầng đọc process.env thô ở đây — global.js đã parse + kiểm tra env
        //    (PBFT_*). Đọc thô trả về chuỗi; giá trị sai ("abc") thành NaN → setInterval(NaN) ≈ 1ms.
        this.heartbeatIntervalMs       = Number(heartbeatIntervalMs     ?? PBFT.HEARTBEAT_INTERVAL_MS);
        this.watchdogTimeoutMs         = Number(watchdogTimeoutMs       ?? PBFT.WATCHDOG_TIMEOUT_MS);
        this.watchdogCheckIntervalMs   = Number(watchdogCheckIntervalMs ?? PBFT.WATCHDOG_CHECK_INTERVAL_MS);

        // 2026-10-17 (B2): EVIDENCE ON-CHAIN.
        //   Thay cho ledger strike cục bộ cũ (byzantineStrikes: ghi khi 2f+1 VIEW-CHANGE cùng khai
        //   reason=APPHASH_DIVERGENCE, decay theo Date.now() của từng node). Ledger cũ không tất định
        //   giữa các node (thứ tự phiếu, restart, đồng hồ) và chỉ là "lời khai", không phải bằng chứng.
        //
        //   Based on CometBFT spec/consensus/evidence.md:
        //     - evidence tự kiểm chứng bằng chữ ký của chính kẻ vi phạm (DuplicateVoteEvidence);
        //     - node giữ evidence trong pool, gossip cho peer; Primary đưa evidence vào khối;
        //     - validator kiểm tra evidence trong khối TRƯỚC khi bỏ phiếu; evidence đã commit
        //       không được đưa lại;
        //     - "Evidence in itself does not punish" — hình phạt do ứng dụng quyết định.
        //   2026-10-18: KHÔNG có hình phạt. Jail (B3, mất lượt Primary trong JAIL_BLOCKS khối) đã gỡ để
        //   bám paper (round-robin cố định). Evidence chỉ được ghi lên chuỗi. Thiết kế jail cũ và cách
        //   triển khai lại: docs/project-docs/technicalPointImportant.md, mục "Jail (đã gỡ)".
        //
        //   _evidencePool:     id → evidence đã verify, chưa lên chuỗi
        //   _appHashSuspects:  block.index → PRE-PREPARE (đã xác thực) bị từ chối vì lastAppHash lệch;
        //                      thành evidence BAD_APPHASH khi khối cùng độ cao được commit với lastAppHash khác
        //   _prePrepareSigs:   vsKey → { blockHash, signature } của PRE-PREPARE đầu tiên (cho EQUIVOCATION)
        //   _peerPublicKeys:   Map nodeId → publicKey (pbftNode gắn qua setPeerPublicKeys) để verify evidence
        this._evidencePool = new Map();
        this._appHashSuspects = new Map();
        this._prePrepareSigs = new Map();
        this._peerPublicKeys = null;
        this._chainEvidence = { blocksRef: null, len: 0, ids: new Set() };

        // 2026-10-17 (A2): KHOÁ KHỐI ĐANG DỞ qua view-change — chống tách chuỗi khi đổi Primary.
        //   Based on Castro & Liskov 1999 §4.4 (VIEW-CHANGE mang tập P: PRE-PREPARE + 2f PREPARE cho khối
        //   đã PREPARED; Primary mới đề xuất lại khối PREPARED có view cao nhất) + quy tắc lock của
        //   Tendermint (Buchman et al. 2018: node đã khoá 1 giá trị chỉ bỏ phiếu giá trị khác khi thấy
        //   bằng chứng PREPARED ở round cao hơn). Mỗi lúc chỉ 1 khối đang dở. PRE-PREPARE đề xuất lại mang
        //   `justification` (prepared cert).
        //   _lock:         { height, view, sequence, blockHash, block, cert } — đặt khi node đạt PREPARED;
        //                  giữ qua view-change; bỏ khi chuỗi local đã có khối ở độ cao đó.
        //   _prepareSigs:  vsKey → Map<senderId, { blockHash, signature }> — để dựng prepared cert
        //   onNeedSync:    callback (pbftNode) — gọi khi thấy mình tụt chuỗi (A1)
        this._lock = null;
        this._prepareSigs = new Map();

        // v3.1 (O-18): NEW-VIEW. Based on Castro & Liskov 1999 §4.4 + §4.5.1 (docs/refer-docs/bfs.pdf).
        //   Primary của view v+1 gom 2f VIEW-CHANGE hợp lệ của node khác + VIEW-CHANGE của chính nó thành V,
        //   tính O và gửi ⟨NEW-VIEW, v+1, V, O⟩. Backup chỉ vào view v+1 khi NEW-VIEW hợp lệ (tự tính lại O),
        //   và không nhận PRE-PREPARE của view v' > 0 khi chưa có NEW-VIEW của v'.
        //   _viewChangeMsgs: newView → Map<senderId, VIEW-CHANGE đã kiểm tra đầy đủ> (nguyên liệu của V)
        //   _newView:        { view, message, minS, o } — NEW-VIEW của view hiện tại (o = khối phải đề xuất lại)
        //   _newViewTimer:   §4.5.2 — đủ 2f+1 VIEW-CHANGE mà chưa có NEW-VIEW sau viewTimeout → VIEW-CHANGE v+2
        //   onNeedNewView:   callback (pbftNode) — lấy NEW-VIEW từ peer khi thấy f+1 validator ở view cao hơn
        this._viewChangeMsgs = new Map();
        this._newView = null;
        this._newViewTimer = null;
        this._newViewRequest = null;
        // v3.1 (T-48), §4.5.2: T hiện tại của timer chờ NEW-VIEW — nhân đôi mỗi lần hết hạn ("this time it will
        //   wait 2T"), về viewTimeout khi commit được khối (thực thi được yêu cầu ở view mới).
        this._newViewTimeoutMs = this.viewTimeout;
        // v3.1 (T-48), §4.5.2: view cao nhất node đã gửi VIEW-CHANGE — quy tắc f+1 không gửi lại / không lùi view
        this._highestViewChangeSent = 0;
        // v3.1 (T-60, O-26/O-27): MỘT cơ chế leo thang theo §4.5.2.
        //   _progressTimer:        timer của backup khi "đang chờ yêu cầu" (§4.4: "a backup is waiting for a request if
        //                          it received a valid request and has not executed it") — có giao dịch chờ trong mempool
        //                          hoặc khối O của NEW-VIEW chưa commit. Hết hạn → VIEW-CHANGE view+1. Heartbeat KHÔNG huỷ.
        //   _awaitingFirstCommit:  vừa vào view mới, chưa commit khối nào → timer hết hạn thì nhân đôi T (§4.5.2:
        //                          "before it executes a request in the new view … this time it will wait 2T").
        //   _vcResendTimer:        gửi lại VIEW-CHANGE sau mỗi T tới khi có NEW-VIEW / sang view cao hơn (§6.1, T-49).
        //   hasPendingRequests:    callback (PBFTNode) — mempool có giao dịch chờ không (L2 không import mempool).
        this._progressTimer = null;
        this._awaitingFirstCommit = false;
        this._vcResendTimer = null;

        // v3.1 (O-22): trạng thái an toàn được lưu bền qua restart. Based on Castro & Liskov 1999 §4.2 (bất biến
        //   prepared chỉ đúng vì replica không lỗi không gửi 2 PREPARE mâu thuẫn cùng (v, n)) và §4.5.1 (replica
        //   trung thực mang tập P của mình vào VIEW-CHANGE). Node quên khoá / phiếu đã ký sau restart vi phạm cả hai.
        //   _lastSigned:    loại phiếu → { view, sequence, blockHash } của phiếu cuối đã ký (PRE-PREPARE, PREPARE, COMMIT)
        //   onPersistState: callback ĐỒNG BỘ (pbftNode → ghi atomic xuống đĩa); gọi TRƯỚC khi gửi phiếu
        this._lastSigned = {};

        // 2026-10-17 (E1 fix): xác thực chặt mọi thông điệp đồng thuận.
        //   requireSignatures = true  → thông điệp thiếu chữ ký, hoặc người gửi chưa có public key,
        //                               đều bị từ chối (bỏ trust-fallback cũ).
        //   requireSignatures = false → chỉ dùng cho unit test tập trung vào logic khác.
        //   _privKey: khóa riêng của node, gắn qua setSigningKey() để các thông điệp do timer/
        //   watchdog/REJECT tự sinh (VIEW-CHANGE, HEARTBEAT) cũng được ký.
        this.requireSignatures = requireSignatures;
        this._privKey = null;

        // 2026-10-17: theo dõi digest theo (view, seq) để phát hiện equivocation và chỉ đếm
        //   phiếu PREPARE/COMMIT khớp đúng khối đã chấp nhận.
        //   _prePrepareDigests: vsKey → blockHash của PRE-PREPARE đầu tiên (đã xác thực) từ primary
        //   _acceptedDigests:   vsKey → blockHash của khối đã chấp nhận làm pendingBlock
        //   _voteDigests:       "TYPE|vsKey" → Map<senderId, blockHash>
        this._prePrepareDigests = new Map();
        this._acceptedDigests = new Map();
        this._voteDigests = new Map();

        // f = max số node lỗi Byzantine có thể chịu được (n >= 3f+1)
        this.f = Math.floor((totalNodes - 1) / 3);
        // v3.1 (fix O-13): kích thước quorum = ⌈(n+f+1)/2⌉ — hai quorum bất kỳ giao nhau ở ≥ f+1 node (≥ 1 node
        //   trung thực) và n−f node trung thực luôn đủ một quorum. Với n = 3f+1 đúng bằng 2f+1 (không đổi hành vi
        //   cụm 4 node). Trước đây dùng cứng 2f+1: với n = 5, 6 (f = 1) hai quorum 3 node có thể không chung
        //   node trung thực nào. Based on Malkhi & Reiter 1998 (Byzantine quorum systems); Castro & Liskov 1999 §4.
        this.quorum = Math.ceil((totalNodes + this.f + 1) / 2);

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
        this.onNeedSync = null;          // () => void — 2026-10-17 (A1): node tụt chuỗi, cần đồng bộ
        this.onNeedNewView = null;       // (view) => Promise — v3.1 (O-18): lấy NEW-VIEW từ peer
        this.onPersistState = null;      // (state) => void, đồng bộ, ném lỗi nếu ghi hỏng — v3.1 (O-22)
        this.hasPendingRequests = null;  // () => boolean — v3.1 (T-60): mempool có giao dịch chờ không

        // === Pending block trong pha consensus ===
        this.pendingBlock = null;

        // === View Change timeout handle (in-round) ===
        this._viewChangeTimer = null;

        // === RQ6: HEARTBEAT + Watchdog (cross-round liveness) ===
        // _lastPrimaryLiveness: timestamp epochMs lần cuối backup thấy tín hiệu
        //   từ Primary (PRE-PREPARE/HEARTBEAT). Watchdog so với giá trị này.
        //   Khởi tạo = Date.now() để node mới tham gia KHÔNG ngay lập tức trigger
        //   view-change trước khi kịp nhận heartbeat đầu tiên.
        this._lastPrimaryLiveness = Date.now();
        // _watchdogTimer: setInterval độc lập với round state.
        //   Sống từ lúc start() tới lúc stop() — KHÔNG bị _resetRoundState xóa.
        this._watchdogTimer = null;
        // _heartbeatSenderTimer: setInterval của Primary chỉ broadcast HEARTBEAT.
        this._heartbeatSenderTimer = null;
        // Đã trigger view-change cho view này chưa (idempotent + backoff)
        this._viewChangeInFlight = false;
        this._lastViewChangeAttemptAt = 0;
        // Lý do của view-change đang in-flight (WATCHDOG_SILENCE / APPHASH_DIVERGENCE / ...).
        // 2026-10-17: dùng để HEARTBEAT hợp lệ huỷ được báo động giả của watchdog (xem onHeartbeat).
        this._viewChangeInFlightReason = null;
        // Target view của lần VIEW-CHANGE đang pending (KHÔNG phải this.view!).
        //    this.view chỉ được phép đổi khi có quorum 2f+1 thật sự commit trong
        //    onViewChange(). RE-FIRE escalation trước đây mutate this.view trực
        //    tiếp mỗi lần backoff — điều này làm node tự "nhảy view" một mình,
        //    khiến các message hợp lệ khác (view === this.view check) bị coi là
        //    stale, và VIEW-CHANGE vote của các node khác không bao giờ khớp
        //    target với node này → quorum không bao giờ đủ, escalate vô hạn tới
        //    cap. _pendingViewChangeTarget theo dõi số view mà NODE NÀY đang đề
        //    xuất, độc lập với this.view, cho tới khi thật sự commit.
        this._pendingViewChangeTarget = null;
        // Heartbeat message log dedup (view:nodeId → true)
        this._heartbeatLog = new Map();

        // === Message buffer cho future-view messages (v2.1) ===
        // Key: "view:sequence:type", Value: Array<{message, senderPubKey, myPrivKey}>
        // Replay sau khi view change thay vì reject ngay lập tức
        this.messageBuffer = new Map();

        logInfo(`✅ PBFTService initialized: nodeId=${nodeId}, n=${totalNodes}, f=${this.f}, primary=${this._computePrimary(0)}, heartbeat=${this.heartbeatIntervalMs}ms, watchdog=${this.watchdogTimeoutMs}ms`);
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
    /**
     * 2026-08-30: Điểm hợp nhất DUY NHẤT để xác định Primary index cho 1 view.
     *   Trước fix này, isPrimary() có một nhánh CS-election RIÊNG hoàn toàn không
     *   phụ thuộc `view` (luôn trả về node CS cao nhất — coi Primary là "lãnh đạo
     *   thường trực", không xoay vòng), trong khi mọi chỗ khác (log VIEW-CHANGE
     *   COMMITTED, validate HEARTBEAT expectedPrimaryIdx, ...) vẫn gọi thẳng
     *   `view % totalNodes`. Hai nguồn sự thật khác nhau về "ai là Primary" khiến
     *   HEARTBEAT của Primary do CS bầu bị chính hệ thống reject vì không khớp
     *   round-robin. Giờ MỌI nơi cần biết Primary đều gọi qua đây.
     *
     *   2026-10-17: jail-aware rotation đã tắt — luôn round-robin `view % n` (xem thân hàm).
     */
    _computePrimary(view) {
        // 2026-10-17: TẮT jail-aware rotation, quay về round-robin cố định như paper (Sec. L2:
        //   "rotating the primary role to the next replica in a fixed round-robin order").
        //   Lý do: byzantineStrikes là state CỤC BỘ (không on-chain), decay theo Date.now() riêng
        //   từng node, mất khi restart/sync → các node có thể không thống nhất "ai là Primary"
        //   và từ chối PRE-PREPARE hợp lệ; strike hết hạn còn làm Primary của view hiện tại đổi
        //   mà không qua view-change. 2026-10-18: không có jail — mọi validator đều được lượt Primary.
        return view % this.totalNodes;
    }

    // ════════════════════════════════════════════════════════════════════
    // Evidence on-chain (2026-10-17, B2) — xem ghi chú ở constructor
    // Based on CometBFT spec/consensus/evidence.md (pool, gossip, đưa vào khối, verify trước khi vote,
    // không đưa lại evidence đã commit). Không có hình phạt (jail đã gỡ 2026-10-18).
    // ════════════════════════════════════════════════════════════════════

    /** Gắn bảng public key validator (pbftNode.peerPublicKeys, truyền theo tham chiếu) để verify evidence. */
    setPeerPublicKeys(map) {
        this._peerPublicKeys = map || null;
    }

    _pubKeyOf(nodeId) {
        const m = this._peerPublicKeys;
        if (!m) return null;
        return (m instanceof Map ? m.get(String(nodeId)) : m[String(nodeId)]) || null;
    }

    /** ID tất định của evidence: mỗi (loại, offender, view, sequence) chỉ bị phạt một lần. */
    _evidenceId(ev) {
        return nodeCrypto.createHash('sha256')
            .update(JSON.stringify({ type: ev.type, offender: String(ev.offender), view: ev.view, sequence: ev.sequence }))
            .digest('hex');
    }

    _committedBlockAt(index) {
        const blocks = this.blockchain?.blocks || [];
        const b = blocks[index];
        if (b && b.index === index) return b;
        return blocks.find(x => x.index === index) || null;
    }

    /**
     * Kiểm tra một evidence — tự kiểm chứng, không tin node gửi/đưa vào khối.
     *   PRIMARY_EQUIVOCATION: 2 PRE-PREPARE cùng (view, sequence), khác blockHash, cả 2 có chữ ký hợp lệ
     *     của offender (tương tự DuplicateVoteEvidence của CometBFT).
     *   BAD_APPHASH: PRE-PREPARE có chữ ký của offender cho khối `block` (blockHash khớp nội dung) ở độ
     *     cao h, mà block.lastAppHash KHÁC lastAppHash của khối h đã commit trên chuỗi (giá trị đã được
     *     2f+1 node kiểm tra với appHash của chính mình). Chỉ kiểm chứng được sau khi khối h đã commit.
     *   Cả hai: offender phải là validator và là Primary của view đó.
     * @returns {{ ok: boolean, reason?: string }}
     */
    _verifyEvidence(ev) {
        if (!ev || typeof ev !== 'object') return { ok: false, reason: 'malformed evidence' };
        const { type, offender, view, sequence } = ev;
        if (!Number.isInteger(view) || !Number.isInteger(sequence)) return { ok: false, reason: 'missing view/sequence' };
        if (offender == null || !this._isValidator(offender)) return { ok: false, reason: `offender ${offender} is not a validator` };
        if (this._getNodeIndex(String(offender)) !== this._computePrimary(view)) {
            return { ok: false, reason: `offender ${offender} was not primary of view ${view}` };
        }
        const pubKey = this._pubKeyOf(offender);
        if (!pubKey) return { ok: false, reason: `unknown public key for ${offender}` };
        const sigOk = (blockHash, sig) => {
            if (!sig || !blockHash) return false;
            try {
                return this.verifyPayload(JSON.stringify({ type: 'PRE-PREPARE', view, sequence, blockHash }), sig, pubKey);
            } catch (_) { return false; }
        };

        if (type === 'PRIMARY_EQUIVOCATION') {
            const { a, b } = ev;
            if (!a || !b || a.blockHash === b.blockHash) return { ok: false, reason: 'digests must differ' };
            if (!sigOk(a.blockHash, a.signature) || !sigOk(b.blockHash, b.signature)) return { ok: false, reason: 'invalid signature' };
            return { ok: true };
        }
        if (type === 'BAD_APPHASH') {
            const { block, blockHash, signature } = ev;
            if (!block || typeof block !== 'object' || computeBlockHash(block) !== blockHash) {
                return { ok: false, reason: 'block does not match blockHash' };
            }
            if (!sigOk(blockHash, signature)) return { ok: false, reason: 'invalid signature' };
            const committed = this._committedBlockAt(block.index);
            if (!committed) return { ok: false, reason: `block ${block.index} not committed locally yet` };
            if ((committed.lastAppHash ?? null) === (block.lastAppHash ?? null)) {
                return { ok: false, reason: 'lastAppHash matches committed block' };
            }
            return { ok: true };
        }
        return { ok: false, reason: `unknown evidence type ${type}` };
    }

    /**
     * Chỉ mục evidence đã nằm trên chuỗi, cập nhật tăng dần; dựng lại khi this.blockchain.blocks
     * bị thay mảng khác (sync/restore) → luôn khớp với chuỗi hiện tại (dùng để không đưa lại evidence đã commit).
     */
    _scanChainEvidence() {
        const blocks = this.blockchain?.blocks || [];
        let c = this._chainEvidence;
        if (c.blocksRef !== blocks || c.len > blocks.length) {
            c = this._chainEvidence = { blocksRef: blocks, len: 0, ids: new Set() };
        }
        for (let i = c.len; i < blocks.length; i++) {
            for (const ev of (blocks[i].evidence || [])) {
                c.ids.add(this._evidenceId(ev));
            }
        }
        c.len = blocks.length;
        return c;
    }

    /**
     * Thêm evidence vào pool sau khi verify; bỏ qua nếu đã có trong pool hoặc đã lên chuỗi.
     * Evidence mới được gossip cho peer (CometBFT: node verify xong thì broadcast).
     * @returns {boolean} true nếu vừa thêm
     */
    _addEvidence(ev, { broadcast = true } = {}) {
        const check = this._verifyEvidence(ev);
        if (!check.ok) {
            logInfo(`[PBFT][evidence] rejected ${ev?.type ?? 'evidence'}: ${check.reason}`);
            return false;
        }
        const id = this._evidenceId(ev);
        if (this._evidencePool.has(id) || this._scanChainEvidence().ids.has(id)) return false;
        this._evidencePool.set(id, ev);
        logError(`🚫 [PBFT][evidence] ${ev.type} against node ${ev.offender} (view=${ev.view}, seq=${ev.sequence}) added to pool`);
        if (broadcast && this.onSendMessage) {
            this.onSendMessage({ type: 'EVIDENCE', evidence: ev, senderId: this.nodeId, timestamp: Date.now() });
        }
        return true;
    }

    /** Nhận EVIDENCE gossip từ peer. Evidence tự kiểm chứng nên không cần xác thực người gửi. */
    onEvidence(message) {
        if (!message || message.type !== 'EVIDENCE') return { accepted: false, reason: 'Wrong message type' };
        return { accepted: this._addEvidence(message.evidence, { broadcast: false }) };
    }

    /** PRE-PREPARE nghi lệch appHash → evidence BAD_APPHASH khi khối cùng độ cao đã commit trên chuỗi. */
    _promoteAppHashSuspects() {
        if (this._appHashSuspects.size === 0) return;
        const tip = this.blockchain?.blocks?.at(-1)?.index ?? -1;
        for (const [key, s] of this._appHashSuspects) {
            if (s.block.index > tip) continue;
            this._appHashSuspects.delete(key);
            // _addEvidence tự loại trường hợp khối commit có cùng lastAppHash (Primary không sai — node
            // này mới là bên lệch state), nên node có state hỏng không thể vu oan Primary lành mạnh.
            this._addEvidence({
                type: 'BAD_APPHASH', offender: s.offender, view: s.view, sequence: s.sequence,
                blockHash: s.blockHash, signature: s.signature, block: s.block,
            });
        }
    }

    /** Evidence Primary đưa vào khối mới: trong pool, còn hợp lệ, chưa lên chuỗi. */
    _selectEvidenceForBlock() {
        this._promoteAppHashSuspects();
        const chainIds = this._scanChainEvidence().ids;
        const out = [];
        for (const [id, ev] of this._evidencePool) {
            if (chainIds.has(id)) { this._evidencePool.delete(id); continue; }
            if (!this._verifyEvidence(ev).ok) continue;
            out.push(ev);
        }
        return out;
    }

    /** Backup kiểm tra block.evidence trước khi PREPARE (CometBFT: verify evidence trước khi vote). */
    _verifyBlockEvidence(block) {
        const list = block.evidence ?? [];
        if (!Array.isArray(list)) return { ok: false, reason: 'evidence must be an array' };
        const chainIds = this._scanChainEvidence().ids;
        const seen = new Set();
        for (const ev of list) {
            const r = this._verifyEvidence(ev);
            if (!r.ok) return { ok: false, reason: `invalid ${ev?.type ?? 'evidence'}: ${r.reason}` };
            const id = this._evidenceId(ev);
            if (seen.has(id) || chainIds.has(id)) return { ok: false, reason: `duplicate evidence ${id.slice(0, 12)}` };
            seen.add(id);
        }
        return { ok: true };
    }

    /**
     * Kiểm tra node hiện tại có phải Primary không, cho view hiện tại.
     */
    isPrimary() {
        const primaryIdx = this._computePrimary(this.view);
        const myIdx = this._getNodeIndex(this.nodeId);
        return myIdx === primaryIdx;
    }

    /**
     * Index (0-based) của nodeId trong danh sách validator đã sắp — v3.0 (F-01).
     * Chuỗi và số được xử lý như nhau ("1" và 1 cùng một node). nodeId không phải validator → -1
     * (không bao giờ trùng primary). Thay cho cách cũ suy index từ chính chuỗi nodeId.
     * @param {string|number} nodeId
     * @returns {number}
     */
    _getNodeIndex(nodeId) {
        return this._validators.indexOf(String(nodeId));
    }

    /**
     * Sắp danh sách nodeId validator theo thứ tự xác định: số theo giá trị, còn lại theo chuỗi.
     * Cùng quy tắc với CooperationService.electWeightedPrimaryIndex.
     * @param {string[]} ids
     * @returns {string[]}
     */
    static sortValidatorIds(ids) {
        return [...ids].map(String).sort((a, b) => {
            const na = Number(a), nb = Number(b);
            if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
            return a.localeCompare(b);
        });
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
     * Gắn khóa riêng của node để PBFTService tự ký các thông điệp nó tự sinh
     * (VIEW-CHANGE từ timer/watchdog/REJECT, HEARTBEAT, PREPARE/COMMIT khi caller không truyền key).
     * @param {string} privKey - PEM private key
     */
    setSigningKey(privKey) {
        this._privKey = privKey || null;
    }

    /** Khóa dùng để ký: ưu tiên khóa caller truyền vào, sau đó tới khóa đã gắn. */
    _signingKey(explicitKey) {
        return explicitKey ?? this._privKey ?? null;
    }

    /**
     * senderId có thuộc tập validator không (POC_BFT.KNOWN_VALIDATORS).
     * Tập rỗng → không giới hạn (tương thích cấu hình cũ).
     */
    _isValidator(senderId) {
        // v3.0 (F-02): danh sách luôn khác rỗng (kiểm tra trong constructor)
        return this._validators.includes(String(senderId));
    }

    /**
     * Xác thực người gửi một thông điệp đồng thuận (2026-10-17, E1 fix).
     *   1. senderId phải là validator (chống node lạ/Sybil bỏ phiếu).
     *   2. Strict mode: bắt buộc có public key + chữ ký, và chữ ký phải hợp lệ.
     *      Non-strict (chỉ test): thiếu key/chữ ký thì bỏ qua, có thì vẫn verify.
     * @param {Object} payloadObj - Object được ký (sẽ JSON.stringify đúng thứ tự trường)
     * @returns {{ ok: boolean, reason?: string }}
     */
    _authenticate(payloadObj, senderId, signature, senderPubKey) {
        if (!this._isValidator(senderId)) {
            return { ok: false, reason: `sender ${senderId} is not a known validator` };
        }
        if (!senderPubKey || !signature) {
            if (this.requireSignatures) {
                return { ok: false, reason: `missing ${!senderPubKey ? 'sender public key' : 'signature'} (strict signature mode)` };
            }
            return { ok: true };
        }
        if (!this.verifyPayload(JSON.stringify(payloadObj), signature, senderPubKey)) {
            return { ok: false, reason: 'invalid signature' };
        }
        return { ok: true };
    }

    /** Ghi digest mà một sender đã bỏ phiếu cho (view, seq). */
    _recordVoteDigest(type, vsKey, senderId, blockHash) {
        const key = `${type}|${vsKey}`;
        if (!this._voteDigests.has(key)) this._voteDigests.set(key, new Map());
        this._voteDigests.get(key).set(senderId, blockHash);
    }

    /** Danh sách sender đã bỏ phiếu đúng digest cho (view, seq). */
    _matchingVoters(type, vsKey, digest) {
        const votes = this._voteDigests.get(`${type}|${vsKey}`);
        if (!votes) return [];
        return Array.from(votes.entries())
            .filter(([, d]) => d === digest)
            .map(([senderId]) => senderId);
    }

    /**
     * Backup tự tính lại weightSnapshot thay vì tin giá trị Primary gửi (2026-10-17 fix).
     * Primary tính tại độ cao (block.index − 1 − WEIGHT_SNAPSHOT_DELAY); backup có cùng chuỗi
     * thì phải ra đúng cùng bảng trọng số. Không có cooperationService → bỏ qua (PBFT trọng số đều).
     * @returns {{ ok: boolean, reason?: string }}
     */
    _verifyWeightSnapshot(block) {
        if (!this.cooperationService || !this.blockchain ||
            typeof this.cooperationService.computeWeightsAtHeight !== 'function') {
            return { ok: true };
        }
        const expectedHeight = Math.max(0, (block.index ?? 0) - 1 - POC_BFT.WEIGHT_SNAPSHOT_DELAY);
        if (block.weightSnapshotHeight !== expectedHeight) {
            return { ok: false, reason: `weightSnapshotHeight ${block.weightSnapshotHeight} !== expected ${expectedHeight}` };
        }
        const stable = (obj) => JSON.stringify(Object.keys(obj || {}).sort().map(k => [k, obj[k]]));
        const expected = this.cooperationService.computeWeightsAtHeight(expectedHeight);
        if (stable(expected) !== stable(block.weightSnapshot)) {
            return { ok: false, reason: 'weightSnapshot differs from local recomputation' };
        }
        return { ok: true };
    }

    /**
     * Đặt callbacks từ caller (BlockchainNode)
     * @param {Object} callbacks
     * @param {Function} [callbacks.onBlockCommitted]
     * @param {Function} [callbacks.onSendMessage]
     * @param {Function} [callbacks.onViewChanged]
     */
    setCallbacks({ onBlockCommitted, onSendMessage, onViewChanged, onNeedSync, onNeedNewView, onPersistState, hasPendingRequests }) {
        if (hasPendingRequests) this.hasPendingRequests = hasPendingRequests;
        if (onBlockCommitted) this.onBlockCommitted = onBlockCommitted;
        if (onSendMessage) this.onSendMessage = onSendMessage;
        if (onViewChanged) this.onViewChanged = onViewChanged;
        if (onNeedSync) this.onNeedSync = onNeedSync;
        if (onNeedNewView) this.onNeedNewView = onNeedNewView;
        if (onPersistState) this.onPersistState = onPersistState;
    }

    // ════════════════════════════════════════════════════════════════════
    // Trạng thái an toàn lưu bền (v3.1, O-22) — xem ghi chú _lastSigned ở constructor
    // ════════════════════════════════════════════════════════════════════

    /** Trạng thái cần giữ qua restart: view, sequence, khoá (+ prepared cert), phiếu cuối đã ký, NEW-VIEW của view hiện tại. */
    getPersistentState() {
        return {
            nodeId: String(this.nodeId),
            view: this.view,
            sequence: this.sequence,
            lock: this._lock,
            lastSigned: this._lastSigned,
            newView: this._newView?.view === this.view ? this._newView : null,
        };
    }

    /**
     * Nạp trạng thái đã lưu khi khởi động (gọi trước khi xử lý thông điệp nào). Dữ liệu do chính node ghi ra nên
     * không kiểm lại chữ ký (lúc khởi động chưa có public key của peer). Khoá ở độ cao đã commit tự bỏ (_activeLock).
     * @param {Object} state - kết quả getPersistentState() đã lưu
     */
    restorePersistentState(state) {
        if (!state || typeof state !== 'object') throw new Error('PBFTService: invalid persisted consensus state');
        if (String(state.nodeId) !== String(this.nodeId)) {
            throw new Error(`PBFTService: persisted consensus state belongs to node ${state.nodeId}, not ${this.nodeId}`);
        }
        const view = Number.isInteger(state.view) && state.view >= 0 ? state.view : 0;
        const lastSigned = state.lastSigned && typeof state.lastSigned === 'object' ? state.lastSigned : {};
        // sequence không lùi dưới phiếu đã ký ở view này → Primary khởi động lại không đề xuất trùng (view, sequence)
        let sequence = Number.isInteger(state.sequence) ? state.sequence : 0;
        for (const s of Object.values(lastSigned)) {
            if (s && s.view === view && Number.isInteger(s.sequence)) sequence = Math.max(sequence, s.sequence);
        }
        this.view = view;
        this.sequence = sequence;
        this._lock = state.lock && Number.isInteger(state.lock.height) ? state.lock : null;
        this._lastSigned = lastSigned;
        this._newView = state.newView && state.newView.view === view ? state.newView : null;
        logInfo(`💾 [PBFT] ${this.nodeId}: restored consensus state — view=${view}, sequence=${sequence}, lock=${this._lock ? `#${this._lock.height} (view ${this._lock.view})` : 'none'}, newView=${this._newView ? 'yes' : 'no'}`);
    }

    /** Ghi trạng thái an toàn xuống đĩa. false = ghi hỏng → caller KHÔNG được gửi phiếu. */
    _persist() {
        if (typeof this.onPersistState !== 'function') return true;
        try {
            this.onPersistState(this.getPersistentState());
            return true;
        } catch (err) {
            logError(`[PBFT] ${this.nodeId}: cannot persist consensus state — vote withheld:`, err?.message ?? err);
            return false;
        }
    }

    /**
     * Có được ký phiếu `type` ở (view, sequence) cho blockHash không. Từ chối khi đã ký digest khác ở cùng vị trí
     * (Castro & Liskov 1999 §4.2: replica không lỗi không gửi 2 phiếu mâu thuẫn cùng view và sequence) hoặc khi vị
     * trí lùi so với phiếu đã ký (sau restart không ký lại vị trí cũ đã quên chi tiết).
     */
    _canSign(type, view, sequence, blockHash) {
        const last = this._lastSigned[type];
        if (!last) return true;
        if (view < last.view || (view === last.view && sequence < last.sequence)) return false;
        if (view === last.view && sequence === last.sequence && blockHash !== last.blockHash) return false;
        return true;
    }

    _recordSigned(type, view, sequence, blockHash) {
        this._lastSigned = { ...this._lastSigned, [type]: { view, sequence, blockHash } };
    }

    // ════════════════════════════════════════════════════════════════════
    // A1/A2 (2026-10-17): nối đúng đỉnh chuỗi + khoá khối đang dở qua view-change
    // ════════════════════════════════════════════════════════════════════

    /**
     * A1: khối đề xuất phải nối đúng đỉnh chuỗi local (index = tip.index + 1, previousHash = tip.hash).
     * Trước đây không kiểm tra → node đã commit X ở độ cao h nhận Y (cũng độ cao h) và nối Y thành khối
     * h+1 — chuỗi hỏng âm thầm. Khối ở độ cao cao hơn → node đang tụt chuỗi → gọi onNeedSync.
     * @returns {{ ok: boolean, reason?: string }}
     */
    _checkExtendsTip(block) {
        const blocks = this.blockchain?.blocks;
        if (!Array.isArray(blocks) || blocks.length === 0) return { ok: true };
        const tip = blocks[blocks.length - 1];
        const expectedIndex = (tip.index ?? blocks.length - 1) + 1;
        if (block.index !== expectedIndex) {
            if (Number.isInteger(block.index) && block.index > expectedIndex && this.onNeedSync) this.onNeedSync();
            return { ok: false, reason: `block index ${block.index} !== expected ${expectedIndex}` };
        }
        if (block.previousHash !== tip.hash) {
            return { ok: false, reason: `previousHash does not match local tip (block ${tip.index})` };
        }
        return { ok: true };
    }

    /** Khoá hiện hành; tự bỏ khi chuỗi local đã có khối ở độ cao bị khoá. */
    _activeLock() {
        const lock = this._lock;
        if (!lock) return null;
        const tipIndex = this.blockchain?.blocks?.at(-1)?.index ?? -1;
        if (tipIndex >= lock.height) {
            this._lock = null;
            return null;
        }
        return lock;
    }

    _storePrepareSig(vsKey, senderId, blockHash, signature) {
        if (!signature) return;
        if (!this._prepareSigs.has(vsKey)) this._prepareSigs.set(vsKey, new Map());
        this._prepareSigs.get(vsKey).set(String(senderId), { blockHash, signature });
    }

    /**
     * Dựng prepared cert (Castro §4.4: PRE-PREPARE + 2f PREPARE khớp digest từ các backup khác nhau).
     * @returns {Object|null} { view, sequence, blockHash, prePrepare: {senderId, signature}, prepares: [{senderId, signature}] }
     */
    _buildPreparedCert(view, sequence, digest) {
        const vsKey = this._vsKey(view, sequence);
        const pp = this._prePrepareSigs.get(vsKey);
        if (!pp || pp.blockHash !== digest || !pp.signature || pp.senderId == null) return null;
        const primaryId = String(pp.senderId);
        const prepares = Array.from((this._prepareSigs.get(vsKey) || new Map()).entries())
            .filter(([id, s]) => id !== primaryId && s.blockHash === digest)
            .map(([senderId, s]) => ({ senderId, signature: s.signature }));
        if (prepares.length < this.quorum - 1) return null; // v3.1 (O-13): PRE-PREPARE + (quorum − 1) PREPARE
        return { view, sequence, blockHash: digest, prePrepare: { senderId: primaryId, signature: pp.signature }, prepares };
    }

    /**
     * Kiểm tra prepared cert (kèm `block`) — tự kiểm chứng bằng chữ ký, không tin node gửi.
     * @returns {{ ok: boolean, reason?: string }}
     */
    _verifyPreparedCert(p) {
        if (!p || typeof p !== 'object' || !p.block || typeof p.block !== 'object') return { ok: false, reason: 'malformed cert' };
        const { view, sequence, blockHash, prePrepare, prepares } = p;
        if (!Number.isInteger(view) || !Number.isInteger(sequence)) return { ok: false, reason: 'missing view/sequence' };
        if (computeBlockHash(p.block) !== blockHash) return { ok: false, reason: 'block does not match blockHash' };
        const sigOk = (type, senderId, signature) => {
            const pk = this._pubKeyOf(senderId);
            if (!pk || !signature) return false;
            try { return this.verifyPayload(JSON.stringify({ type, view, sequence, blockHash }), signature, pk); }
            catch (_) { return false; }
        };
        const primaryId = prePrepare?.senderId;
        if (primaryId == null || !this._isValidator(primaryId) || this._getNodeIndex(String(primaryId)) !== this._computePrimary(view)) {
            return { ok: false, reason: 'pre-prepare sender is not primary of that view' };
        }
        if (!sigOk('PRE-PREPARE', primaryId, prePrepare.signature)) return { ok: false, reason: 'invalid pre-prepare signature' };
        const seen = new Set();
        for (const pr of (Array.isArray(prepares) ? prepares : [])) {
            const id = String(pr?.senderId);
            if (seen.has(id) || id === String(primaryId) || !this._isValidator(id)) continue;
            if (sigOk('PREPARE', id, pr.signature)) seen.add(id);
        }
        if (seen.size < this.quorum - 1) return { ok: false, reason: `only ${seen.size} valid prepares, need ${this.quorum - 1}` }; // v3.1 (O-13)
        return { ok: true };
    }

    /**
     * v3.1 (O-18): kiểm tra checkpoint trong VIEW-CHANGE (*n* và *C* của Castro & Liskov 1999 §4.4).
     * Mỗi khối đã commit mang commitProofs (q COMMIT có chữ ký) nên khối cuối đã commit của node đóng vai
     * stable checkpoint kèm bằng chứng: hash khớp nội dung (ràng buộc độ cao) và ≥ q COMMIT hợp lệ trên
     * (view, sequence, hash) của khối. null = trạng thái ban đầu (độ cao 0), không cần bằng chứng.
     * @returns {{ ok: boolean, reason?: string }}
     */
    _verifyCheckpoint(cp) {
        if (cp == null) return { ok: true };
        if (typeof cp !== 'object' || !Number.isInteger(cp.index) || cp.index < 1) return { ok: false, reason: 'malformed checkpoint' };
        if (!Number.isInteger(cp.view) || !Number.isInteger(cp.sequence)) return { ok: false, reason: 'checkpoint missing view/sequence' };
        if (computeBlockHash(cp) !== cp.hash) return { ok: false, reason: 'checkpoint block does not match its hash' };
        const payload = JSON.stringify({ type: 'COMMIT', view: cp.view, sequence: cp.sequence, blockHash: cp.hash });
        const signers = new Set();
        for (const p of (Array.isArray(cp.commitProofs) ? cp.commitProofs : [])) {
            const id = String(p?.nodeId);
            if (signers.has(id) || !this._isValidator(id)) continue;
            const pk = this._pubKeyOf(id);
            if (!pk || !p.signature) {
                if (!this.requireSignatures) signers.add(id); // cùng quy ước với _authenticate (chỉ unit test)
                continue;
            }
            if (this.verifyPayload(payload, p.signature, pk)) signers.add(id);
        }
        if (signers.size < this.quorum) return { ok: false, reason: `checkpoint has ${signers.size} valid commit proofs, need ${this.quorum}` };
        return { ok: true };
    }

    /**
     * v3.1 (O-18): kiểm tra đầy đủ một VIEW-CHANGE — chữ ký người gửi, checkpoint (*n*, *C*) và prepared
     * cert (*P*). Dùng cả khi nhận VIEW-CHANGE trực tiếp và khi kiểm tra tập V trong NEW-VIEW
     * (Castro & Liskov 1999 §4.4: "the view-change messages it contains are valid for view v+1").
     * @param {Object} vc
     * @param {number} newView
     * @param {string} [senderPubKey] - mặc định tra bảng khóa validator (VIEW-CHANGE nằm trong NEW-VIEW là thông điệp chuyển tiếp)
     * @returns {{ ok: boolean, reason?: string }}
     */
    _verifyViewChange(vc, newView, senderPubKey = null) {
        if (!vc || vc.type !== 'VIEW-CHANGE' || vc.newView !== newView) return { ok: false, reason: 'not a VIEW-CHANGE for this view' };
        const auth = this._authenticate(this._viewChangePayload(vc), vc.senderId, vc.signature, senderPubKey ?? this._pubKeyOf(vc.senderId));
        if (!auth.ok) return auth;
        const cp = this._verifyCheckpoint(vc.checkpoint ?? null);
        if (!cp.ok) return cp;
        if (vc.prepared) {
            const pc = this._verifyPreparedCert(vc.prepared);
            if (!pc.ok) return { ok: false, reason: `invalid prepared cert: ${pc.reason}` };
        }
        return { ok: true };
    }

    /**
     * v3.1 (O-18): tính O từ tập V (Castro & Liskov 1999 §4.4, bước 1–2). Primary và backup gọi cùng hàm này
     * trên cùng V nên backup tự kiểm chứng được O của Primary.
     *   min-s = độ cao checkpoint cao nhất trong V.
     *   Chuỗi khối chỉ cho 1 khối đang dở (khối n phải nối khối n−1), nên chỉ xét n = min-s + 1:
     *     có prepared cert ở độ cao đó (nối đúng khối checkpoint) → O = khối của cert có view cao nhất;
     *     không có → O rỗng, Primary được đề xuất khối mới (tương ứng null request của bài báo).
     *   Cert ở độ cao ≤ min-s bị bỏ (đã nằm dưới checkpoint).
     * @param {Object[]} vcs - các VIEW-CHANGE đã kiểm tra
     * @returns {{ minS: number, checkpointHash: string|null, o: Object|null }}
     */
    _computeNewViewO(vcs) {
        let cp = null;
        for (const vc of vcs) {
            const c = vc.checkpoint;
            if (c && (!cp || c.index > cp.index || (c.index === cp.index && c.hash < cp.hash))) cp = c;
        }
        const minS = cp ? cp.index : 0;
        const checkpointHash = cp ? cp.hash : null;
        let best = null;
        for (const vc of vcs) {
            const p = vc.prepared;
            if (!p || p.block?.index !== minS + 1) continue;
            if (checkpointHash !== null && p.block.previousHash !== checkpointHash) continue;
            if (!best || p.view > best.view || (p.view === best.view && p.blockHash < best.blockHash)) best = p;
        }
        const o = best ? { height: minS + 1, view: best.view, blockHash: best.blockHash, block: best.block, cert: best } : null;
        return { minS, checkpointHash, o };
    }

    /**
     * Khối PREPARED cần đề xuất lại ở độ cao `height` = phần tử của O trong NEW-VIEW của view hiện tại
     * (v3.1, O-18; Castro & Liskov 1999 §4.4). Trước đây chọn từ khoá của chính node + cert nhận lẻ từ
     * VIEW-CHANGE; giờ O là nguồn duy nhất để backup kiểm chứng được.
     * @returns {{ view: number, block: Object, cert: Object|null }|null}
     */
    _pickReproposal(height) {
        const nv = this._newView;
        if (!nv || nv.view !== this.view || !nv.o || nv.o.height !== height) return null;
        return { view: nv.o.view, block: nv.o.block, cert: nv.o.cert };
    }

    /** Primary có khối PREPARED cần đề xuất lại cho độ cao kế tiếp không (pbftNode propose kể cả khi mempool rỗng). */
    hasPendingReproposal() {
        const tipIndex = this.blockchain?.blocks?.at(-1)?.index ?? -1;
        return this._pickReproposal(tipIndex + 1) !== null;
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
        // v3.1 (O-18): Primary còn thấp hơn checkpoint min-s của NEW-VIEW thì đồng bộ trước rồi mới đề xuất
        //   (Castro & Liskov 1999 §4.4: replica thiếu stable checkpoint lấy từ replica khác).
        const nv = this._newView;
        const tipIndex = this.blockchain?.blocks?.at(-1)?.index;
        if (nv && nv.view === this.view && Number.isInteger(tipIndex) && tipIndex < nv.minS) {
            if (this.onNeedSync) this.onNeedSync();
            throw new Error(`PBFT: local tip ${tipIndex} is below NEW-VIEW checkpoint ${nv.minS} — syncing before proposing`);
        }
        this.sequence += 1;
        const vsKey = this._vsKey(this.view, this.sequence);

        // Gán PBFT metadata vào block
        block.view = this.view;
        block.sequence = this.sequence;
        block.proposer = this.nodeId;
        block.commitProofs = [];

        // 2026-10-17 (A2): có khối PREPARED ở độ cao này (khoá của mình hoặc từ VIEW-CHANGE) → đề xuất LẠI
        //   đúng khối đó (cùng nội dung → cùng blockHash), kèm prepared cert làm justification. Không tính lại
        //   weightSnapshot/contractResults/lastAppHash/evidence. Based on Castro & Liskov 1999 §4.4.
        const reproposal = this._pickReproposal(block.index);
        if (reproposal) {
            for (const k of Object.keys(block)) delete block[k];
            Object.assign(block, JSON.parse(JSON.stringify(reproposal.block)));
            block.view = this.view;
            block.sequence = this.sequence;
            block.proposer = this.nodeId;
            block.commitProofs = [];
            logInfo(`🔁 [PBFT] Re-proposing PREPARED block #${block.index} (prepared in view ${reproposal.view}) in view ${this.view}`);
        } else {
            // v2.3: Primary embed weight snapshot vào block TRƯỚC KHI tính hash
            // (2026-10-17: tính theo block.index để backup tái tính được đúng cùng độ cao — xem _verifyWeightSnapshot)
            // v3.1 (D2, 2026-10-25): PoC-BFT tách khỏi luồng đồng thuận — không node nào truyền cooperationService vào
            //   PBFTService nữa, nên nhánh này KHÔNG chạy và khối không có weightSnapshot / weightSnapshotHeight (hai
            //   trường đã bỏ khỏi computeBlockHash). Giữ mã để triển khai lại; khi đó phải đưa hai trường trở lại hash.
            //   Bỏ nhánh `else` cũ (gán null cho hai trường) để khối không mang trường thừa.
            if (this.cooperationService && this.blockchain) {
                const snapshotHeight = Math.max(
                    0,
                    (block.index ?? this.blockchain.blocks?.length ?? 1) - 1 - POC_BFT.WEIGHT_SNAPSHOT_DELAY
                );
                block.weightSnapshot       = this.cooperationService.computeWeightsAtHeight(snapshotHeight);
                block.weightSnapshotHeight = snapshotHeight;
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

            // 2026-10-17 (B1): lastAppHash nằm TRONG khối (tham gia hash) → được ký và được quorum xác nhận.
            // 2026-10-17 (B2): evidence trong pool được đưa vào khối (CometBFT: evidence ưu tiên hơn TX).
            block.lastAppHash = lastAppHash ?? null;
            block.evidence = this._selectEvidenceForBlock();
        }

        // Block hash tính SAU KHI set contractResults (contractResults tham gia vào hash)
        const blockHash = this._hashBlock(block);
        // 2026-10-17 fix: block.hash = digest PBFT (trước đây giữ hash PoW từ getNextBlock nên
        // validatePeerBlocksPBFT luôn lệch khi tính lại). block.hash không nằm trong computeBlockHash.
        block.hash = blockHash;

        const message = {
            type: 'PRE-PREPARE',
            view: this.view,
            sequence: this.sequence,
            blockHash,
            block,
            // v2.4 TD-3: appHash của block liền trước để backup nodes verify execution state
            // null = block đầu tiên sau genesis (skip verify phía backup)
            // 2026-10-17 (B1): chỉ để log/tương thích — backup đọc block.lastAppHash (nằm trong hash đã ký)
            lastAppHash: block.lastAppHash,
            senderId: this.nodeId,
            // 2026-10-17 (A2): prepared cert (view cũ) khi đề xuất lại — cho node đang khoá khối khác mở khoá
            justification: reproposal?.cert ? { ...reproposal.cert, block: reproposal.block } : null,
            timestamp: Date.now()
        };

        // v3.1 (O-22): không ký 2 PRE-PREPARE khác nhau cho cùng (view, sequence); ghi xuống đĩa TRƯỚC khi gửi
        if (!this._canSign('PRE-PREPARE', this.view, this.sequence, blockHash)) {
            throw new Error(`PBFT: already signed a different PRE-PREPARE at view=${this.view} seq=${this.sequence}`);
        }
        this._recordSigned('PRE-PREPARE', this.view, this.sequence, blockHash);
        if (!this._persist()) throw new Error('PBFT: cannot persist consensus state — not proposing');

        // Ký toàn bộ payload (trừ chính signature)
        const payload = JSON.stringify({ type: message.type, view: message.view, sequence: message.sequence, blockHash });
        const signingKey = this._signingKey(privateKey);
        message.signature = signingKey ? this.signPayload(payload, signingKey) : null;
        // 2026-10-17 (A2): giữ chữ ký PRE-PREPARE của chính mình để dựng prepared cert
        this._prePrepareSigs.set(vsKey, { blockHash, signature: message.signature, senderId: this.nodeId });

        // Lưu pending block
        this.pendingBlock = block;
        this.isActive = true;
        this._prePrepareDigests.set(vsKey, blockHash);
        this._acceptedDigests.set(vsKey, blockHash);
        this.prepareVotes.set(vsKey, new Set([this.nodeId])); // Primary implicitly votes PREPARE
        this._recordVoteDigest('PREPARE', vsKey, this.nodeId, blockHash);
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
    /**
     * v3.x ADDITION 2026-08-29 (RQ-appHash-recovery fix): Trigger NGAY 1 phiếu
     * VIEW-CHANGE khi backup có BẰNG CHỨNG TRỰC TIẾP Primary đang gửi block sai
     * (khác hẳn watchdog: watchdog chỉ SUY ĐOÁN Primary chết từ việc im lặng
     * HEARTBEAT). Lý do cần fix: Primary có thể chỉ hỏng execution state (không
     * chết tiến trình) nên vẫn gửi HEARTBEAT đều đặn → watchdog không bao giờ
     * fire dù round đã bị 2f+1 backup reject và không thể tiến triển. Quan sát
     * thực tế trước fix: 3/4 backup REJECT đúng tại seq=N nhưng cluster treo
     * vĩnh viễn, không có VIEW-CHANGE COMMITTED nào.
     *
     * An toàn BFT: hàm này CHỈ cast 1 phiếu (qua startViewChange, tự cộng phiếu
     * của chính node). Cần đủ 2f+1 phiếu mới thật sự đổi view (xem onViewChange).
     * Nếu chính node gọi hàm này lại là node Byzantine (tự nó hỏng appHash và
     * đang "vu oan" cho Primary lành mạnh), 1 phiếu đơn lẻ không đủ quorum nên
     * không gây hại — đúng tính chất chịu lỗi f=1 của n=4.
     *
     * Idempotent với watchdog: dùng chung _viewChangeInFlight/_pendingViewChangeTarget
     * để 2 cơ chế không đá đúp / đề xuất lệch target.
     */
    _triggerViewChangeFromRejection(reasonLabel) {
        if (this._viewChangeInFlight) {
            // Đã có 1 view-change khác đang pending (watchdog hoặc round khác
            // cũng vừa reject) — không gửi trùng phiếu cho cùng 1 target.
            return;
        }
        const now = Date.now();
        this._viewChangeInFlight = true;
        this._viewChangeInFlightReason = reasonLabel;
        this._lastViewChangeAttemptAt = now;
        this._pendingViewChangeTarget = this.view + 1;
        logError(`⚠️  [PBFT] REJECT-TRIGGERED VIEW-CHANGE epochMs=${now} at ${this.nodeId}: reason=${reasonLabel}, proposing view ${this.view} → ${this._pendingViewChangeTarget}`);
        this.startViewChange(undefined, this._pendingViewChangeTarget, reasonLabel);
    }

    /**
     * v3.1 (T-60): bắt đầu một lần đổi view do timer (watchdog lần đầu, timer tiến triển, timer trong round) — đặt cờ
     * in-flight dùng chung để các cơ chế không gửi lệch view đích.
     * @param {string} reason
     * @param {number} target
     */
    _suspectPrimary(reason, target) {
        const now = Date.now();
        this._viewChangeInFlight = true;
        this._viewChangeInFlightReason = reason;
        this._lastViewChangeAttemptAt = now;
        this._pendingViewChangeTarget = target;
        this.startViewChange(undefined, target, reason);
    }

    /**
     * Based on [Castro & Liskov 1999, §4.4] (docs/refer-docs/bfs.pdf): backup bắt đầu đổi view sang v+1 thì "stops accepting
     * messages (other than checkpoint, view-change, and new-view messages)". true khi node đang nghi ngờ Primary
     * (_viewChangeInFlight) và đã gửi VIEW-CHANGE cho view > view hiện tại → bỏ PRE-PREPARE / PREPARE / COMMIT của view hiện tại.
     * 2026-11-04: trước đây vẫn nhận. Cụm Docker (6a): node gửi VIEW-CHANGE (bị mất trên đường), rồi một PREPARE đến muộn của
     * view cũ đưa node tới PREPARED → _viewChangeInFlight = false → không gửi lại VIEW-CHANGE (§6.1) → Primary của view mới
     * không gom đủ phiếu → cụm kẹt. Nghi ngờ bị huỷ (HEARTBEAT khi báo động giả WATCHDOG_SILENCE) hoặc vào view mới
     * (_enterView) → cờ tắt, nhận lại bình thường.
     * @returns {boolean}
     */
    _leftCurrentView() {
        return this._viewChangeInFlight && this._highestViewChangeSent > this.view;
    }

    async onPrePrepare(message, senderPubKey, myPrivKey) {
        // v3.x ADDITION: t_receipt — mốc "block receipt", đo NGAY khi hàm nhận message,
        // trước mọi guard (view/duplicate/signature/appHash). Dùng để tính
        // detection latency = t_reject - t_receipt cho từng backup, từng run.
        const tReceipt = Date.now();
        // 2026-10-17 (B1): bỏ message.lastAppHash — dùng block.lastAppHash (nằm trong hash đã ký)
        const { type, view, sequence, blockHash, block, senderId, signature } = message;

        // Kiểm tra type
        if (type !== 'PRE-PREPARE') return { accepted: false, reason: 'Wrong message type' };

        // 2026-10-17: thông điệp của view tương lai được giữ lại, replay sau khi view change commit
        if (view > this.view) {
            this._bufferMessage(view, sequence, type, message, senderPubKey, myPrivKey);
            this._noteHigherView(view, senderId, { type, view, sequence, blockHash }, signature, senderPubKey); // v3.1 (O-08)
            return { accepted: false, reason: `Buffered future-view PRE-PREPARE (view ${view} > ${this.view})` };
        }
        // Kiểm tra view number
        if (view !== this.view) {
            return { accepted: false, reason: `View mismatch: expected ${this.view}, got ${view}` };
        }
        // Based on [Castro & Liskov 1999, §4.4]: đã gửi VIEW-CHANGE thì không nhận thông điệp của view cũ (2026-11-04)
        if (this._leftCurrentView()) {
            return { accepted: false, reason: `VIEW-CHANGE to view ${this._highestViewChangeSent} already sent — PRE-PREPARE of view ${view} ignored` };
        }

        // 2026-10-17 fix: chỉ Primary của view hiện tại mới được gửi PRE-PREPARE
        const expectedPrimaryIdx = this._computePrimary(view);
        if (this._getNodeIndex(senderId) !== expectedPrimaryIdx) {
            return { accepted: false, reason: `PRE-PREPARE from non-primary ${senderId} (expected primary idx=${expectedPrimaryIdx})` };
        }

        // Xác thực TRƯỚC khi ghi messageLog — tránh thông điệp giả mạo chiếm chỗ khóa loại trùng
        const auth = this._authenticate({ type: 'PRE-PREPARE', view, sequence, blockHash }, senderId, signature, senderPubKey);
        if (!auth.ok) {
            return { accepted: false, reason: `PRE-PREPARE rejected: ${auth.reason}` };
        }

        // v3.1 (O-18): "Non-faulty replicas will not accept a pre-prepare for view v' > v without having received
        //   a new-view message for v'" (Castro & Liskov 1999 §4.5.1). View 0 là view khởi đầu, không cần NEW-VIEW.
        if (view > 0 && this._newView?.view !== view) {
            return { accepted: false, reason: `NO_NEW_VIEW: no valid NEW-VIEW for view ${view}` };
        }

        // 2026-10-17: phát hiện equivocation — Primary (đã xác thực) gửi 2 digest khác nhau cho cùng (view, seq)
        const vsKeyPP = this._vsKey(view, sequence);
        const seenDigest = this._prePrepareDigests.get(vsKeyPP);
        if (seenDigest !== undefined && seenDigest !== blockHash) {
            logError(`[PBFT] PRIMARY EQUIVOCATION at ${this.nodeId}: primary=${senderId} view=${view} seq=${sequence} digests=${seenDigest.slice(0, 16)}…/${String(blockHash).slice(0, 16)}…`);
            // 2026-10-17 (B2): 2 PRE-PREPARE có chữ ký của Primary = evidence khách quan
            const first = this._prePrepareSigs.get(vsKeyPP);
            if (first) {
                this._addEvidence({
                    type: 'PRIMARY_EQUIVOCATION', offender: String(senderId), view, sequence,
                    a: { blockHash: first.blockHash, signature: first.signature }, b: { blockHash, signature },
                });
            }
            this._triggerViewChangeFromRejection('PRIMARY_EQUIVOCATION');
            return { accepted: false, reason: 'PRIMARY_EQUIVOCATION' };
        }

        // Kiểm tra duplicate
        const logKey = this._logKey('PRE-PREPARE', view, sequence, senderId);
        if (this.messageLog.has(logKey)) {
            return { accepted: false, reason: 'Duplicate PRE-PREPARE, ignoring' };
        }
        this.messageLog.set(logKey, true);
        this._prePrepareDigests.set(vsKeyPP, blockHash);
        this._prePrepareSigs.set(vsKeyPP, { blockHash, signature, senderId: String(senderId) });

        // 2026-10-17 (B1): kiểm tra nội dung khối khớp blockHash đã ký TRƯỚC mọi kiểm tra đọc nội dung
        //   khối (lastAppHash, evidence). Trước đây bước này nằm sau kiểm tra appHash — nếu giữ thứ tự
        //   cũ, block.lastAppHash bị sửa trên đường truyền vẫn kích hoạt APPHASH_DIVERGENCE.
        if (!block || typeof block !== 'object') {
            return { accepted: false, reason: 'PRE-PREPARE without block' };
        }
        const computedHash = this._hashBlock(block);
        if (computedHash !== blockHash) {
            return { accepted: false, reason: 'Block hash mismatch in PRE-PREPARE' };
        }

        // 2026-10-17 (A1): khối phải nối đúng đỉnh chuỗi local
        const tipCheck = this._checkExtendsTip(block);
        if (!tipCheck.ok) {
            logError(`[PBFT] PRE-PREPARE does not extend local tip at ${this.nodeId}: ${tipCheck.reason}`);
            return { accepted: false, reason: `NOT_EXTENDING_TIP: ${tipCheck.reason}` };
        }

        // v3.1 (O-18): ở độ cao của O, Primary chỉ được đề xuất đúng khối trong O (Castro & Liskov 1999 §4.4:
        //   backup đã tự tính lại O khi nhận NEW-VIEW). Khác O → Primary vi phạm, bỏ phiếu đổi view.
        const nvO = this._newView?.view === view ? this._newView.o : null;
        if (nvO && block.index === nvO.height && blockHash !== nvO.blockHash) {
            logError(`[PBFT] ${this.nodeId}: PRE-PREPARE at height ${block.index} differs from NEW-VIEW O (${nvO.blockHash.slice(0, 16)}…) — rejecting`);
            this._triggerViewChangeFromRejection('NEW_VIEW_O_VIOLATION');
            return { accepted: false, reason: 'NEW_VIEW_O_VIOLATION' };
        }

        // 2026-10-17 (A2): đang khoá khối khác ở cùng độ cao → chỉ chấp nhận khi PRE-PREPARE kèm prepared
        //   cert hợp lệ cho đúng khối này ở view CAO HƠN view của khoá (quy tắc unlock của Tendermint).
        const lock = this._activeLock();
        if (lock && block.index === lock.height && blockHash !== lock.blockHash) {
            const j = message.justification;
            const unlocks = j && j.blockHash === blockHash && Number.isInteger(j.view) && j.view > lock.view
                && this._verifyPreparedCert(j).ok;
            if (!unlocks) {
                logError(`[PBFT] ${this.nodeId} LOCKED on ${lock.blockHash.slice(0, 16)}… (view ${lock.view}) at height ${lock.height} — rejecting different block`);
                this._triggerViewChangeFromRejection('LOCKED_CONFLICT');
                return { accepted: false, reason: 'LOCKED_ON_OTHER_BLOCK' };
            }
            logInfo(`[PBFT] ${this.nodeId} unlocking height ${lock.height}: newer prepared cert (view ${j.view})`);
            this._lock = null;
        }

        // 2026-10-17 (B2): evidence trong khối phải hợp lệ và chưa lên chuỗi
        const evCheck = this._verifyBlockEvidence(block);
        if (!evCheck.ok) {
            logError(`[PBFT] Invalid evidence in PRE-PREPARE at ${this.nodeId}: ${evCheck.reason}`);
            return { accepted: false, reason: `INVALID_EVIDENCE: ${evCheck.reason}` };
        }

        // v2.4 TD-3: Verify execution state continuity — appHash cross-node check.
        // Backup node lấy appHash của block liền trước từ local chain,
        // so sánh với lastAppHash Primary công bố trong PRE-PREPARE.
        // Nếu diverge → Primary đang chạy trên execution state khác → reject.
        // 2026-10-17 (B1): so với block.lastAppHash (đã ký). Bỏ điều kiện cũ "lastAppHash !== null" —
        //   Primary gửi null để né kiểm tra được; giờ local có appHash thì khối phải mang đúng giá trị đó.
        //   Local chưa có appHash (ngay sau genesis) → bỏ qua kiểm tra như cũ.
        if (this.exec) {
            const prevBlock = this.blockchain?.blocks?.at(-1) ?? null;
            const localAppHash = prevBlock?.appHash ?? null;
            const proposedAppHash = block.lastAppHash ?? null;
            if (localAppHash !== null && localAppHash !== proposedAppHash) {
                const tReject = Date.now();
                logError(`[PBFT] AppHash divergence at ${this.nodeId}: epochMs=${tReject} receiptEpochMs=${tReceipt} detectionLatencyMs=${tReject - tReceipt} local=${localAppHash.slice(0, 16)}… primary=${String(proposedAppHash).slice(0, 16)}… seq=${sequence}`);
                // 2026-10-17 (B2): giữ PRE-PREPARE đã ký làm ứng viên evidence BAD_APPHASH — chỉ thành
                //   evidence khi khối cùng độ cao được commit với lastAppHash khác (xem _promoteAppHashSuspects)
                if (Number.isInteger(block.index)) {
                    this._appHashSuspects.set(`${block.index}:${view}:${sequence}`, {
                        offender: String(senderId), view, sequence, blockHash, signature,
                        block: JSON.parse(JSON.stringify(block)),
                    });
                }
                this._triggerViewChangeFromRejection('APPHASH_DIVERGENCE');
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

        // (2026-10-17: kiểm tra blockHash ↔ nội dung khối đã chuyển lên trước kiểm tra appHash — xem B1 ở trên)

        // 2026-10-17 fix: backup tự tính lại weightSnapshot thay vì tin Primary
        const wsCheck = this._verifyWeightSnapshot(block);
        if (!wsCheck.ok) {
            logError(`[PBFT] Weight snapshot mismatch at backup ${this.nodeId}: ${wsCheck.reason}`);
            return { accepted: false, reason: `WEIGHT_SNAPSHOT_MISMATCH: ${wsCheck.reason}` };
        }

        // v3.1 (O-22): không ký PREPARE mâu thuẫn với phiếu đã ký (kể cả trước khi restart); ghi xuống đĩa TRƯỚC khi gửi
        if (!this._canSign('PREPARE', view, sequence, blockHash)) {
            logError(`[PBFT] ${this.nodeId}: already signed a different PREPARE at view=${view} seq=${sequence} — rejecting`);
            return { accepted: false, reason: 'CONFLICTS_WITH_SIGNED_VOTE' };
        }
        this._recordSigned('PREPARE', view, sequence, blockHash);
        if (!this._persist()) return { accepted: false, reason: 'PERSIST_FAILED' };

        // Chấp nhận: lưu pending block và khởi tạo vote sets.
        // block.hash luôn được gán bằng digest đã kiểm chứng (không tin trường hash Primary gửi).
        block.hash = blockHash;
        // v3.1 (O-23): view/sequence của khối lấy theo PRE-PREPARE đã ký (không nằm trong blockHash nên Primary
        //   ghi sai được). commitProofs ký trên (view, sequence, blockHash) — lệch thì checkpoint và sync không verify được.
        block.view = view;
        block.sequence = sequence;
        this.pendingBlock = block;
        this.sequence = sequence;
        this.isActive = true;

        const vsKey = this._vsKey(view, sequence);
        this._acceptedDigests.set(vsKey, blockHash);
        if (!this.prepareVotes.has(vsKey)) this.prepareVotes.set(vsKey, new Set());
        if (!this.commitVotes.has(vsKey)) this.commitVotes.set(vsKey, new Set());

        // Primary's PRE-PREPARE implicitly counts as its PREPARE vote
        this.prepareVotes.get(vsKey).add(senderId);
        this._recordVoteDigest('PREPARE', vsKey, senderId, blockHash);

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
        const signingKey = this._signingKey(myPrivKey);
        prepareMsg.signature = signingKey ? this.signPayload(preparePayload, signingKey) : null;

        logInfo(`📥 [PBFT] PRE-PREPARE accepted from ${senderId}. Broadcasting PREPARE. view=${view}, seq=${sequence}`);
        // Reset liveness: thấy PRE-PREPARE từ Primary → Primary còn sống
        this._lastPrimaryLiveness = Date.now();

        // Node counts its own PREPARE vote
        this.prepareVotes.get(vsKey).add(this.nodeId);
        this._recordVoteDigest('PREPARE', vsKey, this.nodeId, blockHash);
        this._storePrepareSig(vsKey, this.nodeId, blockHash, prepareMsg.signature); // 2026-10-17 (A2)

        if (this.onSendMessage) this.onSendMessage(prepareMsg);
        this._startViewChangeTimer();

        // PREPARE/COMMIT có thể đã tới TRƯỚC PRE-PREPARE — giờ mới có digest để đánh giá quorum
        this._evaluatePrepare(view, sequence, myPrivKey);
        this._evaluateCommit(view, sequence);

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
        if (view > this.view) {
            this._bufferMessage(view, sequence, type, message, senderPubKey, myPrivKey);
            this._noteHigherView(view, senderId, { type: 'PREPARE', view, sequence, blockHash }, signature, senderPubKey); // v3.1 (O-08)
            return { accepted: false, reason: `Buffered future-view PREPARE (view ${view} > ${this.view})` };
        }
        if (view !== this.view) return { accepted: false, reason: `View mismatch: ${view} !== ${this.view}` };
        // Based on [Castro & Liskov 1999, §4.4]: đã gửi VIEW-CHANGE thì không nhận thông điệp của view cũ (2026-11-04)
        if (this._leftCurrentView()) {
            return { accepted: false, reason: `VIEW-CHANGE to view ${this._highestViewChangeSent} already sent — PREPARE of view ${view} ignored` };
        }

        // Xác thực TRƯỚC khi ghi messageLog (2026-10-17)
        const auth = this._authenticate({ type: 'PREPARE', view, sequence, blockHash }, senderId, signature, senderPubKey);
        if (!auth.ok) return { accepted: false, reason: `PREPARE rejected: ${auth.reason}` };

        // Duplicate check
        const logKey = this._logKey('PREPARE', view, sequence, senderId);
        if (this.messageLog.has(logKey)) return { accepted: false, reason: 'Duplicate PREPARE' };
        this.messageLog.set(logKey, true);

        const vsKey = this._vsKey(view, sequence);
        if (!this.prepareVotes.has(vsKey)) this.prepareVotes.set(vsKey, new Set());
        this.prepareVotes.get(vsKey).add(senderId);
        this._recordVoteDigest('PREPARE', vsKey, senderId, blockHash);
        this._storePrepareSig(vsKey, senderId, blockHash, signature); // 2026-10-17 (A2): cho prepared cert

        const commitMsg = this._evaluatePrepare(view, sequence, myPrivKey);
        if (commitMsg) return { accepted: true, prepared: true, commit: commitMsg };
        return { accepted: true, prepared: false };
    }

    /**
     * Đánh giá quorum PREPARE cho (view, seq). Chỉ đếm phiếu có blockHash khớp digest của khối
     * đã chấp nhận (2026-10-17 fix — trước đây phiếu được đếm bất kể digest).
     * Khi đạt quorum có trọng số → PREPARED, broadcast COMMIT.
     * @returns {Object|null} COMMIT message nếu vừa đạt PREPARED
     */
    _evaluatePrepare(view, sequence, myPrivKey) {
        const vsKey = this._vsKey(view, sequence);
        const digest = this._acceptedDigests.get(vsKey);
        if (!digest || !this.pendingBlock) return null;

        if (!this.preparedStates) this.preparedStates = new Set();
        const preparedKey = `${view}-${sequence}`;
        if (this.preparedStates.has(preparedKey)) return null;

        const voters = this._matchingVoters('PREPARE', vsKey, digest);
        const q = this._quorumCheck(voters);
        logInfo(`📊 [PBFT] PREPARE quorum check: ${q.label} (voters=${voters.length}, view=${view}, seq=${sequence})`);
        if (!q.reached) return null;
        // v3.1 (O-22): không ký COMMIT mâu thuẫn với phiếu đã ký
        if (!this._canSign('COMMIT', view, sequence, digest)) {
            logError(`[PBFT] ${this.nodeId}: already signed a different COMMIT at view=${view} seq=${sequence} — withholding`);
            return null;
        }

        this.preparedStates.add(preparedKey);
        logInfo(`✅ [PBFT] PREPARED state reached! view=${view}, seq=${sequence}`);
        // 2026-10-17 (A2): KHOÁ khối này cho tới khi độ cao của nó được commit trên chuỗi local.
        //   cert = null khi thiếu chữ ký (chế độ test không ký) — khoá vẫn bảo vệ phiếu của chính node.
        if (Number.isInteger(this.pendingBlock.index)) {
            this._lock = {
                height: this.pendingBlock.index, view, sequence, blockHash: digest,
                block: JSON.parse(JSON.stringify(this.pendingBlock)),
                cert: this._buildPreparedCert(view, sequence, digest),
            };
        }
        // v3.1 (O-22): khoá + phiếu COMMIT phải nằm trên đĩa TRƯỚC khi COMMIT rời node
        this._recordSigned('COMMIT', view, sequence, digest);
        if (!this._persist()) return null;
        this._stopViewChangeTimer();
        // Reset liveness: PREPARED nghĩa là Primary đang làm việc
        this._lastPrimaryLiveness = Date.now();
        this._viewChangeInFlight = false;
        // 2026-08-29 fix: primary hoá ra vẫn sống (false alarm) — clear luôn
        //    target đã escalate dở, nếu không lần suspect KẾ TIẾP (dù ở cùng
        //    view hiện tại) sẽ vô tình tái dùng số target cũ đã bị đẩy cao từ
        //    trước, khiến node này một mình nhảy vọt lên 1 target mà các node
        //    khác (mới suspect lần đầu) không đồng bộ theo kịp.
        this._pendingViewChangeTarget = null;

        // Broadcast COMMIT
        const commitMsg = {
            type: 'COMMIT',
            view,
            sequence,
            blockHash: digest,
            senderId: this.nodeId,
            timestamp: Date.now()
        };
        const commitPayload = JSON.stringify({ type: 'COMMIT', view, sequence, blockHash: digest });
        const signingKey = this._signingKey(myPrivKey);
        commitMsg.signature = signingKey ? this.signPayload(commitPayload, signingKey) : null;

        // Node counts its own COMMIT vote
        if (!this.commitVotes.has(vsKey)) this.commitVotes.set(vsKey, new Set());
        this.commitVotes.get(vsKey).add(this.nodeId);
        this._recordVoteDigest('COMMIT', vsKey, this.nodeId, digest);
        this.commitSignatures.set(`${vsKey}:${this.nodeId}`, commitMsg.signature);

        if (this.onSendMessage) this.onSendMessage(commitMsg);

        // COMMIT của node khác có thể đã tới trước
        this._evaluateCommit(view, sequence);
        return commitMsg;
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
        if (view > this.view) {
            this._bufferMessage(view, sequence, type, message, senderPubKey);
            this._noteHigherView(view, senderId, { type: 'COMMIT', view, sequence, blockHash }, signature, senderPubKey); // v3.1 (O-08)
            return { accepted: false, reason: `Buffered future-view COMMIT (view ${view} > ${this.view})` };
        }
        if (view !== this.view) return { accepted: false, reason: `View mismatch: ${view} !== ${this.view}` };
        // Based on [Castro & Liskov 1999, §4.4]: đã gửi VIEW-CHANGE thì không nhận thông điệp của view cũ (2026-11-04)
        if (this._leftCurrentView()) {
            return { accepted: false, reason: `VIEW-CHANGE to view ${this._highestViewChangeSent} already sent — COMMIT of view ${view} ignored` };
        }

        // Xác thực TRƯỚC khi ghi messageLog (2026-10-17)
        const auth = this._authenticate({ type: 'COMMIT', view, sequence, blockHash }, senderId, signature, senderPubKey);
        if (!auth.ok) return { accepted: false, reason: `COMMIT rejected: ${auth.reason}` };

        // Duplicate check
        const logKey = this._logKey('COMMIT', view, sequence, senderId);
        if (this.messageLog.has(logKey)) return { accepted: false, reason: 'Duplicate COMMIT' };
        this.messageLog.set(logKey, true);

        const vsKey = this._vsKey(view, sequence);
        if (!this.commitVotes.has(vsKey)) this.commitVotes.set(vsKey, new Set());
        this.commitVotes.get(vsKey).add(senderId);
        this._recordVoteDigest('COMMIT', vsKey, senderId, blockHash);

        // Lưu signature để embed vào block.commitProofs (v2.1: ECDSA verify khi sync)
        if (signature) {
            this.commitSignatures.set(`${vsKey}:${senderId}`, signature);
        }

        const committedBlock = this._evaluateCommit(view, sequence);
        if (committedBlock) return { accepted: true, committed: true, block: committedBlock };
        return { accepted: true, committed: false };
    }

    /**
     * Đánh giá quorum COMMIT cho (view, seq). Chỉ đếm phiếu có blockHash khớp digest
     * của khối đã chấp nhận (2026-10-17 fix). Đạt quorum có trọng số → COMMITTED.
     * @returns {Object|null} khối đã commit
     */
    _evaluateCommit(view, sequence) {
        const vsKey = this._vsKey(view, sequence);
        const digest = this._acceptedDigests.get(vsKey);
        if (!digest || !this.pendingBlock) return null;

        const voters = this._matchingVoters('COMMIT', vsKey, digest);
        const q = this._quorumCheck(voters);
        logInfo(`📊 [PBFT] COMMIT quorum check: ${q.label} (voters=${voters.length})`);
        if (!q.reached) return null;

        logInfo(`🎉 [PBFT] COMMITTED! Block ${this.pendingBlock.index} committed. view=${view}, seq=${sequence}`);
        this._stopViewChangeTimer();
        // v3.1 (T-48), §4.5.2: đã thực thi được yêu cầu → timer chờ NEW-VIEW về T gốc
        this._newViewTimeoutMs = this.viewTimeout;
        // v3.1 (T-60): đã commit trong view này → dừng timer tiến triển (nhịp watchdog kế tiếp bật lại nếu còn việc chờ)
        this._awaitingFirstCommit = false;
        this._stopProgressTimer();
        // Reset liveness + clear idempotency flag sau khi COMMIT thành công
        this._lastPrimaryLiveness = Date.now();
        this._viewChangeInFlight = false;
        // 2026-08-29 fix: block đã commit thành công ở view hiện tại — bất kỳ
        //    target escalate dở nào từ lần suspect trước đều đã lỗi thời, clear
        //    để round tiếp theo (nếu phải suspect lại) bắt đầu lại từ
        //    this.view + 1 đúng, thay vì nhảy tiếp từ số cũ.
        this._pendingViewChangeTarget = null;

        // Ghi commitProofs vào block: Array<{nodeId, signature}> (v2.1: dùng để verify ECDSA khi sync)
        // 2026-10-17: chỉ gồm các phiếu khớp digest
        const committedBlock = this.pendingBlock;
        committedBlock.commitProofs = voters.map(nId => ({
            nodeId: nId,
            signature: this.commitSignatures.get(`${vsKey}:${nId}`) || null
        }));

        // 2026-10-17 (B2): evidence đã nằm trong khối vừa commit → rời pool
        for (const ev of (committedBlock.evidence || [])) {
            this._evidencePool.delete(this._evidenceId(ev));
        }

        // 2026-10-17 (A2): độ cao này đã commit → bỏ khoá ở độ cao ≤ khối này
        if (this._lock && this._lock.height <= committedBlock.index) this._lock = null;

        // Reset state cho round tiếp theo + dọn log cũ
        this._resetRoundState();
        this._pruneLogs(sequence);

        if (this.onBlockCommitted) this.onBlockCommitted(committedBlock);
        return committedBlock;
    }

    // ════════════════════════════════════════════════════════════════════
    // View Change – Xử lý Primary fail
    // ════════════════════════════════════════════════════════════════════

    // ════════════════════════════════════════════════════════════════════
    // RQ6 fix: HEARTBEAT + WATCHDOG (cross-round liveness detection)
    //
    // Vấn đề cũ: _viewChangeTimer chỉ chạy trong 1 round đang active; sau khi
    // _resetRoundState() ở cuối onCommit(), timer bị stop. Nếu Primary chết
    // ngay sau COMMIT, không node nào phát hiện được "im lặng" cho tới khi
    // round mới propose() — đây là "idle gap" giữa 2 round, không ai biết.
    //
    // Cách giải:
    //   - Primary phát HEARTBEAT mỗi heartbeatIntervalMs (mặc định 2s), độc lập
    //     với block round, có ECDSA sig + view+sequence để chống replay/spoof.
    //   - Mỗi backup chạy 1 setInterval (WATCHDOG) độc lập khỏi _resetRoundState,
    //     reset _lastPrimaryLiveness mỗi khi thấy tín hiệu Primary hợp lệ
    //     (PRE-PREPARE / HEARTBEAT / PREPARE). Nếu quá watchdogTimeoutMs mà
    //     _lastPrimaryLiveness không cập nhật → startViewChange().
    //   - Idempotent: set _viewChangeInFlight để không gửi VIEW-CHANGE lặp,
    //     backoff tối thiểu 2s giữa 2 lần attempt trên cùng view.
    // ════════════════════════════════════════════════════════════════════

    /**
     * Primary: tạo + broadcast HEARTBEAT. Được gọi từ setInterval độc lập với
     * block round (cả khi isActive=true/false, không block propose()).
     */
    sendHeartbeat(privateKey) {
        if (!this.isPrimary()) return; // chỉ Primary mới gửi
        const msg = {
            type: 'HEARTBEAT',
            view: this.view,
            sequence: this.sequence,
            senderId: this.nodeId,
            timestamp: Date.now()
        };
        try {
            // 2026-10-17: timestamp nằm trong payload ký (chống replay heartbeat cũ với timestamp sửa đổi)
            const payload = JSON.stringify({ type: 'HEARTBEAT', view: msg.view, sequence: msg.sequence, senderId: msg.senderId, timestamp: msg.timestamp });
            const signingKey = this._signingKey(privateKey);
            msg.signature = signingKey ? this.signPayload(payload, signingKey) : null;
        } catch (err) {
            logError(`[PBFT] HEARTBEAT signing failed: ${err.message}`);
        }
        if (this.onSendMessage) this.onSendMessage(msg);
        logInfo(`💓 [PBFT] HEARTBEAT epochMs=${msg.timestamp} view=${this.view} seq=${this.sequence} from=${this.nodeId}`);
        // RQ6 self-tick fix 2026-08-29: Primary's own watchdog also watches `_lastPrimaryLiveness`.
        //    Without this self-tick, the Primary's watchdog fires after `watchdogTimeoutMs` because
        //    `_lastPrimaryLiveness` was last set at constructor (line 101) and only the *Backup-onHeartbeat*
        //    path (line 684) refreshes it — Primary never receives its own HEARTBEAT. Result: Primary
        //    suspects itself and triggers view-change against itself, leading to a view-flip loop.
        this._lastPrimaryLiveness = Date.now();
    }

    /**
     * Backup: nhận HEARTBEAT. Verify signature, cập nhật _lastPrimaryLiveness
     * (đây là input duy nhất của watchdog). Bỏ qua HEARTBEAT stale-view.
     */
    onHeartbeat(message, senderPubKey) {
        if (message.type !== 'HEARTBEAT') return { accepted: false, reason: 'Wrong message type' };
        const { view, sequence, senderId, signature, timestamp } = message;
        // HEARTBEAT phải đến từ Primary hiện tại (senderId expected = primary tại view)
        //
        // 2026-08-29 fix — CRITICAL: bug gốc gây cluster rotate view liên tục vô hạn
        //    (~15s/lần) NGAY CẢ KHI primary thật sự vẫn sống khỏe. So sánh cũ:
        //      const expectedPrimary = `node-${this._computePrimary(view)}`;
        //      if (senderId !== expectedPrimary) { reject }
        //    nodeId trong toàn bộ codebase là chuỗi trần "1","2","3","4" (xem
        //    _getNodeIndex: "1"→idx 0, "2"→idx 1...), KHÔNG bao giờ có dạng
        //    "node-0". Vậy senderId ("1") so với expectedPrimary ("node-0") luôn
        //    lệch format → luôn bị coi là "non-primary" → MỌI heartbeat, kể cả
        //    từ đúng primary, đều bị reject câm lặng ngay từ khi tính năng RQ6
        //    heartbeat/watchdog được thêm vào. Hệ quả: _lastPrimaryLiveness của
        //    backup chỉ được làm mới đúng 1 lần tại thời điểm VIEW-CHANGE commit,
        //    sau đó không HEARTBEAT nào cập nhật được nữa → sau đúng 1 chu kỳ
        //    watchdogTimeoutMs, watchdog chắc chắn FIRE lại — khớp chính xác với
        //    log thực tế: cluster rotate view mỗi ~15s vô tận cả TRƯỚC lẫn SAU
        //    khi kill node1 (không có khác biệt hành vi, vì heartbeat chưa từng
        //    hoạt động). Fix: so sánh theo INDEX số, cùng convention với
        //    isPrimary()/_getNodeIndex(), không build chuỗi "node-X" nữa.
        //
        // 2026-10-17 fix: chỉ chấp nhận HEARTBEAT của VIEW HIỆN TẠI. Trước đây chỉ kiểm tra sender
        //    là Primary của view ghi trong message → Primary cũ (đã bị vote-out, hoặc Byzantine) gửi
        //    heartbeat view cũ có chữ ký hợp lệ vẫn làm mới liveness → nếu Primary mới chết, watchdog
        //    không bao giờ fire.
        // v3.1 (O-08): HEARTBEAT của view CAO hơn là bằng chứng (có chữ ký) cho việc bắt kịp view; đủ
        //   f+1 validator thì node lấy NEW-VIEW từ peer (O-18) và vào view khi NEW-VIEW hợp lệ.
        if (view > this.view) {
            this._noteHigherView(view, senderId, { type: 'HEARTBEAT', view, sequence, senderId, timestamp }, signature, senderPubKey);
        }
        if (view !== this.view) {
            return { accepted: false, reason: `HEARTBEAT view ${view} !== current view ${this.view}` };
        }
        const expectedPrimaryIdx = this._computePrimary(view);
        const senderIdx = this._getNodeIndex(senderId);
        if (senderIdx !== expectedPrimaryIdx) {
            return { accepted: false, reason: `HEARTBEAT from non-primary ${senderId} (idx=${senderIdx}), expected idx=${expectedPrimaryIdx}` };
        }
        // Verify signature (2026-10-17, E1 fix): bỏ trust-fallback 2026-08-29.
        //    Trước đây HEARTBEAT không verify được (thiếu pubkey) vẫn được chấp nhận để tránh
        //    watchdog fire vô hạn khi trao đổi khóa lúc boot thất bại. Giờ pbftNode tự lấy lại
        //    public key khi gặp sender chưa biết (_ensureSenderKey), nên không cần chấp nhận
        //    heartbeat không xác thực — vốn cho phép bất kỳ ai giả mạo Primary còn sống.
        const auth = this._authenticate({ type: 'HEARTBEAT', view, sequence, senderId, timestamp }, senderId, signature, senderPubKey);
        if (!auth.ok) return { accepted: false, reason: `HEARTBEAT rejected: ${auth.reason}` };

        // Độ mới: timestamp (đã ký) không được lệch quá 2 × watchdogTimeout so với đồng hồ local
        const maxSkewMs = 2 * Number(this.watchdogTimeoutMs);
        if (typeof timestamp !== 'number' || Math.abs(Date.now() - timestamp) > maxSkewMs) {
            return { accepted: false, reason: `Stale or invalid HEARTBEAT timestamp (max skew ${maxSkewMs}ms)` };
        }

        // Dedup: cùng (view, senderId, timestamp) → bỏ
        const hbKey = `${view}:${senderId}:${timestamp}`;
        if (this._heartbeatLog.has(hbKey)) return { accepted: false, reason: 'Duplicate HEARTBEAT' };
        this._heartbeatLog.set(hbKey, true);
        // Cleanup old dedup entries (giữ ~100 heartbeat gần nhất)
        if (this._heartbeatLog.size > 200) {
            const firstKey = this._heartbeatLog.keys().next().value;
            this._heartbeatLog.delete(firstKey);
        }
        // Reset liveness theo đồng hồ local lúc nhận (không dùng đồng hồ của sender)
        this._lastPrimaryLiveness = Date.now();
        // 2026-10-17 fix: Primary còn sống → huỷ nghi ngờ do watchdog (báo động giả). Nếu không huỷ,
        //    _viewChangeInFlight kẹt true trong lúc idle; lần lỗi thật sau đó đi nhánh RE-FIRE và nhảy
        //    thẳng tới view+2 trong khi node khác đề xuất view+1 → hội tụ chậm. KHÔNG huỷ nghi ngờ do
        //    APPHASH_DIVERGENCE/PRIMARY_EQUIVOCATION: Primary sống nhưng gửi dữ liệu sai.
        if (this._viewChangeInFlight && this._viewChangeInFlightReason === 'WATCHDOG_SILENCE') {
            this._viewChangeInFlight = false;
            this._viewChangeInFlightReason = null;
            this._pendingViewChangeTarget = null;
        }
        return { accepted: true };
    }

    /**
     * Khởi watchdog độc lập với round state. Phải gọi SAU constructor (sau khi
     * PBFTService đã được mount vào node). Không bị _resetRoundState xóa.
     */
    startWatchdog() {
        if (this._watchdogTimer) return; // idempotent
        // v3.1 (fix O-15): mốc im lặng tính từ lúc BẬT watchdog, không phải lúc tạo service. pbftNode.main() chờ
        //   ≥ 5 s + trao đổi khóa rồi mới bật watchdog → với watchdog ngắn (vd. 4–8 s) lần kiểm tra đầu đã
        //   "im lặng" quá ngưỡng → cả cụm VIEW-CHANGE ngay khi khởi động dù primary vẫn sống.
        this._lastPrimaryLiveness = Date.now();
        logInfo(`🐕 [PBFT] Watchdog started: check every ${this.watchdogCheckIntervalMs}ms, trigger view-change if silent for ${this.watchdogTimeoutMs}ms`);
        this._watchdogTimer = setInterval(() => {
            const now = Date.now();
            // 2026-10-17 (B2): đổi ứng viên BAD_APPHASH thành evidence khi khối đã commit
            this._promoteAppHashSuspects();
            const silentFor = now - this._lastPrimaryLiveness;
            if (silentFor >= this.watchdogTimeoutMs && !this._viewChangeInFlight) {
                logError(`🐕 [PBFT] WATCHDOG FIRED epochMs=${now} at ${this.nodeId}: silent for ${silentFor}ms (threshold ${this.watchdogTimeoutMs}ms). Primary suspect. Triggering view-change.`);
                this._suspectPrimary('WATCHDOG_SILENCE', this.view + 1);
            }
            // v3.1 (T-60, O-26): bỏ nhánh RE-FIRE (cứ mỗi watchdogTimeoutMs tăng view đích thêm 1, trần view + 8 rồi
            //   dừng hẳn "require cluster intervention"). Watchdog chỉ khởi động LẦN NGHI NGỜ ĐẦU; leo thang do timer chờ
            //   NEW-VIEW (nhân đôi T, không trần) và timer tiến triển đảm nhận; VIEW-CHANGE bị mất được gửi lại
            //   (_scheduleViewChangeResend). Based on Castro & Liskov 1999 §4.5.2, §6.1.
            this._tickProgressTimer();
        }, this.watchdogCheckIntervalMs);
    }

    stopWatchdog() {
        if (this._watchdogTimer) {
            clearInterval(this._watchdogTimer);
            this._watchdogTimer = null;
            logInfo(`🐕 [PBFT] Watchdog stopped`);
        }
    }

    /**
     * Khởi heartbeat sender loop. Gọi trên MỌI node (2026-10-17, E3 fix): sendHeartbeat()
     * tự kiểm tra isPrimary() mỗi tick, nên node nào trở thành Primary sau view-change
     * cũng tự động phát heartbeat (trước đây chỉ Primary lúc boot mới chạy loop này).
     */
    startHeartbeatSender(privateKey) {
        if (this._heartbeatSenderTimer) return;
        logInfo(`💓 [PBFT] Heartbeat sender started: every ${this.heartbeatIntervalMs}ms`);
        this._heartbeatSenderTimer = setInterval(() => {
            this.sendHeartbeat(privateKey);
        }, this.heartbeatIntervalMs);
    }

    stopHeartbeatSender() {
        if (this._heartbeatSenderTimer) {
            clearInterval(this._heartbeatSenderTimer);
            this._heartbeatSenderTimer = null;
        }
    }

    /**
     * Bắt đầu View Change khi timeout (không nhận được progress từ Primary).
     * Broadcast VIEW-CHANGE message với newView = this.view + 1.
     * @param {string} [myPrivKey] - PEM private key để ký
     * @param {number} [targetView] - View đề xuất. Mặc định this.view + 1.
     *   Watchdog RE-FIRE truyền target đã escalate ở đây thay vì mutate
     *   this.view trực tiếp (xem _pendingViewChangeTarget ở constructor).
     * @returns {Object} VIEW-CHANGE message
     */
    startViewChange(myPrivKey, targetView, reason = null) {
        const newView = targetView ?? (this.view + 1);
        logInfo(`⚠️  [PBFT] Starting VIEW-CHANGE: view ${this.view} → ${newView} (${reason || 'timeout or explicit trigger'})`);

        const message = this._buildViewChange(newView, reason, myPrivKey);
        if (newView > this._highestViewChangeSent) this._highestViewChangeSent = newView; // v3.1 (T-48)
        // v3.1 (T-60): đang đổi view thì không chạy timer tiến triển; gửi lại VIEW-CHANGE cho tới khi có NEW-VIEW (§6.1)
        this._stopProgressTimer();
        if (newView === this._highestViewChangeSent) this._scheduleViewChangeResend(newView, reason);

        if (this.onSendMessage) this.onSendMessage(message);

        // 2026-08-29 fix — count-own-vote: trước fix này, node tự khởi xướng
        //    VIEW-CHANGE chỉ BROADCAST đi mà không tự cộng phiếu của chính mình
        //    vào viewChangeVotes. Hậu quả quan sát được trong log thực tế: mỗi
        //    backup (2,3,4) chỉ nhận phiếu từ 2 backup còn lại → tối đa 2/3,
        //    không bao giờ đủ 2f+1=3 để tự commit local. Trong khi đó Primary
        //    (không tự suspect chính nó nên không tự đề xuất VIEW-CHANGE) lại
        //    là node DUY NHẤT nhận đủ CẢ 3 phiếu từ 2,3,4 → chỉ Primary commit
        //    và nhảy view liên tục, còn các backup đứng yên ở view cũ mãi mãi.
        //    Kết quả: Primary và backup lệch view nhau — nguy hiểm hơn cả treo,
        //    vì PRE-PREPARE sau đó mang view mới sẽ bị backup reject do check
        //    `view !== this.view`, làm vỡ toàn bộ consensus.
        //    2026-10-17: phiếu của chính mình đi thẳng vào _tallyViewChange() (không qua
        //    bước xác thực của onViewChange, vì đây là thông điệp local chứ không phải từ mạng).
        this._tallyViewChange(message);

        return message;
    }

    /**
     * Tạo VIEW-CHANGE đã ký: ⟨VIEW-CHANGE, v+1, n, C, P, i⟩ (Castro & Liskov 1999 §4.4).
     *   checkpoint = khối cuối đã commit kèm commitProofs (n, C — v3.1, O-18); null khi chuỗi mới có genesis.
     *   prepared   = khối đang khoá + prepared cert (P — 2026-10-17, A2).
     * @returns {Object}
     */
    _buildViewChange(newView, reason, myPrivKey) {
        const message = {
            type: 'VIEW-CHANGE',
            newView,
            senderId: this.nodeId,
            // 2026-08-30: reason do CHÍNH node gửi tự khai. 2026-10-17: reason nằm trong payload ký
            //   (không sửa được trên đường truyền); chỉ dùng để log — hình phạt dựa trên evidence on-chain.
            reason: reason || null,
            checkpoint: null,
            prepared: null,
            timestamp: Date.now()
        };
        const tip = this.blockchain?.blocks?.at(-1);
        if (tip && Number.isInteger(tip.index) && tip.index > 0) message.checkpoint = JSON.parse(JSON.stringify(tip));
        const lock = this._activeLock();
        if (lock?.cert) message.prepared = { ...lock.cert, block: lock.block };

        // 2026-10-17 (E1 fix): luôn ký bằng khóa của node (caller truyền vào, hoặc khóa đã gắn qua
        // setSigningKey). Trước đây timer/watchdog/REJECT gọi với myPrivKey=undefined nên mọi
        // VIEW-CHANGE đều gửi đi không chữ ký.
        const payload = JSON.stringify(this._viewChangePayload(message));
        const signingKey = this._signingKey(myPrivKey);
        message.signature = signingKey ? this.signPayload(payload, signingKey) : null;
        return message;
    }

    /**
     * Nhận VIEW-CHANGE từ một node. Kiểm tra đầy đủ (chữ ký, checkpoint, prepared cert) rồi cộng phiếu.
     * v3.1 (O-18): đủ phiếu KHÔNG còn tự đổi view — Primary của view mới gửi NEW-VIEW, backup chờ NEW-VIEW.
     *
     * @param {Object} message      - VIEW-CHANGE message
     * @param {string} [senderPubKey]
     * @returns {{ accepted: boolean, viewChanged?: boolean, newView?: number }}
     */
    onViewChange(message, senderPubKey) {
        const { type, newView } = message;

        if (type !== 'VIEW-CHANGE') return { accepted: false, reason: 'Wrong message type' };
        // v3.1 (O-18): prepared cert của phiếu đến muộn không còn cần — O lấy từ tập V trong NEW-VIEW.
        if (!Number.isInteger(newView) || newView <= this.view) return { accepted: false, reason: `New view ${newView} <= current view ${this.view}` };

        // Verify signature (2026-10-17, E1 fix): bỏ trust-fallback 2026-08-29 — thiếu chữ ký = không hợp lệ.
        //    v3.1 (O-18): kiểm tra cả checkpoint và prepared cert; phiếu có thành phần sai bị loại hẳn
        //    (trước đây cert sai chỉ bị bỏ qua, phiếu vẫn được đếm) vì phiếu sẽ nằm trong tập V của NEW-VIEW.
        const check = this._verifyViewChange(message, newView, senderPubKey);
        if (!check.ok) return { accepted: false, reason: `VIEW-CHANGE rejected: ${check.reason}` };

        const result = this._tallyViewChange(message);
        // v3.1 (T-48): §4.5.2 — đủ f+1 VIEW-CHANGE của node khác ở view cao hơn → tham gia đổi view
        if (!result.viewChanged) this._maybeJoinViewChange();
        return result;
    }

    /**
     * Phần được ký của VIEW-CHANGE. 2026-10-17 (A2): có khối đang khoá thì ký thêm digest của nó
     * (preparedHash) để node trung gian không tráo prepared cert. v3.1 (O-18): có checkpoint thì ký thêm
     * độ cao + hash của nó. Không có thì giữ payload cũ.
     */
    _viewChangePayload(message) {
        const payload = { type: 'VIEW-CHANGE', newView: message.newView, senderId: message.senderId, reason: message.reason ?? null };
        if (message.checkpoint) {
            payload.checkpointIndex = message.checkpoint.index ?? null;
            payload.checkpointHash = message.checkpoint.hash ?? null;
        }
        if (message.prepared) payload.preparedHash = message.prepared.blockHash ?? null;
        return payload;
    }

    /**
     * Cộng một phiếu VIEW-CHANGE (đã kiểm tra, hoặc là phiếu local của chính node).
     * v3.1 (O-18), Castro & Liskov 1999 §4.4 + §4.5.2:
     *   - Primary của newView: có 2f (q − 1) VIEW-CHANGE hợp lệ của node khác → gửi NEW-VIEW và vào view.
     *   - Node khác: đủ q phiếu → bật timer chờ NEW-VIEW; chỉ vào view khi nhận NEW-VIEW hợp lệ (onNewView).
     * @param {Object} message - VIEW-CHANGE message
     */
    _tallyViewChange(message) {
        const { newView } = message;
        const senderId = String(message.senderId);
        if (newView <= this.view) return { accepted: false, reason: `New view ${newView} <= current view ${this.view}` };

        if (!this.viewChangeVotes.has(newView)) this.viewChangeVotes.set(newView, new Set());
        this.viewChangeVotes.get(newView).add(senderId);
        if (!this._viewChangeMsgs.has(newView)) this._viewChangeMsgs.set(newView, new Map());
        this._viewChangeMsgs.get(newView).set(senderId, message);

        // 2026-10-17: bỏ đếm phiếu theo reason + ghi strike khi 2f+1 cùng khai APPHASH_DIVERGENCE.
        //   Thay bằng evidence on-chain có chữ ký của kẻ vi phạm (xem constructor). reason giờ chỉ để log.

        const voteCount = this.viewChangeVotes.get(newView).size;
        const required = this.quorum; // v3.1 (O-13): ⌈(n+f+1)/2⌉ (= 2f+1 khi n = 3f+1)

        logInfo(`📊 [PBFT] VIEW-CHANGE for view ${newView}: ${voteCount}/${required} votes`);

        if (this._getNodeIndex(this.nodeId) === this._computePrimary(newView)) {
            const others = [...this._viewChangeMsgs.get(newView).keys()].filter(id => id !== String(this.nodeId)).length;
            if (others >= required - 1) return this._sendNewView(newView);
            return { accepted: true, viewChanged: false };
        }
        if (voteCount >= required) {
            this._startNewViewTimer(newView);
            return { accepted: true, viewChanged: false, awaitingNewView: true };
        }
        return { accepted: true, viewChanged: false };
    }

    // ════════════════════════════════════════════════════════════════════
    // NEW-VIEW (v3.1, O-18) — Castro & Liskov 1999 §4.4, §4.5.1, §4.5.2 (docs/refer-docs/bfs.pdf)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Primary của newView: V = VIEW-CHANGE đã nhận + VIEW-CHANGE của chính nó ("or would have sent"),
     * tính O, gửi ⟨NEW-VIEW, v+1, V, O⟩ rồi vào view. Khối trong O được đề xuất lại qua propose()
     * (onViewChanged → pbftNode.proposeBlock) — PRE-PREPARE đó phải trùng O, backup kiểm tra ở onPrePrepare.
     */
    _sendNewView(newView) {
        const msgs = this._viewChangeMsgs.get(newView);
        const myId = String(this.nodeId);
        if (!msgs.has(myId)) msgs.set(myId, this._buildViewChange(newView, 'NEW_VIEW_PRIMARY'));
        const vcs = [...msgs.values()];
        const { minS, o } = this._computeNewViewO(vcs);

        const message = this._packNewView(newView, vcs, o);
        const signingKey = this._signingKey();
        message.signature = signingKey ? this.signPayload(JSON.stringify(this._newViewPayload(message)), signingKey) : null;
        this._newView = { view: newView, message, minS, o };

        logInfo(`📣 [PBFT] NEW-VIEW for view ${newView}: |V|=${vcs.length}, min-s=${minS}, O=${o ? `re-propose block #${o.height} (prepared in view ${o.view})` : 'empty'}`);
        if (this.onSendMessage) this.onSendMessage(message);

        const newPrimaryIdx = this._enterView(newView, 'VIEW-CHANGE COMMITTED');
        const tipIndex = this.blockchain?.blocks?.at(-1)?.index;
        if (Number.isInteger(tipIndex) && tipIndex < minS && this.onNeedSync) this.onNeedSync();
        return { accepted: true, viewChanged: true, newView, newPrimaryIdx, newViewMessage: message };
    }

    /**
     * Backup nhận NEW-VIEW: chấp nhận khi được ký đúng bởi Primary của newView, mọi VIEW-CHANGE trong V hợp
     * lệ cho newView (≥ q người gửi khác nhau), và O khớp O tự tính lại từ V (Castro & Liskov 1999 §4.4).
     * Chấp nhận → vào view, PRE-PREPARE đã buffer của view đó được xử lý lại.
     * @param {Object} message - NEW-VIEW message
     * @param {string} [senderPubKey]
     * @returns {{ accepted: boolean, viewChanged?: boolean, newView?: number, reason?: string }}
     */
    onNewView(message, senderPubKey) {
        if (!message || message.type !== 'NEW-VIEW') return { accepted: false, reason: 'Wrong message type' };
        const { newView, senderId } = message;
        if (!Number.isInteger(newView) || newView <= this.view) return { accepted: false, reason: `New view ${newView} <= current view ${this.view}` };
        if (this._getNodeIndex(senderId) !== this._computePrimary(newView)) {
            return { accepted: false, reason: `NEW-VIEW from ${senderId}, not primary of view ${newView}` };
        }
        if (!Array.isArray(message.viewChanges)) return { accepted: false, reason: 'NEW-VIEW without V' };
        const auth = this._authenticate(this._newViewPayload(message), senderId, message.signature, senderPubKey ?? this._pubKeyOf(senderId));
        if (!auth.ok) return { accepted: false, reason: `NEW-VIEW rejected: ${auth.reason}` };

        const vcs = this._unpackNewView(message);
        if (!vcs) return { accepted: false, reason: 'malformed NEW-VIEW' };
        const senders = new Set();
        for (const vc of vcs) {
            const id = String(vc?.senderId);
            if (senders.has(id)) return { accepted: false, reason: `duplicate VIEW-CHANGE from ${id} in V` };
            const c = this._verifyViewChange(vc, newView);
            if (!c.ok) return { accepted: false, reason: `invalid VIEW-CHANGE from ${id} in V: ${c.reason}` };
            senders.add(id);
        }
        if (senders.size < this.quorum) return { accepted: false, reason: `V has ${senders.size} VIEW-CHANGE, need ${this.quorum}` };
        // v3.1 (T-60, E2): V gồm VIEW-CHANGE của chính Primary ("plus the view-change message for v+1 the primary sent
        //   (or would have sent)", Castro & Liskov 1999 §4.4)
        if (!senders.has(String(senderId))) return { accepted: false, reason: `V does not contain the VIEW-CHANGE of primary ${senderId}` };

        const { minS, o } = this._computeNewViewO(vcs);
        const claimed = message.o ?? null;
        const sameO = (o === null && claimed === null)
            || (o !== null && claimed !== null && claimed.height === o.height && claimed.view === o.view && claimed.blockHash === o.blockHash);
        if (!sameO) {
            logError(`[PBFT] ${this.nodeId}: NEW-VIEW for view ${newView} from ${senderId} has O different from recomputation — rejecting`);
            return { accepted: false, reason: 'NEW_VIEW_O_MISMATCH' };
        }

        this._newView = { view: newView, message, minS, o };
        const tipIndex = this.blockchain?.blocks?.at(-1)?.index;
        if (Number.isInteger(tipIndex) && tipIndex < minS && this.onNeedSync) this.onNeedSync();
        const newPrimaryIdx = this._enterView(newView, 'VIEW-CHANGE COMMITTED');
        return { accepted: true, viewChanged: true, newView, newPrimaryIdx };
    }

    /** NEW-VIEW của view hiện tại (để peer lấy về khi bắt kịp view — GET /pbft/new-view). */
    getNewViewMessage() {
        return this._newView?.view === this.view ? this._newView.message : null;
    }

    /** Phần được ký của NEW-VIEW: V gắn qua chữ ký của từng VIEW-CHANGE (mỗi VIEW-CHANGE tự ký nội dung của nó). */
    _newViewPayload(message) {
        return {
            type: 'NEW-VIEW',
            newView: message.newView,
            senderId: message.senderId,
            viewChanges: (message.viewChanges || []).map(vc => ({ senderId: vc?.senderId ?? null, signature: vc?.signature ?? null })),
            o: message.o ? { height: message.o.height, view: message.o.view, blockHash: message.o.blockHash } : null,
        };
    }

    /**
     * Đóng gói NEW-VIEW: khối checkpoint và khối prepared của các VIEW-CHANGE trùng nhau nên chỉ gửi một
     * bản mỗi khối (checkpoints / blocks theo hash), VIEW-CHANGE tham chiếu theo hash. Hash được tính lại
     * khi kiểm tra nên tham chiếu không tráo được.
     */
    _packNewView(newView, vcs, o) {
        const checkpoints = {};
        const blocks = {};
        const viewChanges = vcs
            .map(vc => {
                const c = { ...vc };
                if (vc.checkpoint) {
                    checkpoints[vc.checkpoint.hash] = vc.checkpoint;
                    c.checkpoint = { ref: vc.checkpoint.hash };
                }
                if (vc.prepared) {
                    const { block, ...cert } = vc.prepared;
                    blocks[cert.blockHash] = block;
                    c.prepared = { ...cert, blockRef: cert.blockHash };
                }
                return c;
            })
            .sort((a, b) => String(a.senderId).localeCompare(String(b.senderId)));
        return {
            type: 'NEW-VIEW',
            newView,
            senderId: this.nodeId,
            viewChanges,
            checkpoints,
            blocks,
            o: o ? { height: o.height, view: o.view, blockHash: o.blockHash } : null,
            timestamp: Date.now(),
        };
    }

    /** Mở gói NEW-VIEW thành danh sách VIEW-CHANGE đầy đủ (bản sao). null nếu sai định dạng. */
    _unpackNewView(message) {
        try {
            const checkpoints = message.checkpoints || {};
            const blocks = message.blocks || {};
            const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
            return message.viewChanges.map(c => {
                const vc = clone(c);
                if (c.checkpoint) vc.checkpoint = clone(checkpoints[c.checkpoint.ref]) ?? {};
                if (c.prepared) {
                    const { blockRef, ...cert } = vc.prepared;
                    vc.prepared = { ...cert, block: clone(blocks[blockRef]) ?? null };
                }
                return vc;
            });
        } catch (_) {
            return null;
        }
    }

    /**
     * §4.5.2: node đã có 2f+1 VIEW-CHANGE cho newView mà sau T chưa nhận NEW-VIEW hợp lệ → VIEW-CHANGE cho
     * newView + 1, và lần chờ kế tiếp là 2T ("it starts the view change for view v+2 but this time it will wait
     * 2T before starting a view change for view v+3"). T về viewTimeout khi commit được khối (_evaluateCommit).
     * v3.1 (T-48): trước đây T cố định. Chỉ áp cho timer chờ NEW-VIEW; timer trong round và watchdog giữ nguyên.
     */
    _startNewViewTimer(newView) {
        if (this._newViewTimer && this._newViewTimer.view >= newView) return;
        this._stopNewViewTimer();
        const waitMs = this._newViewTimeoutMs;
        const handle = setTimeout(() => {
            this._newViewTimer = null;
            if (this.view >= newView) return;
            const target = newView + 1;
            // 2147483647 ms = giới hạn trên của setTimeout trong Node.js (lớn hơn thì Node chạy ngay sau 1 ms) —
            //   giới hạn của nền tảng, không phải tham số giao thức.
            this._newViewTimeoutMs = Math.min(waitMs * 2, 2147483647);
            logError(`⏰ [PBFT] NEW-VIEW for view ${newView} not received within ${waitMs}ms at ${this.nodeId} — VIEW-CHANGE to view ${target} (next wait ${this._newViewTimeoutMs}ms)`);
            this._viewChangeInFlight = true;
            this._viewChangeInFlightReason = 'NEW_VIEW_TIMEOUT';
            this._lastViewChangeAttemptAt = Date.now();
            this._pendingViewChangeTarget = target;
            this.startViewChange(undefined, target, 'NEW_VIEW_TIMEOUT');
        }, waitMs);
        this._newViewTimer = { view: newView, handle };
    }

    /**
     * §4.5.2 (quy tắc thứ hai): "if a replica receives a set of f+1 valid view-change messages from other replicas
     * for views greater than its current view, it sends a view-change message for the smallest view in the set,
     * even if its timer has not expired". Trong f+1 node có ít nhất 1 node trung thực nên f node Byzantine không
     * kích hoạt được. Không gửi lại / không lùi khi đã gửi VIEW-CHANGE cho view ≥ view nhỏ nhất đó.
     * v3.1 (T-48).
     * @returns {boolean} true nếu vừa gửi VIEW-CHANGE
     */
    _maybeJoinViewChange() {
        const myId = String(this.nodeId);
        const senders = new Set();
        let minView = Infinity;
        for (const [v, msgs] of this._viewChangeMsgs) {
            if (v <= this.view) continue;
            for (const id of msgs.keys()) {
                if (id === myId) continue;
                senders.add(id);
                if (v < minView) minView = v;
            }
        }
        if (senders.size < this.f + 1 || minView <= this._highestViewChangeSent) return false;
        logInfo(`⚠️  [PBFT] ${this.nodeId}: ${senders.size} validators (≥ f+1) sent VIEW-CHANGE for views > ${this.view} — joining view change to ${minView}`);
        this._viewChangeInFlight = true;
        this._viewChangeInFlightReason = 'F_PLUS_ONE_JOIN';
        this._lastViewChangeAttemptAt = Date.now();
        this._pendingViewChangeTarget = minView;
        this.startViewChange(undefined, minView, 'F_PLUS_ONE_JOIN');
        return true;
    }

    _stopNewViewTimer() {
        if (this._newViewTimer) {
            clearTimeout(this._newViewTimer.handle);
            this._newViewTimer = null;
        }
    }

    // ── Timer tiến triển (v3.1, T-60 — O-26, O-27) ─────────────────────────────────────────────────────────────

    /**
     * Backup "đang chờ yêu cầu" (§4.4): mempool có giao dịch chờ (callback hasPendingRequests của PBFTNode), hoặc
     * khối O của NEW-VIEW view hiện tại chưa commit.
     */
    _hasPendingWork() {
        if (typeof this.hasPendingRequests === 'function' && this.hasPendingRequests()) return true;
        const nv = this._newView;
        if (nv && nv.view === this.view && nv.o) {
            const tipIndex = this.blockchain?.blocks?.at(-1)?.index ?? -1;
            if (tipIndex < nv.o.height) return true;
        }
        return false;
    }

    /**
     * Gọi mỗi nhịp watchdog (watchdogCheckIntervalMs) và khi vào view mới: bật timer tiến triển khi backup đang chờ
     * yêu cầu, tắt khi không còn chờ / đang đổi view / node là Primary. "Restarts it if at that point it is waiting to
     * execute some other request" (§4.4): commit dừng timer, nhịp kế tiếp bật lại nếu vẫn còn việc chờ.
     */
    _tickProgressTimer() {
        if (this._viewChangeInFlight || this.isPrimary() || !this._hasPendingWork()) {
            this._stopProgressTimer();
            return;
        }
        if (!this._progressTimer) this._startProgressTimer();
    }

    /**
     * Hết T mà không commit được khối nào trong view hiện tại → VIEW-CHANGE view+1 (`REQUEST_TIMEOUT`). Nếu đây là view
     * vừa đổi tới và chưa commit khối nào → lần chờ sau là 2T (§4.5.2). HEARTBEAT không huỷ timer này: Primary còn sống
     * nhưng không đề xuất (kiểm duyệt giao dịch) vẫn bị thay (O-27).
     */
    _startProgressTimer() {
        this._stopProgressTimer();
        const waitMs = this._newViewTimeoutMs;
        const view = this.view;
        const handle = setTimeout(() => {
            this._progressTimer = null;
            if (this.view !== view || this._viewChangeInFlight || this.isPrimary() || !this._hasPendingWork()) return;
            if (this._awaitingFirstCommit) {
                // 2147483647 ms = giới hạn trên của setTimeout trong Node.js — giới hạn nền tảng, không phải tham số
                this._newViewTimeoutMs = Math.min(waitMs * 2, 2147483647);
            }
            logError(`⏰ [PBFT] ${this.nodeId}: waiting request not executed in view ${view} within ${waitMs}ms — VIEW-CHANGE to view ${view + 1} (next wait ${this._newViewTimeoutMs}ms)`);
            this._suspectPrimary('REQUEST_TIMEOUT', view + 1);
        }, waitMs);
        handle.unref?.();
        this._progressTimer = { view, handle };
    }

    _stopProgressTimer() {
        if (this._progressTimer) {
            clearTimeout(this._progressTimer.handle);
            this._progressTimer = null;
        }
    }

    // ── Gửi lại VIEW-CHANGE (v3.1, T-60 / T-49) ────────────────────────────────────────────────────────────────

    /**
     * §6.1: "replicas retransmit view-change messages until they receive a matching new-view message or they move on to
     * a later view". Chu kỳ = T hiện tại (quyết định của user 2026-10-24). Tạo lại VIEW-CHANGE (timestamp mới) thay vì
     * gửi lại đúng thông điệp cũ — gossip loại trùng theo nội dung (gossipService.generateMessageId). Dừng khi đã vào
     * view ≥ đích, khi đã gửi VIEW-CHANGE cho view cao hơn, hoặc khi nghi ngờ bị huỷ (heartbeat hợp lệ).
     */
    _scheduleViewChangeResend(target, reason) {
        this._stopViewChangeResend();
        if (this.view >= target) return;
        const waitMs = this._newViewTimeoutMs;
        const handle = setTimeout(() => {
            this._vcResendTimer = null;
            if (this.view >= target || !this._viewChangeInFlight || this._highestViewChangeSent !== target) return;
            logInfo(`🔁 [PBFT] ${this.nodeId}: no NEW-VIEW for view ${target} yet — re-sending VIEW-CHANGE`);
            const message = this._buildViewChange(target, reason);
            if (this.onSendMessage) this.onSendMessage(message);
            this._tallyViewChange(message);
            this._scheduleViewChangeResend(target, reason);
        }, waitMs);
        handle.unref?.();
        this._vcResendTimer = { target, handle };
    }

    _stopViewChangeResend() {
        if (this._vcResendTimer) {
            clearTimeout(this._vcResendTimer.handle);
            this._vcResendTimer = null;
        }
    }

    /** Nhờ pbftNode lấy NEW-VIEW của view cao hơn từ peer (mỗi lúc 1 yêu cầu). */
    _requestNewView(view) {
        if (typeof this.onNeedNewView !== 'function' || this._newViewRequest !== null) return;
        this._newViewRequest = view;
        logInfo(`[PBFT] ${this.nodeId}: ≥ f+1 validators are in view ≥ ${view} — fetching NEW-VIEW from peers`);
        let pending;
        try { pending = Promise.resolve(this.onNeedNewView(view)); } catch (err) { pending = Promise.reject(err); }
        pending
            .catch(err => logError(`[PBFT] ${this.nodeId}: fetching NEW-VIEW failed:`, err?.message ?? err))
            .finally(() => { this._newViewRequest = null; });
    }

    /**
     * Chuyển sang view mới. v3.1 (O-18): chỉ gọi khi đã có NEW-VIEW hợp lệ của newView (Primary gửi xong
     * NEW-VIEW, hoặc backup chấp nhận NEW-VIEW — kể cả NEW-VIEW lấy từ peer khi bắt kịp view).
     * @param {number} newView
     * @param {string} label - nhãn log ('VIEW-CHANGE COMMITTED' giữ nguyên định dạng log mà script thực nghiệm đọc)
     * @returns {number} index của primary mới
     */
    _enterView(newView, label) {
        const oldView = this.view;

        this.view = newView;
        this._stopViewChangeTimer();
        this._stopNewViewTimer();
        for (const v of [...this.viewChangeVotes.keys()]) if (v <= newView) this.viewChangeVotes.delete(v);
        for (const v of [...this._viewChangeMsgs.keys()]) if (v <= newView) this._viewChangeMsgs.delete(v);
        this._resetRoundState();
        // Reset liveness + clear in-flight flag (Primary đã rotate)
        this._lastPrimaryLiveness = Date.now();
        this._viewChangeInFlight = false;
        this._pendingViewChangeTarget = null;
        // v3.1 (T-60, O-27): timer không dừng hẳn khi vào view mới — chạy tiếp (với T hiện tại) tới lần commit đầu tiên
        //   trong view này nếu backup đang chờ yêu cầu (§4.5.2: "before it executes a request in the new view").
        this._stopViewChangeResend();
        this._stopProgressTimer();
        this._awaitingFirstCommit = true;

        const newPrimaryIdx = this._computePrimary(newView);
        logInfo(`🔄 [PBFT] ${label}: view ${oldView} → ${newView}. New primary index: ${newPrimaryIdx}`);

        // v2.1: Flush các messages đã buffer cho view mới (replay future-view messages)
        // v3.1 (O-22): lưu view + NEW-VIEW để restart không quay về view 0 (lỗi ghi chỉ ảnh hưởng liveness — node
        //   khởi động lại sẽ lấy NEW-VIEW từ peer như O-08)
        this._persist();

        this._flushBufferedMessages(newView);
        this._tickProgressTimer(); // v3.1 (T-60): đang chờ yêu cầu → bật timer ngay, không đợi nhịp watchdog

        if (this.onViewChanged) this.onViewChanged(newView, newPrimaryIdx);
        return newPrimaryIdx;
    }

    /**
     * Bắt kịp view của cụm (v3.1, fix O-08).
     *
     * Node khởi động lại (mất trạng thái lưu, hoặc trước v3.1 O-22 khi view chỉ nằm trong RAM) hay lỡ đổi view có view
     * thấp hơn cụm đang ở view k > 0: PRE-PREPARE /
     * PREPARE / COMMIT của view k bị đưa vào buffer view tương lai, HEARTBEAT view k bị từ chối, nên node
     * đứng ngoài cho tới lần đổi view kế tiếp của cả cụm.
     *
     * Quy tắc: ghi view cao nhất mà mỗi validator đã gửi thông điệp ĐÃ XÁC THỰC CHỮ KÝ. Khi ≥ f+1 validator
     * khác nhau đã ở view ≥ v (v > view hiện tại) — trong f+1 node có ít nhất một node trung thực, nên cụm
     * đã thật sự tới v. Lấy v = giá trị lớn thứ f+1 trong các view đã thấy.
     * v3.1 (O-18): KHÔNG tự chuyển view nữa — §4.5.1 cấm nhận PRE-PREPARE của view mới khi chưa có NEW-VIEW.
     * Thay vào đó nhờ pbftNode lấy NEW-VIEW từ peer (onNeedNewView); NEW-VIEW tự kiểm chứng (chữ ký Primary +
     * V), chấp nhận qua onNewView thì mới vào view.
     *
     * @param {number} view - view ghi trong thông điệp
     * @param {string} senderId
     * @param {Object} payloadObj - đúng payload đã ký của thông điệp
     * @param {string} signature
     * @param {string} senderPubKey
     * @returns {boolean} true nếu đã yêu cầu NEW-VIEW
     */
    _noteHigherView(view, senderId, payloadObj, signature, senderPubKey) {
        if (!Number.isInteger(view) || view <= this.view || String(senderId) === String(this.nodeId)) return false;
        if (!this._authenticate(payloadObj, senderId, signature, senderPubKey).ok) return false;

        if (!this._higherViewSeen) this._higherViewSeen = new Map();
        const id = String(senderId);
        if (!(this._higherViewSeen.get(id) > view)) this._higherViewSeen.set(id, view);

        const views = [...this._higherViewSeen.values()].filter(v => v > this.view).sort((a, b) => b - a);
        if (views.length < this.f + 1) return false;
        const target = views[this.f];
        this._requestNewView(target);
        return true;
    }

    // ════════════════════════════════════════════════════════════════════
    // View Change Timer
    // ════════════════════════════════════════════════════════════════════

    _startViewChangeTimer() {
        this._stopViewChangeTimer();
        this._viewChangeTimer = setTimeout(() => {
            logInfo(`⏰ [PBFT] View-change timeout fired. view=${this.view}`);
            // 2026-08-29 fix: tái sử dụng _pendingViewChangeTarget nếu watchdog đã
            //    escalate sẵn (in-flight), thay vì luôn tính lại this.view + 1. Nếu
            //    không dùng chung, timer trong-round và watchdog có thể đề xuất 2
            //    con số target khác nhau cho cùng 1 lần suspect, gây nhiễu vote.
            //    _pendingViewChangeTarget được clear về null mỗi khi có tín hiệu
            //    progress thật (PREPARE/COMMIT quorum, hoặc VIEW-CHANGE commit) nên
            //    không bao giờ dùng nhầm giá trị đã stale từ lần suspect trước.
            const target = this._pendingViewChangeTarget || (this.view + 1);
            this._suspectPrimary('ROUND_TIMEOUT', target); // v3.1 (T-60): đặt cờ in-flight như các cơ chế khác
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
        // 2026-10-17: KHÔNG xoá messageBuffer ở đây — onViewChange gọi hàm này TRƯỚC
        // _flushBufferedMessages(), nên xoá ở đây làm buffer luôn rỗng khi flush.
        // Buffer tự dọn các view cũ trong _flushBufferedMessages().
        logInfo(`[PBFT] Round state reset. Ready for next round.`);
    }

    /**
     * Dọn log/phiếu của các sequence cũ để bộ nhớ không tăng vô hạn (2026-10-17).
     * Chưa phải checkpoint protocol của PBFT gốc — chỉ giữ cửa sổ KEEP sequence gần nhất.
     * @param {number} committedSeq - sequence vừa commit
     */
    _pruneLogs(committedSeq) {
        // KEEP (v3.0, tự đặt — user duyệt giữ 2026-10-18; paper/docker2o không có): số sequence gần nhất
        //   giữ log/phiếu. Mục đích: chặn bộ nhớ tăng vô hạn (docker2o không dọn log PBFT).
        const KEEP = 10;
        const cutoff = committedSeq - KEEP;
        if (cutoff <= 0) return;
        const seqOfVsKey = (vsKey) => parseInt(String(vsKey).split(':')[1], 10);

        for (const key of this.messageLog.keys()) {
            // key = "TYPE:view:seq:sender" (TYPE không chứa ':')
            const seq = parseInt(key.split(':')[2], 10);
            if (seq < cutoff) this.messageLog.delete(key);
        }
        for (const map of [this.prepareVotes, this.commitVotes, this._prePrepareDigests, this._acceptedDigests, this._prePrepareSigs, this._prepareSigs]) {
            for (const vsKey of map.keys()) {
                if (seqOfVsKey(vsKey) < cutoff) map.delete(vsKey);
            }
        }
        for (const key of this._voteDigests.keys()) {
            // key = "TYPE|view:seq"
            if (seqOfVsKey(key.split('|')[1]) < cutoff) this._voteDigests.delete(key);
        }
        if (this.preparedStates) {
            for (const key of this.preparedStates) {
                // key = "view-seq"
                if (parseInt(key.split('-')[1], 10) < cutoff) this.preparedStates.delete(key);
            }
        }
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
        // 2026-10-17: giới hạn buffer (thông điệp chưa được xác thực — verify khi flush)
        // MAX_BUFFERED (v3.0 C-14, tự đặt — user duyệt giữ 2026-10-18; docker2o có buffer nhưng không giới hạn):
        //   số thông điệp future-view tối đa được đệm. Mục đích: chặn làm tràn bộ nhớ bằng thông điệp view lớn.
        const MAX_BUFFERED = 500;
        let total = 0;
        for (const entries of this.messageBuffer.values()) total += entries.length;
        if (total >= MAX_BUFFERED) {
            logError(`[PBFT][msg-buffer] Buffer full (${MAX_BUFFERED}), dropping future ${type} view=${view} seq=${sequence}`);
            return;
        }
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
            const bufView = parseInt(viewStr, 10);
            if (bufView < newView) { this.messageBuffer.delete(bufKey); continue; } // view cũ — bỏ
            if (bufView !== newView) continue;                                      // view xa hơn — giữ
            for (const { message, senderPubKey, myPrivKey } of entries) {
                try {
                    if (type === 'PRE-PREPARE') {
                        this.onPrePrepare(message, senderPubKey, myPrivKey)
                            .catch(err => logError(`[PBFT][msg-buffer] Error flushing buffered PRE-PREPARE:`, err.message));
                    }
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
     *   currentPrimaryNode: string   — nodeId thật của Primary (v3.0, F-03)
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
            currentPrimaryNode: this._validators[primaryIdx] ?? null,   // v3.0 (F-03): trước là `node-${idx}`
            isActive: this.isActive,
            totalNodes: this.totalNodes,
            f: this.f,
            requiredVotes: this.quorum,                  // v3.1 (O-13)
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
    /**
     * Trả về weight của một node từ block.weightSnapshot (v2.3: PoC-BFT weighted quorum).
     * Fallback equal weight 1/n khi:
     *   (a) block không có snapshot (null/undefined), HOẶC
     *   (b) snapshot là object RỖNG — tức cooperationService.computeWeightsAtHeight()
     *       không tìm thấy owner nào trong BatteryStateStore (ownerIndex rỗng).
     *
     * v3.x FIX 2026-08-30: trước fix, case (b) bị bỏ sót — {} là truthy trong JS nên
     * `!block?.weightSnapshot` = false, rơi thẳng xuống `weightSnapshot[nodeId] ?? 0.0`
     * → MỌI node nhận weight 0.0 → weightSum luôn 0.000, không bao giờ đạt threshold
     * → PREPARE/COMMIT không bao giờ hoàn tất → view-change bất tận, block không tiến
     * triển. Đây chính là tình huống "pure PBFT test" (chưa từng mint/rent battery nào,
     * nên ownerIndex rỗng suốt run) — không phải lỗi hiếm, mà là trạng thái MẶC ĐỊNH
     * của mọi cluster mới khởi động trước khi có giao dịch battery đầu tiên.
     *
     * @param {Object|null} block
     * @param {string} nodeId
     * @returns {number} weight ∈ [0, 1]
     */
    _getWeightFromBlock(block, nodeId) {
        const snap = block?.weightSnapshot;
        if (!snap || Object.keys(snap).length === 0) return 1.0 / this.totalNodes;
        return snap[nodeId] ?? 0.0;
    }

    /**
     * Kiểm tra quorum PREPARE/COMMIT trên danh sách voter (đã lọc khớp digest).
     *
     * 2026-10-17: mặc định theo paper — quorum = 2f+1 phiếu khớp nhau (đếm số phiếu, không trọng số).
     *   Weighted quorum (PoC-BFT, ngưỡng WEIGHTED_QUORUM trên block.weightSnapshot) chỉ dùng khi bật
     *   POC_BFT.WEIGHTED_QUORUM_ENABLED. Lý do tắt mặc định: computeWeightsAtHeight chia trọng số theo
     *   ownerNodeId của pin — chủ pin không phải validator → mọi validator weight 0 (treo đồng thuận);
     *   1 validator sở hữu toàn bộ pin → weight 1.0 (một mình đạt quorum). Cần chốt công thức trước khi bật.
     * @param {string[]} voters
     * @returns {{ reached: boolean, label: string }}
     */
    _quorumCheck(voters) {
        if (POC_BFT.WEIGHTED_QUORUM_ENABLED) {
            const weightSum = voters.reduce((sum, nId) => sum + this._getWeightFromBlock(this.pendingBlock, nId), 0.0);
            const QUORUM = POC_BFT.WEIGHTED_QUORUM; // 2/3
            return { reached: weightSum >= QUORUM, label: `weightSum=${weightSum.toFixed(3)} (threshold=${QUORUM})` };
        }
        const required = this.quorum; // v3.1 (O-13): ⌈(n+f+1)/2⌉ (= 2f+1 khi n = 3f+1)
        return { reached: voters.length >= required, label: `votes=${voters.length} (required quorum=${required})` };
    }

    /**
     * Trả về consensus mode hiện tại.
     * @returns {'weighted_poc_bft'|'equal_weight_pbft'}
     */
    getConsensusMode() {
        // 2026-10-17: phản ánh cờ WEIGHTED_QUORUM_ENABLED (trước đây chỉ dựa vào có cooperationService hay không)
        return (this.cooperationService && POC_BFT.WEIGHTED_QUORUM_ENABLED) ? 'weighted_poc_bft' : 'equal_weight_pbft';
    }
}

module.exports = PBFTService;
