const express = require('express');
const router = express.Router();

module.exports = (blockchain, transactions) => {
  router.get('/mine', (req, res) => {
    let block = blockchain.getNextBlock(transactions);
    blockchain.addBlock(block);
    transactions.length = 0;
    res.json(block);
  });
  return router;
};
