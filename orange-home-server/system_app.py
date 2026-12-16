import os
import json
import shutil
import tarfile
import urllib.request
import logging
import threading
import time
import subprocess
import signal
from datetime import datetime, timezone
from pathlib import Path
from flask import Flask, jsonify, request
from waitress import serve

# ==========================================
# 1. АВТО-ДЕТЕКЦИЯ ОКРУЖЕНИЯ И ВОЗМОЖНОСТЕЙ
# ==========================================
def detect_environment() -> dict:
    """
    Определяет окружение и декларирует возможности системы.
    Это позволяет UI явно понимать, какие кнопки показывать, без костылей с dryRun.
    """
    home_dir = os.path.expanduser("~")
    # Проверяем специфичные для Termux/Android переменные и пути
    is_termux = (
        "com.termux" in home_dir or 
        bool(os.getenv("TERMUX_VERSION")) or 
        bool(os.getenv("ANDROID_ROOT"))
    )
    
    env_type = "termux" if is_termux else "linux"
    
    # Декларируем возможности по умолчанию для каждого окружения
    capabilities = {
        "reboot": not is_termux,          # Перезагрузка доступна только в обычном Linux
        "shutdown": not is_termux,        # Выключение доступно только в обычном Linux
        "stopmedia": True,                # Остановка медиа работает везде (user-space процессы)
        "update": True                    # Обновление работает везде
    }
    
    return {
        "type": env_type,
        "isTermux": is_termux,
        "capabilities": capabilities
    }

ENV_INFO = detect_environment()
IS_TERMUX = ENV_INFO["isTermux"]

# ==========================================
# 2. УНИВЕРСАЛЬНЫЕ ХЕЛПЕРЫ
# ==========================================
def env_bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None: return default
    return value.strip().lower() in {"1", "true", "yes", "on"}

def env_float(name: str, default: float) -> float:
    try: return float(os.getenv(name, str(default)))
    except Exception: return default

def env_int(name: str, default: int) -> int:
    try: return int(os.getenv(name, str(default)))
    except Exception: return default

# ==========================================
# 3. УНИВЕРСАЛЬНАЯ КОНФИГУРАЦИЯ
# ==========================================
HOME_DIR = os.path.expanduser("~")
DEFAULT_WEB_ROOT = os.path.join(HOME_DIR, "orange-home-ui") if IS_TERMUX else "/var/www/orange-home-ui"
DEFAULT_TMP_DIR = "/data/data/com.termux/files/usr/tmp/orange-home-ui-update" if IS_TERMUX else "/tmp/orange-home-ui-update"

CONFIG = {
    "env_type": ENV_INFO["type"],
    "capabilities": ENV_INFO["capabilities"],
    "enabled": env_bool("POWER_ENABLED", True),
    
    # dry_run теперь ТОЛЬКО для ручной симуляции на Linux (например, для тестов). 
    # По умолчанию False. Ограничения Termux обрабатываются через capabilities и allow_* флаги.
    "dry_run": env_bool("POWER_DRY_RUN", False), 
    
    # Используем возможности из ENV_INFO как безопасные значения по умолчанию
    "allow_reboot": env_bool("POWER_ALLOW_REBOOT", ENV_INFO["capabilities"]["reboot"]),
    "allow_shutdown": env_bool("POWER_ALLOW_SHUTDOWN", ENV_INFO["capabilities"]["shutdown"]),
    "allow_stopmedia": env_bool("POWER_ALLOW_STOPMEDIA", ENV_INFO["capabilities"]["stopmedia"]),
    "allow_update": env_bool("POWER_ALLOW_UPDATE", ENV_INFO["capabilities"]["update"]),
    
    "host": os.getenv("POWER_HOST", "127.0.0.1"),
    "port": env_int("POWER_PORT", 8095),
    "delay_seconds": max(env_float("POWER_DELAY_SECONDS", 2.0), 0.5),
    "use_sudo": env_bool("POWER_USE_SUDO", False),
    "sudo_path": os.getenv("POWER_SUDO_PATH", "/usr/bin/sudo"),
    "systemctl_path": os.getenv("POWER_SYSTEMCTL_PATH", "/usr/bin/systemctl"),
    "require_action_header": env_bool("POWER_REQUIRE_ACTION_HEADER", True),
    "temp_path": os.getenv("POWER_TEMP_PATH", "/sys/class/thermal/thermal_zone0/temp"),
    "update_repo": os.getenv("POWER_UPDATE_REPO", "vres271/home-server"),
    "web_root": os.getenv("POWER_WEB_ROOT", DEFAULT_WEB_ROOT),
    "tmp_dir": os.getenv("POWER_TMP_DIR", DEFAULT_TMP_DIR),
}

# ==========================================
# 4. ИНИЦИАЛИЗАЦИЯ ПРИЛОЖЕНИЯ
# ==========================================
app = Flask(__name__)
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(env)s] %(message)s".replace("%(env)s", CONFIG["env_type"].upper()))
log = logging.getLogger("system-api")

state_lock = threading.Lock()
state = {"action": None, "started_at": 0.0}

update_state_lock = threading.Lock()
update_state = {
    "status": "idle",
    "currentVersion": None,
    "availableVersion": None,
    "message": "",
    "started_at": 0.0,
}

ACTION_TTL = max(CONFIG["delay_seconds"] + 10.0, 15.0)

# ==========================================
# 5. УПРАВЛЕНИЕ СОСТОЯНИЕМ
# ==========================================
def action_in_progress() -> bool:
    now = time.monotonic()
    with state_lock:
        if state["action"] is None: return False
        if now - state["started_at"] > ACTION_TTL:
            state["action"] = None
            state["started_at"] = 0.0
            return False
        return True

def try_set_action(action: str) -> bool:
    now = time.monotonic()
    with state_lock:
        if state["action"] is not None and now - state["started_at"] <= ACTION_TTL:
            return False
        state["action"] = action
        state["started_at"] = now
        return True

def clear_action() -> None:
    with state_lock:
        state["action"] = None
        state["started_at"] = 0.0

def set_update_state(status: str, version: str = None, message: str = ""):
    with update_state_lock:
        update_state["status"] = status
        if version: update_state["availableVersion"] = version
        update_state["message"] = message
        update_state["started_at"] = time.monotonic()

# ==========================================
# 6. СИСТЕМНЫЕ МЕТРИКИ
# ==========================================
def get_uptime_seconds():
    try:
        with open("/proc/uptime", "r", encoding="ascii") as f:
            return float(f.read().split()[0])
    except Exception:
        return None

def get_cpu_temp_celsius():
    try:
        with open(CONFIG["temp_path"], "r", encoding="ascii") as f:
            raw = f.read().strip()
            return round(int(raw) / 1000.0, 1)
    except (PermissionError, FileNotFoundError):
        return None 

# ==========================================
# 7. ЛОГИКА ДЕЙСТВИЙ
# ==========================================
def run_action(action: str) -> None:
    time.sleep(CONFIG["delay_seconds"])

    # Честный dry-run (только для тестирования на Linux)
    if CONFIG["dry_run"]:
        log.info("SIMULATED (DRY-RUN): action=%s", action)
        clear_action()
        return

    # Дополнительная защита: если вдруг запрос прошел валидацию, но мы в Termux
    if IS_TERMUX:
        log.warning("BLOCKED: Attempted real action '%s' in Termux environment.", action)
        clear_action()
        return

    # Реальное выполнение для Linux (Orange Pi)
    systemctl_argument = "reboot" if action == "reboot" else "poweroff"
    cmd = [CONFIG["systemctl_path"], systemctl_argument]
    
    if CONFIG["use_sudo"]:
        cmd = [CONFIG["sudo_path"], "-n"] + cmd

    log.info("Executing REAL action=%s command=%s", action, cmd)
    try:
        result = subprocess.run(cmd, check=False)
        if result.returncode != 0:
            log.warning("Action command finished with non-zero code: %s", result.returncode)
    except FileNotFoundError:
        log.exception("Command not found for action=%s", action)
    except Exception:
        log.exception("Unexpected error while executing action=%s", action)
    finally:
        clear_action()

def run_stopmedia() -> None:
    time.sleep(CONFIG["delay_seconds"])
    log.info("Executing STOPMEDIA sequence...")
    
    try:
        subprocess.run(["pkill", "-TERM", "qbittorrent-nox"], capture_output=True)
        subprocess.run(["nginx", "-s", "quit"], capture_output=True)
        subprocess.run(["pkill", "-TERM", "rclone"], capture_output=True)
        subprocess.run(["pkill", "-f", "tv_app.py"], capture_output=True)
        
        log.info("Stopping system API itself...")
        os.kill(os.getpid(), signal.SIGTERM)
    except Exception as e:
        log.exception("Error during stopmedia sequence: %s", e)
    finally:
        clear_action()

# ==========================================
# 8. ЛОГИКА ОБНОВЛЕНИЙ
# ==========================================
def get_current_version():
    try:
        version_file = Path(CONFIG["web_root"]) / "version.json"
        if version_file.exists():
            data = json.loads(version_file.read_text(encoding="utf-8"))
            return data.get("version")
    except Exception as e:
        log.warning("Failed to read current version: %s", e)
    return None

def check_github_release():
    url = f"https://api.github.com/repos/{CONFIG['update_repo']}/releases/latest"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "orange-home-ui-updater"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            tag = data.get("tag_name", "")
            if tag.startswith("v"): tag = tag[1:]
            download_url = next((asset["browser_download_url"] for asset in data.get("assets", []) if asset["name"].endswith(".tar.gz")), None)
            return tag, download_url
    except Exception as e:
        log.error("Failed to check GitHub: %s", e)
        return None, None

def cleanup_old_backups(web_root_path: str, max_backups: int = 2):
    parent_dir = Path(web_root_path).parent
    base_name = Path(web_root_path).name
    backup_dirs = sorted(parent_dir.glob(f"{base_name}-backup-*"), key=os.path.getmtime)
    to_delete_count = len(backup_dirs) - max_backups + 1
    if to_delete_count > 0:
        log.info(f"🧹 Очистка старых бэкапов: удаляем {to_delete_count}")
        for old_dir in backup_dirs[:to_delete_count]:
            try:
                shutil.rmtree(old_dir)
                log.info(f"   🗑️ Удален: {old_dir.name}")
            except Exception as e:
                log.warning(f"   ⚠️ Не удалось удалить {old_dir.name}: {e}")

def run_update_install(download_url: str, new_version: str):
    try:
        set_update_state("downloading", new_version, "Скачивание архива...")
        tmp_dir = Path(CONFIG["tmp_dir"])
        tmp_dir.mkdir(parents=True, exist_ok=True)
        archive_path = tmp_dir / "update.tar.gz"
        
        urllib.request.urlretrieve(download_url, archive_path)
        set_update_state("installing", new_version, "Распаковка и установка...")

        web_root = Path(CONFIG["web_root"])
        cleanup_old_backups(str(web_root), max_backups=2)
        backup_dir = web_root.parent / f"{web_root.name}-backup-{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}"

        if web_root.exists():
            shutil.copytree(web_root, backup_dir, dirs_exist_ok=False)

        for item in web_root.iterdir():
            if item.is_file(): item.unlink()
            elif item.is_dir(): shutil.rmtree(item)

        with tarfile.open(archive_path, "r:gz") as tar:
            tar.extractall(web_root)

        for item in web_root.rglob("*"):
            item.chmod(0o755 if item.is_dir() else 0o644)

        shutil.rmtree(tmp_dir, ignore_errors=True)
        set_update_state("success", new_version, f"Обновление до v{new_version} завершено")
        log.info("Update to v%s completed successfully", new_version)
    except Exception as e:
        log.exception("Update failed")
        set_update_state("error", new_version, f"Ошибка: {e}")

# ==========================================
# 9. FLASK ROUTES (API)
# ==========================================
@app.get("/api/system/health")
def health():
    return jsonify({"ok": True, "time": datetime.now(timezone.utc).isoformat()})

@app.get("/api/system/status")
def status():
    """
    Возвращает явную информацию об окружении и возможностях.
    UI должен использовать блок 'capabilities' для отображения/скрытия кнопок,
    а не полагаться на dryRun.
    """
    return jsonify({
        "environment": {
            "type": CONFIG["env_type"],
            "isTermux": IS_TERMUX
        },
        "capabilities": CONFIG["capabilities"], # <-- ЯВНЫЙ ПРИЗНАК ДЛЯ UI
        "enabled": CONFIG["enabled"],
        "actionInProgress": action_in_progress(),
        "currentAction": state["action"] if action_in_progress() else None,
        "time": datetime.now(timezone.utc).isoformat(),
        "uptimeSeconds": get_uptime_seconds(),
        "cpuTempCelsius": get_cpu_temp_celsius(),
    })

@app.get("/api/system/update/check")
def check_update():
    if not CONFIG["enabled"] or not CONFIG.get("allow_update", True):
        return jsonify({"error": "updates disabled"}), 403
    current = get_current_version()
    latest_tag, download_url = check_github_release()
    with update_state_lock:
        update_state["currentVersion"] = current
    has_update = current is not None and latest_tag is not None and current != latest_tag
    return jsonify({
        "currentVersion": current, "availableVersion": latest_tag,
        "hasUpdate": has_update, "downloadUrl": download_url if has_update else None,
    })

@app.post("/api/system/update/install")
def install_update():
    if not CONFIG["enabled"] or not CONFIG.get("allow_update", True):
        return jsonify({"accepted": False, "error": "updates disabled"}), 403
    if CONFIG["require_action_header"] and request.headers.get("X-System-Action") != "true":
        return jsonify({"accepted": False, "error": "missing required header X-System-Action: true"}), 400
    
    with update_state_lock:
        if update_state["status"] in ("checking", "downloading", "installing"):
            return jsonify({"accepted": False, "error": "update already in progress"}), 409

    current = get_current_version()
    latest_tag, download_url = check_github_release()
    if not download_url or current == latest_tag:
        return jsonify({"accepted": False, "error": "no update available or already latest"}), 400

    if CONFIG["dry_run"]:
        return jsonify({"accepted": True, "dryRun": True, "newVersion": latest_tag})

    set_update_state("checking", latest_tag, "Проверка обновлений...")
    threading.Thread(target=run_update_install, args=(download_url, latest_tag), daemon=True).start()
    return jsonify({"accepted": True, "dryRun": False, "newVersion": latest_tag}), 202

@app.get("/api/system/update/status")
def update_status():
    with update_state_lock:
        return jsonify(dict(update_state))

def handle_action(action: str):
    if not CONFIG["enabled"]:
        return jsonify({"accepted": False, "error": "power control disabled"}), 503
        
    # Защита на уровне API: если действие не разрешено в текущем окружении, отвергаем сразу
    if action == "reboot" and not CONFIG["allow_reboot"]:
        return jsonify({"accepted": False, "error": "reboot is not supported or disabled in this environment"}), 403
    if action == "shutdown" and not CONFIG["allow_shutdown"]:
        return jsonify({"accepted": False, "error": "shutdown is not supported or disabled in this environment"}), 403
    if action == "stopmedia" and not CONFIG["allow_stopmedia"]:
        return jsonify({"accepted": False, "error": "stopmedia is disabled"}), 403
        
    if CONFIG["require_action_header"] and request.headers.get("X-System-Action") != "true":
        return jsonify({"accepted": False, "error": "missing required header X-System-Action: true"}), 400
    if not try_set_action(action):
        return jsonify({"accepted": False, "error": "action already in progress"}), 409

    if action == "stopmedia":
        threading.Thread(target=run_stopmedia, daemon=True).start()
    else:
        threading.Thread(target=run_action, args=(action,), daemon=True).start()

    # UI больше не должен использовать dryRun из этого ответа для принятия решений.
    # Этот флаг здесь оставлен только для отладки, если включен ручной POWER_DRY_RUN=true
    return jsonify({
        "accepted": True, 
        "action": action, 
        "dryRun": CONFIG["dry_run"], 
        "executeInSeconds": CONFIG["delay_seconds"]
    }), 202

@app.post("/api/system/actions/reboot")
def reboot(): return handle_action("reboot")

@app.post("/api/system/actions/shutdown")
def shutdown(): return handle_action("shutdown")

@app.post("/api/system/actions/stopmedia")
def stopmedia(): return handle_action("stopmedia")

if __name__ == "__main__":
    log.info("Starting system-api | Env: %s | Host: %s | Port: %s | Capabilities: %s", 
             CONFIG["env_type"], CONFIG["host"], CONFIG["port"], CONFIG["capabilities"])
    serve(app, host=CONFIG["host"], port=CONFIG["port"], threads=4)