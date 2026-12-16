#!/bin/bash
set -e

# ========================================================
# SETTINGS
# ========================================================
TARGET_IP=${1:-192.168.0.121}
TERMUX_USER=${2:-u0_a438}
PORT=8022
DEST_DIR="~/orange-home-ui"
LOCAL_DIST="dist/orange-home-ui/browser"
# ========================================================

echo "========================================================"
echo "Deploy UI to smartphone (Termux)"
echo "Target: $TERMUX_USER@$TARGET_IP:$PORT"
echo "========================================================"

# Build if needed
if [ ! -d "$LOCAL_DIST" ]; then
    echo "Build folder not found. Running npm run build:versioned..."
    npm run build:versioned
fi

echo "Cleaning old version on smartphone..."
ssh -p $PORT $TERMUX_USER@$TARGET_IP "rm -rf $DEST_DIR/*" || true

echo "Copying files (this may take 10-30 seconds)..."
scp -P $PORT -r $LOCAL_DIST/* $TERMUX_USER@$TARGET_IP:$DEST_DIR/

echo "========================================================"
echo "✅ Deploy completed successfully!"
echo "Refresh browser with Ctrl+F5"
echo "========================================================"