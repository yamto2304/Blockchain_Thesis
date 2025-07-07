const express = require('express');
const router = express.Router();

module.exports = (blockchain, nodes, fetch) => {
  router.get('/resolve', function(req, res) {
    let resolved = false;
    let pending = nodes.length;
    if (pending === 0) return res.send(blockchain);
    nodes.forEach(function(node) {
      fetch(node.url + '/blockchain')
        .then(function(response) { return response.json(); })
        .then(function(otherNodeBlockchain) {
          if (blockchain.blocks.length < otherNodeBlockchain.blocks.length) {
            blockchain.blocks = otherNodeBlockchain.blocks;
          }
          if (--pending === 0 && !resolved) {
            resolved = true;
            res.send(blockchain);
          }
        })
        .catch(function(e) {
          console.error(`Lỗi khi fetch từ node ${node.url}:`, e);
          if (--pending === 0 && !resolved) {
            resolved = true;
            res.send(blockchain);
          }
        });
    });
  });
  return router;
};
