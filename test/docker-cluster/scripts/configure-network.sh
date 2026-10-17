#!/bin/sh
# configure-network.sh – Áp dụng tc netem trên interface eth0
#
# RQ6 fix (2026-08-28): dùng `replace` thay vì `del` + `add` để idempotent.
# Nếu container được `docker compose up -d` mà config không đổi (vd .env cache
# NET_LOSS_PCT=1 trong khi PowerShell set $env:NET_LOSS_PCT=2), Compose có thể
# chỉ restart container thay vì recreate — lúc đó network namespace cũ vẫn
# giữ qdisc cũ, và `del` + `add` lại tạo qdisc với cùng seed → vẫn dùng loss cũ.
# `replace` tự xử lý: nếu chưa có thì add, có rồi thì thay — luôn áp dụng giá trị
# mới, không phụ thuộc vào state trước đó. Luôn log đầu ra + exit code để debug.

set -e

INTERFACE=${NET_INTERFACE:-eth0}
LOSS="${NET_LOSS_PCT:-0}"
DELAY="${NET_DELAY_MS:-0}"
JITTER="${NET_JITTER_MS:-0}"

echo "[configure-network] target=${INTERFACE} delay=${DELAY}ms jitter=${JITTER}ms loss=${LOSS}%"

# Build tham số netem — luôn kèm delay (kể cả loss=0) để qdisc shape đồng nhất
NETEM_ARGS="delay ${DELAY}ms ${JITTER}ms"
if [ "$LOSS" != "0" ]; then
    NETEM_ARGS="${NETEM_ARGS} loss ${LOSS}%"
fi

# Idempotent replace — không phụ thuộc state qdisc trước đó
if tc qdisc replace dev "$INTERFACE" root netem $NETEM_ARGS 2>&1; then
    echo "[configure-network] OK: applied"
else
    rc=$?
    echo "[configure-network] FAIL exit=$rc" >&2
    exit $rc
fi

# Readback assertion: nếu không thấy đúng loss trong `tc qdisc show` thì fail ngay
VERIFY=$(tc qdisc show dev "$INTERFACE" 2>&1)
echo "[configure-network] readback: $VERIFY"
case "$LOSS" in
    0)
        if echo "$VERIFY" | grep -q "loss"; then
            echo "[configure-network] VERIFY FAIL: expected no loss but found: $VERIFY" >&2
            exit 2
        fi
        ;;
    *)
        # Parse "loss N%" hoặc "loss N.N%" — chấp nhận cả int lẫn float, so khớp trong tolerance
        if echo "$VERIFY" | grep -oE "loss[[:space:]]+[0-9.]+%" | grep -oE "[0-9.]+" | head -1 | awk -v want="$LOSS" '{
            diff = $1 - want; if (diff < 0) diff = -diff;
            if (diff > 0.01) exit 1;
        }'; then
            :
        else
            echo "[configure-network] VERIFY FAIL: expected loss=${LOSS}% in: $VERIFY" >&2
            exit 3
        fi
        ;;
esac
echo "[configure-network] VERIFY OK"