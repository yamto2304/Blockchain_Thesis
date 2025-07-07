const express = require('express');
const router = express.Router();

module.exports = (transactions, Transaction) => {
  router.post('/transactions', (req, res) => {
    let to = req.body.to;
    let from = req.body.from;
    let amount = req.body.amount;
    let transaction = new Transaction(from, to, amount);
    transactions.push(transaction);
    res.json(transactions);
  });
  return router;
};
