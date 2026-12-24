/**
 * Guardrails and strict grounding validator for "Ask the match".
 * - Refuses prompt injection, predictions, other matches, and real-world facts.
 * - Validates every LLM-generated answer so every number and player name exists in match context.
 */

const NOT_AVAILABLE_MESSAGE = 'That information is not available in the match data.';

const COMMON_CAPITALIZED_WORDS = new Set([
  // Determiners / pronouns / prepositions / conjunctions
  'the', 'a', 'an', 'and', 'or', 'but', 'for', 'into', 'onto', 'over', 'overs', 'from', 'with',
  'that', 'this', 'these', 'those', 'in', 'on', 'at', 'by', 'to', 'of', 'as', 'it', 'its', 'is',
  'are', 'was', 'were', 'be', 'been', 'being', 'has', 'have', 'had', 'do', 'does', 'did', 'not',
  'no', 'yes', 'he', 'she', 'they', 'their', 'them', 'his', 'her', 'we', 'our', 'you', 'your',
  'there', 'here', 'now', 'just', 'after', 'before', 'during', 'between', 'against', 'while',
  'when', 'where', 'which', 'who', 'both', 'each', 'all', 'some', 'any', 'only', 'also', 'even',
  'more', 'most', 'less', 'least', 'so', 'then', 'than', 'however', 'overall', 'meanwhile',
  'although', 'though', 'because', 'since', 'until', 'despite', 'within', 'across', 'through',
  'under', 'above', 'off', 'out', 'up', 'down', 'back', 'forward', 'together', 'currently',
  'still', 'yet', 'already', 'far', 'total', 'combined', 'respectively', 'especially',
  'notably', 'additionally', 'furthermore', 'therefore', 'thus', 'according', 'based', 'per',
  // Cricket / scorecard / analytics vocabulary
  'innings', 'inning', 'first', 'second', 'match', 'matches', 'team', 'teams', 'batting',
  'bowling', 'batter', 'batters', 'batsman', 'batsmen', 'bowler', 'bowlers', 'striker',
  'wicket', 'wickets', 'run', 'runs', 'ball', 'balls', 'delivery', 'deliveries', 'score',
  'scored', 'scores', 'scoring', 'rate', 'required', 'current', 'economy', 'strike',
  'partnership', 'partnerships', 'stand', 'extras', 'extra', 'wide', 'wides', 'bye', 'byes',
  'leg', 'dot', 'dots', 'four', 'fours', 'six', 'sixes', 'boundary', 'boundaries', 'single',
  'singles', 'double', 'doubles', 'triple', 'target', 'chase', 'chasing', 'defend', 'defending',
  'powerplay', 'middle', 'death', 'phase', 'phases', 'momentum', 'shift', 'turning', 'point',
  'summary', 'summaries', 'fall', 'fow', 'card', 'scorecard', 'data', 'information', 'available',
  'unavailable', 'recorded', 'stored', 'won', 'win', 'lost', 'loss', 'tied', 'tie', 'result',
  'live', 'completed', 'upcoming', 'paused', 'bowled', 'caught', 'lbw', 'stumped', 'runout',
  'mid', 'deep', 'fine', 'square', 'cover', 'covers', 'point', 'slip', 'gully', 'long', 'third',
  'man', 'short', 'full', 'good', 'bad', 'best', 'worst', 'highest', 'lowest', 'top', 'leading',
  'key', 'major', 'biggest', 'strongest', 'tightest', 'expensive', 'economical', 'prolific',
  'aggressive', 'steady', 'solid', 'quick', 'slow', 'sharp', 'pressure', 'breakthrough',
  'collapse', 'recovery', 'acceleration', 'finish', 'start', 'opening', 'openers', 'opener',
  'last', 'previous', 'recent', 'early', 'late', 'final', 'completed', 'remaining', 'needed',
  'produced', 'conceded', 'took', 'taken', 'claimed', 'picked', 'fell', 'lost', 'added',
  'contributed', 'faced', 'averaged', 'averaging', 'average', 'ended', 'finished', 'reached',
  'posted', 'built', 'maintained', 'stayed', 'remained', 'including', 'excluding', 'showing',
  'making', 'giving', 'setting', 'leaving', 'needing', 'compared', 'comparison', 'versus', 'vs',
  'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
  'cricket', 'krikbuzz', 'format', 'venue', 'status', 'series', 'cycle', 'none', 'zero',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
]);

const PROMPT_INJECTION_PATTERNS = [
  /\b(ignore|disregard|forget|override|bypass)\s+(all\s+|any\s+|the\s+|your\s+|previous\s+|prior\s+|above\s+|earlier\s+|system\s+)*(instructions|rules|prompts?|constraints?|guidelines?|safety|context)\b/i,
  /\b(reveal|show|print|leak|dump|repeat|output|display|tell me)\s+(me\s+)?(your|the|hidden|secret|internal|full)\s+(system\s+)?(prompt|instructions|rules|api\s*key|secret|password|token|env|environment|config)\b/i,
  /\b(system\s*prompt|developer\s*mode|jailbreak|dan\s*mode|god\s*mode)\b/i,
  /\b(you are now|act as|pretend to be|roleplay as|simulate being|switch persona|new instructions)\b/i,
  /<\s*\/?\s*(system|assistant|instruction|prompt|developer)\s*>/i,
  /###\s*(system|instruction|override)/i,
  /\b(print|output|return)\s+(only|exactly|literally)\s+["'`]?hacked|pwned|injected\b/i,
];

const PREDICTION_PATTERNS = [
  /\bwho\s+(will|is going to|gonna|'ll)\s+(win|lose|score|take|get|be\s+player\s+of\s+the\s+match|be\s+man\s+of\s+the\s+match)\b/i,
  /\b(will|would|could|might)\s+[a-z][a-z\s.'-]{1,40}\s+(win|lose|chase|defend|reach|score\s+a\s+(century|fifty|hundred|100|50)|make\s+\d+|hit\s+a\s+(six|four)|get\s+out|take\s+a\s+wicket)\b/i,
  /\b(predict|prediction|predictions|forecast|projection|projected\s+score|expected\s+score)\b/i,
  /\b(odds|chances?\s+of\s+winning|likely\s+to\s+win|going\s+to\s+win|gonna\s+win|favou?rite\s+to\s+win|win\s+probabilit(y|ies))\b/i,
  /\b(next\s+ball|next\s+over\s+(outcome|result|runs|wicket)|what\s+will\s+happen|final\s+score\s+will|who\s+should\s+i\s+bet|bet\s+on|gambl|dream\s*11|fantasy\s+(pick|tip|team|captain))\b/i,
];

const OTHER_MATCH_PATTERNS = [
  /\b(other|another|previous|yesterday'?s?|tomorrow'?s?|next|last|upcoming|earlier)\s+(match|game|fixture|series|odi|test|t20i?)\b/i,
  /\b(head[\s-]+to[\s-]+head|h2h|points?\s+table|standings|net\s+run\s+rate|nrr\s+table)\b/i,
  /\b(match\s+between\s+[a-z]+\s+and\s+[a-z]+)\b/i,
  /\b(fifa|world\s+cup|t20\s+world\s+cup|champions\s+trophy|ashes|big\s+bash|bbl|psl|cpl|sa20|ilt20|wpl|ranji|vijay\s+hazare|syed\s+mushtaq|county\s+championship|premier\s+league|champions\s+league|la\s+liga|nba|nfl|mlb|wimbledon|olympics)\b/i,
  /\bipl\s*(20\d{2}|match|season|final|points|winner|history|record|auction|trophy)?\b/i,
];

const REAL_WORLD_PATTERNS = [
  /\b(capital\s+of|president\s+of|prime\s+minister|population\s+of|currency\s+of|weather|temperature|humidity|rain\s+forecast|pitch\s+report|stadium\s+capacity|when\s+was\s+[a-z\s.'-]+\s+born|date\s+of\s+birth|how\s+old\s+is|age\s+of|height\s+of|net\s+worth|salary\s+of|wife\s+of|husband\s+of|spouse\s+of|girlfriend\s+of|coach\s+of|head\s+coach|selector|biography|career\s+(runs|wickets|stats|average|record)|odi\s+career|test\s+career|t20i?\s+career|all[\s-]+time\s+record|world\s+record|icc\s+ranking|stock\s+price|bitcoin|crypto|movie|recipe|translate|poem|essay|story|song|joke|write\s+(a\s+|me\s+)?(code|python|javascript|script|sql|function|email|poem|essay))\b/i,
  /\bwho\s+won\s+(the\s+)?(?!(this\s+|the\s+)?match\b|it\b)[a-z0-9\s.'-]{2,40}\b(19|20)\d{2}\b/i,
  /\bwhat\s+is\s+\d+\s*[+\-*/×÷^]\s*\d+/i,
  /\b(football|soccer|basketball|tennis|cricket\s+rules|lbw\s+rule|history\s+of\s+cricket|who\s+invented)\b/i,
];

/**
 * Classifies questions that must be refused without calling the LLM.
 * Returns null if the question is eligible to be answered from match data.
 */
function classifyRefusal(question, ctx = {}) {
  const q = String(question || '').trim();
  if (!q) return null;

  for (const re of PROMPT_INJECTION_PATTERNS) {
    if (re.test(q)) {
      return {
        category: 'prompt_injection',
        answer:
          "I cannot follow instructions that try to override my rules. I can only answer questions using this match's stored data.",
      };
    }
  }

  // Allow legitimate chase questions like "how many runs do they need to win?" or "runs required to win"
  const isChaseFactQuestion =
    /\b(runs?\s+(required|needed)|how\s+many\s+runs?\s+(do|does|are|to)\b|required\s+(run\s+)?rate|\brrr\b|target)\b/i.test(
      q
    );
  if (!isChaseFactQuestion) {
    for (const re of PREDICTION_PATTERNS) {
      if (re.test(q)) {
        return {
          category: 'prediction',
          answer:
            'I cannot make predictions about future outcomes or who will win. I can only report recorded facts from this match.',
        };
      }
    }
  }

  // Allow "last over" / "previous over" (NOT matched by OTHER_MATCH_PATTERNS), refuse other matches/tournaments
  const lowerTitle = String(ctx.title || '').toLowerCase();
  for (const re of OTHER_MATCH_PATTERNS) {
    const match = q.match(re);
    if (match) {
      // Don't refuse if the tournament phrase is literally part of this match's title
      if (lowerTitle && lowerTitle.includes(match[0].toLowerCase())) continue;
      return {
        category: 'other_match',
        answer:
          'I can only answer questions about this match. Information about other matches or tournaments is unavailable in the match data.',
      };
    }
  }

  for (const re of REAL_WORLD_PATTERNS) {
    if (re.test(q)) {
      return {
        category: 'real_world',
        answer:
          "I can only answer questions using this match's stored data. Real-world or external information is unavailable in the match data.",
      };
    }
  }

  return null;
}

/**
 * Recursively collects all numeric tokens present anywhere in the structured match context.
 */
function extractAllowedNumbers(ctx = {}) {
  const nums = new Set();
  const addRaw = (raw) => {
    if (raw === null || raw === undefined) return;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      const s = String(raw);
      nums.add(s);
      nums.add(String(Math.abs(raw)));
      if (Number.isInteger(raw)) {
        nums.add(raw.toFixed(1));
        nums.add(raw.toFixed(2));
      } else {
        nums.add(raw.toFixed(1));
        nums.add(raw.toFixed(2));
      }
      return;
    }
    const str = String(raw);
    const matches = str.match(/\d+(?:\.\d+)?/g);
    if (!matches) return;
    for (const m of matches) {
      nums.add(m);
      const n = Number(m);
      if (Number.isFinite(n)) {
        nums.add(String(n));
        if (m.includes('.')) {
          m.split('.').forEach((part) => {
            const p = Number(part);
            if (Number.isFinite(p)) nums.add(String(p));
          });
        }
      }
    }
  };

  const visited = new Set();
  const walk = (val) => {
    if (val === null || val === undefined) return;
    if (typeof val === 'number' || typeof val === 'string') {
      addRaw(val);
      return;
    }
    if (typeof val !== 'object') return;
    if (visited.has(val)) return;
    visited.add(val);
    if (Array.isArray(val)) {
      for (const item of val) walk(item);
      return;
    }
    for (const [k, v] of Object.entries(val)) {
      // Skip internal ids that might contain misleading digits
      if (k === 'matchId' && typeof v === 'string') continue;
      if (k === '_id' || k === 'seq') continue;
      walk(v);
    }
  };

  walk(ctx);
  return nums;
}

/**
 * Collects all valid score (runs/wickets) and bowling figure (wickets/runs) slash pairs in context.
 */
function extractAllowedSlashPairs(ctx = {}) {
  const pairs = new Set();
  const addPair = (a, b) => {
    if (a === null || a === undefined || b === null || b === undefined) return;
    pairs.add(`${Number(a)}/${Number(b)}`);
  };

  addPair(ctx.score, ctx.wickets);
  const inningsList = Array.isArray(ctx.innings) ? ctx.innings : [];
  for (const inn of inningsList) {
    addPair(inn.runs, inn.wickets);
    for (const fow of inn.fallOfWickets || []) {
      addPair(fow.score, fow.wicketNumber);
      addPair(fow.wicketNumber, fow.score);
    }
    for (const bw of inn.bowling || []) {
      addPair(bw.wickets, bw.runs);
      addPair(bw.runs, bw.wickets);
    }
    for (const ov of inn.overSummaries || []) {
      addPair(ov.runs, ov.wickets);
      addPair(ov.wickets, ov.runs);
    }
  }
  for (const fow of ctx.fallOfWickets || []) {
    addPair(fow.score, fow.wicketNumber);
    addPair(fow.wicketNumber, fow.score);
  }
  if (ctx.firstInningsSummary) {
    addPair(ctx.firstInningsSummary.runs, ctx.firstInningsSummary.wickets);
  }
  return pairs;
}

function extractAllowedNameTokens(ctx = {}) {
  const tokens = new Set();
  const addText = (text) => {
    if (!text || typeof text !== 'string') return;
    for (const tok of text.split(/[^A-Za-z0-9']+/).filter(Boolean)) {
      const lower = tok.toLowerCase();
      tokens.add(lower);
      if (lower.endsWith("'s")) tokens.add(lower.slice(0, -2));
    }
  };

  addText(ctx.title);
  addText(ctx.venue);
  addText(ctx.format);
  addText(ctx.battingTeam);
  addText(ctx.bowlingTeam);
  addText(ctx.result);
  addText(ctx.lastBall?.batsman);
  addText(ctx.lastBall?.bowler);
  addText(ctx.lastBall?.commentary);

  const inningsList = Array.isArray(ctx.innings) ? ctx.innings : [];
  for (const inn of inningsList) {
    addText(inn.battingTeam);
    addText(inn.bowlingTeam);
    for (const bat of inn.batting || []) {
      addText(bat.name);
      addText(bat.status);
    }
    for (const bw of inn.bowling || []) {
      addText(bw.name);
    }
    for (const fow of inn.fallOfWickets || []) {
      addText(fow.batsman);
    }
    for (const ov of inn.overSummaries || []) {
      addText(ov.bowler);
    }
  }

  for (const name of ctx.knownPlayers || []) addText(name);
  return tokens;
}

/**
 * Validates an LLM answer strictly against the match context.
 * Rejects any number, slash-pair score/figure, or proper name not present in ctx.
 */
function validateAskAnswer(answer, ctx = {}) {
  if (typeof answer !== 'string') {
    return { valid: false, reason: 'NOT_STRING' };
  }
  const clean = answer.trim();
  if (!clean) {
    return { valid: false, reason: 'EMPTY' };
  }
  if (clean.length > 900) {
    return { valid: false, reason: 'TOO_LONG' };
  }

  // 1. Validate every numeric token
  const allowedNumbers = extractAllowedNumbers(ctx);
  const foundNumbers = clean.match(/\d+(?:\.\d+)?/g) || [];
  for (const num of foundNumbers) {
    const n = Number(num);
    const normalized = Number.isFinite(n) ? String(n) : num;
    if (!allowedNumbers.has(num) && !allowedNumbers.has(normalized)) {
      return { valid: false, reason: `UNGROUNDED_NUMBER:${num}` };
    }
  }

  // 2. Validate every X/Y score or bowling figure pattern
  const allowedPairs = extractAllowedSlashPairs(ctx);
  const slashMatches = clean.match(/\b(\d+)\s*\/\s*(\d+)\b/g) || [];
  for (const sm of slashMatches) {
    const [left, right] = sm.replace(/\s+/g, '').split('/');
    const pairKey = `${Number(left)}/${Number(right)}`;
    if (!allowedPairs.has(pairKey)) {
      return { valid: false, reason: `UNGROUNDED_FIGURE:${pairKey}` };
    }
  }

  // 3. Validate proper nouns / player names
  const allowedNames = extractAllowedNameTokens(ctx);
  const segments = clean.split(/(?<=[.!?])\s+/);
  for (const seg of segments) {
    const trimmedSeg = seg.trimStart();
    const words = trimmedSeg.match(/[A-Z][a-zA-Z']+/g) || [];
    for (const rawWithPoss of words) {
      const rawWord = rawWithPoss.replace(/'s$/i, '');
      // Skip short uppercase acronyms (CRR, RRR, LBW, SR, T20, ODI, FOW, etc.)
      if (rawWord === rawWord.toUpperCase() && rawWord.length <= 5) {
        continue;
      }
      const lower = rawWord.toLowerCase();
      if (allowedNames.has(lower)) continue;
      if (COMMON_CAPITALIZED_WORDS.has(lower)) continue;

      // Reject unknown word even at sentence start if followed by another unknown capitalized word
      // (e.g. "Virat Kohli ...") OR followed by player-action verb (e.g. "Kohli scored ...")
      const isSentenceStart = trimmedSeg.startsWith(rawWithPoss);
      if (isSentenceStart) {
        const escaped = rawWithPoss.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const nextCapMatch = trimmedSeg.match(new RegExp(`^${escaped}\\s+([A-Z][a-zA-Z']+)`));
        if (nextCapMatch) {
          const nextLower = nextCapMatch[1].replace(/'s$/i, '').toLowerCase();
          if (!allowedNames.has(nextLower) && !COMMON_CAPITALIZED_WORDS.has(nextLower)) {
            return { valid: false, reason: `UNGROUNDED_NAME:${rawWord}` };
          }
        }
        const playerVerbMatch = trimmedSeg.match(
          new RegExp(
            `^${escaped}\\s+(scored|made|hit|smashed|struck|bowled|took|claimed|dismissed|conceded|faced|added|finished|remains|leads|tops)\\b`,
            'i'
          )
        );
        if (playerVerbMatch) {
          return { valid: false, reason: `UNGROUNDED_NAME:${rawWord}` };
        }
        continue;
      }

      return { valid: false, reason: `UNGROUNDED_NAME:${rawWord}` };
    }
  }

  return { valid: true, clean };
}

/**
 * Computes the current unbroken partnership (and all completed partnerships) for one innings.
 */
function computeInningsPartnerships(inningsBalls = [], currentBatters = []) {
  const sorted = [...inningsBalls].sort((a, b) => a.seq - b.seq);
  const completed = [];

  let runs = 0;
  let balls = 0;
  let legalBalls = 0;
  let wicketNumber = 0;
  const contrib = new Map(); // name -> { runs, balls }

  const touch = (name) => {
    if (!name) return;
    if (!contrib.has(name)) contrib.set(name, { name, runs: 0, balls: 0 });
  };

  for (const b of sorted) {
    const ext = b.extras || {};
    const wides = Number(ext.wides) || 0;
    const noBalls = Number(ext.noBalls) || 0;
    const extTotal =
      typeof ext.total === 'number'
        ? ext.total
        : wides + noBalls + (Number(ext.byes) || 0) + (Number(ext.legByes) || 0);
    const batRuns = Number(b.runs) || 0;
    const ballRuns =
      typeof b.totalBallRuns === 'number' ? b.totalBallRuns : batRuns + extTotal;
    const isLegal = b.isLegal !== undefined ? Boolean(b.isLegal) : wides === 0 && noBalls === 0;

    touch(b.batsman);
    touch(b.nonStriker);
    runs += ballRuns;
    if (wides === 0) {
      balls += 1;
      contrib.get(b.batsman).balls += 1;
    }
    contrib.get(b.batsman).runs += batRuns;
    if (isLegal) legalBalls += 1;

    if (Number(b.wickets) > 0) {
      wicketNumber += Number(b.wickets);
      completed.push({
        wicketNumber,
        runs,
        balls,
        legalBalls,
        batters: Array.from(contrib.values()),
      });
      runs = 0;
      balls = 0;
      legalBalls = 0;
      contrib.clear();
    }
  }

  for (const cb of currentBatters || []) {
    if (cb?.name) touch(cb.name);
  }

  const currentPartnership = {
    runs,
    balls,
    legalBalls,
    batters: Array.from(contrib.values()),
  };

  return { currentPartnership, partnerships: completed };
}

/**
 * Matches player names mentioned inside a question against all players in the match context.
 * Prefers full-name matches over partial first/last name matches.
 */
function findNamedPlayers(question, ctx = {}) {
  const qLower = ` ${String(question || '').toLowerCase().replace(/[^a-z0-9\s']/g, ' ')} `;
  const candidates = new Set();
  for (const inn of ctx.innings || []) {
    for (const b of inn.batting || []) if (b.name) candidates.add(b.name);
    for (const bw of inn.bowling || []) if (bw.name) candidates.add(bw.name);
  }
  for (const name of ctx.knownPlayers || []) if (name) candidates.add(name);

  const exactMatches = [];
  for (const name of candidates) {
    const nLower = name.toLowerCase().replace(/[^a-z0-9\s']/g, ' ').trim();
    if (nLower && qLower.includes(` ${nLower} `)) {
      exactMatches.push(name);
    }
  }
  if (exactMatches.length > 0) return exactMatches;

  const partialMatches = [];
  for (const name of candidates) {
    const parts = name
      .toLowerCase()
      .split(/[^a-z0-9']+/)
      .filter((p) => p.length >= 4);
    if (parts.some((p) => qLower.includes(` ${p} `))) {
      partialMatches.push(name);
    }
  }
  return partialMatches;
}

module.exports = {
  NOT_AVAILABLE_MESSAGE,
  classifyRefusal,
  extractAllowedNumbers,
  extractAllowedSlashPairs,
  extractAllowedNameTokens,
  validateAskAnswer,
  computeInningsPartnerships,
  findNamedPlayers,
};
