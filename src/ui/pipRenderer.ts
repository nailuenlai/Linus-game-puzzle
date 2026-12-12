import { tracePiecePath } from '../core/jigsawGeometry';
import type { PuzzleSession } from '../core/puzzleEngine';

/**
 * Renders the live corner Picture-in-Picture mini-board inside the Piece Table View
 * so players can spot missing slots at a glance while scanning pieces.
 */
export class PipRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private session: PuzzleSession | null = null;
  private cssW = 78;
  private cssH = 104;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法初始化 PiP 畫布');
    this.ctx = ctx;
  }

  public setSession(session: PuzzleSession): void {
    this.session = session;
    const aspect = session.cols / session.rows;
    this.cssH = 102;
    this.cssW = Math.round(this.cssH * aspect);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.cssW * dpr);
    this.canvas.height = Math.round(this.cssH * dpr);
    this.canvas.style.width = `${this.cssW}px`;
    this.canvas.style.height = `${this.cssH}px`;
    this.render();
  }

  public render(): void {
    const session = this.session;
    if (!session) return;
    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.cssW;
    const h = this.cssH;
    const cellW = w / session.cols;
    const cellH = h / session.rows;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Warm recessed paper background
    ctx.fillStyle = '#F2EADD';
    ctx.fillRect(0, 0, w, h);

    // Very subtle ghost image for spatial orientation
    ctx.save();
    ctx.globalAlpha = 0.25;
    ctx.drawImage(session.sourceCanvas, 0, 0, w, h);
    ctx.restore();

    // Subtle missing-piece slots
    ctx.strokeStyle = 'rgba(92, 72, 50, 0.24)';
    ctx.lineWidth = 0.75;
    for (const p of session.pieces) {
      if (p.placed) continue;
      const px = p.col * cellW;
      const py = p.row * cellH;
      ctx.fillStyle = 'rgba(247, 241, 231, 0.45)';
      ctx.fillRect(px + 0.5, py + 0.5, cellW - 1, cellH - 1);
      tracePiecePath(ctx, p.edges, px, py, cellW, cellH);
      ctx.stroke();
    }

    // Placed pieces rendered crisp in full color
    for (const p of session.pieces) {
      if (!p.placed) continue;
      const px = p.col * cellW;
      const py = p.row * cellH;
      const sx = cellW / p.spriteCellW;
      const sy = cellH / p.spriteCellH;
      ctx.drawImage(
        p.sprite,
        px - p.spritePad * sx,
        py - p.spritePad * sy,
        p.sprite.width * sx,
        p.sprite.height * sy
      );
    }

    ctx.restore();
  }
}
