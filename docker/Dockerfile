FROM node:22-alpine

RUN apk add --no-cache \
    iproute2 \
    iputils \
    bash \
    curl \
    tcpdump \
    util-linux \
    bind-tools

WORKDIR /app

# Copy package files và cài dependencies
COPY package*.json ./
RUN npm ci --only=production

# Copy TOÀN BỘ thư mục src từ testv4
COPY src/ ./src/

# Copy scripts
COPY scripts/ ./scripts/

# Tạo thư mục logs và data
RUN mkdir -p /app/logs /app/results /app/data

# Entry point
COPY scripts/start-node.sh /app/start-node.sh
RUN chmod +x /app/start-node.sh

EXPOSE 4000 5000 6000

ENTRYPOINT ["/app/start-node.sh"]