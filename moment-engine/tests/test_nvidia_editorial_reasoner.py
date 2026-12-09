import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from nvidia_editorial_reasoner import _parse, _nearest
from hybrid_moment_engine import combine_nvidia_and_build_manifest


class NvidiaEditorialTests(unittest.TestCase):
    def test_parse_requires_complete_editorial_schema(self):
        value = {
            "decision": "keep", "hook_strength": 8, "standalone_context": 8,
            "narrative_completeness": 9, "engagement_potential": 8,
            "opening": "complete", "ending": "complete",
            "start": 10.0, "end": 25.0, "reason": "Complete thought with payoff."
        }
        self.assertEqual(_parse(__import__("json").dumps(value))["decision"], "keep")

    def test_parse_rejects_out_of_range_score(self):
        value = {
            "decision": "keep", "hook_strength": 18, "standalone_context": 8,
            "narrative_completeness": 9, "engagement_potential": 8,
            "opening": "complete", "ending": "complete",
            "start": 10.0, "end": 25.0, "reason": "Complete thought."
        }
        with self.assertRaisesRegex(ValueError, "invalid_score"):
            _parse(__import__("json").dumps(value))

    def test_boundary_proposal_must_snap_to_word_time(self):
        words = [{"start": 10.0, "end": 10.2, "text": "Hello"}]
        self.assertEqual(_nearest(10.1, words, "start"), 10.0)
        self.assertIsNone(_nearest(11.0, words, "start"))

    def test_handoff_excludes_review_and_ranks_eligible(self):
        candidate = {"start": 10.0, "end": 25.0, "combined_score": 0.8, "text": "Candidate"}
        engine = {"duration_seconds": 100.0, "ranked_candidates": [{
            "candidate": candidate, "start": 10.0, "end": 25.0, "duration": 15.0,
            "text": "Complete thought", "validation": {"status": "pass"},
            "audio_evidence": {}
        }]}
        assessment = {"provider": "NVIDIA NIM", "model": "test", "success_count": 1,
                      "error_count": 0, "results": [{
            "candidate": candidate, "status": "valid", "decision": "keep",
            "start": 10.0, "end": 25.0, "editorial_score": 90,
            "subscores": {"hook_strength": 9}, "opening": "complete",
            "ending": "complete", "reason": "Strong complete thought"
        }]}
        transcript = {"words": [
            {"start": 10.0, "end": 12.0, "text": "This"},
            {"start": 12.0, "end": 14.0, "text": "is"},
            {"start": 14.0, "end": 17.0, "text": "a"},
            {"start": 17.0, "end": 20.0, "text": "complete"},
            {"start": 20.0, "end": 25.0, "text": "thought."}
        ]}
        manifest = combine_nvidia_and_build_manifest(engine, assessment, "source.mp4", transcript, 5)
        self.assertEqual(manifest["selected_count"], 1)
        self.assertEqual(manifest["clips"][0]["clip_id"], "clip_01")
        assessment["results"][0]["decision"] = "review"
        rejected = combine_nvidia_and_build_manifest(engine, assessment, "source.mp4", transcript, 5)
        self.assertEqual(rejected["selected_count"], 0)


if __name__ == "__main__":
    unittest.main()
