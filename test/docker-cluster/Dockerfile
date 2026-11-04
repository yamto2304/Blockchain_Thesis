FROM node:22-alpine

# python3/make/g++: better-sqlite3 13.x không có prebuilt binary → `npm ci` luôn chạy `node-gyp rebuild`,
# cần toolchain biên dịch (thiếu thì lỗi "gyp ERR! find Python").
RUN apk add --no-cache \
    python3 \
    make \
    g++ \
    iproute2 \
    iputils \
    bash \
    curl \
    tcpdump \
    util-linux \
    bind-tools

WORKDIR /app

# Build context = thư mục gốc repo (xem docker-compose.yml: context: ../.., dockerfile: test/docker-cluster/Dockerfile).
# Dependency runtime của container lấy từ test/docker-cluster/package*.json (gọn hơn package.json gốc, không có devDeps).
COPY test/docker-cluster/package*.json ./
RUN npm ci --only=production

# Mã nguồn: src/ ở gốc repo
COPY src/ ./src/

# Scripts thực nghiệm
COPY test/docker-cluster/scripts/ ./scripts/

# Tạo thư mục logs và data
RUN mkdir -p /app/logs /app/results /app/data

# Entry point
COPY test/docker-cluster/scripts/start-node.sh /app/start-node.sh
RUN chmod +x /app/start-node.sh

EXPOSE 4000 5000 6000

ENTRYPOINT ["/app/start-node.sh"]
