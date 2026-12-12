import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ART_CACHE_NAME,
  FONT_CACHE_NAME,
  SHELL_CACHE_PREFIX,
} from '../src/core/cacheConstants';

const ROOT = path.resolve(__dirname, '..');

describe('build & touch-defense mechanical contracts', () => {
  it('emits dist/sw.js with matching cache constants, app-shell precache, and zero precached artworks', () => {
    const swPath = path.join(ROOT, 'dist', 'sw.js');
    expect(fs.existsSync(swPath), 'Run `npm run build` before contract tests').toBe(true);
    const sw = fs.readFileSync(swPath, 'utf8');

    expect(sw).toContain(`const SHELL_CACHE = '${SHELL_CACHE_PREFIX}`);
    expect(sw).toContain(`const ART_CACHE = '${ART_CACHE_NAME}';`);
    expect(sw).toContain(`const FONT_CACHE = '${FONT_CACHE_NAME}';`);

    const match = sw.match(/const PRECACHE_PATHS = (\[[\s\S]*?\]);/);
    expect(match).not.toBeNull();
    const precachePaths = JSON.parse(match![1]) as string[];

    expect(precachePaths).toContain('./');
    expect(precachePaths).toContain('./index.html');
    expect(precachePaths).toContain('./manifest.webmanifest');
    expect(precachePaths.some((p) => p.startsWith('./assets/') && p.endsWith('.js'))).toBe(true);
    expect(precachePaths.some((p) => p.startsWith('./assets/') && p.endsWith('.css'))).toBe(true);
    // Built-in artworks must be cached on demand, never precached on install
    expect(precachePaths.some((p) => p.includes('puzzles/'))).toBe(false);

    // Offline Google Fonts fallback must return clean 200 CSS to avoid console errors
    expect(sw).not.toContain('status: 504');
  });

  it('enforces Layer 1 viewport and PWA manifest links in index.html', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('rel="manifest" href="./manifest.webmanifest"');
    expect(html).toContain('rel="apple-touch-icon"');
  });

  it('enforces Layer 2 & 2.5 touch-action hygiene in main.css', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src', 'styles', 'main.css'), 'utf8');
    expect(css).toContain('touch-action: none;');
    expect(css).toContain('.scroll-y,\n.scroll-y * {\n  touch-action: pan-y;\n}');
    expect(css).toContain('.scroll-x,\n.scroll-x * {\n  touch-action: pan-x;\n}');
    expect(css).toContain('.scroll-y .piece-interactive,\n.scroll-y .piece-interactive * {\n  touch-action: none;\n}');
  });

  it('keeps gallery thumbnail img tags CORS-aligned with Canvas loadImage', () => {
    const gallerySrc = fs.readFileSync(
      path.join(ROOT, 'src', 'ui', 'galleryModal.ts'),
      'utf8'
    );
    expect(gallerySrc).toContain('crossorigin="anonymous"');
  });
});
