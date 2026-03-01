'use strict';

/**
 * Unit Tests – StealthService
 *
 * Test ECDH Stealth Address correctness:
 *   - OTA generation format
 *   - ECDH symmetry: Bob và Alice tính cùng shared_secret
 *   - Scan positive (Alice tìm thấy TX của mình)
 *   - Scan negative (Bob không tìm thấy TX Alice)
 *   - Derive one-time private key → verify matches OTA
 *   - Backward compat: TX thường không bị scan nhầm
 *
 * Target: ≥ 10 tests
 *
 * Note về performance: EC operations chậm ~50–150ms mỗi op.
 * Set timeout cao hơn cho các test ECDH.
 */

const StealthService = require('../../src/service/stealthService');
const secp = require('@noble/secp256k1');

// Cho phép timeout cao hơn vì EC operations chậm
jest.setTimeout(15000);

// ─── Helpers ──────────────────────────────────────────────────────────────
function hexToBytes(hex) {
    return Uint8Array.from(Buffer.from(hex, 'hex'));
}

/** Tạo mock blockchain với 1 block chứa danh sách TX */
function makeMockBlockchain(transactions) {
    return {
        blocks: [
            {
                index: 1,
                hash: 'block-hash-001',
                transactions
            }
        ]
    };
}

// ════════════════════════════════════════════════════════════════════════════
describe('StealthService – generateStealthWallet()', () => {
    // ── Test 1 ──────────────────────────────────────────────────────────────
    test('T1: Wallet có đủ 4 keys (2 private + 2 public)', () => {
        const wallet = StealthService.generateStealthWallet();
        expect(wallet).toHaveProperty('scanPrivKey');
        expect(wallet).toHaveProperty('scanPubKey');
        expect(wallet).toHaveProperty('spendPrivKey');
        expect(wallet).toHaveProperty('spendPubKey');
    });

    // ── Test 2 ──────────────────────────────────────────────────────────────
    test('T2: Private keys là hex 64 chars (32 bytes), Public keys là hex 66 chars (33 bytes compressed)', () => {
        const wallet = StealthService.generateStealthWallet();
        expect(wallet.scanPrivKey).toHaveLength(64);
        expect(wallet.spendPrivKey).toHaveLength(64);
        // Compressed public key = 33 bytes = 66 hex chars
        expect(wallet.scanPubKey).toHaveLength(66);
        expect(wallet.spendPubKey).toHaveLength(66);
    });

    // ── Test 3 ──────────────────────────────────────────────────────────────
    test('T3: Mỗi lần generate wallet đều unique (không bị collision)', () => {
        const w1 = StealthService.generateStealthWallet();
        const w2 = StealthService.generateStealthWallet();
        expect(w1.scanPrivKey).not.toBe(w2.scanPrivKey);
        expect(w1.scanPubKey).not.toBe(w2.scanPubKey);
    });
});

// ════════════════════════════════════════════════════════════════════════════
describe('StealthService – generateOTA()', () => {
    // ── Test 4 ──────────────────────────────────────────────────────────────
    test('T4: generateOTA() trả về oneTimeAddress và ephemeralPubKey', () => {
        const alice = StealthService.generateStealthWallet();
        const ota = StealthService.generateOTA(alice.scanPubKey, alice.spendPubKey);

        expect(ota).toHaveProperty('oneTimeAddress');
        expect(ota).toHaveProperty('ephemeralPubKey');
        expect(ota.oneTimeAddress).toHaveLength(66);  // compressed EC point
        expect(ota.ephemeralPubKey).toHaveLength(66);
    });

    // ── Test 5 ──────────────────────────────────────────────────────────────
    test('T5: Mỗi lần gọi generateOTA() cho cùng keys → OTA KHÁC NHAU (one-time!)', () => {
        const alice = StealthService.generateStealthWallet();
        const ota1 = StealthService.generateOTA(alice.scanPubKey, alice.spendPubKey);
        const ota2 = StealthService.generateOTA(alice.scanPubKey, alice.spendPubKey);
        // OTA phải khác nhau mỗi lần (vì ephemeral key r random)
        expect(ota1.oneTimeAddress).not.toBe(ota2.oneTimeAddress);
        expect(ota1.ephemeralPubKey).not.toBe(ota2.ephemeralPubKey);
    });

    // ── Test 6 ──────────────────────────────────────────────────────────────
    test('T6: generateOTA() throw nếu truyền key không hợp lệ', () => {
        expect(() => StealthService.generateOTA('not-a-valid-key', 'abc')).toThrow();
    });
});

// ════════════════════════════════════════════════════════════════════════════
describe('StealthService – ECDH Symmetry (then chốt)', () => {
    // ── Test 7 ──────────────────────────────────────────────────────────────
    test('T7: ECDH đối xứng – r×S == s×R (Bob và Alice tính cùng shared_secret)', () => {
        const alice = StealthService.generateStealthWallet();

        // Bob: tạo ephemeral key r, tính R = r×G và shared_secret_bob = r × scanPubKey
        const r = secp.utils.randomPrivateKey();
        const R = secp.getPublicKey(r, true);

        const sharedBobRaw = secp.getSharedSecret(r, hexToBytes(alice.scanPubKey));
        const sharedBob = Buffer.from(sharedBobRaw.slice(1)).toString('hex');

        // Alice: tính shared_secret_alice = s × R
        const sharedAliceRaw = secp.getSharedSecret(hexToBytes(alice.scanPrivKey), R);
        const sharedAlice = Buffer.from(sharedAliceRaw.slice(1)).toString('hex');

        // ECDH symmetry: hai bên phải tính ra cùng shared_secret
        expect(sharedBob).toBe(sharedAlice);
    });
});

// ════════════════════════════════════════════════════════════════════════════
describe('StealthService – scanTransactions()', () => {
    // ── Test 8 ──────────────────────────────────────────────────────────────
    test('T8: Positive scan – Alice TÌM THẤY TX gửi cho mình', () => {
        const alice = StealthService.generateStealthWallet();

        // Bob tạo OTA và ephemeralPubKey
        const { oneTimeAddress, ephemeralPubKey } = StealthService.generateOTA(
            alice.scanPubKey, alice.spendPubKey
        );

        const stealthTX = {
            from: 'bob-address',
            to: oneTimeAddress,
            amount: 50,
            timestamp: Date.now(),
            isAnonymous: true,
            ephemeralPubKey,
            signature: 'sig',
            hash: 'tx-hash-001'
        };

        const blockchain = makeMockBlockchain([stealthTX]);
        const found = StealthService.scanTransactions(blockchain, alice.scanPrivKey, alice.spendPubKey);

        expect(found).toHaveLength(1);
        expect(found[0].to).toBe(oneTimeAddress);
        expect(found[0].blockIndex).toBe(1);
    });

    // ── Test 9 ──────────────────────────────────────────────────────────────
    test('T9: Negative scan – Bob KHÔNG TÌM THẤY TX của Alice khi dùng keys khác', () => {
        const alice = StealthService.generateStealthWallet();
        const bob = StealthService.generateStealthWallet(); // Bob's own stealth wallet

        // TX gửi cho Alice
        const { oneTimeAddress, ephemeralPubKey } = StealthService.generateOTA(
            alice.scanPubKey, alice.spendPubKey
        );

        const stealthTX = {
            from: 'charlie-address',
            to: oneTimeAddress,
            amount: 100,
            timestamp: Date.now(),
            isAnonymous: true,
            ephemeralPubKey,
            hash: 'tx-hash-002'
        };

        const blockchain = makeMockBlockchain([stealthTX]);

        // Bob scan với keys của Bob → không tìm thấy TX của Alice
        const found = StealthService.scanTransactions(blockchain, bob.scanPrivKey, bob.spendPubKey);
        expect(found).toHaveLength(0);
    });

    // ── Test 10 ─────────────────────────────────────────────────────────────
    test('T10: Backward compat – TX thường (isAnonymous=false) bị bỏ qua khi scan', () => {
        const alice = StealthService.generateStealthWallet();

        const regularTX = {
            from: 'alice-regular-addr',
            to: 'bob-regular-addr',
            amount: 10,
            timestamp: Date.now()
            // isAnonymous = undefined → falsy → bị skip
        };

        const blockchain = makeMockBlockchain([regularTX]);
        const found = StealthService.scanTransactions(blockchain, alice.scanPrivKey, alice.spendPubKey);
        expect(found).toHaveLength(0); // TX thường không bị scan nhầm
    });

    // ── Test 11 ─────────────────────────────────────────────────────────────
    test('T11: Scan trên blockchain rỗng trả về []', () => {
        const alice = StealthService.generateStealthWallet();
        const blockchain = { blocks: [] };
        const found = StealthService.scanTransactions(blockchain, alice.scanPrivKey, alice.spendPubKey);
        expect(found).toHaveLength(0);
    });

    // ── Test 12 ─────────────────────────────────────────────────────────────
    test('T12: Scan chính xác khi có nhiều TX mix (stealth + thường)', () => {
        const alice = StealthService.generateStealthWallet();
        const { oneTimeAddress, ephemeralPubKey } = StealthService.generateOTA(
            alice.scanPubKey, alice.spendPubKey
        );

        const txs = [
            { from: 'x', to: 'regular-1', amount: 10, timestamp: 1 }, // regular
            { from: 'y', to: 'regular-2', amount: 20, timestamp: 2 }, // regular
            { from: 'z', to: oneTimeAddress, amount: 50, timestamp: 3, isAnonymous: true, ephemeralPubKey }, // stealth → Alice
            { from: 'w', to: 'other-ota', amount: 30, timestamp: 4, isAnonymous: true, ephemeralPubKey: '0' + 'a'.repeat(65) }, // invalid key → skip
        ];

        const blockchain = makeMockBlockchain(txs);
        const found = StealthService.scanTransactions(blockchain, alice.scanPrivKey, alice.spendPubKey);
        expect(found).toHaveLength(1);
        expect(found[0].amount).toBe(50);
    });
});

// ════════════════════════════════════════════════════════════════════════════
describe('StealthService – deriveOneTimePrivKey()', () => {
    // ── Test 13 ─────────────────────────────────────────────────────────────
    test('T13: Derived private key × G == OTA (spend verification)', () => {
        const alice = StealthService.generateStealthWallet();
        const { oneTimeAddress, ephemeralPubKey } = StealthService.generateOTA(
            alice.scanPubKey, alice.spendPubKey
        );

        const { oneTimePrivKey, oneTimeAddress: derivedAddress } = StealthService.deriveOneTimePrivKey(
            alice.scanPrivKey,
            ephemeralPubKey,
            alice.spendPrivKey
        );

        // derivedAddress phải khớp với OTA gốc → Alice có thể spend TX này
        expect(derivedAddress).toBe(oneTimeAddress);
    });

    // ── Test 14 ─────────────────────────────────────────────────────────────
    test('T14: deriveOneTimePrivKey() trả về privKey 64 hex chars', () => {
        const alice = StealthService.generateStealthWallet();
        const { ephemeralPubKey } = StealthService.generateOTA(alice.scanPubKey, alice.spendPubKey);
        const { oneTimePrivKey } = StealthService.deriveOneTimePrivKey(
            alice.scanPrivKey, ephemeralPubKey, alice.spendPrivKey
        );
        expect(oneTimePrivKey).toHaveLength(64);
    });
});
