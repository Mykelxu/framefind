import { describe, expect, it } from 'vitest';
import { cosine, diversify, rankFrames } from './search';
import type { Match } from './types';
import { clock } from './types';

const match = (id: string, timestamp: number, score: number, videoId = 'one'): Match => ({
  id,
  timestamp,
  score,
  videoId,
  title: 'Film',
  thumbnailUrl: '',
});
describe('retrieval', () => {
  it('ranks by cosine similarity rather than vector magnitude', () => {
    const frames = [match('a', 0, 0), match('b', 10, 0)];
    const results = rankFrames(
      frames,
      [
        [100, 0],
        [1, 1],
      ],
      [1, 1],
      'Film',
    );
    expect(results.map((m) => m.id)).toEqual(['b', 'a']);
    expect(results[0].score).toBeCloseTo(1);
  });
  it('groups adjacent moments without suppressing different videos', () => {
    expect(
      diversify(
        [match('a', 2, 0.9), match('b', 4, 0.8), match('c', 8, 0.7), match('d', 3, 0.6, 'two')],
        8,
        6,
      ).map((m) => m.id),
    ).toEqual(['a', 'c', 'd']);
  });
  it('rejects malformed and partially indexed vectors', () => {
    expect(() => cosine([1], [1, 2])).toThrow();
    expect(() => cosine([NaN], [1])).toThrow();
    expect(() => rankFrames([match('a', 0, 0)], [], [1], 'Film')).toThrow();
    expect(cosine([0, 0], [1, 0])).toBe(0);
  });
  it('uses deterministic timestamp ordering for ties', () => {
    expect(diversify([match('b', 20, 0.8), match('a', 0, 0.8)]).map((m) => m.id)).toEqual([
      'a',
      'b',
    ]);
  });
  it('formats bounded player times', () => {
    expect(clock(65.9)).toBe('01:05');
    expect(clock(-3)).toBe('00:00');
    expect(clock(Infinity)).toBe('00:00');
  });
});
