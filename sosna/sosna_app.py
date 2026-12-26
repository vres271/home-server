import os
import json
import struct
import logging
import threading
import urllib.request
from datetime import datetime
from flask import Flask, jsonify, request, send_file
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
HOME_DIR = os.path.expanduser("~")

# ==========================================
# 2. КОНФИГУРАЦИЯ
# ==========================================
CONFIG = {
    "env_type": ENV_TYPE,
    "host": os.getenv("LED_HOST", "127.0.0.1"),
    "port": int(os.getenv("LED_PORT", "8098")),
    "led_count": 200,
    "magic_number": 0x4C454431,  # "LED1"
    "storage_dir": os.path.join(HOME_DIR, "led-controller-storage"),
    "active_preset_file": "active_preset.bin",
    "presets_meta_file": "presets.json",
    "esp_ip_file": "esp_ip.txt"
}

os.makedirs(CONFIG["storage_dir"], exist_ok=True)

# ==========================================
# 3. ИНИЦИАЛИЗАЦИЯ ПРИЛОЖЕНИЯ
# ==========================================
app = Flask(__name__)
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(env)s] %(message)s".replace("%(env)s", ENV_TYPE)
)
log = logging.getLogger("led-api")

# ==========================================
# 4. ЛОГИКА КОМПИЛЯЦИИ БИНАРНИКА (Ядро системы)
# ==========================================
def compile_to_binary(preset_id: int, leds_data: list) -> bytes:
    """Компилирует JSON-таймлайн в бинарный формат для ESP8266."""
    # Проверяем, является ли пресет сжатым (1 шаблонный диод с id == 0)
    is_compressed = (len(leds_data) == 1 and leds_data[0].get("id") == 0)
    effective_led_count = 1 if is_compressed else CONFIG["led_count"]

    frames_pool = bytearray()
    led_info = [
        {"start_index": 0, "frame_count": 0, "loop_duration_ms": 5000, "phase_ms": 0}
        for _ in range(effective_led_count)
    ]
    current_frame_idx = 0

    for led in leds_data:
        idx = led.get("id")
        if not isinstance(idx, int) or idx < 0 or idx >= effective_led_count:
            continue

        frames = led.get("frames", [])
        if not frames:
            continue

        led_loop_duration = led.get("loop_duration_ms", 5000)
        relative_phase = led.get("phase_ms", 0)

        frames = sorted(frames, key=lambda x: x["t"])

        led_info[idx]["start_index"] = current_frame_idx
        led_info[idx]["frame_count"] = len(frames)
        led_info[idx]["loop_duration_ms"] = led_loop_duration
        led_info[idx]["phase_ms"] = relative_phase

        for f in frames:
            frames_pool.extend(struct.pack('<IBBB', f["t"], f["r"], f["g"], f["b"]))

        current_frame_idx += len(frames)

    total_frames = current_frame_idx

    # В header теперь пишем effective_led_count (1 для сжатого пресета, 200 для обычного)
    header = struct.pack('<IIHH', CONFIG["magic_number"], preset_id, effective_led_count, total_frames)

    led_table_bytes = bytearray()
    for info in led_info:
        led_table_bytes.extend(struct.pack('<HHII',
            info["start_index"],
            info["frame_count"],
            info["loop_duration_ms"],
            info["phase_ms"]
        ))

    return header + led_table_bytes + frames_pool

def save_preset(preset_id: int, leds_data: list, name: str):
    """Сохраняет пресет в файл и делает его активным"""
    # 🆕 Убрали loop_duration_ms из аргументов, он теперь внутри leds_data
    binary_data = compile_to_binary(preset_id, leds_data)
    
    active_path = os.path.join(CONFIG["storage_dir"], CONFIG["active_preset_file"])
    with open(active_path, "wb") as f:
        f.write(binary_data)
    
    meta_path = os.path.join(CONFIG["storage_dir"], CONFIG["presets_meta_file"])
    meta = {}
    if os.path.exists(meta_path):
        try:
            with open(meta_path, "r", encoding="utf-8") as f:
                meta = json.load(f)
        except json.JSONDecodeError:
            meta = {}
    
    # Сохраняем полные данные, включая loop_duration_ms внутри каждого диода
    meta[str(preset_id)] = {
        "name": name,
        "created_at": datetime.now().isoformat(),
        "leds": leds_data
    }
    
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2, ensure_ascii=False)
        
    log.info(f"Пресет {preset_id} ({name}) скомпилирован и активирован. Размер: {len(binary_data)} байт")
    notify_esp_async(preset_id)

def save_esp_ip(ip: str):
    """Запоминает IP-адрес ESP8266, когда она запрашивает пресет."""
    if not ip:
        return
    ip_path = os.path.join(CONFIG["storage_dir"], CONFIG["esp_ip_file"])
    try:
        current_ip = ""
        if os.path.exists(ip_path):
            with open(ip_path, "r", encoding="utf-8") as f:
                current_ip = f.read().strip()
        if current_ip != ip:
            with open(ip_path, "w", encoding="utf-8") as f:
                f.write(ip)
            log.info(f"Обновлён IP-адрес ESP8266: {ip}")
    except Exception as e:
        log.error(f"Ошибка сохранения IP ESP: {e}")

def get_esp_ip() -> str:
    ip_path = os.path.join(CONFIG["storage_dir"], CONFIG["esp_ip_file"])
    if os.path.exists(ip_path):
        try:
            with open(ip_path, "r", encoding="utf-8") as f:
                return f.read().strip()
        except Exception:
            pass
    return ""

def notify_esp_async(preset_id: int):
    """В фоновом потоке отправляет уведомление на ESP о новом пресете."""
    esp_ip = get_esp_ip()
    if not esp_ip:
        log.warning("IP-адрес ESP8266 ещё неизвестен (дождитесь включения гирлянды)")
        return

    def _send():
        url = f"http://{esp_ip}/notify?preset_id={preset_id}"
        try:
            req = urllib.request.Request(url, method="POST")
            with urllib.request.urlopen(req, timeout=2) as resp:
                log.info(f"Уведомление на ESP ({esp_ip}) отправлено: HTTP {resp.status}")
        except Exception as e:
            log.warning(f"Не удалось уведомить ESP ({esp_ip}): {e}")

    threading.Thread(target=_send, daemon=True).start()

# ==========================================
# 5. API РОУТЫ (Flask)
# ==========================================

@app.route('/api/led/active-preset', methods=['GET'])
def get_active_preset():
    """Эндпоинт для ESP8266. Отдает бинарный файл и запоминает IP контроллера."""
    # Учитываем заголовки Nginx, если запрос идёт через прокси
    client_ip = request.headers.get("X-Real-IP") or request.headers.get("X-Forwarded-For", "").split(",")[0].strip() or request.remote_addr
    save_esp_ip(client_ip)

    active_path = os.path.join(CONFIG["storage_dir"], CONFIG["active_preset_file"])
    if not os.path.exists(active_path):
        log.warning("Активный пресет не найден, генерирую пустой валидный бинарник")
        empty_binary = compile_to_binary(0, [])
        with open(active_path, "wb") as f:
            f.write(empty_binary)
            
    return send_file(active_path, mimetype="application/octet-stream", as_attachment=True, download_name="preset.bin")

@app.route('/api/led/presets', methods=['POST'])
def create_and_activate_preset():
    """Эндпоинт для UI. Принимает полный JSON, компилирует и активирует."""
    try:
        data = request.get_json()
        if not data:
            return jsonify({"error": "Invalid JSON payload"}), 400

        preset_id = int(data.get("preset_id", 1))
        name = data.get("name", f"Preset {preset_id}")
        leds_data = data.get("leds", [])

        if not isinstance(leds_data, list):
            return jsonify({"error": "Поле 'leds' должно быть массивом"}), 400

        # 🆕 Вызываем без глобального loop_duration_ms
        save_preset(preset_id, leds_data, name)
        
        return jsonify({
            "status": "success",
            "message": f"Пресет {preset_id} успешно активирован",
            "preset_id": preset_id
        }), 200
        
    except Exception as e:
        log.error(f"Ошибка при сохранении пресета: {e}")
        return jsonify({"error": str(e)}), 400

@app.route('/api/led/presets', methods=['GET'])
def list_presets():
    """Возвращает список сохраненных пресетов для UI"""
    meta_path = os.path.join(CONFIG["storage_dir"], CONFIG["presets_meta_file"])
    if os.path.exists(meta_path):
        try:
            with open(meta_path, "r", encoding="utf-8") as f:
                return jsonify(json.load(f))
        except json.JSONDecodeError:
            return jsonify({})
    return jsonify({})

@app.route('/api/led/presets/<int:preset_id>/activate', methods=['POST'])
def activate_existing_preset(preset_id):
    """Активирует ранее сохраненный пресет по его ID"""
    meta_path = os.path.join(CONFIG["storage_dir"], CONFIG["presets_meta_file"])
    if not os.path.exists(meta_path):
        return jsonify({"error": "Файл пресетов не найден"}), 404
    
    try:
        with open(meta_path, "r", encoding="utf-8") as f:
            meta = json.load(f)
    except json.JSONDecodeError:
        return jsonify({"error": "Ошибка чтения файла пресетов"}), 500
    
    if str(preset_id) not in meta:
        return jsonify({"error": "Пресет не найден"}), 404
    
    preset_data = meta[str(preset_id)]
    
    # 🆕 Передаем только leds_data, loop_duration_ms теперь внутри него
    save_preset(
        preset_id, 
        preset_data["leds"], 
        preset_data["name"]
    )
    
    return jsonify({
        "status": "success", 
        "message": f"Пресет {preset_id} успешно активирован"
    })
@app.route('/api/led/presets/<int:preset_id>', methods=['DELETE'])
def delete_preset(preset_id):
    """Удаляет пресет из списка"""
    meta_path = os.path.join(CONFIG["storage_dir"], CONFIG["presets_meta_file"])
    if not os.path.exists(meta_path):
        return jsonify({"error": "Файл пресетов не найден"}), 404
    
    try:
        with open(meta_path, "r", encoding="utf-8") as f:
            meta = json.load(f)
    except json.JSONDecodeError:
        return jsonify({"error": "Ошибка чтения файла пресетов"}), 500
    
    if str(preset_id) not in meta:
        return jsonify({"error": "Пресет не найден"}), 404
    
    # Удаляем пресет
    del meta[str(preset_id)]
    
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2, ensure_ascii=False)
    
    log.info(f"Пресет {preset_id} удален")
    
    return jsonify({
        "status": "success",
        "message": f"Пресет {preset_id} удален"
    })

# ==========================================
# 6. ЗАПУСК
# ==========================================
if __name__ == "__main__":
    log.info(f"Запуск LED Controller API на {CONFIG['host']}:{CONFIG['port']} (Env: {ENV_TYPE})")
    try:
        serve(app, host=CONFIG["host"], port=CONFIG["port"])
    except KeyboardInterrupt:
        log.info("Остановка сервера по сигналу KeyboardInterrupt")