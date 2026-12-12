/**
 * Four-layer mobile touch & zoom defense aligned with the project's
 * Touch & Anti-Accidental-Zoom Development Guide.
 */

type ResetCallback = () => void;

const resetCallbacks = new Set<ResetCallback>();

export function registerPointerResetHook(cb: ResetCallback): () => void {
  resetCallbacks.add(cb);
  return () => resetCallbacks.delete(cb);
}

export function triggerAllPointerResets(): void {
  for (const cb of resetCallbacks) {
    cb();
  }
}

/**
 * Installs Layer 3 (Document-level gesture & multi-touch interception)
 * and Layer 4 (Global blur / visibility state reset hooks).
 */
export function installGlobalTouchDefense(): () => void {
  const prevent = (e: Event) => {
    if (e.cancelable) {
      e.preventDefault();
    }
  };

  const onTouchStart = (e: TouchEvent) => {
    // Block multi-touch pinch zoom everywhere without breaking single-finger scroll/modal clicks
    if (e.touches.length > 1 && e.cancelable) {
      e.preventDefault();
    }
  };

  const onTouchMove = (e: TouchEvent) => {
    const scale = (e as TouchEvent & { scale?: number }).scale;
    if ((e.touches.length > 1 || (typeof scale === 'number' && scale !== 1)) && e.cancelable) {
      e.preventDefault();
    }
  };

  const onWindowBlur = () => {
    triggerAllPointerResets();
  };

  const onVisibilityChange = () => {
    if (document.hidden) {
      triggerAllPointerResets();
    }
  };

  const onContextMenu = (e: Event) => {
    if (e.cancelable) {
      e.preventDefault();
    }
  };

  // Safari pinch-gesture events
  document.addEventListener('gesturestart', prevent, { passive: false });
  document.addEventListener('gesturechange', prevent, { passive: false });
  document.addEventListener('gestureend', prevent, { passive: false });
  // Double-tap / double-click zoom
  document.addEventListener('dblclick', prevent, { passive: false });
  // Multi-touch interception
  document.addEventListener('touchstart', onTouchStart, { passive: false });
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  // Suppress iOS/Android long-press context menu during piece magnifier hold
  document.addEventListener('contextmenu', onContextMenu, { passive: false });
  // Layer 4 safety resets
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('visibilitychange', onVisibilityChange);

  return () => {
    document.removeEventListener('gesturestart', prevent);
    document.removeEventListener('gesturechange', prevent);
    document.removeEventListener('gestureend', prevent);
    document.removeEventListener('dblclick', prevent);
    document.removeEventListener('touchstart', onTouchStart);
    document.removeEventListener('touchmove', onTouchMove);
    document.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('blur', onWindowBlur);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

/**
 * Binds a high-frequency HUD / toolbar / dock button with instant pointerdown response
 * while blocking native touchstart/touchend/dblclick double-tap zoom.
 * Also supports keyboard activation (Enter/Space) for accessibility.
 */
export function bindInstantButton(
  el: HTMLElement,
  handler: (e: PointerEvent | KeyboardEvent) => void
): () => void {
  const preventTouch = (e: Event) => {
    if (e.cancelable) {
      e.preventDefault();
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    handler(e);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handler(e);
    }
  };

  el.addEventListener('touchstart', preventTouch, { passive: false });
  el.addEventListener('touchend', preventTouch, { passive: false });
  el.addEventListener('dblclick', preventTouch, { passive: false });
  el.addEventListener('pointerdown', onPointerDown);
  el.addEventListener('keydown', onKeyDown);

  return () => {
    el.removeEventListener('touchstart', preventTouch);
    el.removeEventListener('touchend', preventTouch);
    el.removeEventListener('dblclick', preventTouch);
    el.removeEventListener('pointerdown', onPointerDown);
    el.removeEventListener('keydown', onKeyDown);
  };
}

export function isCoarsePointerDevice(): boolean {
  return window.matchMedia?.('(pointer: coarse)').matches ?? false;
}
