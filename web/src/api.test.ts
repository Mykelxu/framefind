import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { DemoManifest } from './types';

const sample: DemoManifest = JSON.parse(
  readFileSync(new URL('../public/demo/manifest.json', import.meta.url), 'utf-8'),
);

describe('portable sample contract', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('VITE_API_MODE', 'sample');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => sample }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it('searches actual normalized frame vectors and returns a full timeline', async () => {
    const api = await import('./api');
    const result = await api.search('a white rabbit', sample.video.id);
    expect(result.searchedFrames).toBe(60);
    expect(result.timeline).toHaveLength(60);
    expect(result.matches[0].timestamp).toBe(38);
    expect(result.matches[0].score).toBeGreaterThan(0.28);
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/demo/manifest.json');
  });
  it('does not invent embeddings for arbitrary text', async () => {
    const api = await import('./api');
    await expect(api.search('a spaceship made of cheese', sample.video.id)).rejects.toThrow(
      'precomputed queries',
    );
  });
  it('supports reference-frame retrieval without an inference server', async () => {
    const api = await import('./api');
    const frame = sample.frames[19];
    const result = await api.searchFrame(frame);
    expect(result.kind).toBe('frame');
    expect(result.matches.length).toBeGreaterThan(0);
    expect(result.matches.every((m) => Math.abs(m.timestamp - frame.timestamp) >= 6)).toBe(true);
    expect(result.timeline.find((p) => p.frameId === frame.id)?.score).toBeCloseTo(1);
  });
  it('rejects missing reference frames instead of searching another image', async () => {
    const api = await import('./api');
    await expect(api.searchFrame({ ...sample.frames[0], id: 'missing' })).rejects.toThrow(
      'no longer',
    );
  });
});

describe('live library API contract', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('VITE_API_MODE', 'live');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it('sends one cancellable library query with a bounded result budget', async () => {
    const response = { matches: [], scope: 'library' };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => response }));
    const api = await import('./api');
    const controller = new AbortController();
    expect(await api.searchLibrary('trees', controller.signal)).toEqual(response);
    expect(fetch).toHaveBeenCalledWith(
      '/api/search/library',
      expect.objectContaining({
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({ query: 'trees', limit: 12, perVideoLimit: 3 }),
      }),
    );
  });
  it('reports server errors rather than inventing search results', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({ detail: 'Worker offline' }),
      }),
    );
    const api = await import('./api');
    await expect(api.searchLibrary('trees')).rejects.toThrow('Worker offline');
  });
});
