export type EdgeType = -1 | 0 | 1; // -1 = blank (inward), 0 = flat border, +1 = tab (outward)

export interface PieceEdges {
  top: EdgeType;
  right: EdgeType;
  bottom: EdgeType;
  left: EdgeType;
}

export interface ColorCluster {
  id: number;
  name: string;
  hex: string;
  rgb: [number, number, number];
  hsl: [number, number, number]; // h: 0..360, s: 0..1, l: 0..1
}

export interface PuzzlePiece {
  id: number;
  row: number;
  col: number;
  edges: PieceEdges;
  isEdge: boolean;
  isCorner: boolean;
  placed: boolean;
  clusterId: number;
  dominantRgb: [number, number, number];
  dominantHsl: [number, number, number];
  /** Pre-rendered piece canvas including tab padding on all sides */
  sprite: HTMLCanvasElement;
  /** Core cell dimensions in sprite pixel coordinates */
  spriteCellW: number;
  spriteCellH: number;
  /** Padding around core cell in sprite pixel coordinates */
  spritePad: number;
  /** Random display order index on Piece Table */
  tableOrder: number;
}

export interface PuzzleDefinition {
  id: string;
  title: string;
  subtitle: string;
  imageUrl: string;
  accentColor: string;
  isCustom?: boolean;
}

export interface DifficultyOption {
  id: string;
  label: string;
  cols: number;
  rows: number;
  total: number;
}

export type SnapHintLevel = 'high' | 'medium' | 'low';

export interface SnapHintOption {
  id: SnapHintLevel;
  label: string;
  description: string;
  radiusMultiplier: number;
}

export type ViewMode = 'board' | 'table';

export interface BoardMetrics {
  canvasW: number;
  canvasH: number;
  boardX: number;
  boardY: number;
  boardW: number;
  boardH: number;
  cellW: number;
  cellH: number;
}

export interface SnapFeedback {
  pieceId: number;
  startTime: number;
  duration: number;
}

export interface SavedProgress {
  puzzleId: string;
  difficultyId: string;
  placedIds: number[];
  elapsedMs: number;
  updatedAt: number;
}
