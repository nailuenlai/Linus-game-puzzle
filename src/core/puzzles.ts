import type {
  DifficultyOption,
  PuzzleDefinition,
  SnapHintLevel,
  SnapHintOption,
} from './types';

export const BUILTIN_PUZZLES: PuzzleDefinition[] = [
  {
    id: 'jiufen',
    title: '九份山城黃昏',
    subtitle: '紅燈籠與暮色海灣',
    imageUrl: './puzzles/jiufen.jpg',
    accentColor: '#C95A36',
  },
  {
    id: 'mediterranean',
    title: '地中海陽光海岸',
    subtitle: '白牆藍頂與碧藍海港',
    imageUrl: './puzzles/mediterranean.jpg',
    accentColor: '#247BA0',
  },
  {
    id: 'autumn-cabin',
    title: '秋日湖畔木屋',
    subtitle: '金楓松林與山中靜湖',
    imageUrl: './puzzles/autumn-cabin.jpg',
    accentColor: '#C57B27',
  },
  {
    id: 'balloon-valley',
    title: '花田熱氣球',
    subtitle: '晨光花海與彩繪氣球',
    imageUrl: './puzzles/balloon-valley.jpg',
    accentColor: '#B84A62',
  },
];

export const DIFFICULTIES: DifficultyOption[] = [
  { id: '3x4', label: '12 片', cols: 3, rows: 4, total: 12 },
  { id: '4x6', label: '24 片', cols: 4, rows: 6, total: 24 },
  { id: '5x7', label: '35 片', cols: 5, rows: 7, total: 35 },
  { id: '6x8', label: '48 片', cols: 6, rows: 8, total: 48 },
  { id: '8x12', label: '96 片', cols: 8, rows: 12, total: 96 },
];

export const DEFAULT_DIFFICULTY_ID = '4x6';
export const DEFAULT_PUZZLE_ID = 'jiufen';

export const SNAP_RADIUS_RATIO = 0.42; // 42% of board cell width (within 35%-45% spec)

export const SNAP_HINT_OPTIONS: ReadonlyArray<SnapHintOption> = [
  { id: 'high', label: '高', description: '標準提示距離', radiusMultiplier: 1 },
  { id: 'medium', label: '中', description: '提示距離縮短一半', radiusMultiplier: 0.5 },
  { id: 'low', label: '低', description: '完全關閉提示', radiusMultiplier: 0 },
];

export const DEFAULT_SNAP_HINT_LEVEL: SnapHintLevel = 'high';

export function isSnapHintLevel(value: unknown): value is SnapHintLevel {
  return value === 'high' || value === 'medium' || value === 'low';
}

export function getSnapHintRadius(cellW: number, level: SnapHintLevel): number {
  const option = SNAP_HINT_OPTIONS.find((item) => item.id === level);
  const multiplier = option ? option.radiusMultiplier : 1;
  return cellW * SNAP_RADIUS_RATIO * multiplier;
}

export function shouldShowSnapHint(
  dist: number,
  cellW: number,
  level: SnapHintLevel
): boolean {
  if (level === 'low') return false;
  return dist <= getSnapHintRadius(cellW, level);
}
