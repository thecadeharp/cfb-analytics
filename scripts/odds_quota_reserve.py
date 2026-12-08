"""Protect the shared Odds API balance through December 19, 2026 ET."""

import argparse
from datetime import datetime, timezone

try:
    from scripts.capture_closing_lines import (
        PROJECTIONS_PATH,
        eligible_in_window,
        game_key,
        load_existing_game_keys,
        load_json,
    )
except ModuleNotFoundError:
    from capture_closing_lines import (
        PROJECTIONS_PATH,
        eligible_in_window,
        game_key,
        load_existing_game_keys,
        load_json,
    )

RESERVE_END = datetime(2026, 12, 20, 5, tzinfo=timezone.utc)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("check", choices=("active", "closing-due"))
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    reserve_active = now < RESERVE_END
    if args.check == "active":
        return 0 if reserve_active else 1

    payload = load_json(PROJECTIONS_PATH)
    games = payload if isinstance(payload, list) else payload.get("projections") or payload.get("games")
    if not games:
        raise ValueError("No projections available for the closing quote check")
    _, covered_games = load_existing_game_keys()
    return 0 if any(
        game_key(game) not in covered_games and eligible_in_window(game, now, reserve_active)
        for game in games
    ) else 3


if __name__ == "__main__":
    raise SystemExit(main())
