'use strict';

/**
 * BatteryStateStore – In-memory incremental index cho Battery NFT state.
 *
 * v2.3.1: Thay thế _getBatteriesByOwner() scan O(N blocks) mỗi query.
 * Store được cập nhật incremental O(txs per block) khi addBlock() được gọi.
 * Query getBatteriesByOwner() chỉ mất O(k) với k = số batteries của owner.
 *
 * Lưu ý: Store này là DERIVED STATE (index), không phải source of truth.
 * Source of truth vẫn là blockchain.blocks. Khi restart, store được rebuild
 * từ blocks (xem ExecutionEngine.rebuildState() trong execution layer).
 *
 * @module execution/batteryStateStore
 */

/**
 * @class BatteryStateStore
 */
class BatteryStateStore {
    constructor() {
        /** @type {Map<string, Object>} batteryId → BatteryNFT object */
        this.batteries = new Map();
        /** @type {Map<string, Set<string>>} nodeId → Set<batteryId> */
        this.ownerIndex = new Map();
        /** Guard idempotent apply – tránh apply cùng block 2 lần */
        this.lastAppliedHeight = -1;
    }

    // ════════════════════════════════════════════════════════════════════
    // Block application
    // ════════════════════════════════════════════════════════════════════

    /**
     * Apply tất cả battery transactions trong một block vào store.
     * Idempotent: nếu block.index <= lastAppliedHeight thì bỏ qua.
     *
     * Ưu tiên: nếu block có contractResults (từ SmartContractEngine) thì dùng
     * contractResults thay vì parse trực tiếp từ transactions. contractResults
     * là derived data đã được validate bởi contract trước khi block finalize.
     *
     * @param {Object} block - Block object với block.transactions, block.index, block.contractResults?
     */
    applyBlock(block) {
        if (!block || block.index === undefined) return;
        if (block.index <= this.lastAppliedHeight) return; // idempotent guard

        // Nếu block có contractResults → dùng stateChanges từ engine
        if (Array.isArray(block.contractResults) && block.contractResults.length > 0) {
            for (const result of block.contractResults) {
                if (result && result.stateChange) {
                    this.applyStateChange(result.stateChange);
                }
            }
        } else {
            // Fallback: parse trực tiếp từ transactions (backward compat với blocks cũ)
            for (const tx of (block.transactions || [])) {
                if (!tx || !tx.txType) continue;
                switch (tx.txType) {
                    case 'BATTERY_MINT':    this._applyMint(tx);    break;
                    case 'BATTERY_MEASURE': this._applyMeasure(tx); break;
                    case 'BATTERY_DEPOSIT': this._applyDeposit(tx); break;
                    case 'BATTERY_RETURN':  this._applyReturn(tx);  break;
                    case 'BATTERY_RENT':    this._applyRent(tx);    break;
                    case 'BATTERY_SLASH':   this._applySlash(tx);   break;
                    default: break;
                }
            }
        }
        this.lastAppliedHeight = block.index;
    }

    /**
     * Apply một stateChange object từ SmartContractEngine vào store.
     * stateChange là plain battery object — set/update trực tiếp vào Map.
     *
     * @param {Object} stateChange - Battery state object mới (output từ contract handler)
     */
    applyStateChange(stateChange) {
        if (!stateChange || !stateChange.batteryId) return;

        const existing = this.batteries.get(stateChange.batteryId);

        // Nếu battery chưa tồn tại (MINT) → thêm vào ownerIndex
        if (!existing) {
            this._addToOwnerIndex(stateChange.ownerNodeId, stateChange.batteryId);
        } else if (existing.ownerNodeId !== stateChange.ownerNodeId) {
            // ownerNodeId thay đổi (RENT) → cập nhật ownerIndex
            const oldSet = this.ownerIndex.get(existing.ownerNodeId);
            if (oldSet) oldSet.delete(stateChange.batteryId);
            this._addToOwnerIndex(stateChange.ownerNodeId, stateChange.batteryId);
        }

        this.batteries.set(stateChange.batteryId, stateChange);
    }

    // ════════════════════════════════════════════════════════════════════
    // Private apply methods
    // ════════════════════════════════════════════════════════════════════

    _applyMint(tx) {
        const d = tx.batteryData;
        if (!d || !d.batteryId) return;

        const battery = {
            batteryId:       d.batteryId,
            ownerNodeId:     d.ownerNodeId,
            ownerStealth:    d.ownerStealth    || null,
            nominalCapacity: d.nominalCapacity || 0,
            maxCycle:        d.maxCycle        || 500,
            manufacturer:    d.manufacturer    || '',
            createdAt:       d.createdAt       || tx.timestamp || Date.now(),
            // Mutable fields
            cycleCount:      d.initialCycleCount  || 0,
            healthScore:     d.initialHealthScore || 100,
            lastStation:     d.stationNodeId      || null,
            lastMeasuredAt:  d.createdAt          || Date.now(),
            // Status
            depositStatus:   'active',
            currentStation:  null,
            depositedAt:     null,
        };

        this.batteries.set(battery.batteryId, battery);
        this._addToOwnerIndex(battery.ownerNodeId, battery.batteryId);
    }

    _applyMeasure(tx) {
        const d = tx.batteryData;
        if (!d || !d.batteryId) return;
        const battery = this.batteries.get(d.batteryId);
        if (!battery) return;

        // Không check invariant ở đây – invariant đã được enforce tại BatteryNFTContract
        if (d.cycleCount  !== undefined) battery.cycleCount  = d.cycleCount;
        if (d.healthScore !== undefined) battery.healthScore = d.healthScore;
        if (tx.from)                     battery.lastStation   = tx.from;
        if (d.measuredAt !== undefined)  battery.lastMeasuredAt = d.measuredAt;
    }

    _applyDeposit(tx) {
        const d = tx.batteryData;
        if (!d || !d.batteryId) return;
        const battery = this.batteries.get(d.batteryId);
        if (!battery) return;

        battery.depositStatus  = 'deposited';
        battery.currentStation = d.stationNodeId || tx.to || null;
        battery.depositedAt    = tx.timestamp || Date.now();
    }

    _applyReturn(tx) {
        const d = tx.batteryData;
        if (!d || !d.batteryId) return;
        const battery = this.batteries.get(d.batteryId);
        if (!battery) return;

        battery.depositStatus  = 'returned';
        battery.currentStation = null;
    }

    _applyRent(tx) {
        const d = tx.batteryData;
        if (!d || !d.batteryId) return;
        const battery = this.batteries.get(d.batteryId);
        if (!battery) return;

        battery.depositStatus = 'rented';
        if (d.renterNodeId) battery.ownerNodeId = d.renterNodeId;
    }

    _applySlash(tx) {
        const d = tx.batteryData;
        if (!d || !d.batteryId) return;
        const battery = this.batteries.get(d.batteryId);
        if (!battery) return;

        battery.isSlashed    = true;
        battery.slashedAt    = tx.timestamp || Date.now();
        battery.slashedBy    = d.reporterNodeId || tx.from || null;
    }

    _addToOwnerIndex(nodeId, batteryId) {
        if (!nodeId) return;
        if (!this.ownerIndex.has(nodeId)) {
            this.ownerIndex.set(nodeId, new Set());
        }
        this.ownerIndex.get(nodeId).add(batteryId);
    }

    // ════════════════════════════════════════════════════════════════════
    // Public query methods
    // ════════════════════════════════════════════════════════════════════

    /**
     * Lấy battery state hiện tại. O(1).
     * @param {string} batteryId
     * @returns {Object|null}
     */
    getBattery(batteryId) {
        return this.batteries.get(batteryId) || null;
    }

    /**
     * Lấy tất cả batteries của một node. O(k).
     * @param {string} nodeId
     * @returns {Object[]}
     */
    getBatteriesByOwner(nodeId) {
        const ids = this.ownerIndex.get(nodeId);
        if (!ids) return [];
        const result = [];
        for (const batteryId of ids) {
            const b = this.batteries.get(batteryId);
            if (b) result.push(b);
        }
        return result;
    }

    /**
     * Build temporary snapshot tại block height cụ thể.
     * Chỉ gọi khi Primary propose block – không recurring.
     * Dùng để tính computeWeightsAtHeight() trong CooperationService.
     *
     * 2026-10-17 perf fix: dựng TĂNG DẦN. Trước đây mỗi lần gọi (Primary khi propose + MỌI backup
     * trong _verifyWeightSnapshot) đều phát lại toàn bộ chuỗi từ block 0 → O(độ dài chuỗi) mỗi khối.
     * Giờ giữ 1 snapshot cache và chỉ apply các block mới từ lần trước → O(1) khấu hao mỗi khối.
     * Kết quả giống hệt bản cũ (cùng thứ tự apply, cùng điều kiện dừng index > height) nên vẫn tất
     * định giữa các node. Cache bị bỏ khi block neo đổi hash (chuỗi bị thay qua sync); hỏi độ cao cũ
     * hơn cache thì dựng lại đầy đủ như cũ. Logic nằm trong L3 để mọi lời gọi applyBlock vẫn ở trong
     * Execution layer (C2 write-set của paper).
     * Store trả về có thể là cache dùng chung — caller CHỈ được đọc.
     *
     * @param {number} height - Block index cần snapshot (inclusive)
     * @param {Object} blockchain - Blockchain instance có .blocks array
     * @returns {BatteryStateStore} Temporary store chỉ reflect blocks[0..height]
     */
    getSnapshotAtHeight(height, blockchain) {
        const blocks = blockchain.blocks || [];
        let c = this._snapshotCache;
        const anchorOk = c && (c.pos === -1 || blocks[c.pos]?.hash === c.anchorHash);

        if (anchorOk && c.snap.lastAppliedHeight > height) {
            // Hỏi độ cao cũ hơn cache (hiếm) → dựng lại đầy đủ, không đụng cache
            const snap = new BatteryStateStore();
            for (const block of blocks) {
                if (block.index > height) break;
                snap.applyBlock(block);
            }
            return snap;
        }
        if (!anchorOk) {
            c = this._snapshotCache = { snap: new BatteryStateStore(), pos: -1, anchorHash: null };
        }
        for (let i = c.pos + 1; i < blocks.length; i++) {
            if (blocks[i].index > height) break;
            c.snap.applyBlock(blocks[i]);
            c.pos = i;
            c.anchorHash = blocks[i].hash;
        }
        return c.snap;
    }

    /**
     * Số lượng batteries trong store.
     * @returns {number}
     */
    get size() {
        return this.batteries.size;
    }
}

module.exports = BatteryStateStore;
