# 📡 VANET Blockchain Foundation – API Reference

> **Base URL:** `http://localhost:{PORT}` (mặc định: 3000)  
> **Content-Type:** `application/json` (tất cả requests và responses)  
> **Cập nhật lần cuối:** 2026-04-09 | **Phiên bản:** 2.4 (PoC-BFT + Smart Contract + Execution Layer)

---

## Mục Lục

| Domain | Prefix | Số endpoints |
|---|---|---|
| [Blockchain](#1-blockchain) | `/blockchain` | 8 |
| [Wallet](#2-wallet) | `/wallet` | 10 |
| [PBFT Consensus](#3-pbft-consensus) | `/pbft` | 10 (+2 v2.3) |
| [Health & Metrics](#4-health--metrics) | `/` | 4 |
| [Gossip Network](#5-gossip-network) | `/gossip` | 10 |
| [Nodes](#6-nodes) | `/nodes` | 2 |
| [Mempool](#7-mempool) | `/mempool` | 1 |
| [**Battery NFT ★v2.3.1**](#8-battery-nft) | `/battery` | 8 |

---

## 1. Blockchain

### `GET /blockchain`

Trả về toàn bộ blockchain (tất cả blocks + metadata). **Chú ý:** response có thể rất lớn với chain dài.

**Response:**
```json
{
  "success": true,
  "nodeId": "node-3000",
  "blockchain": {
    "blocks": [
      {
        "index": 0,
        "previousHash": "0000000000...genesis",
        "hash": "0000abc123...",
        "timestamp": 1740240000000,
        "transactions": [],
        "merkleRoot": "abc123...",
        "nonce": 12345
      }
    ]
  }
}
```

---

### `GET /blockchain/info`

Trả về thông tin tổng quan (không gửi full blocks). Dùng để check block count nhanh khi sync.

**Response:**
```json
{
  "success": true,
  "nodeId": "node-3000",
  "blockchain": {
    "nodeId": "node-3000",
    "totalBlocks": 12,
    "lastBlockHash": "0000abc123def...",
    "lastBlockIndex": 11,
    "genesisBlockHash": "0000genesis..."
  }
}
```

---

### `GET /blockchain/balance/:address`

Tính balance của một địa chỉ từ confirmed blockchain (source of truth). Light client dùng endpoint này thay vì download full chain.

**Path params:**
| Param | Type | Mô tả |
|---|---|---|
| `address` | `string` | Địa chỉ ví (SHA-256 hash của public key) |

**Response:**
```json
{
  "success": true,
  "address": "a1b2c3d4e5f6...",
  "balance": 95,
  "confirmedAt": {
    "blockIndex": 11,
    "blockHash": "0000abc123...",
    "timestamp": 1740240100000
  }
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | `address is required` |
| `500` | Lỗi server |

---

### `GET /blockchain/transactions/:address`

Lịch sử giao dịch đã confirmed của một địa chỉ, kèm thông tin block anchor.

**Path params:**
| Param | Type | Mô tả |
|---|---|---|
| `address` | `string` | Địa chỉ ví |

**Response:**
```json
{
  "success": true,
  "address": "a1b2c3d4e5f6...",
  "count": 3,
  "transactions": [
    {
      "hash": "txhash001...",
      "from": "senderAddr...",
      "to": "a1b2c3d4e5f6...",
      "amount": 50,
      "timestamp": 1740239900000,
      "submittedAt": 1740239890000,
      "committedAt": 1740239900000,
      "blockIndex": 5,
      "blockHash": "0000block5..."
    }
  ]
}
```

---

### `GET /blockchain/block/:index/merkle-proof/:txIndex`

Lấy Merkle proof cho một transaction. Light client dùng để xác minh TX mà không cần download toàn bộ block.

**Path params:**
| Param | Type | Mô tả |
|---|---|---|
| `index` | `integer` | Block index |
| `txIndex` | `integer` | Transaction index trong block |

**Response:**
```json
{
  "success": true,
  "blockIndex": 5,
  "txIndex": 2,
  "transaction": { "hash": "...", "from": "...", "to": "...", "amount": 10 },
  "merkleRoot": "merkleRoot_hash...",
  "proof": [
    { "hash": "sibling_hash_1", "direction": "right" },
    { "hash": "sibling_hash_2", "direction": "left" }
  ],
  "blockHash": "0000block5hash..."
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | `index` hoặc `txIndex` không phải integer |
| `400` | `txIndex out of range` |
| `404` | Block not found / Block has no transactions |

---

### `POST /blockchain/verify-transaction`

Xác thực một transaction có tồn tại trong block bằng Merkle proof. Light client dùng sau khi nhận proof từ full node.

**Request body:**
```json
{
  "transaction": { "hash": "txhash001...", "from": "...", "to": "...", "amount": 10 },
  "proof": [
    { "hash": "sibling_hash_1", "direction": "right" }
  ],
  "merkleRoot": "merkleRoot_hash..."
}
```

**Response:**
```json
{
  "success": true,
  "isValid": true
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | `transaction`, `proof`, hoặc `merkleRoot` bị thiếu |

---

### `GET /blockchain/block/:index/validate`

Kiểm tra tính hợp lệ của một block (PBFT mode mặc định).

**Path params:**
| Param | Type | Mô tả |
|---|---|---|
| `index` | `integer` | Block index |

**Response:**
```json
{
  "success": true,
  "blockIndex": 5,
  "isValid": true,
  "block": { "index": 5, "hash": "...", "previousHash": "..." }
}
```

---

### `POST /blockchain/sync`

Đồng bộ blockchain thủ công với peer data được gửi vào.

v3.0: chuỗi peer phải qua `validatePeerChain`. Trên PBFTNode, đây là `validatePeerBlocksPBFT`: hash khối khớp nội dung, ≥ 2f+1 chữ ký COMMIT hợp lệ của các validator khác nhau. Sau đó `syncFromPeer` **chỉ nối thêm** khối mới:
- phần đầu chuỗi peer phải trùng chuỗi local, nếu không thì từ chối;
- `lastAppHash` của mỗi khối phải bằng appHash local;
- mỗi khối được thực thi qua `finalizeBlock`.

Khối đã commit không bao giờ bị thay. Node không chạy PBFT vẫn thay cả chuỗi.

**Request body:**
```json
{
  "peerBlocks": [ { "index": 0, "hash": "..." }, { "index": 1, "hash": "..." } ],
  "peerMempool": []
}
```

**Response:**
```json
{
  "success": true,
  "synced": true,
  "currentLength": 12,
  "message": "Blockchain updated from peer data"
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | `peerBlocks` array is required |

---

### `POST /transactions` ★ v3.0

Tạo giao dịch **không ký** từ `{fromAddress, toAddress, amount, data?}`, thêm vào mempool và broadcast. Dùng cho thực nghiệm đo throughput/latency. Giao dịch có cả `from/to` lẫn `fromAddress/toAddress`; `hash = sha256(from + to + amount + Date.now())`.

**Request body:**
```json
{ "fromAddress": "a", "toAddress": "b", "amount": 1 }
```

**Response:**
```json
{ "success": true, "transaction": { "id": "tx-…", "from": "a", "to": "b", "amount": 1, "hash": "…", "status": "pending" }, "mempoolSize": 1 }
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | Thiếu `fromAddress`, `toAddress` hoặc `amount`; `amount <= 0`; mempool từ chối (ví dụ `Transaction already committed`; v3.1 O-28: `Transaction not executable: <lý do>` — TX hợp đồng không thực thi được với trạng thái đã commit, vd. `BATTERY_NOT_FOUND`) |

---

### `GET /transactions` ★ v3.0

Tối đa 100 giao dịch trong mempool theo thứ tự FIFO.

**Response:** `{ "success": true, "transactions": [ … ], "count": 1, "nodeId": "1" }`

---

## 2. Wallet

### `POST /wallet/create`

Tạo ví mới (ECDSA secp256k1 key pair). Lưu vào file JSON của node.

**Request body:**
```json
{
  "walletName": "my_wallet"
}
```
> `walletName` không bắt buộc — nếu bỏ qua sẽ tự tạo theo `wallet_<timestamp>`.

**Response:**
```json
{
  "success": true,
  "wallet": {
    "name": "my_wallet",
    "address": "sha256ofPublicKey...",
    "publicKey": "04hexPubKey...",
    "createdAt": 1740240000000
  }
}
```

---

### `GET /wallet/list`

Danh sách tất cả ví đã lưu trên node này.

**Response:**
```json
{
  "success": true,
  "wallets": [
    { "name": "my_wallet", "address": "addr1...", "createdAt": 1740240000000 }
  ],
  "count": 1
}
```

---

### `POST /wallet/login`

Đăng nhập vào một ví để sử dụng làm active wallet.

**Request body:**
```json
{
  "walletName": "my_wallet"
}
```

**Response:**
```json
{
  "success": true,
  "wallet": {
    "name": "my_wallet",
    "address": "addr1...",
    "publicKey": "04hexPubKey..."
  }
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | `walletName is required` |

---

### `POST /wallet/logout`

Đăng xuất khỏi active wallet.

**Response:**
```json
{
  "success": true,
  "message": "Logged out successfully"
}
```

---

### `GET /wallet/active`

Lấy thông tin ví đang active.

**Response (có wallet):**
```json
{
  "success": true,
  "wallet": {
    "name": "my_wallet",
    "address": "addr1...",
    "publicKey": "04hexPubKey...",
    "balance": 95,
    "createdAt": 1740240000000
  }
}
```

**Response (không có wallet):**
```json
{
  "success": false,
  "message": "No active wallet"
}
```

---

### `GET /wallet/:address/balance`

Balance của một địa chỉ cụ thể (tính từ blockchain).

**Path params:**
| Param | Type | Mô tả |
|---|---|---|
| `address` | `string` | Địa chỉ ví |

**Response:**
```json
{
  "success": true,
  "address": "addr1...",
  "balance": 95
}
```

---

### `POST /wallet/transaction`

Tạo transaction mới (ký ECDSA), thêm vào mempool và broadcast qua gossip (v3.0; trước đó giao dịch không vào được mempool). Mempool trả `400` nếu giao dịch đã commit.

**Request body:**
```json
{
  "fromAddress": "senderAddr...",
  "toAddress": "receiverAddr...",
  "amount": 10
}
```

**Response:**
```json
{
  "success": true,
  "transaction": {
    "hash": "txhash001...",
    "from": "senderAddr...",
    "to": "receiverAddr...",
    "amount": 10,
    "signature": "hexsig...",
    "timestamp": 1740240000000,
    "submittedAt": 1740240000000,
    "committedAt": null
  },
  "mempool": { "status": "added" },
  "message": "Transaction created and added to mempool"
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | `fromAddress`, `toAddress`, hoặc `amount` bị thiếu |

---

### `POST /wallet/send-cross-node`

Tạo và broadcast transaction đến các nodes khác trong mạng qua GossipService.

**Request body:**
```json
{
  "fromAddress": "senderAddr...",
  "toAddress": "receiverAddr...",
  "amount": 10
}
```

**Response:** tương tự `/wallet/transaction` nhưng thêm bước broadcast qua gossip.

---

### `POST /wallet/create-stealth-wallet`

Tạo Stealth Wallet với 2 key pairs: **scan key** (tìm TX) và **spend key** (chi tiêu).

**Request body:**
```json
{
  "walletName": "alice_stealth"
}
```

**Response:**
```json
{
  "success": true,
  "wallet": {
    "name": "alice_stealth",
    "scanPublicKey": "04hexScanPubKey...",
    "spendPublicKey": "04hexSpendPubKey...",
    "address": "stealthAddr..."
  }
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | `walletName is required` |

---

### `GET /wallet/stealth-address/:walletName`

Lấy Stealth Address công khai (scan key + spend key) của một ví. Publish cho người gửi.

**Path params:**
| Param | Type | Mô tả |
|---|---|---|
| `walletName` | `string` | Tên stealth wallet |

**Response:**
```json
{
  "success": true,
  "walletName": "alice_stealth",
  "stealthAddress": {
    "scanPublicKey": "04hexScanPubKey...",
    "spendPublicKey": "04hexSpendPubKey..."
  }
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `404` | Stealth wallet not found |

---

### `POST /wallet/send-anonymous`

Gửi Anonymous Transaction dùng Stealth Address (ECDH OTA). Người ngoài không thể liên kết `to` address với receiver. v3.0: giao dịch được thêm vào mempool **và broadcast** qua gossip.

**Request body:**
```json
{
  "fromAddress": "senderAddr...",
  "scanPubKey": "04hexScanPubKey...",
  "spendPubKey": "04hexSpendPubKey...",
  "amount": 25
}
```

**Response:**
```json
{
  "success": true,
  "message": "Anonymous transaction created and added to mempool",
  "transaction": {
    "hash": "txhash002...",
    "from": "senderAddr...",
    "to": "otaOneTimeAddr...",
    "amount": 25,
    "isAnonymous": true,
    "timestamp": 1740240050000
  }
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | Thiếu field bắt buộc |
| `400` | `Insufficient balance` |
| `400` | `Sender wallet not found on this node` |

---

### `POST /wallet/scan-stealth`

Quét blockchain tìm các Stealth TX thuộc về wallet (dùng scan private key).

**Request body:**
```json
{
  "walletName": "alice_stealth"
}
```

**Response:**
```json
{
  "success": true,
  "walletName": "alice_stealth",
  "found": 2,
  "transactions": [
    {
      "hash": "txhash002...",
      "amount": 25,
      "blockIndex": 8,
      "ephemeralPubKey": "04hexEphemeral...",
      "derivedAddress": "otaOneTimeAddr..."
    }
  ]
}
```

---

## 3. PBFT Consensus

> [!NOTE]
> Các endpoint này được dùng bởi PBFTNode tự động qua Gossip trong thực tế. Endpoint trực tiếp phục vụ debug, testing, và benchmark.

### `GET /pbft/status`

Trạng thái hiện tại của PBFT state machine. Dùng cho benchmark script và monitoring.

**Response (v3.0):**
```json
{
  "success": true,
  "status": {
    "nodeId": "2",
    "view": 1,
    "sequence": 5,
    "isPrimary": true,
    "primaryIndex": 1,
    "currentPrimaryNode": "2",
    "isActive": false,
    "totalNodes": 4,
    "f": 1,
    "requiredVotes": 3,
    "hasPendingBlock": false,
    "pendingBlockIndex": null,
    "pendingBlockSeq": null,
    "currentPrepareVotes": 0,
    "currentCommitVotes": 0,
    "consensusMode": "equal_weight_pbft",
    "weightedQuorum": 0.6666666666666666
  },
  "nodeId": "2"
}
```

> [!IMPORTANT]
> **Thay đổi không tương thích (v3.0):** trạng thái nằm trong trường `status` (trước là `pbft`), có thêm `nodeId` ở ngoài. `currentPrimaryNode` là **nodeId thật** của primary (trước là chuỗi `node-{index}`). `primaryIndex` là vị trí (0-based) của primary trong `KNOWN_VALIDATORS` đã sắp. `consensusMode` là `weighted_poc_bft` chỉ khi bật `POC_BFT.WEIGHTED_QUORUM_ENABLED`.
> v3.1 (O-13): `requiredVotes` = kích thước quorum q = ⌈(n+f+1)/2⌉, bằng 2f+1 khi n = 3f+1.

**Errors:**
| Code | Mô tả |
|---|---|
| `500` | `PBFT service not available` |

---

### `POST /pbft/propose`

Nhận PRE-PREPARE message từ Primary node. Trong thực tế được gửi qua Gossip; dùng trực tiếp khi test.

**Request body (PRE-PREPARE message):**
```json
{
  "type": "PRE-PREPARE",
  "view": 0,
  "sequence": 5,
  "senderId": "node-3000",
  "block": { "index": 6, "transactions": [], "timestamp": 1740240100000 },
  "signature": "hexsig..."
}
```

**Response:**
```json
{
  "success": true,
  "result": {
    "accepted": true,
    "reason": "ok"
  }
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | `Expected PRE-PREPARE message` |

---

### `POST /pbft/prepare`

Nhận PREPARE message từ backup node.

**Request body (PREPARE message):**
```json
{
  "type": "PREPARE",
  "view": 0,
  "sequence": 5,
  "senderId": "node-3001",
  "blockHash": "0000abc123...",
  "signature": "hexsig..."
}
```

**Response:**
```json
{
  "success": true,
  "result": {
    "accepted": true,
    "prepared": false
  }
}
```
> `prepared: true` khi đã đủ 2f+1 PREPARE votes.

---

### `POST /pbft/commit`

Nhận COMMIT message.

**Request body (COMMIT message):**
```json
{
  "type": "COMMIT",
  "view": 0,
  "sequence": 5,
  "senderId": "node-3002",
  "blockHash": "0000abc123...",
  "signature": "hexsig..."
}
```

**Response:**
```json
{
  "success": true,
  "result": {
    "accepted": true,
    "committed": true
  }
}
```
> `committed: true` khi đã đủ 2f+1 COMMIT votes và block được thêm vào chain.

---

### `POST /pbft/view-change`

**Hai chế độ sử dụng:**

**Chế độ 1 – Nhận VIEW-CHANGE message từ peer:**
```json
{
  "type": "VIEW-CHANGE",
  "newView": 1,
  "senderId": "2",
  "reason": "ROUND_TIMEOUT",
  "signature": "base64sig..."
}
```
Response: `{ "success": true, "result": { ... } }`

> v3.0: `senderId` phải thuộc `KNOWN_VALIDATORS`, chữ ký **bắt buộc** (ký trên `{type, newView, senderId, reason}`, và digest khối đang khoá nếu có). Thiếu chữ ký hoặc public key thì `result.accepted = false`.
>
> v3.1 (O-18): thêm trường `checkpoint` (khối cuối đã commit, có `commitProofs`; `null` khi chuỗi chỉ có genesis) và `prepared` (khối đang khoá + prepared cert, hoặc `null`). Payload ký: `{type, newView, senderId, reason, checkpointIndex?, checkpointHash?, preparedHash?}` (trường `?` chỉ có khi thành phần tương ứng khác `null`). Checkpoint hoặc cert sai → `accepted = false`. `newView ≤ view` hiện tại → `accepted = false`. Đủ phiếu **không** còn đổi view ngay: primary của `newView` gửi NEW-VIEW (`result.viewChanged = true`, `result.newViewMessage`), node khác trả `result.awaitingNewView = true` và chờ NEW-VIEW.

**Chế độ 2 – Trigger view change từ node hiện tại (body rỗng):** node tự ký và gửi **1 phiếu** VIEW-CHANGE; cần ≥ 2f+1 phiếu và NEW-VIEW hợp lệ mới đổi view.
```json
{}
```
Response:
```json
{
  "success": true,
  "viewChangeMessage": {
    "type": "VIEW-CHANGE",
    "newView": 1,
    "senderId": "node-3000",
    "signature": "hexsig..."
  }
}
```

---

### `GET /pbft/new-view` (v3.1, O-18)

NEW-VIEW mà node đã gửi hoặc đã chấp nhận cho view hiện tại. `newView = null` ở view 0 (view khởi đầu không cần NEW-VIEW). Node bắt kịp view (`PBFTNode._fetchNewViewFromPeers`) gọi endpoint này ở các peer rồi tự kiểm tra bằng `onNewView`.

**Response:**
```json
{
  "success": true,
  "view": 1,
  "newView": {
    "type": "NEW-VIEW",
    "newView": 1,
    "senderId": "2",
    "viewChanges": [
      { "type": "VIEW-CHANGE", "newView": 1, "senderId": "3", "reason": "WATCHDOG_SILENCE",
        "checkpoint": { "ref": "<hash khối cuối đã commit>" },
        "prepared": { "view": 0, "sequence": 7, "blockHash": "…", "prePrepare": { "senderId": "1", "signature": "…" },
                      "prepares": [ { "senderId": "3", "signature": "…" }, { "senderId": "4", "signature": "…" } ],
                      "blockRef": "…" },
        "timestamp": 1792596072630, "signature": "…" }
    ],
    "checkpoints": { "<hash>": { "index": 6, "hash": "<hash>", "view": 0, "sequence": 6, "commitProofs": [ … ], "…": "…" } },
    "blocks": { "<blockHash>": { "index": 7, "…": "…" } },
    "o": { "height": 7, "view": 0, "blockHash": "…" },
    "timestamp": 1792596072700,
    "signature": "…"
  }
}
```

- `viewChanges` = tập V; khối checkpoint và khối prepared tách ra `checkpoints` / `blocks` (mỗi khối một bản), VIEW-CHANGE tham chiếu theo hash.
- `o` = khối primary mới phải đề xuất lại ở độ cao min-s + 1, hoặc `null`.
- Chữ ký primary phủ `{type, newView, senderId, viewChanges: [{senderId, signature}], o}`.

---

## 4. Health & Metrics

### `GET /health`

Liveness check. Dùng trước benchmark để confirm node đang chạy.

**Response:**
```json
{
  "success": true,
  "nodeId": "node-3000",
  "port": 3000,
  "status": "healthy",
  "timestamp": 1740240000000
}
```

---

### `GET /metrics`

Tổng hợp số liệu benchmark realtime: TPS, latency, mempool. Dùng cho benchmark script.

**Cách đo:**
- **TPS:** đếm TX trong blocks commit trong `windowMs` giây gần nhất
- **Latency:** `avg(commitTime - submitTime)` của 10 blocks cuối. v3.0: `commitTime = block.committedAt` (fallback `tx.committedAt` cho khối cũ), `submitTime = tx.submittedAt` (fallback `tx.timestamp`)

**Response:**
```json
{
  "success": true,
  "nodeId": "node-3000",
  "timestamp": 1740240100000,
  "blockchain": {
    "totalBlocks": 12,
    "lastBlockIndex": 11,
    "lastBlockTimestamp": 1740240095000
  },
  "mempool": {
    "pendingTxCount": 3
  },
  "tps": {
    "windowMs": 10000,
    "confirmedTxCount": 5,
    "estimatedTps": 0.5
  },
  "latency": {
    "avgMs": 143.5,
    "samples": 12
  }
}
```
> `latency.avgMs = null` nếu chưa có khối nào có thời điểm commit.

**Config** (`src/config/global.js`):
```javascript
METRICS: { TPS_WINDOW_MS: 10000 }  // benchmark; VANET thực: 30000-60000
```

---

### `GET /database/info`

Thống kê storage: số wallets, blocks, mempool TX, network nodes.

**Response:**
```json
{
  "success": true,
  "database": {
    "wallets": 3,
    "blocks": 12,
    "mempoolTransactions": 2,
    "networkNodes": 4,
    "path": "./data/node-3000"
  },
  "lastBlock": { "index": 11, "hash": "9f2c…", "appHash": "3b7e…" }
}
```
> v3.0: thêm `lastBlock` (`null` nếu chuỗi rỗng).

---

### `GET /database/appHash/:index` ★ v3.0

`hash` và `appHash` của khối có `index`. Dùng để so trạng thái thực thi giữa các node (thực nghiệm C4).

**Response:**
```json
{ "success": true, "index": 5, "hash": "9f2c…", "appHash": "3b7e…" }
```

**Errors:**
| Code | Mô tả |
|---|---|
| `404` | `Block not found` |

---

### `POST /transaction/broadcast`

Thêm transaction vào mempool và broadcast đến toàn mạng qua GossipService.

**Request body:**
```json
{
  "transaction": {
    "hash": "txhash001...",
    "from": "senderAddr...",
    "to": "receiverAddr...",
    "amount": 10,
    "signature": "hexsig...",
    "timestamp": 1740240000000
  }
}
```

**Response:**
```json
{
  "success": true,
  "message": "Transaction broadcasted successfully",
  "transaction": {
    "hash": "txhash001...",
    "from": "senderAddr...",
    "to": "receiverAddr...",
    "amount": 10
  }
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | `Transaction is required` |
| `400` | `Invalid transaction structure` |

---

## 5. Gossip Network

### `POST /gossip/receive`

**Internal endpoint** – nhận message từ peer khác qua gossip protocol. Tự động được gọi bởi các nodes trong mạng.

**Headers:**
| Header | Mô tả |
|---|---|
| `X-Node-ID` | Node ID của sender |
| `X-Message-Type` | Loại message (NEW_BLOCK, PBFT_MESSAGE, ...) |

**Request body (gossip message format):**
```json
{
  "type": "NEW_BLOCK",
  "data": { "index": 6, "hash": "..." },
  "timestamp": 1740240100000,
  "senderId": "node-3001"
}
```

**Response:**
```json
{
  "success": true,
  "message": "Message đã được xử lý",
  "receivedAt": "2026-02-26T14:30:00.000Z"
}
```

---

### `GET /gossip/peers`

Danh sách peers đã kết nối kèm health status.

**Response:**
```json
{
  "peers": [
    {
      "url": "http://localhost:3001",
      "id": "peer-001",
      "health": { "healthy": true, "lastSeen": 1740240090000 }
    }
  ],
  "total": 3,
  "nodeId": "node-3000"
}
```

---

### `POST /gossip/peers`

Thêm peer mới vào gossip network.

**Request body:**
```json
{
  "url": "http://localhost:3003",
  "id": "peer-003"
}
```

**Response:**
```json
{
  "success": true,
  "message": "Peer đã được thêm",
  "peer": { "url": "http://localhost:3003", "id": "peer-003" }
}
```

---

### `DELETE /gossip/peers/:url`

Xóa peer khỏi gossip network.

**Path params:**
| Param | Type | Mô tả |
|---|---|---|
| `url` | `string` (URL-encoded) | URL của peer cần xóa |

**Response:**
```json
{
  "success": true,
  "message": "Peer đã được xoá",
  "peer": { "url": "http://localhost:3003", "id": "peer-003" }
}
```

---

### `GET /gossip/status`

Trạng thái của GossipService.

**Response:**
```json
{
  "isRunning": true,
  "nodeId": "node-3000",
  "peersCount": 3,
  "messageHistorySize": 47,
  "options": {
    "retryAttempts": 3,
    "retryDelay": 1000,
    "messageTTL": 60000,
    "heartbeatInterval": 30000
  }
}
```

---

### `POST /gossip/broadcast`

Broadcast một message tùy chỉnh đến toàn mạng.

**Request body:**
```json
{
  "type": "NEW_BLOCK",
  "data": { "index": 6, "hash": "..." }
}
```

**Response:**
```json
{
  "success": true,
  "message": "Message đã được broadcast",
  "messageId": "NEW_BLOCK_node-3000_1740240100000"
}
```

---

### `POST /gossip/blocks`

Broadcast một block mới đến toàn mạng.

**Request body:** Block object đầy đủ.

**Response:**
```json
{
  "success": true,
  "message": "Block mới đã được broadcast",
  "blockHash": "0000abc123..."
}
```

> **v3.1 (O-07):** trên node PBFT, khối nhận qua `NEW_BLOCK` **không được nối vào chuỗi**. Nếu `index` ≥ độ dài chuỗi local, node chỉ chạy đồng bộ có kiểm chứng từ peer (`validatePeerChain`: verify ECDSA `commitProofs`, rồi `syncFromPeer` qua `finalizeBlock`). Response vẫn `success: true` vì route chỉ phát tin, không có nghĩa là khối đã được nhận.

---

### `POST /gossip/transactions`

Broadcast một transaction mới đến toàn mạng.

**Request body:** Transaction object đầy đủ.

**Response:**
```json
{
  "success": true,
  "message": "Transaction mới đã được broadcast",
  "transactionId": "txhash001..."
}
```

---

### `POST /gossip/start` / `POST /gossip/stop`

Khởi động hoặc dừng GossipService.

**Response:**
```json
{
  "success": true,
  "message": "GossipService đã được khởi động"
}
```

---

## 6. Nodes

### `GET /nodes`

Danh sách tất cả peer nodes đã đăng ký trong gossip network.

**Response:**
```json
{
  "success": true,
  "count": 3,
  "nodes": [
    { "url": "http://localhost:3001", "id": "peer-001" },
    { "url": "http://localhost:3002", "id": "peer-002" }
  ]
}
```

---

### `POST /nodes/register`

Đăng ký một hoặc nhiều node mới vào mạng. Duplicate được tự động bỏ qua.

**Request body:**
```json
{
  "urls": [
    { "url": "http://localhost:3001" },
    { "url": "http://localhost:3002" }
  ]
}
```

**Response:**
```json
{
  "success": true,
  "added": [
    { "url": "http://localhost:3002", "id": "peer-abc12" }
  ],
  "skipped": [
    { "url": "http://localhost:3001", "reason": "already registered" }
  ],
  "totalNodes": 3,
  "nodes": [ ... ]
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | `urls array is required` |

---

## 7. Mempool

### `GET /mempool`

Danh sách transactions đang chờ xử lý trong mempool (chưa được commit vào block).

**Response:**
```json
{
  "success": true,
  "nodeId": "node-3000",
  "mempool": {
    "size": 2,
    "transactions": [
      {
        "hash": "txhash001...",
        "from": "senderAddr...",
        "to": "receiverAddr...",
        "amount": 10,
        "submittedAt": 1740240000000,
        "committedAt": null
      }
    ]
  }
}
```

---

## Phụ Lục: Cấu Trúc Message Types

Danh sách `MESSAGE_TYPES` hợp lệ trong Gossip protocol (`broadcastService.js`):

| Type | Mô tả |
|---|---|
| `NEW_BLOCK` | Block mới được tạo |
| `NEW_TRANSACTION` | Transaction mới |
| `BLOCK_REQUEST` | Yêu cầu block từ peer |
| `BLOCK_RESPONSE` | Phản hồi với block được yêu cầu |
| `CHAIN_SYNC` | Đồng bộ chain |
| `PEER_DISCOVERY` | Khám phá peer mới |
| `PEER_ANNOUNCEMENT` | Thông báo peer mới join |
| `PEER_LEAVE` | Thông báo peer rời mạng |
| `HEARTBEAT` | Kiểm tra sức khỏe peer |
| **`PBFT_MESSAGE`** | PBFT consensus (PRE-PREPARE/PREPARE/COMMIT/VIEW-CHANGE/NEW-VIEW/HEARTBEAT/EVIDENCE) |
| `CONSENSUS_VOTE` | Vote trong consensus |
| `CONSENSUS_PROPOSAL` | Proposal trong consensus |
| `CUSTOM` | Message tùy chỉnh |

## Phụ Lục: Cấu Trúc Transaction Object

```json
{
  "hash": "sha256_of_tx_fields",
  "from": "sha256_of_sender_public_key",
  "to": "sha256_of_receiver_public_key",
  "amount": 10,
  "signature": "ecdsa_signature_hex",
  "timestamp": 1740240000000,
  "submittedAt": 1740240000000,
  "committedAt": 1740240010000,
  "isAnonymous": false,
  "ephemeralPubKey": null
}
```

| Field | Mô tả |
|---|---|
| `hash` | SHA-256 của các fields TX |
| `from` | Địa chỉ người gửi |
| `to` | Địa chỉ người nhận (OTA nếu stealth) |
| `signature` | Chữ ký ECDSA secp256k1 |
| `submittedAt` | Set ngay khi `createTransaction()` được gọi (= lúc client POST /wallet/transaction), **trước khi** vào mempool. Latency đo được = mempool waiting + PBFT consensus time |
| `committedAt` | Set = `block.timestamp` khi `_handlePBFTCommit()` chạy (null nếu chưa confirmed) |
| `isAnonymous` | `true` nếu là Stealth TX |
| `ephemeralPubKey` | R = r×G, compressed secp256k1 point, **33 bytes → 66 hex chars** (chỉ có trong Stealth TX) |

## Phụ Lục: Normal TX vs Anonymous TX

| | `/wallet/transaction` (Normal) | `/wallet/send-anonymous` (Stealth) |
|---|---|---|
| **Request: `fromAddress`** | ✅ required | ✅ required |
| **Request: `toAddress`** | ✅ required | ❌ không có – tự tính từ ECDH |
| **Request: `scanPubKey`** | ❌ | ✅ required (receiver's scan public key) |
| **Request: `spendPubKey`** | ❌ | ✅ required (receiver's spend public key) |
| **Request: `amount`** | ✅ required | ✅ required |
| **TX.to** | SHA-256(receiverPublicKey) – địa chỉ thực | **OTA** = t×G + P (one-time address, mỗi TX khác nhau) |
| **TX.isAnonymous** | ❌ (field không có) | `true` |
| **TX.ephemeralPubKey** | ❌ (field không có) | R = r×G (33 bytes compressed hex) |

**Điểm quan trọng về `to` trong Stealth TX:**
`to` = **OTA (One-Time Address)** = EC point `t×G + P` (compressed hex). Đây không phải stealth address của receiver mà là địa chỉ one-time được tính từ ECDH shared secret. Mỗi lần Bob gửi TX cho cùng một Alice, OTA hoàn toàn khác nhau (vì `r` random mỗi lần) → **unlinkability**.

---

## 8. Battery NFT ★ v2.3.1

> [!NOTE]
> Các endpoint write (`/mint`, `/deposit`, `/measure`, `/return`, `/rent`) chỉ hoạt động trên **StationNode** (oracle node tại trạm sạc).  
> Các endpoint read (`GET /:id`, `/owner/:nodeId`, `/cs/:nodeId`) hoạt động trên bất kỳ node nào có battery state đã được sync.
>
> **★ v2.3.1 — Tất cả write operations là async.** TX được submit vào mempool → PBFT consensus → ExecutionEngine validate → block finalize. Kết quả phản ánh trong state sau ~2–5s.
>
> **v3.1 (O-09):** TX pin được thêm vào mempool của trạm **và gossip tới các peer** (`StationNode._submitStationTx`), nên lên chuỗi được dù trạm không phải primary. Mempool và `WalletService` chấp nhận `amount = 0` khi TX có `txType`. Giao dịch thường vẫn yêu cầu `amount > 0`.

### `POST /battery/mint`

Đăng ký battery NFT mới lên chain. Station là oracle – chỉ station được mint.

> **★ v2.3.1 — Async operation:** Response trả về ngay `{ txHash, status: 'pending' }`. Battery state chỉ có sau khi PBFT commit (~2–5s). Client cần poll `GET /battery/:batteryId` để confirm.
>
> Contract validation (Zod schema + business rules) được enforce bởi `BatteryNFTContract` trong **Execution Layer (L3)** — mỗi validator independently verify trước khi vote PREPARE. Nếu TX invalid → block bị reject → battery không xuất hiện trong state.

**Request body:**
```json
{
  "batteryId":          "BAT-CATL-001",
  "ownerNodeId":        "vehicle-node-1",
  "nominalCapacity":    75,
  "maxCycle":           500,
  "manufacturer":       "CATL",
  "initialCycleCount":  0,
  "initialHealthScore": 100
}
```

**Response `201`:**
```json
{
  "success": true,
  "txHash":    "sha256hexhash...",
  "batteryId": "BAT-CATL-001"
}
```

> **Note:** Response trên là từ StationNode khi submit TX vào mempool — battery chưa on-chain tại thời điểm này. Poll `GET /battery/BAT-CATL-001` sau ~2–5s để xác nhận.

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | Thiếu field bắt buộc |
| `403` | Non-StationNode không được mint |

---

### `GET /battery/:batteryId`

Lấy thông tin battery từ Execution Layer state store (O(1) lookup).

**Response:**
```json
{
  "success": true,
  "battery": {
    "batteryId":      "BAT-CATL-001",
    "ownerNodeId":    "vehicle-node-1",
    "cycleCount":     150,
    "healthScore":    88,
    "depositStatus":  "available",
    "nominalCapacity": 75,
    "maxCycle":        500,
    "manufacturer":   "CATL",
    "mintedAt":       1740240000000,
    "lastUpdatedAt":  1740250000000
  }
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `404` | Battery not found |
| `503` | Execution Layer chưa khởi tạo |

---

### `POST /battery/:batteryId/deposit`

Vehicle gửi battery vào slot vật lý của station.

**Request body:**
```json
{
  "ownerNodeId": "vehicle-node-1",
  "slotId":      "slot-3"
}
```
> `slotId` tùy chọn – nếu bỏ qua, station tự chọn slot trống đầu tiên.

**Response:**
```json
{
  "success": true,
  "slotId":  "slot-3",
  "txHash":  "sha256hexhash..."
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | Battery không on-chain / đã đang sử dụng |
| `400` | Không còn slot trống |
| `403` | Non-StationNode |

---

### `POST /battery/:batteryId/measure`

Station oracle đo lường battery và tạo BATTERY_MEASURE TX có chữ ký.  
Pre-check monotonic invariant tại StationNode (reject nhanh trước khi broadcast). Invariant cũng được enforce lại tại contract layer (`BatteryNFTContract._handleMeasure()`) trước khi block finalize — hai tầng bảo vệ.

**Request body:**
```json
{
  "cycleCount":  160,
  "healthScore": 85
}
```

**Response:**
```json
{
  "success": true,
  "txHash": "sha256hexhash..."
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `400` | `Invariant violation: cycleCount X < current Y` |
| `400` | `healthScore must be in [0, 100]` |
| `404` | Battery not found on-chain |
| `403` | Non-StationNode |

---

### `POST /battery/:batteryId/return`

Station trả battery về cho owner sau khi sạc xong. Release slot vật lý, tạo BATTERY_RETURN TX.

**Request body:**
```json
{
  "ownerNodeId": "vehicle-node-1"
}
```

**Response:**
```json
{
  "success": true,
  "txHash": "sha256hexhash..."
}
```

---

### `GET /battery/owner/:nodeId`

Lấy tất cả batteries của một node (O(k), từ owner index trong BatteryStateStore).

**Response:**
```json
{
  "success":   true,
  "nodeId":    "vehicle-node-1",
  "count":     2,
  "batteries": [
    { "batteryId": "BAT-CATL-001", "cycleCount": 160, "healthScore": 85 },
    { "batteryId": "BAT-CATL-002", "cycleCount": 320, "healthScore": 72 }
  ]
}
```

---

### `GET /battery/cs/:nodeId`

Lấy Contribution Score (CS) của một node (dùng cho PoC-BFT weighted voting debug).

**Response:**
```json
{
  "success":     true,
  "nodeId":      "vehicle-node-1",
  "nodeCS":      0.72,
  "components": {
    "batteryCount":  2,
    "avgHealth":     0.785,
    "depositRatio":  0.5
  }
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `503` | CooperationService không khả dụng (non-station node) |

---

## Appendix – PBFT v2.3 Endpoints Mới

### `GET /pbft/publicKey`

Trả về public key của node (dùng để peer exchange trước sync).

**Response:**
```json
{
  "success":   true,
  "nodeId":    "node-3000",
  "publicKey": "-----BEGIN PUBLIC KEY-----\n..."
}
```

---

### `GET /pbft/cs-certificate` ★ v2.3

> **v3.1 (D2, 2026-10-25):** PoC-BFT tách khỏi luồng đồng thuận. `PBFTNode` không tạo `CooperationService` nên endpoint trả `503` (`CooperationService not available …`); chỉ `StationNode` (có service cho route `/battery`) còn trả chứng chỉ. Mã giữ nguyên để triển khai lại.

Xuất CS certificate đã ký của StationNode – dùng khi handoff sang zone mới (Fix B).

**Response:**
```json
{
  "success": true,
  "certificate": {
    "nodeId":    "station-001",
    "nodeCS":    0.72,
    "issuedAt":  1740250000000,
    "expiresAt": 1740336400000,
    "signature": "base64ecdsasig..."
  }
}
```

**Errors:**
| Code | Mô tả |
|---|---|
| `503` | CooperationService not available |

---

### `GET /pbft/consensus-mode` ★ v2.3

> **v3.1 (D2, 2026-10-25):** luôn trả `mode: "equal_weight_pbft"`, `weightedQuorum: null` (không node nào inject `CooperationService` vào `PBFTService`; `WEIGHTED_QUORUM_ENABLED = false`).

Cho biết node đang chạy PoC-BFT weighted mode hay equal-weight PBFT.

**Response:**
```json
{
  "success":       true,
  "nodeId":        "node-3000",
  "mode":          "weighted_poc_bft",
  "weightedQuorum": 0.6667
}
```
> `mode` = `"equal_weight_pbft"` nếu `cooperationService` chưa inject.

---

### `POST /pbft/auto-propose/start` / `POST /pbft/auto-propose/stop` ★ v2.1

Bắt đầu / dừng auto-proposal loop (T5).

**Start request body:**
```json
{
  "intervalMs":   3000,
  "txThreshold":  1
}
```

**Response:**
```json
{ "success": true, "message": "Auto-proposal started", "intervalMs": 3000, "txThreshold": 1 }
```
