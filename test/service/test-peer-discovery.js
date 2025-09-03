#!/usr/bin/env node

/**
 * Test Peer Discovery
 * Test if nodes can discover each other automatically
 */

const fetch = require('node-fetch');

// Colors for console output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m'
};

function log(message, color = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`);
}

function logSuccess(message) {
  log(`✅ ${message}`, 'green');
}

function logError(message) {
  log(`❌ ${message}`, 'red');
}

function logInfo(message) {
  log(`ℹ️  ${message}`, 'blue');
}

// Helper function to make HTTP requests
async function makeRequest(url, options = {}) {
  try {
    const response = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        ...options.headers
      },
      ...options
    });
    
    const data = await response.json();
    return { success: response.ok, data, status: response.status };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

async function testNodeStatus(port, nodeType) {
  log(`\n🔍 Checking ${nodeType} Node (Port ${port})...`, 'cyan');
  
  const statusResult = await makeRequest(`http://localhost:${port}/`);
  
  if (statusResult.success) {
    logSuccess(`${nodeType} node is running on port ${port}`);
    return true;
  } else {
    logError(`${nodeType} node is not responding on port ${port}`);
    return false;
  }
}

async function testCreateTransaction() {
  log('\n💸 Creating Transaction on Node 3001...', 'cyan');
  
  const transactionResult = await makeRequest('http://localhost:3001/wallet/send-cross-node', {
    method: 'POST',
    body: JSON.stringify({
      fromAddress: '81bfb6c495b0e53a84e29115d44256dbd7cef885cd5fe537df95fd186d280806',
      toAddress: '8bcf05c8b7d812c8bffa3637ed7be3b4ca3a17f59e80c8f6c198a882287c3e69',
      amount: 35
    })
  });
  
  if (transactionResult.success) {
    logSuccess('Transaction created on node-3001');
    logInfo(`Transaction hash: ${transactionResult.data.transaction.hash?.substring(0, 20)}...`);
    return transactionResult.data.transaction;
  } else {
    logError('Failed to create transaction');
    logError(`Error: ${transactionResult.data?.error || transactionResult.error}`);
    return null;
  }
}

async function waitForTransactionInMiningNode(timeout = 15000) {
  log('\n⏳ Waiting for transaction to appear in mining node...', 'cyan');
  
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const mempoolResult = await makeRequest('http://localhost:1000/mining/mempool');
    
    if (mempoolResult.success) {
      const transactions = mempoolResult.data.transactions || [];
      
      if (transactions.length > 0) {
        logSuccess(`Found ${transactions.length} transactions in mining node mempool!`);
        transactions.forEach((tx, index) => {
          logInfo(`Transaction ${index + 1}: ${tx.amount} coins, hash: ${tx.hash?.substring(0, 20)}...`);
        });
        return transactions;
      }
    }
    
    // Wait 2 seconds before checking again
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  
  logError(`No transactions found in mining node within ${timeout}ms`);
  return [];
}

// Main test function
async function runTests() {
  log('🧪 === PEER DISCOVERY TEST ===', 'bright');
  log('Testing if nodes can discover each other automatically', 'cyan');
  
  try {
    // Test 1: Check all nodes are running
    const node3000 = await testNodeStatus(3000, 'Regular');
    const node3001 = await testNodeStatus(3001, 'Regular');
    const miningNode = await testNodeStatus(1000, 'Mining');
    
    if (!node3000 || !node3001 || !miningNode) {
      logError('Not all nodes are running. Please start all nodes first.');
      return;
    }
    
    // Test 2: Create transaction on node-3001
    const transaction = await testCreateTransaction();
    if (!transaction) {
      logError('Cannot proceed without transaction');
      return;
    }
    
    // Test 3: Wait for transaction to appear in mining node
    const receivedTransactions = await waitForTransactionInMiningNode();
    if (receivedTransactions.length === 0) {
      logError('Mining node did not receive transaction from other node');
      logInfo('This means peer discovery is not working properly');
      return;
    }
    
    // Summary
    log('\n📊 === TEST SUMMARY ===', 'bright');
    logSuccess('Peer discovery is working!');
    logInfo('✅ All nodes are running');
    logInfo('✅ Nodes can discover each other automatically');
    logInfo('✅ Mining node receives transactions from other nodes');
    
    log('\n🎉 Peer discovery test completed successfully!', 'green');
    
  } catch (error) {
    logError(`Test failed with error: ${error.message}`);
    console.error(error);
  }
}

// Run tests if this script is executed directly
if (require.main === module) {
  runTests();
}

module.exports = {
  runTests,
  testNodeStatus,
  testCreateTransaction,
  waitForTransactionInMiningNode
};
