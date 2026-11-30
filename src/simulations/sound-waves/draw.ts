import {
  TWO_PI,
  arrivals,
  beatEnvelope,
  beatSignal,
  endCorrection,
  fourierCoefficient,
  machAngle,
  partialSum,
  pipeEffectiveLength,
  pipeHarmonic,
  pipeModeShape,
  waveformValue,
  type DopplerParams,
  type Excitation,
  type PipeKind,
  type Waveform,
} from './physics';

const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
const FONT_SANS = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';
const BG = '#060911';
const PINK = '#f472b6';
const CYAN = '#38bdf8';
const AMBER = '#f59e0b';
const ROSE = '#fb7185';
const VIOLET = '#a78bfa';
const DIM = '#64748b';
const GRID = 'rgba(148, 163, 184, 0.10)';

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

function header(ctx: CanvasRenderingContext2D, lines: [string, string][]) {
  ctx.font = `10px ${FONT_MONO}`;
  const width = Math.max(...lines.map(([text]) => ctx.measureText(text).width));
  ctx.fillStyle = 'rgba(6, 9, 17, 0.82)';
  ctx.fillRect(8, 6, width + 12, 15 * lines.length + 6);
  lines.forEach(([text, color], i) => label(ctx, text, 14, 16 + 15 * i, color, 'left', `10px ${FONT_MONO}`));
}

// ---------------------------------------------------------------------------------------------
// 1. String
// ---------------------------------------------------------------------------------------------

export interface StringView {
  L: number;
  xs: Float64Array;
  y: Float64Array;
  /** Displacement (m) drawn at the full available height */
  yRef: number;
  excitation: Excitation;
  at: number;
  mode: number;
  /** Display slow-motion factor (real seconds per displayed second) */
  slow: number;
  f1: number;
  fret: number;
}

export function drawString(ctx: CanvasRenderingContext2D, w: number, h: number, v: StringView) {
  background(ctx, w, h);
  const x0 = 70;
  const x1 = w - 70;
  const cy = h * 0.46;
  const amp = h * 0.27;
  const px = (x: number) => x0 + (x / v.L) * (x1 - x0);
  const py = (y: number) => cy - (y / v.yRef) * amp;

  // fretboard-ish backdrop
  ctx.fillStyle = 'rgba(30, 41, 59, 0.35)';
  ctx.fillRect(x0, cy - amp - 16, x1 - x0, 2 * amp + 32);
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  for (let k = 1; k < 8; k++) {
    const gx = x0 + ((x1 - x0) * k) / 8;
    ctx.beginPath();
    ctx.moveTo(gx, cy - amp - 16);
    ctx.lineTo(gx, cy + amp + 16);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(x0, cy);
  ctx.lineTo(x1, cy);
  ctx.setLineDash([3, 5]);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.stroke();
  ctx.setLineDash([]);

  // nut (or fret) and bridge
  for (const [x, text] of [
    [x0, v.fret > 0 ? `fret ${v.fret}` : 'nut'],
    [x1, 'bridge'],
  ] as const) {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(x - 3, cy - 22, 6, 44);
    label(ctx, text, x, cy + 36, DIM, 'center', `10px ${FONT_MONO}`);
  }

  // single standing wave: envelope, nodes and antinodes
  if (v.excitation === 'mode') {
    const n = v.mode;
    const peak = Math.max(...Array.from(v.y, Math.abs), v.yRef * 0.2);
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(244, 114, 182, 0.35)';
    for (const sgn of [1, -1]) {
      ctx.beginPath();
      for (let j = 0; j <= 200; j++) {
        const x = (j / 200) * v.L;
        const yy = sgn * Math.abs(Math.sin((n * Math.PI * x) / v.L)) * peak;
        if (j === 0) ctx.moveTo(px(x), py(yy));
        else ctx.lineTo(px(x), py(yy));
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (let k = 0; k <= n; k++) {
      const x = px((k / n) * v.L);
      ctx.fillStyle = CYAN;
      ctx.beginPath();
      ctx.arc(x, cy, 4, 0, TWO_PI);
      ctx.fill();
      if (k > 0 && k < n) label(ctx, 'N', x, cy + 16, CYAN, 'center', `bold 10px ${FONT_MONO}`);
    }
    for (let k = 0; k < n; k++) {
      label(ctx, 'A', px(((k + 0.5) / n) * v.L), cy - amp - 6, PINK, 'center', `bold 10px ${FONT_MONO}`);
    }
  } else {
    // pluck / hammer position
    const xp = px(v.at * v.L);
    ctx.strokeStyle = v.excitation === 'pluck' ? AMBER : ROSE;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(xp, cy - amp - 14);
    ctx.lineTo(xp, cy + amp + 14);
    ctx.stroke();
    ctx.setLineDash([]);
    label(
      ctx,
      `${v.excitation === 'pluck' ? 'plucked' : 'hammer'} at ${v.at.toFixed(2)} L`,
      xp,
      cy + amp + 26,
      v.excitation === 'pluck' ? AMBER : ROSE,
      'center',
      `10px ${FONT_MONO}`,
    );
  }

  // the string
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = PINK;
  ctx.shadowColor = 'rgba(244, 114, 182, 0.6)';
  ctx.shadowBlur = 8;
  ctx.beginPath();
  for (let j = 0; j < v.xs.length; j++) {
    const X = px(v.xs[j]);
    const Y = py(v.y[j]);
    if (j === 0) ctx.moveTo(X, Y);
    else ctx.lineTo(X, Y);
  }
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 1;

  header(ctx, [
    [`STRING · f₁ = ${v.f1.toFixed(2)} Hz · SLOW MOTION ×${Math.round(v.slow).toLocaleString('en-US')}`, PINK],
    ['vertical displacement exaggerated · exact Fourier-mode solution', DIM],
  ]);
  // length dimension
  const dimY = cy + amp + 52;
  ctx.strokeStyle = DIM;
  ctx.beginPath();
  ctx.moveTo(x0, dimY);
  ctx.lineTo(x1, dimY);
  for (const [x, dir] of [
    [x0, 1],
    [x1, -1],
  ] as const) {
    ctx.moveTo(x + dir * 7, dimY - 4);
    ctx.lineTo(x, dimY);
    ctx.lineTo(x + dir * 7, dimY + 4);
  }
  ctx.stroke();
  ctx.fillStyle = BG;
  ctx.fillRect((x0 + x1) / 2 - 58, dimY - 8, 116, 16);
  label(ctx, `L = ${(v.L * 100).toFixed(1)} cm`, (x0 + x1) / 2, dimY, '#94a3b8', 'center', `11px ${FONT_MONO}`);
}

// ---------------------------------------------------------------------------------------------
// 2. Pipe
// ---------------------------------------------------------------------------------------------

export interface PipeView {
  kind: PipeKind;
  L: number;
  radius: number;
  n: number;
  /** Displayed phase ωt of the standing wave */
  phase: number;
  f: number;
  slow: number;
}

export function drawPipe(ctx: CanvasRenderingContext2D, w: number, h: number, v: PipeView) {
  background(ctx, w, h);
  const d = endCorrection(v.radius);
  const extLeft = v.kind === 'open' ? d : 0;
  const extRight = d;
  const span = v.L + extLeft + extRight;
  const x0 = 70 + (w - 140) * (extLeft / span);
  const x1 = 70 + (w - 140) * ((extLeft + v.L) / span);
  const mPx = (x1 - x0) / v.L;
  const px = (x: number) => x0 + x * mPx;
  const tubeH = Math.min(120, h * 0.24);
  const cy = h * 0.3;
  const top = cy - tubeH / 2;
  const bot = cy + tubeH / 2;
  const cosT = Math.cos(v.phase);

  // pressure shading inside the tube (compression rose, rarefaction cyan)
  const cols = Math.max(40, Math.round((x1 - x0) / 6));
  for (let i = 0; i < cols; i++) {
    const x = ((i + 0.5) / cols) * v.L;
    // p ∝ −∂s/∂x; with s = S(x) cos ωt, p = P(x) cos ωt where P is the pressure shape (sign set by S)
    const sh = pipeModeShape(v.kind, v.n, v.L, v.radius, x);
    const pSigned = (v.kind === 'open' ? sh.p : -sh.p) * cosT;
    const a = Math.min(0.75, Math.abs(pSigned) * 0.75);
    ctx.fillStyle = pSigned > 0 ? `rgba(251, 113, 133, ${a})` : `rgba(56, 189, 248, ${a})`;
    ctx.fillRect(px((i / cols) * v.L), top, (x1 - x0) / cols + 0.5, tubeH);
  }

  // air parcels: displacement s(x) cos ωt (exaggerated)
  const rows = 6;
  const dotCols = Math.max(30, Math.round((x1 - x0) / 11));
  const sPx = Math.min(18, (x1 - x0) / dotCols) * 0.9;
  ctx.fillStyle = '#e2e8f0';
  for (let i = 0; i < dotCols; i++) {
    const x = ((i + 0.5) / dotCols) * v.L;
    const s = pipeModeShape(v.kind, v.n, v.L, v.radius, x).s * cosT;
    for (let r = 0; r < rows; r++) {
      const yy = top + ((r + 0.5) / rows) * tubeH;
      ctx.beginPath();
      ctx.arc(px(x) + s * sPx, yy, 2, 0, TWO_PI);
      ctx.fill();
    }
  }

  // tube walls, closed end, end-correction zones
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x0, top);
  ctx.lineTo(x1, top);
  ctx.moveTo(x0, bot);
  ctx.lineTo(x1, bot);
  ctx.stroke();
  if (v.kind === 'closed') {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(x0 - 8, top - 1.5, 8, tubeH + 3);
  }
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.35)';
  const ends = v.kind === 'open' ? [x0 - d * mPx, x1 + d * mPx] : [x1 + d * mPx];
  for (const e of ends) {
    ctx.beginPath();
    ctx.moveTo(e, top - 10);
    ctx.lineTo(e, bot + 10);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  label(ctx, `end correction Δ = 0.61 r = ${(d * 1000).toFixed(1)} mm`, x1 + d * mPx, bot + 22, DIM, 'right', `10px ${FONT_MONO}`);

  // standing-wave envelopes below the tube
  const gTop = h * 0.56;
  const gH = h * 0.3;
  const gMid = gTop + gH / 2;
  const gx0 = x0 - extLeft * mPx;
  const gx1 = x1 + extRight * mPx;
  ctx.strokeStyle = GRID;
  ctx.beginPath();
  ctx.moveTo(gx0, gMid);
  ctx.lineTo(gx1, gMid);
  ctx.stroke();
  const curve = (key: 'p' | 's', color: string, scale: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let j = 0; j <= 240; j++) {
      const x = -extLeft + (j / 240) * span;
      const sh = pipeModeShape(v.kind, v.n, v.L, v.radius, x);
      const val = key === 'p' ? (v.kind === 'open' ? sh.p : -sh.p) : sh.s;
      const Y = gMid - val * cosT * scale;
      if (j === 0) ctx.moveTo(px(x), Y);
      else ctx.lineTo(px(x), Y);
    }
    ctx.stroke();
    // envelope
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1;
    for (const sgn of [1, -1]) {
      ctx.beginPath();
      for (let j = 0; j <= 240; j++) {
        const x = -extLeft + (j / 240) * span;
        const sh = pipeModeShape(v.kind, v.n, v.L, v.radius, x);
        const Y = gMid - sgn * Math.abs(key === 'p' ? sh.p : sh.s) * scale;
        if (j === 0) ctx.moveTo(px(x), Y);
        else ctx.lineTo(px(x), Y);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  };
  curve('s', AMBER, gH * 0.42);
  curve('p', ROSE, gH * 0.42);

  // node markers for displacement (N) and pressure (P) along the axis
  const Le = pipeEffectiveLength(v.kind, v.L, v.radius);
  const k = v.kind === 'open' ? (v.n * Math.PI) / Le : ((2 * v.n - 1) * Math.PI) / (2 * Le);
  const origin = v.kind === 'open' ? -d : 0; // s ∝ cos k(x − origin) (open) or sin kx (closed)
  for (let m = 0; m <= 2 * v.n + 1; m++) {
    // displacement nodes: open at k(x + Δ) = (m + ½)π; closed at kx = mπ
    const xs = v.kind === 'open' ? origin + ((m + 0.5) * Math.PI) / k : (m * Math.PI) / k;
    if (xs >= -extLeft - 1e-9 && xs <= v.L + extRight + 1e-9) {
      label(ctx, 'N', px(xs), gTop + gH + 10, AMBER, 'center', `bold 10px ${FONT_MONO}`);
    }
    const xp = v.kind === 'open' ? origin + (m * Math.PI) / k : ((m + 0.5) * Math.PI) / k;
    if (xp >= -extLeft - 1e-9 && xp <= v.L + extRight + 1e-9) {
      label(ctx, 'N', px(xp), gTop - 8, ROSE, 'center', `bold 10px ${FONT_MONO}`);
    }
  }
  label(ctx, 'pressure nodes', gx0, gTop - 22, ROSE, 'left', `10px ${FONT_MONO}`);
  label(ctx, 'displacement nodes', gx0, gTop + gH + 24, AMBER, 'left', `10px ${FONT_MONO}`);

  header(ctx, [
    [
      `${v.kind === 'open' ? 'OPEN–OPEN' : 'CLOSED–OPEN'} PIPE · resonance ${v.n} = harmonic ${pipeHarmonic(v.kind, v.n)} · ${v.f.toFixed(1)} Hz · SLOW MOTION ×${Math.round(v.slow).toLocaleString('en-US')}`,
      PINK,
    ],
    ['dots: air parcels (motion exaggerated) · shading: rose = compression, cyan = rarefaction', DIM],
  ]);
}

// ---------------------------------------------------------------------------------------------
// 3a. Fourier synthesis
// ---------------------------------------------------------------------------------------------

export interface FourierView {
  wave: Waveform;
  N: number;
  /** Current phase θ of the fundamental (rad) */
  theta: number;
}

export function drawFourier(ctx: CanvasRenderingContext2D, w: number, h: number, v: FourierView) {
  background(ctx, w, h);
  const cy = h * 0.5;
  const R = Math.min(h * 0.26, w * 0.13);
  const cx = 40 + R * 1.25;
  const plotX0 = cx + R * 1.55;
  const plotX1 = w - 24;
  const yScale = R;

  // epicycles: each harmonic is a rotating vector of length |bₙ|
  let x = cx;
  let y = cy;
  for (let n = 1; n <= v.N; n++) {
    const b = fourierCoefficient(v.wave, n);
    if (b === 0) continue;
    const r = Math.abs(b) * yScale;
    const ang = n * v.theta + (b < 0 ? Math.PI : 0);
    ctx.strokeStyle = n === 1 ? 'rgba(244, 114, 182, 0.45)' : 'rgba(148, 163, 184, 0.22)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TWO_PI);
    ctx.stroke();
    const nx = x + r * Math.cos(ang);
    const ny = y - r * Math.sin(ang);
    ctx.strokeStyle = n === 1 ? PINK : 'rgba(226, 232, 240, 0.7)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(nx, ny);
    ctx.stroke();
    x = nx;
    y = ny;
  }
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.arc(x, y, 3.5, 0, TWO_PI);
  ctx.fill();
  // link to the trace
  ctx.setLineDash([3, 4]);
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(plotX0, y);
  ctx.stroke();
  ctx.setLineDash([]);

  // axes
  ctx.strokeStyle = GRID;
  for (const yy of [-1, 0, 1]) {
    ctx.beginPath();
    ctx.moveTo(plotX0, cy - yy * yScale);
    ctx.lineTo(plotX1, cy - yy * yScale);
    ctx.stroke();
  }
  label(ctx, '+1', plotX0 - 4, cy - yScale, DIM, 'right', `10px ${FONT_MONO}`);
  label(ctx, '−1', plotX0 - 4, cy + yScale, DIM, 'right', `10px ${FONT_MONO}`);

  // target (dashed) and partial sum, the newest value at the left edge (like a scrolling trace)
  const periods = 2;
  const thetaAt = (X: number) => v.theta - ((X - plotX0) / (plotX1 - plotX0)) * periods * TWO_PI;
  const trace = (f: (t: number) => number, color: string, dashed: boolean, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dashed ? [5, 4] : []);
    ctx.beginPath();
    const steps = Math.max(200, Math.round(plotX1 - plotX0) * 2);
    for (let i = 0; i <= steps; i++) {
      const X = plotX0 + ((plotX1 - plotX0) * i) / steps;
      const Y = cy - f(thetaAt(X)) * yScale;
      if (i === 0) ctx.moveTo(X, Y);
      else ctx.lineTo(X, Y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
  };
  trace((t) => waveformValue(v.wave, t), 'rgba(148, 163, 184, 0.55)', true, 1.2);
  trace((t) => partialSum(v.wave, v.N, t), AMBER, false, 2);

  if (v.wave === 'square' && v.N >= 3) {
    // Gibbs overshoot, measured on the partial sum near the jump at θ = 0
    let peak = 0;
    for (let k = 1; k <= 400; k++) peak = Math.max(peak, partialSum('square', v.N, (k / 400) * (4 / Math.max(1, v.N)) * Math.PI));
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.55)';
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(plotX0, cy - peak * yScale);
    ctx.lineTo(plotX1, cy - peak * yScale);
    ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, `Gibbs overshoot ${(((peak - 1) / 2) * 100).toFixed(1)} % of the jump`, plotX1, cy - peak * yScale - 9, ROSE, 'right', `10px ${FONT_MONO}`);
  }

  header(ctx, [
    [`FOURIER SYNTHESIS · ${v.wave.toUpperCase()} · ${v.N} HARMONIC${v.N > 1 ? 'S' : ''}`, PINK],
    ['each circle is one harmonic bₙ sin nθ; the tip of the chain draws the sum (amber) vs the exact wave (grey)', DIM],
  ]);
}

// ---------------------------------------------------------------------------------------------
// 3b. Beats
// ---------------------------------------------------------------------------------------------

export interface BeatView {
  f1: number;
  f2: number;
  /** Playhead time (s) */
  t: number;
}

export function drawBeats(ctx: CanvasRenderingContext2D, w: number, h: number, v: BeatView) {
  background(ctx, w, h);
  const df = Math.abs(v.f1 - v.f2);
  const x0 = 60;
  const x1 = w - 24;

  // Top: a 12 ms close-up at the playhead, the two tones and their sum
  const zoom = 0.012;
  const tTop = h * 0.13;
  const rowH = h * 0.11;
  const rows: { label: string; color: string; f: (t: number) => number; scale: number }[] = [
    { label: `${v.f1.toFixed(1)} Hz`, color: CYAN, f: (t) => Math.cos(TWO_PI * v.f1 * t), scale: 1 },
    { label: `${v.f2.toFixed(1)} Hz`, color: VIOLET, f: (t) => Math.cos(TWO_PI * v.f2 * t), scale: 1 },
    { label: 'sum', color: AMBER, f: (t) => beatSignal(v.f1, v.f2, t), scale: 0.5 },
  ];
  rows.forEach((r, i) => {
    const cy = tTop + rowH * (i + 0.5) + i * 10;
    ctx.strokeStyle = GRID;
    ctx.beginPath();
    ctx.moveTo(x0, cy);
    ctx.lineTo(x1, cy);
    ctx.stroke();
    ctx.strokeStyle = r.color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let X = x0; X <= x1; X += 1) {
      const t = v.t - zoom / 2 + ((X - x0) / (x1 - x0)) * zoom;
      const Y = cy - r.f(t) * r.scale * rowH * 0.42;
      if (X === x0) ctx.moveTo(X, Y);
      else ctx.lineTo(X, Y);
    }
    ctx.stroke();
    ctx.lineWidth = 1;
    label(ctx, r.label, x0 - 6, cy, r.color, 'right', `10px ${FONT_MONO}`);
  });
  label(ctx, `close-up: ${zoom * 1000} ms around the playhead. In step: loud. Opposite: they cancel`, x0, tTop - 10, DIM, 'left', `10px ${FONT_MONO}`);

  // Bottom: the sum over several beats with its envelope and the playhead
  const window = df > 0 ? Math.min(6, Math.max(0.5, 3 / df)) : 1;
  const bTop = h * 0.62;
  const bH = h * 0.3;
  const cy = bTop + bH / 2;
  const tStart = Math.floor(v.t / window) * window;
  ctx.fillStyle = 'rgba(245, 158, 11, 0.55)';
  const cols = Math.round(x1 - x0);
  for (let i = 0; i < cols; i++) {
    const ta = tStart + (i / cols) * window;
    const tb = tStart + ((i + 1) / cols) * window;
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = 0; k <= 12; k++) {
      const s = beatSignal(v.f1, v.f2, ta + ((tb - ta) * k) / 12);
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
    }
    ctx.fillRect(x0 + i, cy - (hi / 2) * bH * 0.46, 1, ((hi - lo) / 2) * bH * 0.46 + 0.5);
  }
  ctx.strokeStyle = ROSE;
  ctx.lineWidth = 1.5;
  for (const sgn of [1, -1]) {
    ctx.beginPath();
    for (let i = 0; i <= cols; i++) {
      const t = tStart + (i / cols) * window;
      const Y = cy - sgn * (beatEnvelope(v.f1, v.f2, t) / 2) * bH * 0.46;
      if (i === 0) ctx.moveTo(x0 + i, Y);
      else ctx.lineTo(x0 + i, Y);
    }
    ctx.stroke();
  }
  ctx.lineWidth = 1;
  const xp = x0 + ((v.t - tStart) / window) * (x1 - x0);
  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(xp, bTop - 4);
  ctx.lineTo(xp, bTop + bH + 4);
  ctx.stroke();
  label(ctx, `sum over ${window.toFixed(window < 1 ? 2 : 1)} s: envelope 2|cos π(f₁ − f₂)t| swells ${df.toFixed(2)} times a second`, x0, bTop - 12, DIM, 'left', `10px ${FONT_MONO}`);
  for (let k = 0; k <= 4; k++) {
    label(ctx, `${(tStart + (k / 4) * window).toFixed(2)} s`, x0 + ((x1 - x0) * k) / 4, bTop + bH + 14, DIM, 'center', `10px ${FONT_MONO}`);
  }

  header(ctx, [[`BEATS · ${v.f1.toFixed(1)} Hz + ${v.f2.toFixed(1)} Hz · beat ${df.toFixed(2)} Hz`, PINK]]);
}

// ---------------------------------------------------------------------------------------------
// 4. Doppler and the Mach cone
// ---------------------------------------------------------------------------------------------

export interface DopplerView {
  p: DopplerParams;
  t: number;
  xo: number;
  yo: number;
  /** Scene extent in metres */
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  /** Spacing between drawn wavefronts (s of emission time) */
  pulse: number;
}

export function dopplerTransform(w: number, h: number, v: Pick<DopplerView, 'xMin' | 'xMax' | 'yMin' | 'yMax'>) {
  const s = Math.min((w - 40) / (v.xMax - v.xMin), (h - 40) / (v.yMax - v.yMin));
  const ox = w / 2 - ((v.xMin + v.xMax) / 2) * s;
  const oy = h / 2 + ((v.yMin + v.yMax) / 2) * s;
  return { s, toX: (x: number) => ox + x * s, toY: (y: number) => oy - y * s, fromX: (X: number) => (X - ox) / s, fromY: (Y: number) => (oy - Y) / s };
}

export function drawDoppler(ctx: CanvasRenderingContext2D, w: number, h: number, v: DopplerView) {
  background(ctx, w, h);
  const T = dopplerTransform(w, h, v);
  const { p } = v;
  const M = p.v / p.c;
  const xs = p.x0 + p.v * v.t;

  // grid every 100 m
  ctx.strokeStyle = GRID;
  for (let gx = Math.ceil(v.xMin / 100) * 100; gx <= v.xMax; gx += 100) {
    ctx.beginPath();
    ctx.moveTo(T.toX(gx), T.toY(v.yMax));
    ctx.lineTo(T.toX(gx), T.toY(v.yMin));
    ctx.stroke();
  }
  // flight line
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
  ctx.beginPath();
  ctx.moveTo(T.toX(v.xMin), T.toY(0));
  ctx.lineTo(T.toX(v.xMax), T.toY(0));
  ctx.stroke();
  ctx.setLineDash([]);

  // wavefronts emitted every `pulse` seconds: circles of radius c(t − tₑ) about the emission point
  const maxAge = Math.hypot(v.xMax - v.xMin, v.yMax - v.yMin) / p.c;
  const kNow = Math.floor(v.t / v.pulse);
  for (let k = kNow; k >= Math.floor((v.t - maxAge) / v.pulse); k--) {
    const te = k * v.pulse;
    const age = v.t - te;
    if (age < 0) continue;
    const ex = p.x0 + p.v * te;
    const alpha = Math.max(0.08, 0.6 * (1 - age / maxAge));
    ctx.strokeStyle = `rgba(244, 114, 182, ${alpha})`;
    ctx.beginPath();
    ctx.arc(T.toX(ex), T.toY(0), p.c * age * T.s, 0, TWO_PI);
    ctx.stroke();
  }

  // Mach cone
  const mu = machAngle(M);
  if (mu !== null) {
    const len = (v.xMax - v.xMin) * 1.5;
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.9)';
    ctx.lineWidth = 2;
    for (const sgn of [1, -1]) {
      ctx.beginPath();
      ctx.moveTo(T.toX(xs), T.toY(0));
      ctx.lineTo(T.toX(xs - len * Math.cos(mu)), T.toY(sgn * len * Math.sin(mu)));
      ctx.stroke();
    }
    ctx.lineWidth = 1;
    label(ctx, `Mach cone, half-angle ${((mu * 180) / Math.PI).toFixed(1)}°`, T.toX(xs) - 14, T.toY(0) - 14, ROSE, 'right', `10px ${FONT_MONO}`);
  }

  // what the listener hears now: dashed lines from the emission points
  const now = arrivals(p, v.t, v.xo, v.yo);
  for (const a of now) {
    const ex = p.x0 + p.v * a.te;
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.8)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(T.toX(ex), T.toY(0));
    ctx.lineTo(T.toX(v.xo), T.toY(v.yo));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    ctx.arc(T.toX(ex), T.toY(0), 3, 0, TWO_PI);
    ctx.fill();
  }

  // source
  ctx.fillStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(T.toX(xs) + 12, T.toY(0));
  ctx.lineTo(T.toX(xs) - 8, T.toY(0) - 7);
  ctx.lineTo(T.toX(xs) - 4, T.toY(0));
  ctx.lineTo(T.toX(xs) - 8, T.toY(0) + 7);
  ctx.closePath();
  ctx.fill();
  label(ctx, `${p.v.toFixed(0)} m/s · M ${M.toFixed(2)}`, T.toX(xs), T.toY(0) + 18, '#e2e8f0', 'center', `10px ${FONT_MONO}`);

  // listener
  const lx = T.toX(v.xo);
  const ly = T.toY(v.yo);
  ctx.fillStyle = CYAN;
  ctx.beginPath();
  ctx.arc(lx, ly, 7, 0, TWO_PI);
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.beginPath();
  ctx.arc(lx, ly, 13, 0, TWO_PI);
  ctx.stroke();
  const heard =
    now.length === 0
      ? 'silence (the cone has not arrived)'
      : now.map((a) => `${Math.abs(a.f).toFixed(0)} Hz${a.f < 0 ? ' (reversed)' : ''}`).join(' + ');
  // keep the caption on the canvas when the listener is dragged near an edge
  ctx.font = `11px ${FONT_MONO}`;
  const capHalf = ctx.measureText(`listener hears ${heard}`).width / 2 + 8;
  const capX = Math.min(Math.max(lx, capHalf), w - capHalf);
  label(ctx, `listener hears ${heard}`, capX, ly + 26, CYAN, 'center', `11px ${FONT_MONO}`);
  label(ctx, 'drag the listener', capX, ly + 41, DIM, 'center', `10px ${FONT_MONO}`);

  header(ctx, [
    [`MOVING SOURCE · f₀ = ${p.f0.toFixed(0)} Hz · c = ${p.c.toFixed(1)} m/s · t = ${v.t.toFixed(2)} s`, PINK],
    [`one circle every ${(v.pulse * 1000).toFixed(0)} ms of emission (${Math.round(v.pulse * p.f0)} wave crests apart) · grid 100 m`, DIM],
  ]);
}
