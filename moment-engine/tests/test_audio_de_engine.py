import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from audio_de_engine import find_quote, quote_matches, parse_json, response_text, build_handoff, plan_chunks, localize_transcript, offset_moments, make_prompt

class AudioDETests(unittest.TestCase):
    def setUp(self):
        self.transcript = {"duration_seconds": 120, "words": [
            {"start":10,"end":10.2,"text":"The"}, {"start":10.2,"end":10.5,"text":"real"},
            {"start":10.5,"end":11,"text":"answer"}, {"start":11,"end":11.3,"text":"is"},
            {"start":11.3,"end":12,"text":"simple."}, {"start":20,"end":20.3,"text":"You"},
            {"start":20.3,"end":20.7,"text":"must"}, {"start":20.7,"end":21.2,"text":"finish"},
            {"start":21.2,"end":21.5,"text":"the"}, {"start":21.5,"end":22,"text":"whole"},
            {"start":22,"end":22.5,"text":"sentence."}]}

    def test_full_transcript_prompt_uses_global_timestamps(self):
        prompt = make_prompt(self.transcript["words"], 120, 30)
        self.assertIn("FULL GLOBAL TIMESTAMPED WHISPER TRANSCRIPT", prompt)
        self.assertIn("10.000-10.200 The", prompt)
        self.assertNotIn("ATTACHED AUDIO", prompt)

    def test_quote_alignment(self):
        self.assertEqual(find_quote(self.transcript["words"], "real answer is"), (1, 3))

    def test_fuzzy_quote_matches_whisper_filler_and_substitution(self):
        words = [{"start":1+i*.2,"end":1.2+i*.2,"text":w} for i,w in enumerate("But unfortunately you know not to him".split())]
        matches = quote_matches(words, "But unfortunately not to him", 1.0)
        self.assertTrue(matches)
        self.assertEqual((matches[0][0],matches[0][1]),(0,5))

    def test_json_parser(self):
        self.assertEqual(parse_json('{"moments":[]}')["moments"], [])
        with self.assertRaisesRegex(ValueError, "no JSON object"):
            parse_json("")
        with self.assertRaisesRegex(ValueError, "malformed JSON"):
            parse_json('{"moments":[}')
    def test_response_text_handles_text_parts(self):
        self.assertEqual(response_text([{"type":"text","text":'{"moments":[]}'}]), '{"moments":[]}')

    def test_handoff_uses_exact_word_times(self):
        model = {"moments": [{
            "rank":1,"title":"Complete thought","opening_quote":"The real answer is",
            "ending_quote":"finish the whole sentence","editorial_score":93,
            "opening_status":"complete","ending_status":"complete","reason":"Clear point."}]}
        out = build_handoff(model, self.transcript, "source.mp4", top_k=1)
        self.assertEqual(out["selected_count"], 1)
        self.assertEqual(out["clips"][0]["source_start_seconds"], 10)
        self.assertEqual(out["clips"][0]["source_end_seconds"], 22.5)

    def test_rejects_bad_anchor_and_incomplete_ending(self):
        model = {"moments": [
            {"rank":1,"opening_quote":"not present","ending_quote":"sentence","editorial_score":99},
            {"rank":2,"opening_quote":"The real answer is","ending_quote":"finish the whole sentence",
             "editorial_score":90,"opening_status":"complete","ending_status":"incomplete"}]}
        out = build_handoff(model, self.transcript, "source.mp4", top_k=5)
        self.assertEqual(out["selected_count"], 0)
        self.assertEqual(out["rejected_candidate_count"], 2)

    def test_chunk_plan_has_overlap_and_full_coverage(self):
        chunks = plan_chunks(1000, 480, 30)
        self.assertEqual(chunks[0]["start"], 0)
        self.assertEqual(chunks[0]["end"], 480)
        self.assertEqual(chunks[1]["start"], 450)
        self.assertEqual(chunks[-1]["end"], 1000)
        self.assertEqual(chunks[-1]["index"], 3)

    def test_chunk_plan_rejects_invalid_overlap(self):
        with self.assertRaises(ValueError):
            plan_chunks(100, 60, 60)

    def test_localization_and_global_offset(self):
        local = localize_transcript(self.transcript["words"], 10, 22.5)
        self.assertEqual(local[0], {"start":0.0,"end":0.2,"text":"The"})
        shifted = offset_moments([{"proposed_start_seconds":2,"proposed_end_seconds":8}], 450, 2)
        self.assertEqual(shifted[0]["proposed_start_seconds"], 452)
        self.assertEqual(shifted[0]["proposed_end_seconds"], 458)
        self.assertEqual(shifted[0]["source_chunk_index"], 2)

if __name__ == "__main__":
    unittest.main()
