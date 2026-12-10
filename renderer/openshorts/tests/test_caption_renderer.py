import json
import tempfile
import unittest
from pathlib import Path

from renderer.openshorts.caption_renderer import load_whisper_words, words_for_clip, build_ass, write_clip_ass


class CaptionRendererTests(unittest.TestCase):
    def test_loads_flat_word_array(self):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "words.json"
            path.write_text(json.dumps({"words": [{"text": "Hello", "start": 1, "end": 1.2}]}))
            self.assertEqual(load_whisper_words(path)[0]["text"], "Hello")

    def test_loads_segment_nested_word_array(self):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "words.json"
            path.write_text(json.dumps({"segments": [{"words": [{"word": "Hi", "start": 2, "end": 2.2}]}]}))
            self.assertEqual(load_whisper_words(path)[0]["text"], "Hi")

    def test_converts_absolute_to_clip_local_time(self):
        result = words_for_clip([{"text": "hello", "start": 10.2, "end": 10.5}], 10, 12)
        self.assertAlmostEqual(result[0]["start"], 0.2)
        self.assertAlmostEqual(result[0]["end"], 0.5)

    def test_clips_words_at_selected_boundaries(self):
        result = words_for_clip([
            {"text": "edge", "start": 9.8, "end": 10.2},
            {"text": "inside", "start": 10.2, "end": 10.5},
            {"text": "outside", "start": 12, "end": 12.2},
        ], 10, 12)
        self.assertEqual([w["text"] for w in result], ["edge", "inside"])
        self.assertEqual(result[0]["start"], 0.0)

    def test_rejects_clip_without_transcript_words(self):
        with self.assertRaisesRegex(ValueError, "No Whisper words overlap"):
            words_for_clip([{"text": "x", "start": 1, "end": 2}], 10, 12)

    def test_karaoke_ass_contains_word_timing_and_hook(self):
        ass = build_ass([
            {"text": "Hello", "start": 0.1, "end": 0.3},
            {"text": "world.", "start": 0.3, "end": 0.7},
        ], title="A strong hook", hook_enabled=True)
        self.assertIn("{\\k20}Hello", ass)
        self.assertIn("Style: Hook", ass)
        self.assertIn("A strong hook", ass)

    def test_clean_style_has_no_karaoke_tags(self):
        ass = build_ass([{"text": "Hello", "start": 0.1, "end": 0.3}], caption_style="clean")
        self.assertNotIn("{\\k", ass)
        self.assertIn("Hello", ass)

    def test_none_style_can_keep_hook_without_caption_events(self):
        ass = build_ass([{"text": "Hello", "start": 0.1, "end": 0.3}], title="Headline", caption_style="none")
        self.assertIn("Headline", ass)
        self.assertNotIn("Dialogue: 0,", ass)

    def test_hook_is_wrapped_and_has_configurable_position_and_duration(self):
        ass = build_ass([], title="A long headline for the first opening seconds",
                        caption_style="none", hook_position="bottom", hook_duration=5)
        self.assertIn("0:00:05.00,Hook", ass)
        self.assertIn("Style: Hook", ass)
        self.assertIn("Alignment", ass)


    def test_long_clean_caption_wraps_to_two_lines(self):
        words = [
            {"text": "Longer", "start": 0.0, "end": 0.2},
            {"text": "captions", "start": 0.2, "end": 0.3},
            {"text": "should", "start": 0.3, "end": 0.4},
            {"text": "wrap", "start": 0.4, "end": 0.6},
        ]
        ass = build_ass(words, caption_style="clean", hook_enabled=False)
        self.assertIn(r"\N", ass)
        self.assertIn("Longer captions", ass)
        self.assertIn("should wrap", ass)
    def test_long_hook_wraps_to_two_lines_without_dropping_words(self):
        title = "The Brownsville Reunion That Meant Everything"
        ass = build_ass([], title=title, caption_style="none")
        self.assertIn(r"\N", ass)
        self.assertIn("The Brownsville Reunion", ass)
        self.assertIn("That Meant Everything", ass)
    def test_rejects_invalid_style_and_position(self):
        with self.assertRaisesRegex(ValueError, "caption_position"):
            build_ass([], caption_position="left")
        with self.assertRaisesRegex(ValueError, "caption_style"):
            build_ass([], caption_style="rainbow")

    def test_write_clip_ass_uses_clip_title_and_bounds(self):
        with tempfile.TemporaryDirectory() as td:
            transcript = Path(td) / "transcript.json"
            out = Path(td) / "clip.ass"
            transcript.write_text(json.dumps({"words": [
                {"text": "before", "start": 0, "end": 0.2},
                {"text": "inside", "start": 10.1, "end": 10.3},
                {"text": "after", "start": 20, "end": 20.2},
            ]}))
            count = write_clip_ass(transcript, {
                "source_start_seconds": 10, "source_end_seconds": 11, "title": "Clip hook"
            }, out)
            self.assertEqual(count, 1)
            content = out.read_text()
            self.assertIn("inside", content)
            self.assertNotIn("before", content)
            self.assertNotIn("after", content)
            self.assertIn("Clip hook", content)


if __name__ == "__main__":
    unittest.main()
