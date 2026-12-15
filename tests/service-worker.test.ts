import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/chunker/types';

let messageListener: ((message: unknown, sender: any, sendResponse: (r: unknown) => void) => unknown) | null = null;
let storedSettings: unknown = null;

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
  (globalThis as any).chrome = {
    runtime: {
      lastError: undefined,
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: (fn: any) => { messageListener = fn; } }
    },
    storage: {
      onChanged: { addListener: () => {} },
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
