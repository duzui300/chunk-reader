import nlp from 'compromise';
import type { IChunkerEngine } from '../base';
import type { ChunkOptions, Granularity, TextChunk } from '../types';
import { countWords, extendEndOverTrailingPunctuation } from '../utils/text';

interface Profile {
  min: number;
  max: number;
}

const PROFILES: Record<Granularity, Profile> = {
  short: { min: 2, max: 4 },
  standard: { min: 4, max: 7 },
  long: { min: 7, max: 12 }
};

interface Token {
  text: string;
  lower: string;
  start: number;
  end: number;
  post: string;
  tags: string[];
  wordCount: number;
}

interface TokenChunk {
  tokens: Token[];
  wordCount: number;
}

interface CompromiseOffset {
  start?: unknown;
  length?: unknown;
}

interface CompromiseTerm {
  text?: unknown;
  normal?: unknown;
  post?: unknown;
  tags?: unknown;
  offset?: CompromiseOffset;
}

interface CompromiseSentence {
  text?: unknown;
  terms?: unknown;
  offset?: CompromiseOffset;
}

const SUBORDINATORS = new Set([
  'although',
  'though',
  'because',
  'since',
  'unless',
  'until',
  'while',
  'whereas',
  'whether',
  'if',
  'once',
  'whenever',
  'wherever',
  'that',
  'which',
  'who',
  'whom',
  'whose',
  'where',
  'when',
  'why',
  'how',
  'before',
  'after',
  'as'
]);

const COORDINATORS = new Set(['and', 'but', 'or', 'so', 'yet', 'nor']);

const PREPOSITION_WORDS = new Set([
  'in',
  'on',
  'at',
  'of',
  'for',
  'with',
  'without',
  'by',
  'from',
  'about',
  'into',
  'onto',
  'over',
  'under',
  'during',
  'between',
  'among',
  'through',
  'against',
  'within',
  'across',
  'behind',
  'beyond',
  'upon',
  'despite',
  'except',
  'toward',
  'towards',
  'inside',
  'outside',
  'beneath',
  'alongside',
  'regarding',
  'concerning',
  'including',
  'to'
]);

const PRONOUNS = new Set([
  'i',
  'you',
  'he',
  'she',
  'it',
  'we',
  'they',
  'me',
  'him',
  'her',
  'us',
  'them',
  'this',
  'that',
  'these',
  'those',
  'who',
  'whom',
  'which',
  'what',
  'someone',
  'something',
  'anyone',
  'everyone',
  'nobody'
]);

const DETERMINERS = new Set([
  'a',
  'an',
  'the',
  'this',
  'that',
  'these',
  'those',
  'my',
  'your',
  'his',
  'her',
  'its',
  'our',
  'their',
  'some',
  'any',
  'each',
  'every',
  'no',
  'another'
]);

const FUNCTION_WORDS = new Set([
  ...SUBORDINATORS,
  ...COORDINATORS,
  ...PREPOSITION_WORDS,
  ...DETERMINERS
]);

function hasTag(token: Token, tag: string): boolean {
  return token.tags.includes(tag);
}

function isPreposition(token: Token): boolean {
  if (token.tags.length > 0) return hasTag(token, 'Preposition');
  return PREPOSITION_WORDS.has(token.lower);
}

function isSubordinator(token: Token): boolean {
  return SUBORDINATORS.has(token.lower);
}

function isCoordinator(token: Token): boolean {
  return COORDINATORS.has(token.lower);
}

function isPronoun(token: Token): boolean {
  return hasTag(token, 'Pronoun') || PRONOUNS.has(token.lower);
}

function isDeterminer(token: Token): boolean {
  return hasTag(token, 'Determiner') || DETERMINERS.has(token.lower);
}

function isAdjective(token: Token): boolean {
  return hasTag(token, 'Adjective');
}

function isNoun(token: Token): boolean {
  return hasTag(token, 'Noun');
}

function isPredicateVerb(token: Token): boolean {
  if (!hasTag(token, 'Verb')) return false;
  if (hasTag(token, 'Auxiliary') || hasTag(token, 'Copula')) return true;
  return !hasTag(token, 'Gerund') && !hasTag(token, 'Participle');
}

function currentHasVerb(tokens: Token[]): boolean {
  return tokens.some((token) => hasTag(token, 'Verb'));
}

function isFunctionWord(token: Token): boolean {
  return (
    FUNCTION_WORDS.has(token.lower) ||
    isDeterminer(token) ||
    isPronoun(token) ||
    isPreposition(token) ||
    isSubordinator(token) ||
    isCoordinator(token)
  );
}

function wordCountOf(tokens: Token[]): number {
  return tokens.reduce((total, token) => total + token.wordCount, 0);
}

function makeChunk(tokens: Token[]): TokenChunk {
  return { tokens, wordCount: wordCountOf(tokens) };
}

function termToToken(term: CompromiseTerm, source: string): Token | null {
  if (typeof term.text !== 'string' || term.text.length === 0) return null;

  const start = typeof term.offset?.start === 'number' ? term.offset.start : -1;
  const length = typeof term.offset?.length === 'number' ? term.offset.length : -1;
  if (start < 0 || length <= 0 || start >= source.length) return null;

  const end = Math.min(source.length, start + length);
  if (end <= start) return null;

  const raw = source.slice(start, end);
  if (!/[A-Za-z0-9]/.test(raw)) return null;

  const normal = typeof term.normal === 'string' && term.normal ? term.normal : raw;
  const tags = Array.isArray(term.tags)
    ? term.tags.filter((tag): tag is string => typeof tag === 'string')
    : [];
  const post = typeof term.post === 'string' ? term.post : '';

  return {
    text: raw,
    lower: normal.toLowerCase(),
    start,
    end,
    post,
    tags,
    wordCount: Math.max(1, countWords(raw))
  };
}

function manualTokenize(text: string, offsetBase: number): Token[] {
  const pattern = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;
  const tokens: Token[] = [];
  let match = pattern.exec(text);

  while (match !== null) {
    const raw = match[0];
    const start = offsetBase + match.index;
    tokens.push({
      text: raw,
      lower: raw.toLowerCase(),
      start,
      end: start + raw.length,
      post: '',
      tags: [],
      wordCount: Math.max(1, countWords(raw))
    });
    match = pattern.exec(text);
  }

  for (let index = 0; index < tokens.length - 1; index += 1) {
    const gapStart = tokens[index].end - offsetBase;
    const gapEnd = tokens[index + 1].start - offsetBase;
    tokens[index].post = text.slice(gapStart, gapEnd);
  }

  return tokens;
}

function dedupeTokens(tokens: Token[]): Token[] {
  const ordered = [...tokens].sort((left, right) => left.start - right.start);
  const cleaned: Token[] = [];

  for (const token of ordered) {
    const previous = cleaned[cleaned.length - 1];
    if (previous && token.start < previous.end) continue;
    cleaned.push(token);
  }

  return cleaned;
}

function tokenizeSentences(text: string): Token[][] {
  let documentData: unknown;
  try {
    documentData = nlp(text).json({
      terms: { text: true, normal: true, tags: true, offset: true, whitespace: true },
      offset: true
    });
  } catch {
    documentData = null;
  }

  const sentences: Token[][] = [];
  const rawSentences = Array.isArray(documentData) ? (documentData as CompromiseSentence[]) : [];

  for (const sentence of rawSentences) {
    const terms = Array.isArray(sentence.terms)
      ? (sentence.terms as CompromiseTerm[])
      : [];
    const tokens = terms
      .map((term) => termToToken(term, text))
      .filter((token): token is Token => token !== null);

    if (tokens.length > 0) {
      sentences.push(dedupeTokens(tokens));
      continue;
    }

    if (typeof sentence.text === 'string' && sentence.text.trim().length > 0) {
      const base = typeof sentence.offset?.start === 'number' ? sentence.offset.start : 0;
      const manual = manualTokenize(sentence.text, base);
      if (manual.length > 0) sentences.push(manual);
    }
  }

  if (sentences.length === 0) {
    const manual = manualTokenize(text, 0);
    if (manual.length > 0) sentences.push(manual);
  }

  return sentences;
}

function shouldBreakBefore(current: Token[], token: Token, previous: Token | undefined): boolean {
  if (current.length === 0) return false;

  // A comma/semicolon/colon/dash closes the current phrase.
  if (previous && /[,;:—–]/.test(previous.post)) return true;

  const words = wordCountOf(current);

  if (isSubordinator(token) && words >= 2) return true;
  if (isCoordinator(token) && words >= 2) return true;
  if (isPreposition(token) && words >= 2) return true;

  // Subject pronouns usually start a new clause after an introductory phrase.
  if (isPronoun(token) && !currentHasVerb(current) && words >= 2) return true;

  // Start the predicate as its own unit when it follows a subject phrase.
  if (isPredicateVerb(token) && !currentHasVerb(current) && words >= 2) return true;

  return false;
}

function segmentSentence(tokens: Token[]): TokenChunk[] {
  const chunks: TokenChunk[] = [];
  let current: Token[] = [];

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (shouldBreakBefore(current, token, tokens[index - 1])) {
      chunks.push(makeChunk(current));
      current = [];
    }
    current.push(token);
  }

  if (current.length > 0) chunks.push(makeChunk(current));
  return chunks;
}

function chooseSplitIndex(tokens: Token[], profile: Profile): number {
  let bestIndex = Math.max(1, Math.floor(tokens.length / 2));
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let index = 1; index < tokens.length; index += 1) {
    const left = tokens.slice(0, index);
    const right = tokens.slice(index);
    const leftWords = wordCountOf(left);
    const rightWords = wordCountOf(right);
    const previous = tokens[index - 1];
    const next = tokens[index];

    let score = -Math.abs(index - tokens.length / 2) * 0.4;

    if (/[,;:—–]/.test(previous.post)) score += 4;
    if (isPreposition(next)) score += 3;
    if (isSubordinator(next) || isCoordinator(next)) score += 3;
    if (isPronoun(next)) score += 2;
    if (isPredicateVerb(next) && !currentHasVerb(left)) score += 2;

    if (isDeterminer(previous)) score -= 3;
    if (isAdjective(previous) && isNoun(next)) score -= 2;
    if (index === 1 && isFunctionWord(tokens[0])) score -= 2;

    if (leftWords >= profile.min && rightWords >= profile.min) score += 2;
    if (leftWords < profile.min && tokens.length >= profile.min * 2) score -= 3;
    if (rightWords < profile.min && tokens.length >= profile.min * 2) score -= 3;

    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  }

  return bestIndex;
}

function splitOversized(chunks: TokenChunk[], profile: Profile): TokenChunk[] {
  const result: TokenChunk[] = [];
  const queue = [...chunks];

  while (queue.length > 0) {
    const chunk = queue.shift();
    if (!chunk) break;

    if (chunk.wordCount <= profile.max || chunk.tokens.length < 2) {
      result.push(chunk);
      continue;
    }

    const splitIndex = chooseSplitIndex(chunk.tokens, profile);
    if (splitIndex <= 0 || splitIndex >= chunk.tokens.length) {
      result.push(chunk);
      continue;
    }

    queue.unshift(
      makeChunk(chunk.tokens.slice(0, splitIndex)),
      makeChunk(chunk.tokens.slice(splitIndex))
    );
  }

  return result;
}

function mergeUndersized(chunks: TokenChunk[], profile: Profile): TokenChunk[] {
  const list = [...chunks];
  let changed = true;
  let guard = 0;

  while (changed && guard < 2000) {
    changed = false;
    guard += 1;

    for (let index = 0; index < list.length; index += 1) {
      const chunk = list[index];
      if (chunk.wordCount >= profile.min || chunk.tokens.length === 0) continue;

      const right = list[index + 1];
      if (right && chunk.wordCount + right.wordCount <= profile.max) {
        list.splice(index, 2, makeChunk([...chunk.tokens, ...right.tokens]));
        changed = true;
        break;
      }

      const left = list[index - 1];
      if (left && chunk.wordCount + left.wordCount <= profile.max) {
        list.splice(index - 1, 2, makeChunk([...left.tokens, ...chunk.tokens]));
        changed = true;
        break;
      }
    }
  }

  return list;
}

function toTextChunks(source: string, chunks: TokenChunk[]): TextChunk[] {
  const result: TextChunk[] = [];

  for (const chunk of chunks) {
    if (chunk.tokens.length === 0) continue;

    const start = chunk.tokens[0].start;
    const rawEnd = chunk.tokens[chunk.tokens.length - 1].end;
    const end = extendEndOverTrailingPunctuation(source, rawEnd);
    if (end <= start) continue;

    const text = source.slice(start, end);
    if (!/[A-Za-z0-9]/.test(text)) continue;

    result.push({
      text,
      startOffset: start,
      endOffset: end,
      wordCount: countWords(text)
    });
  }

  result.sort((left, right) => left.startOffset - right.startOffset);
  return result;
}

/**
 * Offline chunker powered by compromise's part-of-speech tagging plus
 * deterministic phrase-boundary rules. It is fast, private, and used as the
 * graceful fallback whenever an external engine fails.
 */
export class LocalRuleChunker implements IChunkerEngine {
  readonly id = 'local-rule';
  readonly name = 'Local rule engine';
  readonly description =
    'Offline compromise.js syntactic chunking. Fast, private, and always available.';

  async chunk(text: string, options: ChunkOptions): Promise<TextChunk[]> {
    if (!text || text.trim().length === 0) return [];

    const profile = PROFILES[options.granularity] ?? PROFILES.standard;
    const sentences = tokenizeSentences(text);
    const output: TextChunk[] = [];

    for (const tokens of sentences) {
      const base = segmentSentence(tokens);
      const sized = mergeUndersized(splitOversized(base, profile), profile);
      output.push(...toTextChunks(text, sized));
    }

    return output;
  }
}
