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
  
  // === VANET MEMPOOL CONFIGURATION ===
  VANET: {
    // Transaction Types và Priority
    TRANSACTION_TYPES: {
      EMERGENCY: 'emergency',     // Khẩn cấp (accident, breakdown)
      TRAFFIC: 'traffic',         // Thông tin giao thông
      PAYMENT: 'payment',         // Thanh toán
      DATA: 'data',              // Dữ liệu thông thường
      SYSTEM: 'system'           // Hệ thống
    },
    
    // Priority Weights cho Time-Critical Transactions
    PRIORITY_WEIGHTS: {
      EMERGENCY: 1000,           // Ưu tiên cao nhất
      TRAFFIC: 500,              // Thông tin giao thông
      PAYMENT: 200,              // Thanh toán
      DATA: 100,                 // Dữ liệu thông thường
      SYSTEM: 50                 // Hệ thống
    },
    
    // Deadline Configuration (milliseconds)
    DEADLINES: {
      EMERGENCY: 5000,           // 5 giây cho khẩn cấp
      TRAFFIC: 30000,            // 30 giây cho giao thông
      PAYMENT: 60000,            // 1 phút cho thanh toán
      DATA: 300000,              // 5 phút cho dữ liệu
      SYSTEM: 600000             // 10 phút cho hệ thống
    },
    
    // Mempool Configuration
    MEMPOOL: {
      MAX_SIZE: 10000,           // Số lượng transactions tối đa
      MAX_EMERGENCY_SIZE: 100,   // Số lượng emergency transactions tối đa
      CLEANUP_INTERVAL: 60000,   // Dọn dẹp mỗi 1 phút
      MAX_AGE: 3600000,         // Tuổi tối đa 1 giờ
      PRIORITY_QUEUE_ENABLED: true // Bật priority queue
    }
  },
  
  // === VALIDATION ===
  VALIDATION: {
    MIN_DIFFICULTY: 1,
    MAX_DIFFICULTY: 10,
    MIN_REWARD: 0,
    MAX_REWARD: 1000
  }
};
