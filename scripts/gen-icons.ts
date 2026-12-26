/**
 * Generate Pandora PWA icons as PNGs with zero image dependencies.
 *
 * Pure Bun/Node raster generation: analytic pixel coverage at 2x2
 * supersampling, RGBA PNG encoding via node:zlib deflate + CRC32.
 *
 * Outputs to public/icons/:
 *   icon-192.png  icon-512.png  icon-maskable-512.png  apple-touch-icon.png
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const outDir = path.join(root, "public", "icons");

type RGBA = [number, number, number, number];

const BG_DARK: [number, number, number] = [11, 13, 18];
const BG_GLOW: [number, number, number] = [29, 39, 64];
const ACCENT_LIGHT: [number, number, number] = [122, 162, 255];
const ACCENT_DEEP: [number, number, number] = [79, 124, 255];
const PLAY_DARK: [number, number, number] = [6, 16, 31];

function mix(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : clamp01(((px - ax) * dx + (py - ay) * dy) / lenSq);
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return Math.hypot(px - cx, py - cy);
}

/** Signed distance to a rounded rectangle centered at (cx, cy) with half extents. */
function sdRoundRect(
  px: number,
  py: number,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  radius: number,
): number {
  const qx = Math.abs(px - cx) - (halfW - radius);
  const qy = Math.abs(py - cy) - (halfH - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - radius;
}

/** Signed distance to a triangle (clockwise or counter-clockwise, any winding). */
function sdTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): number {
  const d1 = distToSegment(px, py, ax, ay, bx, by);
  const d2 = distToSegment(px, py, bx, by, cx, cy);
  const d3 = distToSegment(px, py, cx, cy, ax, ay);
  const c1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  const c2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
  const c3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
  const allNonNeg = c1 >= 0 && c2 >= 0 && c3 >= 0;
  const allNonPos = c1 <= 0 && c2 <= 0 && c3 <= 0;
  const inside = allNonNeg || allNonPos;
  const sign = inside ? -1 : 1;
  return sign * Math.min(d1, d2, d3);
}

/** Coverage in [0, 1] for a signed distance (negative = inside), soft across ~1 pixel. */
function smoothCoverage(signedDist: number, pxScale: number): number {
  const edge = 0.75 / pxScale;
  return clamp01(0.5 - signedDist / (2 * edge));
}

interface IconOptions {
  size: number;
  /** Corner radius as fraction of size; 0 = opaque full square. */
  cornerRadius: number;
  /** Glyph card scale within the canvas (maskable needs a safe-zone inset). */
  glyphScale: number;
  /** Transparent outside rounded corners. */
  transparentOutside: boolean;
}

function renderPixel(u: number, v: number, opts: IconOptions): RGBA {
  const { size, cornerRadius, glyphScale, transparentOutside } = opts;

  // ---- Background ----
  let bg = mix(BG_GLOW, BG_DARK, clamp01(0.15 + (u + v) * 0.55));
  // Soft accent radial glow behind the glyph.
  const glowDist = Math.hypot(u - 0.5, v - 0.44);
  const glow = clamp01(1 - glowDist / 0.55);
  bg = mix(bg, ACCENT_DEEP, glow * glow * 0.18);

  // Outer hairline sheen.
  const sheen = clamp01(1 - Math.hypot(u - 0.5, v - 0.42) / 0.75);
  bg = mix(bg, ACCENT_LIGHT, sheen * 0.05);

  // ---- Corner alpha ----
  let alpha = 1;
  if (transparentOutside && cornerRadius > 0) {
    const margin = 0.012;
    const half = 0.5 - margin;
    const radius = cornerRadius - margin;
    const d = sdRoundRect(u, v, 0.5, 0.5, half, half, Math.max(0, radius));
    alpha = smoothCoverage(d, size);
    if (alpha <= 0) return [0, 0, 0, 0];
  }

  // ---- Accent center card ----
  const centerHalf = 0.5 * glyphScale;
  const cardSd = sdRoundRect(u, v, 0.5, 0.5, centerHalf, centerHalf, centerHalf * 0.34);

  // Soft drop shadow under card (fades out over a band below the card).
  const shadowSd = sdRoundRect(u, v, 0.5, 0.53, centerHalf, centerHalf, centerHalf * 0.34);
  const shadow = clamp01(1 - shadowSd / (0.12 * glyphScale));
  let color = mix(bg, [0, 0, 0], shadow * 0.4);

  // Ring around card.
  const ringSd = Math.abs(cardSd + 0.045 * glyphScale) - 0.012 * glyphScale;
  const ringCoverage = smoothCoverage(ringSd, size);
  color = mix(color, ACCENT_LIGHT, ringCoverage * 0.35);

  const cardCoverage = smoothCoverage(cardSd, size);
  if (cardCoverage > 0) {
    // Diagonal gradient across the card.
    const t = clamp01((u - (0.5 - centerHalf) + (v - (0.5 - centerHalf))) / (centerHalf * 2 * 1.6));
    const cardColor = mix(ACCENT_LIGHT, ACCENT_DEEP, t);
    // Top highlight.
    const highlight = clamp01(1 - (v - (0.5 - centerHalf)) / (centerHalf * 0.9));
    const finalCard = mix(cardColor, [255, 255, 255], highlight * 0.12);
    color = mix(color, finalCard, cardCoverage);
  }

  // ---- Play triangle ----
  const triScale = centerHalf * 0.52;
  const ax = 0.5 - triScale * 0.62;
  const ay = 0.5 - triScale * 0.95;
  const bx = 0.5 - triScale * 0.62;
  const by = 0.5 + triScale * 0.95;
  const cx = 0.5 + triScale * 0.95;
  const cy = 0.5;
  const triSd = sdTriangle(u, v, ax, ay, bx, by, cx, cy);
  const triCoverage = smoothCoverage(triSd, size);
  if (triCoverage > 0) {
    color = mix(color, PLAY_DARK, triCoverage);
  }

  return [color[0], color[1], color[2], alpha];
}

export function renderIcon(opts: IconOptions): Uint8Array {
  const { size } = opts;
  const samples = 2;
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const u = (x + (sx + 0.5) / samples) / size;
          const v = (y + (sy + 0.5) / samples) / size;
          const px = renderPixel(u, v, opts);
          r += px[0];
          g += px[1];
          b += px[2];
          a += px[3];
        }
      }
      const count = samples * samples;
      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(r / count);
      rgba[idx + 1] = Math.round(g / count);
      rgba[idx + 2] = Math.round(b / count);
      rgba[idx + 3] = Math.round((a / count) * 255);
    }
  }
  return rgba;
}

// ---- Minimal PNG encoder (RGBA 8-bit, no ancillary chunks) ----------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(data, 4);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return out;
}

function encodePng(size: number, rgba: Uint8Array): Uint8Array {
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, size, false);
  ihdrView.setUint32(4, size, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = size * 4;
  const raw = new Uint8Array((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", new Uint8Array(idat)),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

interface IconSpec {
  file: string;
  size: number;
  cornerRadius: number;
  glyphScale: number;
  transparentOutside: boolean;
}

const ICONS: IconSpec[] = [
  { file: "icon-192.png", size: 192, cornerRadius: 0.22, glyphScale: 1.0, transparentOutside: true },
  { file: "icon-512.png", size: 512, cornerRadius: 0.22, glyphScale: 1.0, transparentOutside: true },
  { file: "icon-maskable-512.png", size: 512, cornerRadius: 0, glyphScale: 0.72, transparentOutside: false },
  { file: "apple-touch-icon.png", size: 180, cornerRadius: 0, glyphScale: 0.86, transparentOutside: false },
];

function main(): void {
  mkdirSync(outDir, { recursive: true });
  for (const spec of ICONS) {
    const rgba = renderIcon({
      size: spec.size,
      cornerRadius: spec.cornerRadius,
      glyphScale: spec.glyphScale,
      transparentOutside: spec.transparentOutside,
    });
    const png = encodePng(spec.size, rgba);
    const target = path.join(outDir, spec.file);
    writeFileSync(target, png);
    console.log(
      `generated ${path.relative(root, target)} (${spec.size}x${spec.size}, ${png.length} bytes)`,
    );
  }
  console.log(`PWA icons ready in ${path.relative(root, outDir)}/`);
}

// Run when executed directly (not when imported by tests).
if (import.meta.main) {
  main();
}
