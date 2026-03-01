'use strict';

/**
 * Unit tests cho Blockchain.validatePeerBlocksPBFT()
 *
 * validatePeerBlocksPBFT() phải:
 * 1. Gọi validatePeerBlocks() trước (kiểm tra chain linkage / hash liên kết)
 * 2. Với mỗi block index > 0: recompute hash và so sánh với block.hash [FIX v2.3]
 * 3. Với mỗi block index > 0: yêu cầu commitProofs.length >= 2f+1
 * 4. Genesis block (index=0) được bỏ qua cả hai kiểm tra trên
 *
 * Với n=4 nodes: f=1, requiredProofs = 2*1+1 = 3
 *
 * Lịch sử:
 *   2026-02-24: Di chuyển từ blockchain.balance.test.js, thêm T1–T4
 *   2026-02-27: Cập nhật helpers dùng computeBlockHash(); thêm T5, T6 (hash recomputation fix)
 */
const { Blockchain } = require('../../src/core');
const { GENESIS_PREVIOUS_HASH } = require('../../src/config/global');
const { computeBlockHash } = require('../../src/utils/blockHash');

const TOTAL_NODES = 4; // f=1, required=3

// Helper: tạo genesis block hợp lệ (PoW hash dummy — không qua hash recompute check)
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

/**
 * Helper: tạo PBFT block với hash được tính đúng bằng computeBlockHash().
 * proofCount: số commitProofs (dạng string — không trigger ECDSA verify)
 */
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
    block.hash = computeBlockHash(block);  // ✅ hash đúng với content
    return block;
}

describe('Blockchain.validatePeerBlocksPBFT()', () => {
    let blockchain;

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

    // ── Test 5 (NEW – hash recomputation v2.3) ───────────────────────────────
    test('T5: Block có block.hash bị tamper → bị từ chối dù có đủ commitProofs', () => {
        const genesis = makeGenesis();
        const block1 = makeValidPBFTBlock(1, genesis.hash, 3); // hash đúng ban đầu
        // Tamper: thay block.hash bằng giá trị giả nhưng giữ nguyên commitProofs
        const originalHash = block1.hash;
        block1.hash = 'f'.repeat(64); // hash giả

        // chain linkage: block2 dùng hash giả của block1 → validatePeerBlocks pass
        const block2 = makeValidPBFTBlock(2, block1.hash, 3);

        const result = blockchain.validatePeerBlocksPBFT([genesis, block1, block2], TOTAL_NODES);
        expect(result).toBe(false); // hash mismatch → reject
        expect(originalHash).not.toBe('f'.repeat(64)); // sanity check
    });

    // ── Test 6 (NEW – hash recomputation v2.3) ───────────────────────────────
    test('T6: Block với hash đúng (recomputed) + đủ commitProofs → được chấp nhận', () => {
        const genesis = makeGenesis();
        // Block có transactions thực để đảm bảo hash recomputation với data thực
        const block1 = {
            index: 1,
            previousHash: genesis.hash,
            merkleRoot: 'deadbeef',
            timestamp: 1700000000000,
            transactions: [{ from: 'alice', to: 'bob', amount: 10 }],
            view: 0,
            sequence: 1,
            commitProofs: ['node-0-sig', 'node-1-sig', 'node-2-sig'] // đủ 3
        };
        block1.hash = computeBlockHash(block1); // hash đúng với content

        const block2 = makeValidPBFTBlock(2, block1.hash, 3);

        const result = blockchain.validatePeerBlocksPBFT([genesis, block1, block2], TOTAL_NODES);
        expect(result).toBe(true);
    });
});
