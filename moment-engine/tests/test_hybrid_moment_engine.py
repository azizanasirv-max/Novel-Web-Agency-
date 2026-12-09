import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hybrid_moment_engine import edge_evidence, run

class HybridEngineTests(unittest.TestCase):
    def setUp(self):
        self.transcript={"duration_seconds":60,"words":[
            {"start":10,"end":11,"text":"I"},{"start":11,"end":12,"text":"remember."},
            {"start":12.2,"end":13,"text":"This"},{"start":13,"end":14,"text":"is"},{"start":14,"end":15,"text":"important."},
            {"start":20,"end":21,"text":"We"},{"start":21,"end":22,"text":"learned."},
            {"start":30,"end":31,"text":"Another"},{"start":31,"end":32,"text":"example."}]}
        self.discovery={"video_id":"test","duration_seconds":60,"candidates":[
            {"start":13.0,"end":15,"score":0.9,"combined_score":0.92,"text":"This is important"},
            {"start":20,"end":22,"score":0.8,"combined_score":0.81,"text":"We learned"},
            {"start":30,"end":32,"score":0.7,"combined_score":0.71,"text":"Another example"}]}
    def test_silence_edge_corroborates_without_moving_time(self):
        e=edge_evidence(10.0,"start",[{"start":8.9,"end":9.95,"duration":1.05}])
        self.assertTrue(e["aligned"])
    def test_engine_selects_only_valid_candidates_and_caps_top_k(self):
        r=run(self.discovery,self.transcript,[{"start":9,"end":9.9,"duration":.9}],top_k=2)
        self.assertEqual(r["candidate_count"],3)
        self.assertLessEqual(r["selected_count"],2)
        self.assertTrue(all(x["validation"]["status"]=="pass" for x in r["selected_clips"]))
    def test_mid_sentence_start_is_repaired_to_word_sentence_start(self):
        r=run(self.discovery,self.transcript,[],top_k=3)
        first=next(x for x in r["ranked_candidates"] if x["candidate"]["start"]==13.0)
        self.assertEqual(first["start"],12.2)
    def test_no_candidate_is_invented_when_none_pass(self):
        d={"duration_seconds":60,"candidates":[{"start":-1,"end":0,"score":1}]}
        with self.assertRaises(ValueError): run(d,self.transcript,[],top_k=5)
    def test_silence_does_not_change_boundaries(self):
        a=run(self.discovery,self.transcript,[],top_k=3)
        b=run(self.discovery,self.transcript,[{"start":9,"end":10,"duration":1}],top_k=3)
        self.assertEqual([(x["start"],x["end"]) for x in a["ranked_candidates"]],[(x["start"],x["end"]) for x in b["ranked_candidates"]])

if __name__=="__main__": unittest.main()