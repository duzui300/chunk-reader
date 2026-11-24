import { OpenAICompatibleChunker } from '../chunker/engines/openai-compatible-chunker';
import {
  clampWpm,
  type ExtensionSettings,
  type OpenAIConfig
} from '../chunker/types';
import { toErrorMessage } from '../chunker/utils/text';
import {
  getSettings,
  isEngineType,
  isGranularity,
  isHexColor,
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
const engineInputs = [
  ...document.querySelectorAll<HTMLInputElement>('input[name="engine"]')
];
const granularityInputs = [
  ...document.querySelectorAll<HTMLInputElement>('input[name="granularity"]')
];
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
const hoverHighlightInput = byId<HTMLInputElement>('hover-highlight');
const keyboardNavigationInput = byId<HTMLInputElement>('keyboard-navigation');
const swatchButtons = [...document.querySelectorAll<HTMLButtonElement>('.swatch')];
const saveState = byId<HTMLSpanElement>('save-state');

let settings: ExtensionSettings;
let pendingPatch: Partial<ExtensionSettings> = {};
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let testInProgress = false;

function setSaveState(text: string): void {
  saveState.textContent = text;
}

function setTestResult(message: string, tone: TestTone): void {
  testResult.textContent = message;
  testResult.dataset.tone = tone;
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
  openAIPanel.hidden = selectedEngine() !== 'openai-compatible';
}

function renderSwatches(activeColor: string): void {
  for (const button of swatchButtons) {
    const active = button.dataset.color === activeColor;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function hydrate(): void {
  enabledInput.checked = settings.enabled;

  for (const input of engineInputs) input.checked = input.value === settings.engine;
  for (const input of granularityInputs) input.checked = input.value === settings.granularity;

  if (document.activeElement !== baseUrlInput) baseUrlInput.value = settings.openAIConfig.baseUrl;
  if (document.activeElement !== apiKeyInput) apiKeyInput.value = settings.openAIConfig.apiKey;
  if (document.activeElement !== modelInput) modelInput.value = settings.openAIConfig.model;
  if (document.activeElement !== timeoutMsInput) {
    timeoutMsInput.value = String(settings.openAIConfig.timeoutMs ?? 8000);
  }

  wpmInput.value = String(settings.wpm);
  wpmValue.textContent = `${settings.wpm} WPM`;
  spotlightInput.checked = settings.spotlightMode;
  hoverHighlightInput.checked = settings.hoverHighlight;
  keyboardNavigationInput.checked = settings.keyboardNavigation;

  renderSwatches(settings.themeColor);
  updateEnginePanel();
}

function mergePatch(
  current: Partial<ExtensionSettings>,
  patch: Partial<ExtensionSettings>
): Partial<ExtensionSettings> {
  const merged: Partial<ExtensionSettings> = { ...current, ...patch };
  const openAIConfig = patch.openAIConfig ?? current.openAIConfig;
  if (openAIConfig) merged.openAIConfig = openAIConfig;
  return merged;
}

function queueSave(patch: Partial<ExtensionSettings>, delayMs = 200): void {
  pendingPatch = mergePatch(pendingPatch, patch);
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

  setSaveState('Saving…');
  try {
    settings = await saveSettings(patch);
    hydrate();
    setSaveState('Saved');
  } catch (error) {
    setSaveState('Save failed');
    console.error('[Chunk Reader] Failed to save settings:', toErrorMessage(error));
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

function bindEvents(): void {
  enabledInput.addEventListener('change', () => {
    queueSave({ enabled: enabledInput.checked }, 0);
  });

  for (const input of engineInputs) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      if (!isEngineType(input.value)) return;
      queueSave({ engine: input.value }, 0);
      updateEnginePanel();
    });
  }

  for (const input of granularityInputs) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      if (!isGranularity(input.value)) return;
      queueSave({ granularity: input.value }, 0);
    });
  }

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
  settings = await getSettings();
  hydrate();
  bindEvents();
  setSaveState('Saved');

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes.settings) return;
      if (Object.keys(pendingPatch).length > 0 || saveTimer !== null) return;
      settings = normalizeSettings(changes.settings.newValue);
      hydrate();
    });
  }
}

void init().catch((error: unknown) => {
  console.error('[Chunk Reader] Failed to initialize popup:', toErrorMessage(error));
  setSaveState('Load failed');
});
