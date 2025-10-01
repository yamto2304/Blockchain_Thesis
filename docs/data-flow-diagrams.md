# 📊 VANET Blockchain - Data Flow Diagrams

## 📋 **TỔNG QUAN**

Tài liệu này mô tả chi tiết luồng dữ liệu (data flow) giữa các layer trong kiến trúc blockchain VANET, bao gồm:

- **Transaction Flow**: Luồng giao dịch từ tạo đến xác nhận
- **Mining Flow**: Quy trình đào block với Proof of Work
- **Peer Discovery**: Khám phá và đồng bộ giữa các node
- **Light Node SPV**: Xác minh giao dịch với Merkle Proof
- **Gossip Protocol**: Truyền thông điệp trong mạng P2P
- **Cross-Layer Flow**: Tương tác giữa các layer

---

## 🏗️ **KIẾN TRÚC 4 LAYER**

```
╔══════════════════════════════════════════════════════════════════════════╗
║                    LAYER 3 - APPLICATION LAYER                           ║
║  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐   ║
║  │ Wallet CLI  │  │ Mining CLI  │  │  REST API   │  │  Swagger    │   ║
║  │             │  │             │  │  Services   │  │    Docs     │   ║
║  └─────────────┘  └─────────────┘  └─────────────┘  └─────────────┘   ║
║         │                │                 │                │           ║
║         └────────────────┴─────────────────┴────────────────┘           ║
║                                 │                                        ║
╚═════════════════════════════════│════════════════════════════════════════╝
                                  │
                                  ▼
╔══════════════════════════════════════════════════════════════════════════╗
║                    LAYER 2 - SCALING LAYER                               ║
║  ┌─────────────────────────────────────────────────────────────────┐   ║
║  │  Light Node (SPV)                                               │   ║
║  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐  │   ║
║  │  │ Block Headers│  │ Merkle Proof │  │  UTXO Management     │  │   ║
║  │  │   Storage    │  │ Verification │  │                      │  │   ║
║  │  └──────────────┘  └──────────────┘  └──────────────────────┘  │   ║
║  └─────────────────────────────────────────────────────────────────┘   ║
║  ┌─────────────────────────────────────────────────────────────────┐   ║
║  │  Sorted Mempool (FIFO Queue)                                    │   ║
║  │  Map (O(1) lookup) + Sorted Array (time-ordered)                │   ║
║  └─────────────────────────────────────────────────────────────────┘   ║
╚══════════════════════════════════════════════════════════════════════════╝
                                  │
                                  ▼
╔══════════════════════════════════════════════════════════════════════════╗
║                 LAYER 1 - CONSENSUS & EXECUTION LAYER                    ║
║  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐   ║
║  │ Mining Node │  │  Full Node  │  │  Blockchain │  │  Merkle     │   ║
║  │    (PoW)    │  │  (Validate) │  │   Storage   │  │    Tree     │   ║
║  └─────────────┘  └─────────────┘  └─────────────┘  └─────────────┘   ║
║         │                │                 │                │           ║
║         └────────────────┴─────────────────┴────────────────┘           ║
║                                 │                                        ║
║  ┌──────────────────────────────────────────────────────────────────┐  ║
║  │  Consensus: Proof of Work (SHA-256, Difficulty=4)               │  ║
║  │  Block Structure: hash, previousHash, transactions, merkleRoot  │  ║
║  │  Cryptography: ECDSA (secp256k1), SHA-256                      │  ║
║  └──────────────────────────────────────────────────────────────────┘  ║
╚══════════════════════════════════════════════════════════════════════════╝
                                  │
                                  ▼
╔══════════════════════════════════════════════════════════════════════════╗
║              LAYER 0 - INFRASTRUCTURE & NETWORK LAYER                    ║
║  ┌──────────────────────────────────────────────────────────────────┐  ║
║  │  Gossip Protocol Service                                         │  ║
║  │  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌─────────────────┐  │  ║
║  │  │ Message  │  │  Peer    │  │ Message  │  │    Heartbeat    │  │  ║
║  │  │Broadcasting  Discovery │  │ Dedup.   │  │  & Health Check │  │  ║
║  │  └──────────┘  └──────────┘  └──────────┘  └─────────────────┘  │  ║
║  └──────────────────────────────────────────────────────────────────┘  ║
║                                                                          ║
║  Message Types: NEW_BLOCK, NEW_TRANSACTION, PEER_ANNOUNCEMENT,          ║
║                 CHAIN_SYNC, BLOCK_REQUEST, HEARTBEAT                    ║
║                                                                          ║
║  Transport: HTTP/REST, Event-Driven (EventEmitter)                      ║
╚══════════════════════════════════════════════════════════════════════════╝
```

---

## 💸 **1. TRANSACTION FLOW - LUỒNG GIAO DỊCH**

### **Sequence Diagram**

```mermaid
sequenceDiagram
    participant User as 👤 User/Wallet
    participant L3 as Layer 3 (API)
    participant L2 as Layer 2 (Mempool)
    participant L1 as Layer 1 (Blockchain)
    participant L0 as Layer 0 (Gossip)
    participant Mining as ⛏️ Mining Node
    participant Peers as 🌐 Network Peers

    User->>L3: Create Transaction (from, to, amount)
    L3->>L3: Sign with ECDSA (secp256k1)
    L3->>L2: Add to Sorted Mempool
    L2->>L2: Assign timestamp, Sort FIFO
    L2->>L2: Validate & deduplicate
    L2->>L0: Broadcast NEW_TRANSACTION
    L0->>Peers: Gossip to all peers
    
    Note over L0,Peers: Transaction propagates across network
    
    Peers->>L2: Add to their mempool
    Mining->>L2: Get transactions for mining
    Mining->>L1: Create block with transactions
    Mining->>Mining: Perform PoW (find nonce)
    Mining->>L1: Add block to blockchain
    Mining->>L0: Broadcast NEW_BLOCK
    L0->>Peers: Gossip block to network
    
    Peers->>L1: Validate & add block
    Peers->>L2: Remove mined transactions from mempool
    Peers->>User: ✅ Transaction confirmed
```

### **Chi tiết từng bước:**

1. **User tạo giao dịch** → Layer 3 (Wallet Service)
2. **Ký số ECDSA** → Layer 3 (Crypto Service)
3. **Thêm vào Mempool** → Layer 2 (Sorted Mempool)
4. **Broadcast** → Layer 0 (Gossip Protocol)
5. **Mining Node nhận** → Layer 1 (Mining Process)
6. **Tạo Block** → Layer 1 (Block Creation)
7. **Proof of Work** → Layer 1 (PoW Mining)
8. **Broadcast Block** → Layer 0 (Gossip Protocol)
9. **Xác nhận** → Layer 1 (Block Validation)

---

## ⛏️ **2. MINING FLOW - LUỒNG ĐÀO BLOCK**

```
┌─────────────────────────────────────────────────────────────────────┐
│                        MINING WORKFLOW                              │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────┐
│ Mining Node │
│  Starts     │
└──────┬──────┘
       │
       ▼
┌────────────────────────────────────┐
│ LAYER 2: Get Transactions          │
│ ┌────────────────────────────────┐ │
│ │ Sorted Mempool (FIFO)          │ │
│ │ • Get top 100 transactions     │ │
│ │ • Oldest first (timestamp)     │ │
│ └────────────────────────────────┘ │
└────────────┬───────────────────────┘
             │
             ▼
┌────────────────────────────────────┐
│ LAYER 1: Create Block Template     │
│ ┌────────────────────────────────┐ │
│ │ Block Structure:               │ │
│ │ • index = lastBlock.index + 1  │ │
│ │ • previousHash = lastBlock.hash│ │
│ │ • transactions = [...]         │ │
│ │ • timestamp = Date.now()       │ │
│ │ • merkleRoot = calculate()     │ │
│ │ • nonce = 0                    │ │
│ └────────────────────────────────┘ │
└────────────┬───────────────────────┘
             │
             ▼
┌────────────────────────────────────┐
│ LAYER 1: Proof of Work (PoW)       │
│ ┌────────────────────────────────┐ │
│ │ while (nonce < MAX_NONCE) {    │ │
│ │   hash = SHA256(blockKey)      │ │
│ │   if (hash.startsWith("0000")  │ │
│ │     ✅ Valid hash found!       │ │
│ │   nonce++                      │ │
│ │ }                              │ │
│ └────────────────────────────────┘ │
└────────────┬───────────────────────┘
             │
             ▼
┌────────────────────────────────────┐
│ LAYER 1: Validate Block            │
│ • Check structure                  │
│ • Verify merkleRoot                │
│ • Confirm difficulty               │
└────────────┬───────────────────────┘
             │
             ▼
┌────────────────────────────────────┐
│ LAYER 1: Add to Blockchain         │
│ • blockchain.addBlock(minedBlock)  │
│ • Save to storage                  │
└────────────┬───────────────────────┘
             │
             ▼
┌────────────────────────────────────┐
│ LAYER 0: Broadcast Block           │
│ ┌────────────────────────────────┐ │
│ │ Gossip Protocol:               │ │
│ │ • Create NEW_BLOCK message     │ │
│ │ • Broadcast to all peers       │ │
│ │ • Peers validate & add         │ │
│ └────────────────────────────────┘ │
└────────────┬───────────────────────┘
             │
             ▼
┌────────────────────────────────────┐
│ LAYER 2: Clean Mempool             │
│ • Remove mined transactions        │
│ • Update mempool state             │
└────────────────────────────────────┘
```

### **Các tham số Mining:**

- **Difficulty**: 4 (hash phải bắt đầu bằng "0000")
- **Max Nonce**: 1,000,000 (tránh vòng lặp vô hạn)
- **Log Interval**: 10,000 nonce (hiển thị tiến độ)
- **Mining Reward**: 0 coins (có thể điều chỉnh)

---

## 🌐 **3. PEER DISCOVERY & NETWORK FLOW**

### **Mermaid Diagram**

```mermaid
graph TB
    subgraph "LAYER 0 - Network Infrastructure"
        A[New Node Joins] -->|1. Announce| B[Gossip Service]
        B -->|2. PEER_ANNOUNCEMENT| C[Message Broadcasting]
        C -->|3. Forward to peers| D[Existing Peers]
        D -->|4. Add to peer list| E[Peer Manager]
        E -->|5. Return PEER_ANNOUNCEMENT| B
        B -->|6. Update connections| F[Full Mesh Network]
    end
    
    subgraph "LAYER 1 - Blockchain Sync"
        F -->|7. Request blockchain info| G[Blockchain Service]
        G -->|8. Compare chains| H{Is peer chain longer?}
        H -->|Yes| I[Request full blockchain]
        H -->|No| J[Keep current chain]
        I -->|9. Validate peer blocks| K[Block Validator]
        K -->|✅ Valid| L[Replace blockchain]
        K -->|❌ Invalid| J
    end
    
    subgraph "LAYER 2 - Mempool Sync"
        F -->|10. Request mempool| M[Mempool Service]
        M -->|11. Compare transactions| N{New transactions?}
        N -->|Yes| O[Add to local mempool]
        N -->|No| P[Skip]
        O -->|12. Sort by timestamp| Q[FIFO Queue]
    end
    
    subgraph "LAYER 3 - Ready"
        L --> R[✅ Node Synchronized]
        Q --> R
        R --> S[Accept user requests]
    end
```

### **Chi tiết quy trình:**

1. **Node Announcement**: Node mới thông báo sự tồn tại
2. **Peer Discovery**: Các node hiện tại nhận và thêm vào peer list
3. **Full Mesh**: Thiết lập kết nối đầy đủ giữa tất cả nodes
4. **Blockchain Sync**: So sánh và đồng bộ blockchain
5. **Mempool Sync**: Đồng bộ transactions chưa xác nhận
6. **Ready State**: Node sẵn sàng xử lý requests

---

## 🔍 **4. LIGHT NODE SPV VERIFICATION**

```
┌────────────────────────────────────────────────────────────────┐
│               LIGHT NODE SPV VERIFICATION FLOW                 │
└────────────────────────────────────────────────────────────────┘

    Light Node              Full Node              Blockchain
        │                       │                       │
        │  1. Request Headers   │                       │
        ├──────────────────────>│                       │
        │                       │  2. Query Storage     │
        │                       ├──────────────────────>│
        │                       │<──────────────────────┤
        │  3. Send Headers Only │                       │
        │<──────────────────────┤                       │
        │                       │                       │
        │  4. Store Headers     │                       │
        │  (Layer 2 - Minimal)  │                       │
        │                       │                       │
        │  5. Verify Tx Request │                       │
        │  (with tx hash)       │                       │
        ├──────────────────────>│                       │
        │                       │  6. Get Merkle Proof  │
        │                       ├──────────────────────>│
        │                       │  (Layer 1 - Merkle)   │
        │                       │<──────────────────────┤
        │  7. Send Merkle Proof │                       │
        │<──────────────────────┤                       │
        │                       │                       │
        │  8. Verify Proof      │                       │
        │  (Layer 2 - SPV)      │                       │
        │  • Check merkleRoot   │                       │
        │  • Validate path      │                       │
        │  • Confirm tx exists  │                       │
        │                       │                       │
        │  ✅ Transaction Valid │                       │
        │                       │                       │

RESOURCE COMPARISON:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Full Node Storage:      Light Node Storage:
- Full Blockchain       - Headers Only (~80 bytes/block)
- All Transactions      - No Transaction Data
- Complete State        - UTXO Set Only
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Example: 1000 blocks
Full Node: ~500 MB     Light Node: ~80 KB (6250x smaller!)
```

### **Ưu điểm SPV:**

- **Tiết kiệm storage**: Chỉ lưu headers (~80 bytes/block)
- **Xác minh nhanh**: Merkle proof O(log n) thay vì O(n)
- **Phù hợp VANET**: Tối ưu cho thiết bị di động
- **Bảo mật**: Vẫn đảm bảo tính toàn vẹn dữ liệu

---

## 📡 **5. GOSSIP MESSAGE FLOW**

```
┌──────────────────────────────────────────────────────────────────────┐
│                    GOSSIP PROTOCOL MESSAGE FLOW                      │
└──────────────────────────────────────────────────────────────────────┘

                         Node A (Sender)
                               │
                               │ 1. Create Message
                               ▼
                    ┌─────────────────────┐
                    │ Layer 0: Enrich     │
                    │ • type              │
                    │ • data              │
                    │ • timestamp         │
                    │ • senderId          │
                    │ • messageId         │
                    └──────────┬──────────┘
                               │
                               │ 2. Broadcast
                               ▼
        ┌──────────────────────────────────────────────┐
        │    Layer 0: Gossip Broadcasting              │
        │    • Retry mechanism (3 attempts)            │
        │    • Timeout handling (5s)                   │
        │    • Parallel transmission to all peers      │
        └────┬────────────────────┬─────────────────┬──┘
             │                    │                 │
             ▼                    ▼                 ▼
        Node B              Node C              Node D
             │                    │                 │
             │ 3. Receive         │ 3. Receive      │ 3. Receive
             ▼                    ▼                 ▼
    ┌────────────────┐   ┌────────────────┐  ┌────────────────┐
    │ Validate Msg   │   │ Validate Msg   │  │ Validate Msg   │
    │ ✅ Structure   │   │ ✅ Structure   │  │ ✅ Structure   │
    │ ✅ Signature   │   │ ✅ Signature   │  │ ✅ Signature   │
    │ ✅ Timestamp   │   │ ✅ Timestamp   │  │ ✅ Timestamp   │
    └───────┬────────┘   └───────┬────────┘  └───────┬────────┘
            │                    │                    │
            │ 4. Check Duplicate │                    │
            ▼                    ▼                    ▼
    ┌────────────────┐   ┌────────────────┐  ┌────────────────┐
    │ Message History│   │ Message History│  │ Message History│
    │ (Map lookup)   │   │ (Map lookup)   │  │ (Map lookup)   │
    │ O(1) check     │   │ O(1) check     │  │ O(1) check     │
    └───────┬────────┘   └───────┬────────┘  └───────┬────────┘
            │                    │                    │
            │ 5. Store & Process │                    │
            ▼                    ▼                    ▼
    ┌────────────────┐   ┌────────────────┐  ┌────────────────┐
    │ Process by Type│   │ Process by Type│  │ Process by Type│
    │ • NEW_BLOCK    │   │ • NEW_TX       │  │ • HEARTBEAT    │
    │ • Update State │   │ • Add to Pool  │  │ • Update Health│
    └───────┬────────┘   └───────┬────────┘  └───────┬────────┘
            │                    │                    │
            │ 6. Forward         │ 6. Forward         │ 6. Forward
            ▼                    ▼                    ▼
    [Gossip to other peers] [Gossip to others] [Gossip to others]
    (excluding sender)      (excluding sender) (excluding sender)

ANTI-LOOP MECHANISM:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
• Message ID = type + senderId + timestamp (unique)
• Message History TTL = 5 minutes (auto-cleanup)
• Sender excluded from forward list
• Self-URL check to prevent echo
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

### **Message Types:**

| Type | Purpose | Data Flow |
|------|---------|-----------|
| `NEW_BLOCK` | Thông báo block mới | Mining → All Peers |
| `NEW_TRANSACTION` | Phát tán giao dịch | User → All Peers |
| `PEER_ANNOUNCEMENT` | Khám phá node mới | New Node → All Peers |
| `CHAIN_SYNC` | Đồng bộ blockchain | Node ↔ Node |
| `BLOCK_REQUEST` | Yêu cầu block cụ thể | Node ↔ Node |
| `HEARTBEAT` | Kiểm tra sức khỏe | All Nodes → All Peers |

---

## 🔄 **6. CROSS-LAYER DATA FLOW**

```
USER ACTION                    LAYER 3              LAYER 2           LAYER 1              LAYER 0
═══════════                   ═══════════          ═══════════       ═══════════          ═══════════

Send Transaction
    │
    ├──────────────────────> Wallet Service
    │                             │
    │                             │ Sign (ECDSA)
    │                             ▼
    │                        Transaction API ──────> Mempool ────────> Validate ────────> Broadcast
    │                                                  │                   │                   │
    │                                                  │ Add to Queue      │ Check balance     │ NEW_TX
    │                                                  │ (FIFO)            │ Verify sig        │ Message
    │                                                  ▼                   ▼                   ▼
    │                                               [Sorted Array]    [Blockchain]        [All Peers]
    │
    │
Mine Block
    │
    ├──────────────────────> Mining API
    │                             │
    │                             ▼
    │                        Start Mining ─────────> Get TXs ──────────> Create Block ───> Broadcast
    │                                                  │                   │                   │
    │                                                  │ Top 100           │ PoW Mining        │ NEW_BLOCK
    │                                                  │ Oldest first      │ Find nonce        │ Message
    │                                                  ▼                   ▼                   ▼
    │                                               [TX Array]         [Valid Block]       [All Peers]
    │                                                                      │
    │                                                                      │ Add to chain
    │                                                                      ▼
    │                                                                  [Blockchain]
    │                                                                      │
    │                                                                      │ Save
    │                                                                      ▼
    │                                                                  [Storage]
    │
    │
Check Balance
    │
    ├──────────────────────> Wallet API
    │                             │
    │                             ▼
    │                        Get Balance ────────────────────────────> Scan Chain
    │                             ▲                                        │
    │                             │                                        │ Calculate
    │                             │                                        │ • Incoming TX
    │                             └────────────────────────────────────────┤ • Outgoing TX
    │                                                                      ▼
    │                                                                  [Balance Result]
    │
    │
Query Blockchain
    │
    └──────────────────────> Blockchain API ─────────────────────────> Query Blocks
                                  │                                        │
                                  │                                        │ Filter/Search
                                  ▼                                        ▼
                             [JSON Response] <────────────────────── [Blockchain Data]
```

---

## 📊 **7. PERFORMANCE METRICS**

### **Data Flow Performance:**

| Operation | Layer | Time Complexity | Space Complexity | Notes |
|-----------|-------|-----------------|------------------|-------|
| Transaction Creation | L3 | O(1) | O(1) | ECDSA signing |
| Mempool Addition | L2 | O(log n) | O(n) | Sorted insertion |
| Block Mining | L1 | O(2^d) | O(1) | d = difficulty |
| Gossip Broadcast | L0 | O(p) | O(1) | p = peer count |
| SPV Verification | L2 | O(log n) | O(1) | Merkle proof |
| Blockchain Sync | L1 | O(b) | O(b) | b = block count |

### **Resource Usage:**

| Node Type | Storage | CPU | RAM | Network |
|-----------|---------|-----|-----|---------|
| Mining Node | High | Very High | High | High |
| Full Node | High | Medium | Medium | Medium |
| Light Node | Very Low | Low | Low | Low |

---

## 🔧 **8. CONFIGURATION PARAMETERS**

### **Layer 0 (Network):**
```javascript
{
  retryAttempts: 3,
  retryDelay: 1000,
  heartbeatInterval: 30000,
  messageTTL: 300000, // 5 minutes
  maxPeers: 50
}
```

### **Layer 1 (Consensus):**
```javascript
{
  DEFAULT_DIFFICULTY: 4,
  DEFAULT_REWARD: 0,
  MAX_NONCE: 1000000,
  NONCE_LOG_INTERVAL: 10000
}
```

### **Layer 2 (Scaling):**
```javascript
{
  mempoolMaxSize: 10000,
  headerSyncInterval: 60000,
  utxoUpdateInterval: 30000
}
```

---

## 📝 **9. TROUBLESHOOTING GUIDE**

### **Common Data Flow Issues:**

1. **Transaction Stuck in Mempool**
   - Check Layer 0: Gossip connectivity
   - Verify Layer 1: Mining node status
   - Monitor Layer 2: Mempool size

2. **Blockchain Sync Failures**
   - Layer 0: Peer connectivity issues
   - Layer 1: Block validation errors
   - Check network partitions

3. **Light Node Verification Errors**
   - Layer 2: Merkle proof validation
   - Layer 1: Full node availability
   - Check header chain integrity

### **Debug Commands:**
```bash
# Check network status
curl http://localhost:3000/nodes

# Monitor mempool
curl http://localhost:3000/mempool

# Verify blockchain
curl http://localhost:3000/blockchain/info
```

---

## 📚 **10. REFERENCES**

- **Gossip Protocol**: Epidemic-style message dissemination
- **SPV**: Simplified Payment Verification (Bitcoin)
- **Merkle Trees**: Cryptographic hash trees
- **ECDSA**: Elliptic Curve Digital Signature Algorithm
- **PoW**: Proof of Work consensus mechanism

---

*Tài liệu này được tạo tự động từ phân tích codebase VANET Blockchain Foundation v1.0.0*
