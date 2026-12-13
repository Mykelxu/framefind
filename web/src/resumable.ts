import type { Video } from './types';

export type UploadStage = 'checking' | 'uploading' | 'finishing';
interface Session {
  id: string;
  totalBytes: number;
  receivedBytes: number;
  chunkBytes: number;
  completed: boolean;
}
const prefix = 'splice:upload:v1:';
const checksum = async (bytes: ArrayBuffer) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('');

function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

async function send<T>(path: string, options: RequestInit, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    let response: Response;
    try {
      response = await fetch('/api/uploads' + path, { ...options, signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (attempt >= 2)
        throw new Error('Connection interrupted. Resume this upload when the server is available.');
      await delay(500 * 2 ** attempt, signal);
      continue;
    }
    if ([408, 502, 503, 504].includes(response.status) && attempt < 2) {
      await delay(500 * 2 ** attempt, signal);
      continue;
    }
    let body;
    try {
      body = await response.json();
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (response.ok)
        throw new Error('The server returned an incomplete response. Resume the upload to retry.');
      body = {};
    }
    signal?.throwIfAborted();
    if (!response.ok)
      throw new Error(body.detail || body.message || `Upload failed (${response.status}).`);
    return body as T;
  }
}

export async function resumableUpload(
  file: File,
  onProgress: (value: number) => void,
  signal?: AbortSignal,
  onStage?: (stage: UploadStage) => void,
): Promise<Video> {
  signal?.throwIfAborted();
  if (file.size < 1 || file.size > 100 * 1024 * 1024)
    throw new Error('Choose a nonempty video up to 100 MB.');
  onStage?.('checking');
  // The full checksum binds a resumed session to the exact file, not merely its
  // name/size or first few bytes. The app's file-size cap bounds this allocation.
  const digest = await checksum(await file.arrayBuffer());
  signal?.throwIfAborted();
  const key = prefix + digest;
  let requestKey: string | null = null;
  try {
    requestKey = localStorage.getItem(key);
  } catch {
    /* current transfer still works */
  }
  if (!requestKey || !/^[0-9a-f-]{36}$/i.test(requestKey)) requestKey = crypto.randomUUID();
  try {
    localStorage.setItem(key, requestKey);
  } catch {
    /* browser persistence may be disabled */
  }
  let session = await send<Session>(
    '',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestKey,
        filename: file.name,
        totalBytes: file.size,
        sha256: digest,
      }),
    },
    signal,
  );
  if (
    session.totalBytes !== file.size ||
    !Number.isInteger(session.receivedBytes) ||
    session.receivedBytes < 0 ||
    session.receivedBytes > file.size ||
    session.chunkBytes < 1 ||
    session.chunkBytes > 4 * 1024 * 1024
  )
    throw new Error('The server returned an invalid upload offset.');
  onProgress(Math.floor((100 * session.receivedBytes) / file.size));
  onStage?.('uploading');
  while (session.receivedBytes < file.size) {
    signal?.throwIfAborted();
    const offset = session.receivedBytes;
    const bytes = await file
      .slice(offset, Math.min(file.size, offset + session.chunkBytes))
      .arrayBuffer();
    const next = await send<Session>(
      `/${encodeURIComponent(session.id)}/chunks?offset=${offset}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Chunk-SHA256': await checksum(bytes),
        },
        body: bytes,
      },
      signal,
    );
    if (
      next.id !== session.id ||
      next.totalBytes !== file.size ||
      !Number.isInteger(next.receivedBytes) ||
      next.receivedBytes < offset + bytes.byteLength ||
      next.receivedBytes > file.size
    )
      throw new Error('The server returned an invalid upload offset.');
    session = next;
    onProgress(Math.floor((100 * session.receivedBytes) / file.size));
  }
  signal?.throwIfAborted();
  onStage?.('finishing');
  const video = await send<Video>(
    `/${encodeURIComponent(session.id)}/complete`,
    { method: 'POST' },
    signal,
  );
  try {
    localStorage.removeItem(key);
  } catch {
    /* harmless if completion is replayed later */
  }
  return video;
}
