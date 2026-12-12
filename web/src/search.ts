import type { Frame, Match } from './types';

/** Suppress adjacent frames so the results represent different moments. */
export function diversify(matches: Match[], limit = 8, gapSeconds = 6): Match[] {
  const selected: Match[] = [];
  for (const match of [...matches].sort((a, b) => b.score - a.score || a.timestamp - b.timestamp)) {
    if (
      selected.every(
        (other) =>
          other.videoId !== match.videoId ||
          Math.abs(other.timestamp - match.timestamp) >= gapSeconds,
      )
    ) {
      selected.push(match);
      if (selected.length === limit) break;
    }
  }
  return selected;
}

export function cosine(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) throw new Error('Embedding dimensions do not match.');
  let dot = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) throw new Error('Invalid embedding.');
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}

export function rankFrames(
  frames: Frame[],
  embeddings: number[][],
  query: number[],
  title: string,
): Match[] {
  if (frames.length !== embeddings.length) throw new Error('Incomplete frame index.');
  return diversify(
    frames.map((frame, i) => ({ ...frame, title, score: cosine(embeddings[i], query) })),
  );
}
