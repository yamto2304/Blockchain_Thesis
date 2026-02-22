
## 🎯 **Mục tiêu đề tài: "Anonymous Transactions in VANET Blockchains with BFT Consensus"**

Xây dựng hệ thống blockchain cho VANET với:
- **Anonymous Transactions**: Bảo vệ privacy người dùng
- **BFT Consensus**: Đảm bảo fault tolerance
- **VANET Optimization**: Tối ưu cho môi trường xe cộ
- Cơ chế đồng thuận: Proof of Work - PoW

### Core blockchain function:

#### **Block Management:**
- `addBlock(block)` - Thêm block mới vào blockchain
- `getNextBlock(transactions)` - Tạo block mới với transactions
- `getPreviousBlock()` - Lấy block cuối cùng
- `generateHash(block)` - Tạo hash với PoW (Proof of Work)
- `validateBlock(block)` - Kiểm tra cấu trúc block
- `validateSingleBlock(block)` - Validate block đơn lẻ từ peer

#### **Block Structure:**
- `calculateMerkleRoot()` - Tính toán Merkle root từ transactions
- `updateMerkleRoot()` - Cập nhật Merkle root khi transactions thay đổi
- `getMerkleProof(txIndex)` - Lấy Merkle proof cho transaction
- `verifyMerkleProof(tx, proof, merkleRoot)` - Xác thực transaction bằng Merkle proof
- `addTransaction(transaction)` - Thêm transaction vào block
- `setTransactions(transactions)` - Thiết lập danh sách transactions

#### **Transaction System:**
- `Transaction(from, to, amount)` - Tạo transaction mới
- `addTransaction(transaction)` - Thêm transaction vào mempool
- `getTransactionsForMining(maxTransactions)` - Lấy transactions để mining
- `removeMinedTransactions(transactionHashes)` - Xóa transactions đã được mine
- `clearMinedTransactions(minedTransactions)` - Xóa transactions đã mine khỏi mempool

#### **Storage & Persistence:**
- `restoreFromStorage()` - Khôi phục blockchain từ file storage
- `saveToStorage()` - Lưu blockchain state vào file storage
- `restoreFromStorage()` - Khôi phục mempool từ storage
- `saveToStorage()` - Lưu mempool vào storage

#### **Network & Consensus:**
- `syncWithPeerData(peerBlocks, peerMempool)` - Đồng bộ với peer data
- `validatePeerBlocks(peerBlocks)` - Validate blocks từ peer
- `getInfo()` - Lấy thông tin tổng quan blockchain
- `getState()` - Lấy blockchain state để lưu trữ

#### **Merkle Tree Security:**
- `getMerkleProof(transactions, txIndex)` - Tạo Merkle proof cho transaction
- `verifyMerkleProof(tx, proof, merkleRoot)` - Xác thực Merkle proof
- Merkle root được include trong block hash calculation

#### **Mining & PoW:**
- Proof of Work consensus với difficulty = 3 (hash bắt đầu bằng "000")
- Mining rewards system
- Configurable mining difficulty
- Dedicated mining nodes

### Wallet CLI function

#### **Wallet Management:**
- `createWallet(walletName)` - Tạo ví mới với key pair ECDSA
- `getWallet(address)` - Lấy thông tin ví theo địa chỉ
- `loadWallet(walletName)` - Load ví từ file storage
- `getAllWalletNames()` - Lấy danh sách tên tất cả ví
- `getWallets()` - Lấy danh sách đầy đủ tất cả ví
- `findWalletByUserId(userId)` - Tìm ví theo user ID
- `loginWallet(walletIdentifier)` - Đăng nhập vào ví cụ thể
- `logoutWallet()` - Đăng xuất khỏi ví
- `getActiveWallet()` - Lấy ví đang active

#### **Transaction Operations:**
- `createSignedTransaction(fromAddress, toAddress, amount)` - Tạo giao dịch đã ký
- `createCrossNodeTransaction(fromAddress, toAddress, amount)` - Tạo giao dịch cross-node
- `handleIncomingTransaction(transaction)` - Xử lý giao dịch nhận từ node khác
- `verifyTransaction(transaction)` - Xác thực giao dịch
- `validateTransactionStructure(transaction)` - Kiểm tra cấu trúc giao dịch

#### **Balance Management:**
- `calculateBalance(address)` - Tính số dư từ confirmed blockchain transactions (**source of truth**)
- `getConfirmedTransactions(address)` - Lấy lịch sử giao dịch đã xác nhận từ blockchain
- `getBalance(address)` - Wrapper trong WalletService, gọi `blockchain.calculateBalance()`
- **❌ Deprecated**: `updateBalance()` – balance không còn lưu trong file JSON

#### **CLI Interface Functions:**
- `start()` - Khởi động CLI interface
- `testConnection()` - Test kết nối với blockchain node
- `loadWallets()` - Load danh sách ví từ node
- `showMainMenu()` - Hiển thị menu chính
- `handleMainMenuChoice(choice)` - Xử lý lựa chọn menu

#### **CLI Wallet Operations:**
- `createWallet()` - Tạo ví mới qua CLI
- `listWallets()` - Liệt kê tất cả ví
- `selectWallet()` - Chọn ví để sử dụng
- `sendTransaction()` - Gửi giao dịch qua CLI
- `switchNode()` - Chuyển đổi node kết nối

#### **CLI Network Operations:**
- `viewMempool()` - Xem trạng thái mempool
- `mineBlock()` - Khai thác block
- `viewNetworkNodes()` - Xem danh sách node mạng
- `exit()` - Thoát CLI

#### **Cryptographic Functions:**
- `generateKeyPair()` - Tạo cặp khóa ECDSA (secp256k1)
- `generateAddress(publicKey)` - Tạo địa chỉ từ public key
- `signTransaction(transaction, privateKey)` - Ký giao dịch với ECDSA
- `verifyTransaction(transaction, signature, publicKey)` - Xác thực chữ ký
- `hash(data)` - Hash dữ liệu với SHA-256
- `hashTransaction(transaction)` - Hash giao dịch

#### **Storage & Persistence:**
- `ensureWalletsDirectory()` - Đảm bảo thư mục wallets tồn tại
- `ensureWalletsDirectorySync()` - Tạo thư mục wallets (sync)
- Node-specific wallet storage (mỗi node có ví riêng)
- File-based wallet storage (JSON format)

#### **Network Integration:**
- Gossip Service integration cho broadcast transaction
- Cross-node transaction support
- Mempool integration
- Automatic transaction broadcasting
