const request = require('supertest')
const express = require('express')
const bodyParser = require('body-parser')
const BlockchainNode = require('../src/blockchainNode')

// Mock fetch
jest.mock('node-fetch', () => jest.fn())
const fetch = require('node-fetch')

const Block = require('../src/block')
const Blockchain = require('../src/blockchain')
const Transaction = require('../src/transaction')

// Tạo app express giống app.js
function createTestApp() {
  const app = express()
  app.use(bodyParser.json())

  let genesisBlock = new Block()
  let blockchain = new Blockchain(genesisBlock)
  let nodes = new Set()

  app.get('/resolve', async function (req, res) {
    let promises = Array.from(nodes).map(async function (url) {
      try {
        const response = await fetch(url + '/blockchain')
        if (!response.ok) return null
        const otherNodeBlockchain = await response.json()
        if (!otherNodeBlockchain || !Array.isArray(otherNodeBlockchain.blocks)) return null
        return otherNodeBlockchain
      } catch (e) {
        return null
      }
    })
    const results = await Promise.all(promises)
    results.forEach(otherNodeBlockchain => {
      if (otherNodeBlockchain && blockchain.blocks.length < otherNodeBlockchain.blocks.length) {
        blockchain = otherNodeBlockchain
      }
    })
    res.send(blockchain)
  })

  // Cho phép test thêm node
  app.post('/test/addNode', (req, res) => {
    nodes.add(req.body.url)
    res.json(Array.from(nodes))
  })

  // Cho phép test set blockchain
  app.post('/test/setBlockchain', (req, res) => {
    blockchain = req.body
    res.json(blockchain)
  })

  // Cho phép test lấy blockchain
  app.get('/blockchain', (req, res) => {
    res.json(blockchain)
  })

  return { app, nodes, setBlockchain: (bc) => { blockchain = bc } }
}


describe('GET /resolve', () => {
  let server, nodes, setBlockchain
  beforeEach(() => {
    fetch.mockReset()
    const testApp = createTestApp()
    server = testApp.app
    nodes = testApp.nodes
    setBlockchain = testApp.setBlockchain
  })

  test('Không có node nào thì trả về blockchain hiện tại', async () => {
    const res = await request(server).get('/resolve')
    expect(res.status).toBe(200)
    expect(res.body).toHaveProperty('blocks')
    expect(res.body.blocks.length).toBe(1)
  })

  test('Có node trả về blockchain dài hơn thì sẽ cập nhật', async () => {
    nodes.add('http://mocknode')
    // Mock fetch trả về blockchain dài hơn
    fetch.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ blocks: [1,2,3] })
    }))
    const res = await request(server).get('/resolve')
    expect(res.body.blocks.length).toBe(3)
  })

  test('Node trả về dữ liệu không hợp lệ sẽ bị bỏ qua', async () => {
    nodes.add('http://mocknode')
    fetch.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ foo: 'bar' })
    }))
    const res = await request(server).get('/resolve')
    expect(res.body.blocks.length).toBe(1)
  })

  test('Node không kết nối được sẽ bị bỏ qua', async () => {
    nodes.add('http://mocknode')
    fetch.mockImplementation(async () => { throw new Error('fail') })
    const res = await request(server).get('/resolve')
    expect(res.body.blocks.length).toBe(1)
  })
})
