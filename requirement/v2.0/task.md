# Task Checklist – PBFT & Stealth Address (Thesis v2.0)

## Giai đoạn 1 – PBFT Consensus

### 1A. Chuẩn bị Block & Blockchain
- [x] Cập nhật [Block](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/core/block.js#4-110) class: thêm fields `view`, `sequence`, `proposer`, `commitProofs[]`; giữ nguyên `nonce` (backward compat, deprecated)
- [x] Cập nhật `Block.key` getter để bao gồm PBFT fields
- [x] Cập nhật `Blockchain.validateSingleBlock()`: hỗ trợ cả PoW và PBFT validation mode
- [x] Cập nhật `Blockchain.getState()`: trả về 'PBFT (PoW deprecated)'

### 1B. PBFTService (src/consensus/pbftService.js) [NEW]
- [x] Tạo file [src/consensus/pbftService.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js)
- [x] Implement constructor với DI: `nodeId`, `cryptoService`, `totalNodes`, `faultTolerance`, `view`, `sequence`, `messageLog`, `preparedSet`, `commitSet`
- [x] Implement [propose(block, privateKey)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#182-239) – Primary gửi PRE-PREPARE
- [x] Implement [onPrePrepare(message, publicKey)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#244-310) – xử lý PRE-PREPARE
- [x] Implement [onPrepare(message, publicKey)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#315-376) – xử lý PREPARE, đếm votes
- [x] Implement [onCommit(message, publicKey)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#381-433) – xử lý COMMIT, đếm votes
- [x] Implement [isPrimary()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#89-100) helper
- [x] Implement View Change: [startViewChange()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#438-461), [onViewChange(message)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#462-508), `electNewPrimary()`
- [x] Implement `signMessage/verifyMessage` dùng CryptoService

### 1C. Tích hợp PBFT vào Node
- [x] Tạo [src/node/pbftNode.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/pbftNode.js) (extends [BlockchainNode](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/blockchainNode.js#20-483))
- [x] Inject [PBFTService](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#21-556) vào node qua constructor (DI)
- [x] Cập nhật [setupGossipListeners()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/blockchainNode.js#102-134) để xử lý PBFT message types
- [x] Cập nhật [handleNewBlock()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/node/pbftNode.js#80-108) để dùng PBFT commit proof thay vì PoW hash check

### 1D. PBFT Routes (src/routes/pbft.js) [NEW]
- [x] `POST /pbft/propose` – nhận PRE-PREPARE từ Primary
- [x] `POST /pbft/prepare` – nhận PREPARE từ backup node
- [x] `POST /pbft/commit` – nhận COMMIT từ node
- [x] `POST /pbft/view-change` – trigger view change

### 1E. Unit Tests PBFT
- [x] Tạo [test/consensus/pbftService.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/consensus/pbftService.test.js) (21 tests)
- [x] Test [propose()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#182-239) tạo đúng message format
- [x] Test [onPrePrepare()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#244-310) validate signature
- [x] Test [onPrepare()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#315-376) đếm votes đúng, trigger prepared state khi đủ 2f+1
- [x] Test [onCommit()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#381-433) đếm votes, trigger committed khi đủ 2f+1
- [x] Test fault tolerance: 1 node fail → vẫn commit (n=4, f=1)
- [x] Test view change trigger
- [x] Test [isPrimary()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/consensus/pbftService.js#89-100) với view rotation
- [x] Test signature verification fail → reject message
- [x] Test duplicate messages bị ignore
- [x] **Tổng: 21 test cases**

### 1F. Cập nhật docs sau Giai đoạn 1
- [x] Cập nhật [requirement/STATUS.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/requirement/STATUS.md)
- [x] Cập nhật [project_design_report.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/project_design_report.md)

---

## Giai đoạn 2 – Stealth Address (Anonymous TX)

### 2A. Cập nhật Transaction structure
- [x] Thêm fields `ephemeralPubKey` (optional), `isAnonymous: bool` vào transaction factory
- [x] Backward compatible: TX thường vẫn work

### 2B. StealthService (src/service/stealthService.js) [NEW]
- [x] Tạo [src/service/stealthService.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/stealthService.js)
- [x] Implement [generateStealthWallet()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/stealthService.js#72-99) → `{scanPrivKey, scanPubKey, spendPrivKey, spendPubKey}`
- [x] Implement [generateOTA(scanPubKey, spendPubKey)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/stealthService.js#104-156) → `{oneTimeAddress, ephemeralPubKey}`
- [x] Implement [scanTransactions(blockchain, scanPrivKey, spendPubKey)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/stealthService.js#161-214) → TX list
- [x] Implement [deriveOneTimePrivKey(scanPrivKey, ephemeralPubKey, spendPrivKey)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/stealthService.js#219-266) → private key để spend
- [x] Implement [buildStealthTransaction(fromAddress, scanPubKey, spendPubKey, amount)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/stealthService.js#271-295)

### 2C. Mở rộng WalletService
- [x] Thêm [createStealthWallet()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/walletService.js#569-615) → tạo 2 key pairs scan+spend
- [x] Thêm [getStealthAddress()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/walletService.js#616-631) → trả về public stealth address `{S, P}`
- [x] Thêm [scanForStealthTX(walletName)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/walletService.js#647-676) → gọi StealthService.scanTransactions()
- [x] Thêm [_loadStealthWallet(walletName)](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/walletService.js#632-646) → internal helper

### 2D. Stealth Routes
- [x] Thêm `POST /wallet/create-stealth-wallet` route
- [x] Thêm `GET /wallet/stealth-address/:walletName` route
- [x] Thêm `POST /wallet/scan-stealth` route
- [x] Thêm `POST /wallet/send-anonymous` route

### 2E. Unit Tests Stealth
- [x] Tạo [test/service/stealthService.test.js](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/test/service/stealthService.test.js) (14 tests)
- [x] Test [generateOTA()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/stealthService.js#104-156) trả đúng format
- [x] Test ECDH correctness: `r×S == s×R`
- [x] Test [scanTransactions()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/stealthService.js#161-214) – positive: Alice tìm thấy TX
- [x] Test [scanTransactions()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/stealthService.js#161-214) – negative: Bob không tìm thấy TX của Alice
- [x] Test [deriveOneTimePrivKey()](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/src/service/stealthService.js#219-266) – verify private key tương ứng với OTA
- [x] Test backward compat: TX thường không bị scan lầm
- [x] **Tổng: 14 test cases**

### 2F. Cập nhật docs sau Giai đoạn 2
- [x] Cập nhật [requirement/STATUS.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/requirement/STATUS.md)
- [x] Cập nhật [project_design_report.md](file:///d:/Education/HUST/Master/MasterThesis/Blockchain/Foundation/project_design_report.md)


---

## Regression Check
- [x] Chạy `npm test` → **113/113 tests pass**
- [x] Existing routes không bị break
