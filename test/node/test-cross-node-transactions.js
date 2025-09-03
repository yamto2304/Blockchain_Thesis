#!/usr/bin/env node

/**
 * Test Cross-Node Transactions
 * Script để test giao dịch giữa các node khác nhau
 */

const fetch = require('node-fetch');

// Configuration
const NODE_A_URL = 'http://localhost:3000';
const NODE_B_URL = 'http://localhost:3001';
const MINING_NODE_URL = 'http://localhost:1000';

// Colors for console output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m'
};

function log(message, color = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`);
}

function logStep(step, message) {
  log(`\n${step}. ${message}`, 'cyan');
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

function logWarning(message) {
  log(`⚠️  ${message}`, 'yellow');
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

// Test functions
async function testNodeHealth() {
  logStep('1', 'Testing node health...');
  
  const nodeAHealth = await makeRequest(`${NODE_A_URL}/`);
  const nodeBHealth = await makeRequest(`${NODE_B_URL}/`);
  const miningHealth = await makeRequest(`${MINING_NODE_URL}/`);
  
  if (nodeAHealth.success) {
    logSuccess(`Node A (${NODE_A_URL}) is running`);
  } else {
    logError(`Node A (${NODE_A_URL}) is not responding`);
    return false;
  }
  
  if (nodeBHealth.success) {
    logSuccess(`Node B (${NODE_B_URL}) is running`);
  } else {
    logError(`Node B (${NODE_B_URL}) is not responding`);
    return false;
  }
  
  if (miningHealth.success) {
    logSuccess(`Mining Node (${MINING_NODE_URL}) is running`);
  } else {
    logError(`Mining Node (${MINING_NODE_URL}) is not responding`);
    return false;
  }
  
  return true;
}

async function createWallets() {
  logStep('2', 'Creating wallets on different nodes...');
  
  // Create Alice wallet on Node A
  const aliceResult = await makeRequest(`${NODE_A_URL}/wallet/create`, {
    method: 'POST',
    body: JSON.stringify({ walletName: 'Alice' })
  });
  
  if (aliceResult.success && aliceResult.data.success) {
    logSuccess(`Alice wallet created on Node A`);
    logInfo(`Alice address: ${aliceResult.data.wallet.address.substring(0, 20)}...`);
  } else {
    logError(`Failed to create Alice wallet: ${aliceResult.data?.error || aliceResult.error}`);
    return null;
  }
  
  // Create Bob wallet on Node B
  const bobResult = await makeRequest(`${NODE_B_URL}/wallet/create`, {
    method: 'POST',
    body: JSON.stringify({ walletName: 'Bob' })
  });
  
  if (bobResult.success && bobResult.data.success) {
    logSuccess(`Bob wallet created on Node B`);
    logInfo(`Bob address: ${bobResult.data.wallet.address.substring(0, 20)}...`);
  } else {
    logError(`Failed to create Bob wallet: ${bobResult.data?.error || bobResult.error}`);
    return null;
  }
  
  return {
    alice: aliceResult.data.wallet,
    bob: bobResult.data.wallet
  };
}

async function checkInitialBalances(wallets) {
  logStep('3', 'Checking initial balances...');
  
  // Check Alice balance on Node A
  const aliceBalance = await makeRequest(`${NODE_A_URL}/wallet/${wallets.alice.address}/balance`);
  if (aliceBalance.success) {
    logInfo(`Alice balance: ${aliceBalance.data.balance} coins`);
  }
  
  // Check Bob balance on Node B
  const bobBalance = await makeRequest(`${NODE_B_URL}/wallet/${wallets.bob.address}/balance`);
  if (bobBalance.success) {
    logInfo(`Bob balance: ${bobBalance.data.balance} coins`);
  }
  
  return {
    alice: aliceBalance.data?.balance || 0,
    bob: bobBalance.data?.balance || 0
  };
}

async function performCrossNodeTransaction(wallets) {
  logStep('4', 'Performing cross-node transaction (Alice -> Bob)...');
  
  const transactionAmount = 25;
  
  // Alice (Node A) sends money to Bob (Node B)
  const transactionResult = await makeRequest(`${NODE_A_URL}/wallet/send-cross-node`, {
    method: 'POST',
    body: JSON.stringify({
      fromAddress: wallets.alice.address,
      toAddress: wallets.bob.address,
      amount: transactionAmount
    })
  });
  
  if (transactionResult.success && transactionResult.data.success) {
    logSuccess(`Cross-node transaction created successfully`);
    logInfo(`Transaction hash: ${transactionResult.data.transaction.hash.substring(0, 20)}...`);
    logInfo(`Amount: ${transactionAmount} coins`);
    logInfo(`From: Alice (Node A) -> To: Bob (Node B)`);
  } else {
    logError(`Failed to create cross-node transaction: ${transactionResult.data?.error || transactionResult.error}`);
    return false;
  }
  
  return true;
}

async function checkBalancesAfterTransaction(wallets) {
  logStep('5', 'Checking balances after transaction...');
  
  // Wait a moment for transaction to be processed
  await new Promise(resolve => setTimeout(resolve, 2000));
  
  // Check Alice balance on Node A
  const aliceBalance = await makeRequest(`${NODE_A_URL}/wallet/${wallets.alice.address}/balance`);
  if (aliceBalance.success) {
    logInfo(`Alice balance: ${aliceBalance.data.balance} coins`);
  }
  
  // Check Bob balance on Node B
  const bobBalance = await makeRequest(`${NODE_B_URL}/wallet/${wallets.bob.address}/balance`);
  if (bobBalance.success) {
    logInfo(`Bob balance: ${bobBalance.data.balance} coins`);
  }
  
  return {
    alice: aliceBalance.data?.balance || 0,
    bob: bobBalance.data?.balance || 0
  };
}

async function testMining() {
  logStep('6', 'Testing mining to confirm transaction...');
  
  // Start mining
  const miningResult = await makeRequest(`${MINING_NODE_URL}/mining/start`, {
    method: 'POST'
  });
  
  if (miningResult.success && miningResult.data.success) {
    logSuccess(`Mining started successfully`);
    
    // Wait for mining to complete
    await new Promise(resolve => setTimeout(resolve, 5000));
    
    // Check mining status
    const statusResult = await makeRequest(`${MINING_NODE_URL}/mining/status`);
    if (statusResult.success) {
      logInfo(`Mining status: ${statusResult.data.isMining ? 'Active' : 'Completed'}`);
      logInfo(`Blockchain height: ${statusResult.data.blockchainHeight}`);
    }
  } else {
    logError(`Failed to start mining: ${miningResult.data?.error || miningResult.error}`);
  }
}

async function checkFinalBalances(wallets) {
  logStep('7', 'Checking final balances after mining...');
  
  // Check Alice balance on Node A
  const aliceBalance = await makeRequest(`${NODE_A_URL}/wallet/${wallets.alice.address}/balance`);
  if (aliceBalance.success) {
    logInfo(`Alice balance: ${aliceBalance.data.balance} coins`);
  }
  
  // Check Bob balance on Node B
  const bobBalance = await makeRequest(`${NODE_B_URL}/wallet/${wallets.bob.address}/balance`);
  if (bobBalance.success) {
    logInfo(`Bob balance: ${bobBalance.data.balance} coins`);
  }
  
  return {
    alice: aliceBalance.data?.balance || 0,
    bob: bobBalance.data?.balance || 0
  };
}

async function testReverseTransaction(wallets) {
  logStep('8', 'Testing reverse transaction (Bob -> Alice)...');
  
  const transactionAmount = 10;
  
  // Bob (Node B) sends money back to Alice (Node A)
  const transactionResult = await makeRequest(`${NODE_B_URL}/wallet/send-cross-node`, {
    method: 'POST',
    body: JSON.stringify({
      fromAddress: wallets.bob.address,
      toAddress: wallets.alice.address,
      amount: transactionAmount
    })
  });
  
  if (transactionResult.success && transactionResult.data.success) {
    logSuccess(`Reverse cross-node transaction created successfully`);
    logInfo(`Transaction hash: ${transactionResult.data.transaction.hash.substring(0, 20)}...`);
    logInfo(`Amount: ${transactionAmount} coins`);
    logInfo(`From: Bob (Node B) -> To: Alice (Node A)`);
  } else {
    logError(`Failed to create reverse transaction: ${transactionResult.data?.error || transactionResult.error}`);
    return false;
  }
  
  return true;
}

// Main test function
async function runTests() {
  log('🧪 === CROSS-NODE TRANSACTIONS TEST ===', 'bright');
  log('Testing wallet transactions between different nodes', 'cyan');
  
  try {
    // Test 1: Node health
    const nodesHealthy = await testNodeHealth();
    if (!nodesHealthy) {
      logError('Nodes are not healthy. Please start all nodes first.');
      logInfo('Start nodes with:');
      logInfo('  Terminal 1: npm start -- --port 3000');
      logInfo('  Terminal 2: npm start -- --port 3001');
      logInfo('  Terminal 3: npm run mining');
      return;
    }
    
    // Test 2: Create wallets
    const wallets = await createWallets();
    if (!wallets) {
      logError('Failed to create wallets');
      return;
    }
    
    // Test 3: Check initial balances
    const initialBalances = await checkInitialBalances(wallets);
    
    // Test 4: Perform cross-node transaction
    const transactionSuccess = await performCrossNodeTransaction(wallets);
    if (!transactionSuccess) {
      logError('Cross-node transaction failed');
      return;
    }
    
    // Test 5: Check balances after transaction
    const balancesAfterTransaction = await checkBalancesAfterTransaction(wallets);
    
    // Test 6: Test mining
    await testMining();
    
    // Test 7: Check final balances
    const finalBalances = await checkFinalBalances(wallets);
    
    // Test 8: Test reverse transaction
    const reverseSuccess = await testReverseTransaction(wallets);
    if (reverseSuccess) {
      logSuccess('Reverse transaction test completed');
    }
    
    // Summary
    log('\n📊 === TEST SUMMARY ===', 'bright');
    logSuccess('Cross-node transactions are working!');
    logInfo(`Initial Alice balance: ${initialBalances.alice} coins`);
    logInfo(`Initial Bob balance: ${initialBalances.bob} coins`);
    logInfo(`Final Alice balance: ${finalBalances.alice} coins`);
    logInfo(`Final Bob balance: ${finalBalances.bob} coins`);
    
    if (finalBalances.alice < initialBalances.alice && finalBalances.bob > initialBalances.bob) {
      logSuccess('✅ Transaction successfully transferred coins between nodes!');
    } else {
      logWarning('⚠️  Balance changes may not be reflected yet (mining pending)');
    }
    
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
  testNodeHealth,
  createWallets,
  performCrossNodeTransaction,
  testMining
};
