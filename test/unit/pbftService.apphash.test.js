'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const PBFTService = require('../../src/consensus/pbftService');

function makeCryptoStub() {
    // 2026-10-17: PBFTService mặc định ở strict signature mode (thiếu pubkey/chữ ký → reject).
    // Các test trong file này truyền requireSignatures:false và senderPubKey=null để bỏ qua
    // bước xác thực, tập trung đúng vào nhánh appHash. Xác thực được test riêng trong
    // pbftService.security.test.js với khóa ECDSA thật.
    return {};
}

// 2026-10-17 (B1): lastAppHash nằm TRONG khối (tham gia computeBlockHash) và blockHash phải khớp nội dung
// khối (backup kiểm tra hash trước khi đọc lastAppHash) — helper dựng PRE-PREPARE nhất quán.
const { computeBlockHash } = require('../../src/utils/blockHash');
function prePrepare({ sequence, index, lastAppHash, senderId = '1' }) {
    const block = { index, transactions: [], contractResults: [], lastAppHash };
    return { type: 'PRE-PREPARE', view: 0, sequence, blockHash: computeBlockHash(block), block, senderId, signature: null };
}

test('backup PHẢI reject PRE-PREPARE khi lastAppHash khác local appHash', async () => {
    const fakeBlockchain = { blocks: [{ index: 4, appHash: 'REAL_HASH_ABC' }] };
    const fakeExec = {
        // giả lập ExecutionEngine: processProposal luôn valid, không quan trọng
        // vì ta test guard appHash, guard này chạy TRƯỚC processProposal.
        processProposal: async () => ({ valid: true, contractResults: [] }),
    };

    const svc = new PBFTService({
        nodeId: '2',
        cryptoService: makeCryptoStub(),
        totalNodes: 4,
        blockchain: fakeBlockchain,     // ← input mà guard cần
        executionInterface: fakeExec,
        requireSignatures: false,
    });

    const result = await svc.onPrePrepare(
        prePrepare({ sequence: 5, index: 5, lastAppHash: 'CORRUPTED_HASH_XYZ' }),   // ← khác REAL_HASH_ABC
        null, null);

    assert.equal(result.accepted, false);
    assert.equal(result.reason, 'APPHASH_DIVERGENCE');
});

test('REJECT do appHash divergence PHẢI tự cast 1 phiếu VIEW-CHANGE ngay, không chờ watchdog', async () => {
    const fakeBlockchain = { blocks: [{ index: 4, appHash: 'REAL_HASH_ABC' }] };
    const fakeExec = { processProposal: async () => ({ valid: true, contractResults: [] }) };
    const sentMessages = [];

    const svc = new PBFTService({
        nodeId: '2', cryptoService: makeCryptoStub(), totalNodes: 4,
        blockchain: fakeBlockchain, executionInterface: fakeExec,
        requireSignatures: false,
    });
    svc.setCallbacks({ onSendMessage: (msg) => sentMessages.push(msg) });

    await svc.onPrePrepare(prePrepare({ sequence: 6, index: 5, lastAppHash: 'CORRUPTED_HASH_XYZ' }), null, null);

    // Phải có 1 VIEW-CHANGE message được gửi đi ngay lập tức, không chờ timer/watchdog.
    const vc = sentMessages.find(m => m.type === 'VIEW-CHANGE');
    assert.ok(vc, 'expected a VIEW-CHANGE message to be sent immediately after reject');
    assert.equal(vc.newView, 1);

    // Node tự cộng phiếu của chính mình -> 1/3 vote cho view 1 (chưa đủ quorum).
    assert.equal(svc.viewChangeVotes.get(1)?.size, 1);
    assert.equal(svc.view, 0, 'view CHƯA được đổi khi mới có 1/3 phiếu — đúng an toàn BFT');
});

test('AN TOÀN BFT: 1 node Byzantine tự vu oan Primary lành mạnh KHÔNG đủ để ép đổi view', async () => {
    // Mô phỏng đúng kịch bản "node lỗi là backup": chính node đang gọi lại là
    // node có appHash cục bộ SAI (do chính nó bị hỏng), Primary thực ra lành mạnh.
    // Node Byzantine vẫn sẽ reject + cast 1 phiếu VIEW-CHANGE (nó không tự biết
    // mình mới là bên sai) — nhưng 1/3 phiếu không đủ 2f+1=3 nên view KHÔNG đổi.
    const fakeBlockchain = { blocks: [{ index: 4, appHash: 'CORRUPTED_LOCAL_HASH' }] };
    const fakeExec = { processProposal: async () => ({ valid: true, contractResults: [] }) };

    // 2026-10-17: node Byzantine là backup '3'; PRE-PREPARE đến từ Primary đúng của view 0 ('1').
    // (Bản cũ để node '1' nhận PRE-PREPARE từ '2', nhưng '2' không phải Primary của view 0 —
    // nay PRE-PREPARE từ non-primary bị từ chối trước cả bước kiểm tra appHash.)
    const svc = new PBFTService({
        nodeId: '3', cryptoService: makeCryptoStub(), totalNodes: 4,
        blockchain: fakeBlockchain, executionInterface: fakeExec,
        requireSignatures: false,
    });

    await svc.onPrePrepare(
        prePrepare({ sequence: 6, index: 5, lastAppHash: 'REAL_HASH_FROM_HONEST_PRIMARY' }),   // Primary lành mạnh, khác local hỏng
        null, null);

    assert.equal(svc.viewChangeVotes.get(1)?.size, 1);
    assert.equal(svc.view, 0, 'chỉ 1 phiếu (chính node Byzantine) — chưa đủ quorum, view giữ nguyên');
});

test('backup PHẢI accept khi lastAppHash khớp local appHash', async () => {
    const fakeBlockchain = { blocks: [{ index: 4, appHash: 'REAL_HASH_ABC' }] };
    const fakeExec = {
        processProposal: async () => ({ valid: true, contractResults: [] }),
    };

    const svc = new PBFTService({
        nodeId: '2',
        cryptoService: makeCryptoStub(),
        totalNodes: 4,
        blockchain: fakeBlockchain,
        executionInterface: fakeExec,
        requireSignatures: false,
    });

    const result = await svc.onPrePrepare(
        prePrepare({ sequence: 5, index: 5, lastAppHash: 'REAL_HASH_ABC' }),   // ← khớp
        null, null);

    assert.equal(result.accepted, true);
});

test('REGRESSION GUARD: nếu quên inject blockchain, guard appHash phải KHÔNG BAO GIỜ silent-pass', () => {
    // Test này cố tình lặp lại chính xác bug vừa sửa (blockchain: null mặc định).
    // Nếu ai đó lỡ xoá `blockchain: this.blockchain` ở pbftNode.js trong tương lai,
    // test bên dưới KHÔNG tự phát hiện được bug đó (vì gọi trực tiếp PBFTService,
    // không qua pbftNode.js) — đây CHỈ LÀ tài liệu hoá lại hành vi khi blockchain=null,
    // để ai đọc test hiểu rõ hệ quả, không phải bài test bảo vệ chỗ wiring.
    const svc = new PBFTService({
        nodeId: '2', cryptoService: makeCryptoStub(), totalNodes: 4,
        // KHÔNG truyền blockchain -> mặc định null, y hệt bug cũ
    });
    assert.equal(svc.blockchain, null,
        'Nếu dòng này fail, nghĩa là default của PBFTService đã đổi — cập nhật lại test.');
});

test('REGRESSION GUARD 2026-08-30: weightSnapshot RỖNG ({}) phải fallback equal-weight, không phải weight=0 cho mọi node', () => {
    // Tái hiện đúng bug "endless view-change" phát hiện sau khi bật cooperationService:
    // computeWeightsAtHeight() trả về {} (object rỗng, KHÔNG PHẢI null) khi
    // BatteryStateStore.ownerIndex rỗng — đúng trạng thái mặc định của MỌI cluster
    // PBFT thuần chưa từng mint/rent battery nào (như bộ test C4/appHash-divergence).
    // {} là truthy trong JS nên guard `!block?.weightSnapshot` KHÔNG bắt được case này,
    // khiến _getWeightFromBlock rơi xuống `snapshot[nodeId] ?? 0.0` = 0.0 cho MỌI node
    // → weightSum luôn 0.000 → PREPARE/COMMIT không bao giờ đạt threshold → block
    // không bao giờ tiến triển quá #1, dù cluster hoàn toàn khoẻ mạnh.
    const svc = new PBFTService({
        nodeId: '2', cryptoService: makeCryptoStub(), totalNodes: 4,
    });

    const blockWithEmptySnapshot = { index: 5, weightSnapshot: {} };
    const w = svc._getWeightFromBlock(blockWithEmptySnapshot, '3');
    assert.equal(w, 0.25,
        'weightSnapshot={} (chưa có owner nào) phải fallback equal-weight 1/4, không phải 0.0');

    // Case đối chứng: snapshot CÓ dữ liệu nhưng thiếu đúng 1 node — node đó PHẢI
    // vẫn nhận 0.0 như thiết kế gốc (không fallback), vì đây là hành vi weighted
    // PoC-BFT có chủ đích (node chưa từng cooperate thì vote nhẹ hơn), khác hẳn
    // case "chưa ai từng cooperate" ở trên.
    const blockWithPartialSnapshot = { index: 6, weightSnapshot: { '1': 0.5, '2': 0.5 } };
    assert.equal(svc._getWeightFromBlock(blockWithPartialSnapshot, '3'), 0.0,
        'node KHÔNG có trong snapshot không-rỗng vẫn phải nhận 0.0, đây là hành vi weighted có chủ đích');
});
