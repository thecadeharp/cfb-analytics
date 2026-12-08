"""
CFB ANALYTICS
build_projections.py

Production projection engine.

Builds:
    data/schedule.json
    data/odds.json
    data/projections.json

Production rules:
- Strict FBS school matching for CFBD schedules
- Team-specific 2026 HFA; neutral-site HFA = 0.0
- Historical leakage-safe rating-to-points production scale
- Current SP+ regression retained as diagnostic only
- Live matchup adjustments require comparable samples on both FBS teams
- Multi-book median market consensus with outlier rejection
- Odds participants are resolved against the actual FBS + scheduled FCS universe
- FBS-v-FCS games receive a transparent generic FCS fallback spread/win probability
- FCS fallback does not invent an opponent-specific model total
- Full schedules include FCS opponents for season-win distributions
"""

import copy
import json
import math
import os
import statistics
import sys
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import requests


# =============================================================================
# CONFIG
# =============================================================================

YEAR = 2026

CFBD_BASE = "https://api.collegefootballdata.com"
ODDS_BASE = "https://api.the-odds-api.com/v4"

METRICS_PATH = "data/cfb_metrics.json"
HFA_PATH = "data/hfa_2026.json"
SCHEDULE_PATH = "data/schedule.json"
POSTSEASON_REGISTRY_PATH = "data/postseason_game_registry.json"
ODDS_PATH = "data/odds.json"
ODDS_SCREEN_BOOKMAKERS = (
    "betonlineag,draftkings,fanduel,fanatics,betmgm,betrivers,"
    "williamhill_us,espnbet,novig,prophetx"
)
PROJECTIONS_PATH = "data/projections.json"
PROJECTION_SNAPSHOT_LEDGER_PATH = "data/snapshots/projection_market_snapshots.jsonl"

MAX_MATCHUP_ADJUSTMENT = 3.0
BASE_TOTAL = 52.5

MIN_LIVE_PLAYS = 35
MIN_LIVE_PASS_PLAYS = 15
MIN_LIVE_RUSH_PLAYS = 15

WIN_PROB_STD_DEV = 16.0

MARKET_SPREAD_OUTLIER_DISTANCE = 3.0
MARKET_TOTAL_OUTLIER_DISTANCE = 4.0
MARKET_MIN_BOOKS_FOR_FILTERING = 3

HISTORICAL_SCALE_BY_YEAR = {
    "2022": 11.194,
    "2023": 10.392,
    "2024": 10.162,
    "2025": 9.950,
}
HISTORICAL_RATING_SCALE = (
    sum(HISTORICAL_SCALE_BY_YEAR.values())
    / len(HISTORICAL_SCALE_BY_YEAR)
)

# Generic FCS fallback.
# This is NOT an opponent-specific FCS rating.
FCS_BASE_MARGIN = 24.0
FCS_POWER_MULTIPLIER = 0.60
FCS_MIN_WIN_PROB = 0.65
FCS_MAX_WIN_PROB = 0.995


# =============================================================================
# KEYS + GENERAL HELPERS
# =============================================================================

def clean_api_key(raw):
    if raw is None:
        return ""

    key = str(raw).strip()

    if len(key) >= 2 and key[0] == key[-1] and key[0] in ("'", '"'):
        key = key[1:-1].strip()

    if key.lower().startswith("bearer "):
        key = key[7:].strip()

    return (
        key.replace("\r", "")
        .replace("\n", "")
        .replace("\t", "")
        .strip()
    )


CFBD_API_KEY = clean_api_key(os.environ.get("CFBD_API_KEY", ""))
ODDS_API_KEY = clean_api_key(os.environ.get("ODDS_API_KEY", ""))


def safe_number(value, default=0.0):
    try:
        if value is None:
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def optional_number(value):
    try:
        if value is None:
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


def round_half(value):
    return round(value * 2) / 2


def parse_utc(value):
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def consensus_book_count(label):
    text = str(label or "")
    marker = "Consensus ("
    if marker not in text:
        return 1 if text else 0
    try:
        return int(text.split(marker, 1)[1].split(" ", 1)[0])
    except (ValueError, IndexError):
        return 0


def market_event_key(home, away, start_date):
    kickoff = parse_utc(start_date)
    return (
        home,
        away,
        kickoff.date().isoformat() if kickoff else "",
    )


def load_frozen_pregame_markets(path=PROJECTION_SNAPSHOT_LEDGER_PATH):
    """Return the latest immutable pre-kick market snapshot for each event."""
    ledger = Path(path)
    if not ledger.exists():
        return {}

    latest = {}
    with ledger.open("r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            home = row.get("home_team")
            away = row.get("away_team")
            captured = parse_utc(row.get("captured_at_utc"))
            kickoff = parse_utc(row.get("start_date"))
            market = row.get("market_at_snapshot") or {}
            if not home or not away or captured is None or kickoff is None:
                continue
            if captured >= kickoff or market.get("home_spread") is None:
                continue
            reference_times = [
                parse_utc((market.get(key) or {}).get("last_update"))
                for key in ("reference_spread", "reference_total", "reference_moneyline")
            ]
            reference_times = [value for value in reference_times if value is not None]
            # A rematch collision can copy an earlier meeting's quote into a
            # later event. Frozen observations must reflect a market that was
            # actually current when the snapshot was captured.
            if reference_times and max(reference_times) < captured - timedelta(hours=6):
                continue
            game_id = str(row.get("game_id") or "").strip()
            keys = [("event", *market_event_key(home, away, row.get("start_date")))]
            if game_id:
                keys.append(("id", game_id))
            books = consensus_book_count(market.get("bookmaker"))
            frozen_value = {
                "id": f"frozen:{row.get('game_id')}",
                "commence_time": row.get("start_date"),
                "home_team": home,
                "away_team": away,
                "home_level": "FBS",
                "away_level": "FBS",
                "spread_home": optional_number(market.get("home_spread")),
                "total": optional_number(market.get("total")),
                "bookmaker": market.get("bookmaker") or "Frozen pregame market",
                "spread_books": books,
                "total_books": books if market.get("total") is not None else 0,
                "spread_raw_books": books,
                "total_raw_books": books if market.get("total") is not None else 0,
                "spread_outliers_removed": [],
                "total_outliers_removed": [],
                "reference_spread": market.get("reference_spread"),
                "reference_total": market.get("reference_total"),
                "reference_moneyline": market.get("reference_moneyline"),
                "book_lines": [],
                "market_state": "frozen_pregame",
                "frozen_at": row.get("captured_at_utc"),
            }
            for key in keys:
                previous = latest.get(key)
                if previous is None or captured > previous[0]:
                    latest[key] = (captured, frozen_value)
    return {key: value for key, (_, value) in latest.items()}


def frozen_market_for_game(frozen_markets, game):
    game_id = str(game.get("game_id") or "").strip()
    if game_id:
        frozen = frozen_markets.get(("id", game_id))
        if frozen:
            return frozen
    return frozen_markets.get((
        "event",
        *market_event_key(
            game.get("home_team"),
            game.get("away_team"),
            game.get("start_date"),
        ),
    ))


def same_market_event(market, scheduled, max_hours=36):
    if (
        market.get("home_team") != scheduled.get("home_team")
        or market.get("away_team") != scheduled.get("away_team")
    ):
        return False
    market_time = parse_utc(market.get("commence_time"))
    scheduled_time = parse_utc(scheduled.get("start_date"))
    if market_time is None or scheduled_time is None:
        return False
    return abs((market_time - scheduled_time).total_seconds()) <= max_hours * 3600


def freeze_started_markets(odds, schedule, frozen_markets, now=None):
    """Replace post-kick provider quotes with the last verified pregame snapshot."""
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    current = current.astimezone(timezone.utc)

    games = list(odds.get("games", []))
    scheduled = list(schedule.get("games", [])) + collect_fcs_games(schedule)
    pair_counts = {}
    for game in scheduled:
        pair = (game.get("home_team"), game.get("away_team"))
        pair_counts[pair] = pair_counts.get(pair, 0) + 1
    frozen_count = 0
    withheld_count = 0
    for game in scheduled:
        kickoff = parse_utc(game.get("start_date"))
        if kickoff is None or kickoff > current:
            continue
        if not game.get("home_team") or not game.get("away_team"):
            continue
        matching_indexes = [
            index
            for index, market in enumerate(games)
            if same_market_event(market, game)
        ]
        if not matching_indexes and pair_counts.get(
            (game.get("home_team"), game.get("away_team"))
        ) == 1:
            matching_indexes = [
                index
                for index, market in enumerate(games)
                if market.get("home_team") == game.get("home_team")
                and market.get("away_team") == game.get("away_team")
            ]
        frozen = frozen_market_for_game(frozen_markets, game)
        if frozen:
            if matching_indexes:
                games[matching_indexes[0]] = frozen
                for index in reversed(matching_indexes[1:]):
                    games.pop(index)
            else:
                games.append(frozen)
            frozen_count += 1
        elif matching_indexes:
            for index in reversed(matching_indexes):
                games.pop(index)
            withheld_count += 1

    result = dict(odds)
    result["games"] = games
    result.setdefault("meta", {})["games"] = len(result["games"])
    result["meta"]["frozen_pregame_markets"] = frozen_count
    result["meta"]["post_kick_markets_withheld"] = withheld_count
    return result


def first_value(data, *keys, default=None):
    for key in keys:
        if key in data and data.get(key) is not None:
            return data.get(key)
    return default


def canonical_name(value):
    if not value:
        return ""

    text = unicodedata.normalize("NFKD", str(value))
    text = "".join(
        character
        for character in text
        if not unicodedata.combining(character)
    )
    text = text.lower().strip()

    replacements = {
        "&": "and",
        "'": "",
        "’": "",
        ".": "",
        ",": "",
        "-": " ",
        "_": " ",
        "(": " ",
        ")": " ",
    }

    for old, new in replacements.items():
        text = text.replace(old, new)

    return " ".join(text.split())


# =============================================================================
# TEAM ALIASES + MATCHING
# =============================================================================

ALIASES = {
    "miami fl": "Miami",
    "miami florida": "Miami",
    "uconn": "UConn",
    "connecticut": "UConn",
    "umass": "Massachusetts",
    "southern miss": "Southern Miss",
    "southern mississippi": "Southern Miss",
    "utsa": "UTSA",
    "ut san antonio": "UTSA",
    "texas san antonio": "UTSA",
    "fiu": "Florida International",
    "fau": "Florida Atlantic",
    "app state": "App State",
    "appalachian state": "App State",
    "nc state": "NC State",
    "n c state": "NC State",
    "north carolina state": "NC State",
    "hawaii": "Hawai'i",
    "mississippi": "Ole Miss",
    "ul lafayette": "Louisiana",
    "louisiana lafayette": "Louisiana",
    "ulm": "UL Monroe",
    "ul monroe": "UL Monroe",
    "louisiana monroe": "UL Monroe",
    "middle tennessee state": "Middle Tennessee",
    "sam houston state": "Sam Houston",
    "miami ohio": "Miami (OH)",
    "miami oh": "Miami (OH)",
    "san jose state": "San Jose State",
    "san josé state": "San Jose State",
    "sam jose state": "San Jose State",
    "sam josé state": "San Jose State",
}


def build_team_lookup(teams):
    return {canonical_name(team): team for team in teams}


def resolve_cfbd_team(provider_name, valid_teams, lookup):
    """Strict FBS school matching for CFBD. No prefix matching."""
    if not provider_name:
        return None

    canon = canonical_name(provider_name)

    if canon in lookup:
        return lookup[canon]

    alias = ALIASES.get(canon)
    if alias in valid_teams:
        return alias

    return None


def collect_fcs_games(schedule):
    """
    FBS-v-FCS games live only in the FBS team_schedules branch.
    Return one unique game per schedule id/matchup.
    """
    output = []
    seen = set()

    for games in (schedule.get("team_schedules", {}) or {}).values():
        for game in games:
            if game.get("opponent_type") != "FCS":
                continue

            game_id = game.get("id")
            key = (
                str(game_id)
                if game_id is not None
                else (
                    canonical_name(game.get("away_team")),
                    canonical_name(game.get("home_team")),
                    str(game.get("start_date") or ""),
                )
            )

            if key in seen:
                continue

            seen.add(key)
            output.append(dict(game))

    output.sort(
        key=lambda game: (
            game.get("week") if game.get("week") is not None else 99,
            game.get("start_date") or "",
        )
    )
    return output


def build_fcs_lookup(schedule):
    """
    Build a lookup from the actual FCS opponents on the FBS schedule.

    This is what prevents sportsbook labels such as:
      Arkansas Pine Bluff Golden Lions
    from being incorrectly resolved as:
      Arkansas
    """
    lookup = {}

    for game in collect_fcs_games(schedule):
        for name in (
            game.get("opponent"),
            game.get("home_team"),
            game.get("away_team"),
        ):
            canon = canonical_name(name)
            if not canon:
                continue

            # Do not classify the FBS side as FCS.
            if game.get("team") == name:
                continue

            lookup[canon] = name

    return lookup


def resolve_odds_participant(
    provider_name,
    valid_teams,
    fbs_lookup,
    fcs_lookup,
):
    """
    Resolve sportsbook labels against BOTH known FBS schools and the scheduled
    FCS opponent universe, then choose the longest matching school name.

    Longest-match behavior fixes collisions such as:
      Arkansas Pine Bluff -> Arkansas
      North Carolina A&T -> North Carolina
    while still allowing mascot suffixes such as:
      Wake Forest Demon Deacons -> Wake Forest
    """
    if not provider_name:
        return None

    canon = canonical_name(provider_name)

    # Exact FBS first.
    if canon in fbs_lookup:
        return {
            "name": fbs_lookup[canon],
            "level": "FBS",
        }

    alias = ALIASES.get(canon)
    if alias in valid_teams:
        return {
            "name": alias,
            "level": "FBS",
        }

    # Exact scheduled FCS.
    if canon in fcs_lookup:
        return {
            "name": fcs_lookup[canon],
            "level": "FCS",
        }

    candidates = []

    for school_canon, school_name in fbs_lookup.items():
        if canon.startswith(school_canon + " "):
            candidates.append(
                (len(school_canon), school_name, "FBS")
            )

    for school_canon, school_name in fcs_lookup.items():
        if canon.startswith(school_canon + " "):
            candidates.append(
                (len(school_canon), school_name, "FCS")
            )

    # Aliases can also be the start of sportsbook labels.
    for alias_canon, model_name in ALIASES.items():
        if model_name not in valid_teams:
            continue
        if canon.startswith(alias_canon + " "):
            candidates.append(
                (len(alias_canon), model_name, "FBS")
            )

    if not candidates:
        return None

    candidates.sort(key=lambda item: item[0], reverse=True)
    _, name, level = candidates[0]

    return {
        "name": name,
        "level": level,
    }


# =============================================================================
# REQUESTS
# =============================================================================

def cfbd_get(endpoint, params=None, required=True):
    if not CFBD_API_KEY:
        print("❌ CFBD_API_KEY missing.")
        sys.exit(1)

    max_attempts = 5

    for attempt in range(1, max_attempts + 1):
        try:
            response = requests.get(
                f"{CFBD_BASE}{endpoint}",
                headers={
                    "Authorization": f"Bearer {CFBD_API_KEY}",
                    "Accept": "application/json",
                },
                params=params,
                timeout=75,
            )
        except requests.RequestException as error:
            print(
                f"⚠ CFBD request error {endpoint} "
                f"({attempt}/{max_attempts}): {error}"
            )
            if attempt < max_attempts:
                time.sleep(min(2 ** attempt, 20))
                continue
            if required:
                sys.exit(1)
            return []

        if response.status_code in (401, 403):
            print("❌ CFBD authentication failed.")
            sys.exit(1)

        if not response.ok:
            print(
                f"⚠ CFBD {endpoint}: HTTP {response.status_code} "
                f"({attempt}/{max_attempts})"
            )
            if attempt < max_attempts:
                time.sleep(min(2 ** attempt, 20))
                continue
            if required:
                sys.exit(1)
            return []

        try:
            return response.json()
        except ValueError:
            print(f"⚠ Invalid JSON from CFBD {endpoint}")
            if attempt < max_attempts:
                time.sleep(min(2 ** attempt, 20))
                continue
            if required:
                sys.exit(1)
            return []

    return []


def odds_get():
    if not ODDS_API_KEY:
        print("⚠ ODDS_API_KEY missing.")
        return []

    try:
        response = requests.get(
            f"{ODDS_BASE}/sports/americanfootball_ncaaf/odds",
            params={
                "apiKey": ODDS_API_KEY,
                # Ten explicit books cost the same as one region while allowing
                # THI to include the Novig and ProphetX exchange markets.
                "bookmakers": ODDS_SCREEN_BOOKMAKERS,
                # One additional featured-market credit captures moneylines for
                # the full slate; quota is charged per market, not per game.
                "markets": "h2h,spreads,totals",
                "oddsFormat": "american",
                "dateFormat": "iso",
            },
            timeout=45,
        )
    except requests.RequestException as error:
        print(f"⚠ Odds API request failed: {error}")
        return []

    if not response.ok:
        print(f"⚠ Odds API HTTP {response.status_code}")
        return []

    remaining = response.headers.get("x-requests-remaining")
    if remaining is not None:
        print(f"   Odds requests remaining: {remaining}")

    return response.json()


# =============================================================================
# LOAD DATA
# =============================================================================

def load_metrics():
    if not os.path.exists(METRICS_PATH):
        print(f"❌ Missing {METRICS_PATH}")
        sys.exit(1)

    with open(METRICS_PATH, "r", encoding="utf-8") as file:
        data = json.load(file)

    teams = data.get("teams", {})

    if len(teams) < 100:
        print("❌ Metrics file contains too few teams.")
        sys.exit(1)

    print(f"✅ Loaded ratings for {len(teams)} teams")
    return data, teams


def load_hfa(valid_teams):
    if not os.path.exists(HFA_PATH):
        print(f"❌ Missing {HFA_PATH}")
        sys.exit(1)

    with open(HFA_PATH, "r", encoding="utf-8") as file:
        data = json.load(file)

    meta = data.get("meta", {}) or {}
    ratings = data.get("teams", {}) or {}

    missing = sorted(set(valid_teams) - set(ratings))
    extra = sorted(set(ratings) - set(valid_teams))

    if missing:
        print("❌ Production HFA table is missing model teams:")
        for team in missing:
            print(f"   - {team}")
        sys.exit(1)

    minimum = safe_number(meta.get("minimum_hfa"), 1.0)
    maximum = safe_number(meta.get("maximum_hfa"), 3.5)

    invalid = []
    for team in valid_teams:
        value = optional_number(ratings.get(team))
        if value is None or value < minimum or value > maximum:
            invalid.append((team, ratings.get(team)))

    if invalid:
        print("❌ Production HFA table contains invalid values:")
        for team, value in invalid:
            print(f"   - {team}: {value}")
        sys.exit(1)

    print(f"✅ Loaded production HFA for {len(valid_teams)} model teams")
    print(
        f"   Range: {minimum:.1f} to {maximum:.1f} | "
        f"Neutral: {safe_number(meta.get('neutral_site_hfa'), 0.0):.1f}"
    )

    if extra:
        print(
            f"⚠ HFA file contains {len(extra)} extra team(s) "
            "not in the current model"
        )

    return data


def load_cached_schedule():
    if not os.path.exists(SCHEDULE_PATH):
        print(f"❌ Missing cached {SCHEDULE_PATH}")
        sys.exit(1)

    with open(SCHEDULE_PATH, "r", encoding="utf-8") as file:
        schedule = json.load(file)

    schedule = apply_postseason_registry(schedule)

    games = schedule.get("games", [])
    team_schedules = schedule.get("team_schedules", {})

    if len(games) < 400 or len(team_schedules) < 100:
        print("❌ Cached schedule looks incomplete.")
        sys.exit(1)

    print("")
    print(f"📦 Using cached schedule from {SCHEDULE_PATH}")
    print(f"✅ Cached FBS-vs-FBS games: {len(games)}")
    print(f"✅ Cached FBS-vs-FCS games: {len(collect_fcs_games(schedule))}")
    return schedule


def apply_postseason_registry(schedule, registry=None):
    """Apply verified postseason metadata and fill missing FBS postseason fixtures.

    Bowl selections can arrive after the weekly schedule refresh. Add those
    games to the projection schedule without changing team win distributions.
    """
    if not isinstance(schedule, dict):
        return schedule

    overrides = registry if registry is not None else load_postseason_registry()
    if not overrides:
        return schedule

    updated_ids = set()

    def update_game(game):
        if not isinstance(game, dict):
            return
        game_id = first_value(game, "id", "game_id")
        override = overrides.get(str(game_id))
        if not override:
            return
        season_type = "postseason" if override.get("schedule_phase") == "cfp" else first_value(
            game, "season_type", default="regular"
        )
        game.update(classify_schedule_phase(game, season_type, override))
        updated_ids.add(str(game_id))

    games = schedule.setdefault("games", [])
    game_ids = {
        str(first_value(game, "id", "game_id"))
        for game in games if isinstance(game, dict)
    }
    for game in games:
        update_game(game)
    for rows in (schedule.get("team_schedules", {}) or {}).values():
        for game in rows if isinstance(rows, list) else []:
            update_game(game)

    team_schedules = schedule.get("team_schedules", {}) or {}
    for game_id, override in overrides.items():
        phase = override.get("schedule_phase")
        fixture = override.get("confirmed_fixture") or override.get("scoreboard_only")
        if game_id in game_ids or phase not in {"bowl", "cfp"} or not fixture:
            continue
        home, away = fixture.get("home_team"), fixture.get("away_team")
        kickoff = fixture.get("start_date")
        if home not in team_schedules or away not in team_schedules or not parse_utc(kickoff):
            continue
        games.append({
            "id": int(game_id),
            "week": None,
            "start_date": kickoff,
            "home_team": home,
            "away_team": away,
            "venue": fixture.get("venue"),
            "network": fixture.get("network"),
            "neutral_site": fixture.get("neutral_site", phase == "bowl"),
            "status": "scheduled",
            "opponent_type": "FBS",
            **classify_schedule_phase({}, "postseason", override),
        })
        updated_ids.add(game_id)

    meta = schedule.setdefault("meta", {})
    meta["fbs_fbs_games"] = len(games)
    meta["postseason_games"] = sum(
        1
        for game in schedule.get("games", [])
        if str(game.get("schedule_phase") or "regular_season") != "regular_season"
    )
    meta["postseason_registry"] = str(POSTSEASON_REGISTRY_PATH)
    meta["postseason_registry_matches"] = len(updated_ids)
    return schedule


def get_team_hfa(team_name, hfa_data, neutral=False):
    meta = hfa_data.get("meta", {}) or {}

    if neutral:
        return safe_number(meta.get("neutral_site_hfa"), 0.0)

    ratings = hfa_data.get("teams", {}) or {}
    default = safe_number(meta.get("default_hfa"), 2.0)
    return safe_number(ratings.get(team_name), default)


# =============================================================================
# RATING SCALE
# =============================================================================

def current_sp_diagnostic_scale(teams):
    x_values = []
    y_values = []

    for team in teams.values():
        power = optional_number(team.get("power_rating"))
        sp = optional_number((team.get("sp_plus", {}) or {}).get("overall"))

        if power is None or sp is None:
            continue

        x_values.append(power)
        y_values.append(sp)

    if len(x_values) < 10:
        return {
            "slope": None,
            "intercept": None,
            "sample": len(x_values),
        }

    x_mean = statistics.mean(x_values)
    y_mean = statistics.mean(y_values)

    numerator = sum(
        (x - x_mean) * (y - y_mean)
        for x, y in zip(x_values, y_values)
    )
    denominator = sum((x - x_mean) ** 2 for x in x_values)

    slope = numerator / denominator if denominator else None
    intercept = y_mean - slope * x_mean if slope is not None else None

    return {
        "slope": slope,
        "intercept": intercept,
        "sample": len(x_values),
    }


def calculate_rating_scale(teams):
    diagnostic = current_sp_diagnostic_scale(teams)
    slope = HISTORICAL_RATING_SCALE

    print("")
    print("📐 Power rating calibration")
    print(
        f"   Production historical scale: "
        f"{slope:.3f} points per rating unit"
    )

    if diagnostic["slope"] is not None:
        print(
            f"   Current SP+ diagnostic scale: "
            f"{diagnostic['slope']:.3f}"
        )
        print(
            f"   Compression vs SP+ diagnostic: "
            f"{diagnostic['slope'] - slope:.3f} points/unit"
        )

    return {
        "slope": slope,
        "intercept": 0.0,
        "method": "historical_leakage_safe_composite_mean",
        "historical_yearly_slopes": HISTORICAL_SCALE_BY_YEAR,
        "historical_mean": round(HISTORICAL_RATING_SCALE, 6),
        "current_sp_plus_diagnostic": {
            "slope": (
                round(diagnostic["slope"], 6)
                if diagnostic["slope"] is not None
                else None
            ),
            "intercept": (
                round(diagnostic["intercept"], 6)
                if diagnostic["intercept"] is not None
                else None
            ),
            "sample": diagnostic["sample"],
            "used_for_production_lines": False,
        },
    }


# =============================================================================
# SCHEDULE
# =============================================================================

POSTSEASON_ROUND_LABELS = {
    "first_round": "CFP First Round",
    "quarterfinal": "CFP Quarterfinals",
    "semifinal": "CFP Semifinals",
    "national_championship": "CFP National Championship",
}


def load_postseason_registry(path=POSTSEASON_REGISTRY_PATH):
    """Load verified postseason labels keyed by CFBD game id."""
    registry_path = Path(path)
    if not registry_path.exists():
        return {}
    with registry_path.open("r", encoding="utf-8") as handle:
        payload = json.load(handle)
    games = payload.get("games", {}) if isinstance(payload, dict) else {}
    overrides = {
        str(game_id): value
        for game_id, value in games.items()
        if isinstance(value, dict)
    }
    for fixture in payload.get("pending_cfp_games", {}).values() if isinstance(payload, dict) else ():
        if fixture.get("game_id") is not None:
            overrides[str(fixture["game_id"])] = {
                "schedule_phase": "cfp",
                "postseason_round": "first_round",
                "confirmed_fixture": fixture,
            }
    return overrides


def classify_schedule_phase(raw, season_type, registry_entry=None):
    """Return stable postseason metadata without relying on raw week values."""
    override = registry_entry or {}
    notes = str(first_value(raw, "notes", default="") or "").strip()
    normalized = notes.lower()
    phase = str(override.get("schedule_phase") or "").strip()
    round_name = str(override.get("postseason_round") or "").strip() or None
    bowl_name = str(override.get("bowl_name") or "").strip() or None

    if not phase:
        if str(season_type).lower() == "postseason":
            phase = "bowl"
        elif "conference championship" in normalized:
            phase = "conference_championship"
        else:
            phase = "regular_season"

    if not round_name:
        if "national championship" in normalized and "conference" not in normalized:
            round_name = "national_championship"
        elif "semifinal" in normalized:
            round_name = "semifinal"
        elif "quarterfinal" in normalized:
            round_name = "quarterfinal"
        elif "first round" in normalized or "first-round" in normalized:
            round_name = "first_round"

    if round_name:
        phase = "cfp"

    if phase == "bowl" and not bowl_name and notes:
        bowl_name = notes

    display_label = str(override.get("display_label") or "").strip()
    if not display_label:
        if round_name:
            display_label = POSTSEASON_ROUND_LABELS.get(round_name, "CFP")
        elif phase == "conference_championship":
            display_label = "Conference Championships"
        elif phase == "bowl":
            display_label = bowl_name or "Bowl Games"
        else:
            display_label = None

    return {
        "season_type": str(season_type).lower(),
        "schedule_phase": phase,
        "postseason_round": round_name,
        "bowl_name": bowl_name,
        "display_label": display_label,
    }


def is_official_tracking_game(game):
    """Traditional bowls are published for research but excluded from records.

    Conference championships and every CFP round remain eligible. The phase,
    not the provider's postseason flag, controls this policy because CFP games
    are also returned as postseason events.
    """
    return str(game.get("schedule_phase") or "regular_season") != "bowl"

def fetch_schedule(valid_teams, lookup):
    print("")
    print(f"📅 Fetching {YEAR} schedule...")

    regular_games = cfbd_get(
        "/games",
        {
            "year": YEAR,
            "seasonType": "regular",
            "classification": "fbs",
        },
    )
    postseason_games = cfbd_get(
        "/games",
        {
            "year": YEAR,
            "seasonType": "postseason",
            "classification": "fbs",
        },
    )
    raw_games = [
        (raw, "regular") for raw in regular_games
    ] + [
        (raw, "postseason") for raw in postseason_games
    ]
    postseason_registry = load_postseason_registry()

    print(
        "   Raw CFBD games returned: "
        f"{len(regular_games)} regular + {len(postseason_games)} postseason"
    )

    fbs_fbs_games = []
    full_team_schedule = {team: [] for team in valid_teams}

    rejected_non_fbs = 0
    seen = set()

    for raw, season_type in raw_games:
        raw_home = first_value(raw, "homeTeam", "home_team")
        raw_away = first_value(raw, "awayTeam", "away_team")

        home_fbs = resolve_cfbd_team(raw_home, valid_teams, lookup)
        away_fbs = resolve_cfbd_team(raw_away, valid_teams, lookup)

        game_id = first_value(raw, "id")
        start_date = first_value(raw, "startDate", "start_date")
        week = first_value(raw, "week")

        neutral_site = bool(
            first_value(
                raw,
                "neutralSite",
                "neutral_site",
                default=False,
            )
        )

        venue = first_value(raw, "venue")
        home_points = first_value(raw, "homePoints", "home_points")
        away_points = first_value(raw, "awayPoints", "away_points")
        completed = first_value(raw, "completed", default=False)
        is_completed = completed is True
        postseason = classify_schedule_phase(
            raw,
            season_type,
            postseason_registry.get(str(game_id), {}),
        )

        unique_key = (
            str(game_id)
            if game_id is not None
            else (
                raw_home,
                raw_away,
                start_date,
            )
        )

        if unique_key in seen:
            continue

        seen.add(unique_key)

        if home_fbs and away_fbs:
            game = {
                "id": game_id,
                "week": week,
                "start_date": start_date,
                "home_team": home_fbs,
                "away_team": away_fbs,
                "raw_home_team": raw_home,
                "raw_away_team": raw_away,
                "home_conference": first_value(
                    raw,
                    "homeConference",
                    "home_conference",
                ),
                "away_conference": first_value(
                    raw,
                    "awayConference",
                    "away_conference",
                ),
                "venue": venue,
                "neutral_site": neutral_site,
                "home_points": home_points,
                "away_points": away_points,
                "status": "completed" if is_completed else "scheduled",
                "opponent_type": "FBS",
                **postseason,
            }

            fbs_fbs_games.append(game)

            full_team_schedule[home_fbs].append({
                **game,
                "team": home_fbs,
                "opponent": away_fbs,
                "location": "neutral" if neutral_site else "home",
            })

            full_team_schedule[away_fbs].append({
                **game,
                "team": away_fbs,
                "opponent": home_fbs,
                "location": "neutral" if neutral_site else "away",
            })
            continue

        if home_fbs and not away_fbs:
            full_team_schedule[home_fbs].append({
                "id": game_id,
                "week": week,
                "start_date": start_date,
                "team": home_fbs,
                "opponent": raw_away,
                "home_team": home_fbs,
                "away_team": raw_away,
                "location": "neutral" if neutral_site else "home",
                "venue": venue,
                "neutral_site": neutral_site,
                "home_points": home_points,
                "away_points": away_points,
                "status": "completed" if is_completed else "scheduled",
                "opponent_type": "FCS",
                **postseason,
            })
            continue

        if away_fbs and not home_fbs:
            full_team_schedule[away_fbs].append({
                "id": game_id,
                "week": week,
                "start_date": start_date,
                "team": away_fbs,
                "opponent": raw_home,
                "home_team": raw_home,
                "away_team": away_fbs,
                "location": "neutral" if neutral_site else "away",
                "venue": venue,
                "neutral_site": neutral_site,
                "home_points": home_points,
                "away_points": away_points,
                "status": "completed" if is_completed else "scheduled",
                "opponent_type": "FCS",
                **postseason,
            })
            continue

        rejected_non_fbs += 1

    fbs_fbs_games.sort(
        key=lambda game: (
            game.get("week") if game.get("week") is not None else 99,
            game.get("start_date") or "",
        )
    )

    for team in full_team_schedule:
        full_team_schedule[team].sort(
            key=lambda game: (
                game.get("week") if game.get("week") is not None else 99,
                game.get("start_date") or "",
            )
        )

    full_entries = sum(
        len(games)
        for games in full_team_schedule.values()
    )

    fcs_entries = sum(
        1
        for games in full_team_schedule.values()
        for game in games
        if game.get("opponent_type") == "FCS"
    )
    postseason_count = sum(
        1
        for game in fbs_fbs_games
        if game.get("season_type") == "postseason"
    )

    print(f"✅ TRUE FBS-vs-FBS games: {len(fbs_fbs_games)}")
    print(f"✅ Team schedule entries: {full_entries}")
    print(f"✅ FBS-vs-FCS team entries: {fcs_entries}")

    if len(fbs_fbs_games) < 400:
        print("❌ Too few FBS-vs-FBS games.")
        sys.exit(1)

    return {
        "meta": {
            "year": YEAR,
            "generated": datetime.now().isoformat(),
            "fbs_fbs_games": len(fbs_fbs_games),
            "team_schedule_entries": full_entries,
            "fbs_fcs_entries": fcs_entries,
            "rejected_non_fbs": rejected_non_fbs,
            "postseason_games": postseason_count,
            "postseason_registry": POSTSEASON_REGISTRY_PATH,
            "source": "CollegeFootballData",
            "matching": "strict_fbs_school_names",
        },
        "games": fbs_fbs_games,
        "team_schedules": full_team_schedule,
    }


def kickoff_local_date(value, timezone_name="America/New_York"):
    """Return the local calendar date for an ISO kickoff timestamp.

    CFBD timestamps are UTC. Rivalry-week evening kickoffs can therefore fall
    on the following UTC date even though the game is still played on the
    expected local Saturday.
    """
    text = str(value or "").strip()
    if not text:
        return ""
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return ""
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(ZoneInfo(timezone_name)).date().isoformat()


def verify_known_schedule_errors(schedule):
    bad = []

    for game in schedule.get("games", []):
        home = game.get("home_team")
        away = game.get("away_team")
        date = str(game.get("start_date", ""))
        local_date = kickoff_local_date(date)

        if {home, away} == {"Indiana", "Purdue"}:
            if local_date != "2026-11-28":
                bad.append(("Indiana/Purdue", date))

        if {home, away} == {"Florida", "South Carolina"}:
            if local_date != "2026-10-10":
                bad.append(("Florida/South Carolina", date))

        if {home, away} == {"Texas", "Oklahoma"}:
            if not bool(game.get("neutral_site")):
                bad.append(("Texas/Oklahoma neutral site", game.get("neutral_site")))
            if str(game.get("venue") or "").strip().lower() != "cotton bowl":
                bad.append(("Texas/Oklahoma venue", game.get("venue")))

    if bad:
        print("❌ Known schedule sanity check failed.")
        print(bad[:10])
        sys.exit(1)

    print("✅ Known schedule sanity checks passed")


# =============================================================================
# ODDS — CONSENSUS MARKET
# =============================================================================

def market_consensus(quotes, outlier_distance):
    if not quotes:
        return {
            "value": None,
            "books": 0,
            "raw_books": 0,
            "excluded": [],
            "quotes": [],
        }

    values = [quote["value"] for quote in quotes]
    initial_median = statistics.median(values)

    filtered = list(quotes)
    excluded = []

    if len(quotes) >= MARKET_MIN_BOOKS_FOR_FILTERING:
        filtered = [
            quote
            for quote in quotes
            if abs(quote["value"] - initial_median) <= outlier_distance
        ]

        excluded = [
            quote
            for quote in quotes
            if abs(quote["value"] - initial_median) > outlier_distance
        ]

        if len(filtered) < 2:
            filtered = list(quotes)
            excluded = []

    final_value = statistics.median(
        [quote["value"] for quote in filtered]
    )

    return {
        "value": round_half(final_value),
        "books": len(filtered),
        "raw_books": len(quotes),
        "excluded": excluded,
        "quotes": filtered,
    }


def american_implied_probability(price):
    price = optional_number(price)
    if price is None or abs(price) < 100:
        return None
    return abs(price) / (abs(price) + 100.0) if price < 0 else 100.0 / (price + 100.0)


def add_no_vig_baseline(quote, first_price, second_price, first_label, second_label):
    if not quote:
        return None
    first = american_implied_probability(quote.get(first_price))
    second = american_implied_probability(quote.get(second_price))
    total = (first or 0) + (second or 0)
    if first is None or second is None or total <= 0:
        return quote
    return {
        **quote,
        "implied_probability": {
            first_label: round(first, 8),
            second_label: round(second, 8),
        },
        "no_vig_probability": {
            first_label: round(first / total, 8),
            second_label: round(second / total, 8),
        },
        "overround": round(total - 1.0, 8),
        "price_format": "american",
    }


def extract_market(raw_game):
    bookmakers = raw_game.get("bookmakers", []) or []
    raw_home = canonical_name(raw_game.get("home_team"))

    spread_quotes = []
    total_quotes = []
    reference_spreads = []
    reference_totals = []
    reference_moneylines = []
    book_lines = []

    # A validation price must come from one named sportsbook with both sides
    # captured at the same time. It cannot be inferred from the display
    # consensus. Prefer market-setting books when the provider returns them,
    # then retain the first complete two-sided quote as an auditable fallback.
    reference_priority = {
        "pinnacle": 0,
        "circasports": 1,
        "betonlineag": 2,
        "bookmaker": 3,
    }

    for book in bookmakers:
        book_key = book.get("key")
        book_title = book.get("title") or book_key or "Unknown"

        spread = None
        total = None
        spread_detail = None
        total_detail = None
        moneyline_detail = None

        for market in book.get("markets", []) or []:
            market_key = market.get("key")

            if market_key == "spreads":
                outcomes = market.get("outcomes", []) or []
                for outcome in outcomes:
                    if canonical_name(outcome.get("name")) == raw_home:
                        spread = optional_number(outcome.get("point"))
                        break
                home_outcome = next(
                    (row for row in outcomes if canonical_name(row.get("name")) == raw_home),
                    None,
                )
                away_outcome = next(
                    (row for row in outcomes if canonical_name(row.get("name")) != raw_home),
                    None,
                )
                if home_outcome and away_outcome:
                    home_point = optional_number(home_outcome.get("point"))
                    away_point = optional_number(away_outcome.get("point"))
                    home_price = optional_number(home_outcome.get("price"))
                    away_price = optional_number(away_outcome.get("price"))
                    if None not in (home_point, away_point, home_price, away_price) and abs(home_price) >= 100 and abs(away_price) >= 100:
                        spread_detail = {
                            "bookmaker": book_title,
                            "bookmaker_key": book_key,
                            "home_spread": home_point,
                            "home_price": int(home_price),
                            "away_spread": away_point,
                            "away_price": int(away_price),
                            "last_update": market.get("last_update") or book.get("last_update"),
                        }
                        reference_spreads.append(spread_detail)

            elif market_key == "totals":
                outcomes = market.get("outcomes", []) or []
                for outcome in outcomes:
                    if str(outcome.get("name", "")).lower() == "over":
                        total = optional_number(outcome.get("point"))
                        break
                over = next((row for row in outcomes if str(row.get("name", "")).lower() == "over"), None)
                under = next((row for row in outcomes if str(row.get("name", "")).lower() == "under"), None)
                if over and under:
                    over_total = optional_number(over.get("point"))
                    under_total = optional_number(under.get("point"))
                    over_price = optional_number(over.get("price"))
                    under_price = optional_number(under.get("price"))
                    if None not in (over_total, under_total, over_price, under_price) and abs(over_price) >= 100 and abs(under_price) >= 100:
                        total_detail = {
                            "bookmaker": book_title,
                            "bookmaker_key": book_key,
                            "total": over_total,
                            "under_total": under_total,
                            "over_price": int(over_price),
                            "under_price": int(under_price),
                            "last_update": market.get("last_update") or book.get("last_update"),
                        }
                        reference_totals.append(total_detail)

            elif market_key == "h2h":
                outcomes = market.get("outcomes", []) or []
                home_outcome = next(
                    (row for row in outcomes if canonical_name(row.get("name")) == raw_home),
                    None,
                )
                away_outcome = next(
                    (row for row in outcomes if canonical_name(row.get("name")) != raw_home),
                    None,
                )
                if home_outcome and away_outcome:
                    home_price = optional_number(home_outcome.get("price"))
                    away_price = optional_number(away_outcome.get("price"))
                    if None not in (home_price, away_price) and abs(home_price) >= 100 and abs(away_price) >= 100:
                        moneyline_detail = {
                            "bookmaker": book_title,
                            "bookmaker_key": book_key,
                            "home_price": int(home_price),
                            "away_price": int(away_price),
                            "last_update": market.get("last_update") or book.get("last_update"),
                        }
                        reference_moneylines.append(moneyline_detail)

        if spread is not None:
            spread_quotes.append({
                "bookmaker": book_title,
                "bookmaker_key": book_key,
                "value": spread,
            })

        if total is not None:
            total_quotes.append({
                "bookmaker": book_title,
                "bookmaker_key": book_key,
                "value": total,
            })

        if spread_detail or total_detail or moneyline_detail:
            book_lines.append({
                "bookmaker": book_title,
                "bookmaker_key": book_key,
                "last_update": book.get("last_update"),
                "spread": spread_detail,
                "total": total_detail,
                "moneyline": moneyline_detail,
            })

    spread_consensus = market_consensus(
        spread_quotes,
        MARKET_SPREAD_OUTLIER_DISTANCE,
    )
    total_consensus = market_consensus(
        total_quotes,
        MARKET_TOTAL_OUTLIER_DISTANCE,
    )

    if spread_consensus["excluded"]:
        print(
            "⚠ Spread outlier(s) removed: "
            + ", ".join(
                f"{quote['bookmaker']} {quote['value']:+.1f}"
                for quote in spread_consensus["excluded"]
            )
        )

    if total_consensus["excluded"]:
        print(
            "⚠ Total outlier(s) removed: "
            + ", ".join(
                f"{quote['bookmaker']} {quote['value']:.1f}"
                for quote in total_consensus["excluded"]
            )
        )

    spread_books = spread_consensus["books"]
    total_books = total_consensus["books"]
    market_books = max(spread_books, total_books)

    choose_reference = lambda rows: min(
        rows,
        key=lambda row: (
            reference_priority.get(str(row.get("bookmaker_key") or "").lower(), 100),
            str(row.get("bookmaker_key") or row.get("bookmaker") or ""),
        ),
    ) if rows else None

    reference_spread = add_no_vig_baseline(
        choose_reference(reference_spreads),
        "home_price", "away_price", "home", "away",
    )
    reference_total = add_no_vig_baseline(
        choose_reference(reference_totals),
        "over_price", "under_price", "over", "under",
    )
    reference_moneyline = add_no_vig_baseline(
        choose_reference(reference_moneylines),
        "home_price", "away_price", "home", "away",
    )

    return {
        "spread": spread_consensus["value"],
        "total": total_consensus["value"],
        "bookmaker": (
            f"Consensus ({market_books} books)"
            if market_books > 0
            else None
        ),
        "spread_books": spread_books,
        "total_books": total_books,
        "spread_raw_books": spread_consensus["raw_books"],
        "total_raw_books": total_consensus["raw_books"],
        "spread_outliers_removed": [
            {
                "bookmaker": quote["bookmaker"],
                "value": quote["value"],
            }
            for quote in spread_consensus["excluded"]
        ],
        "total_outliers_removed": [
            {
                "bookmaker": quote["bookmaker"],
                "value": quote["value"],
            }
            for quote in total_consensus["excluded"]
        ],
        "reference_spread": reference_spread,
        "reference_total": reference_total,
        "reference_moneyline": reference_moneyline,
        "moneyline_book_count": len(reference_moneylines),
        "book_lines": book_lines,
    }


def fetch_odds(
    valid_teams,
    fbs_lookup,
    fcs_lookup,
):
    print("")
    print("💰 Fetching current NCAAF odds...")

    raw_games = odds_get()
    games = []

    fbs_fbs_matched = 0
    fbs_fcs_matched = 0

    for raw in raw_games:
        raw_home = raw.get("home_team")
        raw_away = raw.get("away_team")

        home = resolve_odds_participant(
            raw_home,
            valid_teams,
            fbs_lookup,
            fcs_lookup,
        )
        away = resolve_odds_participant(
            raw_away,
            valid_teams,
            fbs_lookup,
            fcs_lookup,
        )

        market = extract_market(raw)

        home_name = home["name"] if home else None
        away_name = away["name"] if away else None
        home_level = home["level"] if home else None
        away_level = away["level"] if away else None

        if home and away:
            levels = {home_level, away_level}
            if levels == {"FBS"}:
                fbs_fbs_matched += 1
            elif levels == {"FBS", "FCS"}:
                fbs_fcs_matched += 1

        games.append({
            "id": raw.get("id"),
            "commence_time": raw.get("commence_time"),
            "home_team": home_name,
            "away_team": away_name,
            "home_level": home_level,
            "away_level": away_level,
            "provider_home_team": raw_home,
            "provider_away_team": raw_away,
            "spread_home": market["spread"],
            "total": market["total"],
            "bookmaker": market["bookmaker"],
            "spread_books": market["spread_books"],
            "total_books": market["total_books"],
            "spread_raw_books": market["spread_raw_books"],
            "total_raw_books": market["total_raw_books"],
            "spread_outliers_removed": market["spread_outliers_removed"],
            "total_outliers_removed": market["total_outliers_removed"],
            "reference_spread": market["reference_spread"],
            "reference_total": market["reference_total"],
            "reference_moneyline": market["reference_moneyline"],
            "moneyline_book_count": market["moneyline_book_count"],
            "book_lines": market["book_lines"],
        })

    matched = sum(
        1
        for game in games
        if game["home_team"] and game["away_team"]
    )

    print(f"✅ Market games found: {len(games)}")
    print(f"✅ Market games matched: {matched}")
    print(f"   FBS-vs-FBS market matches: {fbs_fbs_matched}")
    print(f"   FBS-vs-FCS market matches: {fbs_fcs_matched}")

    return {
        "meta": {
            "year": YEAR,
            "generated": datetime.now().isoformat(),
            "games": len(games),
            "matched_games": matched,
            "fbs_fbs_matched_games": fbs_fbs_matched,
            "fbs_fcs_matched_games": fbs_fcs_matched,
            "source": "The Odds API",
            "participant_matching": "longest_known_school_match_fbs_plus_scheduled_fcs",
            "market_method": "cross_book_median_consensus",
            "spread_outlier_distance": MARKET_SPREAD_OUTLIER_DISTANCE,
            "total_outlier_distance": MARKET_TOTAL_OUTLIER_DISTANCE,
            "minimum_books_for_filtering": MARKET_MIN_BOOKS_FOR_FILTERING,
        },
        "games": games,
    }


# =============================================================================
# LIVE SAMPLE + FBS MATCHUP MODEL
# =============================================================================

def live_section(team, side):
    return (
        (team.get(side, {}) or {})
        .get("live_2026", {})
        or {}
    )


def live_has_general_sample(team):
    offense = live_section(team, "offense")
    defense = live_section(team, "defense")

    return (
        safe_number(offense.get("n_plays")) >= MIN_LIVE_PLAYS
        and safe_number(defense.get("n_plays")) >= MIN_LIVE_PLAYS
    )


def both_have_general_sample(home, away):
    return (
        live_has_general_sample(home)
        and live_has_general_sample(away)
    )


def both_have_pass_sample(home, away):
    for team in (home, away):
        offense = live_section(team, "offense")
        defense = live_section(team, "defense")

        if safe_number(offense.get("pass_plays")) < MIN_LIVE_PASS_PLAYS:
            return False

        if safe_number(defense.get("pass_plays")) < MIN_LIVE_PASS_PLAYS:
            return False

    return True


def both_have_rush_sample(home, away):
    for team in (home, away):
        offense = live_section(team, "offense")
        defense = live_section(team, "defense")

        if safe_number(offense.get("rush_plays")) < MIN_LIVE_RUSH_PLAYS:
            return False

        if safe_number(defense.get("rush_plays")) < MIN_LIVE_RUSH_PLAYS:
            return False

    return True


def bounded(value, cap):
    return max(-cap, min(cap, value))


def empty_matchup_adjustment(note):
    return {
        "total": 0.0,
        "components": {
            "passing": 0.0,
            "rushing": 0.0,
            "success_rate": 0.0,
            "explosiveness": 0.0,
            "havoc": 0.0,
        },
        "available": {
            "passing": False,
            "rushing": False,
            "success_rate": False,
            "explosiveness": False,
            "havoc": False,
        },
        "comparable_live_sample": False,
        "note": note,
    }


def calculate_matchup_adjustment(home, away):
    components = {
        "passing": 0.0,
        "rushing": 0.0,
        "success_rate": 0.0,
        "explosiveness": 0.0,
        "havoc": 0.0,
    }

    availability = {
        key: False
        for key in components
    }

    home_off = live_section(home, "offense")
    home_def = live_section(home, "defense")
    away_off = live_section(away, "offense")
    away_def = live_section(away, "defense")

    if both_have_pass_sample(home, away):
        values = [
            optional_number(home_off.get("epa_pass")),
            optional_number(away_def.get("epa_pass")),
            optional_number(away_off.get("epa_pass")),
            optional_number(home_def.get("epa_pass")),
        ]

        if all(value is not None for value in values):
            home_pass, away_pass_def, away_pass, home_pass_def = values

            home_edge = home_pass - away_pass_def
            away_edge = away_pass - home_pass_def

            components["passing"] = bounded(
                (home_edge - away_edge) * 1.25,
                1.0,
            )
            availability["passing"] = True

    if both_have_rush_sample(home, away):
        values = [
            optional_number(home_off.get("epa_rush")),
            optional_number(away_def.get("epa_rush")),
            optional_number(away_off.get("epa_rush")),
            optional_number(home_def.get("epa_rush")),
        ]

        if all(value is not None for value in values):
            home_rush, away_rush_def, away_rush, home_rush_def = values

            components["rushing"] = bounded(
                (
                    (home_rush - away_rush_def)
                    - (away_rush - home_rush_def)
                ),
                0.75,
            )
            availability["rushing"] = True

    if both_have_general_sample(home, away):
        success_values = [
            optional_number(home_off.get("success_rate")),
            optional_number(away_def.get("success_rate")),
            optional_number(away_off.get("success_rate")),
            optional_number(home_def.get("success_rate")),
        ]

        if all(value is not None for value in success_values):
            home_sr, away_def_sr, away_sr, home_def_sr = success_values

            components["success_rate"] = bounded(
                (
                    (home_sr - away_def_sr)
                    - (away_sr - home_def_sr)
                )
                * 0.035,
                0.75,
            )
            availability["success_rate"] = True

        explosive_values = [
            optional_number(home_off.get("explosive_rate")),
            optional_number(away_def.get("explosive_rate")),
            optional_number(away_off.get("explosive_rate")),
            optional_number(home_def.get("explosive_rate")),
        ]

        if all(value is not None for value in explosive_values):
            (
                home_explosive,
                away_def_explosive,
                away_explosive,
                home_def_explosive,
            ) = explosive_values

            components["explosiveness"] = bounded(
                (
                    (home_explosive - away_def_explosive)
                    - (away_explosive - home_def_explosive)
                )
                * 0.025,
                0.50,
            )
            availability["explosiveness"] = True

        havoc_values = [
            optional_number(home_off.get("havoc_rate")),
            optional_number(home_def.get("havoc_rate")),
            optional_number(away_off.get("havoc_rate")),
            optional_number(away_def.get("havoc_rate")),
        ]

        if all(value is not None for value in havoc_values):
            (
                home_allowed,
                home_created,
                away_allowed,
                away_created,
            ) = havoc_values

            components["havoc"] = bounded(
                (
                    (home_created - away_allowed)
                    - (away_created - home_allowed)
                )
                * 0.025,
                0.50,
            )
            availability["havoc"] = True

    total = bounded(
        sum(components.values()),
        MAX_MATCHUP_ADJUSTMENT,
    )
    comparable = any(availability.values())

    return {
        "total": round(total, 2),
        "components": {
            key: round(value, 2)
            for key, value in components.items()
        },
        "available": availability,
        "comparable_live_sample": comparable,
        "note": (
            "Live matchup adjustments active."
            if comparable
            else (
                "No comparable 2026 live sample; "
                "matchup adjustment held at zero."
            )
        ),
    }


def calculate_total(home, away):
    ho = home.get("offense", {}) or {}
    hd = home.get("defense", {}) or {}
    ao = away.get("offense", {}) or {}
    ad = away.get("defense", {}) or {}

    efficiency = (
        safe_number(ho.get("epa_play"))
        + safe_number(ao.get("epa_play"))
        - safe_number(hd.get("epa_play"))
        - safe_number(ad.get("epa_play"))
    )

    success = (
        safe_number(ho.get("success_rate"))
        + safe_number(ao.get("success_rate"))
        - 85
    )

    total = (
        BASE_TOTAL
        + efficiency * 5.0
        + success * 0.15
    )

    total = max(35, min(80, total))
    return round_half(total)


# =============================================================================
# WIN PROBABILITY + FCS FALLBACK
# =============================================================================

def normal_cdf(value):
    return (
        1.0
        + math.erf(
            value / math.sqrt(2.0)
        )
    ) / 2.0


def calculate_win_probability(home_spread):
    home_margin = -safe_number(home_spread)

    probability = normal_cdf(
        home_margin / WIN_PROB_STD_DEV
    )

    probability = max(
        0.01,
        min(0.99, probability),
    )

    return {
        "home": round(probability * 100, 1),
        "away": round((1.0 - probability) * 100, 1),
        "method": (
            "Normal margin distribution, "
            f"sigma={WIN_PROB_STD_DEV:.1f}"
        ),
    }


def fcs_fallback(
    team_power_rating,
    rating_slope,
    hfa_points=0.0,
):
    power_points = (
        safe_number(team_power_rating)
        * rating_slope
        * FCS_POWER_MULTIPLIER
    )

    rating_only_margin = (
        FCS_BASE_MARGIN
        + power_points
    )

    expected_margin = (
        rating_only_margin
        + safe_number(hfa_points)
    )

    probability = normal_cdf(
        expected_margin / WIN_PROB_STD_DEV
    )

    probability = max(
        FCS_MIN_WIN_PROB,
        min(
            FCS_MAX_WIN_PROB,
            probability,
        ),
    )

    return {
        "probability": round(probability * 100, 1),
        "rating_only_margin": round(rating_only_margin, 1),
        "expected_margin": round(expected_margin, 1),
        "home_field_advantage": round(
            safe_number(hfa_points),
            1,
        ),
        "method": "generic_fcs_fallback",
    }


def fcs_win_probability(
    team_power_rating,
    rating_slope,
    hfa_points=0.0,
):
    # Backward-compatible wrapper for the season projection code.
    return fcs_fallback(
        team_power_rating,
        rating_slope,
        hfa_points=hfa_points,
    )


# =============================================================================
# THE SIGNAL — MODEL VS MARKET
# =============================================================================

def classify_market_status(disagreement):
    if disagreement <= 2.5:
        return "ALIGNED"
    if disagreement <= 5.0:
        return "SLIGHT EDGE"
    if disagreement <= 7.0:
        return "EDGE"
    if disagreement <= 10.0:
        return "STRONG EDGE"
    return "OUTLIER"


def compare_to_market(
    model_spread,
    market_spread,
    home_name,
    away_name,
):
    if market_spread is None:
        return {
            "disagreement": None,
            "preferred_side": None,
            "status": "NO MARKET",
            "signal": "NO MARKET",
            "bet_status": None,
            "status_system": "v2_the_signal",
            "status_thresholds": {
                "aligned_max": 2.5,
                "slight_edge_max": 5.0,
                "edge_max": 7.0,
                "strong_edge_max": 10.0,
                "outlier_min": 10.5,
            },
        }

    difference = model_spread - market_spread
    disagreement = round(abs(difference) * 2) / 2

    if difference < 0:
        preferred = home_name
    elif difference > 0:
        preferred = away_name
    else:
        preferred = None

    status = classify_market_status(disagreement)

    return {
        "disagreement": round(disagreement, 1),
        "preferred_side": preferred,
        "status": status,
        "signal": status,
        "bet_status": "TRACKING",
        "status_system": "v2_the_signal",
        "status_thresholds": {
            "aligned_max": 2.5,
            "slight_edge_max": 5.0,
            "edge_max": 7.0,
            "strong_edge_max": 10.0,
            "outlier_min": 10.5,
        },
    }


# =============================================================================
# INSIGHTS
# =============================================================================

def generate_insights(
    home_name,
    away_name,
    home,
    away,
    matchup,
    model_spread,
    market_spread,
):
    insights = []

    home_rank = home.get("power_rating_rank")
    away_rank = away.get("power_rating_rank")

    if home_rank and away_rank and home_rank != away_rank:
        stronger = home_name if home_rank < away_rank else away_name

        insights.append({
            "title": "OVERALL TEAM STRENGTH",
            "text": (
                f"{stronger} owns the stronger "
                "overall blended power rating."
            ),
            "source": "power_rating",
        })

    if not matchup["comparable_live_sample"]:
        insights.append({
            "title": "LIVE MATCHUP DATA",
            "text": (
                "No live matchup adjustment is being applied "
                "because both teams do not yet have comparable "
                "2026 samples."
            ),
            "source": "sample_guard",
        })
    else:
        usable = [
            (key, value)
            for key, value in matchup["components"].items()
            if (
                matchup["available"].get(key)
                and abs(value) >= 0.15
            )
        ]

        usable.sort(
            key=lambda item: abs(item[1]),
            reverse=True,
        )

        labels = {
            "passing": "PASSING MATCHUP",
            "rushing": "RUSHING MATCHUP",
            "success_rate": "EFFICIENCY MATCHUP",
            "explosiveness": "EXPLOSIVENESS",
            "havoc": "HAVOC MATCHUP",
        }

        for key, value in usable[:2]:
            favored = home_name if value > 0 else away_name

            insights.append({
                "title": labels.get(key, key.upper()),
                "text": (
                    "The comparable 2026 sample "
                    f"leans toward {favored}."
                ),
                "source": key,
            })

    if market_spread is not None:
        difference = model_spread - market_spread

        if abs(difference) >= 1.5:
            favored = home_name if difference < 0 else away_name

            insights.append({
                "title": "MARKET VS MODEL",
                "text": (
                    f"The model is {abs(difference):.1f} "
                    f"points more favorable to {favored} "
                    "than the current market."
                ),
                "source": "market",
            })

    return insights[:4]


def generate_fcs_insights(
    fbs_name,
    fcs_name,
    fbs_is_home,
    fallback,
    market_spread,
    model_spread,
):
    insights = [
        {
            "title": "FCS FALLBACK MODEL",
            "text": (
                f"{fcs_name} does not have a full Hammer Index FBS rating. "
                f"The fair line uses the generic FCS baseline plus "
                f"{fbs_name}'s current FBS power rating."
            ),
            "source": "fcs_fallback",
        },
        {
            "title": "FCS TOTAL WITHHELD",
            "text": (
                "No opponent-specific model total is published for this game "
                "because the FCS opponent does not have the full efficiency "
                "profile required by the total model."
            ),
            "source": "fcs_total_guard",
        },
    ]

    if market_spread is not None:
        difference = model_spread - market_spread
        if abs(difference) >= 1.5:
            favored = (
                fbs_name
                if (
                    (fbs_is_home and difference < 0)
                    or (not fbs_is_home and difference > 0)
                )
                else fcs_name
            )

            insights.append({
                "title": "MARKET VS FCS FALLBACK",
                "text": (
                    f"The fallback line differs from the current market by "
                    f"{abs(difference):.1f} points toward {favored}."
                ),
                "source": "market",
            })

    return insights[:4]


# =============================================================================
# PROJECTION BUILDERS
# =============================================================================

def build_odds_lookup(odds):
    lookup = {}

    for game in odds.get("games", []):
        home = game.get("home_team")
        away = game.get("away_team")

        if home and away:
            lookup.setdefault((home, away), []).append(game)

    return lookup


def reverse_market_orientation(market):
    """Orient a neutral-site market to the schedule's nominal home team.

    Sportsbooks and schedule providers can assign opposite home/away labels at
    neutral venues. The matchup is still identical, but every side-specific
    spread, price and probability must be reversed before comparison.
    """
    oriented = copy.deepcopy(market)
    oriented["home_team"], oriented["away_team"] = (
        oriented.get("away_team"),
        oriented.get("home_team"),
    )
    for home_key, away_key in (
        ("provider_home_team", "provider_away_team"),
        ("home_level", "away_level"),
    ):
        oriented[home_key], oriented[away_key] = (
            oriented.get(away_key),
            oriented.get(home_key),
        )

    spread = optional_number(oriented.get("spread_home"))
    if spread is not None:
        oriented["spread_home"] = -spread

    for row in oriented.get("spread_outliers_removed", []) or []:
        value = optional_number(row.get("value"))
        if value is not None:
            row["value"] = -value

    def swap_probabilities(payload):
        if not isinstance(payload, dict):
            return
        for key in ("implied_probability", "no_vig_probability"):
            probabilities = payload.get(key)
            if isinstance(probabilities, dict):
                probabilities["home"], probabilities["away"] = (
                    probabilities.get("away"),
                    probabilities.get("home"),
                )

    reference_spread = oriented.get("reference_spread")
    if isinstance(reference_spread, dict):
        reference_spread["home_spread"], reference_spread["away_spread"] = (
            reference_spread.get("away_spread"),
            reference_spread.get("home_spread"),
        )
        reference_spread["home_price"], reference_spread["away_price"] = (
            reference_spread.get("away_price"),
            reference_spread.get("home_price"),
        )
        swap_probabilities(reference_spread)

    reference_moneyline = oriented.get("reference_moneyline")
    if isinstance(reference_moneyline, dict):
        reference_moneyline["home_price"], reference_moneyline["away_price"] = (
            reference_moneyline.get("away_price"),
            reference_moneyline.get("home_price"),
        )
        swap_probabilities(reference_moneyline)

    for book in oriented.get("book_lines", []) or []:
        book_spread = book.get("spread")
        if isinstance(book_spread, dict):
            book_spread["home_spread"], book_spread["away_spread"] = (
                book_spread.get("away_spread"),
                book_spread.get("home_spread"),
            )
            book_spread["home_price"], book_spread["away_price"] = (
                book_spread.get("away_price"),
                book_spread.get("home_price"),
            )
        book_moneyline = book.get("moneyline")
        if isinstance(book_moneyline, dict):
            book_moneyline["home_price"], book_moneyline["away_price"] = (
                book_moneyline.get("away_price"),
                book_moneyline.get("home_price"),
            )
            swap_probabilities(book_moneyline)

    oriented["schedule_orientation_reversed"] = True
    return oriented


def market_for_schedule_game(odds_lookup, game, max_hours=36):
    home = game.get("home_team")
    away = game.get("away_team")
    candidates = [
        (market, False)
        for market in odds_lookup.get((home, away), [])
    ]
    if bool(game.get("neutral_site")):
        candidates.extend(
            (market, True)
            for market in odds_lookup.get((away, home), [])
        )
    kickoff = parse_utc(game.get("start_date"))
    if kickoff is None:
        return None
    dated = []
    for market, reversed_orientation in candidates:
        commence = parse_utc(market.get("commence_time"))
        if commence is None:
            continue
        distance = abs((commence - kickoff).total_seconds())
        if distance <= max_hours * 3600:
            dated.append((distance, market, reversed_orientation))
    if not dated:
        return None
    _, market, reversed_orientation = min(dated, key=lambda item: item[0])
    return reverse_market_orientation(market) if reversed_orientation else market


def market_payload(market):
    if not market:
        return {
            "home_spread": None,
            "total": None,
            "bookmaker": None,
            "method": "cross_book_median_consensus",
            "spread_books": 0,
            "total_books": 0,
            "spread_outliers_removed": [],
            "total_outliers_removed": [],
            "reference_spread": None,
            "reference_total": None,
            "reference_moneyline": None,
            "moneyline_book_count": 0,
            "book_lines": [],
        }

    return {
        "home_spread": market.get("spread_home"),
        "total": market.get("total"),
        "bookmaker": market.get("bookmaker"),
        "method": "cross_book_median_consensus",
        "spread_books": market.get("spread_books", 0),
        "total_books": market.get("total_books", 0),
        "spread_outliers_removed": (
            market.get("spread_outliers_removed", [])
            or []
        ),
        "total_outliers_removed": (
            market.get("total_outliers_removed", [])
            or []
        ),
        "reference_spread": market.get("reference_spread"),
        "reference_total": market.get("reference_total"),
        "reference_moneyline": market.get("reference_moneyline"),
        "moneyline_book_count": market.get("moneyline_book_count", 0),
        "book_lines": market.get("book_lines", []),
    }


def build_fbs_fbs_projection(
    game,
    teams,
    odds_lookup,
    slope,
    hfa_data,
):
    home_name = game["home_team"]
    away_name = game["away_team"]

    home = teams[home_name]
    away = teams[away_name]

    home_rating = safe_number(home.get("power_rating"))
    away_rating = safe_number(away.get("power_rating"))

    rating_difference = home_rating - away_rating
    rating_points = rating_difference * slope
    rating_home_spread = -rating_points

    neutral = bool(game.get("neutral_site", False))

    hfa = get_team_hfa(
        home_name,
        hfa_data,
        neutral=neutral,
    )

    spread_after_hfa = rating_home_spread - hfa

    matchup = calculate_matchup_adjustment(home, away)

    model_spread = round_half(
        spread_after_hfa - matchup["total"]
    )

    model_total = calculate_total(home, away)
    win_probability = calculate_win_probability(model_spread)

    market = market_for_schedule_game(odds_lookup, game)
    market_data = market_payload(market)

    comparison = compare_to_market(
        model_spread,
        market_data["home_spread"],
        home_name,
        away_name,
    )
    tracking_eligible = is_official_tracking_game(game)
    if not tracking_eligible:
        comparison["tracking_eligible"] = False
        comparison["tracking_exclusion_reason"] = "traditional_bowl_research_only"
        comparison["bet_status"] = "RESEARCH ONLY"

    return {
        "game_id": game.get("id"),
        "week": game.get("week"),
        "start_date": game.get("start_date"),
        "neutral_site": neutral,
        "venue": game.get("venue"),
        "network": game.get("network"),
        "status": game.get("status"),
        "opponent_type": "FBS",
        "season_type": game.get("season_type", "regular"),
        "schedule_phase": game.get("schedule_phase", "regular_season"),
        "postseason_round": game.get("postseason_round"),
        "bowl_name": game.get("bowl_name"),
        "display_label": game.get("display_label"),
        "model_type": "fbs_full_model",
        "tracking_eligible": tracking_eligible,
        "diagnostic_only": not tracking_eligible,
        "tracking_exclusion_reason": (
            None if tracking_eligible else "traditional_bowl_research_only"
        ),

        "home": {
            "team": home_name,
            "conference": home.get("conference"),
            "power_rating": home_rating,
            "power_rating_rank": home.get("power_rating_rank"),
            "classification": "FBS",
        },

        "away": {
            "team": away_name,
            "conference": away.get("conference"),
            "power_rating": away_rating,
            "power_rating_rank": away.get("power_rating_rank"),
            "classification": "FBS",
        },

        "projection": {
            "home_spread": model_spread,
            "total": model_total,
            "win_probability": win_probability,
            "components": {
                "home_power_rating": round(home_rating, 3),
                "away_power_rating": round(away_rating, 3),
                "rating_difference": round(rating_difference, 3),
                "rating_points_home_edge": round(rating_points, 2),
                "rating_only_home_spread": round_half(
                    rating_home_spread
                ),
                "home_field_advantage": round(hfa, 1),
                "home_field_source": (
                    "neutral_site"
                    if neutral
                    else "team_specific_2026"
                ),
                "spread_after_home_field": round_half(
                    spread_after_hfa
                ),
                "matchup_adjustment": matchup,
                "final_home_spread": model_spread,
            },
            "base_home_spread": round_half(spread_after_hfa),
            "home_field_advantage": round(hfa, 1),
            "home_field_source": (
                "neutral_site"
                if neutral
                else "team_specific_2026"
            ),
            "matchup_adjustment": matchup,
        },

        "market": market_data,
        "comparison": comparison,

        "insights": generate_insights(
            home_name,
            away_name,
            home,
            away,
            matchup,
            model_spread,
            market_data["home_spread"],
        ),
    }


def build_fbs_fcs_projection(
    game,
    teams,
    odds_lookup,
    slope,
    hfa_data,
):
    home_name = game.get("home_team")
    away_name = game.get("away_team")

    home_is_fbs = home_name in teams
    away_is_fbs = away_name in teams

    # Exactly one side must be FBS.
    if home_is_fbs == away_is_fbs:
        return None

    fbs_is_home = home_is_fbs
    fbs_name = home_name if fbs_is_home else away_name
    fcs_name = away_name if fbs_is_home else home_name

    fbs_team = teams[fbs_name]
    fbs_rating = safe_number(fbs_team.get("power_rating"))

    neutral = bool(game.get("neutral_site", False))

    # Preserve the existing season-fallback rule:
    # FBS team-specific HFA is added only when the FBS team is the true home team.
    hfa = (
        get_team_hfa(
            fbs_name,
            hfa_data,
            neutral=False,
        )
        if fbs_is_home and not neutral
        else 0.0
    )

    fallback = fcs_fallback(
        fbs_rating,
        slope,
        hfa_points=hfa,
    )

    rating_only_home_spread = (
        -fallback["rating_only_margin"]
        if fbs_is_home
        else fallback["rating_only_margin"]
    )

    model_spread = round_half(
        -fallback["expected_margin"]
        if fbs_is_home
        else fallback["expected_margin"]
    )

    fbs_probability = fallback["probability"]

    win_probability = {
        "home": (
            fbs_probability
            if fbs_is_home
            else round(100.0 - fbs_probability, 1)
        ),
        "away": (
            round(100.0 - fbs_probability, 1)
            if fbs_is_home
            else fbs_probability
        ),
        "method": "generic_fcs_fallback",
    }

    matchup = empty_matchup_adjustment(
        "FCS fallback game; opponent-specific live matchup adjustment withheld."
    )

    market = market_for_schedule_game(odds_lookup, game)
    market_data = market_payload(market)

    comparison = compare_to_market(
        model_spread,
        market_data["home_spread"],
        home_name,
        away_name,
    )

    # The backend makes the fallback status explicit so downstream tracking
    # can exclude it even though the board can still display the market gap.
    comparison["model_type"] = "fcs_fallback"
    comparison["tracking_eligible"] = False
    comparison["bet_status"] = "UNTRACKED"

    home_data = (
        {
            "team": home_name,
            "conference": fbs_team.get("conference"),
            "power_rating": fbs_rating,
            "power_rating_rank": fbs_team.get("power_rating_rank"),
            "classification": "FBS",
        }
        if fbs_is_home
        else {
            "team": home_name,
            "conference": "FCS",
            "power_rating": None,
            "power_rating_rank": None,
            "classification": "FCS",
        }
    )

    away_data = (
        {
            "team": away_name,
            "conference": "FCS",
            "power_rating": None,
            "power_rating_rank": None,
            "classification": "FCS",
        }
        if fbs_is_home
        else {
            "team": away_name,
            "conference": fbs_team.get("conference"),
            "power_rating": fbs_rating,
            "power_rating_rank": fbs_team.get("power_rating_rank"),
            "classification": "FBS",
        }
    )

    return {
        "game_id": game.get("id"),
        "week": game.get("week"),
        "start_date": game.get("start_date"),
        "neutral_site": neutral,
        "venue": game.get("venue"),
        "network": game.get("network"),
        "status": game.get("status"),
        "opponent_type": "FCS",
        "season_type": game.get("season_type", "regular"),
        "schedule_phase": game.get("schedule_phase", "regular_season"),
        "postseason_round": game.get("postseason_round"),
        "bowl_name": game.get("bowl_name"),
        "display_label": game.get("display_label"),
        "model_type": "fcs_fallback",
        "tracking_eligible": False,

        "home": home_data,
        "away": away_data,

        "projection": {
            "home_spread": model_spread,

            # Deliberately withheld. The full total model requires both teams'
            # efficiency profiles; the FCS opponent does not have one here.
            "total": None,

            "win_probability": win_probability,

            "components": {
                "home_power_rating": (
                    round(fbs_rating, 3)
                    if fbs_is_home
                    else None
                ),
                "away_power_rating": (
                    None
                    if fbs_is_home
                    else round(fbs_rating, 3)
                ),
                "rating_difference": None,
                "rating_points_home_edge": None,
                "rating_only_home_spread": round_half(
                    rating_only_home_spread
                ),
                "home_field_advantage": round(hfa, 1),
                "home_field_source": (
                    "team_specific_2026"
                    if fbs_is_home and not neutral
                    else (
                        "neutral_site"
                        if neutral
                        else "fcs_fallback_no_fbs_home_hfa"
                    )
                ),
                "spread_after_home_field": model_spread,
                "matchup_adjustment": matchup,
                "final_home_spread": model_spread,
                "fcs_fallback": {
                    "fbs_team": fbs_name,
                    "fcs_team": fcs_name,
                    "base_margin": FCS_BASE_MARGIN,
                    "power_multiplier": FCS_POWER_MULTIPLIER,
                    "rating_only_margin_for_fbs": fallback[
                        "rating_only_margin"
                    ],
                    "expected_margin_for_fbs": fallback[
                        "expected_margin"
                    ],
                    "method": fallback["method"],
                    "opponent_specific_fcs_rating": False,
                    "model_total_withheld": True,
                },
            },

            "base_home_spread": round_half(
                rating_only_home_spread
            ),
            "home_field_advantage": round(hfa, 1),
            "home_field_source": (
                "team_specific_2026"
                if fbs_is_home and not neutral
                else (
                    "neutral_site"
                    if neutral
                    else "fcs_fallback_no_fbs_home_hfa"
                )
            ),
            "matchup_adjustment": matchup,
        },

        "market": market_data,
        "comparison": comparison,

        "insights": generate_fcs_insights(
            fbs_name,
            fcs_name,
            fbs_is_home,
            fallback,
            market_data["home_spread"],
            model_spread,
        ),
    }


def build_projections(
    teams,
    schedule,
    odds,
    calibration,
    hfa_data,
):
    print("")
    print("🧮 Building game projections...")

    projections = []
    odds_lookup = build_odds_lookup(odds)

    market_matches = 0
    comparable_matchups = 0

    slope = calibration["slope"]

    for game in schedule.get("games", []):
        projection = build_fbs_fbs_projection(
            game,
            teams,
            odds_lookup,
            slope,
            hfa_data,
        )
        projections.append(projection)

        if projection["market"]["home_spread"] is not None:
            market_matches += 1

        if projection["projection"]["matchup_adjustment"][
            "comparable_live_sample"
        ]:
            comparable_matchups += 1

    fcs_projection_count = 0
    fcs_market_matches = 0

    for game in collect_fcs_games(schedule):
        projection = build_fbs_fcs_projection(
            game,
            teams,
            odds_lookup,
            slope,
            hfa_data,
        )

        if projection is None:
            continue

        projections.append(projection)
        fcs_projection_count += 1

        if projection["market"]["home_spread"] is not None:
            market_matches += 1
            fcs_market_matches += 1

    projections.sort(
        key=lambda game: (
            game.get("week") if game.get("week") is not None else 99,
            game.get("start_date") or "",
            game.get("away", {}).get("team") or "",
            game.get("home", {}).get("team") or "",
        )
    )

    print(f"✅ Total projections built: {len(projections)}")
    print(
        f"   FBS-vs-FBS projections: "
        f"{len(projections) - fcs_projection_count}"
    )
    print(
        f"   FBS-vs-FCS fallback projections: "
        f"{fcs_projection_count}"
    )
    print(
        f"✅ Projections with market match: "
        f"{market_matches}"
    )
    print(
        f"   FBS-vs-FCS market matches: "
        f"{fcs_market_matches}"
    )
    print(
        "✅ Games with comparable live matchup samples: "
        f"{comparable_matchups}"
    )

    return projections


# =============================================================================
# SEASON PROJECTIONS
# =============================================================================

def completed_team_result(team, game):
    if game.get("status") != "completed":
        return None

    home = game.get("home_team")
    away = game.get("away_team")

    home_points = optional_number(game.get("home_points"))
    away_points = optional_number(game.get("away_points"))

    if home_points is None or away_points is None:
        return None

    if home_points == away_points:
        return None

    winner = home if home_points > away_points else away
    return 1.0 if winner == team else 0.0


def probability_distribution(probabilities):
    distribution = [1.0]

    for probability in probabilities:
        p = max(0.0, min(1.0, probability))

        next_distribution = [
            0.0
            for _ in range(len(distribution) + 1)
        ]

        for wins, current_probability in enumerate(distribution):
            next_distribution[wins] += (
                current_probability
                * (1.0 - p)
            )

            next_distribution[wins + 1] += (
                current_probability
                * p
            )

        distribution = next_distribution

    return distribution


def probability_at_least(distribution, wins):
    if wins <= 0:
        return 1.0

    if wins >= len(distribution):
        return 0.0

    return sum(distribution[wins:])


def alt_total_probabilities(distribution):
    output = {}
    max_wins = len(distribution) - 1

    for wins in range(4, max_wins + 1):
        line = wins + 0.5

        over_probability = sum(
            distribution[wins + 1:]
        )
        under_probability = 1.0 - over_probability

        output[f"{line:.1f}"] = {
            "over": round(over_probability * 100, 1),
            "under": round(under_probability * 100, 1),
        }

    return output


def build_projection_lookup(projections):
    return {
        str(game.get("game_id")): game
        for game in projections
    }


def build_season_projections(
    teams,
    schedule,
    projections,
    calibration,
    hfa_data,
):
    print("")
    print("📈 Building season win distributions...")

    game_lookup = build_projection_lookup(projections)
    slope = calibration["slope"]
    season_output = {}

    for team_name, team in teams.items():
        games = (
            schedule
            .get("team_schedules", {})
            .get(team_name, [])
        )

        if not games:
            continue

        game_probabilities = []
        schedule_projection = []

        actual_wins = 0
        actual_losses = 0

        for game in games:
            completed_result = completed_team_result(
                team_name,
                game,
            )

            hfa_used = None

            if completed_result is not None:
                probability = completed_result
                source = "completed_result"

                if probability == 1.0:
                    actual_wins += 1
                else:
                    actual_losses += 1

                model_line = None

            elif game.get("opponent_type") == "FBS":
                projection = game_lookup.get(
                    str(game.get("id"))
                )

                if projection is None:
                    continue

                if projection["home"]["team"] == team_name:
                    probability = (
                        projection["projection"][
                            "win_probability"
                        ]["home"]
                        / 100.0
                    )

                    model_line = projection[
                        "projection"
                    ]["home_spread"]
                else:
                    probability = (
                        projection["projection"][
                            "win_probability"
                        ]["away"]
                        / 100.0
                    )

                    model_line = -(
                        projection[
                            "projection"
                        ]["home_spread"]
                    )

                hfa_used = projection[
                    "projection"
                ].get("home_field_advantage")

                source = "fbs_model"

            else:
                # Use the same FCS fallback assumptions as the public FBS-v-FCS row.
                projection = game_lookup.get(
                    str(game.get("id"))
                )

                if projection is not None:
                    if projection["home"]["team"] == team_name:
                        probability = (
                            projection["projection"][
                                "win_probability"
                            ]["home"]
                            / 100.0
                        )
                        model_line = projection[
                            "projection"
                        ]["home_spread"]
                    else:
                        probability = (
                            projection["projection"][
                                "win_probability"
                            ]["away"]
                            / 100.0
                        )
                        model_line = -(
                            projection[
                                "projection"
                            ]["home_spread"]
                        )

                    hfa_used = projection[
                        "projection"
                    ].get("home_field_advantage")

                    source = "fcs_fallback"

                else:
                    neutral = bool(
                        game.get("neutral_site", False)
                    )

                    is_true_home = (
                        game.get("location") == "home"
                        and not neutral
                    )

                    hfa_used = (
                        get_team_hfa(
                            team_name,
                            hfa_data,
                            neutral=False,
                        )
                        if is_true_home
                        else 0.0
                    )

                    fallback = fcs_win_probability(
                        team.get("power_rating"),
                        slope,
                        hfa_points=hfa_used,
                    )

                    probability = (
                        fallback["probability"]
                        / 100.0
                    )

                    source = "fcs_fallback"
                    model_line = -fallback[
                        "expected_margin"
                    ]

            game_probabilities.append(probability)

            schedule_projection.append({
                "game_id": game.get("id"),
                "week": game.get("week"),
                "start_date": game.get("start_date"),
                "opponent": game.get("opponent"),
                "opponent_type": game.get("opponent_type"),
                "location": game.get("location"),
                "status": game.get("status"),
                "win_probability": round(
                    probability * 100,
                    1,
                ),
                "team_line": (
                    round_half(model_line)
                    if model_line is not None
                    else None
                ),
                "home_field_advantage_used": hfa_used,
                "probability_source": source,
            })

        if not game_probabilities:
            continue

        distribution = probability_distribution(
            game_probabilities
        )

        exact_wins = {
            str(wins): round(probability * 100, 1)
            for wins, probability
            in enumerate(distribution)
        }

        expected_wins = sum(game_probabilities)

        most_likely_wins = max(
            range(len(distribution)),
            key=lambda wins: distribution[wins],
        )

        games_count = len(game_probabilities)
        most_likely_losses = (
            games_count
            - most_likely_wins
        )

        at_least = {}

        for target in (
            6,
            8,
            9,
            10,
            11,
            12,
        ):
            at_least[str(target)] = round(
                probability_at_least(
                    distribution,
                    target,
                )
                * 100,
                1,
            )

        season_output[team_name] = {
            "team": team_name,
            "games": games_count,
            "actual_wins": actual_wins,
            "actual_losses": actual_losses,
            "expected_wins": round(expected_wins, 2),
            "expected_losses": round(
                games_count - expected_wins,
                2,
            ),
            "most_likely_record": (
                f"{most_likely_wins}-"
                f"{most_likely_losses}"
            ),
            "most_likely_wins": most_likely_wins,
            "most_likely_probability": round(
                distribution[most_likely_wins]
                * 100,
                1,
            ),
            "exact_win_distribution": exact_wins,
            "at_least": {
                "6_wins": at_least["6"],
                "8_wins": at_least["8"],
                "9_wins": at_least["9"],
                "10_wins": at_least["10"],
                "11_wins": at_least["11"],
                "12_wins": at_least["12"],
            },
            "bowl_eligible_probability": at_least["6"],
            "alt_win_totals": alt_total_probabilities(
                distribution
            ),
            "schedule": schedule_projection,
        }

    print(
        f"✅ Season projections built: "
        f"{len(season_output)} teams"
    )

    return season_output


# =============================================================================
# VALIDATION
# =============================================================================

def validate_projection_output(
    projections,
    season_projections,
):
    if len(projections) < 400:
        print("❌ Too few game projections.")
        sys.exit(1)

    if len(season_projections) < 100:
        print("❌ Too few season projections.")
        sys.exit(1)

    bad_distributions = []

    for team, data in season_projections.items():
        distribution = data.get(
            "exact_win_distribution",
            {},
        )

        total = sum(
            safe_number(value)
            for value in distribution.values()
        )

        if abs(total - 100) > 0.5:
            bad_distributions.append(
                (team, total)
            )

    if bad_distributions:
        print(
            "❌ Win distribution sanity "
            "check failed."
        )
        print(bad_distributions[:10])
        sys.exit(1)

    bad_fcs_rows = []

    for game in projections:
        if game.get("model_type") != "fcs_fallback":
            continue

        levels = {
            game.get("home", {}).get("classification"),
            game.get("away", {}).get("classification"),
        }

        if levels != {"FBS", "FCS"}:
            bad_fcs_rows.append(
                game.get("game_id")
            )

    if bad_fcs_rows:
        print(
            "❌ FCS fallback classification "
            "sanity check failed."
        )
        print(bad_fcs_rows[:10])
        sys.exit(1)

    print("✅ Projection sanity checks passed")


# =============================================================================
# SAVE
# =============================================================================

def save_json(path, data):
    os.makedirs(
        os.path.dirname(path),
        exist_ok=True,
    )

    temp = path + ".tmp"

    with open(
        temp,
        "w",
        encoding="utf-8",
    ) as file:
        json.dump(
            data,
            file,
            separators=(",", ":"),
            ensure_ascii=False,
        )

    with open(
        temp,
        "r",
        encoding="utf-8",
    ) as file:
        json.load(file)

    os.replace(temp, path)

    print(
        f"💾 Saved {path} "
        f"({os.path.getsize(path) / 1024:.1f} KB)"
    )


# =============================================================================
# MAIN
# =============================================================================

def main():
    print("=" * 70)
    print("🏈 CFB ANALYTICS — PROJECTION ENGINE")
    print("=" * 70)
    print(f"Season: {YEAR}")

    metrics_data, teams = load_metrics()

    valid_teams = set(teams.keys())
    fbs_lookup = build_team_lookup(valid_teams)

    hfa_data = load_hfa(valid_teams)
    calibration = calculate_rating_scale(teams)

    # IMPORTANT:
    # Schedule must exist BEFORE odds matching so the resolver knows every
    # scheduled FCS opponent and can choose the longest true school match.
    use_cached_schedule = (
        str(
            os.environ.get(
                "USE_CACHED_SCHEDULE",
                "",
            )
        )
        .strip()
        .lower()
        in {
            "1",
            "true",
            "yes",
            "on",
        }
    )

    if use_cached_schedule:
        schedule = load_cached_schedule()
    else:
        schedule = fetch_schedule(
            valid_teams,
            fbs_lookup,
        )
        schedule = apply_postseason_registry(schedule)

    verify_known_schedule_errors(schedule)

    if not use_cached_schedule:
        save_json(
            SCHEDULE_PATH,
            schedule,
        )

    fcs_lookup = build_fcs_lookup(schedule)

    print("")
    print(
        f"🏷️ Scheduled FCS opponent names loaded: "
        f"{len(fcs_lookup)}"
    )

    odds = fetch_odds(
        valid_teams,
        fbs_lookup,
        fcs_lookup,
    )

    # The provider switches to in-game markets after kickoff. Those prices
    # must never overwrite the public pregame comparison or tracked side.
    odds = freeze_started_markets(
        odds,
        schedule,
        load_frozen_pregame_markets(),
    )

    # Never replace a working public board with an empty provider response.
    # An empty pull can mean an exhausted quota, an invalid key, provider
    # downtime, or temporary coverage loss. Fail before writing odds or
    # projections so GitHub Actions leaves the last known-good pair intact.
    odds_games = odds.get("games", []) if isinstance(odds, dict) else []
    matched_games = (
        odds.get("meta", {}).get("matched_games", 0)
        if isinstance(odds, dict)
        else 0
    )

    if not odds_games or int(matched_games or 0) <= 0:
        print(
            "❌ Odds refresh returned no usable matched games. "
            "Preserving the existing odds.json and projections.json."
        )
        sys.exit(1)

    save_json(
        ODDS_PATH,
        odds,
    )

    projections = build_projections(
        teams,
        schedule,
        odds,
        calibration,
        hfa_data,
    )

    season_projections = build_season_projections(
        teams,
        schedule,
        projections,
        calibration,
        hfa_data,
    )

    validate_projection_output(
        projections,
        season_projections,
    )

    hfa_meta = (
        hfa_data.get(
            "meta",
            {},
        )
        or {}
    )

    fcs_projection_count = sum(
        1
        for game in projections
        if game.get("model_type") == "fcs_fallback"
    )

    output = {
        "meta": {
            "year": YEAR,
            "generated": datetime.now().isoformat(),
            "games": len(projections),
            "fbs_fbs_games": (
                len(projections)
                - fcs_projection_count
            ),
            "fbs_fcs_fallback_games": fcs_projection_count,
            "teams_with_season_projection": len(
                season_projections
            ),
            "version": "3.4-fcs-fallback-board",
            "postseason_tracking_policy": {
                "conference_championships": "official_record",
                "cfp": "official_record",
                "traditional_bowls": "research_only_excluded_from_record",
            },
            "calibration": calibration,

            "market": {
                "method": "cross_book_median_consensus",
                "participant_matching": (
                    "longest_known_school_match_"
                    "fbs_plus_scheduled_fcs"
                ),
                "spread_outlier_distance":
                    MARKET_SPREAD_OUTLIER_DISTANCE,
                "total_outlier_distance":
                    MARKET_TOTAL_OUTLIER_DISTANCE,
                "minimum_books_for_filtering":
                    MARKET_MIN_BOOKS_FOR_FILTERING,
            },

            "home_field_advantage": {
                "type": "team_specific",
                "source": HFA_PATH,
                "version": hfa_meta.get("version"),
                "default": safe_number(
                    hfa_meta.get("default_hfa"),
                    2.0,
                ),
                "minimum": safe_number(
                    hfa_meta.get("minimum_hfa"),
                    1.0,
                ),
                "maximum": safe_number(
                    hfa_meta.get("maximum_hfa"),
                    3.5,
                ),
                "neutral_site": safe_number(
                    hfa_meta.get("neutral_site_hfa"),
                    0.0,
                ),
                "situational_modifiers_included": False,
            },

            "max_matchup_adjustment":
                MAX_MATCHUP_ADJUSTMENT,

            "win_probability_std_dev":
                WIN_PROB_STD_DEV,

            "fcs_model": {
                "public_board_enabled": True,
                "opponent_specific_fcs_rating": False,
                "model_total_published": False,
                "tracking_eligible": False,
                "base_margin": FCS_BASE_MARGIN,
                "power_multiplier": FCS_POWER_MULTIPLIER,
                "minimum_win_probability":
                    FCS_MIN_WIN_PROB * 100,
                "maximum_win_probability":
                    FCS_MAX_WIN_PROB * 100,
                "home_hfa_rule": (
                    "FBS team-specific HFA is added only "
                    "when the FBS team is the true home team; "
                    "neutral/away receives 0.0."
                ),
                "note": (
                    "Generic fallback is used for FBS-v-FCS "
                    "fair spreads and win probability. "
                    "No opponent-specific FCS power rating or "
                    "model total is claimed."
                ),
            },

            "live_matchup_rules": {
                "minimum_plays": MIN_LIVE_PLAYS,
                "minimum_pass_plays":
                    MIN_LIVE_PASS_PLAYS,
                "minimum_rush_plays":
                    MIN_LIVE_RUSH_PLAYS,
                "requires_both_teams": True,
            },

            "metrics_through_week": (
                metrics_data
                .get("meta", {})
                .get("through_week")
            ),
        },

        "games": projections,
        "season_projections": season_projections,
    }

    save_json(
        PROJECTIONS_PATH,
        output,
    )

    print("")
    print("=" * 70)
    print("🎉 PROJECTION BUILD COMPLETE")
    print("=" * 70)
    print(
        f"FBS-vs-FBS projections: "
        f"{len(projections) - fcs_projection_count}"
    )
    print(
        f"FBS-vs-FCS fallback projections: "
        f"{fcs_projection_count}"
    )
    print(
        f"Total board projections: "
        f"{len(projections)}"
    )
    print(
        f"Season projections: "
        f"{len(season_projections)} teams"
    )


if __name__ == "__main__":
    main()
