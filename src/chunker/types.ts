export interface TextChunk {
  text: string;
  /** Character offset of the first character, relative to the source text. */
  startOffset: number;
  /** Character offset one past the last character. */
  endOffset: number;
  wordCount: number;
}

export type Granularity = 'short' | 'standard' | 'long';
export type EngineType = 'local-rule' | 'openai-compatible' | 'spacy';

export interface ChunkOptions {
  granularity: Granularity;
}

export interface OpenAIConfig {
  /** e.g. https://api.openai.com/v1 or http://localhost:11434/v1 */
  baseUrl: string;
  apiKey: string;
  /** e.g. gpt-4o-mini, deepseek-chat, llama3 */
  model: string;
  timeoutMs?: number;
}

export interface ExtensionSettings {
  enabled: boolean;
  engine: EngineType;
  granularity: Granularity;
  themeColor: string;
  spotlightMode: boolean;
  hoverHighlight: boolean;
  wpm: number;
  keyboardNavigation: boolean;
  openAIConfig: OpenAIConfig;
}

export const MIN_WPM = 100;
export const MAX_WPM = 800;

export function clampWpm(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return 250;
  return Math.min(MAX_WPM, Math.max(MIN_WPM, Math.round(numeric)));
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  engine: 'local-rule',
  granularity: 'standard',
  themeColor: '#ffe58f', // warm soft amber
  spotlightMode: false,
  hoverHighlight: true,
  wpm: 250,
  keyboardNavigation: true,
  openAIConfig: {
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    timeoutMs: 8000
  }
};
