import {
  ART_CACHE_PREFIX,
  FONT_CACHE_PREFIX,
  SHELL_CACHE_PREFIX,
} from './cacheConstants';

export { ART_CACHE_PREFIX, FONT_CACHE_PREFIX, SHELL_CACHE_PREFIX };

export interface CacheStorageStats {
  supported: boolean;
  swActive: boolean;
  appShellBytes: number;
  runtimeArtBytes: number;
  runtimeArtCount: number;
  fontBytes: number;
  totalCacheBytes: number;
}

/**
 * Registers the PWA Service Worker cleanly (only in production builds where sw.js is emitted,
 * or whenever ./sw.js exists on the server).
 */
export async function registerOfflineServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  if (import.meta.env.DEV) return null;

  try {
    const registration = await navigator.serviceWorker.register('./sw.js', {
      scope: './',
    });

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          // Activate new version cleanly on next visit; old caches are purged in SW activate
          installing.postMessage({ type: 'SKIP_WAITING' });
        }
      });
    });

    return registration;
  } catch (err) {
    console.warn('Service Worker 註冊失敗:', err);
    return null;
  }
}

async function measureCacheBytes(cacheName: string): Promise<{ bytes: number; count: number }> {
  const cache = await caches.open(cacheName);
  const requests = await cache.keys();
  let bytes = 0;

  for (const req of requests) {
    const res = await cache.match(req);
    if (!res) continue;
    const contentLength = res.headers.get('content-length');
    if (contentLength && /^\d+$/.test(contentLength)) {
      bytes += Number(contentLength);
    } else {
      try {
        const blob = await res.clone().blob();
        bytes += blob.size;
      } catch {
        // Opaque or unreadable response fallback
      }
    }
  }

  return { bytes, count: requests.length };
}

export async function getCacheStorageStats(): Promise<CacheStorageStats> {
  if (typeof caches === 'undefined') {
    return {
      supported: false,
      swActive: false,
      appShellBytes: 0,
      runtimeArtBytes: 0,
      runtimeArtCount: 0,
      fontBytes: 0,
      totalCacheBytes: 0,
    };
  }

  const swActive = Boolean(navigator.serviceWorker?.controller);
  const keys = await caches.keys();

  let appShellBytes = 0;
  let runtimeArtBytes = 0;
  let runtimeArtCount = 0;
  let fontBytes = 0;

  for (const key of keys) {
    const measured = await measureCacheBytes(key);
    if (key.startsWith(SHELL_CACHE_PREFIX)) {
      appShellBytes += measured.bytes;
    } else if (key.startsWith(ART_CACHE_PREFIX)) {
      runtimeArtBytes += measured.bytes;
      runtimeArtCount += measured.count;
    } else if (key.startsWith(FONT_CACHE_PREFIX)) {
      fontBytes += measured.bytes;
    } else {
      appShellBytes += measured.bytes;
    }
  }

  return {
    supported: true,
    swActive,
    appShellBytes,
    runtimeArtBytes,
    runtimeArtCount,
    fontBytes,
    totalCacheBytes: appShellBytes + runtimeArtBytes + fontBytes,
  };
}

/**
 * Checks whether a built-in artwork URL is already available in Cache Storage for offline play.
 */
export async function isUrlCached(relativeUrl: string): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const resolved = new URL(relativeUrl, window.location.href).href;
    const match = await caches.match(resolved);
    return Boolean(match);
  } catch {
    return false;
  }
}

/**
 * Clears Cache Storage entries safely:
 * - Always removes runtime caches (built-in artworks & fonts).
 * - When online (and `includeAppShell` is true), also clears App Shell caches and asks SW to re-cache fresh assets on reload.
 * - When offline, preserves the App Shell cache so the user doesn't strand the app without network!
 */
export async function clearOfflineCaches(opts?: {
  includeAppShell?: boolean;
}): Promise<{ clearedCount: number; preservedShellBecauseOffline: boolean }> {
  if (typeof caches === 'undefined') {
    return { clearedCount: 0, preservedShellBecauseOffline: false };
  }

  const keys = await caches.keys();
  const isOnline = navigator.onLine !== false;
  const shouldClearShell = Boolean(opts?.includeAppShell) && isOnline;
  let clearedCount = 0;
  let preservedShellBecauseOffline = false;

  for (const key of keys) {
    const isShell = key.startsWith(SHELL_CACHE_PREFIX);
    if (isShell && !shouldClearShell) {
      if (opts?.includeAppShell && !isOnline) {
        preservedShellBecauseOffline = true;
      }
      continue;
    }
    const deleted = await caches.delete(key);
    if (deleted) clearedCount++;
  }

  // If we cleared the app shell while online, unregister SW so next reload re-installs cleanly
  if (shouldClearShell && 'serviceWorker' in navigator) {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  }

  return { clearedCount, preservedShellBecauseOffline };
}
