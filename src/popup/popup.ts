import type {
  OnnxHealthMessageResponse,
  OnnxHealthResponse
} from '../chunker/engines/local-onnx-chunker';
import { OpenAICompatibleChunker } from '../chunker/engines/openai-compatible-chunker';
import {
  clampWpm,
  type BrowserOnnxConfig,
  type BrowserOnnxRuntimeState,
  type ExtensionSettings,
  type LocalOnnxConfig,
  type OpenAIConfig
} from '../chunker/types';
import { toErrorMessage } from '../chunker/utils/text';
import {
  getSettings,
  isEngineType,
  isGranularity,
  isHexColor,
  isHighlightStyle,
  isHostDisabled,
  isOnnxLang,
  isOnnxLevelMode,
  normalizeHostname,
  normalizeSettings,
  saveSettings
} from '../utils/storage';

type TestTone = 'pending' | 'ok' | 'error';

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

const enabledInput = byId<HTMLInputElement>('enabled');
const siteBar = byId<HTMLDivElement>('site-bar');
const siteLabel = byId<HTMLSpanElement>('site-label');
const toggleSiteButton = byId<HTMLButtonElement>('toggle-site');
const onnxBar = byId<HTMLDivElement>('onnx-bar');
const onnxBarLabel = byId<HTMLSpanElement>('onnx-bar-label');
const toggleOnnxButton = byId<HTMLButtonElement>('toggle-onnx');
const onnxBarProgress = byId<HTMLDivElement>('onnx-bar-progress');
const onnxBarProgressFill = byId<HTMLDivElement>('onnx-bar-progress-fill');
const engineInputs = [
  ...document.querySelectorAll<HTMLInputElement>('input[name="engine"]')
];
const granularityInputs = [
  ...document.querySelectorAll<HTMLInputElement>('input[name="granularity"]')
];
const highlightStyleInputs = [
  ...document.querySelectorAll<HTMLInputElement>('input[name="highlight-style"]')
];
const browserOnnxPanel = byId<HTMLDivElement>('browser-onnx-panel');
const browserOnnxLevelModeSelect = byId<HTMLSelectElement>('browser-onnx-level-mode');
const browserOnnxLangSelect = byId<HTMLSelectElement>('browser-onnx-lang');
const browserOnnxStatus = byId<HTMLParagraphElement>('browser-onnx-status');
const clearBrowserOnnxCacheButton = byId<HTMLButtonElement>('clear-browser-onnx-cache');
const onnxPanel = byId<HTMLDivElement>('onnx-panel');
const onnxBaseUrlInput = byId<HTMLInputElement>('onnx-base-url');
const onnxLevelModeSelect = byId<HTMLSelectElement>('onnx-level-mode');
const onnxLangSelect = byId<HTMLSelectElement>('onnx-lang');
const testOnnxButton = byId<HTMLButtonElement>('test-onnx-server');
const onnxTestResult = byId<HTMLParagraphElement>('onnx-test-result');
const openAIPanel = byId<HTMLDivElement>('openai-panel');
const baseUrlInput = byId<HTMLInputElement>('base-url');
const apiKeyInput = byId<HTMLInputElement>('api-key');
const modelInput = byId<HTMLInputElement>('model');
const timeoutMsInput = byId<HTMLInputElement>('timeout-ms');
const toggleKeyButton = byId<HTMLButtonElement>('toggle-key');
const testButton = byId<HTMLButtonElement>('test-connection');
const testResult = byId<HTMLParagraphElement>('test-result');
const wpmInput = byId<HTMLInputElement>('wpm');
const wpmValue = byId<HTMLOutputElement>('wpm-value');
const spotlightInput = byId<HTMLInputElement>('spotlight');
const previewNextInput = byId<HTMLInputElement>('preview-next');
const naturalPacingInput = byId<HTMLInputElement>('natural-pacing');
const hoverHighlightInput = byId<HTMLInputElement>('hover-highlight');
const keyboardNavigationInput = byId<HTMLInputElement>('keyboard-navigation');
const swatchButtons = [...document.querySelectorAll<HTMLButtonElement>('.swatch')];
const saveState = byId<HTMLSpanElement>('save-state');

let settings: ExtensionSettings;
let previousNonOnnxEngine: 'local-rule' | 'openai-compatible' = 'local-rule';
let preferredOnnxEngine: 'browser-onnx' | 'local-onnx' = 'browser-onnx';
let browserOnnxState: BrowserOnnxRuntimeState = { phase: 'stopped' };
let activeHostname: string | null = null;
let pendingPatch: Partial<ExtensionSettings> = {};
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveRevision = 0;
let testInProgress = false;
let onnxTestInProgress = false;
let clearCacheInProgress = false;

function isOnnxEngine(engine: ExtensionSettings['engine']): engine is 'browser-onnx' | 'local-onnx' {
  return engine === 'browser-onnx' || engine === 'local-onnx';
}

function setSaveState(text: string): void {
  saveState.textContent = text;
}

function setTestResult(message: string, tone: TestTone): void {
  testResult.textContent = message;
  testResult.dataset.tone = tone;
}

function setOnnxTestResult(message: string, tone: TestTone): void {
  onnxTestResult.textContent = message;
  onnxTestResult.dataset.tone = tone;
}

function setBrowserOnnxStatus(message: string, tone: TestTone): void {
  browserOnnxStatus.textContent = message;
  browserOnnxStatus.dataset.tone = tone;
}

function readBrowserOnnxConfig(): BrowserOnnxConfig {
  const levelMode = isOnnxLevelMode(browserOnnxLevelModeSelect.value)
    ? browserOnnxLevelModeSelect.value
    : settings.browserOnnxConfig.levelMode;
  const lang = isOnnxLang(browserOnnxLangSelect.value)
    ? browserOnnxLangSelect.value
    : settings.browserOnnxConfig.lang;

  return {
    levelMode,
    lang,
    timeoutMs: settings.browserOnnxConfig.timeoutMs
  };
}

function readLocalOnnxConfig(): LocalOnnxConfig {
  const levelMode = isOnnxLevelMode(onnxLevelModeSelect.value)
    ? onnxLevelModeSelect.value
    : settings.localOnnxConfig.levelMode;
  const lang = isOnnxLang(onnxLangSelect.value)
    ? onnxLangSelect.value
    : settings.localOnnxConfig.lang;

  return {
    baseUrl: onnxBaseUrlInput.value.trim(),
    levelMode,
    lang,
    timeoutMs: settings.localOnnxConfig.timeoutMs
  };
}

function readTimeoutMs(): number {
  const parsed = Number(timeoutMsInput.value);
  if (!Number.isFinite(parsed) || parsed <= 0) return settings.openAIConfig.timeoutMs ?? 8000;
  return Math.min(30000, Math.max(1000, Math.round(parsed)));
}

function readOpenAIConfig(): OpenAIConfig {
  return {
    baseUrl: baseUrlInput.value.trim(),
    apiKey: apiKeyInput.value,
    model: modelInput.value.trim(),
    timeoutMs: readTimeoutMs()
  };
}

function selectedEngine(): string | undefined {
  return engineInputs.find((input) => input.checked)?.value;
}

function updateEnginePanel(): void {
  const engine = selectedEngine();
  browserOnnxPanel.hidden = engine !== 'browser-onnx';
  onnxPanel.hidden = engine !== 'local-onnx';
  openAIPanel.hidden = engine !== 'openai-compatible';
}

function renderSwatches(activeColor: string): void {
  for (const button of swatchButtons) {
    const active = button.dataset.color === activeColor;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function rememberEngineHistory(engine: ExtensionSettings['engine']): void {
  if (engine === 'local-rule' || engine === 'openai-compatible') {
    previousNonOnnxEngine = engine;
  } else if (engine === 'browser-onnx' || engine === 'local-onnx') {
    preferredOnnxEngine = engine;
  }
}

function renderBrowserOnnxPanelStatus(): void {
  const state = browserOnnxState;
  if (state.phase === 'downloading') {
    const pct = typeof state.progress === 'number' ? Math.round(state.progress) : 0;
    setBrowserOnnxStatus(state.detail ?? `Downloading model ${pct}%…`, 'pending');
    return;
  }
  if (state.phase === 'loading') {
    setBrowserOnnxStatus(state.detail ?? 'Loading WASM model…', 'pending');
    return;
  }
  if (state.phase === 'ready') {
    const loadSuffix = typeof state.loadMs === 'number' ? ` (${state.loadMs} ms)` : '';
    setBrowserOnnxStatus(`Ready in WebAssembly${loadSuffix}. Cached in browser.`, 'ok');
    return;
  }
  if (state.phase === 'error') {
    setBrowserOnnxStatus(state.detail ?? 'Browser ONNX failed to load. Using offline fallback.', 'error');
    return;
  }
  if (state.cached === true) {
    setBrowserOnnxStatus('Model cached in browser (39.4 MB). Stopped (0 MB RAM).', 'pending');
  } else if (state.cached === false) {
    setBrowserOnnxStatus('Not cached yet. First start downloads 39.4 MB once.', 'pending');
  } else {
    setBrowserOnnxStatus('Stopped (0 MB RAM). Click Start ONNX to load in browser.', 'pending');
  }
}

function renderOnnxBar(): void {
  const engine = settings.engine;
  const activeOnnx = isOnnxEngine(engine);

  let label: string;
  let isActive = false;
  let isBusy = false;
  let isError = false;
  let showProgress = false;
  let progressPercent = 0;

  if (engine === 'browser-onnx') {
    if (!settings.enabled) {
      label = 'ONNX stopped (0 MB RAM)';
    } else if (browserOnnxState.phase === 'downloading') {
      const pct = typeof browserOnnxState.progress === 'number' ? Math.round(browserOnnxState.progress) : 0;
      label = `Downloading model ${pct}%`;
      isBusy = true;
      showProgress = true;
      progressPercent = Math.max(4, Math.min(100, pct));
    } else if (browserOnnxState.phase === 'loading') {
      label = 'Loading WASM model…';
      isBusy = true;
      showProgress = true;
      progressPercent = 100;
    } else if (browserOnnxState.phase === 'error') {
      label = 'Browser ONNX error (fallback)';
      isError = true;
    } else {
      label = 'Browser ONNX active';
      isActive = true;
    }
  } else if (engine === 'local-onnx') {
    label = 'Local ONNX server active';
    isActive = true;
  } else if (engine === 'openai-compatible') {
    label = 'ONNX stopped (Custom AI)';
  } else {
    label = 'ONNX stopped (0 MB RAM)';
  }

  onnxBar.classList.toggle('is-active', isActive);
  onnxBar.classList.toggle('is-busy', isBusy);
  onnxBar.classList.toggle('is-error', isError);
  onnxBarLabel.textContent = label;
  onnxBarProgress.hidden = !showProgress;
  if (onnxBarProgressFill.style) {
    onnxBarProgressFill.style.width = `${progressPercent}%`;
  }
  toggleOnnxButton.textContent = activeOnnx ? 'Stop ONNX' : 'Start ONNX';
  toggleOnnxButton.setAttribute('aria-pressed', String(activeOnnx));

  renderBrowserOnnxPanelStatus();
}

function renderSiteBar(): void {
  if (!activeHostname) {
    siteBar.hidden = true;
    return;
  }

  siteBar.hidden = false;
  const paused = isHostDisabled(settings, activeHostname);
  siteBar.classList.toggle('is-paused', paused);
  siteLabel.textContent = paused ? `Paused on ${activeHostname}` : `Active on ${activeHostname}`;
  toggleSiteButton.textContent = paused ? 'Resume site' : 'Pause site';
}

function hydrate(): void {
  rememberEngineHistory(settings.engine);
  enabledInput.checked = settings.enabled;

  for (const input of engineInputs) input.checked = input.value === settings.engine;
  for (const input of granularityInputs) input.checked = input.value === settings.granularity;
  for (const input of highlightStyleInputs) {
    input.checked = input.value === settings.highlightStyle;
  }

  browserOnnxLevelModeSelect.value = settings.browserOnnxConfig.levelMode;
  browserOnnxLangSelect.value = settings.browserOnnxConfig.lang;

  if (document.activeElement !== onnxBaseUrlInput) {
    onnxBaseUrlInput.value = settings.localOnnxConfig.baseUrl;
  }
  onnxLevelModeSelect.value = settings.localOnnxConfig.levelMode;
  onnxLangSelect.value = settings.localOnnxConfig.lang;

  if (document.activeElement !== baseUrlInput) baseUrlInput.value = settings.openAIConfig.baseUrl;
  if (document.activeElement !== apiKeyInput) apiKeyInput.value = settings.openAIConfig.apiKey;
  if (document.activeElement !== modelInput) modelInput.value = settings.openAIConfig.model;
  if (document.activeElement !== timeoutMsInput) {
    timeoutMsInput.value = String(settings.openAIConfig.timeoutMs ?? 8000);
  }

  wpmInput.value = String(settings.wpm);
  wpmValue.textContent = `${settings.wpm} WPM`;
  spotlightInput.checked = settings.spotlightMode;
  previewNextInput.checked = settings.previewNextChunk;
  naturalPacingInput.checked = settings.naturalPacing;
  hoverHighlightInput.checked = settings.hoverHighlight;
  keyboardNavigationInput.checked = settings.keyboardNavigation;

  renderSwatches(settings.themeColor);
  updateEnginePanel();
  renderOnnxBar();
  renderSiteBar();
}

function mergePatch(
  current: Partial<ExtensionSettings>,
  patch: Partial<ExtensionSettings>
): Partial<ExtensionSettings> {
  const merged: Partial<ExtensionSettings> = { ...current, ...patch };
  const browserOnnxConfig = patch.browserOnnxConfig ?? current.browserOnnxConfig;
  if (browserOnnxConfig) merged.browserOnnxConfig = browserOnnxConfig;
  const localOnnxConfig = patch.localOnnxConfig ?? current.localOnnxConfig;
  if (localOnnxConfig) merged.localOnnxConfig = localOnnxConfig;
  const openAIConfig = patch.openAIConfig ?? current.openAIConfig;
  if (openAIConfig) merged.openAIConfig = openAIConfig;
  return merged;
}

function queueSave(patch: Partial<ExtensionSettings>, delayMs = 200): void {
  pendingPatch = mergePatch(pendingPatch, patch);
  saveRevision += 1;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void flushSave();
  }, delayMs);
}

async function flushSave(): Promise<void> {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }

  const patch = pendingPatch;
  pendingPatch = {};
  if (Object.keys(patch).length === 0) return;

  const revision = saveRevision;
  setSaveState('Saving…');
  try {
    const saved = await saveSettings(patch);
    if (revision !== saveRevision) return;
    settings = saved;
    hydrate();
    setSaveState('Saved');
  } catch (error) {
    if (revision !== saveRevision) return;
    setSaveState('Save failed');
    console.error('[Chunk Reader] Failed to save settings:', toErrorMessage(error));
  }
}

function sendRuntimeMessage<T>(payload: Record<string, unknown>): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      resolve(null);
      return;
    }
    try {
      chrome.runtime.sendMessage(payload, (response: unknown) => {
        if (chrome.runtime.lastError || !response || typeof response !== 'object') {
          resolve(null);
          return;
        }
        resolve(response as T);
      });
    } catch {
      resolve(null);
    }
  });
}

async function refreshBrowserOnnxStatus(): Promise<void> {
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    state?: BrowserOnnxRuntimeState;
  }>({ type: 'chunk-reader:browser-onnx-status' });
  if (response?.state) {
    browserOnnxState = response.state;
    renderOnnxBar();
  }
}

async function clearBrowserOnnxCache(): Promise<void> {
  if (clearCacheInProgress) return;
  clearCacheInProgress = true;
  clearBrowserOnnxCacheButton.disabled = true;
  setBrowserOnnxStatus('Clearing model cache…', 'pending');

  try {
    const response = await sendRuntimeMessage<{
      ok?: boolean;
      state?: BrowserOnnxRuntimeState;
      error?: string;
    }>({ type: 'chunk-reader:browser-onnx-clear-cache' });

    if (response?.ok) {
      browserOnnxState = response.state ?? { phase: 'stopped', cached: false };
      if (settings.engine === 'browser-onnx') {
        settings = { ...settings, engine: previousNonOnnxEngine };
        for (const input of engineInputs) input.checked = input.value === settings.engine;
        updateEnginePanel();
        queueSave({ engine: settings.engine }, 0);
      }
      renderOnnxBar();
      setBrowserOnnxStatus('Model cache cleared (0 MB RAM).', 'ok');
    } else {
      setBrowserOnnxStatus(response?.error ?? 'Failed to clear model cache.', 'error');
    }
  } finally {
    clearCacheInProgress = false;
    clearBrowserOnnxCacheButton.disabled = false;
  }
}

function requestOnnxHealth(baseUrl: string): Promise<OnnxHealthMessageResponse> {
  return new Promise<OnnxHealthMessageResponse>((resolve, reject) => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      reject(new Error('Extension runtime is unavailable'));
      return;
    }

    try {
      chrome.runtime.sendMessage(
        { type: 'chunk-reader:onnx-health', baseUrl },
        (response: unknown) => {
          const runtimeError = chrome.runtime.lastError;
          if (runtimeError) {
            reject(new Error(runtimeError.message ?? 'Health check request failed'));
            return;
          }
          if (!response || typeof response !== 'object') {
            reject(new Error('Invalid response from service worker'));
            return;
          }
          resolve(response as OnnxHealthMessageResponse);
        }
      );
    } catch (error) {
      reject(new Error(toErrorMessage(error)));
    }
  });
}

function formatOnnxHealthSuccess(data: OnnxHealthResponse, latencyMs: number): string {
  const baseModel = data.model?.trim() || data.model_file?.trim() || data.status;
  const modelFile = data.model_file?.trim();
  const modelLabel =
    data.model?.trim() && modelFile && modelFile !== data.model.trim()
      ? `${data.model.trim()} (${modelFile})`
      : baseModel;
  const parts = [`Connected: ${modelLabel}`];
  const langCount = data.languages?.length;
  if (typeof langCount === 'number' && langCount > 0) {
    parts.push(`${langCount} ${langCount === 1 ? 'language' : 'languages'}`);
  }
  parts.push(`${latencyMs} ms`);
  return parts.join(', ');
}

function formatOnnxHealthError(message: string): string {
  const lower = message.toLowerCase();
  const unreachable =
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('econnrefused') ||
    lower.includes('connection refused') ||
    lower.includes('load failed') ||
    lower.includes('timed out');
  if (unreachable) {
    return 'Cannot reach local ONNX server. Start it from multilingual-idea-unit-chunker or keep using offline fallback.';
  }
  return message;
}

async function testOnnxServer(): Promise<void> {
  if (onnxTestInProgress) return;

  onnxTestInProgress = true;
  testOnnxButton.disabled = true;
  setOnnxTestResult('Checking local ONNX server…', 'pending');

  try {
    await flushSave();
    const config = readLocalOnnxConfig();
    const response = await requestOnnxHealth(config.baseUrl);
    if (response.ok) {
      setOnnxTestResult(formatOnnxHealthSuccess(response.data, response.latencyMs), 'ok');
    } else {
      setOnnxTestResult(formatOnnxHealthError(response.error), 'error');
    }
  } catch (error) {
    setOnnxTestResult(formatOnnxHealthError(toErrorMessage(error)), 'error');
  } finally {
    onnxTestInProgress = false;
    testOnnxButton.disabled = false;
  }
}

async function testConnection(): Promise<void> {
  if (testInProgress) return;

  testInProgress = true;
  testButton.disabled = true;
  setTestResult('Testing connection…', 'pending');

  try {
    await flushSave();
    const chunker = new OpenAICompatibleChunker(readOpenAIConfig());
    const result = await chunker.testConnection();
    setTestResult(result.message, result.ok ? 'ok' : 'error');
  } catch (error) {
    setTestResult(toErrorMessage(error), 'error');
  } finally {
    testInProgress = false;
    testButton.disabled = false;
  }
}

async function detectActiveHostname(): Promise<string | null> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) return null;
  return new Promise<string | null>((resolve) => {
    try {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        const url = tabs[0]?.url;
        if (!url) {
          resolve(null);
          return;
        }
        try {
          const parsed = new URL(url);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            resolve(null);
            return;
          }
          resolve(normalizeHostname(parsed.hostname));
        } catch {
          resolve(null);
        }
      });
    } catch {
      resolve(null);
    }
  });
}

function bindEvents(): void {
  enabledInput.addEventListener('change', () => {
    const enabled = enabledInput.checked;
    settings = { ...settings, enabled };
    renderOnnxBar();
    queueSave({ enabled }, 0);
  });

  toggleSiteButton.addEventListener('click', () => {
    if (!activeHostname) return;
    const paused = isHostDisabled(settings, activeHostname);
    const disabledHosts = paused
      ? settings.disabledHosts.filter((host) => host !== activeHostname)
      : [...settings.disabledHosts, activeHostname];
    settings = { ...settings, disabledHosts };
    renderSiteBar();
    queueSave({ disabledHosts }, 0);
  });

  toggleOnnxButton.addEventListener('click', () => {
    const currentlyOnnx = isOnnxEngine(settings.engine);
    if (isOnnxEngine(settings.engine)) {
      preferredOnnxEngine = settings.engine;
    } else {
      rememberEngineHistory(settings.engine);
    }

    const nextEngine = currentlyOnnx ? previousNonOnnxEngine : preferredOnnxEngine;
    settings = { ...settings, engine: nextEngine };
    for (const input of engineInputs) input.checked = input.value === nextEngine;
    updateEnginePanel();

    if (nextEngine === 'browser-onnx') {
      if (browserOnnxState.phase !== 'ready') {
        browserOnnxState = {
          phase: browserOnnxState.cached ? 'loading' : 'downloading',
          progress: browserOnnxState.cached ? 100 : 0,
          cached: browserOnnxState.cached
        };
      }
      renderOnnxBar();
      queueSave({ engine: nextEngine }, 0);
      void sendRuntimeMessage({ type: 'chunk-reader:browser-onnx-start' });
    } else {
      if (currentlyOnnx && preferredOnnxEngine === 'browser-onnx') {
        browserOnnxState = { phase: 'stopped', cached: browserOnnxState.cached };
        void sendRuntimeMessage({ type: 'chunk-reader:browser-onnx-stop' });
      }
      renderOnnxBar();
      queueSave({ engine: nextEngine }, 0);
    }
  });

  for (const input of engineInputs) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      if (!isEngineType(input.value)) return;
      const prevEngine = settings.engine;
      rememberEngineHistory(input.value);
      settings = { ...settings, engine: input.value };
      updateEnginePanel();
      if (input.value === 'browser-onnx' && browserOnnxState.phase !== 'ready') {
        browserOnnxState = {
          phase: browserOnnxState.cached ? 'loading' : 'downloading',
          progress: browserOnnxState.cached ? 100 : 0,
          cached: browserOnnxState.cached
        };
      } else if (prevEngine === 'browser-onnx' && input.value !== 'browser-onnx') {
        browserOnnxState = { phase: 'stopped', cached: browserOnnxState.cached };
      }
      renderOnnxBar();
      queueSave({ engine: input.value }, 0);
    });
  }

  for (const input of granularityInputs) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      if (!isGranularity(input.value)) return;
      queueSave({ granularity: input.value }, 0);
    });
  }

  for (const input of highlightStyleInputs) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      if (!isHighlightStyle(input.value)) return;
      queueSave({ highlightStyle: input.value }, 0);
    });
  }

  const onBrowserOnnxSelectChange = (): void => {
    queueSave({ browserOnnxConfig: readBrowserOnnxConfig() }, 0);
  };
  browserOnnxLevelModeSelect.addEventListener('change', onBrowserOnnxSelectChange);
  browserOnnxLangSelect.addEventListener('change', onBrowserOnnxSelectChange);

  clearBrowserOnnxCacheButton.addEventListener('click', () => {
    void clearBrowserOnnxCache();
  });

  const onOnnxConfigInput = (): void => {
    setOnnxTestResult('', 'pending');
    queueSave({ localOnnxConfig: readLocalOnnxConfig() }, 350);
  };
  const onOnnxSelectChange = (): void => {
    setOnnxTestResult('', 'pending');
    queueSave({ localOnnxConfig: readLocalOnnxConfig() }, 0);
  };
  onnxBaseUrlInput.addEventListener('input', onOnnxConfigInput);
  onnxLevelModeSelect.addEventListener('change', onOnnxSelectChange);
  onnxLangSelect.addEventListener('change', onOnnxSelectChange);

  testOnnxButton.addEventListener('click', () => {
    void testOnnxServer();
  });

  const onAIConfigInput = (): void => {
    setTestResult('', 'pending');
    queueSave({ openAIConfig: readOpenAIConfig() }, 400);
  };
  baseUrlInput.addEventListener('input', onAIConfigInput);
  apiKeyInput.addEventListener('input', onAIConfigInput);
  modelInput.addEventListener('input', onAIConfigInput);
  timeoutMsInput.addEventListener('input', onAIConfigInput);

  toggleKeyButton.addEventListener('click', () => {
    const show = apiKeyInput.type === 'password';
    apiKeyInput.type = show ? 'text' : 'password';
    toggleKeyButton.textContent = show ? 'Hide' : 'Show';
    toggleKeyButton.setAttribute('aria-pressed', String(show));
  });

  testButton.addEventListener('click', () => {
    void testConnection();
  });

  wpmInput.addEventListener('input', () => {
    const value = clampWpm(Number(wpmInput.value));
    wpmValue.textContent = `${value} WPM`;
    queueSave({ wpm: value }, 300);
  });

  spotlightInput.addEventListener('change', () => {
    queueSave({ spotlightMode: spotlightInput.checked }, 0);
  });

  previewNextInput.addEventListener('change', () => {
    queueSave({ previewNextChunk: previewNextInput.checked }, 0);
  });

  naturalPacingInput.addEventListener('change', () => {
    queueSave({ naturalPacing: naturalPacingInput.checked }, 0);
  });

  hoverHighlightInput.addEventListener('change', () => {
    queueSave({ hoverHighlight: hoverHighlightInput.checked }, 0);
  });

  keyboardNavigationInput.addEventListener('change', () => {
    queueSave({ keyboardNavigation: keyboardNavigationInput.checked }, 0);
  });

  for (const button of swatchButtons) {
    button.addEventListener('click', () => {
      const color = button.dataset.color;
      if (!color || !isHexColor(color)) return;
      settings = { ...settings, themeColor: color };
      renderSwatches(color);
      queueSave({ themeColor: color }, 0);
    });
  }
}

async function init(): Promise<void> {
  const [loadedSettings, hostname] = await Promise.all([getSettings(), detectActiveHostname()]);
  settings = loadedSettings;
  activeHostname = hostname;
  hydrate();
  bindEvents();
  setSaveState('Saved');

  void refreshBrowserOnnxStatus();

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes.settings) return;
      if (Object.keys(pendingPatch).length > 0 || saveTimer !== null) return;
      settings = normalizeSettings(changes.settings.newValue);
      hydrate();
    });
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const record = message as Record<string, unknown>;
      if (record.type === 'chunk-reader:browser-onnx-state' && record.state && typeof record.state === 'object') {
        browserOnnxState = record.state as BrowserOnnxRuntimeState;
        renderOnnxBar();
      }
    });
  }
}

void init().catch((error: unknown) => {
  console.error('[Chunk Reader] Failed to initialize popup:', toErrorMessage(error));
  setSaveState('Load failed');
});
