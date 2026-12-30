import {
  fetchLocalOnnxChunk,
  fetchLocalOnnxHealth,
  parseOnnxChunkRequest,
  type OnnxChunkMessageResponse,
  type OnnxHealthMessageResponse
} from '../chunker/engines/local-onnx-chunker';
import {
  fetchChatCompletion,
  parseChatCompletionRequest,
  parseProxyCompletionRequest,
  type ChatCompletionRequest,
  type CompletionResponse
} from '../chunker/engines/openai-transport';
import type { BrowserOnnxPhase, BrowserOnnxRuntimeState } from '../chunker/types';
import { toErrorMessage } from '../chunker/utils/text';
import { getSettings, normalizeSettings } from '../utils/storage';

const MESSAGE_TOGGLE = 'chunk-reader:toggle';
const MESSAGE_STATE = 'chunk-reader:state';
const MESSAGE_COMPLETION = 'chunk-reader:completion';
const MESSAGE_ONNX_CHUNK = 'chunk-reader:onnx-chunk';
const MESSAGE_ONNX_HEALTH = 'chunk-reader:onnx-health';
const MESSAGE_BROWSER_ONNX_CHUNK = 'chunk-reader:browser-onnx-chunk';
const MESSAGE_BROWSER_ONNX_START = 'chunk-reader:browser-onnx-start';
const MESSAGE_BROWSER_ONNX_STOP = 'chunk-reader:browser-onnx-stop';
const MESSAGE_BROWSER_ONNX_STATUS = 'chunk-reader:browser-onnx-status';
const MESSAGE_BROWSER_ONNX_CLEAR_CACHE = 'chunk-reader:browser-onnx-clear-cache';
const MESSAGE_BROWSER_ONNX_STATE = 'chunk-reader:browser-onnx-state';
const COMMAND_TOGGLE = 'toggle-chunk-reading';
const BADGE_COLOR = '#7c6cf0';

const OFFSCREEN_DOCUMENT_PATH = 'src/offscreen/offscreen.html';
const BROWSER_ONNX_CACHE_NAME = 'chunk-reader-onnx-v4';
const LEGACY_ONNX_CACHE_NAMES: readonly string[] = ['chunk-reader-onnx-v3'];
const BROWSER_ONNX_MODEL_URL =
  'https://huggingface.co/duzui9039/multilingual-idea-unit-chunker/resolve/main/v4/minilm_v4_pruned45k/model_int8.onnx';

export interface BrowserOnnxStateResponse {
  ok: boolean;
  state: BrowserOnnxRuntimeState;
  error?: string;
}

let browserOnnxState: BrowserOnnxRuntimeState = { phase: 'stopped' };
let creatingOffscreen: Promise<void> | null = null;
let initializingOffscreen: Promise<BrowserOnnxStateResponse> | null = null;
let lifecycleEpoch = 0;

chrome.runtime.onInstalled.addListener(() => {
  void syncBadgeAndOffscreen();
});

chrome.runtime.onStartup.addListener(() => {
  void syncBadgeAndOffscreen();
});

// Keep the global badge and Browser ONNX offscreen lifecycle in sync even when
// the active tab cannot host a content script (for example chrome://extensions).
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes.settings) {
    const next = normalizeSettings(changes.settings.newValue);
    updateBadge(undefined, next.enabled);
    if (next.enabled && next.engine === 'browser-onnx') {
      void startBrowserOnnx();
    } else {
      void stopOffscreen();
    }
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command !== COMMAND_TOGGLE) return;

  chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (!tab?.id) return;

    chrome.tabs.sendMessage(tab.id, { type: MESSAGE_TOGGLE }, () => {
      // Pages such as chrome:// do not host content scripts; ignore.
      void chrome.runtime.lastError;
    });
  });
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return;

  const record = message as Record<string, unknown>;
  if (record.target === 'offscreen') return;

  if (record.type === MESSAGE_STATE) {
    updateBadge(sender.tab?.id, record.enabled === true);
    return;
  }

  if (record.type === MESSAGE_BROWSER_ONNX_STATE) {
    const parsed = parseBrowserOnnxState(record.state);
    if (parsed && !sender.tab) {
      browserOnnxState = parsed;
      relayStateToTabs(browserOnnxState);
    }
    return;
  }

  if (record.type === MESSAGE_COMPLETION) {
    void handleCompletion(record.request, sender).then((response) => {
      sendResponse(response);
    });
    return true;
  }

  if (record.type === MESSAGE_ONNX_CHUNK) {
    void handleOnnxChunk(record.request).then((response) => {
      sendResponse(response);
    });
    return true;
  }

  if (record.type === MESSAGE_ONNX_HEALTH) {
    void handleOnnxHealth(record.baseUrl, sender).then((response) => {
      sendResponse(response);
    });
    return true;
  }

  if (record.type === MESSAGE_BROWSER_ONNX_CHUNK) {
    void handleBrowserOnnxChunk(record.request).then((response) => {
      sendResponse(response);
    });
    return true;
  }

  if (record.type === MESSAGE_BROWSER_ONNX_START) {
    void startBrowserOnnx().then((response) => {
      sendResponse(response);
    });
    return true;
  }

  if (record.type === MESSAGE_BROWSER_ONNX_STOP) {
    void stopOffscreen().then((state) => {
      sendResponse({ ok: true, state } satisfies BrowserOnnxStateResponse);
    });
    return true;
  }

  if (record.type === MESSAGE_BROWSER_ONNX_STATUS) {
    void handleBrowserOnnxStatus().then((response) => {
      sendResponse(response);
    });
    return true;
  }

  if (record.type === MESSAGE_BROWSER_ONNX_CLEAR_CACHE) {
    void handleBrowserOnnxClearCache().then((response) => {
      sendResponse(response);
    });
    return true;
  }
});

function isBrowserOnnxPhase(value: unknown): value is BrowserOnnxPhase {
  return (
    value === 'stopped' ||
    value === 'downloading' ||
    value === 'loading' ||
    value === 'ready' ||
    value === 'error'
  );
}

function parseBrowserOnnxState(value: unknown): BrowserOnnxRuntimeState | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (!isBrowserOnnxPhase(record.phase)) return null;

  const state: BrowserOnnxRuntimeState = { phase: record.phase };
  if (typeof record.progress === 'number' && Number.isFinite(record.progress)) {
    state.progress = record.progress;
  }
  if (typeof record.loadedBytes === 'number' && Number.isFinite(record.loadedBytes)) {
    state.loadedBytes = record.loadedBytes;
  }
  if (typeof record.totalBytes === 'number' && Number.isFinite(record.totalBytes)) {
    state.totalBytes = record.totalBytes;
  }
  if (typeof record.detail === 'string') state.detail = record.detail;
  if (typeof record.cached === 'boolean') state.cached = record.cached;
  if (typeof record.loadMs === 'number' && Number.isFinite(record.loadMs)) {
    state.loadMs = record.loadMs;
  }
  if (typeof record.model === 'string') state.model = record.model;
  return state;
}

function relayStateToTabs(state: BrowserOnnxRuntimeState): void {
  if (!chrome.tabs?.query) return;
  try {
    chrome.tabs.query({}, (tabs) => {
      if (chrome.runtime.lastError || !Array.isArray(tabs)) return;
      for (const tab of tabs) {
        if (typeof tab.id !== 'number') continue;
        chrome.tabs.sendMessage(
          tab.id,
          { type: MESSAGE_BROWSER_ONNX_STATE, state },
          () => {
            void chrome.runtime.lastError;
          }
        );
      }
    });
  } catch {
    // Ignore when tabs API is unavailable.
  }
}

function setBrowserOnnxState(state: BrowserOnnxRuntimeState): void {
  browserOnnxState = { ...state };
  if (chrome.runtime?.sendMessage) {
    try {
      chrome.runtime.sendMessage(
        { type: MESSAGE_BROWSER_ONNX_STATE, state: browserOnnxState },
        () => {
          void chrome.runtime.lastError;
        }
      );
    } catch {
      // No extension views listening.
    }
  }
  relayStateToTabs(browserOnnxState);
}

async function deleteLegacyModelCaches(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await Promise.all(
    LEGACY_ONNX_CACHE_NAMES.map((name) => caches.delete(name).catch(() => false))
  );
}

async function isModelCached(): Promise<boolean> {
  if (typeof caches === 'undefined') return browserOnnxState.cached === true;
  try {
    const cache = await caches.open(BROWSER_ONNX_CACHE_NAME);
    const match = await cache.match(BROWSER_ONNX_MODEL_URL);
    return Boolean(match);
  } catch {
    return browserOnnxState.cached === true;
  }
}

async function hasOffscreenDocument(): Promise<boolean> {
  const offscreenApi = chrome.offscreen as
    | (typeof chrome.offscreen & { hasDocument?: () => Promise<boolean> })
    | undefined;
  const runtimeApi = chrome.runtime as
    | (typeof chrome.runtime & {
        getContexts?: (filter: {
          contextTypes?: string[];
          documentUrls?: string[];
        }) => Promise<unknown[]>;
        getURL?: (path: string) => string;
      })
    | undefined;

  if (runtimeApi?.getContexts) {
    const offscreenUrl = runtimeApi.getURL
      ? runtimeApi.getURL(OFFSCREEN_DOCUMENT_PATH)
      : OFFSCREEN_DOCUMENT_PATH;
    const contexts = await runtimeApi.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl]
    });
    return contexts.length > 0;
  }

  if (offscreenApi?.hasDocument) {
    return offscreenApi.hasDocument();
  }

  return false;
}

async function ensureOffscreenRunning(): Promise<void> {
  if (!chrome.offscreen?.createDocument) {
    throw new Error('Chrome Offscreen API is unavailable in this browser (Chrome 109+ required)');
  }

  if (await hasOffscreenDocument()) return;

  if (!creatingOffscreen) {
    const reason = chrome.offscreen.Reason?.WORKERS ?? ('WORKERS' as chrome.offscreen.Reason);
    creatingOffscreen = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_DOCUMENT_PATH,
        reasons: [reason],
        justification:
          'Run built-in WebAssembly ONNX model for 9-language reading idea-unit chunking'
      })
      .finally(() => {
        creatingOffscreen = null;
      });
  }
  await creatingOffscreen;
}

function sendToOffscreen<T>(payload: Record<string, unknown>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    try {
      chrome.runtime.sendMessage({ ...payload, target: 'offscreen' }, (response: unknown) => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          reject(new Error(runtimeError.message ?? 'Offscreen runtime message failed'));
          return;
        }
        if (!response || typeof response !== 'object') {
          reject(new Error('Invalid response from offscreen ONNX document'));
          return;
        }
        resolve(response as T);
      });
    } catch (error) {
      reject(new Error(toErrorMessage(error)));
    }
  });
}

async function startBrowserOnnx(): Promise<BrowserOnnxStateResponse> {
  if (browserOnnxState.phase === 'ready' && (await hasOffscreenDocument())) {
    return { ok: true, state: { ...browserOnnxState } };
  }
  if (initializingOffscreen) {
    return initializingOffscreen;
  }

  const epoch = lifecycleEpoch;
  const run = (async (): Promise<BrowserOnnxStateResponse> => {
    try {
      await deleteLegacyModelCaches();
      const cached = await isModelCached();
      if (epoch !== lifecycleEpoch) {
        return { ok: true, state: { ...browserOnnxState } };
      }

      setBrowserOnnxState({
        phase: cached ? 'loading' : 'downloading',
        progress: cached ? 100 : 0,
        cached,
        detail: cached
          ? 'Loading cached ONNX model into WebAssembly…'
          : 'Preparing 9-language ONNX model download…'
      });

      await ensureOffscreenRunning();
      if (epoch !== lifecycleEpoch) {
        await closeOffscreenDocumentIfOpen();
        return { ok: true, state: { ...browserOnnxState } };
      }

      const initResp = await sendToOffscreen<{
        ok?: boolean;
        state?: unknown;
        error?: string;
      }>({ type: 'chunk-reader:offscreen-init' });

      if (epoch !== lifecycleEpoch) {
        await closeOffscreenDocumentIfOpen();
        return { ok: true, state: { ...browserOnnxState } };
      }

      const nextState = parseBrowserOnnxState(initResp.state);
      if (initResp.ok && nextState) {
        setBrowserOnnxState(nextState);
        return { ok: true, state: { ...browserOnnxState } };
      }

      const errorMessage =
        typeof initResp.error === 'string' && initResp.error.length > 0
          ? initResp.error
          : 'Failed to initialize Browser ONNX runtime';
      setBrowserOnnxState({
        phase: 'error',
        cached: await isModelCached(),
        detail: errorMessage
      });
      return { ok: false, error: errorMessage, state: { ...browserOnnxState } };
    } catch (error) {
      if (epoch !== lifecycleEpoch) {
        return { ok: true, state: { ...browserOnnxState } };
      }
      const errorMessage = toErrorMessage(error);
      setBrowserOnnxState({
        phase: 'error',
        cached: await isModelCached(),
        detail: errorMessage
      });
      return { ok: false, error: errorMessage, state: { ...browserOnnxState } };
    }
  })();

  initializingOffscreen = run.finally(() => {
    if (initializingOffscreen === run) {
      initializingOffscreen = null;
    }
  });
  return initializingOffscreen;
}

async function closeOffscreenDocumentIfOpen(): Promise<void> {
  if (!chrome.offscreen?.closeDocument) return;
  try {
    if (await hasOffscreenDocument()) {
      await chrome.offscreen.closeDocument();
    }
  } catch {
    // Document may already be closed.
  }
}

async function stopOffscreen(): Promise<BrowserOnnxRuntimeState> {
  lifecycleEpoch += 1;
  initializingOffscreen = null;
  await closeOffscreenDocumentIfOpen();
  const cached = await isModelCached();
  const stoppedState: BrowserOnnxRuntimeState = {
    phase: 'stopped',
    cached,
    detail: 'ONNX stopped (0 MB RAM)'
  };
  setBrowserOnnxState(stoppedState);
  return { ...browserOnnxState };
}

async function handleBrowserOnnxStatus(): Promise<BrowserOnnxStateResponse> {
  const [open, cached] = await Promise.all([hasOffscreenDocument(), isModelCached()]);
  if (!open && browserOnnxState.phase !== 'stopped' && browserOnnxState.phase !== 'error') {
    browserOnnxState = {
      phase: 'stopped',
      cached,
      detail: 'ONNX stopped (0 MB RAM)'
    };
  } else {
    browserOnnxState = { ...browserOnnxState, cached };
  }
  return { ok: true, state: { ...browserOnnxState } };
}

async function handleBrowserOnnxClearCache(): Promise<BrowserOnnxStateResponse> {
  try {
    await stopOffscreen();
    if (typeof caches !== 'undefined') {
      await Promise.all([
        caches.delete(BROWSER_ONNX_CACHE_NAME),
        deleteLegacyModelCaches()
      ]);
    }
    const clearedState: BrowserOnnxRuntimeState = {
      phase: 'stopped',
      cached: false,
      detail: 'Model cache cleared (0 MB RAM)'
    };
    setBrowserOnnxState(clearedState);
    return { ok: true, state: { ...browserOnnxState } };
  } catch (error) {
    const errorMessage = toErrorMessage(error);
    return { ok: false, error: errorMessage, state: { ...browserOnnxState } };
  }
}

async function handleBrowserOnnxChunk(request: unknown): Promise<OnnxChunkMessageResponse> {
  const parsed = parseOnnxChunkRequest(request);
  if (!parsed) {
    return { ok: false, error: 'Invalid Browser ONNX chunk request' };
  }

  try {
    const init = await startBrowserOnnx();
    if (!init.ok) {
      return { ok: false, error: init.error ?? 'Browser ONNX runtime failed to initialize' };
    }
    return await sendToOffscreen<OnnxChunkMessageResponse>({
      type: 'chunk-reader:offscreen-chunk',
      request: parsed
    });
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

async function handleOnnxChunk(request: unknown): Promise<OnnxChunkMessageResponse> {
  const parsed = parseOnnxChunkRequest(request);
  if (!parsed) {
    return { ok: false, error: 'Invalid ONNX chunk request' };
  }

  try {
    const settings = await getSettings();
    const data = await fetchLocalOnnxChunk(settings.localOnnxConfig, parsed);
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

async function handleOnnxHealth(
  requestedBaseUrl: unknown,
  sender: chrome.runtime.MessageSender
): Promise<OnnxHealthMessageResponse> {
  try {
    const settings = await getSettings();
    const baseUrl =
      !sender.tab && typeof requestedBaseUrl === 'string' && requestedBaseUrl.trim().length > 0
        ? requestedBaseUrl.trim()
        : settings.localOnnxConfig.baseUrl;
    const { data, latencyMs } = await fetchLocalOnnxHealth(
      baseUrl,
      settings.localOnnxConfig.timeoutMs
    );
    return { ok: true, data, latencyMs };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

async function handleCompletion(
  request: unknown,
  sender: chrome.runtime.MessageSender
): Promise<CompletionResponse> {
  let resolved: ChatCompletionRequest | null = null;

  const proxy = parseProxyCompletionRequest(request);
  if (proxy) {
    const settings = await getSettings();
    resolved = {
      baseUrl: settings.openAIConfig.baseUrl,
      apiKey: settings.openAIConfig.apiKey,
      model: settings.openAIConfig.model,
      messages: proxy.messages,
      timeoutMs: proxy.timeoutMs ?? settings.openAIConfig.timeoutMs,
      temperature: proxy.temperature,
      maxTokens: proxy.maxTokens
    };
  } else if (!sender.tab) {
    resolved = parseChatCompletionRequest(request);
  }

  if (!resolved) {
    return { ok: false, error: 'Invalid completion request' };
  }

  try {
    const content = await fetchChatCompletion(resolved);
    return { ok: true, content };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

function updateBadge(tabId: number | undefined, enabled: boolean): void {
  const details: chrome.action.BadgeTextDetails = { text: enabled ? 'ON' : '' };
  if (typeof tabId === 'number') details.tabId = tabId;
  chrome.action.setBadgeText(details, () => {
    void chrome.runtime.lastError;
  });

  if (!enabled) return;

  const colorDetails: chrome.action.BadgeBackgroundColorDetails = { color: BADGE_COLOR };
  if (typeof tabId === 'number') colorDetails.tabId = tabId;
  chrome.action.setBadgeBackgroundColor(colorDetails, () => {
    void chrome.runtime.lastError;
  });
}

async function syncBadgeAndOffscreen(): Promise<void> {
  try {
    const settings = await getSettings();
    updateBadge(undefined, settings.enabled);
    if (settings.enabled && settings.engine === 'browser-onnx') {
      void startBrowserOnnx();
    } else {
      void stopOffscreen();
    }
  } catch (error) {
    console.warn('[Chunk Reader] Failed to sync badge:', toErrorMessage(error));
  }
}
