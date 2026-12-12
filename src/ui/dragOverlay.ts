import type { PuzzlePiece } from '../core/types';

/** Touch upward offset in CSS pixels (spec: 50-60px above finger) */
export const TOUCH_OFFSET_Y = 56;

interface ActiveDragVisual {
  piece: PuzzlePiece;
  pointerX: number;
  pointerY: number;
  targetOffsetY: number;
  currentOffsetY: number;
  currentCellW: number;
  currentCellH: number;
  targetCellW: number;
  targetCellH: number;
  inSnapZone: boolean;
}

interface FlightAnimation {
  piece: PuzzlePiece;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  fromCellW: number;
  fromCellH: number;
  toCellW: number;
  toCellH: number;
  fromAlpha: number;
  toAlpha: number;
  startTime: number;
  duration: number;
  onComplete: () => void;
}

/**
 * Full-screen top-level Canvas 2D overlay rendering the lifted/dragging piece
 * across seamless Board <-> Piece Table transitions, plus ease-out snap & return flights.
 */
export class DragOverlay {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private width = window.innerWidth;
  private height = window.innerHeight;
  private activeDrag: ActiveDragVisual | null = null;
  private flights: FlightAnimation[] = [];
  private rafId: number | null = null;
  private lastTime = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法初始化拖曳圖層畫布');
    this.ctx = ctx;
    this.resize();
    window.addEventListener('resize', this.handleResize);
  }

  private handleResize = () => {
    this.resize();
    this.renderFrame(performance.now(), 0.016);
  };

  public resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
  }

  public startDrag(opts: {
    piece: PuzzlePiece;
    pointerX: number;
    pointerY: number;
    useTouchOffset: boolean;
    startCellW: number;
    startCellH: number;
    targetCellW: number;
    targetCellH: number;
  }): void {
    const targetOffsetY = opts.useTouchOffset ? TOUCH_OFFSET_Y : 0;
    this.activeDrag = {
      piece: opts.piece,
      pointerX: opts.pointerX,
      pointerY: opts.pointerY,
      targetOffsetY,
      // Apply immediate upward offset so the very first frame is unobstructed and deterministic
      currentOffsetY: targetOffsetY,
      currentCellW: opts.startCellW,
      currentCellH: opts.startCellH,
      targetCellW: opts.targetCellW,
      targetCellH: opts.targetCellH,
      inSnapZone: false,
    };
    this.ensureLoop();
  }

  public updateDragPointer(pointerX: number, pointerY: number): void {
    if (!this.activeDrag) return;
    this.activeDrag.pointerX = pointerX;
    this.activeDrag.pointerY = pointerY;
  }

  public setDragTargetCellSize(targetCellW: number, targetCellH: number): void {
    if (!this.activeDrag) return;
    this.activeDrag.targetCellW = targetCellW;
    this.activeDrag.targetCellH = targetCellH;
  }

  public setInSnapZone(inSnapZone: boolean): void {
    if (!this.activeDrag) return;
    this.activeDrag.inSnapZone = inSnapZone;
  }

  /**
   * Returns the offset visual center used as the single source of truth
   * for ALL drop-zone and magnetic snap distance checks.
   */
  public getVisualCenter(): { x: number; y: number } | null {
    if (!this.activeDrag) return null;
    return {
      x: this.activeDrag.pointerX,
      y: this.activeDrag.pointerY - this.activeDrag.currentOffsetY,
    };
  }

  public getCurrentVisualMetrics(): {
    x: number;
    y: number;
    cellW: number;
    cellH: number;
  } | null {
    if (!this.activeDrag) return null;
    return {
      x: this.activeDrag.pointerX,
      y: this.activeDrag.pointerY - this.activeDrag.currentOffsetY,
      cellW: this.activeDrag.currentCellW,
      cellH: this.activeDrag.currentCellH,
    };
  }

  public clearDrag(): void {
    this.activeDrag = null;
    if (this.flights.length === 0) {
      this.clearCanvas();
    }
  }

  /**
   * Launches an ease-out flight animation (used for magnetic snap lock-in or return to table).
   */
  public animateFlight(opts: {
    piece: PuzzlePiece;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    fromCellW: number;
    fromCellH: number;
    toCellW: number;
    toCellH: number;
    fromAlpha?: number;
    toAlpha?: number;
    duration?: number;
    onComplete: () => void;
  }): void {
    this.flights.push({
      piece: opts.piece,
      fromX: opts.fromX,
      fromY: opts.fromY,
      toX: opts.toX,
      toY: opts.toY,
      fromCellW: opts.fromCellW,
      fromCellH: opts.fromCellH,
      toCellW: opts.toCellW,
      toCellH: opts.toCellH,
      fromAlpha: opts.fromAlpha ?? 1,
      toAlpha: opts.toAlpha ?? 1,
      startTime: performance.now(),
      duration: opts.duration ?? 180,
      onComplete: opts.onComplete,
    });
    this.ensureLoop();
  }

  public cancelAll(): void {
    this.activeDrag = null;
    const pending = this.flights.splice(0);
    for (const f of pending) {
      f.onComplete();
    }
    this.clearCanvas();
  }

  private ensureLoop(): void {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    const tick = (now: number) => {
      if (document.hidden) {
        this.rafId = null;
        return;
      }
      // Framerate-independent dt with safe upper clamp (prevents jumps on low-power refresh)
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;
      this.renderFrame(now, dt);

      if (this.activeDrag !== null || this.flights.length > 0) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private clearCanvas(): void {
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  private renderFrame(now: number, dt: number): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Render active flight animations (magnetic snap / return)
    const remainingFlights: FlightAnimation[] = [];
    const completedCallbacks: Array<() => void> = [];

    for (const f of this.flights) {
      const rawT = Math.min(1, (now - f.startTime) / f.duration);
      if (rawT >= 1) {
        completedCallbacks.push(f.onComplete);
        continue;
      }

      // Cubic ease-out
      const ease = 1 - Math.pow(1 - rawT, 3);
      const x = f.fromX + (f.toX - f.fromX) * ease;
      const y = f.fromY + (f.toY - f.fromY) * ease;
      const cellW = f.fromCellW + (f.toCellW - f.fromCellW) * ease;
      const cellH = f.fromCellH + (f.toCellH - f.fromCellH) * ease;
      const alpha = f.fromAlpha + (f.toAlpha - f.fromAlpha) * ease;
      const elevation = (1 - ease) * 0.65;

      this.drawPieceCentered(ctx, f.piece, x, y, cellW, cellH, elevation, alpha);
      remainingFlights.push(f);
    }
    this.flights = remainingFlights;

    // 2. Render active dragged piece with smooth dt-based scale interpolation
    if (this.activeDrag) {
      const d = this.activeDrag;
      const lerpAlpha = 1 - Math.exp(-16 * dt);
      d.currentCellW += (d.targetCellW - d.currentCellW) * lerpAlpha;
      d.currentCellH += (d.targetCellH - d.currentCellH) * lerpAlpha;
      d.currentOffsetY += (d.targetOffsetY - d.currentOffsetY) * lerpAlpha;

      const vx = d.pointerX;
      const vy = d.pointerY - d.currentOffsetY;
      const elevation = d.inSnapZone ? 0.35 : 1.0;

      this.drawPieceCentered(
        ctx,
        d.piece,
        vx,
        vy,
        d.currentCellW,
        d.currentCellH,
        elevation,
        1
      );
    }

    for (const cb of completedCallbacks) {
      cb();
    }
  }

  private drawPieceCentered(
    ctx: CanvasRenderingContext2D,
    piece: PuzzlePiece,
    centerX: number,
    centerY: number,
    cellW: number,
    cellH: number,
    elevation: number,
    alpha: number
  ): void {
    const scaleX = cellW / piece.spriteCellW;
    const scaleY = cellH / piece.spriteCellH;
    const drawW = piece.sprite.width * scaleX;
    const drawH = piece.sprite.height * scaleY;
    const drawX = centerX - drawW / 2;
    const drawY = centerY - drawH / 2;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    if (elevation > 0.05) {
      ctx.shadowColor = `rgba(42, 28, 14, ${0.14 + elevation * 0.22})`;
      ctx.shadowBlur = 6 + elevation * 16;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 3 + elevation * 11;
    }
    ctx.drawImage(piece.sprite, drawX, drawY, drawW, drawH);
    ctx.restore();
  }

  public dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
