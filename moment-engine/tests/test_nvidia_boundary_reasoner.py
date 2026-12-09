import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from openrouter_boundary_reasoner import (
    REQUEST_COMPLETION_CAP, build_prompt, build_request_body, extract_json
)


class NvidiaBoundaryReasonerTests(unittest.TestCase):
    def test_structured_output_disables_thinking_and_uses_json_mode(self):
        body = build_request_body({"task": "test"})
        self.assertEqual(body["chat_template_kwargs"], {"enable_thinking": False})
        self.assertEqual(body["response_format"], {"type": "json_object"})
        self.assertEqual(body["max_tokens"], REQUEST_COMPLETION_CAP)
        self.assertNotIn("reasoning_budget", body)

    def test_prompt_uses_real_newlines_and_tabs(self):
        candidate = {"start": 10.0, "end": 20.0}
        baseline = {"start": 10.0, "end": 20.0, "validation": {}}
        words = [
            {"start": 9.8, "end": 10.2, "text": "Hello."},
            {"start": 19.8, "end": 20.2, "text": "Goodbye."},
        ]
        payload, _, _ = build_prompt(candidate, words, baseline, 7000)
        excerpt = payload["transcript_excerpt"]
        self.assertIn("\n", excerpt)
        self.assertIn("\t", excerpt)
        self.assertNotIn("\\n", excerpt)
        self.assertNotIn("\\t", excerpt)

    def test_extract_json_accepts_required_decision(self):
        value = extract_json(
            '{"decision":"adjust","start":9.8,"end":20.2,'
            '"opening":"mid_sentence","ending":"complete","reason":"Finish thought."}'
        )
        self.assertEqual(value["decision"], "adjust")
        self.assertEqual(value["start"], 9.8)

    def test_extract_json_rejects_echoed_payload_without_decision_fields(self):
        with self.assertRaisesRegex(ValueError, "missing_fields"):
            extract_json('{"current_clip_window_to_assess":{"start":10,"end":20}}')

    def test_extract_json_rejects_invalid_timestamp_order(self):
        with self.assertRaisesRegex(ValueError, "invalid_boundary_timestamps"):
            extract_json(
                '{"decision":"keep","start":20,"end":10,'
                '"opening":"complete","ending":"complete","reason":"No."}'
            )


if __name__ == "__main__":
    unittest.main()
