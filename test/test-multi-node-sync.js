/**
 * Test Case: Multi-node blockchain synchronization
 * - Tạo 3 nodes: 1 mining node, 2 regular nodes
 * - Node 1 tạo transaction và add vào mempool
 * - Kiểm tra mempool sync giữa các nodes
 * - Mining node tạo block mới
 * - Kiểm tra blockchain sync giữa các nodes
 */

const BlockchainNode = require('../src/node/blockchainNode');
const MiningNode = require('../src/node/miningNode');
const WalletService = require('../src/service/walletService');
const fetch = require('node-fetch');

class MultiNodeTest {
    constructor() {
        this.nodes = [];
        this.miningNode = null;
        this.testResults = {
            nodeCreation: false,
            transactionCreation: false,
            mempoolSync: false,
            blockCreation: false,
            blockchainSync: false
        };
    }

    async runTest() {
        console.log('🚀 Starting Multi-node Blockchain Test');
        console.log('=====================================');

        try {
            // Step 1: Create nodes
            await this.createNodes();
            
            // Step 2: Start nodes
            await this.startNodes();
            
            // Step 3: Wait for nodes to initialize
            await this.waitForInitialization();
            
            // Step 4: Create transaction
            await this.createTransaction();
            
            // Step 5: Check mempool sync
            await this.checkMempoolSync();
            
            // Step 6: Create block
            await this.createBlock();
            
            // Step 7: Check blockchain sync
            await this.checkBlockchainSync();
            
            // Step 8: Final results
            this.printResults();
            
        } catch (error) {
            console.error('❌ Test failed:', error.message);
        } finally {
            // Step 9: Always cleanup
            await this.cleanup();
        }
    }

    async createNodes() {
        console.log('\n📦 Step 1: Creating nodes...');
        
        // Create mining node
        this.miningNode = new MiningNode('mining-node', 1001);
        console.log('✅ Mining node created on port 1001');
        
        // Create regular nodes
        this.nodes.push(new BlockchainNode('node-1', 3001, ['http://localhost:1001']));
        this.nodes.push(new BlockchainNode('node-2', 3002, ['http://localhost:1001']));
        console.log('✅ Regular nodes created on ports 3001, 3002');
        
        this.testResults.nodeCreation = true;
    }

    async startNodes() {
        console.log('\n🚀 Step 2: Starting nodes...');
        
        // Start mining node
        await this.miningNode.start();
        console.log('✅ Mining node started');
        
        // Start regular nodes
        for (let i = 0; i < this.nodes.length; i++) {
            await this.nodes[i].start();
            console.log(`✅ Node ${i + 1} started on port ${this.nodes[i].port}`);
        }
        
        console.log('✅ All nodes started successfully');
    }

    async waitForInitialization() {
        console.log('\n⏳ Step 3: Waiting for nodes to initialize...');
        await new Promise(resolve => setTimeout(resolve, 2000));
        console.log('✅ Nodes initialized');
    }

    async createTransaction() {
        console.log('\n💰 Step 4: Creating transaction...');
        
        // Create wallets on node-1
        const walletService = new WalletService('node-1');
        const aliceResult = await walletService.createWallet('Alice');
        const bobResult = await walletService.createWallet('Bob');
        
        console.log('✅ Wallets created:');
        console.log(`   Alice: ${aliceResult.wallet.address.substring(0, 20)}...`);
        console.log(`   Bob: ${bobResult.wallet.address.substring(0, 20)}...`);
        
        // Create transaction
        const transactionResult = await walletService.createSignedTransaction(
            aliceResult.wallet.address,
            bobResult.wallet.address,
            50
        );
        
        if (!transactionResult.success) {
            throw new Error('Transaction creation failed: ' + transactionResult.error);
        }
        
        console.log('✅ Transaction created:');
        console.log(`   Hash: ${transactionResult.transaction.hash.substring(0, 20)}...`);
        console.log(`   Amount: ${transactionResult.transaction.amount}`);
        
        // Broadcast transaction via API
        const broadcastResponse = await fetch('http://localhost:3001/transaction/broadcast', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ transaction: transactionResult.transaction })
        });
        
        const broadcastResult = await broadcastResponse.json();
        if (!broadcastResult.success) {
            throw new Error('Transaction broadcast failed: ' + broadcastResult.error);
        }
        
        console.log('✅ Transaction broadcasted successfully');
        this.testResults.transactionCreation = true;
    }

    async checkMempoolSync() {
        console.log('\n🔄 Step 5: Checking mempool synchronization...');
        
        // Wait for gossip propagation
        await new Promise(resolve => setTimeout(resolve, 3000));
        
        const mempoolSizes = [];
        
        // Check mempool of all nodes
        for (let i = 0; i < this.nodes.length; i++) {
            const response = await fetch(`http://localhost:${this.nodes[i].port}/mempool`);
            const result = await response.json();
            mempoolSizes.push(result.mempool.size);
            console.log(`   Node ${i + 1} mempool size: ${result.mempool.size}`);
        }
        
        // Check mining node mempool
        const miningResponse = await fetch('http://localhost:1001/mempool');
        const miningResult = await miningResponse.json();
        mempoolSizes.push(miningResult.mempool.size);
        console.log(`   Mining node mempool size: ${miningResult.mempool.size}`);
        
        // Check if all nodes have the same mempool size
        const allSameSize = mempoolSizes.every(size => size === mempoolSizes[0]);
        if (allSameSize && mempoolSizes[0] > 0) {
            console.log('✅ Mempool synchronized across all nodes');
            this.testResults.mempoolSync = true;
        } else {
            console.log('⚠️ Mempool sync issues detected');
            console.log('   Sizes:', mempoolSizes);
        }
    }

    async createBlock() {
        console.log('\n⛏️ Step 6: Creating new block...');
        
        // Start mining on mining node
        const miningResponse = await fetch('http://localhost:1001/mining/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                minerAddress: 'mining-reward-address',
                difficulty: 2
            })
        });
        
        const miningResult = await miningResponse.json();
        if (!miningResult.success) {
            throw new Error('Mining failed: ' + miningResult.error);
        }
        
        console.log('✅ Mining started:');
        console.log(`   Message: ${miningResult.message}`);
        
        // Wait for mining to complete
        await new Promise(resolve => setTimeout(resolve, 5000));
        
        // Check if block was created
        const statusResponse = await fetch('http://localhost:1001/mining/status');
        const statusResult = await statusResponse.json();
        
        if (statusResult.data && statusResult.data.blockchain && statusResult.data.blockchain.totalBlocks > 1) {
            console.log('✅ Block created:');
            console.log(`   Blockchain length: ${statusResult.data.blockchain.totalBlocks}`);
            this.testResults.blockCreation = true;
        } else {
            console.log('⚠️ Block creation may have failed');
        }
    }

    async checkBlockchainSync() {
        console.log('\n🔗 Step 7: Checking blockchain synchronization...');
        
        // Wait for blockchain sync
        await new Promise(resolve => setTimeout(resolve, 3000));
        
        const blockchainLengths = [];
        
        // Check blockchain length of all nodes
        for (let i = 0; i < this.nodes.length; i++) {
            const response = await fetch(`http://localhost:${this.nodes[i].port}/blockchain/info`);
            const result = await response.json();
            blockchainLengths.push(result.blockchain.totalBlocks);
            console.log(`   Node ${i + 1} blockchain length: ${result.blockchain.totalBlocks}`);
        }
        
        // Check mining node blockchain
        const miningResponse = await fetch('http://localhost:1001/blockchain/info');
        const miningResult = await miningResponse.json();
        blockchainLengths.push(miningResult.blockchain.totalBlocks);
        console.log(`   Mining node blockchain length: ${miningResult.blockchain.totalBlocks}`);
        
        // Check if all nodes have the same blockchain length
        const allSameLength = blockchainLengths.every(length => length === blockchainLengths[0]);
        if (allSameLength && blockchainLengths[0] > 0) {
            console.log('✅ Blockchain synchronized across all nodes');
            this.testResults.blockchainSync = true;
        } else {
            console.log('⚠️ Blockchain sync issues detected');
            console.log('   Lengths:', blockchainLengths);
        }
    }

    printResults() {
        console.log('\n📊 Test Results Summary');
        console.log('======================');
        
        Object.entries(this.testResults).forEach(([test, passed]) => {
            const status = passed ? '✅ PASS' : '❌ FAIL';
            const testName = test.replace(/([A-Z])/g, ' $1').toLowerCase();
            console.log(`${status} ${testName}`);
        });
        
        const passedTests = Object.values(this.testResults).filter(Boolean).length;
        const totalTests = Object.keys(this.testResults).length;
        
        console.log(`\n🎯 Overall: ${passedTests}/${totalTests} tests passed`);
        
        if (passedTests === totalTests) {
            console.log('🎉 All tests passed! Multi-node blockchain is working correctly.');
        } else {
            console.log('⚠️ Some tests failed. Check the logs above for details.');
        }
    }

    async cleanup() {
        console.log('\n🧹 Cleaning up...');
        
        try {
            // Stop all nodes
            if (this.miningNode) {
                await this.miningNode.stop();
            }
            
            for (const node of this.nodes) {
                await node.stop();
            }
            
            console.log('✅ Cleanup completed');
        } catch (error) {
            console.error('❌ Cleanup error:', error.message);
        }
    }
}

// Run the test
async function runMultiNodeTest() {
    const test = new MultiNodeTest();
    
    // Set timeout to automatically cleanup after 30 seconds
    const timeout = setTimeout(async () => {
        console.log('\n⏰ Test timeout reached, cleaning up...');
        await test.cleanup();
        process.exit(0);
    }, 30000);
    
    try {
        await test.runTest();
    } finally {
        clearTimeout(timeout);
    }
}

module.exports = { MultiNodeTest, runMultiNodeTest };

// If running directly
if (require.main === module) {
    runMultiNodeTest().catch(console.error);
}
