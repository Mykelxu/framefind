import { describe, expect, it } from 'vitest';
import { nearestFrame, spreadFrames } from './media';
import type { Frame } from './types';

const frame = (timestamp: number): Frame => ({
  id: String(timestamp),
  videoId: 'film',
  timestamp,
  thumbnailUrl: '',
});
describe('timestamp navigation', () => {
  it('finds nearby samples at irregular timestamps and video boundaries', () => {
    const frames = [0, 2.08, 4.24, 6.28].map(frame);
    expect(nearestFrame(frames, -1)?.timestamp).toBe(0);
    expect(nearestFrame(frames, 3.3)?.timestamp).toBe(4.24);
    expect(nearestFrame(frames, 100)?.timestamp).toBe(6.28);
    expect(nearestFrame([], 1)).toBeUndefined();
  });
  it('keeps both the opening and ending samples in the overview', () => {
    const frames = Array.from({ length: 60 }, (_, i) => frame(i * 2));
    const strip = spreadFrames(frames);
    expect(strip).toHaveLength(12);
    expect(strip[0].timestamp).toBe(0);
    expect(strip[11].timestamp).toBe(118);
    expect(new Set(strip.map((f) => f.id)).size).toBe(12);
    expect(spreadFrames(frames.slice(0, 3))).toHaveLength(3);
  });
});
