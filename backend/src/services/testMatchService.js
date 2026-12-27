const env = require('../config/env');
const {
  ensureSimDbConnected: ensureSharedOrSimDb,
  getSimModels,
  getSimDatabaseTargetInfo,
} = require('./iplSimDb');
const {
  TEST_COMPETITION_ID,
  TEST_FORMAT,
  TEST_LABEL,
  generateTestSchedule,
  buildTestLineupForTeam,
  computeSeriesSummaries,
} = require('./testMatchScheduler');
const {
  TEST_OVERS_PER_DAY,
  TEST_MAX_DAYS,
  DEFAULT_FOLLOW_ON_MARGIN,
  DEFAULT_DECLARATION_OVERS,
  DEFAULT_DECLARATION_RUNS,
  computeTestMatchScorecard,
  deriveNextTestContext,
  buildTestDelivery,
} = require('./testMatchEngine');
const { SyncLockManager } = require('./fixtureSyncService');
const {
  broadcastTestEvent,
  broadcastBall,
  broadcastMatchStatus,
} = require('../sockets/wsServer');

const TEST_STATE_DOC_ID = 'test-2027-sim-state';
const DEFAULT_BALL_INTERVAL_MS = 3000;
const MAX_LOGS = 80;

class TestMatchService {
  constructor() {
    this.lockManager = new SyncLockManager();
    this.timer = null;
    this.stepping = false;
    this.starting = false;
    this.lock = null;
    this.lastLockRenewAt = 0;
    this.lastBallTimestamp = null;
    this.lastError = null;
    this.safetyBlocked = false;
  }

  getDbModels() {
    const models = getSimModels();
    if (!models) {
      const info = getSimDatabaseTargetInfo();
      const msg = `Safety block: MongoDB connection "${info.db || 'unknown'}" is not ready or not allowed for Men's Test simulation writes.`;
      this.safetyBlocked = true;
      this.lastError = msg;
      throw new Error(msg);
    }
    this.safetyBlocked = false;
    return models;
  }

  async ensureSimDbConnected() {
    const connected = await ensureSharedOrSimDb({ simUri: env.iplSimMongoUri });
    this.safetyBlocked = false;
    return connected;
  }

  emit(type, payload = {}) {
    try {
      broadcastTestEvent(type, {
        ...payload,
        competitionId: TEST_COMPETITION_ID,
        format: TEST_FORMAT,
        gender: 'MEN',
        dataClassification: 'SIMULATED',
        label: TEST_LABEL,
      });
    } catch {
      // Never break simulation on broadcast error
    }
  }

  async loadStateDoc() {
    const models = getSimModels();
    if (!models) return null;
    return models.Match.findOne({ matchId: TEST_STATE_DOC_ID }).lean();
  }

  async saveState(metaPatch = {}, status = undefined, logMessage = null) {
    const { Match } = this.getDbModels();
    const existing = await this.loadStateDoc();
    const prevMeta = existing?.metadata || {};
    const nextLogs = [...(prevMeta.logs || [])];
    if (logMessage) {
      nextLogs.unshift({ at: new Date().toISOString(), message: logMessage });
      if (nextLogs.length > MAX_LOGS) nextLogs.length = MAX_LOGS;
    }

    const nextMeta = {
      ...prevMeta,
      ...metaPatch,
      logs: nextLogs,
      competitionId: TEST_COMPETITION_ID,
      format: TEST_FORMAT,
      gender: 'MEN',
      dataClassification: 'SIMULATED',
      label: TEST_LABEL,
    };

    const setDoc = {
      title: "Men's Test Cricket Series State",
      format: TEST_FORMAT,
      venue: 'Global Test Venues',
      teams: {
        teamA: 'Test Cricket',
        teamB: '2027',
        teamAShort: 'TEST',
        teamBShort: '27',
        batting: 'Test Cricket',
        bowling: '2027',
      },
      isDemo: true,
      sourceType: 'SIMULATED',
      metadata: nextMeta,
    };
    if (status) setDoc.status = status;

    await Match.updateOne({ matchId: TEST_STATE_DOC_ID }, { $set: setDoc }, { upsert: true });
    return nextMeta;
  }

  async ensureInitialized() {
    const existing = await this.loadStateDoc();
    if (existing?.metadata?.fixtures?.length === 16) {
      return existing.metadata;
    }
    const fixtures = generateTestSchedule();
    return this.saveState(
      {
        tournamentStatus: 'IDLE',
        ballIntervalMs: DEFAULT_BALL_INTERVAL_MS,
        oversPerDay: TEST_OVERS_PER_DAY,
        maxDays: TEST_MAX_DAYS,
        followOnMargin: DEFAULT_FOLLOW_ON_MARGIN,
        declarationOvers: DEFAULT_DECLARATION_OVERS,
        declarationRuns: DEFAULT_DECLARATION_RUNS,
        fixtures,
        activeMatchId: null,
      },
      'UPCOMING',
      `Initialized Men's Test Cricket schedule (${fixtures.length} Tests across 5 series).`
    );
  }

  async createLiveMatchRecord(fx, meta = {}) {
    const { Match } = this.getDbModels();
    const existing = await Match.findOne({ matchId: fx.matchId }).lean();
    if (existing) {
      return existing;
    }

    const lineupA = buildTestLineupForTeam(fx.teamA);
    const lineupB = buildTestLineupForTeam(fx.teamB);

    let doc;
    try {
      doc = await Match.create({
      matchId: fx.matchId,
      cycle: 1,
      title: `${fx.teamA.name} vs ${fx.teamB.name} (${fx.matchNumber})`,
      format: TEST_FORMAT,
      venue: `${fx.venue}, ${fx.city}`,
      teams: {
        teamA: fx.teamA.name,
        teamB: fx.teamB.name,
        teamAShort: fx.teamA.shortName,
        teamBShort: fx.teamB.shortName,
        batting: fx.teamA.name,
        bowling: fx.teamB.name,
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
        maxOvers: 999,
        oversPerDay: Number(meta.oversPerDay || TEST_OVERS_PER_DAY),
        maxDays: Number(meta.maxDays || TEST_MAX_DAYS),
        followOnMargin: Number(meta.followOnMargin ?? DEFAULT_FOLLOW_ON_MARGIN),
        declarationOvers: Number(meta.declarationOvers ?? DEFAULT_DECLARATION_OVERS),
        declarationRuns: Number(meta.declarationRuns ?? DEFAULT_DECLARATION_RUNS),
        followOn: false,
        declaredInnings: [],
        oversDisplay: '0.0',
        runRate: 0,
        competitionId: fx.seriesId,
        competitionName: fx.seriesName,
        competitionType: 'INTERNATIONAL',
        season: fx.season,
        seriesId: fx.seriesId,
        seriesName: fx.seriesName,
        matchNumber: fx.matchNumber,
        gender: 'MEN',
        dataClassification: 'SIMULATED',
        label: TEST_LABEL,
        disclaimer: TEST_LABEL,
        teamAId: fx.teamA.teamId,
        teamBId: fx.teamB.teamId,
        lineups: { teamA: lineupA, teamB: lineupB },
      },
      });
    } catch (err) {
      if (err && err.code === 11000) {
        const dup = await Match.findOne({ matchId: fx.matchId }).lean();
        if (dup) return dup;
      }
      throw err;
    }
    return doc.toObject();
  }

  async finalizeMatch(matchId, meta, outcome) {
    const { Match, Ball } = this.getDbModels();
    const fixtures = [...(meta.fixtures || [])];
    const idx = fixtures.findIndex((f) => f.matchId === matchId);
    if (idx < 0) return null;
    const fx = fixtures[idx];

    const matchDoc = await Match.findOne({ matchId }).lean();
    const balls = await Ball.find({ matchId }).sort({ seq: 1 }).lean();
    const sc = computeTestMatchScorecard(matchDoc, balls);

    const winnerTeam =
      outcome.winnerName === fx.teamA.name
        ? fx.teamA
        : outcome.winnerName === fx.teamB.name
          ? fx.teamB
          : null;

    const updatedFx = {
      ...fx,
      status: 'COMPLETED',
      currentScore: {
        summary: sc.innings.map((i) => `${i.battingTeam} ${i.scoreDisplay}`).join(' | '),
        scores: sc.innings.map((i) => ({
          innings: i.innings,
          label: i.label,
          battingTeam: i.battingTeam,
          inning: i.battingTeam,
          runs: i.runs,
          wickets: i.wickets,
          declared: i.declared,
          scoreDisplay: i.scoreDisplay,
          overs: i.oversDisplay,
          oversDisplay: i.oversDisplay,
          runRate: i.runRate,
        })),
      },
      testContext: {
        day: sc.day,
        session: sc.session,
        followOn: sc.followOn,
        declaredInnings: sc.declaredInnings,
        target: sc.target,
        lead: sc.lead,
        deficit: sc.deficit,
        statusText: outcome.description,
      },
      result: {
        resultType: outcome.resultType,
        winnerTeamId: winnerTeam?.teamId || null,
        winnerName: winnerTeam?.name || null,
        isTie: outcome.resultType === 'TIE',
        isDraw: outcome.resultType === 'DRAW',
        description: outcome.description,
        completedAt: new Date().toISOString(),
      },
    };
    fixtures[idx] = updatedFx;

    await Match.updateOne(
      { matchId },
      {
        $set: {
          status: 'COMPLETED',
          simulatorActive: false,
          'metadata.result': outcome.description,
          'metadata.followOn': sc.followOn,
          'metadata.declaredInnings': sc.declaredInnings,
        },
      }
    );

    const allDone = fixtures.every((f) => f.status === 'COMPLETED');
    const nextStatus = allDone ? 'COMPLETED' : 'RUNNING';
    const savedMeta = await this.saveState(
      { fixtures, activeMatchId: null, tournamentStatus: nextStatus },
      allDone ? 'COMPLETED' : 'LIVE',
      `${fx.seriesName} ${fx.matchNumber}: ${outcome.description}`
    );

    this.emit('match_completed', {
      matchId,
      seriesId: fx.seriesId,
      result: updatedFx.result,
      seriesSummaries: computeSeriesSummaries(fixtures),
    });
    broadcastMatchStatus({ matchId, status: 'COMPLETED', simulatorActive: false });

    if (allDone) {
      this.stopTimer();
    }
    return { fixture: updatedFx, meta: savedMeta };
  }

  async stepOnce(randomFn = Math.random, options = {}) {
    if (this.stepping) return null;
    this.stepping = true;
    try {
      if (!(await this.ensureRunnerLockStillHeld())) return null;
      let meta = await this.ensureInitialized();
      if (meta.tournamentStatus === 'COMPLETED') {
        this.stopTimer();
        return null;
      }

      const { Match, Ball } = this.getDbModels();

      if (!meta.activeMatchId) {
        const nextFx = (meta.fixtures || []).find((f) => f.status === 'SCHEDULED');
        if (!nextFx) {
          await this.saveState({ tournamentStatus: 'COMPLETED' }, 'COMPLETED', 'All Test series completed.');
          this.stopTimer();
          return null;
        }

        const claimed = await Match.findOneAndUpdate(
          {
            matchId: TEST_STATE_DOC_ID,
            $or: [{ 'metadata.activeMatchId': null }, { 'metadata.activeMatchId': { $exists: false } }],
          },
          { $set: { 'metadata.activeMatchId': nextFx.matchId } },
          { new: true }
        ).lean();
        if (!claimed) return { status: 'ALREADY_CLAIMED' };

        try {
          await this.createLiveMatchRecord(nextFx, meta);
        } catch (createErr) {
          await Match.updateOne({ matchId: TEST_STATE_DOC_ID }, { $set: { 'metadata.activeMatchId': null } });
          throw createErr;
        }

        const updatedFixtures = (meta.fixtures || []).map((f) =>
          f.matchId === nextFx.matchId
            ? { ...f, status: 'LIVE', simulationStartedAt: new Date().toISOString() }
            : f
        );
        meta = await this.saveState(
          { fixtures: updatedFixtures, activeMatchId: nextFx.matchId, tournamentStatus: 'RUNNING' },
          'LIVE',
          `${nextFx.seriesName} ${nextFx.matchNumber} STARTED: ${nextFx.teamA.name} vs ${nextFx.teamB.name}`
        );
        this.emit('match_started', { matchId: nextFx.matchId, seriesId: nextFx.seriesId });
        broadcastMatchStatus({ matchId: nextFx.matchId, status: 'LIVE', simulatorActive: true });
      }

      const matchId = meta.activeMatchId;
      const matchDoc = await Match.findOne({ matchId }).lean();
      if (!matchDoc) {
        await this.saveState({ activeMatchId: null });
        return null;
      }

      const allBalls = await Ball.find({ matchId }).sort({ seq: 1 }).lean();
      const ctx = deriveNextTestContext(matchDoc, allBalls, {
        followOnMargin: options.followOnMargin ?? meta.followOnMargin,
        oversPerDay: options.oversPerDay ?? meta.oversPerDay,
        maxDays: options.maxDays ?? meta.maxDays,
        declarationOvers: options.declarationOvers ?? meta.declarationOvers,
        declarationRuns: options.declarationRuns ?? meta.declarationRuns,
        enforceFollowOn: options.enforceFollowOn,
      });

      if (ctx.matchCompleted) {
        return this.finalizeMatch(matchId, meta, ctx.outcome);
      }

      // Persist declaration / follow-on / innings transitions atomically before saving next ball
      const metaPatch = {};
      if (ctx.followOnTriggered) metaPatch['metadata.followOn'] = true;
      if (ctx.newlyDeclared) metaPatch['metadata.declaredInnings'] = ctx.declaredInnings;
      if (ctx.inningsTransitioned || ctx.followOnTriggered || ctx.newlyDeclared) {
        await Match.updateOne(
          { matchId },
          {
            $set: {
              currentInnings: ctx.innings,
              target: ctx.target,
              'teams.batting': ctx.battingTeam,
              'teams.bowling': ctx.bowlingTeam,
              ...metaPatch,
            },
          }
        );
      }

      const { ball, meta: ballMeta } = buildTestDelivery({ ...ctx, matchId }, randomFn);
      let savedBall;
      try {
        savedBall = await Ball.create({ ...ball, cycle: 1 });
      } catch (dupErr) {
        if (dupErr && dupErr.code === 11000) return null;
        throw dupErr;
      }
      this.lastBallTimestamp = new Date().toISOString();
      this.lastError = null;

      await Match.updateOne(
        { matchId },
        {
          $set: {
            currentInnings: ctx.innings,
            currentOver: ctx.currentOver,
            currentBall: ball.ball,
            score: ballMeta.newTotalRuns,
            wickets: ballMeta.newTotalWickets,
            target: ctx.target,
            'metadata.oversDisplay': ballMeta.newOversDisplay,
            'metadata.runRate': ballMeta.newRunRate,
            'metadata.lastCommentary': savedBall.commentary,
            'metadata.lastSeq': savedBall.seq,
          },
        }
      );

      this.emit('ball', {
        matchId,
        seq: savedBall.seq,
        innings: savedBall.innings,
        displayOver: savedBall.displayOver,
        score: ballMeta.newTotalRuns,
        totalWickets: ballMeta.newTotalWickets,
        day: ctx.daySession?.day || 1,
        session: ctx.daySession?.session || 'Morning Session',
      });

      broadcastBall(matchId, {
        ...savedBall.toObject(),
        cycle: 1,
        totalRuns: ballMeta.newTotalRuns,
        totalWickets: ballMeta.newTotalWickets,
        oversDisplay: ballMeta.newOversDisplay,
        runRate: ballMeta.newRunRate,
        isWicket: savedBall.wickets > 0,
        isSimulated: true,
        label: TEST_LABEL,
      });

      return savedBall;
    } catch (err) {
      this.lastError = err.message;
      throw err;
    } finally {
      this.stepping = false;
    }
  }

  scheduleTimer(intervalMs) {
    this.stopTimer();
    this.timer = setInterval(() => {
      this.stepOnce().catch((err) => {
        this.lastError = err.message;
        console.warn('[TEST-SIM] Tick error:', err.message);
      });
    }, intervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async releaseLock() {
    const activeLock = this.lock;
    this.lock = null;
    this.lastLockRenewAt = 0;
    if (activeLock) {
      await this.lockManager.release('krikbuzz:lock:test2027-sim:runner', activeLock.token, activeLock.backend);
    }
  }

  async stopAndReleaseLock() {
    this.stopTimer();
    await this.releaseLock();
  }

  async ensureRunnerLockStillHeld() {
    if (!this.lock) return true;
    const now = Date.now();
    if (now - this.lastLockRenewAt < 15000) return true;
    const ok = await this.lockManager.renew(
      'krikbuzz:lock:test2027-sim:runner',
      this.lock.token,
      60000,
      this.lock.backend
    );
    if (!ok) {
      console.warn('[TEST-SIM] Lost runner lock; stopping local timer.');
      this.stopTimer();
      this.lock = null;
      this.lastLockRenewAt = 0;
      return false;
    }
    this.lastLockRenewAt = now;
    return true;
  }

  async startTournament({
    ballIntervalMs,
    minIntervalMs = 200,
    declarationOvers,
    declarationRuns,
    oversPerDay,
    maxDays,
    followOnMargin,
  } = {}) {
    if (this.starting || this.timer) return { status: 'ALREADY_RUNNING' };
    this.starting = true;
    let acquiredLock = null;
    try {
      if (process.env.NODE_ENV === 'production' && process.env.IPL_SIM_ALLOW_PROD !== 'true') {
        return {
          status: 'BLOCKED_IN_PROD',
          message:
            "Men's Test simulation is blocked in production unless IPL_SIM_ALLOW_PROD=true with a separate isolated simulation database.",
        };
      }
      await this.ensureSimDbConnected();
      this.getDbModels();
      if (this.timer) return { status: 'ALREADY_RUNNING' };

      const lock = await this.lockManager.acquire('krikbuzz:lock:test2027-sim:runner', 60000);
      if (!lock.acquired) return { status: 'SKIPPED', reason: 'Another instance is running Test sim.' };
      acquiredLock = lock;
      this.lock = lock;
      this.lastLockRenewAt = Date.now();

      const meta = await this.ensureInitialized();
      if (meta.tournamentStatus === 'COMPLETED') {
        await this.releaseLock();
        acquiredLock = null;
        return { status: 'COMPLETED' };
      }

      const intervalMs = Math.max(minIntervalMs, Math.min(10000, Number(ballIntervalMs || meta.ballIntervalMs) || DEFAULT_BALL_INTERVAL_MS));
      const patch = {
        tournamentStatus: 'RUNNING',
        ballIntervalMs: intervalMs,
      };
      if (declarationOvers !== undefined) patch.declarationOvers = Number(declarationOvers);
      if (declarationRuns !== undefined) patch.declarationRuns = Number(declarationRuns);
      if (oversPerDay !== undefined) patch.oversPerDay = Number(oversPerDay);
      if (maxDays !== undefined) patch.maxDays = Number(maxDays);
      if (followOnMargin !== undefined) patch.followOnMargin = Number(followOnMargin);

      await this.saveState(
        patch,
        'LIVE',
        `Men's Test Cricket simulation STARTED (${intervalMs}ms/ball).`
      );
      this.scheduleTimer(intervalMs);
      setImmediate(() => {
        this.stepOnce().catch((err) => {
          this.lastError = err.message;
        });
      });
      this.emit('tournament_status', { status: 'RUNNING', ballIntervalMs: intervalMs });
      acquiredLock = null;
      return { status: 'RUNNING', ballIntervalMs: intervalMs, lockBackend: lock.backend };
    } finally {
      this.starting = false;
      if (acquiredLock) {
        this.lock = null;
        this.lastLockRenewAt = 0;
        await this.lockManager.release('krikbuzz:lock:test2027-sim:runner', acquiredLock.token, acquiredLock.backend);
      }
    }
  }

  async pauseSimulation() {
    this.stopTimer();
    if (this.lock) {
      await this.lockManager.release('krikbuzz:lock:test2027-sim:runner', this.lock.token, this.lock.backend);
      this.lock = null;
    }
    await this.saveState({ tournamentStatus: 'PAUSED' }, 'PAUSED', "Men's Test Cricket simulation PAUSED.");
    this.emit('tournament_status', { status: 'PAUSED' });
    return { status: 'PAUSED' };
  }

  buildLiveDetail(liveMatch, liveBalls = [], activeFx = null) {
    const sc = computeTestMatchScorecard(liveMatch, liveBalls);
    const activeInn =
      sc.innings.find((i) => i.innings === (liveMatch.currentInnings || 1)) ||
      sc.innings[sc.innings.length - 1] ||
      null;
    const lastBall = liveBalls[liveBalls.length - 1] || null;
    const currentBatters = activeInn ? activeInn.batting.filter((b) => !b.isOut).slice(-2) : [];
    const currentBowler = activeInn && lastBall ? activeInn.bowling.find((bw) => bw.name === lastBall.bowler) || null : null;

    return {
      matchId: liveMatch.matchId,
      seriesId: activeFx?.seriesId || liveMatch.metadata?.seriesId || '',
      seriesName: activeFx?.seriesName || liveMatch.metadata?.seriesName || "Men's Test Series",
      matchNumber: activeFx?.matchNumber || liveMatch.metadata?.matchNumber || 'Test',
      title: liveMatch.title,
      venue: liveMatch.venue,
      format: TEST_FORMAT,
      gender: 'MEN',
      status: liveMatch.status,
      teamA: activeFx?.teamA || { name: liveMatch.teams?.teamA, shortName: liveMatch.teams?.teamAShort },
      teamB: activeFx?.teamB || { name: liveMatch.teams?.teamB, shortName: liveMatch.teams?.teamBShort },
      currentInnings: liveMatch.currentInnings || 1,
      day: sc.day,
      session: sc.session,
      followOn: sc.followOn,
      declaredInnings: sc.declaredInnings,
      lead: sc.lead,
      deficit: sc.deficit,
      target: sc.target,
      statusText: sc.statusText,
      teamTotals: sc.teamTotals,
      currentScore: {
        scores: sc.innings.map((i) => ({
          innings: i.innings,
          label: i.label,
          battingTeam: i.battingTeam,
          inning: i.battingTeam,
          runs: i.runs,
          wickets: i.wickets,
          declared: i.declared,
          scoreDisplay: i.scoreDisplay,
          overs: i.oversDisplay,
          oversDisplay: i.oversDisplay,
          runRate: i.runRate,
        })),
      },
      testContext: {
        day: sc.day,
        session: sc.session,
        followOn: sc.followOn,
        declaredInnings: sc.declaredInnings,
        target: sc.target,
        lead: sc.lead,
        deficit: sc.deficit,
        statusText: sc.statusText,
        currentBatters,
        currentBowler,
      },
      innings: sc.innings,
      currentBatters,
      currentBowler,
      recentBalls: liveBalls.slice(-12).reverse(),
      lastCommentary: lastBall?.commentary || '',
      totalBalls: liveBalls.length,
    };
  }

  async getOverview() {
    const doc = await this.loadStateDoc();
    const models = getSimModels();
    const dbTarget = getSimDatabaseTargetInfo();
    const isSafetyBlocked = !models || !dbTarget.safe || this.safetyBlocked;

    if (!doc?.metadata?.fixtures?.length) {
      const fixtures = generateTestSchedule();
      return {
        competitionId: TEST_COMPETITION_ID,
        competitionName: "Men's International Test Cricket",
        format: TEST_FORMAT,
        gender: 'MEN',
        dataClassification: 'SIMULATED',
        label: TEST_LABEL,
        initialized: false,
        tournamentStatus: isSafetyBlocked ? 'SAFETY_BLOCKED' : 'IDLE',
        databaseTarget: dbTarget,
        schedulerHealth: { running: false, safetyBlocked: isSafetyBlocked, lastError: this.lastError },
        progress: { totalMatches: fixtures.length, completedMatches: 0, liveMatches: 0, totalSeries: 5 },
        series: computeSeriesSummaries(fixtures),
        liveMatchDetail: null,
        nextMatch: fixtures[0],
        recentResults: [],
      };
    }

    const meta = doc.metadata;
    const fixtures = meta.fixtures || [];
    const { Match, Ball } = models;
    const liveMatch = meta.activeMatchId ? await Match.findOne({ matchId: meta.activeMatchId }).lean() : null;
    let liveMatchDetail = null;
    if (liveMatch) {
      const liveBalls = await Ball.find({ matchId: liveMatch.matchId }).sort({ seq: 1 }).lean();
      const activeFx = fixtures.find((f) => f.matchId === liveMatch.matchId) || null;
      liveMatchDetail = this.buildLiveDetail(liveMatch, liveBalls, activeFx);
    }

    const completed = fixtures.filter((f) => f.status === 'COMPLETED');
    const nextMatch = fixtures.find((f) => f.status === 'SCHEDULED') || null;
    const series = computeSeriesSummaries(fixtures);

    return {
      competitionId: TEST_COMPETITION_ID,
      competitionName: "Men's International Test Cricket",
      format: TEST_FORMAT,
      gender: 'MEN',
      dataClassification: 'SIMULATED',
      label: TEST_LABEL,
      initialized: true,
      tournamentStatus: meta.tournamentStatus || 'IDLE',
      databaseTarget: dbTarget,
      schedulerHealth: {
        running: Boolean(this.timer),
        status: meta.tournamentStatus || 'IDLE',
        safetyBlocked: isSafetyBlocked,
        currentMatchId: meta.activeMatchId || null,
        lastBallTimestamp: this.lastBallTimestamp,
        lastError: this.lastError,
        ballIntervalMs: meta.ballIntervalMs || DEFAULT_BALL_INTERVAL_MS,
      },
      progress: {
        totalMatches: fixtures.length,
        completedMatches: completed.length,
        liveMatches: liveMatchDetail ? 1 : 0,
        totalSeries: series.length,
      },
      series,
      liveMatchDetail,
      nextMatch,
      recentResults: completed.slice(-6).reverse(),
      logs: meta.logs || [],
    };
  }

  async getFixtures({ seriesId = '', status = '' } = {}) {
    const doc = await this.loadStateDoc();
    let list = doc?.metadata?.fixtures?.length ? doc.metadata.fixtures : generateTestSchedule();
    if (seriesId && seriesId !== 'all') {
      list = list.filter((f) => f.seriesId === seriesId);
    }
    if (status && status !== 'all') {
      const s = String(status).toUpperCase();
      if (s === 'UPCOMING') list = list.filter((f) => f.status === 'SCHEDULED');
      else list = list.filter((f) => f.status === s);
    }
    return {
      competitionId: TEST_COMPETITION_ID,
      format: TEST_FORMAT,
      dataClassification: 'SIMULATED',
      label: TEST_LABEL,
      total: list.length,
      series: computeSeriesSummaries(doc?.metadata?.fixtures?.length ? doc.metadata.fixtures : generateTestSchedule()),
      fixtures: list,
    };
  }

  async getMatchDetail(matchId) {
    const models = getSimModels();
    if (!models) return null;
    const match = await models.Match.findOne({ matchId }).lean();
    if (!match) return null;
    const balls = await models.Ball.find({ matchId }).sort({ seq: 1 }).lean();
    const doc = await this.loadStateDoc();
    const activeFx = doc?.metadata?.fixtures?.find((f) => f.matchId === matchId) || null;
    return this.buildLiveDetail(match, balls, activeFx);
  }
}

const defaultService = new TestMatchService();

module.exports = defaultService;
module.exports.TestMatchService = TestMatchService;
module.exports.TEST_STATE_DOC_ID = TEST_STATE_DOC_ID;
