import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, ResponseTooLargeError } from './api';

describe('api response byte budget', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('counts actual response body bytes, including JSON punctuation and envelope', async () => {
    const payload = JSON.stringify({ data: 'é' });
    const size = new TextEncoder().encode(payload).byteLength;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(payload)));
    const budget = { remaining: size };
    await expect(apiRequest('/synthetic', { responseBudget: budget })).resolves.toEqual({ data: 'é' });
    expect(budget.remaining).toBe(0);
  });

  it('cancels the response stream when the next chunk crosses the byte boundary', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode('{"ok":true}')); },
      cancel() { cancelled = true; },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)));
    await expect(apiRequest('/synthetic', { responseBudget: { remaining: 4 } })).rejects.toBeInstanceOf(ResponseTooLargeError);
    expect(cancelled).toBe(true);
  });
});
