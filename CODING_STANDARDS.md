# Coding Standards (Review Checklist)

Mechanical rules (TypeScript strictness, Biome lint, SW cache prefixes, viewport/manifest tags, CSS `touch-action` selectors, CORS `crossorigin="anonymous"`, and mobile E2E regressions) are enforced automatically by `npm run check`.

Reserve review attention for the judgement calls below:

## 1. Canvas Animation Handoff
- When a transient animation on `DragOverlay` (`#drag-canvas`) finishes (`rawT >= 1`), clear the overlay on that same frame and render the settled state immediately on `BoardRenderer` (`#board-canvas`) so neither a stuck ghost frame nor a 1-frame blank blink occurs.
- Keep animations framerate-independent via clamped `dt`, and pause loops when `document.hidden` is true.

## 2. iOS Safari Jetsam & Object URL Pairing
- Cap Canvas DPR at `Math.min(window.devicePixelRatio || 1, 2)`.
- Every discarded offscreen `<canvas>` must release its backing store (`canvas.width = 0; canvas.height = 0;`) on disposal or compression cleanup.
- Every `URL.createObjectURL(...)` must have a clear paired `URL.revokeObjectURL(...)` on modal close, puzzle switch, or photo deletion.

## 3. Touch Gesture Continuity
- Track active gestures strictly by `pointerId`, capture on a persistent root element (`#app`, never a view panel that translates/hides during table switch), and reset all active timers/state on `pointercancel`, `lostpointercapture`, `window.blur`, `visibilitychange`, and modal open.
- Check downstream distance thresholds (such as auto-switch to Board View) immediately when transitioning from `pending`/`magnifying` into `dragging` so rapid single-frame touch flicks respond without waiting for a second move event.
- Keep `src/app.ts` focused on dual-table and gesture orchestration; extract self-contained modal or panel DOM rendering into `src/ui/*`.

## 4. Offline UX Safety
- Clearing caches while `navigator.onLine === false` must preserve the App Shell cache so the user can reload offline without stranding the app.
- Uncached built-in artworks must surface a clear offline state and non-error fallback message rather than breaking image tiles or throwing uncaught errors.
