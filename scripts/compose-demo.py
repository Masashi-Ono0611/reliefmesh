"""Mixes the narration into the raw recording and fast-forwards long Testnet waits.

usage: python3 -I scripts/compose-demo.py <raw.webm> <out.mp4> <out.srt>
Reads demo/raw/cues.json ({"cues": [{id, t}], "ff": [[start, end]]}), demo/vo-proc/<id>.wav,
demo/vo-proc/durations.json and demo/narration.json. Narration is never sped up: the waits that are
fast-forwarded were recorded after the previous line had finished.
"""
import json
import subprocess
import sys

SPEED = 8.0
raw, out_mp4, out_srt = sys.argv[1:4]
log = json.load(open("demo/raw/cues.json"))
cues, ff = log["cues"], sorted(log["ff"])
dur = json.load(open("demo/vo-proc/durations.json"))
text = {x["id"]: x["text"] for x in json.load(open("demo/narration.json"))}
total = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", raw],
                             capture_output=True, text=True, check=True).stdout)
rate = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate",
                      "-of", "csv=p=0", raw], capture_output=True, text=True, check=True).stdout.strip()
num, den = (rate.split("/") + ["1"])[:2]
fps = float(num) / float(den)
snap = lambda t: round(t * fps) / fps  # cut on frame boundaries so the remapped audio matches the cut video
ff = [(snap(a), snap(b)) for a, b in ff]

# segments: (start, end, speed)
segs, pos = [], 0.0
for a, b in ff:
    if b - a < 1 or a < pos:
        continue
    segs.append((pos, a, 1.0))
    segs.append((a, b, SPEED))
    pos = b
segs.append((pos, total, 1.0))


def remap(t):
    out = 0.0
    for a, b, k in segs:
        if t <= b:
            return out + (max(t, a) - a) / k
        out += (b - a) / k
    return out


for c in cues:  # a line must not start inside a fast-forwarded stretch
    for a, b, k in segs:
        if k != 1.0 and a < c["t"] < b:
            sys.exit(f"cue {c['id']} at {c['t']} falls inside a fast-forward segment")

parts, labels = [], ""
for i, (a, b, k) in enumerate(segs):
    parts.append(f"[0:v]trim=start={a:.3f}:end={b:.3f},setpts=(PTS-STARTPTS)/{k}[v{i}]")
    labels += f"[v{i}]"
parts.append(f"{labels}concat=n={len(segs)}:v=1:a=0,fps=30[vout]")
args = ["-i", raw]
for i, c in enumerate(cues, start=1):
    args += ["-i", f"demo/vo-proc/{c['id']}.wav"]
    ms = max(0, int(remap(c["t"]) * 1000))
    parts.append(f"[{i}:a]adelay={ms}|{ms}[a{i}]")
amix = "".join(f"[a{i}]" for i in range(1, len(cues) + 1))
parts.append(f"{amix}amix=inputs={len(cues)}:normalize=0,loudnorm=I=-14:TP=-1.5,aresample=48000[aout]")

subprocess.run(["ffmpeg", "-y", "-v", "error", *args, "-filter_complex", ";".join(parts),
                "-map", "[vout]", "-map", "[aout]", "-c:v", "libx264", "-preset", "slow", "-crf", "26",
                "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out_mp4], check=True)


def ts(s):
    ms = int(round(s * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"


with open(out_srt, "w") as f:
    for i, c in enumerate(cues, start=1):
        t = remap(c["t"])
        f.write(f"{i}\n{ts(t)} --> {ts(t + dur[c['id']])}\n{text[c['id']]}\n\n")
print(f"fast-forwarded {sum(b - a for a, b, k in segs if k != 1.0):.1f}s of waiting at {SPEED}x")
