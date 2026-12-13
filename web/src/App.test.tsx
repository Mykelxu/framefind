// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Video, Match, SearchResponse } from './types';
import { App } from './App';
import * as api from './api';

vi.mock('./api', () => ({
  liveMode: true,
  listVideos: vi.fn(),
  getFrames: vi.fn(),
  manifest: vi.fn(),
  search: vi.fn(),
  searchLibrary: vi.fn(),
  searchLibraryFrame: vi.fn(),
  searchFrame: vi.fn(),
  searchClips: vi.fn(),
  upload: vi.fn(),
  retryVideo: vi.fn(),
  getProjection: vi.fn(),
}));
const film = (id: string, title: string): Video => ({
  id,
  title,
  status: 'READY',
  duration: 90,
  width: 960,
  height: 540,
  progress: 100,
  frameCount: 2,
  createdAt: '',
  mediaUrl: `/api/videos/${id}/media`,
  posterUrl: `/api/videos/${id}/poster`,
});
const a = film('a', 'Forest walk');
const b = film('b', 'City afternoon');
const match = (id: string, video: Video, timestamp: number): Match => ({
  id,
  videoId: video.id,
  title: video.title,
  timestamp,
  score: 0.4,
  thumbnailUrl: `/${id}.jpg`,
});
const result: SearchResponse = {
  query: 'trees',
  scope: 'library',
  kind: 'text',
  searchedFrames: 4,
  searchedVideos: 2,
  elapsedMs: 123,
  model: 'clip',
  matches: [match('b1', b, 20), match('a1', a, 8)],
  videos: [
    { videoId: 'a', title: a.title, searchedFrames: 2, returnedMatches: 1 },
    { videoId: 'b', title: b.title, searchedFrames: 2, returnedMatches: 1 },
  ],
  timeline: [
    { frameId: 'a1', videoId: 'a', timestamp: 8, score: 0.4 },
    { frameId: 'b1', videoId: 'b', timestamp: 20, score: 0.4 },
  ],
};
async function searchAll() {
  await screen.findByRole('button', { name: /Whole library/ });
  fireEvent.click(screen.getByRole('button', { name: /Whole library/ }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe a moment to find' }), {
    target: { value: 'trees' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search library' }));
}
describe('library search interaction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(api.listVideos).mockResolvedValue([a, b]);
    vi.mocked(api.getFrames).mockImplementation(async (id) => [
      match(id + '1', id === 'a' ? a : b, 8),
    ]);
    vi.mocked(api.searchLibrary).mockResolvedValue(result);
    vi.mocked(api.searchLibraryFrame).mockResolvedValue({
      ...result,
      kind: 'frame',
      query: 'Similar to City afternoon at 00:20',
    });
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(1);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  it('opens the matching source without losing results, and filters timelines per video', async () => {
    const { container } = render(<App />);
    await searchAll();
    await screen.findByRole('heading', { name: 'Across your library' });
    await waitFor(() =>
      expect(container.querySelector('video')?.getAttribute('src')).toBe(b.mediaUrl),
    );
    fireEvent.loadedMetadata(container.querySelector('video')!);
    expect(container.querySelector('video')!.currentTime).toBe(20);
    expect(container.querySelectorAll('.result-card')).toHaveLength(2);
    expect(container.querySelectorAll('.match-map button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'View match 2 in Forest walk at 00:08' }));
    await waitFor(() =>
      expect(container.querySelector('video')?.getAttribute('src')).toBe(a.mediaUrl),
    );
    fireEvent.loadedMetadata(container.querySelector('video')!);
    expect(container.querySelector('video')!.currentTime).toBe(8);
    expect(container.querySelectorAll('.result-card')).toHaveLength(2);
    expect(container.querySelectorAll('.result-card.current')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'City afternoon 1' }));
    expect(container.querySelectorAll('.result-card')).toHaveLength(1);
    expect(container.querySelector('.result-details strong')?.textContent).toBe(b.title);
    expect(api.searchLibrary).toHaveBeenCalledTimes(1);
  });
  it('bookmarks the result source title rather than the current preview title', async () => {
    const { container } = render(<App />);
    await searchAll();
    await screen.findByRole('heading', { name: 'Across your library' });
    fireEvent.click(screen.getByRole('button', { name: 'Save 00:08' }));
    const saved = JSON.parse(localStorage.getItem('framefind:saved:v1:live') || '[]');
    expect(saved[0].title).toBe(a.title);
    expect(saved[0].videoId).toBe(a.id);
    expect(container.querySelector('video')?.getAttribute('src')).toBe(b.mediaUrl);
  });
  it('uses the current frame to search the library without changing scope', async () => {
    const { container } = render(<App />);
    await searchAll();
    await screen.findByRole('heading', { name: 'Across your library' });
    fireEvent.loadedMetadata(container.querySelector('video')!);
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: 'Find scenes similar to the current frame' })
          .hasAttribute('disabled'),
      ).toBe(false),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Find scenes similar to the current frame' }),
    );
    await waitFor(() => expect(api.searchLibraryFrame).toHaveBeenCalledTimes(1));
    expect(api.searchFrame).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Whole library/ }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await screen.findByText('Similar to City afternoon at 00:20');
  });

  it('ignores an old response after switching scope', async () => {
    let resolve!: (value: SearchResponse) => void;
    vi.mocked(api.searchLibrary).mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const { container } = render(<App />);
    await searchAll();
    await waitFor(() => expect(api.searchLibrary).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'This video' }));
    resolve(result);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Search video' })).toBeDefined());
    expect(container.querySelectorAll('.result-card')).toHaveLength(0);
    const signal = vi.mocked(api.searchLibrary).mock.calls[0][1];
    expect(signal?.aborted).toBe(true);
  });
});
