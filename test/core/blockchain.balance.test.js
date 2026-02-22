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
