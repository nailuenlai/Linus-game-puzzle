import type { ColorCluster } from './types';

export interface PieceColorSample {
  id: number;
  rgb: [number, number, number];
  hsl: [number, number, number];
  feature: [number, number, number];
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return [0, 0, l];
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  h *= 60;
  return [h, s, l];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * Converts RGB to a perceptually balanced 3D feature vector using cylindrical HSL
 * so hue wrap-around (355° vs 5°) is smooth and lightness + saturation both contribute.
 */
function hslToFeature(h: number, s: number, l: number): [number, number, number] {
  const rad = (h * Math.PI) / 180;
  // Weight chroma smoothly so vivid colors cluster by hue while low-sat pieces cluster by luminance
  const chroma = s * (1 - Math.abs(2 * l - 1) * 0.45) * 1.15;
  return [Math.cos(rad) * chroma, Math.sin(rad) * chroma, l * 0.95];
}

/**
 * Computes a piece's dominant perceptual RGB color from its pre-rendered masked sprite.
 * Weights moderately saturated pixels slightly higher so iconic subject colors represent the piece well.
 */
export function extractDominantColorFromCanvas(
  canvas: HTMLCanvasElement
): { rgb: [number, number, number]; hsl: [number, number, number] } {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { rgb: [160, 150, 140], hsl: [30, 0.1, 0.59] };
  }

  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);

  // Stride pixels for fast O(1ms) extraction even on 48-piece puzzles
  const step = Math.max(1, Math.floor((width * height) / 900));
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let totalW = 0;

  for (let p = 0; p < width * height; p += step) {
    const i = p * 4;
    const a = data[i + 3];
    if (a < 180) continue;

    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [, s] = rgbToHsl(r, g, b);
    // Slight emphasis on chromatic pixels prevents dull seams from washing out vivid tiles
    const weight = 0.65 + s * 0.9;
    sumR += r * weight;
    sumG += g * weight;
    sumB += b * weight;
    totalW += weight;
  }

  if (totalW === 0) {
    return { rgb: [160, 150, 140], hsl: [30, 0.1, 0.59] };
  }

  const rgb: [number, number, number] = [
    Math.round(sumR / totalW),
    Math.round(sumG / totalW),
    Math.round(sumB / totalW),
  ];
  return { rgb, hsl: rgbToHsl(rgb[0], rgb[1], rgb[2]) };
}

function distSq3(a: [number, number, number], b: [number, number, number]): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Generates a readable Traditional Chinese color name for accessibility & tooltips.
 */
export function describeColorName(hsl: [number, number, number]): string {
  const [h, s, l] = hsl;
  if (l < 0.22) return '深墨色';
  if (s < 0.13) {
    if (l > 0.78) return '象牙白';
    if (l > 0.5) return '暖灰白';
    return '石板灰';
  }
  if (h < 18 || h >= 342) return l < 0.42 ? '深磚紅' : '珊瑚紅';
  if (h < 40) return l < 0.45 ? '暖棕橘' : '暖陽橘';
  if (h < 62) return l > 0.62 ? '奶油金' : '琥珀黃';
  if (h < 95) return '青檸綠';
  if (h < 155) return l < 0.4 ? '森林綠' : '翠玉綠';
  if (h < 195) return '碧海青';
  if (h < 228) return l > 0.58 ? '晴空藍' : '湛海藍';
  if (h < 262) return '暮色靛';
  if (h < 305) return '薰衣草';
  return '玫瑰粉';
}

/**
 * Deterministic K-means++ clustering into 3 or 4 color tabs.
 * Automatically picks 4 clusters when color spread is rich (typical), or 3 for tighter palettes / 12-piece puzzles.
 */
export function clusterPieceColors(
  items: Array<{ id: number; rgb: [number, number, number]; hsl: [number, number, number] }>
): { clusters: ColorCluster[]; assignments: Map<number, number> } {
  if (items.length === 0) {
    return { clusters: [], assignments: new Map() };
  }

  const samples: PieceColorSample[] = items.map((item) => ({
    ...item,
    feature: hslToFeature(item.hsl[0], item.hsl[1], item.hsl[2]),
  }));

  // Decide k = 3 or 4 dynamically based on piece count & color variance
  const meanF: [number, number, number] = [0, 0, 0];
  for (const s of samples) {
    meanF[0] += s.feature[0];
    meanF[1] += s.feature[1];
    meanF[2] += s.feature[2];
  }
  meanF[0] /= samples.length;
  meanF[1] /= samples.length;
  meanF[2] /= samples.length;

  let variance = 0;
  for (const s of samples) {
    variance += distSq3(s.feature, meanF);
  }
  variance /= samples.length;

  const targetK =
    samples.length <= 12
      ? 3
      : variance >= 0.085
        ? 4
        : 3;
  const k = Math.min(targetK, samples.length);

  // Deterministic K-means++ initialization (farthest-point deterministic seeding)
  // Start with the sample farthest from global mean (captures a strong distinct color)
  const centroids: [number, number, number][] = [];
  let firstIdx = 0;
  let maxDist = -1;
  for (let i = 0; i < samples.length; i++) {
    const d = distSq3(samples[i].feature, meanF);
    if (d > maxDist) {
      maxDist = d;
      firstIdx = i;
    }
  }
  centroids.push([...samples[firstIdx].feature]);

  while (centroids.length < k) {
    let bestIdx = 0;
    let bestMinDist = -1;
    for (let i = 0; i < samples.length; i++) {
      let minD = Infinity;
      for (const c of centroids) {
        const d = distSq3(samples[i].feature, c);
        if (d < minD) minD = d;
      }
      if (minD > bestMinDist) {
        bestMinDist = minD;
        bestIdx = i;
      }
    }
    centroids.push([...samples[bestIdx].feature]);
  }

  // Lloyd iterations
  const clusterIdx = new Int32Array(samples.length);
  for (let iter = 0; iter < 20; iter++) {
    let changed = false;

    for (let i = 0; i < samples.length; i++) {
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = distSq3(samples[i].feature, centroids[c]);
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      if (clusterIdx[i] !== bestC) {
        clusterIdx[i] = bestC;
        changed = true;
      }
    }

    const sums: [number, number, number][] = Array.from({ length: k }, () => [0, 0, 0]);
    const counts = new Int32Array(k);

    for (let i = 0; i < samples.length; i++) {
      const c = clusterIdx[i];
      sums[c][0] += samples[i].feature[0];
      sums[c][1] += samples[i].feature[1];
      sums[c][2] += samples[i].feature[2];
      counts[c]++;
    }

    for (let c = 0; c < k; c++) {
      if (counts[c] > 0) {
        centroids[c] = [
          sums[c][0] / counts[c],
          sums[c][1] / counts[c],
          sums[c][2] / counts[c],
        ];
      }
    }

    if (!changed) break;
  }

  // Build final clusters sorted cleanly by hue (warm -> cool -> neutral)
  interface RawCluster {
    origIdx: number;
    rgb: [number, number, number];
    hsl: [number, number, number];
    count: number;
  }

  const rawClusters: RawCluster[] = [];
  for (let c = 0; c < k; c++) {
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    for (let i = 0; i < samples.length; i++) {
      if (clusterIdx[i] === c) {
        rSum += samples[i].rgb[0];
        gSum += samples[i].rgb[1];
        bSum += samples[i].rgb[2];
        count++;
      }
    }
    if (count === 0) continue;
    const rgb: [number, number, number] = [
      Math.round(rSum / count),
      Math.round(gSum / count),
      Math.round(bSum / count),
    ];
    const hsl = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    rawClusters.push({ origIdx: c, rgb, hsl, count });
  }

  // Sort chromatic clusters by hue, pushing very low-saturation neutrals to the end
  rawClusters.sort((a, b) => {
    const aNeutral = a.hsl[1] < 0.14 ? 1 : 0;
    const bNeutral = b.hsl[1] < 0.14 ? 1 : 0;
    if (aNeutral !== bNeutral) return aNeutral - bNeutral;
    if (aNeutral === 1) return b.hsl[2] - a.hsl[2];
    return a.hsl[0] - b.hsl[0];
  });

  const remap = new Map<number, number>();
  const clusters: ColorCluster[] = rawClusters.map((rc, newId) => {
    remap.set(rc.origIdx, newId);
    return {
      id: newId,
      name: describeColorName(rc.hsl),
      hex: rgbToHex(rc.rgb[0], rc.rgb[1], rc.rgb[2]),
      rgb: rc.rgb,
      hsl: rc.hsl,
    };
  });

  const assignments = new Map<number, number>();
  for (let i = 0; i < samples.length; i++) {
    assignments.set(samples[i].id, remap.get(clusterIdx[i]) ?? 0);
  }

  return { clusters, assignments };
}
