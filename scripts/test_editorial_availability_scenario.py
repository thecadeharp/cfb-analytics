#!/usr/bin/env python3
import json
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class EditorialAvailabilityScenarioTest(unittest.TestCase):
    def test_indiana_ucla_hypothetical_is_explicitly_untracked(self):
        payload = json.loads((ROOT / "data/roster_notes.json").read_text())
        note = next(
            row for row in payload["teams"]["UCLA"]
            if row.get("player") == "Ty Dieffenbach"
        )
        scenario = note["editorial_scenario"]
        self.assertEqual("401869534", scenario["game_id"])
        self.assertEqual(15.0, scenario["home_spread"])
        self.assertEqual(33.0, scenario["total"])
        self.assertEqual((24, 9), (scenario["away_score"], scenario["home_score"]))
        self.assertFalse(scenario["tracked"])
        self.assertFalse(scenario["model_a_changed"])
        self.assertIn("not Model A", scenario["disclosure"])

    def test_ui_keeps_hypothetical_separate_from_model_a(self):
        app = (ROOT / "app.js").read_text()
        board = (ROOT / "ux-v2.js").read_text()
        self.assertIn("One-off hypothetical availability scenario", app)
        self.assertIn("Editorial what-if only. Model A remains", app)
        self.assertIn("HYPOTHETICAL · WITHHELD", app)
        self.assertIn("Hypothetical availability scenario", board)
        self.assertIn("Model A unchanged", board)


if __name__ == "__main__":
    unittest.main()
