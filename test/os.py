import platform
import psutil

def get_system_info():
    # Thông tin Hệ điều hành (OS)
    os_info = f"{platform.system()} {platform.release()} (Build {platform.version()})"
    
    # Thông tin CPU
    cpu_name = platform.processor()
    cpu_cores = psutil.cpu_count(logical=False) # Số nhân thực
    cpu_threads = psutil.cpu_count(logical=True)  # Số luồng
    
    # Thông tin RAM
    ram = psutil.virtual_memory()
    total_ram_gb = round(ram.total / (1024 ** 3), 2)

    print("=== THÔNG TIN CẤU HÌNH MÁY ===")
    print(f"Hệ điều hành: {os_info}")
    print(f"CPU: {cpu_name}")
    print(f"Số nhân/Luồng: {cpu_cores} nhân / {cpu_threads} luồng")
    print(f"Tổng dung lượng RAM: {total_ram_gb} GB")

if __name__ == "__main__":
    get_system_info()