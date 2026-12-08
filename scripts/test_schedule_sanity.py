import unittest
from unittest.mock import MagicMock, patch

with patch.dict("sys.modules", {"requests": MagicMock()}):
    from scripts.build_projections import (
        apply_postseason_registry,
        classify_schedule_phase,
        is_official_tracking_game,
        kickoff_local_date,
        load_postseason_registry,
    )


class ScheduleSanityTests(unittest.TestCase):
    def test_midnight_utc_kickoff_keeps_prior_eastern_calendar_date(self):
        self.assertEqual(
            kickoff_local_date("2026-11-29T00:00:00.000Z"),
            "2026-11-28",
        )

    def test_daytime_utc_kickoff_keeps_eastern_calendar_date(self):
        self.assertEqual(
            kickoff_local_date("2026-10-10T19:30:00.000Z"),
            "2026-10-10",
        )

    def test_invalid_timestamp_does_not_pass_sanity_contract(self):
        self.assertEqual(kickoff_local_date("not-a-timestamp"), "")

    def test_postseason_defaults_to_bowl_without_overloading_week(self):
        result = classify_schedule_phase(
            {"week": 1, "notes": "Citrus Bowl"},
            "postseason",
        )
        self.assertEqual(result["schedule_phase"], "bowl")
        self.assertEqual(result["bowl_name"], "Citrus Bowl")
        self.assertIsNone(result["postseason_round"])

    def test_cfp_round_is_classified_from_provider_notes(self):
        result = classify_schedule_phase(
            {"week": 1, "notes": "College Football Playoff Quarterfinal"},
            "postseason",
        )
        self.assertEqual(result["schedule_phase"], "cfp")
        self.assertEqual(result["postseason_round"], "quarterfinal")
        self.assertEqual(result["display_label"], "CFP Quarterfinals")

    def test_verified_registry_overrides_provider_label(self):
        result = classify_schedule_phase(
            {"notes": "Bowl Game"},
            "postseason",
            {
                "schedule_phase": "cfp",
                "postseason_round": "semifinal",
                "bowl_name": "Peach Bowl",
            },
        )
        self.assertEqual(result["postseason_round"], "semifinal")
        self.assertEqual(result["bowl_name"], "Peach Bowl")
        self.assertEqual(result["display_label"], "CFP Semifinals")

    def test_cached_schedule_receives_new_championship_assignments(self):
        schedule = {
            "meta": {},
            "games": [
                {
                    "id": 401869542,
                    "season_type": "regular",
                    "schedule_phase": "regular_season",
                }
            ],
            "team_schedules": {
                "Boise State": [
                    {
                        "id": 401869542,
                        "season_type": "regular",
                        "schedule_phase": "regular_season",
                    }
                ]
            },
        }
        updated = apply_postseason_registry(
            schedule,
            {
                "401869542": {
                    "schedule_phase": "conference_championship",
                    "display_label": "Pac-12 Championship",
                }
            },
        )
        self.assertEqual(
            updated["games"][0]["schedule_phase"],
            "conference_championship",
        )
        self.assertEqual(
            updated["team_schedules"]["Boise State"][0]["display_label"],
            "Pac-12 Championship",
        )
        self.assertEqual(updated["meta"]["postseason_registry_matches"], 1)
        self.assertEqual(updated["meta"]["postseason_games"], 1)

    def test_confirmed_bowl_enters_projection_schedule_once(self):
        team_schedules = {"Fresno State": [], "South Alabama": []}
        schedule = {"games": [], "team_schedules": team_schedules}
        registry = {
            "401932016": {
                "schedule_phase": "bowl",
                "bowl_name": "TransPerfect San Juan Bowl",
                "scoreboard_only": {
                    "home_team": "Fresno State",
                    "away_team": "South Alabama",
                    "start_date": "2026-12-17T00:30:00.000Z",
                    "network": "CBS Sports Network",
                },
            }
        }
        for _ in range(2):
            apply_postseason_registry(schedule, registry)
        self.assertEqual(len(schedule["games"]), 1)
        game = schedule["games"][0]
        self.assertEqual(game["id"], 401932016)
        self.assertEqual(game["season_type"], "postseason")
        self.assertTrue(game["neutral_site"])
        self.assertFalse(is_official_tracking_game(game))
        self.assertEqual(schedule["team_schedules"], {"Fresno State": [], "South Alabama": []})

    def test_traditional_bowls_are_research_only(self):
        self.assertFalse(is_official_tracking_game({"schedule_phase": "bowl"}))

    def test_cfp_and_conference_titles_remain_in_official_record(self):
        self.assertTrue(is_official_tracking_game({"schedule_phase": "cfp"}))
        self.assertTrue(
            is_official_tracking_game({"schedule_phase": "conference_championship"})
        )

    def test_confirmed_first_round_uses_production_game_ids_without_duplicates(self):
        registry = load_postseason_registry()
        fixtures = {game_id: row["confirmed_fixture"] for game_id, row in registry.items()
                    if row.get("postseason_round") == "first_round"}
        self.assertEqual(set(fixtures), {"401874295", "401874296", "401874297", "401874298"})
        teams = {fixture[side]: [] for fixture in fixtures.values()
                 for side in ("home_team", "away_team")}
        schedule = {"games": [], "team_schedules": teams}
        for _ in range(2):
            apply_postseason_registry(schedule, registry)
        self.assertEqual(len(schedule["games"]), 4)
        for game in schedule["games"]:
            self.assertEqual(game["postseason_round"], "first_round")
            self.assertEqual(game["season_type"], "postseason")
            self.assertFalse(game["neutral_site"])
            self.assertTrue(is_official_tracking_game(game))


if __name__ == "__main__":
    unittest.main()
