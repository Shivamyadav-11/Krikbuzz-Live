const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateWinProbability,
  toBalancedPercentages,
} = require('../src/services/winProbabilityService');
const { generateWinProbabilityInsight } = require('../src/services/aiService');

function makeMatch(overrides = {}) {
  return {
    matchId: 'wp-test',
    title: 'Team Alpha vs Team Beta',
    format: 'T20',
    status: 'LIVE',
    currentInnings: 1,
    target: null,
    teams: {
      teamA: 'Mumbai Mavericks',
      teamB: 'Bengaluru Royals',
      batting: 'Mumbai Mavericks',
      bowling: 'Bengaluru Royals',
    },
    metadata: { maxOvers: 20 },
    ...overrides,
  };
}

function makeBalls(specs, startSeq = 1, innings = 1, isSuperOver = false) {
  const balls = [];
  let seq = startSeq;
  let legal = 0;
  for (const spec of specs) {
    const runs = typeof spec === 'number' ? spec : spec.runs || 0;
    const wickets = typeof spec === 'object' && spec.wicket ? 1 : 0;
    const isLegal = typeof spec === 'object' && spec.illegal ? false : true;
    const extrasTotal = typeof spec === 'object' && spec.illegal ? 1 : 0;
    const completed = Math.floor(legal / 6);
    const ballInOver = isLegal ? (legal % 6) + 1 : legal % 6;
    balls.push({
      seq,
      innings,
      over: completed + 1,
      ball: ballInOver,
      displayOver: `${completed}.${ballInOver}`,
      runs,
      totalBallRuns: runs + extrasTotal,
      wickets,
      extras: {
        wides: isLegal ? 0 : 1,
        noBalls: 0,
        byes: 0,
        legByes: 0,
        total: extrasTotal,
      },
      isLegal,
      isSuperOver,
    });
    seq += 1;
    if (isLegal) legal += 1;
  }
  return balls;
}

function assertValidSum100(wp) {
  assert.ok(Number.isInteger(wp.teamAProbability), 'teamAProbability must be integer');
  assert.ok(Number.isInteger(wp.teamBProbability), 'teamBProbability must be integer');
  assert.ok(wp.teamAProbability >= 0 && wp.teamAProbability <= 100);
  assert.ok(wp.teamBProbability >= 0 && wp.teamBProbability <= 100);
  assert.equal(wp.teamAProbability + wp.teamBProbability, 100);
}

test('toBalancedPercentages always clamps and sums to 100', () => {
  for (const v of [-50, 0, 1.2, 49.5, 50.4, 99.9, 150, NaN]) {
    const res = toBalancedPercentages(v);
    assert.equal(res.teamAProbability + res.teamBProbability, 100);
    assert.ok(res.teamAProbability >= 2 && res.teamAProbability <= 98);
  }
  const exactWin = toBalancedPercentages(100, { allowExtremes: true });
  assert.deepEqual(exactWin, { teamAProbability: 100, teamBProbability: 0 });
});

test('Powerplay strong start favors batting team; early wickets favor bowling team', () => {
  const strongPP = calculateWinProbability(
    makeMatch(),
    makeBalls(new Array(24).fill(2)) // 48/0 in 4.0 ov (12.0 CRR)
  );
  assertValidSum100(strongPP);
  assert.equal(strongPP.phase, 'Powerplay');
  assert.ok(strongPP.teamAProbability > 55, `Expected >55%, got ${strongPP.teamAProbability}%`);

  const earlyCollapse = calculateWinProbability(
    makeMatch(),
    makeBalls([
      { runs: 0, wicket: true },
      0,
      { runs: 0, wicket: true },
      1,
      { runs: 0, wicket: true },
      0,
      0,
      1,
      { runs: 0, wicket: true },
      0,
      1,
      0,
    ]) // 3/4 in 2.0 ov
  );
  assertValidSum100(earlyCollapse);
  assert.equal(earlyCollapse.phase, 'Powerplay');
  assert.ok(
    earlyCollapse.teamBProbability > 60,
    `Expected Team B >60% after collapse, got ${earlyCollapse.teamBProbability}%`
  );
});

test('Middle overs and Death overs phases detect accurately and react to momentum', () => {
  // 10 overs completed -> Over 11 (Middle Overs)
  const middle = calculateWinProbability(makeMatch(), makeBalls(new Array(60).fill(1)));
  assertValidSum100(middle);
  assert.equal(middle.phase, 'Middle Overs');

  // 17 overs completed -> Over 18 (Death Overs) with 170/3
  const deathBalls = makeBalls([
    ...new Array(102).fill(1),
  ]).map((b, i) => ({
    ...b,
    runs: i % 3 === 0 ? 4 : 1,
    totalBallRuns: i % 3 === 0 ? 4 : 1,
  }));
  const death = calculateWinProbability(makeMatch(), deathBalls);
  assertValidSum100(death);
  assert.equal(death.phase, 'Death Overs');
  assert.ok(death.teamAProbability > 60);
});

test('Innings break transitions smoothly to balanced defending vs chasing estimate', () => {
  const highScore = makeBalls(new Array(120).fill(2)); // 240/0
  const brk = calculateWinProbability(
    makeMatch({ status: 'INNINGS_BREAK', currentInnings: 1 }),
    highScore
  );
  assertValidSum100(brk);
  assert.equal(brk.phase, 'Innings Break');
  assert.ok(brk.teamAProbability > 75);
});

test('Successful chase yields 100% for Team B; difficult chase favors Team A', () => {
  const inn1 = makeBalls(new Array(120).fill(1)); // 120 in 20 overs, target 121
  const inn2Won = makeBalls(new Array(60).fill(2).concat([4]), 121, 2); // 124
  const won = calculateWinProbability(
    makeMatch({ currentInnings: 2, target: 121 }),
    [...inn1, ...inn2Won]
  );
  assertValidSum100(won);
  assert.equal(won.phase, 'Match Complete');
  assert.equal(won.teamAProbability, 0);
  assert.equal(won.teamBProbability, 100);

  // Difficult chase: need 75 off 18 balls with 4 wickets left
  const inn1High = makeBalls(new Array(120).fill(1)).map((b, i) => ({
    ...b,
    runs: i % 2 === 0 ? 2 : 1,
    totalBallRuns: i % 2 === 0 ? 2 : 1,
  })); // 180
  const inn2Hard = makeBalls([
    ...new Array(96).fill(1),
    { runs: 0, wicket: true },
    { runs: 0, wicket: true },
    { runs: 0, wicket: true },
    { runs: 0, wicket: true },
    { runs: 0, wicket: true },
    { runs: 0, wicket: true },
  ], 121, 2);
  const hard = calculateWinProbability(
    makeMatch({ currentInnings: 2, target: 181 }),
    [...inn1High, ...inn2Hard]
  );
  assertValidSum100(hard);
  assert.equal(hard.phase, 'Death Overs');
  assert.ok(hard.teamAProbability > 85, `Expected Team A >85%, got ${hard.teamAProbability}%`);
});

test('Completed match, tied match, and Super Over calculate correctly', () => {
  const completedA = calculateWinProbability(
    makeMatch({
      status: 'COMPLETED',
      metadata: { maxOvers: 20, result: 'Mumbai Mavericks won by 15 runs' },
    }),
    makeBalls(new Array(120).fill(1))
  );
  assertValidSum100(completedA);
  assert.equal(completedA.teamAProbability, 100);
  assert.equal(completedA.teamBProbability, 0);

  const tied = calculateWinProbability(
    makeMatch({
      status: 'COMPLETED',
      metadata: { maxOvers: 20, result: 'Match tied!' },
    }),
    []
  );
  assertValidSum100(tied);
  assert.equal(tied.phase, 'Match Tied');
  assert.equal(tied.teamAProbability, 50);
  assert.equal(tied.teamBProbability, 50);

  // Super Over: Team A scored 14/0 in 1 ov; Team B chasing 15 needs 13 off 4 balls with 1 wkt left
  const soInn1 = makeBalls([4, 2, 1, 6, 1, 0], 1, 3, true); // 14
  const soInn2 = makeBalls([2, { runs: 0, wicket: true }], 7, 4, true); // 2/1 off 0.2
  const so = calculateWinProbability(
    makeMatch({
      currentInnings: 4,
      target: 15,
      metadata: { maxOvers: 1, isSuperOver: true },
    }),
    [...soInn1, ...soInn2]
  );
  assertValidSum100(so);
  assert.equal(so.phase, 'Super Over');
  assert.ok(so.teamAProbability > 60, `Expected defending team favored, got ${so.teamAProbability}%`);
});

test('ODI and Test formats use distinct cricket-aware parameters', () => {
  const odi = calculateWinProbability(
    makeMatch({ format: 'ODI', metadata: { maxOvers: 50 } }),
    makeBalls(new Array(72).fill(1)) // 12 overs, 6.0 CRR (above ODI par 5.5)
  );
  assertValidSum100(odi);
  assert.equal(odi.factors.format, 'ODI');
  assert.equal(odi.phase, 'Middle Overs');
  assert.ok(odi.teamAProbability >= 50);

  const testMatch = calculateWinProbability(
    makeMatch({ format: 'Test', metadata: { maxOvers: 90 } }),
    makeBalls(new Array(90).fill(0)) // 15 overs, 0/0
  );
  assertValidSum100(testMatch);
  assert.equal(testMatch.factors.format, 'Test');
  assert.equal(testMatch.phase, 'Test Session');
});

test('Missing or invalid match data safely falls back to 50/50', () => {
  const nullWp = calculateWinProbability(null, []);
  assertValidSum100(nullWp);
  assert.equal(nullWp.phase, 'Unavailable');
  assert.equal(nullWp.teamAProbability, 50);
  assert.equal(nullWp.teamBProbability, 50);

  const invalidWp = calculateWinProbability({ matchId: 'broken' }, 'not-an-array');
  assertValidSum100(invalidWp);
  assert.equal(invalidWp.phase, 'Unavailable');
});

test('generateWinProbabilityInsight explains pre-calculated result without altering numbers', async () => {
  const snap = calculateWinProbability(makeMatch(), makeBalls(new Array(24).fill(2)));
  const insight = await generateWinProbabilityInsight(snap, {
    apiKeyOverride: 'mock-key',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: `${snap.teamAName} holds ${snap.teamAProbability}% win probability thanks to strong Powerplay scoring.`,
                },
              ],
            },
          },
        ],
      }),
    }),
  });
  assert.ok(insight.includes(`${snap.teamAProbability}%`));
  assert.equal(snap.teamAProbability + snap.teamBProbability, 100);
});
