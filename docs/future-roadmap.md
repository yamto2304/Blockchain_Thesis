# Future Roadmap - Theo phản hồi của giáo viên

## 🎯 **Mục tiêu nghiên cứu chính:**
**"Anonymous Transactions in VANET Blockchains with BFT Consensus"**

## 📋 **Các bước cần thực hiện (để review sau):**

### **Phase 1: BFT Consensus (Byzantine Fault Tolerant)**
- [ ] Implement BFT consensus algorithms (PBFT, Tendermint)
- [ ] Create consensus service interface
- [ ] Test consensus với các node failures
- [ ] Performance evaluation của BFT

### **Phase 2: Anonymous Transactions**
- [ ] Ring signatures implementation
- [ ] Zero-knowledge proofs (ZKP)
- [ ] Stealth addresses
- [ ] Privacy-preserving transaction validation

### **Phase 3: VANET Optimization**
- [ ] Geographic routing protocols
- [ ] Mobility management
- [ ] RSU (Road Side Units) integration
- [ ] Push/Pull communication patterns

### **Phase 4: Integration & Testing**
- [ ] Combine BFT + Anonymous + VANET
- [ ] Real-world VANET simulation
- [ ] Performance benchmarking
- [ ] Research paper writing

## 🔬 **Research Methodology (cần thực hiện):**

### **Literature Review Sources:**
- IEEE Transactions on Vehicular Technology
- IEEE Transactions on Mobile Computing  
- ACM SIGMOBILE
- VANET research papers (2018-2024)

### **Experimental Setup:**
- VANETSimulator với mobility models
- Topology generators cho Adhoc/Hybrid
- Performance metrics collection
- Real-world validation

### **Expected Outcomes:**
- Service-based architecture
- Performance comparison framework
- Protocol selection guidelines
- Research paper on protocol performance

## 📝 **Note:**
**Hiện tại tập trung vào Broadcast Service trước.**
**Các bước trên sẽ được review và implement sau khi hoàn thành broadcast.** 