import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from discover_moments import add_replay_evidence


class CombinedEvidenceTests(unittest.TestCase):
    def test_replay_is_small_additive_boost(self):
        candidates = [{"start": 10, "end": 30, "score": .50, "text": "story"}]
        heatmap = {
            "markers": [{"start_seconds": 15, "end_seconds": 18, "intensity": .9}],
            "replay_peaks": [{"peak_seconds": 16, "intensity": .9}],
        }
        result = add_replay_evidence(candidates, heatmap)[0]
        self.assertEqual(result["replay_evidence"]["peak_count"], 1)
        self.assertAlmostEqual(result["combined_score"], .572)

    def test_semantic_candidates_survive_without_heatmap(self):
        candidates = [{"start": 10, "end": 30, "score": .50, "text": "story"}]
        result = add_replay_evidence(candidates, {"markers": [], "replay_peaks": []})[0]
        self.assertEqual(result["combined_score"], .50)
        self.assertFalse(result["replay_evidence"]["available"])

    def test_replay_outside_window_does_not_boost(self):
        candidates = [{"start": 10, "end": 20, "score": .50, "text": "story"}]
        heatmap = {"markers": [{"start_seconds": 40, "end_seconds": 45, "intensity": 1.0}], "replay_peaks": []}
        result = add_replay_evidence(candidates, heatmap)[0]
        self.assertEqual(result["combined_score"], .50)


if __name__ == "__main__":
    unittest.main()
