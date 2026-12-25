"""Processes the sound effects: cut, level, encode.

The table is art/soundfx/sounds.json. The first run makes it. One row of `clips` is one sound:
  {"clip": "blaster-shot-1", "category": "weapons", "source": "takes.wav", "window": [0.3, 1.2], "text": "", "use": "The blaster fires"}
  clip: <thing>-<event>-<take>. The game picks one take at random. source: the raw file in the inbox. window: a rough time
  range in it, in seconds. Leave it out for the whole file. text: the spoken words. Put each window around one sound only.

For each clip:
1. Cut. When the raw file is in art/soundfx/inbox/, the script finds the sound in the rough window
   (first and last 10 ms frame above the threshold), adds pre-roll, post-roll and fades, and writes
   the lossless master art/soundfx/masters/<category>/<clip>.flac. When the raw file is gone, the
   existing master stays. The masters are the source of truth after the raw files go to the Trash.
2. Level. The script sets each master to the same maximum momentary loudness (see loudness.py).
   A lookahead limiter holds the peaks at the ceiling. Output: game/assets/sounds/<category>/<clip>.mp3
   (`out` in the table: another folder of the project).
3. Record. art/soundfx/manifest.json holds the cut points and levels. review/audio/sounds.html is a
   listening page.

Clean. A table entry with `"clean": true` first loses the steady noise of the recording (rain, wind, hum): `cleanFilter`.

Loops. A table entry with `"loop": true` is one full turn of a loop: the script does not cut or fade it. The game
file has `loopPadMs` of the end of the turn before it and of the start of the turn after it. So the loop has no gap,
also when an mp3 decoder adds some milliseconds of silence. loops.json beside the game files gives the game the loop points.

Usage:
  python3 tools/audio/sounds.py           Processes all clips.
  python3 tools/audio/sounds.py --check   Fails when a file is missing, stale, silent or off level.
Needs ffmpeg in the PATH.
"""

import json
import os
import runpy
import subprocess
import sys
import tempfile
from html import escape

import numpy as np
from scipy.ndimage import minimum_filter1d, uniform_filter1d

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from loudness import RATE, max_momentary_lufs, peak_db  # noqa: E402

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
TABLE = os.path.join(PROJECT, "art", "soundfx", "sounds.json")
SFX = os.path.join(PROJECT, "art", "soundfx")
INBOX = os.path.join(SFX, "inbox")
MASTERS = os.path.join(SFX, "masters")
MANIFEST = os.path.join(SFX, "manifest.json")
REVIEW = os.path.join(PROJECT, "review", "audio", "sounds.html")
# The game files. `out` in the table gives another folder of the project.
OUT = os.path.join(GAME, "assets", "sounds")
if os.path.exists(TABLE):
    with open(TABLE, encoding="utf-8") as _table:
        OUT = os.path.join(PROJECT, json.load(_table).get("out") or OUT)
LOOPS = os.path.join(OUT, "loops.json")
START = {"_": "The sounds of the game. tools/audio/sounds.py reads this table and explains it.",
         "settings": {"thresholdDb": -50, "frameMs": 10, "preRollMs": 30, "postRollMs": 120, "fadeInMs": 5, "fadeOutMs": 60, "targetLufs": -16,
                      "loudnessToleranceDb": 0.5, "ceilingDb": -1.5, "limiterHoldMs": 10, "cleanFilter": "highpass=f=80,afftdn=nr=12:nf=-50:tn=1",
                      "loopPadMs": 100, "maxLimiterDb": 6, "mp3Quality": 2},
         "clips": []}
TABLE_FIELDS = ("clip", "category", "source", "text", "use")


def rel(path):
    return os.path.relpath(path, PROJECT)


def decode(path, audio_filter=None):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, *(["-af", audio_filter] if audio_filter else []), "-f", "f32le", "-ac", "1", "-ar", str(RATE), "-"],
                         check=True, capture_output=True).stdout
    samples = np.frombuffer(raw, dtype=np.float32).astype(np.float64)
    if samples.size == 0:
        raise SystemExit(f"ffmpeg decoded no samples from {rel(path)}.")
    return samples


def encode(samples, path, codec_args):
    """Writes mono float samples with ffmpeg. Writes a temporary file first, then renames it."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(suffix=os.path.splitext(path)[1], dir=os.path.dirname(path))
    os.close(fd)
    try:
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-",
                        *codec_args, "-map_metadata", "-1", tmp],
                       input=samples.astype(np.float32).tobytes(), check=True)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def paths(c):
    return (os.path.join(MASTERS, c["category"], c["clip"] + ".flac"),
            os.path.join(OUT, c["category"], c["clip"] + ".mp3"))


def find_sound(samples, window, s):
    """Returns (start, end) in seconds of the sound inside the window."""
    frame = int(RATE * s["frameMs"] / 1000)
    a, b = int(window[0] * RATE), min(int(window[1] * RATE), samples.size)
    part = samples[a:b]
    count = part.size // frame
    rms = np.sqrt(np.mean(part[: count * frame].reshape(count, frame) ** 2, axis=1) + 1e-12)
    loud = np.nonzero(20 * np.log10(rms) > s["thresholdDb"])[0]
    if loud.size == 0:
        raise SystemExit(f"No sound above {s['thresholdDb']} dB in window {window}.")
    start = (a + loud[0] * frame) / RATE - s["preRollMs"] / 1000
    end = (a + (loud[-1] + 1) * frame) / RATE + s["postRollMs"] / 1000
    return round(max(window[0], start), 3), round(min(window[1], end, samples.size / RATE), 3)


def cut(raw, start, end, s):
    x = raw[int(start * RATE):int(end * RATE)].copy()
    fade_in, fade_out = int(s["fadeInMs"] * RATE / 1000), int(s["fadeOutMs"] * RATE / 1000)
    x[:fade_in] *= np.linspace(0, 1, fade_in)
    x[-fade_out:] *= np.linspace(1, 0, fade_out)
    return x


def limit(x, ceiling_db, hold_ms):
    """Lookahead peak limiter. The gain drops before each peak and never lets a sample pass the ceiling."""
    ceiling = 10 ** (ceiling_db / 20)
    need = np.minimum(1.0, ceiling / np.maximum(np.abs(x), 1e-12))
    radius = max(1, int(hold_ms * RATE / 1000))
    # Minimum over +-radius, then an average over +-radius/2: the average at a peak never exceeds the need.
    gain = uniform_filter1d(minimum_filter1d(need, 2 * radius + 1), radius + 1)
    return x * np.minimum(gain, need), float(-20 * np.log10(gain.min()))


def level(master, s):
    """Returns the levelled samples, the gain in dB and the largest limiter reduction in dB.

    The limiter may take off at most maxLimiterDb. A clip with a sharp peak that needs more stays
    under the loudness target: more limiting makes it sound flat and distorted.
    """
    gain_db = s["targetLufs"] - max_momentary_lufs(master)
    for _ in range(12):
        y, reduction = limit(master * 10 ** (gain_db / 20), s["ceilingDb"], s["limiterHoldMs"])
        if reduction > s["maxLimiterDb"] + 0.05:
            gain_db -= reduction - s["maxLimiterDb"]
            continue
        miss = s["targetLufs"] - max_momentary_lufs(y)
        if abs(miss) < 0.1 or (miss > 0 and reduction > s["maxLimiterDb"] - 0.1):
            break
        gain_db += miss
    return y, round(gain_db, 2), round(max(0.0, reduction), 2)


def encode_game_file(y, path, gain, s):
    """Writes the mp3. The encoder can put a hard-limited peak above the ceiling.

    Then the clip gets quieter by the overshoot and the script encodes it again.
    Returns the samples and the gain in dB that the file has.
    """
    for _ in range(3):
        encode(y, path, ["-c:a", "libmp3lame", "-q:a", str(s["mp3Quality"])])
        over = peak_db(decode(path)) - s["ceilingDb"]
        if over <= 0.1:
            return y, round(gain, 2)
        y = y * 10 ** (-over / 20)
        gain -= over
    raise SystemExit(f"{rel(path)} stays above the ceiling {s['ceilingDb']} dB after 3 encodes.")


def load_manifest():
    try:
        with open(MANIFEST, encoding="utf-8") as f:
            return {e["clip"]: e for e in json.load(f)["clips"]}
    except FileNotFoundError:
        return {}


def load_table():
    with open(TABLE, encoding="utf-8") as f:
        table = json.load(f)
    names = [c["clip"] for c in table["clips"]]
    for n in set(names):
        if names.count(n) > 1:
            raise SystemExit(f"The clip name {n} occurs {names.count(n)} times in {rel(TABLE)}.")
    return table["settings"], table["clips"]


def process(s, clips):
    old = load_manifest()
    raws = {}
    entries = []
    for c in clips:
        master_path, out_path = paths(c)
        raw_path = os.path.join(INBOX, c["source"])
        if os.path.exists(raw_path):
            audio_filter = s["cleanFilter"] if c.get("clean") else None
            key = (raw_path, audio_filter)
            if key not in raws:
                raws[key] = decode(raw_path, audio_filter)
            raw = raws[key]
            if c.get("loop"):
                start, end = 0.0, round(raw.size / RATE, 3)
                master = raw
            else:
                start, end = find_sound(raw, c.get("window", [0, raw.size / RATE]), s)
                # A table entry can set its own fade-in.
                master = cut(raw, start, end, {**s, "fadeInMs": c.get("fadeInMs", s["fadeInMs"])})
            encode(master, master_path, ["-c:a", "flac", "-sample_fmt", "s32", "-bits_per_raw_sample", "24"])
            how = "cut"
        elif os.path.exists(master_path) and c["clip"] in old:
            start, end = old[c["clip"]]["start"], old[c["clip"]]["end"]
            master = decode(master_path)
            how = "master"
        else:
            raise SystemExit(f"{c['clip']}: no raw file {rel(raw_path)} and no master {rel(master_path)}.")
        pad = int(s["loopPadMs"] * RATE / 1000)
        y, level_gain, reduction = level(np.concatenate([master[-pad:], master, master[:pad]]) if c.get("loop") else master, s)
        y, gain = encode_game_file(y, out_path, level_gain, s)
        e = {**{k: c[k] for k in TABLE_FIELDS}, "file": rel(out_path), "master": rel(master_path),
             "start": start, "end": end, "seconds": round(master.size / RATE, 3),
             "sourceLufs": round(max_momentary_lufs(master), 1), "gainDb": gain, "limiterDb": reduction,
             "encoderDb": round(level_gain - gain, 2),
             "lufs": round(max_momentary_lufs(y), 1), **({"loop": True} if c.get("loop") else {})}
        problem = file_problem(e, s)
        if problem:
            raise SystemExit(problem)
        entries.append(e)
        under = f"  {e['lufs'] - s['targetLufs']:+.1f} dB under target (limiter or encoder cap)" if e["lufs"] < s["targetLufs"] - s["loudnessToleranceDb"] else ""
        print(f"{how:6} {c['clip']:28} gain {gain:+5.1f} dB  limiter {reduction:4.1f} dB{under}")
    fd, tmp = tempfile.mkstemp(suffix=".json", dir=SFX)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"about": "Written by tools/audio/sounds.py. Do not edit. Change art/soundfx/sounds.json.",
                   "settings": s, "clips": entries}, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, MANIFEST)
    os.makedirs(OUT, exist_ok=True)
    with open(LOOPS + ".tmp", "w", encoding="utf-8") as f:
        f.write(loops_text(entries, s))
    os.replace(LOOPS + ".tmp", LOOPS)
    write_review(entries, s)
    print(f"Wrote {len(entries)} clips, {rel(MANIFEST)} and {rel(REVIEW)}.")


def loops_text(entries, s):
    """The loop points of the game files in seconds."""
    loops = {e["clip"]: {"start": s["loopPadMs"] / 1000, "seconds": e["seconds"]} for e in entries if e.get("loop")}
    return json.dumps({"_": "Written by tools/audio/sounds.py. Do not edit.", "loops": loops}, indent=2) + "\n"


def file_problem(e, s):
    """Returns a problem text when the game file is silent, short or off level, else None."""
    y = decode(os.path.join(PROJECT, e["file"]))
    lufs, peak = max_momentary_lufs(y), peak_db(y)
    if peak < s["thresholdDb"] + 20:
        return f"{e['file']} is near silent (peak {peak:.1f} dB)."
    if y.size / RATE < e["seconds"] - 0.05:
        return f"{e['file']} is {y.size / RATE:.2f} s long, not {e['seconds']} s."
    if abs(lufs - e["lufs"]) > s["loudnessToleranceDb"]:
        return f"{e['file']} is at {lufs:.1f} LUFS, not {e['lufs']} as in the manifest."
    # A clip is capped when the limiter is at its maximum, or when the mp3 encoder put a sharp peak
    # above the ceiling and the clip got quieter for it (encoderDb). Both can leave it under the target.
    capped = e["limiterDb"] >= s["maxLimiterDb"] - 0.1 or e.get("encoderDb", 0) > 0
    if e["lufs"] < s["targetLufs"] - s["loudnessToleranceDb"] and not capped:
        return f"{e['file']} is at {lufs:.1f} LUFS, not {s['targetLufs']}."
    if peak > s["ceilingDb"] + 0.5:
        return f"{e['file']} peaks at {peak:.1f} dB, above the ceiling {s['ceilingDb']}."
    return None


def check(s, clips):
    problems = []
    old = load_manifest()
    try:
        with open(MANIFEST, encoding="utf-8") as f:
            if json.load(f)["settings"] != s:
                problems.append("The settings changed since the last run.")
    except FileNotFoundError:
        problems.append(f"{rel(MANIFEST)} is missing.")
    known = {rel(MANIFEST), rel(LOOPS), rel(TABLE)}
    if not os.path.exists(LOOPS) or open(LOOPS, encoding="utf-8").read() != loops_text(old.values(), s):
        problems.append(f"{rel(LOOPS)} is missing or stale.")
    for c in clips:
        master_path, out_path = paths(c)
        known |= {rel(master_path), rel(out_path)}
        e = old.get(c["clip"])
        if not e or any(e[k] != c[k] for k in TABLE_FIELDS) or bool(e.get("loop")) != bool(c.get("loop")):
            problems.append(f"{c['clip']} is not in the manifest or its table entry changed.")
        elif not os.path.exists(master_path) or not os.path.exists(out_path):
            problems.append(f"{c['clip']}: the master or the game file is missing.")
        elif os.path.getmtime(out_path) < os.path.getmtime(master_path):
            problems.append(f"{e['file']} is older than its master.")
        else:
            problems.append(file_problem(e, s))
    for folder, _, files in [entry for top in dict.fromkeys((SFX, OUT)) for entry in os.walk(top)]:
        if os.path.commonpath([folder, INBOX]) == INBOX:
            continue
        for name in files:
            path = rel(os.path.join(folder, name))
            if not name.startswith(".") and path not in known:
                problems.append(f"{path} is not in the table.")
    problems = [p for p in problems if p]
    if problems:
        print("Sound effects are stale. Run: python3 tools/audio/sounds.py")
        print("\n".join("  " + p for p in problems))
        sys.exit(1)
    print(f"Sound effects OK: {len(clips)} clips at {s['targetLufs']} LUFS.")


def write_review(entries, s):
    rows = "\n".join(
        f"<tr><td><b>{escape(e['clip'])}</b></td><td><audio controls preload=none src=\"../../{escape(e['file'])}\">"
        f"</audio></td><td>{escape(e['text'])}</td><td>{escape(e['use'])}</td>"
        f"<td>{e['gainDb']:+.1f} dB</td><td>{escape(e['source'])} {e['start']:.2f}-{e['end']:.2f} s</td></tr>"
        for e in entries)
    page = ("<!DOCTYPE html><meta charset=utf-8><title>Sound effects</title>"
            "<style>body{font:15px system-ui;margin:24px;background:#1b1d21;color:#eee}"
            "td{padding:6px 12px;border-bottom:1px solid #333}audio{height:32px}</style>"
            f"<h1>Sound effects ({len(entries)}, all at {s['targetLufs']} LUFS)</h1>"
            "<table><tr><th>Clip</th><th></th><th>Text</th><th>Use</th><th>Gain</th><th>Raw file</th></tr>"
            f"{rows}</table>")
    os.makedirs(os.path.dirname(REVIEW), exist_ok=True)
    with open(REVIEW, "w", encoding="utf-8") as f:
        f.write(page)


def main():
    # A typing error must not write all sound files again.
    unknown = [arg for arg in sys.argv[1:] if arg != "--check"]
    if unknown:
        raise SystemExit(f"Unknown option {unknown[0]}.\n\n{__doc__}")
    if not os.path.exists(TABLE):
        os.makedirs(INBOX, exist_ok=True)
        with open(TABLE, "w", encoding="utf-8") as f:
            json.dump(START, f, indent=2)
        raise SystemExit(f"Made {rel(TABLE)}. Put the raw files into {rel(INBOX)}, add a row to `clips` for each sound, and run the script again.")
    s, clips = load_table()
    if "--check" in sys.argv:
        check(s, clips)
    else:
        process(s, clips)


if __name__ == "__main__":
    main()
