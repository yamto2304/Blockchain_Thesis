'use strict';

/**
 * StationNode – Oracle node tại trạm sạc EV trong VANET Battery Sharing.
 *
 * Extends PBFTNode, thêm:
 *   - Battery slot management (physical rack)
 *   - Measurement oracle: ký BATTERY_MEASURE TX bằng private key của station
 *   - Slashing: phát hiện và báo cáo fraud measurements (v2.3.1: dùng batteryStateStore O(1))
 *
 * Chỉ station được whitelisted trong STATION.WHITELIST mới có quyền ghi MEASURE TX
 * (enforced tại validateSingleBlock trong blockchain.js).
 *
 * @class StationNode
 * @extends PBFTNode
 */

const PBFTNode = require('./pbftNode');
const CooperationService = require('../service/cooperationService');
const { TX_TYPE, createBatteryNFT } = require('../execution/batteryNFT');
const { createTransaction } = require('../core/transaction');
const { logInfo, logError } = require('../utils/logger');
const { STATION, POC_BFT } = require('../config/global');

class StationNode extends PBFTNode {
    /**
     * @param {string} nodeId
     * @param {number} port
     * @param {string[]} initialPeers
     * @param {Object} pbftConfig
     * @param {Object} stationConfig
     * @param {number} [stationConfig.maxSlots=10]     - Số slot vật lý
     * @param {string} [stationConfig.stationType='charging_station'] - Loại trạm
     */
    constructor(nodeId, port = 3000, initialPeers = [], pbftConfig = {}, stationConfig = {}) {
        super(nodeId, port, initialPeers, pbftConfig);

        this.stationType = stationConfig.stationType ?? 'charging_station';
        this.maxSlots    = stationConfig.maxSlots    ?? 10;
        /** Map<slotId, batteryId|null> – vị trí vật lý */
        this.slots = new Map();
        for (let i = 0; i < this.maxSlots; i++) {
            this.slots.set(`slot-${i}`, null);
        }

        // CooperationService của trạm (dùng blockchain của PBFTNode) — phục vụ route /battery (điểm CS của pin).
        this.cooperationService = new CooperationService({
            nodeId:        nodeId,
            cryptoService: this.cryptoServiceInstance,
            blockchain:    this.blockchain,
        });

        // v3.1 (D2, 2026-10-25): KHÔNG inject CooperationService vào PBFTService nữa — PoC-BFT tách khỏi luồng đồng
        //   thuận. Trước đây dòng này bật tính / ghi / kiểm weightSnapshot cho mọi khối do trạm đề xuất; từ D2 hai
        //   trường đó không còn trong computeBlockHash, nên nếu còn inject thì khối mang trường KHÔNG được băm.
        //   Bật lại PoC-BFT: xem ghi chú đầu src/node/pbftNode.js.
        this.pbftService.blockchain         = this.blockchain;

        // Set dedup: tránh broadcast SLASH TX nhiều lần cho cùng batteryId
        this._slashedBatteries = new Set();

        // Thêm battery.js routes
        this.setupBatteryRoutes();

        logInfo(`✅ StationNode ${nodeId} initialized (type=${this.stationType}, slots=${this.maxSlots})`);
    }

    /** Mount battery routes và station routes */
    setupBatteryRoutes() {
        try {
            const batteryRoutes = require('../routes/battery')(this);
            this.app.use('/battery', batteryRoutes);
            logInfo(`[StationNode] Battery routes mounted at /battery`);
        } catch (err) {
            logError(`[StationNode] Failed to mount battery routes:`, err.message);
        }

        try {
            const stationRoutes = require('../routes/station')(this);
            this.app.use('/station', stationRoutes);
            logInfo(`[StationNode] Station routes mounted at /station`);
        } catch (err) {
            logError(`[StationNode] Failed to mount station routes:`, err.message);
        }
    }

    /**
     * Đưa giao dịch pin vào mempool cục bộ VÀ gossip tới các peer (v3.1, fix O-09).
     * Trước đây chỉ vào mempool cục bộ → chỉ lên chuỗi khi chính trạm này là Primary.
     * @param {Object} tx - giao dịch đã ký
     */
    _submitStationTx(tx) {
        this.mempool.addTransaction(tx);
        if (this.gossipService && typeof this.gossipService.broadcastNewTransaction === 'function') {
            Promise.resolve(this.gossipService.broadcastNewTransaction(tx))
                .catch(err => logError(`[StationNode] gossip TX ${tx.hash} failed:`, err.message));
        }
    }

    // ════════════════════════════════════════════════════════════════════
    // Slot management
    // ════════════════════════════════════════════════════════════════════

    /** Tìm slot trống đầu tiên */
    _getFreeSlot() {
        for (const [slotId, batteryId] of this.slots) {
            if (batteryId === null) return slotId;
        }
        return null;
    }

    /**
     * Nhận battery vào một slot.
     * Tạo + broadcast BATTERY_DEPOSIT TX đã được station ký.
     *
     * @param {string} batteryId
     * @param {string} ownerNodeId  - Chủ xe gửi pin
     * @param {string} [slotId]     - Slot chỉ định (tự chọn nếu null)
     * @returns {{ success: boolean, slotId?: string, txHash?: string, error?: string }}
     */
    async receiveBattery(batteryId, ownerNodeId, slotId = null) {
        // Kiểm tra battery có on-chain không
        const onChain = this.blockchain.batteryStateStore.getBattery(batteryId);
        if (!onChain) return { success: false, error: `Battery ${batteryId} not found on-chain` };
        if (onChain.depositStatus === 'deposited' || onChain.depositStatus === 'rented') {
            return { success: false, error: `Battery ${batteryId} already in use (status=${onChain.depositStatus})` };
        }

        // Assign slot
        const targetSlot = slotId ?? this._getFreeSlot();
        if (!targetSlot) return { success: false, error: 'No free slots available' };
        if (this.slots.has(targetSlot) && this.slots.get(targetSlot) !== null) {
            return { success: false, error: `Slot ${targetSlot} is occupied` };
        }

        this.slots.set(targetSlot, batteryId);

        // Tạo BATTERY_DEPOSIT TX
        const tx = createTransaction({
            from:   ownerNodeId,
            to:     this.nodeId,
            amount: 0,
        });
        tx.txType     = TX_TYPE.BATTERY_DEPOSIT;
        tx.batteryData = { batteryId, stationNodeId: this.nodeId, slotId: targetSlot };

        // Ký TX bằng station private key
        if (this._nodePrivateKey) {
            tx.hash      = this.cryptoServiceInstance.hashTransaction(tx);
            tx.signature = this.cryptoServiceInstance.signTransaction(tx, this._nodePrivateKey);
        }

        // Broadcast vào mempool
        this._submitStationTx(tx);
        logInfo(`[StationNode] Battery ${batteryId} received at ${targetSlot}`);

        return { success: true, slotId: targetSlot, txHash: tx.hash };
    }

    /**
     * Đo lường battery và tạo BATTERY_MEASURE TX.
     * Station là oracle – chỉ station mới có quyền ghi theo invariant rules.
     *
     * @param {string} batteryId
     * @param {Object} measurement  { cycleCount, healthScore }
     * @returns {{ success: boolean, txHash?: string, error?: string }}
     */
    async measureBattery(batteryId, measurement) {
        const { cycleCount, healthScore } = measurement;

        if (healthScore < 0 || healthScore > 100) {
            return { success: false, error: 'healthScore must be in [0, 100]' };
        }

        // v2.3.1: O(1) check via batteryStateStore thay vì scan chain
        const onChain = this.blockchain.batteryStateStore.getBattery(batteryId);
        if (!onChain) return { success: false, error: `Battery ${batteryId} not found on-chain` };

        // Pre-check invariant (trước khi broadcast, tránh TX vô ích)
        if (cycleCount < onChain.cycleCount) {
            return {
                success: false,
                error: `Invariant violation: cycleCount ${cycleCount} < current ${onChain.cycleCount}`,
            };
        }

        const tx = createTransaction({
            from:   this.nodeId, // station ký
            to:     onChain.ownerNodeId,
            amount: 0,
        });
        tx.txType     = TX_TYPE.BATTERY_MEASURE;
        tx.batteryData = {
            batteryId,
            cycleCount,
            healthScore,
            measuredAt: Date.now(),
        };

        if (this._nodePrivateKey) {
            tx.hash      = this.cryptoServiceInstance.hashTransaction(tx);
            tx.signature = this.cryptoServiceInstance.signTransaction(tx, this._nodePrivateKey);
        }

        this._submitStationTx(tx);
        logInfo(`[StationNode] Measurement broadcast for ${batteryId}: cycle=${cycleCount}, health=${healthScore}`);

        return { success: true, txHash: tx.hash };
    }

    /**
     * Tạo BATTERY_MINT TX để đăng ký battery mới lên chain.
     * Chỉ station (oracle) được mint.
     *
     * @param {Object} params - Params cho createBatteryNFT()
     * @returns {{ success: boolean, txHash?: string, batteryId?: string, error?: string }}
     */
    async mintBattery(params) {
        try {
            const battery = createBatteryNFT({ ...params, stationNodeId: this.nodeId });

            const tx = createTransaction({
                from:   this.nodeId,
                to:     params.ownerNodeId,
                amount: 0,
            });
            tx.txType     = TX_TYPE.BATTERY_MINT;
            tx.batteryData = { ...battery };

            if (this._nodePrivateKey) {
                tx.hash      = this.cryptoServiceInstance.hashTransaction(tx);
                tx.signature = this.cryptoServiceInstance.signTransaction(tx, this._nodePrivateKey);
            }

            this._submitStationTx(tx);
            logInfo(`[StationNode] Minted battery ${battery.batteryId} for ${params.ownerNodeId}`);

            return { success: true, txHash: tx.hash, batteryId: battery.batteryId };
        } catch (err) {
            return { success: false, error: err.message };
        }
    }

    /**
     * Vehicle thuê battery từ station.
     * Tạo + broadcast BATTERY_RENT TX đã được station ký.
     *
     * @param {string} batteryId
     * @param {string} renterNodeId  - Node id của xe thuê
     * @returns {{ success: boolean, txHash?: string, error?: string }}
     */
    async rentBattery(batteryId, renterNodeId) {
        const onChain = this.blockchain.batteryStateStore.getBattery(batteryId);
        if (!onChain) return { success: false, error: `Battery ${batteryId} not found on-chain` };
        if (onChain.depositStatus !== 'deposited') {
            return { success: false, error: `Battery ${batteryId} is not available for rent (status=${onChain.depositStatus})` };
        }

        const tx = createTransaction({
            from:   this.nodeId,
            to:     renterNodeId,
            amount: 0,
        });
        tx.txType     = TX_TYPE.BATTERY_RENT;
        tx.batteryData = { batteryId, renterNodeId, stationNodeId: this.nodeId };

        if (this._nodePrivateKey) {
            tx.hash      = this.cryptoServiceInstance.hashTransaction(tx);
            tx.signature = this.cryptoServiceInstance.signTransaction(tx, this._nodePrivateKey);
        }

        this._submitStationTx(tx);
        logInfo(`[StationNode] Battery ${batteryId} rented to ${renterNodeId}`);

        return { success: true, txHash: tx.hash };
    }

    /**
     * Detect slashing: scan mempool hoặc recent block cho MEASURE TX có cycleCount giảm.
     * v2.3.1: dùng batteryStateStore O(1) thay vì scan chain.
     *
     * @returns {{ slashEvents: Array }}
     */
    detectSlashing() {
        const events = [];
        const mempoolTxs = this.mempool.getTransactions
            ? this.mempool.getTransactions(1000)
            : [];

        for (const tx of mempoolTxs) {
            if (tx.txType !== TX_TYPE.BATTERY_MEASURE || !tx.batteryData) continue;
            const { batteryId, cycleCount } = tx.batteryData;
            const onChain = this.blockchain.batteryStateStore.getBattery(batteryId);
            if (onChain && cycleCount < onChain.cycleCount) {
                const event = {
                    type:       'SLASH',
                    batteryId,
                    fraudCycle: cycleCount,
                    trueCycle:  onChain.cycleCount,
                    reporter:   this.nodeId,
                    detectedAt: Date.now(),
                };
                events.push(event);
                logError(`[StationNode] FRAUD DETECTED: ${batteryId} reported cycle=${cycleCount} < on-chain=${onChain.cycleCount}`);

                // Broadcast BATTERY_SLASH TX nếu chưa slash battery này
                if (!this._slashedBatteries.has(batteryId)) {
                    this._slashedBatteries.add(batteryId);
                    const slashTx = createTransaction({
                        from:   this.nodeId,
                        to:     this.nodeId,
                        amount: 0,
                    });
                    slashTx.txType     = TX_TYPE.BATTERY_SLASH;
                    slashTx.batteryData = {
                        batteryId,
                        reporterNodeId: this.nodeId,
                        fraudCycle:     cycleCount,
                        trueCycle:      onChain.cycleCount,
                    };
                    if (this._nodePrivateKey) {
                        slashTx.hash      = this.cryptoServiceInstance.hashTransaction(slashTx);
                        slashTx.signature = this.cryptoServiceInstance.signTransaction(slashTx, this._nodePrivateKey);
                    }
                    this._submitStationTx(slashTx);
                    logError(`[StationNode] SLASH TX broadcast for ${batteryId}`);
                }
            }
        }
        return { slashEvents: events };
    }
}

module.exports = StationNode;
