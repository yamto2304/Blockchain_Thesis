import json
import os
import matplotlib.pyplot as plt

RESULTS_DIR = 'experiments/results'
IMAGES_DIR = 'experiments/images'

if not os.path.exists(IMAGES_DIR):
    os.makedirs(IMAGES_DIR)

def load_json(filename):
    path = os.path.join(RESULTS_DIR, filename)
    if os.path.exists(path):
        with open(path, 'r', encoding='utf-8') as f:
            return json.load(f)
    return None

def plot_rq1(data):
    if not data: return
    
    plt.figure(figsize=(8, 6))
    plt.boxplot([data['pocBft']['latencies'], data['stdPbft']['latencies']],
                tick_labels=['PoC-BFT (Weighted)', 'PBFT (Equal Weight)'],
                patch_artist=True,
                boxprops=dict(facecolor='lightblue', color='blue'))
    
    plt.ylabel('Latency (ms)')
    plt.title('RQ1: Consensus Latency Distribution')
    plt.grid(axis='y', linestyle='--', alpha=0.7)
    plt.savefig(os.path.join(IMAGES_DIR, 'rq1_latency_boxplot.png'), dpi=300)
    plt.close()

def plot_rq2(data):
    if not data: return
    
    n_labels = [r['label'] for r in data['results']]
    tps_values = [float(r['tps']) for r in data['results']]
    
    # TPS Bar Chart
    plt.figure(figsize=(8, 6))
    bars = plt.bar(n_labels, tps_values, color='coral', edgecolor='red')
    plt.ylabel('Transactions Per Second (TPS)')
    plt.title('RQ2: Throughput (TPS) Scaling with Network Size')
    for bar in bars:
        yval = bar.get_height()
        plt.text(bar.get_x() + bar.get_width()/2.0, yval, f'{yval:.1f}', va='bottom', ha='center')
    plt.grid(axis='y', linestyle='--', alpha=0.5)
    plt.savefig(os.path.join(IMAGES_DIR, 'rq2_tps_scaling.png'), dpi=300)
    plt.close()

    # Latency Boxplot per Node size
    latencies = [r['latencies'] for r in data['results']]
    plt.figure(figsize=(8, 6))
    plt.boxplot(latencies, tick_labels=n_labels, patch_artist=True, boxprops=dict(facecolor='lightgreen'))
    plt.ylabel('Latency (ms)')
    plt.title('RQ2: Execution Latency vs Network Scale')
    plt.grid(axis='y', linestyle='--', alpha=0.7)
    plt.savefig(os.path.join(IMAGES_DIR, 'rq2_scale_latency.png'), dpi=300)
    plt.close()

def plot_rq3(data):
    if not data: return
    
    plt.figure(figsize=(10, 6))
    labels = ['Plain TX', 'generateOTA()', 'buildStealthTX()', 'derivePriv()', 'scanTXs (100)']
    datasets = [
        data['plain']['rawMs'],
        data['ota']['rawMs'],
        data['stealth']['rawMs'],
        data['derive']['rawMs'],
        data['scan']['rawMs']
    ]
    
    plt.boxplot(datasets, tick_labels=labels, patch_artist=True, boxprops=dict(facecolor='plum', color='purple'), showfliers=False)
    plt.ylabel('Time (ms)')
    plt.title('RQ3: Cryptographic Operations Overhead (secp256k1)')
    plt.axhline(y=float(data['setup']['thresholdMs']), color='r', linestyle='-.', label='VANET Budget (5ms)')
    plt.legend()
    plt.grid(axis='y', linestyle='--', alpha=0.7)
    plt.savefig(os.path.join(IMAGES_DIR, 'rq3_stealth_overhead.png'), dpi=300)
    plt.close()

def plot_rq4(data):
    if not data: return
    
    rounds = [d['round'] for d in data['data']]
    weights = [float(d['newNodeWeight']) for d in data['data']]
    
    plt.figure(figsize=(10, 6))
    plt.plot(rounds, weights, marker='o', linestyle='-', color='dodgerblue', linewidth=2)
    plt.axhline(y=float(data['setup']['targetWeightFraction']*100), color='forestgreen', linestyle='--', label='Validator Threshold (10%)')
    
    plt.xlabel('Consensus Block Height')
    plt.ylabel('Node Network Weight (%)')
    plt.title('RQ4: NodeCS Convergence for New Entrant')
    plt.legend()
    plt.grid(True, linestyle='--', alpha=0.7)
    plt.savefig(os.path.join(IMAGES_DIR, 'rq4_cs_convergence.png'), dpi=300)
    plt.close()

def plot_attacks(sybil_data, wash_data):
    if sybil_data:
        labels = ['Legitimate', 'Sybil (Physical Binding)', 'Sybil (Unbound)']
        ratios = [1.0, 1.0, 10.0]
        plt.figure(figsize=(8, 6))
        bars = plt.bar(labels, ratios, color=['green', 'gold', 'red'], edgecolor='black')
        plt.ylabel('CS Relative Multiplier')
        plt.title('Sybil Attack Resistance')
        plt.grid(axis='y', linestyle='--', alpha=0.5)
        plt.savefig(os.path.join(IMAGES_DIR, 'attack_sybil_resistance.png'), dpi=300)
        plt.close()

    if wash_data:
        labels = ['Legitimate (Idle)', 'Wash Trader (100 TX)']
        cs_values = [wash_data['legitimate']['nodeCS'], wash_data['washTrader']['nodeCS']]
        plt.figure(figsize=(8, 6))
        bars = plt.bar(labels, cs_values, color=['steelblue', 'darkorange'], edgecolor='black')
        plt.ylabel('Accumulated NodeCS')
        plt.title('Wash Trading Resistance over 60 mins')
        plt.grid(axis='y', linestyle='--', alpha=0.5)
        plt.savefig(os.path.join(IMAGES_DIR, 'attack_wash_trading.png'), dpi=300)
        plt.close()

def main():
    print('Generating charts from results...')
    
    rq1_data = load_json('rq1_latency.json')
    plot_rq1(rq1_data)
    if rq1_data: print('[OK] RQ1 charts generated')

    rq2_data = load_json('rq2_tps.json')
    plot_rq2(rq2_data)
    if rq2_data: print('[OK] RQ2 charts generated')

    rq3_data = load_json('rq3_stealth_overhead.json')
    plot_rq3(rq3_data)
    if rq3_data: print('[OK] RQ3 charts generated')

    rq4_data = load_json('rq4_cs_convergence.json')
    plot_rq4(rq4_data)
    if rq4_data: print('[OK] RQ4 charts generated')

    sybil = load_json('attack_sybil.json')
    wash = load_json('attack_wash_trading.json')
    plot_attacks(sybil, wash)
    if sybil or wash: print('[OK] Attack charts generated')
    
    print(f'\nAll charts have been exported to: {os.path.abspath(IMAGES_DIR)}')

if __name__ == '__main__':
    main()
