import type { EdgeType, PieceEdges } from './types';

/**
 * Maximum tab protrusion relative to side length.
 * Used to compute sprite padding so interlocking tabs never clip.
 */
export const TAB_DEPTH_RATIO = 0.225;
export const SPRITE_PAD_RATIO = 0.31;

/**
 * Deterministic Mulberry32 PRNG so saved games always restore identical piece shapes.
 */
export function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates an interlocking matrix of piece edges (rows x cols).
 * Neighboring pieces always share complementary edges (+1 vs -1).
 * Outer border edges are always 0 (flat).
 */
export function generateEdgeGrid(
  rows: number,
  cols: number,
  seedStr: string
): PieceEdges[][] {
  const rng = createSeededRng(seedStr);
  const grid: PieceEdges[][] = [];

  for (let r = 0; r < rows; r++) {
    const rowEdges: PieceEdges[] = [];
    for (let c = 0; c < cols; c++) {
      const top: EdgeType = r === 0 ? 0 : ((-grid[r - 1][c].bottom) as EdgeType);
      const left: EdgeType = c === 0 ? 0 : ((-rowEdges[c - 1].right) as EdgeType);
      const right: EdgeType =
        c === cols - 1 ? 0 : rng() < 0.5 ? 1 : -1;
      const bottom: EdgeType =
        r === rows - 1 ? 0 : rng() < 0.5 ? 1 : -1;

      rowEdges.push({ top, right, bottom, left });
    }
    grid.push(rowEdges);
  }

  return grid;
}

/**
 * Traces a single classic interlocking jigsaw edge from (x1, y1) to (x2, y2).
 * `sign` = +1 protrudes to the left-hand normal of the segment (outward for clockwise trace),
 * `sign` = -1 indents inward, `sign` = 0 draws a straight flat border edge.
 */
function traceJigsawEdge(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  sign: EdgeType
): void {
  if (sign === 0) {
    ctx.lineTo(x2, y2);
    return;
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  // Unit tangent (tx, ty) along edge
  const tx = dx / len;
  const ty = dy / len;
  // Outward unit normal for clockwise rectangle traversal: (ty, -tx)
  const nx = ty * sign;
  const ny = -tx * sign;

  // Helper mapping normalized edge coordinates (u along edge 0..1, v along normal)
  const px = (u: number, v: number) => x1 + (tx * u + nx * v) * len;
  const py = (u: number, v: number) => y1 + (ty * u + ny * v) * len;

  const d = TAB_DEPTH_RATIO;

  // Classic graceful jigsaw silhouette: gentle shoulder -> narrow neck -> rounded bulb -> neck -> shoulder
  ctx.bezierCurveTo(
    px(0.18, 0.0),
    py(0.18, 0.0),
    px(0.32, -0.045),
    py(0.32, -0.045),
    px(0.38, 0.03),
    py(0.38, 0.03)
  );
  ctx.bezierCurveTo(
    px(0.415, 0.085),
    py(0.415, 0.085),
    px(0.34, d * 0.92),
    py(0.34, d * 0.92),
    px(0.5, d),
    py(0.5, d)
  );
  ctx.bezierCurveTo(
    px(0.66, d * 0.92),
    py(0.66, d * 0.92),
    px(0.585, 0.085),
    py(0.585, 0.085),
    px(0.62, 0.03),
    py(0.62, 0.03)
  );
  ctx.bezierCurveTo(
    px(0.68, -0.045),
    py(0.68, -0.045),
    px(0.82, 0.0),
    py(0.82, 0.0),
    x2,
    y2
  );
}

/**
 * Traces the complete closed jigsaw piece path in clockwise order.
 * (x, y) is the top-left corner of the piece's core cell (excluding tab padding).
 */
export function tracePiecePath(
  ctx: CanvasRenderingContext2D,
  edges: PieceEdges,
  x: number,
  y: number,
  cellW: number,
  cellH: number
): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  // Top edge: left -> right
  traceJigsawEdge(ctx, x, y, x + cellW, y, edges.top);
  // Right edge: top -> bottom
  traceJigsawEdge(ctx, x + cellW, y, x + cellW, y + cellH, edges.right);
  // Bottom edge: right -> left
  traceJigsawEdge(ctx, x + cellW, y + cellH, x, y + cellH, edges.bottom);
  // Left edge: bottom -> top
  traceJigsawEdge(ctx, x, y + cellH, x, y, edges.left);
  ctx.closePath();
}
