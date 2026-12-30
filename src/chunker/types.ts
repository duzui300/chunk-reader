export interface TextChunk {
  text: string;
  /** Character offset of the first character, relative to the source text. */
  startOffset: number;
  /** Character offset one past the last character. */
  endOffset: number;
  wordCount: number;
  endLevel?: number;
}

export type Granularity = 'short' | 'standard' | 'long';
export type EngineType = 'browser-onnx' | 'local-onnx' | 'local-rule' | 'openai-compatible' | 'spacy';
export type HighlightStyle = 'background' | 'underline';
export type OnnxLevelMode = 'auto' | 'fine' | 'coarse';
export type ResolvedOnnxLevelMode = OnnxLevelMode;
export type BrowserOnnxPhase = 'stopped' | 'downloading' | 'loading' | 'ready' | 'error';

export interface BrowserOnnxRuntimeState {
  phase: BrowserOnnxPhase;
  progress?: number;
  loadedBytes?: number;
  totalBytes?: number;
  detail?: string;
  cached?: boolean;
  loadMs?: number;
  model?: string;
}

export type OnnxLang =
  | 'auto'
  | 'en'
  | 'es'
  | 'fr'
  | 'ja'
  | 'ko'
  | 'de'
  | 'zh'
  | 'it'
  | 'pt';

export const ONNX_LANGUAGES: readonly OnnxLang[] = [
  'auto',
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

export interface ChunkOptions {
  granularity: Granularity;
}

export interface BrowserOnnxConfig {
  levelMode: OnnxLevelMode;
  lang: OnnxLang;
  timeoutMs: number;
}

export interface LocalOnnxConfig {
  baseUrl: string;
  levelMode: OnnxLevelMode;
  lang: OnnxLang;
  timeoutMs: number;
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
  highlightStyle: HighlightStyle;
  spotlightMode: boolean;
  previewNextChunk: boolean;
  naturalPacing: boolean;
  hoverHighlight: boolean;
  wpm: number;
  keyboardNavigation: boolean;
  disabledHosts: string[];
  browserOnnxConfig: BrowserOnnxConfig;
  localOnnxConfig: LocalOnnxConfig;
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
  highlightStyle: 'background',
  spotlightMode: false,
  previewNextChunk: true,
  naturalPacing: true,
  hoverHighlight: true,
  wpm: 250,
  keyboardNavigation: true,
  disabledHosts: [],
  browserOnnxConfig: {
    levelMode: 'auto',
    lang: 'auto',
    timeoutMs: 120000
  },
  localOnnxConfig: {
    baseUrl: 'http://127.0.0.1:8765',
    levelMode: 'auto',
    lang: 'auto',
    timeoutMs: 8000
  },
  openAIConfig: {
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    timeoutMs: 8000
  }
};
