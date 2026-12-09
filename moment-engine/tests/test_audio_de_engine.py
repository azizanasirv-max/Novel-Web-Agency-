import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from audio_de_engine import find_quote, parse_json, build_handoff

class AudioDETests(unittest.TestCase):
    def setUp(self):
        self.transcript = {"duration_seconds": 120, "words": [
            {"start":10,"end":10.2,"text":"The"}, {"start":10.2,"end":10.5,"text":"real"},
            {"start":10.5,"end":11,"text":"answer"}, {"start":11,"end":11.3,"text":"is"},
            {"start":11.3,"end":12,"text":"simple."}, {"start":20,"end":20.3,"text":"You"},
            {"start":20.3,"end":20.7,"text":"must"}, {"start":20.7,"end":21.2,"text":"finish"},
            {"start":21.2,"end":21.5,"text":"the"}, {"start":21.5,"end":22,"text":"whole"},
            {"start":22,"end":22.5,"text":"sentence."}]}

    def test_quote_alignment(self):
        self.assertEqual(find_quote(self.transcript["words"], "real answer is"), (1, 3))

    def test_json_parser(self):
        self.assertEqual(parse_json('{"moments":[]}')["moments"], [])

    def test_handoff_uses_exact_word_times(self):
        model = {"moments": [{
            "rank":1,"title":"Complete thought","opening_quote":"The real answer is",
            "ending_quote":"finish the whole sentence","editorial_score":93,
            "opening_status":"complete","ending_status":"complete","reason":"Clear point."}]}
        out = build_handoff(model, self.transcript, "source.mp4", top_k=1)
        self.assertEqual(out["selected_count"], 1)
        self.assertEqual(out["clips"][0]["source_start_seconds"], 10)
        # The final anchored transcript word ("sentence.") ends at 22.5s.
        self.assertEqual(out["clips"][0]["source_end_seconds"], 22.5)

    def test_rejects_bad_anchor_and_incomplete_ending(self):
        model = {"moments": [
            {"rank":1,"opening_quote":"not present","ending_quote":"sentence","editorial_score":99},
            {"rank":2,"opening_quote":"The real answer is","ending_quote":"finish the whole sentence",
             "editorial_score":90,"opening_status":"complete","ending_status":"incomplete"}]}
        out = build_handoff(model, self.transcript, "source.mp4", top_k=5)
        self.assertEqual(out["selected_count"], 0)
        self.assertEqual(out["rejected_candidate_count"], 2)

if __name__ == "__main__":
    unittest.main()
