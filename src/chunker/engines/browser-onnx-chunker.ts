import type { IChunkerEngine } from '../base';
import type {
  BrowserOnnxConfig,
  ChunkOptions,
  Granularity,
  ResolvedOnnxLevelMode,
  TextChunk
} from '../types';
import { hashString, LRUCache } from '../utils/lru-cache';
import {
  resolveOnnxLevelMode,
  validateOnnxChunks,
  type OnnxChunkTransport
} from './local-onnx-chunker';

const CACHE_CAPACITY = 200;
const MAX_INPUT_CHARS = 12000;

function cloneChunks(chunks: TextChunk[]): TextChunk[] {
  return chunks.map((chunk) => ({ ...chunk }));
}

export class BrowserOnnxChunker implements IChunkerEngine {
  readonly id = 'browser-onnx';
  readonly name = 'Browser ONNX (Built-in)';
  readonly description =
    'Built-in 9-language WebAssembly ONNX model cached in the browser with 1-click stop and memory release.';

  private config: BrowserOnnxConfig;
  private configVersion = 0;
  private readonly transport: OnnxChunkTransport;
  private readonly cache = new LRUCache<string, TextChunk[]>(CACHE_CAPACITY);
  private readonly inFlight = new Map<string, Promise<TextChunk[]>>();

  constructor(config: BrowserOnnxConfig, transport?: OnnxChunkTransport) {
    this.config = { ...config };
    this.transport =
      transport ??
      (() => Promise.reject(new Error('Browser ONNX transport is unavailable outside the extension')));
  }

  updateConfig(config: BrowserOnnxConfig): void {
    this.config = { ...config };
    this.configVersion += 1;
    this.cache.clear();
    this.inFlight.clear();
  }

  async chunk(text: string, options: ChunkOptions): Promise<TextChunk[]> {
    if (!text || text.trim().length === 0) return [];
    if (text.length > MAX_INPUT_CHARS) {
      throw new Error(
        `Text block is too long for the Browser ONNX engine (${text.length} > ${MAX_INPUT_CHARS} characters)`
      );
    }

    const levelMode = resolveOnnxLevelMode(this.config.levelMode, options.granularity);
    const key = `${this.config.lang}:${levelMode}:${options.granularity}:${hashString(text)}`;

    const cached = this.cache.get(key);
    if (cached) return cloneChunks(cached);

    const pending = this.inFlight.get(key);
    if (pending) return cloneChunks(await pending);

    const version = this.configVersion;
    const promise = this.requestChunks(text, levelMode, options.granularity);
    this.inFlight.set(key, promise);

    try {
      const chunks = await promise;
      if (version === this.configVersion) {
        this.cache.set(key, cloneChunks(chunks));
      }
      return cloneChunks(chunks);
    } finally {
      if (this.inFlight.get(key) === promise) this.inFlight.delete(key);
    }
  }

  private async requestChunks(
    text: string,
    levelMode: ResolvedOnnxLevelMode,
    granularity: Granularity
  ): Promise<TextChunk[]> {
    const response = await this.transport({
      text,
      lang: this.config.lang,
      level_mode: levelMode,
      granularity
    });
    return validateOnnxChunks(text, response.chunks, 'Browser ONNX runtime');
  }
}
