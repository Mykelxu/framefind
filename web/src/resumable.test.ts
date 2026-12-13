// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { File as NodeFile } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { resumableUpload } from './resumable';

const file = () =>
  new NodeFile([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], 'clip.mp4') as unknown as File;
const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const session = (receivedBytes = 0) => ({
  id: 'video',
  totalBytes: 8,
  receivedBytes,
  chunkBytes: 4,
  completed: false,
});

describe('resumable transfer', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('crypto', webcrypto);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('continues from the server offset and hashes only the remaining chunks', async () => {
    const calls: { url: string; body?: BodyInit | null }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: RequestInit) => {
        calls.push({ url, body: options.body });
        if (url === '/api/uploads') return reply(session(4));
        if (url.includes('/chunks')) return reply(session(8));
        return reply({ id: 'video', status: 'QUEUED' });
      }),
    );
    const progress = vi.fn();
    await resumableUpload(file(), progress);
    expect(calls).toHaveLength(3);
    expect(calls[1].url).toContain('offset=4');
    expect([...new Uint8Array(calls[1].body as ArrayBuffer)]).toEqual([5, 6, 7, 8]);
    expect(progress.mock.calls.map((c) => c[0])).toEqual([50, 100]);
    expect(localStorage.length).toBe(0);
  });
  it('replays a chunk safely when its successful response is lost', async () => {
    let offset = 0;
    let lost = false;
    const offsets: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/uploads') return reply(session());
        if (url.includes('/chunks')) {
          offsets.push(url);
          if (!lost) {
            offset = 4;
            lost = true;
            throw new TypeError('response lost');
          }
          if (url.endsWith('offset=4')) offset = 8;
          return reply(session(offset));
        }
        return reply({ id: 'video', status: 'QUEUED' });
      }),
    );
    await resumableUpload(file(), () => {});
    expect(offsets.map((url) => url.split('offset=')[1])).toEqual(['0', '0', '4']);
  });
  it('keeps the request key after a pause and resumes the same session', async () => {
    let offset = 0;
    const keys: string[] = [];
    const controller = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: RequestInit) => {
        if (url === '/api/uploads') {
          keys.push(JSON.parse(options.body as string).requestKey);
          return reply(session(offset));
        }
        if (url.includes('/chunks')) {
          offset += 4;
          if (offset === 4) controller.abort();
          return reply(session(offset));
        }
        return reply({ id: 'video', status: 'QUEUED' });
      }),
    );
    await expect(resumableUpload(file(), () => {}, controller.signal)).rejects.toHaveProperty(
      'name',
      'AbortError',
    );
    expect(localStorage.length).toBe(1);
    await resumableUpload(file(), () => {});
    expect(keys[0]).toBe(keys[1]);
    expect(offset).toBe(8);
    expect(localStorage.length).toBe(0);
  });
  it('preserves a pause when aborting while a successful chunk response is being read', async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/uploads') return reply(session());
        return {
          ok: true,
          status: 200,
          json: async () => {
            controller.abort();
            throw new DOMException('Body read aborted', 'AbortError');
          },
        } as unknown as Response;
      }),
    );
    await expect(resumableUpload(file(), () => {}, controller.signal)).rejects.toHaveProperty(
      'name',
      'AbortError',
    );
    expect(localStorage.length).toBe(1);
  });

  it('rejects impossible server offsets rather than looping or skipping bytes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(session(100))),
    );
    await expect(resumableUpload(file(), () => {})).rejects.toThrow('invalid upload offset');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
