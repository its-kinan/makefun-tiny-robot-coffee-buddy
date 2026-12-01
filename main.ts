// Tiny Robot Coffee Buddy — procedural flat illustration, 1024x1024 PNG.
// Pure TypeScript, Node stdlib only (node:fs, node:zlib). No network, no
// external assets, no Date, no randomness: every coordinate is fixed, so
// two runs produce byte-identical output.
//
// Renderer: software rasterizer at 3x supersampling (3072x3072 RGB buffer),
// shapes drawn with alpha blending, then a 3x3 box downsample to 1024x1024
// for tidy anti-aliased edges. PNG encoded by hand: filter-0 rows, zlib
// deflate level 9, CRC32 — all fixed, so the bytes are deterministic.

import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

// ---------------------------------------------------------------- palette
// Warm cozy palette: cream / peach background, warm browns, muted teal robot,
// amber coffee. All colours are [r, g, b].
const C = {
  bgCenter: [255, 232, 196] as const,
  bgEdge: [247, 208, 164] as const,
  glow: [255, 244, 214] as const,
  teal: [87, 166, 158] as const,
  tealLight: [111, 184, 175] as const,
  tealDark: [46, 107, 100] as const,
  tealDeep: [38, 88, 82] as const,
  cream: [255, 248, 236] as const,
  creamDark: [245, 228, 200] as const,
  brown: [74, 50, 38] as const,
  brownSoft: [122, 74, 43] as const,
  amber: [242, 165, 65] as const,
  amberLight: [255, 196, 110] as const,
  coffee: [107, 58, 31] as const,
  coffeeLight: [146, 90, 48] as const,
  terra: [217, 108, 63] as const,
  blush: [246, 160, 140] as const,
  heart: [232, 106, 106] as const,
  white: [255, 255, 255] as const,
  steam: [255, 250, 240] as const,
  shadow: [120, 70, 40] as const,
  bean: [122, 74, 43] as const,
  beanCrease: [200, 155, 106] as const,
  border: [217, 160, 91] as const,
};

type RGB = readonly [number, number, number];

// ---------------------------------------------------------------- canvas
const W = 1024;
const SS = 3; // supersample factor
const SW = W * SS;
const buf = new Uint8Array(SW * SW * 3);

function blend(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= SW || y >= SW || a <= 0) return;
  const i = (y * SW + x) * 3;
  if (a >= 1) {
    buf[i] = c[0];
    buf[i + 1] = c[1];
    buf[i + 2] = c[2];
    return;
  }
  buf[i] = Math.round(buf[i] * (1 - a) + c[0] * a);
  buf[i + 1] = Math.round(buf[i + 1] * (1 - a) + c[1] * a);
  buf[i + 2] = Math.round(buf[i + 2] * (1 - a) + c[2] * a);
}

// Coordinates below are in 1024-space; scale to supersampled space.
const S = (v: number): number => v * SS;

function fillCircle(cx: number, cy: number, r: number, c: RGB, a = 1): void {
  const x0 = Math.max(0, Math.floor(S(cx - r)));
  const x1 = Math.min(SW - 1, Math.ceil(S(cx + r)));
  const y0 = Math.max(0, Math.floor(S(cy - r)));
  const y1 = Math.min(SW - 1, Math.ceil(S(cy + r)));
  const R = S(r);
  const X = S(cx);
  const Y = S(cy);
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - Y;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - X;
      if (dx * dx + dy * dy <= R * R) blend(x, y, c, a);
    }
  }
}

function fillEllipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  c: RGB,
  a = 1,
): void {
  const x0 = Math.max(0, Math.floor(S(cx - rx)));
  const x1 = Math.min(SW - 1, Math.ceil(S(cx + rx)));
  const y0 = Math.max(0, Math.floor(S(cy - ry)));
  const y1 = Math.min(SW - 1, Math.ceil(S(cy + ry)));
  const RX = S(rx);
  const RY = S(ry);
  const X = S(cx);
  const Y = S(cy);
  for (let y = y0; y <= y1; y++) {
    const dy = (y + 0.5 - Y) / RY;
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - X) / RX;
      if (dx * dx + dy * dy <= 1) blend(x, y, c, a);
    }
  }
}

// Signed-distance test for a rounded rect; fills the interior.
function fillRoundRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  c: RGB,
  a = 1,
): void {
  const x0 = Math.max(0, Math.floor(S(x)));
  const x1 = Math.min(SW - 1, Math.ceil(S(x + w)));
  const y0 = Math.max(0, Math.floor(S(y)));
  const y1 = Math.min(SW - 1, Math.ceil(S(y + h)));
  const X0 = S(x);
  const Y0 = S(y);
  const X1 = S(x + w);
  const Y1 = S(y + h);
  const R = S(r);
  const cx = (X0 + X1) / 2;
  const cy = (Y0 + Y1) / 2;
  const hx = (X1 - X0) / 2 - R;
  const hy = (Y1 - Y0) / 2 - R;
  for (let py = y0; py <= y1; py++) {
    const yy = py + 0.5;
    for (let px = x0; px <= x1; px++) {
      const xx = px + 0.5;
      const qx = Math.abs(xx - cx) - hx;
      const qy = Math.abs(yy - cy) - hy;
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const d = Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - R;
      if (d <= 0) blend(px, py, c, a);
    }
  }
}

function pointInPolygon(px: number, py: number, pts: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function fillPolygon(pts: Array<[number, number]>, c: RGB, a = 1): void {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const x0 = Math.max(0, Math.floor(S(minX)));
  const x1 = Math.min(SW - 1, Math.ceil(S(maxX)));
  const y0 = Math.max(0, Math.floor(S(minY)));
  const y1 = Math.min(SW - 1, Math.ceil(S(maxY)));
  const sp = pts.map(([x, y]): [number, number] => [S(x), S(y)]);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (pointInPolygon(x + 0.5, y + 0.5, sp)) blend(x, y, c, a);
    }
  }
}

// Thick line as a chain of discs — used for arms, antenna, smile, steam.
function thickLine(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  c: RGB,
  a = 1,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(len / (width * 0.3)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fillCircle(x0 + dx * t, y0 + dy * t, width / 2, c, a);
  }
}

function polyThick(pts: Array<[number, number]>, width: number, c: RGB, a = 1): void {
  for (let i = 0; i < pts.length - 1; i++) {
    thickLine(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], width, c, a);
  }
}

// Arc stroke: sample points along the arc, draw discs.
function arcStroke(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  width: number,
  c: RGB,
  a = 1,
): void {
  const steps = Math.max(8, Math.ceil(((a1 - a0) * r) / 4));
  for (let i = 0; i <= steps; i++) {
    const t = a0 + ((a1 - a0) * i) / steps;
    fillCircle(cx + Math.cos(t) * r, cy + Math.sin(t) * r, width / 2, c, a);
  }
}

// Four-point sparkle.
function sparkle(cx: number, cy: number, r: number, c: RGB, a = 1): void {
  const k = 0.28;
  fillPolygon(
    [
      [cx, cy - r],
      [cx + r * k, cy - r * k],
      [cx + r, cy],
      [cx + r * k, cy + r * k],
      [cx, cy + r],
      [cx - r * k, cy + r * k],
      [cx - r, cy],
      [cx - r * k, cy - r * k],
    ],
    c,
    a,
  );
}

// Small heart: two circles + a downward triangle.
function heart(cx: number, cy: number, s: number, c: RGB, a = 1): void {
  fillCircle(cx - s * 0.42, cy - s * 0.18, s * 0.48, c, a);
  fillCircle(cx + s * 0.42, cy - s * 0.18, s * 0.48, c, a);
  fillPolygon(
    [
      [cx - s * 0.88, cy - s * 0.05],
      [cx + s * 0.88, cy - s * 0.05],
      [cx, cy + s * 0.95],
    ],
    c,
    a,
  );
}

// Coffee bean: brown ellipse + a light S-crease.
function coffeeBean(cx: number, cy: number, rx: number, ry: number): void {
  fillEllipse(cx, cy, rx, ry, C.bean, 1);
  arcStroke(cx, cy, ry * 0.55, Math.PI * 0.85, Math.PI * 1.9, 5, C.beanCrease, 0.9);
}

// ---------------------------------------------------------------- background
function drawBackground(): void {
  // Warm radial glow: cream centre fading to peach at the corners.
  const cx = SW / 2;
  const cy = SW * 0.46;
  const maxD = Math.hypot(SW / 2, SW / 2);
  for (let y = 0; y < SW; y++) {
    const dy = y - cy;
    for (let x = 0; x < SW; x++) {
      const dx = x - cx;
      const d = Math.sqrt(dx * dx + dy * dy) / maxD;
      const t = Math.min(1, Math.max(0, d * 1.15));
      const i = (y * SW + x) * 3;
      buf[i] = Math.round(C.bgCenter[0] * (1 - t) + C.bgEdge[0] * t);
      buf[i + 1] = Math.round(C.bgCenter[1] * (1 - t) + C.bgEdge[1] * t);
      buf[i + 2] = Math.round(C.bgCenter[2] * (1 - t) + C.bgEdge[2] * t);
    }
  }
  // Soft halo behind the robot.
  fillCircle(512, 500, 400, C.glow, 0.45);
  fillCircle(512, 500, 320, C.glow, 0.35);
}

// ---------------------------------------------------------------- the robot
function drawRobot(): void {
  // Ground shadow.
  fillEllipse(512, 884, 265, 34, C.shadow, 0.16);
  fillEllipse(512, 880, 210, 26, C.shadow, 0.14);

  // Feet.
  fillEllipse(438, 852, 58, 24, C.tealDeep, 1);
  fillEllipse(586, 852, 58, 24, C.tealDeep, 1);
  fillEllipse(438, 846, 58, 18, C.tealDark, 1);
  fillEllipse(586, 846, 58, 18, C.tealDark, 1);

  // Body: dark outline shell, then teal body, then cream belly panel.
  fillRoundRect(332, 556, 360, 300, 72, C.tealDark, 1);
  fillRoundRect(340, 562, 344, 288, 66, C.teal, 1);
  fillRoundRect(398, 596, 228, 210, 42, C.cream, 1);
  fillRoundRect(398, 596, 228, 210, 42, C.creamDark, 0.25);
  // Belly button: tiny amber dot + ring.
  fillCircle(512, 812, 12, C.amber, 1);
  fillCircle(512, 812, 6, C.amberLight, 1);

  // Neck.
  fillRoundRect(478, 528, 68, 48, 14, C.tealDark, 1);

  // Ears (side knobs).
  fillCircle(302, 420, 24, C.tealDark, 1);
  fillCircle(722, 420, 24, C.tealDark, 1);
  fillCircle(302, 420, 15, C.amber, 1);
  fillCircle(722, 420, 15, C.amber, 1);

  // Antenna: leaning stem + glowing tip.
  fillCircle(438, 196, 30, C.amber, 0.3);
  fillCircle(438, 196, 20, C.amber, 0.35);
  thickLine(478, 286, 444, 206, 12, C.tealDark, 1);
  fillCircle(438, 196, 17, C.amber, 1);
  fillCircle(433, 191, 7, C.amberLight, 1);

  // Head: dark outline shell, then light teal dome, then cream face panel.
  fillRoundRect(304, 262, 416, 300, 110, C.tealDark, 1);
  fillRoundRect(312, 270, 400, 288, 102, C.tealLight, 1);
  fillRoundRect(348, 322, 328, 212, 58, C.cream, 1);

  // Eyes — big, dark, with white highlights. Right eye sits 7px higher:
  // the slight asymmetry reads as a gentle head tilt.
  fillEllipse(448, 428, 31, 39, C.brown, 1);
  fillEllipse(576, 421, 31, 39, C.brown, 1);
  fillCircle(438, 414, 11, C.white, 1);
  fillCircle(566, 407, 11, C.white, 1);
  fillCircle(458, 440, 5, C.white, 0.85);
  fillCircle(586, 433, 5, C.white, 0.85);
  // Eyebrows: happy raised arcs.
  arcStroke(448, 392, 34, Math.PI * 1.15, Math.PI * 1.85, 9, C.brown, 1);
  arcStroke(576, 385, 34, Math.PI * 1.15, Math.PI * 1.85, 9, C.brown, 1);

  // Blush cheeks.
  fillEllipse(392, 484, 27, 16, C.blush, 0.65);
  fillEllipse(632, 477, 27, 16, C.blush, 0.65);

  // Smile: open arc, slightly tilted to match the eyes.
  arcStroke(512, 452, 56, Math.PI * 0.22, Math.PI * 0.78, 10, C.brown, 1);

  // Arms: teal capsules reaching in from the body sides to the cup.
  thickLine(356, 648, 436, 710, 34, C.tealDark, 1);
  thickLine(668, 648, 588, 710, 34, C.tealDark, 1);
  thickLine(356, 648, 436, 710, 26, C.teal, 1);
  thickLine(668, 648, 588, 710, 26, C.teal, 1);

  drawCup();

  // Hands: small cream mitts resting on the cup's sides, drawn over the cup.
  fillCircle(424, 716, 25, C.cream, 1);
  fillCircle(600, 716, 25, C.cream, 1);
  fillCircle(424, 716, 25, C.creamDark, 0.3);
  fillCircle(600, 716, 25, C.creamDark, 0.3);
}

function drawCup(): void {
  // Steam first (behind the cup rim, in front of the body).
  const steamPts = (x0: number): Array<[number, number]> => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      pts.push([x0 + Math.sin(t * Math.PI * 2.2) * 12, 660 - t * 118]);
    }
    return pts;
  };
  polyThick(steamPts(472), 10, C.steam, 0.55);
  polyThick(steamPts(552), 10, C.steam, 0.55);
  polyThick(steamPts(512), 9, C.steam, 0.45);

  // Handle: cream ring on the cup's right side (inner disc = body teal).
  fillCircle(632, 730, 40, C.brown, 1);
  fillCircle(632, 730, 36, C.cream, 1);
  fillCircle(632, 730, 21, C.teal, 1);

  // Cup body: brown outline shell, cream cup, terracotta band, coffee top.
  fillPolygon(
    [
      [402, 656],
      [622, 656],
      [600, 800],
      [424, 800],
    ],
    C.brown,
    1,
  );
  fillPolygon(
    [
      [410, 664],
      [614, 664],
      [594, 792],
      [430, 792],
    ],
    C.cream,
    1,
  );
  // Terracotta band across the middle.
  fillPolygon(
    [
      [416, 712],
      [608, 712],
      [604, 750],
      [420, 750],
    ],
    C.terra,
    1,
  );
  // Coffee surface: dark ellipse with a lighter swirl.
  fillEllipse(512, 664, 100, 18, C.coffee, 1);
  fillEllipse(512, 664, 70, 12, C.coffeeLight, 0.8);
  fillEllipse(496, 662, 26, 5, C.amberLight, 0.7);
  // Gloss highlight down the cup's left side.
  fillEllipse(442, 730, 9, 30, C.white, 0.35);
}

// ---------------------------------------------------------------- decorations
function drawDecorations(): void {
  // Coffee beans tucked in the corners — quiet, never competing.
  coffeeBean(148, 196, 36, 25);
  coffeeBean(878, 186, 32, 22);
  coffeeBean(128, 742, 28, 20);
  // Sparkles.
  sparkle(836, 318, 20, C.amber, 0.95);
  sparkle(176, 420, 15, C.amber, 0.9);
  sparkle(872, 620, 15, C.amber, 0.9);
  sparkle(236, 148, 11, C.amberLight, 0.9);
  sparkle(806, 128, 11, C.amberLight, 0.9);
  // Little heart floating by the robot's head.
  heart(796, 372, 26, C.heart, 1);
  heart(796, 372, 26, C.white, 0.12);
  // Tiny dots.
  fillCircle(214, 560, 6, C.amber, 0.7);
  fillCircle(818, 508, 6, C.amber, 0.7);
  fillCircle(880, 800, 7, C.terra, 0.55);
  fillCircle(140, 880, 7, C.terra, 0.55);
  // Soft rounded frame: a thin warm border that completes the square.
  const inset = 26;
  const bw = 7;
  fillRoundRect(inset, inset, W - inset * 2, bw, 3, C.border, 0.5);
  fillRoundRect(inset, W - inset - bw, W - inset * 2, bw, 3, C.border, 0.5);
  fillRoundRect(inset, inset, bw, W - inset * 2, 3, C.border, 0.5);
  fillRoundRect(W - inset - bw, inset, bw, W - inset * 2, 3, C.border, 0.5);
}

// ---------------------------------------------------------------- downsample
function downsample(): Uint8Array {
  const out = new Uint8Array(W * W * 3);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * SW + (x * SS + sx)) * 3;
          r += buf[i];
          g += buf[i + 1];
          b += buf[i + 2];
        }
      }
      const n = SS * SS;
      const o = (y * W + x) * 3;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
    }
  }
  return out;
}

// ---------------------------------------------------------------- PNG encode
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcData = new Uint8Array(4 + data.length);
  crcData.set(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc32(crcData));
  return out;
}

function encodePng(rgb: Uint8Array): Uint8Array {
  // IHDR: 1024x1024, 8-bit, colour type 2 (RGB), no interlace.
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, W);
  v.setUint32(4, W);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Scanlines with filter byte 0 (None) — fixed, deterministic.
  const raw = new Uint8Array(W * (1 + W * 3));
  for (let y = 0; y < W; y++) {
    raw[y * (1 + W * 3)] = 0;
    raw.set(rgb.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    png.set(p, off);
    off += p.length;
  }
  return png;
}

// ---------------------------------------------------------------- main
function main(): void {
  drawBackground();
  drawDecorations();
  drawRobot();
  const rgb = downsample();
  const png = encodePng(rgb);
  mkdirSync("/output", { recursive: true });
  writeFileSync("/output/entry.png", png);
  console.log(`wrote /output/entry.png (${png.length} bytes)`);
}

main();
