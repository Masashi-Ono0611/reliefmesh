#!/bin/bash
# Re-records demo/reliefmesh-demo.mp4 against a fresh, isolated Testnet setup.
# Needs: node 24, npx playwright install chromium, ffmpeg, python3. Takes ~8 minutes (Testnet + a live expiry).
# Narration: if demo/vo/<id>.wav exists for every line in demo/narration.json (generated with OpenAI TTS,
# see README "Demo video"), the recording is paced by the clips and they are mixed in. Otherwise captions only.
set -euo pipefail
cd "$(dirname "$0")/.."
DIR=data-rec
PORT=3100
rm -rf "$DIR" demo/raw demo/vo-proc && mkdir -p "$DIR" demo/raw

NARRATED=0
if python3 -I -c 'import json,os,sys; d=json.load(open("demo/narration.json")); sys.exit(0 if all(os.path.isfile("demo/vo/%s.wav" % x["id"]) for x in d) else 1)'; then
  NARRATED=1
  mkdir -p demo/vo-proc
  # trim leading/trailing silence and speed speech up slightly so the video stays under 5 minutes
  for f in demo/vo/n*.wav; do
    ffmpeg -y -v error -i "$f" -af "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,atempo=1.12" \
      -ar 24000 -ac 1 "demo/vo-proc/$(basename "$f")"
  done
  python3 -I - > demo/vo-proc/durations.json <<'EOF'
import json, subprocess
d = json.load(open("demo/narration.json"))
out = {}
for x in d:
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0",
                        f"demo/vo-proc/{x['id']}.wav"], capture_output=True, text=True, check=True)
    out[x["id"]] = round(float(r.stdout), 3)
print(json.dumps(out))
EOF
fi

export DATA_DIR=$DIR DOTENV_CONFIG_PATH=$DIR/.env
node scripts/setup-wallets.mjs > "$DIR/setup.log" 2>&1
node scripts/acquire-rlusd.mjs 40 > "$DIR/acq.log" 2>&1
PORT=$PORT PUBLIC_URL=http://localhost:$PORT KEEPER_AUTO=0 DEMO_EXPIRY_SECONDS=100 DAILY_EXPIRY_SECONDS=600 \
  node server.mjs > "$DIR/server.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do curl -sf -o /dev/null "http://localhost:$PORT/api/state" && break; sleep 2; done
if [ "$NARRATED" = 1 ]; then
  BASE=http://localhost:$PORT VO_DURATIONS=demo/vo-proc/durations.json node scripts/record-demo.mjs > "$DIR/record.log" 2>&1
else
  BASE=http://localhost:$PORT node scripts/record-demo.mjs > "$DIR/record.log" 2>&1
fi
RAW=$(ls demo/raw/*.webm)

if [ "$NARRATED" = 1 ]; then
  python3 -I scripts/compose-demo.py "$RAW" demo/reliefmesh-demo.mp4 demo/reliefmesh-demo.srt
else
  ffmpeg -y -v error -i "$RAW" -filter:v "setpts=PTS/1.05,fps=30" -c:v libx264 -preset slow -crf 26 \
    -pix_fmt yuv420p -movflags +faststart -an demo/reliefmesh-demo.mp4
  rm -f demo/reliefmesh-demo.srt  # narration subtitles would not match a captions-only video
fi
DUR=$(ffprobe -v error -show_entries format=duration -of csv=p=0 demo/reliefmesh-demo.mp4)
echo "VIDEO_OK narrated=$NARRATED duration=${DUR}s size=$(wc -c < demo/reliefmesh-demo.mp4) bytes"
