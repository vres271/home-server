---

# 📱 Развертывание медиакомбайна на Android (Termux)

Данный документ описывает пошаговую установку на чистый **Termux** (без root-прав), сетевую архитектуру, обход ограничений песочницы Android, оптимизацию под флеш-память смартфона и правила эксплуатации медиа-сервера (на базе `orange-home-ui`). Включает в себя **System API** (мониторинг и обновление) и **TV Control API** (управление телевизором через ADB).

Готовые шаблоны конфигурационных файлов находятся в директории [`example/`](./example/).

---

## 🛠 Стек и актуальные версии ПО

* **Окружение:** Termux (устанавливать только из **F-Droid** или **GitHub**, версия из Google Play устарела)
* **Веб-сервер / Reverse Proxy:** `nginx 1.31.8`
* **Торрент-клиент:** `qBittorrent-nox v5.3.0` (`libtorrent 2.0`)
* **WebDAV-сервер (стриминг на ТВ/ПК):** `rclone v1.75.2-termux`
* **Бэкенд API (System & TV):** `Python 3`, `Flask`, `Waitress`
* **Управление ТВ:** `android-tools` (ADB)
* **Удаленный доступ:** `OpenSSH (sshd)`

---

## 🚀 Установка с нуля на чистый Termux

### 1. Базовая настройка и обновление пакетов
После первого запуска Termux обновите репозитории, базовые пакеты и создайте директорию для загрузок:

```bash
pkg update && pkg upgrade -y
mkdir -p ~/downloads
```

### 2. Установка необходимых пакетов
Установите веб-сервер, торрент-клиент, WebDAV-сервер, SSH, Python и инструменты ADB:

```bash
pkg install nginx qbittorrent-nox rclone openssh python android-tools -y
```

### 3. Настройка SSH-доступа (для управления с ПК)
Задайте пароль для текущего пользователя Termux и узнайте его имя и IP-адрес:

```bash
passwd
whoami
ifconfig wlan0 | grep inet
```
*Подключение с ПК выполняется по порту `8022`: `ssh <имя_пользователя>@<IP_СМАРТФОНА> -p 8022`.*

### 4. Развертывание конфигураций и бэкендов
Скопируйте шаблоны из папки [`example/`](./example/) и настройте Python-окружения:

```bash
# 1. Конфигурация Nginx и qBittorrent
cp example/nginx.conf $PREFIX/etc/nginx/nginx.conf
mkdir -p ~/.config/qBittorrent
cp example/qBittorrent.conf ~/.config/qBittorrent/qBittorrent.conf

# 2. Настройка System API (Мониторинг и обновления)
mkdir -p ~/termux-system-api
python -m venv ~/termux-system-api/.venv
~/termux-system-api/.venv/bin/pip install --upgrade pip flask waitress
# (Скопируйте содержимое example/system_app.py в ~/termux-system-api/system_app.py)

# 3. Настройка TV Control API (ADB управление)
mkdir -p ~/termux-tv-api
python -m venv ~/termux-tv-api/.venv
~/termux-tv-api/.venv/bin/pip install --upgrade pip flask waitress
# (Скопируйте содержимое example/tv_app.py и папку drivers/ в ~/termux-tv-api/)

# 4. Автозапуск и алиасы
cp example/bashrc ~/.bashrc
source ~/.bashrc
```

---

## 🔌 Карта портов и маршрутизация

Из-за отсутствия root-прав все службы разведены по высоким портам и проксируются через Nginx:

| Сервис / Назначение | Внутренний адрес | Внешний доступ (LAN) | Примечание |
| :--- | :--- | :--- | :--- |
| **Web UI (`orange-home-ui`)** | `127.0.0.1:8888` | `http://<IP>:8888` | Главный интерфейс + Reverse Proxy |
| **qBittorrent WebUI** | `127.0.0.1:8889` | Через Nginx (`/api/qbittorrent/`) | Внутренний порт изменен с 8080 |
| **WebDAV (Rclone)** | `0.0.0.0:8085` | `http://<IP>:8085` | Сетевая папка с фильмами для ТВ и ПК |
| **System API** | `127.0.0.1:8095` | Через Nginx (`/api/system/`) | Мониторинг, обновление UI, симуляция питания |
| **TV Control API** | `127.0.0.1:8096` | Через Nginx (`/api/media/`) | Сканирование сети, ADB команды, запуск плееров |
| **SSH-сервер** | `0.0.0.0:8022` | `ssh user@<IP> -p 8022` | Стандартный порт SSH в Termux |

---

## ⚙️ Архитектурные особенности и решения для Android

### 1. Веб-сервер и проксирование (Nginx)
* Сервер слушает порт `8888`. Запросы к API проксируются с очисткой заголовков CORS.
* Файлы конфигурации интерфейса (`config.json`, `version.json`) отдаются без кэширования, а статика кэшируется на 1 год.

### 2. Торрент-клиент и защита флеш-памяти (qBittorrent)
* Используется внутренняя память Termux (`~/downloads`), так как `/sdcard/` сильно режет скорость из-за FUSE.
* Триггер `OnTorrentAdded` сразу выставляет права `644` на файлы, позволяя `rclone` видеть их мгновенно.
* **Защита UFS/eMMC:** `DiskQueueSize=262144` (кэш в ОЗУ), `CoalesceReadWrite=true`, `Preallocation=true`.
* **Лимиты:** Отдача ограничена 100 КиБ/с, соединения до 100, автоостановка при рейтинге 1.05.

### 3. Стриминг по WebDAV (Rclone)
* Запущен с флагами `--dir-cache-time 5s` и `--poll-interval 5s` для мгновенного обновления списка файлов на ТВ.
* Флаг `--vfs-cache-mode minimal` обеспечивает плавную перемотку тяжелых MKV-файлов.

### 4. System API (Python/Flask)
* Предоставляет эндпоинты `/api/system/status` и `/api/system/update/*`.
* **Graceful fallback:** Поскольку root-прав нет, чтение температуры (`/sys/class/thermal/...`) и uptime корректно возвращает `null`, не вызывая падений. Команды питания (`reboot`/`shutdown`) работают в режиме `dry_run` (симуляция).

### 5. TV Control API (ADB)
* **Сканирование сети:** Эндпоинт `/api/media/discover` быстро сканирует подсеть `/24` на открытые порты 5555 и опрашивает `getprop` для получения реальных имен устройств (например, "Xiaomi Mi TV").
* **Умное построение ссылок:** Функция `build_media_url` автоматически определяет среду. На Orange Pi она генерирует `smb://`, а на Termux — `http://<IP_СМАРТФОНА>:8085/...`, что позволяет Nova Video Player на ТВ корректно воспроизводить файлы, раздаваемые `rclone`.
* **Настройки:** Сохраняет выбранный ТВ и плеер в `~/termux-tv-api/settings.json`.

---

## 💻 Деплой интерфейса с ПК (Windows)

Для быстрой отправки собранного UI на смартфон используйте скрипт `deploy/deploy-mobile.bat` (требует установленного Git for Windows / OpenSSH Client).

1. Узнайте в Termux: `whoami` (например, `u0_a438`) и `ifconfig wlan0 | grep inet` (например, `192.168.0.121`).
2. Впишите эти данные в начало файла `deploy-mobile.bat`.
3. Запустите в VS Code: `npm run deploy:mobile`.
4. *При первом подключении* введите `yes` для сохранения ключа и введите пароль, заданный через команду `passwd` в Termux.

---

## 🔄 Автозапуск и управление службами (`~/.bashrc`)

В Termux отсутствует `systemd`, поэтому `~/.bashrc` выполняется при каждом открытии сессии. 

```bash
# Автозапуск SSH-сервера
sshd

# Автозапуск сетевой папки (WebDAV)
pgrep -x rclone >/dev/null || nohup rclone serve webdav /data/data/com.termux/files/home/downloads --addr 0.0.0.0:8085 --vfs-cache-mode minimal --dir-cache-time 5s --poll-interval 5s >/dev/null 2>&1 &

# Автозапуск торрент-клиента и веб-сервера
pgrep -x qbittorrent-nox >/dev/null || qbittorrent-nox -d
pgrep -x nginx >/dev/null || nginx

# Автозапуск System API
pgrep -f "termux-system-api/system_app.py" >/dev/null || nohup /data/data/com.termux/files/home/termux-system-api/.venv/bin/python /data/data/com.termux/files/home/termux-system-api/system_app.py >/dev/null 2>&1 &

# Автозапуск TV Control API
pgrep -f "termux-tv-api/tv_app.py" >/dev/null || nohup /data/data/com.termux/files/home/termux-tv-api/.venv/bin/python /data/data/com.termux/files/home/termux-tv-api/tv_app.py >/dev/null 2>&1 &

# Алиас для безопасной остановки ВСЕХ служб
alias stopmedia="pkill -TERM qbittorrent-nox; nginx -s quit 2>/dev/null; pkill -TERM rclone; pkill -f 'system_app.py'; pkill -f 'tv_app.py'; sleep 2; pgrep -a 'rclone|qbittorrent|nginx|system_app|tv_app' && echo '⚠️ Что-то ещё завершается, подождите...' || echo '✅ Все службы чисто остановлены, Termux можно закрывать'"
```

---

## 🖥 Подключение сетевой папки на клиентах

### Smart TV (Android TV / Google TV)
Используйте **VLC** или **Nova Video Player**:
* **Протокол:** `HTTP` или `WebDAV`
* **Хост:** `<IP_СМАРТФОНА>`
* **Порт:** `8085`
* **Авторизация:** Не требуется

### Монтирование в Windows 10 / 11
1. **Настройка реестра (от Администратора):**
   ```cmd
   reg add "HKLM\SYSTEM\CurrentControlSet\Services\WebClient\Parameters" /v BasicAuthLevel /t REG_DWORD /d 2 /f
   reg add "HKLM\SYSTEM\CurrentControlSet\Services\WebClient\Parameters" /v FileSizeLimitInBytes /t REG_DWORD /d 4294967295 /f
   net stop WebClient && net start WebClient
   ```
2. **Подключение:** Проводник → «Подключить сетевой диск» → Путь: `http://<IP_СМАРТФОНА>:8085`

---

## 💡 Регламент эксплуатации на Android

1. **Энергосбережение:** В настройках батареи Android для Termux выберите режим **«Без ограничений»**.
2. **Блокировка сна (Wakelock):** В шторке уведомлений Termux должна быть активна кнопка **Acquire wakelock**, чтобы Wi-Fi не отключался при погашенном экране.
3. **Порядок выключения:** 
   - Введите команду `stopmedia` и дождитесь сообщения `✅ Все службы чисто остановлены...`
   - Нажмите кнопку **Exit** в уведомлении Termux для полной выгрузки из памяти.

---
