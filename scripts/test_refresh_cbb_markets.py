import json
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.error import URLError

from scripts import refresh_cbb_markets

from scripts.refresh_cbb_markets import active_window, capture_window, odds_api_lines, refresh


class RefreshCbbMarketsTests(unittest.TestCase):
    def test_force_targets_first_upcoming_slate_before_opening_week(self):
        now = datetime(2026, 10, 24, tzinfo=timezone.utc)
        board = {
            "games": [
                {"game_id": 1, "status": "scheduled", "start_date": "2026-11-02T23:00:00Z"},
                {"game_id": 2, "status": "scheduled", "start_date": "2026-11-04T00:00:00Z"},
                {"game_id": 3, "status": "scheduled", "start_date": "2026-11-07T00:00:00Z"},
            ]
        }
        self.assertEqual(active_window(board, now, 72), [])
        selected = capture_window(board, now, 72, force=True)
        self.assertEqual([game["game_id"] for game in selected], [1, 2])

    def test_transforms_draftkings_event_to_internal_game(self):
        board = {
            "games": [{
                "game_id": 44,
                "home": {"team": "UConn"},
                "away": {"team": "American University"},
            }]
        }
        events = [{
            "home_team": "UConn Huskies",
            "away_team": "American Eagles",
            "bookmakers": [{
                "key": "draftkings",
                "title": "DraftKings",
                "markets": [
                    {"key": "spreads", "outcomes": [{"name": "UConn Huskies", "point": -24.5, "price": -108}, {"name": "American Eagles", "point": 24.5, "price": -112}]},
                    {"key": "totals", "outcomes": [{"name": "Over", "point": 146.5}, {"name": "Under", "point": 146.5}]},
                    {"key": "h2h", "outcomes": [{"name": "UConn Huskies", "price": -5000}, {"name": "American Eagles", "price": 1800}]},
                ],
            }],
        }]
        rows = odds_api_lines(board, events, {"44"})
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["lines"][0]["provider"], "DraftKings")
        self.assertEqual(rows[0]["lines"][0]["spread"], -24.5)
        self.assertEqual(rows[0]["lines"][0]["homeSpreadPrice"], -108)
        self.assertEqual(rows[0]["lines"][0]["awaySpreadPrice"], -112)
        self.assertEqual(rows[0]["lines"][0]["overUnder"], 146.5)

    def test_neutral_site_event_can_reverse_provider_home_and_away(self):
        board = {
            "games": [{
                "game_id": 45,
                "neutral_site": True,
                "home": {"team": "Villanova"},
                "away": {"team": "Notre Dame"},
            }]
        }
        events = [{
            "home_team": "Notre Dame Fighting Irish",
            "away_team": "Villanova Wildcats",
            "bookmakers": [{
                "key": "williamhill_us",
                "title": "Caesars",
                "markets": [
                    {"key": "spreads", "outcomes": [{"name": "Notre Dame Fighting Irish", "point": -2.5}, {"name": "Villanova Wildcats", "point": 2.5}]},
                    {"key": "totals", "outcomes": [{"name": "Over", "point": 144.5}, {"name": "Under", "point": 144.5}]},
                    {"key": "h2h", "outcomes": [{"name": "Notre Dame Fighting Irish", "price": -145}, {"name": "Villanova Wildcats", "price": 125}]},
                ],
            }],
        }]
        rows = odds_api_lines(board, events, {"45"})
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["lines"][0]["spread"], 2.5)
        self.assertEqual(rows[0]["lines"][0]["homeMoneyline"], 125)
        self.assertEqual(rows[0]["lines"][0]["awayMoneyline"], -145)

    def test_freezes_first_open_and_preserves_neutral_site(self):
        now = datetime(2026, 11, 2, tzinfo=timezone.utc)
        board = {"meta": {}, "games": [{"game_id": 9, "status": "scheduled", "start_date": "2026-11-03T00:00:00Z", "neutral_site": True, "away": {"team": "Ohio State"}, "home": {"team": "BYU"}, "market": None}]}
        self.assertEqual(len(active_window(board, now, 72)), 1)
        lines = [{"gameId": 9, "lines": [{"spread": -2.5, "spreadOpen": -1.5, "overUnder": 145.5, "overUnderOpen": 144.0}]}]
        board, history, changed = refresh(board, None, lines, now, {"9"})
        self.assertEqual(changed, 1)
        self.assertTrue(board["games"][0]["neutral_site"])
        self.assertEqual(board["games"][0]["market"]["opening_home_spread"], -1.5)
        later = datetime(2026, 11, 2, 1, tzinfo=timezone.utc)
        moved = [{"gameId": 9, "lines": [{"spread": -3.0, "spreadOpen": -2.0, "overUnder": 146.0, "overUnderOpen": 145.0}]}]
        board, history, changed = refresh(board, history, moved, later, {"9"})
        self.assertEqual(changed, 1)
        self.assertEqual(board["games"][0]["market"]["opening_home_spread"], -1.5)
        self.assertEqual(board["games"][0]["market"]["spread_move"], -1.5)
        self.assertEqual(len(history["games"]["9"]), 2)

    def test_failed_fallback_still_publishes_primary_lines_and_has_a_cooldown(self):
        now = datetime(2026, 12, 8, 1, tzinfo=timezone.utc)
        games = [
            {"game_id": 1, "status": "scheduled", "start_date": "2026-12-08T23:00:00Z"},
            {"game_id": 2, "status": "scheduled", "start_date": "2026-12-08T23:00:00Z"},
        ]
        primary = [{"gameId": 1, "lines": [{"provider": "DraftKings", "spread": -1.5}]}]
        with TemporaryDirectory() as folder:
            board_path = Path(folder) / "board.json"
            history_path = Path(folder) / "history.json"
            board_path.write_text(json.dumps({"games": games}))
            args = ["capture", "--board", str(board_path), "--history", str(history_path)]
            with (
                patch("sys.argv", args),
                patch.dict("os.environ", {"CBBD_API_KEY": "primary", "ODDS_API_KEY": "backup"}),
                patch.object(refresh_cbb_markets, "datetime", wraps=datetime) as clock,
                patch.object(refresh_cbb_markets, "fetch_json", return_value=primary) as cb,
                patch.object(refresh_cbb_markets, "fetch_odds_api", side_effect=URLError("test")) as odds,
            ):
                for elapsed in (0, 15, 120):
                    clock.now.return_value = now + timedelta(minutes=elapsed)
                    refresh_cbb_markets.main()
                self.assertEqual(cb.call_count, 3)
                self.assertEqual(odds.call_count, 2)
            board = json.loads(board_path.read_text())
            history = json.loads(history_path.read_text())
            self.assertEqual(board["games"][0]["market"]["consensus_home_spread"], -1.5)
            self.assertEqual(history["meta"]["odds_api_fallback_attempted_at_utc"], (now + timedelta(hours=2)).isoformat())

    def test_per_game_fallback_source_is_preserved(self):
        now = datetime(2026, 11, 11, 18, tzinfo=timezone.utc)
        board = {"meta": {}, "games": [{
            "game_id": 401911454,
            "status": "scheduled",
            "start_date": "2026-11-12T02:00:00Z",
            "neutral_site": False,
            "away": {"team": "Nevada"},
            "home": {"team": "UC Santa Barbara"},
            "market": None,
        }]}
        lines = [{
            "gameId": 401911454,
            "source": "The Odds API licensed multi-book feed",
            "lines": [{"provider": "DraftKings", "spread": -1.5, "overUnder": 145.5}],
        }]
        board, _history, changed = refresh(board, None, lines, now, {"401911454"})
        self.assertEqual(changed, 1)
        self.assertEqual(board["games"][0]["market"]["source"], "The Odds API licensed multi-book feed")


if __name__ == "__main__":
    unittest.main()
