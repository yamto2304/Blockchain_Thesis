const fetch = require('node-fetch');
const EventEmitter = require('events');
const BroadcastService = require('../../interfaces/broadcastService');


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
    this.messageHistory = new Map(); // Để tránh duplicate messages
    this.peerHealth = new Map(); // Theo dõi sức khỏe của peers
    this.heartbeatTimer = null;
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
    
    // Sync blockchain với peers khi khởi động
    if (this.nodes.length > 0) {
      console.log('🔄 GossipService: Syncing blockchain with peers...');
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
    
    // Clear message history
    this.messageHistory.clear();
    
    // Remove tất cả event listeners
    this.eventEmitter.removeAllListeners();
    
    // Clear peer health
    this.peerHealth.clear();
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
    console.log(`📤 GossipService: Sending ${message.type} to ${this.nodes.length} peers`);
    const promises = this.nodes.map(async peer => {
      return this.sendToPeer(peer, enrichedMessage);
    });

    const results = await Promise.allSettled(promises);
    
    // Log kết quả broadcast
    const successCount = results.filter(r => r.status === 'fulfilled').length;
    const failureCount = results.filter(r => r.status === 'rejected').length;
    console.log(`📊 GossipService: Broadcast result - Success: ${successCount}, Failed: ${failureCount}`);
    

    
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
            console.error(`❌ Gossip tới ${peer.url} thất bại sau ${attempts} lần thử:`, error.message);
            console.error('Chi tiết lỗi:', error);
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
        console.error('Nhận message không hợp lệ:', message);
        return;
      }

      // Kiểm tra duplicate
      const messageId = this.generateMessageId(message);
      if (this.messageHistory.has(messageId)) {
        console.log('Đã nhận message trước đó:', messageId);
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
      console.error('Lỗi xử lý message:', error);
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
      default:
        console.warn('Không biết loại message:', message.type);
    }
  }

  /**
   * Xử lý block mới
   * @param {Object} blockData
   */
  async handleNewBlock(blockData) {
    console.log(`🆕 GossipService: Received new block ${blockData.hash?.substring(0, 20)}... (height: ${blockData.index})`);
    console.log(`📊 Block contains ${blockData.transactions?.length || 0} transactions`);
    // Emit event để node xử lý
    this.eventEmitter.emit('new_block', blockData);
  }

  /**
   * Xử lý transaction mới
   * @param {Object} transactionData
   */
  async handleNewTransaction(transactionData) {
    console.log('🌐 GossipService: Received new transaction:', transactionData.hash);
    
    if (this.walletService) {
      // Xử lý transaction với wallet service
      const result = await this.walletService.handleIncomingTransaction(transactionData);
      if (result.success) {
        console.log('✅ GossipService: Transaction processed successfully');
      } else {
        console.error('❌ GossipService: Transaction processing failed:', result.error);
      }
    } else {
      console.warn('⚠️  GossipService: No wallet service available');
    }
    
    this.eventEmitter.emit('new_transaction', transactionData);
  }

  /**
   * Set wallet service để xử lý transactions
   * @param {WalletService} walletService
   */
  setWalletService(walletService) {
    this.walletService = walletService;
    console.log('🔗 GossipService: WalletService connected');
  }

  /**
   * Sync blockchain và mempool với peers
   */
  async syncBlockchain() {
    if (this.nodes.length === 0) {
      console.log('⚠️  GossipService: No peers available for blockchain sync');
      return;
    }

    console.log(`🔄 GossipService: Syncing blockchain and mempool with ${this.nodes.length} peers...`);
    
    for (const peer of this.nodes) {
      try {
        // Sync blockchain info
        const blockchainResponse = await fetch(`${peer.url}/blockchain/info`);
        const blockchainData = await blockchainResponse.json();
        
        if (blockchainData.success && blockchainData.blockchain) {
          console.log(`📊 Peer ${peer.url}: ${blockchainData.blockchain.totalBlocks} blocks, last hash: ${blockchainData.blockchain.lastBlockHash?.substring(0, 20)}...`);
          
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
          console.log(`📦 Peer ${peer.url}: ${txCount} transactions in mempool`);
          
          // Emit event để node có thể sync mempool
          this.eventEmitter.emit('mempool_sync_request', {
            peer: peer,
            mempoolInfo: mempoolData.mempool
          });
        }
      } catch (error) {
        // Chỉ log cho lỗi thực sự, không log cho peer offline
        if (error.code !== 'ECONNREFUSED' && error.errno !== 'ECONNREFUSED') {
          console.error(`❌ Sync failed with peer ${peer.url}:`, error.message);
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

      console.log(`📢 GossipService: Announced self to new peer ${targetPeer.nodeId}`);
    } catch (error) {
      // Chỉ log cho lỗi thực sự, không log cho peer offline
      if (error.code !== 'ECONNREFUSED' && error.errno !== 'ECONNREFUSED') {
        console.error(`❌ Failed to announce self to peer ${targetPeer.nodeId}:`, error.message);
      }
    }
  }

  /**
   * Xử lý yêu cầu block
   * @param {Object} requestData
   */
  async handleBlockRequest(requestData) {
    console.log('Nhận yêu cầu block:', requestData);
    // TODO: Gửi block theo yêu cầu
    this.eventEmitter.emit('block_request', requestData);
  }

  /**
   * Xử lý phản hồi block
   * @param {Object} responseData
   */
  async handleBlockResponse(responseData) {
    console.log('Nhận phản hồi block:', responseData);
    // TODO: Xử lý block nhận được
    this.eventEmitter.emit('block_response', responseData);
  }

  /**
   * Xử lý khám phá peer
   * @param {Object} discoveryData
   */
  async handlePeerDiscovery(discoveryData) {
    console.log('Nhận thông tin peer mới:', discoveryData);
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
    console.log('🌐 GossipService: Received peer announcement:', announcementData.peer?.nodeId);
    
    if (announcementData.peer) {
      const peer = announcementData.peer;
      
      // Kiểm tra xem peer đã tồn tại chưa
      const existingPeer = this.nodes.find(p => p.nodeId === peer.nodeId || p.url === peer.url);
      if (!existingPeer) {
        // Thêm peer mới
        this.addPeer(peer);
        console.log(`✅ GossipService: Added new peer: ${peer.nodeId} (${peer.type})`);
        console.log(`📊 GossipService: Total peers: ${this.nodes.length}`);
        
        // Emit event để các component khác có thể xử lý
        this.eventEmitter.emit('peer_announced', peer);
        
        // **QUAN TRỌNG: Gửi lại PEER_ANNOUNCEMENT của chính mình cho peer mới**
        // Điều này đảm bảo peer mới biết tất cả các node khác (Full Mesh)
        // Chỉ gửi nếu không phải là mining node (để tránh vòng lặp)
        if (peer.type !== 'mining') {
          await this.announceSelfToPeer(peer);
        }
      } else {
        console.log(`ℹ️  GossipService: Peer ${peer.nodeId} already exists`);
      }
    }
  }

  /**
   * Xử lý đồng bộ chuỗi
   * @param {Object} syncData
   */
  async handleChainSync(syncData) {
    console.log('Nhận yêu cầu đồng bộ chuỗi:', syncData);
    // TODO: Xử lý đồng bộ blockchain
    this.eventEmitter.emit('chain_sync', syncData);
  }

  /**
   * Xử lý heartbeat
   * @param {Object} heartbeatData
   */
  async handleHeartbeat(heartbeatData) {
    console.log('Nhận heartbeat từ:', heartbeatData.nodeId);
    this.eventEmitter.emit('heartbeat', heartbeatData);
  }

  /**
   * Forward message tới các peer khác (trừ sender)
   * @param {Object} message
   */
  async forwardMessage(message) {
    const senderId = message.senderId;
    // Forward tới tất cả peers (trừ sender)
    const forwardPeers = this.nodes.filter(peer => {
      // Skip nếu peer có nodeId trùng với senderId
      if (peer.nodeId && peer.nodeId === senderId) return false;
      // Skip nếu peer có url trùng với selfUrl (node hiện tại)
      if (peer.url && this.selfUrl && peer.url === this.selfUrl) return false;
      return true;
    });
    
    // Chỉ log forwarding cho các message quan trọng
    if (message.type !== 'HEARTBEAT') {
      console.log(`🌐 GossipService: Forwarding ${message.type} to ${forwardPeers.length} peers`);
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
          console.log(`✅ Forwarded ${message.type} to ${peer.url}`);
        }
      } catch (error) {
        // Chỉ log cho lỗi thực sự, không log cho peer offline
        if (error.code !== 'ECONNREFUSED' && error.errno !== 'ECONNREFUSED') {
          console.error(`❌ Forward message tới ${peer.url} thất bại:`, error.message);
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
    console.log(`📢 GossipService: Broadcasting new block ${block.hash?.substring(0, 20)}... to ${this.nodes.length} peers`);
    const message = this.createMessage(MESSAGE_TYPES.NEW_BLOCK, block);
    await this.broadcast(message);
    console.log(`✅ GossipService: Block broadcast completed`);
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
    return `${message.type}_${message.senderId}_${message.timestamp}`;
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




}

// Export constants từ interface
GossipService.MESSAGE_TYPES = MESSAGE_TYPES;

module.exports = GossipService;
