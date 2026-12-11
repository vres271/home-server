import os
import json
import logging
import threading
import time
import subprocess
from datetime import datetime, timezone
from flask import Flask, jsonify
from waitress import serve

# ==========================================
# 1. АВТО-ДЕТЕКЦИЯ ОКРУЖЕНИЯ
# ==========================================
def detect_environment() -> str:
    home_dir = os.path.expanduser("~")
    if "com.termux" in home_dir or os.getenv("TERMUX_VERSION"):
        return "termux"
    return "linux"

ENV_TYPE = detect_environment()
IS_TERMUX = (ENV_TYPE == "termux")

# ==========================================
# 2. КОНФИГУРАЦИЯ
# ==========================================
HOME_DIR = os.path.expanduser("~")
CONFIG = {
    "env_type": ENV_TYPE,
    "enabled": os.getenv("BATTERY_ENABLED", "true").lower() == "true",
    "host": os.getenv("BATTERY_HOST", "127.0.0.1"),
    "port": int(os.getenv("BATTERY_PORT", "8097")),
    "log_file": os.path.join(HOME_DIR, "termux-battery-api", "battery_log.json"),
    "log_interval": int(os.getenv("BATTERY_LOG_INTERVAL", "300")),  # 5 минут
    "max_records": 2000,  # Храним ~7 дней истории (2000 * 5 мин)
}

# ==========================================
# 3. ИНИЦИАЛИЗАЦИЯ ПРИЛОЖЕНИЯ
# ==========================================
app = Flask(__name__)
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(env)s] %(message)s".replace("%(env)s", ENV_TYPE)
)
log = logging.getLogger("battery-api")

battery_lock = threading.Lock()

# ==========================================
# 4. ЛОГИКА РАБОТЫ С БАТАРЕЕЙ
# ==========================================
def get_battery_status() -> dict:
    """Получает текущие данные о батарее через termux-battery-status"""
    if not IS_TERMUX:
        return {"error": "Battery API available only in Termux"}
    
    try:
        result = subprocess.run(
            ["termux-battery-status"],
            capture_output=True,
            text=True,
            check=True,
            timeout=5
        )
        data = json.loads(result.stdout)
        data["timestamp"] = datetime.now(timezone.utc).isoformat()
        return data
    except subprocess.CalledProcessError as e:
        log.warning(f"Ошибка вызова termux-battery-status: {e.stderr.strip()}")
        return {"error": "Failed to get battery status", "details": e.stderr.strip()}
    except Exception as e:
        log.error(f"Неожиданная ошибка при чтении батареи: {e}")
        return {"error": str(e)}

def battery_logger_worker():
    """Фоновый поток для периодического логирования состояния батареи"""
    if not CONFIG["enabled"]:
        log.info("Логирование батареи отключено в конфиге.")
        return
        
    log.info(f"Запуск фонового логгера батареи (интервал: {CONFIG['log_interval']}с)")
    
    while True:
        data = get_battery_status()
        if "error" not in data:
            try:
                with battery_lock:
                    # Читаем существующий лог
                    if os.path.exists(CONFIG["log_file"]):
                        with open(CONFIG["log_file"], "r", encoding="utf-8") as f:
                            try:
                                log_data = json.load(f)
                                if not isinstance(log_data, list):
                                    log_data = []
                            except json.JSONDecodeError:
                                log_data = []
                    else:
                        log_data = []
                    
                    # Добавляем новую запись
                    log_data.append(data)
                    
                    # Обрезаем старые записи, чтобы файл не рос бесконечно
                    if len(log_data) > CONFIG["max_records"]:
                        log_data = log_data[-CONFIG["max_records"]:]
                        
                    with open(CONFIG["log_file"], "w", encoding="utf-8") as f:
                        json.dump(log_data, f, indent=2)
                        
                log.debug(f"Батарея залогирована: {data.get('percentage')}%, {data.get('temperature')}°C")
            except Exception as e:
                log.error(f"Ошибка записи лога батареи: {e}")
        
        time.sleep(CONFIG["log_interval"])

# ==========================================
# 5. API РОУТЫ
# ==========================================
@app.route('/api/battery/current', methods=['GET'])
def api_battery_current():
    """Возвращает текущее состояние батареи"""
    if not CONFIG["enabled"]:
        return jsonify({"error": "Battery API disabled"}), 503
    return jsonify(get_battery_status())

@app.route('/api/battery/history', methods=['GET'])
def api_battery_history():
    """Возвращает историю изменений батареи для графиков"""
    if not CONFIG["enabled"]:
        return jsonify({"error": "Battery API disabled"}), 503
        
    try:
        with battery_lock:
            if os.path.exists(CONFIG["log_file"]):
                with open(CONFIG["log_file"], "r", encoding="utf-8") as f:
                    history = json.load(f)
                return jsonify(history)
            else:
                return jsonify([])
    except Exception as e:
        log.error(f"Ошибка чтения истории батареи: {e}")
        return jsonify({"error": "Failed to read history"}), 500

# ==========================================
# 6. ЗАПУСК
# ==========================================
if __name__ == "__main__":
    log.info(f"Запуск Battery API на {CONFIG['host']}:{CONFIG['port']} (Env: {ENV_TYPE})")
    
    if CONFIG["enabled"]:
        battery_thread = threading.Thread(target=battery_logger_worker, daemon=True)
        battery_thread.start()
    
    try:
        serve(app, host=CONFIG["host"], port=CONFIG["port"])
    except KeyboardInterrupt:
        log.info("Остановка сервера по сигналу KeyboardInterrupt")