# 📊 PROJECT STATUS – VANET Blockchain Foundation

> **Cập nhật lần cuối:** 2026-02-23 (Thesis v2.1 – Benchmark Infrastructure)
> File này thay thế: `accountBalance.md`, `coreFunctionUsage.md`, `peerSelection.md`
> Xem chi tiết implementation trong `checkpoint.md`


---

## 🟢 ĐÃ HOÀN THÀNH

### Core Blockchain
| Feature | Mô tả |
|---|---|
| Block + Merkle Tree | `src/core/block.js` – hash key bao gồm merkleRoot |
| PoW Mining | `src/core/blockchain.js` – difficulty từ `config/global.js` (`DEFAULT_DIFFICULTY=4`) |
| Genesis Block | `blockchainNode.js` – dùng `generateHash()` qua PoW đúng chuẩn |
| Block Validation | `validateBlock()`, `validateSingleBlock()` – unified difficulty prefix |
| Blockchain Sync | `syncWithPeerData()`, `validatePeerBlocks()` – Longest Chain Rule |
| Merkle Proof API | `GET /block/merkleRoot/:index`, `POST /block/verifyTx` |

### Balance & Wallet
| Feature | Mô tả |
|---|---|
| ✅ **Balance từ Blockchain** | `blockchain.calculateBalance(address)` – source of truth, không file JSON |
| ✅ **TX History** | `blockchain.getConfirmedTransactions(address)` |
| ✅ **WalletService injection** | `WalletService(nodeId, mempool, blockchain)` – blockchain injected |
| ECDSA Wallet | `cryptoService.js` – secp256k1, sign/verify, SHA-256 |
| File-based wallet storage | `data/{nodeId}/wallets/*.json` – chỉ lưu keys, không lưu balance |

### Network
| Feature | Mô tả |
|---|---|
| Gossip Protocol | `src/network/broadcast/protocols/gossip/gossipService.js` |
| ✅ **Auto-Sync on Startup** | `blockchainNode.syncOnStartup()` – parallel peer info fetch, picks longest valid chain |
| ✅ **Light Client Balance API** | `GET /blockchain/balance/:address` – trả balance + block anchor |
| ✅ **TX History API** | `GET /blockchain/transactions/:address` – confirmed TXs với blockIndex/blockHash |
| ✅ **Merkle Proof API** | `GET /blockchain/block/:index/merkle-proof/:txIndex` |
| ✅ **TX Verify API** | `POST /blockchain/verify-transaction` – Merkle proof verification |
| ✅ **Block Validate API** | `GET /blockchain/block/:index/validate` |
| ✅ **Manual Sync API** | `POST /blockchain/sync` – đồng bộ từ peer data gửi vào |

### Architecture
| Feature | Mô tả |
|---|---|
| Route Separation | `routes/blockchain.js`, `routes/mempool.js`, `routes/health.js`, `routes/nodes.js` (các route tách khỏi Node) |
| Config Centralized | `src/config/global.js` – difficulty, port, genesis hash |
| 3 Node Types | Full node, Light node, Mining node |

---

## 🟢 ĐÃ HOÀN THÀNH – THESIS FEATURES (v2.0)

### BFT Consensus (PBFT)

| Feature | File | Ghi chú |
|---|---|---|
| ✅ **PBFTService** | `src/consensus/pbftService.js` | 3 pha PRE-PREPARE/PREPARE/COMMIT + View Change |
| ✅ **PBFTNode** | `src/node/pbftNode.js` | extends BlockchainNode, DI pattern |
| ✅ **PBFT Routes** | `src/routes/pbft.js` | POST /pbft/propose, /prepare, /commit, /view-change; GET /status (view, seq, votes) |
| ✅ **Block PBFT fields** | `src/core/block.js` | view, sequence, proposer, commitProofs[] – backward compat |
| ✅ **Dual-mode validation** | `src/core/blockchain.js` | validateSingleBlock(mode='pbft'\|'pow') |
| ✅ **PBFT Sync Validation** | `src/core/blockchain.js` | validatePeerBlocksPBFT() – reject chain giả khi sync |
| ✅ **PBFT Gossip Listener** | `src/node/pbftNode.js` | setupGossipListeners() override – nhận PBFT_MESSAGE gossip |
| ✅ **PBFT_MESSAGE in MESSAGE_TYPES** | `broadcastService.js` [NEW v2.1] | Fix critical: PBFT_MESSAGE đăng ký để validateMessage() không reject |
| ✅ **PBFT_MESSAGE Gossip Handler** | `gossipService.js` [NEW v2.1] | case PBFT_MESSAGE emit event → PBFTNode xử lý |
| ✅ **PBFT View Timeout Config** | `config/global.js` [NEW v2.1] | `PBFT.VIEW_TIMEOUT_MS` configurable (benchmark vs VANET) |
| ✅ **PoW deprecated** | `src/core/blockchain.js` | generateHash(), nonce đánh dấu @deprecated |
| ✅ **Unit Tests PBFT** | `test/consensus/pbftService.test.js` | **21 tests** + **4 tests validatePeerBlocksPBFT** – 100% pass |

**PBFT Properties:**
- Fault tolerance: chịu f node Byzantine khi n ≥ 3f+1 (min 4 nodes)
- Block finality: deterministic (không rollback)
- Signature: mỗi PBFT message có ECDSA signature via CryptoService

### Anonymous Transactions (Stealth Address)

| Feature | File | Ghi chú |
|---|---|---|
| ✅ **StealthService** | `src/service/stealthService.js` | ECDH-based OTA: generateOTA, scan, derivePrivKey |
| ✅ **Transaction factory** | `src/core/transaction.js` | isAnonymous, ephemeralPubKey – backward compat |
| ✅ **WalletService stealth** | `src/service/walletService.js` | createStealthWallet(), getStealthAddress(), scanForStealthTX() |
| ✅ **Stealth Routes** | `src/routes/wallet.js` | POST /create-stealth-wallet, /send-anonymous, /scan-stealth; GET /stealth-address/:name |
| ✅ **Unit Tests Stealth** | `test/service/stealthService.test.js` | **14 tests** – 100% pass |

**Stealth Address Properties (Monero-style):**
- Unlinkability: observer không biết OTA thuộc về ai
- ECDH: r×S = s×R (Bob và Alice tính cùng shared_secret)
- Thư viện: `@noble/secp256k1` v1.7.1 (CJS-compatible)

---

## 🟢 ĐÃ HOÀN THÀNH – BENCHMARK INFRASTRUCTURE (v2.1)

| Feature | File | Mô tả |
|---|---|---|
| ✅ **TX Timestamps** | `transaction.js` | `submittedAt` (tạo) + `committedAt` (sau PBFT commit) → latency = diff |
| ✅ **committedAt setter** | `pbftNode.js` | `_handlePBFTCommit()` set `tx.committedAt = block.timestamp` |
| ✅ **GET /metrics** | `routes/health.js` | TPS rolling 10s + avg latency + mempool size |
| ✅ **METRICS config** | `config/global.js` | `METRICS.TPS_WINDOW_MS = 10000`, latency buckets |
| ✅ **validatePeerBlocksPBFT tests** | `blockchain.balance.test.js` | 4 tests: chain giả reject, chain hợp lệ accept |

---

## 📊 TỔNG KẾT TEST COVERAGE

| Module | File | Tests |
|---|---|---|
| Block Merkle | `test/core/block.merkleRoot.test.js` | 5 |
| Balance + PBFT Sync | `test/core/blockchain.balance.test.js` | **17** (13+4) |
| **PBFT Consensus** | `test/consensus/pbftService.test.js` | **21** |
| Blockchain Routes | `test/routes/blockchain.routes.test.js` | 15 |
| Resolve (Sync) | `test/node/resolve.test.js` | 4 |
| Startup Sync | `test/node/syncOnStartup.test.js` | 6 |
| Light Node | `test/node/block.lightNode.test.js` | ~5 |
| Gossip Service | `test/service/gossipService.test.js` | ~30 |
| **Stealth Address** | `test/service/stealthService.test.js` | **14** |
| **TỔNG** | | **117 tests – 100% PASS** |

---

## 🟡 Bước tiếp theo (Evaluation Phase)

| Task | Mức độ | Mô tả |
|---|---|---|
| Benchmark Script | 🔴 Thesis | Đo TPS, latency, block finality theo `thesis_plan_BFT_Anonymous.md §3` |
| Stealth TX Overhead | 🔴 Thesis | So sánh latency stealth TX vs TX thường |
| Multi-node PBFT Demo | 🟡 | Khởi động 4 nodes thực tế, demo fault tolerance (1 node fail) |
| Smart Peer Selection | 🟢 | Chưa implement – lưu sang sau scope thesis |


| Item | Lý do |
|---|---|
| ~~Balance hardcode = 100~~ | ✅ Fixed – balance từ blockchain |
| ~~PoW difficulty mismatch~~ | ✅ Fixed – unified `DIFFICULTY_PREFIX` |
| ~~Genesis hash bypass PoW~~ | ✅ Fixed – dùng `generateHash()` |
| ~~logInfo not defined in app.js~~ | ✅ Fixed |
| ~~Inline routes trong BlockchainNode~~ | ✅ Refactored |
| ~~nodes.js legacy pattern~~ | ✅ Rewritten |
| ~~WalletService hardcoded GossipService~~ | ✅ Removed |
| ~~syncOnStartup dùng Longest Chain Rule~~ | ✅ Fixed – `validatePeerBlocksPBFT()` |
| ~~PBFT_MESSAGE không đăng ký trong MESSAGE_TYPES~~ | ✅ Fixed – bổ sung vào broadcastService.js + gossipService.js |

---

## 📐 ARCHITECTURE DECISIONS (Final)

| Decision | Quyết định | Lý do |
|---|---|---|
| Balance source of truth | `blockchain.calculateBalance()` | Đúng theo blockchain design |
| Account model | Account-based (Ethereum style) | Đơn giản hơn UTXO, phù hợp scope |
| **Consensus** | **PBFT** (PoW deprecated) | Thesis yêu cầu BFT tolerance |
| **Anonymous TX** | **Stealth Address ECDH** | Monero-style, phù hợp secp256k1 |
| Peer Discovery | Manual + Gossip announcement | DNS/DHT quá phức tạp cho scope |
| Storage | JSON file-based | Đủ cho prototype, dễ debug |
| Mining Difficulty | `config/global.js` → `DEFAULT_DIFFICULTY=4` | Single source of truth (PoW deprecated nhưng giữ cho genesis) |
| EC crypto library | `@noble/secp256k1` v1.7.1 | CJS-compatible, pure JS, đã được audit |
