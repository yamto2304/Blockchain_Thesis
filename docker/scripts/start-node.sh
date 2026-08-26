#!/bin/sh
# start-node.sh – Entry point cho mỗi container

set -e

echo "======================================"
echo "PBFT Node $NODE_ID ($NODE_NAME) starting"
echo "======================================"
echo "Node IP: $NODE_IP"
echo "P2P Port: $P2P_PORT"
echo "HTTP Port: $HTTP_PORT"
echo "Peers: $PEERS"
echo "======================================"

# Cấu hình network (tc netem) nếu NET_DELAY_MS > 0
if [ "$NET_DELAY_MS" -gt 0 ] 2>/dev/null; then
    echo "Configuring network emulation: delay=${NET_DELAY_MS}ms jitter=${NET_JITTER_MS}ms loss=${NET_LOSS_PCT}%"
    /app/scripts/configure-network.sh
fi

# Chờ các node khác khởi động (nếu WAIT_FOR_PEERS được set)
if [ -n "$WAIT_FOR_PEERS" ] && [ "$WAIT_FOR_PEERS" -gt 0 ]; then
    echo "Waiting ${WAIT_FOR_PEERS}s for peers to start..."
    sleep "$WAIT_FOR_PEERS"
fi

echo "Starting PBFT node..."
cd /app

# Chạy PBFT node
exec node src/node/pbftNode.js \
    --id "$NODE_ID" \
    --name "$NODE_NAME" \
    --p2p-port "$P2P_PORT" \
    --http-port "$HTTP_PORT" \
    --metrics-port "${METRICS_PORT:-6000}" \
    --peers "$PEERS" \
    --total-nodes "${TOTAL_NODES:-4}" \
    --data-dir "/app/data" \
    --log-level "${LOG_LEVEL:-info}" \
    ${BYZANTINE:+--byzantine}