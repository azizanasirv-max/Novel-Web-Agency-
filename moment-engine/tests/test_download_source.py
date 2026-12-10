import sys, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import download_source
from build_handoff import build_handoff

class DownloaderTests(unittest.TestCase):
    def test_youtube_url_is_validated_before_provider_calls(self):
        with patch.dict("os.environ",{"SAVE_API_KEY":"s","VIDEODL_API_KEY":"v"}), patch.object(download_source,"download_saveapi") as fn:
            with self.assertRaises(Exception): download_source.download_source("https://example.com/a",Path("x.mp4"))
            fn.assert_not_called()
    def test_saveapi_primary_prevents_fallback(self):
        with tempfile.TemporaryDirectory() as d, patch.dict("os.environ",{"SAVE_API_KEY":"s","VIDEODL_API_KEY":"v"}):
            p=Path(d)/"x.mp4"; p.write_bytes(b"mp4")
            with patch.object(download_source,"download_saveapi",return_value=p) as primary, patch.object(download_source,"download_videodl") as fallback:
                self.assertEqual(download_source.download_source("https://youtu.be/abcdefghijk",p),p)
                primary.assert_called_once(); fallback.assert_not_called()
    def test_videodl_is_fallback(self):
        with tempfile.TemporaryDirectory() as d, patch.dict("os.environ",{"SAVE_API_KEY":"s","VIDEODL_API_KEY":"v"}):
            p=Path(d)/"x.mp4"; p.write_bytes(b"mp4")
            with patch.object(download_source,"download_saveapi",side_effect=RuntimeError("down")), patch.object(download_source,"download_videodl",side_effect=lambda *args, **kwargs: (p.write_bytes(b"mp4"), p)[1]) as fallback:
                self.assertEqual(download_source.download_source("https://youtu.be/abcdefghijk",p),p)
                fallback.assert_called_once()
    def test_missing_keys_fail_clearly(self):
        with patch.dict("os.environ",{},clear=True):
            with self.assertRaisesRegex(RuntimeError,"Both SAVE_API_KEY and VIDEODL_API_KEY"):
                download_source.download_source("https://youtu.be/abcdefghijk",Path("x.mp4"))

def fixtures(statuses=None):
    statuses=statuses or ["pass"]*5; items=[]
    for i,status in enumerate(statuses):
        start=20+i*110
        items.append({"start":start,"end":start+25,"text":f"Opening sentence {i+1}. Complete payoff {i+1}.",
          "validation":{"status":status,"reasons":[]},"candidate":{"combined_score":.9-i*.02,"semantic_matches":{"story":.8},"replay_evidence":{"score":.5}}})
    return ({"video_id":"abcdefghijk","duration_seconds":1000},{"video_id":"abcdefghijk","duration_seconds":1000,"refined_candidates":items},{"word_count":1000,"words":[{}]*1000,"language":"en"})

class HandoffTests(unittest.TestCase):
    def test_creates_five_contract_clips(self):
        d,r,t=fixtures(); result=build_handoff(d,r,t)
        self.assertEqual(result["selected_count"],5); self.assertEqual(result["clips"][0]["rank"],1)
        self.assertEqual(result["clips"][0]["boundary_validation"]["status"],"pass")
    def test_review_candidates_do_not_fill_slots(self):
        d,r,t=fixtures(["pass","pass","review","pass","pass"])
        with self.assertRaisesRegex(ValueError,"Only 4 candidates passed"): build_handoff(d,r,t)
    def test_video_ids_must_match(self):
        d,r,t=fixtures(); r["video_id"]="different123"
        with self.assertRaisesRegex(ValueError,"video IDs do not match"): build_handoff(d,r,t)

if __name__=="__main__": unittest.main()
