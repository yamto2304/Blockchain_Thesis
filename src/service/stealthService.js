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
 *     OTA = Hash(sharedSecret) × G + P  (one-time address)
 *     ephemeral_pubkey R = r × G        (công khai trong TX)
 *     TX = { to: OTA, ephemeralPubKey: R, isAnonymous: true }
 *
 *   Alice scan blockchain tìm TX của mình:
 *     shared_secret' = s × R            (= s × r × G = r × s × G ✓)
 *     candidate = Hash(sharedSecret') × G + P
 *     nếu candidate === TX.to → TX này là của Alice
 *
 *   Alice spend TX:
 *     one_time_privkey = Hash(sharedSecret) + p  (mod n)
 *
 * Tài liệu: Bashir (2023) "Mastering Blockchain" Ch.18; Monero whitepaper (van Saberhagen, 2013)
 *
 * @module StealthService
 * @requires @noble/secp256k1 v1.7.1 (CommonJS compatible)
 */

const secp = require('@noble/secp256k1');
const crypto = require('crypto');
const { logInfo, logError } = require('../utils/logger');

/**
 * Hash bytes → scalar BigInt (mod secp256k1 order n).
 * Dùng để chuyển shared_secret thành scalar rồi nhân với G.
 * @param {Uint8Array} bytes
 * @returns {bigint}
 */
function hashToScalar(bytes) {
    const hash = crypto.createHash('sha256').update(bytes).digest();
    const n = secp.CURVE.n;
    return BigInt('0x' + Buffer.from(hash).toString('hex')) % n;
}

/**
 * Chuyển hex string → Uint8Array
 * @param {string} hex
 * @returns {Uint8Array}
 */
function hexToBytes(hex) {
    return Uint8Array.from(Buffer.from(hex, 'hex'));
}

/**
 * Chuyển Uint8Array → hex string
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function bytesToHex(bytes) {
    return Buffer.from(bytes).toString('hex');
}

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
        const scanPrivKey = secp.utils.randomPrivateKey();
        const spendPrivKey = secp.utils.randomPrivateKey();

        const scanPubKey = secp.getPublicKey(scanPrivKey, true);   // compressed
        const spendPubKey = secp.getPublicKey(spendPrivKey, true);

        return {
            scanPrivKey: bytesToHex(scanPrivKey),
            scanPubKey: bytesToHex(scanPubKey),
            spendPrivKey: bytesToHex(spendPrivKey),
            spendPubKey: bytesToHex(spendPubKey)
        };
    }

    // ════════════════════════════════════════════════════════════════════
    // OTA Generation (Sender / Bob's side)
    // ════════════════════════════════════════════════════════════════════

    /**
     * Bob tạo One-Time Address (OTA) cho Alice.
     *
     * Steps:
     *   1. Generate ephemeral key r (random scalar)
     *   2. R = r × G  (ephemeral public key, đính kèm vào TX)
     *   3. shared_secret = r × scanPubKey (ECDH)
     *   4. OTA = Hash(shared_secret) × G + spendPubKey
     *
     * @param {string} scanPubKeyHex  - Alice's scan public key (hex, compressed)
     * @param {string} spendPubKeyHex - Alice's spend public key (hex, compressed)
     * @returns {{ oneTimeAddress: string, ephemeralPubKey: string }}
     *
     * @throws {Error} Nếu keys không hợp lệ
     */
    static generateOTA(scanPubKeyHex, spendPubKeyHex) {
        try {
            // Step 1: ephemeral private key r
            const r = secp.utils.randomPrivateKey();

            // Step 2: R = r × G (publish trong TX)
            const R = secp.getPublicKey(r, true); // compressed, 33 bytes

            // Step 3: shared_secret = r × S (S = scanPubKey)
            // getSharedSecret(privKey, pubKey) = ECDH → privKey × pubKey
            const sharedSecretRaw = secp.getSharedSecret(r, hexToBytes(scanPubKeyHex));
            // sharedSecretRaw = 65 bytes (uncompressed) hoặc 33 bytes (compressed)
            // Bỏ prefix byte (04 hoặc 02/03), lấy x-coordinate để hash
            const sharedSecretBytes = sharedSecretRaw.slice(1); // bỏ prefix

            // Step 4: OTA = Hash(shared_secret) × G + P (P = spendPubKey)
            // Hash(shared_secret) là scalar t
            const t = hashToScalar(sharedSecretBytes);

            // t × G = EC point
            const tG = secp.Point.fromPrivateKey(t);

            // P = spendPubKey as EC point
            const P = secp.Point.fromHex(spendPubKeyHex);

            // OTA = tG + P
            const OTA = tG.add(P);

            return {
                oneTimeAddress: OTA.toHex(true),  // compressed hex
                ephemeralPubKey: bytesToHex(R)    // R công khai trong TX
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
     *   shared_secret' = s × R  (s = scanPrivKey, R = ephemeralPubKey từ TX)
     *   candidate_OTA  = Hash(shared_secret') × G + P
     *   Nếu candidate_OTA === TX.to → TX này là của Alice!
     *
     * @param {Object} blockchain             - Blockchain instance (có .blocks array)
     * @param {string} scanPrivKeyHex         - Alice's scan private key (hex)
     * @param {string} spendPubKeyHex         - Alice's spend public key (hex)
     * @returns {Array<Object>} - Danh sách TX tìm được, kèm blockIndex và blockHash
     */
    static scanTransactions(blockchain, scanPrivKeyHex, spendPubKeyHex) {
        const found = [];
        const s = hexToBytes(scanPrivKeyHex);
        const P = secp.Point.fromHex(spendPubKeyHex);

        for (const block of blockchain.blocks) {
            if (!Array.isArray(block.transactions)) continue;
            for (const tx of block.transactions) {
                if (!tx.isAnonymous || !tx.ephemeralPubKey) continue; // skip regular TXs

                try {
                    // R = ephemeral public key từ TX
                    const R = hexToBytes(tx.ephemeralPubKey);

                    // shared_secret' = s × R
                    const sharedSecretRaw = secp.getSharedSecret(s, R);
                    const sharedSecretBytes = sharedSecretRaw.slice(1);

                    // candidate_OTA = Hash(shared_secret') × G + P
                    const t = hashToScalar(sharedSecretBytes);
                    const tG = secp.Point.fromPrivateKey(t);
                    const candidateOTA = tG.add(P).toHex(true);

                    if (candidateOTA === tx.to) {
                        found.push({
                            ...tx,
                            blockIndex: block.index,
                            blockHash: block.hash
                        });
                    }
                } catch (err) {
                    // skip TX với key lỗi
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
     * Formula: one_time_privkey = t + p  (mod n)
     *   t = Hash(shared_secret)  (scalar)
     *   p = spendPrivKey          (scalar)
     *
     * Verify: t×G + p×G = (t+p)×G = OTA_privkey × G = OTA ✓
     *
     * @param {string} scanPrivKeyHex   - Alice's scan private key
     * @param {string} ephemeralPubKeyHex - R từ TX
     * @param {string} spendPrivKeyHex  - Alice's spend private key
     * @returns {{ oneTimePrivKey: string, oneTimeAddress: string }}
     */
    static deriveOneTimePrivKey(scanPrivKeyHex, ephemeralPubKeyHex, spendPrivKeyHex) {
        try {
            const s = hexToBytes(scanPrivKeyHex);
            const R = hexToBytes(ephemeralPubKeyHex);
            const p = hexToBytes(spendPrivKeyHex);

            // shared_secret = s × R
            const sharedSecretRaw = secp.getSharedSecret(s, R);
            const sharedSecretBytes = sharedSecretRaw.slice(1);

            // t = Hash(shared_secret)
            const t = hashToScalar(sharedSecretBytes);

            // one_time_privkey = (t + p) mod n
            const n = secp.CURVE.n;
            const pBig = BigInt('0x' + Buffer.from(p).toString('hex'));
            const oneTimePrivScalar = (t + pBig) % n;

            // Chuyển thành 32-byte hex (pad nếu cần)
            const oneTimePrivHex = oneTimePrivScalar.toString(16).padStart(64, '0');

            // oneTimeAddress = oneTimePrivKey × G
            const oneTimeAddr = secp.getPublicKey(hexToBytes(oneTimePrivHex), true);

            return {
                oneTimePrivKey: oneTimePrivHex,
                oneTimeAddress: bytesToHex(oneTimeAddr)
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
            from: fromAddress,
            to: oneTimeAddress,
            amount,
            timestamp: Date.now(),
            isAnonymous: true,
            ephemeralPubKey,
            signature: null,    // Phải sign sau khi tạo
            hash: null          // Phải hash sau khi sign
        };
    }
}

module.exports = StealthService;
