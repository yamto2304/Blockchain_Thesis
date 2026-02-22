/**
 * Jest global setup: Suppress tất cả logger output trong quá trình chạy tests.
 * Logger calls vẫn xảy ra bình thường trong code, nhưng không in ra console.
 * 
 * Cách dùng: cấu hình trong package.json → "jest": { "setupFiles": ["./jest.setup.js"] }
 */

// Tắt toàn bộ console output trong UT
// Comment các dòng này nếu cần debug log trong test cụ thể
jest.spyOn(console, 'log').mockImplementation(() => { });
jest.spyOn(console, 'error').mockImplementation(() => { });
jest.spyOn(console, 'warn').mockImplementation(() => { });
