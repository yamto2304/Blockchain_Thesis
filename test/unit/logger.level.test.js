'use strict';
/**
 * Mức log (logger.setLogLevel — fix O-10): error < warn < info < debug; giá trị lạ bị bỏ qua.
 */
process.env.BENCHMARK = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const logger = require('../../src/utils/logger');

test('setLogLevel chặn mức thấp hơn; giá trị lạ bị bỏ qua', () => {
    const calls = [];
    const orig = { log: console.log, warn: console.warn };
    console.log = (...a) => calls.push(['log', a[0]]);
    console.warn = (...a) => calls.push(['warn', a[0]]);
    try {
        assert.equal(logger.setLogLevel('error'), true);
        logger.logWarning('w'); logger.logDebug('d'); logger.logSuccess('s');
        assert.equal(calls.length, 0);
        assert.equal(logger.setLogLevel('bogus'), false);
        logger.logWarning('w');
        assert.equal(calls.length, 0, 'vẫn ở mức error');
        logger.setLogLevel('debug');
        logger.logWarning('w'); logger.logDebug('d');
        assert.equal(calls.length, 2);
    } finally {
        console.log = orig.log; console.warn = orig.warn;
        logger.setLogLevel('debug');
    }
});
