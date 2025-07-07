const express = require('express');
const router = express.Router();

module.exports = (nodes, BlockchainNode) => {
  router.post('/nodes/register', (req, res) => {
    let nodesList = req.body.urls;
    nodesList.forEach(function(nodeDictionary) {
      let node = new BlockchainNode(nodeDictionary["url"]);
      nodes.push(node);
    });
    res.json(nodes);
  });

  router.get('/nodes', (req, res) => {
    res.json(nodes);
  });

  return router;
};
