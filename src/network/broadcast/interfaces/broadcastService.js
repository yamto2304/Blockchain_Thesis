/**
 * Common Message Types cho tất cả Broadcast Services
 * Các message types này được sử dụng trong toàn bộ blockchain network
 */
const MESSAGE_TYPES = {
  // Blockchain Core Messages
  NEW_BLOCK: 'NEW_BLOCK',                    // Block mới được tạo
  NEW_TRANSACTION: 'NEW_TRANSACTION',        // Transaction mới
  BLOCK_REQUEST: 'BLOCK_REQUEST',            // Yêu cầu block từ peer
  BLOCK_RESPONSE: 'BLOCK_RESPONSE',          // Phản hồi với block được yêu cầu
  CHAIN_SYNC_REQUEST: 'CHAIN_SYNC_REQUEST',  // Yêu cầu đồng bộ blockchain
  CHAIN_SYNC_RESPONSE: 'CHAIN_SYNC_RESPONSE', // Phản hồi đồng bộ blockchain

  // Network Management Messages
  PEER_DISCOVERY: 'PEER_DISCOVERY',         // Khám phá peer mới
  PEER_ANNOUNCEMENT: 'PEER_ANNOUNCEMENT',   // Thông báo peer mới
  PEER_LEAVE: 'PEER_LEAVE',                 // Thông báo peer rời mạng
  HEARTBEAT: 'HEARTBEAT',                   // Kiểm tra sức khỏe peer

  // Mining Messages
  MINING_REQUEST: 'MINING_REQUEST',          // Yêu cầu mining
  MINING_RESPONSE: 'MINING_RESPONSE',        // Phản hồi mining
  DIFFICULTY_ADJUSTMENT: 'DIFFICULTY_ADJUSTMENT', // Điều chỉnh độ khó

  // Consensus Messages
  CONSENSUS_VOTE: 'CONSENSUS_VOTE',          // Vote trong consensus
  CONSENSUS_PROPOSAL: 'CONSENSUS_PROPOSAL',  // Proposal trong consensus
  CONSENSUS_FINALIZE: 'CONSENSUS_FINALIZE',  // Finalize consensus

  // Custom Messages (cho extension)
  CUSTOM: 'CUSTOM',                         // Message tùy chỉnh

  // === PBFT Consensus Messages ===
  // Dùng bởi PBFTNode._broadcastPBFTMessage() để lan truyền consensus messages qua Gossip.
  // Phải được đăng ký ở đây để validateMessage() không reject chúng.
  PBFT_MESSAGE: 'PBFT_MESSAGE',              // Bao gồm PRE-PREPARE/PREPARE/COMMIT/VIEW-CHANGE

  // CHAIN_SYNC alias (GossipService.handleMessageByType dùng MESSAGE_TYPES.CHAIN_SYNC)
  CHAIN_SYNC: 'CHAIN_SYNC'                  // Đồng bộ chain (alias cho CHAIN_SYNC_REQUEST)
};

/**
 * Interface cho các service lan truyền thông tin trong blockchain network.
 * Tập trung vào chức năng chính: lan truyền message từ một node đến tất cả peers.
 * 
 * Có thể extend để thêm performance evaluation cho research purposes.
 */
class BroadcastService {
  /**
   * @param {Array} nodes Danh sách peer ban đầu (mỗi peer: {url, id, ...})
   * @param {Object} options Cấu hình cho service
   */
  constructor(nodes = [], options = {}) {
    this.nodes = nodes;
    this.options = {
      retryAttempts: options.retryAttempts || 3,
      retryDelay: options.retryDelay || 1000,
      messageTTL: options.messageTTL || 60000,
      maxPeers: options.maxPeers || 50,
      ...options
    };
  }

  /**
   * 🎯 CORE FUNCTION: Gửi message tới toàn bộ peers
   * @param {Object} message Thông điệp cần broadcast
   * @returns {Promise<void>}
   */
  async broadcast(message) {
    throw new Error('broadcast(message) phải được implement ở subclass');
  }

  /**
   * 🎯 CORE FUNCTION: Gửi message tới một peer cụ thể
   * @param {Object} peer Peer nhận message
   * @param {Object} message Thông điệp cần gửi
   * @returns {Promise<void>}
   */
  async broadcastTo(peer, message) {
    throw new Error('broadcastTo(peer, message) phải được implement ở subclass');
  }

  /**
   * 🎯 CORE FUNCTION: Xử lý khi nhận message từ peer khác
   * @param {Object} message Thông điệp nhận được
   * @returns {Promise<void>}
   */
  async receive(message) {
    throw new Error('receive(message) phải được implement ở subclass');
  }

  /**
   * 🏗️ SUPPORT FUNCTION: Tạo message với format chuẩn
   * @param {string} type Loại message
   * @param {Object} data Dữ liệu message
   * @returns {Object} Message object
   */
  createMessage(type, data) {
    throw new Error('createMessage(type, data) phải được implement ở subclass');
  }

  /**
   * 🏗️ SUPPORT FUNCTION: Validate message format
   * @param {Object} message Message cần validate
   * @returns {boolean} True nếu message hợp lệ
   */
  validateMessage(message) {
    throw new Error('validateMessage(message) phải được implement ở subclass');
  }

  /**
   * 👥 PEER MANAGEMENT: Thêm peer mới vào danh sách
   * @param {Object} peer Peer mới
   */
  addPeer(peer) {
    throw new Error('addPeer(peer) phải được implement ở subclass');
  }

  /**
   * 👥 PEER MANAGEMENT: Xoá peer khỏi danh sách
   * @param {Object} peer Peer cần xoá
   */
  removePeer(peer) {
    throw new Error('removePeer(peer) phải được implement ở subclass');
  }

  /**
   * 👥 PEER MANAGEMENT: Lấy danh sách peer hiện tại
   * @returns {Array} Danh sách peer
   */
  getPeers() {
    throw new Error('getPeers() phải được implement ở subclass');
  }

  /**
   * 🔧 SERVICE LIFECYCLE: Thiết lập kết nối mạng/peers
   * @returns {Promise<void>}
   */
  async connect() {
    throw new Error('connect() phải được implement ở subclass');
  }

  /**
   * 🔧 SERVICE LIFECYCLE: Ngắt kết nối mạng/peers
   * @returns {Promise<void>}
   */
  async disconnect() {
    throw new Error('disconnect() phải được implement ở subclass');
  }

  /**
   * 🔧 SERVICE LIFECYCLE: Kiểm tra trạng thái kết nối
   * @returns {boolean}
   */
  isConnected() {
    throw new Error('isConnected() phải được implement ở subclass');
  }

  /**
   * 🔧 SERVICE LIFECYCLE: Đóng toàn bộ kết nối, giải phóng tài nguyên
   * @returns {Promise<void>}
   */
  async close() {
    throw new Error('close() phải được implement ở subclass');
  }

  /**
   * Static method để validate message type
   * @param {string} type Message type
   * @returns {boolean} True nếu type hợp lệ
   */
  static isValidMessageType(type) {
    return Object.values(MESSAGE_TYPES).includes(type);
  }




}

// Export constants
BroadcastService.MESSAGE_TYPES = MESSAGE_TYPES;

module.exports = BroadcastService;
