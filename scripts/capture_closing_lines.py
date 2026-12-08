"""
CFB ANALYTICS
capture_closing_lines.py

Near-kickoff market capture for prospective CLV evaluation.

Runs after build_projections.py refreshes the current market using cached
schedule mode. This script does not call CFBD or any API itself.

It captures one price-complete near-kickoff market line per TRACKING-ELIGIBLE game:
- up to 90 minutes before scheduled kickoff
- up to 10 minutes after scheduled kickoff

Output:
    data/snapshots/closing_lines.jsonl
    data/snapshots/latest_closing_capture.json

Legacy line-only rows remain immutable. If a game has an old row without paired
prices and is still inside the capture window, one labeled price-upgrade row is
appended. FCS fallback and any tracking_eligible == false games are excluded from the
official closing-line ledger so they cannot enter CLV / Signal Confidence data.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROJECTIONS_PATH = ROOT / "data" / "projections.json"
CLOSING_LEDGER_PATH = ROOT / "data" / "snapshots" / "closing_lines.jsonl"
LATEST_CLOSING_PATH = ROOT / "data" / "snapshots" / "latest_closing_capture.json"

PRE_KICKOFF_WINDOW_MINUTES = 90
POST_KICKOFF_GRACE_MINUTES = 10
RESERVE_PRE_KICKOFF_MINUTES = 30
MODEL_VERSION = "production-model-a-2026-week1-freeze-v1"


def utc_now():
    return datetime.now(timezone.utc)


def parse_datetime(value):
    if not value:
        return None
    text = str(value).strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def load_json(path):
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def tracking_eligible(game):
    if game.get("tracking_eligible") is False:
        return False
    if str(game.get("model_type") or "").strip().lower() == "fcs_fallback":
        return False
    return True


def game_key(game):
    gid = game.get("game_id")
    if gid is not None:
        return str(gid)
    away = ((game.get("away") or {}).get("team") or "").strip()
    home = ((game.get("home") or {}).get("team") or "").strip()
    start = str(game.get("start_date") or "")
    return f"{away}@{home}|{start}"


def closing_id(game, price_contract=False):
    version = "closing-line-priced-v1" if price_contract else "closing-line"
    raw = "|".join([MODEL_VERSION, game_key(game), version])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def load_existing_game_keys(path=CLOSING_LEDGER_PATH):
    if not path.exists():
        return set(), set()
    keys = set()
    price_complete_keys = set()
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            key = row.get("game_key")
            if key:
                keys.add(str(key))
                reference = (row.get("closing_market") or {}).get("reference_spread") or {}
                if reference.get("home_price") is not None and reference.get("away_price") is not None:
                    price_complete_keys.add(str(key))
    return keys, price_complete_keys


def eligible_in_window(game, now, pregame_only=False):
    if not tracking_eligible(game) or str(game.get("status") or "").lower() == "completed":
        return False
    kickoff = parse_datetime(game.get("start_date"))
    if kickoff is None:
        return False
    minutes = (kickoff - now).total_seconds() / 60
    if pregame_only:
        return 0 < minutes <= RESERVE_PRE_KICKOFF_MINUTES
    return -POST_KICKOFF_GRACE_MINUTES <= minutes <= PRE_KICKOFF_WINDOW_MINUTES


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reserve-pregame", action="store_true")
    args = parser.parse_args()
    if not PROJECTIONS_PATH.exists():
        raise SystemExit("data/projections.json does not exist.")

    payload = load_json(PROJECTIONS_PATH)
    if isinstance(payload, list):
        games = payload
        meta = {}
    elif isinstance(payload, dict):
        games = payload.get("projections") or payload.get("games") or []
        meta = payload.get("meta") or {}
    else:
        raise SystemExit("Unsupported projections.json structure.")

    if not games:
        raise SystemExit("No projections found.")

    now = utc_now()
    existing_keys, price_complete_keys = load_existing_game_keys()
    rows = []
    excluded_untracked = 0

    for game in games:
        if not tracking_eligible(game):
            excluded_untracked += 1
            continue

        if not eligible_in_window(game, now, args.reserve_pregame):
            continue
        kickoff = parse_datetime(game.get("start_date"))

        key = game_key(game)
        if key in price_complete_keys:
            continue

        market = game.get("market") or {}
        projection = game.get("projection") or {}
        comparison = game.get("comparison") or {}

        market_home_spread = market.get("home_spread")
        if market_home_spread is None:
            continue

        reference_spread = market.get("reference_spread") or {}
        price_contract = (
            reference_spread.get("home_price") is not None
            and reference_spread.get("away_price") is not None
        )
        if key in existing_keys and not price_contract:
            continue

        minutes_to_kick = round((kickoff - now).total_seconds() / 60.0, 1)

        row = {
            "closing_id": closing_id(game, price_contract=price_contract),
            "game_key": key,
            "captured_at_utc": now.isoformat(),
            "scheduled_kickoff_utc": kickoff.isoformat(),
            "minutes_to_kickoff": minutes_to_kick,
            "capture_type": (
                "near_kickoff_closing_proxy_price_upgrade"
                if key in existing_keys
                else "near_kickoff_closing_proxy"
            ),
            "model_version": MODEL_VERSION,
            "projection_source_generated": meta.get("generated"),
            "model_type": game.get("model_type") or "fbs_full_model",
            "tracking_eligible": True,
            "game_id": game.get("game_id"),
            "week": game.get("week"),
            "home_team": (game.get("home") or {}).get("team"),
            "away_team": (game.get("away") or {}).get("team"),
            "neutral_site": bool(game.get("neutral_site", False)),
            "model_reference": {
                "home_spread": projection.get("home_spread"),
                "total": projection.get("total"),
            },
            "closing_market": {
                "home_spread": market_home_spread,
                "total": market.get("total"),
                "bookmaker": market.get("bookmaker"),
                "reference_spread": market.get("reference_spread"),
                "reference_total": market.get("reference_total"),
                "reference_moneyline": market.get("reference_moneyline"),
                "price_policy": "single_book_two_sided_quote_only",
            },
            "signal_at_close": {
                "disagreement": comparison.get("disagreement"),
                "preferred_side": comparison.get("preferred_side"),
                "signal": comparison.get("signal") or comparison.get("status"),
                "bet_status": comparison.get("bet_status"),
                "status_system": comparison.get("status_system"),
            },
        }

        rows.append(row)
        existing_keys.add(key)
        if price_contract:
            price_complete_keys.add(key)

    CLOSING_LEDGER_PATH.parent.mkdir(parents=True, exist_ok=True)

    if rows:
        with CLOSING_LEDGER_PATH.open("a", encoding="utf-8") as f:
            for row in rows:
                f.write(json.dumps(row, separators=(",", ":")) + "\n")

    latest_payload = {
        "captured_at_utc": now.isoformat(),
        "window": {
            "pre_kickoff_minutes": RESERVE_PRE_KICKOFF_MINUTES if args.reserve_pregame else PRE_KICKOFF_WINDOW_MINUTES,
            "post_kickoff_grace_minutes": 0 if args.reserve_pregame else POST_KICKOFF_GRACE_MINUTES,
        },
        "closing_lines_added": len(rows),
        "excluded_untracked_games": excluded_untracked,
        "ledger_path": str(CLOSING_LEDGER_PATH.relative_to(ROOT)),
        "note": (
            "Official Model A closing-line capture. "
            "tracking_eligible=false and FCS fallback games are excluded."
        ),
        "captures": rows,
    }

    LATEST_CLOSING_PATH.write_text(
        json.dumps(latest_payload, indent=2),
        encoding="utf-8",
    )

    print("=" * 72)
    print("NEAR-KICKOFF CLOSING LINE CAPTURE COMPLETE")
    print("=" * 72)
    print("Captured:", now.isoformat())
    print("Closing lines added:", len(rows))
    print("Untracked/FCS games excluded:", excluded_untracked)
    print("Ledger:", CLOSING_LEDGER_PATH.relative_to(ROOT))
    print("Latest:", LATEST_CLOSING_PATH.relative_to(ROOT))


if __name__ == "__main__":
    main()
