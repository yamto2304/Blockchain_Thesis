const minimist = require('minimist');
const argv = minimist(process.argv.slice(2));
const { MINING_PORT } = require('./src/config/global');
const BlockchainNode = require('./src/node/blockchainNode');

// Lấy port từ tham số dòng lệnh nếu có, nếu không thì lấy từ config
let port = Number(argv.port) || Number(argv._[0]) || 3000;

let initialPeers = [];
if (argv.peer) {
  initialPeers.push({ url: argv.peer });
} else if (port !== MINING_PORT) {
  initialPeers.push({ url: `http://localhost:${MINING_PORT}` });
}

// Kiểm tra port mining conflict
if (port === MINING_PORT) {
  console.error('❌ === PORT CONFLICT ERROR ===')
  console.error(`🚫 Port ${MINING_PORT} is reserved for mining nodes only!`)
  console.error('')
  console.error('📋 Available options:')
  console.error(`   • Use different port: node app.js [PORT] (e.g., node app.js 3000)`)
  console.error(`   • Use mining node instead: node mining-node.js`)
  console.error(`   • Use npm scripts: npm run start:3000`)
  console.error('')
  console.error('💡 Mining port configuration:')
  console.error(`   • Mining port: ${MINING_PORT} (reserved)`)
  console.error(`   • Regular node ports: 3000, 3001, 3002, etc.`)
  console.error('')
  console.error('🔧 To change mining port, edit src/config/global.js')
  process.exit(1)
}

// Node ID = port (mỗi port là một node riêng biệt)
const nodeId = `node-${port}`;

// Khởi tạo BlockchainNode
const blockchainNode = new BlockchainNode(nodeId, port, initialPeers);

// Khởi động node
async function startNode() {
  try {
    await blockchainNode.start();
    
    // Graceful shutdown
    process.on('SIGINT', async () => {
      console.log('\n🛑 Shutting down gracefully...');
      await blockchainNode.stop();
      process.exit(0);
    });

    process.on('SIGTERM', async () => {
      console.log('\n🛑 Shutting down gracefully...');
      await blockchainNode.stop();
      process.exit(0);
    });

  } catch (error) {
    console.error('❌ Failed to start BlockchainNode:', error);
    process.exit(1);
  }
}

// Khởi động node
startNode();