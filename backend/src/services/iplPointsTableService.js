const T20_FULL_OVERS = 20;

/**
 * Convert cricket overs notation (e.g., 19.4 = 19 overs 4 balls) to decimal overs.
 */
function oversToDecimal(oversInput) {
  const num = Number(oversInput);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const wholeOvers = Math.floor(num);
  const balls = Math.round((num - wholeOvers) * 10);
  const clampedBalls = Math.max(0, Math.min(5, balls));
  return wholeOvers + clampedBalls / 6;
}

function roundNrr(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1000) / 1000;
}

function formatNrr(value) {
  const rounded = roundNrr(value);
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(3)}`;
}

function matchTeamKey(scoreInning = '', teamA, teamB) {
  const label = String(scoreInning || '').toLowerCase();
  const aName = String(teamA?.name || '').toLowerCase();
  const aShort = String(teamA?.shortName || '').toLowerCase();
  const bName = String(teamB?.name || '').toLowerCase();
  const bShort = String(teamB?.shortName || '').toLowerCase();
  if ((aName && label.includes(aName)) || (aShort && label.startsWith(aShort))) return teamA.teamId;
  if ((bName && label.includes(bName)) || (bShort && label.startsWith(bShort))) return teamB.teamId;
  return null;
}

function resolveWinnerTeamId(fixture) {
  const winnerId = fixture?.result?.winnerTeamId;
  if (winnerId) return String(winnerId).toLowerCase();
  const winnerName = String(fixture?.result?.winnerName || '').trim().toLowerCase();
  if (!winnerName) return null;
  if (winnerName === String(fixture.teamA?.name || '').trim().toLowerCase()) return fixture.teamA.teamId;
  if (winnerName === String(fixture.teamB?.name || '').trim().toLowerCase()) return fixture.teamB.teamId;
  return null;
}

/**
 * Pure official IPL points table & Net Run Rate (NRR) calculator.
 * - Strictly ignores simulated/demo matches (`isDemo === true`).
 * - Official points: Win = 2, Tie / No Result / Abandoned = 1, Loss = 0.
 * - Official NRR: all-out innings count as full 20.0 overs quota.
 * - Tie-breakers: Points desc -> Wins desc -> NRR desc -> Team name asc.
 */
function calculateIplPointsTable({ teams = [], fixtures = [], season = '2027' } = {}) {
  const rowsByTeamId = new Map();
  for (const t of teams) {
    const teamId = String(t.teamId || '').toLowerCase();
    if (!teamId) continue;
    rowsByTeamId.set(teamId, {
      teamId,
      name: t.name,
      shortName: t.shortName,
      primaryColor: t.primaryColor || '#1f3661',
      logoUrl: t.logoUrl || null,
      played: 0,
      won: 0,
      lost: 0,
      tied: 0,
      noResult: 0,
      points: 0,
      runsFor: 0,
      oversFor: 0,
      runsAgainst: 0,
      oversAgainst: 0,
      nrr: 0,
      nrrDisplay: '0.000',
    });
  }

  let countedMatches = 0;

  for (const f of fixtures) {
    if (!f || f.isDemo) continue;
    if (season && String(f.season || '') !== String(season)) continue;
    const status = String(f.status || '').toUpperCase();
    if (status !== 'COMPLETED' && status !== 'ABANDONED') continue;

    const idA = String(f.teamA?.teamId || '').toLowerCase();
    const idB = String(f.teamB?.teamId || '').toLowerCase();
    if (!rowsByTeamId.has(idA) || !rowsByTeamId.has(idB)) continue;

    const rowA = rowsByTeamId.get(idA);
    const rowB = rowsByTeamId.get(idB);
    countedMatches += 1;
    rowA.played += 1;
    rowB.played += 1;

    const isNoResult =
      status === 'ABANDONED' ||
      Boolean(f.result?.isNoResult) ||
      /\bno\s*result|abandon/i.test(String(f.result?.description || ''));
    const isTie =
      Boolean(f.result?.isTie) ||
      /\bmatch\s+tied\b|^tied$/i.test(String(f.result?.description || ''));

    if (isNoResult) {
      rowA.noResult += 1;
      rowB.noResult += 1;
      rowA.points += 1;
      rowB.points += 1;
      continue;
    }

    const winnerId = resolveWinnerTeamId(f);
    if (isTie && !winnerId) {
      rowA.tied += 1;
      rowB.tied += 1;
      rowA.points += 1;
      rowB.points += 1;
    } else if (winnerId === idA) {
      rowA.won += 1;
      rowA.points += 2;
      rowB.lost += 1;
    } else if (winnerId === idB) {
      rowB.won += 1;
      rowB.points += 2;
      rowA.lost += 1;
    } else {
      // Completed match without identifiable winner -> treat safely as NR (never fabricate a winner)
      rowA.noResult += 1;
      rowB.noResult += 1;
      rowA.points += 1;
      rowB.points += 1;
      continue;
    }

    // NRR calculation from verified innings scores (skip if incomplete)
    const scores = Array.isArray(f.currentScore?.scores) ? f.currentScore.scores : [];
    if (scores.length >= 2) {
      const innA =
        scores.find((s) => s.teamId && String(s.teamId).toLowerCase() === idA) ||
        scores.find((s) => matchTeamKey(s.inning, f.teamA, f.teamB) === idA);
      const innB =
        scores.find((s) => s.teamId && String(s.teamId).toLowerCase() === idB) ||
        scores.find((s) => matchTeamKey(s.inning, f.teamA, f.teamB) === idB);

      if (innA && innB) {
        const runsA = Number(innA.runs || 0);
        const runsB = Number(innB.runs || 0);
        const wktsA = Number(innA.wickets || 0);
        const wktsB = Number(innB.wickets || 0);
        const oversQuota = Number(f.oversQuota || T20_FULL_OVERS);
        const facedA = wktsA >= 10 ? oversQuota : oversToDecimal(innA.overs);
        const facedB = wktsB >= 10 ? oversQuota : oversToDecimal(innB.overs);

        if (facedA > 0 && facedB > 0) {
          rowA.runsFor += runsA;
          rowA.oversFor += facedA;
          rowA.runsAgainst += runsB;
          rowA.oversAgainst += facedB;

          rowB.runsFor += runsB;
          rowB.oversFor += facedB;
          rowB.runsAgainst += runsA;
          rowB.oversAgainst += facedA;
        }
      }
    }
  }

  const standings = Array.from(rowsByTeamId.values()).map((row) => {
    const forRate = row.oversFor > 0 ? row.runsFor / row.oversFor : 0;
    const againstRate = row.oversAgainst > 0 ? row.runsAgainst / row.oversAgainst : 0;
    const nrr = row.oversFor > 0 && row.oversAgainst > 0 ? roundNrr(forRate - againstRate) : 0;
    return {
      teamId: row.teamId,
      name: row.name,
      shortName: row.shortName,
      primaryColor: row.primaryColor,
      logoUrl: row.logoUrl,
      played: row.played,
      won: row.won,
      lost: row.lost,
      tied: row.tied,
      noResult: row.noResult,
      points: row.points,
      nrr,
      nrrDisplay: formatNrr(nrr),
    };
  });

  standings.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.won !== a.won) return b.won - a.won;
    if (b.nrr !== a.nrr) return b.nrr - a.nrr;
    return a.name.localeCompare(b.name);
  });

  const ranked = standings.map((row, idx) => ({ position: idx + 1, ...row }));

  return {
    season: String(season),
    hasMatches: countedMatches > 0,
    completedMatchesCount: countedMatches,
    standings: countedMatches > 0 ? ranked : [],
    message:
      countedMatches > 0
        ? null
        : `IPL ${season} points table will appear when official matches begin.`,
  };
}

module.exports = {
  T20_FULL_OVERS,
  oversToDecimal,
  roundNrr,
  formatNrr,
  calculateIplPointsTable,
};
