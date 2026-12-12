import { describe, expect, it } from 'vitest';
import { clusterPieceColors, rgbToHsl } from '../src/core/colorClustering';
import { generateEdgeGrid } from '../src/core/jigsawGeometry';
import { formatBytes, selectPhotosToEvict } from '../src/core/photoStore';
import {
  DIFFICULTIES,
  SNAP_RADIUS_RATIO,
  getSnapHintRadius,
  shouldShowSnapHint,
} from '../src/core/puzzles';

describe('jigsawGeometry', () => {
  it('generates flat outer edges and complementary interior edges', () => {
    const rows = 6;
    const cols = 4;
    const grid = generateEdgeGrid(rows, cols, 'jiufen::4x6');

    expect(grid.length).toBe(rows);
    for (let r = 0; r < rows; r++) {
      expect(grid[r].length).toBe(cols);
      for (let c = 0; c < cols; c++) {
        const e = grid[r][c];
        if (r === 0) expect(e.top).toBe(0);
        if (r === rows - 1) expect(e.bottom).toBe(0);
        if (c === 0) expect(e.left).toBe(0);
        if (c === cols - 1) expect(e.right).toBe(0);

        if (r > 0) {
          expect(e.top).toBe(-grid[r - 1][c].bottom);
          expect(Math.abs(e.top)).toBe(1);
        }
        if (c > 0) {
          expect(e.left).toBe(-grid[r][c - 1].right);
          expect(Math.abs(e.left)).toBe(1);
        }
      }
    }
  });

  it('is deterministic for identical seed strings', () => {
    const a = generateEdgeGrid(5, 7, 'seed-abc');
    const b = generateEdgeGrid(5, 7, 'seed-abc');
    expect(a).toEqual(b);
  });
});

describe('colorClustering', () => {
  it('clusters vibrant multi-tone pieces into 3-4 distinct color groups', () => {
    const palette: Array<[number, number, number]> = [
      [220, 75, 45],
      [230, 90, 50],
      [215, 65, 40],
      [225, 80, 55],
      [40, 120, 210],
      [50, 130, 220],
      [35, 110, 195],
      [45, 125, 205],
      [55, 155, 75],
      [65, 165, 85],
      [48, 145, 70],
      [60, 150, 80],
      [240, 200, 70],
      [235, 190, 65],
      [245, 210, 80],
      [230, 195, 60],
    ];

    const items = palette.map((rgb, idx) => ({
      id: idx,
      rgb,
      hsl: rgbToHsl(rgb[0], rgb[1], rgb[2]),
    }));

    const { clusters, assignments } = clusterPieceColors(items);
    expect(clusters.length).toBeGreaterThanOrEqual(3);
    expect(clusters.length).toBeLessThanOrEqual(4);
    expect(assignments.size).toBe(items.length);

    // Pieces from the same color family should map to the same cluster
    expect(assignments.get(0)).toBe(assignments.get(1));
    expect(assignments.get(4)).toBe(assignments.get(5));
    expect(assignments.get(8)).toBe(assignments.get(9));
    expect(assignments.get(12)).toBe(assignments.get(13));
    // Distinct color families should map to different clusters
    expect(assignments.get(0)).not.toBe(assignments.get(4));
    expect(assignments.get(4)).not.toBe(assignments.get(8));
  });
});

describe('photoStore LRU quota & formatting', () => {
  it('evicts least-recently-played photos when exceeding count limit while protecting current photo', () => {
    const records = Array.from({ length: 10 }, (_, i) => ({
      id: `photo-${i}`,
      title: `Photo ${i}`,
      lastPlayedAt: 1000 + i * 100,
      byteSize: 200_000,
    }));

    // Protect photo-0 even though it has the oldest timestamp
    const evicted = selectPhotosToEvict(records, {
      protectedId: 'photo-0',
      maxCount: 8,
      maxBytes: 15 * 1024 * 1024,
    });

    expect(evicted.map((e) => e.id)).toEqual(['photo-1', 'photo-2']);
  });

  it('evicts photos when total byte budget is exceeded', () => {
    const records = [
      { id: 'old', title: 'Old', lastPlayedAt: 100, byteSize: 6_000_000 },
      { id: 'mid', title: 'Mid', lastPlayedAt: 200, byteSize: 6_000_000 },
      { id: 'new', title: 'New', lastPlayedAt: 300, byteSize: 6_000_000 },
    ];

    const evicted = selectPhotosToEvict(records, {
      protectedId: 'new',
      maxCount: 8,
      maxBytes: 12_000_000,
    });

    expect(evicted.map((e) => e.id)).toEqual(['old']);
  });

  it('formats byte sizes cleanly', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(184 * 1024)).toBe('184 KB');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });
});

describe('difficulties & magnetic snap hint levels', () => {
  it('includes a ~100-piece (8x12 = 96) portrait option with valid geometry', () => {
    const large = DIFFICULTIES.find((d) => d.id === '8x12');
    expect(large).toBeDefined();
    expect(large?.cols).toBe(8);
    expect(large?.rows).toBe(12);
    expect(large?.total).toBe(96);

    const grid = generateEdgeGrid(large!.rows, large!.cols, 'jiufen::8x12');
    expect(grid.length).toBe(12);
    expect(grid[0].length).toBe(8);
  });

  it('scales snap hint radius for high, medium (half), and low (disabled)', () => {
    const cellW = 100;
    const highRadius = getSnapHintRadius(cellW, 'high');
    const medRadius = getSnapHintRadius(cellW, 'medium');
    const lowRadius = getSnapHintRadius(cellW, 'low');

    expect(highRadius).toBeCloseTo(cellW * SNAP_RADIUS_RATIO, 6);
    expect(medRadius).toBeCloseTo(highRadius / 2, 6);
    expect(lowRadius).toBe(0);

    // Distance between 21px and 42px: high shows hint, medium & low do not
    expect(shouldShowSnapHint(30, cellW, 'high')).toBe(true);
    expect(shouldShowSnapHint(30, cellW, 'medium')).toBe(false);
    expect(shouldShowSnapHint(30, cellW, 'low')).toBe(false);

    // Distance <= 21px: high & medium show hint, low still completely disabled
    expect(shouldShowSnapHint(15, cellW, 'high')).toBe(true);
    expect(shouldShowSnapHint(15, cellW, 'medium')).toBe(true);
    expect(shouldShowSnapHint(0, cellW, 'low')).toBe(false);
  });
});
