const express = require('express')
const app = express()
const bodyParser = require('body-parser')

const { Block, Blockchain, Transaction } = require('./src/core')
const BlockchainNode = require('./src/node/blockchainNode')
const fetch = require('node-fetch')
const { PORT } = require('./src/config/global')

let genesisBlock = new Block()
let blockchain = new Blockchain(genesisBlock)
let transactions = []
let nodes = []

// Lấy port từ tham số dòng lệnh nếu có, nếu không thì lấy từ config
let port = Number(process.argv[2]) || PORT

app.use(bodyParser.json())

// Import routes
app.use('/', require('./src/routes/index'))
app.use(require('./src/routes/mine')(blockchain, transactions))
app.use(require('./src/routes/transactions')(transactions, Transaction))
app.use(require('./src/routes/blockchain')(blockchain))
app.use(require('./src/routes/nodes')(nodes, BlockchainNode))
app.use(require('./src/routes/resolve')(blockchain, nodes, fetch))

app.listen(port, function () {
  console.log(`server has started on port ${port}`)
})