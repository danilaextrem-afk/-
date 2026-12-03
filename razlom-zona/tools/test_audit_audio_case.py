"""Run with python -m unittest discover -s razlom-zona/tools -p test_audit_audio_case.py."""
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


if __name__ == "__main__":
    unittest.main()
