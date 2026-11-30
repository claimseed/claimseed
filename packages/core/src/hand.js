// hand.js — a written signature and a written date as SVG strokes in one hand-style, never as text: the date's
// digits and slashes from single-stroke skeletons, the signature as a cursive-style line of loops and humps. Each
// point is jittered and the whole slanted from a stream of its own, so two notices are never written alike. The
// strokes carry no letters, so nothing of them is in the PDF's text.
import { makeRng } from './generate/rng.js';

// skeletons in a box 0.6 wide and 1 tall, y downward; a glyph is one or two strokes
const GLYPHS = {
  0: [[[0.3, 0], [0.06, 0.25], [0.06, 0.75], [0.3, 1], [0.54, 0.75], [0.54, 0.25], [0.3, 0], [0.25, 0.04]]],
  1: [[[0.12, 0.22], [0.34, 0], [0.34, 1]]],
  2: [[[0.06, 0.22], [0.3, 0], [0.54, 0.2], [0.46, 0.46], [0.06, 1], [0.6, 0.98]]],
  3: [[[0.06, 0.12], [0.32, 0], [0.54, 0.18], [0.42, 0.42], [0.24, 0.48], [0.46, 0.54], [0.58, 0.78], [0.34, 1], [0.04, 0.9]]],
  4: [[[0.42, 1], [0.44, 0], [0.02, 0.68], [0.6, 0.68]]],
  5: [[[0.56, 0], [0.14, 0.02], [0.08, 0.46], [0.38, 0.4], [0.58, 0.66], [0.4, 0.98], [0.04, 0.9]]],
  6: [[[0.52, 0.02], [0.2, 0.26], [0.06, 0.66], [0.26, 1], [0.52, 0.86], [0.5, 0.58], [0.26, 0.52], [0.08, 0.7]]],
  7: [[[0.02, 0.02], [0.6, 0], [0.22, 1]]],
  8: [[[0.3, 0.48], [0.08, 0.28], [0.3, 0], [0.52, 0.26], [0.3, 0.48], [0.05, 0.72], [0.3, 1], [0.57, 0.74], [0.3, 0.48]]],
  9: [[[0.52, 0.34], [0.3, 0.5], [0.08, 0.3], [0.3, 0], [0.52, 0.2], [0.52, 0.46], [0.44, 1]]],
  '/': [[[0, 1], [0.4, 0]]],
};
const WIDTH = { '/': 0.45 };
const r1 = (x) => Math.round(x * 10) / 10;
// a smooth path through the points (Catmull-Rom as cubic Béziers)
function smooth(pts) {
  let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]; const p1 = pts[i]; const p2 = pts[i + 1]; const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]; const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${r1(c1[0])} ${r1(c1[1])} ${r1(c2[0])} ${r1(c2[1])} ${r1(p2[0])} ${r1(p2[1])}`;
  }
  return d;
}
// the strokes as path elements, and the box they are drawn in (the template's svg element holds them)
const strokes = (w, h, paths, stroke) => ({ width: r1(w), height: r1(h),
  paths: paths.map((d) => `<path d="${d}" fill="none" stroke="#1f2d5c" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>`).join('') });

/** A date such as "06/14/2026" written by hand: { paths, width, height } in points, the digits `size` points tall. */
export function handDate(text, seed, size = 13) {
  const rng = makeRng(seed, 'hand-date'); const slant = 0.12 + rng() * 0.12; const pad = 2;
  const paths = []; let x = pad;
  for (const ch of String(text)) {
    const g = GLYPHS[ch]; if (!g) throw new Error('hand: a date is digits and slashes');
    const s = size * (0.94 + rng() * 0.1); const dy = (rng() - 0.5) * size * 0.08;
    for (const stroke of g) paths.push(smooth(stroke.map(([gx, gy]) => [x + (gx + (1 - gy) * slant + (rng() - 0.5) * 0.05) * s, pad + dy + (gy + (rng() - 0.5) * 0.04) * s])));
    x += ((WIDTH[ch] ?? 0.62) + 0.08 + rng() * 0.06) * s;
  }
  return strokes(x + pad + size * slant, size * 1.15 + pad * 2, paths, 1.1);
}

/** A signature: { paths, width, height }, a cursive-style line `width` points wide and `height` tall (a tall first
 * loop, then loops, humps and cups along a baseline, and a closing stroke under it). */
export function handSignature(seed, width = 170, height = 30) {
  const rng = makeRng(seed, 'hand-signature'); const base = height * 0.72; const pts = [];
  const n = 7 + Math.floor(rng() * 5); const step = (width * 0.78) / n; let x = 4;
  pts.push([x, base], [x + step * 0.5, height * 0.08], [x + step * 0.2, base + height * 0.12], [x + step * 0.9, base]);
  x += step;
  for (let i = 0; i < n; i++) {
    const t = rng();
    if (t < 0.3) pts.push([x + step * 0.7, base - height * (0.45 + rng() * 0.3)], [x + step * 0.35, base - height * (0.3 + rng() * 0.2)], [x + step * 0.8, base]);   // a loop
    else if (t < 0.75) pts.push([x + step * 0.5, base - height * (0.2 + rng() * 0.2)], [x + step, base]);   // a hump
    else pts.push([x + step * 0.5, base + height * (0.08 + rng() * 0.08)], [x + step, base - height * 0.05]);   // a cup
    x += step * (0.9 + rng() * 0.2);
  }
  const main = smooth(pts.map(([px, py]) => [px + (rng() - 0.5) * 1.2, py + (rng() - 0.5) * 1.2]));
  const under = smooth([[width * 0.1, base + height * 0.2], [width * 0.5, base + height * (0.14 + rng() * 0.08)], [Math.min(width - 4, x + step), base + height * 0.1]]);
  return strokes(width, height, [main, under], 1.2);
}
