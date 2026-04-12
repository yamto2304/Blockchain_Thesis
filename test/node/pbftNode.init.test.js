'use strict';

/**
 * Integration tests cho PBFTNode constructor và Execution Layer wiring.
 *
 * Mục tiêu: Verify IS-6 fix — BatteryStateStore được khởi tạo và gắn đúng
 * mà không dùng mock. Tests này dùng real PBFTNode instance (không mock class).
 *
 * Các điều kiện cần thỏa mãn sau IS-6 fix:
 *   1. this.blockchain.batteryStateStore là BatteryStateStore instance thực (không undefined)
 *   2. this.executionEngine là ExecutionEngine instance thực
 *   3. executionEngine.stateStore === blockchain.batteryStateStore (cùng object)
 *   4. executionEngine.contractEngine là SmartContractEngine thực
 *   5. pbftService.exec === executionEngine (duck-type wiring đúng)
 *   6. blockchain.onBlocksRestored callback được set và gọi rebuildState()
 *   7. ExecutionEngine.finalizeBlock() cập nhật đúng batteryStateStore
 *   8. rebuildState() sau restart rebuild state đúng từ blocks
 */

// ─── Suppress logger output trong tests ──────────────────────────────────────
jest.mock('../../src/utils/logger', () => ({
    logInfo:  jest.fn(),
    logError: jest.fn(),
}));

// ─── Suppress storage I/O ─────────────────────────────────────────────────────
jest.mock('../../src/core/blockchainStorage', () => {
    return jest.fn().mockImplementation(() => ({
        saveBlocks: jest.fn().mockResolvedValue(undefined),
        loadBlocks: jest.fn().mockResolvedValue([]),
        saveState:  jest.fn().mockResolvedValue(undefined),
        loadState:  jest.fn().mockResolvedValue(null),
        saveMempoolTransactions: jest.fn().mockResolvedValue(undefined),
        loadMempoolTransactions: jest.fn().mockResolvedValue([]),
    }));
});

// ─── Suppress GossipService network activity ─────────────────────────────────
jest.mock('../../src/network/broadcast/protocols/gossip/gossipService', () => {
    return jest.fn().mockImplementation(() => ({
        on:                jest.fn(),
        emit:              jest.fn(),
        getPeers:          jest.fn().mockReturnValue([]),
        start:             jest.fn(),
        stop:              jest.fn(),
        setWalletService:  jest.fn(),
        broadcastMessage:  jest.fn(),
    }));
});

const PBFTNode       = require('../../src/node/pbftNode');
const BatteryStateStore = require('../../src/execution/batteryStateStore');
const { ExecutionEngine } = require('../../src/execution/executionEngine');
const { SmartContractEngine } = require('../../src/execution/smartContractEngine');
const PBFTService    = require('../../src/consensus/pbftService');
const { Block }      = require('../../src/core/block');

// ─── Helper ───────────────────────────────────────────────────────────────────

function createNode(nodeId = 'node-0') {
    return new PBFTNode(nodeId, 3000, [], { totalNodes: 4 });
}

// ─────────────────────────────────────────────────────────────────────────────

describe('PBFTNode — Execution Layer wiring (IS-6)', () => {

    let node;

    beforeEach(() => {
        node = createNode('node-0');
    });

    afterEach(() => {
        // Dừng viewChange timer nếu có để tránh Jest open handle warning
        if (node?.pbftService?._viewChangeTimer) {
            clearTimeout(node.pbftService._viewChangeTimer);
        }
    });

    // ── 1. batteryStateStore ─────────────────────────────────────────────────

    test('blockchain.batteryStateStore là BatteryStateStore instance (không undefined)', () => {
        expect(node.blockchain.batteryStateStore).toBeDefined();
        expect(node.blockchain.batteryStateStore).toBeInstanceOf(BatteryStateStore);
    });

    // ── 2. executionEngine ───────────────────────────────────────────────────

    test('executionEngine là ExecutionEngine instance thực', () => {
        expect(node.executionEngine).toBeDefined();
        expect(node.executionEngine).toBeInstanceOf(ExecutionEngine);
    });

    // ── 3. Shared stateStore reference ───────────────────────────────────────

    test('executionEngine.stateStore và blockchain.batteryStateStore là cùng object', () => {
        expect(node.executionEngine.stateStore).toBe(node.blockchain.batteryStateStore);
    });

    // ── 4. contractEngine ────────────────────────────────────────────────────

    test('executionEngine.contractEngine là SmartContractEngine thực', () => {
        expect(node.executionEngine.contractEngine).toBeInstanceOf(SmartContractEngine);
    });

    test('contractEngine.stateStore trỏ đến cùng stateStore với executionEngine', () => {
        expect(node.executionEngine.contractEngine.stateStore).toBe(node.blockchain.batteryStateStore);
    });

    // ── 5. PBFTService duck-type wiring ───────────────────────────────────────

    test('pbftService.exec trỏ đến executionEngine (IS-1 duck-type wiring)', () => {
        expect(node.pbftService.exec).toBe(node.executionEngine);
    });

    test('pbftService.exec có đủ processProposal() và finalizeBlock() interface', () => {
        expect(typeof node.pbftService.exec.processProposal).toBe('function');
        expect(typeof node.pbftService.exec.finalizeBlock).toBe('function');
    });

    // ── 6. onBlocksRestored callback ──────────────────────────────────────────

    test('blockchain.onBlocksRestored được set (không null sau constructor)', () => {
        expect(node.blockchain.onBlocksRestored).toBeDefined();
        expect(typeof node.blockchain.onBlocksRestored).toBe('function');
    });

    test('blockchain.onBlocksRestored gọi executionEngine.rebuildState()', () => {
        const rebuildSpy = jest.spyOn(node.executionEngine, 'rebuildState');
        const fakeBlocks = [{ index: 0, transactions: [] }];

        node.blockchain.onBlocksRestored(fakeBlocks);

        expect(rebuildSpy).toHaveBeenCalledWith(fakeBlocks);
    });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('PBFTNode — ExecutionEngine state integration (IS-6)', () => {

    let node;

    beforeEach(() => {
        node = createNode('node-1');
    });

    afterEach(() => {
        if (node?.pbftService?._viewChangeTimer) {
            clearTimeout(node.pbftService._viewChangeTimer);
        }
    });

    // ── 7. finalizeBlock() cập nhật đúng batteryStateStore ───────────────────

    test('finalizeBlock() apply stateChange vào batteryStateStore', async () => {
        const stateChange = {
            batteryId:    'bat-001',
            ownerNodeId:  'node-1',
            cycleCount:   10,
            healthScore:  95,
            depositStatus: 'active',
        };

        const contractResults = [{ stateChange }];
        const block = { index: 1, transactions: [] };

        await node.executionEngine.finalizeBlock(block, contractResults);

        const stored = node.blockchain.batteryStateStore.getBattery('bat-001');
        expect(stored).not.toBeNull();
        expect(stored.batteryId).toBe('bat-001');
        expect(stored.cycleCount).toBe(10);
    });

    test('finalizeBlock() set block.appHash sau khi execute', async () => {
        const block = { index: 1, transactions: [] };
        await node.executionEngine.finalizeBlock(block, []);
        expect(block.appHash).toBeDefined();
        expect(typeof block.appHash).toBe('string');
        expect(block.appHash).toHaveLength(64); // sha256 hex
    });

    test('appHash thay đổi khi state thay đổi (deterministic)', async () => {
        const block1 = { index: 1, transactions: [] };
        await node.executionEngine.finalizeBlock(block1, []);
        const hashBefore = block1.appHash;

        // Add một battery
        const stateChange = { batteryId: 'bat-999', ownerNodeId: 'node-x', cycleCount: 0, healthScore: 100, depositStatus: 'active' };
        const block2 = { index: 2, transactions: [] };
        await node.executionEngine.finalizeBlock(block2, [{ stateChange }]);

        expect(block2.appHash).not.toBe(hashBefore);
    });

    // ── 8. rebuildState() từ blocks ───────────────────────────────────────────

    test('rebuildState() rebuild batteryStateStore từ blocks có BATTERY_MINT TX', () => {
        const mintBlock = {
            index: 1,
            transactions: [{
                txType: 'BATTERY_MINT',
                batteryData: {
                    batteryId:    'bat-rebuild-01',
                    ownerNodeId:  'node-1',
                    nominalCapacity: 100,
                    maxCycle:        500,
                    manufacturer:    'TestCo',
                    initialCycleCount: 0,
                    initialHealthScore: 100,
                },
                timestamp: Date.now(),
            }],
        };

        node.executionEngine.rebuildState([mintBlock]);

        const battery = node.blockchain.batteryStateStore.getBattery('bat-rebuild-01');
        expect(battery).not.toBeNull();
        expect(battery.ownerNodeId).toBe('node-1');
    });

    test('rebuildState() với blocks rỗng không throw và store vẫn rỗng', () => {
        expect(() => node.executionEngine.rebuildState([])).not.toThrow();
        expect(node.blockchain.batteryStateStore.size).toBe(0);
    });

    test('onBlocksRestored callback rebuild state đúng — giống rebuildState() trực tiếp', () => {
        const mintBlock = {
            index: 1,
            transactions: [{
                txType: 'BATTERY_MINT',
                batteryData: {
                    batteryId:   'bat-restore-01',
                    ownerNodeId: 'node-2',
                    initialCycleCount: 5,
                    initialHealthScore: 90,
                },
                timestamp: Date.now(),
            }],
        };

        // Mô phỏng restoreFromStorage gọi onBlocksRestored
        node.blockchain.onBlocksRestored([mintBlock]);

        const battery = node.blockchain.batteryStateStore.getBattery('bat-restore-01');
        expect(battery).not.toBeNull();
        expect(battery.cycleCount).toBe(5);
    });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('PBFTNode — processProposal() integration (IS-6)', () => {

    let node;

    beforeEach(() => {
        node = createNode('node-2');
    });

    afterEach(() => {
        if (node?.pbftService?._viewChangeTimer) {
            clearTimeout(node.pbftService._viewChangeTimer);
        }
    });

    test('processProposal() với block không có battery TX trả về valid=true', async () => {
        const block = { index: 1, transactions: [] };
        const result = await node.executionEngine.processProposal(block);
        expect(result.valid).toBe(true);
        expect(Array.isArray(result.contractResults)).toBe(true);
    });

    test('processProposal() với BATTERY_MINT TX hợp lệ trả về valid=true và contractResults', async () => {
        const block = {
            index: 1,
            transactions: [{
                txType: 'BATTERY_MINT',
                batteryData: {
                    batteryId:          'bat-proposal-01',
                    ownerNodeId:        'node-2',
                    nominalCapacity:    100,
                    maxCycle:           500,
                    manufacturer:       'TestCo',
                    initialCycleCount:  0,
                    initialHealthScore: 100,
                },
                timestamp: Date.now(),
                from: 'node-2',
                to:   'node-2',
                hash: 'dummy-hash',
            }],
        };

        const result = await node.executionEngine.processProposal(block);
        expect(result.valid).toBe(true);
        expect(result.contractResults.length).toBeGreaterThan(0);
    });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('PBFTNode — multiple nodes share independent state (IS-6)', () => {

    test('Hai PBFTNode riêng biệt có batteryStateStore riêng (không share reference)', () => {
        const nodeA = createNode('node-a');
        const nodeB = createNode('node-b');

        try {
            expect(nodeA.blockchain.batteryStateStore).not.toBe(nodeB.blockchain.batteryStateStore);
            expect(nodeA.executionEngine).not.toBe(nodeB.executionEngine);
        } finally {
            if (nodeA?.pbftService?._viewChangeTimer) clearTimeout(nodeA.pbftService._viewChangeTimer);
            if (nodeB?.pbftService?._viewChangeTimer) clearTimeout(nodeB.pbftService._viewChangeTimer);
        }
    });

    test('State change trên node A không ảnh hưởng node B', async () => {
        const nodeA = createNode('node-a2');
        const nodeB = createNode('node-b2');

        try {
            const stateChange = { batteryId: 'bat-isolated', ownerNodeId: 'node-a2', cycleCount: 1, healthScore: 99, depositStatus: 'active' };
            await nodeA.executionEngine.finalizeBlock({ index: 1, transactions: [] }, [{ stateChange }]);

            expect(nodeA.blockchain.batteryStateStore.getBattery('bat-isolated')).not.toBeNull();
            expect(nodeB.blockchain.batteryStateStore.getBattery('bat-isolated')).toBeNull();
        } finally {
            if (nodeA?.pbftService?._viewChangeTimer) clearTimeout(nodeA.pbftService._viewChangeTimer);
            if (nodeB?.pbftService?._viewChangeTimer) clearTimeout(nodeB.pbftService._viewChangeTimer);
        }
    });
});
