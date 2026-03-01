/**
 * Unit tests cho Blockchain.calculateBalance() và getConfirmedTransactions()
 */
const { Block, Blockchain } = require('../../src/core');

// Helper: tạo một block với transactions giả
function makeBlock(index, txs) {
    const b = new Block('0'.repeat(64), index);
    b.transactions = txs;
    return b;
}

describe('Blockchain.calculateBalance()', () => {
    let blockchain;

    beforeEach(() => {
        blockchain = new Blockchain();
        blockchain.blocks = []; // bắt đầu rỗng để kiểm soát dữ liệu test
    });

    test('Balance = 0 khi blockchain rỗng', () => {
        expect(blockchain.calculateBalance('alice')).toBe(0);
    });

    test('Balance tăng khi nhận tiền', () => {
        blockchain.blocks.push(makeBlock(0, [
            { from: 'genesis', to: 'alice', amount: 50 }
        ]));
        expect(blockchain.calculateBalance('alice')).toBe(50);
    });

    test('Balance giảm khi gửi tiền', () => {
        blockchain.blocks.push(makeBlock(0, [
            { from: 'genesis', to: 'alice', amount: 100 },
            { from: 'alice', to: 'bob', amount: 30 }
        ]));
        expect(blockchain.calculateBalance('alice')).toBe(70);
        expect(blockchain.calculateBalance('bob')).toBe(30);
    });

    test('Balance tổng hợp trên nhiều blocks', () => {
        blockchain.blocks.push(makeBlock(0, [
            { from: 'genesis', to: 'alice', amount: 100 }
        ]));
        blockchain.blocks.push(makeBlock(1, [
            { from: 'alice', to: 'bob', amount: 40 }
        ]));
        blockchain.blocks.push(makeBlock(2, [
            { from: 'bob', to: 'alice', amount: 10 }
        ]));
        expect(blockchain.calculateBalance('alice')).toBe(70);  // 100 - 40 + 10
        expect(blockchain.calculateBalance('bob')).toBe(30);    // 40 - 10
    });

    test('Balance = 0 cho địa chỉ không có TX', () => {
        blockchain.blocks.push(makeBlock(0, [
            { from: 'genesis', to: 'alice', amount: 50 }
        ]));
        expect(blockchain.calculateBalance('charlie')).toBe(0);
    });

    test('Block không có transactions không gây lỗi', () => {
        const emptyBlock = makeBlock(0, []);
        blockchain.blocks.push(emptyBlock);
        expect(blockchain.calculateBalance('alice')).toBe(0);
    });

    test('Block có transactions = undefined không gây lỗi', () => {
        const b = makeBlock(0, null);
        b.transactions = undefined;
        blockchain.blocks.push(b);
        expect(blockchain.calculateBalance('alice')).toBe(0);
    });
});

describe('Blockchain.getConfirmedTransactions()', () => {
    let blockchain;

    beforeEach(() => {
        blockchain = new Blockchain();
        blockchain.blocks = [];
    });

    test('Trả về mảng rỗng khi không có TX liên quan', () => {
        blockchain.blocks.push(makeBlock(0, [
            { from: 'x', to: 'y', amount: 10 }
        ]));
        const result = blockchain.getConfirmedTransactions('alice');
        expect(result).toEqual([]);
    });

    test('Trả về TX khi địa chỉ là người nhận', () => {
        blockchain.blocks.push(makeBlock(0, [
            { from: 'genesis', to: 'alice', amount: 50 }
        ]));
        const result = blockchain.getConfirmedTransactions('alice');
        expect(result).toHaveLength(1);
        expect(result[0].to).toBe('alice');
        expect(result[0].amount).toBe(50);
    });

    test('Trả về TX khi địa chỉ là người gửi', () => {
        blockchain.blocks.push(makeBlock(0, [
            { from: 'alice', to: 'bob', amount: 20 }
        ]));
        const result = blockchain.getConfirmedTransactions('alice');
        expect(result).toHaveLength(1);
        expect(result[0].from).toBe('alice');
    });

    test('Gắn blockIndex và blockHash vào mỗi TX trả về', () => {
        const block = makeBlock(2, [
            { from: 'genesis', to: 'alice', amount: 50 }
        ]);
        block.hash = 'abc123';
        blockchain.blocks.push(block);

        const [tx] = blockchain.getConfirmedTransactions('alice');
        expect(tx.blockIndex).toBe(2);
        expect(tx.blockHash).toBe('abc123');
    });

    test('Tổng hợp TX từ nhiều blocks', () => {
        blockchain.blocks.push(makeBlock(0, [{ from: 'genesis', to: 'alice', amount: 50 }]));
        blockchain.blocks.push(makeBlock(1, [{ from: 'alice', to: 'bob', amount: 10 }]));
        blockchain.blocks.push(makeBlock(2, [{ from: 'charlie', to: 'dave', amount: 5 }]));

        const result = blockchain.getConfirmedTransactions('alice');
        expect(result).toHaveLength(2);
    });
});

/**
 * Unit tests cho Blockchain.validatePeerBlocksPBFT()
 *
 * validatePeerBlocksPBFT() phải:
 * 1. Gọi validatePeerBlocks() trước (kiểm tra chain linkage)
 * 2. Với mỗi block index > 0: recompute hash và so sánh (v2.3)
 * 3. Với mỗi block index > 0: yêu cầu commitProofs.length >= 2f+1
 * 4. Genesis block (index=0) được bỏ qua cả hai kiểm tra
 *
 * Với n=4 nodes: f=1, requiredProofs = 2*1+1 = 3
 *
 * NOTE: Tests đầy đủ (T1–T6 kể cả hash recomputation) nằm trong
 * test/core/blockchain.pbftSync.test.js. File này giữ T1–T4 để
 * không phá vỡ existing test count.
 */
describe('Blockchain.validatePeerBlocksPBFT()', () => {
    let blockchain;
    const { GENESIS_PREVIOUS_HASH } = require('../../src/config/global');
    const { computeBlockHash } = require('../../src/utils/blockHash');
    const TOTAL_NODES = 4; // f=1, required=3

    // Helper: tạo genesis block hợp lệ
    function makeGenesis() {
        return {
            index: 0,
            previousHash: GENESIS_PREVIOUS_HASH,
            hash: 'a'.repeat(64),
            transactions: [],
            merkleRoot: '',
            timestamp: 1000000,
            commitProofs: []
        };
    }

    // Helper: tạo block PBFT hợp lệ với hash đúng (dùng computeBlockHash)
    function makeValidPBFTBlock(index, prevHash, proofCount = 3) {
        const block = {
            index,
            previousHash: prevHash,
            merkleRoot: '',
            timestamp: 1000000 + index * 1000,
            transactions: [],
            view: 0,
            sequence: index,
            commitProofs: Array.from({ length: proofCount }, (_, i) => `node-${i}-sig`)
        };
        block.hash = computeBlockHash(block); // ✅ hash đúng với content
        return block;
    }

    beforeEach(() => {
        blockchain = new Blockchain();
        blockchain.blocks = [];
    });

    // ── Test 1 ──────────────────────────────────────────────────────────────
    test('T1: Chain giả – block không có commitProofs bị từ chối', () => {
        const genesis = makeGenesis();
        const fakeBlock = makeValidPBFTBlock(1, genesis.hash, 0); // 0 proofs

        const result = blockchain.validatePeerBlocksPBFT([genesis, fakeBlock], TOTAL_NODES);
        expect(result).toBe(false);
    });

    // ── Test 2 ──────────────────────────────────────────────────────────────
    test('T2: Chain hợp lệ – tất cả blocks đủ commitProofs (>= 2f+1) được chấp nhận', () => {
        const genesis = makeGenesis();
        const block1 = makeValidPBFTBlock(1, genesis.hash, 3); // đúng 2f+1
        const block2 = makeValidPBFTBlock(2, block1.hash, 4); // nhiều hơn 2f+1, vẫn OK

        const result = blockchain.validatePeerBlocksPBFT([genesis, block1, block2], TOTAL_NODES);
        expect(result).toBe(true);
    });

    // ── Test 3 ──────────────────────────────────────────────────────────────
    test('T3: Một block thiếu commitProofs giữa chuỗi dài → cả chain bị từ chối', () => {
        const genesis = makeGenesis();
        const block1 = makeValidPBFTBlock(1, genesis.hash, 3); // OK
        const block2 = makeValidPBFTBlock(2, block1.hash, 2); // THIẾU (cần 3, có 2)
        const block3 = makeValidPBFTBlock(3, block2.hash, 3); // OK nhưng đã quá muộn

        const result = blockchain.validatePeerBlocksPBFT([genesis, block1, block2, block3], TOTAL_NODES);
        expect(result).toBe(false);
    });

    // ── Test 4 ──────────────────────────────────────────────────────────────
    test('T4: Chain chỉ gồm Genesis block không cần commitProofs → được chấp nhận', () => {
        const genesis = makeGenesis();
        const result = blockchain.validatePeerBlocksPBFT([genesis], TOTAL_NODES);
        expect(result).toBe(true);
    });
});
