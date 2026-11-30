import { clamp, thermalRgba } from '../../engine/math';
import { COLS, ROWS, nodeX, nodeY } from './circuits';
import { si, siShort } from './format';
import { BULB_RATED_W, type Part, type PartKind, type RcMode } from './physics';

const BG = '#060911';
const FONT = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
const FONT_B = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
const DOT = 'rgba(253, 230, 138, 0.95)';

interface Pt {
  x: number;
  y: number;
}

// ---------------- Breadboard geometry ----------------

export interface BoardGeom {
  ox: number;
  oy: number;
  dx: number;
  dy: number;
}

export function boardGeom(width: number, height: number): BoardGeom {
  const mx = clamp(width * 0.08, 28, 66); // room for labels beside the last column
  const top = 62;
  const bottom = 44;
  return { ox: mx, oy: top, dx: (width - 2 * mx) / (COLS - 1), dy: (height - top - bottom) / (ROWS - 1) };
}

export const nodePos = (g: BoardGeom, n: number): Pt => ({ x: g.ox + nodeX(n) * g.dx, y: g.oy + nodeY(n) * g.dy });

/** Nearest grid node (within 13 px) and nearest edge (within 30 % of a cell) to a point. */
export function hitTest(g: BoardGeom, px: number, py: number): { node: number | null; edge: [number, number] | null } {
  const fx = (px - g.ox) / g.dx;
  const fy = (py - g.oy) / g.dy;
  const nx = Math.round(fx);
  const ny = Math.round(fy);
  let node: number | null = null;
  if (nx >= 0 && nx < COLS && ny >= 0 && ny < ROWS && Math.hypot((fx - nx) * g.dx, (fy - ny) * g.dy) < 13) node = ny * COLS + nx;

  let edge: [number, number] | null = null;
  let best = 0.3 * Math.min(g.dx, g.dy);
  // horizontal edge in row ny
  const cx = Math.floor(fx);
  if (ny >= 0 && ny < ROWS && cx >= 0 && cx < COLS - 1) {
    const d = Math.abs(fy - ny) * g.dy;
    if (d < best) {
      best = d;
      edge = [ny * COLS + cx, ny * COLS + cx + 1];
    }
  }
  const cy = Math.floor(fy);
  if (nx >= 0 && nx < COLS && cy >= 0 && cy < ROWS - 1) {
    const d = Math.abs(fx - nx) * g.dx;
    if (d < best) edge = [cy * COLS + nx, (cy + 1) * COLS + nx];
  }
  return { node, edge };
}

// ---------------- Shared drawing helpers ----------------

function potColor(V: number, vMin: number, vMax: number, alpha = 1): string {
  if (!Number.isFinite(V)) return `rgba(71, 85, 105, ${alpha})`;
  const span = vMax - vMin;
  return thermalRgba(span > 1e-9 ? (V - vMin) / span : 0, alpha);
}

function zigzag(ctx: CanvasRenderingContext2D, x0: number, x1: number, amp: number, n = 6): void {
  ctx.beginPath();
  ctx.moveTo(x0, 0);
  for (let i = 0; i < n; i++) {
    const x = x0 + ((i + 0.5) / n) * (x1 - x0);
    ctx.lineTo(x, i % 2 ? amp : -amp);
  }
  ctx.lineTo(x1, 0);
  ctx.stroke();
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign = 'center', font = FONT): void {
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Dots spaced evenly along a polyline, offset by `phase` (in units of the spacing). */
function dotsAlong(ctx: CanvasRenderingContext2D, pts: Pt[], spacing: number, phase: number, skip?: (p: Pt) => boolean): void {
  let total = 0;
  const seg: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    seg.push(l);
    total += l;
  }
  const n = Math.max(1, Math.round(total / spacing));
  const step = total / n;
  const off = (((phase % 1) + 1) % 1) * step;
  ctx.fillStyle = DOT;
  for (let k = 0; k < n; k++) {
    let s = off + k * step;
    let i = 0;
    while (i < seg.length - 1 && s > seg[i]) s -= seg[i++];
    const f = seg[i] > 0 ? s / seg[i] : 0;
    const p = { x: pts[i].x + (pts[i + 1].x - pts[i].x) * f, y: pts[i].y + (pts[i + 1].y - pts[i].y) * f };
    if (skip?.(p)) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---------------- Part bodies (local frame: x along a→b from 0 to L, centre L/2) ----------------

export interface BodyState {
  /** Power absorbed (resistor, bulb) (W) */
  power: number;
  /** Capacitor voltage, normalized −1…1 */
  charge: number;
  closed: boolean;
  shorted: boolean;
}

function bodyHalf(kind: PartKind, L: number): number {
  if (kind === 'bulb' || kind === 'ammeter' || kind === 'voltmeter') return 14;
  if (kind === 'battery' || kind === 'capacitor') return 5;
  return Math.min(22, L * 0.26);
}

function drawBody(ctx: CanvasRenderingContext2D, kind: PartKind, L: number, s: BodyState, colA: string, colB: string): void {
  const cx = L / 2;
  const hb = bodyHalf(kind, L);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind === 'resistor') {
    const glow = clamp((Math.log10(Math.max(s.power, 1e-9)) + 3) / 3, 0, 1);
    if (glow > 0) {
      const g = ctx.createRadialGradient(cx, 0, 2, cx, 0, hb + 14);
      g.addColorStop(0, `rgba(245, 158, 11, ${0.45 * glow})`);
      g.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - hb - 14, -hb - 14, 2 * hb + 28, 2 * hb + 28);
    }
    const grad = ctx.createLinearGradient(cx - hb, 0, cx + hb, 0);
    grad.addColorStop(0, colA);
    grad.addColorStop(1, colB);
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.4;
    zigzag(ctx, cx - hb, cx + hb, 7);
  } else if (kind === 'bulb') {
    const b = clamp(s.power / BULB_RATED_W, 0, 1.6);
    if (b > 0.002) {
      const g = ctx.createRadialGradient(cx, 0, 4, cx, 0, 16 + 34 * Math.min(b, 1.2));
      g.addColorStop(0, `rgba(254, 240, 138, ${Math.min(0.95, 0.25 + 0.7 * b)})`);
      g.addColorStop(0.45, `rgba(251, 191, 36, ${0.35 * Math.min(b, 1)})`);
      g.addColorStop(1, 'rgba(251, 191, 36, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, 0, 16 + 34 * Math.min(b, 1.2), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = b > 0.05 ? `rgba(254, 249, 195, ${clamp(0.1 + 0.6 * b, 0, 0.75)})` : '#0b1220';
    ctx.strokeStyle = b > 1.25 ? '#fb7185' : '#cbd5e1';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(cx, 0, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = b > 0.02 ? '#fffbeb' : '#64748b';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx - 13, 0);
    ctx.lineTo(cx - 6, 0);
    for (let i = 0; i <= 6; i++) ctx.lineTo(cx - 6 + i * 2, i % 2 ? -4 : 0);
    ctx.lineTo(cx + 13, 0);
    ctx.stroke();
  } else if (kind === 'battery') {
    ctx.strokeStyle = s.shorted ? '#fb7185' : '#94a3b8';
    ctx.lineWidth = 5;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(cx - 4, -7);
    ctx.lineTo(cx - 4, 7);
    ctx.stroke();
    ctx.strokeStyle = s.shorted ? '#fb7185' : '#e2e8f0';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx + 5, -14);
    ctx.lineTo(cx + 5, 14);
    ctx.stroke();
  } else if (kind === 'capacitor') {
    const q = clamp(s.charge, -1, 1);
    const plate = (x: number, sign: number) => {
      const pos = sign * q;
      ctx.strokeStyle = pos > 0.02 ? `rgba(251, 113, 133, ${0.45 + 0.55 * pos})` : pos < -0.02 ? `rgba(56, 189, 248, ${0.45 - 0.55 * pos})` : '#cbd5e1';
      ctx.lineWidth = 3;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(x, -14);
      ctx.lineTo(x, 14);
      ctx.stroke();
    };
    plate(cx - 5, 1);
    plate(cx + 5, -1);
    if (Math.abs(q) > 0.02) {
      ctx.strokeStyle = `rgba(167, 139, 250, ${0.25 + 0.5 * Math.abs(q)})`;
      ctx.lineWidth = 1;
      for (const y of [-9, -3, 3, 9]) {
        ctx.beginPath();
        ctx.moveTo(cx - 3, y);
        ctx.lineTo(cx + 3, y);
        ctx.stroke();
      }
    }
  } else if (kind === 'switch') {
    ctx.fillStyle = '#e2e8f0';
    for (const x of [cx - hb, cx + hb]) {
      ctx.beginPath();
      ctx.arc(x, 0, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = s.closed ? colA : '#e2e8f0';
    ctx.lineWidth = 2.6;
    const ang = s.closed ? 0 : -0.6;
    ctx.beginPath();
    ctx.moveTo(cx - hb, 0);
    ctx.lineTo(cx - hb + 2 * hb * Math.cos(ang), 2 * hb * Math.sin(ang));
    ctx.stroke();
  } else if (kind === 'ammeter' || kind === 'voltmeter') {
    ctx.fillStyle = '#0b1220';
    ctx.strokeStyle = kind === 'ammeter' ? '#f59e0b' : '#a78bfa';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, 0, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

// ---------------- Breadboard ----------------

export interface BoardPart {
  part: Part;
  /** Current entering at a (A) */
  I: number;
  /** Dot phase in units of a quarter edge */
  phase: number;
  body: BodyState;
  valueText: string;
  readingText: string | null;
  readingColor: string;
}

export interface BoardView {
  parts: BoardPart[];
  V: Float64Array;
  vMin: number;
  vMax: number;
  selectedPart: number | null;
  selectedNode: number | null;
  hoverEdge: [number, number] | null;
  ghost: PartKind | 'erase' | null;
  tooltip: { x: number; y: number; lines: string[] } | null;
  header: string;
  hint: string;
  warning: string | null;
}

export function drawBoard(ctx: CanvasRenderingContext2D, w: number, h: number, view: BoardView): void {
  const g = boardGeom(w, h);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);

  const degree = new Int32Array(COLS * ROWS);
  for (const bp of view.parts) {
    degree[bp.part.a]++;
    degree[bp.part.b]++;
  }
  // empty grid points
  ctx.fillStyle = 'rgba(100, 116, 139, 0.45)';
  for (let n = 0; n < COLS * ROWS; n++) {
    if (degree[n]) continue;
    const p = nodePos(g, n);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }

  const frame = (part: Part) => {
    const A = nodePos(g, part.a);
    const B = nodePos(g, part.b);
    return { A, B, L: Math.hypot(B.x - A.x, B.y - A.y), ang: Math.atan2(B.y - A.y, B.x - A.x) };
  };
  const col = (n: number, alpha = 1) => potColor(view.V[n], view.vMin, view.vMax, alpha);

  // 1. Wires and leads, coloured by potential
  for (const { part } of view.parts) {
    const { A, L, ang } = frame(part);
    ctx.save();
    ctx.translate(A.x, A.y);
    ctx.rotate(ang);
    ctx.lineCap = 'round';
    ctx.lineWidth = 3;
    if (part.kind === 'wire') {
      ctx.strokeStyle = col(part.a);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(L, 0);
      ctx.stroke();
    } else {
      const hb = bodyHalf(part.kind, L);
      ctx.strokeStyle = col(part.a);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(L / 2 - hb, 0);
      ctx.stroke();
      ctx.strokeStyle = col(part.b);
      ctx.beginPath();
      ctx.moveTo(L / 2 + hb, 0);
      ctx.lineTo(L, 0);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 2. Moving charge (conventional current)
  for (const bp of view.parts) {
    const { part } = bp;
    if (part.kind === 'voltmeter' || (part.kind === 'switch' && !part.closed) || !(Math.abs(bp.I) > 0) || bp.phase === 0) continue;
    const { A, B, L } = frame(part);
    const gap = part.kind === 'capacitor' ? 7 / L : 0;
    dotsAlong(ctx, [A, B], L / 4, bp.phase, gap ? (p) => Math.hypot(p.x - (A.x + B.x) / 2, p.y - (A.y + B.y) / 2) < 7 : undefined);
  }

  // 3. Bodies
  for (const bp of view.parts) {
    const { part } = bp;
    if (part.kind === 'wire') continue;
    const { A, L, ang } = frame(part);
    ctx.save();
    ctx.translate(A.x, A.y);
    ctx.rotate(ang);
    drawBody(ctx, part.kind, L, bp.body, col(part.a), col(part.b));
    ctx.restore();
  }

  // 4. Junctions and loose ends
  for (let n = 0; n < COLS * ROWS; n++) {
    if (!degree[n]) continue;
    const p = nodePos(g, n);
    ctx.beginPath();
    ctx.arc(p.x, p.y, degree[n] >= 3 ? 4.2 : degree[n] === 1 ? 3.4 : 2.2, 0, Math.PI * 2);
    if (degree[n] === 1) {
      ctx.strokeStyle = col(n);
      ctx.lineWidth = 1.5;
      ctx.fillStyle = BG;
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = col(n);
      ctx.fill();
    }
  }

  // 5. Labels (upright, beside each part)
  for (const bp of view.parts) {
    const { part } = bp;
    if (part.kind === 'wire') continue;
    const { A, B } = frame(part);
    const mx = (A.x + B.x) / 2;
    const my = (A.y + B.y) / 2;
    const horiz = Math.abs(B.y - A.y) < 1;
    const meter = part.kind === 'ammeter' || part.kind === 'voltmeter';
    if (meter) label(ctx, part.kind === 'ammeter' ? 'A' : 'V', mx, my + 0.5, part.kind === 'ammeter' ? '#fcd34d' : '#c4b5fd', 'center', FONT_B);
    if (part.kind === 'battery' || meter) {
      // polarity marks: + at b for a battery, red + at a for a meter
      const plus = part.kind === 'battery' ? B : A;
      const minus = part.kind === 'battery' ? A : B;
      const off = horiz ? { x: 0, y: -15 } : { x: -15, y: 0 };
      const toward = (P: Pt, k: number) => ({ x: mx + (P.x - mx) * k + off.x, y: my + (P.y - my) * k + off.y });
      const k = part.kind === 'battery' ? 0.3 : 0.5;
      const pp = toward(plus, k);
      const mm = toward(minus, k);
      label(ctx, '+', pp.x, pp.y, meter ? '#fb7185' : '#e2e8f0', 'center', FONT_B);
      if (part.kind === 'battery') label(ctx, '−', mm.x, mm.y, '#94a3b8', 'center', FONT_B);
    }
    // Horizontal parts: value above, reading below. Vertical parts: both stacked on the right
    // (polarity marks go on the left), so parts in neighbouring columns never share label space.
    const both = !!bp.valueText && !!bp.readingText;
    const valuePos = horiz ? { x: mx, y: my - 27 } : { x: mx + 19, y: both ? my - 8 : my };
    const readPos = horiz ? { x: mx, y: my + 28 } : { x: mx + 19, y: bp.valueText ? my + 8 : my };
    if (bp.valueText) label(ctx, bp.valueText, valuePos.x, valuePos.y, '#cbd5e1', horiz ? 'center' : 'left');
    if (bp.readingText) label(ctx, bp.readingText, readPos.x, readPos.y, bp.readingColor, horiz ? 'center' : 'left');
  }

  // 6. Selection, placement preview
  const edgeFrame = (a: number, b: number) => {
    const A = nodePos(g, a);
    const B = nodePos(g, b);
    return { A, L: Math.hypot(B.x - A.x, B.y - A.y), ang: Math.atan2(B.y - A.y, B.x - A.x) };
  };
  const sel = view.parts.find((bp) => bp.part.id === view.selectedPart);
  if (sel) {
    const { A, L, ang } = edgeFrame(sel.part.a, sel.part.b);
    ctx.save();
    ctx.translate(A.x, A.y);
    ctx.rotate(ang);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.5;
    pill(ctx, 6, -19, L - 12, 38, 10);
    ctx.stroke();
    ctx.restore();
  }
  if (view.selectedNode !== null) {
    const p = nodePos(g, view.selectedNode);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.95)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (view.hoverEdge && view.ghost) {
    const { A, L, ang } = edgeFrame(...view.hoverEdge);
    ctx.save();
    ctx.translate(A.x, A.y);
    ctx.rotate(ang);
    if (view.ghost === 'erase') {
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.85)';
      ctx.lineWidth = 2;
      const c = L / 2;
      ctx.beginPath();
      ctx.moveTo(c - 8, -8);
      ctx.lineTo(c + 8, 8);
      ctx.moveTo(c + 8, -8);
      ctx.lineTo(c - 8, 8);
      ctx.stroke();
    } else {
      ctx.globalAlpha = 0.45;
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 3;
      const hb = bodyHalf(view.ghost, L);
      ctx.beginPath();
      if (view.ghost === 'wire') {
        ctx.moveTo(0, 0);
        ctx.lineTo(L, 0);
      } else {
        ctx.moveTo(0, 0);
        ctx.lineTo(L / 2 - hb, 0);
        ctx.moveTo(L / 2 + hb, 0);
        ctx.lineTo(L, 0);
      }
      ctx.stroke();
      if (view.ghost !== 'wire') drawBody(ctx, view.ghost, L, { power: 0, charge: 0, closed: false, shorted: false }, '#94a3b8', '#94a3b8');
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // 7. Header, legend, warnings, tooltip
  label(ctx, view.header, 16, 22, '#94a3b8', 'left');
  label(ctx, view.hint, 16, h - 14, '#64748b', 'left');
  if (view.vMax - view.vMin > 1e-9) {
    // Potential legend in the bottom-right corner (the top centre is kept for warnings)
    const lw = 130;
    const lx = w - lw - 18;
    const ly = h - 32;
    const grad = ctx.createLinearGradient(lx, 0, lx + lw, 0);
    for (let i = 0; i <= 10; i++) grad.addColorStop(i / 10, thermalRgba(i / 10, 1));
    ctx.fillStyle = grad;
    pill(ctx, lx, ly, lw, 6, 3);
    ctx.fill();
    label(ctx, si(view.vMin, 'V'), lx, ly + 17, '#94a3b8', 'left');
    label(ctx, si(view.vMax, 'V'), lx + lw, ly + 17, '#94a3b8', 'right');
    label(ctx, 'potential', lx - 8, ly + 3, '#64748b', 'right');
  }
  if (view.warning) {
    ctx.font = FONT_B;
    const tw = ctx.measureText(view.warning).width + 24;
    ctx.fillStyle = 'rgba(127, 29, 29, 0.85)';
    pill(ctx, w / 2 - tw / 2, 32, tw, 24, 6);
    ctx.fill();
    label(ctx, view.warning, w / 2, 44, '#fecdd3', 'center', FONT_B);
  }
  if (view.tooltip) {
    const { lines } = view.tooltip;
    ctx.font = FONT;
    const tw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16;
    const th = lines.length * 15 + 10;
    const x = clamp(view.tooltip.x + 14, 4, w - tw - 4);
    const y = clamp(view.tooltip.y + 14, 4, h - th - 4);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.8)';
    ctx.lineWidth = 1;
    pill(ctx, x, y, tw, th, 6);
    ctx.fill();
    ctx.stroke();
    lines.forEach((l, i) => label(ctx, l, x + 8, y + 12 + i * 15, i === 0 ? '#e2e8f0' : '#94a3b8', 'left'));
  }
}

// ---------------- Textbook RC circuit ----------------

export interface RcView {
  emf: number;
  R: number;
  C: number;
  v: number;
  /** Current from the supply side into the capacitor's top plate (A) */
  I: number;
  /** Supply voltage now (V) */
  u: number;
  mode: RcMode;
  steps: number;
  phase: number;
  work: number;
  heat: number;
  stored: number;
  header: string;
}

export function drawRc(ctx: CanvasRenderingContext2D, w: number, h: number, s: RcView): void {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);
  const X0 = 128; // room on the left for the supply's label
  const X1 = Math.min(w * 0.58, 520);
  const Yt = 112;
  const Yb = h - 84;
  const mid = (Yt + Yb) / 2;
  const charging = s.mode !== 'discharge';
  const cc = { x: X0 + 64, y: Yt }; // charge contact
  const P = { x: X0 + 128, y: Yt }; // switch pivot
  const dc = { x: X0 + 84, y: Yt + 46 }; // discharge contact
  const rx = (P.x + X1) / 2;
  const iMax = Math.max(s.emf / s.R, 1e-12);
  const pR = (s.I * s.I * s.R) / Math.max((s.emf * s.emf) / s.R, 1e-12);

  const wire = (pts: Pt[], color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  };
  const hi = thermalRgba(clamp(s.u / Math.max(s.emf, 1e-9), 0, 1) * 0.85 + 0.15, 1);
  const top = thermalRgba(clamp(s.v / Math.max(s.emf, 1e-9), 0, 1) * 0.85 + 0.15, 1);
  const low = thermalRgba(0, 1);
  // supply loop
  wire([{ x: X0, y: mid - 12 }, { x: X0, y: Yt }, cc], hi);
  wire([{ x: X0, y: mid + 12 }, { x: X0, y: Yb }, { x: X1, y: Yb }, { x: X1, y: mid + 14 }], low);
  wire([dc, { x: dc.x, y: Yb }], low);
  wire([P, { x: rx - 34, y: Yt }], charging ? hi : low);
  wire([{ x: rx + 34, y: Yt }, { x: X1, y: Yt }, { x: X1, y: mid - 14 }], top);

  // current dots around the active loop
  if (Math.abs(s.I) > iMax * 2e-3) {
    const loop: Pt[] = charging
      ? [{ x: X0, y: mid }, { x: X0, y: Yt }, cc, P, { x: X1, y: Yt }, { x: X1, y: Yb }, { x: X0, y: Yb }, { x: X0, y: mid }]
      : [dc, P, { x: X1, y: Yt }, { x: X1, y: Yb }, { x: dc.x, y: Yb }, dc];
    dotsAlong(ctx, loop, 26, s.phase, (p) => Math.abs(p.x - X1) < 2 && Math.abs(p.y - mid) < 14);
  }

  // battery (or stepped supply)
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(X0 - 9, mid + 6);
  ctx.lineTo(X0 + 9, mid + 6);
  ctx.stroke();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(X0 - 18, mid - 6);
  ctx.lineTo(X0 + 18, mid - 6);
  ctx.stroke();
  label(ctx, '+', X0 + 26, mid - 14, '#e2e8f0', 'center', FONT_B);
  label(ctx, s.mode === 'staircase' ? `supply ${si(s.u, 'V')}` : `ε = ${siShort(s.emf, 'V')}`, X0 - 26, mid, '#cbd5e1', 'right', FONT_B);
  if (s.mode === 'staircase') label(ctx, `steps: ${s.steps} × ${si(s.emf / s.steps, 'V')}`, X0 - 26, mid + 16, '#64748b', 'right');

  // two-way switch
  ctx.fillStyle = '#e2e8f0';
  for (const p of [cc, P, dc]) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(P.x, P.y);
  const to = charging ? cc : dc;
  ctx.lineTo(to.x + (P.x - to.x) * 0.06, to.y + (P.y - to.y) * 0.06);
  ctx.stroke();
  label(ctx, 'charge', cc.x, Yt - 16, charging ? '#7dd3fc' : '#475569');
  label(ctx, 'discharge', dc.x - 8, dc.y + 4, !charging ? '#7dd3fc' : '#475569', 'right');

  // resistor with Joule glow
  ctx.save();
  ctx.translate(rx - 34, Yt);
  if (pR > 1e-4) {
    const g = ctx.createRadialGradient(34, 0, 2, 34, 0, 48);
    g.addColorStop(0, `rgba(245, 158, 11, ${0.55 * Math.sqrt(clamp(pR, 0, 1))})`);
    g.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(-14, -48, 96, 96);
  }
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2.4;
  zigzag(ctx, 0, 68, 9, 7);
  ctx.restore();
  label(ctx, `R = ${siShort(s.R, 'Ω')}`, rx, Yt - 26, '#cbd5e1', 'center', FONT_B);
  if (Math.abs(s.I) > iMax * 1e-4) label(ctx, `I = ${si(Math.abs(s.I), 'A')} ${s.I > 0 ? '→' : '←'}`, rx, Yt + 26, '#7dd3fc');

  // capacitor: plates, charges, field
  const q = clamp(s.v / Math.max(s.emf, 1e-9), -1, 1);
  const pw = 54;
  const plate = (y: number, sign: number) => {
    const pos = sign * q;
    ctx.strokeStyle = pos > 0.02 ? '#fb7185' : pos < -0.02 ? '#38bdf8' : '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(X1 - pw, y);
    ctx.lineTo(X1 + pw, y);
    ctx.stroke();
    const n = Math.round(Math.abs(q) * 9);
    for (let i = 0; i < n; i++) {
      const x = X1 - pw + ((i + 0.5) / 9) * 2 * pw;
      label(ctx, pos > 0 ? '+' : '−', x, y - sign * 11, pos > 0 ? '#fda4af' : '#7dd3fc', 'center', FONT_B);
    }
  };
  if (Math.abs(q) > 0.02) {
    ctx.strokeStyle = `rgba(167, 139, 250, ${0.2 + 0.5 * Math.abs(q)})`;
    ctx.lineWidth = 1;
    for (let i = 0; i < 7; i++) {
      const x = X1 - pw + 8 + (i / 6) * (2 * pw - 16);
      ctx.beginPath();
      ctx.moveTo(x, mid - 9);
      ctx.lineTo(x, mid + 9);
      ctx.stroke();
      const dir = q > 0 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(x - 3, mid + dir * 4);
      ctx.lineTo(x, mid + dir * 8);
      ctx.lineTo(x + 3, mid + dir * 4);
      ctx.stroke();
    }
  }
  plate(mid - 14, 1);
  plate(mid + 14, -1);
  label(ctx, `C = ${siShort(s.C, 'F')}`, X1 + pw + 14, mid - 12, '#cbd5e1', 'left', FONT_B);
  label(ctx, `v_C = ${si(s.v, 'V')}`, X1 + pw + 14, mid + 8, '#f472b6', 'left', FONT_B);
  label(ctx, `Q = ${si(s.C * s.v, 'C')}`, X1 + pw + 14, mid + 26, '#94a3b8', 'left');

  // energy bars
  const bx = Math.max(X1 + 150, w * 0.7);
  const bw = Math.min(46, (w - bx - 30) / 3 - 10);
  const scale = Math.max(s.C * s.emf * s.emf, s.work, 2 * s.stored, s.heat, 1e-15);
  const barTop = Yt;
  const barH = Yb - Yt - 10;
  const bars: [string, number, string][] = [
    ['supplied', s.work, '#38bdf8'],
    ['stored', s.stored, '#f472b6'],
    ['heat', s.heat, '#f59e0b'],
  ];
  label(ctx, 'Energy since the switch', bx - 6, Yt - 30, '#94a3b8', 'left');
  bars.forEach(([name, val, color], i) => {
    const x = bx + i * (bw + 14);
    ctx.fillStyle = 'rgba(30, 41, 59, 0.6)';
    pill(ctx, x, barTop, bw, barH, 4);
    ctx.fill();
    const hh = clamp(val / scale, 0, 1) * barH;
    ctx.fillStyle = color;
    pill(ctx, x, barTop + barH - hh, bw, Math.max(hh, 0.5), 4);
    ctx.fill();
    label(ctx, si(val, 'J'), x + bw / 2, barTop + barH + 14, '#cbd5e1');
    label(ctx, name, x + bw / 2, barTop + barH + 30, '#64748b');
  });
  label(ctx, s.header, 16, 22, '#94a3b8', 'left');
}

// ---------------- Cell with internal resistance ----------------

export interface CellView {
  label: string;
  emf: number;
  r: number;
  R: number;
  I: number;
  V: number;
  pLoad: number;
  pInt: number;
  pMax: number;
  phase: number;
  readingI: string;
  readingV: string;
}

function lcd(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string): void {
  ctx.font = '600 15px ui-monospace, SFMono-Regular, Menlo, monospace';
  const tw = Math.max(92, ctx.measureText(text).width + 20);
  ctx.fillStyle = '#0f1a14';
  ctx.strokeStyle = 'rgba(71, 85, 105, 0.9)';
  ctx.lineWidth = 1;
  pill(ctx, x - tw / 2, y - 15, tw, 30, 5);
  ctx.fill();
  ctx.stroke();
  label(ctx, text, x, y + 1, color, 'center', '600 15px ui-monospace, SFMono-Regular, Menlo, monospace');
}

export function drawCell(ctx: CanvasRenderingContext2D, w: number, h: number, s: CellView): void {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);
  const Yt = 120;
  const Yb = h - 96;
  const bxl = 48;
  const bxr = 200;
  const ix = (bxl + bxr) / 2;
  const Xr = Math.min(w * 0.6, 560);
  const vx = bxr + 70;
  const ax = (vx + Xr) / 2 + 10;
  const mid = (Yt + Yb) / 2;
  const hiC = thermalRgba(0.15 + 0.85 * clamp(s.V / Math.max(s.emf, 1e-9), 0, 1), 1);
  const loC = thermalRgba(0, 1);
  const emfC = thermalRgba(1, 1);

  // battery case, warming with internal heat
  const warm = clamp(s.pInt / Math.max(s.pMax, 1e-12), 0, 4) / 4;
  ctx.fillStyle = `rgba(245, 158, 11, ${0.04 + 0.22 * warm})`;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
  ctx.setLineDash([6, 4]);
  ctx.lineWidth = 1.5;
  pill(ctx, bxl, Yt - 26, bxr - bxl, Yb - Yt + 52, 12);
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash([]);
  label(ctx, s.label, (bxl + bxr) / 2, Yt - 42, '#e2e8f0', 'center', FONT_B);

  const wire = (pts: Pt[], color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  };
  const ey = Yt + (mid - Yt) * 0.55;
  const ry = mid + (Yb - mid) * 0.45;
  // inside: + terminal ← EMF ← r ← − terminal
  wire([{ x: bxr, y: Yt }, { x: ix, y: Yt }, { x: ix, y: ey - 8 }], hiC);
  wire([{ x: ix, y: ey + 8 }, { x: ix, y: ry - 30 }], emfC);
  wire([{ x: ix, y: ry + 30 }, { x: ix, y: Yb }, { x: bxr, y: Yb }], loC);
  // outside
  wire([{ x: bxr, y: Yt }, { x: ax - 16, y: Yt }], hiC);
  wire([{ x: ax + 16, y: Yt }, { x: Xr, y: Yt }, { x: Xr, y: mid - 36 }], hiC);
  wire([{ x: Xr, y: mid + 36 }, { x: Xr, y: Yb }, { x: bxr, y: Yb }], loC);
  wire([{ x: vx, y: Yt }, { x: vx, y: mid - 16 }], hiC);
  wire([{ x: vx, y: mid + 16 }, { x: vx, y: Yb }], loC);

  if (s.I > 0) {
    const loop: Pt[] = [
      { x: ix, y: ey },
      { x: ix, y: Yt },
      { x: Xr, y: Yt },
      { x: Xr, y: Yb },
      { x: ix, y: Yb },
      { x: ix, y: ey },
    ];
    dotsAlong(ctx, loop, 26, s.phase, (p) => Math.abs(p.x - ax) < 15 && Math.abs(p.y - Yt) < 2);
  }

  // EMF symbol (+ on top) and internal resistance
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(ix - 20, ey - 8);
  ctx.lineTo(ix + 20, ey - 8);
  ctx.stroke();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(ix - 10, ey + 8);
  ctx.lineTo(ix + 10, ey + 8);
  ctx.stroke();
  label(ctx, `ε = ${si(s.emf, 'V')}`, ix + 26, ey, '#e2e8f0', 'left');
  ctx.save();
  ctx.translate(ix, ry - 30);
  ctx.rotate(Math.PI / 2);
  if (warm > 0.01) {
    const g = ctx.createRadialGradient(30, 0, 2, 30, 0, 42);
    g.addColorStop(0, `rgba(251, 113, 133, ${0.6 * Math.sqrt(warm)})`);
    g.addColorStop(1, 'rgba(251, 113, 133, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(-12, -42, 84, 84);
  }
  ctx.strokeStyle = '#fda4af';
  ctx.lineWidth = 2.2;
  zigzag(ctx, 0, 60, 7, 6);
  ctx.restore();
  label(ctx, `r = ${siShort(s.r, 'Ω')}`, ix + 26, ry, '#fda4af', 'left');
  label(ctx, '+', bxr + 10, Yt - 12, '#e2e8f0', 'center', FONT_B);
  label(ctx, '−', bxr + 10, Yb + 12, '#94a3b8', 'center', FONT_B);

  // load (rheostat)
  ctx.save();
  ctx.translate(Xr, mid - 36);
  ctx.rotate(Math.PI / 2);
  const pl = clamp(s.pLoad / Math.max(s.pMax, 1e-12), 0, 1);
  if (pl > 0.01) {
    const g = ctx.createRadialGradient(36, 0, 2, 36, 0, 48);
    g.addColorStop(0, `rgba(52, 211, 153, ${0.45 * pl})`);
    g.addColorStop(1, 'rgba(52, 211, 153, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(-12, -48, 96, 96);
  }
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2.4;
  zigzag(ctx, 0, 72, 9, 7);
  ctx.restore();
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(Xr - 22, mid + 26);
  ctx.lineTo(Xr + 22, mid - 26);
  ctx.lineTo(Xr + 14, mid - 24);
  ctx.moveTo(Xr + 22, mid - 26);
  ctx.lineTo(Xr + 20, mid - 18);
  ctx.stroke();
  label(ctx, `load R = ${siShort(s.R, 'Ω')}`, Xr + 30, mid, '#6ee7b7', 'left', FONT_B);

  // meters
  for (const [x, y, ch, color] of [
    [ax, Yt, 'A', '#f59e0b'],
    [vx, mid, 'V', '#a78bfa'],
  ] as [number, number, string, string][]) {
    ctx.fillStyle = '#0b1220';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    label(ctx, ch, x, y + 0.5, color, 'center', FONT_B);
  }
  lcd(ctx, ax, Yt - 40, s.readingI, '#fcd34d');
  lcd(ctx, vx + 70, mid, s.readingV, '#c4b5fd');

  // power bars
  const bx = Math.max(Xr + 150, w * 0.74);
  const bw = Math.min(46, (w - bx - 24) / 2 - 10);
  const barH = Yb - Yt;
  const scale = Math.max(s.pLoad, s.pInt, s.pMax, 1e-15);
  label(ctx, 'Power', bx - 4, Yt - 30, '#94a3b8', 'left');
  (
    [
      ['in load', s.pLoad, '#34d399'],
      ['inside', s.pInt, '#fb7185'],
    ] as [string, number, string][]
  ).forEach(([name, val, color], i) => {
    const x = bx + i * (bw + 14);
    ctx.fillStyle = 'rgba(30, 41, 59, 0.6)';
    pill(ctx, x, Yt, bw, barH, 4);
    ctx.fill();
    const hh = clamp(val / scale, 0, 1) * barH;
    ctx.fillStyle = color;
    pill(ctx, x, Yt + barH - hh, bw, Math.max(hh, 0.5), 4);
    ctx.fill();
    label(ctx, si(val, 'W'), x + bw / 2, Yt + barH + 14, '#cbd5e1');
    label(ctx, name, x + bw / 2, Yt + barH + 30, '#64748b');
  });
  const yMax = Yt + barH - (s.pMax / scale) * barH;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.6)';
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(bx - 6, yMax);
  ctx.lineTo(bx + 2 * bw + 20, yMax);
  ctx.stroke();
  ctx.setLineDash([]);
  label(ctx, 'max ε²/4r', bx + 2 * bw + 22, yMax, '#94a3b8', 'left');
  label(ctx, `Lost volts I·r = ${si(s.emf - s.V, 'V')}  ·  terminal p.d. V = ε − I·r = ${si(s.V, 'V')}`, 16, 22, '#94a3b8', 'left');
}
