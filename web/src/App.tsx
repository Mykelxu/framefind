import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  Check,
  Compass,
  ChevronLeft,
  Film,
  FolderOpen,
  Frame as FrameIcon,
  Grid2X2,
  HelpCircle,
  Layers3,
  LoaderCircle,
  Maximize2,
  Pause,
  Play,
  Plus,
  Search,
  ScanSearch,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  getFrames,
  listVideos,
  liveMode,
  manifest,
  retryVideo,
  search,
  searchFrame,
  searchClips,
  searchLibrary,
  searchLibraryFrame,
  upload,
} from './api';
import { clock, type Frame, type Match, type SearchResponse, type Video } from './types';
import './style.css';
import { Timeline } from './components/Timeline';
import { Atlas } from './components/Atlas';
import { nearestFrame } from './media';

type View = 'workspace' | 'library' | 'saved' | 'atlas';
type Saved = Match & { savedAt: number };
const savedKey = 'framefind:saved:v1:' + (liveMode ? 'live' : 'sample');
const suggestions = ['a white rabbit', 'a butterfly', 'a forest with trees', 'a squirrel'];

function loadSaved(): Saved[] {
  try {
    const value = JSON.parse(localStorage.getItem(savedKey) || '[]');
    return Array.isArray(value)
      ? value.filter((s) => typeof s.id === 'string' && Number.isFinite(s.timestamp))
      : [];
  } catch {
    return [];
  }
}

function Modal({
  title,
  onClose,
  children,
  busy = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    ref.current?.showModal();
    return () => {
      ref.current?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onClose();
      }}
      aria-labelledby="modal-title"
    >
      <div className="modal-heading">
        <h2 id="modal-title">{title}</h2>
        <button className="icon-button" onClick={onClose} disabled={busy} aria-label="Close dialog">
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function App() {
  const [videos, setVideos] = useState<Video[]>([]);
  const [activeId, setActiveId] = useState('');
  const [frames, setFrames] = useState<Frame[]>([]);
  const [view, setView] = useState<View>('workspace');
  const [query, setQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'scene' | 'clip'>('scene');
  const [searchScope, setSearchScope] = useState<'video' | 'library'>('video');
  const [resultFilter, setResultFilter] = useState('');
  const clipEnd = useRef<number | null>(null);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [saved, setSaved] = useState<Saved[]>(loadSaved);
  const [modal, setModal] = useState<'upload' | 'about' | 'keys' | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStage, setUploadStage] = useState('checking');
  const [canResume, setCanResume] = useState(false);
  const uploadAbort = useRef<AbortController | null>(null);
  const uploadFile = useRef<File | null>(null);
  const [uploadError, setUploadError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState('');
  const [sampleQueries, setSampleQueries] = useState<string[]>(suggestions);
  const player = useRef<HTMLVideoElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchAbort = useRef<AbortController | null>(null);
  const searchSerial = useRef(0);
  const pendingSeek = useRef<{ videoId: string; timestamp: number } | null>(null);
  const active = videos.find((v) => v.id === activeId);

  const refresh = useCallback(async () => {
    const data = await listVideos();
    setVideos(data);
    setActiveId((id) => (data.some((v) => v.id === id) ? id : data[0]?.id || ''));
    setReady(true);
  }, []);
  useEffect(() => {
    refresh().catch((e) => {
      setError(e.message);
      setReady(true);
    });
    if (!liveMode)
      manifest()
        .then((m) => setSampleQueries(m.queries.map((q) => q.text)))
        .catch(() => {});
  }, [refresh]);
  useEffect(() => {
    if (!liveMode || !videos.some((v) => !['READY', 'FAILED'].includes(v.status))) return;
    const timer = setInterval(() => {
      refresh().catch((e) => setError(e.message));
    }, 1600);
    return () => clearInterval(timer);
  }, [videos, refresh]);
  useEffect(() => {
    // Media selection is independent of search: library results survive opening
    // another source video. Explicit navigation invalidates in-flight searches.
    clipEnd.current = null;
    setCurrentTime(0);
    setPlaying(false);
    setFrames([]);
    if (activeId && active?.status === 'READY') {
      let cancelled = false;
      getFrames(activeId)
        .then((data) => {
          if (!cancelled) setFrames(data);
        })
        .catch((e) => {
          if (!cancelled) setError(e.message);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [activeId, active?.status]);
  useEffect(() => {
    try {
      localStorage.setItem(savedKey, JSON.stringify(saved));
    } catch {}
  }, [saved]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 2400);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => () => searchAbort.current?.abort(), []);

  function seek(timestamp: number) {
    clipEnd.current = null;
    if (!player.current) return;
    const next = Math.max(0, Math.min(active?.duration || 0, timestamp));
    player.current.currentTime = next;
    setCurrentTime(next);
  }
  function playMatch(match: Match) {
    if (match.videoId !== activeId) {
      pendingSeek.current = { videoId: match.videoId, timestamp: match.timestamp };
      setActiveId(match.videoId);
      setView('workspace');
      return;
    }
    seek(match.timestamp);
    if (match.endTimestamp !== undefined && player.current) {
      clipEnd.current = match.endTimestamp;
      player.current.play().catch(() => setError('Press play to preview this clip.'));
    }
  }
  function togglePlayback() {
    if (!player.current) return;
    if (player.current.paused)
      player.current
        .play()
        .catch(() => setError('Playback could not start. Try selecting play again.'));
    else player.current.pause();
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        modal ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLButtonElement
      )
        return;
      if (e.key === '/') {
        e.preventDefault();
        setView('workspace');
        requestAnimationFrame(() => searchInput.current?.focus());
      }
      if (e.key === '?') setModal('keys');
      if (view === 'workspace' && active?.status === 'READY') {
        if (e.code === 'Space') {
          e.preventDefault();
          togglePlayback();
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          seek((player.current?.currentTime || 0) + 5);
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          seek((player.current?.currentTime || 0) - 5);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [modal, view, active?.duration, active?.status]);

  function invalidateSearch() {
    searchAbort.current?.abort();
    searchSerial.current++;
    setResult(null);
    setResultFilter('');
    setSearching(false);
    setError('');
  }
  function selectVideo(id: string) {
    if (id !== activeId) invalidateSearch();
    pendingSeek.current = null;
    setActiveId(id);
    setView('workspace');
  }
  function changeScope(scope: 'video' | 'library') {
    invalidateSearch();
    setSearchScope(scope);
    if (scope === 'library') setSearchMode('scene');
  }
  const readyVideos = videos.filter((video) => video.status === 'READY');
  const canSearch = searchScope === 'library' ? readyVideos.length > 0 : active?.status === 'READY';

  async function runSearch(text: string) {
    if (!text.trim() || !canSearch) return;
    searchAbort.current?.abort();
    const controller = new AbortController();
    searchAbort.current = controller;
    const serial = ++searchSerial.current;
    setQuery(text);
    setSearching(true);
    setResult(null);
    setError('');
    setView('workspace');
    setResultFilter('');
    try {
      const data =
        searchScope === 'library'
          ? await searchLibrary(text.trim(), controller.signal)
          : await (searchMode === 'clip' ? searchClips : search)(
              text.trim(),
              active!.id,
              controller.signal,
            );
      if (serial !== searchSerial.current) return;
      setResult(data);
      if (data.matches[0]) playMatch(data.matches[0]);
    } catch (e) {
      if (serial === searchSerial.current && e instanceof Error && e.name !== 'AbortError')
        setError(e.message);
    } finally {
      if (serial === searchSerial.current) setSearching(false);
    }
  }

  async function findSimilar(frame: Frame) {
    setActiveId(frame.videoId);
    setView('workspace');
    setSearchMode('scene');
    setResultFilter('');
    searchAbort.current?.abort();
    const controller = new AbortController();
    searchAbort.current = controller;
    const serial = ++searchSerial.current;
    setQuery('');
    setSearching(true);
    setResult(null);
    setError('');
    try {
      const data = await (searchScope === 'library' ? searchLibraryFrame : searchFrame)(
        frame,
        controller.signal,
      );
      if (serial !== searchSerial.current) return;
      setResult(data);
      if (data.matches[0]) playMatch(data.matches[0]);
    } catch (e) {
      if (serial === searchSerial.current && e instanceof Error && e.name !== 'AbortError')
        setError(e.message);
    } finally {
      if (serial === searchSerial.current) setSearching(false);
    }
  }
  function toggleSaved(frame: Frame | Match) {
    if (!active) return;
    setSaved((previous) =>
      previous.some((s) => s.id === frame.id)
        ? previous.filter((s) => s.id !== frame.id)
        : [
            ...previous,
            {
              ...frame,
              score: 'score' in frame ? frame.score : 0,
              title: 'title' in frame ? frame.title : active.title,
              savedAt: Date.now(),
            },
          ],
    );
  }
  function openMoment(frame: Frame) {
    if (frame.videoId !== activeId) invalidateSearch();
    pendingSeek.current = { videoId: frame.videoId, timestamp: frame.timestamp };
    setActiveId(frame.videoId);
    setView('workspace');
    if (frame.videoId === activeId) restoreSeek();
  }
  function restoreSeek() {
    if (
      pendingSeek.current?.videoId === activeId &&
      player.current &&
      player.current.dataset.videoId === activeId &&
      player.current.readyState >= 1
    ) {
      seek(pendingSeek.current.timestamp);
      pendingSeek.current = null;
    }
  }
  useEffect(restoreSeek, [activeId, view]);
  async function handleUpload(file?: File) {
    if (!file || uploading) return;
    if (file.size > 100 * 1024 * 1024) {
      setUploadError('Choose a video smaller than 100 MB.');
      return;
    }
    if (!/\.(mp4|mov|webm|mkv)$/i.test(file.name)) {
      setUploadError('Choose an MP4, MOV, WebM, or MKV video.');
      return;
    }
    uploadFile.current = file;
    const controller = new AbortController();
    uploadAbort.current = controller;
    setUploading(true);
    setCanResume(false);
    setUploadStage('checking');
    setUploadError('');
    setUploadProgress(0);
    try {
      const video = await upload(file, setUploadProgress, controller.signal, setUploadStage);
      await refresh().catch(() =>
        setVideos((previous) => [video, ...previous.filter((v) => v.id !== video.id)]),
      );
      uploadFile.current = null;
      selectVideo(video.id);
      setModal(null);
    } catch (e) {
      setCanResume(true);
      setUploadError(
        e instanceof Error && e.name === 'AbortError'
          ? 'Upload paused. Resume here, or select the same file after refreshing.'
          : e instanceof Error
            ? e.message
            : 'Upload failed.',
      );
    } finally {
      setUploading(false);
    }
  }
  const nearest = nearestFrame(frames, currentTime);
  const selectedMatch = result?.matches.find(
    (m) => m.videoId === activeId && Math.abs(m.timestamp - currentTime) < 3,
  );
  const visibleMatches =
    result?.matches.filter((m) => !resultFilter || m.videoId === resultFilter) || [];
  const activeTimeline = result
    ? {
        ...result,
        timeline: result.timeline.filter((point) => !point.videoId || point.videoId === activeId),
        matches: result.matches.filter((m) => m.videoId === activeId),
      }
    : null;
  const currentSaved = nearest && saved.some((s) => s.id === nearest.id);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          href="#"
          className="brand"
          onClick={(e) => {
            e.preventDefault();
            setView('workspace');
          }}
        >
          <span className="brand-icon">
            <FrameIcon size={22} />
            <i />
          </span>
          splice<span className="brand-dot">.</span>
        </a>
        <div className="workspace-label">
          <span className="avatar">MX</span>
          <div>
            Michael’s workspace<small>Personal library</small>
          </div>
          <span className="workspace-status" title="Workspace available" />
        </div>
        <span className="nav-label">WORKSPACE</span>
        <nav aria-label="Workspace navigation">
          <button
            className={view === 'workspace' ? 'active' : ''}
            aria-current={view === 'workspace' ? 'page' : undefined}
            onClick={() => setView('workspace')}
          >
            <Search size={17} />
            Search studio<span className="key-hint">/</span>
          </button>
          <button
            className={view === 'library' ? 'active' : ''}
            aria-current={view === 'library' ? 'page' : undefined}
            onClick={() => setView('library')}
          >
            <Grid2X2 size={17} />
            Video library<span className="nav-count">{videos.length}</span>
          </button>
          <button
            className={view === 'saved' ? 'active' : ''}
            aria-current={view === 'saved' ? 'page' : undefined}
            onClick={() => setView('saved')}
          >
            <Bookmark size={17} />
            Saved moments<span className="nav-count">{saved.length}</span>
          </button>
          <button
            className={view === 'atlas' ? 'active' : ''}
            aria-current={view === 'atlas' ? 'page' : undefined}
            onClick={() => setView('atlas')}
          >
            <Compass size={17} />
            Visual atlas
          </button>
        </nav>
        <div className="sidebar-section">
          <span className="nav-label">YOUR VIDEOS</span>
          <button
            className="tiny-button"
            aria-label="Add a video"
            onClick={() => setModal('upload')}
          >
            <Plus size={15} />
          </button>
        </div>
        <div className="sidebar-videos">
          {videos.map((v) => (
            <button
              key={v.id}
              className={'sidebar-video ' + (v.id === activeId ? 'selected' : '')}
              onClick={() => {
                selectVideo(v.id);
              }}
            >
              <span className="mini-poster">
                {v.posterUrl ? <img src={v.posterUrl} alt="" /> : <Film size={16} />}
              </span>
              <span>
                {v.title}
                <small>
                  {v.status === 'READY'
                    ? `${clock(v.duration)} · ${v.frameCount} frames`
                    : v.status.toLowerCase()}
                </small>
              </span>
            </button>
          ))}
        </div>
        <div className="sidebar-bottom">
          <div className="index-note">
            <span className="small-orbit">
              <Layers3 size={18} />
            </span>
            <strong>Look beyond filenames.</strong>
            <p>Find a scene by what’s in it.</p>
            <button onClick={() => setModal('about')}>
              How it works <ArrowUpRight size={13} />
            </button>
          </div>
          <button className="help-button" onClick={() => setModal('keys')}>
            <HelpCircle size={16} />
            Keyboard shortcuts<span>?</span>
          </button>
          <a
            className="source-link"
            href="https://github.com/Mykelxu/framefind"
            target="_blank"
            rel="noreferrer"
          >
            Built by Michael Xu <ArrowUpRight size={12} />
          </a>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumbs">
            <FolderOpen size={15} />
            <span>Workspace</span>
            <span>/</span>
            <strong>
              {view === 'workspace'
                ? 'Search studio'
                : view === 'library'
                  ? 'Video library'
                  : view === 'atlas'
                    ? 'Visual atlas'
                    : 'Saved moments'}
            </strong>
          </div>
          <button className="mode-badge" onClick={() => setModal('about')}>
            <i />
            {liveMode ? 'Connected to local API' : 'Interactive sample'}
            <HelpCircle size={12} />
          </button>
        </header>
        <main>
          <div className="page-heading">
            <div>
              <p className="eyebrow">
                {view === 'workspace'
                  ? 'LESS SCRUBBING. MORE FINDING.'
                  : view === 'library'
                    ? 'YOUR FOOTAGE, IN FOCUS.'
                    : view === 'atlas'
                      ? 'EVERY SCENE. IN CONTEXT.'
                      : 'THE MOMENTS WORTH KEEPING.'}
              </p>
              <h1>
                {view === 'workspace'
                  ? 'Find your moment.'
                  : view === 'library'
                    ? 'The video library.'
                    : view === 'atlas'
                      ? 'See the bigger picture.'
                      : 'Right where you left it.'}
              </h1>
            </div>
            <button
              className="primary-button"
              onClick={() => {
                setUploadError('');
                setModal('upload');
              }}
            >
              <Plus size={17} />
              Add video
            </button>
          </div>
          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button
                className="tiny-button"
                onClick={() => setError('')}
                aria-label="Dismiss error"
              >
                <X size={16} />
              </button>
            </div>
          )}
          {!ready && (
            <div className="loading-state">
              <LoaderCircle className="spin" />
              Opening the studio…
            </div>
          )}
          {ready && view === 'workspace' && (
            <>
              <form
                className={'search-box ' + (searching ? 'is-searching' : '')}
                onSubmit={(e) => {
                  e.preventDefault();
                  runSearch(query);
                }}
              >
                <Search size={21} />
                <input
                  ref={searchInput}
                  aria-label="Describe a moment to find"
                  aria-describedby={liveMode ? undefined : 'sample-search-note'}
                  placeholder={
                    liveMode
                      ? 'Describe what you’re looking for…'
                      : 'Try “a white rabbit” or choose a search below…'
                  }
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  maxLength={300}
                />
                <button
                  aria-label={searchScope === 'library' ? 'Search library' : 'Search video'}
                  disabled={searching || !query.trim() || !canSearch}
                >
                  {searching ? (
                    <LoaderCircle className="spin" size={19} />
                  ) : (
                    <ArrowRight size={19} />
                  )}
                </button>
              </form>
              {liveMode && (
                <div className="search-scope-row">
                  <div className="search-scope" role="group" aria-label="Search scope">
                    <button
                      aria-pressed={searchScope === 'video'}
                      onClick={() => changeScope('video')}
                    >
                      <Film size={14} /> This video
                    </button>
                    <button
                      aria-pressed={searchScope === 'library'}
                      onClick={() => changeScope('library')}
                    >
                      <Layers3 size={14} /> Whole library <span>{readyVideos.length}</span>
                    </button>
                  </div>
                  <span className="scope-hint">
                    {searchScope === 'library'
                      ? 'One search. Every indexed video.'
                      : 'Find moments in the current video.'}
                  </span>
                </div>
              )}
              {liveMode && searchScope === 'video' && (
                <div className="search-modes" role="group" aria-label="Search mode">
                  <button
                    aria-pressed={searchMode === 'scene'}
                    disabled={searching}
                    onClick={() => setSearchMode('scene')}
                  >
                    Scenes
                  </button>
                  <button
                    aria-pressed={searchMode === 'clip'}
                    disabled={searching}
                    onClick={() => setSearchMode('clip')}
                  >
                    Actions &amp; clips
                  </button>
                  <span>
                    {searchMode === 'clip'
                      ? 'Search across motion. The first search prepares this video.'
                      : 'Find objects, settings, and visual details.'}
                  </span>
                </div>
              )}
              {!liveMode && (
                <p id="sample-search-note" className="sample-search-note">
                  Sample mode supports the searches below. Custom descriptions and your own videos
                  need the full app running locally.
                </p>
              )}
              <div className="suggestion-row">
                <span>{liveMode ? 'Try searching' : 'Sample searches'}</span>
                {(liveMode ? suggestions : sampleQueries).slice(0, 6).map((text) => (
                  <button
                    key={text}
                    onClick={() => runSearch(text)}
                    disabled={searching || !canSearch}
                  >
                    <Sparkles size={11} />
                    {text}
                  </button>
                ))}
              </div>
              {active ? (
                active.status === 'READY' ? (
                  <div className="studio-grid">
                    <section className="player-panel" aria-label="Video preview">
                      <div className="panel-heading">
                        <span>
                          <i className="live-dot" />
                          PREVIEW
                        </span>
                        <span className="resolution">
                          {active.width} × {active.height}
                          <span> / </span>
                          {clock(active.duration)}
                        </span>
                      </div>
                      <div className="video-stage">
                        <video
                          key={active.id}
                          data-video-id={active.id}
                          ref={player}
                          src={active.mediaUrl}
                          poster={active.posterUrl}
                          muted={muted}
                          playsInline
                          preload="metadata"
                          onLoadedMetadata={restoreSeek}
                          onTimeUpdate={(e) => {
                            const video = e.currentTarget;
                            if (clipEnd.current !== null && video.currentTime >= clipEnd.current) {
                              video.pause();
                              video.currentTime = clipEnd.current;
                              clipEnd.current = null;
                            }
                            setCurrentTime(video.currentTime);
                          }}
                          onPlay={() => setPlaying(true)}
                          onPause={() => setPlaying(false)}
                          onEnded={() => setPlaying(false)}
                          onError={() =>
                            setError(
                              'The video could not be loaded. Refresh the page or select another video.',
                            )
                          }
                          onClick={togglePlayback}
                        />
                        {!playing && (
                          <button
                            className="center-play"
                            onClick={togglePlayback}
                            aria-label="Play video"
                          >
                            <Play size={27} fill="currentColor" strokeWidth={1} />
                          </button>
                        )}
                        <span className="stage-timecode">
                          {clock(currentTime)}
                          <span> / {clock(active.duration)}</span>
                        </span>
                        {selectedMatch && (
                          <span className="match-label">
                            <Sparkles size={12} />
                            Search match
                          </span>
                        )}
                      </div>
                      <div className="transport">
                        <button
                          className="icon-button"
                          onClick={togglePlayback}
                          aria-label={playing ? 'Pause video' : 'Play video'}
                        >
                          {playing ? (
                            <Pause size={18} fill="currentColor" />
                          ) : (
                            <Play size={18} fill="currentColor" />
                          )}
                        </button>
                        <button
                          className="icon-button skip-button"
                          onClick={() => seek(currentTime - 5)}
                          aria-label="Back 5 seconds"
                        >
                          <ChevronLeft size={17} />
                        </button>
                        <span className="transport-time">
                          {clock(currentTime)}
                          <span> / {clock(active.duration)}</span>
                        </span>
                        <div className="transport-spacer" />
                        <button
                          className="similar-button"
                          onClick={() => nearest && findSimilar(nearest)}
                          disabled={!nearest || searching}
                          aria-label="Find scenes similar to the current frame"
                          title="Find similar scenes"
                        >
                          <ScanSearch size={15} />
                          <span>Find similar</span>
                        </button>
                        <button
                          className="icon-button"
                          onClick={() => setMuted(!muted)}
                          aria-label={muted ? 'Unmute video' : 'Mute video'}
                        >
                          {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
                        </button>
                        <button
                          className={'icon-button ' + (currentSaved ? 'bookmarked' : '')}
                          onClick={() => nearest && toggleSaved(nearest)}
                          disabled={!nearest}
                          aria-label={currentSaved ? 'Remove saved moment' : 'Save current moment'}
                        >
                          <Bookmark size={16} fill={currentSaved ? 'currentColor' : 'none'} />
                        </button>
                        <button
                          className="icon-button"
                          aria-label="Fullscreen video"
                          onClick={() =>
                            player.current
                              ?.requestFullscreen()
                              .catch(() => setNotice('Fullscreen is unavailable in this browser.'))
                          }
                        >
                          <Maximize2 size={16} />
                        </button>
                      </div>
                      <div className="video-caption">
                        <div>
                          <h2>{active.title}</h2>
                          <p>
                            {liveMode
                              ? 'Your video library'
                              : 'Blender Foundation · Open movie sample'}
                          </p>
                        </div>
                        <span className="indexed-badge">
                          <Check size={12} />
                          {active.frameCount} frames indexed
                        </span>
                      </div>
                      <Timeline
                        frames={frames}
                        duration={active.duration}
                        currentTime={currentTime}
                        result={activeTimeline}
                        onSeek={seek}
                      />
                    </section>
                    <aside className="results-panel" aria-label="Search results">
                      <div className="results-heading">
                        <div>
                          <span className="eyebrow">
                            {result
                              ? result.kind === 'frame'
                                ? 'VISUAL SEARCH'
                                : 'MOMENTS, FOUND.'
                              : 'A LITTLE LESS SEEKING.'}
                          </span>
                          <h2>
                            {result?.scope === 'library'
                              ? 'Across your library'
                              : result
                                ? 'Matching moments'
                                : 'Start with a scene.'}
                          </h2>
                        </div>
                        {result && (
                          <span
                            className="result-count"
                            role="status"
                            aria-label={`${result.matches.length} matching moments`}
                          >
                            {result.matches.length}
                          </span>
                        )}
                      </div>
                      {searching ? (
                        <div className="results-loading">
                          <span className="search-orbit">
                            <Search size={23} />
                          </span>
                          <h3>Looking for your moment.</h3>
                          <p>
                            {searchMode === 'clip'
                              ? 'Comparing your words with short video clips. Preparing a new video can take a few minutes.'
                              : 'Comparing your words with the frame index.'}
                          </p>
                          <div className="skeleton" />
                          <div className="skeleton" />
                        </div>
                      ) : result ? (
                        <>
                          <p className="result-query">{result.query}</p>
                          <div className="result-meta">
                            <span>
                              {result.scope === 'library'
                                ? `${result.searchedVideos} videos ? ${result.searchedFrames} frames`
                                : result.kind === 'clip'
                                  ? `${result.searchedClips} clips searched`
                                  : `${result.searchedFrames} frames searched`}
                            </span>
                            <span>{Math.max(1, Math.round(result.elapsedMs))} ms</span>
                          </div>
                          {result.scope === 'library' &&
                            result.videos &&
                            result.videos.length > 0 && (
                              <div
                                className="result-filters"
                                role="group"
                                aria-label="Filter results by video"
                              >
                                <button
                                  aria-pressed={!resultFilter}
                                  onClick={() => setResultFilter('')}
                                >
                                  All videos
                                </button>
                                {result.videos
                                  .filter((v) => v.returnedMatches > 0)
                                  .map((video) => (
                                    <button
                                      key={video.videoId}
                                      title={video.title}
                                      aria-pressed={resultFilter === video.videoId}
                                      onClick={() => setResultFilter(video.videoId)}
                                    >
                                      {video.title} <span>{video.returnedMatches}</span>
                                    </button>
                                  ))}
                              </div>
                            )}
                          {result.matches.length === 0 && (
                            <div className="no-similar">
                              <ScanSearch size={26} />
                              <h3>
                                {result.scope === 'library'
                                  ? 'No indexed footage yet.'
                                  : 'A little more footage?'}
                              </h3>
                              <p>
                                {result.scope === 'library'
                                  ? 'Add a video and wait for indexing to finish, then search again.'
                                  : 'Similar-scene search looks at least six seconds away. Try a longer clip or a different frame.'}
                              </p>
                            </div>
                          )}
                          <div className="result-list">
                            {visibleMatches.map((match, i) => (
                              <article
                                className={
                                  'result-card ' +
                                  (match.videoId === activeId &&
                                  Math.abs(match.timestamp - currentTime) < 3
                                    ? 'current'
                                    : '')
                                }
                                key={match.id}
                              >
                                <button
                                  className="result-image"
                                  onClick={() => playMatch(match)}
                                  aria-label={`View match ${i + 1} in ${match.title} at ${clock(match.timestamp)}`}
                                >
                                  <img
                                    src={match.thumbnailUrl}
                                    alt={`Video frame at ${clock(match.timestamp)}`}
                                  />
                                  <span className="result-rank">
                                    {String(i + 1).padStart(2, '0')}
                                  </span>
                                  <span className="result-timestamp">
                                    {clock(match.timestamp)}
                                    {match.endTimestamp !== undefined
                                      ? ` – ${clock(match.endTimestamp)}`
                                      : ''}
                                  </span>
                                  <span className="result-play">
                                    <Play size={17} fill="currentColor" />
                                  </span>
                                </button>
                                <div className="result-details">
                                  <button onClick={() => playMatch(match)}>
                                    <strong>
                                      {result.scope === 'library'
                                        ? match.title
                                        : i === 0
                                          ? 'Closest match'
                                          : `Moment ${String(i + 1).padStart(2, '0')}`}
                                    </strong>
                                    <span>Cosine similarity · {match.score.toFixed(3)}</span>
                                  </button>
                                  <button
                                    className={
                                      'icon-button ' +
                                      (saved.some((s) => s.id === match.id) ? 'bookmarked' : '')
                                    }
                                    aria-label={
                                      saved.some((s) => s.id === match.id)
                                        ? `Unsave ${clock(match.timestamp)}`
                                        : `Save ${clock(match.timestamp)}`
                                    }
                                    onClick={() => toggleSaved(match)}
                                  >
                                    <Bookmark
                                      size={15}
                                      fill={
                                        saved.some((s) => s.id === match.id)
                                          ? 'currentColor'
                                          : 'none'
                                      }
                                    />
                                  </button>
                                </div>
                              </article>
                            ))}
                          </div>
                          <p className="result-footnote">
                            {result.scope === 'library'
                              ? 'Up to three distinct moments per video. Ranked by visual similarity, not confidence; unrelated queries can still return results.'
                              : 'Ranked by visual similarity. Nearby frames are grouped to show distinct moments.'}
                          </p>
                        </>
                      ) : (
                        <div className="result-empty">
                          <div className="frame-illustration">
                            <div />
                            <div />
                            <div />
                            <Search size={27} />
                          </div>
                          <h3>
                            You remember the scene.
                            <br />
                            We’ll find the frame.
                          </h3>
                          <p>
                            Describe an object, a place, or a color. Your results will take you
                            right there.
                          </p>
                          <div className="example-search">
                            <span>FOR EXAMPLE</span>
                            <button onClick={() => runSearch('a butterfly')}>
                              “a butterfly” <ArrowUpRight size={14} />
                            </button>
                          </div>
                          <div className="empty-steps">
                            <span>
                              <i>01</i>Describe a scene
                            </span>
                            <span>
                              <i>02</i>Explore the matches
                            </span>
                            <span>
                              <i>03</i>Jump to the moment
                            </span>
                          </div>
                        </div>
                      )}
                    </aside>
                  </div>
                ) : (
                  <section className="indexing-panel">
                    <div className="indexing-visual">
                      <Film size={52} />
                      {active.status !== 'FAILED' && <span />}
                    </div>
                    <span className="eyebrow">
                      {active.status === 'FAILED'
                        ? 'INDEXING INTERRUPTED'
                        : 'BRINGING YOUR VIDEO INTO FOCUS'}
                    </span>
                    <h2>
                      {active.status === 'FAILED'
                        ? 'This video needs another try.'
                        : active.status === 'QUEUED'
                          ? 'Your video is in the queue.'
                          : active.status === 'EXTRACTING'
                            ? 'Finding the frames.'
                            : 'Connecting images with words.'}
                    </h2>
                    <p>
                      {active.error ||
                        'You can leave this page. Indexing continues in the background.'}
                    </p>
                    <progress value={active.progress} max="100" aria-label="Indexing progress" />
                    <div className="indexing-stages">
                      {['Upload', 'Extract', 'Embed', 'Ready'].map((s, i) => (
                        <span key={s} className={active.progress >= i * 33 ? 'done' : ''}>
                          <i>{active.progress >= (i + 1) * 25 ? <Check size={11} /> : i + 1}</i>
                          {s}
                        </span>
                      ))}
                    </div>
                    {active.status === 'FAILED' && (
                      <button
                        className="primary-button"
                        onClick={() =>
                          retryVideo(active.id)
                            .then(refresh)
                            .catch((e) => setError(e.message))
                        }
                      >
                        Retry indexing <ArrowRight size={15} />
                      </button>
                    )}
                  </section>
                )
              ) : (
                <section className="no-videos">
                  <Film size={46} />
                  <h2>A new perspective starts here.</h2>
                  <p>Add a short video to begin searching its scenes.</p>
                  <button className="primary-button" onClick={() => setModal('upload')}>
                    Add your first video <Plus size={16} />
                  </button>
                </section>
              )}
            </>
          )}
          {ready &&
            view === 'atlas' &&
            (active?.status === 'READY' ? (
              <Atlas
                video={active}
                initialFrameId={nearest?.id}
                onOpen={openMoment}
                onSimilar={findSimilar}
              />
            ) : (
              <section className="no-videos">
                <Compass size={40} />
                <h2>A new way to see your footage.</h2>
                <p>Index a video to explore its visual features.</p>
                <button className="subtle-button" onClick={() => setView('workspace')}>
                  Back to the studio <ArrowRight size={15} />
                </button>
              </section>
            ))}
          {ready && view === 'library' && (
            <>
              <div className="collection-heading">
                <span>
                  {videos.length} video{videos.length !== 1 ? 's' : ''}
                </span>
                <span>Organized by most recent</span>
              </div>
              <div className="library-grid">
                {videos.map((video) => (
                  <button
                    className="library-card"
                    key={video.id}
                    onClick={() => {
                      selectVideo(video.id);
                    }}
                  >
                    <div className="library-poster">
                      {video.posterUrl ? (
                        <img src={video.posterUrl} alt={video.title} />
                      ) : (
                        <Film size={36} />
                      )}
                      <span>{clock(video.duration)}</span>
                      <span className="library-open">
                        <ArrowUpRight size={24} />
                      </span>
                    </div>
                    <div className="library-card-info">
                      <h2>{video.title}</h2>
                      <p>
                        {video.status === 'READY'
                          ? `${video.frameCount} searchable frames`
                          : video.status.toLowerCase()}
                        <span className="status-pill">
                          {video.status === 'READY' ? 'Indexed' : video.status.toLowerCase()}
                        </span>
                      </p>
                    </div>
                  </button>
                ))}
                <button className="add-card" onClick={() => setModal('upload')}>
                  <span>
                    <Plus size={23} />
                  </span>
                  <h2>Make room for more.</h2>
                  <p>Add another video to your library.</p>
                </button>
              </div>
            </>
          )}
          {ready && view === 'saved' && (
            <>
              <div className="collection-heading">
                <span>
                  {saved.length} saved moment{saved.length !== 1 ? 's' : ''}
                </span>
                <span>Saved in this browser</span>
              </div>
              {saved.length ? (
                <div className="saved-grid">
                  {[...saved]
                    .sort((a, b) => b.savedAt - a.savedAt)
                    .map((moment) => (
                      <article className="saved-card" key={moment.id}>
                        <button className="saved-image" onClick={() => openMoment(moment)}>
                          <img
                            src={moment.thumbnailUrl}
                            alt={`Saved frame at ${clock(moment.timestamp)}`}
                          />
                          <span>
                            <Play size={14} />
                            {clock(moment.timestamp)}
                          </span>
                        </button>
                        <div>
                          <button className="saved-title" onClick={() => openMoment(moment)}>
                            {moment.title}
                          </button>
                          <button
                            className="icon-button bookmarked"
                            aria-label={`Remove saved moment at ${clock(moment.timestamp)}`}
                            onClick={() =>
                              setSaved((items) => items.filter((s) => s.id !== moment.id))
                            }
                          >
                            <Bookmark size={16} fill="currentColor" />
                          </button>
                        </div>
                      </article>
                    ))}
                </div>
              ) : (
                <div className="no-videos">
                  <Bookmark size={40} />
                  <h2>Keep a good moment close.</h2>
                  <p>Save a frame from the player or search results to find it here.</p>
                  <button className="subtle-button" onClick={() => setView('workspace')}>
                    Back to the studio <ArrowRight size={15} />
                  </button>
                </div>
              )}
            </>
          )}
          <footer className="studio-footer">
            <span>
              <span className="footer-mark">⌘</span> A different way to look.
            </span>
            <button onClick={() => setModal('about')}>
              {liveMode ? 'CLIP · pgvector · gRPC' : 'Real frames · precomputed CLIP index'}
              <ArrowUpRight size={12} />
            </button>
          </footer>
        </main>
      </div>
      {notice && (
        <div className="toast" role="status">
          <Check size={15} />
          {notice}
        </div>
      )}
      {modal === 'upload' && (
        <Modal
          title={liveMode ? 'Add a video.' : 'Your footage comes next.'}
          busy={uploading}
          onClose={() => {
            if (!uploading) setModal(null);
          }}
        >
          {liveMode ? (
            <>
              <p className="modal-copy">
                MP4, MOV, WebM, or MKV. Up to 100 MB and 3 minutes. We’ll sample a frame every 2
                seconds. Interrupted transfers can resume when you select the same file.
              </p>
              <label
                className={'upload-zone ' + (dragging ? 'dragging' : '')}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleUpload(e.dataTransfer.files[0]);
                }}
              >
                <Upload size={29} />
                <strong>
                  {uploading
                    ? uploadStage === 'checking'
                      ? 'Checking your file...'
                      : uploadStage === 'finishing'
                        ? 'Verifying your upload...'
                        : 'Sending your video...'
                    : 'Drop a video here'}
                </strong>
                <span>
                  {uploading ? `${uploadProgress}% uploaded` : 'or click to browse your files'}
                </span>
                <input
                  type="file"
                  accept=".mp4,.mov,.webm,.mkv"
                  disabled={uploading}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    handleUpload(file);
                  }}
                />
              </label>
              {uploading && (
                <progress max="100" value={uploadProgress} aria-label="Upload progress" />
              )}
              {uploading && (
                <button className="subtle-button" onClick={() => uploadAbort.current?.abort()}>
                  Pause upload
                </button>
              )}
              {!uploading && canResume && (
                <button
                  className="primary-button"
                  onClick={() => handleUpload(uploadFile.current || undefined)}
                >
                  Resume upload <ArrowRight size={15} />
                </button>
              )}
              {uploadError && (
                <p className="inline-error" role="alert">
                  {uploadError}
                </p>
              )}
              <p className="privacy-note">
                Files stay on the server running Splice. This version is intended for a trusted,
                private workspace.
              </p>
            </>
          ) : (
            <>
              <div className="upload-preview-icon">
                <Upload size={30} />
              </div>
              <p className="modal-copy">
                This lightweight sample lets you explore a real video and a precomputed search
                index, without starting a model server.
              </p>
              <p className="modal-copy">
                The full app accepts your own videos and free-form searches through the Java API and
                Python inference worker.
              </p>
              <div className="run-command">
                <span>RUN THE FULL APP</span>
                <code>docker compose --profile app up --build</code>
              </div>
              <a
                className="primary-button"
                href="https://github.com/Mykelxu/splice#run-locally"
                target="_blank"
                rel="noreferrer"
              >
                View setup <ArrowUpRight size={15} />
              </a>
            </>
          )}
        </Modal>
      )}
      {modal === 'about' && (
        <Modal title="A scene is all you need." onClose={() => setModal(null)}>
          <p className="modal-copy">
            Splice samples video into timestamped images. A vision-language model puts those images
            and your search into the same vector space, so similar scenes can be retrieved without
            manual tags.
          </p>
          <div className="architecture-flow">
            <span>
              <Film size={18} />
              Video
            </span>
            <ArrowRight size={14} />
            <span>
              <Layers3 size={18} />
              Frames
            </span>
            <ArrowRight size={14} />
            <span>
              <Sparkles size={18} />
              Vectors
            </span>
            <ArrowRight size={14} />
            <span>
              <Search size={18} />
              Moments
            </span>
          </div>
          <p className="modal-copy">
            {liveMode
              ? 'This workspace uses the local Java API, PostgreSQL with pgvector, and a Python CLIP worker connected over gRPC.'
              : 'You’re exploring a static sample. Its frame and suggested-query embeddings were computed with CLIP; ranking happens in your browser. Use the full app for uploads and arbitrary text queries.'}
          </p>
          <p className="modal-copy fine-print">
            Similarity is a ranking, not a confidence percentage. Individual frames can describe a
            scene, but don’t reliably explain actions across time.
          </p>
          <p className="media-credit">
            Sample footage:{' '}
            <a href="https://peach.blender.org/about/" target="_blank" rel="noreferrer">
              Big Buck Bunny
            </a>{' '}
            © 2008 Blender Foundation / www.bigbuckbunny.org,{' '}
            <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">
              CC BY 3.0
            </a>
            . Excerpted, resized, and sampled into thumbnails.
          </p>
        </Modal>
      )}
      {modal === 'keys' && (
        <Modal title="Keep your hands on the keys." onClose={() => setModal(null)}>
          <div className="shortcut-list">
            <div>
              <span>Focus search</span>
              <kbd>/</kbd>
            </div>
            <div>
              <span>Play / pause</span>
              <kbd>Space</kbd>
            </div>
            <div>
              <span>Seek five seconds</span>
              <span>
                <kbd>←</kbd>
                <kbd>→</kbd>
              </span>
            </div>
            <div>
              <span>Open this guide</span>
              <kbd>?</kbd>
            </div>
            <div>
              <span>Close a dialog</span>
              <kbd>Esc</kbd>
            </div>
          </div>
          <p className="privacy-note">
            Player shortcuts work in the studio when you’re not typing or focused on a button.
          </p>
        </Modal>
      )}
    </div>
  );
}
