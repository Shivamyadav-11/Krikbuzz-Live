const env = require('../config/env');
const {
  ensureSimDbConnected: ensureSharedOrSimDb,
  getSimModels,
  getSimDatabaseTargetInfo,
} = require('./iplSimDb');
const {
  CWC_COMPETITION_ID,
  CWC_COMPETITION_NAME,
  CWC_SEASON,
  CWC_FORMAT,
  CWC_MAX_OVERS,
  CWC_POWERPLAY_OVERS,
  CWC_MAX_OVERS_PER_BOWLER,
  CWC_LABEL,
  SUPER_SERIES_TEAMS,
  GROUP_A_TEAMS,
  GROUP_B_TEAMS,
  ALLOWED_GROUP_TEAM_IDS,
  generateCwc2027Schedule,
  sortCwcFixtures,
  calculateStandings,
  resolveSuper7Qualifiers,
  buildT20LineupForTeam,
  validateCwcFixture,
  isFixtureAllowedInPublicView,
} = require('./cwc2027Scheduler');
const {
  deriveNextDeliveryContext,
  buildDeliveryFromOutcome,
  computeMatchScorecard,
} = require('./scoringEngine');
const { SyncLockManager } = require('./fixtureSyncService');
const {
  broadcastCwcEvent,
  broadcastBall,
  broadcastMatchStatus,
  broadcastLeaderboard,
} = require('../sockets/wsServer');
const { scoreOverPredictions } = require('./predictionService');

const CWC_STATE_DOC_ID = 'cwc-2027-sim-state';
const DEFAULT_BALL_INTERVAL_MS = 3000;
const MAX_LOGS = 80;

class Cwc2027Service {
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
      const msg = `Safety block: MongoDB connection "${info.db || 'unknown'}" is not ready or not allowed for CWC 2027 simulation writes.`;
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
      broadcastCwcEvent(type, {
        ...payload,
        competitionId: CWC_COMPETITION_ID,
        dataClassification: 'SIMULATED',
        label: CWC_LABEL,
      });
    } catch {
      // Never break simulation on broadcast error
    }
  }

  async loadStateDoc() {
    const models = getSimModels();
    if (!models) return null;
    return models.Match.findOne({ matchId: CWC_STATE_DOC_ID }).lean();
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
      competitionId: CWC_COMPETITION_ID,
      season: CWC_SEASON,
      format: CWC_FORMAT,
      dataClassification: 'SIMULATED',
      label: CWC_LABEL,
    };

    const setDoc = {
      title: `${CWC_COMPETITION_NAME} State`,
      format: CWC_FORMAT,
      venue: 'South Africa / Zimbabwe / Namibia',
      teams: {
        teamA: 'ICC CWC',
        teamB: '2027',
        teamAShort: 'CWC',
        teamBShort: '27',
        batting: 'ICC CWC',
        bowling: '2027',
      },
      isDemo: true,
      sourceType: 'SIMULATED',
      metadata: nextMeta,
    };
    if (status) setDoc.status = status;

    await Match.updateOne({ matchId: CWC_STATE_DOC_ID }, { $set: setDoc }, { upsert: true });
    return nextMeta;
  }

  async ensureInitialized() {
    const existing = await this.loadStateDoc();
    const existingFixtures = existing?.metadata?.fixtures || [];
    const hasOutOfGroupOrLegacy = existingFixtures.some(
      (f) =>
        f.stage === 'Super Series' ||
        /^cwc-ss-|^cwc-qual-/i.test(String(f.teamA?.teamId || '')) ||
        /^cwc-ss-|^cwc-qual-/i.test(String(f.teamB?.teamId || '')) ||
        (f.stage === 'Group Stage' &&
          (!ALLOWED_GROUP_TEAM_IDS.has(f.teamA?.teamId) || !ALLOWED_GROUP_TEAM_IDS.has(f.teamB?.teamId)))
    );
    const hasLegacyFormat =
      existing?.metadata?.format !== CWC_FORMAT ||
      Number(existing?.metadata?.maxOvers || 0) > CWC_MAX_OVERS ||
      existingFixtures.some((f) => f.format !== CWC_FORMAT);
    const hasSynchronizedFormat =
      existingFixtures.length === 54 &&
      existingFixtures.filter((f) => f.stage === 'Group Stage' && f.group === 'Group A').length === 15 &&
      existingFixtures.filter((f) => f.stage === 'Group Stage' && f.group === 'Group B').length === 15 &&
      !hasOutOfGroupOrLegacy &&
      !hasLegacyFormat;

    if (hasSynchronizedFormat) {
      return existing.metadata;
    }

    // Preserve ALL historical Match & Ball database records untouched!
    // Only stop simulatorActive on any previously running legacy/ODI match doc
    // and initialize fresh 20-over T20 fixtures with non-colliding IDs.
    const { Match } = this.getDbModels();
    const prevActiveId = existing?.metadata?.activeMatchId;
    if (prevActiveId) {
      await Match.updateOne(
        { matchId: prevActiveId },
        { $set: { simulatorActive: false } }
      );
    }

    const fixtures = generateCwc2027Schedule();
    const archivedCount = existingFixtures.filter(
      (f) => f.stage === 'Super Series' || f.format !== CWC_FORMAT || f.status === 'COMPLETED' || f.status === 'LIVE'
    ).length;
    return this.saveState(
      {
        tournamentStatus: existing?.metadata?.tournamentStatus === 'RUNNING' ? 'RUNNING' : 'IDLE',
        ballIntervalMs: existing?.metadata?.ballIntervalMs || DEFAULT_BALL_INTERVAL_MS,
        maxOvers: CWC_MAX_OVERS,
        allowFutureOverride: true,
        autoProgress: true,
        fixtures,
        archivedLegacyFixturesCount:
          (existing?.metadata?.archivedLegacyFixturesCount || 0) + archivedCount,
        activeMatchId: null,
        superSeriesWinner: null,
        groupATeams: GROUP_A_TEAMS,
        groupBTeams: GROUP_B_TEAMS,
        super7Teams: [],
        champion: null,
        runnerUp: null,
      },
      existing?.metadata?.tournamentStatus === 'RUNNING' ? 'LIVE' : 'UPCOMING',
      `Initialized Men's T20 World Cup (${fixtures.length} T20 matches, ${CWC_MAX_OVERS} overs/innings, 4 overs/bowler). Legacy records preserved in DB.`
    );
  }

  computeAllStandings(meta, maxOvers = CWC_MAX_OVERS) {
    const groupATeams = GROUP_A_TEAMS;
    const groupBTeams = GROUP_B_TEAMS;
    const super7Teams = Array.isArray(meta?.super7Teams) ? meta.super7Teams : [];

    const fixtures = (meta?.fixtures || []).filter((f) =>
      isFixtureAllowedInPublicView(f, { groupATeams, groupBTeams })
    );
    const gaFixtures = fixtures.filter((f) => f.stage === 'Group Stage' && f.group === 'Group A');
    const gbFixtures = fixtures.filter((f) => f.stage === 'Group Stage' && f.group === 'Group B');
    const s7Fixtures = fixtures.filter((f) => f.stage === 'Super 7');

    return {
      superSeries: [],
      groupA: calculateStandings(groupATeams, gaFixtures, maxOvers),
      groupB: calculateStandings(groupBTeams, gbFixtures, maxOvers),
      super7: super7Teams.length > 0 ? calculateStandings(super7Teams, s7Fixtures, maxOvers) : [],
    };
  }

  /**
   * Automatically resolves downstream conditional slots as soon as each round completes:
   * - Group Stage complete -> Top 3 Group A + Top 3 Group B + best 4th -> seeds Super 7 (21 matches).
   * - Super 7 complete -> 1st vs 4th (SF1), 2nd vs 3rd (SF2).
   * - Semi-Finals complete -> Final.
   */
  advanceProgression(meta) {
    const fixtures = [...(meta.fixtures || [])];
    const maxOvers = meta.maxOvers || CWC_MAX_OVERS;
    let changed = false;
    let patch = {};
    const logLines = [];

    // 1. Group Stage -> Super 7 (fresh points, no carry-over)
    const groupMatches = fixtures.filter((f) => f.stage === 'Group Stage');
    if (
      groupMatches.length === 30 &&
      groupMatches.every((f) => f.status === 'COMPLETED' || f.status === 'ABANDONED') &&
      (!meta.super7Teams || meta.super7Teams.length === 0)
    ) {
      const standings = this.computeAllStandings({ ...meta, fixtures, ...patch }, maxOvers);
      const qualified = resolveSuper7Qualifiers(standings.groupA, standings.groupB);
      if (qualified.length === 7) {
        const slotMap = new Map();
        qualified.forEach((t, idx) => slotMap.set(`cwc-s7-${idx + 1}`, t));
        for (let i = 0; i < fixtures.length; i += 1) {
          if (fixtures[i].stage === 'Super 7' && fixtures[i].status === 'WAITING_QUALIFICATION') {
            const teamA = slotMap.get(fixtures[i].slotA) || fixtures[i].teamA;
            const teamB = slotMap.get(fixtures[i].slotB) || fixtures[i].teamB;
            fixtures[i] = { ...fixtures[i], teamA, teamB, status: 'SCHEDULED' };
          }
        }
        patch.super7Teams = qualified;
        logLines.push(`Super 7 qualified: ${qualified.map((t) => t.shortName).join(', ')}.`);
        changed = true;
      }
    }

    // 3. Super 7 -> Semi-Finals (1v4, 2v3)
    const s7Matches = fixtures.filter((f) => f.stage === 'Super 7');
    const sf1Idx = fixtures.findIndex((f) => f.stage === 'Semi-Final 1');
    const sf2Idx = fixtures.findIndex((f) => f.stage === 'Semi-Final 2');
    if (
      s7Matches.length === 21 &&
      s7Matches.every((f) => f.status === 'COMPLETED' || f.status === 'ABANDONED') &&
      sf1Idx >= 0 &&
      fixtures[sf1Idx].status === 'WAITING_QUALIFICATION'
    ) {
      const s7Table = calculateStandings(meta.super7Teams || [], s7Matches, maxOvers);
      if (s7Table.length >= 4) {
        const ref = (r) => ({ teamId: r.teamId, name: r.name, shortName: r.shortName, flagCode: r.flagCode || null, logoUrl: r.logoUrl || null, isPlaceholder: Boolean(r.isPlaceholder) });
        fixtures[sf1Idx] = { ...fixtures[sf1Idx], teamA: ref(s7Table[0]), teamB: ref(s7Table[3]), status: 'SCHEDULED' };
        fixtures[sf2Idx] = { ...fixtures[sf2Idx], teamA: ref(s7Table[1]), teamB: ref(s7Table[2]), status: 'SCHEDULED' };
        logLines.push(`Semi-Finals set: SF1 (${s7Table[0].shortName} vs ${s7Table[3].shortName}), SF2 (${s7Table[1].shortName} vs ${s7Table[2].shortName}).`);
        changed = true;
      }
    }

    // 4. Semi-Finals -> Final
    const finIdx = fixtures.findIndex((f) => f.stage === 'Final');
    if (
      sf1Idx >= 0 &&
      sf2Idx >= 0 &&
      finIdx >= 0 &&
      fixtures[sf1Idx].status === 'COMPLETED' &&
      fixtures[sf2Idx].status === 'COMPLETED' &&
      fixtures[finIdx].status === 'WAITING_QUALIFICATION'
    ) {
      const w1Id = fixtures[sf1Idx].result?.winnerTeamId;
      const w2Id = fixtures[sf2Idx].result?.winnerTeamId;
      const teamA = w1Id === fixtures[sf1Idx].teamA.teamId ? fixtures[sf1Idx].teamA : fixtures[sf1Idx].teamB;
      const teamB = w2Id === fixtures[sf2Idx].teamA.teamId ? fixtures[sf2Idx].teamA : fixtures[sf2Idx].teamB;
      fixtures[finIdx] = { ...fixtures[finIdx], teamA, teamB, status: 'SCHEDULED' };
      logLines.push(`Final set: ${teamA.name} vs ${teamB.name}.`);
      changed = true;
    }

    if (changed) {
      patch.fixtures = fixtures;
    }
    return { changed, patch, logMessage: logLines.join(' ') || null };
  }

  runSuperOver(fx, randomFn = Math.random) {
    const lineupA = buildT20LineupForTeam(fx.teamA);
    const lineupB = buildT20LineupForTeam(fx.teamB);
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const mockMatch = {
        matchId: `${fx.matchId}-so-${attempt}`,
        teams: { teamA: fx.teamA.name, teamB: fx.teamB.name },
        currentInnings: 1,
        metadata: { maxOvers: 1, lineups: { teamA: lineupA, teamB: lineupB } },
      };
      const balls = [];
      let ctx = deriveNextDeliveryContext(mockMatch, balls);
      let guard = 0;
      while (!ctx.matchCompleted && guard < 40) {
        guard += 1;
        if (ctx.innings === 2 && mockMatch.currentInnings === 1) {
          mockMatch.currentInnings = 2;
          mockMatch.target = ctx.target;
        }
        const { ball } = buildDeliveryFromOutcome(ctx, null, randomFn);
        balls.push(ball);
        ctx = deriveNextDeliveryContext(mockMatch, balls);
      }
      const sc = computeMatchScorecard(mockMatch, balls);
      const r1 = sc.innings.find((i) => i.innings === 1)?.runs || 0;
      const r2 = sc.innings.find((i) => i.innings === 2)?.runs || 0;
      if (r1 !== r2) {
        return {
          winnerTeamId: r1 > r2 ? fx.teamA.teamId : fx.teamB.teamId,
          summary: `Super Over: ${fx.teamA.shortName} ${r1} vs ${fx.teamB.shortName} ${r2}`,
        };
      }
    }
    return { winnerTeamId: fx.teamA.teamId, summary: 'Super Over tie-break resolved' };
  }

  async createLiveMatchRecord(fx, maxOvers = CWC_MAX_OVERS) {
    const { Match } = this.getDbModels();
    const existing = await Match.findOne({ matchId: fx.matchId }).lean();
    if (existing) {
      return existing;
    }

    const safeMaxOvers = Math.max(1, Math.min(CWC_MAX_OVERS, Number(maxOvers) || CWC_MAX_OVERS));
    const lineupA = buildT20LineupForTeam(fx.teamA);
    const lineupB = buildT20LineupForTeam(fx.teamB);

    let doc;
    try {
      doc = await Match.create({
      matchId: fx.matchId,
      cycle: 1,
      title: `${fx.teamA.name} vs ${fx.teamB.name}`,
      format: CWC_FORMAT,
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
        maxOvers: safeMaxOvers,
        powerplayOvers: Math.min(CWC_POWERPLAY_OVERS, safeMaxOvers),
        maxOversPerBowler: Math.min(CWC_MAX_OVERS_PER_BOWLER, safeMaxOvers),
        oversDisplay: '0.0',
        runRate: 0,
        competitionId: CWC_COMPETITION_ID,
        competitionName: CWC_COMPETITION_NAME,
        competitionType: 'INTERNATIONAL',
        season: CWC_SEASON,
        stage: fx.stage,
        group: fx.group,
        matchNumber: fx.matchNumber,
        dataClassification: 'SIMULATED',
        label: CWC_LABEL,
        disclaimer: CWC_LABEL,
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

  async finalizeMatch(matchId, meta, randomFn = Math.random) {
    const { Match, Ball } = this.getDbModels();
    const fixtures = [...(meta.fixtures || [])];
    const idx = fixtures.findIndex((f) => f.matchId === matchId);
    if (idx < 0) return null;
    const fx = fixtures[idx];

    const matchDoc = await Match.findOne({ matchId }).lean();
    const balls = await Ball.find({ matchId }).sort({ seq: 1 }).lean();
    const scorecard = computeMatchScorecard(matchDoc, balls);
    const inn1 = scorecard.innings.find((i) => i.innings === 1) || { runs: 0, wickets: 0, oversDisplay: '0.0' };
    const inn2 = scorecard.innings.find((i) => i.innings === 2) || { runs: 0, wickets: 0, oversDisplay: '0.0' };

    const isKnockout = ['Semi-Final 1', 'Semi-Final 2', 'Final'].includes(fx.stage);
    let winner = null;
    let isTie = false;
    let description = '';
    let superOverSummary = null;

    if (inn1.runs > inn2.runs) {
      winner = fx.teamA;
      description = `${fx.teamA.name} won by ${inn1.runs - inn2.runs} runs`;
    } else if (inn2.runs > inn1.runs) {
      winner = fx.teamB;
      description = `${fx.teamB.name} won by ${Math.max(0, 10 - inn2.wickets)} wickets`;
    } else if (isKnockout) {
      const so = this.runSuperOver(fx, randomFn);
      winner = so.winnerTeamId === fx.teamA.teamId ? fx.teamA : fx.teamB;
      superOverSummary = so.summary;
      description = `${winner.name} won via Super Over (${so.summary})`;
    } else {
      isTie = true;
      description = 'Match tied (1 point each)';
    }

    const updatedFx = {
      ...fx,
      status: 'COMPLETED',
      currentScore: {
        summary: `${fx.teamA.shortName} ${inn1.runs}/${inn1.wickets} (${inn1.oversDisplay}) | ${fx.teamB.shortName} ${inn2.runs}/${inn2.wickets} (${inn2.oversDisplay})`,
        scores: [
          { teamId: fx.teamA.teamId, battingTeam: fx.teamA.name, inning: fx.teamA.shortName, runs: inn1.runs, wickets: inn1.wickets, overs: inn1.oversDisplay },
          { teamId: fx.teamB.teamId, battingTeam: fx.teamB.name, inning: fx.teamB.shortName, runs: inn2.runs, wickets: inn2.wickets, overs: inn2.oversDisplay },
        ],
      },
      result: {
        winnerTeamId: winner?.teamId || null,
        winnerName: winner?.name || null,
        isTie,
        noResult: false,
        description,
        superOverSummary,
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
          'metadata.result': description,
          'metadata.superOverSummary': superOverSummary,
        },
      }
    );

    let tournamentStatus = meta.tournamentStatus || 'RUNNING';
    let champion = meta.champion || null;
    let runnerUp = meta.runnerUp || null;
    if (fx.stage === 'Final' && winner) {
      champion = winner;
      runnerUp = winner.teamId === fx.teamA.teamId ? fx.teamB : fx.teamA;
      tournamentStatus = 'COMPLETED';
    }

    const prog = this.advanceProgression({ ...meta, fixtures });
    const nextFixtures = prog.changed ? prog.patch.fixtures : fixtures;
    const savedMeta = await this.saveState(
      {
        ...prog.patch,
        fixtures: nextFixtures,
        activeMatchId: null,
        champion,
        runnerUp,
        tournamentStatus,
      },
      tournamentStatus === 'COMPLETED' ? 'COMPLETED' : 'LIVE',
      `Match ${fx.matchNumber} (${fx.stage}): ${description}${prog.logMessage ? ` — ${prog.logMessage}` : ''}`
    );

    this.emit('match_completed', { matchId, stage: fx.stage, result: updatedFx.result });
    broadcastMatchStatus({ matchId, status: 'COMPLETED', simulatorActive: false });
    this.emit('standings_updated', { standings: this.computeAllStandings(savedMeta, savedMeta.maxOvers) });

    if (tournamentStatus === 'COMPLETED' && champion) {
      this.stopTimer();
      this.emit('champion_declared', { champion, runnerUp });
    }
    return { fixture: updatedFx, meta: savedMeta };
  }

  async stepOnce(randomFn = Math.random) {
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
        const sorted = sortCwcFixtures(meta.fixtures || []);
        const seenGroupPairs = new Set();
        let nextFx = null;
        for (const candidate of sorted) {
          if (candidate.status !== 'SCHEDULED') continue;
          const check = validateCwcFixture(candidate, {
            groupATeams: GROUP_A_TEAMS,
            groupBTeams: GROUP_B_TEAMS,
            super7Teams: meta.super7Teams || [],
            seenGroupPairs,
          });
          if (!check.valid) {
            console.warn(`[CWC] Skipping invalid fixture: ${check.reason}`);
            continue;
          }
          nextFx = candidate;
          break;
        }
        if (!nextFx) {
          const prog = this.advanceProgression(meta);
          if (prog.changed) {
            await this.saveState(prog.patch, 'LIVE', prog.logMessage);
            return this.stepOnce(randomFn);
          }
          this.stopTimer();
          return null;
        }

        const claimed = await Match.findOneAndUpdate(
          {
            matchId: CWC_STATE_DOC_ID,
            $or: [{ 'metadata.activeMatchId': null }, { 'metadata.activeMatchId': { $exists: false } }],
          },
          { $set: { 'metadata.activeMatchId': nextFx.matchId } },
          { new: true }
        ).lean();
        if (!claimed) {
          return { status: 'ALREADY_CLAIMED' };
        }

        try {
          await this.createLiveMatchRecord(nextFx, meta.maxOvers || CWC_MAX_OVERS);
        } catch (createErr) {
          await Match.updateOne({ matchId: CWC_STATE_DOC_ID }, { $set: { 'metadata.activeMatchId': null } });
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
          `Match ${nextFx.matchNumber} (${nextFx.stage}) STARTED: ${nextFx.teamA.name} vs ${nextFx.teamB.name}`
        );
        this.emit('match_started', { matchId: nextFx.matchId, stage: nextFx.stage });
        broadcastMatchStatus({ matchId: nextFx.matchId, status: 'LIVE', simulatorActive: true });
      }

      const matchId = meta.activeMatchId;
      const matchDoc = await Match.findOne({ matchId }).lean();
      if (!matchDoc) {
        // Self-heal if claim succeeded before Match document creation completed
        await this.saveState({ activeMatchId: null });
        return null;
      }
      const allBalls = await Ball.find({ matchId }).sort({ seq: 1 }).lean();
      const ctx = deriveNextDeliveryContext(matchDoc, allBalls);

      if (ctx.matchCompleted) {
        return this.finalizeMatch(matchId, meta, randomFn);
      }

      if (ctx.inningsTransitioned) {
        await Match.updateOne(
          { matchId },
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

      const { ball, meta: ballMeta } = buildDeliveryFromOutcome({ ...ctx, matchId }, null, randomFn);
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
        label: CWC_LABEL,
      });

      if (ballMeta.overCompleted) {
        scoreOverPredictions(matchId, savedBall.innings, ballMeta.completedOverNumber)
          .then(({ scoredCount, leaderboard }) => {
            if (scoredCount > 0 && leaderboard) broadcastLeaderboard(matchId, leaderboard);
          })
          .catch(() => {});
      }

      if (ballMeta.matchEnded) {
        return this.finalizeMatch(matchId, meta, randomFn);
      }

      return { matchId, ball: savedBall.toObject(), meta: ballMeta };
    } catch (err) {
      this.lastError = err.message;
      throw err;
    } finally {
      this.stepping = false;
    }
  }

  scheduleTimer(intervalMs) {
    this.stopTimer();
    const safeMs = Math.max(10, Math.min(10000, Number(intervalMs) || DEFAULT_BALL_INTERVAL_MS));
    this.timer = setInterval(() => {
      this.stepOnce().catch((err) => {
        this.lastError = err.message;
        console.error('[CWC-2027] Tick error:', err.message);
      });
    }, safeMs);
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
      await this.lockManager.release('krikbuzz:lock:cwc2027-sim:runner', activeLock.token, activeLock.backend);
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
      'krikbuzz:lock:cwc2027-sim:runner',
      this.lock.token,
      60000,
      this.lock.backend
    );
    if (!ok) {
      console.warn('[CWC-2027] Lost runner lock; stopping local timer.');
      this.stopTimer();
      this.lock = null;
      this.lastLockRenewAt = 0;
      return false;
    }
    this.lastLockRenewAt = now;
    return true;
  }

  async startTournament({ ballIntervalMs, maxOvers, minIntervalMs = 200 } = {}) {
    if (this.starting || this.timer) return { status: 'ALREADY_RUNNING' };
    this.starting = true;
    let acquiredLock = null;
    try {
      if (process.env.NODE_ENV === 'production' && process.env.IPL_SIM_ALLOW_PROD !== 'true') {
        return {
          status: 'BLOCKED_IN_PROD',
          message:
            'CWC 2027 simulation is blocked in production unless IPL_SIM_ALLOW_PROD=true with a separate isolated simulation database.',
        };
      }
      await this.ensureSimDbConnected();
      this.getDbModels();
      if (this.timer) return { status: 'ALREADY_RUNNING' };

      const lock = await this.lockManager.acquire('krikbuzz:lock:cwc2027-sim:runner', 60000);
      if (!lock.acquired) return { status: 'SKIPPED', reason: 'Another instance is running CWC 2027.' };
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
      const safeMaxOvers = Math.max(1, Math.min(CWC_MAX_OVERS, Number(maxOvers || meta.maxOvers) || CWC_MAX_OVERS));
      await this.saveState(
        { tournamentStatus: 'RUNNING', ballIntervalMs: intervalMs, maxOvers: safeMaxOvers, allowFutureOverride: true },
        'LIVE',
        `Men's T20 World Cup simulation STARTED (${safeMaxOvers} overs/innings, ${intervalMs}ms/ball).`
      );
      this.scheduleTimer(intervalMs);
      setImmediate(() => {
        this.stepOnce().catch((err) => {
          this.lastError = err.message;
        });
      });
      this.emit('tournament_status', { status: 'RUNNING', ballIntervalMs: intervalMs, maxOvers: safeMaxOvers });
      acquiredLock = null;
      return { status: 'RUNNING', ballIntervalMs: intervalMs, maxOvers: safeMaxOvers, lockBackend: lock.backend };
    } finally {
      this.starting = false;
      if (acquiredLock) {
        this.lock = null;
        this.lastLockRenewAt = 0;
        await this.lockManager.release('krikbuzz:lock:cwc2027-sim:runner', acquiredLock.token, acquiredLock.backend);
      }
    }
  }

  async pauseSimulation() {
    this.stopTimer();
    if (this.lock) {
      await this.lockManager.release('krikbuzz:lock:cwc2027-sim:runner', this.lock.token, this.lock.backend);
      this.lock = null;
    }
    await this.saveState({ tournamentStatus: 'PAUSED' }, 'PAUSED', "Men's T20 World Cup simulation PAUSED.");
    this.emit('tournament_status', { status: 'PAUSED' });
    return { status: 'PAUSED' };
  }

  async getOverview() {
    const doc = await this.loadStateDoc();
    const models = getSimModels();
    const dbTarget = getSimDatabaseTargetInfo();
    const isSafetyBlocked = !models || !dbTarget.safe || this.safetyBlocked;

    if (!doc?.metadata?.fixtures?.length) {
      const fixtures = generateCwc2027Schedule();
      return {
        competitionId: CWC_COMPETITION_ID,
        competitionName: CWC_COMPETITION_NAME,
        season: CWC_SEASON,
        format: CWC_FORMAT,
        maxOvers: CWC_MAX_OVERS,
        dataClassification: 'SIMULATED',
        label: CWC_LABEL,
        initialized: false,
        tournamentStatus: isSafetyBlocked ? 'SAFETY_BLOCKED' : 'IDLE',
        databaseTarget: dbTarget,
        schedulerHealth: {
          running: false,
          status: isSafetyBlocked ? 'SAFETY_BLOCKED' : 'IDLE',
          safetyBlocked: isSafetyBlocked,
          currentMatchId: null,
          lastError: this.lastError,
        },
        progress: { totalMatches: 54, completedMatches: 0, liveMatches: 0, currentStage: 'Group Stage' },
        liveMatchDetail: null,
        nextMatch: fixtures[0],
        standings: this.computeAllStandings({ fixtures }, CWC_MAX_OVERS),
        teams: { superSeries: [], groupA: GROUP_A_TEAMS, groupB: GROUP_B_TEAMS, super7: [] },
        champion: null,
        runnerUp: null,
      };
    }

    const meta = doc.metadata;
    const fixtures = (meta.fixtures || []).filter((f) =>
      isFixtureAllowedInPublicView(f, { groupATeams: GROUP_A_TEAMS, groupBTeams: GROUP_B_TEAMS })
    );
    const { Match, Ball } = models;
    const activeFxMatch = meta.activeMatchId
      ? fixtures.find((f) => f.matchId === meta.activeMatchId)
      : null;
    const liveMatch = activeFxMatch
      ? await Match.findOne({ matchId: meta.activeMatchId }).lean()
      : null;
    let liveMatchDetail = null;
    if (liveMatch) {
      const liveBalls = await Ball.find({ matchId: liveMatch.matchId }).sort({ seq: 1 }).lean();
      const sc = computeMatchScorecard(liveMatch, liveBalls);
      const activeInn =
        sc.innings.find((i) => i.innings === (liveMatch.currentInnings || 1)) ||
        sc.innings[sc.innings.length - 1] ||
        null;
      const lastBall = liveBalls[liveBalls.length - 1] || null;
      const activeFx = fixtures.find((f) => f.matchId === liveMatch.matchId) || null;
      const maxLegal = (liveMatch.metadata?.maxOvers || CWC_MAX_OVERS) * 6;
      const legalSoFar = activeInn
        ? liveBalls.filter((b) => b.innings === activeInn.innings && b.isLegal !== false).length
        : 0;
      const ballsRemaining = Math.max(0, maxLegal - legalSoFar);
      const target = liveMatch.target || null;
      const runsRequired =
        target && (liveMatch.currentInnings || 1) === 2 ? Math.max(0, target - (activeInn?.runs || 0)) : null;

      liveMatchDetail = {
        matchId: liveMatch.matchId,
        matchNumber: activeFx?.matchNumber || null,
        stage: activeFx?.stage || 'Super Series',
        group: activeFx?.group || '',
        title: liveMatch.title,
        venue: liveMatch.venue,
        teamA: activeFx?.teamA || { name: liveMatch.teams?.teamA, shortName: liveMatch.teams?.teamAShort },
        teamB: activeFx?.teamB || { name: liveMatch.teams?.teamB, shortName: liveMatch.teams?.teamBShort },
        currentInnings: liveMatch.currentInnings || 1,
        target,
        runsRequired,
        ballsRemaining,
        requiredRunRate: runsRequired !== null && ballsRemaining > 0 ? ((runsRequired * 6) / ballsRemaining).toFixed(2) : null,
        scores: sc.innings.map((i) => ({
          innings: i.innings,
          battingTeam: i.battingTeam,
          runs: i.runs,
          wickets: i.wickets,
          oversDisplay: i.oversDisplay,
          runRate: i.runRate,
        })),
        currentBatters: activeInn ? activeInn.batting.filter((b) => !b.isOut).slice(-2) : [],
        currentBowler: activeInn && lastBall ? activeInn.bowling.find((bw) => bw.name === lastBall.bowler) || null : null,
        recentBalls: liveBalls.slice(-12).reverse(),
        lastCommentary: lastBall?.commentary || '',
        totalBalls: liveBalls.length,
      };
    }

    const completedCount = fixtures.filter((f) => f.status === 'COMPLETED').length;
    const liveFx = fixtures.find((f) => f.status === 'LIVE');
    const nextMatch = sortCwcFixtures(fixtures).find((f) => f.status === 'SCHEDULED') || null;
    const currentStage = liveFx?.stage || nextMatch?.stage || (meta.tournamentStatus === 'COMPLETED' ? 'Completed' : 'Group Stage');

    return {
      competitionId: CWC_COMPETITION_ID,
      competitionName: CWC_COMPETITION_NAME,
      season: CWC_SEASON,
      format: CWC_FORMAT,
      maxOvers: Math.min(CWC_MAX_OVERS, Number(meta.maxOvers) || CWC_MAX_OVERS),
      powerplayOvers: CWC_POWERPLAY_OVERS,
      maxOversPerBowler: CWC_MAX_OVERS_PER_BOWLER,
      dataClassification: 'SIMULATED',
      label: CWC_LABEL,
      initialized: true,
      tournamentStatus: meta.tournamentStatus || 'IDLE',
      databaseTarget: dbTarget,
      schedulerHealth: {
        running: Boolean(this.timer),
        status: meta.tournamentStatus || 'IDLE',
        safetyBlocked: isSafetyBlocked,
        currentMatchId: liveMatch ? meta.activeMatchId : null,
        lastBallTimestamp: this.lastBallTimestamp,
        lastError: this.lastError,
        ballIntervalMs: meta.ballIntervalMs || DEFAULT_BALL_INTERVAL_MS,
      },
      progress: {
        totalMatches: fixtures.length,
        completedMatches: completedCount,
        liveMatches: liveFx ? 1 : 0,
        currentStage,
      },
      liveMatchDetail,
      nextMatch,
      standings: this.computeAllStandings(meta, meta.maxOvers || CWC_MAX_OVERS),
      teams: {
        superSeries: [],
        groupA: GROUP_A_TEAMS,
        groupB: GROUP_B_TEAMS,
        super7: meta.super7Teams || [],
      },
      champion: meta.champion || null,
      runnerUp: meta.runnerUp || null,
      logs: meta.logs || [],
    };
  }

  async getFixtures({ stage = '', status = '' } = {}) {
    const doc = await this.loadStateDoc();
    let list = doc?.metadata?.fixtures?.length ? doc.metadata.fixtures : generateCwc2027Schedule();
    list = list.filter((f) =>
      isFixtureAllowedInPublicView(f, { groupATeams: GROUP_A_TEAMS, groupBTeams: GROUP_B_TEAMS })
    );
    if (stage && stage !== 'all') {
      list = list.filter((f) => String(f.stage || '').toLowerCase() === String(stage).toLowerCase() || String(f.group || '').toLowerCase() === String(stage).toLowerCase());
    }
    if (status && status !== 'all') {
      const s = String(status).toUpperCase();
      if (s === 'UPCOMING') list = list.filter((f) => f.status === 'SCHEDULED' || f.status === 'WAITING_QUALIFICATION');
      else list = list.filter((f) => f.status === s);
    }
    return {
      competitionId: CWC_COMPETITION_ID,
      dataClassification: 'SIMULATED',
      label: CWC_LABEL,
      total: list.length,
      fixtures: sortCwcFixtures(list),
    };
  }
}

const defaultService = new Cwc2027Service();

module.exports = defaultService;
module.exports.Cwc2027Service = Cwc2027Service;
module.exports.CWC_STATE_DOC_ID = CWC_STATE_DOC_ID;
