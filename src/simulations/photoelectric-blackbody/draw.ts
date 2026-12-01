import { clamp } from '../../engine/math';
import {
  DRAPER_T,
  bandFraction,
  peakLambda,
  planckLambda,
  rayleighJeansLambda,
  spectralColor,
  wienLambda,
} from './physics';

const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
const FONT_SANS = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';
const BG = '#060911';

export const COLORS = {
  photon: '#f472b6',
  electron: '#38bdf8',
  energy: '#f59e0b',
  force: '#fb7185',
  work: '#34d399',
  field: '#a78bfa',
  uv: '#a78bfa',
  ir: '#b45353',
};

type V2 = [number, number];

function background(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);
}

function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  align: CanvasTextAlign = 'left',
  font = `11px ${FONT_SANS}`,
  baseline: CanvasTextBaseline = 'middle',
) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(text, x, y);
}

function arrow(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, width = 2, head = 8) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len < 2) return;
  const ux = (x1 - x0) / len;
  const uy = (y1 - y0) / len;
  const hl = Math.min(head, len * 0.6);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1 - ux * hl * 0.7, y1 - uy * hl * 0.7);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - ux * hl - uy * hl * 0.45, y1 - uy * hl + ux * hl * 0.45);
  ctx.lineTo(x1 - ux * hl + uy * hl * 0.45, y1 - uy * hl - ux * hl * 0.45);
  ctx.closePath();
  ctx.fill();
}

function panel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = 'rgba(11, 16, 29, 0.88)';
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.7)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.fill();
  ctx.stroke();
}

/** CSS colour of light of this wavelength; ultraviolet and infrared get muted stand-ins */
export function lightCss(lambdaNm: number, alpha = 1): string {
  const rgb = spectralColor(lambdaNm);
  if (rgb) return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
  return lambdaNm < 380 ? `rgba(167, 139, 250, ${alpha * 0.75})` : `rgba(180, 83, 83, ${alpha * 0.75})`;
}

/** Current with an SI prefix: 1.632 nA, −1.8 pA */
export function formatCurrent(I: number): string {
  const a = Math.abs(I);
  const [div, unit] = a >= 1e-6 ? [1e-6, 'µA'] : a >= 1e-9 ? [1e-9, 'nA'] : [1e-12, 'pA'];
  const v = I / div;
  const digits = Math.abs(v) >= 100 ? 1 : Math.abs(v) >= 10 ? 2 : 3;
  return `${v.toFixed(digits)} ${unit}`;
}

/** Length with a natural unit: 502 nm, 9.44 µm, 1.06 mm */
export function formatLength(m: number): string {
  const a = Math.abs(m);
  if (a >= 1e-3) return `${(m * 1e3).toPrecision(3)} mm`;
  if (a >= 1e-6) return `${(m * 1e6).toPrecision(3)} µm`;
  return `${(m * 1e9).toPrecision(3)} nm`;
}

// ============================================================================
// Photoelectric tube
// ============================================================================

export interface DrawElectron {
  /** Position across the gap: 0 at the cathode, 1 at the anode */
  s: number;
  /** Height in the tube, −1 … 1 */
  y: number;
}

export interface PhotoView {
  lambdaNm: number;
  phi: number;
  metalLabel: string;
  voltage: number;
  photonEv: number;
  kMax: number;
  reading: number;
  electrons: DrawElectron[];
  /** Photon packets along the beam, 0 at the lamp and 1 at the cathode */
  photons: number[];
  electronsPerDot: number;
  photonsPerDot: number;
  powerW: number;
  flash: number;
  sweeping: boolean;
}

function tubeLayout(w: number, h: number) {
  const x0 = w * 0.05;
  const x1 = w * 0.6;
  const y0 = h * 0.2;
  const y1 = h * 0.64;
  const xc = x0 + (x1 - x0) * 0.16;
  const xa = x1 - (x1 - x0) * 0.1;
  const cy = (y0 + y1) / 2;
  const half = (y1 - y0) * 0.34;
  return { x0, x1, y0, y1, xc, xa, cy, half };
}

function powerExponent(n: number): string {
  if (n <= 1) return '1';
  const e = Math.round(Math.log10(n));
  const sup = '⁰¹²³⁴⁵⁶⁷⁸⁹';
  return `10${String(e)
    .split('')
    .map((c) => sup[Number(c)])
    .join('')}`;
}

export function drawPhoto(ctx: CanvasRenderingContext2D, w: number, h: number, v: PhotoView) {
  background(ctx, w, h);
  const { x0, x1, y0, y1, xc, xa, cy, half } = tubeLayout(w, h);
  const above = v.kMax > 0;

  // Lamp + monochromator above the tube, beam slanting down onto the cathode's face
  const lx = (x0 + x1) / 2 - 30;
  const ly = h * 0.07;
  const target: V2 = [xc + 4, cy];
  const brightness = clamp((Math.log10(v.powerW) + 8.3) / 4.5, 0.12, 1);
  const bx0: V2 = [lx, ly + 18];
  const visible = spectralColor(v.lambdaNm) !== null;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = lightCss(v.lambdaNm, (visible ? 0.28 : 0.16) * brightness);
  ctx.lineWidth = 14;
  if (!visible) ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(bx0[0], bx0[1]);
  ctx.lineTo(target[0], target[1]);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#111827';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(lx - 70, ly - 18, 140, 36, 6);
  ctx.fill();
  ctx.stroke();
  label(ctx, 'LAMP + MONOCHROMATOR', lx, ly - 6, '#64748b', 'center', `600 9px ${FONT_MONO}`);
  label(ctx, `${v.lambdaNm.toFixed(1)} nm`, lx, ly + 8, lightCss(v.lambdaNm), 'center', `600 11px ${FONT_MONO}`);
  if (!visible) {
    label(ctx, v.lambdaNm < 380 ? 'ultraviolet: invisible' : 'infrared: invisible', (bx0[0] + target[0]) / 2 + 14, (bx0[1] + target[1]) / 2 - 8, lightCss(v.lambdaNm), 'left', `10.5px ${FONT_SANS}`);
  }

  // Photon wave packets travelling down the beam
  const bdx = target[0] - bx0[0];
  const bdy = target[1] - bx0[1];
  const blen = Math.hypot(bdx, bdy);
  const ux = bdx / blen;
  const uy = bdy / blen;
  ctx.strokeStyle = lightCss(v.lambdaNm, 0.95);
  ctx.lineWidth = 1.6;
  for (const t of v.photons) {
    const px = bx0[0] + bdx * t;
    const py = bx0[1] + bdy * t;
    ctx.beginPath();
    for (let k = -8; k <= 8; k++) {
      const a = k / 8;
      const off = Math.sin(k * 1.2) * 4 * (1 - a * a);
      const qx = px + ux * k * 1.3 - uy * off;
      const qy = py + uy * k * 1.3 + ux * off;
      if (k === -8) ctx.moveTo(qx, qy);
      else ctx.lineTo(qx, qy);
    }
    ctx.stroke();
  }

  // Glass envelope, electrodes
  ctx.fillStyle = 'rgba(30, 41, 59, 0.25)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x0, y0, x1 - x0, y1 - y0, (y1 - y0) / 2);
  ctx.fill();
  ctx.stroke();
  label(ctx, 'VACUUM PHOTOTUBE', x0 + (x1 - x0) / 2, y0 - 9, '#475569', 'center', `600 9px ${FONT_MONO}`);

  // Field direction in the gap (on electrons: toward the cathode when V < 0)
  if (Math.abs(v.voltage) > 0.02) {
    const n = 4;
    for (let k = 0; k < n; k++) {
      const yy = cy - half * 0.8 + (k * 1.6 * half) / (n - 1);
      const xm = (xc + xa) / 2;
      const dir = v.voltage < 0 ? -1 : 1;
      arrow(ctx, xm - dir * 22, yy, xm + dir * 22, yy, 'rgba(167, 139, 250, 0.22)', 1.5, 6);
    }
  }

  // Cathode (curved plate) and anode
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(xc - 6, cy - half);
  ctx.quadraticCurveTo(xc + 6, cy, xc - 6, cy + half);
  ctx.stroke();
  label(ctx, `cathode: ${v.metalLabel}`, xc - 2, cy + half + 16, '#94a3b8', 'left', `10.5px ${FONT_SANS}`);
  label(ctx, `φ = ${v.phi.toFixed(2)} eV`, xc - 2, cy + half + 30, COLORS.energy, 'left', `10.5px ${FONT_MONO}`);
  ctx.strokeStyle = v.flash > 0 ? `rgba(56, 189, 248, ${0.5 + 0.5 * v.flash})` : '#64748b';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(xa, cy - half * 0.9);
  ctx.lineTo(xa, cy + half * 0.9);
  ctx.stroke();
  label(ctx, 'anode', xa, cy - half - 12, '#94a3b8', 'center', `10.5px ${FONT_SANS}`);

  // Photoelectrons
  ctx.fillStyle = COLORS.electron;
  for (const e of v.electrons) {
    const ex = xc + 4 + (xa - xc - 6) * e.s;
    const ey = cy + e.y * half * 0.85;
    ctx.beginPath();
    ctx.arc(ex, ey, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  if (!above) {
    label(ctx, 'no electrons: each photon has less energy than φ', (xc + xa) / 2, cy, '#fbbf24', 'center', `11px ${FONT_SANS}`);
  }

  // Circuit: cathode → supply → ammeter → anode
  const wy = h * 0.82;
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(xc - 6, cy + half);
  ctx.lineTo(xc - 6, wy);
  ctx.lineTo(xa, wy);
  ctx.lineTo(xa, cy + half * 0.9);
  ctx.stroke();
  // Variable supply
  const sx = xc + (xa - xc) * 0.3;
  ctx.fillStyle = BG;
  ctx.fillRect(sx - 14, wy - 16, 28, 32);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(sx - 5, wy - 14);
  ctx.lineTo(sx - 5, wy + 14);
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(sx + 5, wy - 8);
  ctx.lineTo(sx + 5, wy + 8);
  ctx.stroke();
  arrow(ctx, sx - 16, wy + 16, sx + 16, wy - 16, '#94a3b8', 1.2, 6);
  label(ctx, `V = ${v.voltage >= 0 ? '+' : '−'}${Math.abs(v.voltage).toFixed(2)} V`, sx, wy + 30, COLORS.field, 'center', `600 11px ${FONT_MONO}`);
  label(ctx, v.voltage < 0 ? 'anode below cathode: retarding' : 'anode above cathode: collecting', sx, wy + 45, '#64748b', 'center', `10px ${FONT_SANS}`);
  // Ammeter
  const ax = xc + (xa - xc) * 0.72;
  ctx.fillStyle = '#0b101d';
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(ax, wy, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  label(ctx, 'A', ax, wy + 0.5, '#e2e8f0', 'center', `600 12px ${FONT_SANS}`);
  panel(ctx, ax - 58, wy + 20, 116, 30);
  label(ctx, formatCurrent(v.reading), ax, wy + 35, '#f8fafc', 'center', `600 13px ${FONT_MONO}`);

  const perE = v.electronsPerDot <= 1 ? 'one electron' : `${powerExponent(v.electronsPerDot)} electrons`;
  label(ctx, `1 packet = ${powerExponent(v.photonsPerDot)} photons · 1 dot = ${perE} · motion slowed ~10⁸×`, x0, h - 10, '#475569', 'left', `10px ${FONT_SANS}`);
  if (v.sweeping) label(ctx, 'SWEEPING V…', x1, 16, '#fbbf24', 'right', `600 11px ${FONT_MONO}`);

  drawEnergyLadder(ctx, w, h, v);
}

/** Energy diagram: electron sea, work function, photon kick and the retarding barrier */
function drawEnergyLadder(ctx: CanvasRenderingContext2D, w: number, h: number, v: PhotoView) {
  const px = w * 0.645;
  const pw = w - px - 14;
  const py = 14;
  const ph = h * 0.74;
  panel(ctx, px, py, pw, ph);
  label(ctx, 'ENERGY OF ONE ELECTRON', px + 12, py + 16, '#94a3b8', 'left', `600 10px ${FONT_MONO}`);
  const top = py + 34;
  const bottom = py + ph - 28;
  const eMax = Math.max(4.5, v.photonEv + 1.1, v.phi - Math.min(0, v.voltage) + 1.1);
  const yE = (E: number) => bottom - ((E + 1) / (eMax + 1)) * (bottom - top);
  const mx0 = px + 14;
  const mx1 = px + pw * 0.34;
  const gx1 = px + pw - 18;

  // Electron sea up to the Fermi level
  const g = ctx.createLinearGradient(0, yE(-1), 0, yE(0));
  g.addColorStop(0, 'rgba(56, 189, 248, 0.45)');
  g.addColorStop(1, 'rgba(56, 189, 248, 0.15)');
  ctx.fillStyle = g;
  ctx.fillRect(mx0, yE(0), mx1 - mx0, yE(-1) - yE(0));
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(mx0, yE(0));
  ctx.lineTo(mx1, yE(0));
  ctx.stroke();
  label(ctx, 'metal', (mx0 + mx1) / 2, yE(-0.5), '#e2e8f0', 'center', `10.5px ${FONT_SANS}`);
  label(ctx, 'E_F', mx1 - 3, yE(0) + 9, '#38bdf8', 'right', `10px ${FONT_MONO}`);

  // Vacuum level: φ above E_F at the cathode, shifted by −eV at the anode
  const vac0 = v.phi;
  const vac1 = v.phi - v.voltage;
  ctx.strokeStyle = '#94a3b8';
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(mx0, yE(vac0));
  ctx.lineTo(mx1, yE(vac0));
  ctx.lineTo(gx1, yE(vac1));
  ctx.stroke();
  ctx.setLineDash([]);
  label(ctx, 'vacuum level', mx1 + 4, yE(vac0) + 11, '#94a3b8', 'left', `10px ${FONT_SANS}`);
  // Work-function bracket
  const bx = mx1 - 10;
  ctx.strokeStyle = COLORS.energy;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(bx - 4, yE(0));
  ctx.lineTo(bx, yE(0));
  ctx.lineTo(bx, yE(vac0));
  ctx.lineTo(bx - 4, yE(vac0));
  ctx.stroke();
  label(ctx, `φ ${v.phi.toFixed(2)}`, bx - 7, (yE(0) + yE(vac0)) / 2, COLORS.energy, 'right', `10.5px ${FONT_MONO}`);

  // Photon kick from the top of the sea
  const kx = mx0 + 16;
  const color = lightCss(v.lambdaNm, 1);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  const y0 = yE(0);
  const y1 = yE(v.photonEv);
  for (let k = 0; k <= 40; k++) {
    const yy = y0 + ((y1 + 8 - y0) * k) / 40;
    const xx = kx + Math.sin(k * 0.9) * 4;
    if (k === 0) ctx.moveTo(xx, yy);
    else ctx.lineTo(xx, yy);
  }
  ctx.stroke();
  arrow(ctx, kx, y1 + 9, kx, y1, color, 2, 8);
  label(ctx, `hf = ${v.photonEv.toFixed(2)} eV`, kx - 6, y1 - 14, color, 'left', `600 10.5px ${FONT_MONO}`);

  // The most energetic electron's path across the gap
  if (v.kMax > 0) {
    const Ey = yE(v.photonEv);
    // It turns back where its energy meets the vacuum level, if the barrier rises that high
    let xEnd = gx1;
    let turned = false;
    if (vac1 > v.photonEv) {
      const f = (v.photonEv - vac0) / (vac1 - vac0);
      xEnd = mx1 + (gx1 - mx1) * f;
      turned = true;
    }
    ctx.strokeStyle = COLORS.electron;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(kx, Ey);
    ctx.lineTo(xEnd, Ey);
    ctx.stroke();
    if (turned) {
      ctx.beginPath();
      ctx.arc(xEnd - 6, Ey + 6, 6, -Math.PI / 2, Math.PI / 2, false);
      ctx.stroke();
      arrow(ctx, xEnd - 6, Ey + 12, xEnd - 22, Ey + 12, COLORS.electron, 2, 6);
      label(ctx, 'turned back', xEnd - 24, Ey + 26, COLORS.electron, 'right', `10px ${FONT_SANS}`);
    } else {
      arrow(ctx, xEnd - 16, Ey, xEnd, Ey, COLORS.electron, 2, 7);
      label(ctx, 'reaches the anode', xEnd, Ey - 14, COLORS.electron, 'right', `10px ${FONT_SANS}`);
    }
    // K_max bracket above the cathode's vacuum level
    const kbx = mx1 + 12;
    ctx.strokeStyle = COLORS.work;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(kbx - 4, yE(vac0));
    ctx.lineTo(kbx, yE(vac0));
    ctx.lineTo(kbx, Ey);
    ctx.lineTo(kbx - 4, Ey);
    ctx.stroke();
    label(ctx, `K_max ${v.kMax.toFixed(2)}`, kbx + 5, (Ey + yE(vac0)) / 2, COLORS.work, 'left', `10.5px ${FONT_MONO}`);
  } else {
    label(ctx, 'hf < φ: stuck in the metal', kx + 8, yE(v.photonEv) + 14, '#fbbf24', 'left', `10px ${FONT_SANS}`);
  }

  // Anode marker and barrier height
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(gx1 + 4, top);
  ctx.lineTo(gx1 + 4, bottom);
  ctx.stroke();
  label(ctx, 'anode', gx1 + 1, bottom + 12, '#64748b', 'right', `10px ${FONT_SANS}`);
  label(
    ctx,
    v.voltage < 0 ? `anode barrier e|V| = ${(-v.voltage).toFixed(2)} eV` : 'no barrier (V ≥ 0)',
    gx1 - 2,
    bottom - 4,
    COLORS.field,
    'right',
    `10px ${FONT_SANS}`,
  );
}

// ============================================================================
// Blackbody
// ============================================================================

export interface PinnedCurve {
  T: number;
  css: string;
}

export interface FlyingPhoton {
  x: number;
  y: number;
  vx: number;
  vy: number;
  lambdaNm: number;
}

export interface BlackbodyView {
  T: number;
  presetLabel: string | null;
  isStar: boolean;
  glowCss: string;
  glow: number;
  showRJ: boolean;
  showWien: boolean;
  logY: boolean;
  pinned: PinnedCurve[];
  photons: FlyingPhoton[];
}

/** Source graphic geometry, shared with the photon emitter in the component */
export function sourceLayout(w: number, h: number) {
  return { cx: w * 0.17, cy: h * 0.47, r: Math.min(w * 0.11, h * 0.17) };
}

function drawSource(ctx: CanvasRenderingContext2D, w: number, h: number, v: BlackbodyView) {
  const { cx, cy, r } = sourceLayout(w, h);
  if (v.glow > 0.01) {
    const halo = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * (1.6 + 1.2 * v.glow));
    halo.addColorStop(0, v.glowCss.replace('ALPHA', String(0.5 * v.glow)));
    halo.addColorStop(1, v.glowCss.replace('ALPHA', '0'));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  if (v.isStar) {
    const g = ctx.createRadialGradient(cx - r * 0.2, cy - r * 0.2, r * 0.1, cx, cy, r);
    g.addColorStop(0, v.glowCss.replace('ALPHA', String(Math.min(1, 0.4 + v.glow))));
    g.addColorStop(1, v.glowCss.replace('ALPHA', String(0.35 + 0.4 * v.glow)));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Furnace: a block with a small hole, the textbook blackbody
    const bw = r * 2.1;
    const bh = r * 2.3;
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx - bw / 2, cy - bh / 2, bw, bh, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(cx - bw / 2 + 10, cy - bh / 2 + 10, bw - 20, bh - 20, 4);
    ctx.fill();
    ctx.fillStyle = v.glow > 0.01 ? v.glowCss.replace('ALPHA', String(Math.min(1, 0.25 + 0.9 * v.glow))) : '#020408';
    ctx.beginPath();
    ctx.arc(cx + bw / 2 - 10, cy, r * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.stroke();
    label(ctx, 'cavity', cx - 6, cy, '#475569', 'center', `10px ${FONT_SANS}`);
  }
  label(ctx, v.presetLabel ?? 'Blackbody', cx, cy + r * 1.55 + 4, '#e2e8f0', 'center', `600 12px ${FONT_SANS}`);
  label(ctx, `T = ${v.T >= 100 ? v.T.toFixed(0) : v.T.toPrecision(3)} K`, cx, cy + r * 1.55 + 20, '#f8fafc', 'center', `11px ${FONT_MONO}`);
  label(
    ctx,
    v.T < DRAPER_T ? 'too cool to glow: infrared only' : v.glow < 0.25 ? 'dull red glow' : 'glowing',
    cx,
    cy + r * 1.55 + 36,
    v.T < DRAPER_T ? COLORS.ir : '#94a3b8',
    'center',
    `10.5px ${FONT_SANS}`,
  );

  // Sampled photons flying out
  for (const p of v.photons) {
    const rgb = spectralColor(p.lambdaNm);
    if (rgb) {
      ctx.fillStyle = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = p.lambdaNm < 380 ? 'rgba(167, 139, 250, 0.8)' : 'rgba(180, 83, 83, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  label(ctx, '● visible   ○ infrared   ○ ultraviolet', 14, h - 26, '#64748b', 'left', `10px ${FONT_SANS}`);
  label(ctx, 'photons sampled from the spectrum', 14, h - 11, '#475569', 'left', `10px ${FONT_SANS}`);
}

function niceLogTicks(lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) {
    for (const m of [1, 2, 5]) {
      const v = m * 10 ** e;
      if (v >= lo && v <= hi) out.push(v);
    }
  }
  return out;
}

function niceLinearStep(span: number): number {
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const r = raw / mag;
  return (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag;
}

function radianceUnit(maxPerNm: number): [number, string] {
  const units: [number, string][] = [
    [1e9, 'GW'],
    [1e6, 'MW'],
    [1e3, 'kW'],
    [1, 'W'],
    [1e-3, 'mW'],
    [1e-6, 'µW'],
    [1e-9, 'nW'],
    [1e-12, 'pW'],
  ];
  for (const [f, u] of units) if (maxPerNm >= f) return [f, u];
  return [1e-15, 'fW'];
}

export function drawBlackbody(ctx: CanvasRenderingContext2D, w: number, h: number, v: BlackbodyView) {
  background(ctx, w, h);
  drawSource(ctx, w, h, v);

  const px = w * 0.36;
  const pw = w - px - 14;
  const py = 14;
  const ph = h - 28;
  panel(ctx, px, py, pw, ph);
  label(ctx, 'SPECTRAL RADIANCE B_λ', px + 12, py + 16, '#94a3b8', 'left', `600 10px ${FONT_MONO}`);

  const lm = peakLambda(v.T);
  const lo = lm / 7;
  const hi = lm * 22;
  const L = px + 52;
  const R = px + pw - 14;
  const Tp = py + 36;
  const B = py + ph - 36;
  const lx = (lam: number) => L + ((Math.log(lam) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))) * (R - L);

  // Per-nm radiance, scaled to the current curve: hotter pinned curves run off the top (T⁵ at the peak)
  const N = 360;
  const lams = Array.from({ length: N + 1 }, (_, i) => lo * (hi / lo) ** (i / N));
  const curve = (T: number) => lams.map((l) => planckLambda(l, T) * 1e-9);
  const main = curve(v.T);
  const pinnedCurves = v.pinned.map((p) => ({ ...p, ys: curve(p.T) }));
  const yMax = Math.max(...main);
  const [uf, uname] = radianceUnit(yMax);
  const yMinLog = yMax * 1e-6;
  const ly = (b: number) => {
    if (v.logY) {
      const t = (Math.log10(Math.max(b, yMinLog)) - Math.log10(yMinLog)) / (Math.log10(yMax * 1.15) - Math.log10(yMinLog));
      return B - t * (B - Tp);
    }
    return B - (b / (yMax * 1.12)) * (B - Tp);
  };

  // Axes and ticks
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.6)';
  ctx.lineWidth = 1;
  ctx.font = `10px ${FONT_MONO}`;
  for (const t of niceLogTicks(lo, hi)) {
    const x = lx(t);
    ctx.beginPath();
    ctx.moveTo(x, Tp);
    ctx.lineTo(x, B);
    ctx.stroke();
    label(ctx, formatLength(t).replace(/\.0+ /, ' '), x, B + 12, '#64748b', 'center', `9.5px ${FONT_MONO}`);
  }
  if (v.logY) {
    for (let e = Math.ceil(Math.log10(yMinLog)); e <= Math.log10(yMax * 1.15); e++) {
      const y = ly(10 ** e);
      ctx.beginPath();
      ctx.moveTo(L, y);
      ctx.lineTo(R, y);
      ctx.stroke();
      const tv = 10 ** e / uf;
      const te = Math.round(Math.log10(tv));
      const text = te >= -3 && te <= 3 ? String(Number(tv.toPrecision(1))) : `10${te < 0 ? '⁻' : ''}${String(Math.abs(te)).split('').map((c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(c)]).join('')}`;
      label(ctx, text, L - 5, y, '#64748b', 'right', `9.5px ${FONT_MONO}`);
    }
  } else {
    const step = niceLinearStep(yMax / uf);
    for (let k = 0; k * step * uf <= yMax * 1.12; k++) {
      const y = ly(k * step * uf);
      ctx.beginPath();
      ctx.moveTo(L, y);
      ctx.lineTo(R, y);
      ctx.stroke();
      label(ctx, `${+(k * step).toPrecision(3)}`, L - 5, y, '#64748b', 'right', `9.5px ${FONT_MONO}`);
    }
  }
  label(ctx, 'wavelength λ (log scale)', (L + R) / 2, B + 26, '#94a3b8', 'center', `10px ${FONT_SANS}`);
  ctx.save();
  ctx.translate(px + 13, (Tp + B) / 2);
  ctx.rotate(-Math.PI / 2);
  label(ctx, `${uname} · sr⁻¹ · m⁻² · nm⁻¹`, 0, 0, '#94a3b8', 'center', `10px ${FONT_SANS}`);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(L, Tp, R - L, B - Tp);
  ctx.clip();

  // Fill under the Planck curve: a rainbow in the visible, muted tints outside it
  for (let i = 0; i < N; i++) {
    const l0 = lams[i];
    const l1 = lams[i + 1];
    const nm = 0.5 * (l0 + l1) * 1e9;
    const x0 = lx(l0);
    const x1 = lx(l1);
    const y = ly(0.5 * (main[i] + main[i + 1]));
    ctx.fillStyle = spectralColor(nm) ? lightCss(nm, 0.75) : nm < 380 ? 'rgba(167, 139, 250, 0.16)' : 'rgba(180, 83, 83, 0.16)';
    ctx.fillRect(x0, y, x1 - x0 + 0.6, B - y);
  }

  const stroke = (ys: number[], color: string, width: number, dash: number[] = []) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ys.forEach((y, i) => {
      const X = lx(lams[i]);
      const Y = ly(y);
      if (i === 0) ctx.moveTo(X, Y);
      else ctx.lineTo(X, Y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  };
  for (const p of pinnedCurves) stroke(p.ys, p.css, 1.5, [5, 3]);
  if (v.showRJ) stroke(lams.map((l) => rayleighJeansLambda(l, v.T) * 1e-9), COLORS.force, 1.8, [6, 4]);
  if (v.showWien) stroke(lams.map((l) => wienLambda(l, v.T) * 1e-9), '#38bdf8', 1.6, [2, 3]);
  stroke(main, '#f8fafc', 2.2);

  // Peak marker
  const xm = lx(lm);
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.8)';
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(xm, Tp);
  ctx.lineTo(xm, B);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  {
    const text = `λ_max = ${formatLength(lm)}`;
    ctx.font = `600 11px ${FONT_MONO}`;
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(6, 9, 17, 0.8)';
    ctx.beginPath();
    ctx.roundRect(xm - 10 - tw, Tp, tw + 8, 16, 3);
    ctx.fill();
    label(ctx, text, xm - 6, Tp + 8, COLORS.energy, 'right', `600 11px ${FONT_MONO}`);
  }
  // Visible band ticks along the bottom
  const v0 = lx(380e-9);
  const v1 = lx(750e-9);
  if (v1 > L && v0 < R) {
    const a = Math.max(L, v0);
    const b = Math.min(R, v1);
    const grad = ctx.createLinearGradient(v0, 0, v1, 0);
    for (let k = 0; k <= 8; k++) grad.addColorStop(k / 8, lightCss(380 + (370 * k) / 8, 1));
    ctx.fillStyle = grad;
    ctx.fillRect(a, B - 3, b - a, 3);
    const text = `visible: ${(100 * bandFraction(380e-9, 750e-9, v.T)).toPrecision(2)} % of the power`;
    ctx.font = `10px ${FONT_SANS}`;
    const tw = ctx.measureText(text).width;
    const tx = clamp((a + b) / 2, L + tw / 2 + 4, R - tw / 2 - 4);
    ctx.fillStyle = 'rgba(6, 9, 17, 0.75)';
    ctx.beginPath();
    ctx.roundRect(tx - tw / 2 - 4, B - 20, tw + 8, 15, 3);
    ctx.fill();
    label(ctx, text, tx, B - 12.5, '#e2e8f0', 'center', `10px ${FONT_SANS}`);
  }

  // Legend
  const items: [string, string, number[]][] = [['Planck', '#f8fafc', []]];
  if (v.showRJ) items.push(['Rayleigh–Jeans (classical)', COLORS.force, [6, 4]]);
  if (v.showWien) items.push(['Wien approximation', '#38bdf8', [2, 3]]);
  let ly0 = Tp + 30;
  ctx.fillStyle = 'rgba(6, 9, 17, 0.8)';
  ctx.beginPath();
  ctx.roundRect(R - 196, ly0 - 3, 192, 16 * (items.length + v.pinned.length) + 6, 4);
  ctx.fill();
  for (const [text, color, dash] of items) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(R - 190, ly0 + 6);
    ctx.lineTo(R - 168, ly0 + 6);
    ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, text, R - 162, ly0 + 6, color, 'left', `10.5px ${FONT_SANS}`);
    ly0 += 16;
  }
  for (const p of v.pinned) {
    label(ctx, `pinned ${p.T >= 100 ? p.T.toFixed(0) : p.T.toPrecision(3)} K`, R - 162, ly0 + 6, p.css, 'left', `10.5px ${FONT_SANS}`);
    ly0 += 16;
  }
  if (v.showRJ) {
    // Where the classical curve leaves the top of the plot
    const yTopVal = v.logY ? yMax * 1.15 : yMax * 1.12;
    const lCross = Math.pow((2 * 299792458 * 1.380649e-23 * v.T * 1e-9) / yTopVal, 0.25);
    if (lCross > lo && lCross < hi) {
      label(ctx, '↑ classical curve → ∞ as λ → 0: the ultraviolet catastrophe', R - 4, Tp + 10, COLORS.force, 'right', `10px ${FONT_SANS}`);
    }
  }
}
