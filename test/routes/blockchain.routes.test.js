/**
 * Unit tests cho route endpoints mới trong routes/blockchain.js:
 * GET /blockchain/balance/:address
 * GET /blockchain/transactions/:address
 * GET /blockchain/block/:index/merkle-proof/:txIndex
 * POST /blockchain/verify-transaction
 * GET /blockchain/block/:index/validate
 * POST /blockchain/sync
 */
const request = require('supertest');
const express = require('express');
const bodyParser = require('body-parser');
const { Block, Blockchain } = require('../../src/core');
const blockchainRoutes = require('../../src/routes/blockchain');
const { GENESIS_PREVIOUS_HASH } = require('../../src/config/global');

// ── Helpers ──────────────────────────────────────────────────────────────────

function buildApp(blockchain) {
    const app = express();
    app.use(bodyParser.json());
    app.use('/blockchain', blockchainRoutes(blockchain, 'test-node'));
    return app;
}

function makeBlockchain(txArrayPerBlock = []) {
    const bc = new Blockchain();
    bc.blocks = [];
    txArrayPerBlock.forEach((txs, i) => {
        // Genesis block dùng GENESIS_PREVIOUS_HASH, các block sau kế thừa hash trước đó
        const prevHash = i === 0 ? GENESIS_PREVIOUS_HASH : (bc.blocks[i - 1]?.hash || '0'.repeat(64));
        const b = new Block(prevHash, i);
        b.transactions = txs;
        // Recalculate merkle root so proof tests work
        b.merkleRoot = b.calculateMerkleRoot ? b.calculateMerkleRoot() : '';
        // Dùng generateHash để hash hợp lệ theo PoW
        b.hash = bc.generateHash(b);
        bc.blocks.push(b);
    });
    return bc;
}

// ─────────────────────────────────────────────────────────────────────────────
// Balance endpoint
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /blockchain/balance/:address', () => {
    test('Trả về 0 khi không có TX', async () => {
        const bc = makeBlockchain([[{ from: 'x', to: 'y', amount: 10 }]]);
        const res = await request(buildApp(bc)).get('/blockchain/balance/alice');
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.balance).toBe(0);
    });

    test('Tính đúng balance từ TX', async () => {
        const bc = makeBlockchain([
            [{ from: 'genesis', to: 'alice', amount: 100 }],
            [{ from: 'alice', to: 'bob', amount: 30 }]
        ]);
        const res = await request(buildApp(bc)).get('/blockchain/balance/alice');
        expect(res.status).toBe(200);
        expect(res.body.balance).toBe(70);
        expect(res.body.address).toBe('alice');
    });

    test('Trả về confirmedAt với blockIndex và blockHash', async () => {
        const bc = makeBlockchain([[{ from: 'g', to: 'alice', amount: 5 }]]);
        const res = await request(buildApp(bc)).get('/blockchain/balance/alice');
        expect(res.body).toHaveProperty('confirmedAt');
        expect(res.body.confirmedAt).toHaveProperty('blockIndex');
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// Transaction history endpoint
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /blockchain/transactions/:address', () => {
    test('Trả về mảng rỗng khi không có TX liên quan', async () => {
        const bc = makeBlockchain([[{ from: 'x', to: 'y', amount: 1 }]]);
        const res = await request(buildApp(bc)).get('/blockchain/transactions/alice');
        expect(res.status).toBe(200);
        expect(res.body.transactions).toEqual([]);
        expect(res.body.count).toBe(0);
    });

    test('Trả về đúng số lượng TX', async () => {
        const bc = makeBlockchain([
            [{ from: 'genesis', to: 'alice', amount: 10 }],
            [{ from: 'alice', to: 'bob', amount: 5 }]
        ]);
        const res = await request(buildApp(bc)).get('/blockchain/transactions/alice');
        expect(res.status).toBe(200);
        expect(res.body.count).toBe(2);
        expect(res.body.transactions[0]).toHaveProperty('blockIndex');
        expect(res.body.transactions[0]).toHaveProperty('blockHash');
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// Merkle Proof endpoints
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /blockchain/block/:index/merkle-proof/:txIndex', () => {
    test('Block không tồn tại → 404', async () => {
        const bc = makeBlockchain([]);
        const res = await request(buildApp(bc)).get('/blockchain/block/99/merkle-proof/0');
        expect(res.status).toBe(404);
    });

    test('txIndex out of range → 400', async () => {
        const bc = makeBlockchain([[{ from: 'a', to: 'b', amount: 1 }]]);
        const res = await request(buildApp(bc)).get('/blockchain/block/0/merkle-proof/99');
        expect(res.status).toBe(400);
    });

    test('Trả về proof và merkleRoot hợp lệ', async () => {
        const bc = makeBlockchain([
            [
                { from: 'a', to: 'b', amount: 10 },
                { from: 'b', to: 'c', amount: 5 }
            ]
        ]);
        const res = await request(buildApp(bc)).get('/blockchain/block/0/merkle-proof/0');
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(Array.isArray(res.body.proof)).toBe(true);
        expect(res.body).toHaveProperty('merkleRoot');
        expect(res.body).toHaveProperty('transaction');
    });

    test('index không phải số → 400', async () => {
        const bc = makeBlockchain([[{ from: 'a', to: 'b', amount: 1 }]]);
        const res = await request(buildApp(bc)).get('/blockchain/block/abc/merkle-proof/0');
        expect(res.status).toBe(400);
    });
});

describe('POST /blockchain/verify-transaction', () => {
    test('Thiếu params → 400', async () => {
        const bc = makeBlockchain([]);
        const res = await request(buildApp(bc))
            .post('/blockchain/verify-transaction')
            .send({ transaction: {} });
        expect(res.status).toBe(400);
    });

    test('Xác thực đúng proof → isValid = true', async () => {
        const { getMerkleProof } = require('../../src/core');
        const txs = [
            { from: 'a', to: 'b', amount: 10 },
            { from: 'b', to: 'c', amount: 5 }
        ];
        const bc = makeBlockchain([txs]);
        const block = bc.blocks[0];
        const proof = getMerkleProof(txs, 0);

        const res = await request(buildApp(bc))
            .post('/blockchain/verify-transaction')
            .send({ transaction: txs[0], proof, merkleRoot: block.merkleRoot });

        expect(res.status).toBe(200);
        expect(res.body.isValid).toBe(true);
    });

    test('Proof sai → isValid = false', async () => {
        const { getMerkleProof } = require('../../src/core');
        const txs = [
            { from: 'a', to: 'b', amount: 10 },
            { from: 'b', to: 'c', amount: 5 }
        ];
        const bc = makeBlockchain([txs]);
        const block = bc.blocks[0];
        const proof = getMerkleProof(txs, 0);
        const fakeTx = { from: 'x', to: 'z', amount: 999 };

        const res = await request(buildApp(bc))
            .post('/blockchain/verify-transaction')
            .send({ transaction: fakeTx, proof, merkleRoot: block.merkleRoot });

        expect(res.status).toBe(200);
        expect(res.body.isValid).toBe(false);
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// Block Validate endpoint
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /blockchain/block/:index/validate', () => {
    test('Block không tồn tại → 404', async () => {
        const bc = makeBlockchain([]);
        const res = await request(buildApp(bc)).get('/blockchain/block/0/validate');
        expect(res.status).toBe(404);
    });

    test('Trả về isValid và block data', async () => {
        const bc = new Blockchain();
        bc.blocks = []; // reset
        // Thêm một block thực sự qua blockchain flow
        const genesisBlock = new Block('0'.repeat(64), 0);
        genesisBlock.timestamp = 1640995200000;
        genesisBlock.merkleRoot = genesisBlock.calculateMerkleRoot ? genesisBlock.calculateMerkleRoot() : '';
        genesisBlock.hash = bc.generateHash(genesisBlock); // proper PoW hash
        bc.blocks.push(genesisBlock);

        const res = await request(buildApp(bc)).get('/blockchain/block/0/validate');
        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('isValid');
        expect(res.body).toHaveProperty('block');
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sync endpoint
// ─────────────────────────────────────────────────────────────────────────────

describe('POST /blockchain/sync', () => {
    test('peerBlocks không phải array → 400', async () => {
        const bc = makeBlockchain([]);
        const res = await request(buildApp(bc))
            .post('/blockchain/sync')
            .send({ peerBlocks: 'invalid' });
        expect(res.status).toBe(400);
    });

    test('peerBlocks ngắn hơn → không sync', async () => {
        const bc = makeBlockchain([
            [{ from: 'a', to: 'b', amount: 1 }],
            [{ from: 'c', to: 'd', amount: 2 }]
        ]);
        const res = await request(buildApp(bc))
            .post('/blockchain/sync')
            .send({ peerBlocks: [{ index: 0 }] }); // chỉ 1 block < 2
        expect(res.status).toBe(200);
        expect(res.body.synced).toBe(false);
    });
});
