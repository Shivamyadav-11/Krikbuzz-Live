const test = require('node:test');
const assert = require('node:assert/strict');
const {
  RAW_MENS_T20I_SQUADS,
  IND_SL_3RD_T20I_2026,
  getMensT20iPlayersCatalog,
  getMensT20iSquadByTeamId,
  getMensT20iPlayerById,
  getMensT20iMeta,
} = require('../src/services/providers/mensT20iCatalog');
const { FULL_MEMBER_TEAMS, ASSOCIATE_T20I_TEAMS } = require('../src/services/providers/officialTeamsCatalog');

test("All 19 Men's International T20 teams have real, unique, non-fabricated players", () => {
  const expectedTeamIds = [...FULL_MEMBER_TEAMS, ...ASSOCIATE_T20I_TEAMS].map((t) => t.teamId).sort();
  const actualTeamIds = RAW_MENS_T20I_SQUADS.map((s) => s.teamId).sort();
  assert.deepEqual(actualTeamIds, expectedTeamIds, 'All 19 T20I teamIds must match officialTeamsCatalog');

  const all = getMensT20iPlayersCatalog();
  const meta = getMensT20iMeta();
  assert.equal(meta.totalTeams, 19);
  assert.equal(meta.totalPlayers, all.length);
  assert.ok(all.length >= 280, `Expected >=280 active T20I players, got ${all.length}`);

  const seenIds = new Set();
  for (const teamId of expectedTeamIds) {
    const sq = getMensT20iSquadByTeamId(teamId);
    assert.ok(sq.length >= 14, `Team ${teamId} must have >=14 real players (got ${sq.length})`);
    for (const pl of sq) {
      assert.ok(!seenIds.has(pl.playerId), `Duplicate playerId: ${pl.playerId}`);
      seenIds.add(pl.playerId);
      assert.equal(pl.imageUrl, null, 'No fabricated unlicensed image URLs');
      assert.equal(pl.dateOfBirth, null, 'No fabricated DOBs');
      assert.equal(pl.careerStats, null, 'No fabricated career stats');
      assert.ok(getMensT20iPlayerById(pl.playerId), 'Lookup by playerId must succeed');
    }
  }
});

test('India vs Sri Lanka 3rd T20I (27 Dec 2026) stays strictly pre-toss until confirmed XI is set', () => {
  assert.equal(IND_SL_3RD_T20I_2026.tossCompleted, false);
  assert.equal(IND_SL_3RD_T20I_2026.squadStatus, 'SQUAD_PRE_TOSS');
  assert.equal(IND_SL_3RD_T20I_2026.confirmedPlayingXI.teamA.length, 0);
  assert.equal(IND_SL_3RD_T20I_2026.confirmedPlayingXI.teamB.length, 0);
  assert.equal(IND_SL_3RD_T20I_2026.teamA.squad.length, 15);
  assert.equal(IND_SL_3RD_T20I_2026.teamB.squad.length, 14);
  assert.ok(IND_SL_3RD_T20I_2026.teamA.squad.some((p) => p.isCaptain && p.name === 'Shreyas Iyer'));
  assert.ok(IND_SL_3RD_T20I_2026.teamA.squad.some((p) => p.isWicketkeeper && p.name === 'Ishan Kishan'));
  assert.ok(IND_SL_3RD_T20I_2026.teamB.squad.some((p) => p.isCaptain && p.isWicketkeeper && p.name === 'Kusal Mendis'));
});
