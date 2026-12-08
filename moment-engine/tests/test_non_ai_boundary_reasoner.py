import sys, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from non_ai_boundary_reasoner import opening_issues, ending_issues, lexical_continuity, make_units, refine_one

class NonAIReasonerTests(unittest.TestCase):
    def test_dependent_opening_detected(self):
        self.assertIn("dependent_conjunction_opening",opening_issues("But he never expected that."))
    def test_context_pronoun_detected(self):
        self.assertIn("context_dependent_pronoun_opening",opening_issues("He walked into the room."))
    def test_malformed_opening_detected(self):
        self.assertIn("pronoun_followed_by_unusual_preposition",opening_issues("He over across the street."))
    def test_dangling_ending_detected(self):
        self.assertIn("dangling_function_word",ending_issues("I was going to",False))
    def test_lexical_continuity(self):
        self.assertGreater(lexical_continuity("George Foreman boxing power","Foreman showed incredible power"),0)
    def test_expansion_is_bounded(self):
        units=make_units([
          {"start":0,"end":1,"text":"A story begins."},
          {"start":2,"end":3,"text":"This is an incomplete phrase"},
          {"start":4,"end":30,"text":"A very long unrelated explanation continues for a long time."}])
        result=refine_one({"start":2,"end":3},units,40,max_extension_each_side=5)
        self.assertLessEqual(result["start_adjustment"],0)
        self.assertLessEqual(result["end_adjustment"],5.0)
if __name__=="__main__": unittest.main()
