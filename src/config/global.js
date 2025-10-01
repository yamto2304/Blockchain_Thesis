module.exports = {
  // === PORT CONFIGURATION ===
  PORT: 3000,                    // Default port cho regular nodes
  MINING_PORT: 1000,             // Port dành riêng cho mining nodes
  
  // === BLOCKCHAIN CONFIGURATION ===
  GENESIS_PREVIOUS_HASH: "0000000000000000",
  
  // === MINING CONFIGURATION ===
  MINING: {
    DEFAULT_DIFFICULTY: 4,        // Số lượng số 0 cần thiết ở đầu hash
    DEFAULT_REWARD: 0,           // Phần thưởng mining mặc định (coins)
    MAX_NONCE: 1000000,          // Giới hạn nonce để tránh vòng lặp vô hạn
    NONCE_LOG_INTERVAL: 10000,   // Log tiến độ mỗi N nonce
  },
  
  // === NODE CONFIGURATION ===
  NODE: {
    DEFAULT_MINING_NODE_ID: "mining-node-1",
    STORAGE_PATH: "data"         // Đường dẫn lưu trữ dữ liệu blockchain
  },
  
  // === VALIDATION ===
  VALIDATION: {
    MIN_DIFFICULTY: 1,
    MAX_DIFFICULTY: 10,
    MIN_REWARD: 0,
    MAX_REWARD: 1000
  }
};
