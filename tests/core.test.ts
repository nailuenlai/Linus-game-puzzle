import { describe, expect, it } from 'vitest';
import { clusterPieceColors, rgbToHsl } from '../src/core/colorClustering';
import { generateEdgeGrid } from '../src/core/jigsawGeometry';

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
