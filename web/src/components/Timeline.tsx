import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { nearestFrame, spreadFrames } from '../media';
import { clock, type Frame, type SearchResponse } from '../types';

interface Props {
  frames: Frame[];
  duration: number;
  currentTime: number;
  result: SearchResponse | null;
  onSeek: (timestamp: number) => void;
}

export function Timeline({ frames, duration, currentTime, result, onSeek }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const preview = hover === null ? undefined : nearestFrame(frames, (hover / 100) * duration);
  const minimum = result ? Math.min(...result.timeline.map((point) => point.score)) : 0;
  const maximum = result ? Math.max(...result.timeline.map((point) => point.score)) : 1;
  return (
    <section className="timeline-panel" aria-label="Frame timeline">
      <div className="timeline-heading">
        <span>FRAME TIMELINE</span>
        <span>
          Click a frame to jump in <ArrowRight size={12} />
        </span>
      </div>
      <div className="filmstrip">
        {spreadFrames(frames).map((frame) => (
          <button
            key={frame.id}
            onClick={() => onSeek(frame.timestamp)}
            title={`Jump to ${clock(frame.timestamp)}`}
            aria-label={`Jump to ${clock(frame.timestamp)}`}
          >
            <img src={frame.thumbnailUrl} alt="" loading="lazy" />
            <span>{clock(frame.timestamp)}</span>
          </button>
        ))}
      </div>
      <div
        className="scrubber"
        onPointerLeave={() => setHover(null)}
        onPointerMove={(event) => {
          if (event.pointerType === 'touch') return;
          const bounds = event.currentTarget.getBoundingClientRect();
          setHover(
            Math.max(0, Math.min(100, ((event.clientX - bounds.left) / bounds.width) * 100)),
          );
        }}
      >
        <div
          className="scrubber-fill"
          style={{ width: `${duration ? (currentTime / duration) * 100 : 0}%` }}
        />
        <input
          type="range"
          min="0"
          max={duration}
          step="0.1"
          value={currentTime}
          aria-label="Video timeline"
          aria-valuetext={`${clock(currentTime)} of ${clock(duration)}`}
          onChange={(event) => onSeek(Number(event.target.value))}
        />
        {preview && (
          <div
            className="scrub-preview"
            style={{ left: `clamp(75px, ${hover}%, calc(100% - 75px))` }}
            aria-hidden="true"
          >
            <img src={preview.thumbnailUrl} alt="" />
            <span>Sample · {clock(preview.timestamp)}</span>
          </div>
        )}
      </div>
      <div className="timeline-ticks">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <span key={t}>{clock(duration * t)}</span>
        ))}
      </div>
      {result && (
        <div className="match-map">
          <span>SIMILARITY</span>
          <div>
            {result.timeline.map((point) => (
              <button
                key={point.frameId}
                className={
                  result.matches.some((match) => match.id === point.frameId) ? 'has-match' : ''
                }
                tabIndex={-1}
                onClick={() => onSeek(point.timestamp)}
                aria-label={`Similarity at ${clock(point.timestamp)}: ${point.score.toFixed(3)}`}
                title={`${clock(point.timestamp)} · cosine ${point.score.toFixed(3)}`}
              >
                <i
                  style={{
                    height: `${12 + (88 * (point.score - minimum)) / Math.max(0.001, maximum - minimum)}%`,
                  }}
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
