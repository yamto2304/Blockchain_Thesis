#!/usr/bin/env node

/**
 * Storage Backup Script
 * Backup blockchain file storage với timestamp
 */

const BlockchainStorage = require('../../core/blockchainStorage');
const path = require('path');
const fs = require('fs');

async function backupStorage() {
  try {
    console.log('🗄️  Starting blockchain storage backup...');
    
    // Tạo backup cho tất cả nodes
    const dataDir = path.join(__dirname, '../../data');
    const nodes = fs.readdirSync(dataDir).filter(dir => dir.startsWith('node-'));
    
    if (nodes.length === 0) {
      console.log('📭 No nodes found to backup');
      return;
    }
    
    // Tạo thư mục backup
    const backupDir = path.join(__dirname, '../../backups');
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }
    
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupDir, `blockchain-backup-${timestamp}`);
    
    console.log(`📁 Backup directory: ${backupPath}`);
    
    // Backup từng node
    for (const nodeId of nodes) {
      console.log(`🔄 Backing up ${nodeId}...`);
      const storage = new BlockchainStorage(nodeId);
      await storage.backup(backupPath);
    }
    
    console.log('✅ Blockchain storage backup completed successfully!');
    console.log(`   📦 Backup saved to: ${backupPath}`);
    
  } catch (error) {
    console.error('❌ Storage backup failed:', error);
    process.exit(1);
  }
}

if (require.main === module) {
  backupStorage();
}

module.exports = backupStorage;
