import { clamp } from '../../engine/math';
import {
  G,
  ROLLING_BODIES,
  gyroLabVectors,
  type GyroInertias,
  type GyroState,
  type RollingBodyDynamics,
  type RollingBodyState,
  type RollingParams,
} from './physics';

const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
const FONT_SANS = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';
const BG = '#060911';

/** Semantic colours shared by the canvas, the HTML race board and the plots. */
export const COLORS = {
  trans: '#38bdf8',
  rot: '#a78bfa',
  pot: '#f59e0b',
  heat: '#fb7185',
  disk1: '#38bdf8',
  disk2: '#f472b6',
  L: '#a78bfa',
  torque: '#fb7185',
  energy: '#f59e0b',
  work: '#34d399',
};

type V2 = [number, number];
type V3 = [number, number, number];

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

function arrow(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string,
  width = 2,
  head = 8,
) {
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

/** Polyline whose opacity rises from old (first) to new (last) points, stroked in chunks. */
function fadingPolyline(
  ctx: CanvasRenderingContext2D,
  pts: V2[],
  rgb: string,
  alphaMin: number,
  alphaMax: number,
  width: number,
) {
  const n = pts.length;
  const chunk = 24;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  for (let k0 = 1; k0 < n; k0 += chunk) {
    const k1 = Math.min(n - 1, k0 + chunk - 1);
    ctx.strokeStyle = `rgba(${rgb}, ${alphaMin + ((alphaMax - alphaMin) * k1) / (n - 1)})`;
    ctx.beginPath();
    ctx.moveTo(pts[k0 - 1][0], pts[k0 - 1][1]);
    for (let k = k0; k <= k1; k++) ctx.lineTo(pts[k][0], pts[k][1]);
    ctx.stroke();
  }
  ctx.lineJoin = 'miter';
}

/** Label on a translucent dark backing so it stays legible over lines and trails. */
function tag(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  font: string,
  align: 'left' | 'center' = 'left',
) {
  ctx.font = font;
  const tw = ctx.measureText(text).width;
  const x0 = align === 'center' ? x - tw / 2 : x;
  ctx.fillStyle = 'rgba(6, 9, 17, 0.78)';
  ctx.beginPath();
  ctx.roundRect(x0 - 4, y - 9, tw + 8, 18, 4);
  ctx.fill();
  label(ctx, text, x0, y, color, 'left', font);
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

// ============================================================================
// Rolling race
// ============================================================================

export interface RaceView {
  params: RollingParams;
  states: RollingBodyState[];
  dyns: RollingBodyDynamics[];
  t: number;
  focus: number;
}

const LANES = ROLLING_BODIES.length;

function raceLayout(w: number, h: number, params: RollingParams) {
  const th = (clamp(params.angleDeg, 1, 85) * Math.PI) / 180;
  const d: V2 = [Math.cos(th), Math.sin(th)];
  const n: V2 = [Math.sin(th), -Math.cos(th)];
  const gap = clamp(h * 0.075, 30, 44);
  const R = clamp(gap * 0.36, 10, 16);
  const mL = 96;
  const mR = 28;
  const mT = 46;
  const mB = 26;
  const L = Math.max(0.5, params.rampLength);
  // Lanes recede up and to the right; tilt them (20°–50°) so the ramp itself is drawn as large as
  // possible: steeper for a shallow ramp (spare height), flatter for a steep one (spare width)
  let e: V2 = [gap, 0];
  let pxPerM = 0;
  for (let deg = 20; deg <= 50; deg++) {
    const a = (deg * Math.PI) / 180;
    const ec: V2 = [gap * Math.cos(a), -gap * Math.sin(a)];
    const availW = w - mL - mR - LANES * ec[0] - 2 * R;
    const availH = h - mT - mB + LANES * ec[1] - 2 * R;
    const s = Math.max(1, Math.min(availW / (L * d[0]), availH / Math.max(1e-6, L * d[1])));
    if (s > pxPerM) {
      pxPerM = s;
      e = ec;
    }
  }
  const depthW = LANES * e[0];
  const depthH = -LANES * e[1];
  const usedW = L * d[0] * pxPerM + depthW + 2 * R;
  const usedH = L * d[1] * pxPerM + depthH + 2 * R;
  const ox = mL + R + Math.max(0, (w - mL - mR - usedW) / 2);
  const oy = mT + depthH + 2 * R + Math.max(0, (h - mT - mB - usedH) / 2);
  return { th, d, n, e, R, pxPerM, L, ox, oy };
}

function drawBody(
  ctx: CanvasRenderingContext2D,
  id: string,
  color: string,
  cx: number,
  cy: number,
  R: number,
  angle: number,
  th: number,
) {
  ctx.save();
  ctx.translate(cx, cy);
  if (id === 'block') {
    ctx.rotate(th);
    ctx.fillStyle = color;
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(-1.1 * R, -0.75 * R, 2.2 * R, 1.5 * R, 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.rotate(angle);
  if (id === 'solid-sphere') {
    const g = ctx.createRadialGradient(-0.35 * R, -0.35 * R, 0.1 * R, 0, 0, R);
    g.addColorStop(0, '#e0f2fe');
    g.addColorStop(0.35, color);
    g.addColorStop(1, '#0c4a6e');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'solid-cylinder') {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(6, 9, 17, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-R * 0.8, 0);
    ctx.lineTo(R * 0.8, 0);
    ctx.stroke();
  } else if (id === 'hollow-sphere') {
    ctx.fillStyle = `${color}2e`;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, 0.3 * R);
    ctx.beginPath();
    ctx.arc(0, 0, R - 0.15 * R, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, 0.22 * R);
    ctx.beginPath();
    ctx.arc(0, 0, R - 0.11 * R, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Rotation marker: a spoke and a dot on the rim
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -R * 0.82);
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(0, -R * 0.78, Math.max(1.8, 0.16 * R), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawRace(ctx: CanvasRenderingContext2D, w: number, h: number, v: RaceView) {
  background(ctx, w, h);
  const { th, d, n, e, R, pxPerM, L, ox, oy } = raceLayout(w, h, v.params);
  const Lpx = L * pxPerM;
  const at = (lane: number, s: number): V2 => [
    ox + (lane + 0.5) * e[0] + s * pxPerM * d[0],
    oy + (lane + 0.5) * e[1] + s * pxPerM * d[1],
  ];
  const edge = (k: number, s: number): V2 => [ox + k * e[0] + s * pxPerM * d[0], oy + k * e[1] + s * pxPerM * d[1]];

  // Floor, front face of the wedge, then the sloping top with its lanes
  const B: V2 = [ox + Lpx * d[0], oy + Lpx * d[1]];
  const C: V2 = [ox, B[1]];
  ctx.fillStyle = '#0a0f1a';
  ctx.beginPath();
  ctx.moveTo(C[0] - 20, C[1]);
  ctx.lineTo(B[0] + 20, B[1]);
  ctx.lineTo(B[0] + 20 + LANES * e[0], B[1] + LANES * e[1]);
  ctx.lineTo(C[0] - 20 + LANES * e[0], C[1] + LANES * e[1]);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#111827';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(B[0], B[1]);
  ctx.lineTo(C[0], C[1]);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  label(ctx, `${v.params.angleDeg.toFixed(0)}°`, B[0] - 46, B[1] - 10, '#64748b', 'right', `11px ${FONT_MONO}`);
  ctx.strokeStyle = '#475569';
  ctx.beginPath();
  ctx.arc(B[0], B[1], 34, Math.PI, Math.PI + th);
  ctx.stroke();

  for (let k = 0; k < LANES; k++) {
    const a = edge(k, 0);
    const b = edge(k, L);
    ctx.fillStyle = k % 2 === 0 ? '#172033' : '#141c2d';
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(b[0] + e[0], b[1] + e[1]);
    ctx.lineTo(a[0] + e[0], a[1] + e[1]);
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = '#334155';
  for (let k = 0; k <= LANES; k++) {
    const a = edge(k, 0);
    const b = edge(k, L);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }

  // Start gate and chequered finish line
  const s0 = edge(0, 0);
  const s1 = edge(LANES, 0);
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(s0[0], s0[1]);
  ctx.lineTo(s1[0], s1[1]);
  ctx.stroke();
  ctx.setLineDash([]);
  const squares = 10;
  for (let i = 0; i < squares; i++) {
    const p0 = edge((i / squares) * LANES, L);
    const p1 = edge(((i + 1) / squares) * LANES, L);
    ctx.strokeStyle = i % 2 === 0 ? '#e2e8f0' : '#0f172a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(p0[0], p0[1]);
    ctx.lineTo(p1[0], p1[1]);
    ctx.stroke();
  }

  // Lane tags
  for (let i = 0; i < LANES; i++) {
    const spec = ROLLING_BODIES[i];
    const p = at(i, 0);
    const cy = p[1] + R * n[1];
    label(ctx, spec.shortLabel, p[0] - R - 6, cy, i === v.focus ? '#f8fafc' : spec.color, 'right', `${i === v.focus ? '600 ' : ''}10.5px ${FONT_SANS}`);
  }

  // Bodies, back lane first so nearer ones overlap
  const ranks = v.states
    .map((s, i) => ({ i, t: s.finishTime }))
    .filter((x) => x.t !== null)
    .sort((a, b) => (a.t as number) - (b.t as number));
  for (let i = LANES - 1; i >= 0; i--) {
    const spec = ROLLING_BODIES[i];
    const st = v.states[i];
    const dyn = v.dyns[i];
    if (!st || !dyn) continue;
    const p = at(i, st.s);
    const lift = spec.id === 'block' ? 0.75 * R : R;
    const cx = p[0] + lift * n[0];
    const cy = p[1] + lift * n[1];
    // Drawn radius differs from the real one: scale the angle so a rolling body rolls on screen too
    const visAngle = st.phi * ((v.params.radius * pxPerM) / R);
    drawBody(ctx, spec.id, spec.color, cx, cy, R, visAngle, th);

    if (i === v.focus) {
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.6)';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, R + 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Friction at the contact point (up the slope) to scale with the downhill pull mg sin θ
    const pull = Math.max(0.05, v.params.mass) * G * Math.sin(th);
    const pullPx = 70;
    if (dyn.frictionForce > 0 && !st.finished) {
      const len = pullPx * (dyn.frictionForce / pull);
      arrow(ctx, p[0], p[1], p[0] - d[0] * len, p[1] - d[1] * len, COLORS.torque, 2.5, 7);
    }
    if (i === v.focus && !st.finished) {
      arrow(ctx, cx, cy, cx + d[0] * pullPx, cy + d[1] * pullPx, '#94a3b8', 2, 7);
    }
    if (dyn.slipping && !st.finished && st.v > 0.05) {
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.2;
      for (let k = 0; k < 3; k++) {
        const a = th + Math.PI + 0.5 + k * 0.35 + 0.2 * Math.sin(st.s * 40 + k);
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(p[0] + Math.cos(a) * 8, p[1] + Math.sin(a) * 8);
        ctx.stroke();
      }
    }
    const rank = ranks.findIndex((x) => x.i === i);
    if (rank >= 0) {
      const bx = cx + 0.7 * R * n[0] + 0.7 * R;
      const by = cy + R * n[1] - 4;
      ctx.fillStyle = rank === 0 ? '#f59e0b' : '#1e293b';
      ctx.beginPath();
      ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
      ctx.fill();
      label(ctx, String(rank + 1), bx, by + 0.5, rank === 0 ? '#060911' : '#e2e8f0', 'center', `600 10px ${FONT_MONO}`);
    }
  }

  // Clock and status
  const allDone = v.states.every((s) => s.finished);
  label(ctx, `t = ${v.t.toFixed(2)} s`, w - 16, 20, '#e2e8f0', 'right', `600 13px ${FONT_MONO}`);
  const slipping = v.dyns.filter((dy) => dy.slipping).map((dy) => dy.spec.shortLabel);
  label(
    ctx,
    slipping.length ? `Slipping: ${slipping.join(', ')}` : 'All rolling without slipping',
    w - 16,
    38,
    slipping.length ? '#fbbf24' : '#64748b',
    'right',
  );
  if (allDone) label(ctx, 'Race finished: press Reset to run again', 16, 20, '#94a3b8', 'left');
  label(ctx, 'friction f at each contact point', 16, h - 28, COLORS.torque, 'left', `10.5px ${FONT_SANS}`);
  label(ctx, 'downhill pull mg sin θ on the inspected body (same scale)', 16, h - 12, '#94a3b8', 'left', `10.5px ${FONT_SANS}`);
}

// ============================================================================
// Spinning platform with two weights (top view)
// ============================================================================

export interface SkaterView {
  r: number;
  angle: number;
  omega: number;
  massEach: number;
  trails: [number, number][][];
  forceEach: number;
  gauges: { label: string; sub: string; ratio: number; text: string; color: string }[];
  ratioMax: number;
  L: number;
}

export function drawSkater(ctx: CanvasRenderingContext2D, w: number, h: number, v: SkaterView) {
  background(ctx, w, h);
  const cx = w * 0.34;
  const cy = h * 0.5;
  const scale = Math.min(w * 0.3, h * 0.43) / 1.05;
  const toScreen = (x: number, y: number): V2 => [cx + x * scale, cy - y * scale];

  // Floor rings
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.45)';
  ctx.lineWidth = 1;
  for (const rr of [0.25, 0.5, 0.75, 1.0]) {
    ctx.beginPath();
    ctx.arc(cx, cy, rr * scale, 0, Math.PI * 2);
    ctx.stroke();
    label(ctx, `${rr.toFixed(2)} m`, cx + rr * scale * Math.SQRT1_2 + 3, cy + rr * scale * Math.SQRT1_2 + 6, '#475569', 'left', `9.5px ${FONT_MONO}`);
  }

  // Weight trails (spirals while the weights move)
  for (const trail of v.trails) {
    fadingPolyline(ctx, trail.map((p) => toScreen(p[0], p[1])), '245, 158, 11', 0, 0.5, 1.5);
  }

  // Turntable with rotating ticks
  const plat = 0.32 * scale;
  ctx.fillStyle = '#0f172a';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, plat, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.6)';
  ctx.lineWidth = 1;
  for (let k = 0; k < 12; k++) {
    const a = v.angle + (k * Math.PI) / 6;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * plat * 0.82, cy - Math.sin(a) * plat * 0.82);
    ctx.lineTo(cx + Math.cos(a) * plat * 0.97, cy - Math.sin(a) * plat * 0.97);
    ctx.stroke();
  }

  // Arms and weights
  const u: V2 = [Math.cos(v.angle), Math.sin(v.angle)];
  const tang: V2 = [-u[1], u[0]];
  const wr = (0.045 + 0.02 * Math.cbrt(v.massEach)) * scale;
  for (const side of [1, -1]) {
    const sh = toScreen(side * 0.19 * u[0], side * 0.19 * u[1]);
    const wp = toScreen(side * v.r * u[0], side * v.r * u[1]);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sh[0], sh[1]);
    ctx.lineTo(wp[0], wp[1]);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }
  // Shoulders and head
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-v.angle);
  ctx.fillStyle = '#475569';
  ctx.beginPath();
  ctx.ellipse(0, 0, 0.22 * scale, 0.1 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#94a3b8';
  ctx.beginPath();
  ctx.arc(0, 0, 0.075 * scale, 0, Math.PI * 2);
  ctx.fill();
  // Nose shows which way the person faces
  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.arc(0, -0.08 * scale, 0.018 * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const vScale = 26;
  const fScale = 3.2;
  for (const side of [1, -1]) {
    const wp = toScreen(side * v.r * u[0], side * v.r * u[1]);
    const g = ctx.createRadialGradient(wp[0] - wr * 0.3, wp[1] - wr * 0.3, wr * 0.1, wp[0], wp[1], wr);
    g.addColorStop(0, '#fde68a');
    g.addColorStop(1, '#b45309');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(wp[0], wp[1], wr, 0, Math.PI * 2);
    ctx.fill();
    // Velocity (tangential) and the inward force the arm must supply
    const speed = Math.abs(v.omega) * v.r;
    const vl = Math.min(95, speed * vScale) * Math.sign(v.omega || 1);
    const tx = side * tang[0];
    const ty = side * tang[1];
    arrow(ctx, wp[0], wp[1], wp[0] + tx * vl, wp[1] - ty * vl, COLORS.trans, 2, 7);
    const fl = Math.min(90, v.forceEach * fScale);
    arrow(ctx, wp[0], wp[1], wp[0] - side * u[0] * fl, wp[1] + side * u[1] * fl, COLORS.torque, 2, 7);
  }

  // Angular momentum points out of the screen
  const lx = cx - plat - 34;
  const ly = cy - plat - 26;
  ctx.strokeStyle = COLORS.L;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(lx, ly, 11, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = COLORS.L;
  ctx.beginPath();
  ctx.arc(lx, ly, 3.5, 0, Math.PI * 2);
  ctx.fill();
  label(ctx, 'L out of screen', lx, ly - 20, COLORS.L, 'center', `10.5px ${FONT_SANS}`);

  label(ctx, 'v (tangential)', 16, h - 30, COLORS.trans, 'left', `10.5px ${FONT_SANS}`);
  label(ctx, 'inward force the arm supplies, m ω² r', 16, h - 14, COLORS.torque, 'left', `10.5px ${FONT_SANS}`);

  // Gauges relative to the start
  const px = w * 0.66;
  const pw = w - px - 16;
  const rowH = 58;
  const ph = 36 + v.gauges.length * rowH;
  const py = Math.max(16, cy - ph / 2);
  panel(ctx, px, py, pw, ph);
  label(ctx, 'COMPARED WITH THE START', px + 14, py + 18, '#94a3b8', 'left', `600 10px ${FONT_MONO}`);
  const barX = px + 14;
  const barW = pw - 28;
  v.gauges.forEach((g, k) => {
    const y = py + 36 + k * rowH;
    label(ctx, g.label, barX, y + 8, g.color, 'left', `600 12px ${FONT_SANS}`);
    label(ctx, g.text, barX + barW, y + 8, '#e2e8f0', 'right', `11px ${FONT_MONO}`);
    label(ctx, g.sub, barX, y + 24, '#64748b', 'left', `10px ${FONT_SANS}`);
    const by = y + 34;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(barX, by, barW, 8);
    ctx.fillStyle = g.color;
    ctx.fillRect(barX, by, barW * clamp(g.ratio / v.ratioMax, 0, 1), 8);
    const one = barX + barW / v.ratioMax;
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(one, by - 3);
    ctx.lineTo(one, by + 11);
    ctx.stroke();
  });
  label(ctx, 'white tick = value at the start', barX, py + ph - 8, '#475569', 'left', `9.5px ${FONT_SANS}`);
}

// ============================================================================
// Coaxial clutch (two flywheels on one shaft)
// ============================================================================

export interface ClutchView {
  I1: number;
  I2: number;
  phi1: number;
  phi2: number;
  omega1: number;
  omega2: number;
  engaged: boolean;
  locked: boolean;
  heat: number;
  K: number;
  K0: number;
  L1: number;
  L2: number;
  Lscale: number;
  slipPower: number;
  slipPowerMax: number;
}

function diskRadiusPx(I: number, base: number) {
  return base * (0.55 + 0.45 * Math.sqrt(clamp(I, 0.05, 2) / 2));
}

function drawDisk(
  ctx: CanvasRenderingContext2D,
  cx: number,
  topY: number,
  R: number,
  thick: number,
  phi: number,
  color: string,
  dark: string,
) {
  const ry = 0.3 * R;
  // Side band
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.ellipse(cx, topY + thick, R, ry, 0, 0, Math.PI);
  ctx.lineTo(cx - R, topY);
  ctx.ellipse(cx, topY, R, ry, 0, Math.PI, 0, true);
  ctx.closePath();
  ctx.fill();
  // Stripes on the visible (front) half of the side band
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
  ctx.lineWidth = 1.5;
  for (let k = 0; k < 8; k++) {
    const a = -phi + (k * Math.PI) / 4;
    if (Math.sin(a) <= 0.05) continue;
    const x = cx + R * Math.cos(a);
    const y = topY + ry * Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + thick);
    ctx.stroke();
  }
  // Top face
  ctx.fillStyle = '#0f172a';
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, topY, R, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = `${color}66`;
  ctx.lineWidth = 1.5;
  for (let k = 0; k < 4; k++) {
    const a = -phi + (k * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(cx, topY);
    ctx.lineTo(cx + R * 0.95 * Math.cos(a), topY + ry * 0.95 * Math.sin(a));
    ctx.stroke();
  }
  const a0 = -phi;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx + R * 0.8 * Math.cos(a0), topY + ry * 0.8 * Math.sin(a0), 4, 0, Math.PI * 2);
  ctx.fill();
}

function spinArrow(ctx: CanvasRenderingContext2D, cx: number, y: number, R: number, omega: number, color: string) {
  if (Math.abs(omega) < 0.05) return;
  const rx = R + 14;
  const ry = 0.3 * R + 6;
  // Counter-clockwise seen from above, the near (front) edge moves left → right
  const dir = omega > 0 ? -1 : 1;
  const a0 = Math.PI / 2 - dir * 0.9;
  const a1 = Math.PI / 2 + dir * 0.9;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, y, rx, ry, 0, Math.min(a0, a1), Math.max(a0, a1));
  ctx.stroke();
  const ex = cx + rx * Math.cos(a1);
  const ey = y + ry * Math.sin(a1);
  const tx = -rx * Math.sin(a1) * dir;
  const ty = ry * Math.cos(a1) * dir;
  const tl = Math.hypot(tx, ty) || 1;
  arrow(ctx, ex - (tx / tl) * 6, ey - (ty / tl) * 6, ex + (tx / tl) * 4, ey + (ty / tl) * 4, color, 2, 8);
}

export function drawClutch(ctx: CanvasRenderingContext2D, w: number, h: number, v: ClutchView) {
  background(ctx, w, h);
  const cx = w * 0.3;
  const base = Math.min(w * 0.19, h * 0.27);
  const R1 = diskRadiusPx(v.I1, base);
  const R2 = diskRadiusPx(v.I2, base);
  const thick = 24;
  const lowerTop = h * 0.6;
  const upperTop = lowerTop - thick - (v.engaged ? 0 : 54);

  // Shaft (just through both disks) and base
  const shaftTop = upperTop - 0.3 * R2 - 4;
  ctx.fillStyle = '#334155';
  ctx.fillRect(cx - 4, shaftTop, 8, h * 0.84 - shaftTop);
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.ellipse(cx, h * 0.84, base * 0.5, base * 0.12, 0, 0, Math.PI * 2);
  ctx.fill();

  drawDisk(ctx, cx, lowerTop, R1, thick, v.phi1, COLORS.disk1, '#0c4a6e');

  // Friction heat where the faces rub
  if (v.engaged && !v.locked && v.slipPowerMax > 0) {
    const glow = clamp(v.slipPower / v.slipPowerMax, 0, 1);
    const rr = Math.min(R1, R2);
    const g = ctx.createRadialGradient(cx, lowerTop, 2, cx, lowerTop, rr * 1.05);
    g.addColorStop(0, `rgba(251, 191, 36, ${0.55 * glow})`);
    g.addColorStop(0.6, `rgba(251, 113, 133, ${0.35 * glow})`);
    g.addColorStop(1, 'rgba(251, 113, 133, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, lowerTop, rr * 1.1, rr * 0.36, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  drawDisk(ctx, cx, upperTop, R2, thick, v.phi2, COLORS.disk2, '#831843');
  const statusY = upperTop - 0.3 * R2 - 22;
  if (!v.engaged) {
    label(ctx, 'held above: press Engage Clutch to drop it', cx, statusY, '#94a3b8', 'center');
  } else if (v.locked) {
    label(ctx, 'LOCKED: turning together', cx, statusY, '#34d399', 'center', `600 11px ${FONT_SANS}`);
  } else {
    label(ctx, 'slipping: friction torque acts on both', cx, statusY, '#fbbf24', 'center');
  }

  spinArrow(ctx, cx, lowerTop + thick / 2, R1, v.omega1, COLORS.disk1);
  spinArrow(ctx, cx, upperTop + thick / 2, R2, v.omega2, COLORS.disk2);
  label(ctx, `upper  ω₂ = ${v.omega2.toFixed(2)} rad/s`, cx, statusY - 20, COLORS.disk2, 'center', `11px ${FONT_MONO}`);
  tag(ctx, `lower  ω₁ = ${v.omega1.toFixed(2)} rad/s`, cx, lowerTop + thick + 0.3 * R1 + 24, COLORS.disk1, `11px ${FONT_MONO}`, 'center');
  label(ctx, 'arrows: sense of rotation seen from above', 16, h - 14, '#475569', 'left', `10.5px ${FONT_SANS}`);

  // Right panel: angular momentum and energy
  const px = w * 0.6;
  const pw = w - px - 16;
  const ph = 300;
  const py = Math.max(16, (h - ph) / 2);
  panel(ctx, px, py, pw, ph);
  const x0 = px + 14;
  const bw = pw - 28;
  label(ctx, 'ANGULAR MOMENTUM  L = Iω', x0, py + 20, '#94a3b8', 'left', `600 10px ${FONT_MONO}`);
  const zero = x0 + bw / 2;
  const rows: [string, number, string][] = [
    ['L₁ (lower)', v.L1, COLORS.disk1],
    ['L₂ (upper)', v.L2, COLORS.disk2],
    ['L₁ + L₂', v.L1 + v.L2, COLORS.L],
  ];
  rows.forEach(([name, val, color], k) => {
    const y = py + 42 + k * 40;
    label(ctx, name, x0, y, color, 'left', `600 11px ${FONT_SANS}`);
    label(ctx, `${val.toFixed(2)} kg·m²/s`, x0 + bw, y, '#e2e8f0', 'right', `11px ${FONT_MONO}`);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x0, y + 10, bw, 8);
    const len = (clamp(val / v.Lscale, -1, 1) * bw) / 2;
    ctx.fillStyle = color;
    ctx.fillRect(Math.min(zero, zero + len), y + 10, Math.abs(len), 8);
  });
  ctx.strokeStyle = '#64748b';
  ctx.beginPath();
  ctx.moveTo(zero, py + 48);
  ctx.lineTo(zero, py + 42 + 2 * 40 + 22);
  ctx.stroke();

  const ey = py + 42 + 3 * 40 + 16;
  label(ctx, 'ENERGY', x0, ey, '#94a3b8', 'left', `600 10px ${FONT_MONO}`);
  const total = Math.max(1e-9, v.K0);
  const kW = bw * clamp(v.K / total, 0, 1);
  const qW = bw * clamp(v.heat / total, 0, 1);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(x0, ey + 14, bw, 14);
  ctx.fillStyle = COLORS.energy;
  ctx.fillRect(x0, ey + 14, kW, 14);
  ctx.fillStyle = COLORS.heat;
  ctx.fillRect(x0 + kW, ey + 14, qW, 14);
  label(ctx, `K = ${v.K.toFixed(1)} J`, x0, ey + 44, COLORS.energy, 'left', `11px ${FONT_MONO}`);
  label(ctx, `heat Q = ${v.heat.toFixed(1)} J`, x0 + bw, ey + 44, COLORS.heat, 'right', `11px ${FONT_MONO}`);
  label(ctx, `${((100 * v.heat) / total).toFixed(1)} % of the start energy is now heat`, x0, ey + 64, '#94a3b8', 'left', `10.5px ${FONT_SANS}`);

  const ny = ey + 92;
  label(ctx, 'Like a perfectly inelastic collision:', x0, ny, '#64748b', 'left', `10.5px ${FONT_SANS}`);
  label(ctx, 'L is shared, kinetic energy is not.', x0, ny + 16, '#64748b', 'left', `10.5px ${FONT_SANS}`);
}

// ============================================================================
// Heavy symmetric gyroscope (3D, orthographic camera)
// ============================================================================

export interface GyroView {
  state: GyroState;
  inertias: GyroInertias;
  pivotLength: number;
  rotorRadius: number;
  az: number;
  el: number;
  trail: V3[];
  psiVis: number;
  showVectors: boolean;
  band: { thetaMin: number; thetaMax: number } | null;
  spinRpm: number;
}

export function drawGyro(ctx: CanvasRenderingContext2D, w: number, h: number, v: GyroView) {
  background(ctx, w, h);
  const l = v.pivotLength;
  const Rr = v.rotorRadius;
  const reach = l + Rr;
  const H = reach * 1.18;
  const s = (Math.min(w, h) * 0.34) / reach;
  const cx = w * 0.5;
  const cy = h * 0.38;
  const ca = Math.cos(v.az);
  const sa = Math.sin(v.az);
  const ce = Math.cos(v.el);
  const se = Math.sin(v.el);
  const proj = (p: V3): [number, number, number] => {
    const X = -sa * p[0] + ca * p[1];
    const Y = -se * ca * p[0] - se * sa * p[1] + ce * p[2];
    const D = ce * ca * p[0] + ce * sa * p[1] + se * p[2];
    return [cx + s * X, cy - s * Y, D];
  };
  const add = (a: V3, b: V3, k = 1): V3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
  const poly = (pts: V3[], close: boolean) => {
    ctx.beginPath();
    pts.forEach((p, i) => {
      const q = proj(p);
      if (i === 0) ctx.moveTo(q[0], q[1]);
      else ctx.lineTo(q[0], q[1]);
    });
    if (close) ctx.closePath();
  };

  // Floor disc with rings and spokes
  const floorR = reach * 1.35;
  const ring = (r: number, z: number, n = 72): V3[] =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      return [r * Math.cos(a), r * Math.sin(a), z] as V3;
    });
  ctx.fillStyle = '#0b1220';
  poly(ring(floorR, -H), true);
  ctx.fill();
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.55)';
  ctx.lineWidth = 1;
  for (const f of [0.33, 0.66, 1]) {
    poly(ring(floorR * f, -H), true);
    ctx.stroke();
  }
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    poly(
      [
        [0, 0, -H],
        [floorR * Math.cos(a), floorR * Math.sin(a), -H],
      ],
      false,
    );
    ctx.stroke();
  }

  const vecs = gyroLabVectors(v.state, v.inertias, l);
  const e = vecs.axis;
  const st = Math.sin(v.state.theta);
  const ct = Math.cos(v.state.theta);
  const sp = Math.sin(v.state.phi);
  const cp = Math.cos(v.state.phi);
  const eT: V3 = [ct * cp, ct * sp, -st];
  const eP: V3 = [-sp, cp, 0];
  const cm: V3 = [l * e[0], l * e[1], l * e[2]];
  const rim = (center: V3, n = 48): V3[] =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      return add(add(center, eT, Rr * Math.cos(a)), eP, Rr * Math.sin(a));
    });

  // Shadow of the rotor straight below
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  poly(
    rim(cm).map((p) => [p[0], p[1], -H] as V3),
    true,
  );
  ctx.fill();

  // Nutation band: the axis stays between two latitude circles
  if (v.band) {
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.3)';
    for (const th of [v.band.thetaMin, v.band.thetaMax]) {
      poly(ring(l * Math.sin(th), l * Math.cos(th)), true);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  const drawPost = () => {
    const a = proj([0, 0, -H]);
    const b = proj([0, 0, 0]);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.arc(b[0], b[1], 5, 0, Math.PI * 2);
    ctx.fill();
  };

  const drawTrail = () => {
    fadingPolyline(
      ctx,
      v.trail.map((p) => {
        const q = proj(p);
        return [q[0], q[1]] as V2;
      }),
      '245, 158, 11',
      0.08,
      0.9,
      1.6,
    );
  };

  const drawRotor = () => {
    // Axle from just behind the pivot to beyond the rotor
    const a0 = proj([-0.15 * l * e[0], -0.15 * l * e[1], -0.15 * l * e[2]]);
    const a1 = proj(add(cm, e, 0.45 * Rr));
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(a0[0], a0[1]);
    ctx.lineTo(a1[0], a1[1]);
    ctx.stroke();
    // Two faces; the one nearer the camera last
    const faceOffset = 0.1 * Rr;
    const fa = add(cm, e, faceOffset);
    const fb = add(cm, e, -faceOffset);
    const [near, far] = proj(fa)[2] >= proj(fb)[2] ? [fa, fb] : [fb, fa];
    ctx.fillStyle = 'rgba(76, 29, 149, 0.55)';
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.5)';
    ctx.lineWidth = 1.5;
    poly(rim(far), true);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(167, 139, 250, 0.28)';
    ctx.strokeStyle = '#c4b5fd';
    ctx.lineWidth = 2;
    poly(rim(near), true);
    ctx.fill();
    ctx.stroke();
    // Spokes turned by the (slowed) display spin angle
    ctx.strokeStyle = 'rgba(237, 233, 254, 0.75)';
    ctx.lineWidth = 1.5;
    for (let k = 0; k < 6; k++) {
      const a = v.psiVis + (k * Math.PI) / 3;
      const tip = add(add(near, eT, 0.92 * Rr * Math.cos(a)), eP, 0.92 * Rr * Math.sin(a));
      const p0 = proj(near);
      const p1 = proj(tip);
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.lineTo(p1[0], p1[1]);
      ctx.stroke();
    }
  };

  // Painter's order: is the rotor in front of the post?
  const rotorDepth = proj(cm)[2];
  if (rotorDepth < 0) {
    drawTrail();
    drawRotor();
    drawPost();
  } else {
    drawPost();
    drawTrail();
    drawRotor();
  }

  if (v.showVectors) {
    const pv = proj([0, 0, 0]);
    const Lm = Math.hypot(vecs.L[0], vecs.L[1], vecs.L[2]) || 1;
    const Lend = proj([(vecs.L[0] / Lm) * reach * 1.25, (vecs.L[1] / Lm) * reach * 1.25, (vecs.L[2] / Lm) * reach * 1.25]);
    arrow(ctx, pv[0], pv[1], Lend[0], Lend[1], COLORS.L, 2.5, 10);
    tag(ctx, 'L', Lend[0] + 8, Lend[1] - 6, COLORS.L, `600 13px ${FONT_SANS}`);

    const pc = proj(cm);
    const tq = vecs.torque;
    const tlen = (0.7 * reach) / Math.max(1e-9, v.inertias.mgl);
    const tEnd = proj(add(cm, tq, tlen));
    arrow(ctx, pc[0], pc[1], tEnd[0], tEnd[1], COLORS.torque, 2.5, 9);
    tag(ctx, 'τ = r × mg', tEnd[0] + 8, tEnd[1] + 2, COLORS.torque, `600 11px ${FONT_SANS}`);

    const gEnd = proj(add(cm, [0, 0, -1], 0.45 * reach));
    arrow(ctx, pc[0], pc[1], gEnd[0], gEnd[1], '#94a3b8', 2, 8);
    tag(ctx, 'mg', gEnd[0] + 6, gEnd[1], '#94a3b8', `11px ${FONT_SANS}`);
  }

  // Inset: the path of the axis seen from above
  const ix = 14;
  const iy = 14;
  const isz = Math.min(156, h * 0.32);
  panel(ctx, ix, iy, isz, isz + 20);
  const icx = ix + isz / 2;
  const icy = iy + 20 + isz / 2;
  const ir = (isz / 2 - 10) / l;
  label(ctx, 'AXIS SEEN FROM ABOVE', ix + 10, iy + 13, '#94a3b8', 'left', `600 9.5px ${FONT_MONO}`);
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.7)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(icx, icy, l * ir, 0, Math.PI * 2);
  ctx.stroke();
  if (v.band) {
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)';
    for (const th of [v.band.thetaMin, v.band.thetaMax]) {
      ctx.beginPath();
      ctx.arc(icx, icy, l * Math.sin(th) * ir, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.9)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  v.trail.forEach((p, k) => {
    // Seen from above with x to the right and y up
    const x = icx + p[0] * ir;
    const y = icy - p[1] * ir;
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath();
  ctx.arc(icx + cm[0] * ir, icy - cm[1] * ir, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#64748b';
  ctx.beginPath();
  ctx.arc(icx, icy, 2, 0, Math.PI * 2);
  ctx.fill();

  label(ctx, `rotor spins at ${v.spinRpm.toFixed(0)} rpm: spokes drawn slowed`, 16, h - 30, '#64748b', 'left', `10.5px ${FONT_SANS}`);
  label(ctx, 'drag to orbit the camera', 16, h - 14, '#475569', 'left', `10.5px ${FONT_SANS}`);
}
