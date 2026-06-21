const express = require('express');
const { logError, logInfo } = require('../utils/logger');

/**
 * Nodes routes: GET /nodes, POST /nodes/register
 * Sử dụng gossipService để quản lý danh sách peers
 * @param {import('../network/broadcast/protocols/gossip/gossipService')} gossipService
 */
module.exports = (gossipService) => {
  const router = express.Router();

  /**
   * GET /nodes
   * Lấy danh sách peers đã đăng ký trong gossip network
   */
  router.get('/', (req, res) => {
    try {
      const peers = gossipService.getPeers ? gossipService.getPeers() : (gossipService.nodes || []);
      res.json({
        success: true,
        nodes: peers,
        count: peers.length
      });
    } catch (error) {
      logError('❌ Error getting nodes:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  /**
   * POST /nodes/register
   * Đăng ký một hoặc nhiều node mới vào mạng
   * Body: { "urls": [{"url": "http://..."}] }
   */
  router.post('/register', (req, res) => {
    try {
      const { urls } = req.body;

      if (!Array.isArray(urls) || urls.length === 0) {
        return res.status(400).json({ success: false, error: 'urls array is required' });
      }

      const added = [];
      const skipped = [];

      for (const item of urls) {
        const url = typeof item === 'string' ? item : item.url;
        if (!url) {
          skipped.push({ item, reason: 'missing url' });
          continue;
        }

        const peer = { url, id: `peer-${Date.now()}-${Math.random().toString(36).substr(2, 5)}` };
        const existingPeers = gossipService.getPeers ? gossipService.getPeers() : (gossipService.nodes || []);
        const alreadyExists = existingPeers.some(p => p.url === url);

        if (alreadyExists) {
          logInfo(`⚠️  Peer already registered: ${url}`);
          skipped.push({ url, reason: 'already registered' });
        } else {
          gossipService.addPeer(peer);
          added.push(peer);
          logInfo(`✅ Peer registered: ${url}`);
        }
      }

      const currentPeers = gossipService.getPeers ? gossipService.getPeers() : (gossipService.nodes || []);
      res.json({
        success: true,
        added,
        skipped,
        totalNodes: currentPeers.length,
        nodes: currentPeers
      });
    } catch (error) {
      logError('❌ Error registering nodes:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  return router;
};
