#!/bin/sh
# configure-network.sh – Áp dụng tc netem trên interface eth0

INTERFACE=${NET_INTERFACE:-eth0}

# Xóa cấu hình cũ (nếu có)
tc qdisc del dev $INTERFACE root 2>/dev/null || true

# Áp dụng cấu hình mới
if [ "$NET_LOSS_PCT" != "0" ] 2>/dev/null; then
    tc qdisc add dev $INTERFACE root netem \
        delay ${NET_DELAY_MS}ms ${NET_JITTER_MS}ms \
        loss ${NET_LOSS_PCT}%
else
    tc qdisc add dev $INTERFACE root netem \
        delay ${NET_DELAY_MS}ms ${NET_JITTER_MS}ms
fi

echo "Network configured:"
tc qdisc show dev $INTERFACE