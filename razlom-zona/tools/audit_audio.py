"""Issue #132: read-only audio inventory. Run with Python 3; ffprobe required by default; --static-only skips metadata checks.
Static checks do not certify Godot import, Android playback or legal clearance.
"""
import argparse
import configparser
import math
import hashlib
import json
from pathlib import Path
import shutil
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
KNOWN = {
    "assets/sound/wind_in_wire.ogg": ("tools/build_route_audio.py", True, 22050),
    "assets/sound/relay_call.ogg": ("tools/build_route_audio.py", False, 22050),
    "assets/sound/relay_contact.ogg": ("tools/build_route_audio.py", False, 22050),
    "assets/zalesye/hinge.ogg": ("tools/zalesye/hinge.py", False, 32000),
}


# Godot 4.4's WAV loader accepts the standard PCM and IEEE float format tags.
FORMATS = {
    ".ogg": ("AudioStreamOggVorbis", "ogg", {"vorbis"}),
    ".wav": ("AudioStreamWAV", "wav", {"pcm_u8", "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_f64le"}),
    ".mp3": ("AudioStreamMP3", "mp3", {"mp3"}),
}


def wav_metadata(data):
    """Validate the RIFF chunks; return whether a recognized sample loop is present."""
    if len(data) < 12 or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError("invalid WAV signature")
    end = int.from_bytes(data[4:8], "little") + 8
    if not 12 <= end <= len(data):
        raise ValueError("invalid WAV RIFF length")
    offset, frames, sampler = 12, 0, None
    block_align = 0
    while offset + 8 <= end:
        kind, size = struct.unpack_from("<4sI", data, offset)
        start = offset + 8
        offset = start + size
        if offset > end:
            raise ValueError("truncated WAV chunk")
        if kind == b"fmt ":
            if size < 16:
                raise ValueError("truncated WAV format")
            tag, channels, hz, _, block_align, bits = struct.unpack_from("<HHIIHH", data, start)
            if (tag, bits) not in {(1, 8), (1, 16), (1, 24), (1, 32), (3, 32), (3, 64)} or channels not in (1, 2):
                raise ValueError("unsupported WAV encoding")
            if not hz or block_align != channels * (bits // 8):
                raise ValueError("invalid WAV format")
        elif kind == b"data":
            if not block_align or not size or size % block_align:
                raise ValueError("invalid WAV data")
            frames = size // block_align
        elif kind == b"smpl":
            if size < 36:
                raise ValueError("truncated WAV sampler metadata")
            count = struct.unpack_from("<I", data, start + 28)[0]
            if count:
                if size < 36 + 24 * count:
                    raise ValueError("truncated WAV loop metadata")
                sampler = struct.unpack_from("<III", data, start + 40)
        # Some encoders omit the last padding byte on a terminal odd-length data chunk.
        if offset < end:
            offset += size % 2
    if offset != end or not frames:
        raise ValueError("incomplete WAV audio")
    if sampler is None:
        return False
    kind, first, last = sampler
    if kind not in (0, 1, 2) or not 0 <= first < last < frames:
        raise ValueError("invalid WAV sample loop")
    return True


def import_loop(cfg, ext, embedded_loop):
    if ext != ".wav":
        return cfg.getboolean("params", "loop")
    mode = cfg.getint("params", "edit/loop_mode")
    if mode == 0:
        return embedded_loop
    if mode not in (1, 2, 3, 4):
        raise ValueError("invalid WAV loop mode")
    return mode != 1


def audit(root, static_only=False):
    paths = {p.relative_to(root).as_posix() for p in (root / "assets").rglob("*")
             if p.is_file() and p.suffix.lower() in FORMATS}
    probe = None if static_only else shutil.which("ffprobe")
    rows = []
    for name in sorted(paths | KNOWN.keys()):
        path = root / name
        source, loop, rate = KNOWN.get(name, (None, None, None))
        errors = []
        row = dict(path=name, generator=source, expected_loop=loop,
                   provenance="procedural generator; no samples declared" if source else "unknown",
                   license_status="unverified", godot_runtime="not_run",
                   android_runtime="not_run", errors=errors)
        rows.append(row)
        if not path.is_file():
            errors.append("missing audio")
            continue
        ext = path.suffix.lower()
        resource, container, codecs = FORMATS[ext]
        data = path.read_bytes()
        row.update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
        if not data:
            errors.append("empty audio")
        if source and not (root / source).is_file():
            errors.append("missing generator")
        if not source:
            errors.append("unregistered provenance")
        embedded_loop = None
        if ext == ".ogg" and not data.startswith(b"OggS"):
            errors.append("invalid Ogg signature")
        if ext == ".wav":
            try:
                embedded_loop = wav_metadata(data)
            except ValueError as exc:
                errors.append(str(exc))
        cfg = configparser.ConfigParser(interpolation=None)
        try:
            if not cfg.read(str(path) + ".import", encoding="utf-8"):
                raise ValueError("missing import sidecar")
            if cfg.get("deps", "source_file") != json.dumps("res://" + name):
                errors.append("incorrect import source")
            if cfg.get("remap", "type") != json.dumps(resource):
                errors.append("incorrect resource type")
            actual_loop = import_loop(cfg, ext, embedded_loop)
            if loop is not None and actual_loop is None:
                errors.append("WAV sample loop not verifiable")
            elif loop is not None and actual_loop != loop:
                errors.append("incorrect loop flag")
        except (ValueError, configparser.Error, OSError) as exc:
            errors.append(str(exc))
        row["probe"] = "not_run"
        if not probe and not static_only:
            errors.append("ffprobe required for audio metadata validation")
        if probe:
            try:
                result = subprocess.run([probe, "-v", "error", "-select_streams", "a:0",
                    "-show_entries", "stream=codec_name,channels,sample_rate:format=duration,format_name",
                    "-of", "json", str(path)], capture_output=True, text=True, check=True, timeout=30)
                info = json.loads(result.stdout)
                stream = info["streams"][0]
                row["probe"] = info
                duration = float(info["format"]["duration"])
                if not math.isfinite(duration) or duration <= 0:
                    errors.append("invalid duration")
                if container not in info["format"]["format_name"].split(",") or stream["codec_name"] not in codecs:
                    errors.append("wrong audio container or codec")
                if rate and (int(stream["sample_rate"]) != rate or stream["channels"] != 1):
                    errors.append("unexpected encoding")
            except (subprocess.SubprocessError, ValueError, TypeError, KeyError, IndexError, OSError) as exc:
                errors.append("probe failed: " + str(exc))
    return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--static-only", action="store_true", help="Skip metadata checks; not release acceptance")
    args = parser.parse_args()
    rows = audit(ROOT, static_only=args.static_only)
    print(json.dumps(rows, ensure_ascii=False, indent=2))
    sys.exit(1 if any(row["errors"] for row in rows) else 0)
