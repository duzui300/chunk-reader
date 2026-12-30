import { clampWpm } from '../chunker/types';

export type PacerStateListener = (running: boolean) => void;

export interface PacingChunk {
  wordCount: number;
  text?: string;
  /** True when the next step crosses into a new paragraph/block. */
  isBlockBoundary?: boolean;
  /** Optional hierarchical break level from neural chunkers (2 = clause boundary). */
  endLevel?: number;
}

const SENTENCE_END_PATTERN = /[.!?…。！？]["'”’»)\]}」』】]*$/;
const CLAUSE_BREAK_PATTERN = /[,;:—–，、；：]["'”’»)\]}」』】]*$/;
const LATIN_DIGIT_PATTERN = /[\p{Script=Latin}0-9]/gu;
const CJK_CHAR_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const HANGUL_CHAR_PATTERN = /\p{Script=Hangul}/gu;
const MIN_DELAY_MS = 120;
const AVG_CHARS_PER_WORD = 5.5;
const AVG_CJK_CHARS_PER_WORD = 2.0;
const AVG_HANGUL_CHARS_PER_WORD = 2.5;

function toPacingChunk(input: number | PacingChunk): PacingChunk {
  if (typeof input === 'number') {
    return { wordCount: Math.max(1, input) };
  }
  return {
    wordCount: Math.max(1, input.wordCount),
    text: input.text,
    isBlockBoundary: input.isBlockBoundary,
    endLevel: input.endLevel
  };
}

/**
 * Computes dwell time for a chunk. In linear mode it is strictly proportional
 * to word count; in natural-rhythm mode it adds subtle breathing pauses at
 * clause, sentence, and paragraph boundaries plus gentle multilingual
 * character-density weighting.
 */
export function computeChunkDelayMs(
  input: number | PacingChunk,
  wpm: number,
  naturalPacing = true
): number {
  const chunk = toPacingChunk(input);
  const safeWpm = clampWpm(wpm);
  const msPerWord = 60_000 / safeWpm;

  if (!naturalPacing) {
    return Math.max(MIN_DELAY_MS, Math.round(chunk.wordCount * msPerWord));
  }

  let effectiveWords = chunk.wordCount;
  const trimmed = chunk.text?.trim() ?? '';

  if (trimmed.length > 0) {
    const latinCount = (trimmed.match(LATIN_DIGIT_PATTERN) ?? []).length;
    const cjkCount = (trimmed.match(CJK_CHAR_PATTERN) ?? []).length;
    const hangulCount = (trimmed.match(HANGUL_CHAR_PATTERN) ?? []).length;
    const lengthEquivalent =
      latinCount / AVG_CHARS_PER_WORD +
      cjkCount / AVG_CJK_CHARS_PER_WORD +
      hangulCount / AVG_HANGUL_CHARS_PER_WORD;
    if (lengthEquivalent > 0) {
      const blended = chunk.wordCount * 0.75 + lengthEquivalent * 0.25;
      effectiveWords = Math.min(
        chunk.wordCount * 1.35,
        Math.max(chunk.wordCount * 0.8, blended)
      );
    }
  }

  let delay = effectiveWords * msPerWord;

  if (trimmed.length > 0 && SENTENCE_END_PATTERN.test(trimmed)) {
    delay += Math.min(260, msPerWord * 1.15);
  } else if (
    (trimmed.length > 0 && CLAUSE_BREAK_PATTERN.test(trimmed)) ||
    chunk.endLevel === 2
  ) {
    delay += Math.min(130, msPerWord * 0.55);
  }

  if (chunk.isBlockBoundary) {
    delay += Math.min(220, msPerWord * 0.9);
  }

  return Math.max(MIN_DELAY_MS, Math.round(delay));
}

/**
 * WPM timer for the auto-pacer. It is deliberately "dumb": it schedules the
 * next tick and leaves navigation/chunk loading to the controller, so a slow
 * async step never causes overlapping timers.
 */
export class Pacer {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private awaitingSchedule = false;
  private wpm: number;
  private naturalPacing: boolean;
  private currentChunk: PacingChunk = { wordCount: 1 };

  constructor(
    initialWpm: number,
    private readonly onAdvance: () => void,
    private readonly onStateChange?: PacerStateListener,
    naturalPacing = true
  ) {
    this.wpm = clampWpm(initialWpm);
    this.naturalPacing = naturalPacing;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get wordsPerMinute(): number {
    return this.wpm;
  }

  setWpm(wpm: number): void {
    this.wpm = clampWpm(wpm);
    if (this.running && !this.awaitingSchedule) this.schedule(this.currentChunk);
  }

  setNaturalPacing(enabled: boolean): void {
    this.naturalPacing = enabled;
    if (this.running && !this.awaitingSchedule) this.schedule(this.currentChunk);
  }

  start(chunk: number | PacingChunk): void {
    this.running = true;
    this.currentChunk = toPacingChunk(chunk);
    this.onStateChange?.(true);
    this.schedule(this.currentChunk);
  }

  schedule(chunk: number | PacingChunk): void {
    if (!this.running) return;
    this.awaitingSchedule = false;
    this.currentChunk = toPacingChunk(chunk);
    this.clearTimer();

    const delay = computeChunkDelayMs(this.currentChunk, this.wpm, this.naturalPacing);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.running) {
        this.awaitingSchedule = true;
        this.onAdvance();
      }
    }, delay);
  }

  pause(): void {
    if (!this.running && this.timer === null) return;
    this.running = false;
    this.awaitingSchedule = false;
    this.clearTimer();
    this.onStateChange?.(false);
  }

  stop(): void {
    this.pause();
  }

  destroy(): void {
    this.pause();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
