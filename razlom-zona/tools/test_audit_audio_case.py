"""Run with python -m unittest discover -s razlom-zona/tools -p test_audit_audio_case.py."""
import shutil
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import audit_audio


class OggCaseTests(unittest.TestCase):
    def test_signature_and_resource_type_for_all_cases(self):
        for suffix in (".ogg", ".OGG", ".Ogg"):
            for valid in (True, False):
                with self.subTest(suffix=suffix, valid=valid):
                    with tempfile.TemporaryDirectory() as tmp:
                        root = Path(tmp)
                        name = "assets/test" + suffix
                        audio = root / name
                        audio.parent.mkdir()
                        audio.write_bytes(b"OggSfixture" if valid else b"invalid")
                        (root / "generator.py").touch()
                        resource = "AudioStreamOggVorbis" if valid else "AudioStreamWAV"
                        Path(str(audio) + ".import").write_text(
                            f'[deps]\nsource_file="res://{name}"\n'
                            f'[remap]\ntype="{resource}"\n'
                            '[params]\nloop=false\n', encoding="utf-8")
                        with patch.object(audit_audio, "KNOWN", {name: ("generator.py", False, 22050)}):
                            rows = audit_audio.audit(root, static_only=True)
                        self.assertEqual(len(rows), 1)
                        self.assertEqual(rows[0]["errors"], [] if valid else [
                            "invalid Ogg signature", "incorrect resource type"])
                        self.assertEqual(rows[0]["probe"], "not_run")

@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg and ffprobe needed")
class RealFormatTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.root = Path(cls.tmp.name)
        cls.samples = {}
        for ext, codec in (("wav", "pcm_s16le"), ("mp3", "libmp3lame"), ("ogg", "libvorbis")):
            path = cls.root / ("tone." + ext)
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                            "sine=frequency=440:sample_rate=22050:duration=0.15",
                            "-c:a", codec, str(path)], check=True)
            cls.samples[ext] = path.read_bytes()

    def inspect(self, data, ext, resource, settings, expected=None, rate=None):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            name = "assets/test." + ext
            audio = root / name
            audio.parent.mkdir()
            audio.write_bytes(data)
            (root / "generator.py").touch()
            Path(str(audio) + ".import").write_text(
                f'[deps]\nsource_file="res://{name}"\n'
                f'[remap]\ntype="{resource}"\n[params]\n{settings}\n',
                encoding="utf-8")
            with patch.object(audit_audio, "KNOWN", {name: ("generator.py", expected, rate)}):
                return audit_audio.audit(root)[0]["errors"]

    def test_real_containers_and_remaps(self):
        for ext, resource in (("wav", "AudioStreamWAV"), ("mp3", "AudioStreamMP3"),
                              ("ogg", "AudioStreamOggVorbis")):
            setting = "edit/loop_mode=1" if ext == "wav" else "loop=false"
            with self.subTest(ext=ext):
                self.assertEqual(self.inspect(self.samples[ext], ext.upper(), resource, setting, False, 22050), [])
                self.assertIn("incorrect resource type", self.inspect(self.samples[ext], ext, "WrongType", setting))

    def test_wrong_codecs_even_without_known_rate(self):
        self.assertIn("wrong audio container or codec",
                      self.inspect(self.samples["ogg"], "mp3", "AudioStreamMP3", "loop=false"))
        self.assertIn("wrong audio container or codec",
                      self.inspect(self.samples["wav"], "ogg", "AudioStreamOggVorbis", "loop=false"))
        self.assertIn("invalid WAV signature",
                      self.inspect(self.samples["mp3"], "wav", "AudioStreamWAV", "edit/loop_mode=1"))

    def test_wav_modes_use_integer_not_boolean(self):
        for mode, expected in ((0, False), (1, False), (2, True), (3, True), (4, True)):
            with self.subTest(mode=mode):
                self.assertEqual(self.inspect(self.samples["wav"], "wav", "AudioStreamWAV",
                                              f"edit/loop_mode={mode}", expected), [])
        self.assertIn("invalid WAV loop mode", self.inspect(self.samples["wav"], "wav",
                                                           "AudioStreamWAV", "edit/loop_mode=5"))
        self.assertTrue(self.inspect(self.samples["wav"], "wav", "AudioStreamWAV", "loop=false"))

    def test_wav_metadata_mode_distinguishes_loop_and_broken_input(self):
        chunk = struct.pack("<9I6I", *([0] * 7), 1, 0, 0, 0, 20, 90, 0, 0)
        data = self.samples["wav"] + b"smpl" + struct.pack("<I", len(chunk)) + chunk
        data = data[:4] + struct.pack("<I", len(data) - 8) + data[8:]
        self.assertEqual(self.inspect(data, "wav", "AudioStreamWAV", "edit/loop_mode=0", True), [])
        self.assertIn("incorrect loop flag", self.inspect(data, "wav", "AudioStreamWAV", "edit/loop_mode=0", False))
        self.assertIn("WAV sample loop not verifiable",
                      self.inspect(data[:-1], "wav", "AudioStreamWAV", "edit/loop_mode=0", False))


if __name__ == "__main__":
    unittest.main()
