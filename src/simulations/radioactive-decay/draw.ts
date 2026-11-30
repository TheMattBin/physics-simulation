import { clamp, thermalRgba } from '../../engine/math';
import { fmtCount } from './format';
import type { DecayMode } from './physics';

const BG = '#060911';
const FONT = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
const FONT_B = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
const FONT_BIG = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';

export const PARENT = '#facc15';
export const DAUGHTER = '#38bdf8';
export const STABLE = '#475569';
const MODE_COLOR: Record<DecayMode, string> = { alpha: '#fb7185', 'beta-': '#38bdf8', 'beta+': '#f472b6', gamma: '#a78bfa' };
export const MODE_LABEL: Record<DecayMode, string> = { alpha: 'α', 'beta-': 'β⁻', 'beta+': 'β⁺', gamma: 'γ' };

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign = 'left', font = FONT): void {
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

/** Square-ish grid for n items inside a w×h area */
export function gridLayout(n: number, x0: number, y0: number, w: number, h: number) {
  const cols = Math.max(1, Math.ceil(Math.sqrt((n * w) / h)));
  const rows = Math.ceil(n / cols);
  const cell = Math.min(w / cols, h / rows);
  const ox = x0 + (w - cols * cell) / 2;
  const oy = y0 + (h - rows * cell) / 2;
  return { cols, cell, at: (i: number) => ({ x: ox + ((i % cols) + 0.5) * cell, y: oy + (Math.floor(i / cols) + 0.5) * cell }) };
}

/** Deterministic pseudo-random direction for nucleus i */
const angleOf = (i: number) => ((Math.sin(i * 12.9898) * 43758.5453) % 1) * Math.PI * 2;

function counterPanel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, lines: [string, string, string][]): void {
  const h = 22 + lines.length * 34;
  box(ctx, x, y, w, h, 8, '#0b1220', 'rgba(71, 85, 105, 0.8)');
  lines.forEach(([name, value, color], i) => {
    label(ctx, name, x + 12, y + 18 + i * 34, '#64748b');
    label(ctx, value, x + 12, y + 34 + i * 34, color, 'left', FONT_BIG);
  });
}

// ---------------- Half-life: a sample of nuclei and a Geiger counter ----------------

export interface SampleView {
  times: Float64Array;
  t: number;
  /** Sim seconds shown per display second (for the flash / particle animation) */
  timeScale: number;
  mode: DecayMode;
  parent: string;
  daughter: string;
  counts: number;
  rateText: string;
  /** A count arrived within the last few display milliseconds */
  led: boolean;
  header: string;
  sub: string;
}

export function drawSample(ctx: CanvasRenderingContext2D, w: number, h: number, s: SampleView): void {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);
  const top = 56;
  const size = Math.min(h - top - 24, w * 0.62);
  const g = gridLayout(s.times.length, 24, top, size, size);
  const r = Math.max(1.2, g.cell * 0.33);
  const show = 0.7 * s.timeScale; // a decay is animated for 0.7 display seconds
  const col = MODE_COLOR[s.mode];

  // nuclei: still parent (yellow) or decayed to the daughter (slate)
  ctx.fillStyle = PARENT;
  ctx.beginPath();
  for (let i = 0; i < s.times.length; i++) {
    if (s.times[i] <= s.t) continue;
    const p = g.at(i);
    ctx.moveTo(p.x + r, p.y);
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  for (let i = 0; i < s.times.length; i++) {
    if (s.times[i] > s.t) continue;
    const p = g.at(i);
    ctx.moveTo(p.x + r * 0.8, p.y);
    ctx.arc(p.x, p.y, r * 0.8, 0, Math.PI * 2);
  }
  ctx.fill();

  // recent decays: a flash on the nucleus and the emitted particle flying off
  for (let i = 0; i < s.times.length; i++) {
    const age = s.t - s.times[i];
    if (age < 0 || age > show) continue;
    const f = age / show;
    const p = g.at(i);
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.8 * (1 - f)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 2 + 10 * f, 0, Math.PI * 2);
    ctx.stroke();
    const a = angleOf(i);
    const d = 8 + 70 * f;
    const q = { x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d };
    ctx.globalAlpha = 1 - f;
    if (s.mode === 'gamma') {
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let k = 0; k <= 10; k++) {
        const dd = d - 18 + 1.8 * k;
        const wob = Math.sin(k * 1.6) * 3;
        const x = p.x + Math.cos(a) * dd - Math.sin(a) * wob;
        const y = p.y + Math.sin(a) * dd + Math.cos(a) * wob;
        if (k) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    } else {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(q.x, q.y, s.mode === 'alpha' ? 3.2 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Geiger–Müller tube and counter
  const px = 24 + size + 30;
  const pw = w - px - 20;
  if (pw > 120) {
    const ty = top + 20;
    box(ctx, px, ty, Math.min(pw, 200), 34, 10, '#1e293b', 'rgba(148, 163, 184, 0.6)');
    box(ctx, px - 6, ty + 6, 10, 22, 3, '#a8a29e');
    label(ctx, 'Geiger–Müller tube', px + 14, ty + 17, '#cbd5e1');
    ctx.fillStyle = s.led ? '#fde047' : '#422006';
    ctx.beginPath();
    ctx.arc(px + Math.min(pw, 200) - 16, ty + 17, 6, 0, Math.PI * 2);
    ctx.fill();
    counterPanel(ctx, px, ty + 52, Math.min(pw, 200), [
      ['counts', fmtCount(s.counts), '#fde68a'],
      ['count rate', s.rateText, '#7dd3fc'],
    ]);
    const ly = ty + 52 + 22 + 2 * 34 + 26;
    ctx.fillStyle = PARENT;
    ctx.beginPath();
    ctx.arc(px + 7, ly, 5, 0, Math.PI * 2);
    ctx.fill();
    label(ctx, `${s.parent} (undecayed)`, px + 18, ly, '#e2e8f0');
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#475569';
    ctx.beginPath();
    ctx.arc(px + 7, ly + 22, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    label(ctx, `${s.daughter} (daughter)`, px + 18, ly + 22, '#94a3b8');
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(px + 7, ly + 44, 3, 0, Math.PI * 2);
    ctx.fill();
    label(ctx, `${MODE_LABEL[s.mode]} radiation`, px + 18, ly + 44, '#94a3b8');
  }
  label(ctx, s.header, 16, 20, '#e2e8f0', 'left', FONT_B);
  label(ctx, s.sub, 16, 38, '#94a3b8');
}

// ---------------- Two-step chain: nuclei by species and activity bars ----------------

export interface ChainGridView {
  state: Int8Array;
  names: string[];
  /** Activities now, relative to the parent's initial activity */
  activity: number[];
  header: string;
  sub: string;
  equilibrium: string;
  flash: number;
}

const SPECIES = [PARENT, DAUGHTER, STABLE];

export function drawChainGrid(ctx: CanvasRenderingContext2D, w: number, h: number, s: ChainGridView): void {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);
  const top = 56;
  const size = Math.min(h - top - 24, w * 0.58);
  const g = gridLayout(s.state.length, 24, top, size, size);
  const r = Math.max(1.2, g.cell * 0.33);
  for (let k = 0; k < 3; k++) {
    ctx.fillStyle = SPECIES[k];
    ctx.beginPath();
    for (let i = 0; i < s.state.length; i++) {
      if (s.state[i] !== k) continue;
      const p = g.at(i);
      ctx.moveTo(p.x + r, p.y);
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  // eluted (washed out of the generator): empty slots
  ctx.strokeStyle = 'rgba(71, 85, 105, 0.5)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  for (let i = 0; i < s.state.length; i++) {
    if (s.state[i] !== -1) continue;
    const p = g.at(i);
    ctx.moveTo(p.x + r * 0.7, p.y);
    ctx.arc(p.x, p.y, r * 0.7, 0, Math.PI * 2);
  }
  ctx.stroke();
  if (s.flash > 0) {
    ctx.fillStyle = `rgba(56, 189, 248, ${0.25 * s.flash})`;
    ctx.fillRect(24, top, size, size);
  }

  // activity bars (relative to the parent's starting activity)
  const px = 24 + size + 36;
  const pw = w - px - 24;
  if (pw > 120) {
    const bw = Math.min(54, pw / 2 - 16);
    const bt = top + 40;
    const bh = h - bt - 90;
    label(ctx, 'Activity (start of parent = 1)', px - 4, top + 14, '#94a3b8');
    for (let k = 0; k < 2; k++) {
      const x = px + k * (bw + 28);
      box(ctx, x, bt, bw, bh, 5, 'rgba(30, 41, 59, 0.6)');
      const v = clamp(s.activity[k] / 1.15, 0, 1);
      box(ctx, x, bt + bh * (1 - v), bw, Math.max(1, bh * v), 5, SPECIES[k]);
      label(ctx, s.names[k], x + bw / 2, bt + bh + 16, '#e2e8f0', 'center', FONT_B);
      label(ctx, s.activity[k].toFixed(3), x + bw / 2, bt + bh + 34, '#94a3b8', 'center');
    }
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
    ctx.setLineDash([3, 3]);
    const y1 = bt + bh * (1 - 1 / 1.15);
    ctx.beginPath();
    ctx.moveTo(px - 6, y1);
    ctx.lineTo(px + 2 * bw + 34, y1);
    ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, '1', px - 10, y1, '#64748b', 'right');
    const [head, ...rest] = s.equilibrium.split(': ');
    label(ctx, head, px - 4, h - 34, '#fde68a', 'left', FONT_B);
    if (rest.length) label(ctx, rest.join(': '), px - 4, h - 18, '#94a3b8');
  }
  label(ctx, s.header, 16, 20, '#e2e8f0', 'left', FONT_B);
  label(ctx, s.sub, 16, 38, '#94a3b8');
  const ly = h - 12;
  s.names.forEach((n, k) => {
    ctx.fillStyle = SPECIES[k];
    ctx.beginPath();
    ctx.arc(30 + k * 90, ly, 4.5, 0, Math.PI * 2);
    ctx.fill();
    label(ctx, n, 40 + k * 90, ly, '#94a3b8');
  });
}

// ---------------- Uranium series on the chart of nuclides ----------------

/** Compact half-life for a chart cell: 4.5Gy, 246ky, 1.6ky, 22y, 24d, 3.1m, 70s, 164µs */
function shortTime(seconds: number): string {
  const y = 365.25 * 86400;
  const steps: [number, string][] = [
    [1e9 * y, 'Gy'],
    [1e6 * y, 'My'],
    [1e3 * y, 'ky'],
    [y, 'y'],
    [86400, 'd'],
    [3600, 'h'],
    [60, 'm'],
    [1, 's'],
    [1e-3, 'ms'],
    [1e-6, 'µs'],
  ];
  for (const [f, u] of steps) {
    if (seconds >= f) {
      const v = seconds / f;
      return `${v >= 10 ? Math.round(v) : v.toFixed(1)}${u}`;
    }
  }
  return `${seconds.toPrecision(2)}s`;
}

export interface SeriesView {
  names: string[];
  z: number[];
  a: number[];
  modes: DecayMode[];
  halfLives: number[];
  /** Activity of each member relative to ²³⁸U now (for the stable end: atoms relative to ²³⁸U) */
  ratio: number[];
  header: string;
  sub: string;
}

export function drawSeries(ctx: CanvasRenderingContext2D, w: number, h: number, s: SeriesView): void {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);
  const nMin = 124;
  const nMax = 146;
  const zMin = 82;
  const zMax = 92;
  const left = 54;
  const top = 58;
  const cell = Math.min((w - left - 20) / (nMax - nMin + 1), (h - top - 72) / (zMax - zMin + 1));
  const X = (n: number) => left + (n - nMin + 0.5) * cell;
  const Y = (z: number) => top + (zMax - z + 0.5) * cell;
  // axes
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.5)';
  ctx.lineWidth = 1;
  for (let n = nMin; n <= nMax + 1; n++) {
    ctx.beginPath();
    ctx.moveTo(left + (n - nMin) * cell, top);
    ctx.lineTo(left + (n - nMin) * cell, top + (zMax - zMin + 1) * cell);
    ctx.stroke();
  }
  for (let z = zMin; z <= zMax + 1; z++) {
    ctx.beginPath();
    ctx.moveTo(left, top + (z - zMin) * cell);
    ctx.lineTo(left + (nMax - nMin + 1) * cell, top + (z - zMin) * cell);
    ctx.stroke();
  }
  const els: Record<number, string> = { 81: 'Tl', 82: 'Pb', 83: 'Bi', 84: 'Po', 85: 'At', 86: 'Rn', 87: 'Fr', 88: 'Ra', 89: 'Ac', 90: 'Th', 91: 'Pa', 92: 'U', 93: 'Np' };
  for (let z = zMin; z <= zMax; z++) label(ctx, `${els[z]} ${z}`, left - 6, Y(z), '#64748b', 'right');
  for (let n = nMin; n <= nMax; n += 4) label(ctx, String(n), X(n), top + (zMax - zMin + 1) * cell + 12, '#64748b', 'center');
  label(ctx, 'neutrons N →', left + (nMax - nMin + 1) * cell, top + (zMax - zMin + 1) * cell + 28, '#64748b', 'right');
  label(ctx, 'protons Z ↑', 8, top - 10, '#64748b', 'left');

  // arrows down the chain
  for (let k = 0; k < s.names.length - 1; k++) {
    const x0 = X(s.a[k] - s.z[k]);
    const y0 = Y(s.z[k]);
    const x1 = X(s.a[k + 1] - s.z[k + 1]);
    const y1 = Y(s.z[k + 1]);
    const alpha = s.z[k + 1] === s.z[k] - 2;
    ctx.strokeStyle = alpha ? 'rgba(251, 113, 133, 0.75)' : 'rgba(56, 189, 248, 0.75)';
    ctx.lineWidth = 1.6;
    const sh = cell * 0.36;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const L = Math.hypot(dx, dy);
    const ux = dx / L;
    const uy = dy / L;
    const ax = x0 + ux * sh;
    const ay = y0 + uy * sh;
    const bx = x1 - ux * sh;
    const by = y1 - uy * sh;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx - ux * 6 - uy * 4, by - uy * 6 + ux * 4);
    ctx.moveTo(bx, by);
    ctx.lineTo(bx - ux * 6 + uy * 4, by - uy * 6 - ux * 4);
    ctx.stroke();
  }
  // members coloured by activity relative to ²³⁸U (log scale, 10⁻¹⁰ … 1)
  for (let k = 0; k < s.names.length; k++) {
    const x = X(s.a[k] - s.z[k]);
    const y = Y(s.z[k]);
    const stable = !Number.isFinite(s.halfLives[k]);
    const v = s.ratio[k];
    const t = v > 0 ? clamp((Math.log10(v) + 10) / 10, 0, 1) : 0;
    const half = cell * 0.46;
    box(ctx, x - half, y - half, 2 * half, 2 * half, 4, v > 1e-10 ? thermalRgba(t, 0.25 + 0.75 * t) : '#0f172a', stable ? '#94a3b8' : 'rgba(148, 163, 184, 0.45)');
    // nuclide-chart style: element and mass number, half-life underneath
    const fs = Math.max(7.5, Math.min(10, cell * 0.27));
    label(ctx, `${els[s.z[k]]}${s.a[k]}${s.names[k].includes('ᵐ') ? 'm' : ''}`, x, y - cell * 0.15, '#f8fafc', 'center', `600 ${fs}px ui-monospace, monospace`);
    label(ctx, stable ? 'stable' : shortTime(s.halfLives[k]), x, y + cell * 0.2, '#e2e8f0', 'center', `${fs * 0.9}px ui-monospace, monospace`);
  }
  // legend (bottom right, clear of the header)
  const lx = w - 170;
  const ly = h - 34;
  const grad = ctx.createLinearGradient(lx, 0, lx + 150, 0);
  for (let i = 0; i <= 10; i++) grad.addColorStop(i / 10, thermalRgba(i / 10, 1));
  ctx.fillStyle = grad;
  ctx.fillRect(lx, ly, 150, 6);
  label(ctx, 'activity ÷ ²³⁸U', lx - 8, ly + 3, '#64748b', 'right');
  label(ctx, '10⁻¹⁰', lx, ly + 16, '#64748b');
  label(ctx, '1', lx + 150, ly + 16, '#64748b', 'right');
  label(ctx, 'α: Z − 2, N − 2', left, h - 20, '#fda4af');
  label(ctx, 'β⁻: Z + 1, N − 1', left + 140, h - 20, '#7dd3fc');
  label(ctx, s.header, 16, 20, '#e2e8f0', 'left', FONT_B);
  label(ctx, s.sub, 16, 38, '#94a3b8');
}

// ---------------- Radiocarbon counting ----------------

export interface DatingView {
  /** Counts revealed so far in the running measurement */
  gross: number;
  bg: number;
  /** Fraction of the counting run done (0…1), NaN when idle */
  progress: number;
  runText: string;
  /** Flash strength of the latest count */
  flash: number;
  /** ¹⁴C fraction left in the sample (true; hidden for the mystery sample) */
  fraction: number | null;
  grams: number;
  header: string;
  sub: string;
  result: string;
}

export function drawDating(ctx: CanvasRenderingContext2D, w: number, h: number, s: DatingView): void {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);
  // lead castle with the sample vial between two photomultipliers
  const cx = Math.min(w * 0.27, 230);
  const cy = h * 0.5 + 6;
  box(ctx, cx - 130, cy - 120, 260, 220, 10, '#1f2937', '#4b5563');
  label(ctx, 'lead shield', cx, cy - 106, '#6b7280', 'center');
  box(ctx, cx - 110, cy - 90, 220, 160, 8, '#0b1220', '#374151');
  box(ctx, cx - 100, cy - 30, 58, 44, 6, '#334155', '#64748b');
  box(ctx, cx + 42, cy - 30, 58, 44, 6, '#334155', '#64748b');
  label(ctx, 'PMT', cx - 71, cy - 8, '#94a3b8', 'center');
  label(ctx, 'PMT', cx + 71, cy - 8, '#94a3b8', 'center');
  // vial with scintillator, glowing on each count
  const glow = clamp(s.flash, 0, 1);
  box(ctx, cx - 24, cy - 52, 48, 92, 8, `rgba(167, 243, 208, ${0.12 + 0.55 * glow})`, '#94a3b8');
  box(ctx, cx - 14, cy - 64, 28, 14, 3, '#64748b');
  label(ctx, `${s.grams < 1 ? s.grams.toFixed(2) : s.grams.toFixed(1)} g C`, cx, cy + 56, '#cbd5e1', 'center');
  if (glow > 0.05) {
    const g = ctx.createRadialGradient(cx, cy - 6, 2, cx, cy - 6, 60);
    g.addColorStop(0, `rgba(167, 243, 208, ${0.5 * glow})`);
    g.addColorStop(1, 'rgba(167, 243, 208, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - 60, cy - 66, 120, 120);
  }
  counterPanel(ctx, cx - 130, cy + 112, 260, [['sample counts · background counts', `${fmtCount(s.gross)} · ${fmtCount(s.bg)}`, '#fde68a']]);
  if (Number.isFinite(s.progress)) {
    box(ctx, cx - 130, cy - 146, 260, 8, 4, '#1e293b');
    box(ctx, cx - 130, cy - 146, 260 * clamp(s.progress, 0, 1), 8, 4, '#34d399');
    label(ctx, s.runText, cx, cy - 158, '#94a3b8', 'center');
  }

  // atoms panel: 400 carbon-14 atoms of the original, how many are left
  const ax = Math.max(cx + 170, w * 0.52);
  const aw = w - ax - 24;
  if (aw > 140) {
    const size = Math.min(aw, h - 150);
    const g = gridLayout(400, ax, 86, size, size);
    const left = s.fraction === null ? -1 : Math.round(400 * s.fraction);
    for (let i = 0; i < 400; i++) {
      const p = g.at(i);
      ctx.fillStyle = s.fraction === null ? '#334155' : i < left ? PARENT : '#1e293b';
      ctx.beginPath();
      ctx.arc(p.x, p.y, g.cell * 0.34, 0, Math.PI * 2);
      ctx.fill();
    }
    label(ctx, s.fraction === null ? 'mystery sample: how much ¹⁴C is left?' : `¹⁴C left: ${(100 * s.fraction).toFixed(1)} % of the living level`, ax, 66, '#cbd5e1');
  }
  label(ctx, s.header, 16, 20, '#e2e8f0', 'left', FONT_B);
  label(ctx, s.sub, 16, 38, '#94a3b8');
  if (s.result) label(ctx, s.result, w - 20, h - 18, '#34d399', 'right', FONT_B);
}
