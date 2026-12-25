const Match = require('../models/Match');
const Ball = require('../models/Ball');
const Prediction = require('../models/Prediction');
const WinProbability = require('../models/WinProbability');
const Fixture = require('../models/Fixture');
const env = require('../config/env');

const ALLOWED_DEMO_MATCH_IDS = new Set([
  'demo',
  'ind-aus-t20',
]);
const { DEMO_MATCH_CONFIG, SECONDARY_MATCH_CONFIG } = require('./matchData');
const { SIMULATED_LABEL, resolveDemoTeamsForNextCycle } = require('./demoTeamsService');
const { deriveNextDeliveryContext, buildDeliveryFromOutcome } = require('./scoringEngine');
const {
  calculateWinProbability,
  saveWinProbabilitySnapshot,
} = require('./winProbabilityService');

class MatchSimulator {
  constructor() {
    this.timers = new Map(); // matchId -> interval handle
    this.inFlight = new Set(); // prevent overlapping writes per matchId
    this.hooks = {
      onBall: null, // (ballObj, matchObj, meta) => void
      onBallUpdate: null, // (ballUpdateObj) => void
      onOverComplete: null, // async (matchId, innings, over) => void
      onInningsEnd: null, // async (matchObj, innings) => void
      onMatchStatus: null, // (matchObj) => void
      onMatchReset: null, // (matchId) => void
      onWinProbability: null, // (winProbPayload) => void
      enhanceCommentary: null, // async (ballDoc, context) => string | null (non-blocking)
      enqueueCommentary: null, // (item) => void (synchronous non-blocking batch enqueue)
      enhanceWinInsight: null, // async (winProbSnapshot) => string | null (non-blocking)
    };
  }

  registerHooks(hooks = {}) {
    this.hooks = { ...this.hooks, ...hooks };
  }

  buildSeedDoc(cfg, active = false) {
    return {
      matchId: cfg.matchId,
      title: cfg.title,
      format: cfg.format,
      venue: cfg.venue,
      teams: {
        teamA: cfg.teamA.name,
        teamB: cfg.teamB.name,
        teamAShort: cfg.teamA.short,
        teamBShort: cfg.teamB.short,
        batting: cfg.teamA.name,
        bowling: cfg.teamB.name,
      },
      status: active ? 'LIVE' : 'UPCOMING',
      currentInnings: 1,
      currentOver: 1,
      currentBall: 0,
      score: 0,
      wickets: 0,
      target: null,
      simulatorActive: active,
      isDemo: true,
      sourceType: 'DEMO',
      inningsSummaries: [],
      metadata: {
        maxOvers: cfg.maxOvers || 20,
        oversDisplay: '0.0',
        runRate: 0,
        lastSeq: 0,
        lastCommentary: '',
        disclaimer: SIMULATED_LABEL,
        useRealSquads: false,
        teamSources: null,
        lineups: {
          teamA: cfg.teamA,
          teamB: cfg.teamB,
        },
      },
    };
  }

  async ensureDefaultMatches() {
    let demo = await Match.findOne({ matchId: DEMO_MATCH_CONFIG.matchId });
    if (!demo) {
      demo = await Match.create(this.buildSeedDoc(DEMO_MATCH_CONFIG, true));
      console.log('[SIM] Created persistent demo match (matchId: "demo")');
    } else {
      // Preserve persisted score/seq across restarts; ensure lineups exist
      const patch = {};
      if (!demo.metadata?.lineups) {
        patch.metadata = {
          ...(demo.metadata || {}),
          maxOvers: demo.metadata?.maxOvers || DEMO_MATCH_CONFIG.maxOvers,
          lineups: {
            teamA: DEMO_MATCH_CONFIG.teamA,
            teamB: DEMO_MATCH_CONFIG.teamB,
          },
        };
      }
      if (demo.status === 'PAUSED') {
        // Respect explicit admin pause across restarts? Only set active if not paused
        console.log('[SIM] Loaded existing demo match (currently PAUSED)');
      } else {
        patch.simulatorActive = true;
        console.log(
          `[SIM] Resumed existing demo match at ${demo.score}/${demo.wickets} (${demo.metadata?.oversDisplay || '0.0'} ov)`
        );
      }
      if (Object.keys(patch).length > 0) {
        await Match.updateOne({ matchId: demo.matchId }, { $set: patch });
        demo = await Match.findOne({ matchId: demo.matchId });
      }
    }

    const secondary = await Match.findOne({ matchId: SECONDARY_MATCH_CONFIG.matchId });
    if (!secondary) {
      await Match.create(this.buildSeedDoc(SECONDARY_MATCH_CONFIG, false));
      console.log(`[SIM] Created featured match (matchId: "${SECONDARY_MATCH_CONFIG.matchId}")`);
    }

    return demo;
  }

  async init() {
    const demo = await this.ensureDefaultMatches();
    if (env.simulatorEnabled && demo.simulatorActive !== false && demo.status !== 'PAUSED') {
      this.startLoop('demo', env.simulatorIntervalMs);
    }
  }

  isRunning(matchId) {
    return this.timers.has(matchId);
  }

  isAllowedDemoMatch(matchId, matchDoc = null) {
    if (!matchId || typeof matchId !== 'string') return false;
    if (matchDoc && (matchDoc.sourceType === 'REAL' || matchDoc.isDemo === false)) {
      return false;
    }
    return ALLOWED_DEMO_MATCH_IDS.has(matchId) || matchDoc?.isDemo === true;
  }

  async assertDemoOnly(matchId, matchDoc = null) {
    const isRealFixture = await Fixture.exists({ fixtureId: matchId });
    if (isRealFixture || !this.isAllowedDemoMatch(matchId, matchDoc)) {
      throw new Error(`Simulator isolation blocked execution on real fixture "${matchId}"`);
    }
  }

  startLoop(matchId, intervalMs = env.simulatorIntervalMs) {
    if (!this.isAllowedDemoMatch(matchId)) {
      console.warn(`[SIM] Blocked startLoop on non-demo match "${matchId}"`);
      return false;
    }
    if (this.timers.has(matchId)) {
      return false; // Prevent duplicate loops
    }
    const safeInterval = Math.max(1000, Number(intervalMs) || 3000);
    const handle = setInterval(() => {
      this.simulateBall(matchId).catch((err) => {
        console.error(`[SIM] Tick error for ${matchId}:`, err.message);
      });
    }, safeInterval);
    this.timers.set(matchId, handle);
    console.log(`[SIM] Started live loop for "${matchId}" every ${safeInterval}ms`);
    return true;
  }

  stopLoop(matchId) {
    const handle = this.timers.get(matchId);
    if (!handle) return false;
    clearInterval(handle);
    this.timers.delete(matchId);
    console.log(`[SIM] Stopped live loop for "${matchId}"`);
    return true;
  }

  stopAll() {
    for (const matchId of Array.from(this.timers.keys())) {
      this.stopLoop(matchId);
    }
  }

  async archiveAndRollDemo(match) {
    const lastBall = await Ball.findOne({ matchId: 'demo' }).sort({ seq: -1 }).lean();
    const lastSeq = Math.max(match.metadata?.lastSeq || 0, lastBall?.seq || 0);
    const nextCycle = (match.cycle || match.metadata?.cycle || 1) + 1;
    const nextTeamsConfig = await resolveDemoTeamsForNextCycle(match);

    // Keep ALL balls under matchId "demo" so seq replay works across cycles; increment cycle instead!
    await Match.updateOne(
      { matchId: 'demo' },
      {
        $set: {
          cycle: nextCycle,
          title: nextTeamsConfig.title,
          status: 'LIVE',
          currentInnings: 1,
          currentOver: 1,
          currentBall: 0,
          lockedOver: { cycle: nextCycle, innings: 1, over: 0 },
          score: 0,
          wickets: 0,
          target: null,
          simulatorActive: true,
          inningsSummaries: [],
          'teams.teamA': nextTeamsConfig.teamA.name,
          'teams.teamB': nextTeamsConfig.teamB.name,
          'teams.teamAShort': nextTeamsConfig.teamA.short,
          'teams.teamBShort': nextTeamsConfig.teamB.short,
          'teams.batting': nextTeamsConfig.teamA.name,
          'teams.bowling': nextTeamsConfig.teamB.name,
          'metadata.oversDisplay': '0.0',
          'metadata.runRate': 0,
          'metadata.result': null,
          'metadata.lastSeq': lastSeq,
          'metadata.cycle': nextCycle,
          'metadata.lastCommentary': 'New demo match underway!',
          'metadata.disclaimer': SIMULATED_LABEL,
          'metadata.useRealSquads': Boolean(nextTeamsConfig.useRealSquads),
          'metadata.teamSources': nextTeamsConfig.teamSources || null,
          'metadata.fallbackReason': nextTeamsConfig.fallbackReason || null,
          'metadata.lineups': {
            teamA: nextTeamsConfig.teamA,
            teamB: nextTeamsConfig.teamB,
          },
        },
        $unset: {
          'metadata.pendingDemoTeams': '',
        },
      }
    );
    await Prediction.deleteMany({ matchId: 'demo', status: 'PENDING' });
    await WinProbability.deleteMany({ matchId: 'demo' });
    if (this.hooks.onMatchReset) {
      this.hooks.onMatchReset('demo', nextCycle);
    }
    console.log(
      `[SIM] Demo match completed and rolled into cycle ${nextCycle} (${nextTeamsConfig.title}, lastSeq=${lastSeq})`
    );
  }

  async simulateBall(matchId = 'demo', forcedOutcome = null) {
    if (this.inFlight.has(matchId)) {
      return null;
    }
    this.inFlight.add(matchId);

    try {
      let match = await Match.findOne({ matchId }).lean();
      if (!match) {
        return null;
      }

      if (!this.isAllowedDemoMatch(matchId, match)) {
        console.warn(`[SIM] Blocked simulateBall on non-demo match "${matchId}"`);
        this.stopLoop(matchId);
        return null;
      }

      if (match.status === 'COMPLETED' && !forcedOutcome) {
        if (matchId === 'demo') {
          await this.archiveAndRollDemo(match);
          // Reload and immediately deliver ball 1 of the new cycle so cadence never misses a 3s tick
          match = await Match.findOne({ matchId }).lean();
          if (!match) return null;
        } else {
          this.stopLoop(matchId);
          return null;
        }
      }

      const currentCycle = match.cycle || match.metadata?.cycle || 1;
      const existingBalls = await Ball.find(Ball.buildCycleFilter(matchId, currentCycle))
        .sort({ seq: 1 })
        .select({
          seq: 1,
          cycle: 1,
          innings: 1,
          over: 1,
          ball: 1,
          batsman: 1,
          nonStriker: 1,
          bowler: 1,
          runs: 1,
          totalBallRuns: 1,
          wickets: 1,
          dismissedPlayer: 1,
          extras: 1,
          isLegal: 1,
        })
        .lean();
      const context = {
        ...deriveNextDeliveryContext(match, existingBalls),
        matchId,
      };

      // Guarantee monotonically incrementing sequence even after a demo rollover
      const minNextSeq = (match.metadata?.lastSeq || 0) + 1;
      if (context.nextSeq < minNextSeq) {
        context.nextSeq = minNextSeq;
      }

      // If previous delivery completed innings 1, switch match to innings 2 before bowling
      if (context.matchCompleted) {
        await Match.updateOne(
          { matchId },
          {
            $set: {
              status: 'COMPLETED',
              'metadata.result': context.resultText,
            },
          }
        );
        return null;
      }

      const { ball, meta } = buildDeliveryFromOutcome(context, forcedOutcome);
      ball.cycle = currentCycle;

      // Atomically lock this over on Match BEFORE saving the first ball (race-safe prediction lock)
      await Match.updateOne(
        {
          matchId,
          $or: [
            { lockedOver: { $exists: false } },
            { 'lockedOver.cycle': { $lt: currentCycle } },
            { 'lockedOver.cycle': currentCycle, 'lockedOver.innings': { $lt: ball.innings } },
            {
              'lockedOver.cycle': currentCycle,
              'lockedOver.innings': ball.innings,
              'lockedOver.over': { $lt: ball.over },
            },
          ],
        },
        {
          $set: {
            lockedOver: { cycle: currentCycle, innings: ball.innings, over: ball.over },
          },
        }
      );

      // Persist ball FIRST before broadcasting (strict reliability rule).
      // Unique index on (matchId, seq) also guards against split-brain duplicate seqs.
      let savedDoc;
      try {
        savedDoc = await Ball.create(ball);
      } catch (err) {
        if (err && err.code === 11000) {
          console.warn(
            `[SIM] Duplicate seq ${ball.seq} skipped for match "${matchId}" (produced by another leader)`
          );
          return null;
        }
        throw err;
      }
      const savedBall = savedDoc.toObject();

      const nextStatus = meta.matchEnded
        ? 'COMPLETED'
        : meta.inningsEnded && ball.innings === 1
          ? 'LIVE'
          : 'LIVE';

      const resultText = meta.matchEnded
        ? meta.newTotalRuns >= (context.target || Infinity)
          ? `${context.battingTeam} won by ${10 - meta.newTotalWickets} wickets`
          : meta.newTotalRuns === context.target - 1
            ? 'Match tied!'
            : `${context.bowlingTeam} won by ${context.target - 1 - meta.newTotalRuns} runs`
        : null;

      const updateFields = {
        status: nextStatus,
        currentInnings: ball.innings,
        currentOver: meta.overCompleted ? ball.over + 1 : ball.over,
        currentBall: meta.overCompleted ? 0 : ball.ball,
        lockedOver: { cycle: currentCycle, innings: ball.innings, over: ball.over },
        score: meta.newTotalRuns,
        wickets: meta.newTotalWickets,
        target: context.target || null,
        'teams.batting': context.battingTeam,
        'teams.bowling': context.bowlingTeam,
        'metadata.oversDisplay': meta.newOversDisplay,
        'metadata.runRate': meta.newRunRate,
        'metadata.lastCommentary': savedBall.commentary,
        'metadata.lastSeq': savedBall.seq,
      };
      if (resultText) {
        updateFields['metadata.result'] = resultText;
      }

      const updatedMatch = await Match.findOneAndUpdate(
        { matchId },
        { $set: updateFields },
        { new: true }
      ).lean();

      const eventPayload = {
        type: 'ball',
        cycle: savedBall.cycle || currentCycle,
        seq: savedBall.seq,
        matchId: savedBall.matchId,
        innings: savedBall.innings,
        over: savedBall.over,
        ball: savedBall.ball,
        displayOver: savedBall.displayOver,
        batsman: savedBall.batsman,
        nonStriker: savedBall.nonStriker,
        bowler: savedBall.bowler,
        runs: savedBall.runs,
        totalBallRuns: savedBall.totalBallRuns,
        wickets: savedBall.wickets,
        isWicket: savedBall.wickets > 0,
        wicketType: savedBall.wicketType,
        dismissedPlayer: savedBall.dismissedPlayer,
        extras: savedBall.extras,
        isLegal: savedBall.isLegal,
        commentary: savedBall.commentary,
        aiEnhanced: false,
        timestamp: savedBall.timestamp,
        totalRuns: meta.newTotalRuns,
        totalWickets: meta.newTotalWickets,
        overs: meta.newOversDisplay,
        oversDisplay: meta.newOversDisplay,
        runRate: meta.newRunRate,
      };

      // Broadcast IMMEDIATELY so AI commentary never blocks live feed
      if (this.hooks.onBall) {
        this.hooks.onBall(eventPayload, updatedMatch, meta);
      }

      // Calculate & persist win probability using already-loaded balls + new delivery
      const winProb = calculateWinProbability(updatedMatch, [...existingBalls, savedBall]);
      const savedWinProb = await saveWinProbabilitySnapshot(winProb);
      const emitWinProb = savedWinProb || winProb;

      if (this.hooks.onWinProbability) {
        this.hooks.onWinProbability(emitWinProb);
      }

      // Enhance win insight asynchronously on major events only (wicket, 4, 6, over end, innings end)
      const isMajorEvent =
        savedBall.wickets > 0 ||
        savedBall.runs === 4 ||
        savedBall.runs === 6 ||
        meta.overCompleted ||
        meta.inningsEnded;
      if (isMajorEvent && savedWinProb && this.hooks.enhanceWinInsight) {
        this.hooks
          .enhanceWinInsight(savedWinProb)
          .then(async (aiInsight) => {
            if (!aiInsight) return;
            await WinProbability.updateOne(
              { _id: savedWinProb._id },
              { $set: { insight: aiInsight, insightSource: 'gemini-grounded' } }
            );
            if (this.hooks.onWinProbability) {
              this.hooks.onWinProbability({
                ...savedWinProb,
                insight: aiInsight,
                insightSource: 'gemini-grounded',
              });
            }
          })
          .catch(() => {});
      }

      // Score predictions asynchronously when an over completes
      if (meta.overCompleted && this.hooks.onOverComplete) {
        this.hooks
          .onOverComplete(matchId, savedBall.innings, meta.completedOverNumber)
          .catch((err) => console.error('[SIM] Over scoring error:', err.message));
      }

      // Generate AI innings summary asynchronously when innings ends
      if (meta.inningsEnded && this.hooks.onInningsEnd) {
        this.hooks
          .onInningsEnd(updatedMatch, savedBall.innings)
          .catch((err) => console.error('[SIM] Innings summary error:', err.message));
      }

      // Enhance commentary asynchronously (never blocks scoreboard / ball broadcast)
      const commentaryContext = {
        battingTeam: context.battingTeam,
        bowlingTeam: context.bowlingTeam,
        totalRuns: meta.newTotalRuns,
        totalWickets: meta.newTotalWickets,
        oversDisplay: meta.newOversDisplay,
      };
      if (this.hooks.enqueueCommentary) {
        try {
          this.hooks.enqueueCommentary({
            matchId,
            ballDocId: savedDoc._id,
            seq: savedBall.seq,
            ball: savedBall,
            context: commentaryContext,
          });
        } catch {
          // Never allow commentary enqueue failure to interrupt live scoring
        }
      } else if (this.hooks.enhanceCommentary) {
        this.hooks
          .enhanceCommentary(savedBall, commentaryContext)
          .then(async (aiLine) => {
            if (!aiLine) return;
            await Ball.updateOne(
              { _id: savedDoc._id },
              { $set: { commentary: aiLine, aiEnhanced: true } }
            );
            await Match.updateOne(
              { matchId, 'metadata.lastSeq': savedBall.seq },
              { $set: { 'metadata.lastCommentary': aiLine } }
            );
            if (this.hooks.onBallUpdate) {
              this.hooks.onBallUpdate({
                matchId,
                seq: savedBall.seq,
                commentary: aiLine,
                aiEnhanced: true,
              });
            }
          })
          .catch(() => {});
      }

      return { ball: eventPayload, match: updatedMatch };
    } finally {
      this.inFlight.delete(matchId);
    }
  }

  async setMatchActive(matchId, active) {
    const existing = await Match.findOne({ matchId }).lean();
    if (!existing) return null;
    await this.assertDemoOnly(matchId, existing);

    const status = active ? 'LIVE' : 'PAUSED';
    const match = await Match.findOneAndUpdate(
      { matchId },
      { $set: { simulatorActive: active, status } },
      { new: true }
    ).lean();
    if (!match) return null;

    if (active) {
      this.startLoop(matchId, env.simulatorIntervalMs);
    } else {
      this.stopLoop(matchId);
    }
    if (this.hooks.onMatchStatus) {
      this.hooks.onMatchStatus(match);
    }
    return match;
  }

  async resetMatch(matchId) {
    const match = await Match.findOne({ matchId }).lean();
    if (!match) return null;
    await this.assertDemoOnly(matchId, match);

    const lastBall = await Ball.findOne({ matchId }).sort({ seq: -1 }).lean();
    const lastSeq = Math.max(match.metadata?.lastSeq || 0, lastBall?.seq || 0);

    await Ball.deleteMany({ matchId });
    await Prediction.deleteMany({ matchId });
    await WinProbability.deleteMany({ matchId });

    const updated = await Match.findOneAndUpdate(
      { matchId },
      {
        $set: {
          status: match.simulatorActive ? 'LIVE' : 'UPCOMING',
          currentInnings: 1,
          currentOver: 1,
          currentBall: 0,
          lockedOver: { cycle: match.cycle || match.metadata?.cycle || 1, innings: 1, over: 0 },
          score: 0,
          wickets: 0,
          target: null,
          inningsSummaries: [],
          'teams.batting': match.teams.teamA,
          'teams.bowling': match.teams.teamB,
          'metadata.oversDisplay': '0.0',
          'metadata.runRate': 0,
          'metadata.result': null,
          'metadata.lastSeq': lastSeq,
          'metadata.lastCommentary': 'Match reset by admin.',
        },
      },
      { new: true }
    ).lean();

    if (this.hooks.onMatchReset) {
      this.hooks.onMatchReset(matchId);
    }
    if (this.hooks.onMatchStatus) {
      this.hooks.onMatchStatus(updated);
    }
    return updated;
  }
}

module.exports = new MatchSimulator();
