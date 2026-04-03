# 📊 PROJECT STATUS – VANET Blockchain Foundation

> **Phiên bản hiện tại:** v2.3.0 (PoC-BFT)
> **Cập nhật lần cuối:** 2026-03-30
> **Test:** 172 passed / 172 total (16 suites) ✅

> [!NOTE]
> File này là **high-level tracker** về tiến độ.
> Chi tiết kiến trúc → [`docs/architecture.md`](../docs/architecture.md)
> Chi tiết lỗ hổng & fix → [`docs/technicalPointImportant.md`](../docs/technicalPointImportant.md)
> API đầy đủ → [`docs/api_reference.md`](../docs/api_reference.md)

---

## ✅ HOÀN THÀNH – CORE BLOCKCHAIN (v1.x)

| Feature | File | Ghi chú |
|---|---|---|
| Block + Merkle Tree | `src/core/block.js` | merkleRoot trong hash |
| Blockchain Storage | `src/core/blockchain.js` | JSON file persistence |
| SortedMempool | `src/core/sortedMempool.js` | FIFO by timestamp, max 10k TX |
| Balance từ Chain | `src/core/blockchain.js` | `calculateBalance()` – source of truth |
| TX History | `src/core/blockchain.js` | `getConfirmedTransactions()` |
| ECDSA Crypto | `src/service/cryptoService.js` | secp256k1, SHA-256, sign/verify |
| Wallet Service | `src/service/walletService.js` | key mgmt, login/logout |
| Gossip Protocol | `src/network/.../gossipService.js` | P2P broadcast, dedup TTL, heartbeat |
| Route Separation | `src/routes/*.js` | 8 domain files |
| Config Centralized | `src/config/global.js` | single source of truth |

---

## ✅ HOÀN THÀNH – THESIS FEATURES (v2.0)

### BFT Consensus (PBFT)

| Feature | File | Ghi chú |
|---|---|---|
| PBFTService | `src/consensus/pbftService.js` | 3-phase + View Change + DI |
| PBFTNode | `src/node/pbftNode.js` | extends BlockchainNode, auto-sync |
| PBFT block fields | `src/core/block.js` | view, sequence, proposer, commitProofs[] |
| PBFT validation | `src/core/blockchain.js` | `validatePeerBlocksPBFT()` – verify commitProofs |
| PBFT Gossip listener | `src/node/pbftNode.js` | `setupGossipListeners()` override |
| PBFT Routes | `src/routes/pbft.js` | propose/prepare/commit/view-change/status |
| Auto-proposal loop | `src/node/pbftNode.js` | `startAutoProposal(intervalMs, txThreshold)` (T5) |
| Unit tests PBFT | `test/consensus/pbftService.test.js` | 21 tests |

### Anonymous Transactions (Stealth Address)

| Feature | File | Ghi chú |
|---|---|---|
| StealthService | `src/service/stealthService.js` | ECDH-based OTA (Monero-style) |
| Stealth Wallet | `src/service/walletService.js` | createStealthWallet, scanForStealthTX |
| Stealth Routes | `src/routes/wallet.js` | /create-stealth-wallet, /send-anonymous, /scan-stealth |
| Unit tests Stealth | `test/service/stealthService.test.js` | 14 tests |

---

## ✅ HOÀN THÀNH – V2.1 HARDENING (2026-02-26)

| Fix | File | Mô tả |
|---|---|---|
| T1: commitProofs ECDSA | `pbftService.js`, `blockchain.js` | commitProofs lưu `{nodeId, signature}`, verify khi sync |
| T2: Message Buffer | `pbftService.js` | Buffer future-view messages, flush sau view change |
| T3: TTL Cleanup | `gossipService.js` | messageHistory cleanup 60s interval |
| T4: Auto re-proposal | `pbftNode.js` | Primary mới tự propose sau view change |
| T5: Auto-proposal API | `pbftNode.js`, `routes/pbft.js` | POST /pbft/auto-propose/start\|stop |
| TX Hash/Sign refactor | `cryptoService.js` | hash-then-sign standard (SHA-256 của content → sign hash) |

---

## ✅ HOÀN THÀNH – V2.3 PoC-BFT (2026-03-30)

### 4 Critical Security Fixes

| Fix | File | Bảo vệ chống |
|---|---|---|
| **A – Weight Snapshot in Hash** | `blockHash.js`, `pbftService.js` | Primary fake weights → consensus divergence |
| **B – CS Capping (External Cert)** | `cooperationService.js` | Byzantine RSU forge inflated CS (cap = 0.3) |
| **C – Monotonic Invariant (Sync)** | `blockchain.js` | Attacker giảm cycleCount qua peer sync |
| **D – BatteryStateStore O(1)** | `batteryStateStore.js`, `blockchain.js` | O(N) chain scan → O(1) lookup |

### New Components

| Component | File | Mô tả |
|---|---|---|
| BatteryNFT | `src/core/batteryNFT.js` | Battery digital twin + TX_TYPE enum |
| BatteryStateStore | `src/core/batteryStateStore.js` | Derived state index (O(1) getBattery) |
| CooperationService | `src/service/cooperationService.js` | CS computation + weighted quorum + cert export |
| StationNode | `src/node/stationNode.js` | Battery oracle, slot mgmt, slashing detection |
| Battery Routes | `src/routes/battery.js` | 7 endpoints: mint/deposit/measure/return/get/owner/cs |
| PBFT v2.3 Routes | `src/routes/pbft.js` | +/cs-certificate, +/consensus-mode |

### Test Coverage v2.3

| Suite | File | Tests |
|---|---|---|
| BatteryStateStore | `test/core/batteryStateStore.test.js` | 7 |
| BatteryNFT + invariant | `test/core/batteryNFT.test.js` | 9 |
| CooperationService | `test/service/cooperationService.test.js` | 16 |
| Weighted PBFT | `test/consensus/weightedPBFT.test.js` | 9 |
| **PoC-BFT v2.3 subtotal** | | **+41 tests** |
| **Tổng (16 suites)** | | **172 tests ✅** |

---

## 🔴 KNOWN OPEN ISSUES

| # | Vấn đề | Mức độ | Trạng thái |
|---|---|---|---|
| 13B | `peerPublicKeys` không có validator whitelist – attacker tự register key | 🟠 Cao | Mở – cần hardcode `KNOWN_VALIDATORS` trước benchmark |
| — | Jest forceExit warning (open handles: view-change timer) | 🟢 Thấp | Cosmetic – 0 test failure |

---

## 📐 ARCHITECTURE DECISIONS (Final – v2.3)

| Decision | Chọn | Lý do |
|---|---|---|
| Consensus | **PoC-BFT** (weighted PBFT) | CS-based voting, Battery NFT integration |
| Battery state | **Derived index** (BatteryStateStore) | O(1) lookup, consistent với chain |
| Weight in hash | **Yes** (Fix A) | Tamper-proof weighted quorum |
| External CS | **Capped at 0.3** (Fix B) | Byzantine RSU protection |
| Anonymous TX | **Stealth Address** (ECDH-OTA) | Monero-style, secp256k1 compatible |
| Balance source | `blockchain.calculateBalance()` | Blockchain là source of truth |
| Storage | JSON file-based | Prototype – đủ cho evaluation |
| EC library | `@noble/secp256k1` v1.7.1 | CJS, pure JS, audited |

---

## ❌ ĐÃ XÓA (file obsolete)

| File | Lý do |
|---|---|
| `requirement/checkpoint.md` | Nội dung v1.0, hoàn toàn lỗi thời. Bao phủ bởi `docs/architecture.md` |
| `requirement/projectTarget.md` | Function list PoW cũ. Bao phủ bởi `docs/api_reference.md` + `docs/architecture.md` |
