# Blockchain Foundation

## Lưu ý khi phát triển và chạy dự án

- Dự án sử dụng Node.js (khuyến nghị Node >= 14).
- Sử dụng CommonJS (require) cho import/export.
- Đã cài đặt các thư viện: express, body-parser, js-sha256, node-fetch@2, jest (cho test).
- Đảm bảo node-fetch là phiên bản 2 để tránh lỗi require ESM.
- **Mining difficulty**: Cài đặt trong `src/config/global.js` → `MINING.DEFAULT_DIFFICULTY` (mặc định = 4).
- **Balance**: Được tính từ blockchain transactions (source of truth), không lưu trong file JSON.

## Các script cần chạy

- Kiểm tra cú pháp file app.js:
  ```powershell
  npm run check:app
  ```
- Chạy toàn bộ unit test:
  ```powershell
  npm test
  ```
- Kiểm tra tổng hợp (cú pháp + test):
  ```powershell
  npm run check:all
  ```
- Chạy server blockchain:
  ```powershell
  node app.js [port]
  ```
  (Nếu không truyền port, mặc định là 3000)

## Thư mục test
- Tất cả các file test đặt trong thư mục `test/`.
- Để thêm test mới, tạo file `.test.js` trong thư mục này.

## Kịch bản test API với Thunder Client

1. **Kiểm tra server hoạt động**
   - GET `http://localhost:3000/`
   - Kết quả: Trả về "Welcome Blockchain"

2. **Lấy toàn bộ blockchain**
   - GET `http://localhost:3000/blockchain`
   - Kết quả: Trả về danh sách các block hiện có.

3. **Thêm transaction mới**
   - POST `http://localhost:3000/transactions`
   - Body (JSON):
     ```json
     {
       "from": "Alice",
       "to": "Bob",
       "amount": 100
     }
     ```
   - Kết quả: Trả về danh sách transaction hiện tại.

4. **Đào block mới (mine)**
   - GET `http://localhost:3000/mine`
   - Kết quả: Trả về block mới vừa được tạo (chứa các transaction vừa thêm).

5. **Đăng ký node mới vào mạng**
   - POST `http://localhost:3000/nodes/register`
   - Body (JSON):
     ```json
     {
       "urls": [
         {"url": "http://localhost:3001"},
         {"url": "http://localhost:3002"}
       ]
     }
     ```
   - Kết quả: Trả về danh sách node đã đăng ký.

6. **Lấy danh sách node đã đăng ký**
   - GET `http://localhost:3000/nodes`
   - Kết quả: Trả về danh sách node.

7. **Đồng bộ blockchain với các node khác**
   - GET `http://localhost:3000/resolve`
   - Kết quả: Trả về blockchain sau khi đồng bộ (nếu có node khác dài hơn).

8. **Kiểm tra Merkle root của block**
   - GET `http://localhost:3000/block/merkleRoot/:index`
   - Kết quả: Trả về Merkle root của block tại vị trí index.
   - Ví dụ: `GET http://localhost:3000/block/merkleRoot/0`

9. **Lấy thông tin mempool (transactions chờ xác nhận)**
   - GET `http://localhost:3000/mempool`
   - Kết quả: Danh sách transactions đang chờ mine.

10. **Kiểm tra trạng thái node**
    - GET `http://localhost:3000/health`
    - Kết quả: `{ success: true, nodeId, port, status: 'healthy' }`

11. **Lấy thông tin database**
    - GET `http://localhost:3000/database/info`
    - Kết quả: Số lượng wallets, blocks, mempool transactions, network nodes.

12. **Broadcast transaction thủ công**
    - POST `http://localhost:3000/transaction/broadcast`
    - Body: `{ "transaction": { ... } }`

9. **Xác thực một transaction có nằm trong block (Merkle proof)**
   - POST `http://localhost:3000/block/verifyTx`
   - Body (JSON):
     ```json
     {
       "blockIndex": 1,
       "transaction": {
         "from": "Alice",
         "to": "Bob",
         "amount": 100
       }
     }
     ```
   - Kết quả: exists (true/false), merkleRoot, proof

10. **Kiểm tra node trùng khi đăng ký**
   - POST `http://localhost:3000/nodes/register`
   - Body (JSON):
     ```json
     {
       "urls": [
         {"url": "http://localhost:3001"},
         {"url": "http://localhost:3001"}
       ]
     }
     ```
   - Kết quả: Chỉ thêm 1 node, log ra console nếu có url bị trùng.

11. **Kiểm tra đồng bộ blockchain khi node khác không online**
   - Đảm bảo có node trong danh sách nhưng node đó không chạy.
   - GET `http://localhost:3000/resolve`
   - Kết quả: Không lỗi, chỉ đồng bộ với node online.

12. **Kiểm tra transaction không tồn tại trong block**
   - POST `http://localhost:3000/block/verifyTx`
   - Body (JSON):
     ```json
     {
       "blockIndex": 0,
       "transaction": {
         "from": "Fake",
         "to": "Nobody",
         "amount": 999
       }
     }
     ```
   - Kết quả: exists = false, trả về merkleRoot.

13. **Kiểm tra lấy Merkle root với index không hợp lệ**
   - GET `http://localhost:3000/block/merkleRoot/999`
   - Kết quả: Trả về lỗi 400, error: "Invalid block index"

14. **Kiểm tra thêm transaction, mine, xác thực lại**
   - POST `/transactions` (thêm giao dịch)
   - GET `/mine` (đào block)
   - POST `/block/verifyTx` với transaction vừa thêm, blockIndex là block mới nhất
   - Kết quả: exists = true

## Gossip Service Test Scenarios

### **Khởi động GossipService**
```bash
node app.js
```
Server sẽ tự động khởi động GossipService và hiển thị status.

### **1. Kiểm tra trạng thái GossipService**
- **Method**: GET
- **URL**: `http://localhost:3000/gossip/status`
- **Kết quả mong đợi**:
  ```json
  {
    "isRunning": true,
    "nodeId": "node-xxx",
    "peersCount": 0,
    "messageHistorySize": 0,
    "options": {
      "retryAttempts": 3,
      "retryDelay": 1000,
      "messageTTL": 60000,
      "maxPeers": 50,
      "heartbeatInterval": 30000
    }
  }
  ```

### **2. Lấy danh sách peers**
- **Method**: GET
- **URL**: `http://localhost:3000/gossip/peers`
- **Kết quả mong đợi**:
  ```json
  {
    "peers": [],
    "count": 0
  }
  ```

### **3. Thêm peer mới**
- **Method**: POST
- **URL**: `http://localhost:3000/gossip/peers`
- **Body (JSON)**:
  ```json
  {
    "url": "http://localhost:3001",
    "id": "peer-1"
  }
  ```
- **Kết quả mong đợi**:
  ```json
  {
    "success": true,
    "message": "Peer added successfully",
    "peer": {
      "url": "http://localhost:3001",
      "id": "peer-1"
    }
  }
  ```

### **4. Broadcast transaction**
- **Method**: POST
- **URL**: `http://localhost:3000/gossip/transactions`
- **Body (JSON)**:
  ```json
  {
    "id": "tx-001",
    "from": "alice",
    "to": "bob",
    "amount": 100,
    "timestamp": "2024-01-01T00:00:00.000Z"
  }
  ```
- **Kết quả mong đợi**:
  ```json
  {
    "success": true,
    "message": "Transaction broadcasted successfully",
    "messageId": "msg-xxx",
    "recipients": 0
  }
  ```

### **5. Broadcast block**
- **Method**: POST
- **URL**: `http://localhost:3000/gossip/blocks`
- **Body (JSON)**:
  ```json
  {
    "index": 1,
    "hash": "000xxx",
    "transactions": [...],
    "timestamp": "2024-01-01T00:00:00.000Z"
  }
  ```
- **Kết quả mong đợi**:
  ```json
  {
    "success": true,
    "message": "Block broadcasted successfully",
    "messageId": "msg-xxx",
    "recipients": 0
  }
  ```

### **6. Khởi động GossipService**
- **Method**: POST
- **URL**: `http://localhost:3000/gossip/start`
- **Kết quả mong đợi**:
  ```json
  {
    "success": true,
    "message": "GossipService started successfully"
  }
  ```

### **7. Dừng GossipService**
- **Method**: POST
- **URL**: `http://localhost:3000/gossip/stop`
- **Kết quả mong đợi**:
  ```json
  {
    "success": true,
    "message": "GossipService stopped successfully"
  }
  ```

### **Test bằng PowerShell**
```powershell
# Test status
Invoke-WebRequest -Uri "http://localhost:3000/gossip/status"

# Test peers
Invoke-WebRequest -Uri "http://localhost:3000/gossip/peers"

# Add peer
Invoke-WebRequest -Uri "http://localhost:3000/gossip/peers" -Method POST -ContentType "application/json" -Body '{"url": "http://localhost:3001", "id": "peer-1"}'

# Broadcast transaction
Invoke-WebRequest -Uri "http://localhost:3000/gossip/transactions" -Method POST -ContentType "application/json" -Body '{"id": "tx-001", "from": "alice", "to": "bob", "amount": 100}'
```

### **Test bằng Browser**
- Mở: `http://localhost:3000/gossip/status`
- Mở: `http://localhost:3000/gossip/peers`

### **Test bằng curl (nếu có)**
```bash
curl http://localhost:3000/gossip/status
curl http://localhost:3000/gossip/peers
curl -X POST http://localhost:3000/gossip/peers -H "Content-Type: application/json" -d '{"url": "http://localhost:3001", "id": "peer-1"}'
```

## Liên hệ
- Nếu gặp lỗi về import node-fetch, hãy chắc chắn bạn đang dùng node-fetch@2.
