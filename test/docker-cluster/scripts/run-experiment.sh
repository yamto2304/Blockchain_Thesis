#!/bin/bash
# run-experiment.sh – Chạy toàn bộ experiment với các profile khác nhau

set -e

RESULTS_DIR="results"
LOGS_DIR="logs"
mkdir -p $RESULTS_DIR $LOGS_DIR

# Danh sách profiles
PROFILES=(
    "baseline:0:0:0"
    "vehicular-ideal:5:2:0"
    "vehicular-realistic:15:5:1"
    "vehicular-stressed:30:10:3"
)

# Số blocks cho mỗi profile
BLOCKS_PER_PROFILE=100
WARMUP_BLOCKS=10

# Chạy với từng profile
for PROFILE in "${PROFILES[@]}"; do
    IFS=':' read -r NAME DELAY JITTER LOSS <<< "$PROFILE"
    
    echo ""
    echo "=========================================="
    echo "Running profile: $NAME"
    echo "  delay=${DELAY}ms, jitter=${JITTER}ms, loss=${LOSS}%"
    echo "=========================================="
    
    # Cập nhật .env cho profile hiện tại
    cat > .env <<EOF
PROFILE=$NAME
NET_DELAY_MS=$DELAY
NET_JITTER_MS=$JITTER
NET_LOSS_PCT=$LOSS
BLOCKS=$BLOCKS_PER_PROFILE
WARMUP_BLOCKS=$WARMUP_BLOCKS
LOG_DIR=$LOGS_DIR/$NAME
RESULT_DIR=$RESULTS_DIR/$NAME
EOF

    # Start containers
    docker-compose down 2>/dev/null || true
    docker-compose up -d
    
    echo "Waiting for cluster to stabilize (30s)..."
    sleep 30
    
    echo "Starting benchmark..."
    # Gửi request để bắt đầu benchmark
    curl -s -X POST "http://localhost:5001/benchmark/start" \
        -H "Content-Type: application/json" \
        -d "{\"blocks\": $BLOCKS_PER_PROFILE, \"warmup\": $WARMUP_BLOCKS}"
    
    # Đợi benchmark hoàn tất
    echo "Waiting for benchmark to complete..."
    sleep 60
    
    # Thu thập metrics
    echo "Collecting metrics..."
    mkdir -p "$RESULTS_DIR/$NAME"
    
    for NODE in 1 2 3 4; do
        curl -s "http://localhost:500${NODE}/metrics" \
            > "$RESULTS_DIR/$NAME/node${NODE}.json"
    done
    
    # Tổng hợp latency logs
    for NODE in 1 2 3 4; do
        docker logs "pbft-node${NODE}" 2>&1 \
            | grep "LATENCY" \
            | tail -100 \
            > "$LOGS_DIR/$NAME/node${NODE}_latency.log"
    done
    
    docker-compose down
    echo "Profile $NAME completed"
    echo ""
done

echo "=========================================="
echo "All experiments completed"
echo "Results saved to: $RESULTS_DIR/"
echo "=========================================="

# Tổng hợp kết quả
node scripts/aggregate-results.js