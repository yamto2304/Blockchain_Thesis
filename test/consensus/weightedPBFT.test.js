'use strict';

/**
 * Unit Tests – Weighted PBFT (Fix A)
 *
 * 9 test cases:
 *   T1-T3:  Weighted quorum (đạt/không đạt)
 *   T4:     null snapshot → equal weight fallback (backward compat)
 *   T5:     CS-based primary election via cooperationService
 *   T6:     21 tests cũ vẫn pass khi khởi tạo không có cooperationService
 *   T7:     propose() embed weightSnapshot và weightSnapshotHeight
 *   T8:     _getWeightFromBlock fallback khi snapshot null
 *   T9:     getConsensusMode() trả về đúng mode
 */

const PBFTService = require('../../src/consensus/pbftService');

// ─── Mock CryptoService ─────────────────────────────────────────────────────
const mockCrypto = {
    signMessage:   jest.fn(() => 'mock-signature-abc123'),
    verifyMessage: jest.fn(() => true),
};

// ─── Mock CooperationService ────────────────────────────────────────────────
/**
 * Fake cooperation service với 2 nodes: n1 (weight 0.7) + n2 (weight 0.3).
 * Total weights > 1 allowed trong test (absolute, không normalize).
 */
function makeMockCS(n1Weight = 0.7, n2Weight = 0.3) {
    return {
        computeWeightsAtHeight: jest.fn(() => ({
            'node-0': n1Weight,
            'node-1': n2Weight,
        })),
        electPrimary: jest.fn((validators) => {
            // Elect node với CS cao nhất (fake: node-0 luôn win)
            return 'node-0';
        }),
        computeNodeCS: jest.fn(() => ({ nodeCS: 0.5 })),
    };
}

// ─── Factory ────────────────────────────────────────────────────────────────
function makePBFT(nodeIdx, opts = {}) {
    return new PBFTService({
        nodeId: `node-${nodeIdx}`,
        cryptoService: mockCrypto,
        totalNodes: 4,
        viewTimeout: 0,
        ...opts,
    });
}

function makeBlock(index = 1, weightSnapshot = null) {
    return {
        index,
        previousHash: '0'.repeat(64),
        merkleRoot: 'abc',
        timestamp: 1000000,
        transactions: [],
        nonce: 0,
        hash: '',
        view: null, sequence: null, proposer: null, commitProofs: [],
        weightSnapshot,
        weightSnapshotHeight: null,
    };
}

function makeCommit(senderId) {
    return {
        type: 'COMMIT', view: 0, sequence: 1,
        blockHash: 'bh', senderId, signature: 'sig',
    };
}

function makePrepare(senderId) {
    return {
        type: 'PREPARE', view: 0, sequence: 1,
        blockHash: 'bh', senderId, signature: 'sig',
    };
}

// ═══════════════════════════════════════════════════════════════════════════
describe('Weighted PBFT – Voting với weightSnapshot', () => {
    function setupWeightedScenario(n1W = 0.7, n2W = 0.3) {
        // block.weightSnapshot: node-1 chiếm 70%, node-2 chiếm 30%
        const snapshot = { 'node-1': n1W, 'node-2': n2W };
        const pbft = makePBFT(0); // node-0, no cooperationService
        pbft.view = 0; pbft.sequence = 1;
        const vsKey = '0:1';
        const block = makeBlock(1, snapshot);
        pbft.pendingBlock = block;
        pbft.isActive     = true;
        pbft.prepareVotes.set(vsKey, new Set());
        pbft.commitVotes.set(vsKey, new Set());
        return { pbft, block };
    }

    // ── T1 ──────────────────────────────────────────────────────────────────
    test('T1: COMMIT – node-1 (weight=0.7) alone → đủ quorum 2/3 → committed', () => {
        const { pbft } = setupWeightedScenario();
        const committed = [];
        pbft.setCallbacks({ onBlockCommitted: (b) => committed.push(b) });

        const r = pbft.onCommit(makeCommit('node-1'), null);
        expect(r.committed).toBe(true); // 0.7 >= 2/3 ≈ 0.667
        expect(committed).toHaveLength(1);
    });

    // ── T2 ──────────────────────────────────────────────────────────────────
    test('T2: COMMIT – node-2 (weight=0.3) alone → chưa đủ quorum → not committed', () => {
        const { pbft } = setupWeightedScenario();
        const committed = [];
        pbft.setCallbacks({ onBlockCommitted: (b) => committed.push(b) });

        const r = pbft.onCommit(makeCommit('node-2'), null);
        expect(r.committed).toBe(false); // 0.3 < 2/3
        expect(committed).toHaveLength(0);
    });

    // ── T3 ──────────────────────────────────────────────────────────────────
    test('T3: COMMIT – node-1 + node-2 (0.7+0.3=1.0) → đủ quorum → committed', () => {
        const { pbft } = setupWeightedScenario();
        const committed = [];
        pbft.setCallbacks({ onBlockCommitted: (b) => committed.push(b) });

        pbft.onCommit(makeCommit('node-2'), null);
        const r = pbft.onCommit(makeCommit('node-1'), null);
        expect(r.committed).toBe(true);
        expect(committed).toHaveLength(1);
    });

    // ── T4 ──────────────────────────────────────────────────────────────────
    test('T4: null snapshot → fallback equal weight 1/4 → 3 votes = 0.75 >= 2/3 → committed', () => {
        // Block không có weightSnapshot
        const pbft = makePBFT(0);
        pbft.view = 0; pbft.sequence = 1;
        const vsKey = '0:1';
        const block = makeBlock(1, null); // null snapshot → equal weight 1/4
        pbft.pendingBlock = block;
        pbft.isActive     = true;
        pbft.prepareVotes.set(vsKey, new Set());
        pbft.commitVotes.set(vsKey, new Set());
        const committed = [];
        pbft.setCallbacks({ onBlockCommitted: (b) => committed.push(b) });

        pbft.onCommit(makeCommit('node-1'), null);
        pbft.onCommit(makeCommit('node-2'), null);
        const r = pbft.onCommit(makeCommit('node-3'), null);
        // 3 × 1/4 = 0.75 >= 2/3 ✓
        expect(r.committed).toBe(true);
        expect(committed).toHaveLength(1);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('Weighted PBFT – CS-based Primary', () => {
    // ── T5 ──────────────────────────────────────────────────────────────────
    test('T5: cooperationService.electPrimary("node-0") → isPrimary true cho node-0', () => {
        const cs = makeMockCS();
        // Mock KNOWN_VALIDATORS để kích hoạt CS-based path
        const { POC_BFT } = require('../../src/config/global');
        const origValidators = POC_BFT.KNOWN_VALIDATORS;
        POC_BFT.KNOWN_VALIDATORS = { 'node-0': 'pub-0', 'node-1': 'pub-1' };

        const pbft0 = makePBFT(0, { cooperationService: cs });
        const pbft1 = makePBFT(1, { cooperationService: cs });

        expect(pbft0.isPrimary()).toBe(true);  // electPrimary returns 'node-0'
        expect(pbft1.isPrimary()).toBe(false);

        // Cleanup
        POC_BFT.KNOWN_VALIDATORS = origValidators;
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('Weighted PBFT – Backward Compatibility', () => {
    // ── T6 ──────────────────────────────────────────────────────────────────
    test('T6: Khởi tạo không có cooperationService → vẫn hoạt động (21 tests cũ compat)', () => {
        const pbft = new PBFTService({
            nodeId: 'node-0', cryptoService: mockCrypto, totalNodes: 4, viewTimeout: 0,
            // Không truyền cooperationService → default null
        });
        expect(pbft.cooperationService).toBeNull();
        expect(pbft.getConsensusMode()).toBe('equal_weight_pbft');
        expect(pbft.isPrimary()).toBe(true); // node-0, view=0, round-robin
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('Weighted PBFT – propose() + snapshot embed', () => {
    // ── T7 ──────────────────────────────────────────────────────────────────
    test('T7: propose() với cooperationService → block có weightSnapshot + snapshotHeight', async () => {
        const cs = makeMockCS();
        const fakeBc = { blocks: new Array(15).fill(null) }; // 15 blocks
        const pbft = makePBFT(0, { cooperationService: cs, blockchain: fakeBc });
        // Ensure isPrimary = true (round-robin với KNOWN_VALIDATORS={})
        pbft.cooperationService.electPrimary.mockReturnValueOnce('node-0');

        const block = makeBlock(1);
        await pbft.propose(block, 'priv-key');
        pbft._stopViewChangeTimer(); // cleanup timer trước khi test kết thúc

        expect(block.weightSnapshot).toBeDefined();
        expect(block.weightSnapshotHeight).toBeGreaterThanOrEqual(0);
        expect(typeof block.weightSnapshot).toBe('object');
    });

    // ── T8 ──────────────────────────────────────────────────────────────────
    test('T8: _getWeightFromBlock – snapshot null → equal weight 1/totalNodes', () => {
        const pbft = makePBFT(0);
        const weight = pbft._getWeightFromBlock(null, 'node-x');
        expect(weight).toBeCloseTo(1 / 4);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('Weighted PBFT – getConsensusMode()', () => {
    // ── T9 ──────────────────────────────────────────────────────────────────
    test('T9: getConsensusMode() → "weighted_poc_bft" khi có CS, "equal_weight_pbft" khi không có', () => {
        const pbftWithCS = makePBFT(0, { cooperationService: makeMockCS() });
        const pbftNoCS   = makePBFT(0);
        expect(pbftWithCS.getConsensusMode()).toBe('weighted_poc_bft');
        expect(pbftNoCS.getConsensusMode()).toBe('equal_weight_pbft');
    });
});
