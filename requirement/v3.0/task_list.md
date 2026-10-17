# v3.0 Task List

**Mục tiêu:** triển khai các thay đổi trong [`README.md`](README.md).
**Ngày:** 2026-10-18
**Cập nhật lần cuối:** 2026-10-18

---

## Bước 1 — Mã nguồn

- [x] **T-01** Áp dụng thay đổi 19 file `src/` (C-01…C-18, K-01…K-06, E-01…E-04, S-01…S-03, N-01…N-03, R-01…R-08, M-01, M-02).
- [x] **T-02** F-01: `_getNodeIndex` = vị trí trong `KNOWN_VALIDATORS` đã sắp (`PBFTService.sortValidatorIds`), ngoài danh sách → `-1`.
- [x] **T-03** F-02: constructor `PBFTService` kiểm tra danh sách không rỗng, số phần tử = `totalNodes`, `nodeId` thuộc danh sách.
- [x] **T-04** F-03: `getStatus().currentPrimaryNode` trả nodeId thật.
- [x] **T-05** Đồng bộ `test/rq2/src/` = `src/`.

## Bước 2 — Test

- [x] **T-06** Thêm 7 file unit test (`node:test`) vào `test/unit/` (chỉ đổi đường dẫn `require`).
- [x] **T-07** F-05: `test/unit/pbftService.nodeIndex.test.js` (7 test cho F-01…F-03).
- [x] **T-08** `package.json`: `npm test` = `node --test test/unit/`, thêm `test:coverage`, `test:watch`, script `pbft`, dependency `yargs`.
- [x] **T-09** Chạy `npm test`: **82 / 82 pass**.

## Bước 3 — Kiểm chứng

- [x] **T-10** Chạy thử `node src/node/pbftNode.js --id 1 …`: khởi động, watchdog + heartbeat chạy, `GET /pbft/status` đúng định dạng mới (`currentPrimaryNode: "1"`).
- [x] **T-11** Chạy thử `app.js` + `POST/GET /transactions`: hoạt động (lỗi peer `[object Object]` có từ trước, ghi ở `technicalPointImportant.md` O-01).
- [x] **T-12** `test/rq2/analyzer.js` (`auditSrcDir`) trên `src/` và `test/rq2/src/`: 46 module, **39 cạnh liên tầng**, C1/C2/C3 = 0 vi phạm.
- [x] **T-13** `test/rq2/c4_scenario_runner.js` (chạy trên bản sao tạm, không ghi đè `test/results/`): 19/19 kịch bản, DDR 1.000, FPR 0.000.
- [x] **T-14** `test/rq1/mutation_runner_real.js` (bản sao tạm): 6/6 khớp kỳ vọng; neo `_computeStateRoot() {` còn nguyên.
- [x] **T-15** `test/rq3/rq3_overhead.js` (bản sao tạm): PASS.

## Bước 4 — Hạ tầng thực nghiệm cụm Docker (`test/docker-cluster/`)

- [x] **T-16** Chuyển Dockerfile, `docker-compose.yml`, `package*.json`, `.env`, `scripts/`, `rq6-run.ps1`, `run-tn3.ps1`, `analyze-tn3.ps1`, `results/`, `logs/`, `data/`, tài liệu `.md`/`.docx` vào `experiments/` (2026-10-18 đổi tên và chuyển thành `test/docker-cluster/`, xem T-26).
- [x] **T-17** `Dockerfile` build từ gốc repo (copy `src/` gốc); compose `build.context: ..`; thêm `Dockerfile.dockerignore`.
- [x] **T-18** F-04: `run-fault-tolerance-experiment.ps1` đọc view từ `GET /pbft/status`. Đường dẫn `.env` dự phòng trong script c4/fault-tolerance trỏ `./experiments/.env` (nay là `./test/docker-cluster/.env`).
- [x] **T-19** `docker compose config` hợp lệ.
- [ ] **T-20** Build image và chạy thử cụm 4 node từ `test/docker-cluster/` (`docker compose build && docker compose up -d`). Chưa làm được vì Docker Desktop đang tắt.

## Bước 5 — Tài liệu

- [x] **T-21** `docs/project-docs/`: `architecture.md` (§4, §6, §8, §11.13), `api_reference.md`, `smart-contract.md`, `data-flow-diagrams.md`, `project_design_report.md`, `technicalPointImportant.md`.
- [x] **T-22** Ghi vấn đề còn mở O-01…O-06 vào `technicalPointImportant.md`.

## Bước 6 — Dọn dẹp (user thực hiện)

- [ ] **T-23** Chạy T-20, xác nhận cụm chạy từ `test/docker-cluster/`.
- [x] **T-26** Đổi tên `experiments/` → `test/docker-cluster/` để gom mọi test vào `test/`; sửa build context, Dockerfile, dockerignore, đường dẫn `.env` trong script; `docker compose config` hợp lệ (2026-10-18).
- [x] **T-24** Xóa thư mục `docker/` (user, 2026-10-18).
- [x] **T-25** Gỡ mục 0 và flag `SYNC_PENDING` trong `CLAUDE.md` (2026-10-18).
