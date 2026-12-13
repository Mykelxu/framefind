export type VideoStatus = 'UPLOADING' | 'QUEUED' | 'EXTRACTING' | 'EMBEDDING' | 'READY' | 'FAILED';
export interface Video {
  id: string;
  title: string;
  duration: number;
  width: number;
  height: number;
  status: VideoStatus;
  progress: number;
  frameCount: number;
  createdAt: string;
  error?: string;
  mediaUrl: string;
  posterUrl: string;
}
export interface Frame {
  id: string;
  videoId: string;
  timestamp: number;
  thumbnailUrl: string;
}
export interface Match extends Frame {
  score: number;
  title: string;
  endTimestamp?: number;
}
export interface SearchResponse {
  query: string;
  matches: Match[];
  elapsedMs: number;
  searchedFrames: number;
  model: string;
  timeline: { frameId: string; videoId?: string; timestamp: number; score: number }[];
  scope?: 'library';
  searchedVideos?: number;
  videos?: { videoId: string; title: string; searchedFrames: number; returnedMatches: number }[];
  kind?: 'text' | 'frame' | 'clip';
  searchedClips?: number;
}
export interface DemoManifest {
  video: Video;
  frames: Frame[];
  queries: { text: string; vector: number[] }[];
  embeddings: number[][];
  model: string;
  attribution: string;
  sourceStart: number;
  projection: Projection;
}

export interface Projection {
  method: string;
  explainedVariance: number;
  points: { frameId: string; x: number; y: number; timestamp: number; thumbnailUrl: string }[];
}
export const clock = (seconds: number) => {
  const n = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
};
