import {
  FIBER_CLAD,
  FIBER_LENGTH,
  LAUNCH_BACK,
  LINE_D,
  MATERIALS,
  acceptanceAngle,
  bendGeometry,
  claddingIndex,
  expectedElementEvents,
  imageDistance,
  isMirror,
  mirrorSurfaceX,
  pointAtOpl,
  refractiveIndex,
  wavelengthColor,
  type Bounds,
  type Conjugate,
  type DropRay,
  type ElementInfo,
  type FiberParams,
  type FiberRay,
  type LensAnalysis,
  type MaterialId,
  type PrismGeometry,
  type PrismRay,
  type RayPath,
} from './physics';

export const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
const FONT_SANS = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';
const BG = '#060911';

export const OCOLORS = {
  object: '#34d399',
  image: '#f472b6',
  parallel: '#fb7185',
  centre: '#38bdf8',
  focal: '#f59e0b',
  ray: 'rgba(253, 230, 138, 0.55)',
  wave: 'rgba(226, 232, 240, 0.55)',
  glass: 'rgba(56, 189, 248, 0.13)',
  glassEdge: 'rgba(125, 211, 252, 0.75)',
  axis: 'rgba(148, 163, 184, 0.35)',
  leak: '#fb7185',
  accept: '#34d399',
};

// ---------------------------------------------------------------------------
// View transform (uniform scale, world y up)
// ---------------------------------------------------------------------------

export interface View {
  scale: number;
  toX: (x: number) => number;
  toY: (y: number) => number;
  fromX: (px: number) => number;
  fromY: (py: number) => number;
}

export function fitView(
  x0: number,
  y0: number,
  w: number,
  h: number,
  b: Bounds,
): View {
  const scale = Math.min(w / (b.xMax - b.xMin), h / (b.yMax - b.yMin));
  const cx = x0 + w / 2;
  const cy = y0 + h / 2;
  const mx = (b.xMin + b.xMax) / 2;
  const my = (b.yMin + b.yMax) / 2;
  return {
    scale,
    toX: (x) => cx + (x - mx) * scale,
    toY: (y) => cy - (y - my) * scale,
    fromX: (px) => mx + (px - cx) / scale,
    fromY: (py) => my - (py - cy) / scale,
  };
}

function background(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);
}

function grid(ctx: CanvasRenderingContext2D, v: View, b: Bounds, step: number, w: number, h: number) {
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = Math.ceil(b.xMin / step) * step; x <= b.xMax; x += step) {
    const X = Math.round(v.toX(x)) + 0.5;
    ctx.moveTo(X, 0);
    ctx.lineTo(X, h);
  }
  for (let y = Math.ceil(b.yMin / step) * step; y <= b.yMax; y += step) {
    const Y = Math.round(v.toY(y)) + 0.5;
    ctx.moveTo(0, Y);
    ctx.lineTo(w, Y);
  }
  ctx.stroke();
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
  dashed = false,
) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const ux = dx / len;
  const uy = dy / len;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  if (dashed) ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1 - ux * head * 0.7, y1 - uy * head * 0.7);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - ux * head - uy * head * 0.5, y1 - uy * head + ux * head * 0.5);
  ctx.lineTo(x1 - ux * head + uy * head * 0.5, y1 - uy * head - ux * head * 0.5);
  ctx.closePath();
  if (dashed) ctx.stroke();
  else ctx.fill();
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

function infoBox(ctx: CanvasRenderingContext2D, x: number, y: number, lines: { text: string; color: string }[]) {
  ctx.font = `11px ${FONT_MONO}`;
  const w = Math.max(...lines.map((l) => ctx.measureText(l.text).width)) + 20;
  const h = lines.length * 16 + 10;
  ctx.fillStyle = 'rgba(8, 13, 25, 0.86)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6);
  ctx.fill();
  ctx.stroke();
  lines.forEach((l, i) => label(ctx, l.text, x + 10, y + 13 + i * 16, l.color, 'left', `11px ${FONT_MONO}`));
}

/** Stroke a traced ray, segment by segment, with alpha following its intensity. */
function strokePath(
  ctx: CanvasRenderingContext2D,
  v: View,
  path: RayPath,
  color: (alpha: number) => string,
  width: number,
  baseAlpha = 1,
) {
  const p = path.pts;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  for (let i = 0; i < path.nSeg.length; i++) {
    const a = baseAlpha * Math.max(0.08, Math.min(1, Math.sqrt(path.inten[i])));
    ctx.strokeStyle = color(a);
    ctx.beginPath();
    ctx.moveTo(v.toX(p[2 * i]), v.toY(p[2 * i + 1]));
    ctx.lineTo(v.toX(p[2 * i + 2]), v.toY(p[2 * i + 3]));
    ctx.stroke();
  }
}

/**
 * Crest positions along a ray: points where the optical path equals phase + kΛ.
 * Returns a map from the crest index k to the world point.
 */
function crests(path: RayPath, phase: number, spacing: number): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  const p = path.pts;
  for (let i = 0; i < path.nSeg.length; i++) {
    const n = path.nSeg[i];
    const x0 = p[2 * i];
    const y0 = p[2 * i + 1];
    const x1 = p[2 * i + 2];
    const y1 = p[2 * i + 3];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len <= 0) continue;
    const o0 = path.opl[i];
    const o1 = o0 + n * len;
    for (let k = Math.ceil((o0 - phase) / spacing); k * spacing + phase <= o1; k++) {
      const u = (k * spacing + phase - o0) / (n * len);
      if (u < 0 || u > 1) continue;
      if (!out.has(k)) out.set(k, [x0 + u * (x1 - x0), y0 + u * (y1 - y0)]);
    }
  }
  return out;
}

/** Denser media get a stronger blue tint (air is almost clear). */
function glassTint(n: number, alpha = 1): string {
  const t = Math.max(0, Math.min(1, (n - 1) / 1.5));
  return `rgba(56, 189, 248, ${(0.025 + 0.3 * t) * alpha})`;
}

// ---------------------------------------------------------------------------
// Scenario 1: lenses & mirrors
// ---------------------------------------------------------------------------

export interface LensDrawInput {
  an: LensAnalysis;
  white: boolean;
  showPrincipal: boolean;
  showWavefronts: boolean;
  phase: number;
  hoverObject: boolean;
}

export const LENS_WAVE_SPACING = 3.2; // cm of optical path between drawn wavefronts

export function lensView(width: number, height: number, b: Bounds): View {
  return fitView(0, 0, width, height, b);
}

function drawElement(ctx: CanvasRenderingContext2D, v: View, e: ElementInfo, showExtension: boolean, height: number) {
  const s = v.scale;
  if (e.kind === 'ideal-lens') {
    const X = v.toX(e.x);
    const yt = v.toY(e.h);
    const yb = v.toY(-e.h);
    if (showExtension) {
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.16)';
      ctx.setLineDash([3, 5]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(X, 0);
      ctx.lineTo(X, height);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const bulge = Math.min(10, 0.6 * s);
    ctx.fillStyle = OCOLORS.glass;
    ctx.beginPath();
    if (e.fD > 0) {
      ctx.moveTo(X, yt);
      ctx.quadraticCurveTo(X + bulge * 2, (yt + yb) / 2, X, yb);
      ctx.quadraticCurveTo(X - bulge * 2, (yt + yb) / 2, X, yt);
    } else {
      ctx.moveTo(X - bulge, yt);
      ctx.lineTo(X + bulge, yt);
      ctx.quadraticCurveTo(X, (yt + yb) / 2, X + bulge, yb);
      ctx.lineTo(X - bulge, yb);
      ctx.quadraticCurveTo(X, (yt + yb) / 2, X - bulge, yt);
    }
    ctx.fill();
    ctx.strokeStyle = OCOLORS.glassEdge;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(X, yt);
    ctx.lineTo(X, yb);
    ctx.stroke();
    const tip = 7;
    const dir = e.fD > 0 ? -1 : 1;
    ctx.beginPath();
    ctx.moveTo(X - tip, yt - dir * tip);
    ctx.lineTo(X, yt);
    ctx.lineTo(X + tip, yt - dir * tip);
    ctx.moveTo(X - tip, yb + dir * tip);
    ctx.lineTo(X, yb);
    ctx.lineTo(X + tip, yb + dir * tip);
    ctx.stroke();
    return;
  }
  if (e.kind === 'real-lens' && e.lens) {
    const d = e.lens;
    const pts: [number, number][] = [];
    const N = 40;
    const alpha = Math.asin(d.h / d.R);
    const xv1 = d.xc - d.t / 2;
    const xv2 = d.xc + d.t / 2;
    for (let i = 0; i <= N; i++) {
      const a = -alpha + (2 * alpha * i) / N;
      const y = d.R * Math.sin(a);
      const sag = d.R - d.R * Math.cos(a);
      pts.push([d.converging ? xv1 + sag : xv1 - sag, y]);
    }
    for (let i = N; i >= 0; i--) {
      const a = -alpha + (2 * alpha * i) / N;
      const y = d.R * Math.sin(a);
      const sag = d.R - d.R * Math.cos(a);
      pts.push([d.converging ? xv2 - sag : xv2 + sag, y]);
    }
    const grad = ctx.createLinearGradient(v.toX(d.xc), v.toY(d.h), v.toX(d.xc), v.toY(-d.h));
    grad.addColorStop(0, 'rgba(56, 189, 248, 0.10)');
    grad.addColorStop(0.5, 'rgba(56, 189, 248, 0.24)');
    grad.addColorStop(1, 'rgba(56, 189, 248, 0.10)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(v.toX(x), v.toY(y)) : ctx.lineTo(v.toX(x), v.toY(y))));
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = OCOLORS.glassEdge;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Mount
    ctx.fillStyle = '#1e293b';
    const mw = Math.max(4, 0.5 * s);
    ctx.fillRect(v.toX(d.xc) - mw / 2, v.toY(d.h) - 14, mw, 14);
    ctx.fillRect(v.toX(d.xc) - mw / 2, v.toY(-d.h), mw, 14);
    return;
  }
  // Mirrors
  const concave = e.fD > 0;
  const surfX = (y: number) => {
    if (e.mirror) return mirrorSurfaceX(e.mirror, y);
    return e.x;
  };
  const N = 48;
  ctx.beginPath();
  for (let i = 0; i <= N; i++) {
    const y = -e.h + (2 * e.h * i) / N;
    const X = v.toX(surfX(y));
    const Y = v.toY(y);
    if (i === 0) ctx.moveTo(X, Y);
    else ctx.lineTo(X, Y);
  }
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 3;
  ctx.stroke();
  // Hatching behind the reflecting face
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= 14; i++) {
    const y = -e.h + (2 * e.h * i) / 14;
    const X = v.toX(surfX(y)) + 2;
    const Y = v.toY(y);
    ctx.moveTo(X, Y);
    ctx.lineTo(X + 7, Y + 7);
  }
  ctx.stroke();
  if (e.kind === 'ideal-mirror') {
    // Hooks show the curvature sense of the ideal (vertex-plane) mirror
    const X = v.toX(e.x);
    const hook = concave ? -8 : 8;
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(X, v.toY(e.h));
    ctx.lineTo(X + hook, v.toY(e.h) - 6);
    ctx.moveTo(X, v.toY(-e.h));
    ctx.lineTo(X + hook, v.toY(-e.h) + 6);
    ctx.stroke();
    if (showExtension) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.14)';
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.moveTo(X, 0);
      ctx.lineTo(X, height);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

function focalMarks(ctx: CanvasRenderingContext2D, v: View, an: LensAnalysis) {
  const yA = v.toY(0);
  const placed: number[] = [];
  const mark = (x: number, text: string, color: string) => {
    const X = v.toX(x);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(X, yA, 3.2, 0, Math.PI * 2);
    ctx.fill();
    // Stack labels of coincident points (e.g. F₁′ = F₂ in an afocal telescope)
    const stack = placed.filter((px) => Math.abs(px - X) < 22).length;
    placed.push(X);
    label(ctx, text, X, yA + 13 + 12 * stack, color, 'center', `10px ${FONT_MONO}`);
  };
  const b = an.layout.view;
  const inView = (x: number) => x > b.xMin + 1 && x < b.xMax - 1;
  an.elements.forEach((e, i) => {
    const f = e.fD;
    const sub = an.elements.length > 1 ? `${i + 1}` : '';
    if (e.kind === 'ideal-mirror' || e.kind === 'real-mirror') {
      if (inView(e.x - f)) mark(e.x - f, 'F', '#fbbf24');
      if (inView(e.x - 2 * f)) mark(e.x - 2 * f, 'C', '#94a3b8');
    } else {
      if (inView(e.x - f)) mark(e.x - f, `F${sub}`, '#fbbf24');
      if (inView(e.x + f)) mark(e.x + f, `F${sub}′`, '#fbbf24');
      if (an.elements.length === 1) {
        if (inView(e.x - 2 * f)) mark(e.x - 2 * f, '2F', '#64748b');
        if (inView(e.x + 2 * f)) mark(e.x + 2 * f, '2F′', '#64748b');
      }
    }
  });
}

function imageArrow(
  ctx: CanvasRenderingContext2D,
  v: View,
  c: Conjugate,
  virtual: boolean,
  color: string,
  text: string,
  b: Bounds,
) {
  if (c.inf) return;
  if (c.x < b.xMin || c.x > b.xMax) {
    const atRight = c.x > b.xMax;
    const X = atRight ? v.toX(b.xMax) - 12 : v.toX(b.xMin) + 12;
    const Y = v.toY(0) - 18;
    label(ctx, atRight ? `${text} off-screen →` : `← ${text} off-screen`, X, Y, color, atRight ? 'right' : 'left', `10px ${FONT_SANS}`);
    return;
  }
  const X = v.toX(c.x);
  arrow(ctx, X, v.toY(0), X, v.toY(c.y), color, 2.4, 9, virtual);
  label(ctx, `${text}${virtual ? ' (virtual)' : ''}`, X + 6, v.toY(c.y) + (c.y >= 0 ? -10 : 12), color, 'left', `10px ${FONT_SANS}`);
}

/** Dashed back-extension of a ray's final segment, to show where a virtual image appears to be. */
function backExtension(ctx: CanvasRenderingContext2D, v: View, path: RayPath, xTarget: number, color: string) {
  const k = path.pts.length / 2 - 2;
  if (k < 0 || Math.abs(path.dirX) < 1e-6) return;
  const px = path.pts[2 * k];
  const py = path.pts[2 * k + 1];
  const s = (xTarget - px) / path.dirX;
  if (s > 0) return;
  ctx.strokeStyle = color;
  ctx.setLineDash([3, 4]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(v.toX(px), v.toY(py));
  ctx.lineTo(v.toX(px + s * path.dirX), v.toY(py + s * path.dirY));
  ctx.stroke();
  ctx.setLineDash([]);
}

export function drawLensScene(ctx: CanvasRenderingContext2D, width: number, height: number, inp: LensDrawInput) {
  const { an } = inp;
  const b = an.layout.view;
  const v = lensView(width, height, b);
  background(ctx, width, height);
  grid(ctx, v, b, 5, width, height);
  const p = an.params;

  // Optical axis
  ctx.strokeStyle = OCOLORS.axis;
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, v.toY(0));
  ctx.lineTo(width, v.toY(0));
  ctx.stroke();
  ctx.setLineDash([]);

  const usesExtension = inp.showPrincipal && an.principal.some((r) => {
    const yy = r.path.pts[3];
    return Math.abs(yy) > an.elements[0].h;
  });
  an.elements.forEach((e) => drawElement(ctx, v, e, usesExtension, height));
  focalMarks(ctx, v, an);

  const finalPred = an.predicted[an.predicted.length - 1];
  const dFocus = an.focus.find((f) => f.lambda === LINE_D)?.result ?? null;
  const predVirtual = !finalPred.inf && imageDistance(p, an.layout, finalPred) < 0;
  const expEv = expectedElementEvents(an.elements);
  const expDirX = isMirror(p.element) ? -1 : 1;

  // Ray fans
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const fan of an.fans) {
    const col = inp.white
      ? (a: number) => wavelengthColor(fan.lambda, 0.5 * a)
      : (a: number) => `rgba(253, 230, 138, ${0.5 * a})`;
    for (const r of fan.rays) strokePath(ctx, v, r.path, col, 1.1);
  }
  ctx.restore();

  // Virtual image construction lines
  if (dFocus && dFocus.virtual && !dFocus.atInfinity) {
    const fan = an.fans.find((f) => f.lambda === LINE_D);
    if (fan) {
      fan.rays.forEach((r, i) => {
        if (i % 4 === 0 && r.path.end === 'escaped' && r.path.events === expEv && r.path.dirX * expDirX > 0) {
          backExtension(ctx, v, r.path, dFocus.x, 'rgba(253, 230, 138, 0.35)');
        }
      });
    }
  }

  // Wavefronts (d-line fan)
  if (inp.showWavefronts) {
    const fan = an.fans.find((f) => f.lambda === LINE_D) ?? an.fans[0];
    const cs = fan.rays.map((r) => crests(r.path, inp.phase, LENS_WAVE_SPACING));
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.32)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let i = 0; i + 1 < cs.length; i++) {
      for (const [k, a] of cs[i]) {
        const bpt = cs[i + 1].get(k);
        if (!bpt) continue;
        // Skip spans that straddle a focus (wavefront has collapsed and re-expanded)
        if (Math.hypot(a[0] - bpt[0], a[1] - bpt[1]) * v.scale > 40) continue;
        ctx.moveTo(v.toX(a[0]), v.toY(a[1]));
        ctx.lineTo(v.toX(bpt[0]), v.toY(bpt[1]));
      }
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(241, 245, 249, 0.6)';
    for (const m of cs) {
      for (const [, pt] of m) {
        ctx.beginPath();
        ctx.arc(v.toX(pt[0]), v.toY(pt[1]), 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Principal rays
  if (inp.showPrincipal) {
    const colors = { parallel: OCOLORS.parallel, centre: OCOLORS.centre, focal: OCOLORS.focal };
    const hex = (c: string, a: number) => {
      const n = parseInt(c.slice(1), 16);
      return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
    };
    for (const pr of an.principal) {
      const c = colors[pr.id];
      strokePath(ctx, v, pr.path, (a) => hex(c, 0.95 * a), 1.8);
      const tgt = dFocus && dFocus.virtual && !dFocus.atInfinity ? dFocus.x : null;
      if (
        tgt !== null &&
        an.elements.length === 1 &&
        pr.path.end === 'escaped' &&
        pr.path.events === expEv &&
        pr.path.dirX * expDirX > 0
      ) {
        backExtension(ctx, v, pr.path, tgt, hex(c, 0.6));
      }
    }
  }

  // Object (or beam label)
  if (p.source === 'object') {
    const ox = an.layout.x1 - p.objectDist;
    const X = v.toX(ox);
    arrow(ctx, X, v.toY(0), X, v.toY(p.objectHeight), OCOLORS.object, 3, 10);
    ctx.strokeStyle = inp.hoverObject ? '#ffffff' : 'rgba(52, 211, 153, 0.7)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(X, v.toY(p.objectHeight), 7, 0, Math.PI * 2);
    ctx.stroke();
    label(ctx, 'object', X - 8, v.toY(p.objectHeight) + (p.objectHeight >= 0 ? -12 : 12), OCOLORS.object, 'right', `10px ${FONT_SANS}`);
  } else {
    label(ctx, `parallel beam · ${p.beamAngleDeg.toFixed(1)}°`, 10, v.toY(0) - 14, '#fde68a', 'left', `10px ${FONT_SANS}`);
  }

  // Images: intermediate (two-lens) and final, from the thin-lens equation
  if (an.predicted.length > 1) {
    const mid = an.predicted[0];
    const midVirtual = !mid.inf && mid.x < an.layout.x1;
    imageArrow(ctx, v, mid, midVirtual, 'rgba(244, 114, 182, 0.55)', 'intermediate', b);
  }
  imageArrow(ctx, v, finalPred, predVirtual, OCOLORS.image, p.source === 'beam' ? 'focus' : 'image', b);

  // Traced best-focus marker(s)
  for (const f of an.focus) {
    const r = f.result;
    if (!r || r.atInfinity || r.x < b.xMin || r.x > b.xMax || r.y < b.yMin || r.y > b.yMax) continue;
    const X = v.toX(r.x);
    const Y = v.toY(r.y);
    const col = inp.white ? wavelengthColor(f.lambda) : '#ffffff';
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(X, Y, Math.max(3, r.rms * v.scale), 0, Math.PI * 2);
    ctx.moveTo(X - 6, Y);
    ctx.lineTo(X + 6, Y);
    ctx.moveTo(X, Y - 6);
    ctx.lineTo(X, Y + 6);
    ctx.stroke();
  }

  // Thin-lens equation readout
  const lines: { text: string; color: string }[] = [];
  const e0 = an.elements[0];
  const mirror = isMirror(p.element);
  if (p.source === 'object' && an.elements.length === 1) {
    const dO = p.objectDist;
    const dI = finalPred.inf ? Infinity : mirror ? e0.x - finalPred.x : finalPred.x - e0.x;
    lines.push({ text: mirror ? '1/dₒ + 1/dᵢ = 1/f = 2/R' : '1/dₒ + 1/dᵢ = 1/f', color: '#e2e8f0' });
    lines.push({
      text: `1/${dO.toFixed(1)} + 1/${Number.isFinite(dI) ? dI.toFixed(1) : '∞'} = 1/${e0.fD.toFixed(1)}`,
      color: '#fde68a',
    });
    if (!finalPred.inf) {
      const m = finalPred.y / p.objectHeight;
      lines.push({
        text: `m = −dᵢ/dₒ = ${m.toFixed(2)}  (${dI > 0 ? 'real' : 'virtual'}, ${m < 0 ? 'inverted' : 'upright'}, ${Math.abs(m) > 1 ? 'enlarged' : 'diminished'})`,
        color: OCOLORS.image,
      });
    } else lines.push({ text: 'object at F: rays leave parallel (image at ∞)', color: OCOLORS.image });
  } else if (p.source === 'object') {
    const m = finalPred.inf ? NaN : finalPred.y / p.objectHeight;
    lines.push({ text: 'Two thin lenses: image of lens 1 is the object of lens 2', color: '#e2e8f0' });
    lines.push({ text: `total m = m₁·m₂ = ${Number.isFinite(m) ? m.toFixed(2) : '∞'}`, color: OCOLORS.image });
  } else {
    lines.push({ text: `parallel light focuses in the focal plane (f = ${e0.fD.toFixed(1)} cm)`, color: '#e2e8f0' });
  }
  if (p.model !== 'ideal') {
    lines.push({ text: mirror ? `real ${p.model} mirror · exact reflection` : 'real BK7 lens · exact Snell refraction', color: '#7dd3fc' });
  } else lines.push({ text: 'ideal thin element · perfect imaging', color: '#7dd3fc' });
  infoBox(ctx, 10, 10, lines);

  // Legend for principal rays
  if (inp.showPrincipal && an.principal.length > 0) {
    const items = [
      { c: OCOLORS.parallel, t: mirror ? '∥ axis → through F' : '∥ axis → through F′' },
      { c: OCOLORS.centre, t: mirror ? 'through C → back on itself' : 'through centre: undeviated' },
      { c: OCOLORS.focal, t: 'through F → ∥ axis' },
    ];
    items.forEach((it, i) => {
      const y = height - 14 - (items.length - 1 - i) * 15;
      ctx.strokeStyle = it.c;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(width - 196, y);
      ctx.lineTo(width - 178, y);
      ctx.stroke();
      label(ctx, it.t, width - 172, y, '#cbd5e1', 'left', `10px ${FONT_SANS}`);
    });
  }
}

/** Object tip position in pixels (for hit-testing drags). */
export function objectTipPx(width: number, height: number, an: LensAnalysis): [number, number] | null {
  const p = an.params;
  if (p.source !== 'object') return null;
  const v = lensView(width, height, an.layout.view);
  return [v.toX(an.layout.x1 - p.objectDist), v.toY(p.objectHeight)];
}

// ---------------------------------------------------------------------------
// Scenario 2a: flat interface (Snell, Fresnel, TIR, Brewster)
// ---------------------------------------------------------------------------

export type Polarization = 's' | 'p' | 'unpolarized';

export interface InterfaceDrawInput {
  m1: MaterialId;
  m2: MaterialId;
  n1: number;
  n2: number;
  thetaDeg: number;
  thetaTDeg: number | null;
  R: number;
  pol: Polarization;
  lambda: number;
  phase: number;
  hoverLaser: boolean;
}

export function interfaceGeometry(width: number, height: number) {
  const cx = width / 2;
  const cy = height * 0.5;
  const rad = Math.min(width * 0.42, height * 0.44);
  return { cx, cy, rad };
}

function crestBeam(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  n: number,
  oplStart: number,
  phase: number,
  intensity: number,
  color: string,
  crestColor: string,
) {
  const width = 1.2 + 3.2 * Math.sqrt(intensity);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.globalAlpha = 0.2 + 0.8 * Math.sqrt(intensity);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  // Wave crests every Λ/n along the beam (wavelength shrinks in the denser medium)
  const spacing = 26 / n;
  const len = Math.hypot(x1 - x0, y1 - y0);
  const ux = (x1 - x0) / len;
  const uy = (y1 - y0) / len;
  ctx.strokeStyle = crestColor;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  const first = (((phase - oplStart) / n) % spacing + spacing) % spacing;
  for (let s = first; s <= len; s += spacing) {
    const px = x0 + ux * s;
    const py = y0 + uy * s;
    const w = width + 3;
    ctx.moveTo(px - uy * w, py + ux * w);
    ctx.lineTo(px + uy * w, py - ux * w);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function angleArc(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  color: string,
  text: string,
) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.min(a0, a1), Math.max(a0, a1));
  ctx.stroke();
  const am = (a0 + a1) / 2;
  label(ctx, text, cx + (r + 16) * Math.cos(am), cy + (r + 14) * Math.sin(am), color, 'center', `11px ${FONT_MONO}`);
}

export function drawInterfaceScene(ctx: CanvasRenderingContext2D, width: number, height: number, inp: InterfaceDrawInput) {
  background(ctx, width, height);
  const { cx, cy, rad } = interfaceGeometry(width, height);
  // Media
  ctx.fillStyle = glassTint(inp.n1);
  ctx.fillRect(0, 0, width, cy);
  ctx.fillStyle = glassTint(inp.n2);
  ctx.fillRect(0, cy, width, height - cy);
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.6)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, cy);
  ctx.lineTo(width, cy);
  ctx.stroke();
  label(ctx, `${MATERIALS[inp.m1].name}   n₁ = ${inp.n1.toFixed(4)}`, 14, 22, '#cbd5e1', 'left', `12px ${FONT_SANS}`);
  label(ctx, `${MATERIALS[inp.m2].name}   n₂ = ${inp.n2.toFixed(4)}`, 14, height - 20, '#cbd5e1', 'left', `12px ${FONT_SANS}`);

  // Normal
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.setLineDash([6, 5]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx, cy - rad - 10);
  ctx.lineTo(cx, cy + rad + 10);
  ctx.stroke();
  ctx.setLineDash([]);
  label(ctx, 'normal', cx + 5, cy - rad - 4, '#64748b', 'left', `10px ${FONT_SANS}`);

  const th = (inp.thetaDeg * Math.PI) / 180;
  const sx = cx - rad * Math.sin(th);
  const sy = cy - rad * Math.cos(th);
  const rx = cx + rad * Math.sin(th);
  const ry = sy;

  // Critical-angle cone
  if (inp.n1 > inp.n2) {
    const tc = Math.asin(inp.n2 / inp.n1);
    ctx.fillStyle = 'rgba(251, 113, 133, 0.06)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, rad * 1.05, -Math.PI / 2 - tc, -Math.PI / 2 + tc);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.5)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    for (const sgn of [-1, 1]) {
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + sgn * rad * 1.05 * Math.sin(tc), cy - rad * 1.05 * Math.cos(tc));
    }
    ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, `θc = ${((tc * 180) / Math.PI).toFixed(1)}°`, cx + rad * 1.05 * Math.sin(tc) + 6, cy - rad * 1.05 * Math.cos(tc), '#fb7185', 'left', `10px ${FONT_MONO}`);
  }

  const col = wavelengthColor(inp.lambda);
  const crest = 'rgba(255, 255, 255, 0.75)';
  const oplAtHit = inp.n1 * rad;
  crestBeam(ctx, sx, sy, cx, cy, inp.n1, 0, inp.phase, 1, col, crest);
  crestBeam(ctx, cx, cy, rx, ry, inp.n1, oplAtHit, inp.phase, inp.R, col, crest);
  let tx = 0;
  let ty = 0;
  if (inp.thetaTDeg !== null) {
    const tt = (inp.thetaTDeg * Math.PI) / 180;
    tx = cx + rad * Math.sin(tt);
    ty = cy + rad * Math.cos(tt);
    crestBeam(ctx, cx, cy, tx, ty, inp.n2, oplAtHit, inp.phase, 1 - inp.R, col, crest);
  } else {
    // Evanescent field: decays within ~λ of the surface
    const g = ctx.createLinearGradient(0, cy, 0, cy + 26);
    g.addColorStop(0, 'rgba(251, 113, 133, 0.35)');
    g.addColorStop(1, 'rgba(251, 113, 133, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - 90, cy, 180, 26);
    label(ctx, 'Total internal reflection · evanescent wave only', cx + 12, cy + 40, '#fb7185', 'left', `11px ${FONT_SANS}`);
  }

  // Angle arcs
  const up = -Math.PI / 2;
  angleArc(ctx, cx, cy, 54, up - th, up, '#fde68a', `θ₁ ${Math.abs(inp.thetaDeg).toFixed(1)}°`);
  angleArc(ctx, cx, cy, 74, up, up + th, '#94a3b8', `θ₁′`);
  if (inp.thetaTDeg !== null) {
    const tt = (inp.thetaTDeg * Math.PI) / 180;
    angleArc(ctx, cx, cy, 60, Math.PI / 2 - tt, Math.PI / 2, '#7dd3fc', `θ₂ ${Math.abs(inp.thetaTDeg).toFixed(1)}°`);
    // Brewster: reflected ⟂ refracted
    if (Math.abs(inp.n1 - inp.n2) >= 1e-9 && Math.abs(Math.abs(inp.thetaDeg) + Math.abs(inp.thetaTDeg) - 90) < 0.75) {
      label(ctx, 'reflected ⟂ refracted: Brewster angle', rx - 6, ry - 16, '#34d399', 'right', `11px ${FONT_SANS}`);
    }
  }

  // Laser body
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(Math.atan2(cy - sy, cx - sx));
  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = inp.hoverLaser ? '#ffffff' : '#475569';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(-40, -9, 40, 18, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.fillRect(-4, -4, 4, 8);
  // Polarization glyph
  ctx.strokeStyle = '#e2e8f0';
  ctx.fillStyle = '#e2e8f0';
  ctx.lineWidth = 1.3;
  if (inp.pol === 'p' || inp.pol === 'unpolarized') {
    ctx.beginPath();
    ctx.moveTo(-26, -6);
    ctx.lineTo(-26, 6);
    ctx.stroke();
  }
  if (inp.pol === 's' || inp.pol === 'unpolarized') {
    ctx.beginPath();
    ctx.arc(-14, 0, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Scenario 2b: prism dispersion
// ---------------------------------------------------------------------------

export interface PrismDrawInput {
  g: PrismGeometry;
  glass: MaterialId;
  rays: PrismRay[];
  white: boolean;
  phase: number;
  hoverSource: boolean;
  sourcePoint: [number, number];
}

export const PRISM_VIEW: Bounds = { xMin: -27, xMax: 27, yMin: -14, yMax: 14 };
export const PRISM_SCREEN_X = 23;

export function prismView(width: number, height: number): View {
  return fitView(0, 0, width, height, PRISM_VIEW);
}

export function drawPrismScene(ctx: CanvasRenderingContext2D, width: number, height: number, inp: PrismDrawInput) {
  background(ctx, width, height);
  const v = prismView(width, height);
  grid(ctx, v, PRISM_VIEW, 2, width, height);
  const nD = refractiveIndex(inp.glass, LINE_D);
  // Prism body
  ctx.fillStyle = glassTint(nD, 1.4);
  ctx.strokeStyle = OCOLORS.glassEdge;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  inp.g.v.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(v.toX(x), v.toY(y)) : ctx.lineTo(v.toX(x), v.toY(y))));
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  label(ctx, `A = ${inp.g.apexDeg.toFixed(0)}°`, v.toX(inp.g.v[1][0]), v.toY(inp.g.v[1][1]) - 12, '#94a3b8', 'center', `11px ${FONT_MONO}`);

  // Screen
  const SX = v.toX(PRISM_SCREEN_X);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(SX, v.toY(PRISM_VIEW.yMax - 1));
  ctx.lineTo(SX, v.toY(PRISM_VIEW.yMin + 1));
  ctx.stroke();
  label(ctx, 'screen', SX - 6, v.toY(PRISM_VIEW.yMax - 1.6), '#64748b', 'right', `10px ${FONT_SANS}`);

  // Normal at the entry point
  const [ax, ay] = inp.g.aim;
  const [nx, ny] = inp.g.leftNormal;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(v.toX(ax + nx * 5), v.toY(ay + ny * 5));
  ctx.lineTo(v.toX(ax - nx * 4), v.toY(ay - ny * 4));
  ctx.stroke();
  ctx.setLineDash([]);

  // Incoming beam
  const [sxw, syw] = inp.sourcePoint;
  ctx.strokeStyle = inp.white ? 'rgba(255, 255, 255, 0.9)' : wavelengthColor(inp.rays[0]?.path.lambda ?? LINE_D);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(v.toX(sxw), v.toY(syw));
  ctx.lineTo(v.toX(ax), v.toY(ay));
  ctx.stroke();
  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = inp.hoverSource ? '#ffffff' : '#475569';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(v.toX(sxw), v.toY(syw), 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  label(ctx, 'drag the source', v.toX(sxw), v.toY(syw) + 20, '#64748b', 'center', `10px ${FONT_SANS}`);

  // Dispersed rays (additive: overlapping colours recombine toward white)
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const r of inp.rays) {
    const pts = r.path.pts;
    ctx.lineWidth = inp.white ? 1.6 : 2.6;
    for (let i = 1; i < r.path.nSeg.length; i++) {
      let x1 = pts[2 * i + 2];
      let y1 = pts[2 * i + 3];
      const x0 = pts[2 * i];
      const y0 = pts[2 * i + 1];
      // Stop outgoing rays at the screen
      if (x1 > PRISM_SCREEN_X && x0 < PRISM_SCREEN_X) {
        const u = (PRISM_SCREEN_X - x0) / (x1 - x0);
        x1 = PRISM_SCREEN_X;
        y1 = y0 + u * (y1 - y0);
      }
      ctx.strokeStyle = wavelengthColor(r.path.lambda, inp.white ? 0.75 : 0.95);
      ctx.beginPath();
      ctx.moveTo(v.toX(x0), v.toY(y0));
      ctx.lineTo(v.toX(x1), v.toY(y1));
      ctx.stroke();
    }
    // Spectrum spot on the screen
    const last = r.path.pts.length / 2 - 1;
    for (let i = 0; i < last; i++) {
      const x0 = pts[2 * i];
      const x1 = pts[2 * i + 2];
      if (x0 < PRISM_SCREEN_X && x1 >= PRISM_SCREEN_X) {
        const u = (PRISM_SCREEN_X - x0) / (x1 - x0);
        const yS = pts[2 * i + 1] + u * (pts[2 * i + 3] - pts[2 * i + 1]);
        ctx.fillStyle = wavelengthColor(r.path.lambda, 0.9);
        ctx.fillRect(SX - 3, v.toY(yS) - 2.5, 8, 5);
      }
    }
  }
  ctx.restore();

  // Moving crests on the d-line (or mono) ray
  const ref = inp.rays.reduce<PrismRay | null>((best, r) => (!best || Math.abs(r.path.lambda - LINE_D) < Math.abs(best.path.lambda - LINE_D) ? r : best), null);
  if (ref) {
    const cs = crests(ref.path, inp.phase, 1.6);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    for (const [, pt] of cs) {
      if (pt[0] > PRISM_SCREEN_X) continue;
      ctx.beginPath();
      ctx.arc(v.toX(pt[0]), v.toY(pt[1]), 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Deviation arc for the reference ray
  if (ref && ref.deviation !== null) {
    const p = ref.path.pts;
    const ex = p[4];
    const ey = p[5];
    const [dx, dy] = [p[2] - p[0], p[3] - p[1]];
    const dl = Math.hypot(dx, dy);
    const ix = dx / dl;
    const iy = dy / dl;
    // Intersection of the extended incoming ray with the outgoing ray (backwards)
    const ox = ref.path.dirX;
    const oy = ref.path.dirY;
    const den = ix * oy - iy * ox;
    if (Math.abs(den) > 1e-6) {
      const s = ((ex - ax) * oy - (ey - ay) * ox) / den;
      const qx = ax + s * ix;
      const qy = ay + s * iy;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(v.toX(ax), v.toY(ay));
      ctx.lineTo(v.toX(qx + ix * 8), v.toY(qy + iy * 8));
      ctx.moveTo(v.toX(ex), v.toY(ey));
      ctx.lineTo(v.toX(qx), v.toY(qy));
      ctx.stroke();
      ctx.setLineDash([]);
      const aIn = -Math.atan2(iy, ix);
      const aOut = -Math.atan2(oy, ox);
      const r = 4.2 * v.scale;
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(v.toX(qx), v.toY(qy), r, Math.min(aIn, aOut), Math.max(aIn, aOut));
      ctx.stroke();
      const am = (aIn + aOut) / 2;
      label(ctx, `δ = ${((ref.deviation * 180) / Math.PI).toFixed(2)}°`, v.toX(qx) + (r + 34) * Math.cos(am), v.toY(qy) + (r + 12) * Math.sin(am), '#34d399', 'center', `11px ${FONT_MONO}`);
    }
  }
  if (inp.rays.some((r) => r.tir)) {
    label(ctx, 'Total internal reflection at the exit face', width / 2, height - 18, '#fb7185', 'center', `12px ${FONT_SANS}`);
  }
}

// ---------------------------------------------------------------------------
// Scenario 2c: raindrop & rainbow
// ---------------------------------------------------------------------------

export interface DropDrawInput {
  bundle: DropRay[];
  selected: DropRay[];
  b: number;
  k: number;
  rainbowB: number;
  white: boolean;
  phase: number;
  hover: boolean;
}

export const DROP_VIEW: Bounds = { xMin: -3.1, xMax: 3.1, yMin: -2.1, yMax: 2.1 };

export function dropView(width: number, height: number): View {
  return fitView(0, 0, width, height, DROP_VIEW);
}

export function drawDropScene(ctx: CanvasRenderingContext2D, width: number, height: number, inp: DropDrawInput) {
  background(ctx, width, height);
  const v = dropView(width, height);
  // Drop
  const g = ctx.createRadialGradient(v.toX(-0.3), v.toY(0.35), 0.1 * v.scale, v.toX(0), v.toY(0), v.scale);
  g.addColorStop(0, 'rgba(125, 211, 252, 0.22)');
  g.addColorStop(1, 'rgba(56, 189, 248, 0.10)');
  ctx.fillStyle = g;
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.65)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(v.toX(0), v.toY(0), v.scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  label(ctx, 'water drop (n ≈ 1.333)', v.toX(0), v.toY(1) - 12, '#7dd3fc', 'center', `10px ${FONT_SANS}`);
  label(ctx, '☀ sunlight →', 12, 18, '#fde68a', 'left', `12px ${FONT_SANS}`);

  // Bundle (faint), brighter near the rainbow ray where exit directions bunch up
  for (const r of inp.bundle) {
    const near = Math.exp(-Math.pow((r.path.pts[1] - inp.rainbowB) / 0.05, 2));
    strokePath(ctx, v, r.path, (a) => `rgba(253, 230, 138, ${(0.12 + 0.45 * near) * Math.max(0.6, a)})`, 1);
  }

  // Selected ray, split by colour
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const r of inp.selected) {
    const col = inp.white ? (a: number) => wavelengthColor(r.path.lambda, 0.85 * Math.max(0.5, a)) : (a: number) => wavelengthColor(r.path.lambda, Math.max(0.6, a));
    const pts = r.path.pts;
    ctx.lineWidth = 2;
    for (let i = 0; i < r.path.nSeg.length; i++) {
      ctx.strokeStyle = i === 0 ? (inp.white ? 'rgba(255,255,255,0.35)' : col(1)) : col(1);
      ctx.beginPath();
      ctx.moveTo(v.toX(pts[2 * i]), v.toY(pts[2 * i + 1]));
      ctx.lineTo(v.toX(pts[2 * i + 2]), v.toY(pts[2 * i + 3]));
      ctx.stroke();
    }
  }
  ctx.restore();
  const mid = inp.selected[Math.floor(inp.selected.length / 2)];
  if (mid) {
    const cs = crests(mid.path, inp.phase, 0.16);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    for (const [, pt] of cs) {
      ctx.beginPath();
      ctx.arc(v.toX(pt[0]), v.toY(pt[1]), 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    // Angle to the antisolar direction at the exit point
    const p = mid.path.pts;
    const k = p.length / 2 - 2;
    const ex = p[2 * k];
    const ey = p[2 * k + 1];
    const L = 1.6;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(v.toX(ex), v.toY(ey));
    ctx.lineTo(v.toX(ex - L), v.toY(ey));
    ctx.stroke();
    ctx.setLineDash([]);
    const a0 = Math.PI; // screen angle of −x
    const aRay = Math.atan2(-mid.path.dirY, mid.path.dirX);
    const r = 0.75 * v.scale;
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(v.toX(ex), v.toY(ey), r, Math.min(a0, aRay < 0 ? aRay + 2 * Math.PI : aRay), Math.max(a0, aRay < 0 ? aRay + 2 * Math.PI : aRay));
    ctx.stroke();
    label(ctx, `${mid.viewAngleDeg.toFixed(1)}° from antisolar point`, v.toX(ex - L) - 4, v.toY(ey) + (mid.path.dirY < 0 ? 18 : -18), '#34d399', 'left', `11px ${FONT_MONO}`);
  }
  // Entry handle
  const hx = v.toX(DROP_VIEW.xMin) + 16;
  const hy = v.toY(inp.b);
  ctx.strokeStyle = inp.hover ? '#ffffff' : 'rgba(253, 230, 138, 0.8)';
  ctx.fillStyle = '#1e293b';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(hx, hy, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  label(ctx, `b = ${inp.b.toFixed(3)} R`, hx + 14, hy - 12, '#fde68a', 'left', `11px ${FONT_MONO}`);
  label(ctx, inp.k === 1 ? 'primary bow: 1 internal reflection' : 'secondary bow: 2 internal reflections', width - 12, height - 16, '#cbd5e1', 'right', `11px ${FONT_SANS}`);
}

export function dropHandlePx(width: number, height: number, b: number): [number, number] {
  const v = dropView(width, height);
  return [v.toX(DROP_VIEW.xMin) + 16, v.toY(b)];
}

// ---------------------------------------------------------------------------
// Scenario 3: optical fibres
// ---------------------------------------------------------------------------

export interface FiberDrawInput {
  params: FiberParams;
  rays: FiberRay[];
  /** Index of the highlighted (single) ray, or −1 for a full bundle */
  bundle: boolean;
  launchDeg: number;
  /** Optical path travelled since the current burst (or phase of the pulse train) */
  phase: number;
  period: number;
}

function fiberPanelLayout(width: number, height: number, bend: boolean) {
  if (bend) return { main: { x: 0, y: 0, w: width, h: height }, panels: null };
  const mainH = Math.round(height * 0.46);
  return {
    main: { x: 0, y: 0, w: width, h: mainH },
    panels: { y: mainH + 8, h: height - mainH - 16 },
  };
}

function drawStraightFiber(ctx: CanvasRenderingContext2D, v: View, p: FiberParams) {
  const L = FIBER_LENGTH;
  ctx.fillStyle = '#111827';
  ctx.fillRect(v.toX(0), v.toY(FIBER_CLAD + 0.35), (L) * v.scale, (2 * FIBER_CLAD + 0.7) * v.scale);
  ctx.fillStyle = 'rgba(100, 116, 139, 0.28)';
  ctx.fillRect(v.toX(0), v.toY(FIBER_CLAD), L * v.scale, 2 * FIBER_CLAD * v.scale);
  if (p.profile === 'graded') {
    const g = ctx.createLinearGradient(0, v.toY(1), 0, v.toY(-1));
    g.addColorStop(0, 'rgba(56, 189, 248, 0.06)');
    g.addColorStop(0.5, 'rgba(56, 189, 248, 0.32)');
    g.addColorStop(1, 'rgba(56, 189, 248, 0.06)');
    ctx.fillStyle = g;
  } else ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
  ctx.fillRect(v.toX(0), v.toY(1), L * v.scale, 2 * v.scale);
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(v.toX(0), v.toY(1));
  ctx.lineTo(v.toX(L), v.toY(1));
  ctx.moveTo(v.toX(0), v.toY(-1));
  ctx.lineTo(v.toX(L), v.toY(-1));
  ctx.stroke();
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.6)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(v.toX(0), v.toY(FIBER_CLAD));
  ctx.lineTo(v.toX(0), v.toY(-FIBER_CLAD));
  ctx.moveTo(v.toX(L), v.toY(FIBER_CLAD));
  ctx.lineTo(v.toX(L), v.toY(-FIBER_CLAD));
  ctx.stroke();
  label(ctx, p.profile === 'graded' ? 'graded-index core' : 'core', v.toX(L * 0.5), v.toY(1) - 10 - 0.55 * v.scale, '#7dd3fc', 'center', `10px ${FONT_SANS}`);
  label(ctx, 'cladding', v.toX(L * 0.75), v.toY(-FIBER_CLAD) - 0.27 * v.scale, '#94a3b8', 'center', `10px ${FONT_SANS}`);
}

function drawBentFiber(ctx: CanvasRenderingContext2D, v: View, p: FiberParams) {
  const g = bendGeometry(p.bendRadius);
  const R = g.Rb;
  const xr = g.cx + R;
  const yEnd = g.cy - g.straightOut;
  const band = (r0: number, r1: number, fill: string) => {
    ctx.fillStyle = fill;
    // straight in
    ctx.fillRect(v.toX(0), v.toY(r1), g.straightIn * v.scale, (r1 - r0) * v.scale);
    // arc annulus (radii R − r1 … R − r0 measured from the centre line outward = R + r)
    ctx.beginPath();
    ctx.arc(v.toX(g.cx), v.toY(g.cy), (R + r1) * v.scale, -Math.PI / 2, 0);
    ctx.arc(v.toX(g.cx), v.toY(g.cy), (R + r0) * v.scale, 0, -Math.PI / 2, true);
    ctx.closePath();
    ctx.fill();
    // straight down
    ctx.fillRect(v.toX(xr + r0), v.toY(g.cy), (r1 - r0) * v.scale, (g.cy - yEnd) * v.scale);
  };
  band(-FIBER_CLAD, FIBER_CLAD, 'rgba(100, 116, 139, 0.28)');
  band(-1, 1, 'rgba(56, 189, 248, 0.2)');
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
  ctx.lineWidth = 1;
  for (const r of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(v.toX(0), v.toY(r));
    ctx.lineTo(v.toX(g.straightIn), v.toY(r));
    ctx.arc(v.toX(g.cx), v.toY(g.cy), (R + r) * v.scale, -Math.PI / 2, 0);
    ctx.lineTo(v.toX(xr + r), v.toY(yEnd));
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.6)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(v.toX(0), v.toY(FIBER_CLAD));
  ctx.lineTo(v.toX(0), v.toY(-FIBER_CLAD));
  ctx.moveTo(v.toX(xr - FIBER_CLAD), v.toY(yEnd));
  ctx.lineTo(v.toX(xr + FIBER_CLAD), v.toY(yEnd));
  ctx.stroke();
  // Bend radius annotation
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(v.toX(g.cx), v.toY(g.cy));
  ctx.lineTo(v.toX(g.cx + R * Math.SQRT1_2), v.toY(g.cy + R * Math.SQRT1_2));
  ctx.stroke();
  ctx.setLineDash([]);
  label(ctx, `R_b = ${R.toFixed(0)} a`, v.toX(g.cx + 0.35 * R), v.toY(g.cy + 0.5 * R), '#94a3b8', 'center', `11px ${FONT_MONO}`);
}

export function drawFiberScene(ctx: CanvasRenderingContext2D, width: number, height: number, inp: FiberDrawInput) {
  background(ctx, width, height);
  const p = inp.params;
  const bend = p.profile === 'step' && p.bend;
  const lay = fiberPanelLayout(width, height, bend);
  const b = fiberViewBounds(p);
  const v = fitView(lay.main.x + 8, lay.main.y + 8, lay.main.w - 16, lay.main.h - 16, b);
  if (bend) drawBentFiber(ctx, v, p);
  else drawStraightFiber(ctx, v, p);

  // Acceptance cone at the entry face
  const ta = acceptanceAngle(p.NA);
  const coneL = LAUNCH_BACK;
  ctx.fillStyle = 'rgba(52, 211, 153, 0.1)';
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(v.toX(0), v.toY(0));
  ctx.lineTo(v.toX(-coneL * Math.cos(ta)), v.toY(coneL * Math.sin(ta)));
  ctx.lineTo(v.toX(-coneL * Math.cos(ta)), v.toY(-coneL * Math.sin(ta)));
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  label(ctx, `acceptance ±${((ta * 180) / Math.PI).toFixed(1)}°`, v.toX(-coneL * 0.5), v.toY(coneL * Math.sin(ta)) - 9, OCOLORS.accept, 'center', `10px ${FONT_SANS}`);

  // Rays
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const single = !inp.bundle;
  for (const r of inp.rays) {
    const base = single ? 0.95 : 0.45;
    strokePath(ctx, v, r.path, (a) => (r.guided ? `rgba(253, 230, 138, ${base * a})` : `rgba(251, 146, 60, ${base * a})`), single ? 1.8 : 1.1);
    for (const lk of r.path.leaks) {
      let len = 0.9;
      if (!bend && Math.abs(lk.dy) > 1e-6) len = Math.min(3, Math.abs((Math.sign(lk.dy) * FIBER_CLAD - lk.y) / lk.dy));
      ctx.strokeStyle = `rgba(251, 113, 133, ${0.85 * Math.sqrt(lk.intensity) * (single ? 1 : 0.6)})`;
      ctx.lineWidth = single ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(v.toX(lk.x), v.toY(lk.y));
      ctx.lineTo(v.toX(lk.x + len * lk.dx), v.toY(lk.y + len * lk.dy));
      ctx.stroke();
    }
  }
  ctx.restore();

  // Light packets
  for (const r of inp.rays) {
    const end = r.path.opl[r.path.opl.length - 1];
    const draw = (s: number) => {
      const pt = pointAtOpl(r.path, s);
      if (!pt) return;
      const I = r.path.inten[Math.min(pt.seg, r.path.inten.length - 1)];
      if (I < 0.02) return;
      const X = v.toX(pt.x);
      const Y = v.toY(pt.y);
      const gl = ctx.createRadialGradient(X, Y, 0, X, Y, 7);
      gl.addColorStop(0, `rgba(255, 251, 235, ${0.95 * Math.sqrt(I)})`);
      gl.addColorStop(1, 'rgba(253, 230, 138, 0)');
      ctx.fillStyle = gl;
      ctx.beginPath();
      ctx.arc(X, Y, 7, 0, Math.PI * 2);
      ctx.fill();
    };
    if (inp.bundle) draw(inp.phase);
    else for (let s = inp.phase % inp.period; s <= end; s += inp.period) draw(s);
  }

  // Laser
  const tl = (inp.launchDeg * Math.PI) / 180;
  const lx = v.toX(-LAUNCH_BACK * Math.cos(tl));
  const ly = v.toY(-LAUNCH_BACK * Math.sin(tl));
  ctx.save();
  ctx.translate(lx, ly);
  ctx.rotate(-tl);
  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(-26, -7, 26, 14, 3);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  if (lay.panels) drawFiberPanels(ctx, width, lay.panels.y, lay.panels.h, inp);
}

function fiberViewBounds(p: FiberParams): Bounds {
  if (p.profile === 'step' && p.bend) {
    const g = bendGeometry(p.bendRadius);
    return { xMin: -LAUNCH_BACK - 0.6, xMax: g.cx + g.Rb + FIBER_CLAD + 0.8, yMin: g.cy - g.straightOut - 0.8, yMax: FIBER_CLAD + 1.2 };
  }
  return { xMin: -LAUNCH_BACK - 0.6, xMax: FIBER_LENGTH + 0.6, yMin: -FIBER_CLAD - 0.5, yMax: FIBER_CLAD + 0.5 };
}

function drawFiberPanels(ctx: CanvasRenderingContext2D, width: number, y0: number, h: number, inp: FiberDrawInput) {
  const p = inp.params;
  const n1 = p.nCore;
  const n2 = claddingIndex(n1, p.NA);
  const gap = 12;
  const w = (width - 3 * gap) / 2;
  const panel = (x: number, title: string) => {
    ctx.fillStyle = '#080d19';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.fillRect(x, y0, w, h);
    ctx.strokeRect(x + 0.5, y0 + 0.5, w - 1, h - 1);
    label(ctx, title, x + 10, y0 + 14, '#cbd5e1', 'left', `11px ${FONT_SANS}`);
  };

  // Panel 1: index profile n(r) with the ray invariant β
  const x1 = gap;
  panel(x1, 'Index profile n(r) · a ray is confined where n(r) ≥ β = n₁cos θ');
  const px0 = x1 + 46;
  const px1 = x1 + w - 16;
  const py0 = y0 + 30;
  const py1 = y0 + h - 22;
  const nLo = n2 - (n1 - n2) * 0.6;
  const nHi = n1 + (n1 - n2) * 0.3;
  const toPx = (n: number) => px0 + ((n - nLo) / (nHi - nLo)) * (px1 - px0);
  const rMax = FIBER_CLAD;
  const toPy = (r: number) => (py0 + py1) / 2 - (r / rMax) * ((py1 - py0) / 2);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.beginPath();
  ctx.moveTo(px0, py0);
  ctx.lineTo(px0, py1);
  ctx.lineTo(px1, py1);
  ctx.stroke();
  for (const r of [-1, 1]) {
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.18)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(px0, toPy(r));
    ctx.lineTo(px1, toPy(r));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  label(ctx, 'r = +a', px0 - 4, toPy(1), '#64748b', 'right', `9px ${FONT_MONO}`);
  label(ctx, 'r = −a', px0 - 4, toPy(-1), '#64748b', 'right', `9px ${FONT_MONO}`);
  label(ctx, `n₂ ${n2.toFixed(3)}`, toPx(n2), py1 + 11, '#94a3b8', 'center', `9px ${FONT_MONO}`);
  label(ctx, `n₁ ${n1.toFixed(3)}`, toPx(n1), py1 + 11, '#7dd3fc', 'center', `9px ${FONT_MONO}`);
  ctx.strokeStyle = '#7dd3fc';
  ctx.lineWidth = 2;
  ctx.beginPath();
  const D = (n1 * n1 - n2 * n2) / (2 * n1 * n1);
  for (let i = 0; i <= 120; i++) {
    const r = -rMax + (2 * rMax * i) / 120;
    let n: number;
    if (Math.abs(r) >= 1) n = n2;
    else n = p.profile === 'graded' ? n1 * Math.sqrt(1 - 2 * D * r * r) : n1;
    const X = toPx(n);
    const Y = toPy(r);
    if (i === 0) ctx.moveTo(X, Y);
    else ctx.lineTo(X, Y);
  }
  ctx.stroke();
  if (!inp.bundle) {
    const tc = Math.asin(Math.sin((inp.launchDeg * Math.PI) / 180) / n1);
    const beta = n1 * Math.cos(tc);
    const X = toPx(Math.max(nLo, beta));
    ctx.strokeStyle = beta >= n2 ? '#fde68a' : '#fb7185';
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(X, py0);
    ctx.lineTo(X, py1);
    ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, `β = ${beta.toFixed(4)}`, X + 5, py0 + 6, beta >= n2 ? '#fde68a' : '#fb7185', 'left', `10px ${FONT_MONO}`);
    if (p.profile === 'graded' && beta >= n2) {
      const rt = Math.sqrt(Math.max(0, (1 - (beta * beta) / (n1 * n1)) / (2 * D)));
      ctx.fillStyle = 'rgba(253, 230, 138, 0.12)';
      ctx.fillRect(toPx(beta), toPy(rt), px1 - toPx(beta), toPy(-rt) - toPy(rt));
      label(ctx, `turning points r = ±${rt.toFixed(2)} a`, px1 - 4, toPy(rt) - 8, '#fde68a', 'right', `9px ${FONT_MONO}`);
    }
  }

  // Panel 2: entry face — refraction into the core and TIR at the wall
  const x2 = 2 * gap + w;
  panel(x2, 'Entry face: sin θ_air = n₁ sin θ_core · wall needs θ_wall ≥ θc');
  const cx = x2 + w * 0.42;
  const cy = y0 + h * 0.58;
  const R = Math.min(w * 0.34, h * 0.4);
  // Face (vertical) and core region to the right
  ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
  ctx.fillRect(cx, cy - R, R * 1.4, 2 * R);
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy - R);
  ctx.lineTo(cx, cy + R);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - R, cy);
  ctx.lineTo(cx + R * 1.4, cy);
  ctx.stroke();
  ctx.setLineDash([]);
  const ta = acceptanceAngle(p.NA);
  ctx.fillStyle = 'rgba(52, 211, 153, 0.1)';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, R, Math.PI - ta, Math.PI + ta);
  ctx.closePath();
  ctx.fill();
  const th = (inp.launchDeg * Math.PI) / 180;
  const tc = Math.asin(Math.sin(th) / n1);
  const guided = n1 * Math.cos(tc) >= n2;
  arrow(ctx, cx - R * Math.cos(th), cy + R * Math.sin(th), cx, cy, '#fde68a', 2, 8);
  arrow(ctx, cx, cy, cx + R * 1.3 * Math.cos(tc), cy - R * 1.3 * Math.sin(tc), guided ? '#fde68a' : '#fb923c', 2, 8);
  label(ctx, `θ_air ${inp.launchDeg.toFixed(1)}°`, cx - R * 0.62, cy + (th >= 0 ? 16 : -16), '#fde68a', 'center', `10px ${FONT_MONO}`);
  label(ctx, `θ_core ${((tc * 180) / Math.PI).toFixed(1)}°`, cx + R * 0.7, cy + (tc >= 0 ? -18 : 18), guided ? '#fde68a' : '#fb923c', 'center', `10px ${FONT_MONO}`);
  const wallDeg = 90 - Math.abs((tc * 180) / Math.PI);
  const tcDeg = (Math.asin(n2 / n1) * 180) / Math.PI;
  label(ctx, `wall incidence ${wallDeg.toFixed(1)}° ${guided ? '≥' : '<'} θc ${tcDeg.toFixed(1)}°`, x2 + w - 10, y0 + h - 14, guided ? '#34d399' : '#fb7185', 'right', `10px ${FONT_MONO}`);
  label(ctx, 'air', cx - R * 0.9, cy - R + 10, '#64748b', 'left', `10px ${FONT_SANS}`);
  label(ctx, 'core', cx + R * 1.3, cy - R + 10, '#7dd3fc', 'right', `10px ${FONT_SANS}`);
}
