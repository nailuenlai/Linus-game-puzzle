import { clusterPieceColors, extractDominantColorFromCanvas } from './colorClustering';
import {
  SPRITE_PAD_RATIO,
  createSeededRng,
  generateEdgeGrid,
  tracePiecePath,
} from './jigsawGeometry';
import type { ColorCluster, DifficultyOption, PuzzleDefinition, PuzzlePiece } from './types';

export interface PuzzleSession {
  puzzle: PuzzleDefinition;
  difficulty: DifficultyOption;
  rows: number;
  cols: number;
  /** High-resolution cropped source canvas (exact cols:rows aspect ratio) for board ghost & magnifier */
  sourceCanvas: HTMLCanvasElement;
  sourceCellW: number;
  sourceCellH: number;
  pieces: PuzzlePiece[];
  clusters: ColorCluster[];
  dispose: () => void;
}

const MAX_SOURCE_LONG_SIDE = 1200;

/**
 * Loads an image from URL or Blob URL and decodes it asynchronously.
 */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`無法載入圖片：${url}`));
    img.src = url;
  });
}

/**
 * Center-crops the image to exact target aspect ratio (cols / rows) onto a normalized source canvas.
 */
function buildNormalizedSourceCanvas(
  img: HTMLImageElement,
  cols: number,
  rows: number
): HTMLCanvasElement {
  const targetRatio = cols / rows;
  const imgRatio = img.naturalWidth / img.naturalHeight;

  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (imgRatio > targetRatio) {
    sw = img.naturalHeight * targetRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else if (imgRatio < targetRatio) {
    sh = img.naturalWidth / targetRatio;
    sy = (img.naturalHeight - sh) / 2;
  }

  let outW: number;
  let outH: number;
  if (rows >= cols) {
    outH = Math.min(MAX_SOURCE_LONG_SIDE, Math.max(768, Math.round(sh)));
    outW = Math.round(outH * targetRatio);
  } else {
    outW = Math.min(MAX_SOURCE_LONG_SIDE, Math.max(768, Math.round(sw)));
    outH = Math.round(outW / targetRatio);
  }

  // Round to multiples of cols/rows so source cell sizes are exact integers
  outW = Math.max(cols * 96, Math.round(outW / cols) * cols);
  outH = Math.max(rows * 96, Math.round(outH / rows) * rows);

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('無法建立 2D 畫布');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
  return canvas;
}

/**
 * Renders a single jigsaw piece sprite with crisp clipping and subtle tactile 3D cardboard bevel.
 */
function renderPieceSprite(
  sourceCanvas: HTMLCanvasElement,
  row: number,
  col: number,
  sourceCellW: number,
  sourceCellH: number,
  edges: PuzzlePiece['edges']
): {
  canvas: HTMLCanvasElement;
  cellW: number;
  cellH: number;
  pad: number;
} {
  // Cap sprite core cell at ~210px so 48 pieces stay lightweight on iOS Safari Jetsam memory budget
  const scale = Math.min(1, 210 / Math.max(sourceCellW, sourceCellH));
  const cellW = Math.max(72, Math.round(sourceCellW * scale));
  const cellH = Math.max(72, Math.round(sourceCellH * scale));
  const pad = Math.ceil(Math.max(cellW, cellH) * SPRITE_PAD_RATIO);

  const canvas = document.createElement('canvas');
  canvas.width = cellW + pad * 2;
  canvas.height = cellH + pad * 2;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('無法建立碎片畫布');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // 1. Clip to jigsaw silhouette and draw source region (including neighbor bleed for protruding tabs)
  ctx.save();
  tracePiecePath(ctx, edges, pad, pad, cellW, cellH);
  ctx.clip();

  const srcPadX = (pad / cellW) * sourceCellW;
  const srcPadY = (pad / cellH) * sourceCellH;

  const rawSx = col * sourceCellW - srcPadX;
  const rawSy = row * sourceCellH - srcPadY;
  const rawSw = sourceCellW + srcPadX * 2;
  const rawSh = sourceCellH + srcPadY * 2;

  // Clamp source rect to sourceCanvas bounds to avoid Safari out-of-bounds drawImage quirks
  const clampedSx = Math.max(0, rawSx);
  const clampedSy = Math.max(0, rawSy);
  const clampedEx = Math.min(sourceCanvas.width, rawSx + rawSw);
  const clampedEy = Math.min(sourceCanvas.height, rawSy + rawSh);
  const clampedSw = Math.max(1, clampedEx - clampedSx);
  const clampedSh = Math.max(1, clampedEy - clampedSy);

  const dx = ((clampedSx - rawSx) / rawSw) * canvas.width;
  const dy = ((clampedSy - rawSy) / rawSh) * canvas.height;
  const dw = (clampedSw / rawSw) * canvas.width;
  const dh = (clampedSh / rawSh) * canvas.height;

  ctx.drawImage(
    sourceCanvas,
    clampedSx,
    clampedSy,
    clampedSw,
    clampedSh,
    dx,
    dy,
    dw,
    dh
  );

  // 2. Subtle inner top-left highlight & bottom-right bevel for tactile puzzle-board depth
  ctx.save();
  ctx.translate(1.2, 1.2);
  tracePiecePath(ctx, edges, pad, pad, cellW, cellH);
  ctx.strokeStyle = 'rgba(255, 252, 242, 0.42)';
  ctx.lineWidth = Math.max(2, cellW * 0.018);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.translate(-1.2, -1.2);
  tracePiecePath(ctx, edges, pad, pad, cellW, cellH);
  ctx.strokeStyle = 'rgba(40, 28, 16, 0.34)';
  ctx.lineWidth = Math.max(2, cellW * 0.018);
  ctx.stroke();
  ctx.restore();

  ctx.restore(); // end clip

  // 3. Clean hairline outer rim so pieces stay crisp against both light and dark regions
  tracePiecePath(ctx, edges, pad, pad, cellW, cellH);
  ctx.strokeStyle = 'rgba(48, 36, 24, 0.28)';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  return { canvas, cellW, cellH, pad };
}

/**
 * Slices a puzzle image into interlocking jigsaw pieces, computes color clusters,
 * and prepares a shuffled 2D piece table order.
 */
export async function createPuzzleSession(
  puzzle: PuzzleDefinition,
  difficulty: DifficultyOption,
  placedIds: number[] = []
): Promise<PuzzleSession> {
  const img = await loadImage(puzzle.imageUrl);
  const { rows, cols } = difficulty;
  const sourceCanvas = buildNormalizedSourceCanvas(img, cols, rows);
  const sourceCellW = sourceCanvas.width / cols;
  const sourceCellH = sourceCanvas.height / rows;

  const seedStr = `${puzzle.id}::${cols}x${rows}`;
  const edgeGrid = generateEdgeGrid(rows, cols, seedStr);
  const placedSet = new Set(placedIds);

  // Deterministic shuffled order for the piece table
  const orderRng = createSeededRng(`${seedStr}::order`);
  const indices = Array.from({ length: rows * cols }, (_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(orderRng() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  const orderMap = new Map<number, number>();
  indices.forEach((pieceId, orderIdx) => {
    orderMap.set(pieceId, orderIdx);
  });

  const pieces: PuzzlePiece[] = [];
  const colorInputs: Array<{
    id: number;
    rgb: [number, number, number];
    hsl: [number, number, number];
  }> = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = r * cols + c;
      const edges = edgeGrid[r][c];
      const flatCount =
        (edges.top === 0 ? 1 : 0) +
        (edges.right === 0 ? 1 : 0) +
        (edges.bottom === 0 ? 1 : 0) +
        (edges.left === 0 ? 1 : 0);

      const spriteData = renderPieceSprite(
        sourceCanvas,
        r,
        c,
        sourceCellW,
        sourceCellH,
        edges
      );
      const { rgb, hsl } = extractDominantColorFromCanvas(spriteData.canvas);

      colorInputs.push({ id, rgb, hsl });
      pieces.push({
        id,
        row: r,
        col: c,
        edges,
        isEdge: flatCount >= 1,
        isCorner: flatCount >= 2,
        placed: placedSet.has(id),
        clusterId: 0,
        dominantRgb: rgb,
        dominantHsl: hsl,
        sprite: spriteData.canvas,
        spriteCellW: spriteData.cellW,
        spriteCellH: spriteData.cellH,
        spritePad: spriteData.pad,
        tableOrder: orderMap.get(id) ?? id,
      });
    }
  }

  const { clusters, assignments } = clusterPieceColors(colorInputs);
  for (const piece of pieces) {
    piece.clusterId = assignments.get(piece.id) ?? 0;
  }

  const dispose = () => {
    // Release backing store memory explicitly for Safari Jetsam safety
    sourceCanvas.width = 0;
    sourceCanvas.height = 0;
    for (const p of pieces) {
      p.sprite.width = 0;
      p.sprite.height = 0;
    }
  };

  return {
    puzzle,
    difficulty,
    rows,
    cols,
    sourceCanvas,
    sourceCellW,
    sourceCellH,
    pieces,
    clusters,
    dispose,
  };
}
