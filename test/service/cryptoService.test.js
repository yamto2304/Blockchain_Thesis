'use strict';

const CryptoService = require('../../src/service/cryptoService');

describe('CryptoService – Hash-Then-Sign (v2.2)', () => {
    let crypto;
    let keyPair;

    beforeAll(() => {
        crypto = new CryptoService();
        keyPair = crypto.generateKeyPair();
    });

    const baseTx = { from: 'addrA', to: 'addrB', amount: 100, timestamp: 1000000 };

    // ─── hashTransaction ────────────────────────────────────────────────────────

    test('hashTransaction: hash stable – không đổi khi thêm signature', () => {
        const tx = { ...baseTx };
        const h1 = crypto.hashTransaction(tx);

        tx.signature = 'some-signature-value';
        const h2 = crypto.hashTransaction(tx);

        expect(h1).toBe(h2); // hash không include signature → stable
    });

    test('hashTransaction: hash khác nhau khi content khác', () => {
        const h1 = crypto.hashTransaction({ ...baseTx, amount: 100 });
        const h2 = crypto.hashTransaction({ ...baseTx, amount: 200 });
        expect(h1).not.toBe(h2);
    });

    test('hashTransaction: trả về 64 hex chars (SHA-256)', () => {
        const h = crypto.hashTransaction(baseTx);
        expect(h).toMatch(/^[0-9a-f]{64}$/);
    });

    // ─── signTransaction + verifyTransaction ────────────────────────────────────

    test('sign-verify roundtrip: verify true với đúng signature', () => {
        const tx = { ...baseTx };
        tx.hash = crypto.hashTransaction(tx);
        tx.signature = crypto.signTransaction(tx, keyPair.privateKey);

        const valid = crypto.verifyTransaction(tx, tx.signature, keyPair.publicKey);
        expect(valid).toBe(true);
    });

    test('sign-verify roundtrip: verify false với sai public key', () => {
        const tx = { ...baseTx };
        tx.hash = crypto.hashTransaction(tx);
        tx.signature = crypto.signTransaction(tx, keyPair.privateKey);

        const otherKeyPair = crypto.generateKeyPair();
        const valid = crypto.verifyTransaction(tx, tx.signature, otherKeyPair.publicKey);
        expect(valid).toBe(false);
    });

    test('sign-verify: tampered content → verify false', () => {
        const tx = { ...baseTx };
        tx.hash = crypto.hashTransaction(tx);
        tx.signature = crypto.signTransaction(tx, keyPair.privateKey);

        // Giả sử attacker thay đổi amount sau khi ký
        const tamperedTx = { ...tx, amount: 9999 };
        tamperedTx.hash = crypto.hashTransaction(tamperedTx); // re-hash → khác hash ban đầu

        // Verify với hash mới → signature cũ không còn valid
        const valid = crypto.verifyTransaction(tamperedTx, tx.signature, keyPair.publicKey);
        expect(valid).toBe(false);
    });

    test('signTransaction fallback: không cần tx.hash trước nếu chưa có', () => {
        // signTransaction tự tính hash nếu tx.hash chưa có
        const tx = { ...baseTx };
        // KHÔNG set tx.hash trước
        const sig = crypto.signTransaction(tx, keyPair.privateKey);

        // Verify: cần set hash để verifyTransaction biết hash gì
        tx.hash = crypto.hashTransaction(tx);
        const valid = crypto.verifyTransaction(tx, sig, keyPair.publicKey);
        expect(valid).toBe(true);
    });

    // ─── Stealth TX – cùng hash structure ───────────────────────────────────────

    test('stealth TX: hashTransaction không include ephemeralPubKey', () => {
        const normalTx = { from: 'addrA', to: 'addrB', amount: 50, timestamp: 2000 };
        const stealthTx = {
            from: 'addrA', to: 'ota02abc...', amount: 50, timestamp: 2000,
            isAnonymous: true, ephemeralPubKey: 'ephKey123'
        };

        // Hash chỉ dựa trên {from,to,amount,timestamp} → khác vì to khác
        const h1 = crypto.hashTransaction(normalTx);
        const h2 = crypto.hashTransaction(stealthTx);
        expect(h1).not.toBe(h2); // khác vì tx.to khác

        // Nhưng ephemeralPubKey không ảnh hưởng hash (chỉ tx.to mới quan trọng)
        const stealthTxNoEph = { from: 'addrA', to: 'ota02abc...', amount: 50, timestamp: 2000 };
        expect(crypto.hashTransaction(stealthTx)).toBe(crypto.hashTransaction(stealthTxNoEph));
    });
});
