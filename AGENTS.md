# AGENTS.md

- **Verification**: run `npm run check` for deterministic typecheck, Biome lint, unit tests, SW/touch build contracts, and Playwright mobile E2E (offline, upload, 56px touch offset, 4-layer touch defense). Reserve the browser subagent strictly for visual layout inspection via screenshots.
- **Touch, offline PWA, and Safari memory**: read `docs/mobile-touch-and-offline.md` before changing pointer gestures, CSS scrolling, Service Worker caching, IndexedDB photo storage, or Canvas rendering.
- **Code review**: read `CODING_STANDARDS.md` when reviewing a branch, diff, or PR.
- **Shared SW cache names**: `src/core/cacheConstants.ts` is the single source of truth imported by `vite.config.ts`, `src/core/offlineManager.ts`, and `tests/build-contract.test.ts`.
- **Fresh repo GitHub Pages deploy**: `.github/workflows/deploy.yml` enables workflow-based Pages via `configure-pages` (`enablement: true`); if Pages is blocked by org policy, enable GitHub Actions Pages in repo settings before pushing.
