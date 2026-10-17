const fetch = require('node-fetch');
const EventEmitter = require('events');
const crypto = require('crypto');
const BroadcastService = require('../../interfaces/broadcastService');
const { logInfo, logError, logWarning, logDebug } = require('../../../../utils/logger');


// Sử dụng MESSAGE_TYPES từ BroadcastService interface
const { MESSAGE_TYPES } = BroadcastService;

/**
 * GossipService: Triển khai giao thức gossip với các tính năng nâng cao
 * - Message validation và retry mechanism
 * - Event-driven architecture
 * - Message types phân loại
 * - Heartbeat và peer health monitoring
 * 
 * Extends BroadcastService với performance tracking cho research
 */
class GossipService extends BroadcastService {
  constructor(nodes = [], options = {}) {
    super(nodes, options);

    this.options = {
      ...this.options,
      heartbeatInterval: options.heartbeatInterval || 30000,
      ...options
    };

    this.eventEmitter = new EventEmitter();
    // Option C 2026-08-29: peer-key readiness flag + deferred PBFT message queue.
    //    Until pbftNode calls markPeerKeysReady(true), all incoming PBFT_MESSAGE packets are
    //    buffered (max 200) instead of forwarded to PBFTService — which would otherwise drop
    //    them at verifyPayload because peerPublicKeys is still empty.
    this._peerKeysReady = false;
    this._deferredPbftMessages = [];
    this.messageHistory = new Map(); // Để tránh duplicate messages
    this.peerHealth = new Map(); // Theo dõi sức khỏe của peers
    this.heartbeatTimer = null;
    this._messageHistoryCleanupTimer = null; // Timer dọn dẹp messageHistory hết TTL (T3)
    this.isRunning = false;
    this.walletService = null; // Sẽ được inject từ bên ngoài
    this.selfUrl = options.selfUrl || null; // Full URL của node hiện tại (http://ip:port)
  }

  /**
   * Khởi động gossip service
   */
  async start() {
    if (this.isRunning) return;

    this.isRunning = true;
    this.startTime = Date.now();
    this.startHeartbeat();
    this._startMessageHistoryCleanup(); // T3: bắt đầu TTL cleanup

    // Sync blockchain với peers khi khởi động
    if (this.nodes.length > 0) {
      logInfo('🔄 GossipService: Syncing blockchain with peers...');
      await this.syncBlockchain();
    }

    this.eventEmitter.emit('started');
  }

  /**
   * Dừng gossip service
   */
  async stop() {
    if (!this.isRunning) return;

    this.isRunning = false;
    this.stopHeartbeat();
    this._stopMessageHistoryCleanup(); // T3: dừng TTL cleanup
    this.eventEmitter.emit('stopped');
  }

  /**
   * Cleanup hoàn toàn - gọi khi process kết thúc
   */
  async cleanup() {
    // Dừng service
    await this.stop();

    // Clear tất cả timers
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this._stopMessageHistoryCleanup(); // T3: đảm bảo cleanup timer đã dừng

    // Clear message history
    this.messageHistory.clear();

    // Remove tất cả event listeners
    this.eventEmitter.removeAllListeners();

    // Clear peer health
    this.peerHealth.clear();
  }

  // ════════════════════════════════════════════════════════════════════
  // T3 – messageHistory TTL Cleanup
  // ════════════════════════════════════════════════════════════════════

  /**
   * Bắt đầu timer dọn dẹp định kỳ các entries đã hết TTL trong messageHistory.
   * Tránh memory leak khi chạy lâu dài.
   * TTL được lấy từ this.options.messageTTL (mặc định 60000ms từ BroadcastService).
   */
  _startMessageHistoryCleanup() {
    this._stopMessageHistoryCleanup(); // tránh timer trùng
    const ttl = this.options.messageTTL || 60000;
    this._messageHistoryCleanupTimer = setInterval(() => {
      const now = Date.now();
      let removed = 0;
      for (const [id, entry] of this.messageHistory.entries()) {
        if (now - entry.timestamp > ttl) {
          this.messageHistory.delete(id);
          removed++;
        }
      }
      if (removed > 0) {
        logInfo(`[GossipService] messageHistory TTL cleanup: removed ${removed} expired entries, ${this.messageHistory.size} remaining`);
      }
    }, ttl);
  }

  /** Dừng cleanup timer */
  _stopMessageHistoryCleanup() {
    if (this._messageHistoryCleanupTimer) {
      clearInterval(this._messageHistoryCleanupTimer);
      this._messageHistoryCleanupTimer = null;
    }
  }

  /**
   * Gửi message tới toàn bộ peers với retry mechanism
   * @param {Object} message
   * @returns {Promise<void>}
   */
  async broadcast(message) {
    if (!this.isRunning) {
      throw new Error('GossipService chưa được khởi động');
    }

    // Validate message
    if (!this.validateMessage(message)) {
      throw new Error('Message không hợp lệ');
    }

    // Thêm metadata
    const enrichedMessage = this.enrichMessage(message);

    // Lưu vào history để tránh duplicate
    const messageId = this.generateMessageId(enrichedMessage);
    if (this.messageHistory.has(messageId)) {
      return;
    }

    this.messageHistory.set(messageId, {
      message: enrichedMessage,
      timestamp: Date.now()
    });

    // Gửi tới tất cả peers
    logInfo(`📤 GossipService: Sending ${message.type} to ${this.nodes.length} peers`);
    const promises = this.nodes.map(async peer => {
      return this.sendToPeer(peer, enrichedMessage);
    });

    const results = await Promise.allSettled(promises);

    // Log kết quả broadcast
    const successCount = results.filter(r => r.status === 'fulfilled').length;
    const failureCount = results.filter(r => r.status === 'rejected').length;
    logInfo(`📊 GossipService: Broadcast result - Success: ${successCount}, Failed: ${failureCount}`);



    this.eventEmitter.emit('broadcast', enrichedMessage);
  }

  /**
   * Gửi message tới một peer cụ thể với retry
   * @param {Object} peer
   * @param {Object} message
   * @returns {Promise<void>}
   */
  async broadcastTo(peer, message) {
    if (!this.isRunning) {
      throw new Error('GossipService chưa được khởi động');
    }

    const enrichedMessage = this.enrichMessage(message);
    await this.sendToPeer(peer, enrichedMessage);
  }

  /**
   * Gửi message tới peer với retry mechanism
   * @param {Object} peer
   * @param {Object} message
   * @returns {Promise<void>}
   */
  async sendToPeer(peer, message) {
    let attempts = 0;

    while (attempts < this.options.retryAttempts) {
      try {
        const response = await fetch(peer.url + '/gossip/receive', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Node-ID': this.getNodeId(),
            'X-Message-Type': message.type
          },
          body: JSON.stringify(message),
          timeout: 5000
        });

        if (response.ok) {
          this.updatePeerHealth(peer, true);
          return;
        } else {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
      } catch (error) {
        attempts++;
        this.updatePeerHealth(peer, false);

        if (attempts >= this.options.retryAttempts) {
          // Chỉ log cho lỗi thực sự, không log cho peer offline/timeout
          if (error.code !== 'ECONNREFUSED' && error.errno !== 'ECONNREFUSED' &&
            error.code !== 'ETIMEDOUT' && error.errno !== 'ETIMEDOUT') {
            // Lỗi thực sự - log chi tiết
            logError(`❌ Gossip tới ${peer.url} thất bại sau ${attempts} lần thử:`, error.message);
            logError('Chi tiết lỗi:', error);
            this.eventEmitter.emit('peer_failed', peer, error);
          } else {
            // Peer offline/timeout - chỉ emit event, không log
            if (error.code === 'ECONNREFUSED' || error.errno === 'ECONNREFUSED') {
              this.eventEmitter.emit('peer_offline', peer, error);
            } else if (error.code === 'ETIMEDOUT' || error.errno === 'ETIMEDOUT') {
              this.eventEmitter.emit('peer_timeout', peer, error);
            }
          }
        } else {
          // Không log retry để tránh spam log
          await this.delay(this.options.retryDelay * attempts);
        }
      }
    }
  }

  /**
   * Xử lý khi nhận message từ peer khác
   * @param {Object} message
   */
  async receive(message) {
    try {
      // Validate message
      if (!this.validateMessage(message)) {
        logError('Nhận message không hợp lệ:', message);
        return;
      }

      // Kiểm tra duplicate
      const messageId = this.generateMessageId(message);
      if (this.messageHistory.has(messageId)) {
        // Demoted debug-level: gossip echo hop is EXPECTED behavior with
        // full-mesh fan-out. Set LOG_LEVEL=debug to see per-dedup detail.
        if (process.env.LOG_LEVEL === 'debug') {
          logDebug(`[gossip] echo dedup ${messageId}`);
        }
        return;
      }

      // Lưu message
      this.messageHistory.set(messageId, {
        message,
        timestamp: Date.now()
      });



      // Xử lý theo loại message
      await this.handleMessageByType(message);

      // Forward message tới các peer khác (gossip protocol)
      await this.forwardMessage(message);

      this.eventEmitter.emit('message_received', message);

    } catch (error) {
      logError('Lỗi xử lý message:', error);
      this.eventEmitter.emit('message_error', message, error);
    }
  }

  /**
   * Xử lý message theo loại
   * @param {Object} message
   */
  async handleMessageByType(message) {
    switch (message.type) {
      case MESSAGE_TYPES.NEW_BLOCK:
        await this.handleNewBlock(message.data);
        break;
      case MESSAGE_TYPES.NEW_TRANSACTION:
        await this.handleNewTransaction(message.data);
        break;
      case MESSAGE_TYPES.BLOCK_REQUEST:
        await this.handleBlockRequest(message.data);
        break;
      case MESSAGE_TYPES.BLOCK_RESPONSE:
        await this.handleBlockResponse(message.data);
        break;
      case MESSAGE_TYPES.PEER_DISCOVERY:
        await this.handlePeerDiscovery(message.data);
        break;
      case MESSAGE_TYPES.PEER_ANNOUNCEMENT:
        await this.handlePeerAnnouncement(message.data);
        break;
      case MESSAGE_TYPES.CHAIN_SYNC:
        await this.handleChainSync(message.data);
        break;
      case MESSAGE_TYPES.HEARTBEAT:
        await this.handleHeartbeat(message.data);
        break;
      case MESSAGE_TYPES.PBFT_MESSAGE:
        // PBFT consensus messages (PRE-PREPARE/PREPARE/COMMIT/VIEW-CHANGE).
        // GossipService không xử lý nội dung — chỉ emit event.
        // PBFTNode.setupGossipListeners() đã đăng ký handler 'PBFT_MESSAGE'.
        // Option C 2026-08-29: defer dispatch if peer pubkeys not yet loaded.
        if (!this._peerKeysReady) {
          if (this._deferredPbftMessages.length < 200) {
            this._deferredPbftMessages.push(message);
            logInfo(`[GossipService] DEFER PBFT_MESSAGE from ${message.senderId} waiting for peer pubkeys (queue=${this._deferredPbftMessages.length})`);
          } else {
            logWarning(`[GossipService] DEFER queue full (200), dropping PBFT_MESSAGE from ${message.senderId}`);
          }
          break;
        }
        logInfo(`[GossipService] PBFT_MESSAGE from ${message.senderId}, forwarding to node handler`);
        this.eventEmitter.emit('PBFT_MESSAGE', message);
        break;

      // 2026-10-17 (E4): bỏ case MESSAGE_TYPES.PBFT_MESSAGE_DEFERRED_FLUSH — hằng số này không
      // được định nghĩa trong broadcastService.js nên nhánh đó không bao giờ chạy. Hàng đợi
      // PBFT bị hoãn được xả trực tiếp trong markPeerKeysReady().
      default:
        logWarning('Không biết loại message:', message.type);
    }
  }

  /**
   * Xử lý block mới
   * @param {Object} blockData
   */
  async handleNewBlock(blockData) {
    logInfo(`🆕 GossipService: Received new block ${blockData.hash?.substring(0, 20)}... (height: ${blockData.index})`);
    logInfo(`📊 Block contains ${blockData.transactions?.length || 0} transactions`);
    // Emit event để node xử lý
    this.eventEmitter.emit('new_block', blockData);
  }

  /**
   * Xử lý transaction mới
   * @param {Object} transactionData
   */
  async handleNewTransaction(transactionData) {
    logInfo('🌐 GossipService: Received new transaction:', transactionData.hash);

    if (this.walletService) {
      // Xử lý transaction với wallet service
      const result = await this.walletService.handleIncomingTransaction(transactionData);
      if (result.success) {
        logInfo('✅ GossipService: Transaction processed successfully');
      } else {
        logError('❌ GossipService: Transaction processing failed:', result.error);
      }
    } else {
      logWarning('⚠️  GossipService: No wallet service available');
    }

    this.eventEmitter.emit('new_transaction', transactionData);
  }

  /**
   * Set wallet service để xử lý transactions
   * @param {WalletService} walletService
   */
  setWalletService(walletService) {
    this.walletService = walletService;
    logInfo('🔗 GossipService: WalletService connected');
  }

  /**
   * Sync blockchain và mempool với peers
   */
  async syncBlockchain() {
    if (this.nodes.length === 0) {
      logInfo('⚠️  GossipService: No peers available for blockchain sync');
      return;
    }

    logInfo(`🔄 GossipService: Syncing blockchain and mempool with ${this.nodes.length} peers...`);

    for (const peer of this.nodes) {
      try {
        // Sync blockchain info
        const blockchainResponse = await fetch(`${peer.url}/blockchain/info`);
        const blockchainData = await blockchainResponse.json();

        if (blockchainData.success && blockchainData.blockchain) {
          logInfo(`📊 Peer ${peer.url}: ${blockchainData.blockchain.totalBlocks} blocks, last hash: ${blockchainData.blockchain.lastBlockHash?.substring(0, 20)}...`);

          // Emit event để node có thể xử lý sync
          this.eventEmitter.emit('blockchain_sync_request', {
            peer: peer,
            blockchainInfo: blockchainData.blockchain
          });
        }

        // Sync mempool
        const mempoolResponse = await fetch(`${peer.url}/mempool`);
        const mempoolData = await mempoolResponse.json();

        if (mempoolData.success && mempoolData.mempool) {
          const txCount = mempoolData.mempool.transactions ? Object.keys(mempoolData.mempool.transactions).length : 0;
          logInfo(`📦 Peer ${peer.url}: ${txCount} transactions in mempool`);

          // Emit event để node có thể sync mempool
          this.eventEmitter.emit('mempool_sync_request', {
            peer: peer,
            mempoolInfo: mempoolData.mempool
          });
        }
      } catch (error) {
        // Chỉ log cho lỗi thực sự, không log cho peer offline
        if (error.code !== 'ECONNREFUSED' && error.errno !== 'ECONNREFUSED') {
          logError(`❌ Sync failed with peer ${peer.url}:`, error.message);
        }
      }
    }
  }

  /**
   * Gửi PEER_ANNOUNCEMENT của chính mình cho một peer cụ thể
   * Điều này đảm bảo peer mới biết về node hiện tại (Full Mesh Network)
   */
  async announceSelfToPeer(targetPeer) {
    try {
      // Tạo thông tin node hiện tại
      const selfInfo = {
        nodeId: this.getNodeId(),
        url: this.selfUrl || `http://localhost:${process.env.PORT || 3000}`,
        type: 'regular',
        capabilities: ['wallet', 'transaction_processing', 'blockchain_sync']
      };

      // Tạo PEER_ANNOUNCEMENT message
      const message = {
        type: 'PEER_ANNOUNCEMENT',
        data: {
          peer: selfInfo,
          timestamp: Date.now()
        },
        timestamp: Date.now(),
        senderId: this.getNodeId()
      };

      // Gửi trực tiếp đến peer mới (không qua broadcast để tránh loop)
      await fetch(targetPeer.url + '/gossip/receive', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Node-ID': this.getNodeId(),
          'X-Message-Type': 'PEER_ANNOUNCEMENT'
        },
        body: JSON.stringify(message)
      });

      logInfo(`📢 GossipService: Announced self to new peer ${targetPeer.nodeId}`);
    } catch (error) {
      // Chỉ log cho lỗi thực sự, không log cho peer offline
      if (error.code !== 'ECONNREFUSED' && error.errno !== 'ECONNREFUSED') {
        logError(`❌ Failed to announce self to peer ${targetPeer.nodeId}:`, error.message);
      }
    }
  }

  /**
   * Xử lý yêu cầu block
   * @param {Object} requestData
   */
  async handleBlockRequest(requestData) {
    logInfo('Nhận yêu cầu block:', requestData);
    // TODO: Gửi block theo yêu cầu
    this.eventEmitter.emit('block_request', requestData);
  }

  /**
   * Xử lý phản hồi block
   * @param {Object} responseData
   */
  async handleBlockResponse(responseData) {
    logInfo('Nhận phản hồi block:', responseData);
    // TODO: Xử lý block nhận được
    this.eventEmitter.emit('block_response', responseData);
  }

  /**
   * Xử lý khám phá peer
   * @param {Object} discoveryData
   */
  async handlePeerDiscovery(discoveryData) {
    logInfo('Nhận thông tin peer mới:', discoveryData);
    if (discoveryData.peers) {
      discoveryData.peers.forEach(peer => {
        this.addPeer(peer);
      });
    }
    this.eventEmitter.emit('peer_discovered', discoveryData);
  }

  /**
   * Xử lý thông báo peer mới
   * @param {Object} announcementData
   */
  async handlePeerAnnouncement(announcementData) {
    logInfo('🌐 GossipService: Received peer announcement:', announcementData.peer?.nodeId);

    if (announcementData.peer) {
      const peer = announcementData.peer;

      // Kiểm tra xem peer đã tồn tại chưa
      const existingPeer = this.nodes.find(p => p.nodeId === peer.nodeId || p.url === peer.url);
      if (!existingPeer) {
        // Thêm peer mới
        this.addPeer(peer);
        logInfo(`✅ GossipService: Added new peer: ${peer.nodeId} (${peer.type})`);
        logInfo(`📊 GossipService: Total peers: ${this.nodes.length}`);

        // Emit event để các component khác có thể xử lý
        this.eventEmitter.emit('peer_announced', peer);

        // **QUAN TRỌNG: Gửi lại PEER_ANNOUNCEMENT của chính mình cho peer mới**
        // Điều này đảm bảo peer mới biết tất cả các node khác (Full Mesh)
        // Chỉ gửi nếu không phải là mining node (để tránh vòng lặp)
        if (peer.type !== 'mining') {
          await this.announceSelfToPeer(peer);
        }
      } else {
        logInfo(`ℹ️  GossipService: Peer ${peer.nodeId} already exists`);
      }
    }
  }

  /**
   * Xử lý đồng bộ chuỗi
   * @param {Object} syncData
   */
  async handleChainSync(syncData) {
    logInfo('Nhận yêu cầu đồng bộ chuỗi:', syncData);
    // TODO: Xử lý đồng bộ blockchain
    this.eventEmitter.emit('chain_sync', syncData);
  }

  /**
   * Xử lý heartbeat
   * @param {Object} heartbeatData
   */
  async handleHeartbeat(heartbeatData) {
    logInfo('Nhận heartbeat từ:', heartbeatData.nodeId);
    this.eventEmitter.emit('heartbeat', heartbeatData);
  }

  /**
   * Forward message tới các peer khác (trừ sender)
   * @param {Object} message
   */
  async forwardMessage(message) {
    const senderId = message.senderId;
    // Forward tới tất cả peers (trừ sender)
    let forwardPeers = this.nodes.filter(peer => {
      // Skip nếu peer có nodeId trùng với senderId
      if (peer.nodeId && peer.nodeId === senderId) return false;
      // Skip nếu peer có url trùng với selfUrl (node hiện tại)
      if (peer.url && this.selfUrl && peer.url === this.selfUrl) return false;
      return true;
    });

    // Forward fan-out limiter: instead of broadcasting to ALL N-1 peers,
    // pick a small random subset to bound echo count. Default 2 (configurable
    // via GOSSIP_FANOUT env). Full-mesh N=4 produces k*(k-1) = 12 echoes per
    // send; k=2 produces <= 6. Dedup at receiver still ensures correctness.
    const fanoutRaw = process.env.GOSSIP_FANOUT;
    const fanout = Math.max(1, parseInt(fanoutRaw, 10) || 2);
    if (forwardPeers.length > fanout) {
      // Deterministic shuffle by messageId to keep behavior reproducible
      // 2026-10-17 fix: seed từ message ID (chuỗi). Trước đây dùng message.timestamp (số) nên
      // seedStr.length = undefined → vòng lặp không chạy → seed luôn 0 → mọi thông điệp
      // đều chọn cùng một tập k peer.
      const seedStr = String(message.messageId || this.generateMessageId(message));
      let seed = 0;
      for (let i = 0; i < seedStr.length; i++) seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
      const shuffled = [...forwardPeers];
      for (let i = shuffled.length - 1; i > 0; i--) {
        seed = (seed * 1103515245 + 12345) >>> 0;
        const j = seed % (i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      forwardPeers = shuffled.slice(0, fanout);
    }

    // Chỉ log forwarding cho các message quan trọng
    if (message.type !== 'HEARTBEAT') {
      logInfo(`🌐 GossipService: Forwarding ${message.type} to ${forwardPeers.length} peers`);
    }

    const promises = forwardPeers.map(async peer => {
      try {
        await fetch(peer.url + '/gossip/receive', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Node-ID': this.getNodeId(),
            'X-Message-Type': message.type
          },
          body: JSON.stringify(message)
        });
        // Chỉ log success cho các message quan trọng, không log cho HEARTBEAT
        if (message.type !== 'HEARTBEAT') {
          logInfo(`✅ Forwarded ${message.type} to ${peer.url}`);
        }
      } catch (error) {
        // Chỉ log cho lỗi thực sự, không log cho peer offline
        if (error.code !== 'ECONNREFUSED' && error.errno !== 'ECONNREFUSED') {
          logError(`❌ Forward message tới ${peer.url} thất bại:`, error.message);
        }
      }
    });

    await Promise.allSettled(promises);
  }

  /**
   * 🏗️ SUPPORT FUNCTION: Tạo message với format chuẩn
   * @param {string} type Loại message
   * @param {Object} data Dữ liệu message
   * @returns {Object} Message object
   */
  createMessage(type, data) {
    // Validate message type
    if (!BroadcastService.isValidMessageType(type)) {
      throw new Error(`Invalid message type: ${type}`);
    }

    return {
      type,
      data,
      timestamp: Date.now(),
      senderId: this.getNodeId()
    };
  }

  /**
   * Gửi block mới (convenience method)
   * @param {Object} block Block object
   * @returns {Promise<void>}
   */
  async broadcastNewBlock(block) {
    logInfo(`📢 GossipService: Broadcasting new block ${block.hash?.substring(0, 20)}... to ${this.nodes.length} peers`);
    const message = this.createMessage(MESSAGE_TYPES.NEW_BLOCK, block);
    await this.broadcast(message);
    logInfo(`✅ GossipService: Block broadcast completed`);
  }

  /**
   * Gửi transaction mới (convenience method)
   * @param {Object} transaction Transaction object
   * @returns {Promise<void>}
   */
  async broadcastNewTransaction(transaction) {
    const message = this.createMessage(MESSAGE_TYPES.NEW_TRANSACTION, transaction);
    await this.broadcast(message);
  }

  /**
   * Gửi heartbeat (convenience method)
   * @returns {Promise<void>}
   */
  async sendHeartbeat() {
    const message = this.createMessage(MESSAGE_TYPES.HEARTBEAT, {
      nodeId: this.getNodeId(),
      timestamp: Date.now()
    });

    await this.broadcast(message);
  }

  /**
   * Thêm peer mới
   * @param {Object} peer
   */
  addPeer(peer) {
    if (!this.nodes.find(p => p.url === peer.url)) {
      if (this.nodes.length >= this.options.maxPeers) {
        return;
      }

      this.nodes.push(peer);
      this.peerHealth.set(peer.url, { healthy: true, lastSeen: Date.now() });
      this.eventEmitter.emit('peer_added', peer);
    }
  }

  /**
   * Xoá peer
   * @param {Object} peer
   */
  removePeer(peer) {
    this.nodes = this.nodes.filter(p => p.url !== peer.url);
    this.peerHealth.delete(peer.url);
    this.eventEmitter.emit('peer_removed', peer);
  }

  /**
   * Lấy danh sách peers
   * @returns {Array}
   */
  getPeers() {
    return this.nodes;
  }

  /**
   * Lấy thông tin sức khỏe của peers
   * @returns {Map}
   */
  getPeerHealth() {
    return this.peerHealth;
  }

  /**
   * Cập nhật sức khỏe của peer
   * @param {Object} peer
   * @param {boolean} healthy
   */
  updatePeerHealth(peer, healthy) {
    const health = this.peerHealth.get(peer.url) || { healthy: true, lastSeen: Date.now() };
    health.healthy = healthy;
    health.lastSeen = Date.now();
    this.peerHealth.set(peer.url, health);
  }

  /**
   * Khởi động heartbeat
   */
  startHeartbeat() {
    this.heartbeatTimer = setInterval(async () => {
      if (this.isRunning) {
        await this.sendHeartbeat();
      }
    }, this.options.heartbeatInterval);
  }

  /**
   * Dừng heartbeat
   */
  stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  /**
   * Dọn dẹp message history cũ
   */
  cleanupMessageHistory() {
    const now = Date.now();
    for (const [messageId, data] of this.messageHistory.entries()) {
      if (now - data.timestamp > this.options.messageTTL) {
        this.messageHistory.delete(messageId);
      }
    }
  }

  /**
   * 🏗️ SUPPORT FUNCTION: Validate message format
   * @param {Object} message Message cần validate
   * @returns {boolean} True nếu message hợp lệ
   */
  validateMessage(message) {
    if (!message || typeof message !== 'object') {
      return false;
    }

    // Kiểm tra các trường bắt buộc
    if (!message.type || !message.data || !message.timestamp || !message.senderId) {
      return false;
    }

    // Validate message type
    if (!BroadcastService.isValidMessageType(message.type)) {
      return false;
    }

    return true;
  }

  /**
   * Enrich message với metadata
   * @param {Object} message
   * @returns {Object}
   */
  enrichMessage(message) {
    return {
      ...message,
      nodeId: this.getNodeId(),
      timestamp: Date.now()
    };
  }

  /**
   * Tạo message ID
   * @param {Object} message
   * @returns {string}
   */
  generateMessageId(message) {
    // Content-derived ID (sha256 of canonical payload). Dedup across gossip
    // echo hops: same logical message arriving from multiple peers shares
    // one ID, so receivers stop re-processing and stop spamming the log.
    // Timestamp intentionally excluded because gossip re-broadcasts preserve
    // the original timestamp but nodes used to log "Đã nhận message trước đó"
    // once per peer hop (heartbeat 2s × 4 nodes × 3 echo = 36 lines/min).
    try {
      const canonical = JSON.stringify({
        t: message.type,
        s: message.senderId,
        // For PBFT_MESSAGE / HEARTBEAT, the inner `data` carries the stable
        // identity (view/sequence/blockHash for PBFT, view/sequence/timestamp
        // for HEARTBEAT). Excluding outer `timestamp` ensures echoes dedup.
        d: message.data && typeof message.data === 'object' ? message.data : null
      });
      const hash = crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
      return `${message.type}_${message.senderId}_${hash}`;
    } catch (_) {
      // Fallback if hashing throws (e.g., circular refs) - keep legacy ID
      return `${message.type}_${message.senderId}_${message.timestamp}`;
    }
  }

  /**
   * Lấy Node ID
   * @returns {string}
   */
  getNodeId() {
    return process.env.NODE_ID || 'node-' + Math.random().toString(36).substr(2, 9);
  }

  /**
   * Delay helper
   * @param {number} ms
   * @returns {Promise}
   */
  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Event emitter methods
   */
  on(event, handler) {
    this.eventEmitter.on(event, handler);
  }

  off(event, handler) {
    this.eventEmitter.off(event, handler);
  }

  /**
   * Lấy thông tin trạng thái service
   * @returns {Object} Status object
   */
  getStatus() {
    return {
      isRunning: this.isRunning,
      nodeId: this.getNodeId(),
      peersCount: this.getPeers().length,
      messageHistorySize: this.messageHistory.size,
      peerHealth: Object.fromEntries(this.getPeerHealth()),
      options: this.options,
      uptime: this.isRunning ? Date.now() - (this.startTime || Date.now()) : 0
    };
  }

  /**
   * Connect method (không cần thiết cho HTTP)
   */
  async connect() {
    await this.start();
  }

  /**
   * Disconnect method
   */
  async disconnect() {
    await this.stop();
  }

  /**
   * Kiểm tra trạng thái kết nối
   */
  isConnected() {
    return this.isRunning;
  }

  /**
   * Đóng service
   */
  async close() {
    await this.stop();
    this.eventEmitter.removeAllListeners();
  }

  /**
   * Option C 2026-08-29: callers (pbftNode) invoke after peer pubkeys loaded.
   * Flushes any PBFT_MESSAGE that arrived during the boot-time key-exchange grace window.
   */
  markPeerKeysReady(isReady = true) {
    // Sticky mutex: once marked ready, ignore further calls. Without this, pbftNode firing every
    //   2s retry cycle logs silly "no deferred to flush" lines and masks the actual problem of
    //   keys not loaded. After this fix, markPeerKeysReady(true) is a no-op if already true.
    if (isReady && this._peerKeysReady) {
      return;  // already ready, no-op
    }
    this._peerKeysReady = !!isReady;
    if (this._peerKeysReady && this._deferredPbftMessages.length > 0) {
      const queue = this._deferredPbftMessages.slice();
      this._deferredPbftMessages = [];
      for (const m of queue) this.eventEmitter.emit('PBFT_MESSAGE', m);
      logInfo(`[GossipService] markPeerKeysReady(true): flushed ${queue.length} deferred PBFT_MESSAGE(s)`);
    } else if (this._peerKeysReady) {
      logInfo(`[GossipService] markPeerKeysReady(true): no deferred PBFT_MESSAGE to flush`);
    }
  }




}

// Export constants từ interface
GossipService.MESSAGE_TYPES = MESSAGE_TYPES;

module.exports = GossipService;
