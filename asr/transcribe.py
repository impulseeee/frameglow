"""Offline timed captions. Write only the JSON cue array to stdout."""
import argparse
import json
import math
import os
from pathlib import Path
import re
import signal
import subprocess
import tempfile
import sys
import unicodedata
import wave


BASE = Path(__file__).resolve().parent
RUNTIME = BASE / "runtime"
VAD_TIMES = re.compile(rb"Speech segment \d+: start = ([\d.]+), end = ([\d.]+)")


def dictionary(name):
    lines = (BASE / "opencc" / name).read_text(encoding="utf-8").splitlines()
    pairs = {}
    for line in lines:
        if line and not line.startswith("#"):
            key, value, *_ = line.split()
            pairs[key] = value
    return pairs


CHARACTERS = str.maketrans(dictionary("TSCharacters.txt"))
PHRASES = dictionary("TSPhrases.txt")
PHRASE_PATTERN = re.compile("|".join(sorted(PHRASES, key=len, reverse=True)))


def simplified(text):
    # Phrase overrides include proper names where a character must stay unchanged.
    parts = []
    start = 0
    for match in PHRASE_PATTERN.finditer(text):
        parts.extend([text[start:match.start()].translate(CHARACTERS), PHRASES[match[0]]])
        start = match.end()
    parts.append(text[start:].translate(CHARACTERS))
    return "".join(parts)


def width(text):
    return sum(2 if unicodedata.east_asian_width(ch) in "FW" else 1 for ch in text)


def split_cue(text):
    """Preserve punctuation and prefer natural pauses over a fixed character limit."""
    result = []
    while (total := width(text)) > 44:
        size = 0
        target = total / math.ceil(total / 44)
        candidates = []
        for i, ch in enumerate(text):
            size += width(ch)
            if size > 44 or total - size < 12:
                break
            if size < 14:
                continue
            if ch in "。！？，；、!?;,." and not text[i+1].isdigit():
                score = 70
            elif text[i + 1].isspace():
                score = 35
            elif width(text[i + 1]) == 2 and text[i + 1].isalnum():
                score = 20
            else:
                score = 0
            candidates.append((score - abs(size - target), i + 1))
        cut = max(candidates)[1]
        result.append(text[:cut].strip())
        text = text[cut:].strip()
    return result + [text]


def captions(result, duration, speech):
    cues = []
    for segment in result["transcription"]:
        text = " ".join(segment["text"].split())
        if not any(ch.isalnum() for ch in text):
            continue
        if result["result"]["language"] == "zh":
            text = simplified(text)
        offsets = segment["offsets"]
        start = max(cues[-1]["end"] if cues else 0, offsets["from"] / 1000)
        end = min(duration, offsets["to"] / 1000)
        if end <= start:
            continue
        # The VAD removes long pauses before recognition. Keep them out of
        # reading-time estimates when subdividing a long recognizer segment.
        windows = [(max(start, a), min(end, b)) for a, b in speech if b > start and a < end]
        if not windows:
            windows = [(start, end)]
        lines = split_cue(text)
        count = sum(width(line) for line in lines)
        voiced = sum(b - a for a, b in windows)
        cursor = windows[0][0]
        for i, line in enumerate(lines):
            budget = voiced * width(line) / count
            a = cursor
            for left, right in windows:
                if cursor >= right:
                    continue
                cursor = max(cursor, left)
                spent = min(right - cursor, budget)
                budget -= spent
                cursor += spent
                if budget <= 0.001:
                    break
            # Snap a nearby line boundary to a detected pause.
            if i + 1 < len(lines):
                for left, right in windows:
                    if left > a + .4 and abs(cursor - left) <= .32:
                        cursor = left
                        break
                    if right < end - .4 and abs(cursor - right) <= .32:
                        cursor = right
                        break
            else:
                cursor = windows[-1][1]
            a = next((max(a, left) for left, right in windows if right > a), a)
            b = next((min(cursor, right) for left, right in reversed(windows) if left < cursor), cursor)
            if b - a >= .05:
                cues.append({"start": round(a, 3), "end": round(b, 3), "text": line})
            elif cues:
                cues[-1]["text"] += " " + line
    return cues


def invoke(command):
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as child:
        try:
            output, _ = child.communicate()
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()
    if child.returncode:
        raise RuntimeError(f"语音引擎未完成识别（退出码 {child.returncode}）")
    return output


def speech_groups(audio, duration):
    """Start a new transcription at long pauses to avoid joining unrelated speech."""
    output = invoke([
        RUNTIME / "vad-speech-segments", "-f", audio.resolve(), "-t", "1",
        "-vm", RUNTIME / "ggml-silero-v6.2.0.bin", "-vsd", "480", "-vp", "180", "-np",
    ])
    # whisper.cpp v1.8.2 reports VAD offsets in centiseconds.
    group = []
    for raw_a, raw_b in VAD_TIMES.findall(output):
        a, b = float(raw_a) / 100, min(duration, float(raw_b) / 100)
        if group and (a - group[-1][1] > 1.6 or a - group[0][0] > 60):
            yield group
            group = []
        if b > a:
            group.append((a, b))
    if group:
        yield group


def recognize(audio, language):
    cli = RUNTIME / "whisper-cli"
    model = RUNTIME / "ggml-small-q5_1.bin"
    vad = RUNTIME / "ggml-silero-v6.2.0.bin"
    if not all(p.is_file() for p in (cli, model, vad, RUNTIME / "vad-speech-segments")):
        raise RuntimeError("缺少本地语音模型，请先执行 python3 asr/install.py")
    threads = min(os.cpu_count() or 1, 2)
    cues = []
    with wave.open(str(audio), "rb") as wav, tempfile.TemporaryDirectory(prefix="frame-asr-") as temp:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (16000, 1, 2):
            raise ValueError("需要 16 kHz、16 位单声道 PCM WAV 音频")
        frames = min(wav.getnframes(), audio.stat().st_size // 2)
        duration = frames / 16000
        if duration < .2:
            return []
        for group in speech_groups(audio, duration):
            start, end = group[0][0], group[-1][1]
            clip = Path(temp) / "speech.wav"
            wav.setpos(round(start * 16000))
            with wave.open(str(clip), "wb") as out:
                out.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                out.writeframes(wav.readframes(round((end - start) * 16000)))
            # Short clips need less encoder context, measured in frames at 50 Hz.
            context = min(1500, max(448, math.ceil((end - start + 3) * 50 / 64) * 64))
            output = Path(temp) / "captions"
            path = output.with_suffix(".json")
            path.unlink(missing_ok=True)
            invoke([
                cli, "-f", clip, "-m", model, "-l", language, "-t", str(threads),
                "--no-gpu", "--no-fallback", "--suppress-nst", "-bs", "2",
                "-ac", str(context), "-oj", "-of", output,
            ])
            if not path.exists():
                raise RuntimeError("语音引擎未生成字幕数据")
            result = json.loads(path.read_text(encoding="utf-8", errors="replace"), strict=False)
            if language == "auto" and result["transcription"]:
                language = result["result"]["language"]
            windows = [(a - start, b - start) for a, b in group]
            for cue in captions(result, end - start, windows):
                cue["start"] = round(cue["start"] + start, 3)
                cue["end"] = round(cue["end"] + start, 3)
                cues.append(cue)
    return cues


def cancel(signum, frame):
    raise SystemExit(128 + signum)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", type=Path)
    parser.add_argument("language", choices=["zh", "en", "auto"], nargs="?", default="auto")
    args = parser.parse_args()
    signal.signal(signal.SIGTERM, cancel)
    try:
        print(json.dumps(recognize(args.audio, args.language), ensure_ascii=False))
    except (ValueError, wave.Error, EOFError, OSError, RuntimeError) as error:
        print(f"识别失败：{error}", file=sys.stderr)
        sys.exit(1)
