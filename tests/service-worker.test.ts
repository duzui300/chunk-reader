import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/chunker/types';

let messageListener: ((message: unknown, sender: any, sendResponse: (r: unknown) => void) => unknown) | null = null;
let storageChangeListener: ((changes: any, areaName: string) => void) | null = null;
let storedSettings: unknown = null;
let offscreenOpen = false;
let offscreenCreateCalls: any[] = [];
let offscreenCloseCount = 0;
let sentRuntimeMessages: any[] = [];
let offscreenMessageHandler: ((msg: any) => any) | null = null;
let cacheStore = new Map<string, Map<string, Response>>();

function completionResponse(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

function invokeCompletion(request: unknown, sender: any = { tab: { id: 1 }, url: 'https://example.com' }) {
  return new Promise<any>((resolve) => {
    const keepOpen = messageListener?.({ type: 'chunk-reader:completion', request }, sender, resolve);
    expect(keepOpen).toBe(true);
  });
}

function invokeOnnxChunk(request: unknown, sender: any = { tab: { id: 1 }, url: 'https://example.com' }) {
  return new Promise<any>((resolve) => {
    const keepOpen = messageListener?.({ type: 'chunk-reader:onnx-chunk', request }, sender, resolve);
    expect(keepOpen).toBe(true);
  });
}

function invokeOnnxHealth(baseUrl?: unknown, sender: any = {}) {
  return new Promise<any>((resolve) => {
    const keepOpen = messageListener?.({ type: 'chunk-reader:onnx-health', baseUrl }, sender, resolve);
    expect(keepOpen).toBe(true);
  });
}

function invokeBrowserOnnx(type: string, extra: Record<string, unknown> = {}, sender: any = {}) {
  return new Promise<any>((resolve) => {
    const keepOpen = messageListener?.({ type, ...extra }, sender, resolve);
    expect(keepOpen).toBe(true);
  });
}

beforeEach(async () => {
  storedSettings = {
    ...structuredClone(DEFAULT_SETTINGS),
    openAIConfig: {
      baseUrl: 'https://configured.example/v1',
      apiKey: 'stored-secret',
      model: 'stored-model',
      timeoutMs: 5000
    }
  };
  messageListener = null;
  storageChangeListener = null;
  offscreenOpen = false;
  offscreenCreateCalls = [];
  offscreenCloseCount = 0;
  sentRuntimeMessages = [];
  offscreenMessageHandler = (msg: any) => {
    if (msg.type === 'chunk-reader:offscreen-init') {
      return { ok: true, state: { phase: 'ready', progress: 100, cached: true, loadMs: 420 } };
    }
    if (msg.type === 'chunk-reader:offscreen-chunk') {
      return {
        ok: true,
        data: {
          lang: 'en',
          level_mode: msg.request.level_mode,
          mode: `dp:${msg.request.granularity}`,
          latency_ms: 25,
          chunks: [{ text: msg.request.text, startOffset: 0, endOffset: msg.request.text.length, wordCount: 2, endLevel: 2 }]
        }
      };
    }
    return { ok: true };
  };
  cacheStore = new Map();
  (globalThis as any).caches = {
    open: async (name: string) => {
      let bucket = cacheStore.get(name);
      if (!bucket) {
        bucket = new Map();
        cacheStore.set(name, bucket);
      }
      return {
        match: async (url: string) => bucket!.get(url),
        put: async (url: string, resp: Response) => {
          bucket!.set(url, resp);
        }
      };
    },
    delete: async (name: string) => cacheStore.delete(name)
  };
  (globalThis as any).chrome = {
    runtime: {
      lastError: undefined,
      getURL: (path: string) => `chrome-extension://test-id/${path}`,
      getContexts: async () => (offscreenOpen ? [{ contextType: 'OFFSCREEN_DOCUMENT' }] : []),
      sendMessage: (msg: any, cb?: (resp: unknown) => void) => {
        sentRuntimeMessages.push(msg);
        if (msg?.target === 'offscreen') {
          const resp = offscreenMessageHandler ? offscreenMessageHandler(msg) : { ok: true };
          cb?.(resp);
          return;
        }
        cb?.(undefined);
      },
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: (fn: any) => { messageListener = fn; } }
    },
    offscreen: {
      Reason: { WORKERS: 'WORKERS' },
      hasDocument: async () => offscreenOpen,
      createDocument: async (opts: any) => {
        offscreenCreateCalls.push(opts);
        offscreenOpen = true;
      },
      closeDocument: async () => {
        offscreenCloseCount += 1;
        offscreenOpen = false;
      }
    },
    storage: {
      onChanged: {
        addListener: (fn: any) => {
          storageChangeListener = fn;
        }
      },
      local: {
        get: (_key: string, callback: (items: any) => void) => {
          callback({ settings: storedSettings });
        },
        set: (_value: unknown, callback: () => void) => callback()
      }
    },
    commands: { onCommand: { addListener: () => {} } },
    tabs: { query: (_q: unknown, cb: (tabs: any[]) => void) => cb([]), sendMessage: () => {} },
    action: {
      setBadgeText: (_d: unknown, cb?: () => void) => cb?.(),
      setBadgeBackgroundColor: (_d: unknown, cb?: () => void) => cb?.()
    }
  };
  vi.resetModules();
  await import('../src/background/service-worker');
  expect(messageListener).not.toBeNull();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('service worker completion handler', () => {
  it('rejects full completion requests from content scripts and never fetches attacker URLs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(completionResponse('ok'));
    vi.stubGlobal('fetch', fetchMock);
    const response = await invokeCompletion({
      baseUrl: 'https://attacker.example/v1',
      apiKey: 'attacker-key',
      model: 'attacker-model',
      messages: [{ role: 'user', content: 'hi' }]
    });
    expect(response).toEqual({ ok: false, error: 'Invalid completion request' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still allows full requests from extension pages', async () => {
    const fetchMock = vi.fn().mockResolvedValue(completionResponse('ok'));
    vi.stubGlobal('fetch', fetchMock);
    const response = await invokeCompletion(
      {
        baseUrl: 'https://page.example/v1',
        apiKey: 'page-key',
        model: 'page-model',
        messages: [{ role: 'user', content: 'hi' }]
      },
      {}
    );
    expect(response).toEqual({ ok: true, content: 'ok' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('resolves proxy requests with stored settings', async () => {
    const fetchMock = vi.fn().mockResolvedValue(completionResponse('hello'));
    vi.stubGlobal('fetch', fetchMock);
    const response = await invokeCompletion({
      messages: [{ role: 'user', content: 'hi' }],
      timeoutMs: 4000,
      temperature: 0
    });
    expect(response).toEqual({ ok: true, content: 'hello' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://configured.example/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer stored-secret');
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('stored-model');
    expect(body.messages).toEqual([{ role: 'user', content: 'hi' }]);
  });
});

describe('service worker local ONNX handlers', () => {
  it('routes chunk-reader:onnx-chunk with auto level_mode and granularity to the stored loopback endpoint', async () => {
    const payload = {
      lang: 'en',
      level_mode: 'auto',
      mode: 'dp:short',
      latency_ms: 3.5,
      chunks: [{ text: 'Hello world', startOffset: 0, endOffset: 11, wordCount: 2, endLevel: 2 }]
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await invokeOnnxChunk({
      text: 'Hello world',
      lang: 'auto',
      level_mode: 'auto',
      granularity: 'short'
    });

    expect(response).toEqual({ ok: true, data: payload });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8765/chunk');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      text: 'Hello world',
      lang: 'auto',
      level_mode: 'auto',
      granularity: 'short'
    });
  });

  it('rejects malformed onnx-chunk requests and non-loopback endpoints', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const invalidResp = await invokeOnnxChunk({
      baseUrl: 'http://127.0.0.1:8765',
      text: 'Hello world',
      lang: 'auto',
      level_mode: 'fine',
      granularity: 'standard'
    });
    expect(invalidResp).toEqual({ ok: false, error: 'Invalid ONNX chunk request' });
    expect(fetchMock).not.toHaveBeenCalled();

    (storedSettings as any).localOnnxConfig.baseUrl = 'https://remote.example:8765';
    const remoteResp = await invokeOnnxChunk({
      text: 'Hello world',
      lang: 'auto',
      level_mode: 'fine',
      granularity: 'standard'
    });
    expect(remoteResp.ok).toBe(false);
    expect(remoteResp.error).toMatch(/loopback/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('handles chunk-reader:onnx-health and only accepts baseUrl override from extension pages', async () => {
    const healthPayload = {
      status: 'ok',
      model: 'chunk-mdeberta-int8',
      model_file: 'model_int8.onnx',
      languages: ['en', 'zh', 'ja', 'ko', 'es', 'fr', 'de', 'it', 'pt']
    };
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify(healthPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const popupResp = await invokeOnnxHealth('http://localhost:9001', {});
    expect(popupResp.ok).toBe(true);
    expect(popupResp.data).toEqual(healthPayload);
    expect(typeof popupResp.latencyMs).toBe('number');
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe('http://localhost:9001/health');

    const contentResp = await invokeOnnxHealth('http://localhost:9999', { tab: { id: 1 } });
    expect(contentResp.ok).toBe(true);
    expect((fetchMock.mock.calls[1] as [string])[0]).toBe('http://127.0.0.1:8765/health');
  });
});

describe('service worker Browser ONNX offscreen lifecycle', () => {
  it('starts offscreen document, runs chunk inference, and closes document immediately on stop', async () => {
    const startResp = await invokeBrowserOnnx('chunk-reader:browser-onnx-start');
    expect(startResp.ok).toBe(true);
    expect(startResp.state.phase).toBe('ready');
    expect(offscreenCreateCalls).toHaveLength(1);
    expect(offscreenCreateCalls[0]).toMatchObject({
      url: 'src/offscreen/offscreen.html',
      reasons: ['WORKERS']
    });
    expect(offscreenOpen).toBe(true);

    const chunkResp = await invokeBrowserOnnx(
      'chunk-reader:browser-onnx-chunk',
      {
        request: {
          text: 'Hello world',
          lang: 'auto',
          level_mode: 'auto',
          granularity: 'standard'
        }
      },
      { tab: { id: 1 } }
    );
    expect(chunkResp.ok).toBe(true);
    expect(chunkResp.data.chunks[0].text).toBe('Hello world');

    const stopResp = await invokeBrowserOnnx('chunk-reader:browser-onnx-stop');
    expect(stopResp.ok).toBe(true);
    expect(stopResp.state.phase).toBe('stopped');
    expect(offscreenCloseCount).toBe(1);
    expect(offscreenOpen).toBe(false);
  });

  it('starts offscreen on storage switch to browser-onnx and closes it when switched away or disabled', async () => {
    expect(storageChangeListener).not.toBeNull();

    storageChangeListener!(
      { settings: { newValue: { ...structuredClone(DEFAULT_SETTINGS), enabled: true, engine: 'browser-onnx' } } },
      'local'
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(offscreenOpen).toBe(true);
    expect(offscreenCreateCalls).toHaveLength(1);

    storageChangeListener!(
      { settings: { newValue: { ...structuredClone(DEFAULT_SETTINGS), enabled: true, engine: 'local-rule' } } },
      'local'
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(offscreenOpen).toBe(false);
    expect(offscreenCloseCount).toBe(1);

    storageChangeListener!(
      { settings: { newValue: { ...structuredClone(DEFAULT_SETTINGS), enabled: true, engine: 'browser-onnx' } } },
      'local'
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(offscreenOpen).toBe(true);

    storageChangeListener!(
      { settings: { newValue: { ...structuredClone(DEFAULT_SETTINGS), enabled: false, engine: 'browser-onnx' } } },
      'local'
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(offscreenOpen).toBe(false);
    expect(offscreenCloseCount).toBe(2);
  });

  it('prunes legacy chunk-reader-onnx-v3 on start and deletes chunk-reader-onnx-v4 on clear-cache', async () => {
    const legacyCache = await caches.open('chunk-reader-onnx-v3');
    await legacyCache.put(
      'https://huggingface.co/duzui9039/multilingual-idea-unit-chunker/resolve/main/v3/minilm_v3_pruned45k/model_int8.onnx',
      new Response(new Uint8Array([9, 9, 9]))
    );
    expect(cacheStore.has('chunk-reader-onnx-v3')).toBe(true);

    await invokeBrowserOnnx('chunk-reader:browser-onnx-start');
    expect(cacheStore.has('chunk-reader-onnx-v3')).toBe(false);

    const cache = await caches.open('chunk-reader-onnx-v4');
    await cache.put(
      'https://huggingface.co/duzui9039/multilingual-idea-unit-chunker/resolve/main/v4/minilm_v4_pruned45k/model_int8.onnx',
      new Response(new Uint8Array([1, 2, 3]))
    );
    expect(cacheStore.has('chunk-reader-onnx-v4')).toBe(true);

    const cleared = await invokeBrowserOnnx('chunk-reader:browser-onnx-clear-cache');
    expect(cleared.ok).toBe(true);
    expect(cleared.state.phase).toBe('stopped');
    expect(cleared.state.cached).toBe(false);
    expect(offscreenOpen).toBe(false);
    expect(cacheStore.has('chunk-reader-onnx-v4')).toBe(false);
    expect(cacheStore.has('chunk-reader-onnx-v3')).toBe(false);
  });
});
