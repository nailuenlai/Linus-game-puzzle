import { expect, test } from '@playwright/test';

interface DebugState {
  view: 'board' | 'table';
  puzzleId: string;
  isCustomPhoto: boolean;
  difficultyId: string;
  snapHintLevel: 'high' | 'medium' | 'low';
  totalPieces: number;
  placedCount: number;
  clusters: Array<{ id: number; name: string; hex: string }>;
  magnifierOpen: boolean;
  dragPhase: string | null;
  dragVisualCenter: { x: number; y: number } | null;
  inSnapZone: boolean;
  snapHintActive: boolean;
  boardMetrics: { cellW: number; cellH: number };
}

declare global {
  interface Window {
    __PUZZLE_DEBUG__: {
      getState: () => DebugState;
      getPieceTargetCenter: (pieceId: number) => { x: number; y: number } | null;
      getPiecesMeta: () => Array<{
        id: number;
        isEdge: boolean;
        clusterId: number;
        placed: boolean;
      }>;
    };
  }
}

/** Generates a 1200x800 landscape JPEG in-browser via Canvas for zero-fixture upload testing */
async function createLandscapePhotoBuffer(page: import('@playwright/test').Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 800;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#3484D4';
    ctx.fillRect(0, 0, 1200, 340);
    ctx.fillStyle = '#F8C648';
    ctx.beginPath();
    ctx.arc(600, 200, 110, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3A8A56';
    ctx.fillRect(0, 340, 1200, 220);
    ctx.fillStyle = '#D67040';
    ctx.fillRect(0, 560, 1200, 240);
    const dataUrl = c.toDataURL('image/jpeg', 0.9);
    return dataUrl.split(',')[1];
  });
  return Buffer.from(base64, 'base64');
}

test('mobile portrait puzzle E2E: layout, filters, magnifier, touch offset, snap, offline photo & 4-layer touch defense', async ({
  page,
  context,
}) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  // 1. Initial load & Service Worker active
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.waitForSelector('#piece-grid .piece-slot');
  const swReady = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return Boolean(reg?.active);
  });
  expect(swReady).toBe(true);
  await page.waitForTimeout(300);

  // 2. 390px viewport layout: zero overlapping piece slots & all color tabs fit without right-edge clipping
  const layoutCheck = await page.evaluate(() => {
    const vw = window.innerWidth;
    const tabs = Array.from(document.querySelectorAll('#color-tabs .color-tab'));
    const maxTabRight = Math.max(...tabs.map((el) => el.getBoundingClientRect().right));
    const slots = Array.from(document.querySelectorAll('#piece-grid .piece-slot')).map((el) =>
      el.getBoundingClientRect()
    );
    let overlaps = 0;
    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        const a = slots[i];
        const b = slots[j];
        if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
          overlaps++;
        }
      }
    }
    return { vw, maxTabRight, pieceCount: slots.length, overlaps };
  });
  expect(layoutCheck.pieceCount).toBe(24);
  expect(layoutCheck.overlaps).toBe(0);
  expect(layoutCheck.maxTabRight).toBeLessThanOrEqual(layoutCheck.vw);

  // 3. Edge filter + Color Tab intersection
  await page.locator('#edge-filter-btn').dispatchEvent('pointerdown', {
    pointerId: 1,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
  });
  await expect(page.locator('#piece-grid .piece-slot:not(.is-hidden)')).toHaveCount(16);

  await page.locator('#color-tab-0').dispatchEvent('pointerdown', {
    pointerId: 2,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
  });
  const intersectionCheck = await page.evaluate(() => {
    const visible = Array.from(
      document.querySelectorAll<HTMLElement>('#piece-grid .piece-slot:not(.is-hidden)')
    );
    const meta = window.__PUZZLE_DEBUG__.getPiecesMeta();
    const expected = meta.filter((m) => !m.placed && m.isEdge && m.clusterId === 0).length;
    const allMatch = visible.every(
      (el) => el.dataset.edge === 'true' && el.dataset.clusterId === '0'
    );
    return { visibleCount: visible.length, expected, allMatch };
  });
  expect(intersectionCheck.visibleCount).toBe(intersectionCheck.expected);
  expect(intersectionCheck.allMatch).toBe(true);

  // Reset filters
  await page.locator('#color-tab-all').dispatchEvent('pointerdown', {
    pointerId: 3,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
  });
  await page.locator('#edge-filter-btn').dispatchEvent('pointerdown', {
    pointerId: 4,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
  });
  await expect(page.locator('#piece-grid .piece-slot:not(.is-hidden)')).toHaveCount(24);

  // 4. Long-press magnifier (270ms) -> seamless transition to touch drag + 56px offset + auto-switch + snap + zero ghost pixels
  const slot0 = page.locator('.piece-slot[data-piece-id="0"]');
  await slot0.scrollIntoViewIfNeeded();
  const box = (await slot0.boundingBox())!;
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;

  await page.evaluate(
    ([x, y]) => {
      const el = document.querySelector('.piece-slot[data-piece-id="0"]')!;
      el.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 11,
          pointerType: 'touch',
          clientX: x,
          clientY: y,
          bubbles: true,
        })
      );
    },
    [sx, sy]
  );
  await page.waitForTimeout(330);
  expect(await page.evaluate(() => window.__PUZZLE_DEBUG__.getState().magnifierOpen)).toBe(true);

  // Single rapid drag move > 52px dismisses magnifier, starts drag, and auto-switches to Board View
  await page.evaluate(
    ([x, y]) => {
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 11,
          pointerType: 'touch',
          clientX: x,
          clientY: y - 70,
          bubbles: true,
        })
      );
    },
    [sx, sy]
  );
  await page.waitForTimeout(100);
  const dragState = await page.evaluate(() => window.__PUZZLE_DEBUG__.getState());
  expect(dragState.magnifierOpen).toBe(false);
  expect(dragState.view).toBe('board');
  expect(Math.abs(dragState.dragVisualCenter!.y - (sy - 70 - 56))).toBeLessThan(1.5);

  // Position finger 56px below target center so offset visual center lands inside 42% snap zone
  const target = (await page.evaluate(() => window.__PUZZLE_DEBUG__.getPieceTargetCenter(0)))!;
  await page.evaluate(
    ([tx, ty]) => {
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 11,
          pointerType: 'touch',
          clientX: tx + 6,
          clientY: ty + 56 + 6,
          bubbles: true,
        })
      );
    },
    [target.x, target.y]
  );
  await page.waitForTimeout(60);
  expect(await page.evaluate(() => window.__PUZZLE_DEBUG__.getState().inSnapZone)).toBe(true);

  await page.evaluate(
    ([tx, ty]) => {
      window.dispatchEvent(
        new PointerEvent('pointerup', {
          pointerId: 11,
          pointerType: 'touch',
          clientX: tx + 6,
          clientY: ty + 56 + 6,
          bubbles: true,
        })
      );
    },
    [target.x, target.y]
  );
  await page.waitForTimeout(320);
  expect(await page.evaluate(() => window.__PUZZLE_DEBUG__.getState().placedCount)).toBe(1);

  // Verify #drag-canvas is completely clear (zero stuck ghost pixels) after snap flight finishes
  const dragCanvasHasNonZeroAlpha = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('#drag-canvas')!;
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] !== 0) return true;
    }
    return false;
  });
  expect(dragCanvasHasNonZeroAlpha).toBe(false);

  // 5. Gallery modal: verify all 4 built-in artworks load cleanly
  await page.locator('#gallery-btn').dispatchEvent('pointerdown', {
    pointerId: 5,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
  });
  await page.waitForSelector('#gallery-modal.is-open');
  await page.waitForTimeout(500);
  const galleryLoaded = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLImageElement>('#gallery-grid img')).every(
      (img) => img.complete && img.naturalWidth > 0
    )
  );
  expect(galleryLoaded).toBe(true);

  // 6. Upload landscape photo -> auto 3:4 center-crop & WebP/JPEG compress -> IndexedDB
  const photoBuffer = await createLandscapePhotoBuffer(page);
  await page.locator('#custom-photo-input').setInputFiles({
    name: 'holiday_trip.jpg',
    mimeType: 'image/jpeg',
    buffer: photoBuffer,
  });
  await page.waitForFunction(
    () =>
      !document.querySelector('#loading-overlay')!.classList.contains('is-visible') &&
      window.__PUZZLE_DEBUG__.getState().isCustomPhoto === true
  );

  // Place 1 piece on the uploaded photo
  const customSlot = page.locator('.piece-slot[data-piece-id="0"]');
  await customSlot.scrollIntoViewIfNeeded();
  const cBox = (await customSlot.boundingBox())!;
  const csx = cBox.x + cBox.width / 2;
  const csy = cBox.y + cBox.height / 2;
  await page.evaluate(
    ([x, y]) => {
      const el = document.querySelector('.piece-slot[data-piece-id="0"]')!;
      el.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 21,
          pointerType: 'touch',
          clientX: x,
          clientY: y,
          bubbles: true,
        })
      );
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 21,
          pointerType: 'touch',
          clientX: x,
          clientY: y - 70,
          bubbles: true,
        })
      );
    },
    [csx, csy]
  );
  await page.waitForTimeout(80);
  const cTarget = (await page.evaluate(() => window.__PUZZLE_DEBUG__.getPieceTargetCenter(0)))!;
  await page.evaluate(
    ([tx, ty]) => {
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 21,
          pointerType: 'touch',
          clientX: tx,
          clientY: ty + 56,
          bubbles: true,
        })
      );
      window.dispatchEvent(
        new PointerEvent('pointerup', {
          pointerId: 21,
          pointerType: 'touch',
          clientX: tx,
          clientY: ty + 56,
          bubbles: true,
        })
      );
    },
    [cTarget.x, cTarget.y]
  );
  await page.waitForTimeout(320);
  expect(await page.evaluate(() => window.__PUZZLE_DEBUG__.getState().placedCount)).toBe(1);

  // 7. 100% OFFLINE reload -> uploaded photo + progress restore, and offline cache clear preserves App Shell
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => window.__PUZZLE_DEBUG__?.getState().totalPieces === 24
  );
  const offlineState = await page.evaluate(() => window.__PUZZLE_DEBUG__.getState());
  expect(offlineState.isCustomPhoto).toBe(true);
  expect(offlineState.placedCount).toBe(1);
  await expect(page.locator('#offline-pill')).toBeVisible();

  await page.locator('#gallery-btn').dispatchEvent('pointerdown', {
    pointerId: 6,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
  });
  await page.waitForSelector('#gallery-modal.is-open');
  await expect(page.locator('#my-photos-quota-pill')).toHaveText('1 / 8 張');
  await expect(page.locator('#offline-status-badge')).toHaveText('離線模式中');

  await page.click('#clear-cache-btn');
  await page.waitForTimeout(250);
  await expect(page.locator('#toast')).toContainText('保留程式本體');

  // Reload a second time while STILL offline to confirm App Shell stayed intact
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => window.__PUZZLE_DEBUG__?.getState().placedCount === 1
  );

  // 8. Back online -> cleanup + 4-Layer Touch Defense Audit
  await context.setOffline(false);
  await page.locator('#gallery-btn').dispatchEvent('pointerdown', {
    pointerId: 7,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
  });
  await page.waitForSelector('#gallery-modal.is-open');
  await page.click('#clear-cache-btn');
  await page.waitForTimeout(300);
  await page.click('#clear-photos-btn');
  await page.waitForTimeout(400);
  await expect(page.locator('#my-photos-quota-pill')).toHaveText('0 / 8 張');
  await page.click('#gallery-close-btn');

  const touchAudit = await page.evaluate(() => {
    const mustBeNone = [
      document.documentElement,
      document.body,
      document.querySelector('#board-canvas')!,
      document.querySelector('#dock-board-btn')!,
      document.querySelector('#dock-board-btn span')!,
      document.querySelector('#edge-filter-btn')!,
      document.querySelector('#edge-filter-btn svg')!,
      document.querySelector('.piece-slot')!,
    ];
    const allNone = mustBeNone.every((el) => getComputedStyle(el).touchAction === 'none');
    const scrollY = getComputedStyle(document.querySelector('#piece-table-scroll')!).touchAction;
    const scrollX = getComputedStyle(document.querySelector('#color-tabs')!).touchAction;

    const dbl = new MouseEvent('dblclick', { cancelable: true, bubbles: true });
    document.querySelector('#dock-board-btn')!.dispatchEvent(dbl);
    const gest = new Event('gesturestart', { cancelable: true, bubbles: true });
    document.dispatchEvent(gest);

    return {
      allNone,
      scrollY,
      scrollX,
      dblPrevented: dbl.defaultPrevented,
      gestPrevented: gest.defaultPrevented,
    };
  });
  expect(touchAudit).toEqual({
    allNone: true,
    scrollY: 'pan-y',
    scrollX: 'pan-x',
    dblPrevented: true,
    gestPrevented: true,
  });

  // Zero unexpected console/page errors across both online and offline flows!
  expect(consoleErrors).toEqual([]);
});

test('magnetic snap hint switch (high/medium/low) and 96-piece (8x12) difficulty', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  await page.goto('/', { waitUntil: 'networkidle' });
  await page.waitForSelector('#piece-grid .piece-slot');

  // Default snap hint level is high
  expect(await page.evaluate(() => window.__PUZZLE_DEBUG__.getState().snapHintLevel)).toBe('high');

  // Open modal and switch snap hint to 中 (medium: half distance)
  await page.locator('#gallery-btn').dispatchEvent('pointerdown', {
    pointerId: 30,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
  });
  await page.waitForSelector('#gallery-modal.is-open');
  await page.locator('#snap-hint-row [data-snap-hint="medium"]').click();
  await expect(page.locator('#snap-hint-desc')).toHaveText('提示距離縮短一半');
  await page.click('#gallery-close-btn');

  // Drag piece 0 to Board View and test medium hint threshold
  const slot0 = page.locator('.piece-slot[data-piece-id="0"]');
  await slot0.scrollIntoViewIfNeeded();
  const box = (await slot0.boundingBox())!;
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;

  await page.evaluate(
    ([x, y]) => {
      const el = document.querySelector('.piece-slot[data-piece-id="0"]')!;
      el.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 31,
          pointerType: 'touch',
          clientX: x,
          clientY: y,
          bubbles: true,
        })
      );
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 31,
          pointerType: 'touch',
          clientX: x,
          clientY: y - 70,
          bubbles: true,
        })
      );
    },
    [sx, sy]
  );
  await page.waitForTimeout(350);

  const { target, cellW } = await page.evaluate(() => ({
    target: window.__PUZZLE_DEBUG__.getPieceTargetCenter(0)!,
    cellW: window.__PUZZLE_DEBUG__.getState().boardMetrics.cellW,
  }));

  // At 0.30 * cellW: inside 0.42 snap zone, outside 0.21 medium hint zone
  await page.evaluate(
    ([tx, ty, dx]) => {
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 31,
          pointerType: 'touch',
          clientX: tx + dx,
          clientY: ty + 56,
          bubbles: true,
        })
      );
    },
    [target.x, target.y, cellW * 0.3]
  );
  await page.waitForTimeout(40);
  let state = await page.evaluate(() => window.__PUZZLE_DEBUG__.getState());
  expect(state.inSnapZone).toBe(true);
  expect(state.snapHintActive).toBe(false);

  // At 0.15 * cellW: inside 0.21 medium hint zone
  await page.evaluate(
    ([tx, ty, dx]) => {
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 31,
          pointerType: 'touch',
          clientX: tx + dx,
          clientY: ty + 56,
          bubbles: true,
        })
      );
    },
    [target.x, target.y, cellW * 0.15]
  );
  await page.waitForTimeout(40);
  state = await page.evaluate(() => window.__PUZZLE_DEBUG__.getState());
  expect(state.inSnapZone).toBe(true);
  expect(state.snapHintActive).toBe(true);

  // Cancel drag cleanly without placing piece 0
  await page.evaluate(() => {
    window.dispatchEvent(
      new PointerEvent('pointercancel', {
        pointerId: 31,
        pointerType: 'touch',
        clientX: 10,
        clientY: 10,
        bubbles: true,
      })
    );
  });
  await page.waitForTimeout(100);

  // Switch snap hint to 低 (low: completely disabled)
  await page.locator('#gallery-btn').dispatchEvent('pointerdown', {
    pointerId: 32,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
  });
  await page.waitForSelector('#gallery-modal.is-open');
  await page.locator('#snap-hint-row [data-snap-hint="low"]').click();
  await expect(page.locator('#snap-hint-desc')).toHaveText('完全關閉提示');
  await page.click('#gallery-close-btn');

  // Switch back to table, drag piece 0 directly onto target center -> hint stays off, release still snaps!
  await page.locator('#dock-table-btn').dispatchEvent('pointerdown', {
    pointerId: 33,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
  });
  await page.waitForTimeout(350);
  await slot0.scrollIntoViewIfNeeded();
  const box2 = (await slot0.boundingBox())!;
  await page.evaluate(
    ([x, y]) => {
      const el = document.querySelector('.piece-slot[data-piece-id="0"]')!;
      el.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 34,
          pointerType: 'touch',
          clientX: x,
          clientY: y,
          bubbles: true,
        })
      );
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 34,
          pointerType: 'touch',
          clientX: x,
          clientY: y - 70,
          bubbles: true,
        })
      );
    },
    [box2.x + box2.width / 2, box2.y + box2.height / 2]
  );
  await page.waitForTimeout(350);

  const target2 = (await page.evaluate(() => window.__PUZZLE_DEBUG__.getPieceTargetCenter(0)))!;
  await page.evaluate(
    ([tx, ty]) => {
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 34,
          pointerType: 'touch',
          clientX: tx,
          clientY: ty + 56,
          bubbles: true,
        })
      );
    },
    [target2.x, target2.y]
  );
  await page.waitForTimeout(50);
  state = await page.evaluate(() => window.__PUZZLE_DEBUG__.getState());
  expect(state.inSnapZone).toBe(true);
  expect(state.snapHintActive).toBe(false);

  await page.evaluate(
    ([tx, ty]) => {
      window.dispatchEvent(
        new PointerEvent('pointerup', {
          pointerId: 34,
          pointerType: 'touch',
          clientX: tx,
          clientY: ty + 56,
          bubbles: true,
        })
      );
    },
    [target2.x, target2.y]
  );
  await page.waitForFunction(() => window.__PUZZLE_DEBUG__.getState().placedCount === 1);

  // Select 96-piece (8x12) difficulty and verify persistence + piece count + edge count (36)
  await page.locator('#gallery-btn').dispatchEvent('pointerdown', {
    pointerId: 35,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
  });
  await page.waitForSelector('#gallery-modal.is-open');
  await page.locator('#difficulty-row [data-difficulty-id="8x12"]').click();
  await page.waitForFunction(
    () =>
      !document.querySelector('#loading-overlay')!.classList.contains('is-visible') &&
      window.__PUZZLE_DEBUG__.getState().totalPieces === 96
  );

  await expect(page.locator('#piece-grid .piece-slot')).toHaveCount(96);
  await expect(page.locator('#edge-filter-count')).toHaveText('36');
  await expect(page.locator('#header-progress')).toHaveText('0 / 96');

  // Reload to verify both 8x12 difficulty and low snap hint level persist
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__PUZZLE_DEBUG__?.getState().totalPieces === 96);
  const reloaded = await page.evaluate(() => window.__PUZZLE_DEBUG__.getState());
  expect(reloaded.difficultyId).toBe('8x12');
  expect(reloaded.snapHintLevel).toBe('low');
  expect(consoleErrors).toEqual([]);
});
