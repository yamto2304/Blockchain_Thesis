# GossipService Documentation

## Tổng quan

GossipService là một triển khai giao thức gossip cho blockchain network, cho phép các node trao đổi thông tin về blocks, transactions và các sự kiện khác trong mạng phân tán.

## Tính năng chính

### 1. Message Types
- `NEW_BLOCK`: Thông báo block mới được tạo
- `NEW_TRANSACTION`: Thông báo transaction mới
- `BLOCK_REQUEST`: Yêu cầu block từ peer
- `BLOCK_RESPONSE`: Phản hồi với block được yêu cầu
- `PEER_DISCOVERY`: Khám phá peer mới
- `CHAIN_SYNC`: Đồng bộ blockchain
- `HEARTBEAT`: Kiểm tra sức khỏe peer

### 2. Tính năng nâng cao
- **Retry Mechanism**: Tự động thử lại khi gửi message thất bại
- **Message Validation**: Kiểm tra tính hợp lệ của message
- **Duplicate Prevention**: Tránh xử lý message trùng lặp
- **Peer Health Monitoring**: Theo dõi sức khỏe của peers
- **Event-driven Architecture**: Hỗ trợ event listeners
- **Heartbeat**: Gửi heartbeat định kỳ để kiểm tra kết nối

## Cài đặt và Sử dụng

### 1. Khởi tạo GossipService

```javascript
const GossipService = require('./src/service/gossipService');

// Khởi tạo với peers ban đầu
const peers = [
  { url: 'http://localhost:3001', id: 'node-1' },
  { url: 'http://localhost:3002', id: 'node-2' }
];

const gossipService = new GossipService(peers, {
  retryAttempts: 3,
  retryDelay: 1000,
  heartbeatInterval: 30000,
  messageTTL: 60000,
  maxPeers: 50
});
```

### 2. Khởi động Service

```javascript
// Khởi động service
await gossipService.start();

// Đăng ký event listeners
gossipService.on('new_block', (blockData) => {
  console.log('Nhận block mới:', blockData);
  // Xử lý block mới
});

gossipService.on('new_transaction', (transactionData) => {
  console.log('Nhận transaction mới:', transactionData);
  // Xử lý transaction mới
});

gossipService.on('peer_added', (peer) => {
  console.log('Peer mới được thêm:', peer);
});

gossipService.on('peer_failed', (peer, error) => {
  console.log('Peer thất bại:', peer.url, error.message);
});
```

### 3. Gửi Messages

```javascript
// Gửi block mới
const newBlock = {
  hash: 'abc123',
  index: 1,
  transactions: [...]
};
await gossipService.broadcastNewBlock(newBlock);

// Gửi transaction mới
const newTransaction = {
  id: 'tx123',
  from: 'alice',
  to: 'bob',
  amount: 100
};
await gossipService.broadcastNewTransaction(newTransaction);

// Gửi message tùy chỉnh
const customMessage = gossipService.createMessage('CUSTOM_TYPE', {
  data: 'custom data'
});
await gossipService.broadcast(customMessage);
```

### 4. Quản lý Peers

```javascript
// Thêm peer mới
const newPeer = { url: 'http://localhost:3003', id: 'node-3' };
gossipService.addPeer(newPeer);

// Xoá peer
gossipService.removePeer(newPeer);

// Lấy danh sách peers
const peers = gossipService.getPeers();
console.log('Số lượng peers:', peers.length);

// Kiểm tra sức khỏe peers
const peerHealth = gossipService.getPeerHealth();
for (const [url, health] of peerHealth) {
  console.log(`${url}: ${health.healthy ? 'Healthy' : 'Unhealthy'}`);
}
```

## API Endpoints

### 1. Nhận Message
```
POST /gossip/receive
Content-Type: application/json
X-Node-ID: sender-node-id
X-Message-Type: NEW_BLOCK

{
  "type": "NEW_BLOCK",
  "data": { ... },
  "timestamp": 1234567890,
  "senderId": "sender-node-id"
}
```

### 2. Quản lý Peers
```
GET /gossip/peers          # Lấy danh sách peers
POST /gossip/peers         # Thêm peer mới
DELETE /gossip/peers/:url  # Xoá peer
```

### 3. Broadcast Messages
```
POST /gossip/broadcast     # Gửi message tùy chỉnh
POST /gossip/blocks        # Gửi block mới
POST /gossip/transactions  # Gửi transaction mới
```

### 4. Quản lý Service
```
GET /gossip/status         # Lấy trạng thái service
POST /gossip/start         # Khởi động service
POST /gossip/stop          # Dừng service
```

## Cấu hình Options

| Option | Mặc định | Mô tả |
|--------|----------|-------|
| `retryAttempts` | 3 | Số lần thử lại khi gửi message thất bại |
| `retryDelay` | 1000 | Thời gian delay giữa các lần thử (ms) |
| `heartbeatInterval` | 30000 | Khoảng thời gian gửi heartbeat (ms) |
| `messageTTL` | 60000 | Thời gian sống của message trong history (ms) |
| `maxPeers` | 50 | Số lượng peers tối đa |

## Event System

### Các Events có sẵn

- `started`: Service được khởi động
- `stopped`: Service được dừng
- `broadcast`: Message được broadcast
- `message_received`: Nhận message từ peer
- `message_error`: Lỗi xử lý message
- `new_block`: Nhận block mới
- `new_transaction`: Nhận transaction mới
- `peer_added`: Peer mới được thêm
- `peer_removed`: Peer được xoá
- `peer_failed`: Peer thất bại
- `heartbeat`: Nhận heartbeat

### Ví dụ sử dụng Events

```javascript
gossipService.on('new_block', async (blockData) => {
  // Validate block
  if (await validateBlock(blockData)) {
    // Thêm vào blockchain
    await addBlockToChain(blockData);
  }
});

gossipService.on('peer_failed', (peer, error) => {
  console.log(`Peer ${peer.url} thất bại: ${error.message}`);
  // Có thể implement logic retry hoặc remove peer
});

gossipService.on('heartbeat', (heartbeatData) => {
  console.log(`Nhận heartbeat từ ${heartbeatData.nodeId}`);
});
```

## Testing

Chạy tests cho GossipService:

```bash
npm test test/service/gossipService.test.js
```

## Best Practices

### 1. Error Handling
```javascript
try {
  await gossipService.broadcastNewBlock(block);
} catch (error) {
  console.error('Lỗi broadcast block:', error);
  // Implement fallback logic
}
```

### 2. Resource Management
```javascript
// Đảm bảo cleanup khi shutdown
process.on('SIGINT', async () => {
  await gossipService.stop();
  process.exit(0);
});
```

### 3. Monitoring
```javascript
// Theo dõi sức khỏe peers định kỳ
setInterval(() => {
  const health = gossipService.getPeerHealth();
  const unhealthyPeers = Array.from(health.entries())
    .filter(([url, health]) => !health.healthy);
  
  if (unhealthyPeers.length > 0) {
    console.log('Unhealthy peers:', unhealthyPeers);
  }
}, 60000);
```

### 4. Message Validation
```javascript
// Implement custom validation cho từng loại message
gossipService.on('new_block', (blockData) => {
  if (!isValidBlock(blockData)) {
    console.warn('Nhận block không hợp lệ:', blockData);
    return;
  }
  // Xử lý block hợp lệ
});
```

## Troubleshooting

### 1. Peer không phản hồi
- Kiểm tra URL peer có đúng không
- Kiểm tra network connectivity
- Xem logs để debug

### 2. Message không được xử lý
- Kiểm tra message format
- Kiểm tra message validation
- Xem event listeners có được đăng ký đúng không

### 3. Service không khởi động
- Kiểm tra options configuration
- Kiểm tra dependencies
- Xem error logs

## Performance Considerations

1. **Message History Cleanup**: Định kỳ cleanup message history cũ
2. **Peer Limit**: Giới hạn số lượng peers để tránh quá tải
3. **Retry Strategy**: Cân nhắc retry attempts và delay
4. **Heartbeat Frequency**: Điều chỉnh heartbeat interval phù hợp

## Security Considerations

1. **Message Validation**: Luôn validate message trước khi xử lý
2. **Peer Authentication**: Implement authentication cho peers
3. **Rate Limiting**: Giới hạn số lượng message từ mỗi peer
4. **Encryption**: Cân nhắc encrypt message content 