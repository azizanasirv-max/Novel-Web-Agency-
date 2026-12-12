import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from editorial_text_to_json import ParseError, parse_editorial_text

FIXTURE = (ROOT / "tests" / "fixtures" / "editorial_sample.txt").read_text(encoding="utf-8")


class EditorialParserTests(unittest.TestCase):
    def test_valid_template_converts(self):
        result = parse_editorial_text(FIXTURE)
        self.assertEqual(result["source_key"], "test_fixture")
        self.assertEqual(result["transcript_review"]["timestamped_word_count"], 500)
        self.assertEqual(len(result["clips"]), 2)
        self.assertEqual(result["clips"][0]["duration_seconds"], 36.0)
        self.assertEqual(result["clips"][1]["duration_seconds"], 41.0)
        self.assertEqual(len(result["clips"][0]["transcript_evidence"]), 3)

    def test_missing_field_rejected(self):
        bad = FIXTURE.replace("OPENING_QUOTE: I thought we had already lost the opportunity.\n", "")
        with self.assertRaisesRegex(ParseError, "missing fields"):
            parse_editorial_text(bad)

    def test_short_clip_rejected(self):
        bad = FIXTURE.replace("END_SECONDS: 48.00", "END_SECONDS: 30.00")
        with self.assertRaisesRegex(ParseError, "duration"):
            parse_editorial_text(bad)

    def test_evidence_outside_clip_rejected(self):
        bad = FIXTURE.replace("EVIDENCE_2_TIME: 28.50", "EVIDENCE_2_TIME: 80.50")
        with self.assertRaisesRegex(ParseError, "outside clip"):
            parse_editorial_text(bad)

    def test_overlapping_clips_rejected(self):
        bad = (
            FIXTURE
            .replace("START_SECONDS: 95.00", "START_SECONDS: 40.00")
            .replace("END_SECONDS: 136.00", "END_SECONDS: 81.00")
            .replace("EVIDENCE_1_TIME: 95.00", "EVIDENCE_1_TIME: 45.00")
            .replace("EVIDENCE_2_TIME: 116.00", "EVIDENCE_2_TIME: 60.00")
            .replace("EVIDENCE_3_TIME: 131.00", "EVIDENCE_3_TIME: 75.00")
        )
        with self.assertRaisesRegex(ParseError, "overlap"):
            parse_editorial_text(bad)

    def test_duplicate_field_rejected(self):
        bad = FIXTURE.replace("HOOK_STRENGTH: 9\n", "HOOK_STRENGTH: 9\nHOOK_STRENGTH: 8\n", 1)
        with self.assertRaisesRegex(ParseError, "duplicate"):
            parse_editorial_text(bad)


if __name__ == "__main__":
    unittest.main(verbosity=2)
