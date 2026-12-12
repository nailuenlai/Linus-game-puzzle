/**
 * Single source of truth for Service Worker Cache Storage names & prefixes.
 * Shared across `vite.config.ts` (build-time SW generation), `offlineManager.ts`,
 * and `tests/build-contract.test.ts`.
 */
export const SHELL_CACHE_PREFIX = 'puzzle-shell-';
export const ART_CACHE_PREFIX = 'puzzle-builtin-art-';
export const FONT_CACHE_PREFIX = 'puzzle-fonts-';

export const ART_CACHE_NAME = `${ART_CACHE_PREFIX}v1`;
export const FONT_CACHE_NAME = `${FONT_CACHE_PREFIX}v1`;
