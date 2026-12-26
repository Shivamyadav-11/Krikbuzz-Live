const os = require('os');
const mongoose = require('mongoose');
const Fixture = require('../models/Fixture');
const Match = require('../models/Match');
const Ball = require('../models/Ball');
const { IPL_2027_FRANCHISES } = require('./providers/ipl2027Catalog');
const { buildLineupFromVerifiedSquad } = require('./iplTournamentScheduler');
const {
  deriveNextDeliveryContext,
  buildDeliveryFromOutcome,
  computeMatchScorecard,
} = require('./scoringEngine');
const { calculateIplPointsTable } = require('./iplPointsTableService');
const { SyncLockManager } = require('./fixtureSyncService');
const {
  broadcastBall,
  broadcastMatchStatus,
  broadcastFixtureUpdate,
  broadcastTournamentEvent,
} = require('../sockets/wsServer');

const SIM_SCORE_LABEL = 'SIMULATED – NOT OFFICIAL IPL SCORE';
const RUNNER_LOCK_KEY = 'krikbuzz:lock:ipl-fixture-runner';

const FRANCHISE_MAP = new Map(IPL_2027_FRANCHISES.map((f) => [f.teamId, f]));

function isAtlasHost(host = '') {
  return /mongodb\.net/i.test(String(host || ''));
}

function buildIplFixtureQuery(season = '2027') {
  return {
    isDemo: { $ne: true },
    season: String(season),
    $or: [
      { competitionType: 'IPL' },
      { competitionCategory: 'FRANCHISE', competitionId: /^ipl\b/i },
    ],
  };
}

/**
 * Connected IPL Fixture Runner.
 * - Uses the existing `Fixture` collection (the Calendar) as the SINGLE source of truth.
 * - Creates / resumes 1-to-1 `Match` documents (`matchId === fixture.fixtureId`).
 * - Scores every delivery via existing `scoringEngine.js` (zero duplicate engines!).
 * - Never modifies official `startTimeUtc`, `istDate`, or `venue`!
 * - Refuses to run against Atlas unless ALLOW_ATLAS_IPL_SIM === 'true'.
 * - Uses Redis distributed locking when configured so only one instance runs the loop.
 */
class IplFixtureRunner {
  constructor() {
    this.instanceId = `${os.hostname()}-${process.pid}`;
    this.lockManager = new SyncLockManager();
    this.timer = null;
    this.lock = null;
    this.stepping = false;
    this.state = {
      status: 'IDLE', // IDLE | RUNNING | PAUSED | STOPPED | COMPLETED
      season: '2027',
      activeFixtureId: null,
      ballIntervalMs: 1000,
      maxOvers: 20,
      allowFutureOverride: false,
      autoProgress: true,
      lastError: null,
      logs: [],
    };
  }

  log(message) {
    this.state.logs.unshift({ at: new Date().toISOString(), message });
    if (this.state.logs.length > 50) this.state.logs.length = 50;
  }

  assertSafeDatabaseTarget(uriOverride = null) {
    const uri = uriOverride || '';
    const host = mongoose.connection?.host || '';
    if (
      process.env.ALLOW_ATLAS_IPL_SIM !== 'true' &&
      (isAtlasHost(host) || /mongodb\.net/i.test(uri) || /^mongodb\+srv:\/\//i.test(uri))
    ) {
      throw new Error(
        'Safety block: Refusing to run IPL development simulation against MongoDB Atlas. Use an isolated local/test database or set ALLOW_ATLAS_IPL_SIM=true explicitly.'
      );
    }
  }

  async findLiveFixture(season = this.state.season) {
    return Fixture.findOne({
      ...buildIplFixtureQuery(season),
      status: 'LIVE',
      statusNote: SIM_SCORE_LABEL,
    })
      .sort({ startTimeUtc: 1, matchNumber: 1 })
      .lean();
  }

  async findNextEligibleFixture({ season = this.state.season, allowFutureOverride = this.state.allowFutureOverride } = {}) {
    const query = {
      ...buildIplFixtureQuery(season),
      status: 'UPCOMING',
    };
    if (!allowFutureOverride) {
      query.startTimeUtc = { $lte: new Date() };
    }
    return Fixture.findOne(query)
      .sort({ startTimeUtc: 1, matchNumber: 1 })
      .lean();
  }

  async ensureMatchForFixture(fixture, { maxOvers = this.state.maxOvers } = {}) {
    const existing = await Match.findOne({ matchId: fixture.fixtureId }).lean();
    if (existing) return existing;

    const franchiseA = FRANCHISE_MAP.get(fixture.teamA.teamId);
    const franchiseB = FRANCHISE_MAP.get(fixture.teamB.teamId);
    const lineupA = franchiseA ? buildLineupFromVerifiedSquad(franchiseA) : null;
    const lineupB = franchiseB ? buildLineupFromVerifiedSquad(franchiseB) : null;

    const doc = await Match.create({
      matchId: fixture.fixtureId,
      cycle: 1,
      title: `${fixture.teamA.name} vs ${fixture.teamB.name}`,
      format: 'T20',
      venue: [fixture.venue, fixture.city].filter(Boolean).join(', '),
      teams: {
        teamA: fixture.teamA.name,
        teamB: fixture.teamB.name,
        teamAShort: fixture.teamA.shortName,
        teamBShort: fixture.teamB.shortName,
        batting: fixture.teamA.name,
        bowling: fixture.teamB.name,
      },
      status: 'LIVE',
      currentInnings: 1,
      currentOver: 1,
      currentBall: 0,
      score: 0,
      wickets: 0,
      target: null,
      simulatorActive: true,
      isDemo: true,
      sourceType: 'SIMULATED',
      metadata: {
        fixtureId: fixture.fixtureId,
        competitionId: fixture.competitionId,
        competitionType: 'IPL',
        season: fixture.season,
        matchNumber: fixture.matchNumber || null,
        maxOvers: Number(maxOvers) || 20,
        oversDisplay: '0.0',
        runRate: 0,
        officialScheduledAt: fixture.startTimeUtc,
        label: SIM_SCORE_LABEL,
        disclaimer: SIM_SCORE_LABEL,
        ...(lineupA && lineupB
          ? { customLineups: { teamA: lineupA, teamB: lineupB } }
          : {}),
      },
    });
    return doc.toObject();
  }

  async claimAndStartNextFixture({
    season = this.state.season,
    allowFutureOverride = this.state.allowFutureOverride,
    maxOvers = this.state.maxOvers,
  } = {}) {
    this.assertSafeDatabaseTarget();

    // Resume an already-LIVE simulated fixture first (backend restart recovery!)
    const live = await this.findLiveFixture(season);
    if (live) {
      const match = await this.ensureMatchForFixture(live, { maxOvers });
      this.state.activeFixtureId = live.fixtureId;
      this.log(`Resumed LIVE fixture ${live.fixtureId} (${live.teamA.shortName} vs ${live.teamB.shortName})`);
      return { status: 'RESUMED', fixture: live, match };
    }

    const candidate = await this.findNextEligibleFixture({ season, allowFutureOverride });
    if (!candidate) {
      const anyFuture = await Fixture.countDocuments({
        ...buildIplFixtureQuery(season),
        status: 'UPCOMING',
      });
      if (anyFuture > 0 && !allowFutureOverride) {
        return {
          status: 'WAITING_FOR_SCHEDULED_DATE',
          message: `${anyFuture} upcoming IPL fixture(s) are scheduled in the future.`,
        };
      }
      return { status: 'NO_ELIGIBLE_FIXTURES', message: 'No eligible upcoming IPL fixtures found.' };
    }

    // Atomic state transition prevents duplicate execution across concurrent callers/instances
    const claimed = await Fixture.findOneAndUpdate(
      { _id: candidate._id, status: 'UPCOMING' },
      {
        $set: {
          status: 'LIVE',
          liveVerified: false,
          statusNote: SIM_SCORE_LABEL,
          lastSyncedAt: new Date(),
        },
      },
      { new: true }
    ).lean();

    if (!claimed) {
      return { status: 'ALREADY_CLAIMED', message: 'Fixture was claimed by another runner.' };
    }

    const match = await this.ensureMatchForFixture(claimed, { maxOvers });
    this.state.activeFixtureId = claimed.fixtureId;
    this.log(`Started fixture ${claimed.fixtureId}: ${claimed.teamA.shortName} vs ${claimed.teamB.shortName}`);
    broadcastFixtureUpdate(claimed);
    broadcastMatchStatus(match);
    broadcastTournamentEvent('match_started', { fixtureId: claimed.fixtureId, fixture: claimed });
    return { status: 'STARTED', fixture: claimed, match };
  }

  async finalizeFixture(fixture, matchDoc) {
    const balls = await Ball.find({ matchId: fixture.fixtureId }).sort({ seq: 1 }).lean();
    const scorecard = computeMatchScorecard(matchDoc, balls);
    const inn1 = scorecard.innings.find((i) => i.innings === 1) || { runs: 0, wickets: 0, oversDisplay: '0.0' };
    const inn2 = scorecard.innings.find((i) => i.innings === 2) || { runs: 0, wickets: 0, oversDisplay: '0.0' };

    let winner = null;
    let description = 'Match tied!';
    let isTie = false;
    if (inn2.runs > inn1.runs) {
      winner = fixture.teamB;
      description = `${winner.name} won by ${10 - inn2.wickets} wicket${10 - inn2.wickets === 1 ? '' : 's'} (${SIM_SCORE_LABEL})`;
    } else if (inn1.runs > inn2.runs) {
      winner = fixture.teamA;
      description = `${winner.name} won by ${inn1.runs - inn2.runs} run${inn1.runs - inn2.runs === 1 ? '' : 's'} (${SIM_SCORE_LABEL})`;
    } else {
      isTie = true;
      description = `Match tied! (${SIM_SCORE_LABEL})`;
    }

    const currentScore = {
      innings: scorecard.innings.length,
      summary: `${fixture.teamA.shortName} ${inn1.runs}/${inn1.wickets} (${inn1.oversDisplay}) | ${fixture.teamB.shortName} ${inn2.runs}/${inn2.wickets} (${inn2.oversDisplay})`,
      scores: [
        { teamId: fixture.teamA.teamId, inning: fixture.teamA.shortName, runs: inn1.runs, wickets: inn1.wickets, overs: inn1.oversDisplay },
        { teamId: fixture.teamB.teamId, inning: fixture.teamB.shortName, runs: inn2.runs, wickets: inn2.wickets, overs: inn2.oversDisplay },
      ],
      lastUpdatedAt: new Date(),
    };

    const result = {
      winnerTeamId: winner?.teamId || null,
      winnerName: winner?.name || null,
      isTie,
      isSimulated: true,
      description,
      completedAt: new Date(),
    };

    // Preserve official startTimeUtc, istDate, and venue untouched!
    const updatedFixture = await Fixture.findOneAndUpdate(
      { _id: fixture._id },
      {
        $set: {
          status: 'COMPLETED',
          statusNote: SIM_SCORE_LABEL,
          liveVerified: false,
          currentScore,
          result,
          lastSyncedAt: new Date(),
        },
      },
      { new: true }
    ).lean();

    await Match.updateOne(
      { matchId: fixture.fixtureId },
      {
        $set: {
          status: 'COMPLETED',
          simulatorActive: false,
          'metadata.result': result,
        },
      }
    );

    this.state.activeFixtureId = null;
    this.log(`Completed ${fixture.fixtureId}: ${description}`);

    const standings = await this.computePointsTable(fixture.season);
    broadcastFixtureUpdate(updatedFixture);
    broadcastMatchStatus({ matchId: fixture.fixtureId, status: 'COMPLETED', simulatorActive: false });
    broadcastTournamentEvent('match_completed', { fixtureId: fixture.fixtureId, result, currentScore });
    broadcastTournamentEvent('points_table_updated', standings);

    return { status: 'COMPLETED', fixture: updatedFixture, scorecard, standings };
  }

  async computePointsTable(season = this.state.season) {
    const completed = await Fixture.find({
      ...buildIplFixtureQuery(season),
      stage: { $not: /qualifier|eliminator|final/i },
      status: { $in: ['COMPLETED', 'ABANDONED'] },
    }).lean();

    const teams = IPL_2027_FRANCHISES.map((f) => ({
      teamId: f.teamId,
      name: f.name,
      shortName: f.shortName,
      primaryColor: f.primaryColor,
      logoUrl: null,
    }));

    return calculateIplPointsTable({ teams, fixtures: completed, season });
  }

  async stepOnce(randomFn = Math.random) {
    this.assertSafeDatabaseTarget();
    if (this.stepping) return null;
    this.stepping = true;

    try {
      let live = await this.findLiveFixture(this.state.season);
      if (!live) {
        const started = await this.claimAndStartNextFixture();
        if (started.status !== 'STARTED' && started.status !== 'RESUMED') {
          if (started.status === 'NO_ELIGIBLE_FIXTURES') {
            this.stopTimer();
            this.state.status = 'COMPLETED';
          }
          return started;
        }
        live = started.fixture;
      }

      const matchDoc = await this.ensureMatchForFixture(live, { maxOvers: this.state.maxOvers });
      const balls = await Ball.find({ matchId: live.fixtureId }).sort({ seq: 1 }).lean();
      const ctx = deriveNextDeliveryContext(matchDoc, balls);

      if (ctx.matchCompleted) {
        return this.finalizeFixture(live, matchDoc);
      }

      if (ctx.inningsTransitioned) {
        await Match.updateOne(
          { matchId: live.fixtureId },
          {
            $set: {
              currentInnings: 2,
              target: ctx.target,
              'teams.batting': ctx.battingTeam,
              'teams.bowling': ctx.bowlingTeam,
            },
          }
        );
      }

      const { ball, meta } = buildDeliveryFromOutcome({ ...ctx, matchId: live.fixtureId }, null, randomFn);
      const savedBall = await Ball.create({ ...ball, cycle: 1 });

      await Match.updateOne(
        { matchId: live.fixtureId },
        {
          $set: {
            currentInnings: ctx.innings,
            currentOver: ctx.currentOver,
            currentBall: ball.ball,
            score: meta.newTotalRuns,
            wickets: meta.newTotalWickets,
            target: ctx.target,
            'metadata.oversDisplay': meta.newOversDisplay,
            'metadata.runRate': meta.newRunRate,
          },
        }
      );

      // Keep Fixture.currentScore live in sync for the Calendar view!
      const prevScores = Array.isArray(live.currentScore?.scores) ? [...live.currentScore.scores] : [];
      const innEntry = {
        teamId: ctx.innings === 1 ? live.teamA.teamId : live.teamB.teamId,
        inning: ctx.innings === 1 ? live.teamA.shortName : live.teamB.shortName,
        runs: meta.newTotalRuns,
        wickets: meta.newTotalWickets,
        overs: meta.newOversDisplay,
      };
      if (ctx.innings === 1) prevScores[0] = innEntry;
      else prevScores[1] = innEntry;

      await Fixture.updateOne(
        { _id: live._id },
        {
          $set: {
            currentScore: {
              innings: ctx.innings,
              summary: prevScores
                .filter(Boolean)
                .map((s) => `${s.inning} ${s.runs}/${s.wickets} (${s.overs})`)
                .join(' | '),
              scores: prevScores.filter(Boolean),
              lastUpdatedAt: new Date(),
            },
          },
        }
      );

      broadcastBall(live.fixtureId, { ...savedBall.toObject(), isSimulated: true, label: SIM_SCORE_LABEL });

      if (meta.matchEnded) {
        const finalized = await this.finalizeFixture(live, matchDoc);
        if (!this.state.autoProgress) {
          this.stopTimer();
          this.state.status = 'PAUSED';
        }
        return finalized;
      }

      return { status: 'BALL', fixtureId: live.fixtureId, ball: savedBall.toObject(), meta };
    } catch (err) {
      this.state.lastError = err.message;
      this.log(`Error: ${err.message}`);
      throw err;
    } finally {
      this.stepping = false;
    }
  }

  /**
   * Simulates the current or next eligible Fixture completely ball-by-ball (for isolated testing).
   */
  async simulateSingleFixtureToCompletion(randomFn = Math.random) {
    this.assertSafeDatabaseTarget();
    const startRes = await this.claimAndStartNextFixture();
    if (startRes.status !== 'STARTED' && startRes.status !== 'RESUMED') return startRes;

    const fixture = startRes.fixture;
    const matchDoc = startRes.match;
    const existingBalls = await Ball.find({ matchId: fixture.fixtureId }).sort({ seq: 1 }).lean();
    const newBalls = [];
    let ctx = deriveNextDeliveryContext(matchDoc, existingBalls);
    let guard = 0;

    while (!ctx.matchCompleted && guard < 400) {
      guard += 1;
      if (ctx.inningsTransitioned) {
        matchDoc.currentInnings = 2;
        matchDoc.target = ctx.target;
      }
      const { ball } = buildDeliveryFromOutcome({ ...ctx, matchId: fixture.fixtureId }, null, randomFn);
      const bDoc = { ...ball, cycle: 1 };
      newBalls.push(bDoc);
      ctx = deriveNextDeliveryContext(matchDoc, [...existingBalls, ...newBalls]);
    }

    if (newBalls.length > 0) await Ball.insertMany(newBalls);
    await Match.updateOne(
      { matchId: fixture.fixtureId },
      {
        $set: {
          currentInnings: ctx.innings,
          score: ctx.totalRuns,
          wickets: ctx.totalWickets,
          target: ctx.target,
          'metadata.oversDisplay': ctx.oversDisplay,
          'metadata.runRate': Number(ctx.runRate),
        },
      }
    );

    return this.finalizeFixture(fixture, matchDoc);
  }

  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async startDevRun({
    season = '2027',
    ballIntervalMs = 1000,
    maxOvers = 20,
    allowFutureOverride = true,
    autoProgress = true,
  } = {}) {
    this.assertSafeDatabaseTarget();
    if (this.timer) return { status: 'ALREADY_RUNNING', state: this.getState() };

    const lock = await this.lockManager.acquire(RUNNER_LOCK_KEY, 60000);
    if (!lock.acquired) {
      return { status: 'SKIPPED', reason: 'Another backend instance is already running the IPL fixture runner.' };
    }
    this.lock = lock;

    this.state.season = String(season);
    this.state.ballIntervalMs = Math.max(200, Math.min(10000, Number(ballIntervalMs) || 1000));
    this.state.maxOvers = Math.max(1, Math.min(20, Number(maxOvers) || 20));
    this.state.allowFutureOverride = Boolean(allowFutureOverride);
    this.state.autoProgress = Boolean(autoProgress);
    this.state.status = 'RUNNING';
    this.state.lastError = null;
    this.log(`Dev run STARTED (season ${this.state.season}, ${this.state.ballIntervalMs}ms, ${this.state.maxOvers} ov).`);

    this.timer = setInterval(() => {
      this.stepOnce().catch((err) => {
        this.state.lastError = err.message;
        console.error('[IPL-RUNNER] Tick error:', err.message);
      });
    }, this.state.ballIntervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();

    return { status: 'RUNNING', lockBackend: lock.backend, state: this.getState() };
  }

  async pause() {
    this.stopTimer();
    this.state.status = 'PAUSED';
    this.log('Dev run PAUSED.');
    return { status: 'PAUSED', state: this.getState() };
  }

  async resume() {
    return this.startDevRun({
      season: this.state.season,
      ballIntervalMs: this.state.ballIntervalMs,
      maxOvers: this.state.maxOvers,
      allowFutureOverride: this.state.allowFutureOverride,
      autoProgress: this.state.autoProgress,
    });
  }

  async stopSafely() {
    this.stopTimer();
    if (this.lock) {
      await this.lockManager.release(RUNNER_LOCK_KEY, this.lock.token, this.lock.backend);
      this.lock = null;
    }
    this.state.status = 'STOPPED';
    this.log('Dev run STOPPED safely.');
    return { status: 'STOPPED', state: this.getState() };
  }

  getState() {
    return { ...this.state, label: SIM_SCORE_LABEL };
  }
}

const defaultRunner = new IplFixtureRunner();

module.exports = defaultRunner;
module.exports.IplFixtureRunner = IplFixtureRunner;
module.exports.SIM_SCORE_LABEL = SIM_SCORE_LABEL;
module.exports.buildIplFixtureQuery = buildIplFixtureQuery;
