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
  },

  // === PBFT CONSENSUS CONFIGURATION ===
  // Thay đổi theo môi trường:
  //   - Benchmark (localhost, latency ~1ms)  : VIEW_TIMEOUT_MS = 2000
  //   - VANET thực tế (latency ~50-200ms)    : VIEW_TIMEOUT_MS = 10000+
  PBFT: {
    VIEW_TIMEOUT_MS: 5000,       // ms trước khi trigger View Change (nếu Primary không phản hồi)
    MIN_TX_TO_PROPOSE: 1,        // Số TX tối thiểu trong mempool để Primary propose block
    TOTAL_NODES: 4,              // Số nodes mặc định (f=1, 1 node Byzantine được phép)
    MAX_TOTAL_NODES: 100         // Giới hạn cluster size
  },

  // === METRICS / BENCHMARK CONFIGURATION ===
  METRICS: {
    TPS_WINDOW_MS: 10000,        // Rolling window đo TPS (10 giây)
    LATENCY_HISTOGRAM_BUCKETS: [50, 100, 200, 500, 1000, 2000, 5000] // ms buckets
  },

  // === POC-BFT CONFIGURATION (v3.0) ===
  // v2.3 WEIGHT_SNAPSHOT_DELAY – Primary dùng weights tại height N-k để đảm bảo
  //       tất cả validators dùng cùng bảng weight (k=10 phù hợp localhost benchmark)
  // v2.3 HANDOFF_CS_CAP – giới hạn CS từ external certificate (chống Byzantine RSU)
  POC_BFT: {
    CS_WEIGHTS: {
      ALPHA:  0.5,          // Trọng số battery quality (BatteryCS)
      BETA:   0.3,          // Trọng số deposit duration
      GAMMA:  0.2,          // Trọng số reliability score
      LAMBDA: 1/86400000    // Normalize duration từ ms → ngày
    },
    WEIGHTED_QUORUM:       2/3,     // Quorum threshold thay vì 2f+1 count
    WEIGHT_SNAPSHOT_DELAY: 10,      // v2.3: số block lag khi lấy snapshot (đảm bảo validators đồng thuận bảng weight)
    HANDOFF_CS_CAP:        0.3,     // v2.3: max CS từ external certificate (chống Byzantine RSU inflate weight)
    HANDOFF_CS_TTL_MS:     300000,  // CS certificate TTL: 5 phút
    EQUAL_WEIGHT_FALLBACK: true,    // Khi tất cả CS=0 → equal weight (đảm bảo liveness)
    KNOWN_VALIDATORS:      {}       // ⚠️ PHẢI điền nodeId → publicKey TRƯỚC KHI DEPLOY
                                    // Quy trình: start 4 nodes → lấy nodeId từ /wallet/info
                                    // → điền vào đây → restart
  },

  // === STATION ORACLE CONFIGURATION ===
  STATION: {
    WHITELIST:              {},     // Map<stationId, publicKey> – register trước khi deploy
    MAX_MEASUREMENT_AGE_MS: 60000  // Measurement cũ hơn 1 phút bị reject
  }
};
