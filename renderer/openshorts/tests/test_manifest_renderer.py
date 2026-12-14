import unittest
import sys
from unittest.mock import patch
from renderer.openshorts.manifest_renderer import validate_manifest
from renderer.openshorts.caption_renderer import build_ass


def clip(rank, clip_id=None, duration=40.0):
    start = 10.0 * rank
    return {
        "clip_id": clip_id or f"clip_{rank:02d}",
        "rank": rank,
        "source_start_seconds": start,
        "source_end_seconds": start + duration,
        "duration_seconds": duration,
        "boundary_validation": {"status": "pass"},
        "render": {"engine": "OpenShorts Reframe V2", "aspect_ratio": "9:16"},
    }


def manifest(count=5, profile="shorts"):
    return {
        "schema_version": "1.0",
        "component": "moment-engine-to-openshorts-handoff",
        "editorial_profile": profile,
        "selected_count": count,
        "clips": [clip(i) for i in range(1, count + 1)],
    }


class HandoffContractTests(unittest.TestCase):
    def test_accepts_five_valid_clips(self):
        self.assertEqual(len(validate_manifest(manifest(5), 5)), 5)

    def test_accepts_more_than_five_valid_clips(self):
        for count in (6, 8, 12):
            with self.subTest(count=count):
                self.assertEqual(len(validate_manifest(manifest(count), count)), count)

    def test_accepts_exact_duration_boundaries(self):
        for duration in (30.0, 50.0):
            with self.subTest(duration=duration):
                value = manifest(1)
                value["clips"][0] = clip(1, duration=duration)
                self.assertEqual(len(validate_manifest(value, 1)), 1)

    def test_rejects_clips_shorter_than_30_seconds(self):
        value = manifest(1)
        value["clips"][0] = clip(1, duration=29.99)
        with self.assertRaisesRegex(ValueError, "30-50s"):
            validate_manifest(value, 1)

    def test_rejects_clips_longer_than_50_seconds(self):
        value = manifest(1)
        value["clips"][0] = clip(1, duration=50.01)
        with self.assertRaisesRegex(ValueError, "30-50s"):
            validate_manifest(value, 1)

    def test_rejects_four_when_five_are_required(self):
        with self.assertRaisesRegex(ValueError, "Need exactly 5"):
            validate_manifest(manifest(4), 5)

    def test_rejects_selected_count_mismatch(self):
        value = manifest(6)
        value["selected_count"] = 5
        with self.assertRaisesRegex(ValueError, "Need exactly 6"):
            validate_manifest(value, 6)

    def test_rejects_duplicate_clip_ids(self):
        value = manifest()
        value["clips"][1]["clip_id"] = value["clips"][0]["clip_id"]
        with self.assertRaisesRegex(ValueError, "duplicate clip_id"):
            validate_manifest(value, 5)

    def test_rejects_unvalidated_boundaries(self):
        value = manifest()
        value["clips"][0]["boundary_validation"]["status"] = "review"
        with self.assertRaisesRegex(ValueError, "boundary validation"):
            validate_manifest(value, 5)

    def test_accepts_action_clip_up_to_120_seconds(self):
        value = manifest(1, profile="action")
        value["clips"][0] = clip(1, duration=120.0)
        self.assertEqual(len(validate_manifest(value, 1)), 1)

    def test_rejects_action_clip_over_120_seconds(self):
        value = manifest(1, profile="action")
        value["clips"][0] = clip(1, duration=120.01)
        with self.assertRaisesRegex(ValueError, "action range"):
            validate_manifest(value, 1)

    def test_accepts_podcast_clip_up_to_59_seconds(self):
        value = manifest(1, profile="podcast")
        value["clips"][0] = clip(1, duration=59.0)
        self.assertEqual(len(validate_manifest(value, 1)), 1)

    def test_rejects_podcast_clip_over_59_seconds(self):
        value = manifest(1, profile="podcast")
        value["clips"][0] = clip(1, duration=59.01)
        with self.assertRaisesRegex(ValueError, "podcast range"):
            validate_manifest(value, 1)

    def test_rejects_non_9_by_16_render_metadata(self):
        value = manifest()
        value["clips"][0]["render"]["aspect_ratio"] = "16:9"
        with self.assertRaisesRegex(ValueError, "incompatible render metadata"):
            validate_manifest(value, 5)



class OCRCaptionPreservationTests(unittest.TestCase):
    def test_ocr_groups_multiword_caption_lines(self):
        from renderer.openshorts.source_caption_cleanup import _caption_lines
        data = {
            "text": ["Don't", "forget", "this"],
            "conf": ["90", "88", "92"],
            "left": [300, 390, 490], "top": [80, 80, 80],
            "width": [80, 90, 70], "height": [32, 32, 32],
            "block_num": [1, 1, 1], "par_num": [1, 1, 1],
            "line_num": [1, 1, 1],
        }
        boxes = _caption_lines(data, 1920, 1080)
        self.assertEqual(len(boxes), 1)
        self.assertEqual(boxes[0], (300, 80, 560, 112))

    def test_ocr_ignores_single_word_and_low_confidence_text(self):
        from renderer.openshorts.source_caption_cleanup import _caption_lines
        data = {
            "text": ["Title", "noise"], "conf": ["90", "20"],
            "left": [300, 500], "top": [80, 80],
            "width": [180, 80], "height": [32, 32],
            "block_num": [1, 1], "par_num": [1, 1], "line_num": [1, 1],
        }
        self.assertEqual(_caption_lines(data, 1920, 1080), [])

    def test_soft_subtitles_are_preserved_and_whisper_suppressed(self):
        from renderer.openshorts.source_caption_cleanup import inspect_source_captions
        result = inspect_source_captions(None, soft_subtitle_streams=1)
        self.assertTrue(result["has_captions"])
        self.assertEqual(result["caption_type"], "soft_subtitle")
        self.assertEqual(result["action"], "preserve_original_and_suppress_new_captions")

    def test_caption_inspection_module_never_mutates_source_pixels(self):
        from pathlib import Path
        source = Path("renderer/openshorts/source_caption_cleanup.py").read_text()
        self.assertIn("preserve source captions", source)
        self.assertNotIn("GaussianBlur", source)
        self.assertNotIn("build_inpaint_mask", source)
        self.assertNotIn("propainter", source.lower())


if __name__ == "__main__":
    unittest.main()
