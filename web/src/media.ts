import type { Frame } from './types';

/** API frames are sorted by presentation timestamp, which need not be uniform. */
export function nearestFrame(frames: Frame[], timestamp: number): Frame | undefined {
  if (!frames.length) return undefined;
  if (!Number.isFinite(timestamp)) return frames[0];
  let low = 0,
    high = frames.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (frames[middle].timestamp < timestamp) low = middle + 1;
    else high = middle;
  }
  const after = frames[low],
    before = frames[Math.max(0, low - 1)];
  return Math.abs(before.timestamp - timestamp) <= Math.abs(after.timestamp - timestamp)
    ? before
    : after;
}

export function spreadFrames(frames: Frame[], count = 12): Frame[] {
  if (count <= 0) return [];
  if (frames.length <= count) return frames;
  if (count === 1) return [frames[0]];
  return Array.from(
    { length: count },
    (_, i) => frames[Math.round((i * (frames.length - 1)) / (count - 1))],
  );
}
