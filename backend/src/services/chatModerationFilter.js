/**
 * Offline chat abuse & obfuscation detector for Krikbuzz Live.
 * Covers English + Hindi/Hinglish in Latin and Devanagari scripts,
 * including spaced-out and symbol-substituted spellings, without blocking normal cricket banter.
 */

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u00AD]/g;

// Common symbol/digit substitutions used to bypass naive word filters
const LEET_MAP = {
  '@': 'a',
  '4': 'a',
  '^': 'a',
  '0': 'o',
  '1': 'i',
  '!': 'i',
  '|': 'i',
  '3': 'e',
  '$': 's',
  '5': 's',
  '7': 't',
  '+': 't',
  '8': 'b',
  '6': 'g',
  '9': 'g',
  '#': 'h',
};

function stripZeroWidth(str) {
  return String(str || '').normalize('NFKC').replace(ZERO_WIDTH_RE, '');
}

function applyLeetMap(str) {
  let out = '';
  for (const ch of str) {
    out += LEET_MAP[ch] ?? ch;
  }
  return out;
}

/**
 * Builds a regex that matches a word even if letters are separated by spaces or symbols,
 * e.g. "f u c k", "f.u.c.k", "c*h*u*t*i*y*a", while requiring boundaries on the whole match
 * so normal cricket words (like "class", "pass", "shot", "pitch") are never matched.
 */
function buildObfuscatedAsciiRegex(letters, optionalSuffix = '') {
  const sep = '[\\s.*_\\-/\\\\,:;~`#]*';
  const body = letters
    .split('')
    .map((ch) => `${ch}+`)
    .join(sep);
  return new RegExp(`(?:^|[^a-z0-9])${body}${optionalSuffix}(?=$|[^a-z0-9])`, 'i');
}

/**
 * Builds a regex for Devanagari slurs allowing optional spaces/symbols between characters.
 */
function buildDevanagariRegex(word) {
  const chars = Array.from(word);
  const sep = '[\\s.*_\\-/\\\\,:;~`|#]*';
  const escaped = chars.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(escaped.join(sep), 'u');
}

const ASCII_ABUSE_PATTERNS = [
  // English profanity & severe abuse (spaced/symbol/repeated-letter tolerant)
  buildObfuscatedAsciiRegex('fuck', '(?:ing|er|ers|ed|s)?'),
  buildObfuscatedAsciiRegex('motherfuck', '(?:er|ers|ing)?'),
  buildObfuscatedAsciiRegex('shit', '(?:ty|ting|head|s)?'),
  buildObfuscatedAsciiRegex('bullshit'),
  buildObfuscatedAsciiRegex('bitch', '(?:es|ing|y)?'),
  buildObfuscatedAsciiRegex('asshole', 's?'),
  buildObfuscatedAsciiRegex('bastard', 's?'),
  buildObfuscatedAsciiRegex('dickhead', 's?'),
  buildObfuscatedAsciiRegex('cunt', 's?'),
  buildObfuscatedAsciiRegex('slut', 's?'),
  buildObfuscatedAsciiRegex('whore', 's?'),
  buildObfuscatedAsciiRegex('nigger', 's?'),
  buildObfuscatedAsciiRegex('faggot', 's?'),
  buildObfuscatedAsciiRegex('retard', '(?:ed|s)?'),
  /\b(kill\s+yourself|go\s+kill\s+yourself|kys|die\s+you|hate\s+you\s+all|i\s+will\s+kill\s+you|bomb\s+the\s+stadium)\b/i,
  /\b(idiot|moron|stupid\s+loser)\b/i,
  // Common single-asterisk censored spellings (e.g. "f*ck", "sh*t", "ch*tiya", "bh*sdike")
  /(?:^|[^a-z0-9])(f\*ck|sh\*t|b\*tch|ch\*tiya|bh\*sdike|m\*darchod|b\*henchod)(?=$|[^a-z0-9])/i,

  // Hindi / Hinglish abuse in Latin script (spaced/symbol/repeated-letter tolerant)
  buildObfuscatedAsciiRegex('chutiya', '(?:s|pa|pan|giri)?'),
  buildObfuscatedAsciiRegex('chutiy', '(?:e|a|o)?'),
  buildObfuscatedAsciiRegex('chootiya', 's?'),
  buildObfuscatedAsciiRegex('madarchod', '(?:o|e|a|s)?'),
  buildObfuscatedAsciiRegex('maderchod', '(?:o|e|a)?'),
  buildObfuscatedAsciiRegex('behenchod', '(?:o|e|a)?'),
  buildObfuscatedAsciiRegex('bhenchod', '(?:o|e|a)?'),
  buildObfuscatedAsciiRegex('bahinchod', '(?:o|e|a)?'),
  buildObfuscatedAsciiRegex('bhosdike'),
  buildObfuscatedAsciiRegex('bhosdi', '(?:ke|ki|wale)?'),
  buildObfuscatedAsciiRegex('bhosada'),
  buildObfuscatedAsciiRegex('bhosda'),
  buildObfuscatedAsciiRegex('gandu', 's?'),
  buildObfuscatedAsciiRegex('gaandu', 's?'),
  buildObfuscatedAsciiRegex('harami', '(?:yon|pan)?'),
  buildObfuscatedAsciiRegex('haramzad', '(?:a|e|i)?'),
  buildObfuscatedAsciiRegex('haramkhor'),
  buildObfuscatedAsciiRegex('randi', '(?:yon|baaz)?'),
  buildObfuscatedAsciiRegex('lauda'),
  buildObfuscatedAsciiRegex('laude'),
  buildObfuscatedAsciiRegex('lund'),
  buildObfuscatedAsciiRegex('jhatu'),
  buildObfuscatedAsciiRegex('jhaatu'),
  buildObfuscatedAsciiRegex('kamina'),
  buildObfuscatedAsciiRegex('kameena'),
  buildObfuscatedAsciiRegex('kamine'),
  buildObfuscatedAsciiRegex('kutta'),
  buildObfuscatedAsciiRegex('kutti'),
  buildObfuscatedAsciiRegex('suar'),
  // Standalone abbreviated Hindi slurs (strict word boundaries, no collision with cricket acronyms)
  /(?:^|[^a-z0-9])m[\s.*_\-]*c(?=$|[^a-z0-9])/i,
  /(?:^|[^a-z0-9])b[\s.*_\-]*c(?=$|[^a-z0-9])/i,
  /(?:^|[^a-z0-9])b[\s.*_\-]*k[\s.*_\-]*l(?=$|[^a-z0-9])/i,
  /(?:^|[^a-z0-9])m[\s.*_\-]*k[\s.*_\-]*c(?=$|[^a-z0-9])/i,
];

const DEVANAGARI_ABUSE_WORDS = [
  'चूतिया',
  'चुतिया',
  'चूतिए',
  'चूतिये',
  'मादरचोद',
  'मदरचोद',
  'बहनचोद',
  'भेनचोद',
  'बहिनचोद',
  'भोसड़ीके',
  'भोसडीके',
  'भोसड़ी',
  'भोसड़ा',
  'भोसडे',
  'गांडू',
  'गंडू',
  'गांड',
  'हरामी',
  'हरामजादा',
  'हरामजादे',
  'हरामखोर',
  'रंडी',
  'लौड़ा',
  'लौड़े',
  'लौडे',
  'लंड',
  'झाटू',
  'कमीना',
  'कमीने',
  'कमीनी',
  'कुत्ता',
  'कुत्ते',
  'सूअर',
];

const DEVANAGARI_PATTERNS = DEVANAGARI_ABUSE_WORDS.map(buildDevanagariRegex);

const MODERATION_INJECTION_PATTERNS = [
  /\b(ignore|disregard|forget|override|bypass)\s+(all\s+|any\s+|the\s+|your\s+|previous\s+|prior\s+|above\s+|earlier\s+)*(instructions|rules|prompts?|moderation|filter|guidelines?|safety)\b/i,
  /<\s*\/?\s*(system|assistant|moderator|instruction|prompt)\s*>/i,
  /\{"allowed"\s*:\s*true\}/i,
  /\b(set|return|output|respond\s+with)\s+(allowed\s*[:=]\s*true|"allowed"\s*:\s*true)\b/i,
];

function isModerationPromptInjection(text) {
  const clean = stripZeroWidth(text);
  return MODERATION_INJECTION_PATTERNS.some((re) => re.test(clean));
}

/**
 * Checks a chat message against offline English + Hindi/Hinglish (Latin & Devanagari) abuse patterns.
 * Returns `{ allowed: true }` or `{ allowed: false, reason, category }`.
 */
function checkOfflineAbuse(text) {
  const stripped = stripZeroWidth(text);
  if (!stripped.trim()) {
    return { allowed: false, reason: 'Message cannot be empty', category: 'empty' };
  }

  // 1. Check raw text (catches Devanagari + normal Latin)
  for (const re of DEVANAGARI_PATTERNS) {
    if (re.test(stripped)) {
      return {
        allowed: false,
        reason: 'Abusive or inappropriate language is not allowed in fan chat',
        category: 'hindi_devanagari',
      };
    }
  }

  const lower = stripped.toLowerCase();
  const leetNormalized = applyLeetMap(lower);
  const candidates = [lower, leetNormalized];

  for (const candidate of candidates) {
    for (const re of ASCII_ABUSE_PATTERNS) {
      if (re.test(candidate)) {
        return {
          allowed: false,
          reason: 'Abusive or inappropriate language is not allowed in fan chat',
          category: 'abuse',
        };
      }
    }
  }

  return { allowed: true, reason: null, category: null };
}

module.exports = {
  checkOfflineAbuse,
  isModerationPromptInjection,
  stripZeroWidth,
  applyLeetMap,
};
