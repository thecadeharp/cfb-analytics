#!/usr/bin/env python3
import unittest

from scripts.snapshot_projections import availability_hold_notes


class SnapshotAvailabilityHoldTest(unittest.TestCase):
    def setUp(self):
        self.game = {
            "home": {"team": "UCLA"},
            "away": {"team": "Indiana"},
        }
        self.payload = {
            "teams": {
                "UCLA": [{
                    "player": "Ty Dieffenbach",
                    "position": "QB",
                    "status": "Availability unresolved",
                    "verified_at_utc": "2026-11-29T20:45:00Z",
                    "valid_until_utc": "2026-12-06T04:30:00Z",
                    "withhold_public_signal": True,
                }]
            }
        }

    def test_current_verified_hold_suppresses_snapshot(self):
        notes = availability_hold_notes(
            self.game, self.payload, "2026-11-30T02:46:42Z"
        )
        self.assertEqual(1, len(notes))
        self.assertEqual("Ty Dieffenbach", notes[0]["player"])

    def test_expired_hold_does_not_suppress_snapshot(self):
        notes = availability_hold_notes(
            self.game, self.payload, "2026-12-06T05:00:00Z"
        )
        self.assertEqual([], notes)

    def test_future_note_does_not_rewrite_prior_snapshot(self):
        notes = availability_hold_notes(
            self.game, self.payload, "2026-11-29T19:00:00Z"
        )
        self.assertEqual([], notes)


if __name__ == "__main__":
    unittest.main()
