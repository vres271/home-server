# 1. Создаем директорию для сервиса
mkdir -p ~/termux-system-api

# 2. Создаем виртуальное окружение и ставим зависимости
python -m venv ~/termux-system-api/.venv
~/termux-system-api/.venv/bin/pip install --upgrade pip
~/termux-system-api/.venv/bin/pip install flask waitress

# 3. Создаем файл приложения (вставляем код выше)
cat > ~/termux-system-api/system_app.py << 'PYTHON_EOF'
# (Вставьте весь код Python из блока выше сюда, или используйте текстовый редактор nano/micro)
PYTHON_EOF
# Подсказка: проще открыть nano ~/termux-system-api/system_app.py, вставить код и сохранить (Ctrl+O, Enter, Ctrl+X)

# 4. Создаем скрипт запуска
cat > ~/termux-system-api/start.sh << 'EOF'
#!/usr/bin/env bash
cd "$(dirname "$0")"
export POWER_WEB_ROOT="$HOME/orange-home-ui"
export POWER_DRY_RUN="true"
export POWER_PORT="8095"
exec .venv/bin/python system_app.py
EOF
chmod +x ~/termux-system-api/start.sh