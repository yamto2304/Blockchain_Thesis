'use strict';

/**
 * Unit Tests – PBFTService
 *
 * Test strategy:
 *   - Mock CryptoService để tránh phụ thuộc vào key generation (chậm)
 *   - Test từng pha: PRE-PREPARE → PREPARE → COMMIT
 *   - Test fault tolerance (n=4, f=1): 3 nodes vẫn commit khi 1 node fail
 *   - Test view change, duplicate detection, signature rejection
 *
 * Target: ≥ 15 test cases
 */

const PBFTService = require('../../src/consensus/pbftService');

// ─── Mock CryptoService ────────────────────────────────────────────────────
/**
 * Mock đơn giản: signMessage trả về chuỗi cố định, verifyMessage luôn = true.
 * Trong unit test ta KHÔNG test crypto, chỉ test PBFT logic.
 */
const mockCryptoService = {
    signMessage: jest.fn(() => 'mock-signature-abc123'),
    verifyMessage: jest.fn(() => true)
};

// ─── Mock ExecutionInterface (T-11) ───────────────────────────────────────
/**
 * Mock executionInterface: { processProposal, finalizeBlock }
 * Xác nhận consensus tests pass hoàn toàn không cần battery logic thật.
 * processProposal trả về valid=true + contractResults rỗng để simulate execution thành công.
 */
const mockExecutionInterface = {
    processProposal: jest.fn(async () => ({ valid: true, contractResults: [] })),
    finalizeBlock: jest.fn(async () => ({ appHash: 'mock-app-hash' }))
};

// ─── Factory helper ────────────────────────────────────────────────────────
/**
 * viewTimeout = 0 để tránh timer leak trong tests
 * (timer được clear trong _stopViewChangeTimer)
 */
function makePBFT(nodeId, totalNodes = 4, viewTimeout = 0) {
    return new PBFTService({
        nodeId: `node-${nodeId}`,
        cryptoService: mockCryptoService,
        totalNodes,
        viewTimeout,
        executionInterface: mockExecutionInterface
    });
}

/** Tạo một block object giả để test */
function makeBlock(index = 1) {
    return {
        index,
        previousHash: '0000000000000000000000000000000000000000000000000000000000000001',
        merkleRoot: 'abc',
        timestamp: 1000000,
        transactions: [],
        nonce: 0,
        hash: '',
        view: null, sequence: null, proposer: null, commitProofs: []
    };
}



// ══════════════════════════════════════════════════════════════════════════

describe('PBFTService – Constructor & Helpers', () => {
    // ── Test 1 ──────────────────────────────────────────────────────────────
    test('T1: Khởi tạo với tham số hợp lệ (n=4, f=1)', () => {
        const pbft = makePBFT(0, 4);
        expect(pbft.nodeId).toBe('node-0');
        expect(pbft.totalNodes).toBe(4);
        expect(pbft.f).toBe(1);           // floor((4-1)/3) = 1
        expect(pbft.view).toBe(0);
        expect(pbft.sequence).toBe(0);
        expect(pbft.isActive).toBe(false);
    });

    // ── Test 2 ──────────────────────────────────────────────────────────────
    test('T2: Khởi tạo với n=7 → f=2 (chịu 2 node lỗi)', () => {
        const pbft = makePBFT(0, 7);
        expect(pbft.f).toBe(2);           // floor((7-1)/3) = 2
    });

    // ── Test 3 ──────────────────────────────────────────────────────────────
    test('T3: Ném lỗi khi totalNodes < 4', () => {
        expect(() => new PBFTService({
            nodeId: 'node-0', cryptoService: mockCryptoService, totalNodes: 3
        })).toThrow('totalNodes must be >= 4');
    });

    // ── Test 4 ──────────────────────────────────────────────────────────────
    test('T4: isPrimary() đúng với view=0 → primary index = 0', () => {
        const primary = makePBFT(0);   // node-0, view=0 → primary
        const backup = makePBFT(1);   // node-1, view=0 → backup
        expect(primary.isPrimary()).toBe(true);
        expect(backup.isPrimary()).toBe(false);
    });

    // ── Test 5 ──────────────────────────────────────────────────────────────
    test('T5: isPrimary() với view=1 → primary index = 1 (round-robin)', () => {
        const pbft = makePBFT(1);
        pbft.view = 1;                 // set view=1 manually
        expect(pbft.isPrimary()).toBe(true);  // 1 mod 4 = 1 → node-1 isPrimary
    });
});

// ══════════════════════════════════════════════════════════════════════════
describe('PBFTService – Pha 1: PRE-PREPARE (propose)', () => {
    // ── Test 6 ──────────────────────────────────────────────────────────────
    test('T6: propose() tạo PRE-PREPARE message đúng format', async () => {
        const pbft = makePBFT(0); // node-0, view=0 → primary
        const block = makeBlock(1);
        const msg = await pbft.propose(block, 'fake-private-key');

        expect(msg.type).toBe('PRE-PREPARE');
        expect(msg.view).toBe(0);
        expect(msg.sequence).toBe(1);
        expect(msg.blockHash).toBeTruthy();
        expect(msg.senderId).toBe('node-0');
        expect(msg.signature).toBe('mock-signature-abc123');
        expect(block.proposer).toBe('node-0');
        expect(block.view).toBe(0);
    });

    // ── Test 7 ──────────────────────────────────────────────────────────────
    test('T7: propose() ném lỗi khi node không phải Primary', async () => {
        const backup = makePBFT(1); // node-1, view=0 → backup
        await expect(backup.propose(makeBlock(), 'key')).rejects.toThrow('Only Primary can call propose()');
    });

    // ── Test 8 ──────────────────────────────────────────────────────────────
    test('T8: propose() ném lỗi khi đang trong round active', async () => {
        const pbft = makePBFT(0);
        await pbft.propose(makeBlock(), 'key');
        await expect(pbft.propose(makeBlock(2), 'key')).rejects.toThrow('Already in an active consensus round');
    });

    // ── Test 9 ──────────────────────────────────────────────────────────────
    test('T9: propose() tăng sequence number mỗi round', async () => {
        const pbft = makePBFT(0);
        const msg1 = await pbft.propose(makeBlock(1), 'key');
        pbft._resetRoundState();
        const msg2 = await pbft.propose(makeBlock(2), 'key');
        expect(msg1.sequence).toBe(1);
        expect(msg2.sequence).toBe(2);
    });
});

// ══════════════════════════════════════════════════════════════════════════
describe('PBFTService – Pha 2: PREPARE votes', () => {
    async function setupPrepareScenario() {
        // Primary = node-0, Backups = node-1, node-2, node-3
        const primary = makePBFT(0);
        const backup1 = makePBFT(1);

        const block = makeBlock(1);
        const prePrep = await primary.propose(block, 'primary-key');

        // Backup1 nhận PRE-PREPARE → tạo PREPARE
        const result = await backup1.onPrePrepare(prePrep, null, 'backup1-key');
        return { primary, backup1, prePrep, prepareMsg: result.prepare };
    }

    // ── Test 10 ─────────────────────────────────────────────────────────────
    test('T10: onPrePrepare() chấp nhận PRE-PREPARE hợp lệ và trả về PREPARE', async () => {
        const { prePrep } = await setupPrepareScenario();
        const result = await makePBFT(2).onPrePrepare(prePrep, null, 'key');
        expect(result.accepted).toBe(true);
        expect(result.prepare).toBeDefined();
        expect(result.prepare.type).toBe('PREPARE');
    });

    // ── Test 11 ─────────────────────────────────────────────────────────────
    test('T11: onPrePrepare() từ chối duplicate PRE-PREPARE', async () => {
        const { backup1, prePrep } = await setupPrepareScenario();
        // backup1 đã nhận ở setup, gửi lại sẽ bị reject
        const dup = await backup1.onPrePrepare(prePrep, null, 'key');
        expect(dup.accepted).toBe(false);
        expect(dup.reason).toContain('Duplicate');
    });

    // ── Test 12 ─────────────────────────────────────────────────────────────
    test('T12: onPrepare() reject khi signature không hợp lệ', () => {
        // verifyMessage trả về false cho test này
        mockCryptoService.verifyMessage.mockReturnValueOnce(false);
        const pbft = makePBFT(0);
        pbft.view = 0; pbft.sequence = 1;
        const result = pbft.onPrepare({
            type: 'PREPARE', view: 0, sequence: 1, blockHash: 'abc',
            senderId: 'node-2', signature: 'bad-sig'
        }, 'some-pub-key', null);
        expect(result.accepted).toBe(false);
        expect(result.reason).toContain('Invalid PREPARE signature');
        // Restore mock
        mockCryptoService.verifyMessage.mockReturnValue(true);
    });

    // ── Test 13 ─────────────────────────────────────────────────────────────
    test('T13: PREPARED state đạt được khi 2f+1=3 PREPARE votes', () => {
        // n=4, f=1, required = 3
        const receiver = makePBFT(0); // node nhận PREPARE votes
        receiver.view = 0;
        receiver.sequence = 1;
        const vsKey = '0:1';
        receiver.prepareVotes.set(vsKey, new Set());
        receiver.commitVotes.set(vsKey, new Set());
        receiver.pendingBlock = makeBlock(1);
        receiver.isActive = true;

        const makePrep = (senderId) => ({
            type: 'PREPARE', view: 0, sequence: 1, blockHash: 'blockhash-xyz',
            senderId, signature: 'sig'
        });

        const r1 = receiver.onPrepare(makePrep('node-1'), null, null);
        expect(r1.prepared).toBe(false); // 1 vote
        const r2 = receiver.onPrepare(makePrep('node-2'), null, null);
        expect(r2.prepared).toBe(false); // 2 votes
        const r3 = receiver.onPrepare(makePrep('node-3'), null, null);
        expect(r3.prepared).toBe(true);  // 3 votes = 2f+1 → PREPARED ✓
        expect(r3.commit).toBeDefined();
    });
});

// ══════════════════════════════════════════════════════════════════════════
describe('PBFTService – Pha 3: COMMIT & Fault Tolerance', () => {
    function setupCommitScenario() {
        const pbft = makePBFT(0);
        pbft.view = 0; pbft.sequence = 1;
        const vsKey = '0:1';
        const block = makeBlock(1);
        pbft.pendingBlock = block;
        pbft.isActive = true;
        pbft.prepareVotes.set(vsKey, new Set());
        pbft.commitVotes.set(vsKey, new Set());
        return { pbft, block };
    }

    const makeCommit = (senderId) => ({
        type: 'COMMIT', view: 0, sequence: 1, blockHash: 'bh',
        senderId, signature: 'sig'
    });

    // ── Test 14 ─────────────────────────────────────────────────────────────
    test('T14: Block commit khi đủ 2f+1=3 COMMIT votes (n=4, f=1)', () => {
        const { pbft, block } = setupCommitScenario();
        const committed = [];
        pbft.setCallbacks({ onBlockCommitted: (b) => committed.push(b) });

        pbft.onCommit(makeCommit('node-1'), null);
        pbft.onCommit(makeCommit('node-2'), null);
        const r3 = pbft.onCommit(makeCommit('node-3'), null);

        expect(r3.committed).toBe(true);
        // T1: commitProofs giờ là Array<{nodeId, signature}> thay vì Array<string>
        const proofNodeIds = r3.block.commitProofs.map(p => p.nodeId);
        expect(proofNodeIds).toContain('node-1');
        expect(proofNodeIds).toContain('node-2');
        expect(proofNodeIds).toContain('node-3');
        // Verify signature field tồn tại (mock trả về 'sig')
        expect(r3.block.commitProofs[0]).toHaveProperty('signature');
        expect(committed).toHaveLength(1);

    });

    // ── Test 15 ─────────────────────────────────────────────────────────────
    test('T15: Fault tolerance – 1 node fail, chỉ cần 3/4 COMMIT (f=1)', () => {
        // node-0 fail (không gửi COMMIT), 3 node còn lại vẫn đủ 2f+1=3
        const { pbft } = setupCommitScenario();
        const committed = [];
        pbft.setCallbacks({ onBlockCommitted: (b) => committed.push(b) });

        // Chỉ 3 node gửi COMMIT (node-0 fail → không count)
        pbft.onCommit(makeCommit('node-1'), null);
        pbft.onCommit(makeCommit('node-2'), null);
        const r = pbft.onCommit(makeCommit('node-3'), null);

        expect(r.committed).toBe(true); // Vẫn commit được với f=1 ✓
        expect(committed).toHaveLength(1);
    });

    // ── Test 16 ─────────────────────────────────────────────────────────────
    test('T16: 2 node fail (f+1) → KHÔNG đủ vote → block không commit', () => {
        const { pbft } = setupCommitScenario();
        const committed = [];
        pbft.setCallbacks({ onBlockCommitted: (b) => committed.push(b) });

        // Chỉ 2 vote (< 2f+1=3)
        pbft.onCommit(makeCommit('node-1'), null);
        const r = pbft.onCommit(makeCommit('node-2'), null);

        expect(r.committed).toBe(false);
        expect(committed).toHaveLength(0);
    });

    // ── Test 17 ─────────────────────────────────────────────────────────────
    test('T17: Duplicate COMMIT bị ignore (không count 2 lần)', () => {
        const { pbft } = setupCommitScenario();
        const committed = [];
        pbft.setCallbacks({ onBlockCommitted: (b) => committed.push(b) });

        pbft.onCommit(makeCommit('node-1'), null);
        pbft.onCommit(makeCommit('node-1'), null); // duplicate
        const r = pbft.onCommit(makeCommit('node-2'), null);

        expect(r.committed).toBe(false); // 2 unique votes, chưa đủ 3
        expect(committed).toHaveLength(0);
    });
});

// ══════════════════════════════════════════════════════════════════════════
describe('PBFTService – View Change', () => {
    // ── Test 18 ─────────────────────────────────────────────────────────────
    test('T18: startViewChange() tạo VIEW-CHANGE message đúng format', () => {
        const pbft = makePBFT(1); // backup node
        const msg = pbft.startViewChange('my-key');
        expect(msg.type).toBe('VIEW-CHANGE');
        expect(msg.newView).toBe(1); // view 0 → 1
        expect(msg.senderId).toBe('node-1');
    });

    // ── Test 19 ─────────────────────────────────────────────────────────────
    test('T19: View change committed khi đủ 2f+1=3 VIEW-CHANGE votes', () => {
        const pbft = makePBFT(0); // n=4, f=1, cần 3 votes
        const changed = [];
        pbft.setCallbacks({ onViewChanged: (v, p) => changed.push({ v, p }) });

        const makeVC = (senderId) => ({
            type: 'VIEW-CHANGE', newView: 1, senderId, signature: 'sig'
        });

        pbft.onViewChange(makeVC('node-1'), null);
        pbft.onViewChange(makeVC('node-2'), null);
        const r = pbft.onViewChange(makeVC('node-3'), null);

        expect(r.viewChanged).toBe(true);
        expect(r.newView).toBe(1);
        expect(pbft.view).toBe(1); // view đã chuyển
        expect(changed).toHaveLength(1);
        expect(changed[0].p).toBe(1); // primary index = 1 mod 4 = 1
    });

    // ── Test 20 ─────────────────────────────────────────────────────────────
    test('T20: VIEW-CHANGE reject nếu newView <= current view', () => {
        const pbft = makePBFT(0);
        pbft.view = 2; // đã ở view 2
        const result = pbft.onViewChange({ type: 'VIEW-CHANGE', newView: 1, senderId: 'node-1', signature: 'sig' }, null);
        expect(result.accepted).toBe(false);
        expect(result.reason).toContain('New view');
    });
});

// ══════════════════════════════════════════════════════════════════════════
describe('PBFTService – AppHash Cross-Verification (TD-3)', () => {
    // Helper: tạo PBFTService với blockchain mock có block cuối mang appHash
    function makePBFTWithChain(nodeId, lastBlockAppHash) {
        const blockchain = {
            blocks: [
                { index: 0, appHash: null },  // genesis
                { index: 1, appHash: lastBlockAppHash }
            ],
            at: undefined // không cần
        };
        // Gắn Array.at polyfill nếu cần
        blockchain.blocks.at = (i) => blockchain.blocks[i < 0 ? blockchain.blocks.length + i : i];
        return new PBFTService({
            nodeId: `node-${nodeId}`,
            cryptoService: mockCryptoService,
            totalNodes: 4,
            viewTimeout: 0,
            executionInterface: mockExecutionInterface,
            blockchain,
        });
    }

    // ── Test 22 ─────────────────────────────────────────────────────────────
    test('T22: propose() đưa lastAppHash vào PRE-PREPARE message', async () => {
        const pbft = makePBFTWithChain(0, 'apphash-of-block1');
        const block = makeBlock(2);
        const msg = await pbft.propose(block, 'key', 'apphash-of-block1');
        expect(msg.lastAppHash).toBe('apphash-of-block1');
    });

    // ── Test 23 ─────────────────────────────────────────────────────────────
    test('T23: propose() lastAppHash = null khi chưa có appHash (sau genesis)', async () => {
        const pbft = makePBFT(0); // không có blockchain mock → lastAppHash mặc định null
        const block = makeBlock(1);
        const msg = await pbft.propose(block, 'key', null);
        expect(msg.lastAppHash).toBeNull();
    });

    // ── Test 24 ─────────────────────────────────────────────────────────────
    test('T24: onPrePrepare() accept khi lastAppHash khớp với local chain', async () => {
        const primary   = makePBFTWithChain(0, 'consistent-hash');
        const backup    = makePBFTWithChain(1, 'consistent-hash'); // cùng appHash
        const block     = makeBlock(2);
        const prePrep   = await primary.propose(block, 'key', 'consistent-hash');
        const result    = await backup.onPrePrepare(prePrep, null, 'key');
        expect(result.accepted).toBe(true);
    });

    // ── Test 25 ─────────────────────────────────────────────────────────────
    test('T25: onPrePrepare() reject khi lastAppHash diverge (execution state khác)', async () => {
        const primary   = makePBFTWithChain(0, 'hash-from-primary');
        const backup    = makePBFTWithChain(1, 'different-hash-at-backup'); // diverge
        const block     = makeBlock(2);
        const prePrep   = await primary.propose(block, 'key', 'hash-from-primary');
        const result    = await backup.onPrePrepare(prePrep, null, 'key');
        expect(result.accepted).toBe(false);
        expect(result.reason).toBe('APPHASH_DIVERGENCE');
    });

    // ── Test 26 ─────────────────────────────────────────────────────────────
    test('T26: onPrePrepare() skip check khi lastAppHash = null (Option A — block đầu tiên)', async () => {
        const backup    = makePBFTWithChain(1, 'some-local-hash');
        const primary   = makePBFT(0); // không có blockchain
        const block     = makeBlock(1);
        const prePrep   = await primary.propose(block, 'key', null); // null → skip
        const result    = await backup.onPrePrepare(prePrep, null, 'key');
        expect(result.accepted).toBe(true); // không reject dù local có appHash
    });
});

// ══════════════════════════════════════════════════════════════════════════
describe('PBFTService – getStatus()', () => {
    // ── Test 21 ─────────────────────────────────────────────────────────────
    test('T21: getStatus() trả về đúng thông tin', () => {
        const pbft = makePBFT(0);
        const s = pbft.getStatus();
        expect(s.nodeId).toBe('node-0');
        expect(s.view).toBe(0);
        expect(s.isPrimary).toBe(true);
        expect(s.totalNodes).toBe(4);
        expect(s.f).toBe(1);
        expect(s.requiredVotes).toBe(3); // 2*1+1=3
        expect(s.isActive).toBe(false);
    });
});
