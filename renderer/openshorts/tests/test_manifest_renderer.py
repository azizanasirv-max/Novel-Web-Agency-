import unittest
import sys
from unittest.mock import patch
from renderer.openshorts.manifest_renderer import validate_manifest, build_source_caption_filter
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



class SourceCaptionCleanupTests(unittest.TestCase):
    def test_default_blur_filter_targets_configured_bottom_band(self):
        value = build_source_caption_filter("blur-bottom", 0.16, 0.78, 1920, 1080)
        self.assertIn("boxblur=40:20", value)
        self.assertIn("crop=iw:172:0:842", value)
        self.assertIn("overlay=0:842", value)

    def test_none_disables_source_cleanup(self):
        self.assertIsNone(build_source_caption_filter("none", 0.16, 0.78, 1920, 1080))

    def test_blur_fallback_is_localized_to_band(self):
        value = build_source_caption_filter("blur-bottom", 0.16, 0.78, 1920, 1080)
        self.assertIn("crop=iw:172:0:842", value)
        self.assertIn("overlay=0:842", value)

    def test_rejects_band_that_could_cover_too_much_picture(self):
        with self.assertRaisesRegex(ValueError, "band height"):
            build_source_caption_filter("delogo-bottom", 0.30, 0.70, 1920, 1080)

    def test_rejects_band_outside_frame(self):
        with self.assertRaisesRegex(ValueError, "band top"):
            build_source_caption_filter("delogo-bottom", 0.20, 0.90, 1920, 1080)

    def test_requires_real_source_dimensions(self):
        with self.assertRaisesRegex(ValueError, "frame dimensions"):
            build_source_caption_filter("delogo-bottom", 0.16, 0.78, None, 1080)


    def test_cli_forwards_source_caption_cleanup_settings(self):
        argv = [
            "manifest_renderer.py",
            "--manifest", "handoff.json",
            "--source", "source.mp4",
            "--output", "rendered",
            "--source-caption-cleanup", "blur-bottom",
            "--source-caption-band-height", "0.18",
            "--source-caption-band-top", "0.76",
        ]
        with patch.object(sys, "argv", argv):
            with patch("renderer.openshorts.manifest_renderer.render_manifest") as render:
                from renderer.openshorts.manifest_renderer import main
                self.assertEqual(main(), 0)
        self.assertEqual(render.call_args.kwargs["source_caption_cleanup"], "blur-bottom")
        self.assertEqual(render.call_args.kwargs["source_caption_band_height"], 0.18)
        self.assertEqual(render.call_args.kwargs["source_caption_band_top"], 0.76)

    def test_default_cleanup_is_enabled_for_source_video(self):
        argv = [
            "manifest_renderer.py",
            "--manifest", "handoff.json",
            "--source", "source.mp4",
            "--output", "rendered",
        ]
        with patch.object(sys, "argv", argv):
            with patch("renderer.openshorts.manifest_renderer.render_manifest") as render:
                from renderer.openshorts.manifest_renderer import main
                self.assertEqual(main(), 0)
        self.assertEqual(render.call_args.kwargs["source_caption_cleanup"], "blur-bottom")
        self.assertEqual(render.call_args.kwargs["source_caption_band_height"], 0.16)
        self.assertEqual(render.call_args.kwargs["source_caption_band_top"], 0.78)


    def test_bottom_replacement_captions_are_lifted_from_frame_edge(self):
        words = [{"text": "Only", "start": 0.0, "end": 0.2}, {"text": "our", "start": 0.2, "end": 0.4}, {"text": "captions", "start": 0.4, "end": 0.8}]
        ass = build_ass(words, caption_position="bottom", hook_enabled=False)
        caption_style = next(line for line in ass.splitlines() if line.startswith("Style: Caption,"))
        self.assertTrue(caption_style.endswith(",260,1"))

    def test_center_replacement_caption_margin_remains_balanced(self):
        words = [{"text": "Our", "start": 0.0, "end": 0.2}, {"text": "captions", "start": 0.2, "end": 0.5}]
        ass = build_ass(words, caption_position="center", hook_enabled=False)
        caption_style = next(line for line in ass.splitlines() if line.startswith("Style: Caption,"))
        self.assertTrue(caption_style.endswith(",180,1"))


class OCRCaptionPositionTests(unittest.TestCase):
    def test_caption_detector_accepts_text_at_upper_position(self):
        from renderer.openshorts.source_caption_cleanup import caption_boxes_from_ocr
        data = {"text":["Don't","forget","this"],"conf":["90","88","92"],
                "left":[300,390,490],"top":[80,80,80],"width":[80,90,70],"height":[32,32,32],
                "block_num":[1,1,1],"par_num":[1,1,1],"line_num":[1,1,1]}
        boxes = caption_boxes_from_ocr(data,1920,1080)
        self.assertEqual(len(boxes),1)
        self.assertLess(boxes[0][1],150)

    def test_caption_detector_accepts_text_at_middle_position(self):
        from renderer.openshorts.source_caption_cleanup import caption_boxes_from_ocr
        data = {"text":["This","is","middle"],"conf":["90","88","92"],
                "left":[300,390,490],"top":[500,500,500],"width":[80,90,90],"height":[32,32,32],
                "block_num":[1,1,1],"par_num":[1,1,1],"line_num":[1,1,1]}
        boxes = caption_boxes_from_ocr(data,1920,1080)
        self.assertEqual(len(boxes),1)
        self.assertGreater(boxes[0][1],450)

if __name__ == "__main__":
    unittest.main()
