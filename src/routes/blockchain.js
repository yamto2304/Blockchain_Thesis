const express = require('express');
const router = express.Router();

module.exports = (blockchain) => {
  router.get('/blockchain', (req, res) => {
    res.json(blockchain);
  });
  return router;
};
