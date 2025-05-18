const Block = require('../src/block')
const { getMerkleProof, verifyMerkleProof } = require('../src/merkle')

describe('Block Merkle Root', () => {
  test('Merkle root của block rỗng phải là chuỗi rỗng', () => {
    const block = new Block()
    expect(block.merkleRoot).toBe('')
  })

  test('Merkle root thay đổi khi thêm transaction', () => {
    const block = new Block()
    block.addTransaction({from: 'A', to: 'B', amount: 10})
    const root1 = block.merkleRoot
    expect(root1).not.toBe('')
    block.addTransaction({from: 'B', to: 'C', amount: 5})
    const root2 = block.merkleRoot
    expect(root2).not.toBe(root1)
  })

  test('Merkle root giống nhau với cùng dữ liệu transaction', () => {
    const block1 = new Block()
    const block2 = new Block()
    const txs = [
      {from: 'A', to: 'B', amount: 10},
      {from: 'B', to: 'C', amount: 5}
    ]
    block1.setTransactions([...txs])
    block2.setTransactions([...txs])
    expect(block1.merkleRoot).toBe(block2.merkleRoot)
  })

  test('Transaction có trong block xác thực Merkle proof đúng', () => {
    const txs = [
      {from: 'A', to: 'B', amount: 10},
      {from: 'B', to: 'C', amount: 5},
      {from: 'C', to: 'D', amount: 3},
      {from: 'D', to: 'E', amount: 2}
    ]
    const block = new Block()
    block.setTransactions([...txs])

    // Lấy proof cho transaction thứ 2 (index = 1)
    const proof = getMerkleProof(block.transactions, 1)
    const result = verifyMerkleProof(block.transactions[1], proof, block.merkleRoot)
    expect(result).toBe(true)
  })

  test('Transaction không có trong block xác thực Merkle proof sai', () => {
    const txs = [
      {from: 'A', to: 'B', amount: 10},
      {from: 'B', to: 'C', amount: 5}
    ]
    const block = new Block()
    block.setTransactions([...txs])

    // Tạo proof giả cho transaction không có trong block
    const fakeTx = {from: 'X', to: 'Y', amount: 99}
    const proof = getMerkleProof(block.transactions, 0) // proof không liên quan
    const result = verifyMerkleProof(fakeTx, proof, block.merkleRoot)
    expect(result).toBe(false)
  })

  test('getMerkleProof trả về mảng rỗng nếu index không hợp lệ', () => {
    const txs = [
      {from: 'A', to: 'B', amount: 10},
      {from: 'B', to: 'C', amount: 5}
    ]
    const block = new Block()
    block.setTransactions([...txs])
    expect(getMerkleProof(block.transactions, -1)).toEqual([])
    expect(getMerkleProof(block.transactions, 2)).toEqual([])
  })
})
