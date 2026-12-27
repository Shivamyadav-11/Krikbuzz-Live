const os = require('os');
const env = require('../config/env');
const {
  ensureSimDbConnected: ensureSharedOrSimDb,
  getSimModels,
  getSimDatabaseTargetInfo,
  validateSimDbTarget,
} = require('./iplSimDb');
const { IPL_2027_FRANCHISES } = require('./providers/ipl2027Catalog');
const {
  SIM_COMPETITION_ID,
  SIM_COMPETITION_NAME,
  SIM_LABEL,
  SIM_SEASON,
  FRANCHISE_VENUES,
  generateIpl2027SimSchedule,
  buildLineupFromVerifiedSquad,
} = require('./iplTournamentScheduler');
const {
  deriveNextDeliveryContext,
  buildDeliveryFromOutcome,
  computeMatchScorecard,
  isBowlerWicket,
} = require('./scoringEngine');
const { calculateIplPointsTable } = require('./iplPointsTableService');
const { SyncLockManager } = require('./fixtureSyncService');
const {
  broadcastTournamentEvent,
  broadcastBall,
  broadcastMatchStatus,
  broadcastLeaderboard,
} = require('../sockets/wsServer');
const { scoreOverPredictions } = require('./predictionService');

const STATE_DOC_ID = 'ipl-2027-sim-state';
const DEFAULT_BALL_INTERVAL_MS = 3000;
const MAX_LOGS = 80;

const FRANCHISE_MAP = new Map(IPL_2027_FRANCHISES.map((f) => [f.teamId, f]));

function sortFixturesByScheduleOrder(list = []) {
  return [...list].sort((a, b) => {
    const ta = a?.scheduledAt ? new Date(a.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
    const tb = b?.scheduledAt ? new Date(b.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    return Number(a?.matchNumber || 0) - Number(b?.matchNumber || 0);
  });
}

/**
 * Automated IPL 2027 Simulated Tournament Engine.
 * - Uses verified real 10 IPL franchises & 2027 squads (no invented players).
 * - Strictly isolated: competitionId = 'ipl-2027-sim', isDemo = true, sourceType = 'SIMULATED'.
 * - Never auto-starts on boot; never writes to real official Fixture collection.
 * - Reuses scoringEngine.js for EVERY ball (no random final scores!).
 * - Zero Gemini API calls per ball (deterministic commentary by default).
 */
class IplTournamentService {
  constructor() {
    this.instanceId = `${os.hostname()}-${process.pid}`;
    this.lockManager = new SyncLockManager();
    this.timer = null;
    this.stepping = false;
    this.starting = false;
    this.lock = null;
    this.lastLockRenewAt = 0;
    this.lastMatchSeq = 0;
    this.lastBallTimestamp = null;
    this.lastError = null;
    this.safetyBlocked = false;
  }

  getDatabaseTargetInfo() {
    return getSimDatabaseTargetInfo();
  }

  getDbModels() {
    const models = getSimModels();
    if (!models) {
      const info = this.getDatabaseTargetInfo();
      const msg =
        info.isAtlas
          ? 'Safety block: Shared MongoDB Atlas connection is unavailable for IPL simulation writes in this environment.'
          : `Safety block: MongoDB connection "${info.db || 'unknown'}" is not ready or not allowed for IPL simulation writes.`;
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

  assertSafeDatabaseTarget(uriOverride = null) {
    if (uriOverride) {
      const check = validateSimDbTarget({ uri: uriOverride });
      if (!check.safe) {
        this.safetyBlocked = true;
        this.lastError = check.reason;
        throw new Error(check.reason);
      }
      return;
    }
    this.getDbModels();
  }

  emit(eventType, payload = {}) {
    try {
      broadcastTournamentEvent(eventType, {
        ...payload,
        competitionId: SIM_COMPETITION_ID,
        dataClassification: 'SIMULATED',
        label: SIM_LABEL,
      });
    } catch {
      // Broadcast errors never break simulation
    }
  }

  async loadStateDoc() {
    const models = getSimModels();
    if (!models) return null;
    return models.Match.findOne({ matchId: STATE_DOC_ID }).lean();
  }

  async saveState(metaPatch = {}, status = undefined, logMessage = null) {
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
      dataClassification: 'SIMULATED',
      label: SIM_LABEL,
      competitionId: SIM_COMPETITION_ID,
      season: SIM_SEASON,
    };

    const setDoc = {
      title: `${SIM_COMPETITION_NAME} State`,
      format: 'T20',
      venue: 'India',
      teams: {
        teamA: 'IPL 2027',
        teamB: 'Simulation',
        teamAShort: 'IPL',
        teamBShort: 'SIM',
        batting: 'IPL 2027',
        bowling: 'Simulation',
      },
      isDemo: true,
      sourceType: 'SIMULATED',
      metadata: nextMeta,
    };
    if (status) setDoc.status = status;

    const { Match } = this.getDbModels();
    await Match.updateOne(
      { matchId: STATE_DOC_ID },
      { $set: setDoc },
      { upsert: true }
    );
    return nextMeta;
  }

  computeStandingsAndForm(leagueFixtures = []) {
    const adapted = leagueFixtures.map((fx) => ({
      ...fx,
      isDemo: false, // Strip flag strictly in memory for pure calculator reuse
      status: fx.status === 'COMPLETED' || fx.status === 'ABANDONED' ? fx.status : 'UPCOMING',
    }));

    const teams = IPL_2027_FRANCHISES.map((f) => ({
      teamId: f.teamId,
      name: f.name,
      shortName: f.shortName,
      primaryColor: f.primaryColor,
      logoUrl: null,
    }));

    const table = calculateIplPointsTable({ teams, fixtures: adapted, season: SIM_SEASON });
    const allCompleted = leagueFixtures.filter((f) => f.status === 'COMPLETED');
    const leagueComplete = allCompleted.length >= 70;

    // Build recent form (last 5 completed matches per team)
    const formMap = new Map();
    for (const fx of allCompleted) {
      const winnerId = fx.result?.winnerTeamId;
      for (const side of [fx.teamA, fx.teamB]) {
        if (!formMap.has(side.teamId)) formMap.set(side.teamId, []);
        const outcome = fx.result?.isNoResult
          ? 'NR'
          : winnerId === side.teamId
            ? 'W'
            : 'L';
        formMap.get(side.teamId).push(outcome);
      }
    }

    const baseStandings =
      table.standings.length > 0
        ? table.standings
        : teams.map((t, idx) => ({
            position: idx + 1,
            teamId: t.teamId,
            name: t.name,
            shortName: t.shortName,
            primaryColor: t.primaryColor,
            logoUrl: null,
            played: 0,
            won: 0,
            lost: 0,
            tied: 0,
            noResult: 0,
            points: 0,
            nrr: 0,
            nrrDisplay: '0.000',
          }));

    const standings = baseStandings.map((row) => ({
      ...row,
      recentForm: (formMap.get(row.teamId) || []).slice(-5),
      qualified: row.position <= 4 && leagueComplete,
      playoffZone: row.position <= 4,
    }));

    return {
      ...table,
      leagueComplete,
      completedLeagueMatches: allCompleted.length,
      standings,
      qualifiedTeams: standings.slice(0, 4).map((r) => ({
        position: r.position,
        teamId: r.teamId,
        name: r.name,
        shortName: r.shortName,
        points: r.points,
        nrrDisplay: r.nrrDisplay,
      })),
    };
  }

  async ensureInitialized() {
    const existing = await this.loadStateDoc();
    if (existing?.metadata?.fixtures?.length === 70) {
      return existing.metadata;
    }
    const { fixtures, validation } = generateIpl2027SimSchedule();
    return this.saveState(
      {
        tournamentStatus: 'IDLE',
        ballIntervalMs: DEFAULT_BALL_INTERVAL_MS,
        fixtures,
        playoffs: [],
        activeMatchId: null,
        champion: null,
        runnerUp: null,
        playerStats: { batting: {}, bowling: {} },
        validation,
      },
      'UPCOMING',
      `Initialized balanced IPL 2027 simulated schedule (${fixtures.length} league matches, 14 per franchise).`
    );
  }

  async createLiveMatchRecord(fx, maxOvers = 20) {
    const franchiseA = FRANCHISE_MAP.get(fx.teamA.teamId);
    const franchiseB = FRANCHISE_MAP.get(fx.teamB.teamId);
    const lineupA = buildLineupFromVerifiedSquad(franchiseA);
    const lineupB = buildLineupFromVerifiedSquad(franchiseB);

    const { Match } = this.getDbModels();
    const existingMatch = await Match.findOne({ matchId: fx.matchId }).lean();
    if (existingMatch) {
      return existingMatch;
    }

    let matchDoc;
    try {
      matchDoc = await Match.create({
      matchId: fx.matchId,
      cycle: 1,
      title: `${fx.teamA.name} vs ${fx.teamB.name}`,
      format: 'T20',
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
        maxOvers: Math.max(1, Math.min(20, Number(maxOvers) || 20)),
        oversDisplay: '0.0',
        runRate: 0,
        competitionId: SIM_COMPETITION_ID,
        competitionType: 'IPL',
        season: SIM_SEASON,
        stage: fx.stage,
        matchNumber: fx.matchNumber,
        dataClassification: 'SIMULATED',
        label: SIM_LABEL,
        disclaimer: SIM_LABEL,
        teamAId: fx.teamA.teamId,
        teamBId: fx.teamB.teamId,
        lineups: {
          teamA: lineupA,
          teamB: lineupB,
        },
        customLineups: {
          teamA: lineupA,
          teamB: lineupB,
        },
      },
      });
    } catch (err) {
      if (err && err.code === 11000) {
        const dup = await Match.findOne({ matchId: fx.matchId }).lean();
        if (dup) return dup;
      }
      throw err;
    }
    return matchDoc.toObject();
  }

  /**
   * Simulates a 1-over Super Over using the exact same scoringEngine.js when a playoff match ties.
   */
  runSuperOver(fx, randomFn = Math.random) {
    const franchiseA = FRANCHISE_MAP.get(fx.teamA.teamId);
    const franchiseB = FRANCHISE_MAP.get(fx.teamB.teamId);
    const lineupA = buildLineupFromVerifiedSquad(franchiseA);
    const lineupB = buildLineupFromVerifiedSquad(franchiseB);

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const mockMatch = {
        matchId: `${fx.matchId}-so-${attempt}`,
        teams: { teamA: fx.teamA.name, teamB: fx.teamB.name },
        currentInnings: 1,
        metadata: {
          maxOvers: 1,
          lineups: { teamA: lineupA, teamB: lineupB },
          customLineups: { teamA: lineupA, teamB: lineupB },
        },
      };
      const balls = [];
      let ctx = deriveNextDeliveryContext(mockMatch, balls);
      let guard = 0;
      while (!ctx.matchCompleted && guard < 40) {
        guard += 1;
        if (ctx.innings === 2 && mockMatch.currentInnings === 1) {
          mockMatch.currentInnings = 2;
        }
        const { ball } = buildDeliveryFromOutcome({ ...ctx, matchId: mockMatch.matchId }, null, randomFn);
        balls.push(ball);
        ctx = deriveNextDeliveryContext(mockMatch, balls);
      }

      const sc = computeMatchScorecard(mockMatch, balls);
      const inn1 = sc.innings.find((i) => i.innings === 1) || { runs: 0, wickets: 0, oversDisplay: '1.0' };
      const inn2 = sc.innings.find((i) => i.innings === 2) || { runs: 0, wickets: 0, oversDisplay: '1.0' };

      if (inn1.runs !== inn2.runs) {
        const winner = inn1.runs > inn2.runs ? fx.teamA : fx.teamB;
        const loser = inn1.runs > inn2.runs ? fx.teamB : fx.teamA;
        return {
          attempts: attempt,
          winner,
          loser,
          summary: `Super Over (${attempt}): ${fx.teamA.shortName} ${inn1.runs}/${inn1.wickets} vs ${fx.teamB.shortName} ${inn2.runs}/${inn2.wickets} — ${winner.shortName} won`,
          scores: [
            { teamId: fx.teamA.teamId, inning: `${fx.teamA.shortName} (SO)`, runs: inn1.runs, wickets: inn1.wickets, overs: inn1.oversDisplay },
            { teamId: fx.teamB.teamId, inning: `${fx.teamB.shortName} (SO)`, runs: inn2.runs, wickets: inn2.wickets, overs: inn2.oversDisplay },
          ],
        };
      }
    }

    // Extreme edge case (5 consecutive tied Super Overs) -> higher seed teamA advances
    return {
      attempts: 5,
      winner: fx.teamA,
      loser: fx.teamB,
      summary: `Super Over tied repeatedly — higher league seed ${fx.teamA.shortName} advances`,
      scores: [],
    };
  }

  accumulatePlayerStats(existingStats = { batting: {}, bowling: {} }, scorecard) {
    const batting = { ...(existingStats.batting || {}) };
    const bowling = { ...(existingStats.bowling || {}) };

    for (const inn of scorecard.innings || []) {
      for (const b of inn.batting || []) {
        const cur = batting[b.name] || { name: b.name, team: inn.battingTeam, runs: 0, balls: 0, fours: 0, sixes: 0, innings: 0 };
        cur.runs += b.runs || 0;
        cur.balls += b.balls || 0;
        cur.fours += b.fours || 0;
        cur.sixes += b.sixes || 0;
        if (b.balls > 0) cur.innings += 1;
        cur.team = inn.battingTeam;
        batting[b.name] = cur;
      }
      for (const bw of inn.bowling || []) {
        const cur = bowling[bw.name] || { name: bw.name, team: inn.bowlingTeam, wickets: 0, runs: 0, legalBalls: 0 };
        cur.wickets += bw.wickets || 0;
        cur.runs += bw.runs || 0;
        cur.legalBalls += bw.legalBalls || 0;
        cur.team = inn.bowlingTeam;
        bowling[bw.name] = cur;
      }
    }

    return { batting, bowling };
  }

  getTopCaps(playerStats = { batting: {}, bowling: {} }) {
    const orangeCap = Object.values(playerStats.batting || {})
      .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
      .slice(0, 5);
    const purpleCap = Object.values(playerStats.bowling || {})
      .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
      .slice(0, 5);
    return { orangeCap, purpleCap };
  }

  findFixture(meta, matchId) {
    const leagueIdx = (meta.fixtures || []).findIndex((f) => f.matchId === matchId);
    if (leagueIdx >= 0) return { listKey: 'fixtures', idx: leagueIdx, fx: meta.fixtures[leagueIdx] };
    const poIdx = (meta.playoffs || []).findIndex((f) => f.matchId === matchId);
    if (poIdx >= 0) return { listKey: 'playoffs', idx: poIdx, fx: meta.playoffs[poIdx] };
    return null;
  }

  makePlayoffFixture({ matchId, matchNumber, stage, teamA, teamB, scheduledAt }) {
    const venueInfo = FRANCHISE_VENUES[teamA.teamId] || { venue: 'Narendra Modi Stadium', city: 'Ahmedabad' };
    return {
      matchId,
      fixtureId: matchId,
      matchNumber,
      competitionId: SIM_COMPETITION_ID,
      competitionName: SIM_COMPETITION_NAME,
      competitionType: 'IPL',
      season: SIM_SEASON,
      format: 'T20',
      stage,
      dataClassification: 'SIMULATED',
      label: SIM_LABEL,
      isDemo: true,
      isSimulated: true,
      teamA: {
        teamId: teamA.teamId,
        name: teamA.name,
        shortName: teamA.shortName,
        primaryColor: teamA.primaryColor,
        logoUrl: null,
      },
      teamB: {
        teamId: teamB.teamId,
        name: teamB.name,
        shortName: teamB.shortName,
        primaryColor: teamB.primaryColor,
        logoUrl: null,
      },
      venue: stage === 'Final' ? 'Narendra Modi Stadium' : venueInfo.venue,
      city: stage === 'Final' ? 'Ahmedabad' : venueInfo.city,
      country: 'India',
      scheduledAt: scheduledAt || new Date(),
      status: 'SCHEDULED',
      currentScore: null,
      result: null,
      superOverPlayed: false,
    };
  }

  /**
   * Generates next playoff stage fixtures strictly from verified standings / completed results.
   */
  async advancePlayoffs(meta) {
    const leagueComplete = (meta.fixtures || []).every((f) => f.status === 'COMPLETED' || f.status === 'ABANDONED');
    if (!leagueComplete) return { meta, generated: [] };

    const playoffs = [...(meta.playoffs || [])];
    const generated = [];

    if (playoffs.length === 0) {
      const table = this.computeStandingsAndForm(meta.fixtures);
      const top4 = table.standings.slice(0, 4);
      const q1 = this.makePlayoffFixture({
        matchId: 'ipl2027-sim-q1',
        matchNumber: 71,
        stage: 'Qualifier 1',
        teamA: top4[0],
        teamB: top4[1],
      });
      const el = this.makePlayoffFixture({
        matchId: 'ipl2027-sim-el',
        matchNumber: 72,
        stage: 'Eliminator',
        teamA: top4[2],
        teamB: top4[3],
      });
      playoffs.push(q1, el);
      generated.push(q1, el);
    }

    const q1 = playoffs.find((p) => p.matchId === 'ipl2027-sim-q1');
    const el = playoffs.find((p) => p.matchId === 'ipl2027-sim-el');
    const q2 = playoffs.find((p) => p.matchId === 'ipl2027-sim-q2');
    const fin = playoffs.find((p) => p.matchId === 'ipl2027-sim-final');

    if (q1?.status === 'COMPLETED' && el?.status === 'COMPLETED' && !q2) {
      const q1Loser =
        q1.result?.loserTeamId === q1.teamA.teamId ? q1.teamA : q1.teamB;
      const elWinner =
        el.result?.winnerTeamId === el.teamA.teamId ? el.teamA : el.teamB;
      const q2Doc = this.makePlayoffFixture({
        matchId: 'ipl2027-sim-q2',
        matchNumber: 73,
        stage: 'Qualifier 2',
        teamA: q1Loser,
        teamB: elWinner,
      });
      playoffs.push(q2Doc);
      generated.push(q2Doc);
    }

    if (q1?.status === 'COMPLETED' && q2?.status === 'COMPLETED' && !fin) {
      const q1Winner =
        q1.result?.winnerTeamId === q1.teamA.teamId ? q1.teamA : q1.teamB;
      const q2Winner =
        q2.result?.winnerTeamId === q2.teamA.teamId ? q2.teamA : q2.teamB;
      const finalDoc = this.makePlayoffFixture({
        matchId: 'ipl2027-sim-final',
        matchNumber: 74,
        stage: 'Final',
        teamA: q1Winner,
        teamB: q2Winner,
      });
      playoffs.push(finalDoc);
      generated.push(finalDoc);
    }

    if (generated.length > 0) {
      const updated = await this.saveState(
        { playoffs },
        undefined,
        `Generated playoff fixture(s): ${generated.map((g) => `${g.stage} (${g.teamA.shortName} vs ${g.teamB.shortName})`).join(', ')}.`
      );
      this.emit('playoff_generated', { generated });
      return { meta: updated, generated };
    }

    return { meta, generated };
  }

  /**
   * Completes the given match cleanly from its actual stored Ball records (never fabricated!).
   */
  async finalizeMatch(matchId, meta, randomFn = Math.random) {
    const loc = this.findFixture(meta, matchId);
    if (!loc) return null;
    const { listKey, idx, fx } = loc;

    const { Match, Ball } = this.getDbModels();
    const matchDoc = await Match.findOne({ matchId }).lean();
    const balls = await Ball.find({ matchId }).sort({ seq: 1 }).lean();
    const scorecard = computeMatchScorecard(matchDoc, balls);
    const inn1 = scorecard.innings.find((i) => i.innings === 1) || { runs: 0, wickets: 0, oversDisplay: '0.0' };
    const inn2 = scorecard.innings.find((i) => i.innings === 2) || { runs: 0, wickets: 0, oversDisplay: '0.0' };

    let winner = null;
    let loser = null;
    let description = '';
    let isTie = false;
    let superOver = null;

    if (inn2.runs > inn1.runs) {
      winner = fx.teamB;
      loser = fx.teamA;
      description = `${winner.name} won by ${10 - inn2.wickets} wicket${10 - inn2.wickets === 1 ? '' : 's'}`;
    } else if (inn1.runs > inn2.runs) {
      winner = fx.teamA;
      loser = fx.teamB;
      const diff = inn1.runs - inn2.runs;
      description = `${winner.name} won by ${diff} run${diff === 1 ? '' : 's'}`;
    } else {
      isTie = true;
      if (fx.stage !== 'League') {
        superOver = this.runSuperOver(fx, randomFn);
        winner = superOver.winner;
        loser = superOver.loser;
        description = superOver.summary;
      } else {
        description = 'Match tied!';
      }
    }

    const updatedFx = {
      ...fx,
      status: 'COMPLETED',
      superOverPlayed: Boolean(superOver),
      superOverSummary: superOver ? superOver.summary : null,
      currentScore: {
        summary: `${fx.teamA.shortName} ${inn1.runs}/${inn1.wickets} (${inn1.oversDisplay}) | ${fx.teamB.shortName} ${inn2.runs}/${inn2.wickets} (${inn2.oversDisplay})`,
        scores: [
          { teamId: fx.teamA.teamId, inning: fx.teamA.shortName, runs: inn1.runs, wickets: inn1.wickets, overs: inn1.oversDisplay },
          { teamId: fx.teamB.teamId, inning: fx.teamB.shortName, runs: inn2.runs, wickets: inn2.wickets, overs: inn2.oversDisplay },
        ],
      },
      result: {
        winnerTeamId: winner?.teamId || null,
        winnerName: winner?.name || null,
        loserTeamId: loser?.teamId || null,
        isTie: isTie && !superOver,
        description,
        completedAt: new Date(),
      },
    };

    const nextFixtures = [...(meta.fixtures || [])];
    const nextPlayoffs = [...(meta.playoffs || [])];
    if (listKey === 'fixtures') nextFixtures[idx] = updatedFx;
    else nextPlayoffs[idx] = updatedFx;

    const nextStats = this.accumulatePlayerStats(meta.playerStats, scorecard);

    await Match.updateOne(
      { matchId },
      {
        $set: {
          status: 'COMPLETED',
          simulatorActive: false,
          'metadata.result': updatedFx.result,
          'metadata.superOverSummary': updatedFx.superOverSummary,
        },
      }
    );

    let champion = meta.champion || null;
    let runnerUp = meta.runnerUp || null;
    let tournamentStatus = meta.tournamentStatus || 'RUNNING';

    if (fx.stage === 'Final' && winner && loser) {
      champion = winner;
      runnerUp = loser;
      tournamentStatus = 'COMPLETED';
    }

    let nextMeta = await this.saveState(
      {
        fixtures: nextFixtures,
        playoffs: nextPlayoffs,
        activeMatchId: null,
        playerStats: nextStats,
        champion,
        runnerUp,
        tournamentStatus,
      },
      tournamentStatus === 'COMPLETED' ? 'COMPLETED' : 'LIVE',
      `Match ${fx.matchNumber} (${fx.stage}): ${fx.teamA.shortName} vs ${fx.teamB.shortName} COMPLETED — ${description}`
    );

    this.emit('match_completed', {
      matchId,
      matchNumber: fx.matchNumber,
      stage: fx.stage,
      result: updatedFx.result,
      currentScore: updatedFx.currentScore,
    });
    broadcastMatchStatus({ matchId, status: 'COMPLETED', simulatorActive: false });

    const table = this.computeStandingsAndForm(nextFixtures);
    this.emit('points_table_updated', { standings: table.standings, qualifiedTeams: table.qualifiedTeams });

      if (fx.stage === 'Final' && champion) {
      this.stopTimer();
      this.emit('champion_declared', { champion, runnerUp });
    } else {
      const advanced = await this.advancePlayoffs(nextMeta);
      nextMeta = advanced.meta;

      const nextEligible =
        (nextMeta.fixtures || []).find((f) => f.status === 'SCHEDULED') ||
        (nextMeta.playoffs || []).find((f) => f.status === 'SCHEDULED') ||
        null;
      if (nextEligible) {
        this.emit('next_match_scheduled', { fixture: nextEligible });
      }
      if (nextMeta.autoProgress === false) {
        this.stopTimer();
        nextMeta = await this.saveState(
          { tournamentStatus: 'PAUSED' },
          'PAUSED',
          `Match ${fx.matchNumber} finished; auto-progression disabled — waiting for admin.`
        );
        this.emit('tournament_status', { status: 'PAUSED', autoProgress: false });
      }
    }

    return { fixture: updatedFx, scorecard, meta: nextMeta };
  }

  /**
   * Advances the currently active match by 1 ball via scoringEngine.js.
   */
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

      // If no match is active, atomically claim the earliest eligible SCHEDULED match
      if (!meta.activeMatchId) {
        const nowMs = Date.now();
        // In simulation mode, start immediately regardless of future display date unless explicitly disabled
        const allowFuture = meta.allowFutureOverride !== false;
        const isEligible = (f) =>
          f.status === 'SCHEDULED' && (allowFuture || !f.scheduledAt || new Date(f.scheduledAt).getTime() <= nowMs);

        let activeFx =
          sortFixturesByScheduleOrder(meta.fixtures || []).find(isEligible) ||
          sortFixturesByScheduleOrder(meta.playoffs || []).find(isEligible);

        if (!activeFx) {
          const allLeagueDone = (meta.fixtures || []).every((f) => f.status === 'COMPLETED' || f.status === 'ABANDONED');
          if (allLeagueDone) {
            const adv = await this.advancePlayoffs(meta);
            meta = adv.meta;
            activeFx = (meta.playoffs || []).find(isEligible);
          }
        }
        if (!activeFx) {
          const hasFuture =
            (meta.fixtures || []).some((f) => f.status === 'SCHEDULED') ||
            (meta.playoffs || []).some((f) => f.status === 'SCHEDULED');
          if (hasFuture && !allowFuture) {
            return { status: 'WAITING_FOR_SCHEDULED_DATE', message: 'Next scheduled IPL match date has not arrived yet.' };
          }
          this.stopTimer();
          return null;
        }

        // Atomic claim prevents two concurrent callers from starting duplicate matches
        const { Match } = this.getDbModels();
        const claimed = await Match.findOneAndUpdate(
          {
            matchId: STATE_DOC_ID,
            $or: [{ 'metadata.activeMatchId': null }, { 'metadata.activeMatchId': { $exists: false } }],
          },
          { $set: { 'metadata.activeMatchId': activeFx.matchId } },
          { new: true }
        ).lean();
        if (!claimed) {
          return { status: 'ALREADY_CLAIMED', message: 'Another runner already claimed the next match.' };
        }

        try {
          await this.createLiveMatchRecord(activeFx, meta.maxOvers || 20);
        } catch (createErr) {
          await Match.updateOne({ matchId: STATE_DOC_ID }, { $set: { 'metadata.activeMatchId': null } });
          throw createErr;
        }
        const loc = this.findFixture(meta, activeFx.matchId);
        const nextFxs = [...(meta.fixtures || [])];
        const nextPos = [...(meta.playoffs || [])];
        const startedFx = {
          ...activeFx,
          status: 'LIVE',
          simulationStartedAt: new Date().toISOString(),
        };
        if (loc.listKey === 'fixtures') nextFxs[loc.idx] = startedFx;
        else nextPos[loc.idx] = startedFx;

        meta = await this.saveState(
          {
            fixtures: nextFxs,
            playoffs: nextPos,
            activeMatchId: activeFx.matchId,
            tournamentStatus: 'RUNNING',
          },
          'LIVE',
          `Match ${activeFx.matchNumber} (${activeFx.stage}) STARTED: ${activeFx.teamA.shortName} vs ${activeFx.teamB.shortName}`
        );
        this.emit('match_started', { fixture: startedFx });
        broadcastMatchStatus({ matchId: activeFx.matchId, status: 'LIVE', simulatorActive: true });
      }

      const { Match, Ball } = this.getDbModels();
      const matchId = meta.activeMatchId;
      const matchDoc = await Match.findOne({ matchId }).lean();
      if (!matchDoc) {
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
        this.emit('innings_completed', { matchId, innings: 1, target: ctx.target });
      }

      const { ball, meta: ballMeta } = buildDeliveryFromOutcome({ ...ctx, matchId }, null, randomFn);
      let savedBall;
      try {
        savedBall = await Ball.create({ ...ball, cycle: 1 });
      } catch (dupErr) {
        if (dupErr && dupErr.code === 11000) {
          return null;
        }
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
          },
        }
      );

      this.emit('ball', {
        matchId,
        seq: savedBall.seq,
        innings: savedBall.innings,
        displayOver: savedBall.displayOver,
        batsman: savedBall.batsman,
        bowler: savedBall.bowler,
        runs: savedBall.runs,
        wickets: savedBall.wickets,
        score: ballMeta.newTotalRuns,
        totalWickets: ballMeta.newTotalWickets,
        commentary: savedBall.commentary,
      });

      // Also broadcast directly on the Match room so existing Match Centre (/match/:id) updates live!
      broadcastBall(matchId, {
        ...savedBall.toObject(),
        cycle: 1,
        totalRuns: ballMeta.newTotalRuns,
        totalWickets: ballMeta.newTotalWickets,
        oversDisplay: ballMeta.newOversDisplay,
        runRate: ballMeta.newRunRate,
        isWicket: savedBall.wickets > 0,
        isSimulated: true,
        label: SIM_LABEL,
      });

      if (savedBall.wickets > 0) {
        this.emit('wicket', { matchId, seq: savedBall.seq, dismissedPlayer: savedBall.dismissedPlayer, wicketType: savedBall.wicketType });
      }
      if (ballMeta.overCompleted) {
        this.emit('over_completed', { matchId, innings: savedBall.innings, over: ballMeta.completedOverNumber });
        scoreOverPredictions(matchId, savedBall.innings, ballMeta.completedOverNumber)
          .then(({ scoredCount, leaderboard }) => {
            if (scoredCount > 0 && leaderboard) {
              broadcastLeaderboard(matchId, leaderboard);
            }
          })
          .catch(() => {});
      }
      if (ctx.innings === 1 && ballMeta.inningsEnded) {
        this.emit('innings_completed', { matchId, innings: 1, target: ballMeta.newTotalRuns + 1 });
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

  /**
   * Simulates an entire match ball-by-ball synchronously inside an isolated test / fast-sim run.
   */
  async simulateMatchToCompletion(matchId, randomFn = Math.random) {
    let meta = await this.ensureInitialized();
    const loc = this.findFixture(meta, matchId);
    if (!loc) throw new Error(`Simulated match "${matchId}" not found`);
    if (loc.fx.status === 'COMPLETED') return { fixture: loc.fx };

    await this.createLiveMatchRecord(loc.fx);
    const nextFxs = [...(meta.fixtures || [])];
    const nextPos = [...(meta.playoffs || [])];
    const started = { ...loc.fx, status: 'LIVE' };
    if (loc.listKey === 'fixtures') nextFxs[loc.idx] = started;
    else nextPos[loc.idx] = started;
    meta = await this.saveState({ fixtures: nextFxs, playoffs: nextPos, activeMatchId: matchId, tournamentStatus: 'RUNNING' }, 'LIVE');

    const { Match, Ball } = this.getDbModels();
    const matchDoc = await Match.findOne({ matchId }).lean();
    const balls = [];
    let ctx = deriveNextDeliveryContext(matchDoc, balls);
    let guard = 0;

    while (!ctx.matchCompleted && guard < 400) {
      guard += 1;
      if (ctx.inningsTransitioned) {
        matchDoc.currentInnings = 2;
        matchDoc.target = ctx.target;
      }
      const { ball } = buildDeliveryFromOutcome({ ...ctx, matchId }, null, randomFn);
      balls.push({ ...ball, cycle: 1 });
      ctx = deriveNextDeliveryContext(matchDoc, balls);
    }

    if (balls.length > 0) {
      await Ball.insertMany(balls);
    }
    await Match.updateOne(
      { matchId },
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

    return this.finalizeMatch(matchId, meta, randomFn);
  }

  /**
   * Simulates all remaining league + playoff matches to crown a genuine champion (used in tests).
   */
  async simulateFullTournamentToCompletion(randomFn = Math.random) {
    let meta = await this.ensureInitialized();
    // Run all 70 league matches
    for (const fx of meta.fixtures) {
      if (fx.status === 'COMPLETED') continue;
      const res = await this.simulateMatchToCompletion(fx.matchId, randomFn);
      meta = res.meta;
    }

    // Run playoffs (Q1, EL -> Q2 -> Final)
    let guard = 0;
    while (meta.tournamentStatus !== 'COMPLETED' && guard < 10) {
      guard += 1;
      const nextPo = (meta.playoffs || []).find((p) => p.status === 'SCHEDULED');
      if (!nextPo) break;
      const res = await this.simulateMatchToCompletion(nextPo.matchId, randomFn);
      meta = res.meta;
    }

    return this.getOverview();
  }

  scheduleTimer(intervalMs) {
    this.stopTimer();
    const safeMs = Math.max(10, Math.min(10000, Number(intervalMs) || DEFAULT_BALL_INTERVAL_MS));
    this.timer = setInterval(() => {
      this.stepOnce().catch((err) => {
        this.lastError = err.message;
        console.error('[IPL-SIM] Tick error:', err.message);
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
      await this.lockManager.release('krikbuzz:lock:ipl2027-sim:runner', activeLock.token, activeLock.backend);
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
      'krikbuzz:lock:ipl2027-sim:runner',
      this.lock.token,
      60000,
      this.lock.backend
    );
    if (!ok) {
      console.warn('[IPL-SIM] Lost runner lock; stopping local timer.');
      this.stopTimer();
      this.lock = null;
      this.lastLockRenewAt = 0;
      return false;
    }
    this.lastLockRenewAt = now;
    return true;
  }

  async startTournament({ ballIntervalMs, maxOvers, allowFutureOverride, autoProgress, minIntervalMs = 200 } = {}) {
    if (this.starting || this.timer) {
      return { status: 'ALREADY_RUNNING', message: 'Tournament simulation is already running.' };
    }
    this.starting = true;
    let acquiredLock = null;
    try {
      if (process.env.NODE_ENV === 'production' && process.env.IPL_SIM_ALLOW_PROD !== 'true') {
        return {
          status: 'BLOCKED_IN_PROD',
          message:
            'IPL simulation is blocked in production unless IPL_SIM_ALLOW_PROD=true with a separate isolated simulation database.',
        };
      }
      await this.ensureSimDbConnected();
      this.assertSafeDatabaseTarget();
      if (this.timer) {
        return { status: 'ALREADY_RUNNING', message: 'Tournament simulation is already running.' };
      }
      const lock = await this.lockManager.acquire('krikbuzz:lock:ipl2027-sim:runner', 60000);
      if (!lock.acquired) {
        return { status: 'SKIPPED', reason: 'Another backend instance is already running the IPL simulation.' };
      }
      acquiredLock = lock;
      this.lock = lock;
      this.lastLockRenewAt = Date.now();

      const meta = await this.ensureInitialized();
      if (meta.tournamentStatus === 'COMPLETED') {
        await this.releaseLock();
        acquiredLock = null;
        return { status: 'COMPLETED', message: 'Tournament already completed. Reset simulation to run again.' };
      }

      const intervalMs = Math.max(minIntervalMs, Math.min(10000, Number(ballIntervalMs || meta.ballIntervalMs) || DEFAULT_BALL_INTERVAL_MS));
      const safeMaxOvers = Math.max(1, Math.min(20, Number(maxOvers || meta.maxOvers) || 20));
      const nextAutoProgress = typeof autoProgress === 'boolean' ? autoProgress : meta.autoProgress !== false;
      // Default TRUE in simulation mode so matches start immediately regardless of future scheduled display date
      const nextAllowFuture = typeof allowFutureOverride === 'boolean' ? allowFutureOverride : meta.allowFutureOverride !== false;
      await this.saveState(
        {
          tournamentStatus: 'RUNNING',
          ballIntervalMs: intervalMs,
          maxOvers: safeMaxOvers,
          autoProgress: nextAutoProgress,
          allowFutureOverride: nextAllowFuture,
        },
        'LIVE',
        `Tournament simulation STARTED (ball interval: ${intervalMs}ms, maxOvers: ${safeMaxOvers}, autoProgress: ${nextAutoProgress}, futureOverride: ${nextAllowFuture}).`
      );
      this.scheduleTimer(intervalMs);
      // Immediately execute first tick so Match 1 becomes LIVE without waiting one full interval
      setImmediate(() => {
        this.stepOnce().catch((err) => {
          this.lastError = err.message;
          console.error('[IPL-SIM] Initial tick error:', err.message);
        });
      });
      this.emit('tournament_status', {
        status: 'RUNNING',
        ballIntervalMs: intervalMs,
        maxOvers: safeMaxOvers,
        autoProgress: nextAutoProgress,
        allowFutureOverride: nextAllowFuture,
      });
      acquiredLock = null;
      return { status: 'RUNNING', ballIntervalMs: intervalMs, maxOvers: safeMaxOvers, autoProgress: nextAutoProgress, allowFutureOverride: nextAllowFuture, lockBackend: lock.backend };
    } finally {
      this.starting = false;
      if (acquiredLock) {
        this.lock = null;
        this.lastLockRenewAt = 0;
        await this.lockManager.release('krikbuzz:lock:ipl2027-sim:runner', acquiredLock.token, acquiredLock.backend);
      }
    }
  }

  async setAutoProgress(enabled) {
    const val = Boolean(enabled);
    await this.saveState({ autoProgress: val }, undefined, `Auto-progression ${val ? 'ENABLED' : 'DISABLED'}.`);
    this.emit('tournament_status', { autoProgress: val });
    return { autoProgress: val };
  }

  async pauseSimulation() {
    this.stopTimer();
    if (this.lock) {
      await this.lockManager.release('krikbuzz:lock:ipl2027-sim:runner', this.lock.token, this.lock.backend);
      this.lock = null;
    }
    await this.saveState({ tournamentStatus: 'PAUSED' }, 'PAUSED', 'Tournament simulation PAUSED.');
    this.emit('tournament_status', { status: 'PAUSED' });
    return { status: 'PAUSED' };
  }

  async resumeSimulation() {
    return this.startTournament();
  }

  async startNextMatch({ allowFutureOverride = false } = {}) {
    const meta = await this.ensureInitialized();
    if (meta.activeMatchId) {
      return { status: 'MATCH_ACTIVE', matchId: meta.activeMatchId, message: 'A simulated match is already active.' };
    }
    if (allowFutureOverride) {
      await this.saveState({ allowFutureOverride: true });
    }
    const stepRes = await this.stepOnce();
    if (!stepRes) {
      return { status: 'NO_MATCHES', message: 'No eligible scheduled matches remaining.' };
    }
    if (stepRes.status === 'WAITING_FOR_SCHEDULED_DATE') return stepRes;
    return { status: 'STARTED', matchId: stepRes.matchId };
  }

  async setBallInterval(intervalMs) {
    const safeMs = Math.max(200, Math.min(10000, Number(intervalMs) || DEFAULT_BALL_INTERVAL_MS));
    await this.saveState({ ballIntervalMs: safeMs }, undefined, `Ball interval updated to ${safeMs}ms.`);
    if (this.timer) this.scheduleTimer(safeMs);
    return { ballIntervalMs: safeMs };
  }

  async resetSimulation({ confirm = false } = {}) {
    if (confirm !== true) {
      return { status: 'CONFIRMATION_REQUIRED', message: 'Pass { confirm: true } to reset the simulated IPL tournament.' };
    }
    this.stopTimer();
    if (this.lock) {
      await this.lockManager.release('krikbuzz:lock:ipl2027-sim:runner', this.lock.token, this.lock.backend);
      this.lock = null;
    }
    // Strictly delete ONLY ipl-2027-sim-* records — NEVER touch real fixtures, users, or demo match!
    const { Match, Ball } = this.getDbModels();
    await Ball.deleteMany({ matchId: /^ipl2027-sim-/ });
    await Match.deleteMany({ matchId: /^ipl2027-sim-/ });
    await Match.deleteOne({ matchId: STATE_DOC_ID });

    const meta = await this.ensureInitialized();
    this.emit('tournament_status', { status: 'IDLE', reset: true });
    return { status: 'RESET', totalLeagueMatches: meta.fixtures.length };
  }

  async getOverview() {
    const doc = await this.loadStateDoc();
    const models = getSimModels();
    const dbTarget = this.getDatabaseTargetInfo();
    const isSafetyBlocked = !models || !dbTarget.safe || this.safetyBlocked;
    const blockedReason = isSafetyBlocked
      ? `Safety block: MongoDB connection "${dbTarget.db || 'unknown'}"${dbTarget.isAtlas ? ' (MongoDB Atlas)' : ''} is not ready or allowed for IPL simulation writes.`
      : null;

    if (!doc?.metadata?.fixtures?.length) {
      const { fixtures, validation } = generateIpl2027SimSchedule();
      const table = this.computeStandingsAndForm(fixtures);
      return {
        competitionId: SIM_COMPETITION_ID,
        competitionName: SIM_COMPETITION_NAME,
        season: SIM_SEASON,
        dataClassification: 'SIMULATED',
        label: SIM_LABEL,
        initialized: false,
        tournamentStatus: isSafetyBlocked ? 'SAFETY_BLOCKED' : 'IDLE',
        ballIntervalMs: DEFAULT_BALL_INTERVAL_MS,
        databaseTarget: dbTarget,
        schedulerHealth: {
          running: Boolean(this.timer),
          status: isSafetyBlocked ? 'SAFETY_BLOCKED' : 'IDLE',
          safetyBlocked: isSafetyBlocked,
          blockedReason,
          currentMatchId: null,
          queuePosition: 0,
          totalQueue: fixtures.length,
          lastBallTimestamp: this.lastBallTimestamp,
          lastError: this.lastError || blockedReason,
          ballIntervalMs: DEFAULT_BALL_INTERVAL_MS,
          allowFutureOverride: true,
          autoProgress: true,
          simulationMode: true,
        },
        progress: { totalLeague: 70, completedLeague: 0, totalPlayoffs: 0, completedPlayoffs: 0 },
        liveMatch: null,
        liveMatchDetail: null,
        nextMatch: fixtures[0],
        pointsTable: table,
        playoffs: [],
        champion: null,
        runnerUp: null,
        orangeCap: [],
        purpleCap: [],
        validation,
        logs: [],
      };
    }

    const meta = doc.metadata;
    const leagueFixtures = meta.fixtures || [];
    const playoffs = meta.playoffs || [];
    const table = this.computeStandingsAndForm(leagueFixtures);
    const { Match, Ball } = models;
    const liveMatch = meta.activeMatchId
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
      const activeFx =
        leagueFixtures.find((f) => f.matchId === liveMatch.matchId) ||
        playoffs.find((f) => f.matchId === liveMatch.matchId) ||
        null;
      const currentBatters = activeInn
        ? activeInn.batting.filter((b) => !b.isOut).slice(-2)
        : [];
      const currentBowler =
        activeInn && lastBall
          ? activeInn.bowling.find((bw) => bw.name === lastBall.bowler) || null
          : null;
      const maxLegalBalls = (liveMatch.metadata?.maxOvers || meta.maxOvers || 20) * 6;
      const legalSoFar = activeInn
        ? liveBalls.filter((b) => b.innings === activeInn.innings && b.isLegal !== false).length
        : 0;
      const ballsRemaining = Math.max(0, maxLegalBalls - legalSoFar);
      const target = liveMatch.target || null;
      const runsRequired =
        target && (liveMatch.currentInnings || 1) === 2
          ? Math.max(0, target - (activeInn?.runs || 0))
          : null;
      const requiredRunRate =
        runsRequired !== null && ballsRemaining > 0
          ? ((runsRequired * 6) / ballsRemaining).toFixed(2)
          : null;
      liveMatchDetail = {
        matchId: liveMatch.matchId,
        matchNumber: activeFx?.matchNumber || liveMatch.metadata?.matchNumber || null,
        stage: activeFx?.stage || liveMatch.metadata?.stage || 'League',
        title: liveMatch.title,
        venue: liveMatch.venue,
        teamA: activeFx?.teamA || { name: liveMatch.teams?.teamA, shortName: liveMatch.teams?.teamA },
        teamB: activeFx?.teamB || { name: liveMatch.teams?.teamB, shortName: liveMatch.teams?.teamB },
        currentInnings: liveMatch.currentInnings || 1,
        status: liveMatch.status,
        target,
        runsRequired,
        ballsRemaining,
        requiredRunRate,
        scores: sc.innings.map((i) => ({
          innings: i.innings,
          battingTeam: i.battingTeam,
          runs: i.runs,
          wickets: i.wickets,
          oversDisplay: i.oversDisplay,
          runRate: i.runRate,
        })),
        currentBatters,
        currentBowler,
        recentBalls: liveBalls.slice(-12).reverse(),
        lastCommentary: lastBall?.commentary || '',
        totalBalls: liveBalls.length,
      };
    }
    const nextMatch =
      leagueFixtures.find((f) => f.status === 'SCHEDULED') ||
      playoffs.find((f) => f.status === 'SCHEDULED') ||
      null;
    const { orangeCap, purpleCap } = this.getTopCaps(meta.playerStats);

    const completedLeague = leagueFixtures.filter((f) => f.status === 'COMPLETED').length;
    const completedPlayoffs = playoffs.filter((f) => f.status === 'COMPLETED').length;
    const schedulerHealth = {
      running: Boolean(this.timer),
      status: meta.tournamentStatus || 'IDLE',
      safetyBlocked: isSafetyBlocked,
      blockedReason,
      currentMatchId: meta.activeMatchId || null,
      queuePosition: completedLeague + completedPlayoffs + (meta.activeMatchId ? 1 : 0),
      totalQueue: leagueFixtures.length + playoffs.length,
      lastBallTimestamp: this.lastBallTimestamp,
      lastError: this.lastError,
      ballIntervalMs: meta.ballIntervalMs || DEFAULT_BALL_INTERVAL_MS,
      allowFutureOverride: meta.allowFutureOverride !== false,
      autoProgress: meta.autoProgress !== false,
      simulationMode: true,
    };

    return {
      competitionId: SIM_COMPETITION_ID,
      competitionName: SIM_COMPETITION_NAME,
      season: SIM_SEASON,
      dataClassification: 'SIMULATED',
      label: SIM_LABEL,
      initialized: true,
      tournamentStatus: meta.tournamentStatus || 'IDLE',
      ballIntervalMs: meta.ballIntervalMs || DEFAULT_BALL_INTERVAL_MS,
      databaseTarget: dbTarget,
      schedulerHealth,
      progress: {
        totalLeague: leagueFixtures.length,
        completedLeague,
        totalPlayoffs: playoffs.length,
        completedPlayoffs,
      },
      liveMatch,
      liveMatchDetail,
      nextMatch,
      pointsTable: table,
      playoffs,
      champion: meta.champion || null,
      runnerUp: meta.runnerUp || null,
      orangeCap,
      purpleCap,
      validation: meta.validation || null,
      logs: meta.logs || [],
    };
  }

  async getFixtures({ stage = 'all', status = '' } = {}) {
    const doc = await this.loadStateDoc();
    let list = [];
    if (doc?.metadata?.fixtures?.length) {
      if (stage === 'league') list = doc.metadata.fixtures;
      else if (stage === 'playoffs') list = doc.metadata.playoffs || [];
      else list = [...doc.metadata.fixtures, ...(doc.metadata.playoffs || [])];
    } else {
      const { fixtures } = generateIpl2027SimSchedule();
      list = stage === 'playoffs' ? [] : fixtures;
    }

    if (status) {
      const up = String(status).toUpperCase();
      list = list.filter((f) => f.status === up);
    }
    list = sortFixturesByScheduleOrder(list);
    return {
      competitionId: SIM_COMPETITION_ID,
      dataClassification: 'SIMULATED',
      label: SIM_LABEL,
      total: list.length,
      fixtures: list,
    };
  }

  async getMatchDetail(matchId) {
    const models = getSimModels();
    if (!models) return null;
    const match = await models.Match.findOne({ matchId }).lean();
    if (!match) return null;
    const balls = await models.Ball.find({ matchId }).sort({ seq: 1 }).lean();
    const scorecard = computeMatchScorecard(match, balls);
    return {
      dataClassification: 'SIMULATED',
      label: SIM_LABEL,
      match: scorecard.match,
      innings: scorecard.innings,
      recentBalls: balls.slice(-24).reverse(),
    };
  }
}

const defaultService = new IplTournamentService();

module.exports = defaultService;
module.exports.IplTournamentService = IplTournamentService;
module.exports.STATE_DOC_ID = STATE_DOC_ID;
