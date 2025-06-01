class LightNode {
    constructor(url) {
        this.url = url
        this.blockHeaders = [] // chỉ lưu header
    }

    // Lưu header mới
    addBlockHeader(header) {
        this.blockHeaders.push(header)
    }

    // Lấy block header gần nhất
    getLatestHeader() {
        return this.blockHeaders[this.blockHeaders.length - 1]
    }
}

module.exports = LightNode
