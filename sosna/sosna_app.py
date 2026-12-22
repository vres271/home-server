import os
import json
import struct
import logging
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
    "presets_meta_file": "presets.json"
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
    led_count = CONFIG["led_count"]
    frames_pool = bytearray()
    
    # Инициализируем таблицу диодов. Добавлено поле phase_ms (по умолчанию 0)
    led_info = [{"start_index": 0, "frame_count": 0, "loop_duration_ms": 5000, "phase_ms": 0} for _ in range(led_count)]
    current_frame_idx = 0

    for led in leds_data:
        idx = led.get("id")
        if not isinstance(idx, int) or idx < 0 or idx >= led_count:
            continue
        
        frames = led.get("frames", [])
        if not frames:
            continue

        led_loop_duration = led.get("loop_duration_ms", 5000)
        relative_phase = led.get("phase_ms", 0)  # 🆕 Просто берем относительный сдвиг из JSON

        # Сортируем кадры по времени
        frames = sorted(frames, key=lambda x: x["t"])

        # Записываем метаданные диода (сохраняем относительную фазу)
        led_info[idx]["start_index"] = current_frame_idx
        led_info[idx]["frame_count"] = len(frames)
        led_info[idx]["loop_duration_ms"] = led_loop_duration
        led_info[idx]["phase_ms"] = relative_phase

        # Упаковываем кадры: uint32_t t, uint8_t r, uint8_t g, uint8_t b
        for f in frames:
            frames_pool.extend(struct.pack('<IBBB', f["t"], f["r"], f["g"], f["b"]))
        
        current_frame_idx += len(frames)

    total_frames = current_frame_idx

    # Формируем Header (12 байт: I, I, H, H)
    header = struct.pack('<IIHH', CONFIG["magic_number"], preset_id, led_count, total_frames)

    # 🆕 Формируем LED Table (12 байт на диод: H, H, I, I)
    led_table_bytes = bytearray()
    for info in led_info:
        led_table_bytes.extend(struct.pack('<HHII', 
            info["start_index"], 
            info["frame_count"], 
            info["loop_duration_ms"],
            info["phase_ms"]  # Относительный сдвиг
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

# ==========================================
# 5. API РОУТЫ (Flask)
# ==========================================

@app.route('/api/led/active-preset', methods=['GET'])
def get_active_preset():
    """Эндпоинт для ESP8266. Отдает бинарный файл активного пресета."""
    active_path = os.path.join(CONFIG["storage_dir"], CONFIG["active_preset_file"])
    
    if not os.path.exists(active_path):
        log.warning("Активный пресет не найден, генерирую пустой валидный бинарник")
        # 🆕 Передаем только preset_id и пустой список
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