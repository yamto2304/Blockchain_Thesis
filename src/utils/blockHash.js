'use strict';

/**
 * Shared PBFT block hash utility.
 *
 * Đây là single source of truth cho việc tính SHA-256 digest của một PBFT block.
 * Cả PBFTService (ký/verify consensus messages) và Blockchain (validatePeerBlocksPBFT)
 * đều phải dùng hàm này để đảm bảo nhất quán.
 *
 * Lưu ý:
 *   - CHỈ dùng cho PBFT blocks (index > 0).
 *   - Genesis block (index = 0) vẫn dùng generateHash() (PoW path) vì không có PBFT fields.
 *   - Field order trong JSON.stringify phải giữ cố định — thay đổi thứ tự sẽ
 *     tạo ra hash khác và phá vỡ signature verification toàn bộ mạng.
 *
 * v3.1 (D1, 2026-11-02): thêm canonicalJSON() — dạng tuần tự hóa chuẩn tắc dùng cho appHash
 *   (ExecutionEngine._computeStateRoot) và để L3 loại giá trị không chuẩn tắc được trước khi bỏ phiếu
 *   (SmartContractEngine.execute). Đặt ở đây, không tạo module mới, để giữ số module và số cạnh liên tầng.
 *   computeBlockHash KHÔNG đổi (vẫn JSON.stringify theo thứ tự trường cố định).
 *
 * @module utils/blockHash
 */

const crypto = require('crypto');

/**
 * Tính SHA-256 digest của PBFT block data.
 *
 * Fields được hash (theo thứ tự cố định) — 8 trường:
 *   index, previousHash, merkleRoot, timestamp, transactions,
 *   contractResults, lastAppHash, evidence
 *
 * v2.3: weightSnapshot + weightSnapshotHeight tham gia vào hash để đảm bảo
 *   mọi validator dùng cùng bảng weight khi tính quorum (PoC-BFT).
 * v3.1 (D2, 2026-10-25): bỏ weightSnapshot + weightSnapshotHeight khỏi hash và khỏi khối — PoC-BFT tách khỏi
 *   luồng đồng thuận. Bật lại PoC-BFT thì phải đưa hai trường trở lại đây (trước contractResults, giữ thứ tự cũ),
 *   nếu không khối sẽ mang trường không được băm.
 * v2.3.1: contractResults tham gia vào hash — đảm bảo mọi validator
 *   đều independently verify contract output trước khi vote PREPARE.
 *   Nếu Primary tính sai contract output, hash sẽ không khớp với kết quả
 *   backup tự tính → backup reject tại onPrePrepare().
 *
 * contractResults được normalize trước khi hash: chỉ lấy
 * { txHash, stateChange, events } theo thứ tự cố định, bỏ metadata thừa.
 *
 * @param {Object} block
 * @param {number}   block.index
 * @param {string}   block.previousHash
 * @param {string}   [block.merkleRoot]
 * @param {number}   block.timestamp
 * @param {Array}    block.transactions
 * @param {Array|null}  [block.contractResults]       - contract outputs, tham gia hash từ v2.3.1
 * @returns {string} hex digest (64 chars)
 */
function computeBlockHash(block) {
    // Normalize contractResults: chỉ lấy các fields xác định, đảm bảo deterministic
    const contractResults = (block.contractResults ?? []).map(r => ({
        txHash:      r.txHash      ?? null,
        stateChange: r.stateChange ?? null,
        events:      r.events      ?? [],
    }));

    const data = JSON.stringify({
        index:               block.index,
        previousHash:        block.previousHash,
        merkleRoot:          block.merkleRoot ?? '',
        timestamp:           block.timestamp,
        transactions:        block.transactions ?? [],
        contractResults,
        // 2026-10-17 (B1): lastAppHash nằm trong hash → được Primary ký (qua blockHash) và được
        //   2f+1 COMMIT xác nhận. Trước đây chỉ là trường rời của PRE-PREPARE, không được ký →
        //   node trung gian sửa được để backup trung thực vote-out Primary lành mạnh.
        //   Cùng mô hình header.AppHash của Tendermint/CometBFT.
        lastAppHash:         block.lastAppHash ?? null,
        // 2026-10-17 (B2): bằng chứng vi phạm đưa lên chuỗi (xem PBFTService evidence)
        evidence:            block.evidence ?? [],
    });
    return crypto.createHash('sha256').update(data).digest('hex');
}

/**
 * Tuần tự hóa chuẩn tắc (canonical JSON): cùng nội dung → cùng chuỗi, bất kể thứ tự chèn khóa.
 * Based on [paper-main.tex, AppHash Verification Protocol]: "Keys are sorted lexicographically to guarantee
 * a canonical byte sequence independent of insertion order."
 *
 *   - Object thuần: bỏ khóa có giá trị undefined, sắp khóa bằng sort() mặc định (đơn vị mã UTF-16,
 *     không dùng localeCompare để không phụ thuộc locale), chuẩn hóa đệ quy.
 *   - Mảng: giữ thứ tự phần tử; phần tử undefined (kể cả ô trống) → TypeError.
 *   - Số: chỉ nhận số hữu hạn; NaN, ±Infinity → TypeError.
 *   - Kiểu khác (BigInt, hàm, Map, Set, Date, object có prototype riêng) → TypeError kèm đường dẫn khóa.
 *   - Không chèn khoảng trắng.
 *
 * Tự ghép chuỗi thay vì dựng object đã sắp rồi JSON.stringify: object JS luôn xếp khóa dạng số nguyên
 * ("9", "10") lên trước theo thứ tự số, lệch với thứ tự UTF-16.
 *
 * @param {*} value
 * @param {string} [path='$'] - đường dẫn khóa, chỉ dùng cho thông báo lỗi
 * @returns {string}
 * @throws {TypeError}
 */
function canonicalJSON(value, path = '$') {
    if (value === null || typeof value === 'boolean' || typeof value === 'string') {
        return JSON.stringify(value);
    }
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) throw new TypeError(`canonicalJSON: non-finite number at ${path}`);
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        const parts = [];
        for (let i = 0; i < value.length; i++) {
            if (value[i] === undefined) throw new TypeError(`canonicalJSON: undefined at ${path}[${i}]`);
            parts.push(canonicalJSON(value[i], `${path}[${i}]`));
        }
        return '[' + parts.join(',') + ']';
    }
    const proto = (typeof value === 'object') ? Object.getPrototypeOf(value) : undefined;
    if (proto === Object.prototype || proto === null) {
        const keys = Object.keys(value).filter(k => value[k] !== undefined).sort();
        return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJSON(value[k], `${path}.${k}`)).join(',') + '}';
    }
    throw new TypeError(`canonicalJSON: unsupported type at ${path}`);
}

module.exports = { computeBlockHash, canonicalJSON };
