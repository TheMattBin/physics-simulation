import { TWO_PI, type ChainParams, type ChainState, type TmdParams, type TmdState } from './physics';

const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
const FONT_SANS = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';
const BG = '#060911';

/** One colour per pendulum / mode (consistent across canvas, bars and plots). */
export const PEND_COLORS = ['#38bdf8', '#f59e0b', '#34d399', '#f472b6', '#a78bfa', '#fb7185', '#2dd4bf', '#facc15'];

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

function spring(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, coils: number, amp: number) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const ux = dx / len;
  const uy = dy / len;
  const lead = Math.min(10, len * 0.15);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x0 + ux * lead, y0 + uy * lead);
  const n = coils * 2;
  for (let i = 1; i < n; i++) {
    const s = lead + ((len - 2 * lead) * i) / n;
    const side = i % 2 === 0 ? -1 : 1;
    ctx.lineTo(x0 + ux * s - uy * amp * side, y0 + uy * s + ux * amp * side);
  }
  ctx.lineTo(x1 - ux * lead, y1 - uy * lead);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function dashpot(ctx: CanvasRenderingContext2D, x: number, yTop: number, yBot: number, w: number) {
  const span = yBot - yTop;
  if (span < 6) return;
  const mid = (yTop + yBot) / 2;
  const hTop = Math.min(12, span * 0.36);
  const hBot = Math.min(10, span * 0.32);
  const pOff = Math.min(6, hTop * 0.5);
  ctx.beginPath();
  ctx.moveTo(x, yTop);
  ctx.lineTo(x, mid - pOff);
  ctx.moveTo(x - w, mid - pOff);
  ctx.lineTo(x + w, mid - pOff);
  ctx.moveTo(x - w - 3, mid - hTop);
  ctx.lineTo(x - w - 3, mid + hBot);
  ctx.lineTo(x + w + 3, mid + hBot);
  ctx.lineTo(x + w + 3, mid - hTop);
  ctx.moveTo(x, mid + hBot);
  ctx.lineTo(x, yBot);
  ctx.stroke();
}

function dashpotH(ctx: CanvasRenderingContext2D, xLeft: number, xRight: number, y: number, h: number) {
  const span = xRight - xLeft;
  if (span < 6) return;
  const mid = (xLeft + xRight) / 2;
  const wLeft = Math.min(11, span * 0.35);
  const wRight = Math.min(9, span * 0.3);
  const pOff = Math.min(5, wLeft * 0.5);
  ctx.beginPath();
  ctx.moveTo(xLeft, y);
  ctx.lineTo(mid - pOff, y);
  ctx.moveTo(mid - pOff, y - h);
  ctx.lineTo(mid - pOff, y + h);
  ctx.moveTo(mid - wLeft, y - h - 2.5);
  ctx.lineTo(mid + wRight, y - h - 2.5);
  ctx.lineTo(mid + wRight, y + h + 2.5);
  ctx.lineTo(mid - wLeft, y + h + 2.5);
  ctx.moveTo(mid + wRight, y);
  ctx.lineTo(xRight, y);
  ctx.stroke();
}

// ---------------------------------------------------------------------------
// Scenario 1: coupled pendulums
// ---------------------------------------------------------------------------

export interface PendulumDrawInput {
  p: ChainParams;
  s: ChainState;
  /** Pendulum length (m) */
  L: number;
  modalE: number[];
  pendE: number[];
  freqs: number[];
  hover: number;
}

export function pendulumLayout(width: number, height: number, N: number, L: number) {
  const top = 46;
  const rodPx = Math.min(height * 0.5, 300);
  const span = Math.min(width - 120, 110 * N);
  const x0 = (width - span) / 2 + span / (2 * N);
  const gap = span / N;
  // metres → pixels for horizontal bob displacement (true scale: the rod is L metres long)
  const mPx = rodPx / L;
  return { top, rodPx, x0, gap, mPx, couplingY: top + rodPx * 0.62 };
}

export function bobPosition(width: number, height: number, N: number, L: number, j: number, x: number): [number, number] {
  const lay = pendulumLayout(width, height, N, L);
  const px = lay.x0 + j * lay.gap;
  const dxPx = x * lay.mPx;
  const angle = Math.asin(Math.max(-0.9, Math.min(0.9, dxPx / lay.rodPx)));
  return [px + lay.rodPx * Math.sin(angle), lay.top + lay.rodPx * Math.cos(angle)];
}

export function drawPendulums(ctx: CanvasRenderingContext2D, width: number, height: number, inp: PendulumDrawInput) {
  background(ctx, width, height);
  const N = inp.p.N;
  const lay = pendulumLayout(width, height, N, inp.L);
  // Support beam
  ctx.fillStyle = '#334155';
  ctx.fillRect(lay.x0 - lay.gap * 0.6, lay.top - 10, lay.gap * (N - 1) + lay.gap * 1.2, 8);

  const bobs: [number, number][] = [];
  for (let j = 0; j < N; j++) bobs.push(bobPosition(width, height, N, inp.L, j, inp.s.x[j]));
  // Coupling springs between neighbouring bobs
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.75)';
  ctx.lineWidth = 1.4;
  for (let j = 0; j + 1 < N; j++) {
    const r = 15;
    spring(ctx, bobs[j][0] + r, bobs[j][1], bobs[j + 1][0] - r, bobs[j + 1][1], 7, 6);
  }
  for (let j = 0; j < N; j++) {
    const px = lay.x0 + j * lay.gap;
    const [bx, by] = bobs[j];
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.25)';
    ctx.setLineDash([3, 5]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, lay.top);
    ctx.lineTo(px, lay.top + lay.rodPx + 22);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, lay.top - 2);
    ctx.lineTo(bx, by);
    ctx.stroke();
    const col = PEND_COLORS[j % PEND_COLORS.length];
    const glow = ctx.createRadialGradient(bx, by, 2, bx, by, 26);
    glow.addColorStop(0, `${col}66`);
    glow.addColorStop(1, `${col}00`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(bx, by, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(bx, by, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = inp.hover === j ? '#ffffff' : 'rgba(15, 23, 42, 0.8)';
    ctx.lineWidth = 2;
    ctx.stroke();
    label(ctx, `${j + 1}`, bx, by, '#0f172a', 'center', `bold 11px ${FONT_MONO}`);
    // Energy bar under each pendulum
    const eTot = inp.pendE.reduce((a, b) => a + b, 0) || 1;
    const frac = inp.pendE[j] / eTot;
    const barY = lay.top + lay.rodPx + 34;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.15)';
    ctx.fillRect(px - 18, barY, 36, 6);
    ctx.fillStyle = col;
    ctx.fillRect(px - 18, barY, 36 * Math.max(0, Math.min(1, frac)), 6);
  }
  label(ctx, 'energy share of each pendulum', lay.x0 - lay.gap * 0.6, lay.top + lay.rodPx + 52, '#64748b', 'left', `10px ${FONT_SANS}`);

  // Normal-mode panel: shapes, frequencies and the (constant) energy in each mode
  const py = height - 112;
  const pw = Math.min(width - 40, 120 * N);
  const px0 = (width - pw) / 2;
  const cw = pw / N;
  const eMax = Math.max(1e-12, ...inp.modalE);
  label(
    ctx,
    inp.p.gamma > 0
      ? `normal modes: modal energies decay as e^(−2γt) (γ = ${inp.p.gamma.toFixed(3)} s⁻¹)`
      : 'normal modes: energy in each mode stays constant (no damping)',
    px0,
    py - 14,
    '#94a3b8',
    'left',
    `10px ${FONT_SANS}`,
  );
  for (let n = 0; n < N; n++) {
    const cx = px0 + n * cw;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.7)';
    ctx.fillRect(cx + 4, py, cw - 8, 96);
    // Mode shape (cos nπ(j + ½)/N)
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let j = 0; j < N; j++) {
      const X = cx + 12 + ((cw - 24) * (j + 0.5)) / N;
      const Y = py + 24 - 12 * Math.cos((n * Math.PI * (j + 0.5)) / N);
      if (j === 0) ctx.moveTo(X, Y);
      else ctx.lineTo(X, Y);
    }
    ctx.stroke();
    for (let j = 0; j < N; j++) {
      const X = cx + 12 + ((cw - 24) * (j + 0.5)) / N;
      const Y = py + 24 - 12 * Math.cos((n * Math.PI * (j + 0.5)) / N);
      ctx.fillStyle = PEND_COLORS[j % PEND_COLORS.length];
      ctx.beginPath();
      ctx.arc(X, Y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    label(ctx, `mode ${n + 1}: ${(inp.freqs[n] / TWO_PI).toFixed(3)} Hz`, cx + cw / 2, py + 50, '#cbd5e1', 'center', `10px ${FONT_MONO}`);
    const frac = inp.modalE[n] / eMax;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.15)';
    ctx.fillRect(cx + 12, py + 66, cw - 24, 10);
    ctx.fillStyle = '#34d399';
    ctx.fillRect(cx + 12, py + 66, (cw - 24) * frac, 10);
    const eTot = inp.modalE.reduce((a, b) => a + b, 0) || 1;
    label(ctx, `${((100 * inp.modalE[n]) / eTot).toFixed(1)} %`, cx + cw / 2, py + 86, '#34d399', 'center', `10px ${FONT_MONO}`);
  }
  label(ctx, 'drag a bob to pull it aside', 12, 18, '#64748b', 'left', `10px ${FONT_SANS}`);
}

// ---------------------------------------------------------------------------
// Scenario 2: driven damped oscillator
// ---------------------------------------------------------------------------

export interface ResonanceDrawInput {
  x: number;
  v: number;
  /** Drive displacement now, and its amplitude (m) */
  drive: number;
  a: number;
  phase: number;
  w: number;
  /** Steady-state amplitude and phase lag predicted for the current ω */
  Xss: number;
  delta: number;
  /** Transient-safe instantaneous response phasor radius & angle */
  instAmp: number;
  instAngle: number;
  /** Metres → px scale for displacements */
  scale: number;
}

export function drawResonance(ctx: CanvasRenderingContext2D, width: number, height: number, inp: ResonanceDrawInput) {
  background(ctx, width, height);
  const cx = width * 0.3;
  const crankY = 64;
  const restTop = 130;
  const restMass = height * 0.58;
  const floorY = height - 40;
  // Crank: a wheel whose pin drives the top of the spring up and down
  const R = 26;
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, crankY, R, 0, Math.PI * 2);
  ctx.stroke();
  const pinX = cx + R * Math.sin(inp.phase);
  const pinY = crankY - R * Math.cos(inp.phase);
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.arc(pinX, pinY, 4, 0, Math.PI * 2);
  ctx.fill();
  label(ctx, 'motor', cx + R + 10, crankY, '#94a3b8', 'left', `10px ${FONT_SANS}`);
  // Top of spring follows the drive (displacements upward are positive)
  const topY = restTop - inp.drive * inp.scale;
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.6)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pinX, pinY);
  ctx.lineTo(cx, topY - 10);
  ctx.stroke();
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(cx - 22, topY - 10, 44, 8);
  // Mass
  const massY = restMass - inp.x * inp.scale;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.6;
  spring(ctx, cx - 10, topY - 2, cx - 10, massY - 22, 9, 9);
  // Dashpot from the mass to the floor
  ctx.strokeStyle = '#94a3b8';
  dashpot(ctx, cx + 14, massY + 22, floorY, 8);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(cx - 70, floorY, 140, 8);
  const grad = ctx.createLinearGradient(cx - 26, massY - 22, cx + 26, massY + 22);
  grad.addColorStop(0, '#38bdf8');
  grad.addColorStop(1, '#0369a1');
  ctx.fillStyle = grad;
  ctx.fillRect(cx - 28, massY - 22, 56, 44);
  label(ctx, 'm', cx, massY, '#0f172a', 'center', `bold 13px ${FONT_MONO}`);
  // Rest markers
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - 90, restMass);
  ctx.lineTo(cx + 60, restMass);
  ctx.stroke();
  ctx.setLineDash([]);
  // Steady-state envelope
  if (Number.isFinite(inp.Xss)) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.beginPath();
    for (const s of [-1, 1]) {
      ctx.moveTo(cx - 60, restMass - s * inp.Xss * inp.scale);
      ctx.lineTo(cx - 36, restMass - s * inp.Xss * inp.scale);
    }
    ctx.stroke();
    label(ctx, 'steady-state amplitude', cx - 62, restMass - inp.Xss * inp.scale - 8, '#38bdf8', 'right', `9px ${FONT_SANS}`);
  }

  // Phasor diagram
  const pcx = width * 0.72;
  const pcy = height * 0.45;
  const pr = Math.min(width * 0.2, height * 0.33);
  const amax = Math.max(inp.a, Number.isFinite(inp.Xss) ? inp.Xss : 0, inp.instAmp, 1e-6) * 1.05;
  const k = pr / amax;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(pcx, pcy, pr, 0, Math.PI * 2);
  ctx.moveTo(pcx - pr - 10, pcy);
  ctx.lineTo(pcx + pr + 10, pcy);
  ctx.moveTo(pcx, pcy - pr - 10);
  ctx.lineTo(pcx, pcy + pr + 10);
  ctx.stroke();
  const ph = (ang: number, len: number, color: string, width2: number) => {
    const X = pcx + len * k * Math.cos(ang);
    const Y = pcy - len * k * Math.sin(ang);
    ctx.strokeStyle = color;
    ctx.lineWidth = width2;
    ctx.beginPath();
    ctx.moveTo(pcx, pcy);
    ctx.lineTo(X, Y);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(X, Y, 4, 0, Math.PI * 2);
    ctx.fill();
    return [X, Y];
  };
  // Phasors rotate counter-clockwise at ω; the real part is the displacement
  ph(inp.phase, inp.a, '#f59e0b', 2.5);
  if (Number.isFinite(inp.Xss)) {
    ph(inp.phase - inp.delta, inp.Xss, 'rgba(56, 189, 248, 0.45)', 2);
  }
  // Instantaneous response phasor (real part x; transient velocity scaled by ω₀)
  ph(inp.instAngle, inp.instAmp, '#38bdf8', 2.5);
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(pcx, pcy, 30, -inp.phase, -(inp.phase - inp.delta), false);
  ctx.stroke();
  label(ctx, `δ = ${((inp.delta * 180) / Math.PI).toFixed(1)}°`, pcx + 36 * Math.cos(inp.phase - inp.delta / 2), pcy - 46 * Math.sin(inp.phase - inp.delta / 2), '#34d399', 'center', `11px ${FONT_MONO}`);
  label(ctx, 'phasors (rotating at ω): drive', pcx - pr, pcy + pr + 24, '#f59e0b', 'left', `10px ${FONT_SANS}`);
  label(ctx, 'response (faint: steady state)', pcx - pr, pcy + pr + 38, '#38bdf8', 'left', `10px ${FONT_SANS}`);
}

// ---------------------------------------------------------------------------
// Scenario 3: tuned mass damper
// ---------------------------------------------------------------------------

export interface TmdDrawInput {
  p: TmdParams;
  bare: { x: number };
  tmd: TmdState;
  force: number;
  /** Metres → px for sway */
  scale: number;
  /** Reference TMD relative stroke in px used to size the roof rail */
  maxRelPx: number;
  bareEnv: number;
  tmdEnv: number;
  strokeEnv: number;
  locked: boolean;
  kind: 'building' | 'bridge';
}

function tower(
  ctx: CanvasRenderingContext2D,
  cx: number,
  baseY: number,
  H: number,
  W: number,
  topDx: number,
  color: string,
) {
  const floors = 14;
  const shape = (u: number) => topDx * (1 - Math.cos((Math.PI * u) / 2));
  ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 40; i++) {
    const u = i / 40;
    const y = baseY - u * H;
    if (i === 0) ctx.moveTo(cx - W / 2 + shape(u), y);
    else ctx.lineTo(cx - W / 2 + shape(u), y);
  }
  for (let i = 40; i >= 0; i--) {
    const u = i / 40;
    ctx.lineTo(cx + W / 2 + shape(u), baseY - u * H);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1;
  for (let f = 1; f < floors; f++) {
    const u = f / floors;
    const y = baseY - u * H;
    ctx.beginPath();
    ctx.moveTo(cx - W / 2 + shape(u) + 2, y);
    ctx.lineTo(cx + W / 2 + shape(u) - 2, y);
    ctx.stroke();
  }
}

/** Two decks (bare above, damped below) bouncing vertically in their first (half-sine) mode. */
function drawBridges(ctx: CanvasRenderingContext2D, width: number, height: number, inp: TmdDrawInput) {
  const x0 = 70;
  const x1 = width - 70;
  const span = x1 - x0;
  const rows = [height * 0.25, height * 0.6];
  const titles = ['without damper', inp.locked ? 'damper locked' : 'with tuned mass damper'];
  const disp = [inp.bare.x, inp.tmd.x1];
  const envs = [inp.bareEnv, inp.tmdEnv];
  for (let i = 0; i < 2; i++) {
    const y0 = rows[i];
    const color = i === 0 ? '#fb7185' : '#34d399';
    // Piers
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x0 - 14, y0 + 6, 28, 70);
    ctx.fillRect(x1 - 14, y0 + 6, 28, 70);
    // Deck: w(x) = X sin(πx/span), downward displacement drawn downward
    const deck = (u: number) => y0 + disp[i] * inp.scale * Math.sin(Math.PI * u);
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.beginPath();
    for (let k = 0; k <= 60; k++) {
      const u = k / 60;
      if (k === 0) ctx.moveTo(x0 + u * span, deck(u));
      else ctx.lineTo(x0 + u * span, deck(u));
    }
    ctx.stroke();
    // Envelope ticks at midspan
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1;
    for (const sg of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x0 + span / 2 - 30, y0 + sg * envs[i] * inp.scale);
      ctx.lineTo(x0 + span / 2 + 30, y0 + sg * envs[i] * inp.scale);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    label(ctx, titles[i], x0, y0 - 34, color, 'left', `12px ${FONT_SANS}`);
    label(ctx, `midspan bounce ±${(envs[i] * 1000).toFixed(envs[i] < 0.01 ? 2 : 1)} mm`, x0, y0 - 18, '#cbd5e1', 'left', `11px ${FONT_MONO}`);
    // Footfall load at midspan
    const fl = Math.max(-34, Math.min(34, inp.force * 34));
    if (Math.abs(fl) > 1) {
      const ax = x0 + span * 0.62;
      const ay = deck(0.62) - 8;
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.8)';
      ctx.fillStyle = 'rgba(251, 113, 133, 0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax, ay - 30);
      ctx.lineTo(ax, ay - 30 + Math.abs(fl));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ax, ay - 30 + Math.abs(fl) + 6);
      ctx.lineTo(ax - 5, ay - 30 + Math.abs(fl) - 2);
      ctx.lineTo(ax + 5, ay - 30 + Math.abs(fl) - 2);
      ctx.closePath();
      ctx.fill();
    }
  }
  // Absorber hung under the damped deck's midspan
  const mid = x0 + span / 2;
  const deckY = rows[1] + inp.tmd.x1 * inp.scale;
  const restDrop = Math.round(0.18 * height);
  const massY = deckY + restDrop + (inp.locked ? 0 : (inp.tmd.x2 - inp.tmd.x1) * inp.scale);
  const mw = 34 + 140 * Math.sqrt(inp.p.mu);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.3;
  spring(ctx, mid - 12, deckY + 4, mid - 12, massY - 12, 6, 6);
  dashpot(ctx, mid + 14, deckY + 4, massY - 12, 5);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(mid - mw / 2, massY - 12, mw, 24);
  label(ctx, 'TMD', mid, massY, '#0f172a', 'center', `bold 10px ${FONT_MONO}`);
  label(
    ctx,
    inp.locked ? 'stroke 0.0 mm (locked)' : `stroke ±${(inp.strokeEnv * 1000).toFixed(1)} mm`,
    mid + mw / 2 + 10,
    massY,
    '#f59e0b',
    'left',
    `10px ${FONT_MONO}`,
  );
  label(ctx, `bounce drawn ×${(inp.scale / 1000).toPrecision(2)} (px per mm)`, 12, 18, '#64748b', 'left', `10px ${FONT_SANS}`);
}

export function drawTmd(ctx: CanvasRenderingContext2D, width: number, height: number, inp: TmdDrawInput) {
  background(ctx, width, height);
  if (inp.kind === 'bridge') {
    drawBridges(ctx, width, height, inp);
    return;
  }
  const groundY = height - 50;
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, groundY, width, height - groundY);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, groundY);
  ctx.lineTo(width, groundY);
  ctx.stroke();
  const H = Math.min(height * 0.7, 360);
  const W = Math.min(70, width * 0.12);
  const cols = [width * 0.27, width * 0.68];
  const titles = ['without damper', inp.locked ? 'damper locked' : 'with tuned mass damper'];
  const xs = [inp.bare.x, inp.tmd.x1];
  const envs = [inp.bareEnv, inp.tmdEnv];
  const maxFl = Math.min(54, width * 0.07);
  for (let i = 0; i < 2; i++) {
    const cx = cols[i];
    const dx = xs[i] * inp.scale;
    tower(ctx, cx, groundY, H, W, dx, i === 0 ? '#fb7185' : '#34d399');
    // Envelope markers at roof level
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + s * envs[i] * inp.scale, groundY - H - 18);
      ctx.lineTo(cx + s * envs[i] * inp.scale, groundY - H + 6);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    label(ctx, titles[i], cx, groundY + 18, i === 0 ? '#fb7185' : '#34d399', 'center', `12px ${FONT_SANS}`);
    label(ctx, `roof sway ±${(envs[i] * 1000).toFixed(envs[i] < 0.01 ? 2 : 1)} mm`, cx, groundY + 34, '#cbd5e1', 'center', `11px ${FONT_MONO}`);
    // Wind / load arrow at the roof
    const fl = Math.max(-maxFl, Math.min(maxFl, inp.force * maxFl));
    if (Math.abs(fl) > 1) {
      const ay = groundY - H * 0.85;
      const ax = cx - W / 2 - 16 + dx * 0.9 - (fl > 0 ? 0 : -W - 32);
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.8)';
      ctx.fillStyle = 'rgba(251, 113, 133, 0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax - fl, ay);
      ctx.lineTo(ax, ay);
      ctx.stroke();
      const dir = Math.sign(fl);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax - dir * 8, ay - 5);
      ctx.lineTo(ax - dir * 8, ay + 5);
      ctx.closePath();
      ctx.fill();
    }
  }
  // Absorber on the right tower's roof: mass on an outrigger rail frame, spring + damper to the structure
  const cx = cols[1];
  const roofX = cx + inp.tmd.x1 * inp.scale;
  const roofY = groundY - H;
  const relPx = inp.locked ? 0 : (inp.tmd.x2 - inp.tmd.x1) * inp.scale;
  const mw = Math.min(26 + 120 * Math.sqrt(inp.p.mu), width * 0.1);
  const railHalf = Math.max(W / 2 + 22, (inp.locked ? 0 : Math.max(inp.maxRelPx, Math.abs(relPx))) + mw / 2 + 18);
  if (railHalf > W / 2 + 6) {
    // Diagonal outrigger struts supporting the roof track overhang
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(roofX - W / 2 + 2, roofY + 14);
    ctx.lineTo(roofX - railHalf + 6, roofY);
    ctx.moveTo(roofX + W / 2 - 2, roofY + 14);
    ctx.lineTo(roofX + railHalf - 6, roofY);
    ctx.stroke();
  }
  ctx.fillStyle = '#475569';
  ctx.fillRect(roofX - railHalf, roofY - 4, railHalf * 2, 4);
  // End-stop stanchions
  ctx.fillRect(roofX - railHalf, roofY - 24, 4, 24);
  ctx.fillRect(roofX + railHalf - 4, roofY - 24, 4, 24);
  const mx = roofX + relPx;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.3;
  spring(ctx, roofX - railHalf + 4, roofY - 16, mx - mw / 2, roofY - 16, 6, 5);
  ctx.strokeStyle = '#94a3b8';
  dashpotH(ctx, mx + mw / 2, roofX + railHalf - 4, roofY - 16, 4.5);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(mx - mw / 2, roofY - 30, mw, 26);
  label(ctx, 'TMD', mx, roofY - 17, '#0f172a', 'center', `bold 10px ${FONT_MONO}`);
  label(
    ctx,
    inp.locked ? 'stroke 0.0 mm (locked)' : `stroke ±${(inp.strokeEnv * 1000).toFixed(inp.strokeEnv < 0.01 ? 1 : 0)} mm`,
    roofX,
    roofY - 44,
    '#f59e0b',
    'center',
    `10px ${FONT_MONO}`,
  );
  label(ctx, `sway drawn ×${(inp.scale / 1000).toPrecision(2)} (px per mm)`, 12, 18, '#64748b', 'left', `10px ${FONT_SANS}`);
}
