# v2.2 – TX Hash/Sign Standard (Hash-Then-Sign)

> **Ngày:** 2026-02-27  
> **Mục tiêu:** Refactor TX hash/signature flow theo chuẩn hash-then-sign (Bitcoin/Ethereum convention).

## Vấn Đề Hiện Tại

Pattern hiện tại là **sign-then-hash** (không chuẩn):
```
signature = ECDSA_sign( JSON.stringify({from,to,amount,timestamp}), privKey )
tx.hash   = SHA-256( {from,to,amount,timestamp,signature} )   ← hash include signature
```

**Vấn đề:**
- `tx.hash` không phải fingerprint thuần của content TX — nó bao gồm cả signature
- `signature` ký trên raw JSON string, không phải trên hash → không phải standard ECDSA-over-hash
- Nếu re-compute hash sau khi đổi bất kỳ field nào, signature vẫn valid (wrong semantic)

## Chuẩn Mới (Hash-Then-Sign)

```
tx.hash   = SHA-256( {from,to,amount,timestamp} )  ← content hash, stable
signature = ECDSA_sign( tx.hash, privKey )           ← sign trên hash
```

## Tasks

- [x] **T1**: Tạo `requirement/v2.2/task.md`
- [x] **T2**: Sửa `cryptoService.js`:
  - [x] `hashTransaction()` — bỏ `signature` ra khỏi hash input
  - [x] `signTransaction()` — sign trên `tx.hash` (pre-computed)
  - [x] `verifyTransaction()` — verify trên `tx.hash`
- [x] **T3**: Sửa `walletService.js` `createSignedTransaction()`:
  - [x] Hash trước: `tx.hash = cryptoService.hashTransaction(tx)`
  - [x] Sau đó sign: `tx.signature = cryptoService.signTransaction(tx, privKey)`
  - [x] Bỏ dòng hash cũ sau sign
- [x] **T4**: Thêm unit tests cho cryptoService hash-then-sign roundtrip (8 test cases mới)
- [x] **T5**: Chạy `npx jest --no-coverage` – **129 tests, 12 suites, 100% pass**
- [x] **T6**: Cập nhật `technicalPointImportant.md` – thêm lỗ hổng #11 (v2.2)
- [x] **T7**: Cập nhật `architecture.md` §11.3 với công thức mới
- [x] **T8**: Cập nhật `project_design_report.md` – thêm v2.2 vào CHANGELOG

## Verification

```powershell
npx jest --no-coverage
# Expected: 121+ tests, 100% pass
```
