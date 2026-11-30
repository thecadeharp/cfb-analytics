"""
CFB ANALYTICS
snapshot_projections.py

Append-only prospective projection + market snapshot ledger.

This script runs AFTER build_projections.py. It reads the current production
projections and writes immutable timestamped snapshots to:

    data/snapshots/projection_market_snapshots.jsonl

Each run creates one snapshot per currently scheduled TRACKING-ELIGIBLE game
that has a market spread. Existing snapshot_ids are never overwritten.

This is the foundation for prospective CLV tracking. A future closing-line
settlement step can compare the market line captured here with a closing line.

IMPORTANT:
- The ledger records what the model/market said AT THAT TIME.
- It does not change projection math.
- It does not use closing lines as predictive features.
- It does not call an API itself.
- Games with tracking_eligible == false are excluded from the official ledger.
- FCS fallback games are explicitly excluded from official Model A tracking.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

try:
    from scripts.segment_tracking import classify_cfb
except ModuleNotFoundError:
    from segment_tracking import classify_cfb


ROOT = Path(__file__).resolve().parents[1]
PROJECTIONS_PATH = ROOT / "data" / "projections.json"
CONDITIONS_PATH = ROOT / "data" / "game_conditions.json"
AVAILABILITY_PATH = ROOT / "data" / "roster_notes.json"
LEDGER_PATH = ROOT / "data" / "snapshots" / "projection_market_snapshots.jsonl"
LATEST_PATH = ROOT / "data" / "snapshots" / "latest_snapshot.json"

MODEL_VERSION = "production-model-a-2026-week1-freeze-v1"
MAX_EXECUTION_QUOTE_AGE_MINUTES = 30.0
MAX_EXECUTION_PRICE = -125


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def load_json(path):
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def number(value):
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def parse_utc(value):
    try:
        parsed = datetime.fromisoformat(str(value or "").replace("Z", "+00:00"))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def fresh_quote(detail, captured_at):
    updated = parse_utc((detail or {}).get("last_update"))
    captured = parse_utc(captured_at)
    if updated is None or captured is None:
        return False
    age_minutes = max(0.0, (captured - updated).total_seconds() / 60.0)
    return age_minutes <= MAX_EXECUTION_QUOTE_AGE_MINUTES


def acceptable_price(value):
    price = number(value)
    return price is not None and abs(price) >= 100 and price >= MAX_EXECUTION_PRICE


def best_execution_spread(market, preferred_side, home_team, captured_at):
    consensus = number(market.get("home_spread"))
    candidates = []
    for row in market.get("book_lines") or []:
        detail = row.get("spread") or {}
        if not fresh_quote(detail, captured_at):
            continue
        home_point = number(detail.get("home_spread"))
        away_point = number(detail.get("away_spread"))
        if home_point is None or away_point is None:
            continue
        if consensus is not None and abs(home_point - consensus) > 3.0:
            continue
        if preferred_side == home_team:
            point, price = home_point, number(detail.get("home_price"))
        else:
            point, price = away_point, number(detail.get("away_price"))
        if not acceptable_price(price):
            continue
        candidates.append((point, price, detail))
    if not candidates:
        return None
    point, price, detail = max(candidates, key=lambda item: (item[0], item[1]))
    return {
        "team": preferred_side,
        "team_spread": point,
        "home_spread": point if preferred_side == home_team else -point,
        "price": int(price),
        "bookmaker": detail.get("bookmaker"),
        "bookmaker_key": detail.get("bookmaker_key"),
        "last_update": detail.get("last_update"),
        "selection_policy": "best_fresh_two_sided_quote",
    }


def best_execution_total(market, direction, captured_at):
    consensus = number(market.get("total"))
    candidates = []
    for row in market.get("book_lines") or []:
        detail = row.get("total") or {}
        if not fresh_quote(detail, captured_at):
            continue
        over_total = number(detail.get("total"))
        under_total = number(detail.get("under_total"))
        if over_total is None or under_total is None:
            continue
        if consensus is not None and abs(over_total - consensus) > 4.0:
            continue
        if direction == "OVER":
            point, price = over_total, number(detail.get("over_price"))
            score = (-point, price)
        elif direction == "UNDER":
            point, price = under_total, number(detail.get("under_price"))
            score = (point, price)
        else:
            continue
        if not acceptable_price(price):
            continue
        candidates.append((score, point, price, detail))
    if not candidates:
        return None
    _, point, price, detail = max(candidates, key=lambda item: item[0])
    return {
        "direction": direction,
        "total": point,
        "price": int(price),
        "bookmaker": detail.get("bookmaker"),
        "bookmaker_key": detail.get("bookmaker_key"),
        "last_update": detail.get("last_update"),
        "selection_policy": "best_fresh_two_sided_quote",
    }


def tracking_eligible(game):
    """
    Official prospective Model A tracking gate.

    New cross-division/FCS fallback rows are intentionally public for research,
    but they must never enter ATS, CLV, beat-close or Signal Confidence records.
    """
    if game.get("tracking_eligible") is False:
        return False
    if str(game.get("model_type") or "").strip().lower() == "fcs_fallback":
        return False
    return True


def availability_hold_notes(game, availability_payload, captured_at):
    """Return still-current notes that explicitly withhold this matchup.

    Availability is a publication/tracking gate only. It never changes the
    frozen Model A projection. A note must be verified no later than capture
    time and remain valid at capture time so stale or future notes cannot
    suppress a prospective record.
    """
    captured = parse_utc(captured_at)
    if captured is None:
        return []

    teams = (availability_payload or {}).get("teams") or {}
    held = []
    for side in ("home", "away"):
        team = str(((game.get(side) or {}).get("team") or "")).strip()
        for note in teams.get(team) or []:
            if note.get("withhold_public_signal") is not True:
                continue
            verified = parse_utc(note.get("verified_at_utc"))
            valid_until = parse_utc(note.get("valid_until_utc"))
            if verified is not None and verified > captured:
                continue
            if valid_until is not None and valid_until < captured:
                continue
            held.append({
                "team": team,
                "player": note.get("player"),
                "position": note.get("position"),
                "status": note.get("status"),
                "source_type": note.get("source_type"),
            })
    return held


def kickoff_has_passed(game, captured_at):
    raw = game.get("start_date")
    if not raw:
        return False
    try:
        kickoff = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        if kickoff.tzinfo is None:
            kickoff = kickoff.replace(tzinfo=timezone.utc)
        captured = datetime.fromisoformat(captured_at)
        return kickoff <= captured
    except ValueError:
        return False


def load_existing_ids():
    if not LEDGER_PATH.exists():
        return set()

    ids = set()
    with LEDGER_PATH.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                raise RuntimeError(
                    f"Invalid JSONL row in {LEDGER_PATH.relative_to(ROOT)}"
                )
            sid = row.get("snapshot_id")
            if sid:
                ids.add(str(sid))
    return ids


def game_key(game):
    gid = game.get("game_id")
    if gid is not None:
        return str(gid)

    away = ((game.get("away") or {}).get("team") or "").strip()
    home = ((game.get("home") or {}).get("team") or "").strip()
    start = str(game.get("start_date") or "")
    return f"{away}@{home}|{start}"


def snapshot_id(game, captured_at):
    raw = "|".join([
        MODEL_VERSION,
        game_key(game),
        captured_at,
    ])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def main():
    if not PROJECTIONS_PATH.exists():
        raise SystemExit("data/projections.json does not exist.")

    payload = load_json(PROJECTIONS_PATH)

    if isinstance(payload, list):
        games = payload
        projections_meta = {}
    elif isinstance(payload, dict):
        games = payload.get("projections") or payload.get("games") or []
        projections_meta = payload.get("meta") or {}
    else:
        raise SystemExit("Unsupported projections.json structure.")

    if not games:
        raise SystemExit("No projections found in data/projections.json.")

    captured_at = utc_now()
    existing_ids = load_existing_ids()
    conditions_payload = load_json(CONDITIONS_PATH) if CONDITIONS_PATH.exists() else {}
    conditions_by_game = conditions_payload.get("games") or {}
    availability_payload = load_json(AVAILABILITY_PATH) if AVAILABILITY_PATH.exists() else {}

    rows = []
    excluded_untracked = 0
    excluded_availability_hold = 0

    for game in games:
        if not tracking_eligible(game):
            excluded_untracked += 1
            continue

        if availability_hold_notes(game, availability_payload, captured_at):
            excluded_availability_hold += 1
            continue

        if game.get("status") == "completed":
            continue
        if kickoff_has_passed(game, captured_at):
            continue

        projection = game.get("projection") or {}
        market = game.get("market") or {}
        comparison = game.get("comparison") or {}
        conditions = conditions_by_game.get(str(game.get("game_id"))) or {}
        adjusted = conditions.get("adjusted") or {}
        adjustments = conditions.get("adjustments") or {}
        spread_logic = conditions.get("spread_logic") or {}

        model_spread = projection.get("home_spread")
        market_spread = market.get("home_spread")
        public_spread = number(adjusted.get("home_spread"))
        if public_spread is None:
            public_spread = number(model_spread)
        public_total = number(adjusted.get("total"))
        if public_total is None:
            public_total = number(projection.get("total"))

        # CLV requires a real market reference at prediction time.
        if model_spread is None or market_spread is None:
            continue

        home = (game.get("home") or {}).get("team")
        away = (game.get("away") or {}).get("team")
        home_conference = (game.get("home") or {}).get("conference")
        away_conference = (game.get("away") or {}).get("conference")
        preferred = comparison.get("preferred_side")
        market_total = number(market.get("total"))
        total_direction = None
        if public_total is not None and market_total is not None:
            total_direction = "OVER" if public_total > market_total else "UNDER" if public_total < market_total else None
        execution_spread = (
            best_execution_spread(market, preferred, home, captured_at)
            if preferred in {home, away}
            else None
        )
        execution_total = best_execution_total(market, total_direction, captured_at)

        sid = snapshot_id(game, captured_at)
        if sid in existing_ids:
            continue

        row = {
            "snapshot_id": sid,
            "captured_at_utc": captured_at,
            "model_version": MODEL_VERSION,
            "projection_source_generated": projections_meta.get("generated"),
            "model_type": game.get("model_type") or "fbs_full_model",
            "tracking_eligible": True,
            "game_id": game.get("game_id"),
            "week": game.get("week"),
            "start_date": game.get("start_date"),
            "season_type": game.get("season_type", "regular"),
            "schedule_phase": game.get("schedule_phase", "regular_season"),
            "postseason_round": game.get("postseason_round"),
            "bowl_name": game.get("bowl_name"),
            "display_label": game.get("display_label"),
            "home_team": home,
            "away_team": away,
            "home_conference": home_conference,
            "away_conference": away_conference,
            "matchup_segment": classify_cfb(home_conference, away_conference),
            "matchup_segment_version": "thi-matchup-segments-v1-2026-11-25",
            "neutral_site": bool(game.get("neutral_site", False)),
            "model": {
                "home_spread": model_spread,
                "total": projection.get("total"),
                "home_win_probability": (
                    (projection.get("win_probability") or {}).get("home")
                ),
            },
            "public_projection": {
                "home_spread": public_spread,
                "total": public_total,
                "weather_applied": bool(conditions),
            },
            "weather_at_snapshot": {
                "conditions_line": conditions.get("conditions_line"),
                "impact": conditions.get("impact"),
                "total_adjustment": adjustments.get("total_points"),
                "spread_adjustment": adjustments.get("home_spread_points"),
                "spread_status": spread_logic.get("status"),
            } if conditions else None,
            "market_at_snapshot": {
                "home_spread": market_spread,
                "total": market.get("total"),
                "bookmaker": market.get("bookmaker"),
                "reference_spread": market.get("reference_spread"),
                "reference_total": market.get("reference_total"),
                "reference_moneyline": market.get("reference_moneyline"),
                "moneyline_book_count": sum(
                    1 for row in market.get("book_lines") or []
                    if (row.get("moneyline") or {}).get("home_price") is not None
                    and (row.get("moneyline") or {}).get("away_price") is not None
                ),
                "moneyline_policy_version": "relative-market-fit-v1-2026-11-25",
                "execution_spread": execution_spread,
                "execution_total": execution_total,
                "price_policy": "single_book_two_sided_quote_only",
                "execution_policy": (
                    "Best fresh two-sided quote for the THI side/direction, "
                    "maximum -125 price, with consensus retained as benchmark."
                ),
            },
            "comparison_at_snapshot": {
                "disagreement": comparison.get("disagreement"),
                "preferred_side": comparison.get("preferred_side"),
                # Preserve the historical UI label, but explicitly identify it
                # as disagreement status rather than validated betting advice.
                "market_disagreement_status": comparison.get("status"),
                "status_system": comparison.get("status_system"),
            },
            "clv": {
                "closing_home_spread": None,
                "clv_points_preferred_side": None,
                "beat_close": None,
                "settled": False,
            },
            "result": {
                "home_points": None,
                "away_points": None,
                "actual_home_margin": None,
                "ats_result_at_snapshot": None,
                "settled": False,
            },
        }

        rows.append(row)
        existing_ids.add(sid)

    LEDGER_PATH.parent.mkdir(parents=True, exist_ok=True)

    if rows:
        with LEDGER_PATH.open("a", encoding="utf-8") as f:
            for row in rows:
                f.write(json.dumps(row, separators=(",", ":")) + "\n")

    latest = {
        "captured_at_utc": captured_at,
        "model_version": MODEL_VERSION,
        "snapshots_added": len(rows),
        "excluded_untracked_games": excluded_untracked,
        "excluded_availability_hold_games": excluded_availability_hold,
        "ledger_path": str(LEDGER_PATH.relative_to(ROOT)),
        "note": (
            "Prospective timestamped Model A model/market snapshot. "
            "Closing lines are evaluation targets only. "
            "tracking_eligible=false, FCS fallback games and active "
            "availability holds are excluded."
        ),
        "snapshots": rows,
    }

    LATEST_PATH.write_text(
        json.dumps(latest, indent=2),
        encoding="utf-8",
    )

    print("=" * 72)
    print("PROJECTION / MARKET SNAPSHOT COMPLETE")
    print("=" * 72)
    print("Model version:", MODEL_VERSION)
    print("Captured:", captured_at)
    print("Snapshots added:", len(rows))
    print("Untracked/FCS games excluded:", excluded_untracked)
    print("Availability-held games excluded:", excluded_availability_hold)
    print("Ledger:", LEDGER_PATH.relative_to(ROOT))
    print("Latest:", LATEST_PATH.relative_to(ROOT))


if __name__ == "__main__":
    main()
