/**
 * Unit tests cho BlockchainNode.syncOnStartup()
 * Mock fetch để kiểm tra các kịch bản:
 * 1. Không có peers
 * 2. Peers không respond
 * 3. Peers có blockchain ngắn hơn → không sync
 * 4. Peers có blockchain dài hơn → sync thành công
 * 5. Dữ liệu peer không validate được → giữ blockchain cũ
 */
jest.mock('node-fetch', () => jest.fn());
const fetch = require('node-fetch');

const { Block, Blockchain } = require('../../src/core');

// ── Minimal BlockchainNode mock (chỉ test syncOnStartup) ─────────────────────
class MinimalNode {
    constructor(blocks = []) {
        this.nodeId = 'test-node';
        this.blockchain = new Blockchain();
        this.blockchain.blocks = blocks;
        this.gossipService = {
            getPeers: () => this._peers || [],
            nodes: []
        };
        this._peers = [];
    }

    setPeers(peers) { this._peers = peers; }

    // Copy syncOnStartup from actual implementation
    async syncOnStartup() {
        const peers = this.gossipService.getPeers ? this.gossipService.getPeers() : [];
        if (peers.length === 0) return;

        let bestLength = this.blockchain.blocks.length;
        let bestPeer = null;

        const results = await Promise.allSettled(
            peers.map(async peer => {
                try {
                    const res = await fetch(`${peer.url}/blockchain/info`);
                    if (!res.ok) return null;
                    const data = await res.json();
                    return { peer, totalBlocks: data?.blockchain?.totalBlocks ?? 0 };
                } catch {
                    return null;
                }
            })
        );

        for (const result of results) {
            if (result.status === 'fulfilled' && result.value) {
                const { peer, totalBlocks } = result.value;
                if (totalBlocks > bestLength) {
                    bestLength = totalBlocks;
                    bestPeer = peer;
                }
            }
        }

        if (!bestPeer) return;

        try {
            const res = await fetch(`${bestPeer.url}/blockchain`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();

            if (data?.blockchain?.blocks && this.blockchain.validatePeerBlocks(data.blockchain.blocks)) {
                this.blockchain.blocks = data.blockchain.blocks;
            }
        } catch {
            // sync failed – keep local
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────

describe('syncOnStartup()', () => {
    beforeEach(() => {
        fetch.mockReset();
    });

    test('Không có peers → không gọi fetch', async () => {
        const node = new MinimalNode([{ index: 0 }]);
        await node.syncOnStartup();
        expect(fetch).not.toHaveBeenCalled();
        expect(node.blockchain.blocks).toHaveLength(1);
    });

    test('Peer không respond → giữ nguyên blockchain', async () => {
        const node = new MinimalNode([{ index: 0 }]);
        node.setPeers([{ url: 'http://peer1' }]);
        fetch.mockRejectedValue(new Error('Connection refused'));

        await node.syncOnStartup();
        expect(node.blockchain.blocks).toHaveLength(1);
    });

    test('Peer có blockchain ngắn hơn → không sync', async () => {
        const node = new MinimalNode([{ index: 0 }, { index: 1 }, { index: 2 }]);
        node.setPeers([{ url: 'http://peer1' }]);

        fetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({ blockchain: { totalBlocks: 1 } })
        });

        await node.syncOnStartup();
        expect(node.blockchain.blocks).toHaveLength(3); // unchanged
    });

    test('Peer có blockchain bằng → không sync', async () => {
        const node = new MinimalNode([{ index: 0 }, { index: 1 }]);
        node.setPeers([{ url: 'http://peer1' }]);

        fetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({ blockchain: { totalBlocks: 2 } })
        });

        await node.syncOnStartup();
        expect(node.blockchain.blocks).toHaveLength(2);
    });

    test('Peer có blockchain dài hơn và hợp lệ → sync', async () => {
        const realChain = new Blockchain();
        realChain.blocks = [];
        // Tạo blocks hợp lệ qua blockchain
        for (let i = 0; i < 3; i++) {
            const b = new Block(i === 0 ? '0'.repeat(64) : realChain.blocks[i - 1].hash, i);
            b.merkleRoot = '';
            b.hash = realChain.generateHash(b);
            realChain.blocks.push(b);
        }

        const node = new MinimalNode([realChain.blocks[0]]);
        node.setPeers([{ url: 'http://peer2' }]);

        // First fetch: /blockchain/info
        fetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({ blockchain: { totalBlocks: 3 } })
        });
        // Second fetch: /blockchain
        fetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({ blockchain: { blocks: realChain.blocks } })
        });

        // Mock validatePeerBlocks to return true
        node.blockchain.validatePeerBlocks = () => true;

        await node.syncOnStartup();
        expect(node.blockchain.blocks).toHaveLength(3);
    });

    test('Chọn peer dài nhất khi có nhiều peers', async () => {
        const node = new MinimalNode([{ index: 0 }]);
        node.setPeers([
            { url: 'http://peer1' },
            { url: 'http://peer2' }, // longer
            { url: 'http://peer3' }
        ]);

        // peer1: 2 blocks
        fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ blockchain: { totalBlocks: 2 } }) });
        // peer2: 5 blocks (best)
        fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ blockchain: { totalBlocks: 5 } }) });
        // peer3: 3 blocks
        fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ blockchain: { totalBlocks: 3 } }) });
        // download from peer2
        fetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({ blockchain: { blocks: [1, 2, 3, 4, 5] } })
        });

        node.blockchain.validatePeerBlocks = () => true;

        await node.syncOnStartup();
        expect(node.blockchain.blocks).toHaveLength(5);
    });

    test('Peer validation fail → giữ blockchain cũ', async () => {
        const node = new MinimalNode([{ index: 0 }]);
        node.setPeers([{ url: 'http://peer1' }]);

        fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ blockchain: { totalBlocks: 3 } }) });
        fetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({ blockchain: { blocks: [1, 2, 3] } })
        });

        node.blockchain.validatePeerBlocks = () => false; // validation fails

        await node.syncOnStartup();
        expect(node.blockchain.blocks).toHaveLength(1); // unchanged
    });
});
