const test = require('node:test');
const assert = require('node:assert/strict');
const CooperationService = require('../../src/service/cooperationService');

function makeCS() {
	// blockchain giả tối giản — chỉ cần tồn tại để pass constructor guard,
	// electWeightedPrimaryIndex không đụng tới batteryStateStore.
	const fakeBlockchain = { batteryStateStore: null };
	const fakeCrypto = { signMessage: () => null, verifySignature: () => true };
	return new CooperationService({ nodeId: '1', cryptoService: fakeCrypto, blockchain: fakeBlockchain });
}

test('KHÔNG có node nào bị jail -> electWeightedPrimaryIndex PHẢI khớp y hệt round-robin gốc (view % n)', () => {
	const cs = makeCS();
	const validators = ['1', '2', '3', '4'];
	for (let view = 0; view < 12; view++) {
		const idx = cs.electWeightedPrimaryIndex(validators, view, () => false);
		assert.strictEqual(idx, view % 4, `view=${view} phải ra primary index ${view % 4}`);
	}
});

test('Index bị jail PHẢI bị loại khỏi vòng quay Primary, các index khác vẫn xoay vòng bình thường trong phần còn lại', () => {
	const cs = makeCS();
	const validators = ['1', '2', '3', '4'];
	const isJailed = (idx) => idx === 0; // giả lập index0 (node1) đã bị strike đủ ngưỡng

	// view=0 lẽ ra primary=0 (bị jail) -> phải nhảy sang candidate tiếp theo trong pool [1,2,3]
	const idxAtView0 = cs.electWeightedPrimaryIndex(validators, 0, isJailed);
	assert.notStrictEqual(idxAtView0, 0, 'index bị jail không được chọn làm primary');

	// Quét nhiều view liên tiếp: index 0 không bao giờ được chọn trong khi đang bị jail
	for (let view = 0; view < 20; view++) {
		const idx = cs.electWeightedPrimaryIndex(validators, view, isJailed);
		assert.notStrictEqual(idx, 0, `view=${view}: index bị jail vẫn không được lọt vào vòng quay`);
	}
});

test('FAIL-SAFE: nếu isJailedFn loại bỏ TOÀN BỘ validator, vẫn phải quay lại round-robin đầy đủ (không được treo liveness)', () => {
	const cs = makeCS();
	const validators = ['1', '2', '3', '4'];
	const jailAll = () => true;

	for (let view = 0; view < 8; view++) {
		const idx = cs.electWeightedPrimaryIndex(validators, view, jailAll);
		assert.strictEqual(idx, view % 4, 'fail-safe phải trả về round-robin đầy đủ khi mọi index đều bị jail');
	}
});

test('electWeightedPrimaryIndex là HÀM THUẦN (pure): cùng input (view, isJailedFn cùng logic) luôn ra cùng kết quả — bắt buộc cho đồng thuận BFT', () => {
	const csNodeA = makeCS();
	const csNodeB = makeCS(); // mô phỏng 2 node khác nhau tự tính độc lập
	const validators = ['1', '2', '3', '4'];
	const isJailed = (idx) => idx === 2; // cả 2 "node" đều đã thấy cùng 1 quorum strike y hệt

	for (let view = 0; view < 15; view++) {
		const a = csNodeA.electWeightedPrimaryIndex(validators, view, isJailed);
		const b = csNodeB.electWeightedPrimaryIndex(validators, view, isJailed);
		assert.strictEqual(a, b, `view=${view}: 2 node độc lập phải bầu ra CÙNG 1 primary`);
	}
});

test('_computeReliabilityScore dùng strikeCountProvider khi đã gắn, thay vì hằng số 1.0 cũ', () => {
	const cs = makeCS();
	// Chưa gắn provider -> hành vi cũ giữ nguyên
	assert.strictEqual(cs._computeReliabilityScore('1'), 1.0);

	cs.setStrikeCountProvider((nodeId) => (nodeId === '1' ? 2 : 0));
	assert.strictEqual(cs._computeReliabilityScore('1'), 0, '2 strike -> reliability = 0');
	assert.strictEqual(cs._computeReliabilityScore('2'), 1.0, 'node không có strike -> reliability = 1.0');
});
