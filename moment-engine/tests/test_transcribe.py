import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from transcribe import transcribe_audio


class TranscriptionTests(unittest.TestCase):
    def test_writes_timestamped_segments_and_words(self):
        fake_word = types.SimpleNamespace(word=" Hello", start=0.1, end=0.5, probability=0.98)
        fake_segment = types.SimpleNamespace(start=0.0, end=0.8, text="Hello", words=[fake_word])
        fake_info = types.SimpleNamespace(language="en", language_probability=0.99, duration=1.0)

        class FakeModel:
            def __init__(self, *args, **kwargs):
                self.init_args = kwargs
            def transcribe(self, *args, **kwargs):
                self.options = kwargs
                return iter([fake_segment]), fake_info

        fake_module = types.SimpleNamespace(WhisperModel=FakeModel)
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "transcript.json"
            with patch.dict(sys.modules, {"faster_whisper": fake_module}):
                result = transcribe_audio("fake.wav", output)
            self.assertEqual(result["word_count"], 1)
            self.assertEqual(result["words"][0]["start"], 0.1)
            self.assertEqual(json.loads(output.read_text())["segments"][0]["text"], "Hello")

    def test_empty_audio_result_is_valid(self):
        fake_info = types.SimpleNamespace(language="en", language_probability=0.8, duration=2.0)
        class FakeModel:
            def __init__(self, *args, **kwargs): pass
            def transcribe(self, *args, **kwargs): return iter([]), fake_info
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "transcript.json"
            with patch.dict(sys.modules, {"faster_whisper": types.SimpleNamespace(WhisperModel=FakeModel)}):
                result = transcribe_audio("silence.wav", output)
            self.assertEqual(result["segment_count"], 0)
            self.assertEqual(result["word_count"], 0)


if __name__ == "__main__":
    unittest.main()
