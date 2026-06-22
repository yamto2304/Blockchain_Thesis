// L3 Execution
const consensus = require('./L2_consensus.js');
module.exports = { finalizeBlock: () => {} };

require('./L0_network.js'); // L3->L0 is downward, so it's valid
