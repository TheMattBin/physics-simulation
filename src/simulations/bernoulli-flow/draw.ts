import {
  G,
  METER_PIPE_LENGTH,
  P_ATM,
  P_VAPOR_WATER,
  RHO_WATER,
  RE_LAMINAR_MAX,
  RE_TURBULENT_MIN,
  SIPHON_K_ENTRANCE,
  TANK_HEIGHT,
  holeDischarge,
  jetRange,
  profileShape,
  type MeterParams,
  type MeterResult,
  type PipeFlowParams,
  type PipeFlowResult,
  type SiphonParams,
  type SiphonState,
  type TankParams,
} from './physics';

const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
const FONT_SANS = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';
const BG = '#060911';

export const FCOLORS = {
  water: 'rgba(56, 189, 248, 0.28)',
  waterDeep: 'rgba(56, 189, 248, 0.45)',
  waterEdge: 'rgba(125, 211, 252, 0.8)',
  hgl: '#38bdf8',
  egl: '#f59e0b',
  wall: '#94a3b8',
  dye: '#fb7185',
  vapour: '#e2e8f0',
  jet: 'rgba(125, 211, 252, 0.75)',
};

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

function infoBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  lines: { text: string; color: string }[],
  align: 'left' | 'right' = 'left',
) {
  ctx.font = `11px ${FONT_MONO}`;
  const w = Math.max(...lines.map((l) => ctx.measureText(l.text).width)) + 20;
  const h = lines.length * 16 + 10;
  const bx = align === 'right' ? Math.max(8, x - w) : x;
  ctx.fillStyle = 'rgba(8, 13, 25, 0.88)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(bx, y, w, h, 6);
  ctx.fill();
  ctx.stroke();
  lines.forEach((l, i) => label(ctx, l.text, bx + 10, y + 13 + i * 16, l.color, 'left', `11px ${FONT_MONO}`));
}

function niceGridStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const r = raw / mag;
  return (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag;
}

// ---------------------------------------------------------------------------
// Scenario 1: Venturi / orifice meter
// ---------------------------------------------------------------------------

export interface MeterDrawInput {
  params: MeterParams;
  res: MeterResult;
  /** Tracer particles: x (m) and radial position r ∈ (−1, 1), interleaved */
  particles: Float32Array;
  showPitot: boolean;
  time: number;
}

const PIPE_R_PX = 30;
const MARGIN_X = 36;

export interface MeterView {
  toPx: (x: number) => number;
  toPy: (head: number) => number;
  headScale: number;
}

export function meterView(width: number, height: number, res: MeterResult): MeterView {
  const pr = res.profile;
  let lo = Math.min(...pr.hgl, ...pr.z);
  let hi = Math.max(...pr.egl, ...pr.z);
  const span = Math.max(0.5, hi - lo);
  lo -= 0.08 * span;
  hi += 0.06 * span;
  const top = 104;
  const bottom = height - PIPE_R_PX - 54;
  const headScale = (bottom - top) / (hi - lo);
  return {
    toPx: (x) => MARGIN_X + (x / METER_PIPE_LENGTH) * (width - 2 * MARGIN_X),
    toPy: (hd) => bottom - (hd - lo) * headScale,
    headScale,
  };
}

/** Piezometer stations (m along the pipe), kept well separated even for short diffusers. */
export function meterStations(p: MeterParams, res: MeterResult): number[] {
  const g = res.geometry;
  const s3Raw = p.kind === 'venturi' ? 0.5 * (g.xt1 + g.xd1) : 0.5 * (g.xVc + g.xRecover);
  const s3 = Math.max(res.taps[1] + 0.14, s3Raw);
  const s4Raw = p.kind === 'venturi' ? g.xd1 + 0.25 : g.xRecover + 0.2;
  const s4 = Math.min(2.25, Math.max(s3 + 0.2, s4Raw));
  return [0.2, res.taps[0], res.taps[1], s3, s4];
}

export function drawMeterScene(ctx: CanvasRenderingContext2D, width: number, height: number, inp: MeterDrawInput) {
  background(ctx, width, height);
  const { params: p, res } = inp;
  const pr = res.profile;
  const v = meterView(width, height, res);
  const n = pr.x.length;
  const halfPx = (i: number) => (pr.D[i] / p.D1) * PIPE_R_PX;
  const cy = (i: number) => v.toPy(pr.z[i]);

  // Head grid (~36–45 px per horizontal line regardless of head span)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  const step = niceGridStep(36 / v.headScale);
  const hdMin = (v.toPy(0) - height) / v.headScale;
  const hdMax = (v.toPy(0) - 92) / v.headScale;
  const digits = Math.min(2, Math.max(0, -Math.floor(Math.log10(step) + 1e-9)));
  for (let hd = Math.ceil(hdMin / step) * step; hd <= hdMax; hd += step) {
    const Y = v.toPy(hd);
    if (Y < 92 || Y > height) continue;
    ctx.beginPath();
    ctx.moveTo(MARGIN_X - 6, Y);
    ctx.lineTo(width - MARGIN_X + 6, Y);
    ctx.stroke();
    const hdClean = Math.abs(hd) < 1e-9 ? 0 : hd;
    label(ctx, `${hdClean.toFixed(digits)} m`, MARGIN_X - 8, Y, '#475569', 'right', `9px ${FONT_MONO}`);
  }

  // Pipe interior (water), with the jet core shaded for the orifice
  ctx.fillStyle = FCOLORS.water;
  ctx.beginPath();
  for (let i = 0; i < n; i++) ctx.lineTo(v.toPx(pr.x[i]), cy(i) - halfPx(i));
  for (let i = n - 1; i >= 0; i--) ctx.lineTo(v.toPx(pr.x[i]), cy(i) + halfPx(i));
  ctx.closePath();
  ctx.fill();
  if (p.kind === 'orifice') {
    ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.beginPath();
    for (let i = 0; i < n; i++) ctx.lineTo(v.toPx(pr.x[i]), cy(i) - (pr.Dflow[i] / p.D1) * PIPE_R_PX);
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(v.toPx(pr.x[i]), cy(i) + (pr.Dflow[i] / p.D1) * PIPE_R_PX);
    ctx.closePath();
    ctx.fill();
    // Recirculating eddies behind the plate
    const g = res.geometry;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    for (const sgn of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const xe = g.xPlate + (0.6 + 1.4 * k) * p.D1;
        const i = Math.round((xe / METER_PIPE_LENGTH) * (n - 1));
        const r = 0.18 * PIPE_R_PX * (1 - 0.2 * k);
        const yy = cy(i) + sgn * 0.72 * PIPE_R_PX;
        ctx.beginPath();
        ctx.arc(v.toPx(xe), yy, r, 0.3 + inp.time * 3 * sgn, 0.3 + inp.time * 3 * sgn + 4.6);
        ctx.stroke();
      }
    }
  }

  // Tracer particles (slow motion; spacing still shows continuity)
  ctx.fillStyle = 'rgba(224, 242, 254, 0.85)';
  for (let k = 0; k < inp.particles.length; k += 2) {
    const x = inp.particles[k];
    const r = inp.particles[k + 1];
    const i = Math.max(0, Math.min(n - 1, Math.round((x / METER_PIPE_LENGTH) * (n - 1))));
    const X = v.toPx(x);
    const Y = cy(i) - r * (pr.Dflow[i] / p.D1) * PIPE_R_PX;
    ctx.fillRect(X - 1.2, Y - 1.2, 2.4, 2.4);
  }

  // Cavitation vapour pocket where absolute pressure sits at / near p_vapour
  if (res.cavitating) {
    ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
    for (let i = 0; i < n; i += 2) {
      if (P_ATM + pr.p[i] > P_VAPOR_WATER + 2500) continue;
      for (let b = 0; b < 2; b++) {
        const seed = Math.sin(i * 12.9898 + b * 78.233 + Math.floor(inp.time * 12) * 3.1) * 43758.5453;
        const fr = seed - Math.floor(seed);
        const X = v.toPx(pr.x[i]) + (fr - 0.5) * 6;
        const Y = cy(i) + (fr * 2 - 1) * halfPx(i) * 0.8;
        ctx.beginPath();
        ctx.arc(X, Y, 1.5 + 2 * fr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Walls
  ctx.strokeStyle = FCOLORS.wall;
  ctx.lineWidth = 3;
  for (const sgn of [-1, 1]) {
    ctx.beginPath();
    for (let i = 0; i < n; i++) ctx.lineTo(v.toPx(pr.x[i]), cy(i) + sgn * halfPx(i));
    ctx.stroke();
  }
  if (p.kind === 'orifice') {
    const g = res.geometry;
    const i = Math.round((g.xPlate / METER_PIPE_LENGTH) * (n - 1));
    const X = v.toPx(g.xPlate);
    const bore = (p.D2 / p.D1) * PIPE_R_PX;
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(X - 2.5, cy(i) - PIPE_R_PX - 6, 5, PIPE_R_PX - bore + 6);
    ctx.fillRect(X - 2.5, cy(i) + bore, 5, PIPE_R_PX - bore + 6);
  }

  // Piezometers (static pressure → hydraulic grade line)
  const stations = meterStations(p, res);
  const topY = 88;
  stations.forEach((xs, k) => {
    const i = Math.round((xs / METER_PIPE_LENGTH) * (n - 1));
    const X = v.toPx(xs);
    const pipeTop = cy(i) - halfPx(i);
    const level = v.toPy(pr.hgl[i]);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fillRect(X - 5, topY, 10, pipeTop - topY);
    if (level < pipeTop) {
      ctx.fillStyle = FCOLORS.waterDeep;
      ctx.fillRect(X - 4, level, 8, pipeTop - level);
      ctx.strokeStyle = FCOLORS.waterEdge;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(X - 6, level);
      ctx.lineTo(X + 6, level);
      ctx.stroke();
    } else {
      // Pressure below the pipe top: the column would be sucked into the pipe
      ctx.strokeStyle = '#fb7185';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(X - 9, level);
      ctx.lineTo(X + 9, level);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.5)';
    ctx.lineWidth = 1;
    ctx.strokeRect(X - 5, topY, 10, pipeTop - topY);
    const pk = pr.p[i] / 1000;
    label(ctx, `${pk.toFixed(1)}`, X, topY - 8, pk < 0 ? '#fb7185' : '#7dd3fc', 'center', `10px ${FONT_MONO}`);
    if (k === 1 || k === 2) label(ctx, k === 1 ? 'tap 1' : 'tap 2', X, pipeTop + 2 * halfPx(i) + 14, '#64748b', 'center', `9px ${FONT_SANS}`);
  });
  label(ctx, 'piezometers: gauge p (kPa)', MARGIN_X, topY - 22, '#7dd3fc', 'left', `10px ${FONT_SANS}`);

  // Pitot tubes (total head → energy grade line), placed clear of piezometer tubes across all D₁, β
  if (inp.showPitot) {
    const xsP = [0.27, res.taps[1]];
    for (const xs of xsP) {
      const i = Math.round((xs / METER_PIPE_LENGTH) * (n - 1));
      const X = v.toPx(xs) + 12;
      const level = v.toPy(pr.egl[i]);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(X - 10, cy(i));
      ctx.lineTo(X, cy(i));
      ctx.lineTo(X, topY);
      ctx.stroke();
      if (level < cy(i)) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.fillRect(X - 3, level, 6, cy(i) - level);
      }
      const clearRight = stations.every((s) => {
        const sx = v.toPx(s);
        return sx <= X || sx - X > 34;
      });
      if (clearRight) label(ctx, 'Pitot', X + 4, topY + 8, '#f59e0b', 'left', `9px ${FONT_SANS}`);
      else label(ctx, 'Pitot', X, topY - 19, '#f59e0b', 'center', `9px ${FONT_SANS}`);
    }
  }

  // Grade lines
  const line = (arr: number[], color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    for (let i = 0; i < n; i += 2) ctx.lineTo(v.toPx(pr.x[i]), v.toPy(arr[i]));
    ctx.stroke();
    ctx.setLineDash([]);
  };
  line(pr.egl, FCOLORS.egl);
  line(pr.hgl, FCOLORS.hgl);
  label(ctx, 'energy line (EGL)', width - MARGIN_X, v.toPy(pr.egl[n - 1]) - 9, FCOLORS.egl, 'right', `10px ${FONT_SANS}`);
  label(ctx, 'hydraulic grade line (HGL)', width - MARGIN_X, v.toPy(pr.hgl[n - 1]) + 11, FCOLORS.hgl, 'right', `10px ${FONT_SANS}`);

  // Velocity callouts
  const iT = Math.round((res.taps[1] / METER_PIPE_LENGTH) * (n - 1));
  label(ctx, `v₁ = ${res.v1.toFixed(2)} m/s`, v.toPx(0.2), cy(5) + PIPE_R_PX + 16, '#e0f2fe', 'center', `11px ${FONT_MONO}`);
  label(ctx, `${p.kind === 'venturi' ? 'v_throat' : 'v_jet'} = ${res.vThroat.toFixed(2)} m/s`, v.toPx(res.taps[1]), cy(iT) + PIPE_R_PX + 30, '#e0f2fe', 'center', `11px ${FONT_MONO}`);
  if (res.cavitating) {
    const msg = res.choked
      ? `CAVITATION CHOKED: p_min = ${(P_VAPOR_WATER / 1000).toFixed(2)} kPa abs · Q_actual = ${(res.qActual * 1000).toFixed(1)} L/s (set ${(p.Q * 1000).toFixed(1)} L/s)`
      : `CAVITATION THRESHOLD: p_min = ${(P_VAPOR_WATER / 1000).toFixed(2)} kPa abs (p_vapour)`;
    label(ctx, msg, width / 2, height - 14, '#fb7185', 'center', `12px ${FONT_SANS}`);
  }

  const boxLines = [
    { text: `Δh = ${(res.dpMeter / (RHO_WATER * G)).toFixed(3)} m  (Δp ${(res.dpMeter / 1000).toFixed(2)} kPa)`, color: '#e2e8f0' },
    { text: `Q = C·A₂√(2Δp/ρ)/√(1−β⁴), C = ${res.C.toFixed(3)}`, color: '#fde68a' },
    { text: p.model === 'ideal' ? 'ideal Bernoulli (C = 1): EGL stays level' : 'real: friction + meter losses', color: '#7dd3fc' },
  ];
  if (res.cavitating) {
    boxLines.push({
      text: `choked at Q_max = ${(res.qActual * 1000).toFixed(1)} L/s (p_min = 2.34 kPa)`,
      color: '#fb7185',
    });
  }
  infoBox(ctx, width - MARGIN_X, 10, boxLines, 'right');
}

// ---------------------------------------------------------------------------
// Scenario 2: draining tank and siphon
// ---------------------------------------------------------------------------

export interface TankDrawInput {
  mode: 'holes' | 'siphon';
  tank: TankParams;
  siphon: SiphonParams;
  /** Water level above the tank floor (m) */
  h: number;
  h0: number;
  sState: SiphonState | null;
  time: number;
  /** Horizontal extent to keep fixed while the tank drains (m) */
  viewRange: number;
}

interface World {
  toX: (x: number) => number;
  toY: (y: number) => number;
  s: number;
}

function fitWorld(width: number, height: number, xMin: number, xMax: number, yMin: number, yMax: number, pad = 24, alignLeft = false): World {
  const s = Math.min((width - 2 * pad) / (xMax - xMin), (height - 2 * pad) / (yMax - yMin));
  const ox = alignLeft ? pad + 30 : pad + ((width - 2 * pad) - (xMax - xMin) * s) / 2;
  const oy = height - pad - ((height - 2 * pad) - (yMax - yMin) * s) / 2;
  return { toX: (x) => ox + (x - xMin) * s, toY: (y) => oy - (y - yMin) * s, s };
}

export function drawTankScene(ctx: CanvasRenderingContext2D, width: number, height: number, inp: TankDrawInput) {
  background(ctx, width, height);
  const t = inp.tank;
  const siphon = inp.mode === 'siphon';
  const floorY = siphon ? 0 : t.stand;
  const groundY = siphon ? inp.siphon.zOut - 0.25 : 0;
  const xMax = siphon ? t.DT + 1.3 : Math.max(2.4, t.DT + inp.viewRange + 0.4);
  const yMax = siphon ? Math.max(inp.siphon.zCrest, TANK_HEIGHT) + 0.45 : t.stand + TANK_HEIGHT + 0.25;
  // The siphon is tall and narrow: keep it on the left and use the rest for the p(z) panel
  const w = fitWorld(siphon ? width * 0.5 : width, height, -0.45, xMax, groundY - 0.12, yMax, 24, siphon);

  // Ground and stand
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, w.toY(groundY), width, height - w.toY(groundY));
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, w.toY(groundY));
  ctx.lineTo(width, w.toY(groundY));
  ctx.stroke();
  if (floorY > groundY) {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(w.toX(0.05 * t.DT), w.toY(floorY), 6, (floorY - groundY) * w.s);
    ctx.fillRect(w.toX(0.95 * t.DT) - 6, w.toY(floorY), 6, (floorY - groundY) * w.s);
  }

  // Height ruler (above the tank floor)
  const rulerX = w.toX(-0.3);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(rulerX, w.toY(groundY));
  ctx.lineTo(rulerX, w.toY(yMax - 0.1));
  ctx.stroke();
  const stepM = yMax - groundY > 6 ? 1 : yMax - groundY > 2.5 ? 0.5 : 0.25;
  for (let rel = Math.ceil((groundY - floorY) / stepM) * stepM; floorY + rel <= yMax - 0.1; rel += stepM) {
    const Y = w.toY(floorY + rel);
    ctx.beginPath();
    ctx.moveTo(rulerX - 4, Y);
    ctx.lineTo(rulerX + 4, Y);
    ctx.stroke();
    label(ctx, `${rel.toFixed(stepM < 0.5 ? 2 : 1)}`, rulerX - 7, Y, '#64748b', 'right', `9px ${FONT_MONO}`);
  }
  label(ctx, 'm above floor', rulerX + 6, w.toY(yMax - 0.1), '#64748b', 'left', `9px ${FONT_SANS}`);

  // Tank
  const x0 = w.toX(0);
  const x1 = w.toX(t.DT);
  const yFloor = w.toY(floorY);
  const yTop = w.toY(floorY + TANK_HEIGHT);
  const ySurf = w.toY(floorY + inp.h);
  const g = ctx.createLinearGradient(0, ySurf, 0, yFloor);
  g.addColorStop(0, 'rgba(56, 189, 248, 0.32)');
  g.addColorStop(1, 'rgba(14, 116, 144, 0.5)');
  ctx.fillStyle = g;
  ctx.fillRect(x0, ySurf, x1 - x0, yFloor - ySurf);
  ctx.strokeStyle = FCOLORS.waterEdge;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x0, ySurf);
  ctx.lineTo(x1, ySurf);
  ctx.stroke();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x0, yTop);
  ctx.lineTo(x0, yFloor);
  ctx.lineTo(x1, yFloor);
  ctx.lineTo(x1, yTop);
  ctx.stroke();
  // Initial level marker
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, w.toY(floorY + inp.h0));
  ctx.lineTo(x1, w.toY(floorY + inp.h0));
  ctx.stroke();
  ctx.setLineDash([]);

  if (!siphon) {
    // Jets: horizontal launch, projectile fall to the ground
    t.holes.forEach((z, k) => {
      const yHole = floorY + z;
      const Xh = x1;
      const Yh = w.toY(yHole);
      const { v } = holeDischarge(t, inp.h, z);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(Xh - 2, Yh - 3, 5, 6);
      if (v <= 0) return;
      const range = jetRange(v, yHole);
      const tFall = Math.sqrt((2 * yHole) / G);
      ctx.strokeStyle = FCOLORS.jet;
      ctx.lineWidth = Math.max(2, Math.min(7, t.d * 0.8 * w.s));
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) {
        const tt = (tFall * i) / 40;
        ctx.lineTo(w.toX(t.DT + v * tt), w.toY(yHole - 0.5 * G * tt * tt));
      }
      ctx.stroke();
      // Droplets moving along the jet
      ctx.fillStyle = 'rgba(224, 242, 254, 0.9)';
      for (let j = 0; j < 8; j++) {
        const tt = ((inp.time * 0.9 + j / 8) % 1) * tFall;
        ctx.beginPath();
        ctx.arc(w.toX(t.DT + v * tt), w.toY(yHole - 0.5 * G * tt * tt), 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      const Xl = w.toX(t.DT + range);
      ctx.strokeStyle = '#f472b6';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(Xl, w.toY(groundY) - 6);
      ctx.lineTo(Xl, w.toY(groundY) + 6);
      ctx.stroke();
      label(ctx, `${range.toFixed(2)} m`, Xl, w.toY(groundY) + 16 + 12 * (k % 2), '#f472b6', 'center', `10px ${FONT_MONO}`);
      label(ctx, `v = ${v.toFixed(2)} m/s`, Xh + 8, Yh - 10, '#e0f2fe', 'left', `10px ${FONT_MONO}`);
    });
  } else {
    const s = inp.siphon;
    const st = inp.sState;
    const xin = 0.65 * t.DT;
    const xout = t.DT + 0.75;
    const tubeW = Math.max(4, Math.min(10, s.d * 250));
    const path: [number, number][] = [
      [xin, s.zIn],
      [xin, s.zCrest],
      [xout, s.zCrest],
      [xout, s.zOut],
    ];
    const running = st !== null && st.v > 0;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = tubeW + 3;
    ctx.beginPath();
    path.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(w.toX(x), w.toY(y)) : ctx.lineTo(w.toX(x), w.toY(y))));
    ctx.stroke();
    ctx.strokeStyle = running ? 'rgba(56, 189, 248, 0.85)' : '#0f172a';
    ctx.lineWidth = tubeW;
    ctx.stroke();
    if (st?.broken) {
      // Vapour pocket at the crest; the columns fall back on both sides
      ctx.fillStyle = FCOLORS.vapour;
      ctx.beginPath();
      ctx.ellipse(w.toX((xin + xout) / 2), w.toY(s.zCrest), ((xout - xin) / 2) * w.s, tubeW / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      label(ctx, 'vapour lock: p_crest fell to p_vapour', w.toX((xin + xout) / 2), w.toY(s.zCrest) - 16, '#fb7185', 'center', `11px ${FONT_SANS}`);
    } else if (running) {
      // Moving slugs along the tube
      const segLen = (a: [number, number], b: [number, number]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
      const total = segLen(path[0], path[1]) + segLen(path[1], path[2]) + segLen(path[2], path[3]);
      ctx.fillStyle = 'rgba(224, 242, 254, 0.9)';
      for (let j = 0; j < 24; j++) {
        let d = (((inp.time * 0.6 + j / 24) % 1) + 1) % 1 * total;
        for (let k = 0; k < 3; k++) {
          const L = segLen(path[k], path[k + 1]);
          if (d <= L) {
            const u = d / L;
            const X = w.toX(path[k][0] + u * (path[k + 1][0] - path[k][0]));
            const Y = w.toY(path[k][1] + u * (path[k + 1][1] - path[k][1]));
            ctx.beginPath();
            ctx.arc(X, Y, 1.6, 0, Math.PI * 2);
            ctx.fill();
            break;
          }
          d -= L;
        }
      }
      // Outlet stream
      ctx.strokeStyle = FCOLORS.jet;
      ctx.lineWidth = tubeW * 0.8;
      ctx.beginPath();
      ctx.moveTo(w.toX(xout), w.toY(s.zOut));
      ctx.lineTo(w.toX(xout), w.toY(groundY));
      ctx.stroke();
    }
    if (st) {
      label(ctx, `p_crest = ${(st.pCrest / 1000).toFixed(1)} kPa abs`, w.toX(xout) + 10, w.toY(s.zCrest) + 2, st.pCrest < 30000 ? '#fb7185' : '#e2e8f0', 'left', `11px ${FONT_MONO}`);
    }
    if (st) drawSiphonPressurePanel(ctx, w, width, inp, floorY, groundY, yMax);
    label(ctx, `Δz = ${(inp.h - s.zOut).toFixed(2)} m`, w.toX(xout) + 10, w.toY((inp.h + s.zOut) / 2), '#94a3b8', 'left', `10px ${FONT_MONO}`);
  }
  label(ctx, `h = ${inp.h.toFixed(3)} m`, x0 + 6, ySurf - 9, '#7dd3fc', 'left', `11px ${FONT_MONO}`);
}

/** Absolute pressure along both legs of the siphon, on the same height scale as the drawing. */
function drawSiphonPressurePanel(
  ctx: CanvasRenderingContext2D,
  w: World,
  width: number,
  inp: TankDrawInput,
  floorY: number,
  groundY: number,
  yMax: number,
) {
  const s = inp.siphon;
  const st = inp.sState;
  if (!st) return;
  const x0 = width * 0.56;
  const x1 = width - 36;
  const pMax = 120;
  const toPx = (pk: number) => x0 + (Math.max(0, Math.min(pMax, pk)) / pMax) * (x1 - x0);
  const yTop = w.toY(yMax - 0.1);
  const yBot = w.toY(groundY);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, yTop);
  ctx.lineTo(x0, yBot);
  ctx.lineTo(x1, yBot);
  ctx.stroke();
  for (let pk = 0; pk <= pMax; pk += 20) {
    label(ctx, `${pk}`, toPx(pk), yBot + 12, '#64748b', 'center', `9px ${FONT_MONO}`);
  }
  label(ctx, 'absolute pressure in the tube (kPa)', (x0 + x1) / 2, yBot + 26, '#94a3b8', 'center', `10px ${FONT_SANS}`);
  // Atmospheric and vapour pressure references
  const ref = (pk: number, color: string, text: string) => {
    ctx.strokeStyle = color;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(toPx(pk), yTop);
    ctx.lineTo(toPx(pk), yBot);
    ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, text, toPx(pk) + 4, yTop + 8, color, 'left', `10px ${FONT_SANS}`);
  };
  ref(P_ATM / 1000, 'rgba(148, 163, 184, 0.6)', 'p_atm');
  ref(P_VAPOR_WATER / 1000, '#fb7185', 'p_vapour');
  const rho = RHO_WATER;
  const v = st.broken ? 0 : st.v;
  const dyn = 0.5 * rho * v * v;
  // Rising leg (from the inlet up to the crest) and falling leg (crest down to the outlet)
  // Losses on the rising leg grow from the entrance value to whatever brings it to p_crest
  const lossIn = dyn * (1 + (st.kTotal > 0 ? SIPHON_K_ENTRANCE : 0));
  const lossCrest = P_ATM - rho * G * (s.zCrest - inp.h) - st.pCrest;
  const up = (z: number) =>
    (P_ATM - rho * G * (z - inp.h) - (lossIn + ((lossCrest - lossIn) * (z - s.zIn)) / Math.max(1e-9, s.zCrest - s.zIn))) / 1000;
  // Constant speed on the falling leg: pressure is linear in z, from p_crest at the top to
  // atmospheric at the open outlet
  const down = (z: number) => (P_ATM + ((st.pCrest - P_ATM) * (z - s.zOut)) / Math.max(1e-9, s.zCrest - s.zOut)) / 1000;
  const leg = (f: (z: number) => number, za: number, zb: number, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const z = za + ((zb - za) * i) / 40;
      const X = toPx(f(z));
      const Y = w.toY(floorY + z);
      if (i === 0) ctx.moveTo(X, Y);
      else ctx.lineTo(X, Y);
    }
    ctx.stroke();
  };
  const drainedToInlet = inp.h <= s.zIn + 1e-6;
  if (st.broken) {
    label(ctx, 'columns fall back: no flow (vapour lock)', (x0 + x1) / 2, w.toY(floorY + s.zCrest) + 20, '#fb7185', 'center', `10px ${FONT_SANS}`);
  } else if (st.v > 0) {
    leg(up, s.zIn, s.zCrest, '#38bdf8');
    leg(down, s.zCrest, s.zOut, '#a78bfa');
    const zu = s.zIn + 0.3 * (s.zCrest - s.zIn);
    const zd = s.zOut + 0.55 * (s.zCrest - s.zOut);
    label(ctx, 'rising leg', toPx(up(zu)) + 8, w.toY(floorY + zu), '#38bdf8', 'left', `10px ${FONT_SANS}`);
    label(ctx, 'falling leg', toPx(down(zd)) - 8, w.toY(floorY + zd), '#a78bfa', 'right', `10px ${FONT_SANS}`);
    if (st.kTotal === 0) {
      label(ctx, 'ideal: both legs follow p = p_atm − ρg(z − z_out)', (x0 + x1) / 2, yBot - 14, '#94a3b8', 'center', `10px ${FONT_SANS}`);
    }
  } else if (drainedToInlet) {
    label(ctx, 'air entered inlet — tube emptied (p = p_atm)', (x0 + x1) / 2, (yTop + yBot) / 2, '#94a3b8', 'center', `10px ${FONT_SANS}`);
  } else {
    const hydro = (z: number) => (P_ATM - rho * G * (z - inp.h)) / 1000;
    leg(hydro, s.zIn, s.zCrest, '#38bdf8');
    leg(hydro, s.zCrest, s.zOut, '#a78bfa');
    label(ctx, 'hydrostatic: outlet ≥ surface (no flow)', (x0 + x1) / 2, yBot - 14, '#94a3b8', 'center', `10px ${FONT_SANS}`);
  }
  // Crest limit: where the rising leg would reach vapour pressure
  const yLim = floorY + st.maxCrest;
  if (!drainedToInlet && yLim < yMax) {
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.6)';
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w.toX(-0.2), w.toY(yLim));
    ctx.lineTo(x1, w.toY(yLim));
    ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, `crest limit ${st.maxCrest.toFixed(2)} m above the floor`, toPx(12), w.toY(yLim) + 10, '#fb7185', 'left', `10px ${FONT_SANS}`);
  }
}

// ---------------------------------------------------------------------------
// Scenario 3: viscous pipe flow (Reynolds' experiment)
// ---------------------------------------------------------------------------

export interface ViscousDrawInput {
  params: PipeFlowParams;
  res: PipeFlowResult;
  /** Dye particles: x ∈ [0, 1] along the pipe and r ∈ [−1, 1], interleaved */
  dye: Float32Array;
  dyeCount: number;
}

export function viscousLayout(width: number, height: number) {
  const x0 = 70;
  const x1 = width - 30;
  const R = Math.min(125, height * 0.23);
  const cy = 62 + R;
  return { x0, x1, cy, R };
}

export function drawViscousScene(ctx: CanvasRenderingContext2D, width: number, height: number, inp: ViscousDrawInput) {
  background(ctx, width, height);
  const { res } = inp;
  const { x0, x1, cy, R } = viscousLayout(width, height);

  // Water/fluid body
  ctx.fillStyle = 'rgba(56, 189, 248, 0.10)';
  ctx.fillRect(x0, cy - R, x1 - x0, 2 * R);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x0, cy - R);
  ctx.lineTo(x1, cy - R);
  ctx.moveTo(x0, cy + R);
  ctx.lineTo(x1, cy + R);
  ctx.stroke();
  // Dye needle
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x0 - 40, cy - R - 30);
  ctx.lineTo(x0 - 6, cy - R - 30);
  ctx.lineTo(x0 - 6, cy);
  ctx.lineTo(x0 + 6, cy);
  ctx.stroke();
  label(ctx, 'dye', x0 - 40, cy - R - 40, FCOLORS.dye, 'left', `10px ${FONT_SANS}`);

  // Dye particles
  ctx.fillStyle = 'rgba(251, 113, 133, 0.55)';
  for (let k = 0; k < inp.dyeCount; k++) {
    const x = inp.dye[2 * k];
    const r = inp.dye[2 * k + 1];
    ctx.fillRect(x0 + x * (x1 - x0) - 1, cy - r * R - 1, 2, 2);
  }

  // Mean velocity profile at a station
  const xs = x0 + 0.78 * (x1 - x0);
  const maxLen = Math.min(120, (x1 - xs) - 8);
  // Same mean speed V for both shapes: scale arrows to the laminar peak 2V so the blunter
  // turbulent profile is visibly lower in the middle and steeper at the wall
  const uMax = Math.max(2, res.uMaxOverV);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.6)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(xs, cy - R);
  ctx.lineTo(xs, cy + R);
  ctx.stroke();
  ctx.strokeStyle = '#38bdf8';
  ctx.fillStyle = '#38bdf8';
  for (let j = -8; j <= 8; j++) {
    const rr = j / 8.6;
    const L = (profileShape(res.regime, res.n, rr) / uMax) * maxLen;
    const Y = cy - rr * R;
    if (L < 2) continue;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(xs, Y);
    ctx.lineTo(xs + L - 4, Y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(xs + L, Y);
    ctx.lineTo(xs + L - 5, Y - 3);
    ctx.lineTo(xs + L - 5, Y + 3);
    ctx.closePath();
    ctx.fill();
  }
  // Envelope, with the laminar parabola for comparison
  const env = (regime: 'laminar' | 'turbulent', color: string, dashed: boolean) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    if (dashed) ctx.setLineDash([4, 4]);
    ctx.beginPath();
    for (let i = 0; i <= 80; i++) {
      const rr = -1 + (2 * i) / 80;
      const L = (profileShape(regime, res.n, rr) / uMax) * maxLen;
      const X = xs + L;
      const Y = cy - rr * R;
      if (i === 0) ctx.moveTo(X, Y);
      else ctx.lineTo(X, Y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  };
  if (res.regime !== 'laminar') env('laminar', 'rgba(52, 211, 153, 0.6)', true);
  env(res.regime === 'laminar' ? 'laminar' : 'turbulent', '#e0f2fe', false);
  label(ctx, res.regime === 'laminar' ? 'parabola: u_max = 2V' : `power law n = ${res.n.toFixed(1)} (dashed: laminar)`, xs, cy + R + 14, '#94a3b8', 'center', `10px ${FONT_SANS}`);

  // End view: speed over the cross-section
  const dR = Math.min(48, (height - 60 - (cy + R)) / 2 - 18);
  if (dR > 16) {
    const dx = x0 + dR + 6;
    const dy = cy + R + 26 + dR;
    for (let k = 24; k >= 1; k--) {
      const rr = k / 24;
      const u = profileShape(res.regime, res.n, rr - 0.5 / 24) / uMax;
      const c = Math.round(40 + 200 * u);
      ctx.fillStyle = `rgb(${Math.round(20 + 36 * u)}, ${Math.round(60 + 129 * u)}, ${c})`;
      ctx.beginPath();
      ctx.arc(dx, dy, rr * dR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(dx, dy, dR, 0, Math.PI * 2);
    ctx.stroke();
    label(ctx, 'end view: speed (bright = fast)', dx + dR + 12, dy - 10, '#94a3b8', 'left', `10px ${FONT_SANS}`);
    label(
      ctx,
      res.regime === 'laminar'
        ? 'viscous layers slide over each other; the wall holds the fluid still'
        : 'eddies mix fast fluid toward the wall: flat core, thin steep wall layer',
      dx + dR + 12,
      dy + 8,
      '#64748b',
      'left',
      `10px ${FONT_SANS}`,
    );
  }

  // Reynolds-number bar
  const by = height - 46;
  const bx0 = 70;
  const bx1 = width - 30;
  const lg = (re: number) => bx0 + (Math.log10(Math.max(1, re)) / 8) * (bx1 - bx0);
  ctx.fillStyle = 'rgba(52, 211, 153, 0.35)';
  ctx.fillRect(bx0, by, lg(RE_LAMINAR_MAX) - bx0, 12);
  ctx.fillStyle = 'rgba(245, 158, 11, 0.4)';
  ctx.fillRect(lg(RE_LAMINAR_MAX), by, lg(RE_TURBULENT_MIN) - lg(RE_LAMINAR_MAX), 12);
  ctx.fillStyle = 'rgba(251, 113, 133, 0.35)';
  ctx.fillRect(lg(RE_TURBULENT_MIN), by, bx1 - lg(RE_TURBULENT_MIN), 12);
  for (let e = 0; e <= 8; e++) {
    label(ctx, e === 0 ? '1' : `10${'⁰¹²³⁴⁵⁶⁷⁸'[e]}`, lg(Math.pow(10, e)), by + 24, '#64748b', 'center', `9px ${FONT_MONO}`);
  }
  label(ctx, 'laminar', (bx0 + lg(RE_LAMINAR_MAX)) / 2, by - 8, '#34d399', 'center', `10px ${FONT_SANS}`);
  label(ctx, 'turbulent', (lg(RE_TURBULENT_MIN) + bx1) / 2, by - 8, '#fb7185', 'center', `10px ${FONT_SANS}`);
  const X = lg(res.Re);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(X, by - 2);
  ctx.lineTo(X - 6, by - 12);
  ctx.lineTo(X + 6, by - 12);
  ctx.closePath();
  ctx.fill();
  label(ctx, 'Re', bx0 - 10, by + 6, '#94a3b8', 'right', `11px ${FONT_MONO}`);

  const regimeColor = res.regime === 'laminar' ? '#34d399' : res.regime === 'transitional' ? '#f59e0b' : '#fb7185';
  infoBox(ctx, 12, 12, [
    { text: `Re = ρVD/μ = ${res.Re < 100 ? res.Re.toFixed(2) : Math.round(res.Re).toLocaleString('en-US')}`, color: '#e2e8f0' },
    { text: `${res.regime.toUpperCase()}${res.regime === 'transitional' ? ' (intermittent puffs)' : ''}`, color: regimeColor },
  ]);
}
