const request = require('supertest')
const express = require('express')
const bodyParser = require('body-parser')
const { verifyMerkleProof } = require('../../src/core')

// Giả lập light node
function createLightNodeApp() {
  const app = express()
  app.use(bodyParser.json())

  let blockHeaders = []

  app.post('/block/header', (req, res) => {
    blockHeaders.push(req.body)
    res.json({ status: 'ok' })
  })

  app.get('/headers', (req, res) => {
    res.json(blockHeaders)
  })

  app.post('/verifyTx', (req, res) => {
    const { blockIndex, transaction, proof } = req.body
    const header = blockHeaders[blockIndex]
    if (!header) return res.status(400).json({ error: 'Invalid block index' })
    const valid = verifyMerkleProof(transaction, proof, header.merkleRoot)
    res.json({ valid })
  })

  return app
}

describe('LightNode API', () => {
  let app
  let header

  beforeEach(() => {
    app = createLightNodeApp()
    // Một block header mẫu
    header = {
      index: 0,
      previousHash: '0000',
      merkleRoot: 'abc123',
      timestamp: Date.now(),
      hash: 'def456'
    }
  })

  test('POST /block/header lưu header mới', async () => {
    const res = await request(app)
      .post('/block/header')
      .send(header)
    expect(res.body.status).toBe('ok')

    const getRes = await request(app).get('/headers')
    expect(getRes.body.length).toBe(1)
    expect(getRes.body[0].merkleRoot).toBe('abc123')
  })

  test('POST /verifyTx trả về lỗi nếu index sai', async () => {
    const res = await request(app)
      .post('/verifyTx')
      .send({ blockIndex: 0, transaction: {}, proof: [] })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Invalid block index')
  })

  test('POST /verifyTx xác thực Merkle proof đúng', async () => {
    // Giả lập Merkle root và proof hợp lệ
    const tx = { from: 'A', to: 'B', amount: 1 }
    const merkleRoot = require('js-sha256')(JSON.stringify(tx))
    header.merkleRoot = merkleRoot

    await request(app).post('/block/header').send(header)
    const res = await request(app)
      .post('/verifyTx')
      .send({ blockIndex: 0, transaction: tx, proof: [] }) // proof rỗng vì chỉ 1 tx
    expect(res.body.valid).toBe(true)
  })
})