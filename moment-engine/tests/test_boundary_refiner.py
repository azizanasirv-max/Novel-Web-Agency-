import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from boundary_refiner import _sentences, refine_candidate, refine_moments


class BoundaryRefinerTests(unittest.TestCase):
    def setUp(self):
        self.words = [
            {"start": 0.0, "end": 0.4, "text": "I"},
            {"start": 0.4, "end": 0.8, "text": "never"},
            {"start": 0.8, "end": 1.2, "text": "expected"},
            {"start": 1.2, "end": 1.8, "text": "this."},
            {"start": 2.2, "end": 2.5, "text": "But"},
            {"start": 2.5, "end": 2.9, "text": "then"},
            {"start": 2.9, "end": 3.5, "text": "we"},
            {"start": 3.5, "end": 4.0, "text": "won."},
            {"start": 5.0, "end": 5.4, "text": "The"},
            {"start": 5.4, "end": 6.0, "text": "result"},
            {"start": 6.0, "end": 6.8, "text": "changed"},
            {"start": 6.8, "end": 7.2, "text": "everything."},
        ]
        self.sentences = _sentences(self.words, 1.0)

    def test_opening_moves_to_sentence_start(self):
        result = refine_candidate({"start": 0.9, "end": 4.0, "score": .8},
                                  self.sentences, 30, min_duration=1)
        self.assertEqual(result["start"], 0.0)
        self.assertIn("I never expected", result["text"])

    def test_dependent_opening_includes_nearby_context(self):
        result = refine_candidate({"start": 2.6, "end": 4.0, "score": .8},
                                  self.sentences, 30, min_duration=1)
        self.assertEqual(result["start"], 0.0)
        self.assertTrue(result["text"].startswith("I never expected"))

    def test_cutoff_end_extends_to_sentence_completion(self):
        result = refine_candidate({"start": 0.1, "end": 6.2, "score": .8},
                                  self.sentences, 30, min_duration=1)
        self.assertEqual(result["end"], 7.2)
        self.assertTrue(result["text"].endswith("everything."))

    def test_duration_over_limit_is_flagged_not_truncated(self):
        result = refine_candidate({"start": 0.1, "end": 7.2, "score": .8},
                                  self.sentences, 30, max_duration=5, min_duration=1)
        self.assertEqual(result["end"], 7.2)
        self.assertIn("above_maximum_duration", result["validation"]["reasons"])

    def test_invalid_candidate_rejected(self):
        with self.assertRaises(ValueError):
            refine_candidate({"start": 5, "end": 4}, self.sentences, 30)

    def test_pipeline_preserves_original_candidate_and_flags_overlap(self):
        discovery = {"video_id": "test", "duration_seconds": 30,
                     "candidates": [
                         {"start": .1, "end": 4, "score": .8, "combined_score": .82},
                         {"start": 2.5, "end": 6.8, "score": .7, "combined_score": .7},
                     ]}
        transcript = {"words": self.words, "duration_seconds": 30}
        result = refine_moments(discovery, transcript, min_duration=1)
        self.assertEqual(result["candidate_count"], 2)
        self.assertIn("combined_score", result["refined_candidates"][0]["candidate"])
        self.assertTrue(result["refined_candidates"][1]["validation"]["overlaps_higher_ranked_clip"])


if __tests__name__ == "__main__":
    unittest.main()
