import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from extract_heatmap import (  # noqa: E402
    HeatMarker,
    HeatmapError,
    extract_video_id,
    extract_heatmap_from_html,
    find_replay_peaks,
)


class VideoIdTests(unittest.TestCase):
    def test_watch_url(self):
        self.assertEqual(extract_video_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ")

    def test_short_url(self):
        self.assertEqual(extract_video_id("https://youtu.be/dQw4w9WgXcQ?t=4"), "dQw4w9WgXcQ")

    def test_shorts_url(self):
        self.assertEqual(extract_video_id("https://www.youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ")

    def test_rejects_unrelated_host(self):
        with self.assertRaises(HeatmapError):
            extract_video_id("https://example.com/watch?v=dQw4w9WgXcQ")


class HeatmapParsingTests(unittest.TestCase):

    def test_current_ytinitialdata_macro_markers(self):
        import json
        payload = {
            "frameworkUpdates": {
                "entityBatchUpdate": {
                    "mutations": [
                        {"payload": {"unrelated": {"value": "not the heatmap"}}},
                        {"payload": {"macroMarkersListEntity": {
                            "markersList": {
                                "markerType": "MARKER_TYPE_HEATMAP",
                                "markers": [
                                    {"startMillis": "0", "durationMillis": "5000", "intensityScoreNormalized": 0.15},
                                    {"startMillis": "5000", "durationMillis": "5000", "intensityScoreNormalized": 0.92},
                                    {"startMillis": "10000", "durationMillis": "5000", "intensityScoreNormalized": 0.2}
                                ]
                            }
                        }}}
                    ]
                }
            }
        }
        html = 'var ytInitialData = ' + json.dumps(payload) + ';'
        markers, method = extract_heatmap_from_html(html)
        self.assertEqual(method, "ytInitialData_macroMarkersListEntity")
        self.assertEqual(len(markers), 3)
        self.assertAlmostEqual(markers[1].intensity, 0.92)

    def test_balanced_json_ignores_braces_inside_string(self):
        import json
        payload = {
            "frameworkUpdates": {
                "entityBatchUpdate": {
                    "mutations": [{
                        "payload": {"macroMarkersListEntity": {
                            "markersList": {
                                "markerType": "MARKER_TYPE_HEATMAP",
                                "markers": [
                                    {"startMillis": "0", "durationMillis": "1000", "intensityScoreNormalized": 0.2},
                                    {"startMillis": "1000", "durationMillis": "1000", "intensityScoreNormalized": 0.8},
                                    {"startMillis": "2000", "durationMillis": "1000", "intensityScoreNormalized": 0.2}
                                ]
                            }
                        }}
                    }]
                }
            },
            "textWithBraces": "literal } { braces"
        }
        html = 'window["ytInitialData"] = ' + json.dumps(payload) + ';'
        markers, method = extract_heatmap_from_html(html)
        self.assertEqual(method, "ytInitialData_macroMarkersListEntity")
        self.assertEqual(len(markers), 3)

    def test_embedded_heat_marker_records(self):
        html = """
        <script>
        {"engagementPanels":[{"heatMarkerRenderer":{"timeRangeStartMillis":0,"markerDurationMillis":2000,"heatMarkerIntensityScoreNormalized":0.2}},
        {"heatMarkerRenderer":{"timeRangeStartMillis":2000,"markerDurationMillis":2000,"heatMarkerIntensityScoreNormalized":0.9}},
        {"heatMarkerRenderer":{"timeRangeStartMillis":4000,"markerDurationMillis":2000,"heatMarkerIntensityScoreNormalized":0.3}}]}
        </script>
        """
        markers, method = extract_heatmap_from_html(html)
        self.assertEqual(method, "legacy_heatMarkerRenderer")
        self.assertEqual(len(markers), 3)
        self.assertAlmostEqual(markers[1].intensity, 0.9)
        self.assertEqual(markers[1].start_ms, 2000)

    def test_svg_fallback(self):
        html = """<svg><path class="ytp-modern-heat-map" d="M 0,100 C 1,80 2,20 5,10 C 8,5 11,15 15,40 C 19,60 21,70 25,80"/></svg>"""
        markers, method = extract_heatmap_from_html(html, video_duration_seconds=100)
        self.assertEqual(method, "player_svg_heatmap")
        self.assertGreaterEqual(len(markers), 2)
        self.assertTrue(all(0.0 <= marker.intensity <= 1.0 for marker in markers))

    def test_absent_heatmap_is_explicit(self):
        markers, method = extract_heatmap_from_html("<html><body>ordinary video page</body></html>")
        self.assertEqual(markers, [])
        self.assertIsNone(method)


    def test_duration_fallback_from_serialized_page_field(self):
        from extract_heatmap import _video_duration_seconds
        html = '<script>window.bootstrap = {"other": {"lengthSeconds": "2480"}};</script>'
        self.assertEqual(_video_duration_seconds(html), 2480.0)

    def test_duration_rejects_zero_and_missing_values(self):
        from extract_heatmap import _video_duration_seconds
        self.assertIsNone(_video_duration_seconds('<script>{"lengthSeconds":"0"}</script>'))
        self.assertIsNone(_video_duration_seconds('<html>no duration here</html>'))


class ReplayPeakTests(unittest.TestCase):
    def test_finds_peak_and_suppresses_neighboring_peak(self):
        values = [0.12, 0.18, 0.22, 0.88, 0.92, 0.84, 0.20, 0.18, 0.16, 0.15, 0.14,
                  0.16, 0.80, 0.87, 0.78, 0.19, 0.16, 0.15]
        markers = [HeatMarker(i * 3_000, 3_000, value) for i, value in enumerate(values)]
        peaks = find_replay_peaks(markers, minimum_separation_seconds=12)
        self.assertEqual(len(peaks), 2)
        self.assertGreater(peaks[0].intensity, 0.85)
        self.assertGreater(peaks[1].intensity, 0.85)

    def test_flat_heatmap_has_no_peaks(self):
        markers = [HeatMarker(i * 2_000, 2_000, 0.4) for i in range(10)]
        self.assertEqual(find_replay_peaks(markers), [])


if __name__ == "__main__":
    unittest.main()
