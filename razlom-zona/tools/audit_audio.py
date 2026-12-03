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
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
KNOWN = {
    "assets/sound/wind_in_wire.ogg": ("tools/build_route_audio.py", True, 22050),
    "assets/sound/relay_call.ogg": ("tools/build_route_audio.py", False, 22050),
    "assets/sound/relay_contact.ogg": ("tools/build_route_audio.py", False, 22050),
    "assets/zalesye/hinge.ogg": ("tools/zalesye/hinge.py", False, 32000),
}


def audit(root, static_only=False):
    paths = {p.relative_to(root).as_posix() for p in (root / "assets").rglob("*")
             if p.is_file() and p.suffix.lower() in {".ogg", ".wav", ".mp3"}}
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
        data = path.read_bytes()
        row.update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
        if not data:
            errors.append("empty audio")
        if source and not (root / source).is_file():
            errors.append("missing generator")
        if not source:
            errors.append("unregistered provenance")
        cfg = configparser.ConfigParser(interpolation=None)
        try:
            if not cfg.read(str(path) + ".import", encoding="utf-8"):
                raise ValueError("missing import sidecar")
            if cfg.get("deps", "source_file") != json.dumps("res://" + name):
                errors.append("incorrect import source")
            if path.suffix.lower() == ".ogg":
                if not data.startswith(b"OggS"):
                    errors.append("invalid Ogg signature")
                if cfg.get("remap", "type") != '"AudioStreamOggVorbis"':
                    errors.append("incorrect resource type")
            if loop is not None and cfg.getboolean("params", "loop") != loop:
                errors.append("incorrect loop flag")
        except (ValueError, configparser.Error, OSError) as exc:
            errors.append(str(exc))
        row["probe"] = "not_run"
        if not probe and not static_only:
            errors.append("ffprobe required for audio metadata validation")
        if probe:
            try:
                result = subprocess.run([probe, "-v", "error", "-select_streams", "a:0",
                    "-show_entries", "stream=codec_name,channels,sample_rate:format=duration",
                    "-of", "json", str(path)], capture_output=True, text=True, check=True, timeout=30)
                info = json.loads(result.stdout)
                stream = info["streams"][0]
                row["probe"] = info
                duration = float(info["format"]["duration"])
                if not math.isfinite(duration) or duration <= 0:
                    errors.append("invalid duration")
                if rate and (int(stream["sample_rate"]) != rate or stream["channels"] != 1
                             or stream["codec_name"] != "vorbis"):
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
