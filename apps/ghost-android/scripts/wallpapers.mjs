#!/usr/bin/env node
/**
 * Images of the GhostBee live wallpapers (modules/ghost-wallpaper). Outputs are committed; builds
 * do not run this.
 *
 *   pnpm --filter @ghostbee/ghost-android wallpapers
 *
 * One still frame per style (ten), drawn like the Kotlin scenes (same hash, same layout at a 1080 × 2400
 * phone, density 2.625, the scene's `stillMs`):
 * - …/res/drawable-nodpi/ghost_wallpaper_thumb_<id>.jpg                    360 × 800, the system
 *   picker thumbnails (res/xml/ghost_wallpaper_<id>.xml), also the previews on Settings › Live
 *   wallpapers (src/ui/wallpaper-previews.ts, by resource name)
 * - …/res/drawable-nodpi/ghost_wallpaper_mark.png                           the 512 px hooded bee
 *   (assets/brand/splash.png = ghost-mark-512.png); the green-eyed one is made on the phone
 *   (Ghost.kt loadMark), and so are the full-size stills for "Use as still image"
 *   (GhostWallpaperImageProvider draws the scene itself): nothing extra in the APK.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, '..');
const res = join(app, 'modules/ghost-wallpaper/android/src/main/res');
mkdirSync(join(res, 'drawable-nodpi'), { recursive: true });

const W = 1080;
const H = 2400;
const DP = 2.625;
const BG = '#07080A';
const RED = '#FF4438';
const DEEP = '#B3150F';
const GREEN = '#3BE38A';
const GREEN_DEEP = '#0F6B3A';
const FLARE = '#FFD6CF';
const MONO = "'JetBrains Mono', Menlo, monospace";

/* ------------------------------------------------------------------ same maths as Ghost.kt */

function hash(a, b, c) {
  let h = Math.imul(a, -0x61c88647) ^ Math.imul(b, 0x27d4eb2d) ^ Math.imul(c, 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h & 0x7fffffff;
}
const unit = (a, b, c) => hash(a, b, c) / 2147483647;
const smoothstep = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const f = (n) => Number(n.toFixed(2));
const op = (a) => f(Math.min(255, Math.max(0, a)) / 255);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const calmTop = `<defs><linearGradient id="calm" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="${BG}" stop-opacity="${op(235)}"/>
<stop offset="0.55" stop-color="${BG}" stop-opacity="${op(160)}"/>
<stop offset="1" stop-color="${BG}" stop-opacity="0"/></linearGradient></defs>
<rect x="0" y="0" width="${W}" height="${f(H * 0.36)}" fill="url(#calm)"/>`;
const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${BG}"/>${body}${calmTop}</svg>`;

/* ------------------------------------------------------------------ (1) code rain */

function rain(timeMs) {
  const GLYPHS = '0123456789ABCDEF:>_#/';
  const size = 15 * DP;
  const colW = size * 0.6 * 1.3;
  const rowH = size * 1.2;
  const cols = Math.ceil(W / colW) + 2;
  const rows = Math.ceil(H / rowH) + 1;
  const sec = timeMs / 1000;
  const out = [];
  for (let c = 0; c < cols; c++) {
    const speed = 2.5 + 7.5 * unit(c, 1, 0);
    const trail = 9 + Math.trunc(unit(c, 2, 0) * 21);
    const cycle = rows + trail + Math.floor(unit(c, 5, 0) * rows * 0.35);
    const phase = unit(c, 3, 0) * cycle;
    const bright = unit(c, 4, 0) < 0.2;
    const x = (c - 1) * colW + colW / 2;
    const head = (sec * speed + phase) % cycle;
    const headRow = Math.floor(head);
    const frac = head - headRow;
    for (let i = 0; i <= trail; i++) {
      const r = headRow - i;
      if (r < 0) break;
      if (r >= rows) continue;
      const fade = 1 - (i + frac) / (trail + 1);
      const color = i === 0 ? (bright ? FLARE : RED) : i <= trail * 0.45 ? RED : DEEP;
      const a = i === 0 ? 255 : Math.trunc(235 * fade ** 1.6);
      const period = 0.35 + 1.4 * unit(c, r, 7);
      const k = Math.floor(sec / period + unit(c, r, 8) * 7);
      const g = GLYPHS[hash(c, r, k * 16 + 9) % GLYPHS.length];
      out.push(
        `<text x="${f(x)}" y="${f((r + 1) * rowH - rowH * 0.22)}" fill="${color}" fill-opacity="${op(a)}">${esc(g)}</text>`,
      );
    }
  }
  return svg(
    `<g font-family="${MONO}" font-size="${f(size)}" text-anchor="middle">${out.join('')}</g>`,
  );
}

/* ------------------------------------------------------------------ (2) radar */

function radar(timeMs) {
  const cx = W / 2;
  const cy = H * 0.58;
  const r = Math.min(W * 0.42, H * 0.3);
  const o = [];
  const line = (x1, y1, x2, y2, color, a, w) =>
    o.push(
      `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${color}" stroke-opacity="${op(a)}" stroke-width="${f(w)}"/>`,
    );
  const step = 40 * DP;
  for (let x = cx % step; x < W; x += step) line(x, 0, x, H, RED, 13, 1);
  for (let y = cy % step; y < H; y += step) line(0, y, W, y, RED, 13, 1);
  const brackets = (l, t, rt, b, len, a, w) => {
    for (const [x, y, dx, dy] of [
      [l, t, 1, 1],
      [rt, t, -1, 1],
      [l, b, 1, -1],
      [rt, b, -1, -1],
    ]) {
      line(x, y, x + dx * len, y, RED, a, w);
      line(x, y, x, y + dy * len, RED, a, w);
    }
  };
  brackets(18 * DP, 18 * DP, W - 18 * DP, H - 18 * DP, 26 * DP, 120, 1.5 * DP);
  for (let k = 1; k <= 4; k++)
    o.push(
      `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f((r * k) / 4)}" fill="none" stroke="${RED}" stroke-opacity="${op(k === 4 ? 64 : 40)}" stroke-width="${DP}"/>`,
    );
  line(cx - r, cy, cx + r, cy, RED, 40, DP);
  line(cx, cy - r, cx, cy + r, RED, 40, DP);
  for (let i = 0; i < 72; i++) {
    const a = (i * 5 * Math.PI) / 180;
    const len = i % 6 === 0 ? 9 * DP : 4 * DP;
    line(
      cx + r * Math.cos(a),
      cy + r * Math.sin(a),
      cx + (r - len) * Math.cos(a),
      cy + (r - len) * Math.sin(a),
      RED,
      110,
      DP,
    );
  }
  // Sweep: SweepGradient [0 → 0.72 transparent, → 1 alpha 120] as thin wedges.
  const deg = ((timeMs % 6000) / 6000) * 360 - 90;
  const N = 60;
  const spanDeg = 360 * 0.28;
  for (let i = 0; i < N; i++) {
    const a0 = ((deg - spanDeg + (spanDeg * i) / N) * Math.PI) / 180;
    const a1 = ((deg - spanDeg + (spanDeg * (i + 1.15)) / N) * Math.PI) / 180;
    const alpha = (120 * (i + 1)) / N;
    o.push(
      `<path d="M${f(cx)} ${f(cy)} L${f(cx + r * Math.cos(a0))} ${f(cy + r * Math.sin(a0))} A${f(r)} ${f(r)} 0 0 1 ${f(cx + r * Math.cos(a1))} ${f(cy + r * Math.sin(a1))} Z" fill="${RED}" fill-opacity="${op(alpha)}"/>`,
    );
  }
  const rad = (deg * Math.PI) / 180;
  line(cx, cy, cx + r * Math.cos(rad), cy + r * Math.sin(rad), RED, 220, 1.5 * DP);
  const epoch = Math.trunc(timeMs / 24000);
  for (let i = 0; i < 6; i++) {
    const a = unit(epoch, i, 21) * 360 - 90;
    const d = r * (0.18 + 0.76 * unit(epoch, i, 22));
    const age = ((((deg - a) % 360) + 360) % 360) / 360;
    const b = (1 - age) ** 2.2;
    const ar = (a * Math.PI) / 180;
    const x = cx + d * Math.cos(ar);
    const y = cy + d * Math.sin(ar);
    o.push(
      `<circle cx="${f(x)}" cy="${f(y)}" r="${f(3 * DP)}" fill="${RED}" fill-opacity="${op(40 + 215 * b)}"/>`,
      `<circle cx="${f(x)}" cy="${f(y)}" r="${f(3 * DP + 10 * DP * (1 - b))}" fill="none" stroke="${RED}" stroke-opacity="${op(90 * b)}" stroke-width="${DP}"/>`,
    );
  }
  o.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(2.5 * DP)}" fill="${RED}"/>`);
  const half = r + 14 * DP;
  brackets(cx - half, cy - half, cx + half, cy + half, 22 * DP, 200, 2 * DP);
  const ty = cy + half + 26 * DP;
  const bearing = Math.floor((deg + 90 + 360) % 360);
  const hex = Math.trunc(timeMs / 1000) & 0xffff;
  o.push(
    `<g font-family="${MONO}" font-size="${f(12 * DP)}" fill="${RED}" fill-opacity="${op(170)}">`,
    `<text x="${f(cx - half)}" y="${f(ty)}">${String(bearing).padStart(3, '0')}°</text>`,
    `<text x="${f(cx + half)}" y="${f(ty)}" text-anchor="end">0x${hex.toString(16).toUpperCase().padStart(4, '0')}</text></g>`,
  );
  return svg(o.join(''));
}

/* ------------------------------------------------------------------ (3) eye / (4) online */

function eye(timeMs, markPng, online) {
  const accent = online ? GREEN : RED;
  const deep = online ? GREEN_DEEP : DEEP;
  const size = Math.min(W * 0.8, H * 0.4);
  const cx = W / 2;
  const cy = H * 0.57;
  const ex = cx - size / 2 + size * 0.588;
  const ey = cy - size / 2 + size * 0.422;
  const er = size * 0.17;
  const sec = timeMs / 1000;
  const pulse = 0.5 - 0.5 * Math.cos((2 * Math.PI * (timeMs % 4800)) / 4800);
  const dust = (back) => {
    const span = H * 1.15;
    const o = [];
    for (let i = 0; i < 30; i++) {
      if ((i % 2 === 0) !== back) continue;
      const speed = (8 + 20 * unit(i, 31, 0)) * DP;
      const y = H + 10 * DP - ((sec * speed + unit(i, 32, 0) * span) % span);
      const sway = Math.sin(sec * (0.3 + 0.5 * unit(i, 34, 0)) + 6.28 * unit(i, 35, 0));
      const x = unit(i, 33, 0) * W + sway * (5 + 14 * unit(i, 36, 0)) * DP;
      const tw = 0.55 + 0.45 * Math.sin(sec * (0.8 + 1.2 * unit(i, 38, 0)) + 6.28 * unit(i, 39, 0));
      const a = (40 + 150 * unit(i, 40, 0)) * tw * smoothstep(H * 0.24, H * 0.46, y);
      if (a < 2) continue;
      const color = unit(i, 41, 0) < 0.7 ? accent : deep;
      o.push(
        `<circle cx="${f(x)}" cy="${f(y)}" r="${f((0.8 + 1.6 * unit(i, 37, 0)) * DP)}" fill="${color}" fill-opacity="${op(a)}"/>`,
      );
    }
    return o.join('');
  };
  const halo = 0.75 + 0.25 * pulse;
  return svg(`<defs>
<radialGradient id="halo" cx="${f(cx)}" cy="${f(cy)}" r="${f(size * 0.72)}" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="${deep}" stop-opacity="${f(op(70) * halo)}"/><stop offset="1" stop-color="${deep}" stop-opacity="0"/></radialGradient>
<radialGradient id="eye" cx="${f(ex)}" cy="${f(ey)}" r="${f(er)}" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="${accent}" stop-opacity="1"/><stop offset="0.35" stop-color="${accent}" stop-opacity="${op(90)}"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient></defs>
<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(size * 0.72)}" fill="url(#halo)"/>
${dust(true)}
<image x="${f(cx - size / 2)}" y="${f(cy - size / 2)}" width="${f(size)}" height="${f(size)}" xlink:href="data:image/png;base64,${markPng.toString('base64')}"/>
<circle cx="${f(ex)}" cy="${f(ey)}" r="${f(er)}" fill="url(#eye)" opacity="${op(60 + 170 * pulse)}"/>
${dust(false)}`);
}

/* ------------------------------------------------------------------ 0.3.0 styles */

const YELLOW = '#F5B400';
const FG = '#E8E6E1';
const DIM = '#8B9198';
const PANEL2 = '#14171B';
const LINE = '#262A30';

/** CalmBands (Ghost.kt): top 22 % and bottom 10 % fade to the background. */
const calmBands = `<defs><linearGradient id="calmT" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="${BG}" stop-opacity="${op(245)}"/>
<stop offset="0.6" stop-color="${BG}" stop-opacity="${op(190)}"/>
<stop offset="1" stop-color="${BG}" stop-opacity="0"/></linearGradient>
<linearGradient id="calmB" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="${BG}" stop-opacity="0"/>
<stop offset="1" stop-color="${BG}" stop-opacity="${op(220)}"/></linearGradient></defs>
<rect x="0" y="0" width="${W}" height="${f(H * 0.22)}" fill="url(#calmT)"/>
<rect x="0" y="${f(H * 0.9)}" width="${W}" height="${f(H * 0.1)}" fill="url(#calmB)"/>`;
const svg2 = (body, defs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs><rect width="${W}" height="${H}" fill="${BG}"/>${body}${calmBands}</svg>`;
const rect = (x, y, w, h, color, a = 255) =>
  `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${color}" fill-opacity="${op(a)}"/>`;
const markDefs = (png) =>
  `<image id="mk" width="1" height="1" xlink:href="data:image/png;base64,${png.toString('base64')}"/>
<filter id="silR" color-interpolation-filters="sRGB"><feFlood flood-color="${RED}"/><feComposite in2="SourceAlpha" operator="in"/></filter>
<filter id="silY" color-interpolation-filters="sRGB"><feFlood flood-color="${YELLOW}"/><feComposite in2="SourceAlpha" operator="in"/></filter>
<filter id="phos" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0.30 0.59 0.11 0 0 0.08 0.158 0.029 0 0 0.066 0.13 0.024 0 0 0 0 0 1 0"/></filter>`;
/** The mark at a destination box (x, y, size), optionally through a filter and with an alpha. */
const markAt = (x, y, size, filter = null, a = 255) =>
  `<use xlink:href="#mk" transform="translate(${f(x)} ${f(y)}) scale(${f(size)})"${filter ? ` filter="url(#${filter})"` : ''} opacity="${op(a)}"/>`;

/* (5) glitch */
function glitch(timeMs, png) {
  const size = Math.min(W * 0.62, H * 0.3);
  const L = W / 2 - size / 2;
  const T = H * 0.56 - size / 2;
  const sec = timeMs / 1000;
  const b = Math.trunc(timeMs / 2400);
  const within = timeMs % 2400;
  const dur = 260 + Math.trunc(340 * unit(b, 1, 51));
  const burst = unit(b, 2, 51) >= 0.25 && within < dur;
  const seed = b * 31 + Math.trunc(within / 90);
  const o = [];
  const span = H * 0.62;
  const top0 = H * 0.24;
  const fq = Math.trunc(timeMs / 220);
  const COLORS = [PANEL2, LINE, DEEP];
  for (let j = 0; j < 4; j++) {
    const speed = (6 + 14 * unit(j, 1, 60)) * DP;
    const y = top0 + ((sec * speed + unit(j, 2, 60) * span) % span);
    const bh = (8 + 22 * unit(j, 3, 60)) * DP;
    let x = 0;
    for (let k = 0; x < W && k < 80; k++) {
      const bw = (6 + 58 * unit(j, k, 62)) * DP;
      if (unit(j, k * 7 + fq, 63) >= 0.4) {
        let a = 40 + 100 * unit(j, k, 65);
        if (burst) a *= 1.6;
        o.push(rect(x, y, bw, bh, COLORS[hash(j, k, 64) % 3], Math.trunc(a)));
      }
      x += bw + 2 * unit(j, k, 66) * DP;
    }
  }
  o.push(markAt(L - 2 * DP, T, size, 'silR', 110), markAt(L, T, size));
  const clips = [];
  if (burst) {
    const n = 3 + (hash(seed, 0, 52) % 4);
    for (let i = 0; i < n; i++) {
      const y0 = T + unit(seed, i, 53) * size;
      const hh = (4 + 26 * unit(seed, i, 54)) * DP;
      const mag = (8 + 36 * unit(seed, i, 56)) * DP;
      const dx = (unit(seed, i, 55) * 2 - 1) * mag;
      clips.push(
        `<clipPath id="sl${i}"><rect x="0" y="${f(y0)}" width="${W}" height="${f(hh)}"/></clipPath>`,
      );
      o.push(
        `<g clip-path="url(#sl${i})">${rect(0, y0, W, hh, BG)}${markAt(L + dx - 5 * DP, T, size, 'silR', 170)}${i === 0 ? markAt(L + dx + 4 * DP, T, size, 'silY', 80) : ''}${markAt(L + dx, T, size)}</g>`,
      );
    }
    const lines = 1 + (hash(seed, 1, 57) % 2);
    for (let j = 0; j < lines; j++) {
      const y = T - 20 * DP + unit(seed, j, 58) * (size + 40 * DP);
      o.push(rect(0, y, W, DP, RED, 150));
    }
  }
  return svg2(o.join(''), markDefs(png) + clips.join(''));
}

/* (6) crt */
function crt(timeMs, png) {
  const size = Math.min(W * 0.6, H * 0.29);
  const L = W / 2 - size / 2;
  const T = H * 0.55 - size / 2;
  const o = [markAt(L, T, size, 'phos')];
  const clips = [];
  const b = Math.trunc(timeMs / 3200);
  const within = timeMs % 3200;
  if (unit(b, 1, 71) > 0.2 && within < 300) {
    const ty = H * 0.3 + unit(b, 2, 71) * H * 0.45;
    const th = (80 + 140 * unit(b, 3, 71)) * DP;
    const amp = (10 + 30 * unit(b, 4, 71)) * DP;
    const strip = 6 * DP;
    let n = 0;
    for (let y = ty; y < ty + th; y += strip, n++) {
      const k = (y - ty) / th;
      const dx = amp * Math.sin((y - ty) / (20 * DP) + within / 40) * (1 - k);
      clips.push(
        `<clipPath id="st${n}"><rect x="0" y="${f(y)}" width="${W}" height="${f(strip)}"/></clipPath>`,
      );
      o.push(
        `<g clip-path="url(#st${n})">${rect(0, y, W, strip, BG)}${markAt(L + dx, T, size, 'phos')}</g>`,
      );
    }
    o.push(rect(0, ty, W, DP, RED, 200));
  }
  const rollH = 70 * DP;
  const top = H * 0.22 - rollH;
  const ry = top + ((timeMs % 6500) / 6500) * (H * 0.9 - top);
  clips.push(
    `<linearGradient id="roll" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${RED}" stop-opacity="0"/><stop offset="0.5" stop-color="${RED}" stop-opacity="${op(22)}"/><stop offset="1" stop-color="${RED}" stop-opacity="0"/></linearGradient>`,
  );
  o.push(`<rect x="0" y="${f(ry)}" width="${W}" height="${f(rollH)}" fill="url(#roll)"/>`);
  const b2 = Math.trunc(timeMs / 1700);
  const w2 = timeMs % 1700;
  const cell = 4 * DP;
  if (unit(b2, 1, 72) > 0.3 && w2 < 420) {
    const q = Math.trunc(w2 / 60);
    const n = 2 + (hash(b2, 0, 73) % 3);
    for (let i = 0; i < n; i++) {
      const bw = (40 + 120 * unit(b2, i, 74)) * DP;
      const bh = (6 + 16 * unit(b2, i, 75)) * DP;
      const x0 = unit(b2, i, 76) * (W - bw);
      const y0 = H * 0.26 + unit(b2, i, 77) * (H * 0.6 - bh);
      const cols = Math.trunc(bw / cell);
      const rows = Math.max(1, Math.trunc(bh / cell));
      for (let cx = 0; cx < cols; cx++)
        for (let cy = 0; cy < rows; cy++) {
          const v = unit(i * 977 + q, cx * 131 + cy, 78);
          if (v <= 0.45) continue;
          o.push(
            rect(
              x0 + cx * cell,
              y0 + cy * cell,
              cell,
              cell,
              FG,
              Math.trunc(20 + (120 * (v - 0.45)) / 0.55),
            ),
          );
        }
    }
  }
  const tty = H * 0.855;
  const tc = 3 * DP;
  const qq = Math.trunc(timeMs / 80);
  for (let k = 0, x = 0; x < W; k++, x += tc)
    if (unit(qq, k, 79) > 0.6) o.push(rect(x, tty, tc, 5 * DP, FG, 40));
  const step = 3 * DP;
  const n = Math.trunc((H * 0.72) / step);
  const sl = [];
  for (let i = 0; i < n; i++) sl.push(`M0 ${f(H * 0.2 + i * step)}H${W}`);
  o.push(`<path d="${sl.join('')}" stroke="${BG}" stroke-opacity="${op(110)}" stroke-width="1"/>`);
  const s = Math.trunc(timeMs / 1000) + 754;
  const pad = (v) => String(v).padStart(2, '0');
  const counter = `${pad(Math.trunc(s / 3600))}:${pad(Math.trunc(s / 60) % 60)}:${pad(s % 60)}`;
  o.push(
    `<g font-family="${MONO}" font-size="${f(12 * DP)}" fill="${RED}" fill-opacity="${op(160)}"><text x="${f(L)}" y="${f(H * 0.8)}">▶ CH 03</text><text x="${f(L + size)}" y="${f(H * 0.8)}" text-anchor="end">${counter}</text></g>`,
  );
  return svg2(o.join(''), markDefs(png) + clips.join(''));
}

/* (7) terminal: same templates and hash as TerminalScene.lineOf */
const TEMPLATES = [
  '$ ghostbee status',
  '  esim      ready',
  '  network   roaming',
  '  handle    ghost_#4',
  '$ verify --sig ghostbee.apk',
  '  sha256    #16',
  '  signer    A3:32:BF:BD  ok',
  '$ tail -f /dev/hive',
  '  [hive] cell %3 pulse',
  '  [ok] no email, no name',
  '  [ok] tls 1.3, system CAs',
  '$ uptime',
  '  %2 days, quiet',
  '$ ls ~/.ghost',
  '  phrase    (never stored)',
  '  [!] battery saver: still',
  '$ ping ghostbee.io',
  '  64 bytes  time=%2 ms',
  '$ whoami',
  '  ghost',
];
function lineOf(n) {
  const t = TEMPLATES[n % TEMPLATES.length];
  let out = '';
  let k = 0;
  for (let i = 0; i < t.length; ) {
    const ch = t[i];
    if ((ch === '#' || ch === '%') && /\d/.test(t[i + 1] ?? '')) {
      let j = i + 1;
      while (j < t.length && /\d/.test(t[j])) j++;
      const count = Number(t.slice(i + 1, j));
      for (let c = 0; c < count; c++) {
        const v = hash(n, k * 16 + c, 71);
        out += ch === '#' ? '0123456789abcdef'[v % 16] : String(v % 10);
      }
      k++;
      i = j;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}
function terminal(timeMs) {
  const size = 13 * DP;
  const adv = size * 0.6;
  const lineH = size * 1.45;
  const left = 22 * DP;
  const bottom = H * 0.86;
  const rows = Math.trunc((bottom - H * 0.24) / lineH);
  const n = Math.trunc(timeMs / 1400);
  const inLine = timeMs % 1400;
  const o = [];
  for (let r = 0; r < rows; r++) {
    const idx = n - r;
    if (idx < 0) break;
    const line = lineOf(idx);
    const typed = r === 0 ? Math.min(line.length, Math.trunc(inLine / 33)) : line.length;
    const y = bottom - r * lineH;
    const fade = Math.trunc(255 * (1 - (0.75 * r) / rows));
    const prompt = line.startsWith('$ ');
    for (let c = 0; c < typed; c++) {
      const ch = line[c];
      if (ch === ' ') continue;
      const color =
        prompt && c === 0
          ? RED
          : line.startsWith('  [!]') && c >= 2 && c <= 4
            ? YELLOW
            : prompt
              ? FG
              : DIM;
      o.push(
        `<text x="${f(left + c * adv)}" y="${f(y)}" fill="${color}" fill-opacity="${op(fade)}">${esc(ch)}</text>`,
      );
    }
    if (r === 0 && Math.trunc(timeMs / 530) % 2 === 0) {
      const x = left + typed * adv;
      o.push(rect(x + 1, y - size * 0.82, adv - 1, size, RED));
    }
  }
  return svg2(`<g font-family="${MONO}" font-size="${f(size)}">${o.join('')}</g>`);
}

/* (8) wire */
function wire(timeMs) {
  const NX = 23;
  const NZ = 26;
  const Z0 = 0.5;
  const DZ = 0.32;
  const sec = timeMs / 1000;
  const horizon = H * 0.42;
  const focal = W * 0.9;
  const cx = W / 2;
  const height = (x, z) =>
    0.3 *
      (0.35 * Math.sin(0.9 * x + 0.6 * z) * Math.cos(0.5 * z) +
        0.22 * Math.sin(1.7 * x - 1.1 * z + 1.3) +
        0.12 * Math.sin(3.1 * x + 2.3 * z)) *
      (0.35 + 0.65 * Math.min(1, Math.abs(x) / 1.6)) +
    0.04;
  const r = 46 * DP;
  const o = [
    `<circle cx="${f(cx)}" cy="${f(horizon)}" r="${f(r)}" fill="${YELLOW}" fill-opacity="${op(200)}"/>`,
  ];
  o.push(rect(cx - r - 2, horizon, 2 * r + 4, r + 2, BG));
  for (let i = 0; i < 4; i++)
    o.push(rect(cx - r - 2, horizon - r * (0.12 + 0.16 * i), 2 * r + 4, (1.5 + i) * DP, BG));
  o.push(
    `<line x1="0" y1="${f(horizon)}" x2="${W}" y2="${f(horizon)}" stroke="${RED}" stroke-opacity="${op(120)}" stroke-width="${f(1.2 * DP)}"/>`,
  );
  const travel = sec * 0.18;
  const off = travel % DZ;
  const sx = [];
  const sy = [];
  const alpha = [];
  for (let i = 0; i < NZ; i++) {
    const z = Z0 + i * DZ - off;
    const zw = z + travel;
    const near = smoothstep(Z0, Z0 + DZ, z);
    const far = 1 - smoothstep(Z0 + (NZ - 3) * DZ, Z0 + (NZ - 1) * DZ, z);
    const depth = (z - Z0) / ((NZ - 1) * DZ);
    alpha[i] = Math.trunc((20 + 200 * (1 - depth) ** 1.2) * near * far);
    sx[i] = [];
    sy[i] = [];
    for (let j = 0; j < NX; j++) {
      const x = 3.5 * ((j / (NX - 1)) * 2 - 1);
      sx[i][j] = cx + (x * focal) / z;
      sy[i][j] = horizon + ((0.64 - height(x, zw)) * focal) / z;
    }
  }
  for (let i = NZ - 1; i >= 0; i--) {
    if (alpha[i] <= 0) continue;
    const color = i > NZ / 2 ? DEEP : RED;
    let d = `M${f(sx[i][0])} ${f(sy[i][0])}`;
    for (let j = 1; j < NX; j++) d += `L${f(sx[i][j])} ${f(sy[i][j])}`;
    if (i > 0)
      for (let j = 0; j < NX; j++)
        d += `M${f(sx[i][j])} ${f(sy[i][j])}L${f(sx[i - 1][j])} ${f(sy[i - 1][j])}`;
    o.push(
      `<path d="${d}" fill="none" stroke="${color}" stroke-opacity="${op(alpha[i])}" stroke-width="${f(1.2 * DP)}"/>`,
    );
  }
  return svg2(o.join(''));
}

/* (9) honeycomb */
function hive(timeMs) {
  const R = 17 * DP;
  const hw = Math.sqrt(3) * R;
  const rowH = 1.5 * R;
  const cols = Math.trunc(W / hw) + 3;
  const rows = Math.trunc(H / rowH) + 3;
  const fx = W / 2;
  const fy = H * 0.58;
  const pts = [];
  for (let k = 0; k < 6; k++) {
    const a = ((60 * k - 30) * Math.PI) / 180;
    pts.push([R * 0.92 * Math.cos(a), R * 0.92 * Math.sin(a)]);
  }
  const hexD = (x, y) => `M${pts.map(([px, py]) => `${f(x + px)} ${f(y + py)}`).join('L')}Z`;
  const maxD = Math.hypot(W, H) * 0.62;
  const ring = ((timeMs % 5200) / 5200) * maxD;
  const band = 42 * DP;
  let grid = '';
  const o = [];
  let best = Infinity;
  let core = null;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = (c - 1) * hw + (r % 2 === 1 ? hw / 2 : 0);
      const y = (r - 1) * rowH;
      grid += hexD(x, y);
      const d = Math.hypot(x - fx, y - fy);
      if (d < best) {
        best = d;
        core = [x, y];
      }
      const k = (d - ring) / band;
      const v = Math.exp(-k * k);
      if (v < 0.03) continue;
      const honey = hash(c, r, 80) % 23 === 0;
      o.push(
        `<path d="${hexD(x, y)}" fill="${honey ? YELLOW : DEEP}" fill-opacity="${op(honey ? 30 + 90 * v : 60 * v)}" stroke="${RED}" stroke-opacity="${op(255 * v)}" stroke-width="${f(DP)}"/>`,
      );
    }
  const breath = 0.5 - 0.5 * Math.cos((2 * Math.PI * (timeMs % 5200)) / 5200);
  return svg2(
    `<path d="${grid}" fill="none" stroke="${LINE}" stroke-width="${f(DP)}"/>${o.join('')}<path d="${hexD(core[0], core[1])}" fill="${RED}" fill-opacity="${op(90 + 120 * breath)}"/>`,
  );
}

/* (10) starfield */
function stars(timeMs) {
  const sec = timeMs / 1000;
  const fx = W / 2;
  const fy = H * 0.58;
  const maxR = Math.hypot(W, H) * 0.6;
  const top = H * 0.24;
  const bottom = H * 0.88;
  const p = (timeMs % 7000) / 7000;
  const sweepY = top + (bottom - top) * smoothstep(0, 0.86, p);
  const sweeping = p < 0.86;
  const o = [];
  let lock = null;
  let lockD = Infinity;
  for (let i = 0; i < 220; i++) {
    const period = 40 + 50 * unit(i, 1, 90);
    const life = (sec / period + unit(i, 2, 90)) % 1;
    const a = unit(i, 3, 90) * 6.2832;
    const r = maxR * life ** 1.3;
    const x = fx + Math.cos(a) * r;
    const y = fy + Math.sin(a) * r;
    if (x < -4 || x > W + 4 || y < -4 || y > H + 4) continue;
    const tw = 0.6 + 0.4 * Math.sin(sec * (0.7 + 1.3 * unit(i, 4, 90)) + 6.28 * unit(i, 5, 90));
    let alpha = (90 + 165 * Math.sqrt(life)) * tw;
    const near = Math.abs(y - sweepY);
    if (sweeping && near < 24 * DP) alpha += 120 * (1 - near / (24 * DP));
    o.push(
      `<circle cx="${f(x)}" cy="${f(y)}" r="${f((0.8 + 1.8 * life) * DP)}" fill="${unit(i, 6, 90) < 0.12 ? FLARE : FG}" fill-opacity="${op(alpha)}"/>`,
    );
    if (sweeping && near < lockD && y > top && y < bottom) {
      lockD = near;
      lock = [x, y];
    }
  }
  const line = (x1, y1, x2, y2, a) =>
    `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${RED}" stroke-opacity="${op(a)}" stroke-width="${f(1.5 * DP)}"/>`;
  const brackets = (l, t, rt, b, len, a) =>
    [
      line(l, t, l + len, t, a),
      line(l, t, l, t + len, a),
      line(rt, t, rt - len, t, a),
      line(rt, t, rt, t + len, a),
      line(l, b, l + len, b, a),
      line(l, b, l, b - len, a),
      line(rt, b, rt - len, b, a),
      line(rt, b, rt, b - len, a),
    ].join('');
  const inset = 18 * DP;
  o.push(brackets(inset, top, W - inset, bottom, 22 * DP, 90));
  let defs = '';
  if (sweeping) {
    const tr = 46 * DP;
    defs = `<linearGradient id="trail" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${RED}" stop-opacity="0"/><stop offset="1" stop-color="${RED}" stop-opacity="${op(34)}"/></linearGradient>`;
    o.push(`<rect x="0" y="${f(sweepY - tr)}" width="${W}" height="${f(tr)}" fill="url(#trail)"/>`);
    o.push(line(inset, sweepY, W - inset, sweepY, 170));
    for (let x = inset, n = 0; x < W - inset; x += 24 * DP, n++)
      o.push(line(x, sweepY - (n % 4 === 0 ? 7 : 3.5) * DP, x, sweepY, 170));
    const yv = String(Math.trunc(((sweepY - top) / (bottom - top)) * 999)).padStart(3, '0');
    o.push(
      `<text x="${f(W - inset)}" y="${f(sweepY - 8 * DP)}" font-family="${MONO}" font-size="${f(11 * DP)}" fill="${RED}" fill-opacity="${op(190)}" text-anchor="end">Y ${yv}</text>`,
    );
    if (lock && lockD < 60 * DP) {
      const s = 7 * DP;
      o.push(brackets(lock[0] - s, lock[1] - s, lock[0] + s, lock[1] + s, 3.5 * DP, 200));
    }
  }
  return svg2(o.join(''), defs);
}

/* ------------------------------------------------------------------ marks */

/** The red eye (and its anti-aliased edge) turned green, the rest of the mark untouched. */
async function greenEye(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const [gr, gg, gb] = [0x3b, 0xe3, 0x8a];
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (r > 40 && r > 2 * g && r > 2 * b) {
      const k = r / 255;
      data[i] = Math.round(gr * k);
      data[i + 1] = Math.round(gg * k);
      data[i + 2] = Math.round(gb * k);
    }
  }
  return sharp(data, { raw: info }).png({ compressionLevel: 9 }).toBuffer();
}

const mark = await sharp(join(app, 'assets/brand/splash.png'))
  .png({ compressionLevel: 9 })
  .toBuffer();
const markOnline = await greenEye(mark);
writeFileSync(join(res, 'drawable-nodpi/ghost_wallpaper_mark.png'), mark);

/** `stillMs` of each Kotlin scene. */
const STYLES = [
  ['rain', () => rain(9400)],
  ['radar', () => radar(4700)],
  ['eye', () => eye(2400, mark, false)],
  ['online', () => eye(2400, markOnline, true)],
  ['glitch', () => glitch(14600, mark)],
  ['crt', () => crt(3450, mark)],
  // TerminalScene: stillMs 4300 + PRELOAD_MS 56000.
  ['terminal', () => terminal(60300)],
  ['wire', () => wire(5000)],
  ['hive', () => hive(1900)],
  ['stars', () => stars(2600)],
];

for (const [id, draw] of STYLES) {
  const full = await sharp(Buffer.from(draw())).flatten({ background: BG }).toBuffer();
  const small = await sharp(full)
    .resize(360, 800)
    .jpeg({ quality: 82, mozjpeg: true, chromaSubsampling: '4:4:4' })
    .toBuffer();
  writeFileSync(join(res, `drawable-nodpi/ghost_wallpaper_thumb_${id}.jpg`), small);
}
console.log('wallpapers: wrote', res);
