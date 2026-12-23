#!/usr/bin/env python3
"""Build the public THI CBB projection board from validated research artifacts."""

from __future__ import annotations

import argparse
import json
import math
import statistics
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from scripts.build_cbb_venue_audit import apply_overrides
except ModuleNotFoundError:
    from build_cbb_venue_audit import apply_overrides


ROOT = Path(__file__).resolve().parents[1]
VERSION = "thi-cbb-projection-board-v0.5"
SETTLED_MIN_GAMES = 6
SPREAD_SIGNAL_EDGE = 5.0
MINIMUM_SIGNAL_BOOKS = 3
STANDARDIZED_FEATURE_CLIP = 3.0
EIGHTY_PERCENT_Z = 1.281551565545


def finite(value: Any) -> float | None:
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def clip(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def predict(features: dict[str, float], model: dict[str, Any]) -> float:
    value = float(model["coefficients"][0])
    for coefficient, name in zip(model["coefficients"][1:], model["feature_names"]):
        feature = features.get(name, float(model["means"][name]))
        standardized = clip(
            (feature - float(model["means"][name])) / float(model["scales"][name]),
            -STANDARDIZED_FEATURE_CLIP,
            STANDARDIZED_FEATURE_CLIP,
        )
        value += float(coefficient) * standardized
    return value


def model_home_court_points(model: dict[str, Any]) -> float:
    names = model.get("feature_names") or []
    if "home_court" not in names: return 0.0
    index = names.index("home_court")
    scale = finite((model.get("scales") or {}).get("home_court")) or 1.0
    coefficient = finite((model.get("coefficients") or [])[index + 1])
    return coefficient / scale if coefficient is not None else 0.0


def feature_contributions(
    features: dict[str, float],
    model: dict[str, Any],
    limit: int = 6,
    excluded: set[str] | None = None,
) -> list[dict[str, Any]]:
    excluded = excluded or set()
    rows = []
    for coefficient, name in zip(model["coefficients"][1:], model["feature_names"]):
        if name in excluded:
            continue
        feature = features.get(name, float(model["means"][name]))
        standardized = clip(
            (feature - float(model["means"][name])) / float(model["scales"][name]),
            -STANDARDIZED_FEATURE_CLIP,
            STANDARDIZED_FEATURE_CLIP,
        )
        points = float(coefficient) * standardized
        rows.append({"feature": name, "value": round(feature, 3), "margin_points": round(points, 2)})
    rows.sort(key=lambda row: (-abs(row["margin_points"]), row["feature"]))
    return rows[:limit]


def personnel_features(home: dict[str, Any], away: dict[str, Any], early_weight: float) -> dict[str, float]:
    hr, ar = (home.get("personnel") or {}).get("recruiting") or {}, (away.get("personnel") or {}).get("recruiting") or {}
    ht, at = (home.get("personnel") or {}).get("transfers") or {}, (away.get("personnel") or {}).get("transfers") or {}

    def value(block: dict[str, Any], key: str) -> float:
        return finite(block.get(key)) or 0.0

    return {
        "personnel_recruit_rating": early_weight * (value(hr, "team_rating") - value(ar, "team_rating")),
        "personnel_transfer_minutes": early_weight * (math.log1p(value(ht, "prior_minutes")) - math.log1p(value(at, "prior_minutes"))),
        "personnel_transfer_points": early_weight * (math.log1p(value(ht, "prior_points")) - math.log1p(value(at, "prior_points"))),
        "personnel_transfer_rating": early_weight * (value(ht, "mean_incoming_rating") - value(at, "mean_incoming_rating")),
        "personnel_recruit_count": early_weight * (value(hr, "class_player_count") - value(ar, "class_player_count")),
        "personnel_transfer_count": early_weight * (value(ht, "incoming_count") - value(at, "incoming_count")),
    }


def team_state(profile: dict[str, Any], prior: dict[str, Any], league_tempo: float) -> dict[str, Any]:
    games = int((profile.get("record") or {}).get("games") or 0)
    current = profile.get("current_efficiency") or {}
    adjusted = current.get("adjusted") or {}
    current_ready = bool(profile.get("sample_ready")) and finite(adjusted.get("offense")) is not None and finite(adjusted.get("defense")) is not None
    current_factors = profile.get("four_factors") or {}
    prior_factors = prior.get("prior_four_factors") or {}
    factor_weight = games / (games + 5.0) if current_ready else 0.0
    prior_tempo = finite(prior.get("prior_tempo")) or league_tempo
    observed_tempo = finite(current.get("pace_per_40"))
    returning = clip((finite(prior.get("returning_minutes_pct")) or 0.0) / 100.0, 0.0, 1.0)
    tempo_prior_weight = 3.0 + 4.0 * returning
    tempo = (
        (tempo_prior_weight * prior_tempo + games * observed_tempo) / (tempo_prior_weight + games)
        if games > 0 and observed_tempo is not None
        else prior_tempo
    )
    baselines = {"effective_fg_pct": 50.0, "turnover_pct": 20.0, "offensive_rebound_pct": 30.0, "free_throw_rate": 30.0}

    def blended_factor(side: str, key: str) -> float:
        baseline = baselines[key]
        prior_value = finite((prior_factors.get(side) or {}).get(key))
        current_value = finite((current_factors.get(side) or {}).get(key))
        prior_value = baseline if prior_value is None else prior_value
        if current_value is None:
            return prior_value
        return (1.0 - factor_weight) * prior_value + factor_weight * current_value

    return {
        "team_id": profile.get("team_id"),
        "team": profile.get("team"),
        "games": games,
        "offense": finite(adjusted.get("offense")) if current_ready else finite(prior.get("prior_offense")),
        "defense": finite(adjusted.get("defense")) if current_ready else finite(prior.get("prior_defense")),
        "tempo": tempo,
        "rating_source": "current_adjusted" if current_ready else "preseason_prior",
        "factors": {
            side: {key: blended_factor(side, key) for key in baselines}
            for side in ("offense", "defense")
        },
        "factor_source": "neutral_prior_blended_with_current" if current_ready else "neutral_preseason_prior",
        "personnel": prior.get("personnel") or {},
    }


def matchup_features(game: dict[str, Any], home: dict[str, Any], away: dict[str, Any], league_efficiency: float) -> dict[str, float]:
    pace = 2.0 / ((1.0 / max(home["tempo"], 1.0)) + (1.0 / max(away["tempo"], 1.0)))
    home_eff = clip(home["offense"] + away["defense"] - league_efficiency, 70.0, 145.0)
    away_eff = clip(away["offense"] + home["defense"] - league_efficiency, 70.0, 145.0)
    raw_home = pace * home_eff / 100.0
    raw_away = pace * away_eff / 100.0
    raw_margin = raw_home - raw_away
    minimum_games = min(home["games"], away["games"])
    early_weight = 1.0 / (1.0 + minimum_games)
    home_court = 0.0 if game.get("neutral_site") else 1.0

    baselines = {"effective_fg_pct": 50.0, "turnover_pct": 20.0, "offensive_rebound_pct": 30.0, "free_throw_rate": 30.0}

    def expected_factor(offense: dict[str, Any], defense: dict[str, Any], key: str) -> float:
        baseline = baselines[key]
        return float(offense["factors"]["offense"][key]) + float(defense["factors"]["defense"][key]) - baseline

    home_efg = expected_factor(home, away, "effective_fg_pct")
    away_efg = expected_factor(away, home, "effective_fg_pct")
    home_tov = expected_factor(home, away, "turnover_pct")
    away_tov = expected_factor(away, home, "turnover_pct")
    home_orb = expected_factor(home, away, "offensive_rebound_pct")
    away_orb = expected_factor(away, home, "offensive_rebound_pct")
    home_ftr = expected_factor(home, away, "free_throw_rate")
    away_ftr = expected_factor(away, home, "free_throw_rate")

    features = {
        "raw_margin": raw_margin,
        "raw_margin_curve": raw_margin * abs(raw_margin),
        "raw_total": raw_home + raw_away,
        "home_court": home_court,
        "experience_diff": math.log1p(home["games"]) - math.log1p(away["games"]),
        "experience_sum": math.log1p(home["games"]) + math.log1p(away["games"]),
        "early_strength_margin": raw_margin * early_weight,
        "early_home": home_court * early_weight,
        "nonconference_home": home_court * (0.0 if game.get("conference_game") else 1.0),
        "projected_pace": pace,
        "efg_edge": home_efg - away_efg,
        "turnover_edge": away_tov - home_tov,
        "rebound_edge": home_orb - away_orb,
        "free_throw_edge": home_ftr - away_ftr,
        "combined_efg": home_efg + away_efg,
        "combined_turnover": home_tov + away_tov,
        "home_expected_efg": home_efg,
        "away_expected_efg": away_efg,
        "home_expected_turnover": home_tov,
        "away_expected_turnover": away_tov,
        "home_expected_rebound": home_orb,
        "away_expected_rebound": away_orb,
        "home_expected_free_throw": home_ftr,
        "away_expected_free_throw": away_ftr,
    }
    features.update(personnel_features(home, away, early_weight))
    return features


def sample_state(minimum_games: int) -> str:
    if minimum_games == 0:
        return "preseason"
    if minimum_games <= 2:
        return "early_sample"
    if minimum_games <= 5:
        return "developing_sample"
    return "tracked_sample"


def spread_signal_tier(edge: float | None) -> str:
    if edge is None:
        return "no_line"
    absolute = abs(edge)
    if absolute <= 2.5:
        return "aligned"
    if absolute <= 5.0:
        return "small"
    if absolute <= 7.0:
        return "play"
    if absolute <= 10.0:
        return "material"
    return "outlier"


def total_research_tier(edge: float | None) -> str:
    if edge is None or abs(edge) < 4.0:
        return "none"
    return "watch" if abs(edge) < 7.0 else "play_threshold"


def build_board(
    games_payload: dict[str, Any],
    profiles_payload: dict[str, Any],
    priors_payload: dict[str, Any],
    model_card: dict[str, Any],
    existing_payload: dict[str, Any] | None = None,
    home_court_payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    built_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    model_version = model_card.get("meta", {}).get("model_version")
    if model_version != "thi-cbb-walk-forward-v0.6-research":
        raise RuntimeError("projection board requires thi-cbb-walk-forward-v0.6-research")
    if priors_payload.get("meta", {}).get("model_version") != model_version:
        raise RuntimeError("current priors and model card versions do not match")

    priors = {str(row.get("team_id")): row for row in priors_payload.get("teams") or []}
    profiles = {str(row.get("team_id")): row for row in profiles_payload.get("teams") or []}
    tempos = [finite(row.get("prior_tempo")) for row in priors.values()]
    tempos = [value for value in tempos if value is not None]
    league_tempo = statistics.median(tempos) if tempos else 68.0
    efficiencies = [finite(row.get(key)) for row in priors.values() for key in ("prior_offense", "prior_defense")]
    efficiencies = [value for value in efficiencies if value is not None]
    league_efficiency = statistics.median(efficiencies) if efficiencies else 100.0
    margin_model = model_card["models"]["margin"]
    total_model = model_card["models"]["total"]
    residual_sd = float(model_card["models"]["margin_residual_sd"])
    total_residual_sd = finite(model_card["models"].get("total_residual_sd"))
    if total_residual_sd is None:
        total_residual_sd = finite((model_card.get("evaluation") or {}).get("out_of_time_test", {}).get("total_rmse")) or 14.0
    learned_national_hca = model_home_court_points(margin_model)
    hca_rows = {str(row.get("team_id")): row for row in (home_court_payload or {}).get("teams") or []}
    hca_national = finite((home_court_payload or {}).get("meta", {}).get("national_points"))
    output = []
    existing = {
        str(row.get("game_id")): row
        for row in (existing_payload or {}).get("games") or []
        if isinstance(row, dict) and row.get("projection")
    }
    seen: set[str] = set()

    for game in games_payload.get("games") or []:
        game_id = str(game.get("game_id"))
        seen.add(game_id)
        status = str(game.get("status") or "").lower().replace("_", "")
        if status != "scheduled":
            frozen = existing.get(game_id)
            if frozen:
                output.append({
                    **frozen,
                    **game,
                    "market": frozen.get("market"),
                    "closing_market": (
                        (frozen.get("closing_market") or game.get("market"))
                        if status in {"final", "completed", "complete"} else None
                    ),
                    "projection": frozen["projection"],
                })
            continue
        home_id = str((game.get("home") or {}).get("team_id"))
        away_id = str((game.get("away") or {}).get("team_id"))
        if home_id not in profiles or away_id not in profiles or home_id not in priors or away_id not in priors:
            continue
        home = team_state(profiles[home_id], priors[home_id], league_tempo)
        away = team_state(profiles[away_id], priors[away_id], league_tempo)
        if home["offense"] is None or home["defense"] is None or away["offense"] is None or away["defense"] is None:
            continue
        features = matchup_features(game, home, away, league_efficiency)
        margin = predict(features, margin_model)
        home_court = hca_rows.get(home_id) or {}
        team_hca = finite(home_court.get("home_court_points"))
        applied_hca = 0.0 if game.get("neutral_site") else (team_hca if team_hca is not None else hca_national if hca_national is not None else learned_national_hca)
        hca_adjustment = 0.0 if game.get("neutral_site") else applied_hca - learned_national_hca
        margin += hca_adjustment
        total = predict(features, total_model)
        home_points = (total + margin) / 2.0
        away_points = (total - margin) / 2.0
        probability = clip(0.5 * (1.0 + math.erf((margin / max(residual_sd, 1.0)) / math.sqrt(2.0))), 0.001, 0.999)
        margin_half_width = EIGHTY_PERCENT_Z * residual_sd
        total_half_width = EIGHTY_PERCENT_Z * total_residual_sd
        score_half_width = EIGHTY_PERCENT_Z * math.sqrt(residual_sd ** 2 + total_residual_sd ** 2) / 2.0
        minimum_games = min(home["games"], away["games"])
        state = sample_state(minimum_games)
        market = game.get("market") or {}
        market_spread = finite(market.get("consensus_home_spread"))
        edge = margin + market_spread if market_spread is not None else None
        market_total = finite(market.get("consensus_total"))
        total_edge = total - market_total if market_total is not None else None
        book_count = int(market.get("book_count") or 0)
        market_coverage_state = "consensus" if book_count >= MINIMUM_SIGNAL_BOOKS else "isolated" if market_spread is not None else "no_line"
        signal_eligible = state == "tracked_sample" and edge is not None and abs(edge) >= SPREAD_SIGNAL_EDGE and book_count >= MINIMUM_SIGNAL_BOOKS
        home_quality = home["offense"] - home["defense"]
        away_quality = away["offense"] - away["defense"]
        watchability = round(clip(62.0 - abs(margin) * 2.0 + max(0.0, (home_quality + away_quality) / 2.0), 1.0, 99.0))
        output.append({
            **game,
            "projection": {
                "model_version": model_version,
                # This is the prospective projection-build time. Once a game
                # leaves scheduled status the existing projection object is
                # retained, so this becomes its auditable pregame freeze time.
                "generated_at_utc": built_at,
                "home_points": round(home_points, 1),
                "away_points": round(away_points, 1),
                "home_margin": round(margin, 1),
                "total": round(total, 1),
                "home_win_probability": round(100 * probability, 1),
                "projected_possessions": round(features["projected_pace"], 1),
                "prediction_interval_80": {
                    "home_margin_low": round(margin - margin_half_width, 1),
                    "home_margin_high": round(margin + margin_half_width, 1),
                    "total_low": round(max(0.0, total - total_half_width), 1),
                    "total_high": round(total + total_half_width, 1),
                    "home_points_low": round(max(0.0, home_points - score_half_width), 1),
                    "home_points_high": round(home_points + score_half_width, 1),
                    "away_points_low": round(max(0.0, away_points - score_half_width), 1),
                    "away_points_high": round(away_points + score_half_width, 1),
                    "method": "empirical_training_residuals",
                },
                "sample_state": state,
                "model_input_label": "prior_based" if state == "preseason" else state,
                "minimum_team_games": minimum_games,
                "home_rating_source": home["rating_source"],
                "away_rating_source": away["rating_source"],
                "spread_signal_eligible": signal_eligible,
                "market_coverage_state": market_coverage_state,
                "spread_edge": round(edge, 1) if edge is not None else None,
                "spread_signal_tier": spread_signal_tier(edge),
                "signal_confidence": "developing" if signal_eligible else "research",
                "totals_signal_eligible": False,
                "total_edge": round(total_edge, 1) if total_edge is not None else None,
                "total_research_tier": total_research_tier(total_edge),
                "watchability_score": watchability,
                "game_classification": "conference" if game.get("conference_game") else "nonconference",
                "matchup_context": {
                    "home": {"offense": round(home["offense"], 2), "defense": round(home["defense"], 2), "tempo": round(home["tempo"], 2), "games": home["games"], "rating_source": home["rating_source"]},
                    "away": {"offense": round(away["offense"], 2), "defense": round(away["defense"], 2), "tempo": round(away["tempo"], 2), "games": away["games"], "rating_source": away["rating_source"]},
                    "four_factor_matchup": {
                        "home": {"effective_fg_pct": round(features["home_expected_efg"], 2), "turnover_pct": round(features["home_expected_turnover"], 2), "offensive_rebound_pct": round(features["home_expected_rebound"], 2), "free_throw_rate": round(features["home_expected_free_throw"], 2)},
                        "away": {"effective_fg_pct": round(features["away_expected_efg"], 2), "turnover_pct": round(features["away_expected_turnover"], 2), "offensive_rebound_pct": round(features["away_expected_rebound"], 2), "free_throw_rate": round(features["away_expected_free_throw"], 2)},
                        "home_source": home["factor_source"],
                        "away_source": away["factor_source"],
                    },
                    "home_court": {
                        "points": round(applied_hca, 2),
                        "baseline_replaced": round(learned_national_hca, 2),
                        "margin_adjustment": round(hca_adjustment, 2),
                        "source": "neutral_site" if game.get("neutral_site") else "team_specific_regularized" if team_hca is not None else "national_fallback",
                        "evidence_state": "neutral_site" if game.get("neutral_site") else home_court.get("evidence_state") if team_hca is not None else "fallback",
                        "tier": "neutral" if game.get("neutral_site") else home_court.get("tier") if team_hca is not None else "national",
                    },
                    # A neutral floor still differs from the average campus game
                    # used to center the fitted model. That counterfactual belongs
                    # in the prediction, but rendering it as an "early home" or
                    # "nonconference home" edge is misleading. Neutral-site
                    # explanations therefore suppress every home-context row.
                    "margin_drivers": (
                        ([{"feature":"team_home_court_adjustment","value":round(applied_hca,3),"margin_points":round(hca_adjustment,2)}] if abs(hca_adjustment) >= .01 else [])
                        + feature_contributions(
                            features,
                            margin_model,
                            excluded={"home_court", "early_home", "nonconference_home"} if game.get("neutral_site") else set(),
                        )
                    ),
                },
            },
        })

    for game_id, frozen in existing.items():
        frozen_status = str(frozen.get("status") or "").lower().replace("_", "")
        if game_id not in seen and frozen_status in {"final", "completed", "complete"}:
            output.append(frozen)

    output.sort(key=lambda row: (str(row.get("start_date") or ""), str(row.get("game_id") or "")))
    status_counts = {
        "upcoming": sum(str(row.get("status") or "").lower().replace("_", "") == "scheduled" for row in output),
        "live": sum(str(row.get("status") or "").lower().replace("_", "") in {"live", "inprogress", "halftime"} for row in output),
        "final": sum(str(row.get("status") or "").lower().replace("_", "") in {"final", "completed", "complete"} for row in output),
    }

    game_board_meta = games_payload.get("meta") or {}
    return {
        "meta": {
            "version": VERSION,
            "model_version": model_version,
            "season": game_board_meta.get("season"),
            "score_pulse_generated_at_utc": (
                game_board_meta.get("score_pulse_generated_at_utc") or game_board_meta.get("generated_at_utc")
            ),
            "generated_at_utc": built_at,
            "game_count": len(output),
            "status_counts": status_counts,
            "settled_minimum_games": SETTLED_MIN_GAMES,
            "spread_signal_minimum_edge": SPREAD_SIGNAL_EDGE,
            "minimum_books_for_signal": MINIMUM_SIGNAL_BOOKS,
            "spread_signal_policy": "Only tracked-sample games with at least a five-point model-versus-market disagreement and a consensus from three or more books are eligible.",
            "totals_signal_policy": "Withheld until totals validation clears its independent promotion gate.",
            "projection_state": "research projections; sample-gated spread signals",
            "four_factor_method": "Neutral preseason Four Factor baselines blend toward chronological current-season offense and defense observations.",
            "home_court_method": "Program-specific five-season regularized conference-game estimates replace the model's national campus coefficient; neutral-site games receive zero.",
            "inference_standardized_feature_clip": STANDARDIZED_FEATURE_CLIP,
            "prediction_interval_policy": "80% ranges use the fitted training residual distributions for margin and total. They communicate model uncertainty and are not betting thresholds.",
        },
        "games": output,
    }


def atomic_write(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False, encoding="utf-8") as handle:
        json.dump(payload, handle, separators=(",", ":"), allow_nan=False)
        handle.write("\n")
        temporary = Path(handle.name)
    temporary.replace(path)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--games", type=Path, default=ROOT / "data" / "cbb" / "game_board.json")
    parser.add_argument("--profiles", type=Path, default=ROOT / "data" / "cbb" / "team_profiles.json")
    parser.add_argument("--priors", type=Path, default=ROOT / "data" / "cbb" / "model" / "current_priors.json")
    parser.add_argument("--model-card", type=Path, default=ROOT / "data" / "cbb" / "model" / "model_card.json")
    parser.add_argument("--home-court", type=Path, default=ROOT / "data" / "cbb" / "home_court_advantage.json")
    parser.add_argument("--venue-overrides", type=Path, default=ROOT / "data" / "cbb" / "venue_overrides.json")
    parser.add_argument("--output", type=Path, default=ROOT / "data" / "cbb" / "projection_board.json")
    args = parser.parse_args()
    existing_payload = json.loads(args.output.read_text()) if args.output.exists() else None
    games_payload = json.loads(args.games.read_text())
    if args.venue_overrides.exists():
        games_payload = apply_overrides(games_payload, json.loads(args.venue_overrides.read_text()))
    payload = build_board(
        games_payload,
        json.loads(args.profiles.read_text()),
        json.loads(args.priors.read_text()),
        json.loads(args.model_card.read_text()),
        existing_payload,
        json.loads(args.home_court.read_text()) if args.home_court.exists() else None,
    )
    atomic_write(args.output, payload)
    print(f"{VERSION}: {payload['meta']['game_count']} frozen and upcoming games")


if __name__ == "__main__":
    main()
