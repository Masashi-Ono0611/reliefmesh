#!/bin/bash
# Re-records demo/reliefmesh-demo.mp4 against a fresh, isolated Testnet setup.
# Needs: node 24, npx playwright install chromium, ffmpeg. Takes ~8 minutes (Testnet + a live expiry).
set -euo pipefail
cd "$(dirname "$0")/.."
DIR=data-rec
PORT=3100
rm -rf "$DIR" demo/raw && mkdir -p "$DIR" demo
export DATA_DIR=$DIR DOTENV_CONFIG_PATH=$DIR/.env
node scripts/setup-wallets.mjs > "$DIR/setup.log" 2>&1
node scripts/acquire-rlusd.mjs 40 > "$DIR/acq.log" 2>&1
PORT=$PORT PUBLIC_URL=http://localhost:$PORT KEEPER_AUTO=0 DEMO_EXPIRY_SECONDS=100 DAILY_EXPIRY_SECONDS=600 \
  node server.mjs > "$DIR/server.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do curl -sf -o /dev/null "http://localhost:$PORT/api/state" && break; sleep 2; done
BASE=http://localhost:$PORT node scripts/record-demo.mjs > "$DIR/record.log" 2>&1
RAW=$(ls demo/raw/*.webm)
ffmpeg -y -v error -i "$RAW" -filter:v "setpts=PTS/1.05,fps=30" -c:v libx264 -preset slow -crf 26 \
  -pix_fmt yuv420p -movflags +faststart -an demo/reliefmesh-demo.mp4
DUR=$(ffprobe -v error -show_entries format=duration -of csv=p=0 demo/reliefmesh-demo.mp4)
echo "VIDEO_OK duration=${DUR}s size=$(wc -c < demo/reliefmesh-demo.mp4) bytes"
