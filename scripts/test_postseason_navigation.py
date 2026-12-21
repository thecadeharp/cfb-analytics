import json
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class PostseasonNavigationTests(unittest.TestCase):
    def test_frontend_uses_named_postseason_periods(self):
        source = (ROOT / "app.js").read_text(encoding="utf-8")
        for label in (
            "CFP First Round",
            "CFP Quarterfinals",
            "CFP Semifinals",
            "CFP National Championship",
            "Bowl Games",
        ):
            self.assertIn(label, source)
        self.assertIn("gameMatchesProjectionPeriod(game, currentWeek)", source)

    def test_postseason_registry_contains_complete_championship_slate(self):
        registry = json.loads(
            (ROOT / "data" / "postseason_game_registry.json").read_text(encoding="utf-8")
        )
        self.assertEqual(registry["meta"]["season"], 2026)
        games = {
            game_id: game for game_id, game in registry["games"].items()
            if game["schedule_phase"] == "conference_championship"
        }
        self.assertEqual(len(games), 10)
        self.assertEqual(
            {game["display_label"] for game in games.values()},
            {
                "ACC Championship",
                "American Championship",
                "Big 12 Championship",
                "Big Ten Championship",
                "Conference USA Championship",
                "MAC Championship",
                "Mountain West Championship",
                "Pac-12 Championship",
                "SEC Championship",
                "Sun Belt Championship",
            },
        )

    def test_all_confirmed_first_round_pairings_are_registered(self):
        registry = json.loads((ROOT / "data" / "postseason_game_registry.json").read_text())
        fixtures = registry["pending_cfp_games"].values()
        self.assertEqual(
            {(g["away_team"], g["home_team"], g["away_seed"], g["home_seed"]) for g in fixtures},
            {("Boise State", "Texas", 12, 5), ("Iowa", "Tennessee", 11, 6),
             ("Texas Tech", "Miami", 10, 7), ("Indiana", "BYU", 9, 8)},
        )
        self.assertEqual(
            {g["home_team"]: (g["start_date"], g["network"]) for g in fixtures},
            {
                "Texas": ("2026-12-19T20:30:00Z", "TNT / truTV / HBO Max"),
                "Tennessee": ("2026-12-19T17:00:00Z", "ABC / ESPN"),
                "Miami": ("2026-12-20T00:30:00Z", "TNT / truTV / HBO Max"),
                "BYU": ("2026-12-19T01:00:00Z", "ESPN"),
            },
        )

    def test_projection_rows_show_specific_championship_name(self):
        source = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn('period === "conference_championship" && game?.display_label', source)
        self.assertIn('class="team-meta postseason-game-label"', source)

    def test_ux_override_supports_named_postseason_periods(self):
        source = (ROOT / "ux-v2.js").read_text(encoding="utf-8")
        self.assertGreaterEqual(
            source.count("gameMatchesProjectionPeriod(game, currentWeek)"),
            2,
        )
        self.assertNotIn("Number(game.week) !== Number(currentWeek)", source)
        self.assertNotIn(
            "currentWeek === null || Number(game.week) === Number(currentWeek)",
            source,
        )
        self.assertIn('class="team-meta postseason-game-label"', source)
        self.assertIn('gameBroadcastText(game) || "TV TBD"', source)
        self.assertIn('gameVenueText(game) || "Venue TBD"', source)
        self.assertNotIn("isPostseasonProjectionPeriod", source)

    def test_postseason_assets_have_matching_cache_version(self):
        source = (ROOT / "index.html").read_text(encoding="utf-8")
        version = "2026-cfp-quarterfinal-v01"
        self.assertIn(f'app.js?v={version}', source)
        self.assertIn(f'ux-v2.js?v={version}', source)
        self.assertIn(f'playoff-projection.js?v={version}', source)
        self.assertIn(f'playoff-projection.css?v={version}', source)

    def test_bowl_availability_ui_is_strictly_phase_gated(self):
        source = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn('game?.schedule_phase !== "bowl"', source)
        self.assertIn('game?.schedule_phase === "bowl"', source)
        self.assertIn("Bowl research only · not tracked", source)
        self.assertIn("Comparison held — roster unstable", source)


if __name__ == "__main__":
    unittest.main()
