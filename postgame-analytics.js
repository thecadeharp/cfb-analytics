(() => {
  "use strict";

  const DATA_URL = "./data/postgame_analytics.json";
  const SETTLED_URL = "./data/reports/settled_results.json";
  const SIGNAL_URL = "./data/reports/signal_report.json";
  const CLV_URL = "./data/reports/clv_report.json";
  const TRACKING_LINE_OVERRIDES = Object.freeze({
    "401866459": Object.freeze({
      snapshot_home_spread: -4.5,
      market_book: "BetRivers",
      market_captured_at_utc: "2026-11-08T13:16:03Z",
      preferred_side: "Bowling Green",
      ats_result: "W",
      result_margin: 0.5,
      reason: "Verified pregame Bowling Green -4.5 (-117) was available at BetRivers.",
    }),
  });
  const STYLE_ID = "hammer-postgame-analytics-styles";
  const PANEL_ID = "hammer-postgame-analysis";
  const SCORECARD_ID = "hammer-performance-scorecard";

  let payload = { meta: {}, games: {} };
  let settledByGame = new Map();
  let settledDisplayByGame = new Map();
  let signalReport = { signals: {} };
  let selectedGameId = null;
  let trackingWeek = "LATEST";
  let observer = null;
  let dataLoaded = false;
  let loadPromise = null;

  function hasValue(value) {
    return value !== null && value !== undefined && Number.isFinite(Number(value));
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function canonical(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/&/g, "and")
      .replace(/[^a-z0-9]+/g, "")
      .trim();
  }

  function resultTimestamp(value) {
    const parsed = Date.parse(String(value || ""));
    return Number.isFinite(parsed) ? parsed : null;
  }

  function finalDisplayResult(gameRows) {
    const ordered = [...gameRows].sort((a, b) =>
      String(a?.captured_at_utc || "").localeCompare(String(b?.captured_at_utc || ""))
    );
    const pregame = ordered.filter(row => {
      const captured = resultTimestamp(row?.captured_at_utc);
      const kickoff = resultTimestamp(row?.start_date);
      return captured !== null && kickoff !== null && captured <= kickoff;
    });
    const lastPregame = pregame[pregame.length - 1] || null;
    const official = { ...(lastPregame || ordered[0] || {}) };
    if (!lastPregame) {
      official.public_home_spread = null;
      official.model_home_spread = null;
      official.snapshot_home_spread = null;
      official.closing_home_spread = null;
      official.pregame_closing_source = "unavailable";
      return official;
    }
    const capturedClose = [...ordered].reverse().find(row => {
      if (!hasValue(row?.closing_home_spread)) return false;
      const captured = resultTimestamp(row?.closing_captured_at_utc);
      const kickoff = resultTimestamp(row?.start_date);
      return captured !== null && kickoff !== null && captured <= kickoff;
    });
    official.closing_home_spread = capturedClose?.closing_home_spread ?? lastPregame.snapshot_home_spread ?? null;
    official.pregame_closing_source = capturedClose
      ? "near_kickoff_capture"
      : hasValue(official.snapshot_home_spread)
        ? "last_verified_pregame_snapshot"
        : "unavailable";
    const tracked = pregame.find(row =>
      row?.tracking_eligible !== false
      && row?.preferred_side
      && hasValue(row?.snapshot_home_spread)
    );
    if (tracked) {
      official.preferred_side = tracked.preferred_side;
      official.snapshot_home_spread = tracked.snapshot_home_spread;
      official.snapshot_bookmaker = tracked.snapshot_bookmaker;
      official.snapshot_spread_price = tracked.snapshot_spread_price;
      official.ats_result = tracked.ats_result;
      official.signal = tracked.signal;
      official.clv_points = tracked.clv_points;
      official.tracking_eligible = tracked.tracking_eligible;
      official.tracked_captured_at_utc = tracked.captured_at_utc;
      official.tracking_locked = true;
    }
    return official;
  }

  function officialTrackingResult(gameRows, gameId) {
    const ordered = [...gameRows].sort((a, b) =>
      String(a?.captured_at_utc || "").localeCompare(String(b?.captured_at_utc || ""))
    );
    const pregame = ordered.filter(row => {
      const captured = resultTimestamp(row?.captured_at_utc);
      const kickoff = resultTimestamp(row?.start_date);
      return captured !== null && kickoff !== null && captured <= kickoff;
    });
    const eligible = pregame.length ? pregame : ordered;
    const firstTracked = eligible.find(row =>
      row?.tracking_eligible !== false
      && row?.preferred_side
      && hasValue(row?.snapshot_home_spread)
    );
    const selected = { ...(firstTracked || eligible[0]) };
    const override = TRACKING_LINE_OVERRIDES[String(gameId || selected.game_key || "")];
    return override ? { ...selected, ...override, tracking_override: true } : selected;
  }

  function format(value, digits = 3, suffix = "") {
    if (!hasValue(value)) return "—";
    return `${Number(value).toFixed(digits)}${suffix}`;
  }

  function formatSigned(value, digits = 3, suffix = "") {
    if (!hasValue(value)) return "—";
    const numeric = Number(value);
    return `${numeric > 0 ? "+" : ""}${numeric.toFixed(digits)}${suffix}`;
  }

  function installStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .hammer-postgame-available {
        display:inline-flex; align-items:center; gap:5px; margin-top:6px;
        padding:4px 7px; border:1px solid #b9a2b7; border-radius:999px;
        background:#f7f1f6; color:#76526f; font-family:var(--mono);
        font-size:7px; font-weight:800; letter-spacing:.55px; text-transform:uppercase;
      }
      #${SCORECARD_ID} { margin:14px 0; }
      #${SCORECARD_ID} .perf-shell { border:1px solid var(--border); border-radius:13px; background:var(--surface); overflow:hidden; }
      #${SCORECARD_ID} .perf-header { display:flex; justify-content:space-between; gap:14px; align-items:flex-start; padding:15px 17px; border-bottom:1px solid var(--border); }
      #${SCORECARD_ID} .perf-kicker { color:#76526f; font-family:var(--mono); font-size:10px; font-weight:800; letter-spacing:1px; text-transform:uppercase; }
      #${SCORECARD_ID} .perf-title { margin-top:5px; font-size:22px; font-weight:850; }
      #${SCORECARD_ID} .perf-note { max-width:620px; color:var(--muted); font-size:11px; line-height:1.55; text-align:right; }
      #${SCORECARD_ID} .perf-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; padding:12px; }
      #${SCORECARD_ID} .perf-stat { padding:11px 12px; border:1px solid var(--border); border-radius:9px; background:#fbfbfa; }
      #${SCORECARD_ID} .perf-label { color:var(--muted); font-family:var(--mono); font-size:9px; font-weight:800; letter-spacing:.65px; text-transform:uppercase; }
      #${SCORECARD_ID} .perf-value { margin-top:6px; font-size:20px; font-weight:850; }
      #${SCORECARD_ID} .perf-sub { margin-top:4px; color:var(--muted); font-size:10px; }
      #${SCORECARD_ID} .perf-ytd { padding:0 12px 13px; }
      #${SCORECARD_ID} .perf-ytd-title { padding:10px 1px 8px; color:var(--muted); font-family:var(--mono); font-size:8px; font-weight:800; letter-spacing:.9px; text-transform:uppercase; }
      #${SCORECARD_ID} .perf-table-wrap { overflow-x:auto; border:1px solid var(--border); border-radius:9px; }
      #${SCORECARD_ID} table { width:100%; border-collapse:collapse; min-width:720px; }
      #${SCORECARD_ID} th, #${SCORECARD_ID} td { padding:8px 10px; border-bottom:1px solid var(--border); text-align:right; font-size:8px; white-space:nowrap; }
      #${SCORECARD_ID} th { color:var(--muted); font-family:var(--mono); font-size:7px; letter-spacing:.6px; text-transform:uppercase; background:#fafaf8; }
      #${SCORECARD_ID} th:first-child, #${SCORECARD_ID} td:first-child { text-align:left; }
      #${SCORECARD_ID} tr:last-child td { border-bottom:0; }
      #${SCORECARD_ID} .perf-confidence { display:inline-flex; padding:3px 6px; border:1px solid var(--border); border-radius:999px; font-family:var(--mono); font-size:7px; }
      #${SCORECARD_ID} .perf-periods { display:flex; flex-wrap:wrap; gap:7px; padding:12px 12px 0; }
      #${SCORECARD_ID} .perf-period { border:1px solid var(--border); border-radius:999px; padding:7px 11px; background:#fff; color:var(--muted); font:800 8px var(--mono); letter-spacing:.45px; cursor:pointer; }
      #${SCORECARD_ID} .perf-period.active { border-color:#76526f; background:#f7f1f6; color:#76526f; }
      #${SCORECARD_ID} .perf-section-label { padding:13px 13px 0; color:var(--muted); font:800 8px var(--mono); letter-spacing:.85px; text-transform:uppercase; }
      #${SCORECARD_ID} .perf-week-table { padding:0 12px 13px; }
      #${SCORECARD_ID} :is(.perf-week-table,.perf-ytd) .perf-ytd-title {
        padding:17px 2px 12px; font-size:13px; letter-spacing:1.05px;
      }
      #${SCORECARD_ID} :is(.perf-week-table,.perf-ytd) .perf-table-wrap { border-radius:11px; }
      #${SCORECARD_ID} :is(.perf-week-table,.perf-ytd) table { min-width:1040px; }
      #${SCORECARD_ID} :is(.perf-week-table,.perf-ytd) th {
        padding:12px 14px; font-size:10px; letter-spacing:.7px;
      }
      #${SCORECARD_ID} :is(.perf-week-table,.perf-ytd) td {
        padding:14px; font-size:12px; line-height:1.4; font-variant-numeric:tabular-nums;
      }
      #${SCORECARD_ID} :is(.perf-week-table,.perf-ytd) .perf-confidence {
        padding:5px 9px; font-size:10px;
      }
      #${SCORECARD_ID} .perf-positive { color:#16734f; }
      #${SCORECARD_ID} .perf-negative { color:#a44842; }
      #${PANEL_ID} { margin-top:18px; }
      #${PANEL_ID} .pg-shell {
        border:1px solid var(--border); border-radius:13px; background:var(--surface);
        overflow:hidden;
      }
      #${PANEL_ID} .pg-header { padding:18px 20px; border-bottom:1px solid var(--border); }
      #${PANEL_ID} .pg-kicker {
        color:#76526f; font-family:var(--mono); font-size:8px; font-weight:800;
        letter-spacing:1.2px; text-transform:uppercase;
      }
      #${PANEL_ID} .pg-title { margin-top:5px; font-size:22px; font-weight:800; }
      #${PANEL_ID} .pg-note { margin-top:5px; color:var(--muted); font-size:10px; line-height:1.55; }
      #${PANEL_ID} .pg-headlines {
        display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:10px; padding:14px;
      }
      #${PANEL_ID} .pg-card {
        min-width:0; padding:16px; border:1px solid var(--border); border-radius:10px;
        background:#fbfbfa;
      }
      #${PANEL_ID} .pg-label {
        color:var(--muted); font-family:var(--mono); font-size:8px; font-weight:800;
        letter-spacing:.9px; text-transform:uppercase;
      }
      #${PANEL_ID} .pg-value { margin-top:8px; font-size:22px; font-weight:850; line-height:1.1; }
      #${PANEL_ID} .pg-value.pg-reality { color:#76526f; font-size:16px; }
      #${PANEL_ID} .pg-team { display:block; margin-top:5px; color:var(--muted); font-size:9px; }
      #${PANEL_ID} .pg-section { padding:0 14px 14px; }
      #${PANEL_ID} .pg-section-title {
        padding:12px 2px 9px; color:var(--muted); font-family:var(--mono);
        font-size:8px; font-weight:800; letter-spacing:1px; text-transform:uppercase;
      }
      #${PANEL_ID} .pg-metrics { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
      #${PANEL_ID} .pg-metric {
        display:grid; grid-template-columns:minmax(130px,.85fr) minmax(0,1.15fr);
        align-items:center; gap:12px; padding:11px 13px; border:1px solid var(--border);
        border-radius:9px; background:#fff;
      }
      #${PANEL_ID} .pg-metric-name { color:var(--muted); font-size:9px; }
      #${PANEL_ID} .pg-metric-value { text-align:right; font-family:var(--mono); font-size:9px; font-weight:750; }
      #${PANEL_ID} .pg-team-pair { display:flex; justify-content:flex-end; gap:8px; flex-wrap:wrap; }
      #${PANEL_ID} .pg-team-pair span:first-child { color:#76526f; }
      #${PANEL_ID} .pg-method {
        margin:0 14px 14px; padding:11px 13px; border-radius:9px; background:#f6f6f3;
        color:var(--muted); font-size:8px; line-height:1.55;
      }
      #${PANEL_ID} .pg-pending { padding:24px; color:var(--muted); text-align:center; font-size:10px; }
      @media (max-width:760px) {
        #${SCORECARD_ID} .perf-header { display:block; }
        #${SCORECARD_ID} .perf-note { margin-top:6px; text-align:left; }
        #${SCORECARD_ID} .perf-grid { grid-template-columns:repeat(2,minmax(0,1fr)); padding:9px; }
        #${SCORECARD_ID} .perf-ytd { padding:0 9px 10px; }
        #${SCORECARD_ID} .perf-week-table { padding-left:9px; padding-right:9px; }
        #${SCORECARD_ID} :is(.perf-week-table,.perf-ytd) .perf-ytd-title { font-size:12px; }
        #${SCORECARD_ID} :is(.perf-week-table,.perf-ytd) th { font-size:9px; }
        #${SCORECARD_ID} :is(.perf-week-table,.perf-ytd) td { font-size:11px; }
        #${PANEL_ID} .pg-headlines, #${PANEL_ID} .pg-metrics { grid-template-columns:1fr; }
        #${PANEL_ID} .pg-header { padding:16px; }
        #${PANEL_ID} .pg-headlines, #${PANEL_ID} .pg-section { padding-left:10px; padding-right:10px; }
        #${PANEL_ID} .pg-metric { grid-template-columns:1fr; gap:6px; }
        #${PANEL_ID} .pg-metric-value, #${PANEL_ID} .pg-team-pair { text-align:left; justify-content:flex-start; }
      }
    `;
    document.head.appendChild(style);
  }

  function gameData(gameId) {
    return payload?.games?.[String(gameId)] || null;
  }

  function flattenCanonicalTeam(stats = {}) {
    return {
      epa_per_play: stats?.overall?.epa_per_play,
      total_epa: stats?.overall?.epa_total,
      success_rate: stats?.overall?.success_rate,
      pass_epa: stats?.passing?.epa_per_play,
      pass_success_rate: stats?.passing?.success_rate,
      rush_epa: stats?.rushing?.epa_per_play,
      rush_success_rate: stats?.rushing?.success_rate,
      standard_down_epa: stats?.standard_downs?.epa_per_play,
      standard_down_success_rate: stats?.standard_downs?.success_rate,
      passing_down_epa: stats?.passing_downs?.epa_per_play,
      passing_down_success_rate: stats?.passing_downs?.success_rate,
      early_down_epa: stats?.early_downs?.epa_per_play,
      late_down_epa: stats?.third_fourth_downs?.epa_per_play,
      third_fourth_down_success_rate: stats?.third_fourth_downs?.success_rate,
      fourth_down_attempts: stats?.fourth_down?.attempts,
      fourth_down_success_rate: stats?.fourth_down?.success_rate,
      fourth_down_epa: stats?.fourth_down?.epa_per_play,
      explosive_play_rate: stats?.explosiveness?.explosive_play_rate,
      explosive_epa_dependency_pct: stats?.explosiveness?.explosive_epa_dependency,
      sack_rate_allowed: stats?.negative_play_rates?.sack_rate_allowed,
      stuff_rate_allowed: stats?.negative_play_rates?.stuff_rate_allowed,
      tfl_rate_allowed: stats?.negative_play_rates?.tfl_rate_allowed,
      points_per_opportunity: stats?.scoring_opportunities?.points_per_opportunity,
      points_per_drive: stats?.drives?.points_per_drive,
      drive_success_rate: stats?.drives?.drive_success_rate,
      three_and_out_rate: stats?.drives?.three_and_out_rate,
      drives_tracked: stats?.drives?.drives,
      average_drive_start_yardline: stats?.field_position?.avg_start_yards_to_goal,
      red_zone_trips: stats?.red_zone?.trips,
      red_zone_points_per_trip: stats?.red_zone?.points_per_trip,
      red_zone_overperformance: stats?.red_zone?.overperformance_points_per_trip,
      play_epa_volatility: stats?.epa_volatility,
      turnover_epa_impact: stats?.turnovers?.turnover_epa_impact,
    };
  }

  function normalizeGame(game) {
    if (!game || game.teams) return game;
    const away = flattenCanonicalTeam(game.away_metrics);
    const home = flattenCanonicalTeam(game.home_metrics);
    const pgwe = game?.headline?.postgame_win_expectancy || {};
    const adjusted = game?.headline?.adjusted_final_score || {};
    const reality = game?.headline?.reality_check || {};
    const efficiency = game?.headline?.efficiency_margin || {};
    const expected = game?.headline?.expected_margin || {};
    const homeEfficiency = hasValue(efficiency.home)
      ? Number(efficiency.home)
      : (hasValue(home.epa_per_play) && hasValue(away.epa_per_play)
          ? Number(home.epa_per_play) - Number(away.epa_per_play)
          : null);
    const homeExpected = hasValue(expected.home)
      ? Number(expected.home)
      : (hasValue(reality.adjusted_margin) ? Number(reality.adjusted_margin) : null);
    const garbageShare = game?.game_context?.garbage_time_share;
    away.garbage_time_play_share_pct = garbageShare;
    home.garbage_time_play_share_pct = garbageShare;
    return {
      ...game,
      availability: game.analysis_status,
      headline: {
        ...game.headline,
        away_win_expectancy_pct: pgwe.away_pct,
        home_win_expectancy_pct: pgwe.home_pct,
        efficiency_margin_home: homeEfficiency,
        expected_margin_home: homeExpected,
        adjusted_score: { away_points: adjusted.away, home_points: adjusted.home },
        reality_check: reality.label,
        reality_note: reality.note,
      },
      teams: { away, home },
      comparisons: {
        epa_margin_home: homeEfficiency,
        turnover_epa_swing_home:
          hasValue(home.turnover_epa_impact) && hasValue(away.turnover_epa_impact)
            ? Number(home.turnover_epa_impact) - Number(away.turnover_epa_impact)
            : null,
      },
    };
  }

  function normalizePayload(parsed) {
    const games = parsed?.games;
    if (Array.isArray(games)) {
      const indexed = {};
      games.forEach(raw => {
        const game = normalizeGame(raw);
        if (game?.game_id) indexed[String(game.game_id)] = game;
      });
      return { ...parsed, games: indexed };
    }
    const indexed = {};
    Object.entries(games || {}).forEach(([id, raw]) => { indexed[id] = normalizeGame(raw); });
    return { ...(parsed || {}), games: indexed };
  }

  function canonicalSignalName(value) {
    const raw = String(value || "").toUpperCase();
    const translations = signalReport?.signal_system?.legacy_label_translation || {};
    if (translations[raw]) return translations[raw];
    const wanted = canonical(raw);
    const match = Object.entries(translations).find(([key]) => canonical(key) === wanted);
    return match?.[1] || raw || "UNCLASSIFIED";
  }

  function publicSignalName(value) {
    return ({
      "SMALL EDGE": "SMALL DISAGREEMENT",
      "PLAY": "NOTABLE DISAGREEMENT",
      "MATERIAL DISAGREEMENT": "MAJOR DISAGREEMENT",
    })[canonicalSignalName(value)] || canonicalSignalName(value);
  }

  function activeProjectionWeek() {
    const label = document.querySelector("#week-tabs .week-tab.active")?.textContent || "";
    const match = label.match(/(?:Week\s*)?(\d+)/i);
    return match ? Number(match[1]) : null;
  }

  function record(rows, field = "ats_result") {
    const values = rows.map(row => String(row?.[field] || "").toUpperCase()).filter(value => ["W", "L", "P"].includes(value));
    const wins = values.filter(value => value === "W").length;
    const losses = values.filter(value => value === "L").length;
    const pushes = values.filter(value => value === "P").length;
    const decisions = wins + losses;
    return { wins, losses, pushes, decisions, pct: decisions ? 100 * wins / decisions : null };
  }

  function mean(rows, field) {
    const values = rows.map(row => Number(row?.[field])).filter(Number.isFinite);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  }

  function recordText(value) {
    if (!value.decisions && !value.pushes) return "0-0";
    return `${value.wins}-${value.losses}${value.pushes ? `-${value.pushes}` : ""}`;
  }

  function totalClvPoints(result, closing) {
    const direction = String(result?.total_direction || "").toUpperCase();
    const snapshotRaw = result?.snapshot_total ?? closing?.snapshot_total;
    const closeRaw = closing?.closing_total;
    if (!["OVER", "UNDER"].includes(direction) || !hasValue(snapshotRaw) || !hasValue(closeRaw)) return null;
    const snapshot = Number(snapshotRaw);
    const close = Number(closeRaw);
    return direction === "OVER" ? close - snapshot : snapshot - close;
  }

  function performanceStats(rows) {
    const ats = record(rows);
    const spreadClvRows = rows.filter(row => hasValue(row.clv_points));
    const spreadClv = mean(spreadClvRows, "clv_points");
    const spreadBeatDecisions = spreadClvRows.filter(row => Math.abs(Number(row.clv_points)) > 0.001);
    const spreadBeatWins = spreadBeatDecisions.filter(row => Number(row.clv_points) > 0).length;
    const spreadBeatPct = spreadBeatDecisions.length ? 100 * spreadBeatWins / spreadBeatDecisions.length : null;
    const totalRows = rows.filter(row => row.total_tier && ["W", "L", "P"].includes(String(row.total_result || "").toUpperCase()));
    const totals = record(totalRows, "total_result");
    const totalClvRows = totalRows.filter(row => hasValue(row.total_clv_points));
    const totalClv = mean(totalClvRows, "total_clv_points");
    const totalBeatDecisions = totalClvRows.filter(row => Math.abs(Number(row.total_clv_points)) > 0.001);
    const totalBeatWins = totalBeatDecisions.filter(row => Number(row.total_clv_points) > 0).length;
    const totalBeatPct = totalBeatDecisions.length ? 100 * totalBeatWins / totalBeatDecisions.length : null;
    const moneylineRows = rows.filter(row => row.moneyline_tracking_eligible && ["W", "L", "P"].includes(String(row.moneyline_result || "").toUpperCase()));
    const moneylines = record(moneylineRows, "moneyline_result");
    const moneylineRoi = moneylineRows.reduce((sum,row) => sum + (hasValue(row.moneyline_roi_units) ? Number(row.moneyline_roi_units) : 0), 0);
    const moneylineClvRows = moneylineRows.filter(row => hasValue(row.moneyline_clv_probability_points));
    const moneylineClv = mean(moneylineClvRows, "moneyline_clv_probability_points");
    const moneylineBeatPct = moneylineClvRows.length ? 100 * moneylineClvRows.filter(row => Number(row.moneyline_clv_probability_points) > 0).length / moneylineClvRows.length : null;
    const winnerRows = rows.filter(row => hasValue(row.actual_home_margin) && hasValue(row.public_home_spread ?? row.model_home_spread) && Math.abs(Number(row.public_home_spread ?? row.model_home_spread)) > 0.001);
    let winnerCorrect = 0;
    winnerRows.forEach(row => {
      const line = Number(row.public_home_spread ?? row.model_home_spread);
      const margin = Number(row.actual_home_margin);
      if ((line < 0 && margin > 0) || (line > 0 && margin < 0)) winnerCorrect += 1;
    });
    const postgame = rows.filter(row => gameData(row.game_key)).length;
    const su = { wins:winnerCorrect, losses:Math.max(0, winnerRows.length - winnerCorrect), pushes:0, decisions:winnerRows.length,
      pct:winnerRows.length ? 100 * winnerCorrect / winnerRows.length : null };
    return { rows, ats, spreadClv, spreadClvSamples:spreadClvRows.length,
      spreadBeatPct, spreadBeatDecisions:spreadBeatDecisions.length,
      totals, totalRows, totalClv, totalClvSamples:totalClvRows.length,
      totalBeatPct, totalBeatDecisions:totalBeatDecisions.length,
      moneylines, moneylineRows, moneylineRoi, moneylineClv,
      moneylineClvSamples:moneylineClvRows.length, moneylineBeatPct,
      su, winnerCorrect, winnerDecisions:winnerRows.length, postgame,
      error:mean(rows, "public_abs_error") ?? mean(rows, "model_abs_error"), clv:spreadClv };
  }

  function perfStat(label, value, sub = "") {
    return `<div class="perf-stat"><div class="perf-label">${escapeHtml(label)}</div><div class="perf-value">${escapeHtml(value)}</div><div class="perf-sub">${escapeHtml(sub)}</div></div>`;
  }

  function recordsWithRetrospectiveMarkup(period, selected, ytd) {
    if (typeof retrospectiveMarketResult !== "function" || typeof resultsData === "undefined") return "";
    const officialIds = new Set(ytd.rows.flatMap(row => [row.game_key, row.result_game_id]).filter(Boolean).map(String));
    const comparisons = (window.THIProjectionGames ?? []).flatMap(game => {
      if (!game.scoreboard_only || officialIds.has(String(game.game_id))) return [];
      const grade = retrospectiveMarketResult(game, resultsData);
      return grade ? [{ game, grade }] : [];
    });
    if (!comparisons.length) return "";

    const combined = (record, entries, field) => {
      const wins = record.wins + entries.filter(entry => entry.grade[field] === "WIN").length;
      const losses = record.losses + entries.filter(entry => entry.grade[field] === "LOSS").length;
      const pushes = record.pushes + entries.filter(entry => entry.grade[field] === "PUSH").length;
      return recordText({ wins, losses, pushes, decisions: wins + losses });
    };
    const group = (label, stats, entries) => `<div class="perf-section-label">${label}</div><div class="perf-grid">
      ${perfStat("Games Final", stats.rows.length + entries.length)}
      ${perfStat("Straight Up", combined(stats.su, entries, "winner"))}
      ${perfStat("ATS", combined(stats.ats, entries, "spread"))}
      ${perfStat("Totals", combined(stats.totals, entries, "total"))}
    </div>`;
    const inPeriod = comparisons.filter(({ game }) => period === "ALL" || Number(game.week) === Number(period));
    const matchupLinks = comparisons.map(({ game }) =>
      `<a href="#matchup=${encodeURIComponent(game.game_id)}">${escapeHtml(game.display_label)}</a>`
    ).join(", ");
    return `<section class="perf-ytd" aria-label="Records including retrospective grades">
      <div class="perf-ytd-title">Records including retrospective grades</div>
      <p class="perf-note" style="max-width:none;text-align:left">Includes post-kickoff reconstructions (${matchupLinks}). Official pregame records and closing-line metrics are shown below.</p>
      ${inPeriod.length && period !== "ALL" ? group(`Week ${escapeHtml(period)}`, selected, inPeriod) : ""}
      ${group("Season to Date", ytd, comparisons)}
    </section>`;
  }

  function signalRows(rows) {
    const order = signalReport?.signal_system?.order || ["ALIGNED", "SMALL EDGE", "PLAY", "MATERIAL DISAGREEMENT", "OUTLIER"];
    const spreadRows = order.map(signal => {
      const subset = rows.filter(row => canonicalSignalName(row.signal) === signal);
      const rec = record(subset);
      const clv = mean(subset, "clv_points");
      const beat = subset.filter(row => hasValue(row.clv_points) && Number(row.clv_points) > 0).length;
      const clvDecisions = subset.filter(row => hasValue(row.clv_points) && Number(row.clv_points) !== 0).length;
      const confidence = signalReport?.signals?.[signal]?.confidence || "DEVELOPING";
      return { label:publicSignalName(signal), sample:subset.length, rec, clv, beatPct:clvDecisions ? 100*beat/clvDecisions : null, confidence };
    });
    const totalRows = ["TOTAL WATCH", "TOTAL LEAN"].map(tier => {
      const subset = rows.filter(row => String(row.total_tier || "").toUpperCase() === tier);
      const stats = performanceStats(subset);
      return { label:tier, sample:subset.length, rec:record(subset,"total_result"), clv:stats.totalClv, beatPct:stats.totalBeatPct, confidence:"TESTING" };
    });
    return [...spreadRows, ...totalRows];
  }

  function scorecardMarkup(period, selectedRows, ytdRows, excludedRows = []) {
    const selected = performanceStats(selectedRows);
    const ytd = performanceStats(ytdRows);
    const moneylineBody = [...ytd.moneylineRows].sort((a,b) => String(b.start_date || "").localeCompare(String(a.start_date || ""))).slice(0,50).map(row => `<tr><td>${escapeHtml(String(row.start_date || "").slice(0,10))}</td><td>${escapeHtml(row.moneyline_team || "—")}</td><td>${formatSigned(row.moneyline_price,0)}</td><td>${hasValue(row.moneyline_model_probability) ? `${(100*Number(row.moneyline_model_probability)).toFixed(1)}%` : "—"}</td><td>${hasValue(row.moneyline_market_probability) ? `${(100*Number(row.moneyline_market_probability)).toFixed(1)}%` : "—"}</td><td>${formatSigned(row.moneyline_closing_price,0)}</td><td>${hasValue(row.moneyline_clv_probability_points) ? formatSigned(row.moneyline_clv_probability_points,2," pp") : "—"}</td><td>${hasValue(row.moneyline_roi_units) ? formatSigned(row.moneyline_roi_units,2,"u") : "—"}</td><td>${escapeHtml(row.moneyline_result || "—")}</td></tr>`).join("");
    const weeks = [...new Set(ytdRows.map(row => Number(row.week)).filter(Number.isFinite))].sort((a, b) => a - b);
    const weekLabel = period === "ALL" ? "Season to Date" : `Week ${period}`;
    const periodButtons = ["ALL", ...weeks].map(value => `<button type="button" class="perf-period ${String(value) === String(period) ? "active" : ""}" data-tracking-week="${value}">${value === "ALL" ? "Season" : `Week ${value}`}</button>`).join("");
    const weeklyBody = weeks.map(week => {
      const stats = performanceStats(ytdRows.filter(row => Number(row.week) === week));
      return `<tr><td>Week ${week}</td><td>${stats.rows.length}</td><td>${recordText(stats.su)}</td><td>${recordText(stats.ats)}</td><td>${recordText(stats.totals)}</td><td>${hasValue(stats.totalClv) ? formatSigned(stats.totalClv,1," pts") : "—"}</td><td>${hasValue(stats.totalBeatPct) ? `${stats.totalBeatPct.toFixed(1)}%` : "—"}</td><td>${hasValue(stats.error) ? `${stats.error.toFixed(1)} pts` : "—"}</td><td>${hasValue(stats.clv) ? formatSigned(stats.clv,1," pts") : "—"}</td></tr>`;
    }).join("");
    return `<div class="perf-shell">
      <div class="perf-header"><div><div class="perf-kicker">🔨 Transparent Model Tracking</div><div class="perf-title">${weekLabel} Performance</div></div>
      <div class="perf-note">Frozen pregame projections graded against final scores and closing markets. Pushes are excluded from win percentages.${excludedRows.length ? ` ${excludedRows.length} game${excludedRows.length === 1 ? "" : "s"} retained for diagnostics but excluded from qualified records after a material late availability change.` : ""}</div></div>
      <div class="perf-periods" aria-label="Model tracking period">${periodButtons}</div>
      ${recordsWithRetrospectiveMarkup(period, selected, ytd)}
      <div class="perf-section-label">${weekLabel}</div>
      <div class="perf-grid">
        ${perfStat("Games Final",selected.rows.length,`${selected.postgame} postgame analyses available`)}
        ${perfStat("Straight Up",recordText(selected.su),hasValue(selected.su.pct) ? `${selected.su.pct.toFixed(1)}% correct` : "No decisions")}
        ${perfStat("Overall ATS",recordText(selected.ats),hasValue(selected.ats.pct) ? `${selected.ats.pct.toFixed(1)}%` : "No decisions")}
        ${perfStat("Tracked Totals",recordText(selected.totals),hasValue(selected.totals.pct) ? `${selected.totals.pct.toFixed(1)}%` : "No decisions")}
        ${perfStat("Totals Average CLV",hasValue(selected.totalClv) ? formatSigned(selected.totalClv,1," pts") : "—",`${selected.totalClvSamples} tracked totals with a close`)}
        ${perfStat("Totals Beat Close",hasValue(selected.totalBeatPct) ? `${selected.totalBeatPct.toFixed(1)}%` : "—",`${selected.totalBeatDecisions} directional decisions`)}
        ${perfStat("ATS Beat Close",hasValue(selected.spreadBeatPct) ? `${selected.spreadBeatPct.toFixed(1)}%` : "—",`${selected.spreadBeatDecisions} directional spread decisions`)}
        ${perfStat("Average Margin Error",hasValue(selected.error) ? `${selected.error.toFixed(1)} pts` : "—","Absolute THI projection error")}
        ${perfStat("Average CLV",hasValue(selected.clv) ? formatSigned(selected.clv,1," pts") : "—","Preferred-side closing value")}
        ${perfStat("Moneyline",recordText(selected.moneylines),selected.moneylineRows.length ? `${formatSigned(selected.moneylineRoi,2,"u")} return · separate ledger` : "Prospective sample accumulating")}
      </div>
      <div class="perf-section-label">Season-to-Date Records</div>
      <div class="perf-grid">
        ${perfStat("SU YTD",recordText(ytd.su),hasValue(ytd.su.pct) ? `${ytd.su.pct.toFixed(1)}% correct` : "No decisions")}
        ${perfStat("ATS YTD",recordText(ytd.ats),hasValue(ytd.ats.pct) ? `${ytd.ats.pct.toFixed(1)}%` : "No decisions")}
        ${perfStat("Totals YTD",recordText(ytd.totals),hasValue(ytd.totals.pct) ? `${ytd.totals.pct.toFixed(1)}%` : "No decisions")}
        ${perfStat("Totals CLV YTD",hasValue(ytd.totalClv) ? formatSigned(ytd.totalClv,1," pts") : "—",`${ytd.totalClvSamples} tracked totals with a close`)}
        ${perfStat("Totals Beat Close YTD",hasValue(ytd.totalBeatPct) ? `${ytd.totalBeatPct.toFixed(1)}%` : "—",`${ytd.totalBeatDecisions} directional decisions`)}
        ${perfStat("ATS CLV YTD",hasValue(ytd.spreadClv) ? formatSigned(ytd.spreadClv,1," pts") : "—",`${ytd.spreadClvSamples} spread decisions with a close`)}
        ${perfStat("ATS Beat Close YTD",hasValue(ytd.spreadBeatPct) ? `${ytd.spreadBeatPct.toFixed(1)}%` : "—",`${ytd.spreadBeatDecisions} directional spread decisions`)}
        ${perfStat("Moneyline YTD",recordText(ytd.moneylines),ytd.moneylineRows.length ? `${formatSigned(ytd.moneylineRoi,2,"u")} · ${hasValue(ytd.moneylineClv) ? formatSigned(ytd.moneylineClv,2," pp CLV") : "close pending"}` : "Prospective sample accumulating")}
      </div>
      <div class="perf-week-table"><div class="perf-ytd-title">Weekly Ledger</div><div class="perf-table-wrap"><table><thead><tr><th>Week</th><th>Finals</th><th>SU</th><th>ATS</th><th>Totals</th><th>Total CLV</th><th>Total Beat Close</th><th>Margin Error</th><th>Spread CLV</th></tr></thead><tbody>${weeklyBody}</tbody></table></div></div>
      <div class="perf-ytd"><div class="perf-ytd-title">Prospective Moneyline Ledger · Separate from ATS</div>
        <div class="perf-note" style="max-width:none;text-align:left;padding:0 2px 10px;">Only qualifying Relative Market Fit observations captured under the published policy after November 25, 2026. One-unit flat staking; CLV is the no-vig probability move toward the selected team.</div>
        <div class="perf-table-wrap"><table><thead><tr><th>Date</th><th>Team</th><th>Price</th><th>THI %</th><th>Market %</th><th>Close</th><th>CLV</th><th>Return</th><th>Result</th></tr></thead><tbody>${moneylineBody || `<tr><td colspan="9">Prospective moneyline sample is accumulating.</td></tr>`}</tbody></table></div>
      </div></div>`;
  }

  function applyPerformanceScorecard() {
    const target = document.getElementById("model-tracking-container");
    if (!target || !settledByGame.size) return;
    const allSettledRows = Array.from(settledByGame.values()).filter(row => row.result_settled);
    const excludedRows = allSettledRows.filter(row => row.tracking_eligible === false);
    const ytdRows = allSettledRows.filter(row => row.tracking_eligible !== false);
    const selectedRows = ytdRows.filter(row => trackingWeek === "ALL" || Number(row.week) === Number(trackingWeek));
    const signature = `${trackingWeek}|${selectedRows.length}|${ytdRows.length}|${excludedRows.length}|${payload?.meta?.generated_at_utc || ""}|${signalReport?.generated_at_utc || ""}`;
    let card = document.getElementById(SCORECARD_ID);
    if (!card) { target.innerHTML = ""; card = document.createElement("section"); card.id = SCORECARD_ID; target.appendChild(card); }
    if (card.dataset.signature === signature) return;
    card.dataset.signature = signature;
    card.innerHTML = scorecardMarkup(trackingWeek,selectedRows,ytdRows,excludedRows);
  }

  function mountTrackingView() {
    const nav = document.querySelector(".main-nav");
    const main = document.querySelector("main.page");
    if (!nav || !main) return;
    if (!nav.querySelector('[data-view="model-tracking"]')) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "nav-item";
      button.dataset.view = "model-tracking";
      button.textContent = "Model Tracking";
      button.addEventListener("click", () => {
        switchView("model-tracking");
        load().catch(() => {});
      });
      const anchor = nav.querySelector('[data-view="projections"]');
      anchor?.after(button);
    }
    if (!document.getElementById("view-model-tracking")) {
      const view = document.createElement("section");
      view.id = "view-model-tracking";
      view.className = "view";
      view.innerHTML = `<div class="eyebrow">Prospective accountability</div><h1 class="page-title">Model Tracking</h1><p class="page-subtitle">Every frozen THI projection graded after the final: straight-up winners, ATS results, tracked totals, closing-line value and projection error.</p><div id="model-tracking-container"><div class="empty-state">Open Model Tracking to load the current tracking dataset.</div></div>`;
      const projections = document.getElementById("view-projections");
      projections?.after(view);
    }
    document.getElementById("view-model-tracking")?.addEventListener("click", event => {
      const control = event.target.closest("[data-tracking-week]");
      if (!control) return;
      trackingWeek = control.dataset.trackingWeek || "ALL";
      applyPerformanceScorecard();
    });
  }

  function settledData(gameId) {
    return settledDisplayByGame.get(String(gameId)) || null;
  }

  function settledByRenderedTeams() {
    const names = Array.from(
      document.querySelectorAll("#matchup-container .projected-team-name")
    ).map(node => canonical(node.textContent));
    if (names.length < 2) return null;
    return Array.from(settledDisplayByGame.values()).find(row =>
      canonical(row.away_team) === names[0] && canonical(row.home_team) === names[1]
    ) || null;
  }

  function favoredLine(home, away, homeSpread) {
    if (!hasValue(homeSpread)) return "—";
    const spread = Number(homeSpread);
    if (Math.abs(spread) < 0.001) return "Pick'em";
    const team = spread < 0 ? home : away;
    const line = spread < 0 ? spread : -spread;
    return `${team} ${line > 0 ? "+" : ""}${line.toFixed(1)}`;
  }

  function projectedScore(row) {
    const total = Number(hasValue(row?.public_total) ? row.public_total : row?.model_total);
    const spread = Number(hasValue(row?.public_home_spread) ? row.public_home_spread : row?.model_home_spread);
    if (!Number.isFinite(total) || !Number.isFinite(spread)) return "—";
    const home = Math.max(0, (total - spread) / 2);
    const away = Math.max(0, total - home);
    return `${row.away_team} ${Math.round(away)} — ${Math.round(home)} ${row.home_team}`;
  }

  function resultWord(value, noun) {
    if (value === "W") return `${noun} WIN`;
    if (value === "L") return `${noun} LOSS`;
    if (value === "P") return `${noun} PUSH`;
    return "—";
  }

  function confidenceFor(signal) {
    const exact = signalReport?.signals?.[signal];
    if (exact?.confidence) return exact.confidence;
    const wanted = canonical(signal);
    const match = Object.values(signalReport?.signals || {}).find(item => canonical(item?.signal) === wanted);
    return match?.confidence || "DEVELOPING";
  }

  function auditItem(label, value) {
    return `<div class="final-result-item"><span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span></div>`;
  }

  function applyPregameAudit() {
    const panel = document.querySelector("#matchup-container .final-result-panel");
    if (!panel || panel.dataset.hammerPregameExpanded === "true") return;
    const game = settledData(selectedGameId) || settledByRenderedTeams();
    if (!game) return;
    panel.dataset.hammerPregameExpanded = "true";
    const title = panel.querySelector(".final-result-title");
    if (title) title.textContent = "Pregame THI / Model Result · Frozen Before Kickoff";
    const grid = panel.querySelector(".final-result-grid");
    if (!grid) return;
    const total = hasValue(game.public_total) ? game.public_total : game.model_total;
    grid.insertAdjacentHTML("beforeend", [
      auditItem("Preferred side", game.preferred_side || "—"),
      auditItem("ATS result", resultWord(game.ats_result, "ATS")),
      auditItem("Signal confidence", confidenceFor(game.signal)),
      auditItem("CLV", hasValue(game.clv_points) ? formatSigned(game.clv_points, 1, " pts") : "—"),
      auditItem("Pregame projected score", projectedScore(game)),
      auditItem("Pregame THI total", hasValue(total) ? format(total, 1) : "—"),
      auditItem("Total result", resultWord(game.total_result, game.total_tier || "TOTAL")),
    ].join(""));
  }

  function findByRenderedTeams() {
    const names = Array.from(
      document.querySelectorAll("#matchup-container .projected-team-name")
    ).map(node => canonical(node.textContent));
    if (names.length < 2) return null;
    return Object.values(payload.games || {}).find(game =>
      canonical(game.away_team) === names[0] && canonical(game.home_team) === names[1]
    ) || null;
  }

  function activeGame() {
    return gameData(selectedGameId) || findByRenderedTeams();
  }

  function pair(game, key, digits = 3, suffix = "") {
    const away = game?.teams?.away?.[key];
    const home = game?.teams?.home?.[key];
    return `
      <div class="pg-team-pair">
        <span>${escapeHtml(game.away_team)} ${format(away, digits, suffix)}</span>
        <span>${escapeHtml(game.home_team)} ${format(home, digits, suffix)}</span>
      </div>
    `;
  }

  function metric(label, value) {
    return `<div class="pg-metric"><div class="pg-metric-name">${escapeHtml(label)}</div><div class="pg-metric-value">${value}</div></div>`;
  }

  function winnerExpectation(game) {
    const home = game?.headline?.home_win_expectancy_pct;
    const away = game?.headline?.away_win_expectancy_pct;
    if (!hasValue(home) || !hasValue(away)) return { team: "Unavailable", pct: "—" };
    return Number(home) >= Number(away)
      ? { team: game.home_team, pct: `${Number(home).toFixed(0)}%` }
      : { team: game.away_team, pct: `${Number(away).toFixed(0)}%` };
  }

  function adjustedScore(game) {
    const score = game?.headline?.adjusted_score;
    if (!score || !hasValue(score.away_points) || !hasValue(score.home_points)) return "—";
    return `${escapeHtml(game.away_team)} ${Math.round(score.away_points)} — ${Math.round(score.home_points)} ${escapeHtml(game.home_team)}`;
  }

  function marginLeader(game, value, digits, suffix) {
    if (!hasValue(value)) return { team: "Unavailable", value: "—" };
    const numeric = Number(value);
    return {
      team: numeric >= 0 ? game.home_team : game.away_team,
      value: `${Math.abs(numeric).toFixed(digits)}${suffix}`,
    };
  }

  function panelMarkup(game) {
    const expectancy = winnerExpectation(game);
    const c = game.comparisons || {};
    const efficiency = marginLeader(game, game?.headline?.efficiency_margin_home ?? c.epa_margin_home, 3, " EPA/play");
    const expected = marginLeader(game, game?.headline?.expected_margin_home, 1, " pts");
    return `
      <section id="${PANEL_ID}" aria-label="Postgame analysis">
        <div class="pg-shell">
          <div class="pg-header">
            <div class="pg-kicker">🔨 Postgame Analysis</div>
            <div class="pg-title">Did We Get Beat That Bad?</div>
            <div class="pg-note">Retrospective completed-game analysis. This layer does not revise the frozen pregame THI prediction or feed Model A.</div>
          </div>
          <div class="pg-headlines">
            <div class="pg-card">
              <div class="pg-label">Postgame Win Expectancy</div>
              <div class="pg-value">${escapeHtml(expectancy.pct)}</div>
              <span class="pg-team">${escapeHtml(expectancy.team)}</span>
            </div>
            <div class="pg-card">
              <div class="pg-label">Efficiency Margin</div>
              <div class="pg-value" style="font-size:18px">${escapeHtml(efficiency.value)}</div>
              <span class="pg-team">${escapeHtml(efficiency.team)} · non-garbage EPA/play edge</span>
            </div>
            <div class="pg-card">
              <div class="pg-label">Expected Margin</div>
              <div class="pg-value">${escapeHtml(expected.value)}</div>
              <span class="pg-team">${escapeHtml(expected.team)} · retrospective</span>
            </div>
            <div class="pg-card">
              <div class="pg-label">Adjusted Score</div>
              <div class="pg-value" style="font-size:17px">${adjustedScore(game)}</div>
            </div>
            <div class="pg-card">
              <div class="pg-label">Reality Check</div>
              <div class="pg-value pg-reality">${escapeHtml(game?.headline?.reality_check || "INSUFFICIENT DATA")}</div>
            </div>
          </div>
          <div class="pg-section">
            <div class="pg-section-title">Core efficiency and game shape</div>
            <div class="pg-metrics">
              ${metric("EPA Margin", hasValue(c.epa_margin_home) ? `${escapeHtml(game.home_team)} ${formatSigned(c.epa_margin_home)}` : "—")}
              ${metric("EPA per Play", pair(game, "epa_per_play", 3, " EPA/play"))}
              ${metric("Total EPA", pair(game, "total_epa", 2, " EPA"))}
              ${metric("Success Rate Dominance", pair(game, "success_rate", 1, "%"))}
              ${metric("Explosive Play Rate", pair(game, "explosive_play_rate", 1, "%"))}
              ${metric("Explosive Play Dependence", pair(game, "explosive_epa_dependency_pct", 1, "%"))}
              ${metric("Turnover Impact", hasValue(c.turnover_epa_swing_home) ? `${escapeHtml(game.home_team)} ${formatSigned(c.turnover_epa_swing_home)} EPA swing` : "—")}
              ${metric("Game Variance", pair(game, "play_epa_volatility", 3, " EPA σ"))}
              ${metric("Garbage-Time Impact", pair(game, "garbage_time_play_share_pct", 1, "% of plays"))}
            </div>
          </div>
          <div class="pg-section">
            <div class="pg-section-title">Play type and down-state splits</div>
            <div class="pg-metrics">
              ${metric("Pass EPA", pair(game, "pass_epa", 3, " EPA/play"))}
              ${metric("Pass Success Rate", pair(game, "pass_success_rate", 1, "%"))}
              ${metric("Rush EPA", pair(game, "rush_epa", 3, " EPA/play"))}
              ${metric("Rush Success Rate", pair(game, "rush_success_rate", 1, "%"))}
              ${metric("Standard-Down EPA", pair(game, "standard_down_epa", 3, " EPA/play"))}
              ${metric("Standard-Down Success", pair(game, "standard_down_success_rate", 1, "%"))}
              ${metric("Passing-Down EPA", pair(game, "passing_down_epa", 3, " EPA/play"))}
              ${metric("Passing-Down Success", pair(game, "passing_down_success_rate", 1, "%"))}
              ${metric("Early-Down Performance", pair(game, "early_down_epa", 3, " EPA/play"))}
              ${metric("3rd/4th Down EPA", pair(game, "late_down_epa", 3, " EPA/play"))}
              ${metric("3rd/4th Down Success", pair(game, "third_fourth_down_success_rate", 1, "%"))}
              ${metric("Fourth-Down Attempts", pair(game, "fourth_down_attempts", 0, " attempts"))}
              ${metric("Fourth-Down Success", pair(game, "fourth_down_success_rate", 1, "%"))}
              ${metric("Fourth-Down EPA", pair(game, "fourth_down_epa", 3, " EPA/play"))}
              ${metric("Sack Rate Allowed", pair(game, "sack_rate_allowed", 1, "% of dropbacks"))}
              ${metric("Stuff Rate Allowed", pair(game, "stuff_rate_allowed", 1, "% of rushes"))}
              ${metric("TFL Rate Allowed", pair(game, "tfl_rate_allowed", 1, "% of plays"))}
            </div>
          </div>
          <div class="pg-section">
            <div class="pg-section-title">Drive and field-position profile</div>
            <div class="pg-metrics">
              ${metric("Finishing Drives", pair(game, "points_per_opportunity", 2, " pts/opportunity"))}
              ${metric("Drive Efficiency", pair(game, "points_per_drive", 2, " pts/drive"))}
              ${metric("Drive Success Rate", pair(game, "drive_success_rate", 1, "%"))}
              ${metric("Three-and-Out Rate", pair(game, "three_and_out_rate", 1, "%"))}
              ${metric("Drives Tracked", pair(game, "drives_tracked", 0, " drives"))}
              ${metric("Field Position / Hidden Yardage", pair(game, "average_drive_start_yardline", 1, " avg start"))}
              ${metric("Red-Zone Trips", pair(game, "red_zone_trips", 0, " trips"))}
              ${metric("Red-Zone Points per Trip", pair(game, "red_zone_points_per_trip", 2, " pts/trip"))}
              ${metric("Red-Zone Overperformance", pair(game, "red_zone_overperformance", 2, " pts/trip vs baseline"))}
            </div>
          </div>
          <div class="pg-method"><strong>PGWE / EM — BETA:</strong> Efficiency Margin is the non-garbage-time EPA/play differential. Expected Margin translates the complete underlying performance profile into a scoreboard margin, and Postgame Win Expectancy converts that margin into a win probability. Adjusted Score uses the same retrospective game-quality margin. This display-only layer makes no CFBD calls and never changes Model A.</div>
        </div>
      </section>
    `;
  }

  function applyPanel() {
    const container = document.getElementById("matchup-container");
    if (!container) return;
    if (!container.querySelector(".hammer-final-score-card, .final-result-panel")) return;
    applyPregameAudit();
    const game = activeGame();
    if (!game || !["available", "partial"].includes(game.availability)) return;
    const existing = container.querySelector(`#${PANEL_ID}`);
    if (existing?.dataset?.gameId === String(game.game_id)) return;
    existing?.remove();
    container.insertAdjacentHTML("beforeend", panelMarkup(game));
    const inserted = container.querySelector(`#${PANEL_ID}`);
    if (inserted) inserted.dataset.gameId = String(game.game_id);
  }

  function addAvailabilityIndicators() {
    document.querySelectorAll("#view-projections tr.completed-row").forEach(row => {
      const onclick = row.getAttribute("onclick") || "";
      const match = onclick.match(/openMatchup\(['\"]([^'\"]+)/);
      if (!match || !gameData(match[1])) return;
      const target = row.querySelector(".matchup-cell");
      if (!target || target.querySelector(".hammer-postgame-available")) return;
      target.insertAdjacentHTML("beforeend", '<span class="hammer-postgame-available">🔨 Postgame analysis available</span>');
    });
  }

  function wrapOpenMatchup() {
    if (typeof window.openMatchup !== "function" || window.openMatchup.__hammerPostgameWrapped) return;
    const original = window.openMatchup;
    const wrapped = function(gameId) {
      selectedGameId = String(gameId ?? "");
      const result = original.apply(this, arguments);
      requestAnimationFrame(applyPanel);
      return result;
    };
    wrapped.__hammerPostgameWrapped = true;
    window.openMatchup = wrapped;
  }

  function wrapSelectWeek() {
    if (typeof window.selectWeek !== "function" || window.selectWeek.__hammerScorecardWrapped) return;
    const original = window.selectWeek;
    const wrapped = function() {
      const result = original.apply(this, arguments);
      requestAnimationFrame(applyPerformanceScorecard);
      return result;
    };
    wrapped.__hammerScorecardWrapped = true;
    window.selectWeek = wrapped;
  }

  function installObserver() {
    observer?.disconnect();
    observer = new MutationObserver(() => {
      requestAnimationFrame(() => {
        addAvailabilityIndicators();
        applyPanel();
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  async function load() {
    if (dataLoaded) return;
    if (loadPromise) return loadPromise;
    const trackingTarget = document.getElementById("model-tracking-container");
    if (trackingTarget) trackingTarget.innerHTML = `<div class="loading-state"><div class="spinner"></div>Loading settled results…</div>`;
    loadPromise = (async () => {
    try {
      const stamp = Date.now();
      const [analyticsResponse, settledResponse, signalResponse, clvResponse] = await Promise.all([
        fetch(`${DATA_URL}?v=${stamp}`, { cache: "no-store" }),
        fetch(`${SETTLED_URL}?v=${stamp}`, { cache: "no-store" }),
        fetch(`${SIGNAL_URL}?v=${stamp}`, { cache: "no-store" }),
        fetch(`${CLV_URL}?v=${stamp}`, { cache: "no-store" }),
      ]);
      if (!analyticsResponse.ok) throw new Error(`Postgame HTTP ${analyticsResponse.status}`);
      const parsed = await analyticsResponse.json();
      payload = parsed && typeof parsed === "object"
        ? normalizePayload(parsed)
        : { meta: {}, games: {} };
      if (settledResponse.ok) {
        const settled = await settledResponse.json();
        const rows = (settled?.rows || []).filter(row => row?.result_settled);
        const clv = clvResponse.ok ? await clvResponse.json() : { rows: [] };
        const closingBySnapshot = new Map((clv?.rows || []).map(row => [String(row.snapshot_id || ""), row]));
        const grouped = new Map();
        rows.forEach(row => {
          const id = String(row.game_key || "");
          if (!id) return;
          if (!grouped.has(id)) grouped.set(id, []);
          grouped.get(id).push(row);
        });
        settledByGame = new Map();
        settledDisplayByGame = new Map();
        grouped.forEach((gameRows, id) => {
          const official = officialTrackingResult(gameRows, id);
          const officialMoneyline = [...gameRows].sort((a,b) => String(a.captured_at_utc || "").localeCompare(String(b.captured_at_utc || ""))).find(row => row.moneyline_tracking_eligible) || {};
          const closing = closingBySnapshot.get(String(official.snapshot_id || ""));
          const totalClv = totalClvPoints(official, closing);
          settledByGame.set(id, {
            ...official,
            closing_total: closing?.closing_total ?? official.closing_total ?? null,
            total_clv_points: Number.isFinite(totalClv) ? totalClv : null,
            ...Object.fromEntries(Object.entries(officialMoneyline).filter(([key]) => key.startsWith("moneyline_"))),
          });
          const display = finalDisplayResult(gameRows);
          [id, display.result_game_id]
            .filter(value => value !== null && value !== undefined)
            .forEach(value => settledDisplayByGame.set(String(value), display));
        });
        if (trackingWeek === "LATEST") {
          const weeks = Array.from(settledByGame.values()).map(row => Number(row.week)).filter(Number.isFinite);
          trackingWeek = weeks.length ? String(Math.max(...weeks)) : "ALL";
        }
      }
      if (signalResponse.ok) signalReport = await signalResponse.json();
      dataLoaded = true;
    } catch (error) {
      console.warn("[Hammer Postgame Analytics] Data unavailable:", error);
      payload = { meta: {}, games: {} };
      if (trackingTarget) trackingTarget.innerHTML = `<div class="empty-state">Model tracking could not load. Select Model Tracking to retry.</div>`;
      throw error;
    } finally {
      loadPromise = null;
    }
    wrapSelectWeek();
    applyPerformanceScorecard();
    })();
    return loadPromise;
  }

  async function start() {
    installStyles();
    mountTrackingView();
    wrapSelectWeek();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
