#!/usr/bin/env node

/**
 * Wallet CLI Launcher
 * Script khởi động để chạy wallet CLI
 * 
 * Usage: 
 *   node wallet-cli.js                    # Connect to default node (localhost:3000)
 *   node wallet-cli.js 3001              # Connect to node on port 3001
 *   node wallet-cli.js http://localhost:3002  # Connect to specific URL
 */

const WalletCLI = require('./src/cli/wallet-cli');

// Parse command line arguments
const args = process.argv.slice(2);
let nodeUrl = 'http://localhost:3000'; // Default

if (args.length > 0) {
  const arg = args[0];
  
  // If it's just a port number
  if (/^\d+$/.test(arg)) {
    nodeUrl = `http://localhost:${arg}`;
  } 
  // If it's a full URL
  else if (arg.startsWith('http://') || arg.startsWith('https://')) {
    nodeUrl = arg;
  }
  // If it's just localhost:port
  else if (arg.includes(':')) {
    nodeUrl = `http://${arg}`;
  }
  // Otherwise treat as port
  else {
    nodeUrl = `http://localhost:${arg}`;
  }
}

console.log('🚀 Starting VANET Blockchain Wallet CLI...');
console.log(`🔗 Target node: ${nodeUrl}`);

const cli = new WalletCLI(nodeUrl);
cli.start();
