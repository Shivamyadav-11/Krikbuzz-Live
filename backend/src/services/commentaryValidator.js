/**
 * Strict grounding validator for AI-generated cricket commentary lines.
 * Rejects any line containing a number or proper player name not present in that ball's data.
 */

const COMMON_CAPITALIZED_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'for', 'into', 'onto', 'over', 'from', 'with', 'that', 'this',
  'in', 'on', 'at', 'by', 'to', 'of', 'as', 'it', 'is', 'was', 'no', 'not', 'yes', 'oh', 'what',
  'out', 'bowled', 'caught', 'run', 'runs', 'four', 'fours', 'six', 'sixes', 'dot', 'wide', 'wides',
  'lbw', 'stumped', 'bye', 'byes', 'leg', 'off', 'mid', 'extra', 'extras', 'wicket', 'wickets',
  'free', 'hit', 'great', 'brilliant', 'lovely', 'crisp', 'clean', 'massive', 'huge', 'tight',
  'smart', 'sharp', 'quick', 'safe', 'solid', 'calm', 'good', 'bad', 'short', 'full', 'good-length',
  'yorker', 'bouncer', 'drive', 'pull', 'cut', 'sweep', 'flick', 'glance', 'loft', 'powerplay',
  'boundary', 'single', 'double', 'triple', 'innings', 'match', 'ball', 'balls', 'delivery',
  'crease', 'stumps', 'keeper', 'slip', 'point', 'cover', 'gully', 'square', 'fine', 'deep',
  'long', 'third', 'man', 'straight', 'down', 'up', 'back', 'forward', 'pressure', 'breakthrough',
  'classic', 'textbook', 'superb', 'clinical', 'dangerous', 'tame', 'quiet', 'tidy', 'big',
  'beauty', 'stunning', 'edge', 'edges', 'appeal', 'score', 'team', 'bat', 'bowler', 'batter',
  'batsman', 'striker', 'monday', 'sunday', 'cricket', 'drama', 'fireworks', 'gone', 'boom',
  'smash', 'smashes', 'cracks', 'finds', 'beats', 'misses', 'takes', 'sends', 'moves', 'keeps',
  'he', 'she', 'they', 'their', 'his', 'her', 'there', 'here', 'now', 'just', 'after', 'before',
]);

function extractAllowedNumbers(ball = {}, context = {}) {
  const nums = new Set();
  const addNum = (v) => {
    if (v === null || v === undefined) return;
    const str = String(v);
    const matches = str.match(/\d+(?:\.\d+)?/g);
    if (matches) {
      for (const m of matches) {
        nums.add(m);
        const n = Number(m);
        if (Number.isFinite(n)) {
          nums.add(String(n));
          // Include integer parts of overs like 4.3 -> 4 and 3
          if (m.includes('.')) {
            m.split('.').forEach((part) => nums.add(String(Number(part))));
          }
        }
      }
    }
  };

  addNum(ball.runs);
  addNum(ball.totalBallRuns);
  addNum(ball.wickets);
  addNum(ball.over);
  addNum(ball.ball);
  addNum(ball.displayOver);
  addNum(ball.seq);
  addNum(ball.innings);
  if (ball.extras) {
    addNum(ball.extras.total);
    addNum(ball.extras.wides);
    addNum(ball.extras.noBalls);
    addNum(ball.extras.byes);
    addNum(ball.extras.legByes);
  }
  addNum(context.totalRuns);
  addNum(context.totalWickets);
  addNum(context.oversDisplay);

  // Common single-ball run words mapped numerically if literal digits used
  if (Number(ball.runs) === 4 || Number(ball.totalBallRuns) === 4) nums.add('4');
  if (Number(ball.runs) === 6 || Number(ball.totalBallRuns) === 6) nums.add('6');
  if (Number(ball.runs) === 1) nums.add('1');
  if (Number(ball.runs) === 2) nums.add('2');
  if (Number(ball.runs) === 3) nums.add('3');
  if (Number(ball.runs) === 0) nums.add('0');

  return nums;
}

function extractAllowedNameTokens(ball = {}, context = {}) {
  const allowed = new Set();
  const sources = [
    ball.batsman,
    ball.nonStriker,
    ball.bowler,
    ball.dismissedPlayer,
    ball.wicketType,
    context.battingTeam,
    context.bowlingTeam,
  ];
  for (const s of sources) {
    if (!s || typeof s !== 'string') continue;
    for (const token of s.split(/[^A-Za-z0-9']+/).filter(Boolean)) {
      allowed.add(token.toLowerCase());
      if (token.endsWith("'s")) allowed.add(token.slice(0, -2).toLowerCase());
    }
  }
  return allowed;
}

function validateCommentaryLine(line, ball = {}, context = {}) {
  if (typeof line !== 'string') {
    return { valid: false, reason: 'NOT_STRING' };
  }
  const clean = line.trim().replace(/^["']|["']$/g, '');
  if (!clean) {
    return { valid: false, reason: 'EMPTY' };
  }
  if (clean.length > 240) {
    return { valid: false, reason: 'TOO_LONG' };
  }

  // 1. Strict numeric grounding: reject ANY number not present in this ball's facts
  const allowedNumbers = extractAllowedNumbers(ball, context);
  const foundNumbers = clean.match(/\d+(?:\.\d+)?/g) || [];
  for (const num of foundNumbers) {
    const normalized = String(Number(num));
    if (!allowedNumbers.has(num) && !allowedNumbers.has(normalized)) {
      return { valid: false, reason: `UNGROUNDED_NUMBER:${num}` };
    }
  }

  // 2. Reject score slash patterns (e.g. 120/3) unless matching totalRuns/totalWickets
  const scoreMatches = clean.match(/\b(\d+)\s*\/\s*(\d+)\b/g) || [];
  const expectedScore = `${context.totalRuns}/${context.totalWickets}`;
  for (const sm of scoreMatches) {
    const compact = sm.replace(/\s+/g, '');
    if (compact !== expectedScore) {
      return { valid: false, reason: `UNGROUNDED_SCORE:${compact}` };
    }
  }

  // 3. Strict proper-noun / player-name grounding
  const allowedNames = extractAllowedNameTokens(ball, context);
  // Inspect tokens with position relative to sentence boundaries
  const segments = clean.split(/(?<=[.!?])\s+/);
  for (const seg of segments) {
    const words = seg.match(/[A-Z][a-zA-Z']+/g) || [];
    for (let idx = 0; idx < words.length; idx += 1) {
      const rawWord = words[idx].replace(/'s$/i, '');
      // Skip acronyms like LBW, MMV, IND (all caps) unless length > 1 mixed case
      if (rawWord === rawWord.toUpperCase() && rawWord.length <= 5) {
        continue;
      }
      const lower = rawWord.toLowerCase();
      if (allowedNames.has(lower)) continue;
      if (COMMON_CAPITALIZED_WORDS.has(lower)) continue;

      // Check if word is at the very start of the sentence (ignore common capitalized verb/opener)
      const isSentenceStart = seg.trimStart().startsWith(words[idx]);
      if (isSentenceStart) {
        // Still reject if followed immediately by another capitalized unknown word (likely a full name e.g. "Virat Kohli")
        const nextWordMatch = seg.match(new RegExp(`^${words[idx]}\\s+([A-Z][a-z]+)`));
        if (!nextWordMatch) continue;
        const nextLower = nextWordMatch[1].toLowerCase();
        if (allowedNames.has(nextLower) || COMMON_CAPITALIZED_WORDS.has(nextLower)) continue;
      }

      return { valid: false, reason: `UNGROUNDED_NAME:${rawWord}` };
    }
  }

  return { valid: true, clean };
}

module.exports = {
  extractAllowedNumbers,
  extractAllowedNameTokens,
  validateCommentaryLine,
};
