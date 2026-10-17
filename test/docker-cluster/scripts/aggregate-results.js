'use strict';
/**
 * aggregate-results.js – Tổng hợp kết quả từ tất cả profiles
 */
const fs = require('fs');
const path = require('path');

const RESULTS_DIR = path.join(__dirname, '..', 'results');
const PROFILES = ['baseline', 'vehicular-ideal', 'vehicular-realistic', 'vehicular-stressed'];

function aggregate() {
    const summary = {};

    for (const profile of PROFILES) {
        const profileDir = path.join(RESULTS_DIR, profile);
        if (!fs.existsSync(profileDir)) continue;

        const nodes = [];
        for (let i = 1; i <= 4; i++) {
            const file = path.join(profileDir, `node${i}.json`);
            if (fs.existsSync(file)) {
                nodes.push(JSON.parse(fs.readFileSync(file, 'utf8')));
            }
        }

        // Tính latency trung bình
        const latencies = nodes.flatMap(n => n.latencies || []);
        const sorted = [...latencies].sort((a, b) => a - b);
        
        summary[profile] = {
            nodeCount: nodes.length,
            totalBlocks: nodes.reduce((s, n) => s + n.blocks, 0),
            latency: {
                p50: sorted[Math.floor(sorted.length * 0.5)],
                p95: sorted[Math.floor(sorted.length * 0.95)],
                p99: sorted[Math.floor(sorted.length * 0.99)],
                max: sorted[sorted.length - 1] || 0,
                mean: latencies.reduce((a, b) => a + b, 0) / latencies.length || 0,
                sampleCount: latencies.length,
            },
        };
    }

    // Ghi tổng hợp
    const outPath = path.join(RESULTS_DIR, 'aggregated.json');
    fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
    console.log(`[+] Aggregated results written to: ${outPath}`);
    console.log('\n=== SUMMARY ===');
    console.log(JSON.stringify(summary, null, 2));
}

aggregate();