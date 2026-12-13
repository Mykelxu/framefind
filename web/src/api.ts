import type { DemoManifest, Frame, SearchResponse, Video, Projection } from './types';
import { cosine, rankFrames } from './search';
import { clock } from './types';

// Static mode is an explicit, bounded example. Arbitrary queries and uploads use the API.
export const liveMode = import.meta.env.VITE_API_MODE === 'live';
let manifestPromise: Promise<DemoManifest> | undefined;
export const manifest = () =>
  (manifestPromise ??= fetch('/demo/manifest.json').then(async (response) => {
    if (!response.ok) throw new Error('The sample index could not be loaded.');
    return response.json() as Promise<DemoManifest>;
  }));

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api' + path, options);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail || body.message || `Request failed (${response.status}).`);
  }
  return response.json();
}

export async function listVideos(): Promise<Video[]> {
  return liveMode ? request('/videos') : [(await manifest()).video];
}
export async function getFrames(id: string): Promise<Frame[]> {
  return liveMode ? request(`/videos/${encodeURIComponent(id)}/frames`) : (await manifest()).frames;
}
export async function getProjection(id: string): Promise<Projection> {
  return liveMode
    ? request(`/videos/${encodeURIComponent(id)}/projection`)
    : (await manifest()).projection;
}
export async function search(
  query: string,
  videoId: string,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  if (liveMode)
    return request('/search', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, videoId, limit: 8 }),
    });
  const start = performance.now();
  const demo = await manifest();
  const candidate = demo.queries.find((q) => q.text.toLowerCase() === query.trim().toLowerCase());
  if (!candidate)
    throw new Error(
      'This hosted sample has precomputed queries. Choose a suggestion below, or run the full app to search your own words.',
    );
  return {
    query,
    matches: rankFrames(demo.frames, demo.embeddings, candidate.vector, demo.video.title),
    elapsedMs: performance.now() - start,
    searchedFrames: demo.frames.length,
    model: demo.model,
    timeline: demo.frames.map((frame, i) => ({
      frameId: frame.id,
      timestamp: frame.timestamp,
      score: cosine(demo.embeddings[i], candidate.vector),
    })),
  };
}

export async function searchLibrary(query: string, signal?: AbortSignal): Promise<SearchResponse> {
  if (!liveMode)
    throw new Error('Library-wide search requires the full app. This sample contains one video.');
  return request('/search/library', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, limit: 12, perVideoLimit: 3 }),
  });
}

export async function searchLibraryFrame(
  frame: Frame,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  if (!liveMode) throw new Error('Library-wide search requires the full app.');
  return request('/search/library/frame', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoId: frame.videoId, frameId: frame.id, limit: 12 }),
  });
}

export async function searchFrame(frame: Frame, signal?: AbortSignal): Promise<SearchResponse> {
  if (liveMode)
    return request('/search/frame', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videoId: frame.videoId, frameId: frame.id, limit: 8 }),
    });
  const start = performance.now();
  const demo = await manifest();
  const index = demo.frames.findIndex((candidate) => candidate.id === frame.id);
  if (index < 0) throw new Error('This frame is no longer in the sample index.');
  const vector = demo.embeddings[index];
  const candidates = demo.frames.filter(
    (candidate) => Math.abs(candidate.timestamp - frame.timestamp) >= 6,
  );
  const vectors = candidates.map(
    (candidate) => demo.embeddings[demo.frames.findIndex((f) => f.id === candidate.id)],
  );
  return {
    query: `Similar to ${clock(frame.timestamp)}`,
    kind: 'frame',
    matches: rankFrames(candidates, vectors, vector, demo.video.title),
    elapsedMs: performance.now() - start,
    searchedFrames: demo.frames.length,
    model: demo.model,
    timeline: demo.frames.map((candidate, i) => ({
      frameId: candidate.id,
      timestamp: candidate.timestamp,
      score: cosine(demo.embeddings[i], vector),
    })),
  };
}
export async function searchClips(
  query: string,
  videoId: string,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  return request('/search/clips', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, videoId, limit: 8 }),
  });
}
export async function upload(file: File, onProgress: (value: number) => void): Promise<Video> {
  if (!liveMode)
    throw new Error('Uploads require the local API. The sample runs entirely in your browser.');
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/videos');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onerror = () =>
      reject(new Error('Upload interrupted. Check your connection and try again.'));
    xhr.onload = () => {
      let body;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        reject(new Error('The server returned an invalid response.'));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else reject(new Error(body.detail || 'The video could not be uploaded.'));
    };
    const data = new FormData();
    data.append('file', file);
    xhr.send(data);
  });
}
export async function retryVideo(id: string): Promise<Video> {
  return request(`/videos/${encodeURIComponent(id)}/retry`, { method: 'POST' });
}
