import { SPRITE_PAD_RATIO, tracePiecePath } from '../core/jigsawGeometry';
import type { PuzzleSession } from '../core/puzzleEngine';
import type { PuzzlePiece } from '../core/types';

const POPUP_SIZE = 168;
const CANVAS_SIZE = 148;

/**
 * High-resolution Long-Press Magnifier rendered directly from the full-res source canvas
 * and positioned cleanly above the user's finger.
 */
export class MagnifierPopup {
  private root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private badgeEl: HTMLElement;
  private swatchEl: HTMLElement;
  private visible = false;
  private activePieceId: number | null = null;

  constructor(
    root: HTMLElement,
    canvas: HTMLCanvasElement,
    badgeEl: HTMLElement,
    swatchEl: HTMLElement
  ) {
    this.root = root;
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法初始化放大鏡畫布');
    this.ctx = ctx;
    this.badgeEl = badgeEl;
    this.swatchEl = swatchEl;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(CANVAS_SIZE * dpr);
    this.canvas.height = Math.round(CANVAS_SIZE * dpr);
    this.canvas.style.width = `${CANVAS_SIZE}px`;
    this.canvas.style.height = `${CANVAS_SIZE}px`;
  }

  public isOpen(): boolean {
    return this.visible;
  }

  public getActivePieceId(): number | null {
    return this.activePieceId;
  }

  public show(
    session: PuzzleSession,
    piece: PuzzlePiece,
    anchorX: number,
    anchorY: number
  ): void {
    this.renderHighResPiece(session, piece);

    // Update badge metadata (corner / edge / inner + cluster color swatch)
    const cluster = session.clusters.find((c) => c.id === piece.clusterId);
    const kindLabel = piece.isCorner
      ? '角落碎片'
      : piece.isEdge
        ? '邊框碎片'
        : '內部碎片';
    this.badgeEl.textContent = cluster ? `${kindLabel} · ${cluster.name}` : kindLabel;
    this.swatchEl.style.backgroundColor = cluster?.hex ?? '#8C7B6B';

    this.positionAbovePoint(anchorX, anchorY);

    this.visible = true;
    this.activePieceId = piece.id;
    this.root.classList.add('is-visible');
    this.root.setAttribute('aria-hidden', 'false');
  }

  public hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.activePieceId = null;
    this.root.classList.remove('is-visible');
    this.root.setAttribute('aria-hidden', 'true');
  }

  private positionAbovePoint(anchorX: number, anchorY: number): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 14;
    const totalW = POPUP_SIZE;
    const totalH = POPUP_SIZE + 26;

    // Center horizontally above finger, clamped inside viewport
    let left = anchorX - totalW / 2;
    left = Math.max(margin, Math.min(vw - totalW - margin, left));

    // Place well above finger (clear of thumb)
    let top = anchorY - totalH - 46;
    if (top < margin + 12) {
      // If pressing near the very top bar, keep visible near top and nudge slightly sideways
      top = Math.max(margin + 10, Math.min(vh - totalH - margin, anchorY + 42));
    }

    this.root.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  /**
   * Draws the piece at crisp high resolution directly from session.sourceCanvas.
   */
  private renderHighResPiece(session: PuzzleSession, piece: PuzzlePiece): void {
    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const aspect = session.sourceCellW / session.sourceCellH;
    const maxSpan = CANVAS_SIZE / (1 + SPRITE_PAD_RATIO * 2);
    let cellW = maxSpan;
    let cellH = cellW / aspect;
    if (cellH > maxSpan) {
      cellH = maxSpan;
      cellW = cellH * aspect;
    }

    const x = (CANVAS_SIZE - cellW) / 2;
    const y = (CANVAS_SIZE - cellH) / 2;

    // Soft elevated drop shadow behind crisp magnified piece
    ctx.save();
    tracePiecePath(ctx, piece.edges, x, y, cellW, cellH);
    ctx.shadowColor = 'rgba(42, 28, 14, 0.24)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = '#EFE7DA';
    ctx.fill();
    ctx.restore();

    // Clip to jigsaw silhouette and sample directly from high-res sourceCanvas
    ctx.save();
    tracePiecePath(ctx, piece.edges, x, y, cellW, cellH);
    ctx.clip();

    const padX = cellW * SPRITE_PAD_RATIO;
    const padY = cellH * SPRITE_PAD_RATIO;
    const srcPadX = session.sourceCellW * SPRITE_PAD_RATIO;
    const srcPadY = session.sourceCellH * SPRITE_PAD_RATIO;

    const rawSx = piece.col * session.sourceCellW - srcPadX;
    const rawSy = piece.row * session.sourceCellH - srcPadY;
    const rawSw = session.sourceCellW + srcPadX * 2;
    const rawSh = session.sourceCellH + srcPadY * 2;

    const clampedSx = Math.max(0, rawSx);
    const clampedSy = Math.max(0, rawSy);
    const clampedEx = Math.min(session.sourceCanvas.width, rawSx + rawSw);
    const clampedEy = Math.min(session.sourceCanvas.height, rawSy + rawSh);
    const clampedSw = Math.max(1, clampedEx - clampedSx);
    const clampedSh = Math.max(1, clampedEy - clampedSy);

    const destW = cellW + padX * 2;
    const destH = cellH + padY * 2;
    const dx = x - padX + ((clampedSx - rawSx) / rawSw) * destW;
    const dy = y - padY + ((clampedSy - rawSy) / rawSh) * destH;
    const dw = (clampedSw / rawSw) * destW;
    const dh = (clampedSh / rawSh) * destH;

    ctx.drawImage(
      session.sourceCanvas,
      clampedSx,
      clampedSy,
      clampedSw,
      clampedSh,
      dx,
      dy,
      dw,
      dh
    );

    // Subtle crisp bevel inside magnifier
    ctx.save();
    ctx.translate(1, 1);
    tracePiecePath(ctx, piece.edges, x, y, cellW, cellH);
    ctx.strokeStyle = 'rgba(255, 252, 244, 0.45)';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();

    ctx.restore(); // end clip

    tracePiecePath(ctx, piece.edges, x, y, cellW, cellH);
    ctx.strokeStyle = 'rgba(54, 40, 26, 0.34)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.restore();
  }
}
