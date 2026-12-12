# Mobile Touch Defense & Offline PWA Reference

Local architectural reference for this 2D portrait mobile web puzzle game.

## 1. Four-Layer Mobile Touch & Anti-Zoom Defense

1. **Viewport (`index.html`)**: `viewport-fit=cover` with `env(safe-area-inset-*)` padding for notches and home indicators (`user-scalable=no` is declared as baseline only, never relied upon alone).
2. **Global CSS Hygiene (`src/styles/main.css`)**:
   - `* { touch-action: none; -webkit-touch-callout: none; user-select: none; }` closes CSS `touch-action` non-inheritance gaps across nested nodes.
   - `html, body { overflow: hidden; overscroll-behavior: none; }`.
   - Decorative button children (`svg`, `span`, `img`) use `pointer-events: none`.
   - Scroll exceptions explicitly match container + all descendants: `.scroll-y, .scroll-y * { touch-action: pan-y; }` and `.scroll-x, .scroll-x * { touch-action: pan-x; }`.
   - Interactive puzzle pieces inside `.scroll-y` override back to `touch-action: none` (`.scroll-y .piece-interactive, .scroll-y .piece-interactive *`) so pickup, drag, and long-press magnifier are never hijacked by scroll.
3. **Document & Control Event Interception (`src/core/touchDefense.ts`)**:
   - Document-level `{ passive: false }` listeners block `gesturestart`/`gesturechange`/`gestureend`, `dblclick`, multi-touch `touchstart` (`touches.length > 1`), and multi-touch/zoom `touchmove`. Single-finger document `touchstart` stays unblocked so modal clicks and `.scroll-y` work normally.
   - High-frequency HUD, dock, and filter controls use `bindInstantButton` (`pointerdown` + `touchstart`/`touchend`/`dblclick` prevention).
4. **Pointer Lifecycle Safety (`src/app.ts`)**:
   - Capture on `#app`, filter every move/up/cancel by `pointerId`, and register `registerPointerResetHook` to clear state on `blur`, `visibilitychange`, and modal open.

## 2. Offline PWA & Caching Architecture

- **App Shell Precache (`vite.config.ts` → `dist/sw.js`)**: content-hashed `puzzle-shell-<hash>` precaches `./`, `./index.html`, `./manifest.webmanifest`, icons, and hashed `./assets/*`. Stale shell caches are deleted on `activate`.
- **On-Demand Built-in Artworks**: `./puzzles/*.jpg` are excluded from precache and cached on first request in `puzzle-builtin-art-v1` using clean URL keys and same-origin credentials so gallery `<img crossorigin="anonymous">` thumbnails and Canvas `loadImage` share one CORS-safe cache entry.
- **Offline Font Fallback**: Google Fonts requests use `puzzle-fonts-v1` and return an empty `200 text/css` response when offline so system CJK fonts take over with zero console errors.
- **My Photos Storage (`src/core/photoStore.ts`)**: uploaded phone photos are EXIF-normalized, center-cropped to 3:4 portrait (max long side `1200px`), compressed to WebP (JPEG fallback, ~150–300 KB) with a `240×320` thumbnail, and saved in IndexedDB (`linus_puzzle_photos_v1`) under an LRU quota of **8 photos / 15 MB** (evicting least-recently-played photos along with their `localStorage` progress).
