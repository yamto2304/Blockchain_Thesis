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
  //
  // HEARTBEAT / WATCHDOG (RQ6 fix 2026-08-28):
  //   - HEARTBEAT_INTERVAL_MS: Primary phát HEARTBEAT mỗi N ms, độc lập với việc
  //     có block đang xử lý hay không — đây là tín hiệu sống cần thiết cho
  //     idle gap giữa 2 round (khoảng "mù" mà view-change timer cũ không bắt được).
  //   - WATCHDOG_TIMEOUT_MS: backup node chờ tối đa N ms không thấy tín hiệu từ
  //     Primary → trigger view-change. Nên >= 4× HEARTBEAT để chịu 1-2 packet loss.
  //   - WATCHDOG_CHECK_INTERVAL_MS: tần suất watchdog kiểm tra liveness.
  //     Không nhỏ hơn 500ms để tránh CPU burn.
// B1 fix 2026-08-29: env-overridable PBFT timings. Operator can override per-run via docker-compose
//    environment block / `-e PBFT_HEARTBEAT_INTERVAL_MS=3000` without editing this file.
//    Quoting: must be inline expressions inside the object literal (no `const _env` declarations,
//    since this module's top-level is `module.exports = { ... }` and const keywords raise
//    SyntaxError "Unexpected identifier" inside an object body).
PBFT: {
    VIEW_TIMEOUT_MS: (() => { const v = parseInt(process.env.PBFT_VIEW_TIMEOUT_MS, 10); return Number.isFinite(v) && v > 0 ? v : 5000; })(),
    HEARTBEAT_INTERVAL_MS:     (() => { const v = parseInt(process.env.PBFT_HEARTBEAT_INTERVAL_MS, 10);     return Number.isFinite(v) && v > 0 ? v : 5000; })(),
    WATCHDOG_TIMEOUT_MS:       (() => { const v = parseInt(process.env.PBFT_WATCHDOG_TIMEOUT_MS, 10);      return Number.isFinite(v) && v > 0 ? v : 15000; })(),
    // 2026-10-17: enforce mức sàn 500ms như ghi chú ở trên (trước đây chỉ kiểm tra > 0)
    WATCHDOG_CHECK_INTERVAL_MS:(() => { const v = parseInt(process.env.PBFT_WATCHDOG_CHECK_INTERVAL_MS, 10); return Number.isFinite(v) && v > 0 ? Math.max(500, v) : 1000; })(),
    MIN_TX_TO_PROPOSE: 1,        // So TX toi thieu trong mempool de Primary propose block
    TOTAL_NODES: 4,              // So nodes mac dinh (f=1, 1 node Byzantine duoc phep)
    MAX_TOTAL_NODES: 100         // Gioi han cluster size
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
    // 2026-10-17: TẮT mặc định → quorum = 2f+1 phiếu khớp (theo paper, Sec. L2). Bật lại chỉ khi đã
    //   chốt công thức trọng số giới hạn trong tập validator và chặn trần mỗi node (xem
    //   PBFTService._quorumCheck). v3.1 (D2, 2026-10-25): PoC-BFT tách khỏi luồng đồng thuận — không còn tính / ghi /
    //   kiểm weightSnapshot (không node nào truyền CooperationService vào PBFTService). Cấu hình giữ lại để triển khai sau;
    //   KNOWN_VALIDATORS bên dưới vẫn là danh sách validator của PBFT.
    WEIGHTED_QUORUM_ENABLED: false,
    WEIGHTED_QUORUM:       2/3,     // Quorum threshold thay vì 2f+1 count (chỉ khi WEIGHTED_QUORUM_ENABLED)
    WEIGHT_SNAPSHOT_DELAY: 10,      // v2.3: số block lag khi lấy snapshot (đảm bảo validators đồng thuận bảng weight)
    HANDOFF_CS_CAP:        0.3,     // v2.3: max CS từ external certificate (chống Byzantine RSU inflate weight)
    HANDOFF_CS_TTL_MS:     300000,  // CS certificate TTL: 5 phút
    EQUAL_WEIGHT_FALLBACK: true,    // Khi tất cả CS=0 → equal weight (đảm bảo liveness)

    // 2026-10-17: jail-aware primary rotation đã TẮT (round-robin cố định theo paper — xem
    //   PBFTService._computePrimary). KNOWN_VALIDATORS hiện dùng làm whitelist validator
    //   (PBFTService._isValidator, validatePeerBlocksPBFT). Ghi chú cũ bên dưới giữ để tham khảo.
    // 2026-08-30: BẬT CS-based election / jail-aware primary rotation (Section IV-D).
    //   ⚠️ Public key ở đây là PLACEHOLDER (null) — đủ để electWeightedPrimaryIndex()
    //   hoạt động (nó chỉ cần DANH SÁCH nodeId qua Object.keys(), không đọc value).
    //   Nếu muốn bật thêm xác thực chữ ký VIEW-CHANGE/CS-certificate bằng public key
    //   thật, làm theo đúng quy trình cũ: start 4 node → lấy nodeId+publicKey từ
    //   /wallet/info của từng node → điền đúng giá trị vào đây → restart cluster.
    //   Thiếu public key KHÔNG chặn jail-aware rotation vì pbftService.js đã có sẵn
    //   trust-fallback cho VIEW-CHANGE không chữ ký (xem onViewChange()).
    KNOWN_VALIDATORS: {
      '1': null,
      '2': null,
      '3': null,
      '4': null,
    },
    // 2026-10-18: JAIL_BLOCKS (jail theo evidence on-chain, v3.0 B3) đã gỡ để bám paper (round-robin
    //   cố định). Xem docs/project-docs/technicalPointImportant.md, mục "Jail (đã gỡ)".
  },

  // === STATION ORACLE CONFIGURATION ===
  STATION: {
    WHITELIST:              {},     // Map<stationId, publicKey> – register trước khi deploy
    MAX_MEASUREMENT_AGE_MS: 60000  // Measurement cũ hơn 1 phút bị reject
  }
};
