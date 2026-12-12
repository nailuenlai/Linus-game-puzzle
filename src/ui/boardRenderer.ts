import { tracePiecePath } from '../core/jigsawGeometry';
import type { PuzzleSession } from '../core/puzzleEngine';
import type { BoardMetrics, PuzzlePiece, SnapFeedback } from '../core/types';

export class BoardRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private container: HTMLElement;
  private resizeObserver: ResizeObserver;
  private session: PuzzleSession | null = null;
  private showGuide = true;
  private highlightPiece: PuzzlePiece | null = null;
  private snapFeedbacks: SnapFeedback[] = [];
  private rafId: number | null = null;
  private dpr = 1;
  private metrics: BoardMetrics = {
    canvasW: 320,
    canvasH: 420,
    boardX: 12,
    boardY: 12,
    boardW: 296,
    boardH: 396,
    cellW: 74,
    cellH: 66,
  };

  constructor(canvas: HTMLCanvasElement, container: HTMLElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法初始化拼圖盤面 2D Context');
    this.ctx = ctx;
    this.container = container;

    this.resizeObserver = new ResizeObserver(() => {
      this.resize();
      this.renderNow();
    });
    this.resizeObserver.observe(this.container);
    this.resize();
  }

  public setSession(session: PuzzleSession): void {
    this.session = session;
    this.highlightPiece = null;
    this.snapFeedbacks = [];
    this.resize();
    this.renderNow();
  }

  public setShowGuide(show: boolean): void {
    this.showGuide = show;
    this.renderNow();
  }

  public setHighlightPiece(piece: PuzzlePiece | null): void {
    if (this.highlightPiece?.id === piece?.id) return;
    this.highlightPiece = piece;
    if (piece) {
      this.ensureLoop();
    } else {
      this.renderNow();
    }
  }

  public triggerSnapFeedback(pieceId: number): void {
    const now = performance.now();
    this.snapFeedbacks.push({
      pieceId,
      startTime: now,
      duration: 360,
    });
    this.render(now);
    this.ensureLoop();
  }

  public getMetrics(): BoardMetrics {
    return this.metrics;
  }

  /**
   * Returns the target center of a piece in viewport (clientX, clientY) coordinates.
   */
  public getPieceTargetViewportCenter(piece: PuzzlePiece): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const { boardX, boardY, cellW, cellH } = this.metrics;
    return {
      x: rect.left + boardX + (piece.col + 0.5) * cellW,
      y: rect.top + boardY + (piece.row + 0.5) * cellH,
    };
  }

  public resize(): void {
    const rect = this.container.getBoundingClientRect();
    const cssW = Math.max(200, Math.floor(rect.width));
    const cssH = Math.max(240, Math.floor(rect.height));

    // Cap DPR at 2 for mobile Safari thermal & memory discipline
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;

    const cols = this.session?.cols ?? 4;
    const rows = this.session?.rows ?? 6;
    const padX = Math.min(18, Math.max(10, cssW * 0.035));
    const padY = Math.min(18, Math.max(10, cssH * 0.025));
    const availW = Math.max(120, cssW - padX * 2);
    const availH = Math.max(120, cssH - padY * 2);

    const aspect = cols / rows;
    let boardW = availW;
    let boardH = boardW / aspect;
    if (boardH > availH) {
      boardH = availH;
      boardW = boardH * aspect;
    }

    // Align cell size cleanly to half-pixels to keep seams sharp
    const cellW = Math.floor((boardW / cols) * 2) / 2;
    const cellH = Math.floor((boardH / rows) * 2) / 2;
    boardW = cellW * cols;
    boardH = cellH * rows;

    const boardX = Math.round((cssW - boardW) / 2);
    const boardY = Math.round((cssH - boardH) / 2);

    this.metrics = {
      canvasW: cssW,
      canvasH: cssH,
      boardX,
      boardY,
      boardW,
      boardH,
      cellW,
      cellH,
    };
  }

  private ensureLoop(): void {
    if (this.rafId !== null) return;
    const tick = (now: number) => {
      if (document.hidden) {
        this.rafId = null;
        return;
      }
      this.render(now);
      const stillAnimating =
        this.highlightPiece !== null || this.snapFeedbacks.length > 0;
      if (stillAnimating) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public renderNow(): void {
    this.render(performance.now());
  }

  private render(now: number): void {
    const ctx = this.ctx;
    const { canvasW, canvasH, boardX, boardY, boardW, boardH, cellW, cellH } =
      this.metrics;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, canvasW, canvasH);

    // 1. Recessed warm wood/linen tray behind puzzle board
    const trayRadius = 14;
    const frameThickness = 8;
    ctx.save();
    ctx.shadowColor = 'rgba(66, 46, 26, 0.14)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 8;
    this.roundRect(
      ctx,
      boardX - frameThickness,
      boardY - frameThickness,
      boardW + frameThickness * 2,
      boardH + frameThickness * 2,
      trayRadius
    );
    ctx.fillStyle = '#E6DCCB';
    ctx.fill();
    ctx.restore();

    // Subtle tray bevel stroke
    this.roundRect(
      ctx,
      boardX - frameThickness,
      boardY - frameThickness,
      boardW + frameThickness * 2,
      boardH + frameThickness * 2,
      trayRadius
    );
    ctx.strokeStyle = 'rgba(130, 102, 72, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Inner recessed felt surface
    ctx.save();
    this.roundRect(ctx, boardX, boardY, boardW, boardH, 4);
    ctx.fillStyle = '#F7F2E8';
    ctx.fill();
    ctx.clip();

    const session = this.session;
    if (session) {
      // 2. Optional translucent ghost guide image
      if (this.showGuide) {
        ctx.save();
        ctx.globalAlpha = 0.2;
        ctx.drawImage(session.sourceCanvas, boardX, boardY, boardW, boardH);
        ctx.restore();
      }

      // 3. Subtle etched jigsaw outlines for unplaced slots
      ctx.save();
      ctx.strokeStyle = this.showGuide
        ? 'rgba(84, 65, 45, 0.19)'
        : 'rgba(112, 89, 64, 0.22)';
      ctx.lineWidth = 1;
      for (const piece of session.pieces) {
        if (piece.placed) continue;
        const px = boardX + piece.col * cellW;
        const py = boardY + piece.row * cellH;
        tracePiecePath(ctx, piece.edges, px, py, cellW, cellH);
        ctx.stroke();
      }
      ctx.restore();

      // 4. Placed pieces (cleanly interlocked)
      // Prune completed snap animations
      this.snapFeedbacks = this.snapFeedbacks.filter(
        (fb) => now - fb.startTime < fb.duration
      );
      const feedbackMap = new Map<number, SnapFeedback>();
      for (const fb of this.snapFeedbacks) {
        feedbackMap.set(fb.pieceId, fb);
      }

      // Draw settled pieces first, then animating pieces on top so micro-bounce never clips beneath neighbors
      const animatingPieces: PuzzlePiece[] = [];
      for (const piece of session.pieces) {
        if (!piece.placed) continue;
        if (feedbackMap.has(piece.id)) {
          animatingPieces.push(piece);
          continue;
        }
        this.drawPlacedPiece(ctx, piece, boardX, boardY, cellW, cellH, 1, 0);
      }

      for (const piece of animatingPieces) {
        const fb = feedbackMap.get(piece.id)!;
        const t = Math.min(1, (now - fb.startTime) / fb.duration);
        // Gentle elastic settle pop: 1 -> 1.045 -> 1
        const pop = 1 + Math.sin(t * Math.PI) * 0.048 * (1 - t * 0.35);
        const glowAlpha = Math.pow(1 - t, 1.5);
        this.drawPlacedPiece(ctx, piece, boardX, boardY, cellW, cellH, pop, glowAlpha);
      }
    }

    // Inner recessed lip shadow
    ctx.strokeStyle = 'rgba(72, 52, 32, 0.2)';
    ctx.lineWidth = 2;
    ctx.strokeRect(boardX, boardY, boardW, boardH);
    ctx.restore(); // end inner board clip

    // 5. Magnetic Snap Target Highlight (drawn outside board clip so protruding tabs glow cleanly)
    if (session && this.highlightPiece && !this.highlightPiece.placed) {
      const p = this.highlightPiece;
      const px = boardX + p.col * cellW;
      const py = boardY + p.row * cellH;
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.008);

      ctx.save();
      tracePiecePath(ctx, p.edges, px, py, cellW, cellH);
      ctx.fillStyle = `rgba(235, 168, 72, ${0.18 + pulse * 0.1})`;
      ctx.fill();

      ctx.shadowColor = 'rgba(218, 126, 42, 0.65)';
      ctx.shadowBlur = 10 + pulse * 6;
      ctx.strokeStyle = `rgba(214, 114, 34, ${0.78 + pulse * 0.2})`;
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // Inner bright highlight rim
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255, 248, 228, 0.85)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  private drawPlacedPiece(
    ctx: CanvasRenderingContext2D,
    piece: PuzzlePiece,
    boardX: number,
    boardY: number,
    cellW: number,
    cellH: number,
    scale: number,
    glowAlpha: number
  ): void {
    const px = boardX + piece.col * cellW;
    const py = boardY + piece.row * cellH;
    const scaleX = cellW / piece.spriteCellW;
    const scaleY = cellH / piece.spriteCellH;
    const drawPadX = piece.spritePad * scaleX;
    const drawPadY = piece.spritePad * scaleY;
    const drawW = piece.sprite.width * scaleX;
    const drawH = piece.sprite.height * scaleY;

    ctx.save();
    if (scale !== 1) {
      const cx = px + cellW / 2;
      const cy = py + cellH / 2;
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);
    }

    ctx.drawImage(piece.sprite, px - drawPadX, py - drawPadY, drawW, drawH);

    if (glowAlpha > 0.01) {
      ctx.save();
      tracePiecePath(ctx, piece.edges, px, py, cellW, cellH);
      ctx.strokeStyle = `rgba(255, 232, 162, ${glowAlpha * 0.95})`;
      ctx.lineWidth = 3.2;
      ctx.shadowColor = `rgba(232, 152, 54, ${glowAlpha * 0.85})`;
      ctx.shadowBlur = 12;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  public dispose(): void {
    this.resizeObserver.disconnect();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
