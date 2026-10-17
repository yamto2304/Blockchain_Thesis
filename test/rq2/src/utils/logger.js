/**
 * Logger utility for VANET Blockchain project
 * Provides common logging functions with emoji and timestamp
 */

// v3.1 (fix O-10): mức log — error < warn < info < debug. Mặc định 'debug' (in tất cả, giữ hành vi cũ
//   cho test/app.js); pbftNode CLI đặt theo --log-level. BENCHMARK=1 vẫn tắt riêng logInfo như trước.
const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
let currentLevel = LEVELS.debug;

/**
 * Đặt mức log. Giá trị không hợp lệ → giữ nguyên mức hiện tại.
 * @param {'error'|'warn'|'info'|'debug'} level
 * @returns {boolean} true nếu đã đổi
 */
function setLogLevel(level) {
    const v = LEVELS[String(level).toLowerCase()];
    if (v === undefined) return false;
    currentLevel = v;
    return true;
}

const enabled = (level) => LEVELS[level] <= currentLevel;

/**
 * Get current timestamp in format: 2024-01-01 10:30:45
 * @returns {string} Formatted timestamp
 */
function getTimestamp() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');
    
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

/**
 * Log info message
 * @param {string} message - Message to log
 * @param {...any} args - Additional arguments
 */
function logInfo(message, ...args) {
    //Remove log when running benchmark
    if (process.env.BENCHMARK === '1' || !enabled('info')) return;
    const timestamp = getTimestamp();
    console.log(`[${timestamp}] ℹ️  ${message}`, ...args);
}

/**
 * Log error message
 * @param {string} message - Message to log
 * @param {...any} args - Additional arguments
 */
function logError(message, ...args) {
    const timestamp = getTimestamp();
    console.error(`[${timestamp}] ❌ ${message}`, ...args);
}

/**
 * Log warning message
 * @param {string} message - Message to log
 * @param {...any} args - Additional arguments
 */
function logWarning(message, ...args) {
    if (!enabled('warn')) return;
    const timestamp = getTimestamp();
    console.warn(`[${timestamp}] ⚠️  ${message}`, ...args);
}

/**
 * Log debug message
 * @param {string} message - Message to log
 * @param {...any} args - Additional arguments
 */
function logDebug(message, ...args) {
    if (!enabled('debug')) return;
    const timestamp = getTimestamp();
    console.log(`[${timestamp}] 🐛 ${message}`, ...args);
}

/**
 * Log success message
 * @param {string} message - Message to log
 * @param {...any} args - Additional arguments
 */
function logSuccess(message, ...args) {
    if (!enabled('info')) return;
    const timestamp = getTimestamp();
    console.log(`[${timestamp}] ✅ ${message}`, ...args);
}

module.exports = {
    logInfo,
    logError,
    logWarning,
    logDebug,
    logSuccess,
    setLogLevel,
    getTimestamp
};