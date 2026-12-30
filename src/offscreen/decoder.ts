import type {
  OnnxChunkItem,
  OnnxChunkResponse
} from '../chunker/engines/local-onnx-chunker';
import type { Granularity, OnnxLevelMode } from '../chunker/types';

export type SupportedLang = 'en' | 'es' | 'fr' | 'ja' | 'ko' | 'de' | 'zh' | 'it' | 'pt';
export type ProbTriple = [number, number, number];

export interface BreakItem {
  char_idx: number;
  level: 1 | 2;
}

export interface WindowSpec {
  winStart: number;
  winEnd: number;
  trustStart: number;
  trustEnd: number;
}

export interface GranularityProfile {
  minLen: number;
  targetLen: number;
  maxLen: number;
  baseSplitCost: number;
  rewardP1: number;
  rewardP2: number;
  underWeight: number;
  overWeight: number;
  hardOverWeight: number;
  midWeight: number;
  danglingFuncPenalty: number;
  lowProbThreshold: number;
  lowProbPenalty: number;
}

interface LangRule {
  orphanStopwords: ReadonlySet<string>;
  danglingArticles: ReadonlySet<string>;
}

interface DpCandidate {
  charIdx: number;
  p1: number;
  p2: number;
  isSentenceEnd: boolean;
  isDanglingFunc: boolean;
  isMidKatakana: boolean;
  isListItemStart: boolean;
}

export const SUPPORTED_LANGS: readonly SupportedLang[] = [
  'en',
  'es',
  'fr',
  'ja',
  'ko',
  'de',
  'zh',
  'it',
  'pt'
];

const SUPPORTED_LANG_SET = new Set<string>(SUPPORTED_LANGS);
const SPACED_LANGS = new Set<string>(['en', 'es', 'fr', 'de', 'it', 'pt', 'ko']);
const UNSPACED_LANGS = new Set<string>(['ja', 'zh']);
const LATIN_LANGS: readonly SupportedLang[] = ['en', 'es', 'fr', 'de', 'it', 'pt'];

const CLOSING_PUNCT = new Set([...'.,;:!?)]}»」』）。、，；：！？…》】〉〕”’']);
const UNAMBIGUOUS_OPENING_PUNCT = new Set([...'([{«「『（《¡¿【〈〔“']);
const AMBIGUOUS_QUOTES = new Set(['"', "'"]);
const SENTENCE_END_PUNCT = new Set([...'.!?。！？']);
const TRAILING_CLOSERS = new Set([...')]}\u00bb\u300d\u300f\uff09\u201d\u2019"\'']);
const CLAUSE_END_PUNCT = new Set([...',.;:!?，。；：！？、']);
const DASH_SEPARATORS = new Set(['\u2014', '\u2013']);
const INLINE_LIST_MARKER_RE = /^\(\d{1,2}\)$/;
const LEADING_LIST_MARKER_RE = /^\(\d{1,2}\)(?:\s|$)/;
const LEADING_ABBREV_STRIP = /^([([{"'«“]+)/;

const KNOWN_ABBREVS = new Set([
  'mr.',
  'mrs.',
  'ms.',
  'dr.',
  'prof.',
  'st.',
  'sr.',
  'jr.',
  'vs.',
  'etc.',
  'e.g.',
  'i.e.',
  'u.s.',
  'u.k.',
  'fig.',
  'no.'
]);

const JA_BOUND_PARTICLES = new Set([...'はがをにでとのへもや']);
const JA_CLAUSE_LEAD_BREAKS = new Set([...'、。！？「『（']);
const ZH_BOUND_PARTICLES = new Set([...'的了着过得地']);
const ZH_CONTENT_WORD_PREFIXES: readonly string[] = [
  '的确',
  '了解',
  '地球',
  '地区',
  '地方',
  '地域',
  '地面',
  '地下',
  '地理',
  '地位',
  '地址',
  '地铁',
  '过程',
  '过去',
  '过度',
  '过滤',
  '过敏',
  '得到',
  '得以',
  '得出',
  '得分',
  '得知'
];
const KO_BOUND_PARTICLES = new Set([
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '에',
  '에서',
  '의',
  '와',
  '과',
  '도',
  '만',
  '로',
  '으로',
  '부터',
  '까지'
]);

const EMPTY_SET: ReadonlySet<string> = new Set();

const LANG_RULES: Record<SupportedLang, LangRule> = {
  en: {
    orphanStopwords: new Set([
      'a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with',
      'from', 'as', 'into', 'onto', 'upon', 'and', 'or', 'but', 'nor', 'so',
      'yet', 'that', 'which', 'who', 'whom', 'whose', 'although', 'though',
      'because', 'while', 'whereas', 'if', 'unless', 'until', 'since',
      'whether', 'than'
    ]),
    danglingArticles: new Set(['a', 'an', 'the'])
  },
  es: {
    orphanStopwords: new Set([
      'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'al', 'del',
      'de', 'en', 'a', 'con', 'por', 'para', 'sin', 'sobre', 'entre', 'hacia',
      'hasta', 'desde', 'y', 'e', 'o', 'u', 'pero', 'sino', 'que', 'aunque',
      'porque', 'mientras', 'si', 'como'
    ]),
    danglingArticles: new Set(['el', 'la', 'los', 'las', 'un', 'una', 'del', 'al'])
  },
  fr: {
    orphanStopwords: new Set([
      'le', 'la', 'les', 'un', 'une', 'des', 'du', 'au', 'aux', 'de', 'd',
      'à', 'en', 'dans', 'sur', 'sous', 'par', 'pour', 'avec', 'sans', 'chez',
      'vers', 'entre', 'et', 'ou', 'mais', 'donc', 'or', 'ni', 'car', 'que',
      'qui', 'dont', 'quoique', 'puisque', 'si', 'comme'
    ]),
    danglingArticles: new Set(['le', 'la', 'les', 'un', 'une', 'des', 'du', 'au', 'aux'])
  },
  de: {
    orphanStopwords: new Set([
      'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen',
      'einem', 'einer', 'eines', 'in', 'im', 'an', 'am', 'auf', 'aus', 'bei',
      'beim', 'mit', 'nach', 'seit', 'von', 'vom', 'zu', 'zum', 'zur', 'für',
      'über', 'unter', 'vor', 'durch', 'gegen', 'ohne', 'um', 'und', 'oder',
      'aber', 'denn', 'sondern', 'dass', 'weil', 'obwohl', 'während', 'wenn',
      'als', 'ob'
    ]),
    danglingArticles: new Set([
      'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen',
      'einem', 'einer', 'eines'
    ])
  },
  it: {
    orphanStopwords: new Set([
      'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', 'del', 'dello',
      'della', 'dei', 'degli', 'delle', 'al', 'allo', 'alla', 'ai', 'agli',
      'alle', 'dal', 'dallo', 'dalla', 'nel', 'nello', 'nella', 'sul',
      'sullo', 'sulla', 'di', 'a', 'da', 'in', 'con', 'su', 'per', 'tra',
      'fra', 'e', 'ed', 'o', 'ma', 'che', 'cui', 'sebbene', 'benché',
      'perché', 'mentre', 'se', 'come'
    ]),
    danglingArticles: new Set(['il', 'lo', 'la', 'gli', 'un', 'uno', 'una'])
  },
  pt: {
    orphanStopwords: new Set([
      'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'do', 'da', 'dos',
      'das', 'no', 'na', 'nos', 'nas', 'ao', 'à', 'aos', 'às', 'pelo',
      'pela', 'de', 'em', 'por', 'para', 'com', 'sem', 'sobre', 'entre',
      'até', 'desde', 'e', 'ou', 'mas', 'porém', 'que', 'embora', 'porque',
      'enquanto', 'se', 'como'
    ]),
    danglingArticles: new Set(['o', 'a', 'os', 'as', 'um', 'uma', 'do', 'da', 'no', 'na'])
  },
  ko: { orphanStopwords: EMPTY_SET, danglingArticles: EMPTY_SET },
  ja: { orphanStopwords: EMPTY_SET, danglingArticles: EMPTY_SET },
  zh: { orphanStopwords: EMPTY_SET, danglingArticles: EMPTY_SET }
};

function makeProfile(
  minLen: number,
  targetLen: number,
  maxLen: number,
  baseSplitCost: number,
  rewardP1: number,
  rewardP2: number
): GranularityProfile {
  return {
    minLen,
    targetLen,
    maxLen,
    baseSplitCost,
    rewardP1,
    rewardP2,
    underWeight: 6.0,
    overWeight: 3.5,
    hardOverWeight: 10.0,
    midWeight: 0.08,
    danglingFuncPenalty: 0.85,
    lowProbThreshold: 0.15,
    lowProbPenalty: 1.25
  };
}

export const DP_PROFILES: Record<'spaced' | 'ko' | 'unspaced', Record<Granularity, GranularityProfile>> = {
  spaced: {
    short: makeProfile(2.5, 4.5, 6.0, 0.28, 1.2, 1.8),
    standard: makeProfile(4.5, 7.5, 10.0, 0.98, 1.0, 2.1),
    long: makeProfile(8.0, 14.0, 18.0, 1.45, 0.65, 2.1)
  },
  ko: {
    short: makeProfile(2.0, 3.5, 5.0, 0.28, 1.2, 1.8),
    standard: makeProfile(3.5, 5.5, 8.0, 0.98, 1.0, 2.1),
    long: makeProfile(6.0, 10.0, 13.0, 1.45, 0.65, 2.1)
  },
  unspaced: {
    short: makeProfile(5.0, 9.0, 13.0, 0.28, 1.2, 1.8),
    standard: makeProfile(8.0, 14.0, 19.0, 0.98, 1.0, 2.1),
    long: makeProfile(15.0, 26.0, 32.0, 1.45, 0.65, 2.1)
  }
};

const STRONG_WORDS: Record<string, ReadonlySet<string>> = {
  en: new Set([
    'the', 'and', 'of', 'to', 'that', 'is', 'with', 'for', 'this', 'from',
    'are', 'was', 'were', 'have', 'has', 'not', 'but', 'they', 'their',
    'which', 'when', 'into', 'about', 'more', 'can', 'will', 'would',
    'been', 'also', 'than', 'its', 'one', 'what', 'there', 'your', 'our',
    'we', 'you', 'it', 'by', 'at', 'or', 'be', 'if', 'so', 'all', 'had',
    'them', 'these', 'those', 'only', 'other', 'could', 'should', 'while',
    'after', 'before', 'because', 'through', 'between', 'under', 'without',
    'during', 'each', 'both', 'such', 'how', 'where', 'who'
  ]),
  de: new Set([
    'der', 'die', 'das', 'und', 'ist', 'nicht', 'ein', 'eine', 'einem',
    'einen', 'einer', 'eines', 'mit', 'auf', 'für', 'den', 'dem', 'des',
    'sich', 'auch', 'als', 'aus', 'bei', 'nach', 'wird', 'werden', 'sind',
    'war', 'waren', 'hat', 'haben', 'oder', 'aber', 'wenn', 'dass', 'über',
    'durch', 'noch', 'nur', 'wie', 'vor', 'unter', 'kann', 'können', 'von',
    'zu', 'zum', 'zur', 'vom', 'im', 'am', 'ich', 'wir', 'sie', 'er',
    'ihr', 'ihre', 'dieser', 'diese', 'dieses', 'sehr', 'mehr', 'weil',
    'bis', 'gegen', 'ohne', 'zwischen', 'während', 'bereits', 'jedoch'
  ]),
  es: new Set([
    'el', 'los', 'las', 'del', 'unos', 'unas', 'pero', 'más', 'está',
    'están', 'son', 'fue', 'fueron', 'sus', 'también', 'cuando', 'desde',
    'hasta', 'sin', 'donde', 'estos', 'estas', 'muy', 'puede', 'pueden',
    'tiene', 'tienen', 'hay', 'hace', 'después', 'mientras', 'aunque',
    'según', 'hacia', 'sí', 'yo', 'nosotros', 'ellos', 'ellas', 'y',
    'sobre', 'esa', 'ese', 'esos', 'esas', 'esto', 'eso', 'uno', 'dos',
    'tres', 'solo', 'aquí', 'así', 'entonces', 'además', 'sino', 'ni',
    'cual', 'quien', 'quienes', 'nuestro', 'nuestra', 'tiempo', 'año'
  ]),
  fr: new Set([
    'les', 'des', 'une', 'dans', 'pour', 'pas', 'avec', 'sur', 'sont',
    'est', 'plus', 'mais', 'par', 'tout', 'tous', 'toute', 'toutes',
    'cette', 'ces', 'cet', 'aux', 'qui', 'quoi', 'nous', 'vous', 'ils',
    'elles', 'elle', 'ont', 'été', 'être', 'fait', 'faire', 'aussi',
    'très', 'peut', 'peuvent', 'donc', 'sans', 'chez', 'sous', 'vers',
    'avant', 'après', 'pendant', 'depuis', 'alors', 'encore', 'toujours',
    'jamais', 'ainsi', 'selon', 'dont', 'où', 'et', 'du', 'au', 'ce',
    'je', 'tu', 'ne', 'leur', 'leurs', 'notre', 'votre', 'comme', 'même'
  ]),
  it: new Set([
    'gli', 'che', 'non', 'per', 'sono', 'della', 'delle', 'dello',
    'degli', 'dei', 'nella', 'nelle', 'nello', 'negli', 'nei', 'alla',
    'alle', 'allo', 'agli', 'dalla', 'dalle', 'sulla', 'sulle', 'anche',
    'più', 'ma', 'dal', 'nel', 'sul', 'tra', 'fra', 'questo', 'questa',
    'questi', 'queste', 'quello', 'quella', 'tutto', 'tutti', 'tutta',
    'tutte', 'essere', 'stato', 'stata', 'hanno', 'può', 'possono',
    'quando', 'dove', 'perché', 'mentre', 'dopo', 'prima', 'sempre',
    'molto', 'ancora', 'così', 'senza', 'ogni', 'loro', 'noi', 'voi',
    'lui', 'lei', 'io', 'ed', 'di', 'i', 'suo', 'sua', 'suoi', 'sue'
  ]),
  pt: new Set([
    'os', 'das', 'dos', 'uma', 'umas', 'uns', 'não', 'com', 'mais',
    'mas', 'foi', 'foram', 'são', 'está', 'estão', 'tem', 'têm', 'também',
    'após', 'onde', 'muito', 'muita', 'muitos', 'muitas', 'isso', 'isto',
    'esses', 'essas', 'pelo', 'pela', 'pelos', 'pelas', 'num', 'numa',
    'nos', 'nas', 'seu', 'sua', 'seus', 'suas', 'ele', 'ela', 'eles',
    'elas', 'nós', 'você', 'vocês', 'até', 'sem', 'já', 'ainda', 'sempre',
    'pode', 'podem', 'fazer', 'então', 'assim', 'além', 'através',
    'enquanto', 'embora', 'toda', 'todas', 'ao', 'aos', 'às', 'do', 'da',
    'na', 'em', 'este', 'estes', 'estas', 'desse', 'dessa', 'nesse',
    'nessa', 'porem', 'porém', 'qual', 'quais', 'mesmo', 'mesma'
  ])
};

const SHARED_WORDS: Record<string, ReadonlySet<string>> = {
  en: new Set(['in', 'on', 'an', 'as', 'no']),
  de: new Set(['in', 'an', 'es', 'man']),
  es: new Set([
    'de', 'la', 'en', 'que', 'un', 'una', 'se', 'es', 'al', 'lo', 'le',
    'su', 'no', 'con', 'por', 'para', 'como', 'entre', 'antes', 'durante',
    'porque', 'todo', 'todos', 'este', 'esta', 'cada', 'ser', 'o'
  ]),
  fr: new Set([
    'de', 'la', 'le', 'en', 'un', 'que', 'se', 'son', 'sa', 'ses', 'on',
    'il', 'ou', 'entre', 'à'
  ]),
  it: new Set([
    'il', 'la', 'le', 'lo', 'in', 'un', 'una', 'del', 'al', 'si', 'da',
    'se', 'su', 'con', 'come', 'solo', 'e', 'è', 'o'
  ]),
  pt: new Set([
    'de', 'que', 'um', 'se', 'no', 'as', 'por', 'para', 'como', 'entre',
    'sobre', 'antes', 'durante', 'porque', 'todo', 'todos', 'esta', 'cada',
    'ser', 'quando', 'ou', 'e', 'é', 'à', 'o'
  ])
};

const DIACRITIC_WEIGHTS: Record<string, Record<string, number>> = {
  de: { ß: 4.0, ä: 2.5, ö: 2.5, ü: 2.0 },
  es: { ñ: 4.0, '¿': 4.0, '¡': 4.0, á: 0.5, é: 0.5, í: 0.5, ó: 0.5, ú: 0.5 },
  fr: {
    œ: 4.0, æ: 3.0, ç: 1.0, è: 1.2, ê: 1.2, ë: 2.0,
    î: 2.0, ï: 2.0, ô: 1.0, û: 2.0, ù: 1.5, à: 0.6, é: 0.6
  },
  it: { ì: 2.0, ò: 1.8, ù: 1.5, è: 0.8, à: 0.6, é: 0.4 },
  pt: {
    ã: 4.0, õ: 4.0, ç: 1.2, â: 2.0, ê: 1.2, ô: 1.2,
    á: 0.5, é: 0.5, í: 0.5, ó: 0.5, ú: 0.5, à: 0.4
  }
};

const APOSTROPHE_WEIGHTS: Record<string, Record<string, number>> = {
  fr: {
    l: 1.0, d: 1.0, qu: 3.0, j: 3.0, n: 3.0, c: 3.0,
    s: 1.5, m: 2.0, t: 2.0, jusqu: 3.0, aujourd: 3.0
  },
  it: {
    l: 1.0, d: 1.0, dell: 3.5, nell: 3.5, all: 3.5,
    sull: 3.5, dall: 3.5, un: 2.5, c: 1.0, quest: 2.5, gl: 3.0
  }
};

const WHITESPACE_RE = /\s/;
const PUNCT_CHAR_RE = /^\p{P}$/u;
const WORD_RE = /\p{L}+/gu;
const APOSTROPHE_PREFIX_RE = /\b([a-zà-ÿ]+)'/gi;

function isSpace(ch: string): boolean {
  return ch.length > 0 && WHITESPACE_RE.test(ch);
}

function isSpacedBoundary(text: string, idx: number): boolean {
  if (idx <= 0 || idx >= text.length) return false;
  if (isSpace(text[idx])) return true;
  const prevIsDash = DASH_SEPARATORS.has(text[idx - 1]);
  const nextIsDash = DASH_SEPARATORS.has(text[idx]);
  return prevIsDash !== nextIsDash;
}

function isUnicodePunct(ch: string): boolean {
  return ch.length > 0 && PUNCT_CHAR_RE.test(ch);
}

function isHangul(cp: number): boolean {
  return (
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0x1100 && cp <= 0x11ff) ||
    (cp >= 0x3130 && cp <= 0x318f) ||
    (cp >= 0xa960 && cp <= 0xa97f) ||
    (cp >= 0xd7b0 && cp <= 0xd7ff)
  );
}

function isKana(cp: number): boolean {
  return (
    (cp >= 0x3040 && cp <= 0x309f) ||
    (cp >= 0x30a0 && cp <= 0x30ff) ||
    (cp >= 0x31f0 && cp <= 0x31ff) ||
    (cp >= 0xff65 && cp <= 0xff9f)
  );
}

function isCjkIdeograph(cp: number): boolean {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x20000 && cp <= 0x2ebef)
  );
}

export function detectLang(text: string): SupportedLang {
  if (!text || text.trim().length === 0) return 'en';

  let hangul = 0;
  let kana = 0;
  let cjk = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (isHangul(cp)) hangul += 1;
    else if (isKana(cp)) kana += 1;
    else if (isCjkIdeograph(cp)) cjk += 1;
  }

  if (hangul > 0 && hangul >= kana) return 'ko';
  if (kana > 0) return 'ja';
  if (cjk > 0) return 'zh';

  const lower = text.toLowerCase();
  const scores: Record<string, number> = {
    en: 0,
    es: 0,
    fr: 0,
    de: 0,
    it: 0,
    pt: 0
  };

  for (const ch of lower) {
    for (const lang of LATIN_LANGS) {
      const w = DIACRITIC_WEIGHTS[lang]?.[ch];
      if (w !== undefined) scores[lang] += w;
    }
  }

  for (const match of lower.matchAll(APOSTROPHE_PREFIX_RE)) {
    const prefix = match[1];
    for (const lang of ['fr', 'it'] as const) {
      const w = APOSTROPHE_WEIGHTS[lang]?.[prefix];
      if (w !== undefined) scores[lang] += w;
    }
  }

  for (const match of lower.matchAll(WORD_RE)) {
    const word = match[0];
    for (const lang of LATIN_LANGS) {
      if (STRONG_WORDS[lang].has(word)) scores[lang] += 2.5;
      else if (SHARED_WORDS[lang].has(word)) scores[lang] += 0.8;
    }
  }

  let bestLang: SupportedLang = 'en';
  let bestScore = scores.en;
  for (let i = 1; i < LATIN_LANGS.length; i += 1) {
    const lang = LATIN_LANGS[i];
    if (scores[lang] > bestScore) {
      bestLang = lang;
      bestScore = scores[lang];
    }
  }
  return bestLang;
}

export function isSupportedLang(lang: string): lang is SupportedLang {
  return SUPPORTED_LANG_SET.has(lang);
}

export function computeWindows(
  numTokens: number,
  window = 512,
  stride = 256,
  margin = 64
): WindowSpec[] {
  if (numTokens <= 0) return [];
  if (window < 1) throw new Error(`window must be >= 1, got ${window}`);
  if (stride < 1) throw new Error(`stride must be >= 1, got ${stride}`);
  if (margin < 0) throw new Error(`margin must be >= 0, got ${margin}`);

  if (numTokens <= window) {
    return [{ winStart: 0, winEnd: numTokens, trustStart: 0, trustEnd: numTokens }];
  }

  if (2 * margin >= window) {
    throw new Error(`2 * margin (${2 * margin}) must be < window (${window})`);
  }
  if (stride > window - 2 * margin) {
    throw new Error(`stride (${stride}) exceeds window - 2 * margin (${window - 2 * margin})`);
  }

  const rawWindows: Array<[number, number]> = [];
  let pos = 0;
  while (true) {
    const end = Math.min(pos + window, numTokens);
    const start = Math.max(0, end - window);
    const last = rawWindows[rawWindows.length - 1];
    if (!last || last[0] !== start || last[1] !== end) {
      rawWindows.push([start, end]);
    }
    if (end >= numTokens) break;
    pos += stride;
  }

  const specs: WindowSpec[] = [];
  const nWin = rawWindows.length;
  for (let i = 0; i < nWin; i += 1) {
    const [winStart, winEnd] = rawWindows[i];
    const trustStart = i === 0 ? 0 : Math.floor((winStart + rawWindows[i - 1][1]) / 2);
    const trustEnd = i === nWin - 1 ? numTokens : Math.floor((rawWindows[i + 1][0] + winEnd) / 2);
    specs.push({ winStart, winEnd, trustStart, trustEnd });
  }
  return specs;
}

export function applyLabelBiasesAndArgmax(
  logits: Float32Array | readonly number[],
  seqLen: number,
  labelBiases: readonly [number, number, number] = [0, 0, 0],
  temperature = 1.0
): number[] {
  const labels = new Array<number>(seqLen);
  const invTemp = temperature !== 1.0 ? 1.0 / temperature : 1.0;
  const b0 = labelBiases[0];
  const b1 = labelBiases[1];
  const b2 = labelBiases[2];

  for (let i = 0; i < seqLen; i += 1) {
    const base = i * 3;
    const v0 = logits[base] * invTemp + b0;
    const v1 = logits[base + 1] * invTemp + b1;
    const v2 = logits[base + 2] * invTemp + b2;
    let best = 0;
    let bestVal = v0;
    if (v1 > bestVal) {
      best = 1;
      bestVal = v1;
    }
    if (v2 > bestVal) {
      best = 2;
    }
    labels[i] = best;
  }
  return labels;
}

export function applySoftmaxToLogits(
  logits: Float32Array | readonly number[],
  seqLen: number,
  temperature = 1.0
): ProbTriple[] {
  const probs = new Array<ProbTriple>(seqLen);
  const invTemp = temperature !== 1.0 ? 1.0 / temperature : 1.0;

  for (let i = 0; i < seqLen; i += 1) {
    const base = i * 3;
    const l0 = logits[base] * invTemp;
    const l1 = logits[base + 1] * invTemp;
    const l2 = logits[base + 2] * invTemp;
    const maxVal = Math.max(l0, l1, l2);
    const e0 = Math.exp(l0 - maxVal);
    const e1 = Math.exp(l1 - maxVal);
    const e2 = Math.exp(l2 - maxVal);
    const sum = e0 + e1 + e2;
    probs[i] = [e0 / sum, e1 / sum, e2 / sum];
  }
  return probs;
}

export function stitchWindowLabels(
  numTokens: number,
  windows: readonly WindowSpec[],
  windowLabels: readonly (readonly number[])[]
): number[] {
  if (windows.length !== windowLabels.length) {
    throw new Error('windows and windowLabels must have the same length');
  }
  const stitched = new Array<number>(numTokens).fill(0);
  for (let w = 0; w < windows.length; w += 1) {
    const { winStart, winEnd, trustStart, trustEnd } = windows[w];
    const labels = windowLabels[w];
    const expectedLen = winEnd - winStart;
    if (labels.length !== expectedLen) {
      throw new Error(`window [${winStart}, ${winEnd}) expected ${expectedLen} labels, got ${labels.length}`);
    }
    const localStart = trustStart - winStart;
    for (let pos = trustStart; pos < trustEnd; pos += 1) {
      stitched[pos] = labels[localStart + (pos - trustStart)];
    }
  }
  return stitched;
}

export function stitchWindowProbs(
  numTokens: number,
  windows: readonly WindowSpec[],
  windowProbs: readonly (readonly ProbTriple[])[]
): ProbTriple[] {
  if (windows.length !== windowProbs.length) {
    throw new Error('windows and windowProbs must have the same length');
  }
  const stitched = new Array<ProbTriple>(numTokens);
  for (let i = 0; i < numTokens; i += 1) {
    stitched[i] = [1.0, 0.0, 0.0];
  }
  for (let w = 0; w < windows.length; w += 1) {
    const { winStart, winEnd, trustStart, trustEnd } = windows[w];
    const probs = windowProbs[w];
    const expectedLen = winEnd - winStart;
    if (probs.length !== expectedLen) {
      throw new Error(`window [${winStart}, ${winEnd}) expected ${expectedLen} probs, got ${probs.length}`);
    }
    const localStart = trustStart - winStart;
    for (let pos = trustStart; pos < trustEnd; pos += 1) {
      const triple = probs[localStart + (pos - trustStart)];
      stitched[pos] = [triple[0], triple[1], triple[2]];
    }
  }
  return stitched;
}

function trimmedSpan(text: string, start: number, end: number): [number, number] {
  const n = text.length;
  let ts = Math.max(0, Math.min(start, n));
  let te = Math.max(ts, Math.min(end, n));
  while (ts < te && isSpace(text[ts])) ts += 1;
  while (te > ts && isSpace(text[te - 1])) te -= 1;
  return [ts, te];
}

function isSpecialToken(
  offset: readonly [number, number],
  idx: number,
  specialTokensMask?: readonly number[]
): boolean {
  if (specialTokensMask && specialTokensMask[idx]) return true;
  return offset[0] === 0 && offset[1] === 0;
}

function stripEdgePunct(token: string): string {
  const chars = [...token];
  let start = 0;
  let end = chars.length;
  while (start < end && isUnicodePunct(chars[start])) start += 1;
  while (end > start && isUnicodePunct(chars[end - 1])) end -= 1;
  return chars.slice(start, end).join('');
}

function isPunctOnly(text: string): boolean {
  let hasNonSpace = false;
  for (const ch of text) {
    if (isSpace(ch)) continue;
    hasNonSpace = true;
    if (!isUnicodePunct(ch)) return false;
  }
  return hasNonSpace;
}

function isSentenceTerminal(text: string, idx: number): boolean {
  let k = idx - 1;
  while (k >= 0 && TRAILING_CLOSERS.has(text[k])) k -= 1;
  if (k < 0 || !SENTENCE_END_PUNCT.has(text[k])) return false;

  if (text[k] === '.') {
    let tokenStart = k;
    while (tokenStart > 0 && !isSpace(text[tokenStart - 1])) tokenStart -= 1;
    const token = text
      .slice(tokenStart, k + 1)
      .replace(LEADING_ABBREV_STRIP, '')
      .toLowerCase();
    if (KNOWN_ABBREVS.has(token)) return false;
  }
  return true;
}

function isClosingQuoteAt(text: string, idx: number): boolean {
  const n = text.length;
  if (idx >= n || !AMBIGUOUS_QUOTES.has(text[idx])) return false;
  if (idx === 0 || isSpace(text[idx - 1])) return false;
  const nxt = idx + 1;
  if (nxt >= n) return true;
  return (
    isSpace(text[nxt]) ||
    CLOSING_PUNCT.has(text[nxt]) ||
    AMBIGUOUS_QUOTES.has(text[nxt]) ||
    DASH_SEPARATORS.has(text[nxt])
  );
}

function advancePastClosingPunct(text: string, idx: number): number {
  const n = text.length;
  let cur = idx;
  while (cur < n) {
    const ch = text[cur];
    if (CLOSING_PUNCT.has(ch) || isClosingQuoteAt(text, cur)) {
      cur += 1;
    } else {
      break;
    }
  }
  return cur;
}

function isStrandedOpeningPunct(text: string, idx: number): boolean {
  if (idx <= 0) return true;
  const prevChar = text[idx - 1];
  if (UNAMBIGUOUS_OPENING_PUNCT.has(prevChar)) return true;
  if (AMBIGUOUS_QUOTES.has(prevChar) && (idx === 1 || isSpace(text[idx - 2]))) return true;
  return false;
}

function rewindFusedOpeningPunct(text: string, ts: number, te: number): number {
  const idx = te;
  if (!isStrandedOpeningPunct(text, idx)) return idx;
  let k = idx;
  while (k > ts && (isSpace(text[k - 1]) || isStrandedOpeningPunct(text, k))) {
    k -= 1;
  }
  if (k > ts && (CLOSING_PUNCT.has(text[k - 1]) || isClosingQuoteAt(text, k - 1))) {
    return k;
  }
  return idx;
}

function startsWithAnyPrefix(text: string, prefixes: readonly string[]): boolean {
  for (const prefix of prefixes) {
    if (text.startsWith(prefix)) return true;
  }
  return false;
}

function applyArgmaxPostGuards(
  text: string,
  items: Array<[number, 1 | 2]>,
  lang: SupportedLang
): BreakItem[] {
  const textLen = text.length;
  if (items.length === 0 || textLen === 0) return [];

  const rule = LANG_RULES[lang];
  const isEuSpaced = SPACED_LANGS.has(lang) && lang !== 'ko';

  while (items.length > 0) {
    const boundaries = [0, ...items.map((x) => x[0]), textLen];
    const numChunks = boundaries.length - 1;
    let dropIdx: number | null = null;
    let prevStripped = '';

    for (let segI = 0; segI < numChunks; segI += 1) {
      const stripped = text.slice(boundaries[segI], boundaries[segI + 1]).trim();
      const isFinal = segI === numChunks - 1;

      if (!stripped || isPunctOnly(stripped)) {
        if (segI === 0) dropIdx = 0;
        else if (isFinal) dropIdx = segI - 1;
        else if (items[segI - 1][1] > items[segI][1]) dropIdx = segI;
        else dropIdx = segI - 1;
        break;
      }

      if (isEuSpaced) {
        const words = stripped.split(/\s+/);
        if (words.length === 1 && INLINE_LIST_MARKER_RE.test(words[0])) {
          dropIdx = !isFinal ? segI : segI - 1;
          break;
        }
        if (!isFinal && INLINE_LIST_MARKER_RE.test(words[words.length - 1])) {
          dropIdx = segI;
          break;
        }
        if (words.length === 1 && rule.orphanStopwords.has(stripEdgePunct(words[0]).toLowerCase())) {
          if (segI === 0) dropIdx = 0;
          else if (isFinal) dropIdx = segI - 1;
          else if (items[segI][1] > items[segI - 1][1]) dropIdx = segI - 1;
          else dropIdx = segI;
          break;
        }
        if (!isFinal && !CLAUSE_END_PUNCT.has(stripped[stripped.length - 1])) {
          if (rule.danglingArticles.has(stripEdgePunct(words[words.length - 1]).toLowerCase())) {
            dropIdx = segI;
            break;
          }
        }
      } else if (lang === 'ko') {
        const words = stripped.split(/\s+/);
        if (words.length === 1 && INLINE_LIST_MARKER_RE.test(words[0])) {
          dropIdx = !isFinal ? segI : segI - 1;
          break;
        }
        if (!isFinal && INLINE_LIST_MARKER_RE.test(words[words.length - 1])) {
          dropIdx = segI;
          break;
        }
        if (words.length === 1 && KO_BOUND_PARTICLES.has(stripEdgePunct(words[0]))) {
          dropIdx = segI > 0 ? segI - 1 : 0;
          break;
        }
      } else if (lang === 'ja' && segI > 0) {
        const firstCh = stripped[0];
        const prevLast = prevStripped.length > 0 ? prevStripped[prevStripped.length - 1] : '';
        if (
          (stripped.length === 1 && JA_BOUND_PARTICLES.has(firstCh)) ||
          firstCh === 'を' ||
          (JA_BOUND_PARTICLES.has(firstCh) &&
            !JA_CLAUSE_LEAD_BREAKS.has(prevLast) &&
            !JA_BOUND_PARTICLES.has(prevLast))
        ) {
          dropIdx = segI - 1;
          break;
        }
      } else if (lang === 'zh' && segI > 0) {
        const firstCh = stripped[0];
        if (
          (stripped.length === 1 && ZH_BOUND_PARTICLES.has(firstCh)) ||
          (ZH_BOUND_PARTICLES.has(firstCh) &&
            !startsWithAnyPrefix(stripped, ZH_CONTENT_WORD_PREFIXES))
        ) {
          dropIdx = segI - 1;
          break;
        }
      }

      prevStripped = stripped;
    }

    if (dropIdx === null) break;
    items.splice(dropIdx, 1);
  }

  return items.map(([char_idx, level]) => ({ char_idx, level }));
}

export function decodeTokenPredictionsToBreaks(
  text: string,
  offsets: readonly (readonly [number, number])[],
  labels: readonly number[],
  lang: SupportedLang,
  specialTokensMask?: readonly number[]
): BreakItem[] {
  if (!isSupportedLang(lang)) throw new Error(`unsupported lang: ${lang}`);
  if (offsets.length !== labels.length) {
    throw new Error('offsets and labels must have the same length');
  }
  if (specialTokensMask && specialTokensMask.length !== offsets.length) {
    throw new Error('specialTokensMask length must match offsets length');
  }

  const textLen = text.length;
  if (textLen === 0) return [];

  const isSpaced = SPACED_LANGS.has(lang);
  const byCharIdx = new Map<number, 1 | 2>();

  for (let tokIdx = 0; tokIdx < offsets.length; tokIdx += 1) {
    const label = labels[tokIdx];
    if (label !== 1 && label !== 2) continue;
    const offset = offsets[tokIdx];
    if (isSpecialToken(offset, tokIdx, specialTokensMask)) continue;

    const [ts, te] = trimmedSpan(text, offset[0], offset[1]);
    if (ts >= te) continue;

    let idx = rewindFusedOpeningPunct(text, ts, te);
    let nextNonSpace = idx;
    while (nextNonSpace < textLen && isSpace(text[nextNonSpace])) nextNonSpace += 1;

    if (idx < textLen && (CLOSING_PUNCT.has(text[idx]) || isClosingQuoteAt(text, idx))) {
      idx = advancePastClosingPunct(text, idx);
    } else if (nextNonSpace < textLen && CLOSING_PUNCT.has(text[nextNonSpace])) {
      idx = advancePastClosingPunct(text, nextNonSpace);
    }

    while (idx > 0 && isSpace(text[idx - 1])) idx -= 1;

    if (idx <= 0 || idx >= textLen) continue;
    if (isSpaced && !isSpacedBoundary(text, idx)) continue;
    if (isStrandedOpeningPunct(text, idx)) continue;

    const prevLevel = byCharIdx.get(idx) ?? 0;
    if (label > prevLevel) {
      byCharIdx.set(idx, label);
    }
  }

  const sortedIndices = [...byCharIdx.keys()].sort((a, b) => a - b);
  const items: Array<[number, 1 | 2]> = sortedIndices.map((idx) => {
    const rawLevel = byCharIdx.get(idx)!;
    const level: 1 | 2 = rawLevel === 1 && isSentenceTerminal(text, idx) ? 2 : rawLevel;
    return [idx, level];
  });

  return applyArgmaxPostGuards(text, items, lang);
}

function dpProfileFor(lang: SupportedLang, granularity: Granularity): GranularityProfile {
  if (UNSPACED_LANGS.has(lang)) return DP_PROFILES.unspaced[granularity];
  if (lang === 'ko') return DP_PROFILES.ko[granularity];
  return DP_PROFILES.spaced[granularity];
}

function snapTokenEndToCandidate(
  text: string,
  te: number,
  isSpaced: boolean,
  ts?: number
): number | null {
  const textLen = text.length;
  let idx = ts !== undefined ? rewindFusedOpeningPunct(text, ts, te) : te;
  let nextNonSpace = idx;
  while (nextNonSpace < textLen && isSpace(text[nextNonSpace])) nextNonSpace += 1;

  if (idx < textLen && (CLOSING_PUNCT.has(text[idx]) || isClosingQuoteAt(text, idx))) {
    idx = advancePastClosingPunct(text, idx);
  } else if (nextNonSpace < textLen && CLOSING_PUNCT.has(text[nextNonSpace])) {
    idx = advancePastClosingPunct(text, nextNonSpace);
  }

  while (idx > 0 && isSpace(text[idx - 1])) idx -= 1;

  if (idx <= 0 || idx >= textLen) return null;

  let checkNext = idx;
  while (checkNext < textLen && isSpace(text[checkNext])) checkNext += 1;
  if (checkNext < textLen && CLOSING_PUNCT.has(text[checkNext])) return null;

  if (isSpaced && !isSpacedBoundary(text, idx)) return null;
  if (isStrandedOpeningPunct(text, idx)) return null;

  return idx;
}

function precedingWord(text: string, idx: number): string {
  let end = idx;
  while (end > 0 && (isSpace(text[end - 1]) || DASH_SEPARATORS.has(text[end - 1]))) end -= 1;
  let start = end;
  while (start > 0 && !isSpace(text[start - 1]) && !DASH_SEPARATORS.has(text[start - 1])) {
    start -= 1;
  }
  return text.slice(start, end);
}

function isAsciiDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 0x30 && code <= 0x39;
}

function isAsciiAlpha(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isDpSentenceEnd(text: string, idx: number, isSpaced: boolean): boolean {
  if (!isSentenceTerminal(text, idx)) return false;
  if (isSpaced) return isSpacedBoundary(text, idx);
  if (
    idx < text.length &&
    text[idx - 1] === '.' &&
    (isAsciiDigit(text[idx]) || isAsciiAlpha(text[idx]))
  ) {
    return false;
  }
  return true;
}

function inspectDpCandidate(
  text: string,
  idx: number,
  lang: SupportedLang
): [boolean, boolean, boolean] {
  const textLen = text.length;
  if (idx <= 0 || idx >= textLen) return [false, false, false];

  let nextPos = idx;
  while (nextPos < textLen && isSpace(text[nextPos])) nextPos += 1;
  if (nextPos >= textLen) return [false, false, false];

  if (SPACED_LANGS.has(lang)) {
    const prevWord = precedingWord(text, idx);
    if (INLINE_LIST_MARKER_RE.test(prevWord)) return [false, false, false];
    const isListItemStart = LEADING_LIST_MARKER_RE.test(text.slice(nextPos));
    if (lang !== 'ko') {
      const prevChar = text[idx - 1];
      if (!CLAUSE_END_PUNCT.has(prevChar)) {
        const rule = LANG_RULES[lang];
        const lastWord = stripEdgePunct(prevWord).toLowerCase();
        if (rule.danglingArticles.has(lastWord)) return [false, false, false];
        if (rule.orphanStopwords.has(lastWord)) return [true, true, isListItemStart];
      }
    }
    return [true, false, isListItemStart];
  }

  if (lang === 'ja') {
    const firstCh = text[nextPos];
    if (firstCh === 'を') return [false, false, false];
    if (JA_BOUND_PARTICLES.has(firstCh)) {
      const prevChar = text[idx - 1];
      if (!JA_CLAUSE_LEAD_BREAKS.has(prevChar) && !JA_BOUND_PARTICLES.has(prevChar)) {
        return [false, false, false];
      }
    }
  } else if (lang === 'zh') {
    const firstCh = text[nextPos];
    if (ZH_BOUND_PARTICLES.has(firstCh)) {
      const tail = text.slice(nextPos, Math.min(textLen, nextPos + 4));
      if (!startsWithAnyPrefix(tail, ZH_CONTENT_WORD_PREFIXES)) {
        return [false, false, false];
      }
    }
  }

  return [true, false, false];
}

function isLegalDpChunk(
  text: string,
  start: number,
  end: number,
  lang: SupportedLang,
  isWholeSegment: boolean
): boolean {
  const stripped = text.slice(start, end).trim();
  if (!stripped) return false;
  if (isWholeSegment) return true;
  if (isPunctOnly(stripped)) return false;

  if (SPACED_LANGS.has(lang)) {
    const words = stripped.split(/\s+/);
    if (words.length === 1 && INLINE_LIST_MARKER_RE.test(words[0])) return false;
    if (lang !== 'ko') {
      if (words.length === 1) {
        const cleanWord = stripEdgePunct(words[0]).toLowerCase();
        if (LANG_RULES[lang].orphanStopwords.has(cleanWord)) return false;
      }
    } else if (words.length === 1) {
      const cleanWord = stripEdgePunct(words[0]);
      if (KO_BOUND_PARTICLES.has(cleanWord)) return false;
    }
  } else if (lang === 'ja' && start > 0) {
    if (stripped.length === 1 && JA_BOUND_PARTICLES.has(stripped[0])) return false;
  } else if (lang === 'zh' && start > 0) {
    if (stripped.length === 1 && ZH_BOUND_PARTICLES.has(stripped[0])) return false;
  }

  return true;
}

function buildLengthPrefix(text: string, lang: SupportedLang): Int32Array {
  const n = text.length;
  const prefix = new Int32Array(n + 1);
  if (UNSPACED_LANGS.has(lang)) {
    let acc = 0;
    for (let i = 0; i < n; i += 1) {
      const code = text.charCodeAt(i);
      const isLowSurrogate = code >= 0xdc00 && code <= 0xdfff;
      if (!isLowSurrogate && !isSpace(text[i])) {
        acc += 1;
      }
      prefix[i + 1] = acc;
    }
  } else {
    let acc = 0;
    let inWord = false;
    for (let i = 0; i < n; i += 1) {
      if (isSpace(text[i]) || DASH_SEPARATORS.has(text[i])) {
        inWord = false;
      } else if (!inWord) {
        inWord = true;
        acc += 1;
      }
      prefix[i + 1] = acc;
    }
  }
  return prefix;
}

function chunkLengthCost(length: number, profile: GranularityProfile): number {
  const scale = Math.max(1.0, 0.5 * (profile.minLen + profile.targetLen));
  const mid = scale;
  if (length < profile.minLen) {
    const u = (profile.minLen - length) / scale;
    const base = profile.midWeight * ((mid - profile.minLen) / scale) ** 2;
    return base + profile.underWeight * (u * u);
  }
  if (length <= profile.targetLen) {
    const d = (length - mid) / scale;
    return profile.midWeight * (d * d);
  }
  const baseMid = profile.midWeight * ((profile.targetLen - mid) / scale) ** 2;
  if (length <= profile.maxLen) {
    const v = (length - profile.targetLen) / scale;
    return baseMid + profile.overWeight * (v * v);
  }
  const vMax = (profile.maxLen - profile.targetLen) / scale;
  const w = (length - profile.maxLen) / scale;
  return baseMid + profile.overWeight * (vMax * vMax) + profile.hardOverWeight * (w * w);
}

function solveSegmentDp(
  text: string,
  segStart: number,
  segEnd: number,
  interior: readonly DpCandidate[],
  lenPrefix: Int32Array,
  lang: SupportedLang,
  profile: GranularityProfile
): DpCandidate[] {
  if (interior.length === 0) return [];

  const positions = [segStart, ...interior.map((c) => c.charIdx), segEnd];
  const m = positions.length;
  const dp = new Float64Array(m);
  dp.fill(Number.POSITIVE_INFINITY);
  const prev = new Int32Array(m);
  prev.fill(-1);
  dp[0] = 0.0;

  const splitCosts = new Float64Array(m);
  for (let idx = 0; idx < interior.length; idx += 1) {
    const cand = interior[idx];
    const pBreak = cand.p1 + cand.p2;
    let cost = profile.baseSplitCost - profile.rewardP1 * cand.p1 - profile.rewardP2 * cand.p2;
    if (pBreak < profile.lowProbThreshold) cost += profile.lowProbPenalty;
    if (cand.isDanglingFunc) cost += profile.danglingFuncPenalty;
    if (cand.isMidKatakana && pBreak < 0.35) cost += 1.5;
    if (cand.isListItemStart && pBreak >= 0.25) cost -= 0.65;
    splitCosts[idx + 1] = cost;
  }

  const pruneLen = profile.maxLen * 2.5;

  for (let j = 1; j < m; j += 1) {
    const endChar = positions[j];
    let bestCost = Number.POSITIVE_INFINITY;
    let bestI = -1;
    for (let i = j - 1; i >= 0; i -= 1) {
      if (!Number.isFinite(dp[i])) continue;
      const startChar = positions[i];
      const chunkLen = lenPrefix[endChar] - lenPrefix[startChar];
      if (bestI !== -1 && chunkLen > pruneLen) break;

      const isWhole = i === 0 && j === m - 1;
      if (!isLegalDpChunk(text, startChar, endChar, lang, isWhole)) continue;

      const candCost = dp[i] + chunkLengthCost(chunkLen, profile) + splitCosts[j];
      if (candCost < bestCost) {
        bestCost = candCost;
        bestI = i;
      }
    }
    dp[j] = bestCost;
    prev[j] = bestI;
  }

  if (prev[m - 1] === -1) return [];

  const chosenNodes: number[] = [];
  let cur = prev[m - 1];
  while (cur > 0) {
    chosenNodes.push(cur);
    cur = prev[cur];
  }
  chosenNodes.reverse();
  return chosenNodes.map((node) => interior[node - 1]);
}

export function decodeProbsToBreaksDp(
  text: string,
  offsets: readonly (readonly [number, number])[],
  probs: readonly ProbTriple[],
  lang: SupportedLang,
  granularity: Granularity = 'standard',
  specialTokensMask?: readonly number[]
): BreakItem[] {
  if (!isSupportedLang(lang)) throw new Error(`unsupported lang: ${lang}`);
  const profile = dpProfileFor(lang, granularity);
  if (offsets.length !== probs.length) {
    throw new Error('offsets and probs must have the same length');
  }
  if (specialTokensMask && specialTokensMask.length !== offsets.length) {
    throw new Error('specialTokensMask length must match offsets length');
  }

  const textLen = text.length;
  if (textLen === 0 || text.trim().length === 0) return [];

  const isSpaced = SPACED_LANGS.has(lang);
  const rawByIdx = new Map<number, [number, number]>();

  for (let tokIdx = 0; tokIdx < offsets.length; tokIdx += 1) {
    const offset = offsets[tokIdx];
    if (isSpecialToken(offset, tokIdx, specialTokensMask)) continue;

    const [ts, te] = trimmedSpan(text, offset[0], offset[1]);
    if (ts >= te) continue;

    const idx = snapTokenEndToCandidate(text, te, isSpaced, ts);
    if (idx === null) continue;

    const prob = probs[tokIdx];
    const p1 = Math.max(0.0, Math.min(1.0, prob[1]));
    const p2 = Math.max(0.0, Math.min(1.0, prob[2]));
    const prevPair = rawByIdx.get(idx);
    const pSum = p1 + p2;
    if (
      !prevPair ||
      pSum > prevPair[0] + prevPair[1] ||
      (pSum === prevPair[0] + prevPair[1] && p2 > prevPair[1])
    ) {
      rawByIdx.set(idx, [p1, p2]);
    }
  }

  if (rawByIdx.size === 0) return [];

  const sortedIndices = [...rawByIdx.keys()].sort((a, b) => a - b);
  const candidates: DpCandidate[] = [];

  for (const idx of sortedIndices) {
    const [p1, p2] = rawByIdx.get(idx)!;
    const isSentEnd = isDpSentenceEnd(text, idx, isSpaced);
    if (isSentEnd) {
      candidates.push({
        charIdx: idx,
        p1,
        p2,
        isSentenceEnd: true,
        isDanglingFunc: false,
        isMidKatakana: false,
        isListItemStart: false
      });
      continue;
    }

    const [isLegal, isDanglingFunc, isListItemStart] = inspectDpCandidate(text, idx, lang);
    if (!isLegal) continue;

    const prevCode = text.charCodeAt(idx - 1);
    const curCode = text.charCodeAt(idx);
    const isMidKatakana =
      lang === 'ja' &&
      prevCode >= 0x30a0 &&
      prevCode <= 0x30ff &&
      curCode >= 0x30a0 &&
      curCode <= 0x30ff;

    candidates.push({
      charIdx: idx,
      p1,
      p2,
      isSentenceEnd: false,
      isDanglingFunc,
      isMidKatakana,
      isListItemStart
    });
  }

  if (candidates.length === 0) return [];

  const lenPrefix = buildLengthPrefix(text, lang);
  const chosen: DpCandidate[] = [];
  let segStart = 0;
  let segInterior: DpCandidate[] = [];

  for (const cand of candidates) {
    if (cand.isSentenceEnd) {
      chosen.push(...solveSegmentDp(text, segStart, cand.charIdx, segInterior, lenPrefix, lang, profile));
      chosen.push(cand);
      segStart = cand.charIdx;
      segInterior = [];
    } else {
      segInterior.push(cand);
    }
  }

  if (segStart < textLen) {
    chosen.push(...solveSegmentDp(text, segStart, textLen, segInterior, lenPrefix, lang, profile));
  }

  return chosen.map((cand) => {
    const level: 1 | 2 =
      cand.isSentenceEnd || granularity === 'long' || (cand.p2 >= cand.p1 && cand.p2 >= 0.15)
        ? 2
        : 1;
    return { char_idx: cand.charIdx, level };
  });
}

export function filterBreaksByMode(
  breaks: readonly BreakItem[],
  levelMode: OnnxLevelMode
): BreakItem[] {
  if (levelMode === 'auto' || levelMode === 'fine') {
    return breaks.map((b) => ({ char_idx: b.char_idx, level: b.level }));
  }
  return breaks
    .filter((b) => b.level >= 2)
    .map((b) => ({ char_idx: b.char_idx, level: b.level }));
}

function chunkWordCount(chunkText: string, lang: SupportedLang): number {
  if (UNSPACED_LANGS.has(lang)) {
    return Math.max(1, [...chunkText].length);
  }
  const trimmed = chunkText.trim();
  if (!trimmed) return 1;
  return Math.max(1, trimmed.split(/\s+/).length);
}

export function breaksToUtf16Chunks(
  text: string,
  breaks: readonly BreakItem[],
  lang: SupportedLang
): OnnxChunkItem[] {
  const n = text.length;
  if (n === 0) return [];

  const ordered = [...breaks].sort((a, b) => a.char_idx - b.char_idx);
  const chunks: OnnxChunkItem[] = [];
  let segStart = 0;

  const emit = (rawStart: number, rawEnd: number, endLevel: number): void => {
    let s = rawStart;
    let e = rawEnd;
    while (s < e && isSpace(text[s])) s += 1;
    while (e > s && isSpace(text[e - 1])) e -= 1;
    if (s < e) {
      const chunkText = text.slice(s, e);
      chunks.push({
        text: chunkText,
        startOffset: s,
        endOffset: e,
        wordCount: chunkWordCount(chunkText, lang),
        endLevel
      });
    }
  };

  for (const b of ordered) {
    emit(segStart, b.char_idx, b.level);
    segStart = b.char_idx;
  }
  emit(segStart, n, 0);

  return chunks;
}

export function buildOnnxChunkResponse(
  text: string,
  breaks: readonly BreakItem[],
  lang: SupportedLang,
  levelMode: OnnxLevelMode,
  granularity: Granularity,
  latencyMs: number
): OnnxChunkResponse {
  const filtered = filterBreaksByMode(breaks, levelMode);
  const mode = levelMode === 'auto' ? `dp:${granularity}` : levelMode;
  return {
    lang,
    level_mode: levelMode,
    mode,
    latency_ms: Math.round(latencyMs * 100) / 100,
    chunks: breaksToUtf16Chunks(text, filtered, lang),
    breaks: filtered
  };
}
