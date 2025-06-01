const Block = require('./src/block')
const Blockchain = require('./src/blockchain')
const Transaction = require('./src/transaction')
const BlockchainNode = require('./src/blockchainNode')
const LightNode = require('./src/lightNode')

let fetch = require('node-fetch')

const express = require('express')
const app = express()
const bodyParser = require('body-parser')

let port = 3000
let lightNodePort = 4000
let blockHeaders = []
let lightNode = new LightNode('http://localhost:' + lightNodePort)

let genesisBlock = new Block()
let blockchain = new Blockchain(genesisBlock)
let transactions = []
let nodes = []

// access the arguments
process.argv.forEach(function (val, index, array) {
  port = array[2]
})

if (port == undefined) {
  port = 3000
}

app.use(bodyParser.json())

app.get('/resolve', async function (req, res) {
  let promises = nodes.map(async function (node) {
    try {
      const response = await fetch(node.url + '/blockchain')
      if (!response.ok) return null
      const otherNodeBlockchain = await response.json()
      // Kiểm tra dữ liệu trả về hợp lệ
      if (!otherNodeBlockchain || !Array.isArray(otherNodeBlockchain.blocks)) return null
      return otherNodeBlockchain
    } catch (e) {
      return null // Bỏ qua node không kết nối được hoặc trả về lỗi
    }
  })

  const results = await Promise.all(promises)
  let updated = false
  results.forEach(otherNodeBlockchain => {
    if (otherNodeBlockchain && blockchain.blocks.length < otherNodeBlockchain.blocks.length) {
      blockchain = otherNodeBlockchain
      updated = true
    }
  })
  res.send(blockchain)
})

app.post('/nodes/register', function (req, res) {
  let urls = req.body
  if (Array.isArray(urls) && urls.length > 0 && typeof urls[0] === 'object' && urls[0].url) {
    urls = urls.map(obj => obj.url)
  }
  urls.forEach(function (nodeUrl) {
    if (nodes.some(n => n.url === nodeUrl)) {
      console.log(`Node url bị trùng: ${nodeUrl}`)
    } else {
      const node = new BlockchainNode(nodeUrl, req.body.type || 'full')
      nodes.push(node)
      console.log(`Node đã được thêm: ${nodeUrl}`)
    }
  })
  res.json(nodes)
})

app.get('/nodes', function (req, res) {
  // Lọc trùng node theo url trước khi trả về
  const uniqueNodes = []
  const seen = new Set()
  nodes.forEach(node => {
    if (!seen.has(node.url)) {
      uniqueNodes.push(node)
      seen.add(node.url)
    }
  })
  res.json(uniqueNodes)
})

app.get('/', function (req, res) {
  res.send('Welcome Blockchain')
})

app.get('/mine', function (req, res) {

  let block = blockchain.getNextBlock(transactions)

  blockchain.addBlock(block)

  transactions = []
  console.log(transactions)

  res.json(block)
})

app.post('/transactions', function (req, res) {

  let to = req.body.to
  let from = req.body.from
  let amount = req.body.amount

  let transaction = new Transaction(from, to, amount)

  transactions.push(transaction)

  res.json(transactions)
})

app.get('/blockchain', function (req, res) {
  res.json(blockchain)
})

// API kiểm tra Merkle root của block tại index bất kỳ
app.get('/block/merkleRoot/:index', function (req, res) {
  const index = parseInt(req.params.index)
  if (isNaN(index) || index < 0 || index >= blockchain.blocks.length) {
    return res.status(400).json({ error: 'Invalid block index' })
  }
  const block = blockchain.blocks[index]
  res.json({ index, merkleRoot: block.merkleRoot })
})

// API xác thực một transaction có nằm trong block (dựa vào Merkle proof)
app.post('/block/verifyTx', function (req, res) {
  const { blockIndex, transaction } = req.body
  if (typeof blockIndex !== 'number' || blockIndex < 0 || blockIndex >= blockchain.blocks.length) {
    return res.status(400).json({ error: 'Invalid block index' })
  }
  const block = blockchain.blocks[blockIndex]
  // Tìm index của transaction trong block
  const txIndex = block.transactions.findIndex(tx => JSON.stringify(tx) === JSON.stringify(transaction))
  if (txIndex === -1) {
    return res.json({ exists: false, merkleRoot: block.merkleRoot })
  }
  // Lấy proof và xác thực
  const { getMerkleProof, verifyMerkleProof } = require('./src/merkle')
  const proof = getMerkleProof(block.transactions, txIndex)
  const valid = verifyMerkleProof(transaction, proof, block.merkleRoot)
  res.json({ exists: valid, merkleRoot: block.merkleRoot, proof })
})

app.listen(port, function () {
  console.log("server has started at port " + port)
})

// Light node API
/**
 * 
 * @api {get} /blockchain/headers Lấy danh sách headers của các block
 */
app.get('/blockchain/headers', function (req, res) {
    const headers = blockchain.blocks.map(block => ({
        index: block.index,
        previousHash: block.previousHash,
        hash: block.hash,
        timestamp: block.timestamp,
        merkleRoot: block.merkleRoot
    }))
    res.json(headers)
})

/**
 * Thêm một block header vào light node
 */
app.post('/block/header', (req, res) => {
  const { index, previousHash, merkleRoot, timestamp, hash } = req.body;
  lightNode.addBlockHeader({ index, previousHash, merkleRoot, timestamp, hash });
  res.json({ status: 'ok' });
})

/**
 * Lấy danh sách headers đã lưu trong light node
 */
app.get('/headers', (req, res) => {
  res.json(lightNode.blockHeaders);
})

/**
 * Xác thực một transaction trong block thông qua Merkle proof
 */
app.post('/verifyTx', (req, res) => {
  const { blockIndex, transaction, proof } = req.body;
  const header = lightNode.blockHeaders[blockIndex];
  if (!header) return res.status(400).json({ error: 'Invalid block index' });

  const { verifyMerkleProof } = require('./merkle');
  const valid = verifyMerkleProof(transaction, proof, header.merkleRoot);
  res.json({ valid });
});

/**
 * Đồng bộ headers từ full node
 */
app.post('/syncHeaders', async (req, res) => {
  const { fullNodeUrl } = req.body
  const fetch = require('node-fetch')
  const response = await fetch(fullNodeUrl + '/blockchain/headers')
  const headers = await response.json()
  headers.forEach(header => lightNode.addBlockHeader(header))
  res.json({ status: 'synced', count: headers.length })
})