export interface TextChunk {
  text: string;
  startOffset: number; // Character offset within sentence/block
  endOffset: number;
  wordCount: number;
}

export type Granularity = 'short' | 'standard' | 'long';
export type EngineType = 'local-rule' | 'openai-compatible' | 'spacy';

export interface ChunkOptions {
  granularity: Granularity;
}

export interface OpenAIConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}

export interface ExtensionSettings {
  enabled: boolean;
  engine: EngineType;
  granularity: Granularity;
  themeColor: string; // hex or CSS color
  spotlightMode: boolean;
  wpm: number;
  openAIConfig: OpenAIConfig;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  engine: 'local-rule',
  granularity: 'standard',
  themeColor: '#ffe58f', // warm soft amber
  spotlightMode: false,
  wpm: 250,
  openAIConfig: {
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    timeoutMs: 8000
  }
};
