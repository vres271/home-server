# Автозапуск домашнего медиа-сервера
sshd

# Автозапуск сетевой папки (WebDAV) для просмотра фильмов на ТВ/ПК
pgrep -x rclone >/dev/null || nohup rclone serve webdav /data/data/com.termux/files/home/downloads --addr 0.0.0.0:8085 --vfs-cache-mode minimal --dir-cache-time 5s --poll-interval 5s >/dev/null 2>&1 &
pgrep -x qbittorrent-nox >/dev/null || qbittorrent-nox -d
pgrep -x nginx >/dev/null || nginx

# Автозапуск System API
pgrep -f "system_app.py" >/dev/null || nohup /data/data/com.termux/files/home/termux-system-api/.venv/bin/python /data/data/com.termux/files/home/termux-system-api/system_app.py >/dev/null 2>&1 &

# Автозапуск TV API (ADB управление)
pgrep -f "termux-tv-api/tv_app.py" >/dev/null || nohup /data/data/com.termux/files/home/termux-tv-api/.venv/bin/python /data/data/com.termux/files/home/termux-tv-api/tv_app.py >/dev/null 2>&1 &

# Автозапуск Battery API
pgrep -f "termux-battery-api/battery_app.py" >/dev/null || nohup /data/data/com.termux/files/home/termux-battery-api/.venv/bin/python /data/data/com.termux/files/home/termux-battery-api/battery_app.py >/dev/null 2>&1 &

# Автозапуск SOSNA API (Управление гирляндой)
pgrep -f "sosna_app.py" >/dev/null || nohup /data/data/com.termux/files/home/sosna-api/.venv/bin/python /data/data/com.termux/files/home/sosna-api/sosna_app.py >/dev/null 2>&1 &

alias stopmedia="pkill -TERM qbittorrent-nox; nginx -s quit 2>/dev/null; pkill -TERM rclone; pkill -f 'system_app.py'; pkill -f 'tv_app.py'; pkill -f 'battery_app.py'; pkill -f 'sosna_app.py'; sleep 2; pgrep -a 'rclone|qbittorrent|nginx|system_app|tv_app|sosna_app' && echo '⚠️ Что-то ещё завершается, подождите...' || echo '✅ Все службы чисто остановлены, Termux можно закрывать'"