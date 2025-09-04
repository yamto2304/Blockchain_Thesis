const express = require('express')
const app = express()
const bodyParser = require('body-parser')
const minimist = require('minimist');
const argv = minimist(process.argv.slice(2));
const { MINING_PORT } = require('./src/config/global');

const { Block, Blockchain, Transaction } = require('./src/core')
const BlockchainNode = require('./src/node/blockchainNode')
const GossipService = require('./src/network/broadcast/protocols/gossip/gossipService')
const SortedMempool = require('./src/core/sortedMempool')
const BlockchainStorage = require('./src/core/blockchainStorage')
const fetch = require('node-fetch')
const { PORT, GENESIS_PREVIOUS_HASH } = require('./src/config/global')

let transactions = []
let nodes = []

// Lấy port từ tham số dòng lệnh nếu có, nếu không thì lấy từ config
let port = Number(argv.port) || Number(argv._[0]) || 3000;

let initialPeers = [];
if (argv.peer) {
  initialPeers.push({ url: argv.peer });
} else if (port !== MINING_PORT) {
  initialPeers.push({ url: `http://localhost:${MINING_PORT}` });
}

// Kiểm tra port mining conflict
if (port === MINING_PORT) {
  console.error('❌ === PORT CONFLICT ERROR ===')
  console.error(`🚫 Port ${MINING_PORT} is reserved for mining nodes only!`)
  console.error('')
  console.error('📋 Available options:')
  console.error(`   • Use different port: node app.js [PORT] (e.g., node app.js 3000)`)
  console.error(`   • Use mining node instead: node mining-node.js`)
  console.error(`   • Use npm scripts: npm run start:3000`)
  console.error('')
  console.error('💡 Mining port configuration:')
  console.error(`   • Mining port: ${MINING_PORT} (reserved)`)
  console.error(`   • Regular node ports: 3000, 3001, 3002, etc.`)
  console.error('')
  console.error('🔧 To change mining port, edit src/config/global.js')
  process.exit(1)
}

// Node ID = port (mỗi port là một node riêng biệt)
const nodeId = `node-${port}`

// Khởi tạo Blockchain Storage
const blockchainStorage = new BlockchainStorage(nodeId)
console.log(`🗄️  Blockchain storage initialized for ${nodeId} (Port: ${port})`)

// Khởi tạo Mempool với file storage
const mempool = new SortedMempool()
mempool.setStorage(blockchainStorage, nodeId)
console.log(`📦 Mempool initialized with file storage for ${nodeId}`)

// Khởi tạo blockchain (không có genesis block ban đầu)
let blockchain = new Blockchain()

// Thiết lập storage cho blockchain
blockchain.setStorage(blockchainStorage, nodeId)

// Khôi phục hoặc khởi tạo blockchain
async function initializeBlockchain() {
  try {
    // Khôi phục blockchain từ file storage
    console.log(`🔄 Initializing blockchain for ${nodeId} (Port: ${port})...`)
    await blockchain.restoreFromStorage()
    
    // Khôi phục mempool
    await mempool.restoreFromStorage()
    
    if (blockchain.blocks.length === 0) {
      // Tạo mới blockchain nếu storage trống
      console.log(`🆕 Creating new blockchain for ${nodeId} (Port: ${port})...`)
      
      // Tạo genesis block (index = 0, previousHash từ config)
      let newGenesisBlock = new Block(GENESIS_PREVIOUS_HASH, 0)
      blockchain.addBlock(newGenesisBlock)
      
      // Lưu blockchain state
      await blockchain.saveToStorage()
      console.log(`✅ ${nodeId} (Port: ${port}): New blockchain created and saved`)
      
    } else {
      console.log(`✅ ${nodeId} (Port: ${port}): Blockchain restored from storage`)
    }
    
    // Hiển thị thông tin blockchain
    const info = blockchain.getInfo()
    console.log(`📊 Blockchain Info for ${nodeId} (Port: ${port}):`)
    console.log(`   • Total Blocks: ${info.totalBlocks}`)
    console.log(`   • Last Block Index: ${info.lastBlockIndex}`)
    console.log(`   • Last Block Hash: ${info.lastBlockHash ? info.lastBlockHash.substring(0, 20) + '...' : 'None'}`)
    
  } catch (error) {
    console.error(`❌ Error initializing blockchain for ${nodeId} (Port: ${port}):`, error)
    // Fallback: tạo blockchain mới nếu có lỗi
    console.log(`🔄 Fallback: Creating new blockchain for ${nodeId} (Port: ${port})...`)
    let fallbackGenesisBlock = new Block(GENESIS_PREVIOUS_HASH, 0)
    blockchain.addBlock(fallbackGenesisBlock)
  }
}

// Khởi tạo blockchain
initializeBlockchain()

// Function để thông báo sự tồn tại của node
async function announceNode(gossipService, nodeId, port) {
  try {
    const nodeInfo = {
      nodeId: nodeId,
      url: `http://localhost:${port}`,
      type: 'regular',
      port: port,
      capabilities: ['wallet', 'transaction_processing', 'blockchain_sync']
    };

    // Tạo PEER_ANNOUNCEMENT message
    const message = {
      type: 'PEER_ANNOUNCEMENT',
      data: {
        peer: nodeInfo,
        timestamp: Date.now()
      },
      timestamp: Date.now(),
      senderId: nodeId
    };

    // Broadcast message đến tất cả peers
    await gossipService.broadcast(message);
    console.log(`📢 Node ${nodeId}: Announced presence to network`);
    
  } catch (error) {
    console.error(`❌ Node ${nodeId}: Error announcing presence:`, error);
  }
}

// Khởi tạo GossipService (peers sẽ được khám phá tự động)
const gossipService = new GossipService(initialPeers, {
  retryAttempts: 3,
  retryDelay: 1000,
  heartbeatInterval: 30000,
  selfUrl: `http://localhost:${port}` // Full URL của node hiện tại
})

app.use(bodyParser.json())

// Serve static files
app.use(express.static('public'))

// Import routes
app.use('/', require('./src/routes/index'))
app.use(require('./src/routes/mine')(blockchain, transactions))
app.use(require('./src/routes/blockchain')(blockchain))
app.use(require('./src/routes/nodes')(nodes, BlockchainNode))
app.use(require('./src/routes/resolve')(blockchain, nodes, fetch))

// Gossip routes
const { router: gossipRouter, setGossipService } = require('./src/routes/gossip')
setGossipService(gossipService)
app.use('/gossip', gossipRouter)

// Wallet routes - truyền mempool, nodeId và gossipService để tích hợp
const walletRoutes = require('./src/routes/wallet')
app.use('/wallet', walletRoutes(blockchain, mempool, nodeId, gossipService))

// Mempool routes để monitor
app.get('/mempool', async (req, res) => {
  try {
    const info = await mempool.getMempoolInfo()
    res.json({
      success: true,
      mempool: info
    })
  } catch (error) {
    console.error('❌ Error getting mempool info:', error)
    res.status(500).json({ success: false, error: error.message })
  }
})

// Mempool cleanup route
app.post('/mempool/cleanup', async (req, res) => {
  try {
    await mempool.cleanup()
    const info = await mempool.getMempoolInfo()
    res.json({
      success: true,
      message: 'Mempool cleanup completed',
      mempool: info
    })
  } catch (error) {
    console.error('❌ Error during mempool cleanup:', error)
    res.status(500).json({ success: false, error: error.message })
  }
})

// Database info route
app.get('/database/info', async (req, res) => {
  try {
    const wallets = await blockchainStorage.getWallets()
    const blocks = await blockchainStorage.getBlocks()
    const mempoolTransactions = await blockchainStorage.getMempoolTransactions()
    const nodes = await blockchainStorage.getNodes()
    
    res.json({
      success: true,
      database: {
        wallets: wallets.length,
        blocks: blocks.length,
        mempoolTransactions: mempoolTransactions.length,
        networkNodes: nodes.length,
        path: blockchainStorage.dbPath
      }
    })
  } catch (error) {
    console.error('❌ Error getting database info:', error)
    res.status(500).json({ success: false, error: error.message })
  }
})

// Export services để các module khác có thể sử dụng
app.locals.mempool = mempool
app.locals.blockchainStorage = blockchainStorage

const server = app.listen(port, async function () {
  console.log(`🚀 Server started successfully!`)
  console.log(`   📍 Port: ${port}`)
  console.log(`   🆔 Node ID: ${nodeId}`)
  console.log(`   🌐 URL: http://localhost:${port}`)
  console.log(`   📁 Storage: ${blockchainStorage.dataPath}`)
  
  // Khởi động GossipService
  try {
    // Setup blockchain sync listener
    gossipService.on('blockchain_sync_request', async (data) => {
      console.log(`🔄 Node ${nodeId}: Received blockchain sync request from ${data.peer.url}`);
      const localInfo = blockchain.getInfo();
      console.log(`📊 Local blockchain: ${localInfo.totalBlocks} blocks, last hash: ${localInfo.lastBlockHash?.substring(0, 20)}...`);
      
      // So sánh và sync nếu cần
      if (data.blockchainInfo.totalBlocks > localInfo.totalBlocks) {
        console.log(`🔄 Node ${nodeId}: Peer has more blocks, requesting full blockchain sync...`);
        
        try {
          // Fetch toàn bộ blockchain từ peer
          const response = await fetch(`${data.peer.url}/blockchain`);
          const peerBlockchain = await response.json();
          
          if (peerBlockchain.success && peerBlockchain.blockchain && peerBlockchain.blockchain.blocks) {
            const peerBlocks = peerBlockchain.blockchain.blocks;
            console.log(`📥 Node ${nodeId}: Received ${peerBlocks.length} blocks from peer`);
            
            // Validate toàn bộ blockchain từ peer
            if (blockchain.validatePeerBlocks(peerBlocks)) {
              // Thay thế blockchain hiện tại
              blockchain.blocks = peerBlocks;
              await blockchain.saveToStorage();
              console.log(`✅ Node ${nodeId}: Blockchain synced successfully (${peerBlocks.length} blocks)`);
            } else {
              console.log(`❌ Node ${nodeId}: Peer blockchain validation failed, rejecting sync`);
            }
          }
        } catch (error) {
          console.error(`❌ Node ${nodeId}: Blockchain sync failed:`, error.message);
        }
      }
    });

    // Setup mempool sync listener
    gossipService.on('mempool_sync_request', async (data) => {
      console.log(`📦 Node ${nodeId}: Received mempool sync request from ${data.peer.url}`);
      const localMempoolInfo = await mempool.getMempoolInfo();
      const localTxCount = localMempoolInfo.transactions ? Object.keys(localMempoolInfo.transactions).length : 0;
      const peerTxCount = data.mempoolInfo.transactions ? Object.keys(data.mempoolInfo.transactions).length : 0;
      
      console.log(`📊 Local mempool: ${localTxCount} transactions, Peer mempool: ${peerTxCount} transactions`);
      
      // Nếu peer có nhiều transactions hơn, sync mempool
      if (peerTxCount > localTxCount) {
        console.log(`🔄 Node ${nodeId}: Peer has more transactions, syncing mempool...`);
        // Thêm transactions từ peer vào local mempool
        if (data.mempoolInfo.transactions) {
          for (const [txHash, transaction] of Object.entries(data.mempoolInfo.transactions)) {
            if (!localMempoolInfo.transactions || !localMempoolInfo.transactions[txHash]) {
              mempool.addTransaction(transaction);
              console.log(`📦 Node ${nodeId}: Added transaction ${txHash.substring(0, 20)}... to mempool`);
            }
          }
          await mempool.saveToStorage();
          console.log(`✅ Node ${nodeId}: Mempool synced successfully`);
        }
      }
    });

    // Setup new block listener
    gossipService.on('new_block', async (blockData) => {
      console.log(`🆕 Node ${nodeId}: Received new block from network: ${blockData.hash?.substring(0, 20)}...`);
      
      try {
        // Validate block
        const isValid = blockchain.validateSingleBlock(blockData);
        if (isValid) {
          // Add block to blockchain
          blockchain.addBlock(blockData);
          await blockchain.saveToStorage();
          
          // Clear mined transactions from mempool
          if (blockData.transactions && blockData.transactions.length > 0) {
            // Lọc ra các transactions không phải reward (system transactions)
            const minedTransactions = blockData.transactions.filter(tx => tx.from !== 'system');
            
            if (minedTransactions.length > 0) {
              console.log(`🔍 Node ${nodeId}: Checking ${minedTransactions.length} transactions in new block against local mempool`);
              
              // Kiểm tra từng transaction trong block có tồn tại trong mempool local không
              let clearedCount = 0;
              const mempoolInfo = await mempool.getMempoolInfo();
              const localTxHashes = new Set(Object.keys(mempoolInfo.transactions || {}));
              
              for (const tx of minedTransactions) {
                if (localTxHashes.has(tx.hash)) {
                  console.log(`🗑️  Node ${nodeId}: Found transaction ${tx.hash.substring(0, 20)}... in local mempool, removing`);
                  clearedCount++;
                }
              }
              
              // Xóa các transactions đã được mine khỏi mempool
              const actualClearedCount = mempool.clearMinedTransactions(minedTransactions);
              if (actualClearedCount > 0) {
                await mempool.saveToStorage();
                console.log(`🧹 Node ${nodeId}: Successfully cleared ${actualClearedCount} mined transactions from mempool`);
              } else {
                console.log(`ℹ️  Node ${nodeId}: No local transactions found in new block`);
              }
            }
          }
          
          console.log(`✅ Node ${nodeId}: New block added to blockchain (height: ${blockchain.blocks.length})`);
        } else {
          console.log(`❌ Node ${nodeId}: Invalid block received, rejecting`);
        }
      } catch (error) {
        console.error(`❌ Node ${nodeId}: Error processing new block:`, error);
      }
    });

    gossipService.start()
    console.log('📊 GossipService Status:')
    console.log(`   • Node ID: ${gossipService.getNodeId()}`)
    console.log(`   • Peers: ${gossipService.getPeers().length}`)
    console.log(`   • Status: ${gossipService.isRunning ? 'Running' : 'Stopped'}`)
    
    // Thông báo sự tồn tại của node đến các peers
    await announceNode(gossipService, nodeId, port)
  } catch (error) {
    console.error('❌ Lỗi khởi động GossipService:', error.message)
  }
})

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n🔄 Shutting down gracefully...')
  
  try {
    // Lưu blockchain state trước khi đóng
    console.log('💾 Saving blockchain state...')
    await blockchain.saveToStorage()
    console.log('✅ Blockchain state saved')
    
    // Lưu mempool state
    console.log('💾 Saving mempool state...')
    await mempool.saveToStorage()
    console.log('✅ Mempool state saved')
    
    // Đóng server
    server.close(() => {
      console.log('✅ Server closed')
      process.exit(0)
    })
  } catch (error) {
    console.error('❌ Error during shutdown:', error)
    process.exit(1)
  }
})