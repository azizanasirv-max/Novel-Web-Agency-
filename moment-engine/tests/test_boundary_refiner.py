import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from boundary_refiner import _sentences, refine_candidate, refine_moments


class BoundaryRefinerTests(unittest.TestCase):
    def setUp(self):
        self.words = [
            {"start": 0.0, "end": 0.4, "text": "I", "probability": .95},
            {"start": 0.4, "end": 0.8, "text": "never", "probability": .95},
            {"start": 0.8, "end": 1.2, "text": "expected", "probability": .95},
            {"start": 1.2, "end": 1.8, "text": "this.", "probability": .95},
            {"start": 2.2, "end": 2.5, "text": "But", "probability": .95},
            {"start": 2.5, "end": 2.9, "text": "then", "probability": .95},
            {"start": 2.9, "end": 3.5, "text": "we", "probability": .95},
            {"start": 3.5, "end": 4.0, "text": "won.", "probability": .95},
            {"start": 5.0, "end": 5.4, "text": "The", "probability": .95},
            {"start": 5.4, "end": 6.0, "text": "result", "probability": .95},
            {"start": 6.0, "end": 6.8, "text": "changed", "probability": .95},
            {"start": 6.8, "end": 7.2, "text": "everything.", "probability": .95},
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

    def test_lowercase_opening_is_flagged_as_possible_fragment(self):
        sentences = _sentences([
            {"start": 0, "end": .3, "text": "we"},
            {"start": .3, "end": .7, "text": "lost"},
            {"start": .7, "end": 1.0, "text": "it"},
            {"start": 2.0, "end": 2.3, "text": "because"},
            {"start": 2.3, "end": 2.8, "text": "we"},
            {"start": 2.8, "end": 3.2, "text": "waited."},
        ], 1.0)
        result = refine_candidate({"start": 2.1, "end": 3.2}, sentences, 10, min_duration=1)
        self.assertEqual(result["start"], 0.0)
        self.assertTrue(result["text"].startswith("we lost it"))

    def test_low_word_confidence_requires_review(self):
        weak = [{"start": 0, "end": .4, "text": "This.", "probability": .2}]
        sentence = _sentences(weak, 1.0)
        result = refine_candidate({"start": 0, "end": .4}, sentence, 10,
                                  min_duration=0, confidence_threshold=.45)
        self.assertIn("low_transcript_confidence", result["validation"]["reasons"])

    def test_incomplete_final_sentence_requires_review(self):
        incomplete = _sentences([
            {"start": 0, "end": .3, "text": "This"},
            {"start": .3, "end": .7, "text": "is"},
            {"start": .7, "end": 1.0, "text": "unfinished"},
        ], 1.0)
        result = refine_candidate({"start": 0, "end": 1}, incomplete, 10, min_duration=0)
        self.assertIn("ending_without_terminal_punctuation", result["validation"]["reasons"])

    def test_pipeline_preserves_original_candidate_and_flags_overlap(self):
        discovery = {"video_id": "test", "duration_seconds": 30,
                     "candidates": [
                         {"start": .1, "end": 4, "score": .8, "combined_score": .82},
                         {"start": 2.5, "end": 6.8, "score": .7, "combined_score": .7},
                     ]}
        transcript = {"words": self.words, "duration_seconds": 30,
                      "model": "faster-whisper/large-v3-turbo",
                      "language_probability": .99, "mean_word_probability": .95}
        result = refine_moments(discovery, transcript, min_duration=1)
        self.assertEqual(result["candidate_count"], 2)
        self.assertIn("combined_score", result["refined_candidates"][0]["candidate"])
        self.assertTrue(result["refined_candidates"][1]["validation"]["overlaps_higher_ranked_clip"])
        self.assertEqual(result["transcript_quality"]["model"], "faster-whisper/large-v3-turbo")

    def test_low_global_confidence_marks_all_candidates_for_review(self):
        discovery = {"duration_seconds": 30, "candidates": [{"start": 0, "end": 4, "score": .8}]}
        transcript = {"words": self.words, "duration_seconds": 30,
                      "mean_word_probability": .3, "language_probability": .99}
        result = refine_moments(discovery, transcript, min_duration=1)
        self.assertEqual(result["review_count"], 1)
        self.assertIn("transcript_global_confidence_low",
                      result["refined_candidates"][0]["validation"]["reasons"])


if __name__ == "__main__":
    unittest.main()
