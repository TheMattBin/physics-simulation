import {
  GM_SUN,
  PLANETS,
  ROUTH_CRITICAL_MU,
  conicPolyline,
  lagrangePoints,
  twoOmega,
  type Cr3bpParticle,
  type HohmannPlan,
  type OrbitElements,
  type PlanetInfo,
  type StateVector,
  type ThreeBodyPresetId,
} from './physics';

const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
const FONT_SANS = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';
const BG = '#060911';

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string,
  head = 6,
  width = 2,
) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 2) return;
  const ux = dx / len;
  const uy = dy / len;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1 - ux * head * 0.6, y1 - uy * head * 0.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - ux * head - uy * head * 0.55, y1 - uy * head + ux * head * 0.55);
  ctx.lineTo(x1 - ux * head + uy * head * 0.55, y1 - uy * head - ux * head * 0.55);
  ctx.closePath();
  ctx.fill();
}

function drawSun(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number) {
  const glow = ctx.createRadialGradient(cx, cy, radius * 0.4, cx, cy, radius * 4);
  glow.addColorStop(0, 'rgba(251, 191, 36, 0.45)');
  glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fcd34d';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function panelFrame(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = '#080d19';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
}

/** World → screen mapping that fits a box [xMin, xMax] × [yMin, yMax] into a pixel rect. */
function fitView(
  rect: { x: number; y: number; w: number; h: number },
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
) {
  const scale = Math.min(rect.w / (xMax - xMin), rect.h / (yMax - yMin));
  const cxW = 0.5 * (xMin + xMax);
  const cyW = 0.5 * (yMin + yMax);
  const cxS = rect.x + rect.w / 2;
  const cyS = rect.y + rect.h / 2;
  return {
    scale,
    toX: (x: number) => cxS + (x - cxW) * scale,
    toY: (y: number) => cyS - (y - cyW) * scale,
  };
}

// ============================================================================
// 1. KEPLER ORBITS
// ============================================================================

export interface KeplerDrawState {
  state: StateVector;
  elements: OrbitElements;
  trail: number[];
  sectors: number[][];
  activeSector: number;
  sectorArea: number;
  timeYr: number;
  escaped: boolean;
  viewMaxR: number;
  showSectors: boolean;
  showVectors: boolean;
  arrowTimeYr: number; // the velocity arrow shows the displacement over this time
}

export function drawKeplerCanvas(ctx: CanvasRenderingContext2D, width: number, height: number, k: KeplerDrawState) {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, width, height);

  const splitX = Math.floor(width * 0.6);
  const rect = { x: 14, y: 40, w: splitX - 28, h: height - 54 };
  panelFrame(ctx, 8, 8, splitX - 12, height - 16);

  const el = k.elements;
  const conic = conicPolyline(el, GM_SUN, k.viewMaxR, 480);

  // Fit the whole bound orbit (Sun at a focus), or the visible part of an open conic
  let xMin = 0;
  let xMax = 0;
  let yMin = 0;
  let yMax = 0;
  for (let i = 0; i < conic.length; i += 2) {
    xMin = Math.min(xMin, conic[i]);
    xMax = Math.max(xMax, conic[i]);
    yMin = Math.min(yMin, conic[i + 1]);
    yMax = Math.max(yMax, conic[i + 1]);
  }
  const pad = 0.12 * Math.max(xMax - xMin, yMax - yMin, 0.4);
  const view = fitView(rect, xMin - pad, xMax + pad, yMin - pad, yMax + pad);
  const { toX, toY, scale } = view;

  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x - 4, rect.y - 30, rect.w + 8, rect.h + 34);
  ctx.clip();

  // 1 AU reference circle (Earth's orbit) for scale
  const auPx = scale;
  if (auPx > 12 && auPx < 4 * Math.max(rect.w, rect.h)) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.setLineDash([3, 5]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(toX(0), toY(0), auPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.font = `9.5px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.fillText('1 AU', toX(0) + auPx * 0.71 + 3, toY(0) - auPx * 0.71 - 3);
  }

  // Equal-area sectors (Kepler's second law)
  if (k.showSectors) {
    k.sectors.forEach((arc, idx) => {
      const active = idx === k.activeSector;
      ctx.fillStyle = active
        ? 'rgba(52, 211, 153, 0.34)'
        : idx % 2 === 0
          ? 'rgba(52, 211, 153, 0.10)'
          : 'rgba(52, 211, 153, 0.18)';
      ctx.beginPath();
      ctx.moveTo(toX(0), toY(0));
      for (let i = 0; i < arc.length; i += 2) ctx.lineTo(toX(arc[i]), toY(arc[i + 1]));
      ctx.closePath();
      ctx.fill();
      if (active) {
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    });
  }

  // Predicted conic (dashed) and travelled trail
  ctx.strokeStyle = 'rgba(129, 140, 248, 0.45)';
  ctx.setLineDash([5, 5]);
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  for (let i = 0; i < conic.length; i += 2) {
    if (i === 0) ctx.moveTo(toX(conic[i]), toY(conic[i + 1]));
    else ctx.lineTo(toX(conic[i]), toY(conic[i + 1]));
  }
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = '#818cf8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < k.trail.length; i += 2) {
    if (i === 0) ctx.moveTo(toX(k.trail[i]), toY(k.trail[i + 1]));
    else ctx.lineTo(toX(k.trail[i]), toY(k.trail[i + 1]));
  }
  ctx.stroke();

  // Perihelion / aphelion markers along the Runge–Lenz direction
  const omega = Math.atan2(el.ey, el.ex);
  if (el.e > 0.01) {
    const q = el.periapsis;
    drawArrow(ctx, toX(0), toY(0), toX(q * Math.cos(omega)), toY(q * Math.sin(omega)), '#a78bfa', 6, 1.6);
    ctx.fillStyle = '#c4b5fd';
    ctx.font = `600 10px ${FONT_MONO}`;
    // Anchor each label so its text runs from the apsis back toward the Sun (stays on-panel)
    const labelAt = (text: string, x: number, y: number) => {
      const inwardLeft = x > toX(0);
      ctx.textAlign = inwardLeft ? 'right' : 'left';
      ctx.fillText(text, x + (inwardLeft ? -8 : 8), y - 8);
    };
    labelAt(`perihelion q = ${q.toFixed(3)} AU`, toX(q * Math.cos(omega)), toY(q * Math.sin(omega)));
    if (el.bound) {
      const Q = el.apoapsis;
      const ax = toX(-Q * Math.cos(omega));
      const ay = toY(-Q * Math.sin(omega));
      dot(ctx, ax, ay, 3, '#c4b5fd');
      labelAt(`aphelion Q = ${Q.toFixed(3)} AU`, ax, ay);
    }
  }

  drawSun(ctx, toX(0), toY(0), 7);

  // Planet and vectors
  const px = toX(k.state.x);
  const py = toY(k.state.y);
  if (k.showVectors && !k.escaped) {
    // Velocity arrow = distance covered in arrowTimeYr, clamped to a readable length
    const v = Math.hypot(k.state.vx, k.state.vy);
    const vLen = Math.max(16, Math.min(120, v * k.arrowTimeYr * scale));
    drawArrow(ctx, px, py, px + (k.state.vx / v) * vLen, py - (k.state.vy / v) * vLen, '#38bdf8', 7, 2);
    const r = Math.hypot(k.state.x, k.state.y);
    const aMag = GM_SUN / (r * r);
    const aLen = Math.min(90, 26 + 14 * Math.log10(1 + aMag));
    drawArrow(ctx, px, py, px - (k.state.x / r) * aLen, py + (k.state.y / r) * aLen, '#fb7185', 6, 1.8);
  }
  dot(ctx, px, py, 5.5, '#e2e8f0');
  ctx.restore();

  // Header
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  const kindLabel = { circle: 'Circle', ellipse: 'Ellipse', parabola: 'Parabola', hyperbola: 'Hyperbola' }[el.kind];
  ctx.fillText(
    `${kindLabel} · e = ${el.e.toFixed(3)}${el.bound ? ` · a = ${el.a.toFixed(3)} AU · T = ${el.period.toFixed(3)} yr` : ' · unbound (ε ≥ 0)'}`,
    18,
    26,
  );
  ctx.font = `10px ${FONT_MONO}`;
  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'right';
  ctx.fillText(`t = ${k.timeYr.toFixed(3)} yr`, splitX - 14, 26);
  if (k.showSectors && k.sectors.length > 0) {
    ctx.fillStyle = '#6ee7b7';
    ctx.textAlign = 'left';
    ctx.fillText(`each sector: equal Δt, area ${k.sectorArea.toFixed(4)} AU²`, 18, height - 18);
  }
  if (k.showVectors) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#fb7185';
    ctx.fillText('gravity a', splitX - 14, height - 18);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('velocity v', splitX - 14 - ctx.measureText('gravity a').width - 14, height - 18);
  }
  if (k.escaped) {
    ctx.fillStyle = '#fde68a';
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText('Escaped the Sun (ε ≥ 0): press Reset to relaunch', 18, 44);
  }

  drawKeplerThirdLawPanel(ctx, splitX + 4, 8, width - splitX - 12, height - 16, el);
}

function drawKeplerThirdLawPanel(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  w: number,
  h: number,
  el: OrbitElements,
) {
  panelFrame(ctx, x0, y0, w, h);
  const padL = 46;
  const padR = 14;
  const padT = 40;
  const padB = 38;
  const pW = w - padL - padR;
  const pH = h - padT - padB;
  const lxMin = Math.log10(0.2);
  const lxMax = Math.log10(40);
  const lyMin = Math.log10(0.05);
  const lyMax = Math.log10(300);
  const toX = (a: number) => x0 + padL + ((Math.log10(a) - lxMin) / (lxMax - lxMin)) * pW;
  const toY = (t: number) => y0 + padT + pH - ((Math.log10(t) - lyMin) / (lyMax - lyMin)) * pH;

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText("Kepler's Third Law: T² = a³", x0 + 12, y0 + 20);
  ctx.fillStyle = '#64748b';
  ctx.font = `9.5px ${FONT_MONO}`;
  ctx.fillText('log–log · AU and years · real planet data', x0 + 12, y0 + 32);

  // Grid & ticks
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#64748b';
  ctx.font = `9.5px ${FONT_MONO}`;
  for (const a of [0.3, 1, 3, 10, 30]) {
    const x = toX(a);
    ctx.beginPath();
    ctx.moveTo(x, y0 + padT);
    ctx.lineTo(x, y0 + padT + pH);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillText(`${a}`, x, y0 + padT + pH + 14);
  }
  for (const t of [0.1, 1, 10, 100]) {
    const y = toY(t);
    ctx.beginPath();
    ctx.moveTo(x0 + padL, y);
    ctx.lineTo(x0 + padL + pW, y);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${t}`, x0 + padL - 6, y + 3);
  }
  ctx.textAlign = 'center';
  ctx.fillText('semi-major axis a (AU)', x0 + padL + pW / 2, y0 + h - 10);
  ctx.save();
  ctx.translate(x0 + 12, y0 + padT + pH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('period T (yr)', 0, 0);
  ctx.restore();

  // T = a^(3/2) line
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.6)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(toX(0.2), toY(Math.pow(0.2, 1.5)));
  ctx.lineTo(toX(40), toY(Math.pow(40, 1.5)));
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = `9.5px ${FONT_MONO}`;
  PLANETS.forEach((p: PlanetInfo) => {
    const x = toX(p.aAU);
    const y = toY(p.periodYr);
    dot(ctx, x, y, 3.6, p.color);
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    ctx.fillText(p.name, x + 6, y + 3);
  });

  if (el.bound && el.a > 0.2 && el.a < 40) {
    const x = toX(el.a);
    const y = toY(el.period);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y - 7);
    ctx.lineTo(x + 7, y);
    ctx.lineTo(x, y + 7);
    ctx.lineTo(x - 7, y);
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'right';
    ctx.fillText('your orbit', x - 10, y - 8);
  }
}

// ============================================================================
// 2. HOHMANN TRANSFER & LAUNCH WINDOWS
// ============================================================================

export interface TransferDrawState {
  plan: HohmannPlan;
  target: PlanetInfo;
  earthAngle: number;
  targetAngle: number;
  craft: StateVector;
  craftTrail: number[];
  phase: 'parked' | 'transfer' | 'arrived';
  missDeg: number | null;
  timeYr: number;
  daysToWindow: number;
  launchAngle: number | null; // Earth's angle at launch, for drawing the flown ellipse
}

export function drawTransferCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  s: TransferDrawState,
) {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, width, height);
  panelFrame(ctx, 8, 8, width - 16, height - 16);

  const rMax = Math.max(s.plan.r1, s.plan.r2) * 1.16;
  const rect = { x: 16, y: 16, w: width - 32, h: height - 32 };
  const { toX, toY, scale } = fitView(rect, -rMax, rMax, -rMax, rMax);
  const cx = toX(0);
  const cy = toY(0);

  // Circular orbits of Earth and the target (in their own colours)
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 5]);
  ctx.globalAlpha = 0.4;
  for (const [r, color] of [
    [s.plan.r1, '#38bdf8'],
    [s.plan.r2, s.target.color],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, r * scale, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);

  // Hohmann ellipse: preview from Earth's current position while parked, else the flown one
  const startAngle = s.phase === 'parked' ? s.earthAngle : (s.launchAngle ?? s.earthAngle);
  const rP = Math.min(s.plan.r1, s.plan.r2);
  const rA = Math.max(s.plan.r1, s.plan.r2);
  const aT = s.plan.aTransfer;
  const e = (rA - rP) / (rA + rP);
  // Periapsis direction: at launch for outward transfers, opposite for inward ones
  const periAngle = s.plan.r2 > s.plan.r1 ? startAngle : startAngle + Math.PI;
  ctx.strokeStyle = s.phase === 'parked' ? 'rgba(52, 211, 153, 0.55)' : 'rgba(52, 211, 153, 0.3)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  for (let i = 0; i <= 180; i++) {
    const nu = (i / 180) * Math.PI; // half ellipse, from launch to arrival
    const nuFromPeri = s.plan.r2 > s.plan.r1 ? nu : nu + Math.PI;
    const r = (aT * (1 - e * e)) / (1 + e * Math.cos(nuFromPeri));
    const ang = periAngle + nuFromPeri;
    const x = toX(r * Math.cos(ang));
    const y = toY(r * Math.sin(ang));
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Phase-angle wedge between Earth and the target while waiting for a window
  if (s.phase === 'parked') {
    const rArc = Math.min(s.plan.r1, s.plan.r2) * scale * 0.45;
    const phase = Math.atan2(Math.sin(s.targetAngle - s.earthAngle), Math.cos(s.targetAngle - s.earthAngle));
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    // Canvas angles run clockwise, so negate
    ctx.arc(cx, cy, rArc, -s.earthAngle, -(s.earthAngle + phase), phase > 0);
    ctx.stroke();
    // Required target position at launch
    const reqAng = s.earthAngle + s.plan.phaseAngleRad;
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.55)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(toX(s.plan.r2 * Math.cos(reqAng)), toY(s.plan.r2 * Math.sin(reqAng)));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(toX(s.plan.r1 * Math.cos(s.earthAngle)), toY(s.plan.r1 * Math.sin(s.earthAngle)));
    ctx.moveTo(cx, cy);
    ctx.lineTo(toX(s.plan.r2 * Math.cos(s.targetAngle)), toY(s.plan.r2 * Math.sin(s.targetAngle)));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.6)';
    ctx.beginPath();
    ctx.arc(toX(s.plan.r2 * Math.cos(reqAng)), toY(s.plan.r2 * Math.sin(reqAng)), 7, 0, Math.PI * 2);
    ctx.stroke();
  }

  drawSun(ctx, cx, cy, 8);

  // Craft trail
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let i = 0; i < s.craftTrail.length; i += 2) {
    const x = toX(s.craftTrail[i]);
    const y = toY(s.craftTrail[i + 1]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Planets
  const ex = toX(s.plan.r1 * Math.cos(s.earthAngle));
  const ey = toY(s.plan.r1 * Math.sin(s.earthAngle));
  dot(ctx, ex, ey, 6, '#38bdf8');
  const tx = toX(s.plan.r2 * Math.cos(s.targetAngle));
  const ty = toY(s.plan.r2 * Math.sin(s.targetAngle));
  dot(ctx, tx, ty, s.target.id === 'jupiter' ? 8 : 6, s.target.color);
  ctx.font = `600 10px ${FONT_MONO}`;
  ctx.fillStyle = '#7dd3fc';
  ctx.textAlign = 'left';
  ctx.fillText('Earth', ex + 9, ey - 8);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(s.target.name, tx + 10, ty - 9);

  // Spacecraft
  if (s.phase !== 'parked') {
    const sx = toX(s.craft.x);
    const sy = toY(s.craft.y);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(sx, sy - 6);
    ctx.lineTo(sx + 5, sy + 4);
    ctx.lineTo(sx - 5, sy + 4);
    ctx.closePath();
    ctx.fill();
  }

  // Status box
  const lines: [string, string][] = [];
  const phaseDeg =
    (Math.atan2(Math.sin(s.targetAngle - s.earthAngle), Math.cos(s.targetAngle - s.earthAngle)) * 180) /
    Math.PI;
  const reqDeg = (s.plan.phaseAngleRad * 180) / Math.PI;
  if (s.phase === 'parked') {
    lines.push(['#c4b5fd', `phase angle φ = ${phaseDeg.toFixed(1)}°  (launch at ${reqDeg.toFixed(1)}°)`]);
    lines.push(['#94a3b8', `next launch window in ${s.daysToWindow.toFixed(0)} days`]);
  } else if (s.phase === 'transfer') {
    lines.push(['#6ee7b7', `coasting on the transfer ellipse (a = ${s.plan.aTransfer.toFixed(3)} AU)`]);
  } else if (s.missDeg !== null) {
    const hit = Math.abs(s.missDeg) < 2;
    lines.push([
      hit ? '#6ee7b7' : '#fda4af',
      hit
        ? `Rendezvous with ${s.target.name}! (offset ${Math.abs(s.missDeg).toFixed(2)}°)`
        : `Missed ${s.target.name} by ${Math.abs(s.missDeg).toFixed(1)}° of orbit`,
    ]);
  }
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.fillText(`Hohmann Transfer: Earth → ${s.target.name}`, 22, 30);
  ctx.font = `10px ${FONT_MONO}`;
  lines.forEach(([color, text], i) => {
    ctx.fillStyle = color;
    ctx.fillText(text, 22, 48 + i * 15);
  });
  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'right';
  ctx.fillText(`t = ${(s.timeYr * 365.25).toFixed(0)} d`, width - 22, 30);
}

// ============================================================================
// 3. CIRCULAR RESTRICTED THREE-BODY PROBLEM
// ============================================================================

export interface ThreeBodyDrawState {
  mu: number;
  particles: Cr3bpParticle[];
  timeRot: number; // global time since release (2π per primary orbit)
  frame: 'rotating' | 'inertial';
  preset: ThreeBodyPresetId;
  showForbidden: boolean;
  jacobiForRegion: number;
}

let zvcCache: {
  key: string;
  canvas: HTMLCanvasElement | null;
} = { key: '', canvas: null };

export const THREE_BODY_VIEW = { xMin: -1.55, xMax: 1.55, yMin: -1.34, yMax: 1.34 };

/** Shade 2Ω < C over the world box [x0, x1] × [y0, y1] (the whole visible plot area). */
function forbiddenRegionImage(
  mu: number,
  C: number,
  w: number,
  h: number,
  box: { x0: number; x1: number; y0: number; y1: number },
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const key = `${mu.toPrecision(6)}|${C.toFixed(6)}|${w}|${h}|${box.x1.toFixed(4)}|${box.y1.toFixed(4)}`;
  if (zvcCache.key === key && zvcCache.canvas) return zvcCache.canvas;
  const gw = Math.max(40, Math.round(w / 2));
  const gh = Math.max(30, Math.round(h / 2));
  const off = zvcCache.canvas ?? document.createElement('canvas');
  off.width = gw;
  off.height = gh;
  const octx = off.getContext('2d');
  if (!octx) return null;
  const img = octx.createImageData(gw, gh);
  for (let j = 0; j < gh; j++) {
    const y = box.y1 - ((j + 0.5) / gh) * (box.y1 - box.y0);
    for (let i = 0; i < gw; i++) {
      const x = box.x0 + ((i + 0.5) / gw) * (box.x1 - box.x0);
      const forbidden = twoOmega(x, y, mu) < C;
      const idx = (j * gw + i) * 4;
      img.data[idx] = 71;
      img.data[idx + 1] = 85;
      img.data[idx + 2] = 105;
      img.data[idx + 3] = forbidden ? 92 : 0;
    }
  }
  octx.putImageData(img, 0, 0);
  zvcCache = { key, canvas: off };
  return off;
}

export function drawThreeBodyCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  s: ThreeBodyDrawState,
) {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, width, height);
  panelFrame(ctx, 8, 8, width - 16, height - 16);

  const { xMin, xMax, yMin, yMax } = THREE_BODY_VIEW;
  const rect = { x: 16, y: 34, w: width - 32, h: height - 50 };
  const { toX, toY, scale } = fitView(rect, xMin, xMax, yMin, yMax);
  const inertial = s.frame === 'inertial';
  const rot = (x: number, y: number, t: number): [number, number] => {
    if (!inertial) return [x, y];
    const c = Math.cos(t);
    const sn = Math.sin(t);
    return [c * x - sn * y, sn * x + c * y];
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();

  // Zero-velocity curves: the region 2Ω < C is forbidden (rotating frame only)
  if (!inertial && s.showForbidden) {
    // The view box is centred on the barycentre; shade the full visible rectangle
    const halfW = rect.w / (2 * scale);
    const halfH = rect.h / (2 * scale);
    const box = { x0: -halfW, x1: halfW, y0: -halfH, y1: halfH };
    const img = forbiddenRegionImage(s.mu, s.jacobiForRegion, Math.round(rect.w), Math.round(rect.h), box);
    if (img) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h);
    }
  }

  // Orbit of the small primary about the barycentre
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.setLineDash([4, 5]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(toX(0), toY(0), (1 - s.mu) * scale, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Lagrange points
  const lp = lagrangePoints(s.mu);
  ctx.font = `600 9.5px ${FONT_MONO}`;
  (['L1', 'L2', 'L3', 'L4', 'L5'] as const).forEach((name) => {
    const [lx, ly] = rot(lp[name][0], lp[name][1], s.timeRot);
    const x = toX(lx);
    const y = toY(ly);
    ctx.strokeStyle = '#a78bfa';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x - 5, y);
    ctx.lineTo(x + 5, y);
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y + 5);
    ctx.stroke();
    ctx.fillStyle = '#c4b5fd';
    ctx.textAlign = 'left';
    ctx.fillText(name, x + 6, y - 6);
  });

  // Trails (rotating coordinates; in the inertial view each point is rotated by its own time)
  const palette = ['#34d399', '#38bdf8', '#a78bfa', '#fbbf24'];
  s.particles.forEach((p, idx) => {
    const color =
      s.preset === 'flyby'
        ? '#38bdf8'
        : s.preset === 'horseshoe'
          ? palette[idx % palette.length]
          : idx === 0
            ? '#6ee7b7'
            : 'rgba(52, 211, 153, 0.55)';
    ctx.strokeStyle = color;
    ctx.globalAlpha = s.preset === 'trojans' || s.preset === 'routh' || s.preset === 'l1-saddle' ? 0.55 : 0.9;
    ctx.lineWidth = idx === 0 ? 1.5 : 1;
    ctx.beginPath();
    for (let i = 0; i < p.trail.length; i += 3) {
      const [x, y] = rot(p.trail[i], p.trail[i + 1], p.trail[i + 2]);
      if (i === 0) ctx.moveTo(toX(x), toY(y));
      else ctx.lineTo(toX(x), toY(y));
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  });

  // Primaries
  const [sx, sy] = rot(-s.mu, 0, s.timeRot);
  drawSun(ctx, toX(sx), toY(sy), 8);
  const [jx, jy] = rot(1 - s.mu, 0, s.timeRot);
  dot(ctx, toX(jx), toY(jy), 5.5 + 3 * Math.min(1, Math.sqrt(s.mu / 0.05)), '#38bdf8');

  // Particles
  s.particles.forEach((p, idx) => {
    if (p.status === 'collided') return;
    const [x, y] = rot(p.x, p.y, p.t);
    const color = s.preset === 'flyby' ? '#f8fafc' : s.preset === 'horseshoe' ? palette[idx % palette.length] : '#6ee7b7';
    dot(ctx, toX(x), toY(y), s.preset === 'flyby' ? 4.5 : idx === 0 ? 3.6 : 2.6, color);
  });
  ctx.restore();

  // Header
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    inertial
      ? 'Inertial frame (barycentric, non-rotating)'
      : 'Rotating frame (co-rotating with the primaries)',
    18,
    26,
  );
  ctx.font = `10px ${FONT_MONO}`;
  ctx.fillStyle = s.mu < ROUTH_CRITICAL_MU ? '#6ee7b7' : '#fda4af';
  ctx.textAlign = 'right';
  ctx.fillText(
    `μ = ${s.mu.toPrecision(3)} · ${(s.timeRot / (2 * Math.PI)).toFixed(1)} orbits`,
    width - 18,
    26,
  );
  if (!inertial && s.showForbidden) {
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    ctx.fillText('shaded: forbidden to every particle, 2Ω < C_min (zero-velocity curves)', 18, height - 14);
  }
}
