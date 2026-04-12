# 📊 VANET Blockchain - Data Flow Diagrams

## 📋 **TỔNG QUAN**

Tài liệu này mô tả chi tiết luồng dữ liệu (data flow) giữa các layer trong kiến trúc blockchain VANET, bao gồm:

- **Transaction Flow**: Luồng giao dịch từ tạo đến xác nhận (bao gồm Stealth TX)
- **PBFT Consensus Flow**: Quy trình đồng thuận 3-pha thay thế PoW
- **Peer Discovery**: Khám phá và đồng bộ giữa các node
- **Light Node SPV**: Xác minh giao dịch với Merkle Proof
- **Gossip Protocol**: Truyền thông điệp trong mạng P2P
- **Cross-Layer Flow**: Tương tác giữa các layer

> **Phiên bản:** v2.4 — PoC-BFT + Battery NFT + Weighted Consensus + Smart Contract + Execution Layer  
> **Cập nhật:** 2026-04-09

---

## 🏗️ **KIẾN TRÚC 6 LAYER (v2.4)**

```
╔══════════════════════════════════════════════════════════════════════════╗
║                L5 - APPLICATION LAYER (API)                              ║
║  ┌────────────┐  ┌────────────┐  ┌────────────┐  ┌────────────────┐   ║
║  │ Wallet CLI │  │  PBFT API  │  │  REST API  │  │  Battery API   │   ║
║  │            │  │ /pbft/...  │  │  /wallet   │  │ /battery       │   ║
║  │            │  │ /cs-cert   │  │  /metrics  │  │ (StationNode)  │   ║
║  └────────────┘  └────────────┘  └────────────┘  └────────────────┘   ║
╚══════════════════════════════════════════════════════════════════════════╝
                                  │
                                  ▼
╔══════════════════════════════════════════════════════════════════════════╗
║                    L4 - SERVICE LAYER                                    ║
║  WalletService  CryptoService  StealthService  CooperationService        ║
╚══════════════════════════════════════════════════════════════════════════╝
                                  │
                                  ▼
╔══════════════════════════════════════════════════════════════════════════╗
║              L3 - EXECUTION & STATE MACHINE LAYER  ★ v2.4               ║
║  ┌──────────────────────────────────────────────────────────────────┐  ║
║  │  ExecutionEngine (interface giữa L2 và L3)                       │  ║
║  │    processProposal(block) → { valid, contractResults }           │  ║
║  │    finalizeBlock(block, contractResults) → { appHash }           │  ║
║  │    rebuildState(blocks)   ← sau restart                          │  ║
║  │    _computeStateRoot()    ← sha256(sorted battery state)         │  ║
║  ├──────────────────────────────────────────────────────────────────┤  ║
║  │  SmartContractEngine  ContractRegistry                           │  ║
║  │  BatteryStateStore    BatteryNFT                                 │  ║
║  │  contracts/BatteryNFTContract  contracts/batterySchema           │  ║
║  └──────────────────────────────────────────────────────────────────┘  ║
╚══════════════════════════════════════════════════════════════════════════╝
                                  │ executionInterface (duck type)
                                  ▼
╔══════════════════════════════════════════════════════════════════════════╗
║                    L2 - CONSENSUS LAYER                                  ║
║  ┌────────────┐  ┌────────────┐                                         ║
║  │  PBFTNode  │  │StationNode │                                         ║
║  │  (Primary/ │  │(Battery    │                                         ║
║  │  Backup)   │  │  Oracle)   │                                         ║
║  └────────────┘  └────────────┘                                         ║
║  ┌──────────────────────────────────────────────────────────────────┐  ║
║  │  PBFTService — chỉ biết executionInterface (duck type)           │  ║
║  │  PoC-BFT weighted PBFT, CooperationService, weightSnapshot       │  ║
║  │  Không import SmartContractEngine hay BatteryStateStore          │  ║
║  └──────────────────────────────────────────────────────────────────┘  ║
╚══════════════════════════════════════════════════════════════════════════╝
                                  │
                                  ▼
╔══════════════════════════════════════════════════════════════════════════╗
║                    L1 - CORE BLOCKCHAIN LAYER                            ║
║  ┌────────────┐  ┌────────────┐  ┌──────────────────────────────────┐  ║
║  │   Block    │  │ Blockchain │  │  Merkle Tree  SortedMempool      │  ║
║  │  appHash   │  │ addBlock() │  │  BlockchainStorage               │  ║
║  │  (v2.4)    │  │ (no state) │  │                                  │  ║
║  └────────────┘  └────────────┘  └──────────────────────────────────┘  ║
║  Không còn import từ src/execution/ — Core Layer độc lập (v2.4)         ║
╚══════════════════════════════════════════════════════════════════════════╝
                                  │
                                  ▼
╔══════════════════════════════════════════════════════════════════════════╗
║              L0 - INFRASTRUCTURE & NETWORK LAYER                         ║
║  ┌──────────────────────────────────────────────────────────────────┐  ║
║  │  Gossip Protocol Service                                         │  ║
║  │  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌─────────────────┐  │  ║
║  │  │ Message  │  │  Peer    │  │ Message  │  │    Heartbeat    │  │  ║
║  │  │Broadcasting  Discovery │  │ Dedup.   │  │  & Health Check │  │  ║
║  │  └──────────┘  └──────────┘  └──────────┘  └─────────────────┘  │  ║
║  └──────────────────────────────────────────────────────────────────┘  ║
║  Message Types: NEW_BLOCK, NEW_TRANSACTION, PEER_ANNOUNCEMENT,          ║
║                 CHAIN_SYNC, BLOCK_REQUEST, HEARTBEAT, PBFT_MESSAGE       ║
║  Transport: HTTP/REST, Event-Driven (EventEmitter)                      ║
╚══════════════════════════════════════════════════════════════════════════╝
```

---

## 💸 **1. TRANSACTION FLOW – LUỒNG GIAO DỊCH**

### **1.1 Normal Transaction (Hash-Then-Sign – v2.2)**

```mermaid
sequenceDiagram
    participant User as 👤 User/Wallet
    participant CS as CryptoService
    participant L2 as SortedMempool
    participant L0 as Gossip (L0)
    participant PBFT as PBFTNode (Primary)
    participant Peers as 🌐 Backup Nodes

    User->>CS: createSignedTransaction(from, to, amount)
    Note over CS: [1] tx.hash = SHA-256({from,to,amount,timestamp})
    Note over CS: [2] tx.signature = ECDSA_sign(tx.hash, privKey)
    CS-->>User: tx {from,to,amount,timestamp,hash,signature,submittedAt}

    User->>L2: POST /wallet/transaction → addToMempool(tx)
    L2->>L2: validate + dedup + sort FIFO
    L2->>L0: broadcast NEW_TRANSACTION
    L0->>Peers: gossip to all peers

    Note over PBFT: isPrimary() = true, auto-proposal loop
    PBFT->>L2: getTransactions(threshold)
    PBFT->>PBFT: proposeBlock(txs)
    Note over PBFT,Peers: PBFT 3-phase consensus (see §2)
    PBFT->>PBFT: block.committedAt = Date.now() ← latency end
    PBFT->>L0: broadcast NEW_BLOCK (with commitProofs)
    L0->>Peers: gossip block
    Peers-->>User: ✅ Transaction confirmed
```

### **1.2 Stealth Transaction (Anonymous TX)**

```mermaid
sequenceDiagram
    participant Sender as 👤 Sender
    participant SS as StealthService
    participant L2 as Mempool
    participant Alice as 🔍 Alice (Receiver)

    Sender->>SS: generateOTA(alice.scanPubKey, alice.spendPubKey)
    Note over SS: r = random ephemeral key
    Note over SS: R = r × G  (ephemeralPubKey, 33 bytes)
    Note over SS: shared = r × scanPubKey  (ECDH)
    Note over SS: t = SHA-256(shared[1:]) mod n
    Note over SS: OTA = t×G + spendPubKey  (compressed, 66 hex chars)
    SS-->>Sender: {oneTimeAddress: OTA, ephemeralPubKey: R}

    Note over Sender: tx.to = OTA (EC point hex, NOT a hash)
    Note over Sender: tx.hash = SHA-256({from,OTA,amount,timestamp})
    Note over Sender: tx.signature = ECDSA_sign(tx.hash, senderPrivKey)
    Sender->>L2: tx {from, to:OTA, amount, isAnonymous:true, ephemeralPubKey:R}

    Note over L2: TX enters mempool → PBFT proposal → confirmed in block

    Alice->>SS: scanTransactions(blockchain, scanPrivKey, spendPubKey)
    Note over SS: For each stealth TX in chain:
    Note over SS:   sharedSecret = scanPrivKey × R
    Note over SS:   candidateOTA = SHA-256(shared[1:]) × G + spendPubKey
    Note over SS:   if candidateOTA === tx.to → mine!
    SS-->>Alice: [matched stealth TXs]
```

### **Chi tiết TX Object:**

```
Normal TX:
{
  from:      "addr_hex_64",    // SHA-256(publicKey)
  to:        "addr_hex_64",    // regular address
  amount:    100,
  timestamp: 1706185200000,
  hash:      "sha256_hex_64",  // = SHA-256({from,to,amount,timestamp})
  signature: "base64_ecdsa",   // = ECDSA_sign(tx.hash, privKey)
  submittedAt: 1706185200000,  // latency tracking
  committedAt: null            // set khi block committed
}

Stealth TX (thêm):
{
  ...normal fields...,
  to:            "02abc...",   // OTA: compressed EC point, 66 hex chars (NOT hash)
  isAnonymous:   true,
  ephemeralPubKey: "02def..." // R = r×G, 66 hex chars
}
```

---

## 🔄 **2. PBFT CONSENSUS FLOW – LUỒNG ĐỒNG THUẬN**

> PoW (Mining) đã deprecated. PBFT là consensus duy nhất từ v2.0.

### **2.1 Normal Round (No View Change)**

```
Primary Node (P)                   Backup Nodes (B1, B2, B3)
      │                                    │
      │ [1] proposeBlock(txs)              │
      │ • Build block template             │
      │ • block.hash = SHA-256(content)   │
      │ • broadcast PRE-PREPARE            │
      ├──────── PBFT_MESSAGE ─────────────>│
      │         {type: PRE-PREPARE}        │
      │         {view, seq, block}         │
      │                                    │ [2] onPrePrepare()
      │                                    │ • validate block
      │                                    │ • start viewChange timer
      │                                    │ • broadcast PREPARE
      │<──────── PBFT_MESSAGE ─────────────┤
      │         {type: PREPARE}            │
      │         {view, seq, blockHash}     │
      │                                    │
      │ [3] collect 2f+1 PREPAREs          │
      │ • PREPARED state                   │
      │ • stop viewChange timer            │
      │ • broadcast COMMIT                 │
      │   payload = {type,view,seq,hash}   │
      │   sig = ECDSA_sign(payload, priv)  │
      ├──────── PBFT_MESSAGE ─────────────>│
      │         {type: COMMIT, signature}  │
      │                                    │
      │     [4] collect 2f+1 COMMITs       │
      │     • verify each COMMIT.signature │
      │     • block.commitProofs = [       │
      │         {nodeId, signature}, ...   │
      │       ]                            │
      │     • _handlePBFTCommit(block)     │
      │       ★[v2.4] blockchain.addBlock()│
      │         (L1: chỉ push block)       │
      │       ★[v2.4] executionEngine      │
      │         .finalizeBlock(block,      │
      │          block.contractResults)    │
      │         → applyStateChange()       │
      │         → block.appHash =          │
      │           _computeStateRoot()      │
      │       → tx.committedAt = now       │
      │     • broadcast NEW_BLOCK          │
      ├──────────────────────────────────>│
      │         {type: NEW_BLOCK}          │
      │         block with commitProofs    │
      │         + contractResults          │
      │                                    │
      │     ✅ Block FINALIZED             │
```

### **2.2 View Change Flow**

```mermaid
sequenceDiagram
    participant B1 as Backup B1
    participant P_old as Primary (view=0)
    participant All as All Nodes
    participant P_new as New Primary (view=1)

    Note over B1: viewChange timer expires (2s benchmark, 10s+ VANET)
    B1->>All: VIEW-CHANGE {view: 1}
    Note over All: collect 2f+1 VIEW-CHANGE messages
    All->>P_new: new view established (view=1, primary = nodeIndex 1)
    Note over P_new: isPrimary() = true
    P_new->>P_new: onViewChange() → proposeBlock() if mempool has TX
    Note over P_new: auto re-proposal after view change (T4, v2.1.1)
```

### **2.3 commitProofs – Cấu trúc và Verify**

```
Khi đủ 2f+1 COMMIT votes:
  block.commitProofs = [
    {
      nodeId:    "pbft-node-1",
      signature: ECDSA_sign(
                   JSON.stringify({type:'COMMIT', view, sequence, blockHash}),
                   nodePrivKey
                 )
    },
    { nodeId: "pbft-node-2", signature: "..." },
    ...
  ]

Khi sync (validatePeerBlocksPBFT):
  for each proof in block.commitProofs:
    verify(JSON.stringify({type:'COMMIT',view,seq,blockHash}), proof.signature, nodePubKey)
    → block accepted nếu ≥ 2f+1 valid signatures
```

### **2.4 Auto-Proposal Loop (v2.1.1)**

```javascript
// startAutoProposal(intervalMs=3000, txThreshold=1)
setInterval(async () => {
    if (!pbftService.isPrimary()) return;   // check mỗi tick
    if (pbftService.isActive) return;       // không double-propose
    const txs = mempool.getTransactions(txThreshold);
    if (txs.length >= txThreshold) await proposeBlock();
}, intervalMs);
// Sau view change: isPrimary() tự update → loop tiếp tục đúng
```

---

## 🌐 **3. PEER DISCOVERY & SYNC FLOW**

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

    subgraph "LAYER 1 - PBFT Sync (PBFTNode)"
        F -->|7. syncOnStartup| G[Fetch peer blockchains]
        G -->|8. validatePeerBlocksPBFT| H{commitProofs valid?}
        H -->|≥2f+1 valid signatures| I[Accept peer chain]
        H -->|Invalid| J[Reject - keep local]
        I -->|9. Replace blockchain| K[Blockchain updated]
    end

    subgraph "LAYER 1 - Manual Sync (POST /blockchain/sync)"
        F -->|POST /blockchain/sync| L[blockchain.syncWithPeerData]
        L -->|validatePeerBlocks PoW-style| M{Peer chain longer?}
        M -->|Yes + valid| N[Replace blockchain]
        M -->|No| O[Keep local]
        style L fill:#ffebcc
        style M fill:#ffebcc
    end

    subgraph "LAYER 2 - Mempool Sync"
        F -->|10. Request mempool| P[Mempool Service]
        P -->|11. Merge transactions| Q{New transactions?}
        Q -->|Yes| R[addTransaction - dedup]
        Q -->|No| S[Skip]
        R -->|12. Sort by timestamp| T[FIFO Queue]
    end
```

> ⚠️ **POST /blockchain/sync** dùng PoW-style validation, không verify commitProofs. Chỉ dùng `syncOnStartup()` cho PBFT nodes.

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
        │  {index, hash,        │                       │
        │   merkleRoot, prevH}  │                       │
        │                       │                       │
        │  5. Verify TX Request │                       │
        │  (with tx.hash)       │                       │
        ├──────────────────────>│                       │
        │                       │  6. getMerkleProof    │
        │                       ├──────────────────────>│
        │                       │<──────────────────────┤
        │  7. Send Merkle Proof │                       │
        │<──────────────────────┤                       │
        │                       │                       │
        │  8. verifyMerkleProof │                       │
        │  • Check merkleRoot   │                       │
        │  • Validate path      │                       │
        │  • Confirm tx exists  │                       │
        │                       │                       │
        │  ✅ Transaction Valid │                       │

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

---

## 📡 **5. GOSSIP MESSAGE FLOW**

```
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
             │ 3. Receive         │                 │
             ▼                    ▼                 ▼
    ┌────────────────┐   ┌────────────────┐  ┌────────────────┐
    │ Validate Msg   │   │ Validate Msg   │  │ Validate Msg   │
    │ ✅ Structure   │   │ ✅ Structure   │  │ ✅ Structure   │
    │ ✅ MessageType │   │ ✅ MessageType │  │ ✅ MessageType │
    │ ✅ Timestamp   │   │ ✅ Timestamp   │  │ ✅ Timestamp   │
    └───────┬────────┘   └───────┬────────┘  └───────┬────────┘
            │                    │                    │
            │ 4. Check Duplicate (messageHistory)
            ▼                    ▼                    ▼
    ┌────────────────┐   ┌────────────────┐  ┌────────────────┐
    │ Message History│   │ Message History│  │ Message History│
    │ (Map lookup)   │   │ (Map lookup)   │  │ (Map lookup)   │
    │ O(1) check     │   │ O(1) check     │  │ O(1) check     │
    │ TTL: 60s       │   │ TTL: 60s       │  │ TTL: 60s       │
    └───────┬────────┘   └───────┬────────┘  └───────┬────────┘
            │                    │                    │
            │ 5. Store & Process │                    │
            ▼                    ▼                    ▼
    ┌────────────────┐   ┌────────────────┐  ┌────────────────┐
    │ Process by Type│   │ Process by Type│  │ Process by Type│
    │ • NEW_BLOCK    │   │ • NEW_TX       │  │ • PBFT_MESSAGE │
    │ • Update Chain │   │ • Add to Pool  │  │ • PBFT handlers│
    └───────┬────────┘   └───────┬────────┘  └───────┬────────┘
            │                    │                    │
            │ 6. Forward         │ 6. Forward         │ 6. Forward
            ▼                    ▼                    ▼
    [Gossip to other peers] [Gossip to others] [Gossip to others]
    (excluding sender)      (excluding sender) (excluding sender)

ANTI-LOOP MECHANISM:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
• Message ID = type + senderId + timestamp (unique)
• Message History TTL = 60 seconds (cleanup timer – T3, v2.1.1)
• Sender excluded from forward list
• Self-URL check to prevent echo
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

### **Message Types:**

| Type | Purpose | Data Flow |
|------|---------|-----------| 
| `NEW_BLOCK` | Thông báo block mới | PBFTNode → All Peers |
| `NEW_TRANSACTION` | Phát tán giao dịch | User → All Peers |
| `PEER_ANNOUNCEMENT` | Khám phá node mới | New Node → All Peers |
| `CHAIN_SYNC` | Đồng bộ blockchain | Node ↔ Node |
| `BLOCK_REQUEST` | Yêu cầu block cụ thể | Node ↔ Node |
| `HEARTBEAT` | Kiểm tra sức khỏe | All Nodes → All Peers |
| **`PBFT_MESSAGE`** | **PRE-PREPARE/PREPARE/COMMIT/VIEW-CHANGE** | **PBFTNode ↔ PBFTNode** |

---

## 🔄 **6. CROSS-LAYER DATA FLOW**

```
USER ACTION                LAYER 3              LAYER 2           LAYER 1              LAYER 0
═══════════                ═══════════          ═══════════       ═══════════          ═══════

Send Transaction
    │
    ├─────────────> Wallet Service
    │                    │
    │                    │ [1] tx.hash = SHA-256({from,to,amount,ts})
    │                    │ [2] sig = ECDSA_sign(tx.hash, privKey)
    │                    ▼
    │               Transaction API ──────> Mempool ──────────> (validate) ──────> Broadcast
    │                                         │                                        │
    │                                         │ Add to FIFO Queue                     │ NEW_TX
    │                                         │ submittedAt = now                     │ Message
    │                                         ▼                                       ▼
    │                                      [Sorted Array]                         [All Peers]
    │

PBFT Propose Block
    │
    ├─────────────> PBFT API /pbft/propose
    │                    │
    │                    ▼
    │               PBFTNode.propose() ───> Get TXs ──────────> PBFT 3-phase ──> Broadcast
    │                                         │                    │                  │
    │                                         │ mempool.getTop(N)  │ PRE-PREPARE      │ PBFT_
    │                                         │                    │ PREPARE          │ MESSAGE
    │                                         │                    │ COMMIT           │
    │                                         ▼                    ▼                  ▼
    │                                      [TX Array]    [Block+commitProofs]   [All Peers]
    │                                                         │
    │                                                         │ addBlock()
    │                                                         │ tx.committedAt = now
    │                                                         ▼
    │                                                     [Blockchain]
    │

Scan Stealth TX
    │
    ├─────────────> POST /wallet/scan-stealth  { walletName: "alice" }
    │                    │
    │                    ▼
    │               WalletService.scanForStealthTX() ─────────────────────> ScanBlockchain
    │                    │                                                       │
    │                    │                                              For each isAnonymous TX:
    │                    │                                              shared = scanPrivKey × R
    │                    │                                              candidate = SHA-256(shared)×G+P
    │                    │                                              if candidate === tx.to → mine!
    │                    │<─────────────────────────────────────── [matched stealth TXs]
    │                    ▼
    │               [JSON Response]

Check Balance
    │
    ├─────────────> GET /wallet/balance/:address
    │                    │
    │                    ▼
    │               blockchain.calculateBalance(addr) ────────────────────> Scan Chain
    │                    ▲                                                       │
    │                    │                                              • sum incoming TX
    │                    └───────────────────────────────────────────── • subtract outgoing TX
    │                                                                   [Balance Result]
```

### **6.1 Send Transaction**

```mermaid
sequenceDiagram
    participant User as 👤 User/Wallet
    participant CS as CryptoService
    participant L2 as SortedMempool
    participant L0 as Gossip (L0)
    participant PBFT as PBFTNode (Primary)
    participant Peers as 🌐 Backup Nodes

    User->>CS: createSignedTransaction(from, to, amount)
    Note over CS: [1] tx.hash = SHA-256({from,to,amount,timestamp})
    Note over CS: [2] tx.signature = ECDSA_sign(tx.hash, privKey)
    CS-->>User: tx {from,to,amount,timestamp,hash,signature,submittedAt}

    User->>L2: POST /wallet/transaction → addToMempool(tx)
    L2->>L2: validate + dedup + sort FIFO
    L2->>L0: broadcast NEW_TRANSACTION
    L0->>Peers: gossip to all peers

    Note over PBFT: isPrimary() = true, auto-proposal loop
    PBFT->>L2: getTransactions(threshold)
    PBFT->>PBFT: proposeBlock(txs)
    Note over PBFT,Peers: PBFT 3-phase consensus (see §2)
    PBFT->>PBFT: block.committedAt = Date.now() ← latency end
    PBFT->>L0: broadcast NEW_BLOCK (with commitProofs)
    L0->>Peers: gossip block
    Peers-->>User: ✅ Transaction confirmed
```

### **6.2 PBFT Propose Block**

```mermaid
sequenceDiagram
    participant PBFTNode as Primary
    participant Peers as Backup Nodes

    PBFTNode->>PBFTNode: proposeBlock(txs)
    Note over PBFTNode: Build block template
    Note over PBFTNode: block.hash = SHA-256(content)
    Note over PBFTNode: broadcast PRE-PREPARE
```

### **Layer 1 (PoC-BFT Consensus) – src/config/global.js:**
```javascript
PBFT: {
  VIEW_TIMEOUT_MS: 2000,     // benchmark; VANET thực: 10000+
  TOTAL_NODES:     4,        // f = 1 (tolerate 1 Byzantine fault)
  // f = Math.floor((TOTAL_NODES - 1) / 3)
  // require: 2f+1 = 3 votes for PREPARE/COMMIT
}

POC_BFT: {                           // ★ v2.3
  ENABLED:                 true,
  WEIGHTED_QUORUM_THRESHOLD: 0.6667, // 2/3 by CS weight
  HANDOFF_CS_CAP:          0.3,      // Fix B: max external cert CS
  WEIGHT_SNAPSHOT_DELAY:   5,        // blocks before snapshot used
}

METRICS: {
  TPS_WINDOW_MS: 10000       // rolling window cho TPS measurement
}
```

### **Layer 1 (PoW – deprecated, kept for Genesis block):**
```javascript
MINING: {
  DEFAULT_DIFFICULTY: 4,    // genesis block only
  DEFAULT_REWARD:     0,
  MAX_NONCE:          1000000
}
```

### **Layer 2 (Mempool):**
```javascript
{
  mempoolMaxSize:     10000,
  headerSyncInterval: 60000,  // light node
  utxoUpdateInterval: 30000   // light node
}
```

---

## 🏷️ **9. BLOCK STRUCTURE – v2.4**

```javascript
Block {
  index:        3,
  previousHash: "abc123...",
  merkleRoot:   "def456...",
  timestamp:    1706185200000,
  transactions: [ TX, TX, ... ],

  // PoC-BFT v2.3 – THAM GIA VÀO HASH (★ Fix A):
  weightSnapshot:       { "pbft-node-0": 0.35, "pbft-node-1": 0.30, ... },
  weightSnapshotHeight: 47,

  // Smart contract output v2.3.1 – THAM GIA VÀO HASH:
  contractResults: [
    { txHash: "...", stateChange: {...}, events: [...] }
  ],

  // Hash = SHA-256({index, previousHash, merkleRoot, timestamp, transactions,
  //                 weightSnapshot, weightSnapshotHeight, contractResults})
  hash: "sha256_hex_64",

  // PBFT metadata – KHÔNG vào hash:
  view:       0,
  sequence:   3,
  proposer:   "pbft-node-0",

  // Proof of finality – KHÔNG vào hash (added AFTER 2f+1 COMMIT votes):
  commitProofs: [
    { nodeId: "pbft-node-0", signature: "ecdsa_base64..." },
    { nodeId: "pbft-node-1", signature: "ecdsa_base64..." },
    { nodeId: "pbft-node-2", signature: "ecdsa_base64..." }
    // signature = ECDSA_sign(JSON.stringify({type:'COMMIT',view,sequence,blockHash}), privKey)
  ],

  // Post-execution metadata v2.4 – KHÔNG vào hash (set bởi ExecutionEngine.finalizeBlock()):
  appHash: "sha256_hex_64"  // sha256(sorted battery state) — null nếu chưa finalize
}
```

---

## 📝 **10. TROUBLESHOOTING GUIDE**

### **Common Data Flow Issues:**

1. **Transaction Stuck in Mempool**
   - Kiểm tra Layer 0: Gossip connectivity
   - Verify: isPrimary() có trả về true không? → `GET /pbft/status`
   - Kiểm tra auto-proposal: `POST /pbft/auto-propose/start`

2. **PBFT Consensus Không Đạt**
   - Layer 1: Có đủ 2f+1 nodes online không? (`GET /nodes`)
   - Kiểm tra VIEW_TIMEOUT_MS có phù hợp network latency không
   - Xem `messageBuffer` (T2): future-view messages có bị drop không?

3. **Blockchain Sync Failures**
   - Dùng `syncOnStartup()` (validatePeerBlocksPBFT) thay vì `POST /blockchain/sync`
   - Kiểm tra commitProofs: ≥ 2f+1 valid ECDSA signatures

4. **Stealth TX Không Scan Được**
   - Đảm bảo `scanPrivKey` và `spendPubKey` đúng với wallet đã tạo
   - TX phải có `isAnonymous: true` và `ephemeralPubKey` không null
   - `tx.to` là compressed EC point hex (66 chars), không phải hash

5. **Light Node Verification Errors**
   - Kiểm tra block header chain integrity
   - Full node phải có endpoint `POST /block/:index/merkle-proof`

### **Debug Commands:**
```bash
# PBFT status
curl http://localhost:3001/pbft/status

# Start auto-proposal
curl -X POST http://localhost:3001/pbft/auto-propose/start \
     -H "Content-Type: application/json" \
     -d '{"intervalMs": 3000, "txThreshold": 1}'

# Scan stealth TX
curl -X POST http://localhost:3001/wallet/scan-stealth \
     -H "Content-Type: application/json" \
     -d '{"walletName": "alice"}'

# Network nodes
curl http://localhost:3001/nodes

# Mempool state
curl http://localhost:3001/mempool

# Blockchain info
curl http://localhost:3001/blockchain/info

# Metrics (TPS, latency)
curl http://localhost:3001/metrics
```

---

## 📚 **11. REFERENCES**

- **PBFT**: Castro & Liskov (1999) – "Practical Byzantine Fault Tolerance"
- **Stealth Address**: Dark Wallet proposal; Todd (2014) – Stealth addresses using ECDH
- **Gossip Protocol**: Epidemic-style message dissemination
- **SPV**: Simplified Payment Verification (Nakamoto, 2008)
- **Merkle Trees**: Cryptographic hash trees
- **ECDSA + Hash-Then-Sign**: FIPS 186-4, secp256k1 curve (Bitcoin standard)
- **ECDH**: RFC 6239 – elliptic curve Diffie-Hellman for shared secret

---

*Cập nhật: 2026-04-10 – phản ánh v2.4 (6-layer architecture, Execution Layer tách biệt, block.appHash + _computeStateRoot)*
