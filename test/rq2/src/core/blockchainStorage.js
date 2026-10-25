const fs = require('fs').promises
const fsSync = require('fs')
const path = require('path')
// v3.1 (2026-10-24, T-57): dữ liệu sổ cái lưu trong SQLite (better-sqlite3) thay cho các file JSON
const Database = require('better-sqlite3')
const { MINING, NODE } = require('../config/global')
const { logInfo, logError } = require('../utils/logger');
// v3.1 (O-22): trạng thái đồng thuận vẫn là file JSON ghi atomic (utils/helper.js)
const { writeFileAtomicSync } = require('../utils/helper');

/** Các file JSON của bản trước T-57 — được nhập vào SQLite một lần ở lần mở đầu tiên. */
const LEGACY_FILES = {
  blocks: 'blocks.json',
  mempool: 'mempool.json',
  state: 'state.json',
  wallets: 'wallets.json',
  nodes: 'nodes.json',
}

/** Lỗi SQLite cho biết file cơ sở dữ liệu hỏng / không phải SQLite. */
function isCorruptionError(err) {
  return err?.code === 'SQLITE_CORRUPT' || err?.code === 'SQLITE_NOTADB' || err?.corrupt === true
}

/**
 * Blockchain Storage: Quản lý dữ liệu blockchain của một node.
 * Mỗi node có storage riêng, phù hợp với kiến trúc P2P.
 *
 * v3.1 (2026-10-24, T-57): lưu trong một file SQLite `data/<nodeId>/chain.db` (better-sqlite3, đồng bộ):
 *   - bảng `blocks(idx, hash, data)`: mỗi khối một dòng (idx = vị trí trong chuỗi, data = JSON của khối);
 *   - bảng `kv(key, value)`: state, mempool, wallets, nodes (JSON).
 *   `journal_mode = WAL`, `synchronous = FULL`: mỗi transaction được fsync khi commit — mức bền giống bản ghi
 *   atomic trước đó (O-19). Mỗi lần lưu chuỗi chỉ ghi khối mới + khối đỉnh (O(1)), thay vì ghi lại cả file (O(n)).
 *   File DB hỏng → cách ly `.corrupt-<thời điểm>` và tạo DB mới (node đồng bộ lại chuỗi từ peer).
 * Trạng thái đồng thuận (O-22) vẫn là `consensus-state.json` ghi atomic: file hỏng thì node phải dừng, không được
 * chạy tiếp với trạng thái trống — khác chính sách của dữ liệu sổ cái (lấy lại được từ peer).
 * API công khai (saveBlocks/loadBlocks/…) giữ nguyên.
 */
class BlockchainStorage {
  constructor(nodeId) {
    this.nodeId = nodeId
    this.dataPath = path.join(__dirname, `../../${NODE.STORAGE_PATH}/${nodeId}/`)

    // Tạo thư mục data nếu chưa có
    this.ensureDataDirectory()
  }

  /**
   * Đảm bảo thư mục data tồn tại
   */
  async ensureDataDirectory() {
    try {
      await fs.mkdir(this.dataPath, { recursive: true })
      logInfo(`📁 Data directory created: ${this.dataPath}`)
    } catch (error) {
      logError('❌ Error creating data directory:', error)
    }
  }

  /** Đường dẫn file cơ sở dữ liệu SQLite. */
  databaseFile() {
    return path.join(this.dataPath, 'chain.db')
  }

  // ════════════════════════════════════════════════════════════════════
  // SQLite (v3.1, T-57)
  // ════════════════════════════════════════════════════════════════════

  /** Mở cơ sở dữ liệu (lần gọi đầu): tạo bảng, cách ly file hỏng, nhập dữ liệu JSON cũ. */
  _openDb() {
    if (this._db) return this._db
    fsSync.mkdirSync(this.dataPath, { recursive: true })
    const file = this.databaseFile()
    try {
      this._db = this._initDb(file)
    } catch (err) {
      if (!isCorruptionError(err)) throw err
      const ts = Date.now()
      for (const f of [file, `${file}-wal`, `${file}-shm`]) {
        if (fsSync.existsSync(f)) fsSync.renameSync(f, `${f}.corrupt-${ts}`)
      }
      logError(`❌ ${file} is corrupt (${err.message}) — moved to ${file}.corrupt-${ts}, starting from an empty database`)
      this._db = this._initDb(file)
    }
    this._importLegacyJson()
    return this._db
  }

  _initDb(file) {
    const db = new Database(file)
    try {
      db.pragma('journal_mode = WAL')
      db.pragma('synchronous = FULL')
      const check = db.pragma('quick_check', { simple: true })
      if (check !== 'ok') throw Object.assign(new Error(`quick_check: ${check}`), { corrupt: true })
      db.exec(`
        CREATE TABLE IF NOT EXISTS blocks (idx INTEGER PRIMARY KEY, hash TEXT NOT NULL, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      `)
      this._stmt = {
        upsertBlock: db.prepare('INSERT OR REPLACE INTO blocks (idx, hash, data) VALUES (?, ?, ?)'),
        truncateBlocks: db.prepare('DELETE FROM blocks WHERE idx >= ?'),
        blockHashes: db.prepare('SELECT hash FROM blocks ORDER BY idx'),
        allBlocks: db.prepare('SELECT data FROM blocks ORDER BY idx'),
        kvGet: db.prepare('SELECT value FROM kv WHERE key = ?'),
        kvSet: db.prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)'),
      }
      // hash của từng dòng đã lưu — để lần lưu sau chỉ ghi phần thay đổi
      this._savedHashes = this._stmt.blockHashes.all().map(r => r.hash)
      return db
    } catch (err) {
      db.close()
      throw err
    }
  }

  /**
   * Nhập các file JSON của bản trước T-57 (nếu có và bảng tương ứng còn trống), rồi đổi tên file thành
   * `<file>.migrated`. File JSON hỏng → đổi tên `.corrupt-<thời điểm>`, log lỗi, bỏ qua.
   */
  _importLegacyJson() {
    for (const [key, name] of Object.entries(LEGACY_FILES)) {
      const file = path.join(this.dataPath, name)
      if (!fsSync.existsSync(file)) continue
      let value
      try {
        value = JSON.parse(fsSync.readFileSync(file, 'utf8'))
      } catch (err) {
        const quarantined = `${file}.corrupt-${Date.now()}`
        fsSync.renameSync(file, quarantined)
        logError(`❌ ${file} is corrupt (${err.message}) — moved to ${quarantined}, not imported`)
        continue
      }
      const empty = key === 'blocks' ? this._savedHashes.length === 0 : !this._stmt.kvGet.get(key)
      if (empty) {
        if (key === 'blocks') this._writeBlocks(Array.isArray(value) ? value : [])
        else this._stmt.kvSet.run(key, JSON.stringify(value))
        logInfo(`📥 Imported ${name} into ${this.databaseFile()}`)
      }
      fsSync.renameSync(file, `${file}.migrated`)
    }
  }

  /**
   * Ghi chuỗi khối trong một transaction: xoá dòng thừa (chuỗi ngắn đi — đường thay chuỗi của node không chạy
   * PBFT), ghi khối mới, khối có hash khác bản đã lưu, và khối đỉnh cũ (khối có thể vừa được bổ sung trường
   * ngoài hash, vd. appHash, trước lần lưu kế tiếp).
   */
  _writeBlocks(blocks) {
    const saved = this._savedHashes
    const hashes = blocks.map(b => String(b?.hash ?? ''))
    const tx = this._db.transaction(() => {
      if (saved.length > blocks.length) this._stmt.truncateBlocks.run(blocks.length)
      for (let i = 0; i < blocks.length; i++) {
        if (i < saved.length - 1 && saved[i] === hashes[i]) continue
        this._stmt.upsertBlock.run(i, hashes[i], JSON.stringify(blocks[i]))
      }
    })
    tx()
    this._savedHashes = hashes
  }

  _kvGet(key, fallback, label) {
    try {
      const row = this._openDb() && this._stmt.kvGet.get(key)
      return row ? JSON.parse(row.value) : fallback
    } catch (error) {
      logError(`❌ Error reading ${label}:`, error)
      return fallback
    }
  }

  _kvSet(key, value, label) {
    try {
      this._openDb()
      this._stmt.kvSet.run(key, JSON.stringify(value))
      return true
    } catch (error) {
      logError(`❌ Error saving ${label}:`, error)
      return false
    }
  }

  /** Đóng cơ sở dữ liệu (dùng trong test / trước khi xoá dữ liệu). */
  close() {
    if (this._db) {
      this._db.close()
      this._db = null
    }
  }

  // ════════════════════════════════════════════════════════════════════
  // API công khai (giữ nguyên chữ ký như bản file JSON)
  // ════════════════════════════════════════════════════════════════════

  /**
   * Lưu blocks
   */
  async saveBlocks(blocks) {
    try {
      this._openDb()
      this._writeBlocks(Array.isArray(blocks) ? blocks : [])
      return true
    } catch (error) {
      logError('❌ Error saving blocks:', error)
      return false
    }
  }

  /**
   * Đọc blocks
   */
  async loadBlocks() {
    try {
      this._openDb()
      return this._stmt.allBlocks.all().map(r => JSON.parse(r.data))
    } catch (error) {
      logError('❌ Error loading blocks:', error)
      return []
    }
  }

  /**
   * Lưu mempool
   */
  async saveMempool(mempool) {
    return this._kvSet('mempool', Array.from(mempool.entries()), 'mempool')
  }

  /**
   * Đọc mempool
   */
  async loadMempool() {
    const entries = this._kvGet('mempool', [], 'mempool')
    return new Map(Array.isArray(entries) ? entries : [])
  }

  /**
   * Lưu blockchain state
   */
  async saveState(state) {
    return this._kvSet('state', state, 'state')
  }

  /**
   * Đọc blockchain state
   */
  async loadState() {
    // State mặc định khi chưa có (giá trị giữ nguyên như trước v3.1)
    return this._kvGet('state', {
      difficulty: MINING.DEFAULT_DIFFICULTY,
      currentNonce: 0,
      totalBlocks: 0,
      totalTransactions: 0,
      lastBlockHash: '',
      lastBlockTimestamp: 0,
      networkVersion: '1.0.0',
      consensusMechanism: 'PoW'
    }, 'state')
  }

  /**
   * Lưu wallets
   */
  async saveWallets(wallets) {
    return this._kvSet('wallets', wallets, 'wallets')
  }

  /**
   * Đọc wallets
   */
  async loadWallets() {
    const wallets = this._kvGet('wallets', [], 'wallets')
    return Array.isArray(wallets) ? wallets : []
  }

  /**
   * Lưu network nodes
   */
  async saveNodes(nodes) {
    return this._kvSet('nodes', nodes, 'nodes')
  }

  /**
   * Đọc network nodes
   */
  async loadNodes() {
    const nodes = this._kvGet('nodes', [], 'nodes')
    return Array.isArray(nodes) ? nodes : []
  }

  /** v3.1 (O-22): file trạng thái an toàn của PBFT (view, khoá, phiếu đã ký). */
  consensusStateFile() {
    return path.join(this.dataPath, 'consensus-state.json')
  }

  /**
   * v3.1 (O-22): lưu trạng thái đồng thuận — atomic, đồng bộ, ném lỗi nếu ghi hỏng (PBFTService khi đó không gửi phiếu).
   * @param {Object} state - PBFTService.getPersistentState()
   */
  saveConsensusStateSync(state) {
    writeFileAtomicSync(this.consensusStateFile(), JSON.stringify(state))
  }

  /**
   * v3.1 (O-22): đọc trạng thái đồng thuận. Chưa có file → null (node mới). File hỏng → NÉM LỖI, không trả rỗng:
   * bắt đầu lại với trạng thái trống là quên khoá / phiếu đã ký, đúng lỗi O-22. Người vận hành xử lý file hỏng.
   * @returns {Object|null}
   */
  loadConsensusStateSync() {
    const file = this.consensusStateFile()
    if (!fsSync.existsSync(file)) return null
    const raw = fsSync.readFileSync(file, 'utf8')
    try {
      return JSON.parse(raw)
    } catch (err) {
      throw new Error(`consensus state file ${file} is corrupt (${err.message}) — refusing to start with an empty consensus state`)
    }
  }

  /**
   * Lưu toàn bộ blockchain data
   */
  async saveAll(blockchain, mempool, wallets, nodes) {
    const promises = [
      this.saveBlocks(blockchain.blocks),
      this.saveMempool(mempool),
      this.saveState(blockchain.getState()),
      this.saveWallets(wallets),
      this.saveNodes(nodes)
    ]

    try {
      await Promise.all(promises)
      logInfo('✅ All blockchain data saved')
      return true
    } catch (error) {
      logError('❌ Error saving all data:', error)
      return false
    }
  }

  /**
   * Backup toàn bộ data: bản sao nhất quán của chain.db (SQLite online backup) + consensus-state.json
   */
  async backup(backupPath) {
    try {
      const backupDir = path.join(backupPath, `backup-${this.nodeId}-${Date.now()}`)
      await fs.mkdir(backupDir, { recursive: true })
      await this._openDb().backup(path.join(backupDir, 'chain.db'))
      try {
        await fs.copyFile(this.consensusStateFile(), path.join(backupDir, 'consensus-state.json'))
      } catch (error) {
        // File có thể không tồn tại, bỏ qua
      }
      logInfo(`✅ Backup created: ${backupDir}`)
      return backupDir
    } catch (error) {
      logError('❌ Error creating backup:', error)
      throw error
    }
  }

  /**
   * Xóa toàn bộ dữ liệu sổ cái (reset node). Không xoá consensus-state.json và node-key.json (như trước).
   */
  async clearAll() {
    try {
      this.close()
      const db = this.databaseFile()
      const files = [db, `${db}-wal`, `${db}-shm`, ...Object.values(LEGACY_FILES).map(n => path.join(this.dataPath, n))]
      for (const file of files) {
        try {
          await fs.unlink(file)
        } catch (error) {
          // File có thể không tồn tại, bỏ qua
        }
      }

      logInfo('🗑️  All blockchain data cleared')
      return true
    } catch (error) {
      logError('❌ Error clearing data:', error)
      return false
    }
  }

  /**
   * Lấy thông tin storage
   */
  getStorageInfo() {
    return {
      nodeId: this.nodeId,
      dataPath: this.dataPath,
      files: {
        database: this.databaseFile(),
        consensusState: this.consensusStateFile()
      }
    }
  }

  /**
   * Lấy wallet theo address
   */
  async getWalletByAddress(address) {
    try {
      const wallets = await this.loadWallets();
      return wallets.find(wallet => wallet.address === address) || null;
    } catch (error) {
      logError('❌ Error getting wallet by address:', error);
      return null;
    }
  }

  /**
   * Lấy balance của wallet
   */
  async getBalance(address) {
    try {
      const wallets = await this.loadWallets();
      const wallet = wallets.find(w => w.address === address);
      return wallet ? wallet.balance : 0;
    } catch (error) {
      logError('❌ Error getting balance:', error);
      return 0;
    }
  }

  /**
   * Cập nhật balance của wallet
   */
  async updateBalance(address, newBalance) {
    try {
      const wallets = await this.loadWallets();
      const walletIndex = wallets.findIndex(w => w.address === address);

      if (walletIndex !== -1) {
        wallets[walletIndex].balance = newBalance;
        await this.saveWallets(wallets);
        return true;
      }
      return false;
    } catch (error) {
      logError('❌ Error updating balance:', error);
      return false;
    }
  }

  /**
   * Lưu transaction vào mempool
   */
  async saveToMempool(transaction) {
    try {
      const mempool = await this.loadMempool();
      const txId = transaction.hash || `tx-${Date.now()}`;
      mempool.set(txId, transaction);
      await this.saveMempool(mempool);
      return true;
    } catch (error) {
      logError('❌ Error saving to mempool:', error);
      return false;
    }
  }
}

module.exports = BlockchainStorage
