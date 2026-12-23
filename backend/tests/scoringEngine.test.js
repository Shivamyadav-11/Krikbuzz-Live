const test = require('node:test');
const assert = require('node:assert/strict');
const {
  formatOvers,
  calculateRunRate,
  deriveNextDeliveryContext,
  buildDeliveryFromOutcome,
  computeMatchScorecard,
} = require('../src/services/scoringEngine');

function createMockMatch() {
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
    metadata: { maxOvers: 2 },
  };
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

test('wides and no-balls do not increment legal ball count and add extras', () => {
  const match = createMockMatch();
  const balls = [];

  // Bowl a wide
  let ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  let res = buildDeliveryFromOutcome(ctx, { kind: 'wide', extraRuns: 1 });
  assert.equal(res.ball.isLegal, false);
  assert.equal(res.ball.extras.wides, 1);
  assert.equal(res.ball.ball, 0);
  assert.equal(res.meta.newLegalBalls, 0);
  assert.equal(res.meta.newTotalRuns, 1);
  balls.push(res.ball);

  // Bowl a no-ball with 4 off the bat
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  res = buildDeliveryFromOutcome(ctx, { kind: 'noball', runs: 4 });
  assert.equal(res.ball.isLegal, false);
  assert.equal(res.ball.extras.noBalls, 1);
  assert.equal(res.ball.runs, 4);
  assert.equal(res.ball.totalBallRuns, 5);
  assert.equal(res.meta.newLegalBalls, 0);
  assert.equal(res.meta.newTotalRuns, 6);
  balls.push(res.ball);

  // Bowl a legal dot ball
  ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
  res = buildDeliveryFromOutcome(ctx, { kind: 'dot' });
  assert.equal(res.ball.isLegal, true);
  assert.equal(res.ball.displayOver, '0.1');
  assert.equal(res.meta.newLegalBalls, 1);
  assert.equal(res.meta.newTotalRuns, 6);
  balls.push(res.ball);

  const scorecard = computeMatchScorecard(match, balls);
  const inn1 = scorecard.innings[0];
  assert.equal(inn1.runs, 6);
  assert.equal(inn1.legalBalls, 1);
  assert.equal(inn1.oversDisplay, '0.1');
  assert.equal(inn1.extras.wides, 1);
  assert.equal(inn1.extras.noBalls, 1);
  assert.equal(inn1.extras.total, 2);
});

test('over completes after 6 legal balls and records wickets correctly', () => {
  const match = createMockMatch();
  const balls = [];
  const outcomes = [
    { kind: 'runs', runs: 4 },
    { kind: 'runs', runs: 1 },
    { kind: 'wide', extraRuns: 1 },
    { kind: 'wicket', wicketType: 'bowled' },
    { kind: 'runs', runs: 6 },
    { kind: 'dot' },
    { kind: 'runs', runs: 2 },
  ];

  for (const outcome of outcomes) {
    const ctx = { ...deriveNextDeliveryContext(match, balls), matchId: match.matchId };
    const { ball, meta } = buildDeliveryFromOutcome(ctx, outcome);
    balls.push(ball);
    if (outcome.kind === 'runs' && outcome.runs === 2) {
      assert.equal(meta.overCompleted, true);
      assert.equal(meta.completedOverNumber, 1);
      assert.equal(meta.newOversDisplay, '1.0');
    }
  }

  const scorecard = computeMatchScorecard(match, balls);
  const inn1 = scorecard.innings[0];
  assert.equal(inn1.runs, 14);
  assert.equal(inn1.wickets, 1);
  assert.equal(inn1.legalBalls, 6);
  assert.equal(inn1.oversDisplay, '1.0');
  assert.equal(inn1.fallOfWickets.length, 1);
  assert.equal(inn1.overSummaries[0].runs, 14);
});
