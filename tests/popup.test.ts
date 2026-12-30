import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type ExtensionSettings } from '../src/chunker/types';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const mockState = {
  settings: structuredClone(DEFAULT_SETTINGS) as ExtensionSettings,
  saveImpl: null as null | ((patch: Partial<ExtensionSettings>) => Promise<ExtensionSettings>)
};

vi.mock('../src/utils/storage', () => ({
  getSettings: vi.fn(async () => structuredClone(mockState.settings)),
  saveSettings: vi.fn((patch: Partial<ExtensionSettings>) => {
    if (mockState.saveImpl) return mockState.saveImpl(patch);
    mockState.settings = { ...mockState.settings, ...patch };
    return Promise.resolve(structuredClone(mockState.settings));
  }),
  normalizeHostname: (value: unknown) =>
    typeof value === 'string' ? value.trim().toLowerCase().replace(/^www\./, '') : null,
  normalizeSettings: (raw: any) => ({ ...structuredClone(DEFAULT_SETTINGS), ...(raw ?? {}) }),
  isHostDisabled: () => false,
  isEngineType: (value: unknown) =>
    value === 'browser-onnx' ||
    value === 'local-onnx' ||
    value === 'local-rule' ||
    value === 'openai-compatible' ||
    value === 'spacy',
  isOnnxLevelMode: (value: unknown) =>
    value === 'auto' || value === 'fine' || value === 'coarse',
  isOnnxLang: (value: unknown) =>
    typeof value === 'string' &&
    ['auto', 'en', 'es', 'fr', 'ja', 'ko', 'de', 'zh', 'it', 'pt'].includes(value),
  isGranularity: (value: unknown) =>
    value === 'short' || value === 'standard' || value === 'long',
  isHexColor: (value: unknown) => typeof value === 'string' && /^#/.test(value),
  isHighlightStyle: (value: unknown) => value === 'background' || value === 'underline'
}));

interface FakeElement {
  id?: string;
  value: string;
  checked: boolean;
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  type: string;
  style: Record<string, string>;
  dataset: Record<string, string>;
  attributes: Record<string, string>;
  classList: {
    toggle: (name: string, active?: boolean) => void;
    contains: (name: string) => boolean;
  };
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  addEventListener: (type: string, handler: () => void) => void;
  dispatch: (type: string) => void;
}

function createFakeElement(id?: string, value = ''): FakeElement {
  const listeners = new Map<string, Array<() => void>>();
  const classes = new Set<string>();
  const attributes: Record<string, string> = {};
  return {
    id,
    value,
    checked: false,
    textContent: '',
    hidden: false,
    disabled: false,
    type: '',
    style: {},
    dataset: {},
    attributes,
    classList: {
      toggle: (name: string, active?: boolean) => {
        if (active === undefined) {
          if (classes.has(name)) classes.delete(name);
          else classes.add(name);
        } else if (active) {
          classes.add(name);
        } else {
          classes.delete(name);
        }
      },
      contains: (name: string) => classes.has(name)
    },
    setAttribute: (name: string, attrValue: string) => {
      attributes[name] = attrValue;
    },
    getAttribute: (name: string) => attributes[name] ?? null,
    addEventListener: (type, handler) => {
      const handlers = listeners.get(type) ?? [];
      handlers.push(handler);
      listeners.set(type, handlers);
    },
    dispatch: (type) => {
      for (const handler of listeners.get(type) ?? []) handler();
    }
  };
}

interface PopupDom {
  byId: (id: string) => FakeElement;
  engineInputs: FakeElement[];
}

function createPopupDom(): PopupDom {
  const elements = new Map<string, FakeElement>();
  const ids = [
    'enabled',
    'site-bar',
    'site-label',
    'toggle-site',
    'onnx-bar',
    'onnx-bar-label',
    'toggle-onnx',
    'onnx-bar-progress',
    'onnx-bar-progress-fill',
    'browser-onnx-panel',
    'browser-onnx-level-mode',
    'browser-onnx-lang',
    'browser-onnx-status',
    'clear-browser-onnx-cache',
    'onnx-panel',
    'onnx-base-url',
    'onnx-level-mode',
    'onnx-lang',
    'test-onnx-server',
    'onnx-test-result',
    'openai-panel',
    'base-url',
    'api-key',
    'model',
    'timeout-ms',
    'toggle-key',
    'test-connection',
    'test-result',
    'wpm',
    'wpm-value',
    'spotlight',
    'preview-next',
    'natural-pacing',
    'hover-highlight',
    'keyboard-navigation',
    'save-state'
  ];
  for (const id of ids) elements.set(id, createFakeElement(id));

  const engineInputs = [
    'browser-onnx',
    'local-onnx',
    'local-rule',
    'openai-compatible',
    'spacy'
  ].map((value) => createFakeElement('', value));
  const granularityInputs = ['short', 'standard', 'long'].map((value) =>
    createFakeElement('', value)
  );
  const highlightStyleInputs = ['background', 'underline'].map((value) =>
    createFakeElement('', value)
  );
  const swatches = ['#ffe58f', '#b9f5d0', '#bae6fd', '#ddd6fe', '#fecdd3'].map((color) => {
    const swatch = createFakeElement();
    swatch.dataset.color = color;
    return swatch;
  });

  (globalThis as any).document = {
    activeElement: null,
    getElementById: (id: string) => elements.get(id) ?? null,
    querySelectorAll: (selector: string) => {
      if (selector === 'input[name="engine"]') return engineInputs;
      if (selector === 'input[name="granularity"]') return granularityInputs;
      if (selector === 'input[name="highlight-style"]') return highlightStyleInputs;
      if (selector === '.swatch') return swatches;
      return [];
    }
  };

  return {
    engineInputs,
    byId: (id: string) => {
      const element = elements.get(id);
      if (!element) throw new Error(`Missing fake element #${id}`);
      return element;
    }
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

async function loadPopup(): Promise<void> {
  vi.resetModules();
  await import('../src/popup/popup');
  await flushMicrotasks();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  vi.useRealTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mockState.settings = structuredClone(DEFAULT_SETTINGS);
  mockState.saveImpl = null;
  delete (globalThis as any).chrome;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('popup settings saving', () => {
  it('keeps a newer queued UI change when an earlier save resolves', async () => {
    const dom = createPopupDom();
    const firstSave = deferred<ExtensionSettings>();
    const secondSave = deferred<ExtensionSettings>();
    const patches: Partial<ExtensionSettings>[] = [];
    mockState.saveImpl = (patch) => {
      patches.push(patch);
      return patches.length === 1 ? firstSave.promise : secondSave.promise;
    };

    await loadPopup();
    const wpmInput = dom.byId('wpm');
    const spotlightInput = dom.byId('spotlight');
    const saveState = dom.byId('save-state');

    vi.useFakeTimers();
    wpmInput.value = '350';
    wpmInput.dispatch('input');
    vi.advanceTimersByTime(300);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toEqual({ wpm: 350 });

    // Queue a newer change while the first save is still in flight.
    spotlightInput.checked = true;
    spotlightInput.dispatch('change');

    firstSave.resolve({ ...structuredClone(DEFAULT_SETTINGS), wpm: 350 });
    await flushMicrotasks();

    expect(spotlightInput.checked).toBe(true);
    expect(saveState.textContent).not.toBe('Saved');

    vi.advanceTimersByTime(0);
    expect(patches).toHaveLength(2);
    secondSave.resolve({
      ...structuredClone(DEFAULT_SETTINGS),
      wpm: 350,
      spotlightMode: true
    });
    await flushMicrotasks();

    expect(spotlightInput.checked).toBe(true);
    expect(saveState.textContent).toBe('Saved');
  });

  it('defaults to local-rule, reveals the ONNX panel when selected, and formats live and unreachable health results', async () => {
    const dom = createPopupDom();
    const sentMessages: unknown[] = [];
    let nextHealthResponse: unknown = {
      ok: true,
      latencyMs: 12,
      data: {
        status: 'ok',
        model: 'Multilingual-MiniLM',
        model_file: 'model_int8.onnx',
        languages: ['en', 'zh', 'ja', 'ko', 'es', 'fr', 'de', 'it', 'pt']
      }
    };
    (globalThis as any).chrome = {
      runtime: {
        lastError: undefined,
        onMessage: { addListener: () => {} },
        sendMessage: (message: unknown, callback: (resp: unknown) => void) => {
          sentMessages.push(message);
          if ((message as any)?.type === 'chunk-reader:browser-onnx-status') {
            callback({ ok: true, state: { phase: 'stopped', cached: false } });
            return;
          }
          callback(nextHealthResponse);
        }
      }
    };

    await loadPopup();

    expect(dom.byId('onnx-panel').hidden).toBe(true);
    expect(dom.byId('openai-panel').hidden).toBe(true);

    const onnxRadio = dom.engineInputs.find((input) => input.value === 'local-onnx')!;
    for (const input of dom.engineInputs) input.checked = input === onnxRadio;
    onnxRadio.dispatch('change');
    await flushMicrotasks();

    expect(dom.byId('onnx-panel').hidden).toBe(false);
    expect(dom.byId('onnx-base-url').value).toBe('http://127.0.0.1:8765');
    expect(dom.byId('onnx-level-mode').value).toBe('auto');
    expect(dom.byId('onnx-lang').value).toBe('auto');

    dom.byId('test-onnx-server').dispatch('click');
    await flushMicrotasks();

    expect(sentMessages).toContainEqual({
      type: 'chunk-reader:onnx-health',
      baseUrl: 'http://127.0.0.1:8765'
    });
    expect(dom.byId('onnx-test-result').dataset.tone).toBe('ok');
    expect(dom.byId('onnx-test-result').textContent).toBe(
      'Connected: Multilingual-MiniLM (model_int8.onnx), 9 languages, 12 ms'
    );

    nextHealthResponse = { ok: false, error: 'Failed to fetch' };
    dom.byId('test-onnx-server').dispatch('click');
    await flushMicrotasks();

    expect(dom.byId('onnx-test-result').dataset.tone).toBe('error');
    expect(dom.byId('onnx-test-result').textContent).toBe(
      'Cannot reach local ONNX server. Start it from multilingual-idea-unit-chunker or keep using offline fallback.'
    );

    nextHealthResponse = {
      ok: false,
      error: 'Local ONNX server URL must target a loopback address (127.0.0.1, localhost, or ::1)'
    };
    dom.byId('test-onnx-server').dispatch('click');
    await flushMicrotasks();

    expect(dom.byId('onnx-test-result').dataset.tone).toBe('error');
    expect(dom.byId('onnx-test-result').textContent).toContain('loopback address');
  });

  it('starts and stops built-in Browser ONNX in one click from the top quick bar, shows live download progress, and persists changes', async () => {
    const dom = createPopupDom();
    const patches: Partial<ExtensionSettings>[] = [];
    const sentMessages: any[] = [];
    const runtimeListeners: Array<(msg: unknown) => void> = [];
    (globalThis as any).chrome = {
      runtime: {
        lastError: undefined,
        onMessage: { addListener: (fn: any) => runtimeListeners.push(fn) },
        sendMessage: (msg: any, cb?: (resp: unknown) => void) => {
          sentMessages.push(msg);
          if (msg.type === 'chunk-reader:browser-onnx-status') {
            cb?.({ ok: true, state: { phase: 'stopped', cached: false } });
          } else if (msg.type === 'chunk-reader:browser-onnx-clear-cache') {
            cb?.({ ok: true, state: { phase: 'stopped', cached: false } });
          } else {
            cb?.({ ok: true });
          }
        }
      }
    };
    mockState.saveImpl = (patch) => {
      patches.push(patch);
      mockState.settings = { ...mockState.settings, ...patch };
      return Promise.resolve(structuredClone(mockState.settings));
    };

    await loadPopup();

    expect(dom.byId('onnx-bar').classList.contains('is-active')).toBe(false);
    expect(dom.byId('onnx-bar-label').textContent).toBe('ONNX stopped (0 MB RAM)');
    expect(dom.byId('toggle-onnx').textContent).toBe('Start ONNX');
    expect(dom.byId('toggle-onnx').getAttribute('aria-pressed')).toBe('false');
    expect(dom.byId('browser-onnx-panel').hidden).toBe(true);

    dom.byId('toggle-onnx').dispatch('click');
    await flushMicrotasks();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(dom.engineInputs.find((i) => i.value === 'browser-onnx')?.checked).toBe(true);
    expect(dom.byId('browser-onnx-panel').hidden).toBe(false);
    expect(dom.byId('toggle-onnx').textContent).toBe('Stop ONNX');
    expect(dom.byId('toggle-onnx').getAttribute('aria-pressed')).toBe('true');
    expect(patches).toEqual([{ engine: 'browser-onnx' }]);
    expect(sentMessages.some((m) => m.type === 'chunk-reader:browser-onnx-start')).toBe(true);

    // Live download progress update from offscreen runtime
    runtimeListeners[0]({
      type: 'chunk-reader:browser-onnx-state',
      state: { phase: 'downloading', progress: 48, detail: 'Downloading model 48% (19.0 MB / 39.4 MB)' }
    });
    expect(dom.byId('onnx-bar').classList.contains('is-busy')).toBe(true);
    expect(dom.byId('onnx-bar-label').textContent).toBe('Downloading model 48%');
    expect(dom.byId('onnx-bar-progress').hidden).toBe(false);
    expect(dom.byId('onnx-bar-progress-fill').style.width).toBe('48%');

    // Ready state update
    runtimeListeners[0]({
      type: 'chunk-reader:browser-onnx-state',
      state: { phase: 'ready', progress: 100, cached: true, loadMs: 410 }
    });
    expect(dom.byId('onnx-bar').classList.contains('is-active')).toBe(true);
    expect(dom.byId('onnx-bar-label').textContent).toBe('Browser ONNX active');
    expect(dom.byId('onnx-bar-progress').hidden).toBe(true);

    // Stop ONNX releases offscreen document and returns to local-rule
    dom.byId('toggle-onnx').dispatch('click');
    await flushMicrotasks();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(dom.byId('onnx-bar').classList.contains('is-active')).toBe(false);
    expect(dom.byId('onnx-bar-label').textContent).toBe('ONNX stopped (0 MB RAM)');
    expect(dom.byId('toggle-onnx').textContent).toBe('Start ONNX');
    expect(dom.byId('toggle-onnx').getAttribute('aria-pressed')).toBe('false');
    expect(dom.engineInputs.find((i) => i.value === 'local-rule')?.checked).toBe(true);
    expect(dom.byId('browser-onnx-panel').hidden).toBe(true);
    expect(patches).toEqual([{ engine: 'browser-onnx' }, { engine: 'local-rule' }]);
    expect(sentMessages.some((m) => m.type === 'chunk-reader:browser-onnx-stop')).toBe(true);

    // Clear model cache button sends clear-cache message
    dom.byId('clear-browser-onnx-cache').dispatch('click');
    await flushMicrotasks();
    expect(sentMessages.some((m) => m.type === 'chunk-reader:browser-onnx-clear-cache')).toBe(true);
  });

  it('restores openai-compatible when stopping ONNX after starting from Custom AI', async () => {
    const dom = createPopupDom();
    mockState.settings = { ...structuredClone(DEFAULT_SETTINGS), engine: 'openai-compatible' };
    const patches: Partial<ExtensionSettings>[] = [];
    mockState.saveImpl = (patch) => {
      patches.push(patch);
      mockState.settings = { ...mockState.settings, ...patch };
      return Promise.resolve(structuredClone(mockState.settings));
    };

    await loadPopup();

    expect(dom.byId('onnx-bar-label').textContent).toBe('ONNX stopped (Custom AI)');
    expect(dom.byId('toggle-onnx').textContent).toBe('Start ONNX');

    dom.byId('toggle-onnx').dispatch('click');
    await flushMicrotasks();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(dom.byId('browser-onnx-panel').hidden).toBe(false);
    expect(dom.byId('openai-panel').hidden).toBe(true);

    dom.byId('toggle-onnx').dispatch('click');
    await flushMicrotasks();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(dom.byId('onnx-bar-label').textContent).toBe('ONNX stopped (Custom AI)');
    expect(dom.engineInputs.find((i) => i.value === 'openai-compatible')?.checked).toBe(true);
    expect(dom.byId('browser-onnx-panel').hidden).toBe(true);
    expect(dom.byId('openai-panel').hidden).toBe(false);
    expect(patches).toEqual([{ engine: 'browser-onnx' }, { engine: 'openai-compatible' }]);
  });

  it('syncs the ONNX quick bar on external chrome.storage.onChanged updates', async () => {
    const dom = createPopupDom();
    const listeners: Array<(changes: any, areaName: string) => void> = [];
    (globalThis as any).chrome = {
      storage: {
        onChanged: {
          addListener: (fn: (changes: any, areaName: string) => void) => {
            listeners.push(fn);
          }
        }
      }
    };

    await loadPopup();
    expect(listeners).toHaveLength(1);
    expect(dom.byId('onnx-bar').classList.contains('is-active')).toBe(false);

    listeners[0](
      { settings: { newValue: { ...structuredClone(DEFAULT_SETTINGS), engine: 'local-onnx' } } },
      'local'
    );

    expect(dom.byId('onnx-bar').classList.contains('is-active')).toBe(true);
    expect(dom.byId('onnx-bar-label').textContent).toBe('Local ONNX server active');
    expect(dom.byId('toggle-onnx').textContent).toBe('Stop ONNX');
    expect(dom.byId('toggle-onnx').getAttribute('aria-pressed')).toBe('true');
    expect(dom.byId('onnx-panel').hidden).toBe(false);

    listeners[0](
      { settings: { newValue: { ...structuredClone(DEFAULT_SETTINGS), engine: 'local-rule' } } },
      'local'
    );

    expect(dom.byId('onnx-bar').classList.contains('is-active')).toBe(false);
    expect(dom.byId('onnx-bar-label').textContent).toBe('ONNX stopped (0 MB RAM)');
    expect(dom.byId('toggle-onnx').textContent).toBe('Start ONNX');
    expect(dom.byId('toggle-onnx').getAttribute('aria-pressed')).toBe('false');
    expect(dom.byId('onnx-panel').hidden).toBe(true);
  });
});
