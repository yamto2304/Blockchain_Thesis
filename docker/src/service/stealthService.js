'use strict';

/**
 * StealthService – Stealth Address (ECDH-based One-Time Address) cho Anonymous TX.
 *
 * Cơ chế ECDH Stealth Address (từng bước):
 *
 *   Alice publish Stealth Address:
 *     scan_key_pair  = (s, S=s×G)
 *     spend_key_pair = (p, P=p×G)
 *
 *   Bob gửi TX cho Alice (không cần biết real address):
 *     r = random ephemeral scalar
 *     shared_secret = r × S             (ECDH: chỉ Bob & Alice tính được)
 *     OTA = Hash(sharedSecret) × G + P  (one-time address via pointAddScalar)
 *     ephemeral_pubkey R = r × G        (công khai trong TX)
 *     TX = { to: OTA, ephemeralPubKey: R, isAnonymous: true }
 *
 *   Alice scan blockchain tìm TX của mình:
 *     shared_secret' = s × R            (= s × r × G = r × s × G ✓)
 *     candidate = Hash(sharedSecret') × G + P
 *     nếu candidate === TX.to → TX này là của Alice
 *
 *   Alice spend TX:
 *     one_time_privkey = Hash(sharedSecret) + p  (mod n, via privateAdd)
 *
 * Thư viện: tiny-secp256k1 (WebAssembly, ~5–10× nhanh hơn Pure JS)
 * Tài liệu: Bashir (2023) "Mastering Blockchain" Ch.18; Monero whitepaper (van Saberhagen, 2013)
 *
 * @module StealthService
 * @requires tiny-secp256k1 (WebAssembly binding)
 * @requires crypto (Node.js built-in, SHA-256)
 */

const ecc    = require('tiny-secp256k1');
const crypto = require('crypto');
const { logInfo, logError } = require('../utils/logger');

// ─── Helpers ──────────────────────────────────────────────────────────────────

function hexToBytes(hex) {
    return Buffer.from(hex, 'hex');
}

function bytesToHex(bytes) {
    return Buffer.from(bytes).toString('hex');
}

/**
 * Generate a cryptographically valid secp256k1 private key.
 * crypto.randomBytes(32) can produce 0x00 or values >= n (~2^-128 probability);
 * ecc.isPrivate() rejects those, so we retry until valid.
 * @returns {Buffer} 32-byte valid private key
 */
function generateValidPrivKey() {
    let key;
    do { key = crypto.randomBytes(32); } while (!ecc.isPrivate(key));
    return key;
}

/**
 * ECDH shared secret: privKey × pubKeyPoint → x-coordinate bytes (32 bytes).
 * tiny-secp256k1: pointMultiply(pubKey, privKey) = privKey × pubKey.
 * Returns the 32-byte x-coordinate (prefix byte stripped).
 * @param {Buffer} privKeyBuf  32-byte private key
 * @param {Buffer} pubKeyBuf   33-byte compressed public key
 * @returns {Buffer} 32-byte shared secret (x-coordinate)
 */
function ecdh(privKeyBuf, pubKeyBuf) {
    const result = ecc.pointMultiply(pubKeyBuf, privKeyBuf, true);
    // null = point at infinity — theoretically possible with adversarial keys
    if (!result) throw new Error('ECDH: point at infinity — invalid key pair');
    return Buffer.from(result).subarray(1);
}

/**
 * SHA-256 hash of sharedSecret bytes → 32-byte digest (used as scalar for pointAddScalar).
 * @param {Buffer} sharedBytes  32-byte x-coordinate
 * @returns {Buffer} 32-byte hash digest
 */
function hashSharedSecret(sharedBytes) {
    return crypto.createHash('sha256').update(sharedBytes).digest();
}

// ─── StealthService ───────────────────────────────────────────────────────────

class StealthService {
    // ════════════════════════════════════════════════════════════════════
    // Wallet Generation
    // ════════════════════════════════════════════════════════════════════

    /**
     * Tạo một Stealth Wallet với 2 key pairs (scan key + spend key).
     *
     * Format trả về:
     * {
     *   scanPrivKey:  hex string (32 bytes)  ← Alice giữ bí mật, dùng để SCAN
     *   scanPubKey:   hex string (33 bytes compressed) ← Alice publish
     *   spendPrivKey: hex string (32 bytes)  ← Alice giữ bí mật, dùng để SPEND
     *   spendPubKey:  hex string (33 bytes compressed) ← Alice publish
     * }
     *
     * @returns {Object} stealth wallet
     */
    static generateStealthWallet() {
        const scanPrivKey  = generateValidPrivKey();
        const spendPrivKey = generateValidPrivKey();

        const scanPubKey  = ecc.pointFromScalar(scanPrivKey, true);
        const spendPubKey = ecc.pointFromScalar(spendPrivKey, true);
        if (!scanPubKey || !spendPubKey) throw new Error('generateStealthWallet: pointFromScalar returned null');

        return {
            scanPrivKey:  bytesToHex(scanPrivKey),
            scanPubKey:   bytesToHex(scanPubKey),
            spendPrivKey: bytesToHex(spendPrivKey),
            spendPubKey:  bytesToHex(spendPubKey),
        };
    }

    // ════════════════════════════════════════════════════════════════════
    // OTA Generation (Sender / Bob's side)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Bob tạo One-Time Address (OTA) cho Alice.
     *
     * Steps:
     *   1. r = random ephemeral scalar
     *   2. R = r × G  (ephemeral public key, đính kèm vào TX)
     *   3. sharedSecret = r × scanPubKey  (ECDH, x-coord only)
     *   4. t = SHA-256(sharedSecret)
     *   5. OTA = t × G + spendPubKey  (pointAddScalar)
     *
     * @param {string} scanPubKeyHex  - Alice's scan public key (hex, compressed)
     * @param {string} spendPubKeyHex - Alice's spend public key (hex, compressed)
     * @returns {{ oneTimeAddress: string, ephemeralPubKey: string }}
     */
    static generateOTA(scanPubKeyHex, spendPubKeyHex) {
        try {
            const r          = generateValidPrivKey();
            const R          = ecc.pointFromScalar(r, true);
            if (!R) throw new Error('ephemeral pointFromScalar returned null');
            const scanPub    = hexToBytes(scanPubKeyHex);
            const spendPub   = hexToBytes(spendPubKeyHex);
            if (!ecc.isPoint(scanPub))  throw new Error('invalid scanPubKey — not a valid EC point');
            if (!ecc.isPoint(spendPub)) throw new Error('invalid spendPubKey — not a valid EC point');
            const shared     = ecdh(r, scanPub);
            const t          = hashSharedSecret(shared);
            const OTA        = ecc.pointAddScalar(spendPub, t, true);

            return {
                oneTimeAddress:  bytesToHex(OTA),
                ephemeralPubKey: bytesToHex(R),
            };
        } catch (error) {
            logError('[StealthService] generateOTA failed:', error.message);
            throw new Error(`generateOTA failed: ${error.message}`);
        }
    }

    // ════════════════════════════════════════════════════════════════════
    // Scan Transactions (Receiver / Alice's side)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Alice scan toàn bộ blockchain để tìm TX gửi cho mình.
     *
     * Alice tính:
     *   shared' = s × R  (s = scanPrivKey, R = ephemeralPubKey từ TX)
     *   t = SHA-256(shared'.x)
     *   candidate_OTA = t × G + P  (pointAddScalar)
     *   Nếu candidate_OTA === TX.to → TX này là của Alice!
     *
     * @param {Object} blockchain             - Blockchain instance (có .blocks array)
     * @param {string} scanPrivKeyHex         - Alice's scan private key (hex)
     * @param {string} spendPubKeyHex         - Alice's spend public key (hex)
     * @returns {Array<Object>} - Danh sách TX tìm được, kèm blockIndex và blockHash
     */
    static scanTransactions(blockchain, scanPrivKeyHex, spendPubKeyHex) {
        const found    = [];
        const scanPriv = hexToBytes(scanPrivKeyHex);
        const spendPub = hexToBytes(spendPubKeyHex);

        for (const block of blockchain.blocks) {
            if (!Array.isArray(block.transactions)) continue;
            for (const tx of block.transactions) {
                if (!tx.isAnonymous || !tx.ephemeralPubKey) continue;

                try {
                    const R            = hexToBytes(tx.ephemeralPubKey);
                    const shared       = ecdh(scanPriv, R);
                    const t            = hashSharedSecret(shared);
                    const candidateOTA = bytesToHex(ecc.pointAddScalar(spendPub, t, true));

                    if (candidateOTA === tx.to) {
                        found.push({ ...tx, blockIndex: block.index, blockHash: block.hash });
                    }
                } catch (err) {
                    logError(`[StealthService] scan: error on TX ${tx.hash}: ${err.message}`);
                }
            }
        }

        logInfo(`[StealthService] Scan complete: found ${found.length} stealth TX`);
        return found;
    }

    // ════════════════════════════════════════════════════════════════════
    // Derive One-Time Private Key (Alice spends)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Alice derive private key tương ứng với OTA (để spend TX).
     *
     * Formula: one_time_privkey = (t + p) mod n
     *   t = SHA-256(shared_secret)
     *   p = spendPrivKey
     * tiny-secp256k1: privateAdd(p, t) handles mod-n automatically.
     *
     * Verify: t×G + p×G = (t+p)×G = OTA_privkey × G = OTA ✓
     *
     * @param {string} scanPrivKeyHex     - Alice's scan private key
     * @param {string} ephemeralPubKeyHex - R từ TX
     * @param {string} spendPrivKeyHex    - Alice's spend private key
     * @returns {{ oneTimePrivKey: string, oneTimeAddress: string }}
     */
    static deriveOneTimePrivKey(scanPrivKeyHex, ephemeralPubKeyHex, spendPrivKeyHex) {
        try {
            const scanPriv  = hexToBytes(scanPrivKeyHex);
            const R         = hexToBytes(ephemeralPubKeyHex);
            const spendPriv = hexToBytes(spendPrivKeyHex);

            const shared        = ecdh(scanPriv, R);
            const t             = hashSharedSecret(shared);
            // (t + p) mod n — privateAdd returns null if result is invalid scalar
            const oneTimePriv   = ecc.privateAdd(spendPriv, t);
            if (!oneTimePriv) throw new Error('privateAdd result is invalid (zero scalar)');

            const oneTimeAddr = ecc.pointFromScalar(oneTimePriv, true);

            return {
                oneTimePrivKey: bytesToHex(oneTimePriv),
                oneTimeAddress: bytesToHex(oneTimeAddr),
            };
        } catch (error) {
            logError('[StealthService] deriveOneTimePrivKey failed:', error.message);
            throw new Error(`deriveOneTimePrivKey failed: ${error.message}`);
        }
    }

    // ════════════════════════════════════════════════════════════════════
    // Transaction Builder Helper
    // ════════════════════════════════════════════════════════════════════

    /**
     * Tạo Anonymous Transaction object (Stealth TX).
     * Caller vẫn phải sign transaction với appropriate private key.
     *
     * @param {string} fromAddress      - Địa chỉ gửi (regular address)
     * @param {string} scanPubKeyHex    - Receiver's scan public key
     * @param {string} spendPubKeyHex   - Receiver's spend public key
     * @param {number} amount
     * @returns {Object} transaction object với isAnonymous=true
     */
    static buildStealthTransaction(fromAddress, scanPubKeyHex, spendPubKeyHex, amount) {
        const { oneTimeAddress, ephemeralPubKey } = StealthService.generateOTA(scanPubKeyHex, spendPubKeyHex);

        return {
            from:           fromAddress,
            to:             oneTimeAddress,
            amount,
            timestamp:      Date.now(),
            isAnonymous:    true,
            ephemeralPubKey,
            signature:      null,
            hash:           null,
        };
    }
}

module.exports = StealthService;
