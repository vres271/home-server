# 📱 Развертывание Home Server UI на Termux (Android)

Краткое руководство по настройке стека: Nginx + qBittorrent + Python APIs (System, TV, Battery) + Rclone + Angular UI.

## ⚠️ Предварительные требования
1. Установлен **Termux** (желательно с F-Droid).
2. Установлено приложение **Termux:API** (из F-Droid или Google Play).
3. Настроена авторизация по SSH-ключу между ПК и смартфоном (порт 8022).

---

## Шаг 1: Базовые пакеты и репозитории
qBittorrent находится в репозитории `x11`, его нужно включить первым.

```bash
pkg install x11-repo -y
pkg update -y
pkg install nginx qbittorrent-nox rclone python python-pip git iproute2 termux-api android-tools openssh nano -y
```
*(Если спросит про конфиги, например `openssl.cnf`, выбирайте **Y**)*.

---

## Шаг 2: Создание структуры папок
```bash
mkdir -p ~/downloads
mkdir -p ~/.config/orange-home-ui
mkdir -p ~/orange-home-ui
mkdir -p ~/termux-system-api
mkdir -p ~/termux-tv-api
mkdir -p ~/termux-battery-api
mkdir -p ~/.config/qBittorrent
mkdir -p /data/data/com.termux/files/usr/etc/nginx/conf.d
```

---

## Шаг 3: Конфигурация сервисов

### 3.1. Очистка главного конфига Nginx
```bash
nano /data/data/com.termux/files/usr/etc/nginx/nginx.conf
```
Вставить и сохранить (`Ctrl+O`, `Enter`, `Ctrl+X`):
```nginx
worker_processes 1;
events { worker_connections 1024; }
http {
    include       mime.types;
    default_type  application/octet-stream;
    sendfile      on;
    keepalive_timeout 65;
    resolver 8.8.8.8 1.1.1.1 valid=300s;
    include /data/data/com.termux/files/usr/etc/nginx/conf.d/*.conf;
}
```

### 3.2. Конфиг проксирования (Orange Home UI)
```bash
nano /data/data/com.termux/files/usr/etc/nginx/conf.d/orange-home-ui.conf
```
Вставить (порты и пути адаптированы под Termux):
```nginx
server {
    listen 0.0.0.0:8888; # Важно: 0.0.0.0 для избежания проблем с IPv6 в Termux
    server_name localhost;
    client_max_body_size 50M;

    location = /config.json {
        alias /data/data/com.termux/files/home/.config/orange-home-ui/config.json;
        expires -1; add_header Cache-Control "no-store, no-cache";
    }

    location /api/search/ { proxy_pass https://vres271.fvds.ru:8443/api/search/; proxy_set_header Host vres271.fvds.ru; }
    location /api/content/ { proxy_pass https://vres271.fvds.ru:8443/api/content/; proxy_set_header Host vres271.fvds.ru; }
    location /api/assets/ { proxy_pass https://vres271.fvds.ru:8443/api/assets/; proxy_set_header Host vres271.fvds.ru; }
    
    location /api/qbittorrent/ {
        proxy_pass http://127.0.0.1:8889/;
        proxy_set_header Host $host; proxy_read_timeout 300s;
    }
    location /api/system/ { proxy_pass http://127.0.0.1:8095; }
    location /api/media/ { proxy_pass http://127.0.0.1:8096; }
    location /api/battery/ { proxy_pass http://127.0.0.1:8097; }

    location / {
        root /data/data/com.termux/files/home/orange-home-ui;
        index index.html; try_files $uri $uri/ /index.html;
    }
}
```

### 3.3. Конфиг qBittorrent
```bash
nano ~/.config/qBittorrent/qBittorrent.conf
```
Убедиться, что ключевые строки выглядят так (исправлен путь сохранения!):
```ini
[Network]
Downloads\SavePath=/data/data/com.termux/files/home/downloads

[WebUI]
Port=8889
Username=admin
Password=admin
LocalHostAuth=false
```

### 3.4. Конфиг фронтенда
```bash
nano ~/.config/orange-home-ui/config.json
```
Вставить рабочий JSON, где `"defaultSavePath": "/data/data/com.termux/files/home/downloads"`.

---

## Шаг 4: Настройка Python API

Для каждой из трех папок (`~/termux-system-api`, `~/termux-tv-api`, `~/termux-battery-api`) выполнить:
```bash
cd ~/termux-<имя_api>
python -m venv .venv
source .venv/bin/activate
pip install flask waitress
deactivate
```
> **Важно:** Скопировать папку `drivers` с ПК в `~/termux-tv-api/` через `scp`, так как она требуется для `tv_app.py`.

---

## Шаг 5: Разрешения Android и Termux:API
1. Зайдите в **Настройки Android** → **Приложения** → **Termux** → **Разрешения**.
2. Выдайте разрешение **"Файлы и медиаконтент"** (Storage).
3. В Termux выполните `termux-battery-status`. При первом запуске разрешите доступ во всплывающем окне Android.

---

## Шаг 6: Автозапуск (.bashrc)
```bash
nano ~/.bashrc
```
Добавить в конец файла:
```bash
# Автозапуск сервисов
sshd
rclone serve webdav ~/downloads --addr 0.0.0.0:8085 --vfs-cache-mode minimal --dir-cache-time 5s --poll-interval 5s &
qbittorrent-nox -d
nginx

cd ~/termux-system-api && nohup .venv/bin/python system_app.py >/dev/null 2>&1 &
cd ~/termux-tv-api && nohup .venv/bin/python tv_app.py >/dev/null 2>&1 &
cd ~/termux-battery-api && nohup .venv/bin/python battery_app.py >/dev/null 2>&1 &

alias stopmedia="pkill -f 'system_app.py|tv_app.py|battery_app.py'"
```
Применить: `source ~/.bashrc`

---

## Шаг 7: Деплой UI с ПК
На компьютере (Git Bash) выполнить скрипт деплоя (замените IP и пользователя на актуальные):
```bash
#!/bin/bash
TARGET_IP="192.168.0.130"
TERMUX_USER="u0_a247"
PORT=8022
DEST_DIR="~/orange-home-ui"
LOCAL_DIST="dist/orange-home-ui/browser"

ssh -p $PORT $TERMUX_USER@$TARGET_IP "rm -rf $DEST_DIR/*" || true
scp -P $PORT -r $LOCAL_DIST/* $TERMUX_USER@$TARGET_IP:$DEST_DIR/
```

---

## Шаг 8: Финальная проверка
Выполнить в Termux:
```bash
pgrep -fa "sshd|rclone|qbittorrent-nox|nginx|system_app.py|tv_app.py|battery_app.py"
```
**Ожидаемый результат:** 7 строк с запущенными процессами.

**Проверка в браузере:**
1. UI: `http://192.168.0.130:8888`
2. qBittorrent: `http://192.168.0.130:8889` (admin / admin)
3. API Батареи: `http://192.168.0.130:8888/api/battery/current`
