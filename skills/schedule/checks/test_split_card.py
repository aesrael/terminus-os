import sys, unittest
from pathlib import Path
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from schedule import split_card


class T(unittest.TestCase):
    def test_no_line_keeps_job_card(self):
        self.assertEqual(split_card("a\nb", {"type": "briefing"}), ("a\nb", {"type": "briefing"}))
        self.assertEqual(split_card("a", None), ("a", None))

    def test_run_overrides_and_line_is_removed(self):
        body, card = split_card('Quiet.\n\nCARD={"list":"row","accent":"sage"}', {"type": "briefing", "list": "top"})
        self.assertEqual(body, "Quiet.")
        self.assertEqual(card, {"type": "briefing", "list": "row", "accent": "sage"})

    def test_bad_json_dropped_and_card_without_job_gets_a_type(self):
        self.assertEqual(split_card("x\nCARD={bad", {"type": "t"}), ("x", {"type": "t"}))
        self.assertEqual(split_card('x\nCARD={"list":"top"}')[1], {"type": "notice", "list": "top"})


if __name__ == "__main__":
    unittest.main()
