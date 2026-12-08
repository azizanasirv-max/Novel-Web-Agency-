import sys, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from non_ai_boundary_reasoner import make_units, refine_one

def units(items):
    return make_units([{"start":s,"end":e,"text":t} for s,e,t in items])

class SentenceBoundaryRepairTests(unittest.TestCase):
    def test_mid_sentence_start_rewinds_to_sentence_start(self):
        u=units([(10,11,"I"),(11,12,"remember"),(12,13,"when"),(13,14,"I"),(14,15,"started.")])
        r=refine_one({"start":12.5,"end":15},u,30)
        self.assertEqual(r["start"],10)
        self.assertIn("start_was_mid_sentence_rewound",r["validation"]["reasons"])

    def test_mid_sentence_end_extends_to_sentence_end(self):
        u=units([(10,11,"He"),(11,12,"told"),(12,13,"me"),(13,14,"the"),(14,15,"truth.")])
        r=refine_one({"start":10,"end":13.2},u,30)
        self.assertEqual(r["end"],15)
        self.assertIn("end_was_mid_sentence_extended",r["validation"]["reasons"])

    def test_context_pronoun_is_not_automatically_rejected(self):
        u=units([(10,11,"I"),(11,12,"remember."),(12,13,"He"),(13,14,"was"),(14,15,"there.")])
        r=refine_one({"start":12,"end":15},u,30)
        self.assertEqual(r["validation"]["status"],"pass")

    def test_missing_earlier_lead_in_is_not_a_boundary_defect(self):
        u=units([(10,11,"I"),(11,12,"remember."),(12,13,"He"),(13,14,"was"),(14,15,"there.")])
        r=refine_one({"start":12,"end":15},u,30)
        self.assertEqual(r["start"],12)

    def test_dependent_clause_may_join_nearby_previous_unit(self):
        u=units([(10,12,"I left because"),(12.5,14,"he called.")])
        r=refine_one({"start":12.5,"end":14},u,30)
        self.assertEqual(r["start"],10)

    def test_does_not_expand_beyond_safe_limit(self):
        u=units([(10,30,"This is one long unfinished sentence")])
        r=refine_one({"start":10,"end":15},u,40,max_extension_each_side=4)
        self.assertEqual(r["end"],15)
        self.assertIn("mid_sentence_ending_exceeds_safe_extension",r["validation"]["reasons"])

if __name__=="__main__": unittest.main()
