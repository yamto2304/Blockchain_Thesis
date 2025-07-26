const GossipService = require('../../src/network/broadcast/protocols/gossip/gossipService');
const { MESSAGE_TYPES } = require('../../src/network/broadcast/protocols/gossip/gossipService');

describe('GossipService', () => {
  let gossipService;
  let mockPeers;

  beforeEach(() => {
    mockPeers = [
      { url: 'http://localhost:3001', id: 'peer-1' },
      { url: 'http://localhost:3002', id: 'peer-2' }
    ];

    gossipService = new GossipService(mockPeers, {
      retryAttempts: 2,
      retryDelay: 100,
      heartbeatInterval: 1000,
      messageTTL: 5000,
      maxPeers: 10
    });
  });

  afterEach(async () => {
    if (gossipService.isRunning) {
      await gossipService.stop();
    }
  });

  describe('Constructor và Configuration', () => {
    test('should initialize with default options', () => {
      const service = new GossipService();
      expect(service.nodes).toEqual([]);
      expect(service.options.retryAttempts).toBe(3);
      expect(service.options.maxPeers).toBe(50);
    });

    test('should initialize with custom options', () => {
      const customOptions = {
        retryAttempts: 5,
        maxPeers: 20
      };
      const service = new GossipService([], customOptions);
      expect(service.options.retryAttempts).toBe(5);
      expect(service.options.maxPeers).toBe(20);
    });

    test('should have MESSAGE_TYPES constant', () => {
      expect(MESSAGE_TYPES.NEW_BLOCK).toBe('NEW_BLOCK');
      expect(MESSAGE_TYPES.NEW_TRANSACTION).toBe('NEW_TRANSACTION');
      expect(MESSAGE_TYPES.HEARTBEAT).toBe('HEARTBEAT');
    });
  });

  describe('Peer Management', () => {
    test('should add new peer', () => {
      const newPeer = { url: 'http://localhost:3003', id: 'peer-3' };
      gossipService.addPeer(newPeer);
      
      expect(gossipService.getPeers()).toHaveLength(3);
      expect(gossipService.getPeers()).toContainEqual(newPeer);
    });

    test('should not add duplicate peer', () => {
      const existingPeer = { url: 'http://localhost:3001', id: 'peer-1' };
      gossipService.addPeer(existingPeer);
      
      expect(gossipService.getPeers()).toHaveLength(2);
    });

    test('should respect maxPeers limit', () => {
      const service = new GossipService([], { maxPeers: 2 });
      
      service.addPeer({ url: 'http://localhost:3001', id: 'peer-1' });
      service.addPeer({ url: 'http://localhost:3002', id: 'peer-2' });
      service.addPeer({ url: 'http://localhost:3003', id: 'peer-3' });
      
      expect(service.getPeers()).toHaveLength(2);
    });

    test('should remove peer', () => {
      const peerToRemove = { url: 'http://localhost:3001', id: 'peer-1' };
      gossipService.removePeer(peerToRemove);
      
      expect(gossipService.getPeers()).toHaveLength(1);
      expect(gossipService.getPeers()).not.toContainEqual(peerToRemove);
    });
  });

  describe('Message Creation và Validation', () => {
    test('should create valid message', () => {
      const data = { test: 'data' };
      const message = gossipService.createMessage(MESSAGE_TYPES.NEW_BLOCK, data);
      
      expect(message.type).toBe(MESSAGE_TYPES.NEW_BLOCK);
      expect(message.data).toEqual(data);
      expect(message.timestamp).toBeDefined();
      expect(message.senderId).toBeDefined();
    });

    test('should validate correct message', () => {
      const message = {
        type: MESSAGE_TYPES.NEW_BLOCK,
        data: { hash: 'abc123' },
        timestamp: Date.now(),
        senderId: 'test-node'
      };
      
      expect(gossipService.validateMessage(message)).toBe(true);
    });

    test('should reject invalid message', () => {
      const invalidMessages = [
        null,
        {},
        { type: 'INVALID' },
        { type: MESSAGE_TYPES.NEW_BLOCK },
        { type: MESSAGE_TYPES.NEW_BLOCK, data: {} }
      ];
      
      invalidMessages.forEach(message => {
        expect(gossipService.validateMessage(message)).toBe(false);
      });
    });

    test('should generate unique message ID', () => {
      const message1 = gossipService.createMessage(MESSAGE_TYPES.NEW_BLOCK, { data: 1 });
      const message2 = gossipService.createMessage(MESSAGE_TYPES.NEW_BLOCK, { data: 2 });
      
      const id1 = gossipService.generateMessageId(message1);
      const id2 = gossipService.generateMessageId(message2);
      
      expect(id1).not.toBe(id2);
      expect(id1).toContain(MESSAGE_TYPES.NEW_BLOCK);
      expect(id1).toContain(message1.senderId);
    });
  });

  describe('Service Lifecycle', () => {
    test('should start service', async () => {
      await gossipService.start();
      
      expect(gossipService.isRunning).toBe(true);
      expect(gossipService.isConnected()).toBe(true);
    });

    test('should stop service', async () => {
      await gossipService.start();
      await gossipService.stop();
      
      expect(gossipService.isRunning).toBe(false);
      expect(gossipService.isConnected()).toBe(false);
    });

    test('should not start if already running', async () => {
      await gossipService.start();
      const initialState = gossipService.isRunning;
      
      await gossipService.start();
      
      expect(gossipService.isRunning).toBe(initialState);
    });

    test('should not stop if already stopped', async () => {
      const initialState = gossipService.isRunning;
      
      await gossipService.stop();
      
      expect(gossipService.isRunning).toBe(initialState);
    });
  });

  describe('Event Handling', () => {
    test('should emit events', (done) => {
      gossipService.on('started', () => {
        expect(gossipService.isRunning).toBe(true);
        done();
      });
      
      gossipService.start();
    });

    test('should handle multiple event listeners', (done) => {
      let eventCount = 0;
      
      // Đăng ký 2 event listeners
      gossipService.on('started', () => {
        eventCount++;
      });
      
      gossipService.on('started', () => {
        eventCount++;
        if (eventCount === 2) {
          expect(eventCount).toBe(2);
          done();
        }
      });
      
      gossipService.start();
    });
  });

  describe('Message History', () => {
    test('should store message in history', () => {
      const message = gossipService.createMessage(MESSAGE_TYPES.NEW_BLOCK, { data: 'test' });
      const messageId = gossipService.generateMessageId(message);
      
      gossipService.messageHistory.set(messageId, {
        message,
        timestamp: Date.now()
      });
      
      expect(gossipService.messageHistory.has(messageId)).toBe(true);
    });

    test('should cleanup old messages', () => {
      const oldMessage = gossipService.createMessage(MESSAGE_TYPES.NEW_BLOCK, { data: 'old' });
      const oldMessageId = gossipService.generateMessageId(oldMessage);
      
      // Simulate old message
      gossipService.messageHistory.set(oldMessageId, {
        message: oldMessage,
        timestamp: Date.now() - 10000 // 10 seconds ago
      });
      
      const newMessage = gossipService.createMessage(MESSAGE_TYPES.NEW_TRANSACTION, { data: 'new' });
      const newMessageId = gossipService.generateMessageId(newMessage);
      
      gossipService.messageHistory.set(newMessageId, {
        message: newMessage,
        timestamp: Date.now()
      });
      
      gossipService.cleanupMessageHistory();
      
      expect(gossipService.messageHistory.has(oldMessageId)).toBe(false);
      expect(gossipService.messageHistory.has(newMessageId)).toBe(true);
    });
  });

  describe('Peer Health Monitoring', () => {
    test('should update peer health', () => {
      const peer = { url: 'http://localhost:3001', id: 'peer-1' };
      
      gossipService.updatePeerHealth(peer, true);
      const health = gossipService.getPeerHealth().get(peer.url);
      
      expect(health.healthy).toBe(true);
      expect(health.lastSeen).toBeDefined();
    });

    test('should track unhealthy peer', () => {
      const peer = { url: 'http://localhost:3001', id: 'peer-1' };
      
      gossipService.updatePeerHealth(peer, false);
      const health = gossipService.getPeerHealth().get(peer.url);
      
      expect(health.healthy).toBe(false);
    });
  });

  describe('Node ID Generation', () => {
    test('should generate node ID', () => {
      const nodeId = gossipService.getNodeId();
      
      expect(nodeId).toBeDefined();
      expect(typeof nodeId).toBe('string');
      expect(nodeId.length).toBeGreaterThan(0);
    });

    test('should use environment NODE_ID if available', () => {
      const originalEnv = process.env.NODE_ID;
      process.env.NODE_ID = 'test-node-123';
      
      const nodeId = gossipService.getNodeId();
      expect(nodeId).toBe('test-node-123');
      
      process.env.NODE_ID = originalEnv;
    });
  });

  describe('Utility Methods', () => {
    test('should delay execution', async () => {
      const start = Date.now();
      await gossipService.delay(100);
      const end = Date.now();
      
      expect(end - start).toBeGreaterThanOrEqual(100);
    });

    test('should enrich message with metadata', () => {
      const originalMessage = {
        type: MESSAGE_TYPES.NEW_BLOCK,
        data: { hash: 'abc123' }
      };
      
      const enrichedMessage = gossipService.enrichMessage(originalMessage);
      
      expect(enrichedMessage.nodeId).toBeDefined();
      expect(enrichedMessage.timestamp).toBeDefined();
      expect(enrichedMessage.type).toBe(originalMessage.type);
      expect(enrichedMessage.data).toEqual(originalMessage.data);
    });
  });

  describe('Broadcast Methods', () => {
    test('should create broadcast methods', () => {
      expect(typeof gossipService.broadcastNewBlock).toBe('function');
      expect(typeof gossipService.broadcastNewTransaction).toBe('function');
      expect(typeof gossipService.sendHeartbeat).toBe('function');
    });

    test('should create correct message types for broadcasts', () => {
      const block = { hash: 'block123', index: 1 };
      const transaction = { id: 'tx123', amount: 100 };
      
      const blockMessage = gossipService.createMessage(MESSAGE_TYPES.NEW_BLOCK, block);
      const txMessage = gossipService.createMessage(MESSAGE_TYPES.NEW_TRANSACTION, transaction);
      
      expect(blockMessage.type).toBe(MESSAGE_TYPES.NEW_BLOCK);
      expect(txMessage.type).toBe(MESSAGE_TYPES.NEW_TRANSACTION);
      expect(blockMessage.data).toEqual(block);
      expect(txMessage.data).toEqual(transaction);
    });
  });
}); 