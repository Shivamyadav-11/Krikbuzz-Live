const test = require('node:test');
const assert = require('node:assert/strict');
const {
  formatOvers,
  calculateRunRate,
  deriveNextDeliveryContext,
  buildDeliveryFromOutcome,
  computeMatchScorecard,
  selectNextBowler,
} = require('../src/services/scoringEngine');

function createMockMatch(maxOvers = 2, extra = {}) {
  return {
    matchId: 'test-match',
    title: 'Team Alpha vs Team Beta',
    teams: {
      teamA: 'Mumbai Mavericks',
      teamB: 'Bengaluru Royals',
      batting: 'Mumbai Mavericks',
      bowling: 'Bengaluru Royals',
    },
    currentInnings: 1,
    score: 0,
    wickets: 0,
    metadata: { maxOvers, ...(extra.metadata || {}) },
    ...extra,
  };
}

function assertScorecardMatchesBalls(inn, innBalls) {
  const sumTotalBallRuns = innBalls.reduce((s, b) => s + b.totalBallRuns, 0);
  const sumBatRuns = inn.batting.reduce((s, b) => s + b.runs, 0);
  const sumOverRuns = inn.overSummaries.reduce((s, o) => s + o.runs, 0);
  const sumLegalFromBalls = innBalls.filter((b) => b.isLegal).length;
  const sumLegalFromBowlers = inn.bowling.reduce((s, bw) => s + bw.legalBalls, 0);
  const sumBowlerRuns = inn.bowling.reduce((s, bw) => s + bw.runs, 0);
  const sumBowlerWickets = inn.bowling.reduce((s, bw) => s + bw.wickets, 0);
  const runOuts = innBalls.filter(
    (b) => b.wickets > 0 && /\b(run[\s-]*out|mankad)\b/i.test(b.wicketType || '')
  ).length;
  const sumFours = innBalls.filter((b) => b.runs === 4).length;
  const sumSixes = innBalls.filter((b) => b.runs === 6).length;

  assert.equal(inn.runs, sumTotalBallRuns, 'scorecard runs must equal sum(ball.totalBallRuns)');
  assert.equal(inn.runs, sumBatRuns + inn.extras.total, 'scorecard runs must equal sum(batting.runs) + extras');
  assert.equal(inn.runs, sumOverRuns, 'scorecard runs must equal sum(overSummaries.runs)');
  assert.equal(inn.legalBalls, sumLegalFromBalls, 'legalBalls must match legal deliveries');
  assert.equal(inn.legalBalls, sumLegalFromBowlers, 'sum(bowling.legalBalls) must equal legalBalls');
  assert.equal(
    sumBowlerRuns,
    inn.runs - inn.extras.byes - inn.extras.legByes,
    'bowler runs must exclude byes and leg byes'
  );
  assert.equal(sumBowlerWickets, inn.wickets - runOuts, 'bowler wickets must exclude run outs');
  assert.equal(inn.fours, sumFours);
  assert.equal(inn.sixes, sumSixes);
}

test('formatOvers displays cricket notation accurately', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(1), '0.1');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(27), '4.3');
});

test('calculateRunRate handles zero legal balls and normal overs', () => {
  assert.equal(calculateRunRate(0, 0), '0.00');
  assert.equal(calculateRunRate(12, 6), '12.00');
  assert.equal(calculateRunRate(45, 27), '10.00');
});

test('wides and no-balls (including runs off bat) handle legal count, batter balls, and extras accurately', () => {
  const match = createMockMatch();
  const balls = [];

  // Bowl a wide (1 extra) — striker must NOT swap or gain a ball faced
  let ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  const opener = ctx.striker;
  let res = buildDeliveryFromOutcome(ctx, { kind: 'wide', extraRuns: 1 });
  assert.equal(res.ball.isLegal, false);
  assert.equal(res.ball.extras.wides, 1);
  assert.equal(res.ball.ball, 0);
  assert.equal(res.meta.newLegalBalls, 0);
  assert.equal(res.meta.newTotalRuns, 1);
  balls.push(res.ball);

  // Strike unchanged after 1-run wide
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  assert.equal(ctx.striker, opener);

  // Wide + 1 extra run (extraRuns: 2) -> batters ran 1, strike MUST rotate
  res = buildDeliveryFromOutcome(ctx, { kind: 'wide', extraRuns: 2 });
  assert.equal(res.ball.isLegal, false);
  assert.equal(res.ball.totalBallRuns, 2);
  balls.push(res.ball);

  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  assert.notEqual(ctx.striker, opener);
  const secondBatter = ctx.striker;

  // No-ball with 4 off the bat — ball NOT legal, batter DOES get 1 ball faced & 4 runs & boundary
  res = buildDeliveryFromOutcome(ctx, { kind: 'noball', runs: 4 });
  assert.equal(res.ball.isLegal, false);
  assert.equal(res.ball.extras.noBalls, 1);
  assert.equal(res.ball.runs, 4);
  assert.equal(res.ball.totalBallRuns, 5);
  assert.equal(res.meta.newLegalBalls, 0);
  assert.equal(res.meta.newTotalRuns, 8);
  balls.push(res.ball);

  // No-ball with 1 off the bat — strike rotates back to opener
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  assert.equal(ctx.striker, secondBatter);
  res = buildDeliveryFromOutcome(ctx, { kind: 'noball', runs: 1 });
  balls.push(res.ball);

  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  assert.equal(ctx.striker, opener);

  // Legal dot ball
  res = buildDeliveryFromOutcome(ctx, { kind: 'dot' });
  assert.equal(res.ball.isLegal, true);
  assert.equal(res.ball.displayOver, '0.1');
  balls.push(res.ball);

  const inn1 = computeMatchScorecard(match, balls).innings[0];
  assert.equal(inn1.runs, 10);
  assert.equal(inn1.legalBalls, 1);
  assert.equal(inn1.oversDisplay, '0.1');
  assert.equal(inn1.extras.wides, 3);
  assert.equal(inn1.extras.noBalls, 2);
  assert.equal(inn1.extras.total, 5);
  assert.equal(inn1.batting.find((b) => b.name === secondBatter).runs, 5);
  assert.equal(inn1.batting.find((b) => b.name === secondBatter).balls, 2);
  assert.equal(inn1.batting.find((b) => b.name === opener).balls, 1);
  assertScorecardMatchesBalls(inn1, balls);
});

test('byes and leg byes increment legal balls & rotate strike on odd runs without charging batter or bowler', () => {
  const match = createMockMatch();
  const balls = [];

  let ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  const opener = ctx.striker;

  // 1 bye -> rotates strike
  balls.push(buildDeliveryFromOutcome(ctx, { kind: 'bye', runs: 1 }).ball);
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  assert.notEqual(ctx.striker, opener);

  // 2 leg byes -> no rotation
  const second = ctx.striker;
  balls.push(buildDeliveryFromOutcome(ctx, { kind: 'legbye', runs: 2 }).ball);
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  assert.equal(ctx.striker, second);

  // 1 leg bye -> rotates back to opener
  balls.push(buildDeliveryFromOutcome(ctx, { kind: 'legbye', runs: 1 }).ball);
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  assert.equal(ctx.striker, opener);

  const inn1 = computeMatchScorecard(match, balls).innings[0];
  assert.equal(inn1.runs, 4);
  assert.equal(inn1.extras.byes, 1);
  assert.equal(inn1.extras.legByes, 3);
  assert.equal(inn1.extras.total, 4);
  assert.equal(inn1.batting.reduce((s, b) => s + b.runs, 0), 0);
  assert.equal(inn1.bowling[0].runs, 0, 'Byes/leg-byes must NOT be charged to bowler');
  assertScorecardMatchesBalls(inn1, balls);
});

test('strike rotation and end-of-over swap work properly', () => {
  const match = createMockMatch();
  const balls = [];

  let ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  const a = ctx.striker;
  const b = ctx.nonStriker;

  // Balls 1-5: dots (A faces all 5)
  for (let i = 0; i < 5; i += 1) {
    ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
    balls.push(buildDeliveryFromOutcome(ctx, { kind: 'dot' }).ball);
  }
  // Ball 6: 1 run -> swaps mid-ball to B, then end-of-over swaps back to A!
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  balls.push(buildDeliveryFromOutcome(ctx, { kind: 'runs', runs: 1 }).ball);

  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  assert.equal(ctx.currentOver, 2);
  assert.equal(ctx.striker, a, 'Batter scoring 1 on ball 6 should retain strike for next over');
  assert.equal(ctx.nonStriker, b);

  // Over 2: 6 dots -> end of over swaps so B would face over 3
  const match3 = createMockMatch(3);
  const balls2 = [...balls];
  for (let i = 0; i < 6; i += 1) {
    ctx = { ...deriveNextDeliveryContext(match3, balls2), matchId: match3.matchId };
    balls2.push(buildDeliveryFromOutcome(ctx, { kind: 'dot' }).ball);
  }
  ctx = { ...deriveNextDeliveryContext(match3, balls2), matchId: match3.matchId };
  assert.equal(ctx.striker, b);
  assert.equal(ctx.nonStriker, a);
});

test('run out of the non-striker does NOT credit bowler and handles crossing accurately', () => {
  const match = createMockMatch();
  const balls = [];

  // Scenario A: 0-run run out of non-striker (e.g. Mankad) -> striker stays on strike
  let ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  const openerA = ctx.striker;
  const openerB = ctx.nonStriker;
  balls.push(
    buildDeliveryFromOutcome(ctx, {
      kind: 'wicket',
      wicketType: 'run out',
      dismissedPlayer: openerB,
      runs: 0,
    }).ball
  );
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  assert.equal(ctx.striker, openerA);
  const batter3 = ctx.nonStriker;
  assert.notEqual(batter3, openerB);

  // Scenario B: 1 completed run then non-striker (batter3) run out -> batters crossed, batter4 takes strike
  balls.push(
    buildDeliveryFromOutcome(ctx, {
      kind: 'wicket',
      wicketType: 'run out',
      dismissedPlayer: batter3,
      runs: 1,
    }).ball
  );
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  assert.equal(ctx.nonStriker, openerA);
  assert.notEqual(ctx.striker, batter3);

  const inn1 = computeMatchScorecard(match, balls).innings[0];
  assert.equal(inn1.wickets, 2);
  assert.equal(inn1.bowling[0].wickets, 0, 'Run outs must NEVER be credited to the bowler');
  assert.equal(inn1.batting.find((b) => b.name === openerB).status, 'run out');
  assert.equal(inn1.batting.find((b) => b.name === batter3).status, 'run out');
  assertScorecardMatchesBalls(inn1, balls);
});

test('all out (10 wickets) ends innings immediately with no ghost 12th batter', () => {
  const match = createMockMatch(20);
  const balls = [];

  for (let w = 1; w <= 10; w += 1) {
    const ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
    const { ball, meta } = buildDeliveryFromOutcome(ctx, { kind: 'wicket', wicketType: 'bowled' });
    balls.push(ball);
    if (w < 10) {
      assert.equal(meta.inningsEnded, false);
    } else {
      assert.equal(meta.inningsEnded, true);
      assert.equal(meta.newTotalWickets, 10);
    }
  }

  // Next context transitions cleanly to innings 2 with target = 1
  const nextCtx = deriveNextDeliveryContext(match, balls);
  assert.equal(nextCtx.innings, 2);
  assert.equal(nextCtx.target, 1);

  const inn1 = computeMatchScorecard(match, balls).innings[0];
  assert.equal(inn1.wickets, 10);
  assert.equal(inn1.isComplete, true);
  assert.equal(inn1.batting.length, 11, 'Must never invent a 12th batter');
  assert.equal(inn1.currentBatters.length, 1);
  assertScorecardMatchesBalls(inn1, balls);
});

test('target chased mid-over (via bat and via wide) ends match immediately', () => {
  const match = createMockMatch(1);
  const balls = [];

  // Innings 1: 10 runs in 1.0 over (target = 11)
  for (let i = 0; i < 5; i += 1) {
    const ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
    balls.push(buildDeliveryFromOutcome(ctx, { kind: 'runs', runs: 2 }).ball);
  }
  let ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  balls.push(buildDeliveryFromOutcome(ctx, { kind: 'dot' }).ball);

  // Innings 2: 6, 4 (=10), then wide (=11) wins mid-over at 0.2!
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  assert.equal(ctx.innings, 2);
  assert.equal(ctx.target, 11);
  balls.push(buildDeliveryFromOutcome(ctx, { kind: 'runs', runs: 6 }).ball);

  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  balls.push(buildDeliveryFromOutcome(ctx, { kind: 'runs', runs: 4 }).ball);

  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  const winningWide = buildDeliveryFromOutcome(ctx, { kind: 'wide', extraRuns: 1 });
  assert.equal(winningWide.meta.inningsEnded, true);
  assert.equal(winningWide.meta.matchEnded, true);
  assert.equal(winningWide.meta.newOversDisplay, '0.2');
  balls.push(winningWide.ball);

  const after = deriveNextDeliveryContext(match, balls);
  assert.equal(after.matchCompleted, true);
  assert.match(after.resultText, /won by 10 wickets/);

  const sc = computeMatchScorecard(match, balls);
  assertScorecardMatchesBalls(sc.innings[0], balls.filter((b) => b.innings === 1));
  assertScorecardMatchesBalls(sc.innings[1], balls.filter((b) => b.innings === 2));
});

test('tie when innings 2 finishes level with innings 1', () => {
  const match = createMockMatch(1);
  const balls = [];

  // Innings 1: 6 runs in 1 over
  let ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  balls.push(buildDeliveryFromOutcome(ctx, { kind: 'runs', runs: 6 }).ball);
  for (let i = 0; i < 5; i += 1) {
    ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
    balls.push(buildDeliveryFromOutcome(ctx, { kind: 'dot' }).ball);
  }

  // Innings 2: 6 runs in 1 over -> Tie!
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  balls.push(buildDeliveryFromOutcome(ctx, { kind: 'runs', runs: 6 }).ball);
  for (let i = 0; i < 5; i += 1) {
    ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
    balls.push(buildDeliveryFromOutcome(ctx, { kind: 'dot' }).ball);
  }

  const after = deriveNextDeliveryContext(match, balls);
  assert.equal(after.matchCompleted, true);
  assert.equal(after.resultText, 'Match tied!');
});

test('bowler rotation prevents consecutive overs and enforces 4-over cap in T20', () => {
  const match = createMockMatch(20);
  const balls = [];
  let prevOverBowler = null;

  for (let over = 1; over <= 20; over += 1) {
    let curOverBowler = null;
    for (let ball = 1; ball <= 6; ball += 1) {
      const ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
      if (!curOverBowler) {
        curOverBowler = ctx.bowler;
        assert.notEqual(
          curOverBowler,
          prevOverBowler,
          `Bowler ${curOverBowler} bowled consecutive overs (${over - 1} and ${over})`
        );
      } else {
        assert.equal(ctx.bowler, curOverBowler, 'Same bowler must finish the over');
      }
      balls.push(buildDeliveryFromOutcome(ctx, { kind: 'runs', runs: 1 }).ball);
    }
    prevOverBowler = curOverBowler;
  }

  const inn1 = computeMatchScorecard(match, balls).innings[0];
  assert.equal(inn1.legalBalls, 120);
  for (const bw of inn1.bowling) {
    assert.ok(bw.legalBalls <= 24, `${bw.name} exceeded 4 overs (${bw.overs})`);
  }
  assertScorecardMatchesBalls(inn1, balls);

  // Also test selectNextBowler explicitly skips a bowler who already bowled 4 overs
  const xi = ['B1', 'B2', 'B3', 'B4', 'B5'];
  const maxedBalls = [];
  // Give B1 24 legal balls (4 overs) ending at over 4
  for (let i = 0; i < 24; i += 1) {
    maxedBalls.push({ over: Math.floor(i / 6) + 1, bowler: 'B1', isLegal: true, extras: {} });
  }
  const nextPick = selectNextBowler(xi, maxedBalls, 4, 0, 20);
  assert.notEqual(nextPick, 'B1');
});

test('over completes after 6 legal balls and scorecard totals strictly match stored balls', () => {
  const match = createMockMatch();
  const balls = [];
  const outcomes = [
    { kind: 'runs', runs: 4 },
    { kind: 'runs', runs: 1 },
    { kind: 'wide', extraRuns: 1 },
    { kind: 'noball', runs: 2 },
    { kind: 'bye', runs: 1 },
    { kind: 'wicket', wicketType: 'bowled' },
    { kind: 'runs', runs: 6 },
    { kind: 'legbye', runs: 1 },
    { kind: 'runs', runs: 2 },
  ];

  for (const outcome of outcomes) {
    const ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
    const { ball, meta } = buildDeliveryFromOutcome(ctx, outcome);
    balls.push(ball);
    if (outcome.kind === 'legbye') {
      assert.equal(meta.overCompleted, true);
      assert.equal(meta.completedOverNumber, 1);
      assert.equal(meta.newOversDisplay, '1.0');
    }
  }

  const inn1 = computeMatchScorecard(match, balls).innings[0];
  assert.equal(inn1.runs, 19);
  assert.equal(inn1.wickets, 1);
  assert.equal(inn1.legalBalls, 7);
  assert.equal(inn1.oversDisplay, '1.1');
  assert.equal(inn1.fallOfWickets.length, 1);
  assert.equal(inn1.overSummaries[0].runs, 17);
  assert.equal(inn1.overSummaries[1].runs, 2);
  assertScorecardMatchesBalls(inn1, balls);
});
