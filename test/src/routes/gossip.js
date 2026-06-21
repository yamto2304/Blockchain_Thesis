const express = require('express');
const router = express.Router();
const GossipService = require('../network/broadcast/protocols/gossip/gossipService');
const { logInfo, logError } = require('../utils/logger');

// Khởi tạo GossipService (sẽ được inject từ app chính)
let gossipService = null;

/**
 * Inject GossipService instance
 * @param {GossipService} service
 */
function setGossipService(service) {
  gossipService = service;
}

/**
 * Nhận message từ peer khác
 * POST /gossip/receive
 */
router.post('/receive', async (req, res) => {
  try {
    if (!gossipService) {
      return res.status(500).json({ error: 'GossipService chưa được khởi tạo' });
    }

    const message = req.body;
    const nodeId = req.headers['x-node-id'];
    const messageType = req.headers['x-message-type'];

    logInfo(`Nhận message từ ${nodeId}:`, messageType);

    // Xử lý message
    await gossipService.receive(message);

    res.status(200).json({ 
      success: true, 
      message: 'Message đã được xử lý',
      receivedAt: new Date().toISOString()
    });

  } catch (error) {
    logError('Lỗi xử lý gossip message:', error);
    res.status(500).json({ 
      error: 'Lỗi xử lý message',
      details: error.message 
    });
  }
});

/**
 * Lấy danh sách peers
 * GET /gossip/peers
 */
router.get('/peers', (req, res) => {
  try {
    if (!gossipService) {
      return res.status(500).json({ error: 'GossipService chưa được khởi tạo' });
    }

    const peers = gossipService.getPeers();
    const peerHealth = gossipService.getPeerHealth();

    const peerInfo = peers.map(peer => ({
      url: peer.url,
      id: peer.id,
      health: peerHealth.get(peer.url) || { healthy: false, lastSeen: null }
    }));

    res.json({
      peers: peerInfo,
      total: peers.length,
      nodeId: gossipService.getNodeId()
    });

  } catch (error) {
    logError('Lỗi lấy danh sách peers:', error);
    res.status(500).json({ error: 'Lỗi lấy danh sách peers' });
  }
});

/**
 * Thêm peer mới
 * POST /gossip/peers
 */
router.post('/peers', (req, res) => {
  try {
    if (!gossipService) {
      return res.status(500).json({ error: 'GossipService chưa được khởi tạo' });
    }

    const { url, id } = req.body;
    
    if (!url) {
      return res.status(400).json({ error: 'URL peer là bắt buộc' });
    }

    const peer = { url, id: id || `peer-${Date.now()}` };
    gossipService.addPeer(peer);

    res.json({
      success: true,
      message: 'Peer đã được thêm',
      peer
    });

  } catch (error) {
    logError('Lỗi thêm peer:', error);
    res.status(500).json({ error: 'Lỗi thêm peer' });
  }
});

/**
 * Xoá peer
 * DELETE /gossip/peers/:url
 */
router.delete('/peers/:url', (req, res) => {
  try {
    if (!gossipService) {
      return res.status(500).json({ error: 'GossipService chưa được khởi tạo' });
    }

    const peerUrl = decodeURIComponent(req.params.url);
    const peers = gossipService.getPeers();
    const peer = peers.find(p => p.url === peerUrl);

    if (!peer) {
      return res.status(404).json({ error: 'Peer không tồn tại' });
    }

    gossipService.removePeer(peer);

    res.json({
      success: true,
      message: 'Peer đã được xoá',
      peer
    });

  } catch (error) {
    logError('Lỗi xoá peer:', error);
    res.status(500).json({ error: 'Lỗi xoá peer' });
  }
});

/**
 * Gửi message tới tất cả peers
 * POST /gossip/broadcast
 */
router.post('/broadcast', async (req, res) => {
  try {
    if (!gossipService) {
      return res.status(500).json({ error: 'GossipService chưa được khởi tạo' });
    }

    const { type, data } = req.body;
    
    if (!type || !data) {
      return res.status(400).json({ error: 'Type và data là bắt buộc' });
    }

    const message = gossipService.createMessage(type, data);
    await gossipService.broadcast(message);

    res.json({
      success: true,
      message: 'Message đã được broadcast',
      messageId: gossipService.generateMessageId(message)
    });

  } catch (error) {
    logError('Lỗi broadcast message:', error);
    res.status(500).json({ error: 'Lỗi broadcast message' });
  }
});

/**
 * Gửi block mới
 * POST /gossip/blocks
 */
router.post('/blocks', async (req, res) => {
  try {
    if (!gossipService) {
      return res.status(500).json({ error: 'GossipService chưa được khởi tạo' });
    }

    const block = req.body;
    await gossipService.broadcastNewBlock(block);

    res.json({
      success: true,
      message: 'Block mới đã được broadcast',
      blockHash: block.hash
    });

  } catch (error) {
    logError('Lỗi broadcast block:', error);
    res.status(500).json({ error: 'Lỗi broadcast block' });
  }
});

/**
 * Gửi transaction mới
 * POST /gossip/transactions
 */
router.post('/transactions', async (req, res) => {
  try {
    if (!gossipService) {
      return res.status(500).json({ error: 'GossipService chưa được khởi tạo' });
    }

    const transaction = req.body;
    await gossipService.broadcastNewTransaction(transaction);

    res.json({
      success: true,
      message: 'Transaction mới đã được broadcast',
      transactionId: transaction.id || transaction.hash
    });

  } catch (error) {
    logError('Lỗi broadcast transaction:', error);
    res.status(500).json({ error: 'Lỗi broadcast transaction' });
  }
});

/**
 * Lấy thông tin trạng thái gossip service
 * GET /gossip/status
 */
router.get('/status', (req, res) => {
  try {
    if (!gossipService) {
      return res.status(500).json({ error: 'GossipService chưa được khởi tạo' });
    }

    const status = {
      isRunning: gossipService.isRunning,
      nodeId: gossipService.getNodeId(),
      peersCount: gossipService.getPeers().length,
      messageHistorySize: gossipService.messageHistory.size,
      options: gossipService.options
    };

    res.json(status);

  } catch (error) {
    logError('Lỗi lấy trạng thái:', error);
    res.status(500).json({ error: 'Lỗi lấy trạng thái' });
  }
});

/**
 * Khởi động gossip service
 * POST /gossip/start
 */
router.post('/start', async (req, res) => {
  try {
    if (!gossipService) {
      return res.status(500).json({ error: 'GossipService chưa được khởi tạo' });
    }

    await gossipService.start();

    res.json({
      success: true,
      message: 'GossipService đã được khởi động'
    });

  } catch (error) {
    logError('Lỗi khởi động gossip service:', error);
    res.status(500).json({ error: 'Lỗi khởi động gossip service' });
  }
});

/**
 * Dừng gossip service
 * POST /gossip/stop
 */
router.post('/stop', async (req, res) => {
  try {
    if (!gossipService) {
      return res.status(500).json({ error: 'GossipService chưa được khởi tạo' });
    }

    await gossipService.stop();

    res.json({
      success: true,
      message: 'GossipService đã được dừng'
    });

  } catch (error) {
    logError('Lỗi dừng gossip service:', error);
    res.status(500).json({ error: 'Lỗi dừng gossip service' });
  }
});

module.exports = (gossipService) => {
  setGossipService(gossipService);
  return router;
}; 
