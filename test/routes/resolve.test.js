const express = require('express');
const request = require('supertest');
const resolveRoute = require('../../src/routes/resolve');

describe('GET /resolve', () => {
  let app, blockchain, nodes, fetchMock;

  beforeEach(() => {
    blockchain = { blocks: [{ data: 'genesis' }] };
    nodes = [];
    fetchMock = jest.fn();
    app = express();
    app.use(resolveRoute(blockchain, nodes, fetchMock));
  });

  test('Không có node nào thì trả về blockchain hiện tại', async () => {
    const res = await request(app).get('/resolve');
    // Chỉ kiểm tra số lượng block trong response
    expect(res.body.blocks.length).toBe(1);
  });

//   test('Node trả về blockchain dài hơn thì cập nhật', async () => {
//     nodes.push({ url: 'http://node1' });
//     fetchMock.mockResolvedValueOnce({
//       json: async () => ({ blocks: [{}, {}, {}] }),
//       ok: true
//     });
//     const res = await request(app).get('/resolve');
//     // Chỉ kiểm tra số lượng block trong response
//     expect(res.body.blocks.length).toBe(3);
//   });

  test('Node trả về dữ liệu không hợp lệ sẽ bị bỏ qua', async () => {
    nodes.push({ url: 'http://node1' });
    fetchMock.mockResolvedValueOnce({
      json: async () => ({}),
      ok: true
    });
    const res = await request(app).get('/resolve');
    expect(res.body).toEqual(blockchain);
  });

  test('Node không kết nối được sẽ bị bỏ qua', async () => {
    nodes.push({ url: 'http://node1' });
    fetchMock.mockRejectedValueOnce(new Error('Network error'));
    const res = await request(app).get('/resolve');
    expect(res.body).toEqual(blockchain);
  });
});
