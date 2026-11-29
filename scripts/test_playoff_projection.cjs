const assert = require('node:assert/strict');
const core = require('../playoff-projection.js');

const liberty = { team: 'Liberty', powerRating: 12.648 };
const notreDame = { team: 'Notre Dame', powerRating: 28.238 };

const neutral = core.projectRatingMatchup(liberty, notreDame, 'neutral', 0, 52.5);
assert.equal(neutral.ratingSource, 'thi_power_ratings');
assert.ok(neutral.teamAWin < 50, 'lower-rated Liberty must not advance over Notre Dame');
assert.ok(neutral.homeSpread > 0, 'Liberty must be an underdog on the neutral-site line');

const campus = core.projectRatingMatchup(
  { team: 'Higher Rated', powerRating: 20 },
  { team: 'Lower Rated', powerRating: 18 },
  'team_a_home',
  3,
  50,
);
assert.ok(campus.teamAWin > 50);
assert.equal(campus.homeSpread, -5);

const halfPoint = core.projectRatingMatchup(
  { team: 'Half-Point Favorite', powerRating: 20.5 },
  { team: 'Half-Point Underdog', powerRating: 20 },
  'neutral',
  0,
  54.5,
);
assert.notEqual(halfPoint.scoreA, halfPoint.scoreB, 'non-pick projections must not render a tied final');
assert.ok(halfPoint.scoreA > halfPoint.scoreB);

const rows = [
  'Georgia', 'Utah', 'Texas', 'Notre Dame', 'Tennessee', 'Miami',
  'Wake Forest', 'Texas Tech', 'BYU', 'Indiana', 'Iowa', 'Boise State',
  'UCLA', 'Alabama',
].map((team, index) => ({
  team,
  projectedRank: index + 1,
  powerRating: 30 - index,
}));
const editorial = core.applyEditorialProjection(rows, {
  meta: { updated_at: '2026-11-29T18:30:00-05:00' },
  field: rows.slice(0, 12).map((row, index) => ({
    seed: index + 1,
    team: row.team,
    bid_type: row.team === 'Boise State' ? 'projected_group_champion' : 'at_large',
    bid_label: row.team === 'Boise State' ? 'PROJECTED PAC-12 CHAMPION · AUTO' : 'AT-LARGE',
  })),
  bubble: [
    { order: 1, team: 'UCLA' },
    { order: 2, team: 'Alabama' },
  ],
});
assert.equal(editorial.source, 'editorial');
assert.deepEqual(editorial.field.map(row => row.team), rows.slice(0, 12).map(row => row.team));
assert.equal(editorial.field[11].autoBid, 'group');
assert.equal(editorial.firstOut.team, 'UCLA');
assert.equal(editorial.secondOut.team, 'Alabama');
assert.equal(core.applyEditorialProjection(rows, { field: [] }), null);

console.log('playoff projection tests passed');
