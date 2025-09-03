# 🌐 Peer Selection Strategy for VANET Blockchain

## 🎯 **Vấn đề hiện tại:**

### **Peer Selection Issues:**
1. **Tất cả nodes đều kết nối mining node** - Không phân biệt loại node
2. **Không có strategy chọn peer thông minh** - Chỉ add tất cả peers
3. **Không tối ưu cho VANET** - Thiết bị di động có tài nguyên hạn chế
4. **Không có geographical awareness** - Không tính đến vị trí địa lý
5. **Không có load balancing** - Một số nodes có thể bị quá tải

### **Code Issues hiện tại:**
```javascript
// app.js - Tất cả regular nodes đều kết nối mining node
if (argv.peer) {
  initialPeers.push({ url: argv.peer });
} else if (port !== MINING_PORT) {
  initialPeers.push({ url: `http://localhost:${MINING_PORT}` });
}

// gossipService.js - Không có logic chọn peer thông minh
addPeer(peer) {
  if (!this.nodes.find(p => p.url === peer.url)) {
    if (this.nodes.length >= this.options.maxPeers) {
      return; // Chỉ check maxPeers, không có strategy
    }
    this.nodes.push(peer);
  }
}
```

---

## 🔍 **Giải pháp 1: Node Type-Based Peer Selection**

### **Nguyên lý:**
- Phân loại nodes theo chức năng
- Chọn peer dựa trên node type
- Tối ưu kết nối cho từng loại node

### **Node Types:**
```javascript
const NODE_TYPES = {
  MINING: 'mining',           // Mining nodes (port 1000)
  VEHICLE: 'vehicle',         // Vehicle nodes (mobile)
  RSU: 'rsu',                // Road Side Units (fixed)
  GATEWAY: 'gateway',        // Gateway nodes (high capacity)
  LIGHT: 'light'             // Light clients (minimal resources)
};

const NODE_CAPABILITIES = {
  MINING: ['mining', 'full_blockchain', 'high_compute'],
  VEHICLE: ['wallet', 'transaction_processing', 'light_sync'],
  RSU: ['full_blockchain', 'relay', 'local_processing'],
  GATEWAY: ['full_blockchain', 'high_bandwidth', 'relay'],
  LIGHT: ['wallet', 'basic_sync', 'minimal_storage']
};
```

### **Peer Selection Strategy:**
```javascript
class SmartPeerSelector {
  constructor(nodeType, nodeCapabilities) {
    this.nodeType = nodeType;
    this.capabilities = nodeCapabilities;
    this.maxPeers = this.getMaxPeersByType();
  }
  
  getMaxPeersByType() {
    const limits = {
      MINING: 10,    // Mining nodes cần nhiều peers
      VEHICLE: 5,    // Vehicle nodes ít peers (tiết kiệm battery)
      RSU: 8,        // RSU có thể handle nhiều peers
      GATEWAY: 15,   // Gateway có bandwidth cao
      LIGHT: 3       // Light clients ít peers nhất
    };
    return limits[this.nodeType] || 5;
  }
  
  selectPeers(availablePeers) {
    const selected = [];
    
    // Priority 1: Same type peers (để sync nhanh)
    const sameTypePeers = availablePeers.filter(p => p.type === this.nodeType);
    selected.push(...this.selectBestPeers(sameTypePeers, 2));
    
    // Priority 2: Mining nodes (để nhận blocks mới)
    const miningPeers = availablePeers.filter(p => p.type === 'MINING');
    selected.push(...this.selectBestPeers(miningPeers, 1));
    
    // Priority 3: RSU/Gateway nodes (để relay messages)
    const relayPeers = availablePeers.filter(p => 
      p.type === 'RSU' || p.type === 'GATEWAY'
    );
    selected.push(...this.selectBestPeers(relayPeers, 2));
    
    return selected.slice(0, this.maxPeers);
  }
}
```

---

## 🔍 **Giải pháp 2: Geographical-Aware Peer Selection**

### **Nguyên lý:**
- Chọn peers dựa trên khoảng cách địa lý
- Ưu tiên peers gần nhất cho VANET
- Giảm latency và bandwidth usage

### **Implementation:**
```javascript
class GeographicalPeerSelector {
  constructor(location) {
    this.location = location; // {lat, lng}
    this.maxDistance = 1000; // meters
  }
  
  calculateDistance(peer1, peer2) {
    const R = 6371e3; // Earth radius in meters
    const φ1 = peer1.lat * Math.PI / 180;
    const φ2 = peer2.lat * Math.PI / 180;
    const Δφ = (peer2.lat - peer1.lat) * Math.PI / 180;
    const Δλ = (peer2.lng - peer1.lng) * Math.PI / 180;
    
    const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ/2) * Math.sin(Δλ/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    
    return R * c;
  }
  
  selectNearbyPeers(availablePeers) {
    return availablePeers
      .filter(peer => {
        const distance = this.calculateDistance(this.location, peer.location);
        return distance <= this.maxDistance;
      })
      .sort((a, b) => {
        const distA = this.calculateDistance(this.location, a.location);
        const distB = this.calculateDistance(this.location, b.location);
        return distA - distB;
      });
  }
}
```

---

## 🔍 **Giải pháp 3: Load-Aware Peer Selection**

### **Nguyên lý:**
- Monitor load của peers
- Tránh kết nối peers quá tải
- Balance load trong network

### **Implementation:**
```javascript
class LoadAwarePeerSelector {
  constructor() {
    this.peerLoads = new Map();
    this.maxLoadThreshold = 0.8; // 80% load
  }
  
  async updatePeerLoad(peer) {
    try {
      const response = await fetch(`${peer.url}/status`);
      const status = await response.json();
      
      this.peerLoads.set(peer.url, {
        cpu: status.cpu || 0,
        memory: status.memory || 0,
        connections: status.connections || 0,
        timestamp: Date.now()
      });
    } catch (error) {
      // Mark peer as overloaded if can't reach
      this.peerLoads.set(peer.url, {
        cpu: 1.0,
        memory: 1.0,
        connections: 999,
        timestamp: Date.now()
      });
    }
  }
  
  isPeerOverloaded(peer) {
    const load = this.peerLoads.get(peer.url);
    if (!load) return false;
    
    const totalLoad = (load.cpu + load.memory) / 2;
    return totalLoad > this.maxLoadThreshold || load.connections > 100;
  }
  
  selectLowLoadPeers(availablePeers) {
    return availablePeers.filter(peer => !this.isPeerOverloaded(peer));
  }
}
```

---

## 🔍 **Giải pháp 4: VANET-Optimized Peer Selection (Khuyến nghị)**

### **Nguyên lý:**
- Kết hợp tất cả strategies trên
- Tối ưu cho thiết bị di động
- Adaptive peer selection

### **Implementation:**
```javascript
class VANETPeerSelector {
  constructor(nodeType, location, capabilities) {
    this.nodeType = nodeType;
    this.location = location;
    this.capabilities = capabilities;
    this.geoSelector = new GeographicalPeerSelector(location);
    this.loadSelector = new LoadAwarePeerSelector();
    this.typeSelector = new SmartPeerSelector(nodeType, capabilities);
  }
  
  async selectOptimalPeers(availablePeers) {
    // Step 1: Filter by node type compatibility
    const typeCompatible = this.typeSelector.selectPeers(availablePeers);
    
    // Step 2: Filter by geographical proximity
    const nearbyPeers = this.geoSelector.selectNearbyPeers(typeCompatible);
    
    // Step 3: Filter by load (async)
    await this.updateAllPeerLoads(nearbyPeers);
    const lowLoadPeers = this.loadSelector.selectLowLoadPeers(nearbyPeers);
    
    // Step 4: Score and rank peers
    const scoredPeers = this.scorePeers(lowLoadPeers);
    
    // Step 5: Select top peers
    return scoredPeers
      .sort((a, b) => b.score - a.score)
      .slice(0, this.getMaxPeers())
      .map(p => p.peer);
  }
  
  scorePeers(peers) {
    return peers.map(peer => {
      let score = 0;
      
      // Type compatibility score
      if (peer.type === this.nodeType) score += 30;
      if (peer.capabilities.includes('mining')) score += 20;
      if (peer.capabilities.includes('relay')) score += 15;
      
      // Geographical score
      const distance = this.geoSelector.calculateDistance(this.location, peer.location);
      const geoScore = Math.max(0, 25 - (distance / 100));
      score += geoScore;
      
      // Load score
      const load = this.loadSelector.peerLoads.get(peer.url);
      if (load) {
        const loadScore = 25 * (1 - (load.cpu + load.memory) / 2);
        score += loadScore;
      }
      
      // Connection quality score
      if (peer.connectionQuality === 'high') score += 10;
      if (peer.bandwidth > 100) score += 5;
      
      return { peer, score };
    });
  }
  
  async updateAllPeerLoads(peers) {
    const promises = peers.map(peer => this.loadSelector.updatePeerLoad(peer));
    await Promise.allSettled(promises);
  }
  
  getMaxPeers() {
    const limits = {
      VEHICLE: 3,    // Tiết kiệm battery
      RSU: 6,        // Có thể handle nhiều hơn
      GATEWAY: 8,    // High capacity
      MINING: 5,     // Cần peers ổn định
      LIGHT: 2       // Minimal
    };
    return limits[this.nodeType] || 3;
  }
}
```

---

## 🔍 **Giải pháp 5: Adaptive Peer Selection**

### **Nguyên lý:**
- Tự động điều chỉnh strategy dựa trên network conditions
- Machine learning để optimize peer selection
- Real-time adaptation

### **Implementation:**
```javascript
class AdaptivePeerSelector extends VANETPeerSelector {
  constructor(nodeType, location, capabilities) {
    super(nodeType, location, capabilities);
    this.performanceHistory = new Map();
    this.adaptationRules = this.getAdaptationRules();
  }
  
  async selectPeersWithAdaptation(availablePeers) {
    // Get base selection
    const basePeers = await this.selectOptimalPeers(availablePeers);
    
    // Apply adaptation rules
    const adaptedPeers = this.applyAdaptationRules(basePeers);
    
    // Update performance tracking
    this.trackSelectionPerformance(adaptedPeers);
    
    return adaptedPeers;
  }
  
  applyAdaptationRules(peers) {
    const rules = this.adaptationRules;
    let adaptedPeers = [...peers];
    
    // Rule 1: If network is congested, reduce peer count
    if (this.isNetworkCongested()) {
      adaptedPeers = adaptedPeers.slice(0, Math.floor(peers.length * 0.7));
    }
    
    // Rule 2: If battery is low, prefer nearby peers
    if (this.isBatteryLow()) {
      adaptedPeers.sort((a, b) => {
        const distA = this.geoSelector.calculateDistance(this.location, a.location);
        const distB = this.geoSelector.calculateDistance(this.location, b.location);
        return distA - distB;
      });
    }
    
    // Rule 3: If high mobility, prefer stable peers
    if (this.isHighMobility()) {
      adaptedPeers = adaptedPeers.filter(p => p.stability > 0.8);
    }
    
    return adaptedPeers;
  }
  
  trackSelectionPerformance(peers) {
    const timestamp = Date.now();
    peers.forEach(peer => {
      if (!this.performanceHistory.has(peer.url)) {
        this.performanceHistory.set(peer.url, []);
      }
      
      this.performanceHistory.get(peer.url).push({
        timestamp,
        selected: true,
        // Will be updated with actual performance metrics
      });
    });
  }
  
  getAdaptationRules() {
    return {
      networkCongestion: {
        threshold: 0.8,
        action: 'reduce_peer_count'
      },
      batteryLevel: {
        threshold: 0.2,
        action: 'prefer_nearby'
      },
      mobility: {
        threshold: 50, // km/h
        action: 'prefer_stable'
      }
    };
  }
}
```

---

## 📊 **So sánh các giải pháp:**

| Tiêu chí | Type-Based | Geo-Aware | Load-Aware | VANET-Optimized | Adaptive |
|----------|------------|-----------|------------|-----------------|----------|
| **VANET Suitability** | ⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ |
| **Complexity** | ⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐ | ⭐ |
| **Performance** | ⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ |
| **Battery Efficiency** | ⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ |
| **Implementation Effort** | ⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐ | ⭐ |

---

## 🎯 **Khuyến nghị cho VANET:**

### **Giải pháp được khuyến nghị: VANET-Optimized Peer Selection**

**Lý do:**
1. **Tối ưu cho thiết bị di động** - Tiết kiệm battery và bandwidth
2. **Geographical awareness** - Quan trọng cho VANET
3. **Load balancing** - Tránh quá tải network
4. **Type compatibility** - Đảm bảo kết nối phù hợp
5. **Implementable** - Không quá phức tạp

### **Implementation Roadmap:**

#### **Phase 1 (1 tuần):**
- Implement node type classification
- Add geographical coordinates
- Create basic peer scoring

#### **Phase 2 (1 tuần):**
- Implement load monitoring
- Add peer health tracking
- Create peer selection algorithm

#### **Phase 3 (1 tuần):**
- Testing và optimization
- Performance monitoring
- Documentation

---

## 📝 **Next Steps:**

1. **Review peer selection strategies**
2. **Chọn giải pháp phù hợp**
3. **Design detailed implementation**
4. **Update gossip service**
5. **Testing với VANET scenarios**
