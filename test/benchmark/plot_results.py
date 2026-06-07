#!/usr/bin/env python3
"""
plot_results.py
────────────────────────────────────────────────────────────────────────────────
Doc du lieu JSON tu N lan chay thuc nghiem (RQ1-RQ7) va ve:
  - Bieu do nEN (candlestick-style box plot) voi do lech chuan
  - Moi RQ co 1 subplot rieng
  - Luu anh vao results/charts/

Su dung:
  python plot_results.py --results-dir test/benchmark/results --runs 20
"""

import argparse
import json
import os
import sys
from pathlib import Path
from collections import defaultdict

import numpy as np
import matplotlib
matplotlib.use("Agg")          # khong can GUI
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches
from matplotlib.patches import FancyBboxPatch

# ─── Style ───────────────────────────────────────────────────────────────────
PALETTE = {
    "PBFT":    "#5B9BD5",
    "PoC-BFT": "#ED7D31",
    "body_up":   "#2ecc71",
    "body_down": "#e74c3c",
    "neutral":   "#3498db",
    "whisker":   "#555555",
    "median":    "#ffffff",
}
plt.rcParams.update({
    "font.family":       "DejaVu Sans",
    "axes.facecolor":    "#ffffff",
    "figure.facecolor":  "#ffffff",
    "axes.edgecolor":    "#000000",
    "axes.labelcolor":   "#000000",
    "xtick.color":       "#000000",
    "ytick.color":       "#000000",
    "axes.titlecolor":   "#000000",
    "axes.grid":         True,
    "grid.color":        "#cccccc",
    "grid.linestyle":    "--",
    "grid.linewidth":    0.6,
    "legend.facecolor":  "#ffffff",
    "legend.edgecolor":  "#000000",
    "legend.labelcolor": "#000000",
})

# ─── Helpers ──────────────────────────────────────────────────────────────────
def load_json_files(results_root: Path, rq_id: str):
    """Thu thap tat ca RQx_metrics.json tu cac thu muc run_*."""
    records = []
    for run_dir in sorted(results_root.iterdir()):
        if not run_dir.is_dir():
            continue
        jf = run_dir / f"{rq_id}_metrics.json"
        if jf.exists():
            try:
                with open(jf) as f:
                    records.append(json.load(f))
            except Exception as e:
                print(f"  [WARN] Cannot parse {jf}: {e}")
    return records


def candle_stat(values):
    """Tinh thong ke cho 1 cot gia tri -> dict stats."""
    arr = np.array(values, dtype=float)
    return {
        "mean": float(np.mean(arr)),
        "std":  float(np.std(arr, ddof=1)) if len(arr) > 1 else 0.0,
        "min":  float(np.min(arr)),
        "max":  float(np.max(arr)),
        "p25":  float(np.percentile(arr, 25)),
        "p50":  float(np.percentile(arr, 50)),
        "p75":  float(np.percentile(arr, 75)),
        "n":    len(arr),
    }


def draw_candle(ax, x, stat, width=0.35, color="#3498db", label=None):
    """
    Ve 1 nut nen:
      - Whisker  : min → max
      - Box body : mean-std → mean+std  (mau sac)
      - Median   : duong ngang trang
      - Mean     : diem vuong vang
    """
    lo   = stat["mean"] - stat["std"]
    hi   = stat["mean"] + stat["std"]
    med  = stat["p50"]
    mn   = stat["min"]
    mx   = stat["max"]

    # Whisker (min→max)
    ax.vlines(x, mn, mx, colors=PALETTE["whisker"], linewidth=1.2, zorder=2)
    ax.hlines([mn, mx], x - width * 0.3, x + width * 0.3,
              colors=PALETTE["whisker"], linewidth=1.0, zorder=2)

    # Box (mean ± std)
    rect = FancyBboxPatch(
        (x - width / 2, lo), width, max(hi - lo, 1e-9),
        boxstyle="round,pad=0.01", linewidth=0.8,
        edgecolor="#00000066", facecolor=color, alpha=0.85, zorder=3,
        label=label,
    )
    ax.add_patch(rect)

    # Median line
    ax.hlines(med, x - width / 2, x + width / 2,
              colors=PALETTE["median"], linewidth=1.8, zorder=4)

    # Mean dot
    ax.plot(x, stat["mean"], marker="D", color="#f1c40f",
            markersize=4.5, zorder=5)


# ══════════════════════════════════════════════════════════════════════════════
#  RQ PLOTTERS
# ══════════════════════════════════════════════════════════════════════════════

def plot_rq1(records, ax):
    """RQ1: Consensus Latency — candlestick per N per protocol (mean ms)."""
    ax.set_title("RQ1 · Consensus Latency Distribution", pad=8)
    ax.set_ylabel("Mean latency (ms)")
    ax.set_xlabel("Network size N")

    node_sizes = [4, 7, 10, 20, 100]
    protocols  = ["PBFT", "PoC-BFT"]
    spacing    = 1.0
    width      = 0.30
    offsets    = {"PBFT": -0.22, "PoC-BFT": +0.22}

    # Gop theo (N, protocol)
    buckets = defaultdict(list)
    for rec in records:
        for row in rec.get("rows", []):
            key = (row["N"], row["protocol"])
            buckets[key].append(row["mean"])

    x_ticks, x_labels = [], []
    legend_handles = []
    for idx, N in enumerate(node_sizes):
        cx = idx * spacing
        x_ticks.append(cx)
        x_labels.append(str(N))
        for proto in protocols:
            vals = buckets.get((N, proto), [])
            if not vals:
                continue
            stat = candle_stat(vals)
            color = PALETTE[proto]
            lbl = proto if idx == 0 else None
            draw_candle(ax, cx + offsets[proto], stat,
                        width=width, color=color, label=lbl)
        if idx == 0:
            for proto in protocols:
                legend_handles.append(
                    mpatches.Patch(color=PALETTE[proto], label=proto))

    ax.set_xticks(x_ticks)
    ax.set_xticklabels(x_labels)
    ax.set_xlim(-0.6, (len(node_sizes) - 1) * spacing + 0.6)
    if legend_handles:
        ax.legend(handles=legend_handles, fontsize=8)


def plot_rq2(records, ax):
    """RQ2: TPS — candlestick per N per protocol."""
    ax.set_title("RQ2 · Throughput Scaling (TPS)", pad=8)
    ax.set_ylabel("TPS")
    ax.set_xlabel("Network size N")

    node_sizes = [4, 7, 10, 20, 100]
    protocols  = ["PBFT", "PoC-BFT"]
    spacing    = 1.0
    width      = 0.30
    offsets    = {"PBFT": -0.22, "PoC-BFT": +0.22}

    buckets = defaultdict(list)
    for rec in records:
        for row in rec.get("rows", []):
            key = (row["N"], row["protocol"])
            buckets[key].append(row["tps"])

    x_ticks, x_labels = [], []
    legend_handles = []
    for idx, N in enumerate(node_sizes):
        cx = idx * spacing
        x_ticks.append(cx)
        x_labels.append(str(N))
        for proto in protocols:
            vals = buckets.get((N, proto), [])
            if not vals:
                continue
            stat  = candle_stat(vals)
            color = PALETTE[proto]
            lbl   = proto if idx == 0 else None
            draw_candle(ax, cx + offsets[proto], stat,
                        width=width, color=color, label=lbl)
        if idx == 0:
            for proto in protocols:
                legend_handles.append(
                    mpatches.Patch(color=PALETTE[proto], label=proto))

    ax.set_xticks(x_ticks)
    ax.set_xticklabels(x_labels)
    ax.set_xlim(-0.6, (len(node_sizes) - 1) * spacing + 0.6)
    if legend_handles:
        ax.legend(handles=legend_handles, fontsize=8)


def plot_rq3(records, ax):
    """RQ3: OTA crypto overhead — candlestick cho mean, p50, p95, p99."""
    ax.set_title("RQ3 · Cryptographic Overhead (generateOTA)", pad=8)
    ax.set_ylabel("Latency (ms)")
    ax.set_xlabel("Metric")

    metrics = [
        ("otaMean", "Mean"),
        ("otaP50",  "p50"),
        ("otaP95",  "p95"),
        ("otaP99",  "p99"),
    ]

    for idx, (key, label) in enumerate(metrics):
        vals = [r[key] for r in records if key in r]
        if not vals:
            continue
        stat = candle_stat(vals)
        draw_candle(ax, idx, stat, width=0.4, color=PALETTE["neutral"])

    ax.set_xticks(range(len(metrics)))
    ax.set_xticklabels([m[1] for m in metrics])
    ax.set_xlim(-0.6, len(metrics) - 0.4)
    ax.axhline(5.0, color="#e74c3c", linewidth=1.0, linestyle="--",
               label="VANET budget (5 ms)")
    ax.legend(fontsize=8)


def plot_rq4(records, ax):
    """RQ4: Handoff latency — sign / verify / total candlesticks."""
    ax.set_title("RQ4 · CS Handoff Authentication Latency", pad=8)
    ax.set_ylabel("Latency (ms)")
    ax.set_xlabel("Operation")

    metrics = [
        ("signMedian",   "Sign\n(median)"),
        ("signMean",     "Sign\n(mean)"),
        ("verifyMedian", "Verify\n(median)"),
        ("verifyMean",   "Verify\n(mean)"),
        ("totalMedian",  "Total\n(median)"),
        ("totalP99",     "Total\n(p99)"),
    ]
    colors = [PALETTE["neutral"]] * 2 + [PALETTE["PBFT"]] * 2 + [PALETTE["PoC-BFT"]] * 2

    for idx, (key, label) in enumerate(metrics):
        vals = [r[key] for r in records if key in r]
        if not vals:
            continue
        stat = candle_stat(vals)
        draw_candle(ax, idx, stat, width=0.4, color=colors[idx])

    ax.set_xticks(range(len(metrics)))
    ax.set_xticklabels([m[1] for m in metrics], fontsize=8)
    ax.set_xlim(-0.6, len(metrics) - 0.4)
    ax.axhline(5.0, color="#e74c3c", linewidth=1.0, linestyle="--",
               label="VANET budget (5 ms)")
    ax.legend(fontsize=8)


def plot_rq5(records, ax):
    """RQ5 v2.5: CS weight convergence — 4 scenarios overlay, mean+-std band per run."""
    ax.set_title("RQ5 · CS Weight Convergence (New Node, 4 Scenarios)", pad=8)
    ax.set_ylabel("New-node weight (%)")
    ax.set_xlabel("Block number")

    # Schema moi (v2.5): moi record co truong "scenarios" chua S1-S4
    # Schema cu (v2.4): moi record co truong "weightHistory" truc tiep
    SCENARIO_KEYS = [
        ("S1_baseline",          "#ED7D31", "S1 Baseline (N=4, HS=65)"),
        ("S2_weak_node",         "#5B9BD5", "S2 Weak node (N=4, HS=35)"),
        ("S3_large_network",     "#70AD47", "S3 Large net (N=7, HS=65)"),
        ("S4_incumbent_offline", "#9E480E", "S4 Incumbent offline"),
    ]

    # Kiem tra co record v2.5 khong
    new_records = [r for r in records if "scenarios" in r]

    if new_records:
        # --- v2.5 schema: ve overlay 4 scenarios, moi scenario mean+-std qua cac run ---
        for sc_key, color, sc_label in SCENARIO_KEYS:
            histories = []
            threshold = None
            for rec in new_records:
                sc = rec.get("scenarios", {}).get(sc_key)
                if sc and "weightHistory" in sc:
                    histories.append([w * 100 for w in sc["weightHistory"]])
                    if threshold is None and "quorumThreshold" in sc:
                        threshold = sc["quorumThreshold"] * 100

            if not histories:
                continue

            max_b  = max(len(h) for h in histories)
            matrix = np.full((len(histories), max_b), np.nan)
            for i, h in enumerate(histories):
                for j, w in enumerate(h):
                    matrix[i, j] = w

            blocks = np.arange(1, max_b + 1)
            means  = np.nanmean(matrix, axis=0)
            stds   = np.nanstd(matrix, axis=0, ddof=1) if len(histories) > 1 else np.zeros(max_b)

            ax.plot(blocks, means, color=color, linewidth=2.0, label=sc_label)
            ax.fill_between(blocks, means - stds, means + stds,
                            color=color, alpha=0.15)

            # Ve duong nguong rieng cho tung scenario (chi lan dau)
            if threshold is not None:
                ax.axhline(threshold, color=color, linewidth=0.8,
                           linestyle=":", alpha=0.6)

        # Ghi chu chung ve duong nguong
        ax.text(0.98, 0.05, "Dotted lines: quorum threshold (1/N) per scenario",
                transform=ax.transAxes, fontsize=6.5, ha="right", color="#555555")

    else:
        # --- Fallback: schema cu v2.4 (weightHistory truc tiep) ---
        all_histories = [r["weightHistory"] for r in records if "weightHistory" in r]
        if not all_histories:
            ax.text(0.5, 0.5, "No data", transform=ax.transAxes,
                    ha="center", va="center", color="gray")
            return

        max_blocks = max(len(h) for h in all_histories)
        matrix = np.full((len(all_histories), max_blocks), np.nan)
        for i, h in enumerate(all_histories):
            for j, w in enumerate(h):
                matrix[i, j] = w * 100

        blocks = np.arange(1, max_blocks + 1)
        means  = np.nanmean(matrix, axis=0)
        stds   = np.nanstd(matrix, axis=0, ddof=1)

        ax.plot(blocks, means, color=PALETTE["PoC-BFT"], linewidth=2.0,
                label="Mean weight (v2.4)")
        ax.fill_between(blocks, means - stds, means + stds,
                        color=PALETTE["PoC-BFT"], alpha=0.25, label="+-1 std")
        for h_row in matrix:
            ax.plot(blocks, h_row, color="#888888", linewidth=0.4, alpha=0.3)
        ax.axhline(10.0, color="#e74c3c", linewidth=1.0, linestyle="--",
                   label="Quorum threshold (10%)")
        ax.set_xlim(1, max_blocks)

    ax.set_xlim(left=1)
    ax.set_ylim(bottom=0)
    ax.legend(fontsize=7.5, loc="upper right")


def plot_rq6(records, ax):
    """RQ6: TPR / FPR candlestick qua N lan chay."""
    ax.set_title("RQ6 · Slashing — Fraud Detection Rate", pad=8)
    ax.set_ylabel("Rate")
    ax.set_xlabel("Metric")

    metrics = [("tpr", "TPR"), ("fpr", "FPR")]
    colors  = [PALETTE["body_up"], PALETTE["body_down"]]
    refs    = [1.0, 0.0]

    for idx, (key, label) in enumerate(metrics):
        vals = [r[key] for r in records if key in r]
        if not vals:
            continue
        stat = candle_stat(vals)
        draw_candle(ax, idx, stat, width=0.4, color=colors[idx])
        # Reference line
        ax.axhline(refs[idx], color="#f1c40f", linewidth=1.0,
                   linestyle="--", alpha=0.7)

    ax.set_xticks([0, 1])
    ax.set_xticklabels(["TPR (expect 1.0)", "FPR (expect 0.0)"])
    ax.set_xlim(-0.6, 1.6)
    ax.set_ylim(-0.05, 1.15)

    legend_handles = [
        mpatches.Patch(color=PALETTE["body_up"],   label="TPR"),
        mpatches.Patch(color=PALETTE["body_down"],  label="FPR"),
        mpatches.Patch(color="#f1c40f", label="Expected value"),
    ]
    ax.legend(handles=legend_handles, fontsize=8)


def plot_rq7(records, ax):
    """RQ7: TPR / FPR candlestick qua N lan chay."""
    ax.set_title("RQ7 · Monotonic Invariant Completeness", pad=8)
    ax.set_ylabel("Rate")
    ax.set_xlabel("Metric")

    metrics = [("tpr", "TPR"), ("fpr", "FPR")]
    colors  = [PALETTE["body_up"], PALETTE["body_down"]]
    refs    = [1.0, 0.0]

    for idx, (key, label) in enumerate(metrics):
        vals = [r[key] for r in records if key in r]
        if not vals:
            continue
        stat = candle_stat(vals)
        draw_candle(ax, idx, stat, width=0.4, color=colors[idx])
        ax.axhline(refs[idx], color="#f1c40f", linewidth=1.0,
                   linestyle="--", alpha=0.7)

    ax.set_xticks([0, 1])
    ax.set_xticklabels(["TPR (expect 1.0)", "FPR (expect 0.0)"])
    ax.set_xlim(-0.6, 1.6)
    ax.set_ylim(-0.05, 1.15)

    legend_handles = [
        mpatches.Patch(color=PALETTE["body_up"],   label="TPR"),
        mpatches.Patch(color=PALETTE["body_down"],  label="FPR"),
        mpatches.Patch(color="#f1c40f", label="Expected value"),
    ]
    ax.legend(handles=legend_handles, fontsize=8)


# ══════════════════════════════════════════════════════════════════════════════
#  SUMMARY STATS TABLE
# ══════════════════════════════════════════════════════════════════════════════

def save_summary_csv(results_root: Path, all_records: dict):
    """Luu bang thong ke tong hop ra CSV."""
    csv_path = results_root / "charts" / "summary_stats.csv"
    lines = ["RQ,Metric,N_runs,Mean,Std,Min,Max,P25,Median,P75\n"]

    for rq_id, records in all_records.items():
        if rq_id in ("RQ1", "RQ2"):
            node_sizes = [4, 7, 10, 20, 100]
            protocols  = ["PBFT", "PoC-BFT"]
            key_map    = {"RQ1": "mean", "RQ2": "tps"}
            key        = key_map[rq_id]
            buckets    = defaultdict(list)
            for rec in records:
                for row in rec.get("rows", []):
                    buckets[(row["N"], row["protocol"])].append(row[key])
            for N in node_sizes:
                for proto in protocols:
                    vals = buckets.get((N, proto), [])
                    if not vals:
                        continue
                    s = candle_stat(vals)
                    lines.append(
                        f"{rq_id},N={N} {proto},{s['n']},"
                        f"{s['mean']:.4f},{s['std']:.4f},"
                        f"{s['min']:.4f},{s['max']:.4f},"
                        f"{s['p25']:.4f},{s['p50']:.4f},{s['p75']:.4f}\n"
                    )
        elif rq_id == "RQ3":
            for mkey in ["otaMean", "otaP50", "otaP95", "otaP99"]:
                vals = [r[mkey] for r in records if mkey in r]
                if not vals:
                    continue
                s = candle_stat(vals)
                lines.append(
                    f"RQ3,{mkey},{s['n']},"
                    f"{s['mean']:.4f},{s['std']:.4f},"
                    f"{s['min']:.4f},{s['max']:.4f},"
                    f"{s['p25']:.4f},{s['p50']:.4f},{s['p75']:.4f}\n"
                )
        elif rq_id == "RQ4":
            for mkey in ["signMedian", "verifyMedian", "totalMedian", "totalP99"]:
                vals = [r[mkey] for r in records if mkey in r]
                if not vals:
                    continue
                s = candle_stat(vals)
                lines.append(
                    f"RQ4,{mkey},{s['n']},"
                    f"{s['mean']:.4f},{s['std']:.4f},"
                    f"{s['min']:.4f},{s['max']:.4f},"
                    f"{s['p25']:.4f},{s['p50']:.4f},{s['p75']:.4f}\n"
                )
        elif rq_id in ("RQ6", "RQ7"):
            for mkey in ["tpr", "fpr"]:
                vals = [r[mkey] for r in records if mkey in r]
                if not vals:
                    continue
                s = candle_stat(vals)
                lines.append(
                    f"{rq_id},{mkey},{s['n']},"
                    f"{s['mean']:.4f},{s['std']:.4f},"
                    f"{s['min']:.4f},{s['max']:.4f},"
                    f"{s['p25']:.4f},{s['p50']:.4f},{s['p75']:.4f}\n"
                )

    with open(csv_path, "w", encoding="utf-8") as f:
        f.writelines(lines)
    print(f"  [CSV] Summary stats saved: {csv_path}")


# ══════════════════════════════════════════════════════════════════════════════
#  MAIN
# ══════════════════════════════════════════════════════════════════════════════

def main():
    parser = argparse.ArgumentParser(description="Plot PoC-BFT benchmark results")
    parser.add_argument("--results-dir", required=True,
                        help="Path to test/benchmark/results/")
    parser.add_argument("--runs", type=int, default=20,
                        help="Number of runs expected (for display only)")
    args = parser.parse_args()

    results_root = Path(args.results_dir)
    if not results_root.exists():
        print(f"[ERROR] Results dir not found: {results_root}")
        sys.exit(1)

    charts_dir = results_root / "charts"
    charts_dir.mkdir(exist_ok=True)

    # ─── Load data ────────────────────────────────────────────────────────────
    rq_ids = ["RQ1", "RQ2", "RQ3", "RQ4", "RQ5", "RQ6", "RQ7"]
    all_records = {}
    for rq_id in rq_ids:
        recs = load_json_files(results_root, rq_id)
        all_records[rq_id] = recs
        print(f"  [{rq_id}] {len(recs)} run(s) loaded")

    # ─── Figure layout: 4 x 2 grid (7 subplots + legend/title) ───────────────
    fig, axes = plt.subplots(
        4, 2,
        figsize=(16, 22),
        facecolor="#ffffff",
    )
    fig.suptitle(
        f"PoC-BFT Benchmark — Statistical Summary  ({args.runs} runs)\n"
        "Box = mean ± std  |  Whiskers = min/max  |  Line = median  |  ◆ = mean",
        color="#000000", fontsize=13, y=0.995,
    )

    plotters = [
        ("RQ1", plot_rq1),
        ("RQ2", plot_rq2),
        ("RQ3", plot_rq3),
        ("RQ4", plot_rq4),
        ("RQ5", plot_rq5),
        ("RQ6", plot_rq6),
        ("RQ7", plot_rq7),
    ]

    flat_axes = axes.flatten()
    for i, (rq_id, plotter) in enumerate(plotters):
        ax = flat_axes[i]
        recs = all_records[rq_id]
        if recs:
            plotter(recs, ax)
        else:
            ax.set_title(f"{rq_id} — No data", pad=8)
            ax.text(0.5, 0.5, "No JSON files found",
                    transform=ax.transAxes, ha="center", va="center",
                    color="#cc4444", fontsize=11)

    # Last empty cell: annotation
    ax_last = flat_axes[7]
    ax_last.set_facecolor("#ffffff")
    ax_last.axis("off")
    legend_text = (
        "Candlestick legend\n\n"
        "  ─────  Whisker top    = max value\n"
        "  ┌───┐  Box top        = mean + 1σ\n"
        "  │───│  White line     = median (p50)\n"
        "  └───┘  Box bottom     = mean − 1σ\n"
        "  ─────  Whisker bottom = min value\n"
        "  ◆      Yellow diamond = mean\n\n"
        "Each box aggregates N runs.\n"
        "Narrow box = low variance (stable).\n"
        "Wide box   = high variance (noisy)."
    )
    ax_last.text(
        0.05, 0.95, legend_text,
        transform=ax_last.transAxes,
        va="top", ha="left",
        fontsize=10, family="monospace",
        color="#000000",
        bbox=dict(boxstyle="round,pad=0.7", facecolor="#f9f9f9",
                  edgecolor="#cccccc", linewidth=1.2),
    )

    plt.tight_layout(rect=[0, 0, 1, 0.99])

    # ─── Save ──────────────────────────────────────────────────────────────────
    out_path = charts_dir / "benchmark_candlestick.png"
    fig.savefig(out_path, dpi=150, bbox_inches="tight",
                facecolor=fig.get_facecolor())
    plt.close(fig)
    print(f"  [OK] Chart saved: {out_path}")

    # ─── Individual per-RQ charts ─────────────────────────────────────────────
    for rq_id, plotter in plotters:
        recs = all_records[rq_id]
        if not recs:
            continue
        fig_single, ax_single = plt.subplots(figsize=(9, 5), facecolor="#ffffff")
        plotter(recs, ax_single)
        fig_single.suptitle(
            f"PoC-BFT · {rq_id} — {len(recs)} runs  "
            "(box=mean±std, whiskers=min/max, line=median, ◆=mean)",
            color="#000000", fontsize=10, y=1.01,
        )
        plt.tight_layout()
        single_path = charts_dir / f"{rq_id}_candlestick.png"
        fig_single.savefig(single_path, dpi=150, bbox_inches="tight",
                           facecolor=fig_single.get_facecolor())
        plt.close(fig_single)
        print(f"  [OK] {rq_id} chart: {single_path}")

    # ─── CSV summary ──────────────────────────────────────────────────────────
    save_summary_csv(results_root, all_records)
    print("\n  Done. Open results/charts/ to view all charts.")


if __name__ == "__main__":
    main()
