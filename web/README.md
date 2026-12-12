# Search studio

React and TypeScript interface with video playback, timestamped frame navigation, search results, a per-frame similarity map, indexing progress, and browser-local bookmarks.

`npm run dev` serves the lightweight sample on port 5174. It uses actual, precomputed CLIP vectors and six fixed queries. Set `VITE_API_MODE=live` to use the Java API through the Vite proxy on port 8081. The packaged Docker build sets live mode automatically.

`npm test` checks retrieval math and temporal grouping; `npm run build` checks types and produces static files in `dist/`.
