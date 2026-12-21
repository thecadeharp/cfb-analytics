// ============================================================================
// CFB ANALYTICS — FRONTEND
// Signal System v1: ALIGNED / SMALL EDGE / PLAY / MATERIAL DISAGREEMENT / OUTLIER
// ============================================================================

const DATA_URLS = {
  metrics: "./data/cfb_metrics.json",
  schedule: "./data/schedule.json",
  odds: "./data/odds.json",
  projections: "./data/projections.json",
  signalReport: "./data/reports/signal_report.json",
  advancedMetrics: "./data/advanced_metrics.json",
  externalRatings: "./data/external_ratings.json",
  rosterFoundation: "./data/roster_foundation.json",
  rosterAssets: "./data/roster_assets.json",
  hfa: "./data/hfa_2026.json",
  results: "./data/results.json",
  liveScores: "./data/live_scores.json",
  openWeeklyRatings: "./data/open_weekly_ratings.json",
  teamMetricProfiles: "./data/team_metric_profiles.json",
  teamMarketPerformance: "./data/team_market_performance.json",
  scheduleContext: "./data/schedule_context.json",
  thiObservedRatings: "./data/thi_observed_ratings.json",
  thiPowerRatings: "./data/thi_power_ratings.json",
  cfbThiIndex: "./data/cfb_thi_index.json",
  cfpProjection: "./data/cfp_projection.json",
  rosterNotes: "./data/roster_notes.json",
  postseasonAvailability: "./data/postseason_availability.json",
  postseasonRegistry: "./data/postseason_game_registry.json",
  cfpFirstRoundOpening: "./data/cfp_first_round_opening.json",
  teamIntelligence: "./data/team_intelligence.json",
  marketHistory: "./data/market_history.json",
  predictionArchive: "./data/reports/prediction_archive.json",
};

let metricsData = null;
let scheduleData = null;
let oddsData = null;
let projectionsData = null;
let signalReportData = null;
let advancedMetricsData = null;
let externalRatingsData = null;
let rosterFoundationData = null;
let rosterAssetsData = null;
let rosterAssetsPromise = null;
let hfaData = null;
let resultsData = null;
let liveScoresData = null;
let openWeeklyRatingsData = null;
let teamMetricProfilesData = null;
let teamMarketPerformanceData = null;
let scheduleContextData = null;
let thiObservedRatingsData = null;
let thiPowerRatingsData = null;
let cfbThiIndexData = null;
let cfpProjectionData = null;
let rosterNotesData = null;
let postseasonAvailabilityData = null;
let teamIntelligenceData = null;
let marketHistoryData = null;
let predictionArchiveData = null;

let teams = {};
let projections = [];
let seasonProjections = {};

let currentWeek = null;
let currentSearch = "";
let currentProjectionSort = "edge";
let currentRatingsMode = "overview";
let currentTeamConference = "ALL";
let currentAdvancedSample = "non_garbage";
let currentDossierTeamName = null;
let tapeTeamA = null;
let tapeTeamB = null;
let tapeVenue = "neutral";
let detailReturnState = null;


// ============================================================================
// HELPERS
// ============================================================================

function hasValue(value) {
  return value !== null && value !== undefined && !Number.isNaN(Number(value));
}

function parseDataTimestamp(value) {
  if (!value) return null;
  const text = String(value);
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeJsString(value) {
  return String(value ?? "")
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'");
}

function formatNumber(value, digits = 1) {
  if (!hasValue(value)) return "—";
  return Number(value).toFixed(digits);
}

function formatSigned(value, digits = 1) {
  if (!hasValue(value)) return "—";
  const number = Number(value);
  return number > 0 ? `+${number.toFixed(digits)}` : number.toFixed(digits);
}

function formatEPA(value) {
  if (!hasValue(value)) return "—";
  const number = Number(value);
  return number > 0 ? `+${number.toFixed(3)}` : number.toFixed(3);
}

function formatPercent(value, digits = 1) {
  if (!hasValue(value)) return "—";
  return `${Number(value).toFixed(digits)}%`;
}

function formatRate(value, digits = 1) {
  if (!hasValue(value)) return "—";
  const number = Number(value);
  if (number < 0 || number > 100) return "—";
  return `${number.toFixed(digits)}%`;
}

function recordText(team) {
  const publicRecord = publicResultsRecord(team?.team);
  if (publicRecord.games > 0) {
    return `${publicRecord.wins}-${publicRecord.losses}`;
  }

  const record = team?.record;
  if (!record) return "—";
  return `${record.wins ?? 0}-${record.losses ?? 0}`;
}

function resultTeamKey(value) {
  const key = String(value ?? "")
    .toLowerCase()
    .replace(/university/g, "")
    .replace(/[^a-z0-9]+/g, "");

  const aliases = {
    armywestpoint: "army",
    fiu: "floridainternational",
    flaatlantic: "floridaatlantic",
    gasouthern: "georgiasouthern",
    iowast: "iowastate",
    jacksonvillest: "jacksonvillestate",
    middletenn: "middletennessee",
    mississippist: "mississippistate",
    niu: "northernillinois",
    southfla: "southflorida",
    southernmiss: "southernmississippi",
    ulm: "ulmonroe",
    westernky: "westernkentucky",
  };

  return aliases[key] ?? key;
}

function publicResultsRecord(teamName) {
  const teamKey = resultTeamKey(teamName);
  const games = Array.isArray(resultsData?.games) ? resultsData.games : [];
  let wins = 0;
  let losses = 0;

  games.forEach(game => {
    const isFinal =
      game?.game_state === "final" ||
      game?.status === "completed";

    if (!isFinal) return;

    const homeKey = resultTeamKey(game?.home_team);
    const awayKey = resultTeamKey(game?.away_team);
    if (teamKey !== homeKey && teamKey !== awayKey) return;

    const homePoints = Number(game?.home_points);
    const awayPoints = Number(game?.away_points);
    if (!Number.isFinite(homePoints) || !Number.isFinite(awayPoints)) return;

    const teamPoints = teamKey === homeKey ? homePoints : awayPoints;
    const opponentPoints = teamKey === homeKey ? awayPoints : homePoints;
    if (teamPoints > opponentPoints) wins += 1;
    if (teamPoints < opponentPoints) losses += 1;
  });

  return { wins, losses, games: wins + losses };
}

function canonicalSignal(status) {
  if (!status || status === "NO MARKET") return "NO LINE";

  switch (status) {
    case "AGREE W/ MARKET":
    case "ALIGNED":
      return "ALIGNED";
    case "LEAN":
    case "SLIGHT EDGE":
    case "SMALL EDGE":
      return "SMALL EDGE";
    case "EDGE":
    case "PLAY":
      return "PLAY";
    case "STRONG EDGE":
    case "MATERIAL DISAGREEMENT":
      return "MATERIAL DISAGREEMENT";
    case "OUTLIER":
      return "OUTLIER";
    default:
      return status;
  }
}

function statusClass(status) {
  switch (canonicalSignal(status)) {
    case "MATERIAL DISAGREEMENT": return "material";
    case "PLAY": return "play";
    case "SMALL EDGE": return "small-edge";
    case "OUTLIER": return "outlier";
    case "ALIGNED": return "agree";
    default: return "inline";
  }
}

function displayStatus(status) {
  return ({
    "SMALL EDGE": "SMALL DISAGREEMENT",
    "PLAY": "NOTABLE DISAGREEMENT",
    "MATERIAL DISAGREEMENT": "MAJOR DISAGREEMENT",
  })[canonicalSignal(status)] || canonicalSignal(status);
}

function reviewedSpreadStatus(review) {
  if (!review?.editorial) return "REVIEWED SPREAD";
  const label = String(review.label || "").toUpperCase();
  return ({
    "SMALL DISAGREEMENT": "SMALL EDGE",
    "NOTABLE DISAGREEMENT": "PLAY",
    "MAJOR DISAGREEMENT": "MATERIAL DISAGREEMENT",
  })[label] || "REVIEWED SPREAD";
}

function signalStats(status) {
  const signal = canonicalSignal(status);
  return signalReportData?.signals?.[signal] ?? null;
}

function signalConfidence(status) {
  if (canonicalSignal(status) === "NO LINE") return "—";
  return signalStats(status)?.confidence ?? "DEVELOPING";
}

function signalSampleSize(status) {
  if (canonicalSignal(status) === "NO LINE") return null;
  const value = Number(signalStats(status)?.sample?.ats_decisions);
  return Number.isFinite(value) ? value : null;
}

function marketCoverage(game) {
  const books = Number(game?.market?.spread_books || 0);
  if (!hasValue(game?.market?.home_spread)) return { books: 0, state: "no-market", label: "No market" };
  if (books < 3) return { books, state: "isolated", label: `ISOLATED PRICE [${books} book${books === 1 ? "" : "s"}]` };
  return { books, state: "consensus", label: `${books} books` };
}

function marketSourceLabel(game) {
  const market = game?.market;
  if (game?.schedule_phase !== "bowl" || !market) return market?.bookmaker || "";
  const hasSpread = hasValue(market.home_spread);
  const count = Number(hasSpread ? market.spread_books : market.total_books);
  if (count !== 1) return market.bookmaker || "";
  const quote = market.book_lines?.find(book => hasSpread
    ? book.spread?.home_spread === market.home_spread
    : book.total?.total === market.total);
  return quote?.bookmaker ? `${quote.bookmaker} · 1 book` : "1 sportsbook";
}

function marketDisagreementDriver(game) {
  const status = canonicalSignal(game?.comparison?.signal ?? game?.comparison?.status);
  if (status !== "OUTLIER") return null;
  const history = marketHistoryData?.games?.[String(game?.game_id)] ?? {};
  const first = history.first_captured_home_spread ?? history.open_home_spread;
  const current = history.current_home_spread ?? game?.market?.home_spread;
  const model = game?.projection?.home_spread;
  if (![first, current, model].every(hasValue)) return "Origin unavailable";
  const openingGap = Math.abs(Number(model) - Number(first));
  const currentGap = Math.abs(Number(model) - Number(current));
  const move = Math.abs(Number(current) - Number(first));
  if (move < 0.25) return "Opening disagreement";
  if (currentGap >= openingGap + 1) return "Market move amplified gap";
  if (currentGap <= openingGap - 1) return "Market moved toward THI";
  return "Mixed opening + movement gap";
}

function updateProjectionDataAnchor() {
  const node = document.getElementById("projection-data-anchor");
  if (!node) return;
  const generated = projectionsData?.meta?.generated || oddsData?.meta?.generated;
  const parsed = parseDataTimestamp(generated);
  const snapshot = parsed
    ? parsed.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York", timeZoneName: "short" })
    : "awaiting refresh";
  node.textContent = `${currentWeek === null ? "Active period" : projectionPeriodLabel(currentWeek)} · all times Eastern · market snapshot ${snapshot}`;
}

function confidenceClass(confidence) {
  switch (String(confidence || "").toUpperCase()) {
    case "ESTABLISHED": return "confidence-established";
    case "VALIDATED": return "confidence-validated";
    case "DEVELOPING": return "confidence-developing";
    default: return "agree";
  }
}

function signalRecordText(status) {
  if (canonicalSignal(status) === "NO LINE") return "—";
  return signalStats(status)?.record?.record_text ?? "0-0";
}

function signalAtsText(status) {
  if (canonicalSignal(status) === "NO LINE") return "No market";
  const pct = signalStats(status)?.record?.ats_win_pct_ex_pushes;
  return hasValue(pct) ? `${formatNumber(pct, 1)}% ATS` : "ATS tracking";
}

function signalClvText(status) {
  const clv = signalStats(status)?.clv?.average_clv_points;
  return hasValue(clv) ? `${formatSigned(clv, 2)} avg CLV` : "CLV tracking";
}

function signalBeatCloseText(status) {
  const pct = signalStats(status)?.clv?.beat_close_pct_ex_pushes;
  return hasValue(pct) ? `${formatNumber(pct, 1)}% beat close` : "Beat-close tracking";
}

function statusEdgeClass(status) {
  switch (canonicalSignal(status)) {
    case "MATERIAL DISAGREEMENT": return "edge-material";
    case "PLAY": return "edge-play";
    case "SMALL EDGE": return "edge-small";
    case "OUTLIER": return "edge-outlier";
    default: return "";
  }
}

function shortSpread(spread) {
  if (!hasValue(spread)) return "—";
  const number = Number(spread);
  if (number === 0) return "PK";
  return formatSigned(number);
}

function gameDateText(dateString) {
  if (!dateString) return "TBD";
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "TBD";
  const text = date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });
  return `${text} ET`;
}

function gameBroadcastText(game) {
  const gameId = String(game?.game_id ?? "");
  return String(
    window.THIConditionsData?.games?.[gameId]?.network ?? game?.network ?? ""
  ).trim();
}

function gameKickoffText(game) {
  return game.fixture_pending && !game.start_date ? "Dec. 18–19 · Kickoff TBD" : gameDateText(game.start_date);
}

function gameVenueText(game) {
  return [game?.venue, game?.venue_location].filter(Boolean).join(" · ").trim();
}

function metricRank(team, section, rankField, value) {
  if (!hasValue(value)) return "";
  const rank = team?.[section]?.[rankField];
  if (!rank || rank <= 0) return "";
  return `#${rank}`;
}

function powerRank(team) {
  const rank = cfbThiRank(team?.team);
  return rank ? `#${rank}` : "—";
}

function cfbThiRank(teamName) {
  const rank = Number(window.THICfbPowerRankByTeam?.get(String(teamName)));
  return Number.isFinite(rank) && rank > 0 ? rank : null;
}

function spPlusRank(team, field) {
  const target = team?.sp_plus?.[field];
  if (!hasValue(target)) return "";

  const ascending = field === "defense";
  const values = Object.values(teams)
    .filter(item => hasValue(item?.sp_plus?.[field]))
    .map(item => Number(item.sp_plus[field]));

  const targetNumber = Number(target);
  const better = values.filter(value =>
    ascending ? value < targetNumber : value > targetNumber
  ).length;

  return `#${better + 1} Overall`;
}

function teamLogoInitials(teamName) {
  const words = String(teamName || "?").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return words.slice(0, 2).map(word => word[0]).join("").toUpperCase();
}

function teamLogoMarkup(teamName, size = "table") {
  const external = externalRatingsData?.teams?.[teamName] ?? {};
  const logo = external.logo || external.logo_dark || "";
  const color = String(external.color || "18212b").replace(/^#/, "");
  const initials = escapeHtml(teamLogoInitials(teamName));

  return `
    <span
      class="team-logo team-logo-${escapeHtml(size)}"
      style="--team-color:#${escapeHtml(color)}"
      aria-hidden="true"
    >
      ${
        logo
          ? `
            <img
              src="${escapeHtml(logo)}"
              alt=""
              loading="lazy"
              onerror="
                this.style.display='none';
                this.nextElementSibling.style.display='grid';
              "
            >
            <span
              class="team-logo-fallback"
              style="display:none;"
            >${initials}</span>
          `
          : `
            <span class="team-logo-fallback">${initials}</span>
          `
      }
    </span>
  `;
}

window.teamLogoMarkup = teamLogoMarkup;

function average(values) {
  const valid = values.filter(hasValue).map(Number);
  if (!valid.length) return null;
  return valid.reduce((sum, value) => sum + value, 0) / valid.length;
}

function openWeeklyTeam(teamName) {
  return openWeeklyRatingsData?.teams?.[teamName] ?? null;
}

function openWeeklyRating(teamName) {
  return openWeeklyTeam(teamName)?.rating ?? null;
}

function openWeeklyRank(teamName) {
  const rank = openWeeklyTeam(teamName)?.rank;
  return hasValue(rank) ? `#${Number(rank)}` : "—";
}

function conferenceStandings() {
  const grouped = new Map();

  Object.values(teams).forEach(team => {
    const conference = team.conference || "Independent";
    if (!grouped.has(conference)) grouped.set(conference, []);
    grouped.get(conference).push(team);
  });

  return Array.from(grouped, ([conference, members]) => {
    const liveMembers = members.filter(team =>
      livePlays(team, "offense") > 0 && livePlays(team, "defense") > 0
    );
    const topTeam = [...members].sort(
      (a, b) => Number(b.power_rating ?? -999) - Number(a.power_rating ?? -999)
    )[0];

    return {
      conference,
      teamCount: members.length,
      liveCount: liveMembers.length,
      topTeam: topTeam?.team || "—",
      modelRating: average(members.map(team => team.power_rating)),
      openRating: average(members.map(team => openWeeklyRating(team.team))),
      spPlus: average(members.map(team => team?.sp_plus?.overall)),
      netEpa: average(liveMembers.map(team => liveNet(team, "epa_play"))),
      netSuccess: average(liveMembers.map(team => liveNet(team, "success_rate"))),
      offExplosive: average(liveMembers.map(team => liveValue(team, "offense", "explosive_rate"))),
      defHavoc: average(liveMembers.map(team => liveValue(team, "defense", "havoc_rate"))),
    };
  }).sort((a, b) => Number(b.modelRating ?? -999) - Number(a.modelRating ?? -999));
}

function conferenceNames() {
  return [...new Set(
    Object.values(teams).map(team => team.conference || "FBS Independents")
  )].sort((a, b) => a.localeCompare(b));
}

const CONFERENCE_GROUPS = {
  P4: new Set(["ACC", "Big 12", "Big Ten", "SEC"]),
  G6: new Set(["American Athletic", "Conference USA", "Mid-American", "Mountain West", "Pac-12", "Sun Belt"]),
};

function matchesTeamConference(conference, filter) {
  if (filter === "ALL") return true;
  return CONFERENCE_GROUPS[filter]
    ? CONFERENCE_GROUPS[filter].has(conference)
    : conference === filter;
}

function filteredTeamsByConference() {
  const data = sortedTeams();
  if (currentTeamConference === "ALL") return data;
  return data.filter(team => matchesTeamConference(
    team.conference || "FBS Independents", currentTeamConference
  ));
}

function conferenceFilterMarkup(
  idSuffix,
  label = "Filter teams by conference",
  count = filteredTeamsByConference().length
) {
  const selectId = `conference-team-filter-${idSuffix}`;
  return `
    <div class="conference-filter-bar">
      <label class="conference-filter-label" for="${selectId}">
        Conference
      </label>
      <select
        id="${selectId}"
        class="conference-filter-select"
        aria-label="${escapeHtml(label)}"
        onchange="setTeamConference(this.value)"
      >
        <option value="ALL" ${currentTeamConference === "ALL" ? "selected" : ""}>
          All Conferences
        </option>
        <option value="P4" ${currentTeamConference === "P4" ? "selected" : ""}>Power 4</option>
        <option value="G6" ${currentTeamConference === "G6" ? "selected" : ""}>Group of Six</option>
        ${conferenceNames().map(conference => `
          <option
            value="${escapeHtml(conference)}"
            ${currentTeamConference === conference ? "selected" : ""}
          >${escapeHtml(conference)}</option>
        `).join("")}
      </select>
      <span class="conference-filter-count">
        ${count} teams
      </span>
    </div>
  `;
}

function getTeam(name) {
  return teams?.[name] ?? null;
}


// ============================================================================
// SPREAD DISPLAY
// ============================================================================

function favoredLine(homeTeam, awayTeam, homeSpread) {
  if (!hasValue(homeSpread)) return "—";
  const spread = Number(homeSpread);
  if (spread === 0) return "Pick'em";
  if (spread < 0) return `${homeTeam} ${formatSigned(spread, 1)}`;
  return `${awayTeam} ${formatSigned(-spread, 1)}`;
}

function marketSideForTeam(teamName, homeTeam, awayTeam, homeSpread) {
  if (!hasValue(homeSpread)) return "—";
  const spread = Number(homeSpread);
  if (teamName === homeTeam) return `${homeTeam} ${formatSigned(spread, 1)}`;
  if (teamName === awayTeam) return `${awayTeam} ${formatSigned(-spread, 1)}`;
  return "—";
}


// ============================================================================
// LIVE DATA HELPERS
// ============================================================================

function liveSection(team, section) {
  return team?.[section]?.live_2026 ?? {};
}

function liveValue(team, section, field) {
  const value = liveSection(team, section)?.[field];
  return hasValue(value) ? Number(value) : null;
}

function livePlays(team, section) {
  const value = liveSection(team, section)?.n_plays;
  return hasValue(value) ? Number(value) : 0;
}

function liveNet(team, field) {
  const offense = liveValue(team, "offense", field);
  const defense = liveValue(team, "defense", field);
  if (offense === null || defense === null) return null;
  return offense - defense;
}

function liveSampleLabel(team) {
  const openTeam = openWeeklyTeam(team?.team);
  const openOffense = Number(openTeam?.sample?.offense ?? 0);
  const openDefense = Number(openTeam?.sample?.defense ?? 0);

  if (hasValue(openTeam?.live_rating)) {
    return `Week ${openWeeklyRatingsData?.meta?.through_week ?? "—"} open-data sample available`;
  }

  if (openOffense > 0 || openDefense > 0) {
    return "Open-data sample developing";
  }

  const offense = livePlays(team, "offense");
  const defense = livePlays(team, "defense");
  return offense > 0 && defense > 0
    ? "2026 live sample available"
    : "Preseason model only";
}


// ============================================================================
// SEASON HELPERS
// ============================================================================

function getSeasonProjection(teamName) {
  return seasonProjections?.[teamName] ?? null;
}

function usefulWinDistribution(distribution) {
  if (!distribution) return [];

  const entries = Object.entries(distribution)
    .map(([wins, probability]) => ({
      wins: Number(wins),
      probability: Number(probability),
    }))
    .filter(item => !Number.isNaN(item.wins) && !Number.isNaN(item.probability));

  if (!entries.length) return [];

  const meaningful = entries.filter(item => item.probability >= 0.5);
  if (!meaningful.length) return entries;

  const minWins = Math.min(...meaningful.map(item => item.wins));
  const maxWins = Math.max(...meaningful.map(item => item.wins));

  return entries.filter(
    item => item.wins >= Math.max(0, minWins - 1) && item.wins <= maxWins + 1
  );
}

function seasonLocationLabel(location) {
  if (location === "home") return "vs";
  if (location === "away") return "@";
  return "N";
}

function projectionSourceLabel(source) {
  if (source === "fcs_fallback") return "FCS fallback";
  if (source === "completed_result") return "Final";
  return "Model";
}


// ============================================================================
// VIEW SWITCHING + DYNAMIC STYLES
// ============================================================================

function activeViewName() {
  const active = document.querySelector(".view.active");
  return active?.id?.replace(/^view-/, "") || "projections";
}

function projectionFilterState() {
  return window.hammerProjectionFilters?.getState?.() ?? {};
}

function captureNavigationState(viewName = activeViewName()) {
  return {
    hammerNavigation: true,
    view: viewName,
    scrollY: Math.max(0, Math.round(window.scrollY || 0)),
    week: currentWeek,
    search: currentSearch,
    projectionSort: currentProjectionSort,
    ratingsMode: currentRatingsMode,
    teamConference: currentTeamConference,
    status: window.hammerStatusControls?.getActiveStatus?.() || "all",
    projectionFilters: projectionFilterState()
  };
}

function restoreNavigationState(state) {
  if (!state) return;

  if (state.week !== null && state.week !== undefined) {
    currentWeek = normalizeProjectionPeriod(state.week);
  }
  if (typeof state.search === "string") currentSearch = state.search;
  if (typeof state.projectionSort === "string") currentProjectionSort = state.projectionSort;
  if (typeof state.ratingsMode === "string") currentRatingsMode = state.ratingsMode;
  if (typeof state.teamConference === "string") {
    currentTeamConference = state.teamConference;
  }

  if (state.view === "projections") {
    window.hammerProjectionFilters?.setState?.(
      state.projectionFilters || {},
      { render: false }
    );

    buildWeekTabs();
    renderProjections();

    const search = document.getElementById("team-search");
    if (search) search.value = currentSearch;
    const projectionSort = document.getElementById("projection-sort");
    if (projectionSort) projectionSort.value = currentProjectionSort;

    window.hammerStatusControls?.setActiveStatus?.(
      state.status || "all",
      { emit: true }
    );
  } else if (state.view === "ratings") {
    renderRatings();
  }

  switchView(state.view || "projections", {
    scrollY: Number(state.scrollY || 0),
    updateHistory: false
  });
}

function detailHash(viewName, value) {
  return `#${viewName}=${encodeURIComponent(String(value || ""))}`;
}

function updateDetailBackButton(viewName, returnView) {
  const view = document.getElementById(`view-${viewName}`);
  const button = view?.querySelector(".back-button");
  if (!button) return;

  const destinations = {
    projections: "projections",
    ratings: "ratings",
    dossier: "team dossier",
    matchup: "matchup",
    tape: "matchup analysis"
  };
  const destination = destinations[returnView] ? returnView : "projections";
  button.textContent = `← Back to ${destinations[destination]}`;
  button.setAttribute("onclick", `returnFromDetail('${destination}')`);
}

function enterDetailView(viewName, detail = {}) {
  const returnState = captureNavigationState();
  detailReturnState = returnState;

  history.replaceState(returnState, "", window.location.href);

  const detailState = {
    hammerNavigation: true,
    view: viewName,
    scrollY: 0,
    detail,
    returnState
  };

  const key = detail.gameId || detail.teamName || "detail";
  history.pushState(detailState, "", detailHash(viewName, key));
  updateDetailBackButton(viewName, returnState.view);
  switchView(viewName, { updateHistory: false });
}

function returnFromDetail(fallbackView = "projections") {
  if (history.state?.returnState) {
    history.back();
    return;
  }

  restoreNavigationState(
    detailReturnState || {
      ...captureNavigationState(fallbackView),
      view: fallbackView,
      scrollY: 0
    }
  );
}

window.addEventListener("popstate", event => {
  const state = event.state;

  if (!state?.hammerNavigation) {
    restoreNavigationState(detailReturnState || {
      ...captureNavigationState("projections"),
      view: "projections",
      scrollY: 0
    });
    return;
  }

  if (state.view === "matchup" && state.detail?.gameId) {
    const game = findGame(state.detail.gameId);
    if (game) {
      window.THIAnalytics?.viewMatchup({
        sport: "CFB",
        matchup_id: String(state.detail.gameId),
        away_team: game.away?.team,
        away_team_id: game.away?.team_id,
        home_team: game.home?.team,
        home_team_id: game.home?.team_id
      });
      renderMatchup(game);
    }
    detailReturnState = state.returnState || detailReturnState;
    updateDetailBackButton("matchup", detailReturnState?.view);
    switchView("matchup", { updateHistory: false, scrollY: state.scrollY || 0 });
    return;
  }

  if (state.view === "dossier" && state.detail?.teamName) {
    const team = getTeam(state.detail.teamName);
    if (team) {
      window.THIAnalytics?.viewTeam({
        sport: "CFB",
        team_name: state.detail.teamName,
        team_id: team?.team_id
      });
      currentDossierTeamName = state.detail.teamName;
      renderDossier(team);
      ensureRosterAssetsLoaded().then(() => {
        if (currentDossierTeamName === state.detail.teamName) renderDossier(team);
      });
    }
    detailReturnState = state.returnState || detailReturnState;
    updateDetailBackButton("dossier", detailReturnState?.view);
    switchView("dossier", { updateHistory: false, scrollY: state.scrollY || 0 });
    return;
  }

  restoreNavigationState(state);
});

function switchView(viewName, options = {}) {
  if (viewName === "teams") viewName = "ratings";
  document.querySelectorAll(".view").forEach(view => view.classList.remove("active"));

  const requested = document.getElementById(`view-${viewName}`);
  if (requested) requested.classList.add("active");

  if (requested && !["matchup", "dossier"].includes(viewName)) {
    window.THIAnalytics?.navigate({
      sport: "CFB",
      section: viewName
    });
  }

  document.querySelectorAll(".nav-item").forEach(button => {
    button.classList.toggle("active", button.dataset.view === viewName);
  });

  const targetScroll = Number.isFinite(Number(options.scrollY))
    ? Number(options.scrollY)
    : 0;

  window.requestAnimationFrame(() => {
    window.scrollTo({
      top: targetScroll,
      behavior: options.behavior || "auto"
    });
  });
}

function ensureMatchupView() {
  if (!document.getElementById("view-matchup")) {
    const main = document.querySelector("main.page");
    if (main) {
      const section = document.createElement("section");
      section.id = "view-matchup";
      section.className = "view";
      section.innerHTML = `
        <button class="back-button" onclick="returnFromDetail('projections')">
          ← Back to projections
        </button>
        <div id="matchup-container"></div>
      `;
      main.appendChild(section);
    }
  }

  if (document.getElementById("cfb-signal-system-v1")) return;

  const style = document.createElement("style");
  style.id = "cfb-signal-system-v1";
  style.textContent = `
    .projection-table tbody tr.game-row { cursor:pointer; }
    .projection-table tbody tr.game-row:hover { background:#fafaf8; }

    .status.small-edge {
      background:#edf3fb;
      color:#355f91;
      border:1px solid #c9d7e8;
    }

    .status.play {
      background:var(--green);
      color:#ffffff;
      border:1px solid var(--green);
    }

    .status.material {
      background:#c77700;
      color:#ffffff;
      border:1px solid #ad6500;
    }

    .status.outlier {
      background:#fff0df;
      color:#9a4d00;
      border:1px solid #e6b77d;
    }

    .confidence-developing {
      background:#f8e7a1 !important;
      color:#4e3b00 !important;
      border:1px solid #d9bd53 !important;
    }

    .confidence-validated {
      background:var(--green) !important;
      color:#ffffff !important;
      border:1px solid var(--green) !important;
    }

    .confidence-established {
      background:#5b4bc4 !important;
      color:#ffffff !important;
      border:1px solid #4a3cab !important;
      box-shadow:0 0 0 1px rgba(91,75,196,.08);
    }

    .status.agree {
      background: #f4f4f2;
      color: var(--muted);
      border: 1px solid var(--border);
      min-width: 116px;
    }

    .disagreement-number.material { color:#b86600; }
    .disagreement-number.play { color:var(--green); }
    .disagreement-number.small-edge { color:#355f91; }
    .disagreement-number.outlier { color:#9a4d00; }
    .disagreement-number.agree { color:var(--muted); }

    .summary-material { color:#b86600; font-weight:600; }
    .summary-play { color:var(--green); font-weight:600; }
    .summary-small { color:#355f91; font-weight:600; }
    .summary-outlier { color:#9a4d00; font-weight:600; }

    .signal-guide {
      margin:16px 0 18px;
      background:var(--surface);
      border:1px solid var(--border);
      border-radius:12px;
      overflow:hidden;
    }

    .signal-guide summary {
      list-style:none;
      cursor:pointer;
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:18px;
      padding:14px 16px;
      font-weight:700;
      font-size:12px;
    }

    .signal-guide summary::-webkit-details-marker { display:none; }
    .signal-guide summary::after { content:"+"; font-family:var(--mono); color:var(--muted); font-size:16px; }
    .signal-guide[open] summary::after { content:"−"; }
    .signal-guide-body { border-top:1px solid var(--border); padding:16px; }
    .signal-guide-copy { color:var(--muted); font-size:11px; line-height:1.6; margin-bottom:14px; max-width:960px; }
    .signal-legend-grid { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:8px; margin-bottom:14px; }
    .signal-legend-item { border:1px solid var(--border); border-radius:9px; padding:11px; min-width:0; }
    .signal-legend-name { font-family:var(--mono); font-size:9px; font-weight:700; letter-spacing:.5px; }
    .signal-legend-range { margin-top:5px; color:var(--muted); font-size:10px; }
    .confidence-legend { display:flex; flex-wrap:wrap; gap:8px 12px; align-items:center; }
    .confidence-legend-note { color:var(--muted); font-size:10px; line-height:1.5; }
    .signal-record { color:var(--muted); font-size:9px; margin-top:5px; font-family:var(--mono); white-space:nowrap; }

    .matchup-header {
      display:flex; justify-content:space-between; align-items:flex-start;
      gap:24px; margin-bottom:24px;
    }

    .matchup-title {
      font-size:34px; line-height:1.06; font-weight:800;
      letter-spacing:-1.2px; margin-top:4px;
    }

    .matchup-subtitle {
      color:var(--muted); margin-top:9px; font-size:12px;
    }

    .cfb-script-simulator {
      margin:18px 0; padding:20px; border:1px solid var(--border-dark);
      border-radius:12px; background:var(--surface);
    }
    .cfb-script-heading { display:flex; align-items:flex-start; justify-content:space-between; gap:18px; }
    .cfb-script-display-only {
      flex:0 0 auto; padding:6px 9px; border:1px solid var(--border);
      border-radius:999px; color:var(--muted); font:700 8px var(--mono);
      letter-spacing:.7px; text-transform:uppercase;
    }
    .cfb-script-intro {
      max-width:920px; margin:9px 0 16px; color:var(--muted);
      font-size:11px; line-height:1.55;
    }
    .cfb-script-results {
      display:grid; grid-template-columns:repeat(5,minmax(0,1fr));
      border:1px solid var(--border); border-radius:10px; overflow:hidden;
    }
    .cfb-script-score, .cfb-script-stat { min-width:0; padding:14px; border-right:1px solid var(--border); }
    .cfb-script-results > :last-child { border-right:0; }
    .cfb-script-score span, .cfb-script-stat span {
      display:block; overflow:hidden; color:var(--muted); font:700 8px var(--mono);
      letter-spacing:.45px; text-overflow:ellipsis; text-transform:uppercase; white-space:nowrap;
    }
    .cfb-script-score strong, .cfb-script-stat strong {
      display:block; margin-top:7px; font:800 20px var(--mono);
      overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
    }
    .cfb-script-controls {
      display:grid; grid-template-columns:auto minmax(280px,1fr); align-items:center;
      gap:22px; margin-top:16px;
    }
    .cfb-script-presets { display:flex; gap:7px; }
    .cfb-script-presets button {
      min-width:76px; padding:9px 12px; border:1px solid var(--border);
      border-radius:8px; background:transparent; color:var(--text); cursor:pointer;
      font:700 9px var(--mono); text-transform:uppercase;
    }
    .cfb-script-presets button:hover, .cfb-script-presets button.is-active {
      border-color:var(--green); background:var(--green); color:#fff;
    }
    .cfb-script-slider { display:grid; gap:7px; }
    .cfb-script-slider > span {
      display:flex; justify-content:space-between; gap:16px; color:var(--muted);
      font:700 9px var(--mono); text-transform:uppercase;
    }
    .cfb-script-slider > span strong { color:var(--text); font-size:12px; }
    .cfb-script-slider input { width:100%; accent-color:var(--green); }
    .cfb-script-slider small { color:var(--muted); font:600 8px var(--mono); }
    .cfb-script-method {
      display:flex; justify-content:space-between; gap:16px; margin-top:13px;
      padding-top:12px; border-top:1px solid var(--border); color:var(--muted);
      font-size:9px; line-height:1.5;
    }

    .model-edge-banner {
      background:var(--surface); border:1px solid var(--border-dark);
      border-radius:12px; padding:18px 20px; margin-bottom:18px;
      display:flex; justify-content:space-between; align-items:center; gap:20px;
    }

    .model-edge-title, .analysis-label, .analysis-panel-title,
    .season-summary-label {
      font-family:var(--mono); color:var(--muted);
      font-size:9px; letter-spacing:1.2px; text-transform:uppercase;
    }

    .model-edge-title { margin-bottom:7px; }

    .model-edge-side {
      font-size:26px; font-weight:800; letter-spacing:-0.8px;
    }

    .model-edge-context, .analysis-small, .season-summary-note {
      color:var(--muted); font-size:11px; margin-top:6px; line-height:1.4;
    }

    .edge-material { color:#b86600; }
    .edge-play { color:var(--green); }
    .edge-small { color:#355f91; }
    .edge-outlier { color:#9a4d00; }

    .analysis-grid {
      display:grid; grid-template-columns:repeat(4,minmax(0,1fr));
      gap:10px; margin-bottom:18px;
    }

    .analysis-card, .season-summary-card {
      background:var(--surface); border:1px solid var(--border);
      border-radius:12px; padding:18px;
    }

    .dossier-rank-inline {
      color:var(--muted);
      font-family:var(--mono);
      font-size:10px;
      font-weight:500;
      letter-spacing:0;
      white-space:nowrap;
    }

    .team-with-logo {
      display:inline-flex; align-items:center; gap:9px; min-width:0;
    }

    .team-logo {
      position:relative; display:inline-grid; place-items:center; flex:0 0 auto;
      overflow:hidden; border-radius:50%; background:#f2f2ef;
      border:1px solid rgba(24,33,43,.08);
    }

    .team-logo-table { width:25px; height:25px; }
    .team-logo-projection { width:22px; height:22px; }
    .team-logo-matchup { width:44px; height:44px; }
    .team-logo-dossier { width:58px; height:58px; }

    .team-logo img {
      position:absolute; inset:2px; width:calc(100% - 4px); height:calc(100% - 4px);
      object-fit:contain; z-index:2;
    }

    .team-logo-fallback {
      color:var(--team-color); font-family:var(--mono); font-size:8px;
      font-weight:800; letter-spacing:-.3px;
    }

    .team-logo-dossier .team-logo-fallback { font-size:13px; }
    .dossier-team-heading { display:flex; align-items:center; gap:14px; }

    .ratings-toggle {
      display:flex;
      gap:6px;
      padding:12px 16px;
      border-bottom:1px solid var(--border);
      background:var(--surface);
    }

    .ratings-toggle-button {
      appearance:none;
      border:1px solid var(--border);
      border-radius:999px;
      background:#ffffff;
      color:var(--muted);
      cursor:pointer;
      font-family:var(--mono);
      font-size:9px;
      font-weight:700;
      letter-spacing:.5px;
      padding:8px 12px;
      text-transform:uppercase;
    }

    .ratings-toggle-button.active {
      background:var(--ink);
      border-color:var(--ink);
      color:#ffffff;
    }

    .conference-filter-bar {
      display:flex;
      align-items:center;
      gap:10px;
      padding:12px 16px;
      border-bottom:1px solid var(--border);
      background:var(--surface);
    }

    .conference-filter-label {
      color:var(--muted);
      font-family:var(--mono);
      font-size:9px;
      font-weight:700;
      letter-spacing:.7px;
      text-transform:uppercase;
    }

    .conference-filter-select {
      appearance:none;
      min-width:190px;
      border:1px solid var(--border);
      border-radius:8px;
      background:#ffffff;
      color:var(--ink);
      cursor:pointer;
      font-family:var(--sans);
      font-size:11px;
      font-weight:600;
      padding:9px 32px 9px 11px;
      background-image:linear-gradient(45deg,transparent 50%,var(--muted) 50%),linear-gradient(135deg,var(--muted) 50%,transparent 50%);
      background-position:calc(100% - 15px) 50%,calc(100% - 11px) 50%;
      background-size:4px 4px,4px 4px;
      background-repeat:no-repeat;
    }

    .conference-filter-count {
      color:var(--muted);
      font-family:var(--mono);
      font-size:9px;
      margin-left:auto;
      white-space:nowrap;
    }

    .analysis-value {
      font-size:24px; font-weight:800; letter-spacing:-0.8px; margin-top:10px;
    }

    .analysis-layout {
      display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr);
      gap:12px;
    }

    .analysis-panel {
      background:var(--surface); border:1px solid var(--border);
      border-radius:12px; overflow:hidden;
    }

    .analysis-panel.wide { grid-column:1 / -1; }

    .analysis-panel-header {
      padding:13px 16px; border-bottom:1px solid var(--border);
      display:flex; justify-content:space-between; gap:10px; align-items:center;
    }

    .analysis-panel-body { padding:0 16px; }

    .thi-change-summary { margin:0 0 18px; }
    .thi-change-summary .analysis-panel-body { padding:15px 16px; }
    .thi-change-summary strong { display:block; font-size:16px; }
    .thi-change-summary p { margin:7px 0; color:var(--muted); font-size:12px; line-height:1.55; }
    .thi-change-summary span { color:var(--muted); font:700 8px var(--mono); letter-spacing:.45px; text-transform:uppercase; }

    .analysis-row {
      display:grid; grid-template-columns:minmax(0,1fr) auto;
      gap:18px; align-items:center; min-height:48px;
      border-bottom:1px solid #eeeeeb;
    }

    .analysis-row:last-child { border-bottom:none; }

    .analysis-row-label { color:var(--muted); font-size:12px; }

    .analysis-row-value {
      font-family:var(--mono); font-size:12px; font-weight:500; text-align:right;
    }

    .insight-card { padding:15px 0; border-bottom:1px solid #eeeeeb; }
    .insight-card:last-child { border-bottom:none; }

    .insight-title {
      font-family:var(--mono); color:var(--muted); font-size:9px;
      letter-spacing:1.1px; text-transform:uppercase; margin-bottom:5px;
    }

    .insight-text { font-size:12px; line-height:1.55; }

    .sample-warning {
      background:#fafaf8; border:1px solid var(--border); border-radius:10px;
      padding:13px 15px; color:var(--muted); font-size:11px;
      line-height:1.55; margin-bottom:12px;
    }

    .adjustment-positive { color:var(--green); }
    .adjustment-negative { color:var(--red); }
    .adjustment-neutral { color:var(--muted); }

    .win-prob-wrap { margin-top:12px; }

    .win-prob-bar {
      height:7px; border-radius:999px; overflow:hidden; background:#ecece8;
    }

    .win-prob-fill { height:100%; background:var(--green); }

    .win-prob-labels {
      display:flex; justify-content:space-between; margin-top:7px;
      font-family:var(--mono); font-size:10px; color:var(--muted);
    }

    .thi-matchup-section {
      margin:0 0 18px;
      background:var(--surface);
      border:1px solid var(--border);
      border-radius:14px;
      overflow:hidden;
    }

    .thi-matchup-section-header {
      display:flex;
      align-items:flex-start;
      justify-content:space-between;
      gap:18px;
      padding:14px 16px;
      border-bottom:1px solid var(--border);
    }

    .thi-matchup-section-title {
      font-size:15px;
      font-weight:800;
      letter-spacing:-.25px;
    }

    .thi-matchup-section-note {
      color:var(--muted);
      font-family:var(--mono);
      font-size:8px;
      line-height:1.5;
      text-align:right;
      text-transform:uppercase;
    }

    .thi-tale-grid {
      display:grid;
      grid-template-columns:minmax(180px,.72fr) minmax(320px,1.4fr) minmax(320px,1.4fr) minmax(180px,.72fr);
      gap:10px;
      padding:10px;
    }

    .thi-team-summary,
    .thi-unit-matchup {
      min-width:0;
      border:1px solid var(--border);
      border-radius:11px;
      overflow:hidden;
      background:#fff;
    }

    .thi-profile-heading,
    .thi-unit-heading {
      display:flex;
      align-items:center;
      gap:9px;
      min-height:48px;
      padding:9px 11px;
      border-bottom:1px solid var(--border);
      font-size:12px;
      font-weight:800;
    }

    .thi-unit-heading {
      justify-content:center;
      text-align:center;
    }

    .thi-profile-sample {
      padding:6px 9px;
      border-bottom:1px solid #eeeeeb;
      color:var(--muted);
      font-family:var(--mono);
      font-size:7px;
      letter-spacing:.45px;
      text-transform:uppercase;
    }

    .thi-unit-versus {
      color:var(--muted);
      font-family:var(--mono);
      font-size:8px;
      font-weight:600;
      text-transform:uppercase;
    }

    .thi-profile-stat {
      display:grid;
      grid-template-columns:minmax(0,1fr) auto auto;
      gap:7px;
      align-items:center;
      min-height:38px;
      padding:6px 9px;
      border-bottom:1px solid #eeeeeb;
    }

    .thi-profile-stat:last-child { border-bottom:none; }
    .thi-profile-label { color:var(--muted); font-size:10px; }
    .thi-profile-value { font-family:var(--mono); font-size:10px; font-weight:800; }

    .thi-metric-rank {
      display:inline-flex;
      align-items:center;
      justify-content:center;
      min-width:34px;
      border-radius:5px;
      padding:4px 6px;
      font-family:var(--mono);
      font-size:8px;
      font-weight:800;
    }

    .thi-matchup-metric-row {
      display:grid;
      grid-template-columns:minmax(72px,.82fr) minmax(105px,1.1fr) minmax(72px,.82fr);
      align-items:stretch;
      min-height:38px;
      border-bottom:1px solid #eeeeeb;
    }

    .thi-matchup-metric-row:last-child { border-bottom:none; }

    .thi-matchup-metric-label {
      display:flex;
      align-items:center;
      justify-content:center;
      padding:6px 5px;
      color:var(--muted);
      font-size:9px;
      line-height:1.2;
      text-align:center;
    }

    .thi-matchup-metric-value {
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:6px;
      padding:6px 8px;
      font-family:var(--mono);
      font-size:9px;
      font-weight:800;
    }

    .thi-matchup-metric-value:first-child { flex-direction:row-reverse; }

    .thi-band-elite { background:#087f5b; color:#fff; }
    .thi-band-strong { background:#49b783; color:#092d22; }
    .thi-band-above { background:#c9f2dd; color:#174536; }
    .thi-band-average { background:#f1f2ee; color:#4c5660; }
    .thi-band-below { background:#fff0bd; color:#74520a; }
    .thi-band-poor { background:#f5bd86; color:#713506; }
    .thi-band-critical { background:#d96860; color:#fff; }
    .thi-band-missing { background:#f5f5f2; color:#92989e; }
    .thi-band-regression {
      background:#f2ecff;
      color:#514080;
      border-color:#d8cbed !important;
    }

    .metric-row.thi-graded-metric {
      margin-bottom:3px;
      padding:9px 10px;
      border:1px solid transparent;
      border-radius:7px;
    }

    .metric-row.thi-graded-metric .metric-name,
    .metric-row.thi-graded-metric .metric-value,
    .metric-row.thi-graded-metric .metric-rank {
      color:inherit;
    }

    .metric-row.thi-graded-metric .metric-value,
    .metric-row.thi-graded-metric .metric-rank {
      font-weight:800;
    }

    .thi-observed-ratings {
      margin-top:12px;
      border:1px solid var(--border);
      border-radius:12px;
      background:#fff;
      overflow:hidden;
    }

    .thi-observed-header {
      display:flex;
      align-items:flex-start;
      justify-content:space-between;
      gap:16px;
      padding:16px;
      border-bottom:1px solid var(--border);
      background:linear-gradient(135deg,#fff 0%,#fafaf7 100%);
    }

    .thi-observed-title {
      margin-top:3px;
      color:var(--ink);
      font-size:22px;
      font-weight:900;
      letter-spacing:-.4px;
    }

    .thi-observed-description {
      max-width:760px;
      margin-top:5px;
      color:var(--muted);
      font-size:12px;
      line-height:1.55;
    }

    .thi-observed-beta {
      flex:0 0 auto;
      padding:6px 9px;
      border:1px solid #e1b83f;
      border-radius:999px;
      background:#fff4bf;
      color:#6f5200;
      font-family:var(--mono);
      font-size:9px;
      font-weight:800;
      letter-spacing:.8px;
      text-transform:uppercase;
    }

    .thi-rating-card-grid {
      display:grid;
      grid-template-columns:repeat(4,minmax(0,1fr));
      gap:10px;
      padding:14px 16px;
    }

    .thi-rating-card {
      min-width:0;
      padding:13px;
      border:1px solid var(--border);
      border-radius:9px;
    }

    .thi-rating-card-label {
      color:var(--muted);
      font-family:var(--mono);
      font-size:9px;
      font-weight:800;
      letter-spacing:.8px;
      text-transform:uppercase;
    }

    .thi-rating-card-value {
      margin-top:5px;
      font-size:27px;
      font-weight:900;
      letter-spacing:-.7px;
      line-height:1;
    }

    .thi-rating-card-rank {
      margin-top:6px;
      font-family:var(--mono);
      font-size:9px;
      font-weight:800;
      letter-spacing:.6px;
      text-transform:uppercase;
    }

    .thi-rating-profile-grid {
      display:grid;
      grid-template-columns:repeat(2,minmax(0,1fr));
      gap:12px;
      padding:0 16px 16px;
    }

    .thi-rating-table-wrap {
      overflow:hidden;
      border:1px solid var(--border);
      border-radius:9px;
    }

    .thi-rating-table-title {
      padding:10px 12px;
      border-bottom:1px solid var(--border);
      background:#f7f7f4;
      font-size:13px;
      font-weight:900;
      text-transform:uppercase;
    }

    .thi-rating-table {
      width:100%;
      border-collapse:collapse;
    }

    .thi-rating-table th,
    .thi-rating-table td {
      padding:9px 11px;
      border-bottom:1px solid var(--border);
      text-align:left;
    }

    .thi-rating-table tr:last-child td { border-bottom:0; }
    .thi-rating-table th {
      color:var(--muted);
      font-family:var(--mono);
      font-size:8px;
      letter-spacing:.7px;
      text-transform:uppercase;
    }

    .thi-rating-table th:nth-child(2),
    .thi-rating-table th:nth-child(3),
    .thi-rating-table td:nth-child(2),
    .thi-rating-table td:nth-child(3) { text-align:right; }

    .thi-rating-table td {
      font-size:11px;
      font-weight:700;
    }

    .thi-rating-table-value {
      display:inline-block;
      min-width:66px;
      padding:5px 7px;
      border-radius:5px;
      font-family:var(--mono);
      font-weight:900;
      text-align:center;
    }

    .thi-rating-reliability {
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:12px;
      padding:11px 16px;
      border-top:1px solid var(--border);
      background:#fafaf8;
      color:var(--muted);
      font-family:var(--mono);
      font-size:9px;
      line-height:1.5;
    }

    .thi-rating-reliability strong { color:var(--ink); }

    .thi-roster-assets {
      margin-top:12px;
      overflow:hidden;
    }

    .thi-roster-groups {
      display:grid;
      gap:10px;
      padding:12px 16px 16px;
    }

    .thi-roster-group {
      overflow:hidden;
      border:1px solid var(--border);
      border-radius:9px;
      background:#fff;
    }

    .thi-roster-group > summary {
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:12px;
      padding:11px 13px;
      cursor:pointer;
      list-style:none;
      background:#fafaf8;
      font-size:12px;
      font-weight:900;
      text-transform:uppercase;
    }

    .thi-roster-group > summary::-webkit-details-marker { display:none; }

    .thi-roster-count {
      color:var(--muted);
      font-family:var(--mono);
      font-size:9px;
      font-weight:700;
      letter-spacing:.5px;
    }

    .thi-roster-table-wrap { overflow-x:auto; }

    .thi-roster-table {
      width:100%;
      min-width:680px;
      border-collapse:collapse;
    }

    .thi-roster-table th,
    .thi-roster-table td {
      padding:9px 11px;
      border-top:1px solid var(--border);
      text-align:left;
    }

    .thi-roster-table th {
      color:var(--muted);
      font-family:var(--mono);
      font-size:8px;
      letter-spacing:.7px;
      text-transform:uppercase;
    }

    .thi-roster-table td {
      font-size:11px;
      font-weight:700;
    }

    .thi-roster-table td:first-child,
    .thi-roster-table td:nth-child(2),
    .thi-roster-table td:nth-child(4),
    .thi-roster-table td:nth-child(5),
    .thi-roster-usage {
      font-family:var(--mono);
    }

    .thi-roster-player-link { color:inherit; text-decoration:none; }
    .thi-roster-player-link:hover { text-decoration:underline; }

    .thi-roster-source-note {
      padding:11px 16px;
      border-top:1px solid var(--border);
      background:#fafaf8;
      color:var(--muted);
      font-family:var(--mono);
      font-size:9px;
      line-height:1.55;
    }

    .thi-availability-report {
      margin:0 0 18px;
      overflow:hidden;
      border:1px solid var(--border-dark);
      border-radius:12px;
      background:var(--surface);
    }
    .thi-availability-head {
      display:flex; align-items:flex-start; justify-content:space-between;
      gap:18px; padding:15px 17px; border-bottom:1px solid var(--border);
    }
    .thi-availability-head h3 { margin:4px 0 0; font-size:17px; }
    .thi-availability-disclosure, .thi-availability-foot {
      color:var(--muted); font-family:var(--mono); font-size:8px;
      line-height:1.55; text-transform:uppercase;
    }
    .thi-availability-disclosure { text-align:right; }
    .thi-availability-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
    .thi-availability-team { min-width:0; padding:14px 16px 16px; }
    .thi-availability-team + .thi-availability-team { border-left:1px solid var(--border); }
    .thi-availability-team-head, .thi-availability-item-top {
      display:flex; align-items:center; justify-content:space-between; gap:10px;
    }
    .thi-availability-team-head strong { font-size:12px; }
    .thi-availability-impact-summary {
      display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:12px;
    }
    .thi-availability-impact-label { color:var(--muted); font:800 8px var(--mono); letter-spacing:.4px; text-transform:uppercase; }
    .thi-availability-impact-values { display:flex; align-items:center; gap:8px; }
    .thi-availability-impact-score {
      display:inline-flex; align-items:baseline; gap:4px; min-width:58px;
      justify-content:center; padding:6px 8px; border:1px solid var(--border-dark);
      border-radius:8px; background:var(--surface-soft); font:800 14px var(--mono);
    }
    .thi-availability-impact-score small { color:var(--muted); font-size:7px; text-transform:uppercase; }
    .thi-availability-impact-tier {
      display:inline-flex; padding:4px 7px; border-radius:999px; border:1px solid var(--border);
      font:800 7px var(--mono); letter-spacing:.35px; text-transform:uppercase;
    }
    .thi-availability-impact-tier[data-tier="low"] { color:#17664f; border-color:#79b39f; background:rgba(83,196,157,.12); }
    .thi-availability-impact-tier[data-tier="moderate"] { color:#806100; border-color:#c9a93a; background:rgba(224,190,64,.14); }
    .thi-availability-impact-tier[data-tier="high"] { color:#a45300; border-color:#d58a3d; background:rgba(231,143,55,.15); }
    .thi-availability-impact-tier[data-tier="severe"] { color:#a53b34; border-color:#d4756e; background:rgba(222,84,75,.15); }
    .thi-availability-position-grid {
      display:grid; grid-template-columns:repeat(9,minmax(0,1fr)); gap:4px;
      margin-top:12px;
    }
    .thi-availability-position {
      min-width:0; padding:7px 3px; border:1px solid var(--border); border-radius:6px;
      background:var(--surface-soft); text-align:center;
    }
    .thi-availability-position span { display:block; color:var(--muted); font:700 7px var(--mono); }
    .thi-availability-position strong { display:block; margin-top:4px; font:800 10px var(--mono); }
    .thi-availability-position[data-impact="moderate"] { background:rgba(224,190,64,.12); border-color:rgba(201,169,58,.65); }
    .thi-availability-position[data-impact="high"] { background:rgba(231,143,55,.14); border-color:rgba(213,138,61,.72); }
    .thi-availability-position[data-impact="severe"] { background:rgba(222,84,75,.15); border-color:rgba(212,117,110,.76); }
    .thi-availability-source {
      color:var(--green); font-family:var(--mono); font-size:8px;
      font-weight:700; text-decoration:none; text-align:right;
    }
    .thi-availability-source:hover { text-decoration:underline; }
    .thi-availability-source.muted { color:var(--muted); }
    .thi-availability-list { margin-top:12px; }
    .thi-availability-item { padding:11px 0; border-top:1px solid var(--border); }
    .thi-availability-item-top { justify-content:flex-start; }
    .thi-availability-item-top strong { font-size:11px; }
    .thi-availability-player-measures { margin-left:auto; display:flex; align-items:center; gap:5px; flex-wrap:wrap; justify-content:flex-end; }
    .thi-availability-player-impact {
      display:inline-flex; align-items:center; gap:4px; padding:4px 7px;
      border:1px solid var(--border); border-radius:999px; background:var(--surface-soft);
      color:var(--text); font:800 8px var(--mono); white-space:nowrap;
    }
    .thi-availability-player-impact small { color:var(--muted); font-size:6px; text-transform:uppercase; }
    .thi-availability-player-value {
      display:inline-flex; align-items:center; gap:4px; padding:4px 7px;
      border:1px solid #7da5ca; border-radius:999px; background:rgba(82,139,193,.12);
      color:#235f97; font:800 8px var(--mono); white-space:nowrap;
    }
    .thi-availability-player-value small { font-size:6px; text-transform:uppercase; }
    .thi-availability-status {
      display:inline-flex; padding:4px 7px; border:1px solid var(--border);
      border-radius:999px; font-family:var(--mono); font-size:7px;
      font-weight:800; letter-spacing:.35px; text-transform:uppercase;
    }
    .thi-availability-status.out { color:#9f2d25; border-color:#e6b7b3; background:#fff0ee; }
    .thi-availability-status.doubtful { color:#9a4d00; border-color:#e6b77d; background:#fff0df; }
    .thi-availability-status.questionable { color:#775b00; border-color:#e1c45e; background:#fff8d8; }
    .thi-availability-status.available { color:#12694d; border-color:#9fcbbb; background:#e8f3ef; }
    .thi-availability-status.unknown { color:var(--muted); background:var(--surface-soft); }
    .thi-availability-copy { margin-top:8px; font-size:11px; line-height:1.55; }
    .thi-availability-meta {
      margin-top:7px; color:var(--muted); font-family:var(--mono);
      font-size:8px; line-height:1.5;
    }
    .thi-availability-meta a { color:var(--green); }
    .thi-availability-empty {
      margin-top:12px; padding:12px; border:1px dashed var(--border-dark);
      border-radius:8px; background:var(--surface-soft); color:var(--muted);
      font-size:10px; line-height:1.55;
    }
    .thi-availability-foot {
      padding:10px 16px; border-top:1px solid var(--border); background:var(--surface-soft);
    }
    .thi-availability-method {
      border-top:1px solid var(--border); background:var(--surface-soft);
    }
    .thi-availability-method summary {
      cursor:pointer; padding:10px 16px; color:var(--muted); font:800 8px var(--mono);
      letter-spacing:.4px; text-transform:uppercase;
    }
    .thi-availability-method p {
      margin:0; padding:0 16px 12px; color:var(--muted); font-size:9px; line-height:1.6;
    }
    .thi-availability-scenario {
      display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:1px;
      border-top:1px solid var(--border); background:var(--border);
    }
    .thi-availability-scenario > div { min-width:0; padding:12px 16px; background:var(--surface-soft); }
    .thi-availability-scenario span {
      display:block; color:var(--muted); font-family:var(--mono); font-size:8px;
      letter-spacing:.45px; line-height:1.4; text-transform:uppercase;
    }
    .thi-availability-scenario strong { display:block; margin-top:6px; font:800 11px var(--mono); }

    .thi-color-legend {
      display:flex;
      align-items:center;
      gap:6px;
      color:var(--muted);
      font-family:var(--mono);
      font-size:8px;
      white-space:nowrap;
    }

    .thi-color-legend-bar {
      width:84px;
      height:6px;
      border-radius:999px;
      background:linear-gradient(90deg,#d96860,#fff0bd,#f1f2ee,#c9f2dd,#087f5b);
    }

    .thi-metric-guide {
      margin:10px;
      border:1px solid var(--border);
      border-radius:11px;
      overflow:hidden;
      background:#fff;
    }

    .thi-metric-guide > summary {
      list-style:none;
      cursor:pointer;
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:12px;
      padding:14px 16px;
      font-size:14px;
      font-weight:800;
    }

    .thi-metric-guide > summary::-webkit-details-marker { display:none; }
    .thi-metric-guide > summary::after {
      content:"+";
      font-family:var(--mono);
      font-size:15px;
      color:var(--muted);
    }
    .thi-metric-guide[open] > summary::after { content:"−"; }

    .thi-metric-guide-subtitle {
      color:#4c5965;
      font-family:var(--mono);
      font-size:13px;
      font-weight:700;
      line-height:1.5;
      text-align:right;
    }

    .thi-metric-guide-body {
      padding:0 14px 14px;
      border-top:1px solid var(--border);
    }

    .thi-metric-scale {
      display:grid;
      grid-template-columns:repeat(7,minmax(0,1fr));
      gap:4px;
      padding:12px 0;
    }

    .thi-metric-scale-item {
      display:flex;
      min-height:46px;
      flex-direction:column;
      align-items:center;
      justify-content:center;
      padding:8px 6px;
      border-radius:6px;
      font-family:var(--mono);
      font-size:13px;
      font-weight:800;
      line-height:1.45;
      text-align:center;
      text-transform:uppercase;
    }

    .thi-stands-out {
      margin:0 10px 10px;
      border:1px solid var(--border);
      border-radius:11px;
      background:#fafaf8;
      overflow:hidden;
    }

    .thi-stands-out-header {
      display:flex;
      align-items:flex-start;
      justify-content:space-between;
      gap:14px;
      padding:12px 14px;
      border-bottom:1px solid var(--border);
      background:#fff;
    }

    .thi-stands-out-title {
      margin-top:2px;
      font-size:15px;
      font-weight:800;
    }

    .thi-stands-out-note {
      max-width:520px;
      color:var(--muted);
      font-family:var(--mono);
      font-size:10px;
      line-height:1.6;
      text-align:right;
      text-transform:uppercase;
    }

    .thi-stands-out-grid {
      display:grid;
      grid-template-columns:repeat(2,minmax(0,1fr));
      gap:8px;
      padding:10px;
    }

    .thi-standout-card {
      --standout-accent:#a86705;
      --standout-bg:#fff5dc;
      --standout-heading:#694000;
      --standout-copy:#55452c;
      --standout-badge:#825000;
      min-width:0;
      padding:12px 13px;
      border:1px solid color-mix(in srgb,var(--standout-accent) 52%,var(--border));
      border-left:5px solid var(--standout-accent);
      border-radius:8px;
      background:var(--standout-bg);
    }

    .thi-standout-card.high {
      --standout-accent:#16805f;
      --standout-bg:#e9f6f1;
      --standout-heading:#0b4f3b;
      --standout-copy:#243f36;
      --standout-badge:#0b6b4e;
    }
    .thi-standout-card.notable {
      --standout-accent:#4e7faf;
      --standout-bg:#edf4fb;
      --standout-heading:#234f7b;
      --standout-copy:#2f465c;
      --standout-badge:#315f8f;
    }

    .thi-standout-topline {
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:10px;
      margin-bottom:6px;
    }

    .thi-standout-heading {
      color:var(--standout-heading);
      font-size:13px;
      font-weight:800;
    }

    .thi-standout-strength {
      flex:0 0 auto;
      padding:3px 6px;
      border:1px solid var(--standout-badge);
      border-radius:999px;
      background:var(--standout-badge);
      color:#fff;
      font-family:var(--mono);
      font-size:9px;
      font-weight:800;
      letter-spacing:.02em;
      text-transform:uppercase;
    }

    .thi-standout-copy {
      color:var(--standout-copy);
      font-size:11px;
      line-height:1.65;
    }

    .thi-standout-copy strong { color:var(--standout-heading); }

    .thi-matchup-blueprint {
      margin:0 10px 10px;
      border:1px solid var(--border);
      border-radius:11px;
      background:#fff;
      overflow:hidden;
    }

    .thi-blueprint-header {
      display:flex;
      align-items:flex-start;
      justify-content:space-between;
      gap:14px;
      padding:12px 14px;
      border-bottom:1px solid var(--border);
    }

    .thi-blueprint-title {
      margin-top:2px;
      font-size:15px;
      font-weight:800;
    }

    .thi-blueprint-note {
      max-width:540px;
      color:var(--muted);
      font-family:var(--mono);
      font-size:9px;
      line-height:1.5;
      text-align:right;
      text-transform:uppercase;
    }

    .thi-blueprint-edges {
      display:grid;
      grid-template-columns:repeat(4,minmax(0,1fr));
      gap:8px;
      padding:10px;
      background:#fafaf8;
      border-bottom:1px solid var(--border);
    }

    .thi-blueprint-edge,
    .thi-blueprint-key {
      min-width:0;
      padding:11px 12px;
      border:1px solid var(--border);
      border-radius:8px;
      background:#fff;
    }

    .thi-blueprint-edge {
      --blueprint-accent:var(--muted);
      padding-top:9px;
      border-top:3px solid var(--blueprint-accent);
    }
    .thi-blueprint-edge.is-clear { --blueprint-accent:var(--green); }
    .thi-blueprint-edge.is-strong { --blueprint-accent:var(--blue); }
    .thi-blueprint-edge.is-lean { --blueprint-accent:color-mix(in srgb,var(--amber) 80%,#000); }
    .thi-blueprint-edge.is-even { --blueprint-accent:color-mix(in srgb,var(--muted) 85%,#000); }
    .thi-blueprint-edge span,
    .thi-blueprint-key span {
      display:block;
      color:var(--muted);
      font-family:var(--mono);
      font-size:8px;
      font-weight:800;
      letter-spacing:.06em;
      text-transform:uppercase;
    }

    .thi-blueprint-edge>span { color:var(--blueprint-accent); font-size:9px; }

    .thi-blueprint-edge strong {
      display:block;
      margin:6px 0 4px;
      font-size:13px;
    }

    .thi-blueprint-edge small,
    .thi-blueprint-key small {
      color:#4c5965;
      font-size:10px;
      line-height:1.45;
    }

    .thi-blueprint-script {
      padding:14px;
      border-bottom:1px solid var(--border);
    }

    .thi-blueprint-script p {
      margin:6px 0 0;
      color:#4c5965;
      font-size:11px;
      line-height:1.65;
    }

    .thi-blueprint-keys {
      display:grid;
      grid-template-columns:repeat(2,minmax(0,1fr));
      gap:8px;
      padding:10px;
    }

    .thi-blueprint-key strong {
      display:block;
      margin:6px 0;
      font-size:12px;
    }

    .thi-style-matchup {
      margin:0 10px 10px;
      border:1px solid var(--border);
      border-radius:11px;
      background:#fff;
      overflow:hidden;
    }

    .thi-style-header {
      display:flex;
      align-items:flex-start;
      justify-content:space-between;
      gap:14px;
      padding:12px 14px;
      border-bottom:1px solid var(--border);
    }

    .thi-style-header h3 { margin:2px 0 0; font-size:15px; }
    .thi-style-header small {
      max-width:590px;
      color:var(--muted);
      font-family:var(--mono);
      font-size:9px;
      line-height:1.5;
      text-align:right;
      text-transform:uppercase;
    }

    .thi-style-units {
      display:grid;
      grid-template-columns:repeat(2,minmax(0,1fr));
      gap:8px;
      padding:10px;
      background:#fafaf8;
    }

    .thi-style-unit {
      min-width:0;
      border:1px solid var(--border);
      border-radius:9px;
      background:#fff;
      overflow:hidden;
    }

    .thi-style-unit>header {
      padding:10px 12px;
      border-bottom:1px solid var(--border);
      font-size:12px;
      font-weight:800;
    }

    .thi-style-groups { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
    .thi-style-group { min-width:0; padding:10px 12px; border-bottom:1px solid var(--border); }
    .thi-style-group:nth-child(odd) { border-right:1px solid var(--border); }
    .thi-style-group:nth-last-child(-n+2) { border-bottom:0; }
    .thi-style-group>span {
      display:block;
      margin-bottom:7px;
      color:var(--muted);
      font-family:var(--mono);
      font-size:8px;
      font-weight:800;
      letter-spacing:.07em;
      text-transform:uppercase;
    }
    .thi-style-row { display:grid; grid-template-columns:minmax(0,1fr) auto auto; gap:7px; align-items:baseline; margin-top:5px; font-size:9px; }
    .thi-style-row b { font-family:var(--mono); font-size:10px; }
    .thi-style-row em { color:var(--muted); font-family:var(--mono); font-size:8px; font-style:normal; }
    .thi-style-source-note { padding:10px 14px; border-top:1px solid var(--border); color:var(--muted); font-size:10px; line-height:1.55; }

    .thi-metric-guide-note {
      padding:10px 12px;
      border:1px solid #d8cbed;
      border-radius:8px;
      background:#f7f3ff;
      color:#514080;
      font-size:11px;
      font-weight:600;
      line-height:1.6;
    }

    .thi-metric-guide-category { margin-top:16px; }
    .thi-metric-guide-category-title {
      margin-bottom:7px;
      color:var(--muted);
      font-family:var(--mono);
      font-size:10px;
      font-weight:800;
      letter-spacing:1px;
      text-transform:uppercase;
    }

    .thi-metric-guide-grid {
      display:grid;
      grid-template-columns:repeat(2,minmax(0,1fr));
      gap:7px;
    }

    .thi-metric-guide-card {
      padding:10px 11px;
      border:1px solid var(--border);
      border-radius:8px;
      background:#fbfbf9;
    }

    .thi-metric-guide-name {
      margin-bottom:5px;
      font-size:13px;
      font-weight:800;
    }

    .thi-metric-guide-definition,
    .thi-metric-guide-use {
      color:var(--muted);
      font-size:11px;
      line-height:1.6;
    }

    .thi-metric-guide-use { margin-top:4px; }
    .thi-metric-guide-direction {
      display:inline-flex;
      margin-top:7px;
      padding:4px 6px;
      border:1px solid var(--border);
      border-radius:999px;
      background:#fff;
      color:#4c5660;
      font-family:var(--mono);
      font-size:9px;
      font-weight:800;
      text-transform:uppercase;
    }

    .thi-context-grid {
      display:grid;
      grid-template-columns:1fr 1fr;
      gap:10px;
      padding:10px;
    }

    .thi-context-card {
      min-width:0;
      border:1px solid var(--border);
      border-radius:11px;
      background:#fff;
      overflow:hidden;
    }

    .thi-context-team {
      padding:10px 12px;
      border-bottom:1px solid var(--border);
      font-size:12px;
      font-weight:800;
    }

    .thi-context-facts {
      display:grid;
      grid-template-columns:repeat(4,minmax(0,1fr));
    }

    .thi-context-fact {
      min-width:0;
      padding:10px 12px;
      border-right:1px solid #eeeeeb;
    }

    .thi-context-fact:last-child { border-right:none; }
    .thi-context-label {
      color:var(--muted);
      font-family:var(--mono);
      font-size:7px;
      letter-spacing:.8px;
      text-transform:uppercase;
    }

    .thi-context-value {
      margin-top:5px;
      font-size:10px;
      font-weight:700;
      line-height:1.35;
    }

    .thi-context-flags {
      display:flex;
      flex-wrap:wrap;
      gap:6px;
      min-height:41px;
      padding:9px 12px;
      border-top:1px solid #eeeeeb;
    }

    .thi-context-flag {
      display:inline-flex;
      align-items:center;
      border:1px solid #e8c45d;
      border-radius:999px;
      background:#fff7d6;
      color:#74520a;
      padding:4px 7px;
      font-family:var(--mono);
      font-size:7px;
      font-weight:800;
      letter-spacing:.35px;
      text-transform:uppercase;
    }

    .thi-context-clear {
      color:var(--muted);
      font-size:9px;
      line-height:1.4;
    }

    .season-outlook { margin-top:12px; }

    .season-summary-grid {
      display:grid; grid-template-columns:repeat(4,minmax(0,1fr));
      gap:10px; margin-bottom:12px;
    }

    .season-summary-value {
      font-size:23px; font-weight:800; letter-spacing:-0.7px; margin-top:8px;
    }

    .season-two-column {
      display:grid; grid-template-columns:minmax(0,1.3fr) minmax(0,.7fr);
      gap:12px; margin-bottom:12px;
    }

    .distribution-wrap { padding:18px 16px; }

    .distribution-row {
      display:grid; grid-template-columns:30px minmax(0,1fr) 50px;
      gap:10px; align-items:center; margin-bottom:10px;
    }

    .distribution-wins, .distribution-prob {
      font-family:var(--mono); font-size:11px; font-weight:500;
    }

    .distribution-prob { text-align:right; }

    .distribution-track {
      height:8px; border-radius:999px; background:#ecece8; overflow:hidden;
    }

    .distribution-fill {
      height:100%; background:var(--green); border-radius:999px;
    }

    .alt-table, .season-schedule-table {
      width:100%; border-collapse:collapse; font-size:11px;
    }

    .alt-table th, .alt-table td, .season-schedule-table th,
    .season-schedule-table td {
      padding:11px 10px; border-bottom:1px solid #eeeeeb;
    }

    .alt-table th, .season-schedule-table th {
      color:var(--muted); font-family:var(--mono); font-size:8px;
      letter-spacing:1px; text-transform:uppercase; text-align:left;
    }

    .alt-table td:nth-child(2), .alt-table td:nth-child(3),
    .alt-table th:nth-child(2), .alt-table th:nth-child(3),
    .season-schedule-table th:nth-child(4), .season-schedule-table td:nth-child(4),
    .season-schedule-table th:nth-child(5), .season-schedule-table td:nth-child(5),
    .season-schedule-table th:nth-child(6), .season-schedule-table td:nth-child(6) {
      text-align:right;
    }

    .season-schedule-table { min-width:1080px; }

    .season-schedule-table tbody tr {
      transition:background .15s ease;
    }

    .season-schedule-table tbody tr:hover {
      background:#fafaf7;
    }

    .recent-results-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
    .recent-results-grid > div { min-width:0; }
    .recent-results-grid h4 { margin:0 0 8px; font-size:12px; }
    .recent-market-wrap { width:100%; overflow-x:auto; border:1px solid var(--border); border-radius:8px; }
    .recent-market-table { width:100%; min-width:650px; border-collapse:collapse; font-size:10px; }
    .recent-market-table th, .recent-market-table td { padding:9px 8px; border-bottom:1px solid var(--border); text-align:left; white-space:nowrap; }
    .recent-market-table tr:last-child td { border-bottom:0; }
    .recent-market-table th { color:var(--muted); font-family:var(--mono); font-size:7px; letter-spacing:.08em; text-transform:uppercase; }
    .recent-market-table td { font-family:var(--mono); }
    .recent-result-badge { display:inline-flex; padding:4px 6px; border:1px solid var(--border); border-radius:999px; font-size:7px; font-weight:800; letter-spacing:.04em; }
    .recent-result-badge.is-positive { border-color:#6da58e; background:var(--green-light); color:var(--green); }
    .recent-result-badge.is-negative { border-color:#d39a92; background:var(--red-light); color:var(--red); }
    .recent-result-badge.is-over { border-color:#7f9fc5; background:rgba(53,95,145,.10); color:var(--blue); }
    .recent-result-badge.is-under { border-color:#d1a66d; background:var(--amber-light); color:var(--amber); }
    .recent-result-badge.is-push, .recent-result-badge.is-pending { color:var(--muted); background:var(--surface-soft); }
    .recent-final-win { color:var(--green); }
    .recent-final-loss { color:var(--red); }
    .recent-market-note { padding:9px 12px; border-top:1px solid var(--border); color:var(--muted); font:500 8px/1.5 var(--mono); }

    .schedule-date, .schedule-secondary {
      color:var(--muted); font-family:var(--mono); font-size:9px; margin-top:3px;
    }

    .schedule-opponent {
      display:flex; align-items:center; gap:6px; font-weight:800;
    }

    .schedule-result {
      font-weight:800; white-space:nowrap;
    }

    .schedule-result.win { color:var(--green); }
    .schedule-result.loss { color:#b94037; }

    .schedule-context-chips {
      display:flex; flex-wrap:wrap; gap:4px; min-width:230px;
    }

    .schedule-context-chip {
      display:inline-flex; padding:3px 6px; border-radius:999px;
      border:1px solid #e1c45e; background:#fff8d8; color:#775b00;
      font-family:var(--mono); font-size:7px; letter-spacing:.35px;
      text-transform:uppercase; white-space:nowrap;
    }

    .schedule-context-clear {
      color:var(--muted); font-size:9px;
    }

    .schedule-view-button {
      border:1px solid var(--line); background:#fff; color:var(--ink);
      border-radius:8px; padding:7px 9px; font-size:9px; font-weight:800;
      cursor:pointer; white-space:nowrap;
    }

    .schedule-view-button:hover {
      border-color:var(--green); color:var(--green);
    }

    .alt-strong { font-weight:800; }

    .fcs-tag {
      font-family:var(--mono); font-size:8px; color:var(--muted); margin-left:5px;
    }

    @media (max-width:900px) {
      .signal-legend-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }

      .analysis-grid, .season-summary-grid {
        grid-template-columns:repeat(2,minmax(0,1fr));
      }

      .analysis-layout, .season-two-column { grid-template-columns:1fr; }
      .analysis-panel.wide { grid-column:auto; }

      .thi-tale-grid { grid-template-columns:1fr 1fr; }
      .thi-stands-out-grid { grid-template-columns:1fr; }
      .thi-blueprint-edges { grid-template-columns:repeat(2,minmax(0,1fr)); }
      .thi-style-units { grid-template-columns:1fr; }
      .thi-metric-guide-grid { grid-template-columns:1fr; }
      .thi-context-facts { grid-template-columns:repeat(2,minmax(0,1fr)); }
      .cfb-script-results { grid-template-columns:repeat(3,minmax(0,1fr)); }
      .cfb-script-results > :nth-child(3) { border-right:0; }
      .cfb-script-results > :nth-child(n+4) { border-top:1px solid var(--border); }
      .cfb-script-controls { grid-template-columns:1fr; }
      .thi-team-summary:first-child { order:1; }
      .thi-team-summary:last-child { order:2; }
      .thi-unit-matchup:nth-child(2) { order:3; }
      .thi-unit-matchup:nth-child(3) { order:4; }

      .matchup-header, .model-edge-banner {
        flex-direction:column; align-items:flex-start;
      }
      .thi-availability-head { flex-direction:column; }
      .thi-availability-disclosure { text-align:left; }
      .thi-availability-position-grid { grid-template-columns:repeat(5,minmax(0,1fr)); }
    }

    @media (max-width:520px) {
      .signal-legend-grid { grid-template-columns:1fr; }
      .analysis-grid, .season-summary-grid { grid-template-columns:1fr; }
      .matchup-title { font-size:27px; }
      .model-edge-side { font-size:23px; }
      .thi-matchup-section-header { flex-direction:column; }
      .thi-matchup-section-note { text-align:left; }
      .thi-tale-grid { grid-template-columns:1fr; }
      .thi-availability-grid { grid-template-columns:1fr; }
      .thi-availability-position-grid { grid-template-columns:repeat(3,minmax(0,1fr)); }
      .thi-availability-scenario { grid-template-columns:1fr; }
      .thi-availability-team + .thi-availability-team {
        border-top:1px solid var(--border); border-left:none;
      }
      .thi-stands-out-header { flex-direction:column; }
      .thi-stands-out-note { text-align:left; }
      .thi-blueprint-header { flex-direction:column; }
      .thi-blueprint-note { text-align:left; }
      .thi-blueprint-edges,.thi-blueprint-keys { grid-template-columns:1fr; }
      .thi-style-header { flex-direction:column; }
      .thi-style-header small { text-align:left; }
      .thi-style-groups { grid-template-columns:1fr; }
      .thi-style-group:nth-child(odd) { border-right:0; }
      .thi-style-group:nth-last-child(-n+2) { border-bottom:1px solid var(--border); }
      .thi-style-group:last-child { border-bottom:0; }
      .thi-metric-guide > summary {
        flex-direction:column;
        align-items:flex-start;
      }
      .thi-metric-guide-subtitle { text-align:left; }
      .thi-metric-scale { grid-template-columns:repeat(2,minmax(0,1fr)); }
      .thi-context-grid { grid-template-columns:1fr; }
      .recent-results-grid { grid-template-columns:1fr; }
      .thi-context-facts { grid-template-columns:1fr; }
      .cfb-script-results { grid-template-columns:1fr 1fr; }
      .cfb-script-results > * { border-top:1px solid var(--border); }
      .cfb-script-results > :first-child, .cfb-script-results > :nth-child(2) { border-top:0; }
      .cfb-script-results > :nth-child(odd) { border-right:1px solid var(--border); }
      .cfb-script-results > :nth-child(even) { border-right:0; }
      .cfb-script-results > :last-child { grid-column:1 / -1; border-right:0; }
      .cfb-script-presets { display:grid; grid-template-columns:repeat(3,1fr); }
      .cfb-script-presets button { min-width:0; }
      .cfb-script-method { flex-direction:column; }
      .thi-context-fact { border-right:none; border-bottom:1px solid #eeeeeb; }
      .thi-context-fact:last-child { border-bottom:none; }
      .thi-team-summary:first-child,
      .thi-team-summary:last-child,
      .thi-unit-matchup:nth-child(2),
      .thi-unit-matchup:nth-child(3) { order:initial; }

      .season-schedule-table { min-width:0; }
      .season-schedule-table thead { display:none; }
      .season-schedule-table,
      .season-schedule-table tbody,
      .season-schedule-table tr,
      .season-schedule-table td { display:block; width:100%; }

      .season-schedule-table tr {
        padding:10px 12px; border-bottom:1px solid #e7e7e2;
      }

      .season-schedule-table td {
        display:grid; grid-template-columns:88px minmax(0,1fr); gap:10px;
        padding:6px 0; border:0; text-align:left !important;
      }

      .season-schedule-table td::before {
        content:attr(data-label); color:var(--muted); font-family:var(--mono);
        font-size:8px; letter-spacing:.8px; text-transform:uppercase;
      }

      .schedule-context-chips { min-width:0; }
      .schedule-view-button { width:100%; }

      .thi-observed-header { flex-direction:column; }
      .thi-rating-card-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
      .thi-rating-profile-grid { grid-template-columns:1fr; }
      .thi-rating-reliability { align-items:flex-start; flex-direction:column; }
    }
  `;

  document.head.appendChild(style);
}


// ============================================================================
// DATA
// ============================================================================

async function loadJson(url) {
  const response = await fetch(`${url}?v=${Date.now()}`);
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response.json();
}

function ensureRosterAssetsLoaded() {
  if (rosterAssetsData) return Promise.resolve(rosterAssetsData);
  if (rosterAssetsPromise) return rosterAssetsPromise;

  rosterAssetsPromise = loadJson(DATA_URLS.rosterAssets)
    .then(payload => {
      rosterAssetsData = payload;
      return payload;
    })
    .catch(error => {
      console.error("Roster assets failed to load:", error);
      rosterAssetsPromise = null;
      return null;
    });

  return rosterAssetsPromise;
}

async function init() {
  try {
    ensureMatchupView();
    let postseasonRegistry, cfpOpening;

    [
      metricsData,
      scheduleData,
      oddsData,
      projectionsData,
      signalReportData,
      advancedMetricsData,
      externalRatingsData,
      rosterFoundationData,
      hfaData,
      resultsData,
      liveScoresData,
      openWeeklyRatingsData,
      teamMetricProfilesData,
      teamMarketPerformanceData,
      scheduleContextData,
      thiObservedRatingsData,
      thiPowerRatingsData,
      cfbThiIndexData,
      cfpProjectionData,
      rosterNotesData,
      postseasonAvailabilityData,
      teamIntelligenceData,
      marketHistoryData,
      predictionArchiveData,
      postseasonRegistry,
      cfpOpening
    ] = await Promise.all([
      loadJson(DATA_URLS.metrics),
      loadJson(DATA_URLS.schedule),
      loadJson(DATA_URLS.odds),
      loadJson(DATA_URLS.projections),
      loadJson(DATA_URLS.signalReport).catch(() => null),
      loadJson(DATA_URLS.advancedMetrics).catch(() => null),
      loadJson(DATA_URLS.externalRatings).catch(() => null),
      loadJson(DATA_URLS.rosterFoundation).catch(() => null),
      loadJson(DATA_URLS.hfa),
      loadJson(DATA_URLS.results).catch(() => null),
      loadJson(DATA_URLS.liveScores).catch(() => null),
      loadJson(DATA_URLS.openWeeklyRatings).catch(() => null),
      loadJson(DATA_URLS.teamMetricProfiles).catch(() => null),
      loadJson(DATA_URLS.teamMarketPerformance).catch(() => null),
      loadJson(DATA_URLS.scheduleContext).catch(() => null),
      loadJson(DATA_URLS.thiObservedRatings).catch(() => null),
      loadJson(DATA_URLS.thiPowerRatings).catch(() => null),
      loadJson(DATA_URLS.cfbThiIndex).catch(() => null),
      loadJson(DATA_URLS.cfpProjection).catch(() => null),
      loadJson(DATA_URLS.rosterNotes).catch(() => null),
      loadJson(DATA_URLS.postseasonAvailability).catch(() => ({ games: {} })),
      loadJson(DATA_URLS.teamIntelligence).catch(() => null),
      loadJson(DATA_URLS.marketHistory).catch(() => ({ games: {} })),
      loadJson(DATA_URLS.predictionArchive).catch(() => ({ rows: [] })),
      loadJson(DATA_URLS.postseasonRegistry).catch(() => null),
      loadJson(DATA_URLS.cfpFirstRoundOpening).catch(() => null),
    ]);

    teams = metricsData?.teams ?? {};
    projections = includePostseasonScoreboardGames(projectionsData?.games ?? [], postseasonRegistry, cfpOpening);
    seasonProjections = projectionsData?.season_projections ?? {};
    window.THIProjectionsPayload = projectionsData;
    window.THIProjectionGames = projections;
    window.THICfbPowerRankByTeam = new Map(
      (cfbThiIndexData?.teams ?? []).map(row => [row.team, Number(row.rank)])
    );

    updateHeader();
    buildWeekTabs();
    renderProjections();
    renderTeams();
    renderRatings();
    initializeMatchupAnalysis();
    attachEvents();

    const sharedMatchup = window.location.hash.match(/^#matchup=([^&]+)$/);
    if (sharedMatchup) {
      const gameId = decodeURIComponent(sharedMatchup[1]);
      if (findGame(gameId)) openMatchup(gameId, { updateHistory: false });
    }

    document.dispatchEvent(new CustomEvent("hammer:data-ready"));
  } catch (error) {
    console.error("Frontend initialization failed:", error);

    const container = document.getElementById("projections-container");
    if (container) {
      container.innerHTML = `
        <div class="empty-state">
          Unable to load analytics data.
          <br><br>
          ${escapeHtml(error.message)}
        </div>
      `;
    }
  }
}

function includePostseasonScoreboardGames(games, registry, cfpOpening) {
  const gameIds = new Set(games.map(game => String(game.game_id)));
  const missing = Object.entries(registry?.games ?? {}).flatMap(([id, entry]) => {
    const fixture = entry.scoreboard_only;
    if (!fixture || gameIds.has(id)) return [];
    return [{
      game_id: Number(id),
      week: fixture.week,
      start_date: fixture.start_date,
      venue: fixture.venue,
      venue_location: fixture.venue_location,
      network: fixture.network,
      home: { team: fixture.home_team, conference: fixture.home_conference ?? fixture.conference, classification: "FBS" },
      away: { team: fixture.away_team, conference: fixture.away_conference ?? fixture.conference, classification: "FBS" },
      opponent_type: "FBS",
      schedule_phase: entry.schedule_phase,
      bowl_name: entry.bowl_name,
      display_label: entry.display_label ?? entry.bowl_name,
      ...(entry.schedule_phase === "bowl" ? { neutral_site: fixture.neutral_site ?? true } : {}),
      tracking_eligible: false,
      scoreboard_only: true,
      retrospective: fixture.retrospective
    }];
  });
  const firstRound = Object.entries(registry?.pending_cfp_games ?? {});
  const tagged = games.map(game => {
    const bowl = registry?.games?.[String(game.game_id)];
    if (bowl?.schedule_phase === "bowl" && bowl.scoreboard_only) {
      return {
        ...game,
        schedule_phase: "bowl",
        bowl_name: bowl.bowl_name,
        display_label: bowl.bowl_name,
        tracking_eligible: false,
        start_date: game.start_date || bowl.scoreboard_only.start_date,
        network: game.network || bowl.scoreboard_only.network,
        venue: game.venue || bowl.scoreboard_only.venue,
        venue_location: game.venue_location || bowl.scoreboard_only.venue_location
      };
    }
    if (bowl?.schedule_phase === "cfp" && bowl.postseason_round === "quarterfinal") {
      return {
        ...game,
        schedule_phase: "cfp",
        postseason_round: bowl.postseason_round,
        bowl_name: bowl.bowl_name,
        venue: bowl.venue || game.venue,
        venue_location: bowl.venue_location || game.venue_location,
        network: bowl.network || game.network,
        home: { ...game.home, cfp_seed: bowl.home_seed },
        away: { ...game.away, cfp_seed: bowl.away_seed },
      };
    }
    const kickoff = Date.parse(game.start_date);
    const match = firstRound.find(([, fixture]) =>
      String(fixture.game_id) === String(game.game_id) ||
      (kickoff >= Date.parse("2026-12-18T05:00:00Z") &&
        kickoff < Date.parse("2026-12-20T05:00:00Z") &&
        fixture.home_team === game.home?.team && fixture.away_team === game.away?.team));
    if (!match) return game;
    const [fixtureId, fixture] = match;
    return {
      ...game, schedule_phase: "cfp", postseason_round: "first_round", cfp_fixture_id: fixtureId,
      network: game.network || fixture.network,
      venue: game.venue || fixture.venue,
      venue_location: fixture.venue_location,
      home: { ...game.home, cfp_seed: fixture.home_seed },
      away: { ...game.away, cfp_seed: fixture.away_seed }
    };
  });
  const published = new Set(tagged.map(game => game.cfp_fixture_id));
  const pending = firstRound.filter(([id]) => !published.has(id)).map(([id, fixture]) => ({
    ...cfpOpening?.games?.[id],
    ...(cfpOpening?.games?.[id]?.market ? {
      market: {
        ...cfpOpening.games[id].market,
        bookmaker: `${cfpOpening.games[id].market.bookmaker} · Opening snapshot`
      }
    } : {}),
    game_id: id,
    cfp_fixture_id: id,
    start_date: fixture.start_date,
    network: fixture.network,
    home: { team: fixture.home_team, conference: fixture.home_conference, classification: "FBS", cfp_seed: fixture.home_seed },
    away: { team: fixture.away_team, conference: fixture.away_conference, classification: "FBS", cfp_seed: fixture.away_seed },
    venue: fixture.venue,
    venue_location: fixture.venue_location,
    neutral_site: false,
    status: "scheduled",
    opponent_type: "FBS",
    schedule_phase: "cfp",
    postseason_round: "first_round",
    display_label: "CFP First Round",
    tracking_eligible: false,
    fixture_pending: true
  }));
  return [...tagged, ...missing, ...pending].map(game => {
    const review = cfpOpening?.matchup_reviews?.[game.cfp_fixture_id] ??
      registry?.games?.[String(game.game_id)]?.matchup_review;
    if (!review || !game.projection || String(game.status).toLowerCase() === "completed") return game;
    return { ...game, cfp_review: review };
  });
}


// ============================================================================
// HEADER + WEEK TABS
// ============================================================================

function updateHeader() {
  const header = document.getElementById("data-updated");
  if (!header) return;

  const generated =
    projectionsData?.meta?.generated ||
    metricsData?.meta?.generated;

  if (!generated) {
    header.textContent = "2026 model";
    return;
  }

  const date = parseDataTimestamp(generated);

  if (!date) {
    header.textContent = "2026 model";
    return;
  }

  header.textContent = `Updated ${date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  })}`;
}

const POSTSEASON_PERIODS = [
  ["conference_championship", "Conference Championships"],
  ["cfp_first_round", "CFP First Round"],
  ["cfp_quarterfinal", "CFP Quarterfinals"],
  ["cfp_semifinal", "CFP Semifinals"],
  ["cfp_national_championship", "CFP National Championship"],
  ["bowl_games", "Bowl Games"],
];

function normalizeProjectionPeriod(value) {
  const text = String(value ?? "").trim();
  if (/^\d+$/.test(text)) return Number(text);
  return text || null;
}

function gameProjectionPeriod(game) {
  const round = String(game?.postseason_round || "").trim();
  if (round) return `cfp_${round}`;
  if (game?.schedule_phase === "conference_championship") return "conference_championship";
  if (game?.schedule_phase === "bowl" || game?.season_type === "postseason") return "bowl_games";
  const week = Number(game?.week);
  return Number.isFinite(week) ? week : null;
}

function projectionPeriodLabel(value) {
  const normalized = normalizeProjectionPeriod(value);
  if (typeof normalized === "number") return normalized === 0 ? "Week 0" : `Week ${normalized}`;
  return new Map(POSTSEASON_PERIODS).get(normalized) || "Postseason";
}

function gameStageLabel(game) {
  const period = gameProjectionPeriod(game);
  if (typeof period === "string") {
    if ((period === "bowl_games" || period === "cfp_quarterfinal") && game?.bowl_name) return String(game.bowl_name);
    if (period === "conference_championship" && game?.display_label) {
      return String(game.display_label);
    }
    return projectionPeriodLabel(period);
  }
  return projectionPeriodLabel(period);
}

function gameMatchesProjectionPeriod(game, period) {
  return String(gameProjectionPeriod(game)) === String(normalizeProjectionPeriod(period));
}

function availableWeeks() {
  const weeks = projections
    .map(gameProjectionPeriod)
    .filter(week => week !== null && week !== undefined)
    .map(Number)
    .filter(week => !Number.isNaN(week));

  return [...new Set(weeks)].sort((a, b) => a - b);
}

function availableProjectionPeriods() {
  const weeks = availableWeeks();
  const present = new Set(projections.map(gameProjectionPeriod).filter(value => value !== null));
  return [
    ...weeks.map(week => ({ key: week, label: projectionPeriodLabel(week) })),
    ...POSTSEASON_PERIODS
      .filter(([key]) => present.has(key))
      .map(([key, label]) => ({ key, label })),
  ];
}

function determineDefaultWeek(periods) {
  if (!periods.length) return null;

  const completedGames = Array.isArray(resultsData?.games)
    ? resultsData.games
    : [];

  const liveGames = Array.isArray(liveScoresData?.games)
    ? liveScoresData.games
    : [];

  // The public scoreboard refreshes every five minutes. Keep the period with
  // the earliest unfinished kickoff selected. Game ids are used here because
  // provider postseason week numbers can restart at 1.
  if (completedGames.length || liveGames.length) {
    const now = Date.now();
    const completionGraceMs = 18 * 60 * 60 * 1000;
    const completedIds = new Set(completedGames.map(game => String(game?.game_id ?? "")));
    const liveIds = new Set(liveGames.map(game => String(game?.game_id ?? "")));
    const candidates = [];

    for (const period of periods) {
      const scheduled = projections.filter(game => gameMatchesProjectionPeriod(game, period));
      if (!scheduled.length) continue;

      const hasLiveGame = scheduled.some(game => liveIds.has(String(game?.game_id ?? "")));
      const everyGameFinal = scheduled.every(game =>
        String(game?.status || "").toLowerCase() === "completed" ||
        completedIds.has(String(game?.game_id ?? ""))
      ) && !hasLiveGame;

      const kickoffTimes = scheduled
        .map(game => new Date(game.start_date).getTime())
        .filter(Number.isFinite);

      const latestKickoff = kickoffTimes.length
        ? Math.max(...kickoffTimes)
        : null;

      const safelyPastPeriod =
        latestKickoff !== null &&
        now >= latestKickoff + completionGraceMs &&
        !hasLiveGame;

      if (!everyGameFinal && !safelyPastPeriod) {
        candidates.push({
          period,
          kickoff: kickoffTimes.length ? Math.min(...kickoffTimes) : Number.POSITIVE_INFINITY,
          live: hasLiveGame,
        });
      }
    }

    if (candidates.length) {
      candidates.sort((a, b) => Number(b.live) - Number(a.live) || a.kickoff - b.kickoff);
      return candidates[0].period;
    }

    return periods[periods.length - 1];
  }

  const marketPeriods = projections
    .filter(game => hasValue(game?.market?.home_spread))
    .map(gameProjectionPeriod)
    .filter(period => period !== null);

  return marketPeriods.length ? marketPeriods[0] : periods[0];
}

function buildWeekTabs() {
  const container = document.getElementById("week-tabs");
  if (!container) return;

  const periods = availableProjectionPeriods();

  if (!periods.length) {
    container.innerHTML = "";
    return;
  }

  if (currentWeek === null) currentWeek = determineDefaultWeek(periods.map(period => period.key));
  if (!periods.some(period => String(period.key) === String(currentWeek))) {
    currentWeek = determineDefaultWeek(periods.map(period => period.key));
  }

  container.innerHTML = periods.map(period => `
    <button
      class="week-tab ${String(period.key) === String(currentWeek) ? "active" : ""}"
      onclick="selectWeek('${escapeJsString(String(period.key))}')"
    >
      ${escapeHtml(period.label)}
    </button>
  `).join("");
}

function selectWeek(week) {
  currentWeek = normalizeProjectionPeriod(week);
  buildWeekTabs();
  renderProjections();
}

function byeWeekRows(week) {
  const schedules = scheduleData?.team_schedules ?? {};
  if (typeof normalizeProjectionPeriod(week) !== "number") return [];
  const scheduledTeams = new Set();
  projections.filter(game => Number(game?.week) === Number(week)).forEach(game => {
    if (game?.home?.team) scheduledTeams.add(game.home.team);
    if (game?.away?.team) scheduledTeams.add(game.away.team);
  });
  const teamNames = Object.keys(teams ?? {}).length ? Object.keys(teams) : Object.keys(schedules);
  return teamNames.map(team => {
    if (scheduledTeams.has(team)) return null;
    const teamSchedule = Array.isArray(schedules?.[team]) ? schedules[team] : [];
    const next = teamSchedule
      .filter(game => Number(game?.week) > Number(week))
      .sort((a, b) => Number(a?.week ?? 999) - Number(b?.week ?? 999)
        || (Date.parse(a?.start_date ?? "") || 0) - (Date.parse(b?.start_date ?? "") || 0))[0];
    if (!next) return null;
    return { team, next };
  }).filter(Boolean).sort((a, b) => a.team.localeCompare(b.team));
}

function renderByeWeekBoard() {
  const root = document.getElementById("cfb-bye-board");
  if (!root) return;
  const rows = byeWeekRows(currentWeek);
  if (!rows.length) {
    root.innerHTML = "";
    return;
  }
  root.innerHTML = `
    <details class="cfb-bye-board">
      <summary>
        <span><strong>Week ${escapeHtml(currentWeek)} Bye Board</strong> · ${rows.length} FBS teams off</span>
        <span class="cfb-bye-board-action">View next opponents</span>
      </summary>
      <div class="cfb-bye-grid">
        ${rows.map(({ team, next }) => {
          const location = next?.location === "away" ? "at" : next?.location === "neutral" ? "vs · neutral" : "vs";
          return `<div class="cfb-bye-card">
            <div class="cfb-bye-team">${teamLogoMarkup(team, "projection")}<strong>${escapeHtml(team)}</strong></div>
            <div class="cfb-bye-next">Next: ${escapeHtml(location)} ${escapeHtml(next?.opponent ?? "TBD")}</div>
            <div class="cfb-bye-meta">Week ${escapeHtml(next?.week ?? "—")} · ${escapeHtml(gameDateText(next?.start_date))} · ${escapeHtml(next?.network || "TV TBD")}</div>
          </div>`;
        }).join("")}
      </div>
      <div class="cfb-bye-source">Calculated from THI's current FBS schedule file. Postponements and newly announced games update with the next schedule refresh.</div>
    </details>`;
}


// ============================================================================
// PROJECTION BOARD
// ============================================================================

function projectionGamesForCurrentView() {
  return projections
    .filter(game => {
      if (
        currentWeek !== null &&
        !gameMatchesProjectionPeriod(game, currentWeek)
      ) return false;

      if (!currentSearch) return true;

      const query = currentSearch.toLowerCase();
      const home = game?.home?.team?.toLowerCase() ?? "";
      const away = game?.away?.team?.toLowerCase() ?? "";

      return home.includes(query) || away.includes(query);
    })
    .sort((a, b) => {
      if (currentProjectionSort === "watch") {
        const aWatch = Number(window.THIIntelligence?.watchIndex?.(a)?.score || 0);
        const bWatch = Number(window.THIIntelligence?.watchIndex?.(b)?.score || 0);
        if (bWatch !== aWatch) return bWatch - aWatch;
      }
      if (currentProjectionSort === "top25") {
        const aRank = Math.min(cfbThiRank(a?.home?.team) || 999, cfbThiRank(a?.away?.team) || 999);
        const bRank = Math.min(cfbThiRank(b?.home?.team) || 999, cfbThiRank(b?.away?.team) || 999);
        const aTop25 = aRank <= 25 ? 1 : 0;
        const bTop25 = bRank <= 25 ? 1 : 0;
        if (bTop25 !== aTop25) return bTop25 - aTop25;
        if (aRank !== bRank) return aRank - bRank;
      }
      const aDisagreement = a?.comparison?.disagreement ?? -1;
      const bDisagreement = b?.comparison?.disagreement ?? -1;

      if (bDisagreement !== aDisagreement) {
        return bDisagreement - aDisagreement;
      }

      return (
        new Date(a.start_date || 0).getTime() -
        new Date(b.start_date || 0).getTime()
      );
    });
}

function statusCount(games, ...statuses) {
  return games.filter(game => statuses.includes(game?.comparison?.status)).length;
}

function renderProjections() {
  const container = document.getElementById("projections-container");
  const summary = document.getElementById("projection-summary");
  if (!container) return;

  updateProjectionDataAnchor();
  renderByeWeekBoard();

  const games = projectionGamesForCurrentView();
  const marketGames = games.filter(game => hasValue(game?.market?.home_spread));
  const consensusGames = games.filter(game => marketCoverage(game).state === "consensus");
  const isolatedGames = games.filter(game => marketCoverage(game).state === "isolated");

  const material = statusCount(consensusGames, "STRONG EDGE", "MATERIAL DISAGREEMENT");
  const plays = statusCount(consensusGames, "EDGE", "PLAY");
  const smallEdges = statusCount(consensusGames, "SLIGHT EDGE", "LEAN", "SMALL EDGE");
  const outliers = statusCount(consensusGames, "OUTLIER");

  if (summary) {
    summary.innerHTML = `
      ${games.length} games
      · ${marketGames.length} lined
      · <span class="summary-material">${material} major disagreements</span>
      · <span class="summary-play">${plays} notable disagreements</span>
      · <span class="summary-small">${smallEdges} small disagreements</span>
      ${outliers ? `· <span class="summary-outlier">${outliers} outliers</span>` : ""}
      ${isolatedGames.length ? `· <span class="summary-outlier">${isolatedGames.length} isolated prices excluded</span>` : ""}
    `;
  }

  if (!games.length) {
    container.innerHTML = `
      <div class="empty-state">
        No games match this week/search.
      </div>
    `;
    return;
  }

  container.innerHTML = `
    <table class="projection-table">
      <thead>
        <tr>
          <th>Matchup</th>
          <th>Watchability</th>
          <th>Our Line</th>
          <th>Market</th>
          <th>Total</th>
          <th class="align-right">Model Edge</th>
          <th class="align-right">Model Signal</th>
          <th class="align-right">Signal Confidence</th>
        </tr>
      </thead>
      <tbody>
        ${games.map(renderProjectionRow).join("")}
      </tbody>
    </table>
  `;
}

function renderProjectionRow(game) {
  const homeName = game?.home?.team ?? "Unknown";
  const awayName = game?.away?.team ?? "Unknown";

  const homeRank = cfbThiRank(homeName);
  const awayRank = cfbThiRank(awayName);

  const modelSpread = game.cfp_review?.home_spread ?? game?.projection?.home_spread;
  const modelTotal = game.cfp_review?.total ?? game?.projection?.total;

  const marketSpread = game?.market?.home_spread;
  const marketTotal = game?.market?.total;
  const bookmaker = marketSourceLabel(game);

  const reviewedSpread = hasValue(game.cfp_review?.home_spread);
  const disagreement = reviewedSpread ? (hasValue(marketSpread) ? Math.abs(modelSpread - marketSpread) : null) : game?.comparison?.disagreement;
  const preferred = reviewedSpread ? null : game?.comparison?.preferred_side;
  const status = reviewedSpread ? reviewedSpreadStatus(game.cfp_review) : game?.comparison?.signal ?? game?.comparison?.status;
  const researchOnly = game?.tracking_eligible === false && game?.schedule_phase === "bowl";
  const rosterHold = researchOnly && bowlRosterCertainty(game)?.key === "unstable";
  const recommendedSide = !rosterHold && preferred && status !== "ALIGNED" && hasValue(marketSpread)
    ? marketSideForTeam(preferred, homeName, awayName, marketSpread)
    : null;
  const baseConfidence = signalConfidence(status);
  const confidenceSample = signalSampleSize(status);
  const coverage = marketCoverage(game);
  const confidence = coverage.state === "isolated" ? "UNVERIFIED" : baseConfidence;
  const disagreementDriver = marketDisagreementDriver(game);
  const cssStatus = statusClass(status);
  const confidenceCss = confidenceClass(confidence);

  const disagreementNote = game.scoreboard_only ? "Scoreboard only" : hasValue(disagreement)
    ? (reviewedSpread ? "Reviewed spread vs. market" : preferred ? `Model favors ${preferred}` : "Model agrees with market")
    : "No market line";

  const gameId = String(game.game_id ?? "");
  const broadcast = gameBroadcastText(game) || "TV TBD";
  const venue = gameVenueText(game) || "Venue TBD";
  const postseasonPeriod = typeof gameProjectionPeriod(game) === "string";

  return `
    <tr
      class="game-row"
      onclick="openMatchup('${escapeJsString(gameId)}')"
    >
      <td class="matchup-cell">
        <div class="team-line">
          <span
            class="team-name"
            onclick="event.stopPropagation(); openDossier('${escapeJsString(awayName)}');"
          >
            ${escapeHtml(awayName)}
          </span>
          <span class="team-meta">${awayRank && awayRank <= 25 ? `THI PWR #${awayRank}` : ""}</span>
        </div>

        <div class="team-line">
          <span class="at-symbol">@</span>
          <span
            class="team-name"
            onclick="event.stopPropagation(); openDossier('${escapeJsString(homeName)}');"
          >
            ${escapeHtml(homeName)}
          </span>
          <span class="team-meta">${homeRank && homeRank <= 25 ? `THI PWR #${homeRank}` : ""}</span>
        </div>

        ${postseasonPeriod ? `<div class="team-meta postseason-game-label">${escapeHtml(gameStageLabel(game))}</div>` : ""}
        <div class="team-meta" style="margin-top:${postseasonPeriod ? "3" : "5"}px;">
          ${escapeHtml(gameKickoffText(game))} · ${escapeHtml(broadcast)}
        </div>
        <div class="team-meta" style="margin-top:3px;">
          ${escapeHtml(venue)}
        </div>
      </td>

      <td>
        ${window.THIIntelligence?.watchMarkup?.(game) ?? "—"}
      </td>

      <td>
        <div class="line-primary">${escapeHtml(recommendedSide || favoredLine(homeName, awayName, modelSpread))}</div>
        <div class="line-secondary">${recommendedSide ? "THI preferred side at current market" : "THI projected spread"}</div>
      </td>

      <td>
        <div class="line-primary">${escapeHtml(shortSpread(marketSpread))}</div>
        <div class="line-secondary">
          ${bookmaker ? escapeHtml(bookmaker) : "No current market"}
          ${coverage.state === "isolated" ? `<br><span class="summary-outlier">${escapeHtml(coverage.label)}</span>` : ""}
        </div>
      </td>

      <td>
        <div class="line-primary">${formatNumber(modelTotal, 1)}</div>
        <div class="line-secondary">
          ${hasValue(marketTotal)
            ? `Market ${formatNumber(marketTotal, 1)}`
            : "Model total"}
        </div>
      </td>

      <td class="disagreement">
        <div class="disagreement-number ${cssStatus}">
          ${hasValue(disagreement) ? `${formatNumber(disagreement, 1)} pts` : "—"}
        </div>
        <div class="disagreement-note">${escapeHtml(disagreementNote)}</div>
      </td>

      <td class="status-cell">
        <span class="status ${cssStatus}">
          ${rosterHold ? "ROSTER HOLD" : escapeHtml(displayStatus(status))}
        </span>
        ${disagreementDriver ? `<div class="signal-record">${escapeHtml(disagreementDriver)}</div>` : ""}
      </td>

      <td class="status-cell">
        <span class="status ${confidenceCss}">
          ${researchOnly ? "NOT TRACKED" : `${escapeHtml(confidence)}${coverage.state !== "isolated" && confidenceSample !== null ? ` [n=${confidenceSample}]` : ""}`}
        </span>
        <div class="signal-record">
          ${researchOnly ? "Bowl research only · excluded from YTD" : coverage.state === "isolated" ? "Excluded from qualified signal record" : `${escapeHtml(signalRecordText(status))} · ${escapeHtml(signalAtsText(status))}`}
        </div>
      </td>
    </tr>
  `;
}


// ============================================================================
// GAME ANALYSIS
// ============================================================================

function findGame(gameId) {
  return projections.find(game => String(game.game_id) === String(gameId) || game.cfp_fixture_id === String(gameId));
}

function openMatchup(gameId, options = {}) {
  const game = findGame(gameId);
  if (!game) return;
  window.THIAnalytics?.viewMatchup({
    sport: "CFB",
    matchup_id: String(gameId),
    away_team: game.away?.team,
    away_team_id: game.away?.team_id,
    home_team: game.home?.team,
    home_team_id: game.home?.team_id
  });
  renderMatchup(game);
  if (options.updateHistory === false) {
    detailReturnState = {
      ...captureNavigationState("projections"),
      view: "projections",
      scrollY: 0
    };
    history.replaceState({
      hammerNavigation: true,
      view: "matchup",
      scrollY: 0,
      detail: { gameId: String(gameId) },
      returnState: detailReturnState
    }, "", window.location.href);
    updateDetailBackButton("matchup", "projections");
    switchView("matchup", { updateHistory: false });
  } else {
    enterDetailView("matchup", { gameId: String(gameId) });
  }
  Promise.all([
    ensureRosterAssetsLoaded(),
    typeof window.THIEnsurePlayerIntelligence === "function"
      ? window.THIEnsurePlayerIntelligence().catch(() => null)
      : Promise.resolve(null)
  ]).then(() => {
    if (document.getElementById("view-matchup")?.classList.contains("active")) {
      renderMatchup(game);
    }
  });
}

function trackMatchupPlay(gameId) {
  const game = findGame(gameId);
  if (!game || !window.THITrackPlay) return;
  const preferred = game.comparison?.preferred_side;
  const homeSpread = Number(game.market?.home_spread);
  const selection = preferred === game.home?.team ? "home" : preferred === game.away?.team ? "away" : null;
  const selectedLine = Number.isFinite(homeSpread) && selection ? (selection === "home" ? homeSpread : -homeSpread) : null;
  window.THITrackPlay({game_id:String(game.game_id),sport:"cfb",market:"spread",selection,line:selectedLine});
}

function copyMatchupLink(gameId, button) {
  const url = new URL(window.location.href);
  url.searchParams.delete("sport");
  url.searchParams.delete("game");
  url.hash = `matchup=${encodeURIComponent(String(gameId))}`;
  const done = () => {
    if (!button) return;
    button.textContent = "Link copied";
    setTimeout(() => { button.textContent = "Share matchup"; }, 1800);
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(url.toString()).then(done).catch(() => window.prompt("Copy matchup link", url.toString()));
  } else {
    window.prompt("Copy matchup link", url.toString());
  }
}

function marketChangeSummaryMarkup(game) {
  const history = marketHistoryData?.games?.[String(game?.game_id)] ?? {};
  const snapshots = Array.isArray(history.snapshots) ? history.snapshots : [];
  const firstRaw = history.first_captured_home_spread ?? history.open_home_spread;
  const currentRaw = history.current_home_spread ?? game?.market?.home_spread;
  const first = firstRaw === null || firstRaw === undefined || firstRaw === "" ? NaN : Number(firstRaw);
  const current = currentRaw === null || currentRaw === undefined || currentRaw === "" ? NaN : Number(currentRaw);
  const model = Number(game?.projection?.home_spread);
  let headline = "Market has not opened";
  let explanation = "THI is showing its independent projection; no market comparison or movement claim is available yet.";
  if (Number.isFinite(first) && Number.isFinite(current)) {
    const move = current - first;
    const toward = move < 0 ? game?.home?.team : move > 0 ? game?.away?.team : null;
    const openingGap = Number.isFinite(model) ? Math.abs(model - first) : null;
    const currentGap = Number.isFinite(model) ? Math.abs(model - current) : null;
    if (Math.abs(move) < .05) {
      headline = "Market unchanged since first capture";
      explanation = Number.isFinite(currentGap)
        ? `The current market remains ${formatNumber(currentGap, 1)} points from THI.`
        : "No consensus spread movement has been observed.";
    } else {
      const alignment = currentGap === null || openingGap === null
        ? ""
        : currentGap < openingGap - .05
          ? " and moved toward THI"
          : currentGap > openingGap + .05
            ? " and increased the disagreement"
            : " without materially changing the THI gap";
      headline = `${formatNumber(Math.abs(move), 1)}-point move toward ${toward}`;
      explanation = `The home spread moved from ${formatSigned(first, 1)} to ${formatSigned(current, 1)}${alignment}.`;
    }
  }
  const latest = snapshots.at(-1)?.captured_at;
  const latestDate = parseDataTimestamp(latest);
  const freshness = latestDate ? latestDate.toLocaleString("en-US", {month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/New_York",timeZoneName:"short"}) : "Awaiting first synchronized market observation";
  return `<section class="analysis-panel wide thi-change-summary" aria-label="What changed since first capture">
    <div class="analysis-panel-header"><div><div class="analysis-panel-title">What Changed?</div><div class="team-meta">Since THI's first market capture · ${snapshots.length} observations</div></div></div>
    <div class="analysis-panel-body"><strong>${escapeHtml(headline)}</strong><p>${escapeHtml(explanation)}</p><span>${escapeHtml(freshness)}</span></div>
  </section>`;
}

function saveTeamToAccount(teamName, sport, button) {
  window.THIAccount?.saveTeam({id:`${sport}:${teamName}`,team:teamName,sport});
  if (button) button.textContent = "Saved";
}

function adjustmentClass(value) {
  if (!hasValue(value)) return "adjustment-neutral";
  const number = Number(value);
  if (number > 0.05) return "adjustment-positive";
  if (number < -0.05) return "adjustment-negative";
  return "adjustment-neutral";
}

function adjustmentText(value) {
  if (!hasValue(value)) return "—";
  const number = Number(value);
  if (Math.abs(number) < 0.005) return "0.00";
  return formatSigned(number, 2);
}

function matchupComponentRow(label, value, active) {
  const shown = active ? adjustmentText(value) : "Withheld";
  const css = active ? adjustmentClass(value) : "adjustment-neutral";

  return `
    <div class="analysis-row">
      <div class="analysis-row-label">${escapeHtml(label)}</div>
      <div class="analysis-row-value ${css}">${escapeHtml(shown)}</div>
    </div>
  `;
}

function insightMarkup(insights) {
  if (!Array.isArray(insights) || !insights.length) {
    return `
      <div class="insight-card">
        <div class="insight-text">No additional model insight is available yet.</div>
      </div>
    `;
  }

  return insights.map(insight => `
    <div class="insight-card">
      <div class="insight-title">${escapeHtml(insight.title ?? "Model note")}</div>
      <div class="insight-text">${escapeHtml(insight.text ?? "")}</div>
    </div>
  `).join("");
}

const ADVANCED_METRIC_SCALE = [
  { band: "elite", label: "Elite", range: "85–100th" },
  { band: "strong", label: "Strong", range: "70–84th" },
  { band: "above", label: "Above Avg.", range: "55–69th" },
  { band: "average", label: "Average", range: "45–54th" },
  { band: "below", label: "Below Avg.", range: "30–44th" },
  { band: "poor", label: "Poor", range: "15–29th" },
  { band: "critical", label: "Critical", range: "0–14th" },
];

const ADVANCED_METRIC_GUIDE = [
  {
    category: "Efficiency + Explosiveness",
    metrics: [
      {
        name: "EPA / Play",
        definition: "Average change in expected points created by each play.",
        use: "Measures overall down-to-down efficiency while accounting for game situation.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Success Rate",
        definition: "Share of plays gaining 50% of needed yards on first down, 70% on second, or 100% on third/fourth.",
        use: "Measures consistency and the ability to stay on schedule.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Yards / Play",
        definition: "Average scrimmage yards gained or allowed per qualifying play.",
        use: "Provides an intuitive efficiency companion to EPA without game-state weighting.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Yards / Carry + Pass Play",
        definition: "Average rushing yards per carry and passing yards per charted pass play, including sacks.",
        use: "Separates ground-game efficiency from dropback efficiency.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "IsoPPP",
        definition: "Average EPA generated only on successful plays.",
        use: "Separates the damage of successful plays from how often success occurs.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Explosive Rate",
        definition: "Share of plays producing a 15+ yard pass or 10+ yard rush.",
        use: "Measures chunk-play frequency rather than total efficiency.",
        direction: "Offense: higher · Defense: lower allowed",
      },
    ],
  },
  {
    category: "Down + Distance",
    metrics: [
      {
        name: "Early-Down EPA",
        definition: "EPA per play on first and second down.",
        use: "Shows whether a unit creates favorable situations before money downs.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Late-Down EPA",
        definition: "EPA per play on third and fourth down.",
        use: "Measures performance on possession-deciding downs.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Standard Downs",
        definition: "First downs, second-and-7 or fewer, and third/fourth-and-4 or fewer.",
        use: "Shows performance when both run and pass remain credible options.",
        direction: "EPA and success: higher offense · lower allowed defense",
      },
      {
        name: "Passing Downs",
        definition: "Second-and-8+ or third/fourth-and-5+ situations.",
        use: "Measures performance when the offense is more likely forced to pass.",
        direction: "EPA and success: higher offense · lower allowed defense",
      },
    ],
  },
  {
    category: "Rushing + Line Play",
    metrics: [
      {
        name: "Stuff Rate",
        definition: "Share of rushes stopped at or behind the line of scrimmage.",
        use: "Measures how often the offense loses immediately at the point of attack.",
        direction: "Offense: lower allowed · Defense: higher created",
      },
      {
        name: "Opportunity Rate",
        definition: "Share of rushes that gain at least four yards when four are available.",
        use: "Approximates how often the blocking creates a useful rushing opportunity.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Power Success",
        definition: "Conversion rate on third/fourth down with two or fewer yards to go.",
        use: "Measures short-yardage execution and resistance.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Line / Second-Level / Open-Field Yards",
        definition: "Rushing yardage split into line-created, second-level and breakaway portions.",
        use: "Separates blocking value from runner-created gains deeper downfield.",
        direction: "Offense: higher · Defense: lower allowed",
      },
    ],
  },
  {
    category: "Pressure + Disruption",
    metrics: [
      {
        name: "Sack Rate",
        definition: "Sacks divided by total pass plays, including all charted dropbacks.",
        use: "Measures the frequency of sacks allowed or created before adjustments.",
        direction: "Offense: lower allowed · Defense: higher created",
      },
      {
        name: "Adjusted Sack Rate",
        definition: "Sacks per true pass play with spikes and throwaways removed.",
        use: "A cleaner view of pass protection and pass-rush production.",
        direction: "Offense: lower allowed · Defense: higher created",
      },
      {
        name: "TFL Rate",
        definition: "Share of plays ending in a tackle for loss.",
        use: "Measures backfield disruption independent of the final score.",
        direction: "Offense: lower allowed · Defense: higher created",
      },
      {
        name: "Havoc Rate",
        definition: "Share of plays with a tackle for loss, sack, turnover or pass breakup.",
        use: "Captures how frequently a unit creates or permits drive-changing disruption.",
        direction: "Offense: lower allowed · Defense: higher created",
      },
      {
        name: "Front-Seven / Secondary Havoc",
        definition: "Havoc split by disruption associated with the front seven or secondary.",
        use: "Identifies where pressure and negative plays are being generated.",
        direction: "Offense: lower allowed · Defense: higher created",
      },
    ],
  },
  {
    category: "Drives + Finishing",
    metrics: [
      {
        name: "Available Yards %",
        definition: "Yards gained divided by the yards available from each drive's starting field position.",
        use: "Evaluates drive movement while accounting for field position.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Drive Scoring Rate",
        definition: "Share of non-kneel drives that produce points.",
        use: "Measures how consistently possessions reach the scoreboard.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Points / Opportunity",
        definition: "Average points scored after reaching a scoring opportunity.",
        use: "Measures how efficiently a unit converts threatening field position.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Red-Zone EPA / Success / TD Rate",
        definition: "Efficiency, successful-play rate and touchdown conversion inside the opponent's 20.",
        use: "Shows whether red-zone possessions create value and finish with touchdowns.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Red-Zone Scoring Rate",
        definition: "Share of drives reaching the opponent's 20 that produce any points.",
        use: "Separates overall scoring conversion from touchdown-only finishing.",
        direction: "Offense: higher · Defense: lower allowed",
      },
    ],
  },
  {
    category: "Turnovers + Regression Watch",
    metrics: [
      {
        name: "Third-Down Conversion Delta",
        definition: "Actual third-down conversion rate minus the rate expected from early-down performance.",
        use: "Flags third-down results that may be difficult to sustain as the sample grows.",
        direction: "Context only · positive is not automatically better",
      },
      {
        name: "Fumble Recovery Delta",
        definition: "Actual fumble recoveries compared with a 50/50 recovery expectation.",
        use: "Highlights possible turnover luck and future regression pressure.",
        direction: "Context only · positive is not automatically better",
      },
      {
        name: "Turnovers",
        definition: "Possessions lost by the offense or taken away by the defense.",
        use: "Describes realized turnover production; the underlying repeatability can vary.",
        direction: "Offense: fewer lost · Defense: more forced",
      },
    ],
  },
  {
    category: "Situational Splits",
    metrics: [
      {
        name: "First / Second Half EPA",
        definition: "EPA per play split before and after halftime.",
        use: "Provides descriptive timing context without assuming the split is predictive.",
        direction: "Offense: higher · Defense: lower allowed",
      },
      {
        name: "Home / Away EPA",
        definition: "EPA per play split by game location.",
        use: "Shows location-specific performance while keeping small samples visible.",
        direction: "Offense: higher · Defense: lower allowed",
      },
    ],
  },
];

function advancedMetricGuideMarkup() {
  return `
    <details class="thi-metric-guide">
      <summary>
        <span>Advanced Metric Guide</span>
        <span class="thi-metric-guide-subtitle">Definitions · interpretation · percentile scale</span>
      </summary>
      <div class="thi-metric-guide-body">
        <div class="thi-metric-scale" aria-label="Percentile color scale">
          ${ADVANCED_METRIC_SCALE.map(item => `
            <div class="thi-metric-scale-item thi-band-${escapeHtml(item.band)}">
              ${escapeHtml(item.label)}<br>${escapeHtml(item.range)}
            </div>
          `).join("")}
        </div>
        <div class="thi-metric-guide-note">
          Color grades are direction-aware percentiles among teams with a qualifying sample: green always means stronger performance. Purple Regression Watch rows describe possible sustainability—not good or bad performance. Rankings and values remain visible for exact context.
        </div>
        ${ADVANCED_METRIC_GUIDE.map(category => `
          <div class="thi-metric-guide-category">
            <div class="thi-metric-guide-category-title">${escapeHtml(category.category)}</div>
            <div class="thi-metric-guide-grid">
              ${category.metrics.map(metric => `
                <div class="thi-metric-guide-card">
                  <div class="thi-metric-guide-name">${escapeHtml(metric.name)}</div>
                  <div class="thi-metric-guide-definition">${escapeHtml(metric.definition)}</div>
                  <div class="thi-metric-guide-use"><strong>What it shows:</strong> ${escapeHtml(metric.use)}</div>
                  <div class="thi-metric-guide-direction">${escapeHtml(metric.direction)}</div>
                </div>
              `).join("")}
            </div>
          </div>
        `).join("")}
      </div>
    </details>
  `;
}

function teamMetricProfile(teamName) {
  return teamMetricProfilesData?.teams?.[teamName] ?? null;
}

function profileMetric(teamName, side, field) {
  return teamMetricProfile(teamName)?.[side]?.[field] ?? null;
}

function profileMetricDefinition(field) {
  return teamMetricProfilesData?.meta?.metrics?.[field] ?? {};
}

function profileMetricText(metric, field) {
  const value = metric?.value;
  if (!hasValue(value)) return "—";
  const format = profileMetricDefinition(field)?.format;
  if (format === "percent") return formatPercent(value, 1);
  if (format === "epa") return formatSigned(value, 3);
  return formatNumber(value, 2);
}

function profileRankBadge(metric) {
  const rank = hasValue(metric?.rank) ? `#${Number(metric.rank)}` : "—";
  const band = metric?.band || "missing";
  const percentile = hasValue(metric?.percentile)
    ? `${formatNumber(metric.percentile, 0)}th percentile`
    : "Sample developing";
  return `
    <span
      class="thi-metric-rank thi-band-${escapeHtml(band)}"
      title="${escapeHtml(percentile)}"
    >${escapeHtml(rank)}</span>
  `;
}

function teamSummaryMetric(label, metric, field) {
  return `
    <div class="thi-profile-stat">
      <span class="thi-profile-label">${escapeHtml(label)}</span>
      <span class="thi-profile-value">${escapeHtml(profileMetricText(metric, field))}</span>
      ${profileRankBadge(metric)}
    </div>
  `;
}

function teamSummaryCard(teamName) {
  const profile = teamMetricProfile(teamName);
  const net = profile?.net_epa ?? null;
  const offenseEpa = profileMetric(teamName, "offense", "epa_play");
  const defenseEpa = profileMetric(teamName, "defense", "epa_play");
  const offenseSuccess = profileMetric(teamName, "offense", "success_rate");
  const defenseSuccess = profileMetric(teamName, "defense", "success_rate");
  const sample = profile?.sample ?? {};
  const sampleNote = `${Number(sample.offense_plays || 0)} OFF · ${Number(sample.defense_plays || 0)} DEF plays`;

  return `
    <div class="thi-team-summary">
      <div class="thi-profile-heading">
        ${teamLogoMarkup(teamName, "projection")}
        <span>${escapeHtml(teamName)}</span>
      </div>
      <div class="thi-profile-sample">${escapeHtml(sampleNote)}</div>
      ${teamSummaryMetric("Net EPA / Play", net, "epa_play")}
      ${teamSummaryMetric("Offensive EPA", offenseEpa, "epa_play")}
      ${teamSummaryMetric("Defensive EPA", defenseEpa, "epa_play")}
      ${teamSummaryMetric("Offensive Success", offenseSuccess, "success_rate")}
      ${teamSummaryMetric("Defensive Success", defenseSuccess, "success_rate")}
      <div class="thi-profile-stat">
        <span class="thi-profile-label">THI Power Rank</span>
        <span class="thi-profile-value">${escapeHtml(cfbThiRank(teamName) ? `#${cfbThiRank(teamName)}` : "—")}</span>
        <span class="thi-metric-rank thi-band-average" title="Current THI Power rank">THI</span>
      </div>
    </div>
  `;
}

function renderScoringOpportunityProfile(teamName) {
  const source = advancedMetricsData?.teams?.[teamName]?.non_garbage;
  if (!source) return "";
  const throughWeek = advancedMetricsData?.meta?.through_week;
  const rows = [
    ["Offense", source.offense],
    ["Defense allowed", source.defense],
  ];
  const cell = (value, sample, minimum, format) =>
    Number(sample || 0) >= minimum && hasValue(value) ? format(value) : "—";
  return `
    <details class="panel" style="margin:12px 0;overflow:hidden;">
      <summary class="panel-header" style="cursor:pointer;list-style:none;">
        <span class="panel-title">Scoring opportunity profile</span>
        <span class="team-meta">Inside opponent 40 · through Week ${escapeHtml(throughWeek ?? "—")} · expand</span>
      </summary>
      <div class="panel-body">
        <p class="team-meta">Descriptive 2026, non-garbage-time play quality inside the opponent's 40 and points per drive reaching that area. These measures use different units; no score or regression claim is inferred. Lower defense allowed is better.</p>
        <div class="table-scroll"><table class="projection-table">
          <thead><tr><th>Unit</th><th>Inside-40 EPA/play</th><th>Inside-40 success</th><th>Points/opportunity</th><th>Sample</th></tr></thead>
          <tbody>${rows.map(([label, stats]) => `<tr>
            <td><strong>${escapeHtml(label)}</strong></td>
            <td>${cell(stats?.inside_40_epa, stats?.inside_40_plays, 20, v => formatSigned(v, 3))}</td>
            <td>${cell(stats?.inside_40_success_rate, stats?.inside_40_plays, 20, v => formatPercent(v, 1))}</td>
            <td>${cell(stats?.points_per_opportunity, stats?.scoring_opportunities, 5, v => formatNumber(v, 2))}</td>
            <td class="team-meta">${escapeHtml(stats?.inside_40_plays ?? 0)} plays · ${escapeHtml(stats?.scoring_opportunities ?? 0)} opportunities</td>
          </tr>`).join("")}</tbody>
        </table></div>
        <p class="team-meta">At least 20 inside-40 plays or 5 scoring opportunities are required to display each measure. A blank measure means its sample is developing.</p>
      </div>
    </details>`;
}

function unitMetricCell(teamName, side, field) {
  const metric = profileMetric(teamName, side, field);
  const band = metric?.band || "missing";
  return `
    <div class="thi-matchup-metric-value thi-band-${escapeHtml(band)}">
      <span>${escapeHtml(profileMetricText(metric, field))}</span>
      <span>${hasValue(metric?.rank) ? `#${Number(metric.rank)}` : "—"}</span>
    </div>
  `;
}

function unitMatchupCard(offenseTeam, defenseTeam) {
  const fields = [
    "epa_play",
    "iso_ppp",
    "early_down_epa",
    "late_down_epa",
    "success_rate",
    "explosive_rate",
    "standard_down_epa",
    "standard_down_success_rate",
    "passing_down_epa",
    "passing_down_success_rate",
    "opportunity_rate",
    "adjusted_sack_rate",
    "havoc_rate",
    "line_yards_per_rush",
    "available_yards_pct",
    "points_per_opportunity",
    "red_zone_td_rate",
  ];

  return `
    <div class="thi-unit-matchup">
      <div class="thi-unit-heading">
        <span>${escapeHtml(offenseTeam)} Offense</span>
        <span class="thi-unit-versus">vs</span>
        <span>${escapeHtml(defenseTeam)} Defense</span>
      </div>
      ${fields.map(field => `
        <div class="thi-matchup-metric-row">
          ${unitMetricCell(offenseTeam, "offense", field)}
          <div class="thi-matchup-metric-label">
            ${escapeHtml(profileMetricDefinition(field)?.label || field)}
          </div>
          ${unitMetricCell(defenseTeam, "defense", field)}
        </div>
      `).join("")}
    </div>
  `;
}

const MATCHUP_STANDOUT_METRICS = [
  {
    field: "epa_play",
    label: "Overall efficiency",
    offenseLabel: "offensive EPA/play",
    defenseLabel: "defensive EPA/play",
  },
  {
    field: "success_rate",
    label: "Down-to-down consistency",
    offenseLabel: "offensive success rate",
    defenseLabel: "defensive success rate",
  },
  {
    field: "iso_ppp",
    label: "Explosiveness",
    offenseLabel: "offensive IsoPPP",
    defenseLabel: "IsoPPP allowed",
  },
  {
    field: "passing_down_epa",
    label: "Passing downs",
    offenseLabel: "passing-down EPA",
    defenseLabel: "passing-down EPA allowed",
  },
  {
    field: "opportunity_rate",
    label: "Rushing opportunity",
    offenseLabel: "rushing opportunity rate",
    defenseLabel: "opportunity rate allowed",
  },
  {
    field: "points_per_opportunity",
    label: "Finishing drives",
    offenseLabel: "points per opportunity",
    defenseLabel: "points per opportunity allowed",
  },
  {
    field: "havoc_rate",
    label: "Disruption",
    offenseLabel: "havoc prevention",
    defenseLabel: "havoc creation",
  },
];

function matchupStandoutCandidates(awayName, homeName) {
  const candidates = [];

  [
    [awayName, homeName],
    [homeName, awayName],
  ].forEach(([offenseTeam, defenseTeam]) => {
    MATCHUP_STANDOUT_METRICS.forEach(definition => {
      const offenseMetric = profileMetric(offenseTeam, "offense", definition.field);
      const defenseMetric = profileMetric(defenseTeam, "defense", definition.field);
      if (!hasValue(offenseMetric?.percentile) || !hasValue(defenseMetric?.percentile)) {
        return;
      }

      const gap = Number(offenseMetric.percentile) - Number(defenseMetric.percentile);
      const strength = Math.abs(gap);
      const offenseFavored = gap >= 0;
      const favoredTeam = offenseFavored ? offenseTeam : defenseTeam;
      const tone = strength >= 50 ? "high" : strength >= 32 ? "notable" : "lean";
      const strengthLabel = strength >= 50 ? "Clear" : strength >= 32 ? "Strong" : "Notable";
      const offenseRank = hasValue(offenseMetric.rank) ? `#${Number(offenseMetric.rank)}` : "unranked";
      const defenseRank = hasValue(defenseMetric.rank) ? `#${Number(defenseMetric.rank)}` : "unranked";
      const offenseValue = profileMetricText(offenseMetric, definition.field);
      const defenseValue = profileMetricText(defenseMetric, definition.field);

      const copy = offenseFavored
        ? `<strong>${escapeHtml(offenseTeam)}</strong> ranks ${escapeHtml(offenseRank)} in ${escapeHtml(definition.offenseLabel)} (${escapeHtml(offenseValue)}) against a ${escapeHtml(defenseTeam)} defense ranked ${escapeHtml(defenseRank)} in ${escapeHtml(definition.defenseLabel)} (${escapeHtml(defenseValue)}).`
        : `<strong>${escapeHtml(defenseTeam)}</strong> ranks ${escapeHtml(defenseRank)} in ${escapeHtml(definition.defenseLabel)} (${escapeHtml(defenseValue)}) against a ${escapeHtml(offenseTeam)} offense ranked ${escapeHtml(offenseRank)} in ${escapeHtml(definition.offenseLabel)} (${escapeHtml(offenseValue)}).`;

      candidates.push({
        field: definition.field,
        offenseTeam,
        defenseTeam,
        favoredTeam,
        favoredUnit: offenseFavored ? "offense" : "defense",
        label: definition.label,
        strength,
        tone,
        strengthLabel,
        copy,
      });
    });
  });

  return candidates.sort((a, b) => b.strength - a.strength);
}

function matchupStandoutsMarkup(awayName, homeName) {
  const allCandidates = matchupStandoutCandidates(awayName, homeName);
  const meaningful = allCandidates.filter(item => item.strength >= 18);
  const selected = (meaningful.length >= 3 ? meaningful : allCandidates).slice(0, 4);

  if (!selected.length) {
    return `
      <section class="thi-stands-out" aria-labelledby="thi-stands-out-title">
        <div class="thi-stands-out-header">
          <div>
            <div class="eyebrow">Matchup interpretation · display only</div>
            <div class="thi-stands-out-title" id="thi-stands-out-title">What Stands Out</div>
          </div>
          <div class="thi-stands-out-note">A qualifying current-season sample is not available for both teams.</div>
        </div>
      </section>
    `;
  }

  return `
    <section class="thi-stands-out" aria-labelledby="thi-stands-out-title">
      <div class="thi-stands-out-header">
        <div>
          <div class="eyebrow">Matchup interpretation · display only</div>
          <div class="thi-stands-out-title" id="thi-stands-out-title">What Stands Out</div>
        </div>
        <div class="thi-stands-out-note">
          Largest direction-aware percentile gaps · descriptive only · not applied to Model A
        </div>
      </div>
      <div class="thi-stands-out-grid">
        ${selected.map(item => `
          <article class="thi-standout-card ${escapeHtml(item.tone)}">
            <div class="thi-standout-topline">
              <div class="thi-standout-heading">${escapeHtml(item.favoredTeam)} · ${escapeHtml(item.label)}</div>
              <span class="thi-standout-strength">${escapeHtml(item.strengthLabel)} gap</span>
            </div>
            <div class="thi-standout-copy">${item.copy}</div>
          </article>
        `).join("")}
      </div>
    </section>
  `;
}

function matchupBlueprintMarkup(awayName, homeName, game) {
  const candidates = matchupStandoutCandidates(awayName, homeName);
  if (!candidates.length) return "";

  const categoryFields = [
    ["Efficiency", ["epa_play", "success_rate"]],
    ["Explosiveness", ["iso_ppp", "passing_down_epa"]],
    ["Line play", ["opportunity_rate", "havoc_rate"]],
    ["Finishing drives", ["points_per_opportunity"]],
  ];
  const edges = categoryFields.map(([label, fields]) => {
    const edge = candidates.find(item => fields.includes(item.field));
    return edge ? { ...edge, categoryLabel: label } : null;
  }).filter(Boolean);
  if (!edges.length) return "";

  const top = candidates[0];
  const second = candidates.find(item => item.label !== top.label) || candidates[1];
  const projectedTotal = Number(game?.projection?.total);
  const totalText = Number.isFinite(projectedTotal)
    ? `THI projects ${projectedTotal.toFixed(1)} total points, so efficiency on the highest-leverage possessions should matter more than raw play volume.`
    : "The largest unit-on-unit gaps should shape the game before secondary matchup details do.";
  const script = second
    ? `${top.favoredTeam}'s clearest advantage is ${top.label.toLowerCase()}. ${second.favoredTeam}'s next strongest path is ${second.label.toLowerCase()}. ${totalText}`
    : `${top.favoredTeam}'s clearest advantage is ${top.label.toLowerCase()}. ${totalText}`;

  const keyForTeam = team => {
    const strength = candidates.find(item => item.favoredTeam === team);
    const threat = candidates.find(item => item.favoredTeam !== team);
    if (!strength && !threat) return null;
    const title = strength
      ? strength.favoredUnit === "offense"
        ? `Create offense through ${strength.label.toLowerCase()}`
        : `Take away ${strength.label.toLowerCase()}`
      : "Keep the game on schedule";
    const detail = strength && threat
      ? `Press the ${strength.strengthLabel.toLowerCase()} ${strength.label.toLowerCase()} edge and keep ${threat.favoredTeam}'s ${threat.label.toLowerCase()} advantage from deciding high-leverage downs.`
      : strength
        ? `Press the ${strength.strengthLabel.toLowerCase()} edge identified in the current-season matchup profile.`
        : `Limit ${threat.favoredTeam}'s ${threat.label.toLowerCase()} advantage and force the matchup toward more neutral areas.`;
    return { team, title, detail };
  };
  const keys = [keyForTeam(awayName), keyForTeam(homeName)].filter(Boolean);

  return `
    <section class="thi-matchup-blueprint" aria-labelledby="thi-blueprint-title">
      <div class="thi-blueprint-header">
        <div>
          <div class="eyebrow">Who does what better</div>
          <div class="thi-blueprint-title" id="thi-blueprint-title">Matchup Blueprint</div>
        </div>
        <div class="thi-blueprint-note">Grades describe current-season matchup separation · Model A remains the published line</div>
      </div>
      <div class="thi-blueprint-edges">
        ${edges.map(edge => {
          const grade = edge.strength >= 50 ? "Clear" : edge.strength >= 32 ? "Strong" : edge.strength >= 18 ? "Lean" : "Even";
          return `
          <article class="thi-blueprint-edge is-${escapeHtml(grade.toLowerCase())}">
            <span>${escapeHtml(edge.categoryLabel)} · ${escapeHtml(grade)}</span>
            <strong>${escapeHtml(edge.favoredTeam)}</strong>
            <small>${escapeHtml(`${Math.round(edge.strength)}-point percentile gap`)}</small>
          </article>`;
        }).join("")}
      </div>
      <div class="thi-blueprint-script">
        <div class="eyebrow">Expected game script</div>
        <p>${escapeHtml(script)}</p>
      </div>
      <div class="thi-blueprint-keys">
        ${keys.map(key => `
          <article class="thi-blueprint-key">
            <span>${escapeHtml(key.team)} · key to win or cover</span>
            <strong>${escapeHtml(key.title)}</strong>
            <small>${escapeHtml(key.detail)}</small>
          </article>
        `).join("")}
      </div>
    </section>
  `;
}

function styleMetricRow(teamName, side, field) {
  const metric = profileMetric(teamName, side, field);
  const label = profileMetricDefinition(field)?.label || field;
  const rank = hasValue(metric?.rank) ? `#${Number(metric.rank)}` : "—";
  const unit = side === "offense" ? "OFF" : "DEF";
  return `<div class="thi-style-row"><span>${escapeHtml(`${unit} · ${label}`)}</span><b>${escapeHtml(profileMetricText(metric, field))}</b><em>${escapeHtml(rank)}</em></div>`;
}

function styleTendencyRow(teamName, side, label, numeratorField, denominatorField = "n_plays") {
  const sample = advancedMetricsData?.teams?.[teamName]?.[currentAdvancedSample]
    || advancedMetricsData?.teams?.[teamName]?.non_garbage
    || {};
  const unitData = sample?.[side] || {};
  const numerator = Number(unitData[numeratorField]);
  const denominator = Number(unitData[denominatorField]);
  const value = Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0
    ? `${((numerator / denominator) * 100).toFixed(1)}%`
    : "—";
  const unit = side === "offense" ? "OFF" : "DEF";
  return `<div class="thi-style-row"><span>${escapeHtml(`${unit} · ${label}`)}</span><b>${escapeHtml(value)}</b><em>share</em></div>`;
}

function styleUnitMarkup(offenseTeam, defenseTeam) {
  const groups = [
    ["Down structure", ["standard_down_epa", "standard_down_success_rate", "passing_down_epa", "passing_down_success_rate"]],
    ["Rushing shape", ["yards_per_rush", "opportunity_rate", "line_yards_per_rush", "stuff_rate"]],
    ["Passing + pressure", ["yards_per_pass_play", "adjusted_sack_rate", "havoc_rate"]],
    ["Explosive profile", ["explosive_rate", "iso_ppp"]],
  ];
  return `
    <article class="thi-style-unit">
      <header>${escapeHtml(offenseTeam)} offense <span class="thi-unit-versus">vs</span> ${escapeHtml(defenseTeam)} defense</header>
      <div class="thi-style-groups">
        ${groups.map(([label, fields]) => `
          <div class="thi-style-group">
            <span>${escapeHtml(label)} · offense / defense rank</span>
            ${label === "Down structure" ? `
              ${styleTendencyRow(offenseTeam, "offense", "Standard-down rate", "standard_down_plays")}
              ${styleTendencyRow(defenseTeam, "defense", "Standard-down rate faced", "standard_down_plays")}
              ${styleTendencyRow(offenseTeam, "offense", "Passing-down rate", "passing_down_plays")}
              ${styleTendencyRow(defenseTeam, "defense", "Passing-down rate faced", "passing_down_plays")}
            ` : ""}
            ${label === "Rushing shape" ? `
              ${styleTendencyRow(offenseTeam, "offense", "Rush rate", "rush_attempts")}
              ${styleTendencyRow(defenseTeam, "defense", "Rush rate faced", "rush_attempts")}
            ` : ""}
            ${label === "Passing + pressure" ? `
              ${styleTendencyRow(offenseTeam, "offense", "Pass rate", "pass_plays")}
              ${styleTendencyRow(defenseTeam, "defense", "Pass rate faced", "pass_plays")}
            ` : ""}
            ${fields.map(field => `
              ${styleMetricRow(offenseTeam, "offense", field)}
              ${styleMetricRow(defenseTeam, "defense", field)}
            `).join("")}
          </div>
        `).join("")}
      </div>
    </article>`;
}

function styleMatchupMarkup(awayName, homeName) {
  if (!teamMetricProfile(awayName) || !teamMetricProfile(homeName)) return "";
  return `
    <section class="thi-style-matchup" aria-labelledby="thi-style-title">
      <div class="thi-style-header">
        <div><div class="eyebrow">How each team plays</div><h3 id="thi-style-title">Style Matchup</h3></div>
        <small>CFBD-derived production profile · current season · descriptive only</small>
      </div>
      <div class="thi-style-units">
        ${styleUnitMarkup(awayName, homeName)}
        ${styleUnitMarkup(homeName, awayName)}
      </div>
      <div class="thi-style-source-note">This layer measures results by down state, rushing opportunity, line production, pressure and explosiveness. THI does not label run direction, route location, inside/outside zone or play action until those concepts are supplied by a verified charting source.</div>
    </section>`;
}

function taleOfTapeMarkup(awayName, homeName, game) {
  const throughWeek = teamMetricProfilesData?.meta?.through_week;
  const sample = teamMetricProfilesData?.meta?.sample === "non_garbage"
    ? "garbage time removed"
    : "all plays";
  return `
    <section class="thi-matchup-section" aria-labelledby="thi-tale-title">
      <div class="thi-matchup-section-header">
        <div>
          <div class="eyebrow">Matchup profile</div>
          <div class="thi-matchup-section-title" id="thi-tale-title">Tale of the Tape</div>
        </div>
        <div>
          <div class="thi-matchup-section-note">
            2026 season to date · through Week ${escapeHtml(throughWeek ?? "—")} · ${escapeHtml(sample)}
          </div>
          <div class="thi-color-legend" aria-label="Metric percentile color scale">
            <span>Weak</span><span class="thi-color-legend-bar"></span><span>Strong</span>
          </div>
        </div>
      </div>
      <div class="thi-tale-grid">
        ${teamSummaryCard(awayName)}
        ${unitMatchupCard(awayName, homeName)}
        ${unitMatchupCard(homeName, awayName)}
        ${teamSummaryCard(homeName)}
      </div>
      ${matchupStandoutsMarkup(awayName, homeName)}
      ${matchupBlueprintMarkup(awayName, homeName, game)}
      ${styleMatchupMarkup(awayName, homeName)}
      ${advancedMetricGuideMarkup()}
    </section>
  `;
}

function scheduleContextForGame(game) {
  const gameId = String(game?.game_id ?? game?.id ?? "");
  if (gameId && scheduleContextData?.games?.[gameId]) {
    return scheduleContextData.games[gameId];
  }

  const awayName = game?.away?.team;
  const homeName = game?.home?.team;
  const week = Number(game?.week);
  return Object.values(scheduleContextData?.games ?? {}).find(item =>
    Number(item?.week) === week &&
    item?.away_team === awayName &&
    item?.home_team === homeName
  ) ?? null;
}

function scheduleOpponentText(item, kind) {
  const game = item?.[kind];
  if (!game?.opponent) return "—";
  if (kind === "previous_game" && game?.result) {
    return `${game.result} ${game.score ?? ""} vs ${game.opponent}`.trim();
  }
  const rank = Number(game?.opponent_power_rank);
  return `${Number.isFinite(rank) && rank > 0 ? `#${rank} ` : ""}${game.opponent}`;
}

function scheduleTravelText(item) {
  const travel = item?.travel ?? {};
  const miles = Number(travel?.miles_from_campus);
  const timeZones = Number(travel?.timezone_shift_hours);
  if (item?.location === "home" && Number.isFinite(miles) && miles < 25) {
    return "Home / local";
  }
  if (!Number.isFinite(miles)) return "Unavailable";
  const zoneText = Number.isFinite(timeZones) && timeZones > 0
    ? ` · ${formatNumber(timeZones, timeZones % 1 ? 1 : 0)}h TZ`
    : "";
  return `${Math.round(miles).toLocaleString("en-US")} mi${zoneText}`;
}

function scheduleContextCard(item) {
  const flags = Array.isArray(item?.flags) ? item.flags : [];
  const rest = Number(item?.rest_days);
  return `
    <div class="thi-context-card">
      <div class="thi-context-team">${escapeHtml(item?.team ?? "Team")}</div>
      <div class="thi-context-facts">
        <div class="thi-context-fact">
          <div class="thi-context-label">Rest</div>
          <div class="thi-context-value">${Number.isFinite(rest) ? `${rest} days` : "Season opener"}</div>
        </div>
        <div class="thi-context-fact">
          <div class="thi-context-label">Travel</div>
          <div class="thi-context-value">${escapeHtml(scheduleTravelText(item))}</div>
        </div>
        <div class="thi-context-fact">
          <div class="thi-context-label">Previous</div>
          <div class="thi-context-value">${escapeHtml(scheduleOpponentText(item, "previous_game"))}</div>
        </div>
        <div class="thi-context-fact">
          <div class="thi-context-label">Next</div>
          <div class="thi-context-value">${escapeHtml(scheduleOpponentText(item, "next_game"))}</div>
        </div>
      </div>
      <div class="thi-context-flags">
        ${flags.length
          ? flags.map(flag => `<span class="thi-context-flag">${escapeHtml(flag?.label ?? "Context flag")}</span>`).join("")
          : `<span class="thi-context-clear">No elevated schedule-spot flag identified.</span>`}
      </div>
    </div>
  `;
}

function scheduleContextMarkup(game) {
  const context = scheduleContextForGame(game);
  if (!context) return "";
  const gameFlags = [
    context?.conference_game ? "Conference matchup" : null,
    context?.neutral_site ? "Neutral site" : null,
  ].filter(Boolean);
  const pace = teamName => {
    const profile = thiObservedRatingsData?.teams?.[teamName];
    const value = Number(profile?.ratings?.pace?.value);
    return profile?.eligible && Number.isFinite(value) ? value : null;
  };
  const awayPace = pace(context.away?.team);
  const homePace = pace(context.home?.team);
  const rest = side => side?.rest_days === null || side?.rest_days === undefined
    ? null : Number(side.rest_days);
  const awayRest = rest(context.away);
  const homeRest = rest(context.home);
  const restGap = Number.isFinite(awayRest) && Number.isFinite(homeRest)
    ? Math.abs(awayRest - homeRest) : null;
  const paceWeek = thiObservedRatingsData?.meta?.through_week;
  return `
    <section class="thi-matchup-section" aria-labelledby="thi-context-title">
      <div class="thi-matchup-section-header">
        <div>
          <div class="eyebrow">Developing · display only</div>
          <div class="thi-matchup-section-title" id="thi-context-title">Schedule Context v2</div>
        </div>
        <div class="thi-matchup-section-note">
          Approximate travel + descriptive flags · not applied to Model A
          ${gameFlags.length ? ` · ${escapeHtml(gameFlags.join(" · "))}` : ""}
        </div>
      </div>
      <div class="thi-context-grid">
        ${scheduleContextCard(context.away)}
        ${scheduleContextCard(context.home)}
      </div>
      <div class="thi-context-card" style="margin-top:12px;">
        <div class="thi-context-team">Tempo + rest comparison</div>
        <div class="thi-context-facts">
          <div class="thi-context-fact"><div class="thi-context-label">${escapeHtml(context.away?.team ?? "Away")} pace / rest</div>
            <div class="thi-context-value">${awayPace === null ? "—" : formatNumber(awayPace, 2) + "×"} · ${awayRest === null ? "—" : awayRest + " days"}</div></div>
          <div class="thi-context-fact"><div class="thi-context-label">${escapeHtml(context.home?.team ?? "Home")} pace / rest</div>
            <div class="thi-context-value">${homePace === null ? "—" : formatNumber(homePace, 2) + "×"} · ${homeRest === null ? "—" : homeRest + " days"}</div></div>
          <div class="thi-context-fact"><div class="thi-context-label">Rest difference</div>
            <div class="thi-context-value">${restGap === null ? "—" : restGap + " days"}</div></div>
        </div>
        <p class="team-meta" style="margin:10px 0 0;">Pace is 2026 scrimmage plays per game relative to the FBS average (1.00), through Week ${escapeHtml(paceWeek ?? "—")}; affected by opponents and game script. Rest is calendar days since the prior game. No snap counts, player fatigue estimate, or Model A adjustment is implied.</p>
      </div>
    </section>
  `;
}

function cfbGameScriptMarkup(game) {
  const engine = window.THICfbGameScript;
  const projection = game?.projection ?? {};
  if (!engine || !hasValue(projection.home_spread) || !hasValue(projection.total)) return "";

  const awayName = game?.away?.team ?? "Away";
  const homeName = game?.home?.team ?? "Home";
  const baseline = engine.buildBaseline({
    total: projection.total,
    homeSpread: projection.home_spread,
    awayProfile: advancedMetricsData?.teams?.[awayName]?.non_garbage?.offense,
    homeProfile: advancedMetricsData?.teams?.[homeName]?.non_garbage?.offense,
    awayObservedRating: thiObservedRatingsData?.teams?.[awayName],
    homeObservedRating: thiObservedRatingsData?.teams?.[homeName],
  });
  if (!baseline) return "";

  const initial = engine.simulate(
    baseline,
    baseline.drives,
    projectionsData?.meta?.win_probability_std_dev
  );
  const sourceText = baseline.source === "both_teams_current_sample"
    ? "Estimated from both teams’ current non-garbage drive volume"
    : baseline.source === "one_team_current_sample"
      ? "Estimated from one qualifying current-season drive sample"
      : "National drive-volume fallback; current samples unavailable";
  window.THICfbScriptState = { baseline, game };

  return `
    <section class="cfb-script-simulator" aria-labelledby="cfb-script-title">
      <div class="cfb-script-heading">
        <div>
          <div class="eyebrow">Variance Lab · user scenario</div>
          <div class="thi-matchup-section-title" id="cfb-script-title">Game Script Simulator</div>
        </div>
        <span class="cfb-script-display-only">Display only</span>
      </div>
      <p class="cfb-script-intro">
        Test a slower or faster possession environment while holding THI’s published scoring efficiency constant. This scenario never changes the official projection, signal, tracked play, or model record.
      </p>
      <div class="cfb-script-results" aria-live="polite">
        <div class="cfb-script-score"><span>${escapeHtml(awayName)}</span><strong id="cfb-script-away-score">${formatNumber(initial.awayPoints, 1)}</strong></div>
        <div class="cfb-script-score"><span>${escapeHtml(homeName)}</span><strong id="cfb-script-home-score">${formatNumber(initial.homePoints, 1)}</strong></div>
        <div class="cfb-script-stat"><span>Simulated spread</span><strong id="cfb-script-spread">${escapeHtml(favoredLine(homeName, awayName, initial.homeSpread))}</strong></div>
        <div class="cfb-script-stat"><span>Simulated total</span><strong id="cfb-script-total">${formatNumber(initial.total, 1)}</strong></div>
        <div class="cfb-script-stat"><span>${escapeHtml(homeName)} win</span><strong id="cfb-script-win">${formatPercent(initial.homeWinProbability)}</strong></div>
      </div>
      <div class="cfb-script-controls">
        <div class="cfb-script-presets" role="group" aria-label="Drive-script presets">
          <button type="button" data-drives="${baseline.drives - 2}" onclick="setCfbGameScriptPreset(${baseline.drives - 2})">Slow</button>
          <button type="button" class="is-active" data-drives="${baseline.drives}" onclick="setCfbGameScriptPreset(${baseline.drives})">Baseline</button>
          <button type="button" data-drives="${baseline.drives + 2}" onclick="setCfbGameScriptPreset(${baseline.drives + 2})">Fast</button>
        </div>
        <label class="cfb-script-slider">
          <span>Projected drives per team <strong id="cfb-script-drive-label">${formatNumber(baseline.drives, 1)}</strong></span>
          <input id="cfb-script-drive-input" type="range" min="${baseline.minimumDrives}" max="${baseline.maximumDrives}" step="0.5" value="${baseline.drives}" oninput="updateCfbGameScriptSimulator(this.value)">
          <small>${formatNumber(baseline.minimumDrives, 1)} slow · ${formatNumber(baseline.drives, 1)} THI baseline · ${formatNumber(baseline.maximumDrives, 1)} fast</small>
        </label>
      </div>
      <div class="cfb-script-method">
        <span>${escapeHtml(sourceText)}.</span>
        <span>${escapeHtml(awayName)} ${formatNumber(baseline.awayPointsPerDrive, 2)} projected points/drive · ${escapeHtml(homeName)} ${formatNumber(baseline.homePointsPerDrive, 2)}.</span>
      </div>
    </section>
  `;
}

function updateCfbGameScriptSimulator(value) {
  const state = window.THICfbScriptState;
  const engine = window.THICfbGameScript;
  if (!state?.baseline || !engine) return;
  const result = engine.simulate(
    state.baseline,
    value,
    projectionsData?.meta?.win_probability_std_dev
  );
  if (!result) return;
  const awayName = state.game?.away?.team ?? "Away";
  const homeName = state.game?.home?.team ?? "Home";
  const values = {
    "cfb-script-away-score": formatNumber(result.awayPoints, 1),
    "cfb-script-home-score": formatNumber(result.homePoints, 1),
    "cfb-script-spread": favoredLine(homeName, awayName, result.homeSpread),
    "cfb-script-total": formatNumber(result.total, 1),
    "cfb-script-win": formatPercent(result.homeWinProbability),
    "cfb-script-drive-label": formatNumber(result.drives, 1),
  };
  Object.entries(values).forEach(([id, text]) => {
    const element = document.getElementById(id);
    if (element) element.textContent = text;
  });
  document.querySelectorAll(".cfb-script-presets button").forEach(button => {
    button.classList.toggle("is-active", Math.abs(Number(button.dataset.drives) - result.drives) < 0.01);
  });
}

function setCfbGameScriptPreset(value) {
  const input = document.getElementById("cfb-script-drive-input");
  if (input) input.value = value;
  updateCfbGameScriptSimulator(value);
}

function cfbRecentMarketResults(teamName, limit = 5) {
  const teamKey = resultTeamKey(teamName);
  const latestByGame = new Map();
  (predictionArchiveData?.rows ?? []).filter(row => row?.sport === "cfb").forEach(row => {
    if (row?.settled !== true) return;
    const homeKey = resultTeamKey(row?.home_team);
    const awayKey = resultTeamKey(row?.away_team);
    if (teamKey !== homeKey && teamKey !== awayKey) return;
    const homePoints = row?.home_points === null || row?.home_points === undefined ? NaN : Number(row.home_points);
    const awayPoints = row?.away_points === null || row?.away_points === undefined ? NaN : Number(row.away_points);
    if (!Number.isFinite(homePoints) || !Number.isFinite(awayPoints)) return;
    const key = String(row?.game_key ?? row?.game_id ?? `${row?.start_date}-${row?.home_team}`);
    const previous = latestByGame.get(key);
    const captured = Date.parse(row?.closing_captured_at_utc ?? row?.captured_at_utc ?? "") || 0;
    const previousCaptured = Date.parse(previous?.closing_captured_at_utc ?? previous?.captured_at_utc ?? "") || 0;
    if (!previous || captured >= previousCaptured) latestByGame.set(key, row);
  });

  return [...latestByGame.values()].map(row => {
    const isHome = resultTeamKey(row.home_team) === teamKey;
    const teamPoints = Number(isHome ? row.home_points : row.away_points);
    const opponentPoints = Number(isHome ? row.away_points : row.home_points);
    const opponent = isHome ? row.away_team : row.home_team;
    const closingHomeSpread = hasValue(row.closing_home_spread) ? Number(row.closing_home_spread) : null;
    const closingTotal = hasValue(row.closing_total) ? Number(row.closing_total) : null;
    const teamSpread = Number.isFinite(closingHomeSpread) ? (isHome ? closingHomeSpread : -closingHomeSpread) : null;
    const coverMargin = Number.isFinite(teamSpread) ? teamPoints - opponentPoints + teamSpread : null;
    const totalMargin = Number.isFinite(closingTotal) ? teamPoints + opponentPoints - closingTotal : null;
    return {
      gameId: String(row.game_key ?? row.game_id ?? ""),
      startDate: row.start_date,
      opponent,
      site: isHome ? "vs" : "@",
      teamPoints,
      opponentPoints,
      result: teamPoints > opponentPoints ? "W" : teamPoints < opponentPoints ? "L" : "T",
      teamSpread,
      ats: coverMargin == null ? null : coverMargin > .001 ? "W" : coverMargin < -.001 ? "L" : "P",
      closingTotal: Number.isFinite(closingTotal) ? closingTotal : null,
      totalResult: totalMargin == null ? null : totalMargin > .001 ? "O" : totalMargin < -.001 ? "U" : "P",
    };
  }).sort((a, b) => (Date.parse(b.startDate) || 0) - (Date.parse(a.startDate) || 0)).slice(0, limit);
}

function recentResultBadge(value, kind = "ats") {
  if (!value) return `<span class="recent-result-badge is-pending">—</span>`;
  const label = kind === "total" ? ({ O: "OVER", U: "UNDER", P: "PUSH" }[value] || value) : ({ W: "COVER", L: "NO COVER", P: "PUSH" }[value] || value);
  const css = kind === "total" ? (value === "O" ? "is-over" : value === "U" ? "is-under" : "is-push") : (value === "W" ? "is-positive" : value === "L" ? "is-negative" : "is-push");
  return `<span class="recent-result-badge ${css}">${escapeHtml(label)}</span>`;
}

function cfbRecentResultsTable(teamName, limit = 5) {
  const rows = cfbRecentMarketResults(teamName, limit);
  if (!rows.length) return `<div class="sample-warning">No completed games with a preserved closing market are available yet.</div>`;
  return `<div class="recent-market-wrap"><table class="recent-market-table"><thead><tr><th>Date</th><th>Opponent</th><th>Final</th><th>Closing spread</th><th>ATS</th><th>Closing total</th><th>O/U</th></tr></thead><tbody>${rows.map(row => `
    <tr>
      <td>${escapeHtml(gameDateText(row.startDate))}</td>
      <td><strong>${escapeHtml(row.site)} ${escapeHtml(row.opponent)}</strong></td>
      <td><strong class="${row.result === "W" ? "recent-final-win" : row.result === "L" ? "recent-final-loss" : ""}">${row.result} ${row.teamPoints}-${row.opponentPoints}</strong></td>
      <td>${row.teamSpread == null ? "—" : formatSigned(row.teamSpread, 1)}</td>
      <td>${recentResultBadge(row.ats)}</td>
      <td>${row.closingTotal == null ? "—" : formatNumber(row.closingTotal, 1)}</td>
      <td>${recentResultBadge(row.totalResult, "total")}</td>
    </tr>`).join("")}</tbody></table></div>`;
}

function cfbMatchupRecentResultsMarkup(awayName, homeName) {
  return `<section class="analysis-panel wide recent-results-panel">
    <div class="analysis-panel-header"><div><div class="analysis-panel-title">Last 5 · Results &amp; market outcomes</div><div class="team-meta">Final score · closing spread · ATS · closing total · O/U</div></div></div>
    <div class="analysis-panel-body recent-results-grid">
      <div><h4>${escapeHtml(awayName)}</h4>${cfbRecentResultsTable(awayName)}</div>
      <div><h4>${escapeHtml(homeName)}</h4>${cfbRecentResultsTable(homeName)}</div>
    </div>
    <div class="recent-market-note">Closing prices use THI's preserved near-kickoff market capture. Missing prices remain blank rather than being reconstructed.</div>
  </section>`;
}

function personnelActivity(player, profile) {
  const usage = player?.usage ?? {};
  const values = [
    profile?.primary_volume,
    profile?.opportunities,
    usage?.pass_attempts,
    usage?.rush_attempts,
    usage?.targets,
    usage?.receptions,
    usage?.tackles,
    usage?.sacks,
  ].map(Number).filter(Number.isFinite);
  return values.length ? Math.max(...values) : 0;
}

function observedPersonnel(teamName, positions, limit) {
  const roster = rosterAssetsData?.teams?.[teamName]?.players ?? [];
  const intelligence = window.THIPlayerIntelligence?.players ?? {};
  const allowed = new Set(positions);
  return roster.map(player => {
    const profile = intelligence?.[String(player?.athlete_id)] ?? null;
    return { player, profile, activity: personnelActivity(player, profile) };
  }).filter(row => allowed.has(String(row.player?.position ?? "").toUpperCase()))
    .filter(row => row.activity > 0 || hasValue(row.profile?.rating))
    .sort((a, b) => b.activity - a.activity
      || Number(hasValue(b.profile?.rating) ? b.profile.rating : -999) - Number(hasValue(a.profile?.rating) ? a.profile.rating : -999)
      || String(a.player?.name ?? "").localeCompare(String(b.player?.name ?? "")))
    .slice(0, limit);
}

function personnelWorkload(row) {
  const profile = row?.profile;
  const player = row?.player ?? {};
  const usage = player?.usage ?? {};
  const position = String(player?.position ?? "").toUpperCase();
  if (profile) {
    const traditional = profile?.traditional ?? {};
    if (position === "QB") return `${traditional.pass_attempts ?? usage.pass_attempts ?? 0} att · ${traditional.pass_yards ?? usage.pass_yards ?? 0} pass yds`;
    if (position === "RB") return `${traditional.rush_attempts ?? usage.rush_attempts ?? 0} car · ${traditional.rush_yards ?? usage.rush_yards ?? 0} rush yds`;
    if (["WR", "TE"].includes(position)) return `${usage.receptions ?? traditional.receptions ?? 0} rec · ${usage.receiving_yards ?? traditional.receiving_yards ?? 0} yds`;
    if (["DL", "LB", "DB"].includes(position)) {
      const disruptions = Number(traditional.defensive_disruptions ?? 0);
      const sacks = Number(traditional.sacks ?? 0);
      return `${disruptions} ${disruptions === 1 ? "disruption" : "disruptions"}${sacks ? ` · ${sacks} ${sacks === 1 ? "sack" : "sacks"}` : ""}`;
    }
  }
  return rosterUsageText(player);
}

function personnelRatingMatchesPosition(player, profile) {
  const position = String(player?.position ?? "").toUpperCase();
  const group = String(profile?.position_group ?? "").toUpperCase();
  if (["DL", "LB", "DB"].includes(position)) return group === "DEF";
  return position === group;
}

function personnelCardMarkup(row) {
  const player = row?.player ?? {};
  const profile = row?.profile ?? {};
  const athleteId = String(player?.athlete_id ?? "");
  const matchingRole = personnelRatingMatchesPosition(player, profile);
  const rating = matchingRole && hasValue(profile?.rating) ? Number(profile.rating) : null;
  const rank = matchingRole && hasValue(profile?.national_position_rank) ? Number(profile.national_position_rank) : null;
  const headshot = /^https:\/\//i.test(String(player?.headshot ?? ""))
    ? `<img src="${escapeHtml(player.headshot)}" alt="" loading="lazy" onerror="this.hidden=true">`
    : `<span>${escapeHtml(teamLogoInitials(player?.name ?? ""))}</span>`;
  return `<button type="button" class="cfb-personnel-card" ${athleteId ? `data-thi-player-id="${escapeHtml(athleteId)}"` : "disabled"}>
    <span class="cfb-personnel-headshot">${headshot}</span>
    <span class="cfb-personnel-copy">
      <span class="cfb-personnel-name"><small>#${escapeHtml(player?.jersey ?? "—")} ${escapeHtml(player?.position ?? "—")}</small>${escapeHtml(player?.name ?? "Unknown")}</span>
      <span class="cfb-personnel-workload">${escapeHtml(personnelWorkload(row))}</span>
      <span class="cfb-personnel-rating">${rating !== null ? `Production ${formatNumber(rating, 1)}` : "Production rating pending"}${rank !== null ? ` · #${rank} ${escapeHtml(profile?.position_group ?? player?.position ?? "position")}` : ""}</span>
    </span>
  </button>`;
}

function personnelUnitMarkup(teamName, side) {
  const offense = side === "offense";
  const groups = offense
    ? [
        ["Quarterback", ["QB"], 1],
        ["Backfield", ["RB"], 2],
        ["Pass catchers", ["WR", "TE"], 4],
      ]
    : [
        ["Front", ["DL"], 3],
        ["Linebackers", ["LB"], 3],
        ["Secondary", ["DB"], 4],
      ];
  const roster = rosterAssetsData?.teams?.[teamName]?.players ?? [];
  const lineCount = offense ? roster.filter(player => player?.position === "OL").length : 0;
  return `<div class="cfb-personnel-unit">
    <div class="cfb-personnel-unit-title">${teamLogoMarkup(teamName, "projection")}<strong>${escapeHtml(teamName)} ${offense ? "offense" : "defense"}</strong></div>
    ${groups.map(([label, positions, limit]) => {
      const rows = observedPersonnel(teamName, positions, limit);
      return `<div class="cfb-personnel-group"><div class="cfb-personnel-group-label">${escapeHtml(label)}</div><div class="cfb-personnel-cards">${rows.length ? rows.map(personnelCardMarkup).join("") : `<span class="cfb-personnel-empty">No verified workload leader yet</span>`}</div></div>`;
    }).join("")}
    ${offense ? `<div class="cfb-personnel-line-note">Offensive line: ${lineCount || "—"} rostered · official starters and snap counts unavailable</div>` : ""}
  </div>`;
}

function cfbPersonnelMatchupMarkup(awayName, homeName) {
  if (!rosterAssetsData) {
    return `<section class="thi-matchup-section cfb-personnel-matchup"><div class="thi-matchup-section-header"><div><div class="eyebrow">Personnel intelligence</div><div class="thi-matchup-section-title">Observed Personnel Matchup</div></div><div class="thi-matchup-section-note">Loading current rosters and recorded workload…</div></div></section>`;
  }
  return `<details class="thi-matchup-section cfb-personnel-matchup" open>
    <summary class="cfb-personnel-summary">
      <span><span class="eyebrow">Personnel intelligence · display only</span><strong>Observed Personnel Matchup</strong></span>
      <span>Roster + workload view</span>
    </summary>
    <div class="cfb-personnel-body">
      <div class="cfb-personnel-lane">
        <div class="cfb-personnel-lane-title">${escapeHtml(awayName)} offense <span>vs</span> ${escapeHtml(homeName)} defense</div>
        <div class="cfb-personnel-grid">${personnelUnitMarkup(awayName, "offense")}${personnelUnitMarkup(homeName, "defense")}</div>
      </div>
      <div class="cfb-personnel-lane">
        <div class="cfb-personnel-lane-title">${escapeHtml(homeName)} offense <span>vs</span> ${escapeHtml(awayName)} defense</div>
        <div class="cfb-personnel-grid">${personnelUnitMarkup(homeName, "offense")}${personnelUnitMarkup(awayName, "defense")}</div>
      </div>
      <div class="cfb-personnel-method">Observed contributors are ordered by recorded workload, then the position-specific THI Production Rating. The rating measures current-season production within position; it is not a scouting grade, talent ranking or award probability. This is not an official depth chart, does not infer offensive-line starters, and does not affect Model A. Source: ESPN roster identity + CFBD/SportsDataverse production through Week ${escapeHtml(rosterAssetsData?.meta?.through_week ?? "—")}.</div>
    </div>
  </details>`;
}

const RELATIVE_MARKET_FIT_POLICY = Object.freeze({
  minProbabilityEdge: 0.03,
  favoriteFloor: -185,
  favoriteCeiling: -100,
  underdogFloor: 100,
  underdogCeiling: 250,
  minMoneylineBooks: 2,
  maxQuoteAgeHours: 8,
  marginSigma: 16,
});

function americanImpliedProbability(price) {
  const value = Number(price);
  if (!Number.isFinite(value) || Math.abs(value) < 100) return null;
  return value < 0 ? Math.abs(value) / (Math.abs(value) + 100) : 100 / (value + 100);
}

function americanExpectedReturn(probability, price) {
  const p = Number(probability), value = Number(price);
  if (!Number.isFinite(p) || !Number.isFinite(value)) return null;
  const profit = value > 0 ? value / 100 : 100 / Math.abs(value);
  return p * profit - (1 - p);
}

function standardNormalCdf(value) {
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value) / Math.sqrt(2);
  const t = 1 / (1 + .3275911 * x);
  const erf = sign * (1 - (((((1.061405429*t - 1.453152027)*t) + 1.421413741)*t - .284496736)*t + .254829592)*t*Math.exp(-x*x));
  return .5 * (1 + erf);
}

function relativeMarketAvailabilityHold(awayName, homeName, game) {
  if (game?.schedule_phase === "bowl" && bowlRosterCertainty(game)?.key === "unstable") {
    return true;
  }
  return [awayName, homeName].some(teamName => {
    const notes = currentAvailabilityNotes(teamName);
    const impact = availabilityImpactForTeam(teamName, notes);
    const exposure = Number(impact?.reportExposurePoints || 0);
    return notes.some(note => {
      const text = `${note?.status || ""} ${note?.position || ""} ${note?.text || ""}`.toLowerCase();
      const unresolved = /game.?time|questionable|doubtful|late scratch|unavailable|\bout\b/.test(text);
      return unresolved && (exposure >= 1.5 || /\bqb\b|quarterback/.test(text));
    });
  });
}

function editorialAvailabilityScenario(game) {
  const gameId = String(game?.game_id ?? "");
  const notes = [game?.away?.team, game?.home?.team]
    .filter(Boolean)
    .flatMap(team => currentAvailabilityNotes(team));
  const scenario = notes
    .map(note => note?.editorial_scenario)
    .find(row => row && String(row.game_id ?? "") === gameId);
  if (!scenario) return null;
  const homeSpread = Number(scenario.home_spread);
  const total = Number(scenario.total);
  const awayScore = Number(scenario.away_score);
  const homeScore = Number(scenario.home_score);
  if (![homeSpread, total, awayScore, homeScore].every(Number.isFinite)) return null;
  return { ...scenario, homeSpread, total, awayScore, homeScore };
}

function relativeMarketFitMarkup(game) {
  const projection = game?.projection || {};
  const market = game?.market || {};
  const homeName = game?.home?.team || "Home";
  const awayName = game?.away?.team || "Away";
  const homeProbabilityRaw = Number(projection?.win_probability?.home);
  const homeProbability = Number.isFinite(homeProbabilityRaw) ? (homeProbabilityRaw > 1 ? homeProbabilityRaw / 100 : homeProbabilityRaw) : null;
  const selectedSide = homeProbability != null && homeProbability >= .5 ? "home" : "away";
  const selectedName = selectedSide === "home" ? homeName : awayName;
  const modelProbability = homeProbability == null ? null : selectedSide === "home" ? homeProbability : 1 - homeProbability;
  const modelHomeMargin = Number.isFinite(Number(projection.home_spread)) ? -Number(projection.home_spread) : null;
  const teamModelMargin = modelHomeMargin == null ? null : selectedSide === "home" ? modelHomeMargin : -modelHomeMargin;
  const referenceMoneyline = market.reference_moneyline || {};
  const referenceSpread = market.reference_spread || {};
  const mlPrice = Number(referenceMoneyline[`${selectedSide}_price`]);
  const mlNoVig = Number(referenceMoneyline.no_vig_probability?.[selectedSide]);
  const spreadPrice = Number(referenceSpread[`${selectedSide}_price`]);
  const teamSpread = Number(referenceSpread[`${selectedSide}_spread`]);
  const spreadNoVig = Number(referenceSpread.no_vig_probability?.[selectedSide]);
  const coverProbability = Number.isFinite(teamModelMargin) && Number.isFinite(teamSpread)
    ? standardNormalCdf((teamModelMargin + teamSpread) / RELATIVE_MARKET_FIT_POLICY.marginSigma)
    : null;
  const completeMoneylineBooks = (market.book_lines || []).filter(row => {
    const quote = row?.moneyline || row;
    return Number.isFinite(Number(quote?.home_price ?? quote?.home_moneyline)) && Number.isFinite(Number(quote?.away_price ?? quote?.away_moneyline));
  }).length;
  const quoteTime = Date.parse(referenceMoneyline.last_update || "");
  const quoteFresh = !Number.isFinite(quoteTime) || Date.now() - quoteTime <= RELATIVE_MARKET_FIT_POLICY.maxQuoteAgeHours * 3600000;
  const mlRangeEligible = Number.isFinite(mlPrice) && (
    (mlPrice >= RELATIVE_MARKET_FIT_POLICY.favoriteFloor && mlPrice <= RELATIVE_MARKET_FIT_POLICY.favoriteCeiling)
    || (mlPrice >= RELATIVE_MARKET_FIT_POLICY.underdogFloor && mlPrice <= RELATIVE_MARKET_FIT_POLICY.underdogCeiling && modelProbability >= .5 && teamModelMargin >= 0)
  );
  const mlGap = Number.isFinite(modelProbability) && Number.isFinite(mlNoVig) ? modelProbability - mlNoVig : null;
  const spreadGap = Number.isFinite(coverProbability) && Number.isFinite(spreadNoVig) ? coverProbability - spreadNoVig : null;
  const mlEv = americanExpectedReturn(modelProbability, mlPrice);
  const spreadEv = americanExpectedReturn(coverProbability, spreadPrice);
  const mlEligible = mlRangeEligible && completeMoneylineBooks >= RELATIVE_MARKET_FIT_POLICY.minMoneylineBooks && quoteFresh && mlGap >= RELATIVE_MARKET_FIT_POLICY.minProbabilityEdge && mlEv > 0;
  const spreadEligible = Number.isFinite(spreadPrice) && spreadGap >= RELATIVE_MARKET_FIT_POLICY.minProbabilityEdge && spreadEv > 0;
  const availabilityHold = relativeMarketAvailabilityHold(awayName, homeName, game);
  let headline = "No qualifying market advantage";
  let detail = "Neither available price clears THI’s 3-point probability-edge and price-quality guardrails.";
  if (availabilityHold) {
    headline = "Comparison withheld — availability unresolved";
    detail = "A meaningful late player-status question remains unresolved. The frozen projection is unchanged; this price comparison is intentionally withheld.";
  } else if (mlEligible && spreadEligible) {
    const difference = mlEv - spreadEv;
    headline = Math.abs(difference) <= .015 ? "Markets are similarly priced" : difference > 0 ? "Moneyline offers stronger modeled fit" : "Spread offers stronger modeled fit";
    detail = `${selectedName} is the model-selected side; both markets clear the published comparison guardrails.`;
  } else if (mlEligible) {
    headline = "Moneyline offers stronger modeled fit";
    detail = `${selectedName} clears the moneyline range, multi-book coverage and probability-edge requirements.`;
  } else if (spreadEligible) {
    headline = "Spread offers stronger modeled fit";
    detail = `${selectedName} clears the spread price and modeled cover-probability requirements.`;
  } else if (Number.isFinite(mlPrice) && (mlPrice < RELATIVE_MARKET_FIT_POLICY.favoriteFloor || mlPrice > RELATIVE_MARKET_FIT_POLICY.underdogCeiling)) {
    detail = `The available ${selectedName} moneyline (${mlPrice > 0 ? "+" : ""}${mlPrice}) is outside THI’s −185 to +250 evaluation window.`;
  } else if (completeMoneylineBooks < RELATIVE_MARKET_FIT_POLICY.minMoneylineBooks) {
    detail = "Moneyline comparison is waiting for complete two-sided prices from at least two books.";
  }
  const percent = value => Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "—";
  const price = value => Number.isFinite(value) ? `${value > 0 ? "+" : ""}${value}` : "—";
  return `<section class="analysis-panel" style="margin-top:12px;">
    <div class="analysis-panel-header"><div><div class="eyebrow">Price comparison · descriptive only</div><div class="analysis-panel-title">Relative Market Fit</div></div><span class="status ${availabilityHold ? "status-hold" : "status-aligned"}">${escapeHtml(headline)}</span></div>
    <div class="analysis-panel-body"><p style="margin-top:0;"><strong>${escapeHtml(detail)}</strong></p>
      <div class="analysis-grid">
        <div class="analysis-card"><div class="analysis-label">THI win probability</div><div class="analysis-value">${percent(modelProbability)}</div><div class="analysis-small">${escapeHtml(selectedName)}</div></div>
        <div class="analysis-card"><div class="analysis-label">Moneyline</div><div class="analysis-value">${price(mlPrice)}</div><div class="analysis-small">No-vig market ${percent(mlNoVig)} · gap ${percent(mlGap)}</div></div>
        <div class="analysis-card"><div class="analysis-label">Spread</div><div class="analysis-value">${Number.isFinite(teamSpread) ? `${teamSpread > 0 ? "+" : ""}${teamSpread.toFixed(1)}` : "—"} <small>${price(spreadPrice)}</small></div><div class="analysis-small">Modeled cover ${percent(coverProbability)} · gap ${percent(spreadGap)}</div></div>
        <div class="analysis-card"><div class="analysis-label">Price coverage</div><div class="analysis-value">${completeMoneylineBooks} books</div><div class="analysis-small">Two-sided moneylines · ${quoteFresh ? "current capture" : "stale capture"}</div></div>
      </div>
      <p class="analysis-small" style="margin-bottom:0;">This compares available prices; it is not a recommendation, play tier or tracked ATS result. Favorite moneylines are evaluated from −100 through −185; model-favored underdogs/pick’ems from +100 through +250.</p>
    </div>
  </section>`;
}

function retrospectiveMarketResult(game, results) {
  const replay = game.retrospective;
  if (!replay) return null;
  const kickoff = Date.parse(game.start_date);
  const kickoffDay = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(kickoff);
  const final = (results?.games ?? []).find(row => {
    if (row.game_state !== "final" && !["final", "completed"].includes(row.status)) return false;
    if (String(row.game_id) === String(game.game_id)) return true;
    if (row.home_team !== game.home.team || row.away_team !== game.away.team) return false;
    return Math.abs(Date.parse(row.start_date) - kickoff) <= 3 * 60 * 60 * 1000 ||
      (Number(row.week) === Number(game.week) && row.start_date === kickoffDay);
  });
  if (!final || !hasValue(final.home_points) || !hasValue(final.away_points)) return null;
  const home = Number(final.home_points);
  const away = Number(final.away_points);
  const grade = (edge, result) => {
    if (edge === 0) return "—";
    const surplus = Math.sign(edge) * result;
    if (surplus === 0) return "PUSH";
    return surplus > 0 ? "WIN" : "LOSS";
  };
  return {
    home,
    away,
    winner: grade(-replay.model_home_spread, home - away),
    spread: grade(replay.market_home_spread - replay.model_home_spread,
                  home - away + replay.market_home_spread),
    total: grade(replay.model_total - replay.market_total, home + away - replay.market_total)
  };
}

function renderMatchup(game) {
  const container = document.getElementById("matchup-container");
  if (!container) return;

  const awayName = game?.away?.team ?? "Away";
  const homeName = game?.home?.team ?? "Home";
  if (game.scoreboard_only) {
    const replay = game.retrospective;
    const settled = retrospectiveMarketResult(game, resultsData);
    const retrospectiveMarkup = replay ? `
      <section class="card" aria-label="Retrospective model reconstruction">
        <h2>Retrospective Model A reconstruction</h2>
        <p>THI fair spread: ${escapeHtml(favoredLine(homeName, awayName, replay.model_home_spread))} · THI total: ${formatNumber(replay.model_total, 1)}</p>
        <p>Reported pregame market: ${escapeHtml(favoredLine(homeName, awayName, replay.market_home_spread))} · Total ${formatNumber(replay.market_total, 1)}</p>
        <p>NDSU +9.5 by 4.0 points · Over 39.5 by 14.5 points</p>
        ${settled ? `<p>Final: ${escapeHtml(awayName)} ${settled.away}, ${escapeHtml(homeName)} ${settled.home}</p>
        <p>Retrospective grading · SU: <strong>${settled.winner}</strong> · ATS: <strong>${settled.spread}</strong> · Total: <strong>${settled.total}</strong></p>`
        : "<p>Retrospective grading awaits a verified final score.</p>"}
        <p>Reconstructed after kickoff with saved Week 13 inputs. Excluded from THI’s tracked results and closing-line value.</p>
        <a href="${escapeHtml(replay.market_source)}" target="_blank" rel="noopener noreferrer">Pregame market reference</a>
      </section>` : "";
    container.innerHTML = `
      <section class="card">
        <div class="table-kicker">${escapeHtml(game.display_label)}</div>
        <h1>${escapeHtml(awayName)} ${game.neutral_site ? "vs." : "@"} ${escapeHtml(homeName)}</h1>
        <p>${escapeHtml(gameKickoffText(game))} · ${escapeHtml(gameBroadcastText(game) || "TV TBD")} · ${escapeHtml(gameVenueText(game))}</p>
        <p>${game.schedule_phase === "bowl" ? "Bowl schedule · THI projection pending" : "Scoreboard only. No pregame THI projection was published for this game."}</p>
        <a href="https://www.espn.com/college-football/game/_/gameId/${Number(game.game_id)}" target="_blank" rel="noopener noreferrer">Live score and box score</a>
      </section>
      ${retrospectiveMarkup}`;
    return;
  }

  const projection = game?.projection ?? {};
  const components = projection?.components ?? {};

  const matchup =
    components?.matchup_adjustment ??
    projection?.matchup_adjustment ??
    {};

  const matchupComponents = matchup?.components ?? {};
  const available = matchup?.available ?? {};

  const modelSpread = projection?.home_spread;
  const marketSpread = game?.market?.home_spread;
  const modelTotal = projection?.total;
  const marketTotal = game?.market?.total;

  const reviewedSpread = hasValue(game.cfp_review?.home_spread);
  const reviewGap = reviewedSpread && hasValue(marketSpread) ? Math.abs(game.cfp_review.home_spread - marketSpread) : null;
  const comparison = reviewedSpread ? { disagreement: reviewGap } : game?.comparison ?? {};
  const status = reviewedSpread ? reviewedSpreadStatus(game.cfp_review) : comparison?.signal ?? comparison?.status;
  const confidence = signalConfidence(status);
  const statusCss = statusClass(status);
  const confidenceCss = confidenceClass(confidence);
  const edgeClass = statusEdgeClass(status);
  const researchOnly = game?.tracking_eligible === false && game?.schedule_phase === "bowl";
  const rosterHold = researchOnly && bowlRosterCertainty(game)?.key === "unstable";
  const availabilityHold = relativeMarketAvailabilityHold(awayName, homeName, game);
  const editorialScenario = editorialAvailabilityScenario(game);
  const displayedSpread = editorialScenario?.homeSpread ?? game.cfp_review?.home_spread ?? modelSpread;
  const displayedTotal = editorialScenario?.total ?? game.cfp_review?.total ?? modelTotal;

  const winProb = projection?.win_probability ?? {};
  const awayWin = hasValue(winProb.away) ? Number(winProb.away) : null;
  const homeWin = hasValue(winProb.home) ? Number(winProb.home) : null;

  const preferred = comparison?.preferred_side;
  const edgeSize = comparison?.disagreement;

  const sampleComparable = Boolean(matchup?.comparable_live_sample);

  const matchupNote =
    matchup?.note ??
    (sampleComparable
      ? "Comparable 2026 live samples are active."
      : "No comparable live sample; matchup adjustment is held at zero.");

  const ratingOnly = components?.rating_only_home_spread;
  const hfa = components?.home_field_advantage;
  const afterHfa = components?.spread_after_home_field;
  const matchupTotal = matchup?.total;

  const homeRating =
    components?.home_power_rating ??
    game?.home?.power_rating;

  const awayRating =
    components?.away_power_rating ??
    game?.away?.power_rating;

  const fairLine = favoredLine(homeName, awayName, displayedSpread);
  const marketLine = favoredLine(homeName, awayName, marketSpread);
  const broadcast = gameBroadcastText(game) || "TV TBD";
  const venue = gameVenueText(game) || "Venue TBD";

  const modelEdgeSide =
    preferred && hasValue(marketSpread)
      ? marketSideForTeam(preferred, homeName, awayName, marketSpread)
      : "No current market signal";

  container.innerHTML = `
    ${game.cfp_review?.method ? `<div class="game-meta"><strong>${escapeHtml(game.cfp_review.label)}</strong><p>${escapeHtml(game.cfp_review.method)}</p></div>` : ""}
    <div class="matchup-header">
      <div>
        <div class="eyebrow">Game analysis</div>
        <div class="matchup-title">
          ${escapeHtml(awayName)} @ ${escapeHtml(homeName)}
        </div>
        <div class="matchup-subtitle">
          ${escapeHtml(gameStageLabel(game))}
          · ${escapeHtml(gameKickoffText(game))}
          · ${escapeHtml(broadcast)}
          · ${escapeHtml(venue)}
        </div>
      </div>

      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">
        <button class="thi-account-button" type="button" onclick="copyMatchupLink('${escapeJsString(String(game.game_id ?? ""))}', this)">Share matchup</button>
        <button class="thi-account-button" type="button" onclick="trackMatchupPlay('${escapeJsString(String(game.game_id ?? ""))}')">Track a Play</button>
        ${reviewedSpread ? `<span class="status ${statusCss}">${escapeHtml(displayStatus(status))}</span>` : `<span class="status ${statusCss}">
          ${rosterHold ? "ROSTER HOLD" : availabilityHold ? "AVAILABILITY HOLD" : escapeHtml(displayStatus(status))}
        </span>
        <span class="status ${confidenceCss}">
          ${researchOnly ? "Bowl research only · not tracked" : availabilityHold ? "WITHHELD · NOT TRACKED" : `Signal Confidence: ${escapeHtml(confidence)}`}
        </span>`}
      </div>
    </div>

    ${window.THIIntelligence?.matchupWatchMarkup?.(game) ?? ""}

    ${editorialScenario ? `<div class="model-edge-banner" style="margin-bottom:12px;">
      <div>
        <div class="model-edge-title">Availability-adjusted projection · withheld</div>
        <div class="model-edge-side">${escapeHtml(awayName)} ${editorialScenario.awayScore} · ${escapeHtml(homeName)} ${editorialScenario.homeScore}</div>
        <div class="model-edge-context">${escapeHtml(favoredLine(homeName, awayName, editorialScenario.homeSpread))} · Total ${formatNumber(editorialScenario.total, 1)} · Model A remains frozen separately at ${escapeHtml(favoredLine(homeName, awayName, modelSpread))}; this matchup is not tracked.</div>
      </div>
      <span class="status status-hold">WITHHELD</span>
    </div>` : ""}

    ${reviewedSpread ? "" : `<div class="model-edge-banner">
      <div>
        <div class="model-edge-title">${researchOnly ? "Research Comparison" : "Model Signal"}</div>
        <div class="model-edge-side ${edgeClass}">
          ${rosterHold ? "Comparison held — roster unstable" : availabilityHold ? "Comparison held — availability unresolved" : escapeHtml(modelEdgeSide)}
        </div>
        <div class="model-edge-context">
          ${hasValue(edgeSize)
            ? researchOnly
              ? `${formatNumber(edgeSize, 1)}-point model-market separation. Traditional bowl games are excluded from official THI records.`
              : availabilityHold
                ? "Raw Model A is retained for audit transparency; no side or total enters official tracking while the hold is active."
                : `${formatNumber(edgeSize, 1)}-point model edge versus the current market. Signal tier measures separation; confidence measures evidence.`
            : "No current market line is available."}
        </div>
      </div>

      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">
        <span class="status ${statusCss}">
          ${rosterHold ? "ROSTER HOLD" : availabilityHold ? "AVAILABILITY HOLD" : escapeHtml(displayStatus(status))}
        </span>
        <span class="status ${confidenceCss}">
          ${researchOnly || availabilityHold ? "NOT TRACKED" : escapeHtml(confidence)}
        </span>
      </div>
    </div>`}

    <div class="analysis-grid">
      <div class="analysis-card">
        <div class="analysis-label">${editorialScenario ? "THI Withheld Line" : game.cfp_review?.editorial ? "Fair Line" : "THI Fair Line"}</div>
        <div class="analysis-value">${escapeHtml(fairLine)}</div>
        <div class="analysis-small">${editorialScenario ? "Availability-adjusted estimate · not tracked" : game.cfp_review?.editorial ? "Staff estimate · separate from Model A tracking" : "Model-implied spread"}</div>
      </div>

      <div class="analysis-card">
        <div class="analysis-label">Market Line</div>
        <div class="analysis-value">${escapeHtml(marketLine)}</div>
        <div class="analysis-small">
          ${escapeHtml(marketSourceLabel(game) || "No current market")}
        </div>
      </div>

      <div class="analysis-card">
        <div class="analysis-label">${editorialScenario ? "THI Withheld Total" : "THI Total"}</div>
        <div class="analysis-value">${formatNumber(displayedTotal, 1)}</div>
        <div class="analysis-small">
          ${editorialScenario
            ? `${editorialScenario.awayScore}–${editorialScenario.homeScore} · withheld from tracking`
            : hasValue(marketTotal)
            ? `Market ${formatNumber(marketTotal, 1)}`
            : "No current market total"}
        </div>
      </div>

      <div class="analysis-card">
        <div class="analysis-label">${reviewedSpread ? "Market Gap" : "Signal Size"}</div>
        <div class="analysis-value ${edgeClass}">
          ${availabilityHold ? "WITHHELD" : hasValue(edgeSize) ? `${formatNumber(edgeSize, 1)} pts` : "—"}
        </div>
        <div class="analysis-small">
          ${availabilityHold
            ? "No public side while critical status is unresolved"
            : preferred
            ? `Market side: ${escapeHtml(modelEdgeSide)}`
            : reviewedSpread ? "Spread estimate vs. market" : "No current directional signal"}
          ${availabilityHold || reviewedSpread ? "" : `<br>${escapeHtml(signalRecordText(status))} · ${escapeHtml(signalAtsText(status))} · ${escapeHtml(signalClvText(status))} · ${escapeHtml(signalBeatCloseText(status))}`}
        </div>
      </div>
    </div>

    ${reviewedSpread ? "" : relativeMarketFitMarkup(game)}

    ${reviewedSpread ? "" : marketChangeSummaryMarkup(game)}

    ${availabilityReportMarkup(awayName, homeName, game)}

    ${taleOfTapeMarkup(awayName, homeName, game)}

    ${cfbPersonnelMatchupMarkup(awayName, homeName)}

    ${scheduleContextMarkup(game)}

    ${cfbMatchupRecentResultsMarkup(awayName, homeName)}

    ${game.cfp_review ? "" : cfbGameScriptMarkup(game)}

    ${reviewedSpread ? "" : marketMovementMarkup(game)}

    <div class="analysis-layout">
      ${reviewedSpread ? "" : `<div class="analysis-panel">
        <div class="analysis-panel-header">
          <div class="analysis-panel-title">Win probability</div>
        </div>
        <div class="analysis-panel-body">
          <div style="padding:17px 0 19px;">
            <div style="display:flex;justify-content:space-between;align-items:flex-end;">
              <div>
                <div class="analysis-small">${escapeHtml(awayName)}</div>
                <div class="analysis-value">${formatPercent(awayWin)}</div>
              </div>
              <div style="text-align:right;">
                <div class="analysis-small">${escapeHtml(homeName)}</div>
                <div class="analysis-value">${formatPercent(homeWin)}</div>
              </div>
            </div>

            ${hasValue(homeWin) ? `
              <div class="win-prob-wrap">
                <div class="win-prob-bar">
                  <div
                    class="win-prob-fill"
                    style="width:${Math.max(0, Math.min(100, homeWin))}%;"
                  ></div>
                </div>
                <div class="win-prob-labels">
                  <span>${escapeHtml(awayName)}</span>
                  <span>${escapeHtml(homeName)}</span>
                </div>
              </div>
            ` : ""}
          </div>
        </div>
      </div>

      <div class="analysis-panel">
        <div class="analysis-panel-header">
          <div class="analysis-panel-title">Power foundation</div>
        </div>
        <div class="analysis-panel-body">
          <div class="analysis-row">
            <div class="analysis-row-label">${escapeHtml(awayName)} power rating</div>
            <div class="analysis-row-value">${formatSigned(awayRating, 3)}</div>
          </div>

          <div class="analysis-row">
            <div class="analysis-row-label">${escapeHtml(homeName)} power rating</div>
            <div class="analysis-row-value">${formatSigned(homeRating, 3)}</div>
          </div>

          <div class="analysis-row">
            <div class="analysis-row-label">Rating-only fair line</div>
            <div class="analysis-row-value">
              ${escapeHtml(favoredLine(homeName, awayName, ratingOnly))}
            </div>
          </div>
        </div>
      </div>

      <div class="analysis-panel">
        <div class="analysis-panel-header">
          <div class="analysis-panel-title">Projection build</div>
        </div>

        <div class="analysis-panel-body">
          <div class="analysis-row">
            <div class="analysis-row-label">Rating-only line</div>
            <div class="analysis-row-value">
              ${escapeHtml(favoredLine(homeName, awayName, ratingOnly))}
            </div>
          </div>

          <div class="analysis-row">
            <div class="analysis-row-label">Home-field adjustment</div>
            <div class="analysis-row-value">
              ${hasValue(hfa) ? `${formatNumber(hfa, 1)} pts` : "—"}
            </div>
          </div>

          <div class="analysis-row">
            <div class="analysis-row-label">Line after home field</div>
            <div class="analysis-row-value">
              ${escapeHtml(favoredLine(homeName, awayName, afterHfa))}
            </div>
          </div>

          <div class="analysis-row">
            <div class="analysis-row-label">Live matchup adjustment</div>
            <div class="analysis-row-value ${adjustmentClass(matchupTotal)}">
              ${adjustmentText(matchupTotal)}
            </div>
          </div>

          <div class="analysis-row">
            <div class="analysis-row-label">Final fair line</div>
            <div class="analysis-row-value">${escapeHtml(fairLine)}</div>
          </div>
        </div>
      </div>

      <div class="analysis-panel">
        <div class="analysis-panel-header">
          <div class="analysis-panel-title">Live matchup layer</div>
          <div class="team-meta">${sampleComparable ? "ACTIVE" : "WITHHELD"}</div>
        </div>

        <div class="analysis-panel-body" style="padding-top:12px;padding-bottom:12px;">
          <div class="sample-warning">${escapeHtml(matchupNote)}</div>

          ${matchupComponentRow(
            "Passing",
            matchupComponents?.passing,
            Boolean(available?.passing)
          )}

          ${matchupComponentRow(
            "Rushing",
            matchupComponents?.rushing,
            Boolean(available?.rushing)
          )}

          ${matchupComponentRow(
            "Success rate",
            matchupComponents?.success_rate,
            Boolean(available?.success_rate)
          )}

          ${matchupComponentRow(
            "Explosiveness",
            matchupComponents?.explosiveness,
            Boolean(available?.explosiveness)
          )}

          ${matchupComponentRow(
            "Havoc",
            matchupComponents?.havoc,
            Boolean(available?.havoc)
          )}
        </div>
      </div>

      <div class="analysis-panel wide">
        <div class="analysis-panel-header">
          <div class="analysis-panel-title">Why the model differs</div>
        </div>
        <div class="analysis-panel-body">
          ${insightMarkup(game?.insights)}
        </div>
      </div>`}
    </div>
  `;
}

function americanPrice(value) {
  if (!hasValue(value)) return "—";
  const number = Number(value);
  return number > 0 ? `+${Math.round(number)}` : `${Math.round(number)}`;
}

function sportsbookBadge(book) {
  const key = String(book?.bookmaker_key || book?.provider || book?.bookmaker || "book").toLowerCase().replace(/[^a-z0-9]/g, "");
  const brands = {
    pinnacle: ["PIN", "Pinnacle"], betonlineag: ["BOL", "BetOnline"], betonline: ["BOL", "BetOnline"],
    draftkings: ["DK", "DraftKings"], fanduel: ["FD", "FanDuel"], betmgm: ["MGM", "BetMGM"],
    betrivers: ["BR", "BetRivers"], caesars: ["CZR", "Caesars"], caesarssportsbook: ["CZR", "Caesars"], williamhillus: ["CZR", "Caesars"], fanatics: ["FAN", "Fanatics"],
    bet365: ["365", "bet365"], hardrockbet: ["HR", "Hard Rock Bet"],
    bovada: ["BOV", "Bovada"], espnbet: ["SCR", "theScore Bet"], thescorebet: ["SCR", "theScore Bet"], novig: ["NVG", "Novig"], prophetx: ["PX", "ProphetX"], bookmaker: ["BKR", "Bookmaker"]
  };
  const brand = brands[key] || [String(book?.bookmaker || book?.provider || "BOOK").slice(0, 4).toUpperCase(), book?.bookmaker || book?.provider || "Sportsbook"];
  return `<span class="thi-book-badge thi-book-${escapeHtml(key)}" title="${escapeHtml(brand[1])}" aria-label="${escapeHtml(brand[1])}">${escapeHtml(brand[0])}</span>`;
}

function bestAmericanPrice(bookLines, side) {
  const values = bookLines.map(book => book?.spread?.[`${side}_price`]).filter(hasValue).map(Number).filter(Number.isFinite);
  return values.length ? Math.max(...values) : null;
}

function sportsbookGrid(game, bookLines) {
  const excluded = new Set(["lowvig", "mybookieag"]);
  bookLines = bookLines.filter(book => !excluded.has(String(book?.bookmaker_key || book?.provider || "").toLowerCase()));
  if (!bookLines.length) return `<div class="sample-warning" style="margin-top:14px">Sportsbook prices will appear here after the next market refresh.</div>`;
  const awayBest = bestAmericanPrice(bookLines, "away");
  const homeBest = bestAmericanPrice(bookLines, "home");
  return `<div class="thi-odds-board" aria-label="Sportsbook odds comparison">
    <div class="thi-odds-head"><span>Books</span><strong>${escapeHtml(game.away.team)}</strong><strong>${escapeHtml(game.home.team)}</strong></div>
    ${bookLines.map(book => {
      const spread = book.spread || {};
      const awayPrice = hasValue(spread.away_price) ? Number(spread.away_price) : NaN;
      const homePrice = hasValue(spread.home_price) ? Number(spread.home_price) : NaN;
      return `<div class="thi-odds-row">${sportsbookBadge(book)}<div class="thi-odds-price ${Number.isFinite(awayPrice) && awayPrice === awayBest ? "is-best" : ""}">${hasValue(spread.away_spread) ? `<strong>${formatSigned(spread.away_spread,1)}</strong><span>${americanPrice(spread.away_price)}</span>` : "—"}</div><div class="thi-odds-price ${Number.isFinite(homePrice) && homePrice === homeBest ? "is-best" : ""}">${hasValue(spread.home_spread) ? `<strong>${formatSigned(spread.home_spread,1)}</strong><span>${americanPrice(spread.home_price)}</span>` : "—"}</div></div>`;
    }).join("")}
  </div>`;
}

function marketMovementMarkup(game) {
  const history = marketHistoryData?.games?.[String(game?.game_id)] ?? {};
  const snapshots = Array.isArray(history.snapshots) ? history.snapshots.slice() : [];
  const current = (oddsData?.games ?? []).find(row =>
    String(row.home_team) === String(game?.home?.team) && String(row.away_team) === String(game?.away?.team)
  ) ?? {};
  const firstSpread = history.first_captured_home_spread ?? history.open_home_spread;
  const currentSpread = history.current_home_spread ?? current.spread_home ?? game?.market?.home_spread;
  const movement = hasValue(firstSpread) && hasValue(currentSpread) ? Number(currentSpread) - Number(firstSpread) : null;
  const reference = current.reference_spread ?? {};
  const total = current.reference_total ?? {};
  const bookLines = Array.isArray(current.book_lines) ? current.book_lines.slice().sort((a,b) => {
    const priority = {pinnacle:0,circasports:1,betonlineag:2,bookmaker:3,novig:4,prophetx:5,espnbet:6};
    return (priority[a.bookmaker_key] ?? 50) - (priority[b.bookmaker_key] ?? 50);
  }) : [];
  const rows = snapshots.slice(-24).reverse().map((snapshot, index) => {
    const when = new Date(snapshot.captured_at);
    const captured = Number.isNaN(when.getTime()) ? "Time unavailable" : when.toLocaleString("en-US", {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
    return `<tr><td>${escapeHtml(index === snapshots.slice(-24).length - 1 ? "First captured" : index === 0 ? "Latest" : "Update")}</td><td>${escapeHtml(captured)}</td><td>${escapeHtml(favoredLine(game.home.team, game.away.team, snapshot.home_spread))}</td></tr>`;
  }).join("");
  return `<section class="analysis-panel wide" aria-label="Market movement">
    <div class="analysis-panel-header"><div><div class="analysis-panel-title">Odds &amp; Line Movement</div><div class="team-meta">Recorded market history · informational only</div></div></div>
    <div class="analysis-panel-body">
      <div class="analysis-grid" style="margin:0 0 14px;">
        <div class="analysis-card"><div class="analysis-label">First captured</div><div class="analysis-value">${escapeHtml(favoredLine(game.home.team, game.away.team, firstSpread))}</div><div class="analysis-small">THI's first observation, not a claimed opener</div></div>
        <div class="analysis-card"><div class="analysis-label">Current line</div><div class="analysis-value">${escapeHtml(favoredLine(game.home.team, game.away.team, currentSpread))}</div><div class="analysis-small">${escapeHtml(current.bookmaker || game?.market?.bookmaker || "Market unavailable")}</div></div>
        <div class="analysis-card"><div class="analysis-label">Home-side move</div><div class="analysis-value">${hasValue(movement) ? formatSigned(movement,1) + " pts" : "—"}</div><div class="analysis-small">Negative means movement toward ${escapeHtml(game.home.team)}</div></div>
        <div class="analysis-card"><div class="analysis-label">Reference price</div><div class="analysis-value">${hasValue(reference.home_spread) ? americanPrice(reference.home_price) : "—"}</div><div class="analysis-small">${escapeHtml(reference.bookmaker || "Awaiting a paired sharp-book quote")}${hasValue(reference.away_price) ? ` · away ${americanPrice(reference.away_price)}` : ""}</div></div>
      </div>
      ${rows ? `<div style="overflow:auto"><table class="data-table" style="min-width:520px"><thead><tr><th>Capture</th><th>Time</th><th>Consensus spread</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="sample-warning">Line chronology will appear after THI captures at least one market snapshot for this game.</div>`}
      ${sportsbookGrid(game, bookLines)}
      <div class="analysis-row"><div class="analysis-row-label">Current reference total</div><div class="analysis-row-value">${hasValue(total.total) ? `${formatNumber(total.total,1)} · over ${americanPrice(total.over_price)} / under ${americanPrice(total.under_price)}` : "—"}</div></div>
      <p class="team-meta" style="margin:10px 0 0;">This screen tracks THI's timestamped observations. It does not claim sportsbook opening or closing lines unless the capture is explicitly labeled that way.</p>
    </div>
  </section>`;
}


// ============================================================================
// TEAMS / RATINGS
// ============================================================================

function sortedTeams() {
  return Object.values(teams).sort(
    (a, b) => (a.power_rating_rank ?? 999) - (b.power_rating_rank ?? 999)
  );
}

function renderTeams() {
  const container = document.getElementById("teams-container");
  if (!container) return;

  const data = filteredTeamsByConference();
  const isConferenceView = currentTeamConference !== "ALL";

  container.innerHTML = `
    ${conferenceFilterMarkup("teams")}

    <div class="table-scroll">
      <table class="projection-table">
        <thead>
          <tr>
            <th>Rank</th>
            <th>Team</th>
            <th>Conference</th>
            <th>Record</th>
            <th>Power Rating</th>
            <th>Open Rating</th>
            <th>SP+</th>
          </tr>
        </thead>

        <tbody>
          ${data.map((team, index) => `
            <tr
              style="cursor:pointer;"
              onclick="openDossier('${escapeJsString(team.team)}')"
            >
              <td class="team-meta">${isConferenceView ? `#${index + 1}` : powerRank(team)}</td>
              <td><strong>${escapeHtml(team.team)}</strong></td>
              <td class="team-meta">${escapeHtml(team.conference ?? "—")}</td>
              <td class="team-meta">${recordText(team)}</td>
              <td class="line-primary">${formatSigned(team.power_rating, 3)}</td>
              <td class="team-meta">
                ${hasValue(openWeeklyRating(team.team))
                  ? `${formatSigned(openWeeklyRating(team.team), 3)} (${openWeeklyRank(team.team)})`
                  : "—"}
              </td>
              <td class="team-meta">${formatSigned(team?.sp_plus?.overall, 1)}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderRatings() {
  const container = document.getElementById("ratings-container");
  if (!container) return;

  const data = filteredTeamsByConference()
    .slice()
    .sort((a, b) => String(a.team || "").localeCompare(String(b.team || "")));
  const isConferenceView = currentTeamConference !== "ALL";
  const throughWeek = Number(metricsData?.meta?.through_week);
  const liveWeight = Number(metricsData?.meta?.blend_weight);

  const weekLabel = Number.isFinite(throughWeek) && throughWeek > 0
    ? `Data through Week ${throughWeek}.`
    : "Preseason data; no 2026 games incorporated yet.";

  const weightLabel = Number.isFinite(liveWeight)
    ? `Live 2026 weight: ${formatPercent(liveWeight * 100, 0)}.`
    : "Live 2026 weight unavailable.";

  const externalWeek = externalRatingsData?.meta?.week;
  const openWeek = openWeeklyRatingsData?.meta?.through_week;
  const openWeight = Number(openWeeklyRatingsData?.meta?.blend_weight);
  const openLabel = openWeeklyRatingsData
    ? `Open Rating: data through Week ${openWeek ?? "—"}, ${
        Number.isFinite(openWeight)
          ? formatPercent(openWeight * 100, 0)
          : "—"
      } live weight.`
    : "Open Rating is awaiting its first refresh.";

  const externalLabel = externalRatingsData
    ? `Schedule and résumé context: Week ${externalWeek ?? "—"}.`
    : "Schedule and résumé context is awaiting its first refresh.";

  const conferenceStrength = window.THIIntelligence?.conferenceStrengthMarkup?.()
    ?? '<div class="empty-state">Conference Landscape is loading.</div>';

  const marketRows = data
    .map(team => ({
      team,
      market: teamMarketPerformanceData?.teams?.[team.team] ?? null,
    }))
    .filter(row => row.market?.overall?.games > 0)
    .sort((a, b) =>
      Number(b.market?.overall?.average_cover_margin ?? -999) -
      Number(a.market?.overall?.average_cover_margin ?? -999)
    );

  const overviewTable = `
    ${conferenceFilterMarkup("ratings-overview")}

    <div class="table-scroll">
      <table class="projection-table">
        <thead>
          <tr>
            <th>Team</th>
            <th>Conference</th>
            <th>Record</th>
            <th>Model Rating</th>
            <th>Open Rating</th>
            <th>SP+</th>
          </tr>
        </thead>

        <tbody>
          ${data.map(team => {
            return `
              <tr
                style="cursor:pointer"
                onclick="openDossier('${escapeJsString(team.team)}')"
              >
                <td>
                  <span class="team-with-logo">
                    ${teamLogoMarkup(team.team)}
                    <strong>${escapeHtml(team.team)}</strong>
                  </span>
                </td>

                <td class="team-meta">${escapeHtml(team.conference ?? "—")}</td>
                <td class="team-meta">${recordText(team)}</td>
                <td class="line-primary">${formatSigned(team.power_rating, 3)}</td>
                <td class="team-meta">
                  ${hasValue(openWeeklyRating(team.team))
                    ? formatSigned(openWeeklyRating(team.team), 3)
                    : "—"}
                </td>
                <td class="team-meta">${formatSigned(team?.sp_plus?.overall, 1)}</td>

              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;

  const teamTable = `
    <div class="table-scroll">
      <table class="projection-table">
        <thead>
          <tr>
            <th>${isConferenceView ? "Conference Rank" : "Power Rank"}</th>
            <th>Team</th>
            <th>Model Rating</th>
            <th>Open Rating</th>
            <th>Preseason SP+</th>
            <th>Team Talent</th>
            <th>Returning Production</th>
            <th>SOR Rank</th>
            <th>SOS Rank</th>
            <th>2026 Net EPA</th>
            <th>2026 Net Success</th>
            <th>2026 Off Explosive</th>
            <th>2026 Def Havoc</th>
            <th>Plays Tracked</th>
          </tr>
        </thead>

        <tbody>
          ${data.map((team, index) => {
            const external = externalRatingsData?.teams?.[team.team] ?? {};
            const roster = rosterFoundationData?.teams?.[team.team] ?? {};

            const offPlays = livePlays(team, "offense");
            const defPlays = livePlays(team, "defense");

            const playsTracked = offPlays > 0 && defPlays > 0
              ? `${formatNumber(offPlays, 0)} O / ${formatNumber(defPlays, 0)} D`
              : "—";

            return `
              <tr
                style="cursor:pointer;"
                onclick="openDossier('${escapeJsString(team.team)}')"
              >
                <td class="team-meta">
                  ${isConferenceView ? `#${index + 1}` : powerRank(team)}
                </td>

                <td>
                  <span class="team-with-logo">
                    ${teamLogoMarkup(team.team)}
                    <strong>${escapeHtml(team.team)}</strong>
                  </span>
                </td>

                <td class="line-primary">${formatSigned(team.power_rating, 3)}</td>
                <td class="team-meta">
                  ${hasValue(openWeeklyRating(team.team))
                    ? `${formatSigned(openWeeklyRating(team.team), 3)} (${openWeeklyRank(team.team)})`
                    : "—"}
                </td>
                <td class="team-meta">${formatSigned(team?.sp_plus?.overall, 1)}</td>


                <td class="team-meta">
                  ${hasValue(roster.talent_rank) ? `#${roster.talent_rank}` : "—"}
                </td>

                <td class="team-meta">
                  ${hasValue(roster.returning_production_pct)
                    ? `${formatPercent(roster.returning_production_pct)} (#${roster.returning_production_rank})`
                    : "—"}
                </td>

                <td class="team-meta">
                  ${hasValue(external.sor_rank) ? `#${external.sor_rank}` : "—"}
                </td>

                <td class="team-meta">
                  ${hasValue(external.sos_rank) ? `#${external.sos_rank}` : "—"}
                </td>

                <td class="team-meta">${formatEPA(liveNet(team, "epa_play"))}</td>
                <td class="team-meta">${formatPercent(liveNet(team, "success_rate"))}</td>
                <td class="team-meta">${formatRate(liveValue(team, "offense", "explosive_rate"))}</td>
                <td class="team-meta">${formatRate(liveValue(team, "defense", "havoc_rate"))}</td>
                <td class="team-meta">${playsTracked}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;

  const conferenceTable = `
    <div class="table-scroll">
      <table class="projection-table">
        <thead>
          <tr>
            <th>Conference Rank</th>
            <th>Conference</th>
            <th>Avg Model Rating</th>
            <th>Avg Open Rating</th>
            <th>Avg SP+</th>
            <th>2026 Net EPA</th>
            <th>2026 Net Success</th>
            <th>2026 Off Explosive</th>
            <th>2026 Def Havoc</th>
            <th>Live Samples</th>
            <th>Top-Rated Team</th>
          </tr>
        </thead>

        <tbody>
          ${conferenceStandings().map((conference, index) => `
            <tr>
              <td class="team-meta">#${index + 1}</td>
              <td><strong>${escapeHtml(conference.conference)}</strong></td>
              <td class="line-primary">${formatSigned(conference.modelRating, 3)}</td>
              <td class="team-meta">${formatSigned(conference.openRating, 3)}</td>
              <td class="team-meta">${formatSigned(conference.spPlus, 1)}</td>
              <td class="team-meta">${formatEPA(conference.netEpa)}</td>
              <td class="team-meta">${formatPercent(conference.netSuccess)}</td>
              <td class="team-meta">${formatRate(conference.offExplosive)}</td>
              <td class="team-meta">${formatRate(conference.defHavoc)}</td>
              <td class="team-meta">${conference.liveCount}/${conference.teamCount} teams</td>

              <td class="team-meta">
                <span class="team-with-logo">
                  ${teamLogoMarkup(conference.topTeam)}
                  <span>${escapeHtml(conference.topTeam)}</span>
                </span>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;

  const observedRows = data
    .map(team => ({ team, observed: thiObservedTeam(team.team) }))
    .filter(row => row.observed?.eligible)
    .sort(
      (a, b) =>
        Number(a.observed?.ratings?.net?.rank ?? 999) -
        Number(b.observed?.ratings?.net?.rank ?? 999)
    );

  const observedTable = `
    <div class="ratings-note">
      <strong>THI Observed Diagnostics v${escapeHtml(thiObservedRatingsData?.meta?.version ?? "0.1.0")} — public beta:</strong>
      THI-adjusted ${escapeHtml(thiObservedRatingsData?.meta?.season ?? "2026")} on-field performance
      through Week ${escapeHtml(thiObservedRatingsData?.meta?.through_week ?? "—")}.
      Ratings use no preseason or market inputs and do not affect Model A.
      Scoring-scale ratings summarize EPA against an average FBS opponent;
      they are not game score forecasts. Lower is better on defense. The separate
      THI Ratings tab contains the predictive Power Rating and retains these
      diagnostics for comparison.
    </div>

    ${conferenceFilterMarkup("ratings-thi", "Filter THI ratings by conference", observedRows.length)}

    <div class="table-scroll">
      <table class="projection-table">
        <thead>
          <tr>
            <th>THI Net Rank</th>
            <th>Team</th>
            <th>Conference</th>
            <th>Offensive Rating</th>
            <th data-sort-default="asc">Defensive Rating</th>
            <th>Net Rating</th>
            <th>Pace Index</th>
            <th>Reliability</th>
            <th>Games</th>
          </tr>
        </thead>
        <tbody>
          ${observedRows.map(row => {
            const ratings = row.observed.ratings ?? {};
            const reliability = row.observed.reliability ?? {};
            return `
              <tr style="cursor:pointer" onclick="openDossier('${escapeJsString(row.team.team)}')">
                <td class="line-primary">#${formatNumber(ratings.net?.rank, 0)}</td>
                <td>
                  <span class="team-with-logo">
                    ${teamLogoMarkup(row.team.team)}
                    <strong>${escapeHtml(row.team.team)}</strong>
                  </span>
                </td>
                <td class="team-meta">${escapeHtml(row.team.conference ?? "—")}</td>
                <td><span class="thi-metric-rank thi-band-${escapeHtml(ratings.offense?.band ?? "missing")}">${formatNumber(ratings.offense?.value, 2)} · #${formatNumber(ratings.offense?.rank, 0)}</span></td>
                <td><span class="thi-metric-rank thi-band-${escapeHtml(ratings.defense?.band ?? "missing")}">${formatNumber(ratings.defense?.value, 2)} · #${formatNumber(ratings.defense?.rank, 0)}</span></td>
                <td><span class="thi-metric-rank thi-band-${escapeHtml(ratings.net?.band ?? "missing")}">${formatSigned(ratings.net?.value, 2)}</span></td>
                <td class="team-meta">${formatNumber(ratings.pace?.value, 2)} · #${formatNumber(ratings.pace?.rank, 0)}</td>
                <td class="team-meta">${escapeHtml(reliability.label ?? "LIMITED")}</td>
                <td class="team-meta">${formatNumber(reliability.games, 0)}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;

  const marketTable = `
    <div class="ratings-note">
      <strong>Market Performance — developing sample:</strong>
      Average Cover Margin compares each team's actual scoring margin with the
      near-kickoff market expectation. Positive is market outperformance;
      negative is market underperformance. This is descriptive tracking, not a
      betting recommendation. Teams need at least two tracked games for an
      underrated/overrated rank.
    </div>

    ${conferenceFilterMarkup("ratings-market", "Filter tracked teams by conference", marketRows.length)}

    <div class="table-scroll">
      <table class="projection-table">
        <thead>
          <tr>
            <th>Market Rank</th>
            <th>Team</th>
            <th>Conference</th>
            <th>ATS Record</th>
            <th>ATS Win %</th>
            <th>Avg Cover Margin</th>
            <th>Median Cover Margin</th>
            <th>Home</th>
            <th>Away</th>
            <th>Favorite</th>
            <th>Underdog</th>
            <th>Market Read</th>
          </tr>
        </thead>
        <tbody>
          ${marketRows.map(row => {
            const overall = row.market.overall || {};
            const margin = Number(overall.average_cover_margin);
            const band = !Number.isFinite(margin)
              ? "missing"
              : margin >= 7
                ? "elite"
                : margin >= 3
                  ? "strong"
                  : margin > -3
                    ? "average"
                    : margin > -7
                      ? "poor"
                      : "critical";
            return `
              <tr style="cursor:pointer" onclick="openDossier('${escapeJsString(row.team.team)}')">
                <td class="team-meta">${row.market.market_rank ? `#${row.market.market_rank}` : "—"}</td>
                <td>
                  <span class="team-with-logo">
                    ${teamLogoMarkup(row.team.team)}
                    <strong>${escapeHtml(row.team.team)}</strong>
                  </span>
                </td>
                <td class="team-meta">${escapeHtml(row.team.conference ?? "—")}</td>
                <td class="line-primary">${escapeHtml(overall.record ?? "—")}</td>
                <td class="team-meta">${formatPercent(overall.win_pct_ex_pushes)}</td>
                <td><span class="thi-metric-rank thi-band-${band}">${formatSigned(margin, 2)}</span></td>
                <td class="team-meta">${formatSigned(overall.median_cover_margin, 2)}</td>
                <td class="team-meta">${escapeHtml(row.market.home?.record ?? "—")}</td>
                <td class="team-meta">${escapeHtml(row.market.away?.record ?? "—")}</td>
                <td class="team-meta">${escapeHtml(row.market.favorite?.record ?? "—")}</td>
                <td class="team-meta">${escapeHtml(row.market.underdog?.record ?? "—")}</td>
                <td class="team-meta">${escapeHtml(row.market.market_label ?? "SAMPLE DEVELOPING")}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;

  container.innerHTML = `
    <div class="ratings-note">
      <strong>Team Profiles:</strong>
      This sortable directory compares records and rating inputs without creating
      a second THI ranking. Model Rating is the production Model A rating. Open
      Rating blends the frozen preseason foundation with the complete public
      play-by-play sample and remains display-only.
      ${openLabel} Production status: ${weightLabel} ${weekLabel} ${externalLabel}
      THI Ratings is the sole source for official THI ranks.
    </div>
    ${overviewTable}
  `;
}

function setRatingsMode(mode) {
  currentRatingsMode = ["overview", "advanced", "conferences", "strength", "market"].includes(mode)
    ? mode
    : "overview";

  renderRatings();
}

function setTeamConference(conference) {
  currentTeamConference = (conferenceNames().includes(conference) || conference in CONFERENCE_GROUPS)
    ? conference
    : "ALL";

  renderTeams();
  renderRatings();
}


// ============================================================================
// MATCHUP ANALYSIS
// ============================================================================

function modelClamp(value, cap) {
  return Math.max(-cap, Math.min(cap, value));
}

function modelRoundHalf(value) {
  const scaled = Number(value) * 2;
  const floor = Math.floor(scaled);
  const fraction = scaled - floor;

  if (Math.abs(fraction - 0.5) < 1e-10) {
    return (floor % 2 === 0 ? floor : floor + 1) / 2;
  }

  return Math.round(scaled) / 2;
}

function modelErf(value) {
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value);
  const t = 1 / (1 + 0.3275911 * x);

  const polynomial =
    (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;

  return sign * (1 - polynomial * Math.exp(-x * x));
}

function modelWinProbability(homeSpread) {
  const homeMargin = -Number(homeSpread);

  const probability = Math.max(
    0.01,
    Math.min(
      0.99,
      (1 + modelErf((homeMargin / 16) / Math.sqrt(2))) / 2
    )
  );

  return {
    home: probability * 100,
    away: (1 - probability) * 100
  };
}

function modelLiveNumber(team, side, field) {
  const value = team?.[side]?.live_2026?.[field];
  return hasValue(value) ? Number(value) : null;
}

function matchupGeneralSample(team) {
  return (
    modelLiveNumber(team, "offense", "n_plays") >= 35 &&
    modelLiveNumber(team, "defense", "n_plays") >= 35
  );
}

function matchupUnitSample(team, field, minimum) {
  return (
    modelLiveNumber(team, "offense", field) >= minimum &&
    modelLiveNumber(team, "defense", field) >= minimum
  );
}

function calculateInteractiveMatchupAdjustment(home, away) {
  const components = {
    passing: 0,
    rushing: 0,
    success_rate: 0,
    explosiveness: 0,
    havoc: 0,
  };

  const available = Object.fromEntries(
    Object.keys(components).map(key => [key, false])
  );

  if (
    matchupUnitSample(home, "pass_plays", 15) &&
    matchupUnitSample(away, "pass_plays", 15)
  ) {
    const values = [
      modelLiveNumber(home, "offense", "epa_pass"),
      modelLiveNumber(away, "defense", "epa_pass"),
      modelLiveNumber(away, "offense", "epa_pass"),
      modelLiveNumber(home, "defense", "epa_pass"),
    ];

    if (values.every(hasValue)) {
      const [
        homePass,
        awayPassDefense,
        awayPass,
        homePassDefense
      ] = values;

      components.passing = modelClamp(
        ((homePass - awayPassDefense) - (awayPass - homePassDefense)) * 1.25,
        1
      );

      available.passing = true;
    }
  }

  if (
    matchupUnitSample(home, "rush_plays", 15) &&
    matchupUnitSample(away, "rush_plays", 15)
  ) {
    const values = [
      modelLiveNumber(home, "offense", "epa_rush"),
      modelLiveNumber(away, "defense", "epa_rush"),
      modelLiveNumber(away, "offense", "epa_rush"),
      modelLiveNumber(home, "defense", "epa_rush"),
    ];

    if (values.every(hasValue)) {
      const [
        homeRush,
        awayRushDefense,
        awayRush,
        homeRushDefense
      ] = values;

      components.rushing = modelClamp(
        (homeRush - awayRushDefense) - (awayRush - homeRushDefense),
        0.75
      );

      available.rushing = true;
    }
  }

  if (matchupGeneralSample(home) && matchupGeneralSample(away)) {
    const successValues = [
      modelLiveNumber(home, "offense", "success_rate"),
      modelLiveNumber(away, "defense", "success_rate"),
      modelLiveNumber(away, "offense", "success_rate"),
      modelLiveNumber(home, "defense", "success_rate"),
    ];

    if (successValues.every(hasValue)) {
      const [
        homeSuccess,
        awaySuccessDefense,
        awaySuccess,
        homeSuccessDefense
      ] = successValues;

      components.success_rate = modelClamp(
        ((homeSuccess - awaySuccessDefense) - (awaySuccess - homeSuccessDefense)) * 0.035,
        0.75
      );

      available.success_rate = true;
    }

    const explosiveValues = [
      modelLiveNumber(home, "offense", "explosive_rate"),
      modelLiveNumber(away, "defense", "explosive_rate"),
      modelLiveNumber(away, "offense", "explosive_rate"),
      modelLiveNumber(home, "defense", "explosive_rate"),
    ];

    if (explosiveValues.every(hasValue)) {
      const [
        homeExplosive,
        awayExplosiveDefense,
        awayExplosive,
        homeExplosiveDefense
      ] = explosiveValues;

      components.explosiveness = modelClamp(
        ((homeExplosive - awayExplosiveDefense) - (awayExplosive - homeExplosiveDefense)) * 0.025,
        0.5
      );

      available.explosiveness = true;
    }

    const havocValues = [
      modelLiveNumber(home, "offense", "havoc_rate"),
      modelLiveNumber(home, "defense", "havoc_rate"),
      modelLiveNumber(away, "offense", "havoc_rate"),
      modelLiveNumber(away, "defense", "havoc_rate"),
    ];

    if (havocValues.every(hasValue)) {
      const [
        homeAllowed,
        homeCreated,
        awayAllowed,
        awayCreated
      ] = havocValues;

      components.havoc = modelClamp(
        ((homeCreated - awayAllowed) - (awayCreated - homeAllowed)) * 0.025,
        0.5
      );

      available.havoc = true;
    }
  }

  const total = modelClamp(
    Object.values(components).reduce((sum, value) => sum + value, 0),
    Number(projectionsData?.meta?.max_matchup_adjustment ?? 3)
  );

  return {
    components: Object.fromEntries(
      Object.entries(components).map(([key, value]) => [
        key,
        Number(value.toFixed(2))
      ])
    ),
    available,
    total: Number(total.toFixed(2)),
    comparable: Object.values(available).some(Boolean),
  };
}

function calculateInteractiveTotal(home, away) {
  const efficiency =
    Number(home?.offense?.epa_play ?? 0) +
    Number(away?.offense?.epa_play ?? 0) -
    Number(home?.defense?.epa_play ?? 0) -
    Number(away?.defense?.epa_play ?? 0);

  const success =
    Number(home?.offense?.success_rate ?? 0) +
    Number(away?.offense?.success_rate ?? 0) -
    85;

  return modelRoundHalf(
    Math.max(
      35,
      Math.min(
        80,
        52.5 + efficiency * 5 + success * 0.15
      )
    )
  );
}

function resolveMatchupTeam(value) {
  const target = String(value ?? "").trim().toLowerCase();

  return Object.keys(teams).find(
    name => name.toLowerCase() === target
  ) ?? null;
}

function matchupLocationText(teamA, teamB) {
  if (tapeVenue === "team_a_home") return `${teamB} at ${teamA}`;
  if (tapeVenue === "team_b_home") return `${teamA} at ${teamB}`;
  return `${teamA} vs. ${teamB} · Neutral site`;
}

function buildInteractiveProjection(teamAName, teamBName, venue) {
  const teamA = getTeam(teamAName);
  const teamB = getTeam(teamBName);

  const teamAHome = venue !== "team_b_home";
  const neutral = venue === "neutral";

  const home = teamAHome ? teamA : teamB;
  const away = teamAHome ? teamB : teamA;

  const homeName = home.team;
  const awayName = away.team;

  const slope = Number(
    projectionsData?.meta?.calibration?.slope ?? 10.4245
  );

  const ratingDifference =
    Number(home.power_rating) -
    Number(away.power_rating);

  const ratingPoints = ratingDifference * slope;
  const ratingOnlySpread = -ratingPoints;

  const hfa = neutral
    ? 0
    : Number(
        hfaData?.teams?.[homeName] ??
        hfaData?.meta?.default_hfa ??
        2
      );

  const afterHfa = ratingOnlySpread - hfa;

  const matchup = calculateInteractiveMatchupAdjustment(home, away);

  const homeSpread = modelRoundHalf(
    afterHfa - matchup.total
  );

  const total = calculateInteractiveTotal(home, away);
  const winProbability = modelWinProbability(homeSpread);

  const marginA = teamAHome
    ? -homeSpread
    : homeSpread;

  let scoreA = Math.round((total + marginA) / 2);
  let scoreB = Math.round((total - marginA) / 2);

  if (scoreA === scoreB && marginA !== 0) {
    if (marginA > 0) scoreA += 1;
    else scoreB += 1;
  }

  return {
    teamA,
    teamB,
    home,
    away,
    homeName,
    awayName,
    teamAHome,
    neutral,
    slope,
    ratingPoints,
    ratingOnlySpread: modelRoundHalf(ratingOnlySpread),
    hfa,
    afterHfa: modelRoundHalf(afterHfa),
    matchup,
    homeSpread,
    total,
    winProbability,
    scoreA,
    scoreB,
    teamAWin: teamAHome
      ? winProbability.home
      : winProbability.away,
    teamBWin: teamAHome
      ? winProbability.away
      : winProbability.home,
  };
}

function matchupProfileRows(offense, defense) {
  return `
    ${renderMetricRow(
      "Model EPA / Play",
      `${formatEPA(offense?.offense?.epa_play)} vs ${formatEPA(defense?.defense?.epa_play)} allowed`
    )}

    ${renderMetricRow(
      "Model Success Rate",
      `${formatRate(offense?.offense?.success_rate)} vs ${formatRate(defense?.defense?.success_rate)} allowed`
    )}

    ${renderMetricRow(
      "2026 EPA / Pass",
      `${formatEPA(modelLiveNumber(offense, "offense", "epa_pass"))} vs ${formatEPA(modelLiveNumber(defense, "defense", "epa_pass"))} allowed`
    )}

    ${renderMetricRow(
      "2026 EPA / Rush",
      `${formatEPA(modelLiveNumber(offense, "offense", "epa_rush"))} vs ${formatEPA(modelLiveNumber(defense, "defense", "epa_rush"))} allowed`
    )}

    ${renderMetricRow(
      "2026 Explosive Rate",
      `${formatRate(modelLiveNumber(offense, "offense", "explosive_rate"))} vs ${formatRate(modelLiveNumber(defense, "defense", "explosive_rate"))} allowed`
    )}

    ${renderMetricRow(
      "2026 Havoc",
      `${formatRate(modelLiveNumber(offense, "offense", "havoc_rate"))} allowed vs ${formatRate(modelLiveNumber(defense, "defense", "havoc_rate"))} created`
    )}
  `;
}

function matchupComponentRows(projection) {
  const labels = {
    passing: "Passing matchup",
    rushing: "Rushing matchup",
    success_rate: "Success-rate matchup",
    explosiveness: "Explosiveness matchup",
    havoc: "Havoc matchup",
  };

  return Object.entries(labels).map(([field, label]) =>
    renderMetricRow(
      label,
      projection.matchup.available[field]
        ? formatSigned(projection.matchup.components[field], 2)
        : "Withheld",
      projection.matchup.available[field]
        ? "active"
        : "sample not met"
    )
  ).join("");
}

function renderMatchupAnalysis(errorMessage = "") {
  const container = document.getElementById("tape-container");
  if (!container) return;

  const names = Object.keys(teams)
    .sort((a, b) => a.localeCompare(b));

  const options = names.map(
    name => `<option value="${escapeHtml(name)}"></option>`
  ).join("");

  const projection =
    tapeTeamA && tapeTeamB
      ? buildInteractiveProjection(
          tapeTeamA,
          tapeTeamB,
          tapeVenue
        )
      : null;

  const result = projection ? `
    <div class="tape-result">

      <div class="tape-scoreboard">
        <div class="tape-team">
          <div class="team-with-logo">
            ${teamLogoMarkup(projection.teamA.team, "matchup")}
            <div class="tape-team-name">
              ${escapeHtml(projection.teamA.team)}
            </div>
          </div>

          <div class="tape-team-meta">
            ${powerRank(projection.teamA)}
            · ${formatPercent(projection.teamAWin)} win probability
          </div>
        </div>

        <div>
          <div class="tape-score">
            ${projection.scoreA}–${projection.scoreB}
          </div>

          <div
            class="tape-team-meta"
            style="text-align:center;"
          >
            Projected final
          </div>
        </div>

        <div class="tape-team">
          <div class="team-with-logo">
            ${teamLogoMarkup(projection.teamB.team, "matchup")}
            <div class="tape-team-name">
              ${escapeHtml(projection.teamB.team)}
            </div>
          </div>

          <div class="tape-team-meta">
            ${powerRank(projection.teamB)}
            · ${formatPercent(projection.teamBWin)} win probability
          </div>
        </div>
      </div>

      <div class="tape-summary-grid">

        <div class="tape-summary-card">
          <div class="tape-summary-label">Fair Line</div>
          <div class="tape-summary-value">
            ${escapeHtml(
              favoredLine(
                projection.homeName,
                projection.awayName,
                projection.homeSpread
              )
            )}
          </div>
        </div>

        <div class="tape-summary-card">
          <div class="tape-summary-label">
            Projected Total
          </div>
          <div class="tape-summary-value">
            ${formatNumber(projection.total, 1)}
          </div>
        </div>

        <div class="tape-summary-card">
          <div class="tape-summary-label">Location</div>
          <div
            class="tape-summary-value"
            style="font-size:15px;"
          >
            ${escapeHtml(
              matchupLocationText(
                tapeTeamA,
                tapeTeamB
              )
            )}
          </div>
        </div>

        <div class="tape-summary-card">
          <div class="tape-summary-label">
            Model Version
          </div>
          <div
            class="tape-summary-value"
            style="font-size:15px;"
          >
            ${escapeHtml(
              projectionsData?.meta?.version ??
              "Model A"
            )}
          </div>
        </div>
      </div>

      <div class="tape-breakdown">

        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              Projection Build
            </div>
          </div>

          <div class="panel-body">
            ${renderMetricRow(
              "Rating-only line",
              favoredLine(
                projection.homeName,
                projection.awayName,
                projection.ratingOnlySpread
              )
            )}

            ${renderMetricRow(
              "Home-field advantage",
              projection.neutral
                ? "0.0"
                : `${formatNumber(projection.hfa, 1)} pts`,
              projection.neutral
                ? "neutral"
                : projection.homeName
            )}

            ${renderMetricRow(
              "Line after venue",
              favoredLine(
                projection.homeName,
                projection.awayName,
                projection.afterHfa
              )
            )}

            ${renderMetricRow(
              "Live matchup adjustment",
              formatSigned(
                projection.matchup.total,
                2
              ),
              projection.matchup.comparable
                ? "active"
                : "withheld"
            )}

            ${renderMetricRow(
              "Final fair line",
              favoredLine(
                projection.homeName,
                projection.awayName,
                projection.homeSpread
              )
            )}
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              Live Matchup Components
            </div>
          </div>

          <div class="panel-body">
            ${matchupComponentRows(projection)}
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              ${escapeHtml(projection.teamA.team)}
              Offense vs
              ${escapeHtml(projection.teamB.team)}
              Defense
            </div>
          </div>

          <div class="panel-body">
            ${matchupProfileRows(
              projection.teamA,
              projection.teamB
            )}
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              ${escapeHtml(projection.teamB.team)}
              Offense vs
              ${escapeHtml(projection.teamA.team)}
              Defense
            </div>
          </div>

          <div class="panel-body">
            ${matchupProfileRows(
              projection.teamB,
              projection.teamA
            )}
          </div>
        </div>
      </div>

      <div
        class="ratings-note"
        style="margin-top:12px;"
      >
        Hypothetical matchup only. It uses the current
        Model A rating scale, total formula, team-specific
        home-field table and sample-gated live matchup
        adjustments. It does not create a tracked projection,
        betting signal or official model result.
      </div>
    </div>
  ` : `
    <div
      class="empty-state"
      style="margin-top:16px;"
    >
      Search for two teams and run the matchup analysis.
    </div>
  `;

  container.innerHTML = `
    <div class="tape-controls">

      <div class="tape-field">
        <label for="matchup-team-a">
          Team A
        </label>

        <input
          id="matchup-team-a"
          list="matchup-team-options"
          type="search"
          placeholder="Search teams..."
          value="${escapeHtml(tapeTeamA ?? "")}"
        >
      </div>

      <div class="tape-field">
        <label for="matchup-team-b">
          Team B
        </label>

        <input
          id="matchup-team-b"
          list="matchup-team-options"
          type="search"
          placeholder="Search teams..."
          value="${escapeHtml(tapeTeamB ?? "")}"
        >
      </div>

      <datalist id="matchup-team-options">
        ${options}
      </datalist>

      <div class="tape-field">
        <label for="matchup-venue">
          Location
        </label>

        <select id="matchup-venue">
          <option
            value="neutral"
            ${tapeVenue === "neutral" ? "selected" : ""}
          >
            Neutral site
          </option>

          <option
            value="team_a_home"
            ${tapeVenue === "team_a_home" ? "selected" : ""}
          >
            Team A home
          </option>

          <option
            value="team_b_home"
            ${tapeVenue === "team_b_home" ? "selected" : ""}
          >
            Team B home
          </option>
        </select>
      </div>

      <button
        class="tape-button"
        type="button"
        onclick="runMatchupAnalysis()"
      >
        Run Analysis
      </button>

      <button
        class="tape-button tape-button-secondary"
        type="button"
        onclick="clearMatchupAnalysis()"
      >
        Clear
      </button>
    </div>

    ${
      errorMessage
        ? `
          <div
            class="ratings-note"
            style="margin-top:10px;color:#9a4d00;"
          >
            ${escapeHtml(errorMessage)}
          </div>
        `
        : ""
    }

    ${result}
  `;
}

function initializeMatchupAnalysis() {
  renderMatchupAnalysis();
}

function runMatchupAnalysis() {
  const teamA = resolveMatchupTeam(
    document.getElementById("matchup-team-a")?.value
  );

  const teamB = resolveMatchupTeam(
    document.getElementById("matchup-team-b")?.value
  );

  const venue =
    document.getElementById("matchup-venue")?.value ??
    "neutral";

  if (!teamA || !teamB) {
    renderMatchupAnalysis(
      "Select two valid FBS teams from the search suggestions."
    );
    return;
  }

  if (teamA === teamB) {
    renderMatchupAnalysis(
      "Choose two different teams."
    );
    return;
  }

  tapeTeamA = teamA;
  tapeTeamB = teamB;

  tapeVenue = [
    "neutral",
    "team_a_home",
    "team_b_home"
  ].includes(venue)
    ? venue
    : "neutral";

  renderMatchupAnalysis();
}

function clearMatchupAnalysis() {
  tapeTeamA = null;
  tapeTeamB = null;
  tapeVenue = "neutral";
  renderMatchupAnalysis();
  window.requestAnimationFrame(() => {
    document.getElementById("matchup-team-a")?.focus();
  });
}


// ============================================================================
// TEAM DOSSIER
// ============================================================================

function openDossier(teamName) {
  const team = getTeam(teamName);
  if (!team) return;

  window.THIAnalytics?.viewTeam({
    sport: "CFB",
    team_name: teamName,
    team_id: team?.team_id
  });

  currentDossierTeamName = teamName;

  renderDossier(team);
  enterDetailView("dossier", { teamName });
  ensureRosterAssetsLoaded().then(() => {
    if (currentDossierTeamName === teamName) renderDossier(team);
  });
}

function advancedSide(teamName, side) {
  return (
    advancedMetricsData
      ?.teams
      ?.[teamName]
      ?.[currentAdvancedSample]
      ?.[side] ??
    null
  );
}

function externalRating(teamName) {
  return (
    externalRatingsData
      ?.teams
      ?.[teamName] ??
    null
  );
}

function rosterFoundation(teamName) {
  return (
    rosterFoundationData
      ?.teams
      ?.[teamName] ??
    null
  );
}

function externalRank(value) {
  return hasValue(value) && Number(value) > 0
    ? `#${Number(value)}`
    : "—";
}

function externalMetricRank(field, value) {
  if (!hasValue(value)) return "—";

  const target = Number(value);

  const values = Object.values(
    externalRatingsData?.teams ?? {}
  )
    .map(team => team?.[field])
    .filter(hasValue)
    .map(Number);

  const better = values.filter(
    item => item > target
  ).length;

  return `#${better + 1} Overall`;
}

function advancedMetricBand(percentile) {
  if (!hasValue(percentile)) return "missing";
  const value = Number(percentile);
  if (value >= 85) return "elite";
  if (value >= 70) return "strong";
  if (value >= 55) return "above";
  if (value >= 45) return "average";
  if (value >= 30) return "below";
  if (value >= 15) return "poor";
  return "critical";
}

function advancedStanding(
  teamName,
  side,
  field,
  lowerIsBetter = false
) {
  const target =
    advancedSide(teamName, side)?.[field];

  if (!hasValue(target)) return null;

  const targetNumber = Number(target);

  const values = Object.keys(teams)
    .map(
      name =>
        advancedSide(name, side)?.[field]
    )
    .filter(hasValue)
    .map(Number);

  if (!values.length) return null;

  const better = values.filter(value =>
    lowerIsBetter
      ? value < targetNumber
      : value > targetNumber
  ).length;

  const equal = values.filter(value => value === targetNumber).length;
  const percentile = Math.max(
    0,
    Math.min(100, 100 * (values.length - better - (equal / 2)) / values.length)
  );

  return {
    rank: better + 1,
    total: values.length,
    percentile,
    band: advancedMetricBand(percentile),
  };
}

function advancedRank(
  teamName,
  side,
  field,
  lowerIsBetter = false
) {
  const standing = advancedStanding(teamName, side, field, lowerIsBetter);
  return standing ? `#${standing.rank}` : "";
}

function advancedContext(
  teamName,
  side,
  field,
  sampleText = "",
  lowerIsBetter = false
) {
  const standing = advancedStanding(
    teamName,
    side,
    field,
    lowerIsBetter
  );

  return {
    text: [standing ? `#${standing.rank}` : "", sampleText]
      .filter(Boolean)
      .join(" · "),
    band: standing?.band || "missing",
    title: standing
      ? `${formatNumber(standing.percentile, 0)}th percentile · ${standing.total} qualifying teams`
      : "Qualifying sample unavailable",
  };
}

function regressionContext(text, title) {
  return {
    text,
    band: "regression",
    title,
  };
}

function advancedMetricRows(teamName, side) {
  const data = advancedSide(teamName, side);

  if (!data || !data.n_plays) {
    return `
      <div
        class="empty-state"
        style="padding:24px 0;"
      >
        No current-season sample yet.
      </div>
    `;
  }

  const offense = side === "offense";

  return `
    ${renderMetricRow(
      "IsoPPP" + (offense ? "" : " Allowed"),
      formatEPA(data.iso_ppp),
      advancedContext(teamName, side, "iso_ppp", "Successful plays only", !offense)
    )}

    ${renderMetricRow(
      "Early-Down EPA" + (offense ? "" : " Allowed"),
      formatEPA(data.early_down_epa),
      advancedContext(
        teamName,
        side,
        "early_down_epa",
        `${data.early_down_plays ?? 0} plays`,
        !offense
      )
    )}

    ${renderMetricRow(
      "Late-Down EPA" + (offense ? "" : " Allowed"),
      formatEPA(data.late_down_epa),
      advancedContext(
        teamName,
        side,
        "late_down_epa",
        `${data.late_down_plays ?? 0} plays`,
        !offense
      )
    )}

    ${renderMetricRow(
      "Standard-Down EPA" + (offense ? "" : " Allowed"),
      formatEPA(data.standard_down_epa),
      advancedContext(
        teamName,
        side,
        "standard_down_epa",
        `${data.standard_down_plays ?? 0} plays`,
        !offense
      )
    )}

    ${renderMetricRow(
      "Standard-Down Success" + (offense ? "" : " Allowed"),
      formatRate(data.standard_down_success_rate),
      advancedContext(
        teamName,
        side,
        "standard_down_success_rate",
        `${data.standard_down_plays ?? 0} plays`,
        !offense
      )
    )}

    ${renderMetricRow(
      "Passing-Down EPA" + (offense ? "" : " Allowed"),
      formatEPA(data.passing_down_epa),
      advancedContext(
        teamName,
        side,
        "passing_down_epa",
        `${data.passing_down_plays ?? 0} plays`,
        !offense
      )
    )}

    ${renderMetricRow(
      "Passing-Down Success" + (offense ? "" : " Allowed"),
      formatRate(data.passing_down_success_rate),
      advancedContext(
        teamName,
        side,
        "passing_down_success_rate",
        `${data.passing_down_plays ?? 0} plays`,
        !offense
      )
    )}

    ${renderMetricRow(
      "Third-Down Conversion" + (offense ? "" : " Allowed"),
      formatRate(data.third_down_conversion_rate),
      regressionContext(
        [
          `${data.third_down_attempts ?? 0} attempts`,
          hasValue(data.expected_third_down_conversion_rate)
            ? `${formatRate(data.expected_third_down_conversion_rate)} expected`
            : "",
          hasValue(data.third_down_conversion_delta)
            ? `${formatSigned(data.third_down_conversion_delta, 1)} pts delta`
            : "",
        ].filter(Boolean).join(" · "),
        "Regression Watch: actual third-down results compared with expectation from early-down performance"
      )
    )}

    ${renderMetricRow(
      offense
        ? "Stuff Rate Allowed"
        : "Stuff Rate Created",
      formatRate(data.stuff_rate),
      advancedContext(
        teamName,
        side,
        "stuff_rate",
        `${data.rush_attempts ?? 0} rushes`,
        offense
      )
    )}

    ${renderMetricRow(
      "Opportunity Rate" + (offense ? "" : " Allowed"),
      formatRate(data.opportunity_rate),
      advancedContext(
        teamName,
        side,
        "opportunity_rate",
        `${data.rush_attempts ?? 0} rushes`,
        !offense
      )
    )}

    ${renderMetricRow(
      offense
        ? "Sack Rate Allowed"
        : "Sack Rate Created",
      formatRate(data.sack_rate),
      advancedContext(
        teamName,
        side,
        "sack_rate",
        `${data.pass_plays ?? 0} pass plays`,
        offense
      )
    )}

    ${renderMetricRow(
      offense
        ? "Adjusted Sack Rate Allowed"
        : "Adjusted Sack Rate Created",
      formatRate(data.adjusted_sack_rate),
      advancedContext(
        teamName,
        side,
        "adjusted_sack_rate",
        "Spikes/throwaways removed",
        offense
      )
    )}

    ${renderMetricRow(
      offense
        ? "TFL Rate Allowed"
        : "TFL Rate Created",
      formatRate(data.tfl_rate),
      advancedContext(
        teamName,
        side,
        "tfl_rate",
        "",
        offense
      )
    )}

    ${renderMetricRow(
      offense ? "Havoc Rate Allowed" : "Havoc Rate Created",
      formatRate(data.havoc_rate),
      advancedContext(teamName, side, "havoc_rate", "", offense)
    )}

    ${renderMetricRow(
      offense ? "Front-Seven Havoc Allowed" : "Front-Seven Havoc Created",
      formatRate(data.front_seven_havoc_rate),
      advancedContext(teamName, side, "front_seven_havoc_rate", "", offense)
    )}

    ${renderMetricRow(
      offense ? "Secondary Havoc Allowed" : "Secondary Havoc Created",
      formatRate(data.secondary_havoc_rate),
      advancedContext(teamName, side, "secondary_havoc_rate", "", offense)
    )}

    ${renderMetricRow(
      "Power Success Rate" +
        (offense ? "" : " Allowed"),
      formatRate(data.power_success_rate),
      advancedContext(
        teamName,
        side,
        "power_success_rate",
        `${data.power_attempts ?? 0} attempts`,
        !offense
      )
    )}

    ${renderMetricRow(
      offense
        ? "Turnovers Lost"
        : "Turnovers Forced",
      formatNumber(data.turnovers, 0),
      advancedContext(
        teamName,
        side,
        "turnover_rate",
        "",
        offense
      )
    )}

    ${renderMetricRow(
      "Fumble Recovery Delta",
      formatSigned(data.fumble_recovery_delta, 1),
      regressionContext(
        `${data.fumbles ?? 0} fumbles · versus 50/50 expectation`,
        "Regression Watch: actual recoveries compared with a 50/50 recovery expectation"
      )
    )}
  `;
}

function advancedSplitRows(teamName, side) {
  const data = advancedSide(teamName, side);

  if (!data || !data.n_plays) {
    return `
      <div
        class="empty-state"
        style="padding:24px 0;"
      >
        No current-season sample yet.
      </div>
    `;
  }

  const allowed =
    side === "defense"
      ? " Allowed"
      : "";

  const lowerIsBetter =
    side === "defense";

  return `
    ${renderMetricRow(
      "First-Half EPA" + allowed,
      formatEPA(data.first_half_epa),
      advancedContext(
        teamName,
        side,
        "first_half_epa",
        `${data.first_half_plays ?? 0} plays`,
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      "Second-Half EPA" + allowed,
      formatEPA(data.second_half_epa),
      advancedContext(
        teamName,
        side,
        "second_half_epa",
        `${data.second_half_plays ?? 0} plays`,
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      "Home EPA" + allowed,
      formatEPA(data.home_epa),
      advancedContext(
        teamName,
        side,
        "home_epa",
        `${data.home_plays ?? 0} plays`,
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      "Away EPA" + allowed,
      formatEPA(data.away_epa),
      advancedContext(
        teamName,
        side,
        "away_epa",
        `${data.away_plays ?? 0} plays`,
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      "Red-Zone EPA" + allowed,
      formatEPA(data.red_zone_epa),
      advancedContext(
        teamName,
        side,
        "red_zone_epa",
        `${data.red_zone_plays ?? 0} plays`,
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      "Red-Zone Success" + allowed,
      formatRate(data.red_zone_success_rate),
      advancedContext(
        teamName,
        side,
        "red_zone_success_rate",
        "",
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      "Red-Zone TD Rate" + allowed,
      formatRate(data.red_zone_td_rate),
      advancedContext(
        teamName,
        side,
        "red_zone_td_rate",
        `${data.red_zone_trips ?? 0} trips`,
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      "Available Yards" + allowed,
      formatRate(data.available_yards_pct),
      advancedContext(
        teamName,
        side,
        "available_yards_pct",
        `${data.drives ?? 0} drives`,
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      "Drive Scoring Rate" + allowed,
      formatRate(data.drive_scoring_rate),
      advancedContext(
        teamName,
        side,
        "drive_scoring_rate",
        `${data.drives ?? 0} drives`,
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      "Points / Opportunity" + allowed,
      formatNumber(data.points_per_opportunity, 2),
      advancedContext(
        teamName,
        side,
        "points_per_opportunity",
        `${data.scoring_opportunities ?? 0} opportunities`,
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      side === "offense"
        ? "Line Yards / Rush"
        : "Line Yards / Rush Allowed",
      formatNumber(
        data.line_yards_per_rush,
        2
      ),
      advancedContext(
        teamName,
        side,
        "line_yards_per_rush",
        "",
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      side === "offense"
        ? "Second-Level Yards / Rush"
        : "Second-Level Yards / Rush Allowed",
      formatNumber(
        data.second_level_yards_per_rush,
        2
      ),
      advancedContext(
        teamName,
        side,
        "second_level_yards_per_rush",
        "",
        lowerIsBetter
      )
    )}

    ${renderMetricRow(
      side === "offense"
        ? "Open-Field Yards / Rush"
        : "Open-Field Yards / Rush Allowed",
      formatNumber(
        data.open_field_yards_per_rush,
        2
      ),
      advancedContext(
        teamName,
        side,
        "open_field_yards_per_rush",
        "",
        lowerIsBetter
      )
    )}
  `;
}

function setAdvancedSample(sample) {
  currentAdvancedSample =
    sample === "all_plays"
      ? "all_plays"
      : "non_garbage";

  const team =
    getTeam(currentDossierTeamName);

  if (team) {
    renderDossier(team);
  }
}

function renderMetricRow(
  name,
  value,
  rank = ""
) {
  const context = rank && typeof rank === "object"
    ? rank
    : null;
  const contextText = context?.text ?? rank ?? "";
  const band = context?.band ?? "";
  const rowClass = band
    ? `metric-row thi-graded-metric thi-band-${escapeHtml(band)}`
    : "metric-row";
  const title = context?.title
    ? ` title="${escapeHtml(context.title)}"`
    : "";

  return `
    <div class="${rowClass}"${title}>
      <div class="metric-name">
        ${escapeHtml(name)}
      </div>

      <div class="metric-value">
        ${value}
      </div>

      <div class="metric-rank">
        ${escapeHtml(contextText)}
      </div>
    </div>
  `;
}

function scheduleGameRecord(gameId) {
  return (scheduleData?.games ?? []).find(
    game => String(game?.id) === String(gameId)
  ) ?? null;
}

function scheduleTeamContext(teamName, gameId) {
  const context = scheduleContextData?.games?.[String(gameId)] ?? null;
  if (!context) return null;
  if (context?.away?.team === teamName) return context.away;
  if (context?.home?.team === teamName) return context.home;
  return null;
}

function scheduleResult(teamName, official) {
  const completed = String(official?.status ?? "").toLowerCase() === "completed";
  const homePoints = Number(official?.home_points);
  const awayPoints = Number(official?.away_points);

  if (!completed || !Number.isFinite(homePoints) || !Number.isFinite(awayPoints)) {
    return { text: "Upcoming", css: "" };
  }

  const isHome = official?.home_team === teamName;
  const teamPoints = isHome ? homePoints : awayPoints;
  const opponentPoints = isHome ? awayPoints : homePoints;
  const result = teamPoints > opponentPoints ? "W" : teamPoints < opponentPoints ? "L" : "T";

  return {
    text: `${result} ${teamPoints}-${opponentPoints}`,
    css: result === "W" ? "win" : result === "L" ? "loss" : "",
  };
}

function scheduleContextChips(item) {
  const flags = Array.isArray(item?.flags) ? item.flags : [];
  if (!flags.length) {
    return `<span class="schedule-context-clear">No elevated flag</span>`;
  }

  return flags.map(flag => `
    <span class="schedule-context-chip">
      ${escapeHtml(flag?.label ?? "Context")}
    </span>
  `).join("");
}

function renderSeasonOutlook(team) {
  const season =
    getSeasonProjection(team.team);

  if (!season) return "";

  const distribution =
    usefulWinDistribution(
      season.exact_win_distribution
    );

  const maxProbability = Math.max(
    1,
    ...distribution.map(
      item => item.probability
    )
  );

  const distributionHtml =
    distribution.map(item => `
      <div class="distribution-row">
        <div class="distribution-wins">
          ${item.wins}
        </div>

        <div class="distribution-track">
          <div
            class="distribution-fill"
            style="width:${Math.max(
              2,
              (
                item.probability /
                maxProbability
              ) * 100
            )}%;"
          ></div>
        </div>

        <div class="distribution-prob">
          ${formatPercent(
            item.probability
          )}
        </div>
      </div>
    `).join("");

  const altTotals =
    Object.entries(
      season.alt_win_totals ?? {}
    )
      .filter(([line]) => {
        const value = Number(line);

        return (
          value >= 5.5 &&
          value <= 11.5
        );
      })
      .sort(
        (a, b) =>
          Number(a[0]) -
          Number(b[0])
      );

  const altRows =
    altTotals.map(
      ([line, probabilities]) => {
        const over =
          Number(
            probabilities?.over ??
            0
          );

        const under =
          Number(
            probabilities?.under ??
            0
          );

        return `
          <tr>
            <td>
              ${escapeHtml(line)}
            </td>

            <td
              class="${
                over >= under
                  ? "alt-strong"
                  : ""
              }"
            >
              ${formatPercent(over)}
            </td>

            <td
              class="${
                under > over
                  ? "alt-strong"
                  : ""
              }"
            >
              ${formatPercent(under)}
            </td>
          </tr>
        `;
      }
    ).join("");

  const scheduleRows = (season.schedule ?? []).map(game => {
    const gameId = String(game?.game_id ?? "");
    const official = scheduleGameRecord(gameId);
    const broadcast = String(official?.network ?? "").trim() || "TV TBD";
    const context = scheduleTeamContext(team.team, gameId);
    const result = scheduleResult(team.team, official);
    const completed = String(official?.status ?? game?.status ?? "").toLowerCase() === "completed";
    const fcs = game.opponent_type === "FCS";
    const opponent = getTeam(game.opponent);
    const opponentRank = opponent ? powerRank(opponent) : "—";
    const rest = hasValue(context?.rest_days)
      ? Number(context.rest_days)
      : null;
    const hasGamePage = Boolean(findGame(gameId));

    return `
      <tr>
        <td data-label="Week / Date">
          <strong>${escapeHtml(gameStageLabel({ ...official, ...game }))}</strong>
          <div class="schedule-date">${escapeHtml(gameDateText(game.start_date))}</div>
          <div class="schedule-secondary">${escapeHtml(broadcast)}</div>
        </td>

        <td data-label="Opponent">
          <div class="schedule-opponent">
            <span>${seasonLocationLabel(game.location)}</span>
            <span>${escapeHtml(game.opponent)}</span>
            ${opponentRank !== "—" ? `<span class="team-meta">${escapeHtml(opponentRank)}</span>` : ""}
            ${fcs ? `<span class="fcs-tag">FCS</span>` : ""}
          </div>
          <div class="schedule-secondary">${escapeHtml(official?.venue ?? "Venue TBD")}</div>
        </td>

        <td data-label="Result / Status">
          <span class="schedule-result ${result.css}">${escapeHtml(result.text)}</span>
        </td>

        <td data-label="THI Line">
          ${!completed && hasValue(game.team_line) ? shortSpread(game.team_line) : "—"}
        </td>

        <td data-label="Win Probability">
          <strong>${!completed ? formatPercent(game.win_probability) : "—"}</strong>
        </td>

        <td data-label="Rest">
          ${Number.isFinite(rest) ? `${rest} days` : "—"}
        </td>

        <td data-label="Travel">
          ${escapeHtml(scheduleTravelText(context))}
        </td>

        <td data-label="Schedule Context">
          <div class="schedule-context-chips">
            ${scheduleContextChips(context)}
          </div>
        </td>

        <td data-label="Game Page">
          ${hasGamePage ? `
            <button
              type="button"
              class="schedule-view-button"
              onclick="openMatchup('${escapeJsString(gameId)}')"
            >${completed ? "Review" : "Preview"}</button>
          ` : "—"}
        </td>
      </tr>
    `;
  }).join("");

  return `
    <div class="season-outlook">
      <div class="eyebrow">
        Preseason season outlook
      </div>

      <div class="season-summary-grid">
        <div class="season-summary-card">
          <div class="season-summary-label">
            Projected Wins
          </div>

          <div class="season-summary-value">
            ${formatNumber(
              season.expected_wins,
              2
            )}
          </div>

          <div class="season-summary-note">
            ${formatNumber(
              season.expected_losses,
              2
            )}
            projected losses
          </div>
        </div>

        <div class="season-summary-card">
          <div class="season-summary-label">
            Most Likely Record
          </div>

          <div class="season-summary-value">
            ${escapeHtml(
              season.most_likely_record ??
              "—"
            )}
          </div>

          <div class="season-summary-note">
            ${formatPercent(
              season.most_likely_probability
            )}
            exact outcome
          </div>
        </div>

        <div class="season-summary-card">
          <div class="season-summary-label">
            Bowl Eligible
          </div>

          <div class="season-summary-value">
            ${formatPercent(
              season.bowl_eligible_probability
            )}
          </div>

          <div class="season-summary-note">
            Probability of 6+ wins
          </div>
        </div>

        <div class="season-summary-card">
          <div class="season-summary-label">
            10+ Wins
          </div>

          <div class="season-summary-value">
            ${formatPercent(
              season?.at_least?.["10_wins"]
            )}
          </div>

          <div class="season-summary-note">
            ${formatPercent(
              season?.at_least?.["11_wins"]
            )}
            for 11+
          </div>
        </div>
      </div>

      <div class="season-two-column">

        <div class="analysis-panel">
          <div class="analysis-panel-header">
            <div class="analysis-panel-title">
              Win Distribution
            </div>
          </div>

          <div class="distribution-wrap">
            ${distributionHtml}
          </div>
        </div>

        <div class="analysis-panel">
          <div class="analysis-panel-header">
            <div class="analysis-panel-title">
              Alt Win Totals
            </div>
          </div>

          <div style="padding:4px 10px 10px;">
            <table class="alt-table">
              <thead>
                <tr>
                  <th>Total</th>
                  <th>Over</th>
                  <th>Under</th>
                </tr>
              </thead>

              <tbody>
                ${altRows}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="analysis-panel">
        <div class="analysis-panel-header">
          <div class="analysis-panel-title">
            Full Season Schedule
          </div>

          <div class="team-meta">
            ${season.games ?? "—"}
            games
          </div>
        </div>

        <div style="overflow-x:auto;">
          <table class="season-schedule-table">
            <thead>
              <tr>
                <th>Week / Date</th>
                <th>Opponent</th>
                <th>Result / Status</th>
                <th>THI Line</th>
                <th>Win Probability</th>
                <th>Rest</th>
                <th>Travel</th>
                <th>Schedule Context</th>
                <th>Game</th>
              </tr>
            </thead>

            <tbody>
              ${scheduleRows}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

function thiObservedTeam(teamName) {
  return thiObservedRatingsData?.teams?.[teamName] ?? null;
}

function thiObservedValue(value, format = "decimal") {
  if (!hasValue(value)) return "—";
  if (format === "percent") return formatPercent(value, 1);
  if (format === "epa") return formatEPA(value);
  return formatNumber(value, 2);
}

function thiObservedCard(label, rating, note = "") {
  if (!rating) {
    return `
      <div class="thi-rating-card thi-band-missing">
        <div class="thi-rating-card-label">${escapeHtml(label)}</div>
        <div class="thi-rating-card-value">—</div>
        <div class="thi-rating-card-rank">Sample unavailable</div>
      </div>
    `;
  }

  return `
    <div class="thi-rating-card thi-band-${escapeHtml(rating.band ?? "missing")}">
      <div class="thi-rating-card-label">${escapeHtml(label)}</div>
      <div class="thi-rating-card-value">${formatNumber(rating.value, 2)}</div>
      <div class="thi-rating-card-rank">
        #${formatNumber(rating.rank, 0)} FBS${note ? ` · ${escapeHtml(note)}` : ""}
      </div>
    </div>
  `;
}

function thiObservedMetricRows(profile, side) {
  const order = [
    "epa_play",
    "yards_per_play",
    "success_rate",
    "yards_per_rush",
    "yards_per_pass_play",
    "red_zone_scoring_rate"
  ];

  return order.map(field => {
    const metric = profile?.metrics?.[field];
    const standing = metric?.[side];
    const label = metric?.label ??
      thiObservedRatingsData?.meta?.metrics?.[field]?.label ??
      field;
    const format = metric?.format ??
      thiObservedRatingsData?.meta?.metrics?.[field]?.format ??
      "decimal";

    return `
      <tr>
        <td>${escapeHtml(label)}</td>
        <td>
          <span class="thi-rating-table-value thi-band-${escapeHtml(standing?.band ?? "missing")}">
            ${thiObservedValue(standing?.value, format)}
          </span>
        </td>
        <td>${standing?.rank ? `#${formatNumber(standing.rank, 0)}` : "—"}</td>
      </tr>
    `;
  }).join("");
}

function renderThiObservedRatings(teamName) {
  const profile = thiObservedTeam(teamName);
  if (!profile) return "";

  const meta = thiObservedRatingsData?.meta ?? {};
  const reliability = profile?.reliability ?? {};
  const ratings = profile?.ratings ?? {};

  return `
    <section class="thi-observed-ratings">
      <div class="thi-observed-header">
        <div>
          <div class="eyebrow">THI calculated performance layer</div>
          <div class="thi-observed-title">THI Observed Ratings</div>
          <div class="thi-observed-description">
            THI-adjusted ${escapeHtml(meta.season ?? "2026")} on-field performance
            through Week ${escapeHtml(meta.through_week ?? "—")}.
            FBS-vs-FBS scrimmage plays only, garbage time excluded and early samples
            regressed toward the national average. Scoring-scale ratings summarize
            EPA; they are not projected final scores or inputs to Model A.
          </div>
        </div>

        <div class="thi-observed-beta">
          Beta · v${escapeHtml(meta.version ?? "0.1.0")}
        </div>
      </div>

      <div class="thi-rating-card-grid">
        ${thiObservedCard("Offensive Rating", ratings.offense)}
        ${thiObservedCard("Defensive Rating", ratings.defense)}
        ${thiObservedCard("Net Rating", ratings.net)}
        ${thiObservedCard("Pace Index", ratings.pace)}
      </div>

      <div class="thi-rating-profile-grid">
        <div class="thi-rating-table-wrap">
          <div class="thi-rating-table-title">Opponent-Adjusted Offense</div>
          <table class="thi-rating-table">
            <thead>
              <tr><th>Metric</th><th>Value</th><th>FBS Rank</th></tr>
            </thead>
            <tbody>${thiObservedMetricRows(profile, "offense")}</tbody>
          </table>
        </div>

        <div class="thi-rating-table-wrap">
          <div class="thi-rating-table-title">Opponent-Adjusted Defense</div>
          <table class="thi-rating-table">
            <thead>
              <tr><th>Metric Allowed</th><th>Value</th><th>FBS Rank</th></tr>
            </thead>
            <tbody>${thiObservedMetricRows(profile, "defense")}</tbody>
          </table>
        </div>
      </div>

      <div class="thi-rating-reliability">
        <span>
          Reliability:
          <strong>${escapeHtml(reliability.label ?? "LIMITED")}</strong>
          · ${formatNumber(reliability.games, 0)} qualifying games
          · ${formatNumber(reliability.qualifying_plays, 0)} two-way sample plays
        </span>
        <span>
          Lower defensive rating is better · Pace reflects plays per game
        </span>
      </div>
    </section>
  `;
}

function rosterUsageText(player) {
  const usage = player?.usage ?? {};
  const position = String(player?.position ?? "").toUpperCase();
  if (usage.pass_attempt_share_pct != null) {
    return `${formatNumber(usage.pass_attempt_share_pct, 1)}% pass att · ${formatNumber(usage.pass_yards, 0)} yds`;
  }
  if (usage.rush_attempt_share_pct != null) {
    return `${formatNumber(usage.rush_attempt_share_pct, 1)}% carries · ${formatNumber(usage.rush_yards, 0)} yds`;
  }
  if (usage.reception_share_pct != null) {
    return `${formatNumber(usage.reception_share_pct, 1)}% catches · ${formatNumber(usage.receiving_yards, 0)} yds`;
  }
  if (["QB", "RB", "WR", "TE"].includes(position)) return "No recorded workload";
  return "No tracked usage stat";
}

function rosterGroupMarkup(label, players, open = false) {
  const positionOrder = [
    "QB", "RB", "FB", "WR", "TE", "OL", "OT", "OG", "C",
    "DL", "DE", "DT", "NT", "LB", "ILB", "OLB", "CB", "S", "DB",
    "PK", "K", "P", "LS"
  ];
  const order = new Map(positionOrder.map((position, index) => [position, index]));
  const rows = [...players].sort((a, b) => {
    const positionA = String(a?.position ?? "").toUpperCase();
    const positionB = String(b?.position ?? "").toUpperCase();
    return (order.get(positionA) ?? 999) - (order.get(positionB) ?? 999)
      || positionA.localeCompare(positionB)
      || String(a?.name ?? "").localeCompare(String(b?.name ?? ""));
  });
  return `
    <details class="thi-roster-group" ${open ? "open" : ""}>
      <summary>
        <span>${escapeHtml(label)}</span>
        <span class="thi-roster-count">${rows.length} players</span>
      </summary>
      <div class="thi-roster-table-wrap">
        <table class="thi-roster-table">
          <thead>
            <tr><th>No.</th><th>Pos</th><th>Player</th><th>Class</th><th>Size</th><th>Observed role</th><th>THI</th></tr>
          </thead>
          <tbody>
            ${rows.map(player => {
              const name = escapeHtml(player?.name ?? "Unknown");
              const athleteId = escapeHtml(player?.athlete_id ?? "");
              const profile = athleteId
                ? `<button type="button" class="thi-roster-player-link thi-player-trigger" data-thi-player-id="${athleteId}" data-player-profile-url="${escapeHtml(player?.profile_url ?? "")}">${name}</button>`
                : (/^https:\/\//i.test(String(player?.profile_url ?? ""))
                  ? `<a class="thi-roster-player-link" href="${escapeHtml(player.profile_url)}" target="_blank" rel="noopener noreferrer">${name} ↗</a>`
                  : name);
              const size = [player?.height, player?.weight].filter(Boolean).join(" · ") || "—";
              return `
                <tr ${athleteId ? `data-thi-player-row="${athleteId}"` : ""}>
                  <td>${escapeHtml(player?.jersey ?? "—")}</td>
                  <td>${escapeHtml(player?.position ?? "—")}</td>
                  <td>${profile}</td>
                  <td>${escapeHtml(player?.class ?? "—")}</td>
                  <td>${escapeHtml(size)}</td>
                  <td class="thi-roster-usage" data-thi-role>${escapeHtml(rosterUsageText(player))}</td>
                  <td class="thi-roster-usage" data-thi-rating>—</td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    </details>
  `;
}

function rosterAssetsMarkup(teamName) {
  if (!rosterAssetsData) {
    return `
      <section class="panel thi-roster-assets">
        <div class="panel-header">
          <div>
            <div class="panel-title">Personnel & Impact List</div>
            <div class="team-meta" style="margin-top:5px;">Loading roster and observed player usage…</div>
          </div>
        </div>
      </section>
    `;
  }
  const roster = rosterAssetsData?.teams?.[teamName];
  const players = Array.isArray(roster?.players) ? roster.players : [];
  if (!players.length) return "";
  const groups = ["Offense", "Defense", "Special Teams"];
  const throughWeek = Number(rosterAssetsData?.meta?.through_week);
  const sourceLine = Number.isFinite(throughWeek) && throughWeek > 0
    ? `ESPN roster identity · CFBD recorded workload through Week ${throughWeek}`
    : "ESPN current roster · CFBD recorded workload pending weekly refresh";
  return `
    <section class="panel thi-roster-assets">
      <div class="panel-header">
        <div>
          <div class="panel-title">Personnel & Impact List</div>
          <div class="team-meta" style="margin-top:5px;">
            ${escapeHtml(sourceLine)}
          </div>
        </div>
      </div>
      <div class="thi-roster-groups">
        ${groups.map(group => rosterGroupMarkup(
          group,
          players.filter(player => player?.group === group),
          false
        )).join("")}
      </div>
      <div class="thi-roster-source-note">
        Display and research context only · observed roles come from recorded workload and production · no snap percentage or official depth order · not used by Model A
      </div>
    </section>
  `;
}

function teamLuckMarkup(teamName) {
  const payload = teamIntelligenceData?.teams?.[teamName];
  const splits = payload?.splits;
  if (!splits?.all) return "";
  const split = (name, label) => {
    const row = splits[name] ?? {};
    const developing = name !== "all" && (
      Number(row.games || 0) < 2 || Number(row.offensive_plays || 0) < 120 || Number(row.defensive_plays || 0) < 120
    );
    return { name, label, row, luck: row.luck ?? {}, developing };
  };
  const columns = [
    split("all", "All Games"),
    split("conference", "Conference"),
    split("nonconference", "Nonconference")
  ];
  const metrics = [
    { label: "Net EPA / Play", note: "Efficiency margin per play", key: "net_epa_per_play", digits: 3, signed: true },
    { label: "Scoreboard Luck", note: "Actual margin − deserved margin", key: "net_scoreboard_luck", digits: 1, signed: true, luck: true },
    { label: "Points Left on Field", note: "Expected points not converted", key: "points_left_on_field", digits: 1, luck: true },
    { label: "TO Points Recredited", note: "Turnover-driven points normalized", key: "turnover_points_recredited", digits: 1, luck: true }
  ];
  const valueFor = (column, metric) => {
    const raw = metric.luck ? column.luck?.[metric.key] : column.row?.[metric.key];
    return raw === null || raw === undefined || raw === "" ? Number.NaN : Number(raw);
  };
  const cell = (column, metric, maxAbsolute) => {
    const value = valueFor(column, metric);
    if (!Number.isFinite(value)) return `<td><span class="luck-empty">—</span></td>`;
    const width = maxAbsolute > 0 ? Math.max(4, Math.round(Math.abs(value) / maxAbsolute * 100)) : 0;
    const tone = metric.signed ? (value > 0 ? "positive" : value < 0 ? "negative" : "neutral") : "neutral";
    const display = metric.signed ? formatSigned(value, metric.digits) : formatNumber(value, metric.digits);
    return `<td>
      <div class="luck-value ${tone}">${display}</div>
      <div class="luck-bar" aria-hidden="true"><span class="${tone}" style="width:${width}%"></span></div>
    </td>`;
  };
  return `<section class="panel" style="margin-top:12px; padding:16px;">
    <div class="panel-header"><div><div class="panel-title">Luck & Conversion</div>
      <div class="team-meta" style="margin-top:5px;">Descriptive beta · actual versus THI deserved scoring · no Model A effect</div></div></div>
    <div class="luck-table-wrap">
      <table class="luck-table" aria-label="Luck and conversion by schedule split">
        <thead><tr>
          <th scope="col">Metric</th>
          ${columns.map(column => `<th scope="col">
            <span class="luck-split-name">${escapeHtml(column.label)}</span>
            <span class="luck-split-meta">${escapeHtml(column.row.record ?? "0-0")} · ${formatNumber(column.row.games, 0)} games</span>
            ${column.developing ? `<span class="luck-developing">Developing</span>` : ""}
          </th>`).join("")}
        </tr></thead>
        <tbody>
          ${metrics.map(metric => {
            const maxAbsolute = Math.max(...columns.map(column => Math.abs(valueFor(column, metric))).filter(Number.isFinite), 0);
            return `<tr>
              <th scope="row"><span>${escapeHtml(metric.label)}</span><small>${escapeHtml(metric.note)}</small></th>
              ${columns.map(column => cell(column, metric, maxAbsolute)).join("")}
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>
    <div class="thi-roster-source-note">Positive scoreboard luck means the final margins were more favorable than the underlying game-quality profile. Conference samples remain labeled developing until two games and 120 plays on both sides.</div>
  </section>`;
}

function rosterNotesMarkup(team) {
  const source = rosterNotesData?.conference_sources?.[team.conference];
  const officialUrl = String(source?.url ?? "");
  const officialLink = /^https:\/\//i.test(officialUrl)
    ? `<a href="${escapeHtml(officialUrl)}" target="_blank" rel="noopener noreferrer">Open ${escapeHtml(team.conference)} report ↗</a>`
    : "No conference report index listed";
  const now = Date.now();
  const notes = Array.isArray(rosterNotesData?.teams?.[team.team])
    ? rosterNotesData.teams[team.team] : [];
  const currentNotes = notes.filter(note => {
    const verified = Date.parse(note?.verified_at_utc ?? "");
    const expires = Date.parse(note?.valid_until_utc ?? "");
    return Boolean(String(note?.text ?? "").trim())
      && /^https:\/\//i.test(String(note?.source_url ?? ""))
      && Number.isFinite(verified) && verified <= now
      && Number.isFinite(expires) && expires > now
      && expires - verified <= 7 * 86400000;
  });
  return `
    <details class="panel" style="margin-top:12px; padding:16px;">
      <summary style="cursor:pointer; font-weight:700;">Roster Notes · sourced updates</summary>
      <p class="team-meta" style="margin:12px 0;">${officialLink} · Conference reports may cover only eligible matchups. Check the latest source before relying on a status.</p>
      ${currentNotes.length
        ? `<ul style="margin:0 0 12px; padding-left:22px;">${currentNotes.map(note => `<li style="margin:8px 0;">${escapeHtml(note.text)} <span class="team-meta">· Verified ${escapeHtml(new Date(note.verified_at_utc).toLocaleString())} · <a href="${escapeHtml(note.source_url)}" target="_blank" rel="noopener noreferrer">Source ↗</a></span></li>`).join("")}</ul>`
        : `<p style="margin:0 0 12px;">No current player-status note verified for this team. This does not mean its roster is fully available.</p>`}
      <p class="team-meta" style="margin:0;">Research context only · no player availability percentage or Model A adjustment.</p>
    </details>
  `;
}

function currentAvailabilityNotes(teamName) {
  const now = Date.now();
  const notes = Array.isArray(rosterNotesData?.teams?.[teamName])
    ? rosterNotesData.teams[teamName]
    : [];
  return notes.filter(note => {
    const verified = Date.parse(note?.verified_at_utc ?? "");
    const expires = Date.parse(note?.valid_until_utc ?? "");
    return Boolean(String(note?.text ?? "").trim())
      && /^https:\/\//i.test(String(note?.source_url ?? ""))
      && Number.isFinite(verified) && verified <= now
      && Number.isFinite(expires) && expires > now
      && expires - verified <= 7 * 86400000;
  });
}

function postseasonAvailabilityRecord(game) {
  if (game?.schedule_phase !== "bowl") return null;
  return postseasonAvailabilityData?.games?.[String(game?.game_id ?? "")] ?? null;
}

function postseasonTeamAvailability(teamName, game) {
  const record = postseasonAvailabilityRecord(game);
  const team = record?.teams?.[teamName] ?? {};
  const certainty = String(team?.certainty || "developing").toLowerCase();
  const players = Array.isArray(team?.players) ? team.players : [];
  const now = Date.now();
  const notes = players.filter(player => {
    const verified = Date.parse(player?.verified_at_utc ?? "");
    return Boolean(String(player?.player ?? "").trim())
      && /^https:\/\//i.test(String(player?.source_url ?? ""))
      && Number.isFinite(verified) && verified <= now;
  }).map(player => {
    const category = String(player?.category || "questionable").toLowerCase();
    const statusByCategory = {
      injury_out: "Out — injury",
      opt_out: "Out — opt-out",
      portal_departure: "Unavailable — portal departure",
      suspension: "Out — suspension",
      questionable: "Questionable",
      available: "Available",
    };
    return {
      ...player,
      status: statusByCategory[category] || String(player?.status || "Update"),
      text: String(player?.text || `${player.player} is listed ${statusByCategory[category] || category}.`),
      source_type: "postseason_declaration",
      postseason_category: category,
      valid_until_utc: player?.valid_until_utc || game?.start_date,
      _postseason: true,
    };
  });
  const sources = Array.isArray(team?.sources) ? team.sources.filter(source =>
    /^https:\/\//i.test(String(source?.url ?? ""))
  ) : [];
  const staffNotes = Array.isArray(team?.staff_notes) ? team.staff_notes.filter(note =>
    /^https:\/\//i.test(String(note?.source_url ?? ""))
  ) : [];
  return { certainty, notes, sources, staffNotes };
}

function availabilityNotesForGame(teamName, game) {
  const regular = currentAvailabilityNotes(teamName);
  if (game?.schedule_phase !== "bowl") return regular;
  return [...regular, ...postseasonTeamAvailability(teamName, game).notes];
}

function bowlRosterCertainty(game) {
  if (game?.schedule_phase !== "bowl") return null;
  const away = postseasonTeamAvailability(game?.away?.team, game).certainty;
  const home = postseasonTeamAvailability(game?.home?.team, game).certainty;
  const values = [away, home];
  const key = values.includes("unstable")
    ? "unstable"
    : values.every(value => value === "confirmed")
      ? "confirmed"
      : "developing";
  return {
    key,
    label: key === "confirmed" ? "Confirmed" : key === "unstable" ? "Unstable" : "Developing",
    away,
    home,
  };
}

function bowlScenarioExposure(teamName, game) {
  const eligible = postseasonTeamAvailability(teamName, game).notes.filter(note =>
    ["injury_out", "opt_out", "portal_departure", "suspension"].includes(note.postseason_category)
      && note.adjustment_eligible !== false
  );
  return availabilityImpactForTeam(teamName, eligible)?.reportExposurePoints ?? 0;
}

function availabilityStatusClass(status) {
  const value = String(status ?? "").toLowerCase();
  if (/out|unavailable/.test(value)) return "out";
  if (/doubtful/.test(value)) return "doubtful";
  if (/questionable|game.?time|limited/.test(value)) return "questionable";
  if (/probable|available|active/.test(value)) return "available";
  return "unknown";
}

function availabilityImpactForTeam(teamName, notes = currentAvailabilityNotes(teamName)) {
  if (!window.THIAvailabilityImpact?.rateTeam) return null;
  return window.THIAvailabilityImpact.rateTeam(
    notes,
    teamName,
    rosterAssetsData,
    window.THIPlayerIntelligence
  );
}

function availabilityImpactLevel(value) {
  const amount = Number(value) || 0;
  if (amount >= 25) return "severe";
  if (amount >= 12) return "high";
  if (amount >= 5) return "moderate";
  return amount > 0 ? "low" : "none";
}

function availabilityImpactSummaryMarkup(impact) {
  if (!impact) return "";
  const positionOrder = window.THIAvailabilityImpact?.POSITION_ORDER ?? [];
  return `
    <div class="thi-availability-impact-summary">
      <span class="thi-availability-impact-label">THI availability impact</span>
      <span class="thi-availability-impact-values">
        <span class="thi-availability-impact-tier" data-tier="${escapeHtml(impact.tier.key)}">${escapeHtml(impact.tier.label)}</span>
        <span class="thi-availability-impact-score">${escapeHtml(impact.total)} <small>/ 100</small></span>
      </span>
    </div>
    <div class="thi-availability-position-grid" aria-label="Availability impact by position group">
      ${positionOrder.map(group => {
        const value = Number(impact.byPosition?.[group]) || 0;
        return `<div class="thi-availability-position" data-impact="${availabilityImpactLevel(value)}"><span>${escapeHtml(group)}</span><strong>${escapeHtml(value || "—")}</strong></div>`;
      }).join("")}
    </div>`;
}

function availabilityTeamMarkup(teamName, game) {
  const team = getTeam(teamName) ?? {};
  const conference = team?.conference ?? "Independent";
  const source = rosterNotesData?.conference_sources?.[conference];
  const officialUrl = String(source?.url ?? "");
  const notes = availabilityNotesForGame(teamName, game);
  const impact = availabilityImpactForTeam(teamName, notes);
  const postseason = postseasonTeamAvailability(teamName, game);
  const sourceLink = /^https:\/\//i.test(officialUrl)
    ? `<a class="thi-availability-source" href="${escapeHtml(officialUrl)}" target="_blank" rel="noopener noreferrer">Official ${escapeHtml(conference)} reports ↗</a>`
    : `<span class="thi-availability-source muted">No official conference index listed</span>`;
  return `
    <article class="thi-availability-team">
      <div class="thi-availability-team-head">
        <div class="team-with-logo">
          ${teamLogoMarkup(teamName, "table")}
          <strong>${escapeHtml(teamName)}</strong>
        </div>
        ${sourceLink}
      </div>
      ${notes.length ? availabilityImpactSummaryMarkup(impact) : ""}
      ${game?.schedule_phase === "bowl" ? `
        <div class="thi-availability-meta" style="margin:8px 0 12px;">
          Roster certainty: <strong>${escapeHtml(postseason.certainty.toUpperCase())}</strong>
          · ${postseason.sources.length} verified source${postseason.sources.length === 1 ? "" : "s"}
        </div>` : ""}
      ${notes.length ? `
        <div class="thi-availability-list">
          ${notes.map((note, noteIndex) => {
            const status = String(note?.status ?? "Update");
            const player = String(note?.player ?? "").trim();
            const position = String(note?.position ?? "").trim();
            const adjustment = Number(note?.availability_adjustment_points);
            const playerImpact = impact?.players?.[noteIndex];
            const outStatus = /out|unavailable|suspend|inactive/i.test(status);
            return `
              <div class="thi-availability-item">
                <div class="thi-availability-item-top">
                  <span class="thi-availability-status ${availabilityStatusClass(status)}">${escapeHtml(status)}</span>
                  ${player ? `<strong>${escapeHtml(player)}${position ? ` · ${escapeHtml(position)}` : ""}</strong>` : ""}
                  ${playerImpact ? `<span class="thi-availability-player-measures"><span class="thi-availability-player-impact">${escapeHtml(playerImpact.score.toFixed(1))} <small>/ 10 impact</small></span><span class="thi-availability-player-value">${escapeHtml(playerImpact.absenceValuePoints.toFixed(1))} pts <small>${outStatus ? "absence value" : "if out"}</small></span></span>` : ""}
                </div>
                <div class="thi-availability-copy">${escapeHtml(note.text)}</div>
                <div class="thi-availability-meta">
                  Verified ${escapeHtml(new Date(note.verified_at_utc).toLocaleString())}
                  · <a href="${escapeHtml(note.source_url)}" target="_blank" rel="noopener noreferrer">Source ↗</a>
                  ${playerImpact ? ` · Impact evidence ${escapeHtml(playerImpact.confidence)}` : ""}
                  ${Number.isFinite(adjustment) ? ` · Research scenario ${formatSigned(adjustment, 1)} pts` : ""}
                </div>
              </div>`;
          }).join("")}
        </div>` : `
        <div class="thi-availability-empty">
          No current player-status report has been verified for this team. Status is unknown, not fully healthy.
        </div>`}
      ${postseason.staffNotes.length ? `
        <div class="thi-availability-list" style="margin-top:10px;">
          ${postseason.staffNotes.map(note => `<div class="thi-availability-item"><div class="thi-availability-item-top"><span class="thi-availability-status unknown">STAFF CONTEXT · UNPRICED</span></div><div class="thi-availability-copy">${escapeHtml(note.text || "Staff transition")}</div><div class="thi-availability-meta"><a href="${escapeHtml(note.source_url)}" target="_blank" rel="noopener noreferrer">Source ↗</a></div></div>`).join("")}
        </div>` : ""}
    </article>`;
}

function availabilityReportMarkup(awayName, homeName, game) {
  const modelHomeSpread = hasValue(game?.projection?.home_spread)
    ? Number(game.projection.home_spread)
    : null;
  const awayAdjustment = currentAvailabilityNotes(awayName).reduce((sum, note) => {
    const value = Number(note?.availability_adjustment_points);
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);
  const homeAdjustment = currentAvailabilityNotes(homeName).reduce((sum, note) => {
    const value = Number(note?.availability_adjustment_points);
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);
  const awayImpact = availabilityImpactForTeam(awayName, availabilityNotesForGame(awayName, game));
  const homeImpact = availabilityImpactForTeam(homeName, availabilityNotesForGame(homeName, game));
  const bowlGame = game?.schedule_phase === "bowl";
  const rosterCertainty = bowlRosterCertainty(game);
  const awayBowlExposure = bowlGame ? Number(bowlScenarioExposure(awayName, game)) : 0;
  const homeBowlExposure = bowlGame ? Number(bowlScenarioExposure(homeName, game)) : 0;
  const reportExposureScenarioHomeSpread = Number.isFinite(modelHomeSpread)
    ? modelHomeSpread
      - Number(awayImpact?.reportExposurePoints ?? 0)
      + Number(homeImpact?.reportExposurePoints ?? 0)
    : null;
  const editorialScenario = editorialAvailabilityScenario(game);
  const hasScenario = Number.isFinite(modelHomeSpread) && (bowlGame
    ? Math.abs(awayBowlExposure) > 0.001 || Math.abs(homeBowlExposure) > 0.001
    : Math.abs(awayAdjustment) > 0.001 || Math.abs(homeAdjustment) > 0.001);
  const scenarioHomeSpread = hasScenario
    ? bowlGame
      ? modelHomeSpread - awayBowlExposure + homeBowlExposure
      : modelHomeSpread + awayAdjustment - homeAdjustment
    : null;
  return `
    <section class="thi-availability-report" aria-label="Matchup availability report">
      <div class="thi-availability-head">
        <div>
          <div class="eyebrow">Verified player status</div>
          <h3>Availability Report</h3>
        </div>
        <div class="thi-availability-disclosure">${bowlGame ? `Roster certainty: ${escapeHtml(rosterCertainty?.label || "Developing")} · bowl research only` : "Display and research context only"} · Model A unchanged</div>
      </div>
      <div class="thi-availability-grid">
        ${availabilityTeamMarkup(awayName, game)}
        ${availabilityTeamMarkup(homeName, game)}
      </div>
      <div class="thi-availability-scenario">
        <div><span>Published Model A · availability excluded</span><strong>${Number.isFinite(modelHomeSpread) ? `${escapeHtml(homeName)} ${escapeHtml(shortSpread(modelHomeSpread))}` : "—"}</strong></div>
        <div><span>${editorialScenario ? "Withheld availability projection" : bowlGame ? "Verified bowl-roster scenario" : "Availability-adjusted scenario"}</span><strong>${editorialScenario ? `${escapeHtml(favoredLine(homeName, awayName, editorialScenario.homeSpread))} · ${editorialScenario.awayScore}–${editorialScenario.homeScore} · Total ${formatNumber(editorialScenario.total, 1)}` : hasScenario ? `${escapeHtml(homeName)} ${escapeHtml(shortSpread(scenarioHomeSpread))}` : "No sourced point adjustment active"}</strong></div>
        <div><span>Verified team-value inputs</span><strong>${escapeHtml(awayName)} ${bowlGame ? formatNumber(awayBowlExposure, 1) : formatSigned(awayAdjustment, 1)} · ${escapeHtml(homeName)} ${bowlGame ? formatNumber(homeBowlExposure, 1) : formatSigned(homeAdjustment, 1)} pts</strong></div>
        <div><span>Report-exposure sensitivity · not applied</span><strong>${Number.isFinite(reportExposureScenarioHomeSpread) ? `${escapeHtml(favoredLine(homeName, awayName, reportExposureScenarioHomeSpread))} · ` : ""}${escapeHtml(awayName)} ${formatNumber(awayImpact?.reportExposurePoints, 1)} / ${escapeHtml(homeName)} ${formatNumber(homeImpact?.reportExposurePoints, 1)} pts</strong></div>
      </div>
      <div class="thi-availability-foot">
        ${editorialScenario ? escapeHtml(editorialScenario.disclosure || "Withheld availability estimate; not tracked.") : bowlGame ? "Bowl declarations require a timestamped source. Confirmed absences use conservative player-versus-replacement sensitivity; questionable players and staff changes remain unpriced." : "Reports expire after seven days. Negative team-value points represent a downgrade."} The scenario is shown separately and is never inserted into the published Model A projection.
      </div>
      <details class="thi-availability-method">
        <summary>How THI Availability Impact is calculated</summary>
        <p>Availability Impact is a 0–100 display-only concern score. The adjacent point sensitivity estimates how much a newly absent player could matter versus a full-strength baseline: quarterbacks are capped at 6.0 points; RB/WR at 1.2/1.3; TE, OL and defensive positions below one point; special teams at 0.35. Quarterback value also accounts for the best observed backup: reaching 6.0 requires a THI production rating of at least 94 and a major replacement gap. Recorded role and THI production determine where every other player falls beneath the position cap. Team report exposure uses status probability, diminishing returns and an 8-point ceiling. It is not automatically deducted because an older absence may already be reflected in team performance. The published Model A projection remains unchanged until THI separately verifies and records a new adjustment.</p>
      </details>
    </section>`;
}

function renderDossier(team) {
  const container =
    document.getElementById(
      "dossier-container"
    );

  if (!container) return;

  const offLive =
    liveSection(
      team,
      "offense"
    );

  const defLive =
    liveSection(
      team,
      "defense"
    );

  const offModelEPA =
    team?.offense?.epa_play;

  const defModelEPA =
    team?.defense?.epa_play;

  const offModelSR =
    team?.offense?.success_rate;

  const defModelSR =
    team?.defense?.success_rate;

  const offPlays =
    livePlays(
      team,
      "offense"
    );

  const defPlays =
    livePlays(
      team,
      "defense"
    );

  const external =
    externalRating(
      team.team
    );

  const roster =
    rosterFoundation(
      team.team
    );

  container.innerHTML = `
    <div class="dossier-header">
      <div>
        <div class="eyebrow">
          Team dossier
        </div>
        <button class="thi-account-button" type="button" onclick="saveTeamToAccount('${escapeJsString(team.team)}','cfb',this)">Save team</button>

        <div class="team-title-row dossier-team-heading">
          ${teamLogoMarkup(
            team.team,
            "dossier"
          )}

          <div class="team-title">
            ${escapeHtml(
              team.team
            )}
          </div>
        </div>

        <div class="team-dossier-sub">
          ${escapeHtml(
            team.conference ??
            "Independent"
          )}
          · ${recordText(team)}
          · ${escapeHtml(
            liveSampleLabel(team)
          )}
        </div>
      </div>

      <div class="sim-wins">
        <div class="sim-wins-label">
          THI Power rank
        </div>

        <div class="sim-wins-number">
          ${powerRank(team)}
        </div>
      </div>
    </div>

    <div class="dossier-stat-grid">

      <div class="dossier-stat">
        <div class="dossier-label">
          Power Rating
        </div>

        <div class="dossier-value">
          ${formatSigned(
            team.power_rating,
            3
          )}
        </div>
      </div>

      <div class="dossier-stat">
        <div class="dossier-label">
          Open Rating · Display Only
        </div>

        <div class="dossier-value">
          ${formatSigned(
            openWeeklyRating(team.team),
            3
          )}
        </div>
      </div>

      <div class="dossier-stat">
        <div class="dossier-label">
          SP+ Overall
        </div>

        <div class="dossier-value">
          ${formatSigned(
            team?.sp_plus?.overall,
            1
          )}
        </div>
      </div>

      <div class="dossier-stat">
        <div class="dossier-label">
          SP+ Offense
        </div>

        <div class="dossier-value">
          ${formatSigned(
            team?.sp_plus?.offense,
            1
          )}

          <span class="dossier-rank-inline">
            (${spPlusRank(
              team,
              "offense"
            )})
          </span>
        </div>
      </div>

      <div class="dossier-stat">
        <div class="dossier-label">
          SP+ Defense
        </div>

        <div class="dossier-value">
          ${formatSigned(
            team?.sp_plus?.defense,
            1
          )}

          <span class="dossier-rank-inline">
            (${spPlusRank(
              team,
              "defense"
            )})
          </span>
        </div>
      </div>

      <div class="dossier-stat">
        <div class="dossier-label">
          Record
        </div>

        <div class="dossier-value">
          ${recordText(team)}
        </div>
      </div>

    </div>

    ${renderThiObservedRatings(team.team)}

    <section class="analysis-panel recent-results-panel" style="margin-top:12px;">
      <div class="analysis-panel-header"><div><div class="analysis-panel-title">Last 5 · Results &amp; market outcomes</div><div class="team-meta">Final · closing spread · ATS · closing total · O/U</div></div></div>
      <div class="analysis-panel-body">${cfbRecentResultsTable(team.team)}</div>
      <div class="recent-market-note">Closing prices use THI's preserved near-kickoff market capture. Missing prices remain blank.</div>
    </section>

    ${renderScoringOpportunityProfile(team.team)}

    ${rosterNotesMarkup(team)}

    ${renderSeasonOutlook(team)}

    <div
      class="dossier-layout"
      style="margin-top:12px;"
    >

      <div class="panel">
        <div class="panel-header">
          <div class="panel-title">
            Offensive Profile
          </div>
        </div>

        <div class="panel-body">
          ${renderMetricRow(
            "Model EPA / Play",
            formatEPA(offModelEPA),
            metricRank(
              team,
              "offense",
              "epa_play_rank",
              offModelEPA
            )
          )}

          ${renderMetricRow(
            "Model Success Rate",
            formatRate(offModelSR),
            metricRank(
              team,
              "offense",
              "sr_rank",
              offModelSR
            )
          )}

          ${renderMetricRow(
            "2026 EPA / Pass",
            formatEPA(
              offLive?.epa_pass
            )
          )}

          ${renderMetricRow(
            "2026 EPA / Rush",
            formatEPA(
              offLive?.epa_rush
            )
          )}

          ${renderMetricRow(
            "2026 Success Rate",
            formatRate(
              offLive?.success_rate
            )
          )}

          ${renderMetricRow(
            "2026 Explosive Rate",
            formatRate(
              offLive?.explosive_rate
            )
          )}

          ${renderMetricRow(
            "2026 Havoc Allowed",
            formatRate(
              offLive?.havoc_rate
            )
          )}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div class="panel-title">
            Defensive Profile
          </div>
        </div>

        <div class="panel-body">
          ${renderMetricRow(
            "Model EPA / Play",
            formatEPA(defModelEPA),
            metricRank(
              team,
              "defense",
              "epa_play_rank",
              defModelEPA
            )
          )}

          ${renderMetricRow(
            "Model Success Rate Allowed",
            formatRate(defModelSR),
            metricRank(
              team,
              "defense",
              "sr_rank",
              defModelSR
            )
          )}

          ${renderMetricRow(
            "2026 EPA / Pass Allowed",
            formatEPA(
              defLive?.epa_pass
            )
          )}

          ${renderMetricRow(
            "2026 EPA / Rush Allowed",
            formatEPA(
              defLive?.epa_rush
            )
          )}

          ${renderMetricRow(
            "2026 Success Rate Allowed",
            formatRate(
              defLive?.success_rate
            )
          )}

          ${renderMetricRow(
            "2026 Explosive Rate Allowed",
            formatRate(
              defLive?.explosive_rate
            )
          )}

          ${renderMetricRow(
            "2026 Havoc Created",
            formatRate(
              defLive?.havoc_rate
            )
          )}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div class="panel-title">
            Net Efficiency
          </div>
        </div>

        <div class="panel-body">
          ${renderMetricRow(
            "Model Net EPA / Play",
            formatEPA(
              team?.net?.epa
            )
          )}

          ${renderMetricRow(
            "Model Net Success Rate",
            formatPercent(
              team?.net?.sr
            )
          )}

          ${renderMetricRow(
            "2026 Net EPA / Pass",
            formatEPA(
              liveNet(
                team,
                "epa_pass"
              )
            )
          )}

          ${renderMetricRow(
            "2026 Net EPA / Rush",
            formatEPA(
              liveNet(
                team,
                "epa_rush"
              )
            )
          )}

          ${renderMetricRow(
            "2026 Net Success Rate",
            formatPercent(
              liveNet(
                team,
                "success_rate"
              )
            )
          )}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div class="panel-title">
            Model Context
          </div>
        </div>

        <div class="panel-body">
          ${renderMetricRow(
            "THI Power Rank",
            powerRank(team)
          )}

          ${renderMetricRow(
            "Conference",
            escapeHtml(
              team.conference ??
              "—"
            )
          )}

          ${renderMetricRow(
            "2026 Offensive Plays",
            offPlays > 0
              ? formatNumber(
                  offPlays,
                  0
                )
              : "—"
          )}

          ${renderMetricRow(
            "2026 Defensive Plays",
            defPlays > 0
              ? formatNumber(
                  defPlays,
                  0
                )
              : "—"
          )}

          ${renderMetricRow(
            "Live Data Weight",
            metricsData
              ?.meta
              ?.blend_weight !== undefined
                ? formatPercent(
                    Number(
                      metricsData
                        .meta
                        .blend_weight
                    ) * 100,
                    0
                  )
                : "—"
          )}

          ${renderMetricRow(
            "Sample Status",
            escapeHtml(
              liveSampleLabel(team)
            )
          )}
        </div>
      </div>
    </div>

    ${teamLuckMarkup(team.team)}
    ${rosterAssetsMarkup(team.team)}

    <div
      class="panel"
      style="margin-top:12px;"
    >
      <div class="panel-header">
        <div>
          <div class="panel-title">
            Roster Foundation
          </div>

          <div
            class="team-meta"
            style="margin-top:5px;"
          >
            2026 preseason roster snapshot
            · display-only
            · not used by Model A
          </div>
        </div>
      </div>

      <div
        class="dossier-layout"
        style="padding:12px 16px 16px;"
      >
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              Returning Production
            </div>
          </div>

          <div class="panel-body">
            ${renderMetricRow(
              "Combined",
              formatPercent(
                roster?.returning_production_pct
              ),
              externalRank(
                roster?.returning_production_rank
              )
            )}

            ${renderMetricRow(
              "Offense",
              formatPercent(
                roster?.returning_offense_pct
              ),
              externalRank(
                roster?.returning_offense_rank
              )
            )}

            ${renderMetricRow(
              "Defense",
              formatPercent(
                roster?.returning_defense_pct
              ),
              externalRank(
                roster?.returning_defense_rank
              )
            )}

            ${renderMetricRow(
              "Returning Players",
              formatNumber(
                roster?.returning_players,
                0
              )
            )}
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              Team Talent
            </div>
          </div>

          <div class="panel-body">
            ${renderMetricRow(
              "Talent Composite",
              formatNumber(
                roster?.talent_composite,
                2
              ),
              externalRank(
                roster?.talent_rank
              )
            )}

            ${renderMetricRow(
              "Blue-Chip Ratio",
              formatPercent(
                roster?.blue_chip_ratio_pct
              )
            )}

            ${renderMetricRow(
              "Rated Recruits",
              formatNumber(
                roster?.rated_recruits,
                0
              )
            )}
          </div>
        </div>
      </div>
    </div>

    <div
      class="panel"
      style="margin-top:12px;"
    >
      <div class="panel-header">
        <div>
          <div class="panel-title">
            Schedule & Resume Context
          </div>

          <div
            class="team-meta"
            style="margin-top:5px;"
          >
            Resume measures through ESPN Week
            ${externalRatingsData?.meta?.week ?? "—"}
            · display-only
            · not used by Model A
          </div>
        </div>
      </div>

      <div
        class="dossier-layout"
        style="padding:12px 16px 16px;"
      >
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              Strength & Resume
            </div>
          </div>

          <div class="panel-body">
            ${renderMetricRow(
              "Strength of Record",
              externalRank(
                external?.sor_rank
              )
            )}

            ${renderMetricRow(
              "Strength of Schedule",
              externalRank(
                external?.sos_rank
              )
            )}

            ${renderMetricRow(
              "Remaining SOS",
              externalRank(
                external?.remaining_sos_rank
              )
            )}

            ${renderMetricRow(
              "Game Control",
              externalRank(
                external?.game_control_rank
              )
            )}
          </div>
        </div>


        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              Season Probabilities
            </div>
          </div>

          <div class="panel-body">
            ${renderMetricRow(
              "Win Conference",
              formatPercent(
                external?.win_conference_pct
              )
            )}

            ${renderMetricRow(
              "Make Playoff",
              formatPercent(
                external?.make_playoff_pct
              )
            )}

            ${renderMetricRow(
              "Make Title Game",
              formatPercent(
                external?.make_title_game_pct
              )
            )}

            ${renderMetricRow(
              "Win National Title",
              formatPercent(
                external?.win_title_pct
              )
            )}

            ${renderMetricRow(
              "Win Out",
              formatPercent(
                external?.win_out_pct
              )
            )}
          </div>
        </div>
      </div>
    </div>

    <div
      class="panel"
      style="margin-top:12px;"
    >
      <div
        class="panel-header"
        style="align-items:center; gap:12px; flex-wrap:wrap;"
      >
        <div>
          <div class="panel-title">
            Advanced 2026 Performance
          </div>

          <div
            class="team-meta"
            style="margin-top:5px;"
          >
            Display-only statistics
            · not used by Model A
          </div>
        </div>

        <div
          class="ratings-toggle"
          style="padding:0; border:0; margin-left:auto;"
        >
          <button
            type="button"
            class="ratings-toggle-button ${
              currentAdvancedSample ===
              "non_garbage"
                ? "active"
                : ""
            }"
            onclick="setAdvancedSample('non_garbage')"
          >
            Garbage Time Excluded
          </button>

          <button
            type="button"
            class="ratings-toggle-button ${
              currentAdvancedSample ===
              "all_plays"
                ? "active"
                : ""
            }"
            onclick="setAdvancedSample('all_plays')"
          >
            All Plays
          </button>
        </div>
      </div>

      <div
        class="sample-warning"
        style="margin:12px 16px 0;"
      >
        Current-season samples are descriptive
        and can move sharply early in the season.
        A dash means the minimum four-play sample
        has not been reached.
      </div>

      ${advancedMetricGuideMarkup()}

      <div
        class="dossier-layout"
        style="padding:12px 16px 16px;"
      >
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              Offense · Downs & Disruption
            </div>
          </div>

          <div class="panel-body">
            ${advancedMetricRows(
              team.team,
              "offense"
            )}
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              Defense · Downs & Disruption
            </div>
          </div>

          <div class="panel-body">
            ${advancedMetricRows(
              team.team,
              "defense"
            )}
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              Offense · Situational Splits
            </div>
          </div>

          <div class="panel-body">
            ${advancedSplitRows(
              team.team,
              "offense"
            )}
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              Defense · Situational Splits
            </div>
          </div>

          <div class="panel-body">
            ${advancedSplitRows(
              team.team,
              "defense"
            )}
          </div>
        </div>
      </div>
    </div>
  `;
}


// ============================================================================
// EVENTS / START
// ============================================================================

function attachEvents() {
  const search =
    document.getElementById(
      "team-search"
    );

  const projectionSort = document.getElementById("projection-sort");
  if (!search) return;

  search.addEventListener(
    "input",
    event => {
      currentSearch =
        event.target.value.trim();

      renderProjections();
    }
  );

  projectionSort?.addEventListener("change", event => {
    currentProjectionSort = event.target.value;
    renderProjections();
  });
}

document.addEventListener(
  "DOMContentLoaded",
  init
);
