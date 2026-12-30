import * as ort from 'onnxruntime-web/wasm';
import {
  parseOnnxChunkRequest,
  type OnnxChunkMessageResponse,
  type OnnxChunkRequest,
  type OnnxChunkResponse
} from '../chunker/engines/local-onnx-chunker';
import type { BrowserOnnxRuntimeState } from '../chunker/types';
import { toErrorMessage } from '../chunker/utils/text';
import {
  applyLabelBiasesAndArgmax,
  applySoftmaxToLogits,
  buildOnnxChunkResponse,
  computeWindows,
  decodeProbsToBreaksDp,
  decodeTokenPredictionsToBreaks,
  detectLang,
  isSupportedLang,
  stitchWindowLabels,
  stitchWindowProbs,
  type SupportedLang
} from './decoder';
import { UnigramTokenizer, type RawTokenizerJson } from './tokenizer';

export const BROWSER_ONNX_CACHE_NAME = 'chunk-reader-onnx-v4';
export const LEGACY_ONNX_CACHE_NAMES: readonly string[] = ['chunk-reader-onnx-v3'];
export const DEFAULT_MODEL_BASE_URL =
  'https://huggingface.co/duzui9039/multilingual-idea-unit-chunker/resolve/main/v4/minilm_v4_pruned45k';

const MODEL_FILE = 'model_int8.onnx';
const TOKENIZER_FILE = 'tokenizer.json';
const CONFIG_FILE = 'inference_config.json';
const ESTIMATED_MODEL_BYTES = 39449300;
const PROGRESS_THROTTLE_MS = 120;

interface InferenceConfig {
  model_name?: string;
  max_length?: number;
  window?: number;
  stride?: number;
  margin?: number;
  temperature?: number;
  label_biases?: [number, number, number];
  cls_token_id?: number;
  sep_token_id?: number;
}

interface LoadedRuntime {
  session: ort.InferenceSession;
  tokenizer: UnigramTokenizer;
  inputNames: Set<string>;
  outputName: string;
  windowSize: number;
  stride: number;
  margin: number;
  temperature: number;
  labelBiases: [number, number, number];
  clsTokenId: number | null;
  sepTokenId: number | null;
  modelName: string;
  loadMs: number;
}

let runtime: LoadedRuntime | null = null;
let initPromise: Promise<LoadedRuntime> | null = null;
let inferChain: Promise<unknown> = Promise.resolve();
let currentState: BrowserOnnxRuntimeState = { phase: 'stopped' };

function modelUrl(file: string): string {
  return `${DEFAULT_MODEL_BASE_URL}/${file}`;
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function broadcastState(state: BrowserOnnxRuntimeState): void {
  currentState = { ...state };
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
  try {
    chrome.runtime.sendMessage(
      { type: 'chunk-reader:browser-onnx-state', state: currentState },
      () => {
        void chrome.runtime.lastError;
      }
    );
  } catch {
    // Service worker or popup may not be listening.
  }
}

async function deleteLegacyModelCaches(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await Promise.all(
    LEGACY_ONNX_CACHE_NAMES.map((name) => caches.delete(name).catch(() => false))
  );
}

async function openModelCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null;
  try {
    void deleteLegacyModelCaches();
    return await caches.open(BROWSER_ONNX_CACHE_NAME);
  } catch {
    return null;
  }
}

async function fetchJsonWithCache<T>(cache: Cache | null, url: string): Promise<T> {
  if (cache) {
    const cached = await cache.match(url);
    if (cached) {
      return (await cached.json()) as T;
    }
  }

  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url} (HTTP ${response.status})`);
  }
  const text = await response.text();
  const parsed = JSON.parse(text) as T;

  if (cache) {
    await cache.put(
      url,
      new Response(text, {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      })
    );
  }
  return parsed;
}

async function fetchModelBytesWithCache(
  cache: Cache | null,
  url: string
): Promise<{ bytes: Uint8Array; fromCache: boolean }> {
  if (cache) {
    const cached = await cache.match(url);
    if (cached) {
      const buffer = await cached.arrayBuffer();
      return { bytes: new Uint8Array(buffer), fromCache: true };
    }
  }

  broadcastState({
    phase: 'downloading',
    progress: 0,
    loadedBytes: 0,
    totalBytes: ESTIMATED_MODEL_BYTES,
    cached: false,
    detail: 'Downloading 9-language ONNX model (0%)…'
  });

  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Failed to download ONNX model (HTTP ${response.status})`);
  }

  const headerLen = Number(response.headers.get('Content-Length') ?? '0');
  const totalBytes = Number.isFinite(headerLen) && headerLen > 0 ? headerLen : ESTIMATED_MODEL_BYTES;

  let bytes: Uint8Array;
  if (response.body) {
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let loadedBytes = 0;
    let lastPercent = -1;
    let lastEmitAt = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      parts.push(value);
      loadedBytes += value.byteLength;

      const percent = Math.min(99, Math.round((loadedBytes / Math.max(1, totalBytes)) * 100));
      const now = Date.now();
      if (percent > lastPercent && (now - lastEmitAt >= PROGRESS_THROTTLE_MS || percent >= 99)) {
        lastPercent = percent;
        lastEmitAt = now;
        broadcastState({
          phase: 'downloading',
          progress: percent,
          loadedBytes,
          totalBytes,
          cached: false,
          detail: `Downloading model ${percent}% (${formatMegabytes(loadedBytes)} / ${formatMegabytes(totalBytes)})`
        });
      }
    }

    bytes = new Uint8Array(loadedBytes);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
  } else {
    const buffer = await response.arrayBuffer();
    bytes = new Uint8Array(buffer);
  }

  if (cache) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await cache.put(
      url,
      new Response(copy.buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(bytes.byteLength)
        }
      })
    );
  }

  return { bytes, fromCache: false };
}

async function initializeRuntime(): Promise<LoadedRuntime> {
  const startedAt = performance.now();
  const cache = await openModelCache();

  const [config, rawTokenizer, modelBundle] = await Promise.all([
    fetchJsonWithCache<InferenceConfig>(cache, modelUrl(CONFIG_FILE)),
    fetchJsonWithCache<RawTokenizerJson>(cache, modelUrl(TOKENIZER_FILE)),
    fetchModelBytesWithCache(cache, modelUrl(MODEL_FILE))
  ]);

  broadcastState({
    phase: 'loading',
    progress: 100,
    cached: true,
    detail: modelBundle.fromCache
      ? 'Loading cached ONNX model into WebAssembly…'
      : 'Compiling ONNX model in WebAssembly…'
  });

  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    ort.env.wasm.wasmPaths = chrome.runtime.getURL('ort/');
  }

  const tokenizer = new UnigramTokenizer(rawTokenizer);
  const session = await ort.InferenceSession.create(modelBundle.bytes, {
    executionProviders: ['wasm']
  });

  const loadMs = Math.round(performance.now() - startedAt);
  const modelName =
    typeof config.model_name === 'string' && config.model_name.trim().length > 0
      ? config.model_name.trim()
      : 'minilm_v4_pruned45k';

  const loaded: LoadedRuntime = {
    session,
    tokenizer,
    inputNames: new Set(session.inputNames),
    outputName: session.outputNames[0],
    windowSize: typeof config.max_length === 'number' ? config.max_length : config.window ?? 512,
    stride: typeof config.stride === 'number' ? config.stride : 256,
    margin: typeof config.margin === 'number' ? config.margin : 64,
    temperature: typeof config.temperature === 'number' ? config.temperature : 1.0,
    labelBiases:
      Array.isArray(config.label_biases) && config.label_biases.length === 3
        ? [config.label_biases[0], config.label_biases[1], config.label_biases[2]]
        : [0, 0, 0],
    clsTokenId:
      typeof config.cls_token_id === 'number' ? config.cls_token_id : tokenizer.clsTokenId,
    sepTokenId:
      typeof config.sep_token_id === 'number' ? config.sep_token_id : tokenizer.sepTokenId,
    modelName,
    loadMs
  };

  runtime = loaded;
  broadcastState({
    phase: 'ready',
    progress: 100,
    cached: true,
    loadMs,
    model: modelName,
    detail: `Browser ONNX ready (${loadMs} ms)`
  });
  return loaded;
}

async function ensureRuntime(): Promise<LoadedRuntime> {
  if (runtime) return runtime;
  if (!initPromise) {
    initPromise = initializeRuntime().catch((error) => {
      initPromise = null;
      const message = toErrorMessage(error);
      broadcastState({
        phase: 'error',
        detail: message
      });
      throw error;
    });
  }
  return initPromise;
}

async function runWindowLogits(loaded: LoadedRuntime, tokenIds: number[]): Promise<Float32Array> {
  const prefix = loaded.clsTokenId !== null ? [loaded.clsTokenId] : [];
  const suffix = loaded.sepTokenId !== null ? [loaded.sepTokenId] : [];
  const fullIds = [...prefix, ...tokenIds, ...suffix];
  const seqLen = fullIds.length;

  const inputIdsData = BigInt64Array.from(fullIds, (id) => BigInt(id));
  const feeds: Record<string, ort.Tensor> = {
    input_ids: new ort.Tensor('int64', inputIdsData, [1, seqLen])
  };
  if (loaded.inputNames.has('attention_mask')) {
    const maskData = new BigInt64Array(seqLen).fill(1n);
    feeds.attention_mask = new ort.Tensor('int64', maskData, [1, seqLen]);
  }
  if (loaded.inputNames.has('token_type_ids')) {
    const typeData = new BigInt64Array(seqLen);
    feeds.token_type_ids = new ort.Tensor('int64', typeData, [1, seqLen]);
  }

  const outputs = await loaded.session.run(feeds);
  const logitsTensor = outputs[loaded.outputName];
  const rawLogits = logitsTensor.data as Float32Array;
  const startFloats = prefix.length * 3;
  const endFloats = (seqLen - suffix.length) * 3;
  const result = new Float32Array(endFloats - startFloats);
  result.set(rawLogits.subarray(startFloats, endFloats));
  return result;
}

async function runChunkInference(request: OnnxChunkRequest): Promise<OnnxChunkResponse> {
  const loaded = await ensureRuntime();
  const startedAt = performance.now();

  const lang: SupportedLang =
    request.lang === 'auto'
      ? detectLang(request.text)
      : isSupportedLang(request.lang)
        ? request.lang
        : 'en';

  if (!request.text || request.text.trim().length === 0) {
    return buildOnnxChunkResponse(
      request.text,
      [],
      lang,
      request.level_mode,
      request.granularity,
      performance.now() - startedAt
    );
  }

  const enc = loaded.tokenizer.encode(request.text);
  if (enc.ids.length === 0) {
    return buildOnnxChunkResponse(
      request.text,
      [],
      lang,
      request.level_mode,
      request.granularity,
      performance.now() - startedAt
    );
  }

  const specialOverhead =
    (loaded.clsTokenId !== null ? 1 : 0) + (loaded.sepTokenId !== null ? 1 : 0);
  const contentWindow = Math.max(1, loaded.windowSize - specialOverhead);
  const effectiveMargin = Math.min(loaded.margin, Math.max(0, Math.floor((contentWindow - 1) / 2)));
  const maxStride = Math.max(1, contentWindow - 2 * effectiveMargin);
  const effectiveStride = Math.min(loaded.stride, maxStride);
  const windows = computeWindows(enc.ids.length, contentWindow, effectiveStride, effectiveMargin);

  let breaks;
  if (request.level_mode === 'auto') {
    const windowProbs = [];
    for (const win of windows) {
      const logits = await runWindowLogits(loaded, enc.ids.slice(win.winStart, win.winEnd));
      windowProbs.push(applySoftmaxToLogits(logits, win.winEnd - win.winStart, loaded.temperature));
    }
    const stitchedProbs = stitchWindowProbs(enc.ids.length, windows, windowProbs);
    breaks = decodeProbsToBreaksDp(
      request.text,
      enc.offsets,
      stitchedProbs,
      lang,
      request.granularity,
      enc.specialTokensMask
    );
  } else {
    const windowLabels = [];
    for (const win of windows) {
      const logits = await runWindowLogits(loaded, enc.ids.slice(win.winStart, win.winEnd));
      windowLabels.push(
        applyLabelBiasesAndArgmax(
          logits,
          win.winEnd - win.winStart,
          loaded.labelBiases,
          loaded.temperature
        )
      );
    }
    const stitchedLabels = stitchWindowLabels(enc.ids.length, windows, windowLabels);
    breaks = decodeTokenPredictionsToBreaks(
      request.text,
      enc.offsets,
      stitchedLabels,
      lang,
      enc.specialTokensMask
    );
  }

  return buildOnnxChunkResponse(
    request.text,
    breaks,
    lang,
    request.level_mode,
    request.granularity,
    performance.now() - startedAt
  );
}

function enqueueInference(request: OnnxChunkRequest): Promise<OnnxChunkResponse> {
  const run = inferChain.then(
    () => runChunkInference(request),
    () => runChunkInference(request)
  );
  inferChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function handleClearCache(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (runtime) {
      const session = runtime.session;
      runtime = null;
      initPromise = null;
      await session.release();
    }
    if (typeof caches !== 'undefined') {
      await Promise.all([
        caches.delete(BROWSER_ONNX_CACHE_NAME),
        deleteLegacyModelCaches()
      ]);
    }
    broadcastState({ phase: 'stopped', cached: false, detail: 'Model cache cleared' });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return;
    const record = message as Record<string, unknown>;
    if (record.target !== 'offscreen') return;

    if (record.type === 'chunk-reader:offscreen-init') {
      void ensureRuntime()
        .then((loaded) => {
          const readyState: BrowserOnnxRuntimeState = {
            phase: 'ready',
            progress: 100,
            cached: true,
            loadMs: loaded.loadMs,
            model: loaded.modelName,
            detail: `Browser ONNX ready (${loaded.loadMs} ms)`
          };
          sendResponse({ ok: true, state: readyState });
        })
        .catch((error: unknown) => {
          sendResponse({ ok: false, error: toErrorMessage(error), state: currentState });
        });
      return true;
    }

    if (record.type === 'chunk-reader:offscreen-chunk') {
      const parsed = parseOnnxChunkRequest(record.request);
      if (!parsed) {
        const invalid: OnnxChunkMessageResponse = {
          ok: false,
          error: 'Invalid Browser ONNX chunk request'
        };
        sendResponse(invalid);
        return;
      }
      void enqueueInference(parsed)
        .then((data) => {
          const okResp: OnnxChunkMessageResponse = { ok: true, data };
          sendResponse(okResp);
        })
        .catch((error: unknown) => {
          const errResp: OnnxChunkMessageResponse = { ok: false, error: toErrorMessage(error) };
          sendResponse(errResp);
        });
      return true;
    }

    if (record.type === 'chunk-reader:offscreen-clear-cache') {
      void handleClearCache().then((response) => {
        sendResponse(response);
      });
      return true;
    }
  });
}
