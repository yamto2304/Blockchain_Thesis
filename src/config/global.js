module.exports = {
  // === PORT CONFIGURATION ===
  PORT: 3000,                    // Default port cho regular nodes
  MINING_PORT: 1000,             // Port dành riêng cho mining nodes
  
  // === BLOCKCHAIN CONFIGURATION ===
  BLOCKCHAIN_VERSION: "1.0.1",
  GENESIS_PREVIOUS_HASH: "0000000000000000",
  
  // === MINING CONFIGURATION ===
  MINING: {
    DEFAULT_DIFFICULTY: 4,        // Số lượng số 0 cần thiết ở đầu hash
    DEFAULT_REWARD: 0,           // Phần thưởng mining mặc định (coins)
    MAX_NONCE: 1000000,          // Giới hạn nonce để tránh vòng lặp vô hạn
    MINING_INTERVAL: 1000,       // Khoảng thời gian kiểm tra mining (ms)
    NONCE_LOG_INTERVAL: 10000,   // Log tiến độ mỗi N nonce
    TARGET_BLOCK_TIME: 60000     // Thời gian mục tiêu cho mỗi block (ms)
  },
  
  // === NODE CONFIGURATION ===
  NODE: {
    DEFAULT_NODE_ID: "node",
    DEFAULT_MINING_NODE_ID: "mining-node-1",
    STORAGE_PATH: "data"
  },
  
  // === NETWORK CONFIGURATION ===
  NETWORK: {
    GOSSIP_RETRY_ATTEMPTS: 3,
    GOSSIP_RETRY_DELAY: 1000,
    GOSSIP_HEARTBEAT_INTERVAL: 30000
  },
  
  // === VALIDATION ===
  VALIDATION: {
    MIN_DIFFICULTY: 1,
    MAX_DIFFICULTY: 10,
    MIN_REWARD: 0,
    MAX_REWARD: 1000
  }
};
