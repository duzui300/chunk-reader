import { clampWpm } from '../chunker/types';

export type PacerStateListener = (running: boolean) => void;

/**
 * WPM timer for the auto-pacer. It is deliberately "dumb": it schedules the
 * next tick and leaves navigation/chunk loading to the controller, so a slow
 * async step never causes overlapping timers.
 */
export class Pacer {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private wpm: number;
  private currentWords = 1;

  constructor(
    initialWpm: number,
    private readonly onAdvance: () => void,
    private readonly onStateChange?: PacerStateListener
  ) {
    this.wpm = clampWpm(initialWpm);
  }

  get isRunning(): boolean {
    return this.running;
  }

  get wordsPerMinute(): number {
    return this.wpm;
  }

  setWpm(wpm: number): void {
    this.wpm = clampWpm(wpm);
    if (this.running) this.schedule(this.currentWords);
  }

  start(wordCount: number): void {
    this.running = true;
    this.currentWords = Math.max(1, wordCount);
    this.onStateChange?.(true);
    this.schedule(this.currentWords);
  }

  schedule(wordCount: number): void {
    if (!this.running) return;
    this.currentWords = Math.max(1, wordCount);
    this.clearTimer();

    const delay = this.delayFor(this.currentWords);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.running) this.onAdvance();
    }, delay);
  }

  pause(): void {
    if (!this.running && this.timer === null) return;
    this.running = false;
    this.clearTimer();
    this.onStateChange?.(false);
  }

  stop(): void {
    this.pause();
  }

  destroy(): void {
    this.pause();
  }

  private delayFor(words: number): number {
    return Math.max(120, Math.round((words / this.wpm) * 60_000));
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
