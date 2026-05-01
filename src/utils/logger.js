/**
 * Logger utility for VANET Blockchain project
 * Provides common logging functions with emoji and timestamp
 */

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
    if (process.env.BENCHMARK === '1') return;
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
    const timestamp = getTimestamp();
    console.warn(`[${timestamp}] ⚠️  ${message}`, ...args);
}

/**
 * Log debug message
 * @param {string} message - Message to log
 * @param {...any} args - Additional arguments
 */
function logDebug(message, ...args) {
    const timestamp = getTimestamp();
    console.log(`[${timestamp}] 🐛 ${message}`, ...args);
}

/**
 * Log success message
 * @param {string} message - Message to log
 * @param {...any} args - Additional arguments
 */
function logSuccess(message, ...args) {
    const timestamp = getTimestamp();
    console.log(`[${timestamp}] ✅ ${message}`, ...args);
}

module.exports = {
    logInfo,
    logError,
    logWarning,
    logDebug,
    logSuccess,
    getTimestamp
};