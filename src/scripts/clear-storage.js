#!/usr/bin/env node

/**
 * Clear Storage Script
 * Xóa toàn bộ blockchain file storage (reset nodes)
 */

const fs = require('fs')
const path = require('path')
const BlockchainStorage = require('../core/blockchainStorage')

async function clearStorage() {
  try {
    console.log('🗑️  Starting blockchain storage cleanup...');
    
    // Tìm tất cả nodes
    const dataDir = path.join(__dirname, '../../data');
    const nodes = fs.readdirSync(dataDir).filter(dir => dir.startsWith('node-'));
    
    if (nodes.length === 0) {
      console.log('📭 No nodes found to clear');
      return;
    }
    
    console.log(`🔍 Found ${nodes.length} nodes: ${nodes.join(', ')}`);
    
    // Xác nhận từ user
    const readline = require('readline');
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });
    
    rl.question('⚠️  This will DELETE ALL blockchain data. Are you sure? (yes/no): ', async (answer) => {
      if (answer.toLowerCase() === 'yes') {
        console.log('🗑️  Clearing all blockchain storage...');
        
        // Clear từng node
        for (const nodeId of nodes) {
          console.log(`🔄 Clearing ${nodeId}...`);
          const storage = new BlockchainStorage(nodeId);
          await storage.clearAll();
        }
        
        console.log('✅ All blockchain storage cleared successfully!');
        console.log('🔄 You can now start fresh nodes');
        
      } else {
        console.log('❌ Operation cancelled');
      }
      
      rl.close();
    });
    
  } catch (error) {
    console.error('❌ Storage cleanup failed:', error);
    process.exit(1);
  }
}

if (require.main === module) {
  clearStorage();
}

module.exports = clearStorage;
