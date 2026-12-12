"""Offline regression tests. No fixture downloads or third-party test packages."""
from pathlib import Path
import tempfile
import unittest
import wave

from transcribe import RUNTIME, captions, recognize, simplified, split_cue, width


class SubtitleTests(unittest.TestCase):
    def test_simplified_chinese(self):
        self.assertEqual(simplified("開放時間早上九點至下午五點"), "开放时间早上九点至下午五点")
        self.assertEqual(simplified("乾隆"), "乾隆")

    def test_split_long_text(self):
        cn = "开放时间早上9点至下午5点"
        self.assertEqual(split_cue(cn * 2), [cn, cn])
        en = "When a video has dialogue followed by music, captions should line up with the dialogue."
        parts = split_cue(en)
        self.assertEqual(" ".join(parts), en)
        self.assertTrue(all(width(line) <= 44 for line in parts))

    def test_timeline(self):
        raw = {
            "result": {"language": "zh"},
            "transcription": [
                {"offsets": {"from": 0, "to": 3000}, "text": " 這是第一句。 "},
                {"offsets": {"from": 2900, "to": 7100}, "text": "這是第二句。"},
                {"offsets": {"from": 7200, "to": 7800}, "text": "！"},
            ],
        }
        self.assertEqual(captions(raw, 6.4, [(0.4, 2.9), (3.6, 7.5)]), [
            {"start": 0.4, "end": 2.9, "text": "这是第一句。"},
            {"start": 3.6, "end": 6.4, "text": "这是第二句。"},
        ])

    @unittest.skipUnless((RUNTIME / "whisper-cli").exists(), "Run install.py first")
    def test_silence_and_invalid_rate(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "test.wav"
            for rate in [16000, 8000]:
                with wave.open(str(path), "wb") as out:
                    out.setparams((1, 2, rate, 0, "NONE", "not compressed"))
                    out.writeframes(bytes(rate * 2))
                if rate == 16000:
                    self.assertEqual(recognize(path, "auto"), [])
                else:
                    with self.assertRaises(ValueError):
                        recognize(path, "auto")


if __name__ == "__main__":
    unittest.main()
