const fs = require("fs");
const assert = require("assert");

const ui = fs.readFileSync("player-intelligence.js", "utf8");
const cbb = fs.readFileSync("cbb-site.js", "utf8");
const html = fs.readFileSync("index.html", "utf8");
const payload = JSON.parse(fs.readFileSync("data/player_projections.json", "utf8"));
const cfbBoard = JSON.parse(fs.readFileSync("data/projections.json", "utf8"));

assert(ui.includes('data-player-section="ratings"'), "CFB ratings subtab is missing");
assert(ui.includes('data-player-section="projections"'), "CFB projections subtab is missing");
assert(ui.includes("Player performance forecasts"), "Professional forecasting disclosure is missing");
assert(ui.includes("does not ingest, retain or display player market lines, odds, prices, picks or wager records"), "No-market-data policy is missing");
assert(ui.includes("pass_yards") && ui.includes("interceptions") && ui.includes("rush_attempts") && ui.includes("receiving_yards"), "Position projection metrics are incomplete");
assert(ui.includes("data-thi-player-id"), "Projection cards must retain player-detail access");
assert(cbb.includes('data-cbb-player-section="projections"'), "CBB future projection slot is missing");
assert(cbb.includes("CBB player projections follow roster verification"), "CBB verification gate is missing");
assert(cbb.includes("cbb-player-projection-table"), "CBB projection board is missing");
assert(cbb.includes("projected_points") && cbb.includes("projected_rebounds") && cbb.includes("projected_assists"), "CBB projected stat columns are incomplete");
assert(html.includes("player-intelligence.js?v=2026-player-ratings-v06"), "CFB asset cache key is stale");
assert(ui.includes("thi-player-rating-grid") && ui.includes("thi-player-board-sort"), "Player ratings board redesign is missing");
assert(html.includes("cbb-site.js?v=2027-relative-market-fit-v01"), "CBB asset cache key is stale");
assert(cbb.includes('data-cbb-view="cbb-player-ratings">Player Ratings</button>'), "CBB player ratings hub is missing from the primary navigation");
assert(!cbb.includes('data-cbb-player-section-target="projections"'), "CBB player projections must live inside Player Ratings instead of the primary navigation");
assert.strictEqual(payload.meta.status, "research_only");
assert.strictEqual(payload.meta.model_usage, "display_only_not_used_by_model_a");
assert.strictEqual(payload.meta.market_data_usage, "none_ingested_retained_or_displayed");
const activeTeams = new Set(
  cfbBoard.games
    .filter(game => !["completed", "final"].includes(game.status))
    .flatMap(game => [game.home?.team, game.away?.team])
    .filter(Boolean)
);
const projectedTeams = new Set(payload.projections.map(row => row.team).filter(Boolean));
assert(activeTeams.size > 0, "Active CFB slate is unexpectedly empty");
assert([...activeTeams].every(team => projectedTeams.has(team)), "Player forecasts do not cover every active CFB team");
assert(payload.projections.length >= activeTeams.size * 5, "Projection board has too few established-role forecasts for the active slate");
assert.strictEqual(new Set(payload.projections.map(row => row.athlete_id)).size, payload.projections.length, "Projection athlete IDs must be unique");
assert(payload.projections.every(row => ["QB", "RB", "WR", "TE"].includes(row.position_group)));
assert(payload.projections.every(row => row.matchup && row.projection && row.confidence));

console.log("player projection UI contract passed");
