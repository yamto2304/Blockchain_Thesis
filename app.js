const express = require('express')
const app = express()
const bodyParser = require('body-parser')

const { Block, Blockchain, Transaction } = require('./src/core')
const BlockchainNode = require('./src/node/blockchainNode')
const GossipService = require('./src/network/broadcast/protocols/gossip/gossipService')
const fetch = require('node-fetch')
const { PORT } = require('./src/config/global')

let genesisBlock = new Block()
let blockchain = new Blockchain(genesisBlock)
let transactions = []
let nodes = []

// Khởi tạo GossipService
const gossipService = new GossipService(nodes, {
  retryAttempts: 3,
  retryDelay: 1000,
  heartbeatInterval: 30000
})

// Lấy port từ tham số dòng lệnh nếu có, nếu không thì lấy từ config
let port = Number(process.argv[2]) || PORT

app.use(bodyParser.json())

// Serve static files
app.use(express.static('public'))

// Import routes
app.use('/', require('./src/routes/index'))
app.use(require('./src/routes/mine')(blockchain, transactions))
app.use(require('./src/routes/transactions')(transactions, Transaction))
app.use(require('./src/routes/blockchain')(blockchain))
app.use(require('./src/routes/nodes')(nodes, BlockchainNode))
app.use(require('./src/routes/resolve')(blockchain, nodes, fetch))

// Gossip routes
const { router: gossipRouter, setGossipService } = require('./src/routes/gossip')
setGossipService(gossipService)
app.use('/gossip', gossipRouter)

// Wallet routes
app.use('/wallet', require('./src/routes/wallet'))

const server = app.listen(port, function () {
  console.log(`server has started on port ${port}`)
  
  // Khởi động GossipService
  try {
    gossipService.start()
    console.log('📊 GossipService Status:')
    console.log(`   • Node ID: ${gossipService.getNodeId()}`)
    console.log(`   • Peers: ${gossipService.getPeers().length}`)
    console.log(`   • Status: ${gossipService.isRunning ? 'Running' : 'Stopped'}`)
  } catch (error) {
    console.error('❌ Lỗi khởi động GossipService:', error.message)
  }
})