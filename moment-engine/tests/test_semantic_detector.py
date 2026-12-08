import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from semantic_detector import load_segments, make_windows, lexical_features, select_diverse


class SemanticDetectorStructureTests(unittest.TestCase):
    def test_loads_timestamped_segments(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "transcript.json"
            path.write_text(json.dumps({"segments": [
                {"start": 0, "end": 2, "text": "hello"},
                {"start": 2, "end": 1, "text": "invalid"},
                {"start": 3, "end": 4, "text": "world"}
            ]}))
            segments = load_segments(path)
            self.assertEqual(len(segments), 2)

    def test_builds_windows_with_timestamps(self):
        segments = [{"start": i * 5, "end": i * 5 + 4, "text": f"sentence {i}"} for i in range(12)]
        windows = make_windows(segments, target_seconds=20, overlap_seconds=5)
        self.assertGreaterEqual(len(windows), 2)
        self.assertTrue(all(w["end"] > w["start"] and w["text"] for w in windows))

    def test_storytelling_cues_are_transparent(self):
        features = lexical_features("One day I tried again, but suddenly everything changed. Why?")
        self.assertGreater(features["story_sequence"], 0)
        self.assertGreater(features["contrast"], 0)
        self.assertEqual(features["question"], 1.0)

    def test_diversity_removes_heavy_overlap(self):
        candidates = [
            {"start": 0, "end": 30, "score": .9},
            {"start": 3, "end": 28, "score": .8},
            {"start": 40, "end": 70, "score": .7},
        ]
        selected = select_diverse(candidates, 5)
        self.assertEqual([x["start"] for x in selected], [0, 40])


if __name__ == "__main__":
    unittest.main()
