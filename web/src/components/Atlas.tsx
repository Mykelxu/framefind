import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Compass,
  LoaderCircle,
  Minus,
  Plus,
  RotateCcw,
  ScanSearch,
} from 'lucide-react';
import { getProjection } from '../api';
import { clock, type Frame, type Projection, type Video } from '../types';
import './atlas.css';

interface Props {
  video: Video;
  initialFrameId?: string;
  onOpen: (frame: Frame) => void;
  onSimilar: (frame: Frame) => void;
}

export function Atlas({ video, initialFrameId, onOpen, onSimilar }: Props) {
  const [projection, setProjection] = useState<Projection | null>(null);
  const [selectedId, setSelectedId] = useState(initialFrameId || '');
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let cancelled = false;
    setProjection(null);
    setError('');
    setZoom(1);
    setPan({ x: 0, y: 0 });
    getProjection(video.id)
      .then((value) => {
        if (cancelled) return;
        setProjection(value);
        setSelectedId((previous) =>
          value.points.some((p) => p.frameId === previous)
            ? previous
            : value.points[0]?.frameId || '',
        );
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [video.id]);
  const selected = projection?.points.find((point) => point.frameId === selectedId);
  const frame = selected
    ? {
        id: selected.frameId,
        videoId: video.id,
        timestamp: selected.timestamp,
        thumbnailUrl: selected.thumbnailUrl,
      }
    : undefined;
  function selectWithKey(event: React.KeyboardEvent<SVGGElement>, index: number) {
    if (!projection) return;
    let next = index;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown')
      next = (index + 1) % projection.points.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
      next = (index + projection.points.length - 1) % projection.points.length;
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setSelectedId(projection.points[index].frameId);
      return;
    } else return;
    event.preventDefault();
    const id = projection.points[next].frameId;
    setSelectedId(id);
    requestAnimationFrame(() =>
      svg.current?.querySelector<SVGGElement>(`[data-frame="${id}"]`)?.focus(),
    );
  }
  return (
    <section className="atlas-shell" aria-label="Visual frame atlas">
      <div className="atlas-intro">
        <div>
          <span className="atlas-live-mark" />
          <p>One video. A new point of view.</p>
        </div>
        <span>{projection?.points.length || video.frameCount} frames · Feature map</span>
      </div>
      <div className="atlas-layout">
        <div className="atlas-map-panel">
          <div className="atlas-map-heading">
            <span>
              <Compass size={14} />
              VISUAL ATLAS
            </span>
            <span>Drag to explore · Select to inspect</span>
          </div>
          {error ? (
            <p className="inline-error atlas-error" role="alert">
              {error}
            </p>
          ) : !projection ? (
            <div className="atlas-loading" role="status">
              <LoaderCircle className="spin" />
              Mapping your frames…
            </div>
          ) : (
            <svg
              ref={svg}
              className="atlas-map"
              viewBox="-500 -300 1000 600"
              role="group"
              aria-label="Frame features projected into two dimensions. Use arrow keys to inspect frames in timestamp order."
              onPointerDown={(event) => {
                if ((event.target as Element).closest('[data-frame]')) return;
                drag.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (!drag.current) return;
                const scale = 1000 / event.currentTarget.getBoundingClientRect().width;
                setPan({
                  x: drag.current.panX + (event.clientX - drag.current.x) * scale,
                  y: drag.current.panY + (event.clientY - drag.current.y) * scale,
                });
              }}
              onPointerUp={() => {
                drag.current = null;
              }}
              onPointerCancel={() => {
                drag.current = null;
              }}
            >
              <defs>
                <pattern id="atlas-dots" width="25" height="25" patternUnits="userSpaceOnUse">
                  <circle cx="1" cy="1" r=".8" fill="#486043" />
                </pattern>
              </defs>
              <rect
                x="-500"
                y="-300"
                width="1000"
                height="600"
                fill="url(#atlas-dots)"
                opacity=".4"
              />
              <path
                d="M-460 0H460M0-260V260"
                stroke="#3c5235"
                strokeWidth=".6"
                strokeDasharray="3 7"
                opacity=".5"
              />
              <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
                {[
                  ...projection.points.filter((point) => point.frameId !== selectedId),
                  ...projection.points.filter((point) => point.frameId === selectedId),
                ].map((point) => {
                  const originalIndex = projection.points.findIndex(
                    (p) => p.frameId === point.frameId,
                  );
                  const active = point.frameId === selectedId;
                  return (
                    <g
                      key={point.frameId}
                      data-frame={point.frameId}
                      role="button"
                      tabIndex={active ? 0 : -1}
                      aria-label={`Inspect frame at ${clock(point.timestamp)}`}
                      aria-pressed={active}
                      className={'atlas-node ' + (active ? 'selected' : '')}
                      transform={`translate(${point.x * 390} ${point.y * 225})`}
                      onClick={() => setSelectedId(point.frameId)}
                      onFocus={() => setSelectedId(point.frameId)}
                      onKeyDown={(event) => selectWithKey(event, originalIndex)}
                    >
                      <rect
                        className="atlas-node-hit"
                        x="-38"
                        y="-31"
                        width="76"
                        height="62"
                        fill="transparent"
                      />
                      <rect
                        className="atlas-node-border"
                        x="-36"
                        y="-22"
                        width="72"
                        height="44"
                        rx="4"
                      />
                      <image
                        href={point.thumbnailUrl}
                        x="-34"
                        y="-20"
                        width="68"
                        height="40"
                        preserveAspectRatio="xMidYMid slice"
                      />
                      {active && (
                        <>
                          <rect x="-24" y="26" width="48" height="18" rx="3" fill="#c6e8b5" />
                          <text
                            x="0"
                            y="38"
                            textAnchor="middle"
                            fill="#1d3415"
                            fontSize="10"
                            fontFamily="monospace"
                          >
                            {clock(point.timestamp)}
                          </text>
                        </>
                      )}
                    </g>
                  );
                })}
              </g>
              <text x="-475" y="-275" className="atlas-axis-label">
                FEATURE SPACE / 01
              </text>
              <text x="475" y="280" textAnchor="end" className="atlas-axis-label">
                CLIP · 2D PROJECTION
              </text>
            </svg>
          )}
          <div className="atlas-map-controls">
            <span>Similar features, closer together.</span>
            <div>
              <button
                onClick={() => setZoom((z) => Math.max(0.7, z - 0.25))}
                disabled={zoom <= 0.7}
                aria-label="Zoom out of atlas"
              >
                <Minus size={14} />
              </button>
              <span>{Math.round(zoom * 100)}%</span>
              <button
                onClick={() => setZoom((z) => Math.min(3, z + 0.25))}
                disabled={zoom >= 3}
                aria-label="Zoom into atlas"
              >
                <Plus size={14} />
              </button>
              <button
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                aria-label="Reset atlas view"
              >
                <RotateCcw size={13} />
              </button>
            </div>
          </div>
        </div>
        <aside className="atlas-inspector" aria-label="Selected atlas frame">
          <span className="eyebrow">A MOMENT IN FOCUS</span>
          <h2>{selected ? clock(selected.timestamp) : 'Choose a frame.'}</h2>
          {selected && frame && (
            <>
              <div className="atlas-selected-image">
                <img
                  src={selected.thumbnailUrl}
                  alt={`Selected video frame at ${clock(selected.timestamp)}`}
                />
                <span>{clock(selected.timestamp)}</span>
              </div>
              <h3>{video.title}</h3>
              <p>
                Look familiar? Open this moment in the player, or find other scenes with similar
                visual features.
              </p>
              <button className="primary-button" onClick={() => onOpen(frame)}>
                Open moment <ArrowUpRight size={15} />
              </button>
              <button className="atlas-similar" onClick={() => onSimilar(frame)}>
                <ScanSearch size={15} />
                Find similar scenes <ArrowRight size={14} />
              </button>
            </>
          )}
          <div className="atlas-note">
            <Compass size={16} />
            <p>
              This map compresses 512 features into two dimensions. Use it to explore; search
              compares the full vectors.
            </p>
            <span>
              {projection
                ? `${Math.round(projection.explainedVariance * 100)}% of feature variance represented`
                : 'Preparing a visual overview'}
            </span>
          </div>
        </aside>
      </div>
    </section>
  );
}
