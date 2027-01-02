#!/usr/bin/env python3

import unittest

from scripts.build_cbb_model_tracking import build_tracking, signal_tier


def game(game_id, edge, eligible, home_score, away_score, pregame=-3, close=-5):
    return {
        "game_id": game_id,
        "start_date": "2027-01-10T00:00:00Z",
        "status": "final",
        "home": {"team_id": 1, "team": "Home", "score": home_score},
        "away": {"team_id": 2, "team": "Away", "score": away_score},
        "market": {"consensus_home_spread": pregame, "consensus_total": 140},
        "closing_market": {"consensus_home_spread": close, "consensus_total": 141},
        "projection": {
            "home_margin": 6,
            "total": 145,
            "spread_edge": edge,
            "spread_signal_eligible": eligible,
            "spread_signal_tier": "play",
            "signal_confidence": "developing",
            "total_edge": 5,
            "totals_signal_eligible": False,
        },
    }


class CbbModelTrackingTests(unittest.TestCase):
    def test_grades_frozen_line_and_calculates_clv(self):
        board = {
            "meta": {"version": "thi-cbb-projection-board-v0.5", "model_version": "thi-cbb-walk-forward-v0.6-research", "season": 2027},
            "games": [
                game(1, 3, True, 75, 70),
                game(2, -4, True, 70, 76, pregame=3, close=5),
                game(3, 2, False, 80, 70),
            ],
        }
        payload = build_tracking(board)
        summary = payload["summary"]["spread"]
        self.assertEqual((summary["wins"], summary["losses"], summary["pushes"]), (2, 1, 0))
        self.assertEqual(summary["hit_rate"], 66.67)
        self.assertEqual(summary["average_clv"], 0.667)
        self.assertEqual(summary["beat_close_pct"], 66.67)
        self.assertNotIn("straight_up", payload["summary"])
        self.assertNotIn("result", payload["game_results"][0])
        self.assertEqual(payload["summary"]["totals"]["games"], 3)
        self.assertEqual(payload["summary"]["totals"]["average_clv"], 1.0)
        self.assertEqual(payload["totals_by_signal"]["total_lean"]["wins"], 3)
        self.assertEqual(payload["summary"]["projection_accuracy"]["games"], 3)
        self.assertNotIn("notable_spread", payload["summary"])
        self.assertEqual(payload["by_week"][0]["finals"], 3)
        self.assertEqual(payload["meta"]["reporting_timezone"], "America/New_York")
        self.assertEqual(payload["game_results"][0]["game_date_et"], "2027-01-09")
        self.assertEqual(payload["game_results"][0]["calendar_week_start_et"], "2027-01-04")

    def test_uses_first_capture_and_separates_signal_eligibility(self):
        board = {
            "meta": {"version": "thi-cbb-projection-board-v0.5", "season": 2027},
            "games": [game(1, 3, False, 75, 70, pregame=-9, close=-5)],
        }
        history = {"games": {"1": [{"consensus_home_spread": -3, "consensus_total": 140}]}}
        payload = build_tracking(board, history)
        decision = payload["spread_decisions"][0]
        self.assertEqual(decision["pregame_line"], -3)
        self.assertFalse(decision["qualified_signal"])
        self.assertEqual(payload["summary"]["spread"]["games"], 1)

    def test_rejects_unfrozen_board_version(self):
        with self.assertRaisesRegex(RuntimeError, "v0.5"):
            build_tracking({"meta": {"version": "old"}, "games": []})

    def test_moneyline_prices_do_not_create_tracked_decisions(self):
        tracked = game(9, 3, True, 75, 70)
        tracked["projection"]["home_win_probability"] = 70
        board = {
            "meta": {"version": "thi-cbb-projection-board-v0.5", "season": 2027},
            "games": [tracked],
        }
        history = {"games": {"9": [
            {
                "captured_at_utc": "2026-11-25T18:00:00Z",
                "moneyline_policy_version": "relative-market-fit-v1-2026-11-25",
                "moneyline_book_count": 3,
                "reference_moneyline": {"home_price": -150, "away_price": 135, "no_vig_probability": {"home": .58, "away": .42}},
            },
            {
                "captured_at_utc": "2027-01-09T23:45:00Z",
                "moneyline_policy_version": "relative-market-fit-v1-2026-11-25",
                "moneyline_book_count": 4,
                "reference_moneyline": {"home_price": -170, "away_price": 150, "no_vig_probability": {"home": .61, "away": .39}},
            },
        ]}}
        payload = build_tracking(board, history)
        self.assertNotIn("moneyline_decisions", payload)
        self.assertNotIn("moneyline", payload["summary"])

    def test_disagreement_boundaries_match_the_projection_guide(self):
        for edge, label in ((2.5, "aligned"), (3, "small"), (5, "small"), (5.5, "play"),
                            (7, "play"), (7.5, "material"), (10, "material"), (10.5, "outlier")):
            self.assertEqual(signal_tier(edge), label)
            self.assertEqual(signal_tier(-edge), label)


if __name__ == "__main__":
    unittest.main()
