/**
 * Geometric optics engine — exact 2D ray tracing with the vector form of Snell's law,
 * the Fresnel equations and total internal reflection, through lenses, mirrors, prisms,
 * raindrops and optical fibres. Real materials use published Sellmeier dispersion fits.
 *
 * Pure TypeScript (no React) so it can be verified standalone in Node.
 */

// ---------------------------------------------------------------------------
// Materials: Sellmeier n² − 1 = Σ Bᵢ λ² / (λ² − Cᵢ), λ in μm
// ---------------------------------------------------------------------------

export type MaterialId =
  | 'air'
  | 'water'
  | 'fused-silica'
  | 'pmma'
  | 'bk7'
  | 'f2'
  | 'sf11'
  | 'diamond';

export interface Material {
  id: MaterialId;
  name: string;
  short: string;
  B: readonly number[];
  C: readonly number[];
  /** Fit gives the absolute index; divide by n_air so it is relative to air like glass data */
  vacuumReferenced?: boolean;
}

/** Standard air (15 °C, 101.325 kPa) at 589 nm; glass catalogues quote indices relative to it. */
export const N_AIR_STD = 1.000277;

export const MATERIALS: Record<MaterialId, Material> = {
  air: { id: 'air', name: 'Air', short: 'Air', B: [], C: [] },
  // Daimon & Masumura (2007), distilled water at 20 °C
  water: {
    id: 'water',
    name: 'Water (20 °C)',
    short: 'Water',
    B: [5.684027565e-1, 1.726177391e-1, 2.086189578e-2, 1.130748688e-1],
    C: [5.101829712e-3, 1.821153936e-2, 2.620722293e-2, 1.069792721e1],
    vacuumReferenced: true,
  },
  // Malitson (1965)
  'fused-silica': {
    id: 'fused-silica',
    name: 'Fused Silica',
    short: 'Silica',
    B: [0.6961663, 0.4079426, 0.8974794],
    C: [0.0684043 ** 2, 0.1162414 ** 2, 9.896161 ** 2],
  },
  // Szczurowski (2013), PMMA acrylic
  pmma: {
    id: 'pmma',
    name: 'Acrylic (PMMA)',
    short: 'PMMA',
    B: [0.99654, 0.18964, 0.00411],
    C: [0.00787, 0.02191, 3.85727],
  },
  // Schott catalogue
  bk7: {
    id: 'bk7',
    name: 'Crown Glass N-BK7',
    short: 'BK7',
    B: [1.03961212, 0.231792344, 1.01046945],
    C: [0.00600069867, 0.0200179144, 103.560653],
  },
  f2: {
    id: 'f2',
    name: 'Flint Glass F2',
    short: 'F2',
    B: [1.34533359, 0.209073176, 0.937357162],
    C: [0.00997743871, 0.0470450767, 111.886764],
  },
  sf11: {
    id: 'sf11',
    name: 'Dense Flint N-SF11',
    short: 'SF11',
    B: [1.73759695, 0.313747346, 1.89878101],
    C: [0.013188707, 0.0623068142, 155.23629],
  },
  // Peter (1923)
  diamond: {
    id: 'diamond',
    name: 'Diamond',
    short: 'Diamond',
    B: [0.3306, 4.3356],
    C: [0.175 ** 2, 0.106 ** 2],
  },
};

/** Fraunhofer lines used to specify glass (nm). */
export const LINE_F = 486.13;
export const LINE_D = 587.56;
export const LINE_C = 656.27;

export function refractiveIndex(id: MaterialId, lambdaNm: number): number {
  const m = MATERIALS[id];
  if (m.B.length === 0) return 1;
  const l2 = (lambdaNm / 1000) ** 2;
  let s = 1;
  for (let i = 0; i < m.B.length; i++) s += (m.B[i] * l2) / (l2 - m.C[i]);
  return m.vacuumReferenced ? Math.sqrt(s) / N_AIR_STD : Math.sqrt(s);
}

/** Abbe number V_d = (n_d − 1)/(n_F − n_C): high V means low dispersion. */
export function abbeNumber(id: MaterialId): number {
  const dn = refractiveIndex(id, LINE_F) - refractiveIndex(id, LINE_C);
  return dn === 0 ? Infinity : (refractiveIndex(id, LINE_D) - 1) / dn;
}

/** Approximate sRGB colour of a spectral wavelength (Bruton's piecewise fit, γ = 0.8). */
export function wavelengthRgb(nm: number): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  if (nm < 440) {
    r = -(nm - 440) / 60;
    b = 1;
  } else if (nm < 490) {
    g = (nm - 440) / 50;
    b = 1;
  } else if (nm < 510) {
    g = 1;
    b = -(nm - 510) / 20;
  } else if (nm < 580) {
    r = (nm - 510) / 70;
    g = 1;
  } else if (nm < 645) {
    r = 1;
    g = -(nm - 645) / 65;
  } else {
    r = 1;
  }
  let f = 1;
  if (nm < 420) f = 0.3 + (0.7 * (nm - 380)) / 40;
  else if (nm > 700) f = 0.3 + (0.7 * (780 - nm)) / 80;
  const c = (v: number) => Math.round(255 * Math.pow(Math.max(0, Math.min(1, v * f)), 0.8));
  return [c(r), c(g), c(b)];
}

export function wavelengthColor(nm: number, alpha = 1): string {
  const [r, g, b] = wavelengthRgb(nm);
  return alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Evenly spaced visible wavelengths for "white light". */
export function whiteLightWavelengths(count: number, lo = 405, hi = 695): number[] {
  if (count <= 1) return [LINE_D];
  return Array.from({ length: count }, (_, i) => lo + ((hi - lo) * i) / (count - 1));
}

// ---------------------------------------------------------------------------
// Fresnel equations & Snell's law
// ---------------------------------------------------------------------------

export interface FresnelResult {
  tir: boolean;
  cosT: number;
  Rs: number;
  Rp: number;
  /** Unpolarized reflectance (Rs + Rp)/2 */
  R: number;
}

export function fresnel(n1: number, n2: number, cosI: number): FresnelResult {
  const sinI2 = Math.max(0, 1 - cosI * cosI);
  const sinT2 = ((n1 / n2) * (n1 / n2)) * sinI2;
  if (sinT2 >= 1) return { tir: true, cosT: 0, Rs: 1, Rp: 1, R: 1 };
  const cosT = Math.sqrt(1 - sinT2);
  const rs = (n1 * cosI - n2 * cosT) / (n1 * cosI + n2 * cosT);
  const rp = (n2 * cosI - n1 * cosT) / (n2 * cosI + n1 * cosT);
  return { tir: false, cosT, Rs: rs * rs, Rp: rp * rp, R: 0.5 * (rs * rs + rp * rp) };
}

/** Critical angle (rad) for light inside n1 meeting a lower index n2, or null if none. */
export function criticalAngle(n1: number, n2: number): number | null {
  return n1 > n2 ? Math.asin(n2 / n1) : null;
}

/** Brewster angle (rad): p-polarized light is not reflected at all, or null when n₁ = n₂. */
export function brewsterAngle(n1: number, n2: number): number | null {
  return Math.abs(n1 - n2) < 1e-9 ? null : Math.atan2(n2, n1);
}

export interface InterfaceResult {
  thetaT: number | null; // refraction angle (rad), null under TIR
  tir: boolean;
  Rs: number;
  Rp: number;
  R: number;
}

/** Flat interface: light in n1 at angle θ from the normal (rad). */
export function flatInterface(n1: number, n2: number, theta: number): InterfaceResult {
  const fr = fresnel(n1, n2, Math.cos(theta));
  const thetaT = fr.tir ? null : Math.sign(theta) * Math.acos(Math.min(1, fr.cosT));
  return { thetaT, tir: fr.tir, Rs: fr.Rs, Rp: fr.Rp, R: fr.R };
}

// ---------------------------------------------------------------------------
// Generic 2D ray tracer
// ---------------------------------------------------------------------------

/**
 * Shapes carry an outward normal: it points away from the medium with index `nIn`
 * (the glass of a lens, the water of a drop, the core of a fibre).
 */
export type Shape =
  | { type: 'segment'; ax: number; ay: number; bx: number; by: number; nx: number; ny: number }
  | { type: 'arc'; cx: number; cy: number; r: number; a0: number; sweep: number; sign: 1 | -1 }
  | { type: 'parabola'; vx: number; vy: number; k: number; h: number; sign: 1 | -1 };

export type Conjugate = { inf: false; x: number; y: number } | { inf: true; ux: number; uy: number };

export interface IdealElement {
  /** Focal length: > 0 converges (convex lens, concave mirror) */
  f: number;
  /** Element plane and optical axis */
  x0: number;
  axisY: number;
  mirror: boolean;
  /** Clear half-aperture; rays outside it hit the mount unless `extendIdeal` is set */
  apertureHalf: number;
  /** Conjugate points used to keep the optical path exact (Fermat) for this source */
  conjIn?: Conjugate;
  conjOut?: Conjugate;
}

export type Behavior = 'refract' | 'mirror' | 'absorb' | 'ideal';

export interface Surface {
  shape: Shape;
  behavior: Behavior;
  nIn: number;
  nOut: number;
  /** Fibre wall: follow the reflected branch and record the transmitted one as a leak. */
  wall?: boolean;
  ideal?: IdealElement;
}

export interface Leak {
  x: number;
  y: number;
  dx: number;
  dy: number;
  intensity: number;
}

export interface RayPath {
  lambda: number;
  /** Vertices x0, y0, x1, y1, … (the last one is where the ray leaves the scene). */
  pts: number[];
  /** Optical path Σ n·ds on leaving each vertex (after any ideal-element phase step). */
  opl: number[];
  /** Refractive index of each segment. */
  nSeg: number[];
  /** Intensity carried along each segment (1 = launched). */
  inten: number[];
  leaks: Leak[];
  end: 'escaped' | 'absorbed' | 'lost' | 'max';
  /** Number of surface interactions. */
  events: number;
  /** Final direction (unit). */
  dirX: number;
  dirY: number;
}

export interface Bounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

export type Choice = 'transmit' | 'reflect' | 'stop';

export interface TraceOptions {
  bounds: Bounds;
  maxEvents?: number;
  minIntensity?: number;
  /** Let ideal elements act beyond their clear aperture (textbook principal-ray construction). */
  extendIdeal?: boolean;
  /** Optical path already accumulated at the start point (keeps a tilted plane wave in phase). */
  opl0?: number;
  /** Override the branch taken at a refracting surface (TIR always reflects). */
  choose?: (count: number, surface: Surface, fromInside: boolean) => Choice;
}

interface Hit {
  t: number;
  nx: number;
  ny: number;
}

const TWO_PI = Math.PI * 2;

function hitSegment(s: Extract<Shape, { type: 'segment' }>, px: number, py: number, dx: number, dy: number, tMin: number): Hit | null {
  const ex = s.bx - s.ax;
  const ey = s.by - s.ay;
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-15) return null;
  const wx = s.ax - px;
  const wy = s.ay - py;
  const t = (wx * ey - wy * ex) / den;
  const u = (wx * dy - wy * dx) / den;
  if (t <= tMin || u < -1e-12 || u > 1 + 1e-12) return null;
  return { t, nx: s.nx, ny: s.ny };
}

function inSweep(a: number, a0: number, sweep: number): boolean {
  let d = (a - a0) % TWO_PI;
  if (d < 0) d += TWO_PI;
  return d <= sweep + 1e-12 || d >= TWO_PI - 1e-12;
}

function hitArc(s: Extract<Shape, { type: 'arc' }>, px: number, py: number, dx: number, dy: number, tMin: number): Hit | null {
  const ox = px - s.cx;
  const oy = py - s.cy;
  const b = ox * dx + oy * dy;
  const c = ox * ox + oy * oy - s.r * s.r;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const roots = [-b - sq, -b + sq];
  for (const t of roots) {
    if (t <= tMin) continue;
    const hx = ox + t * dx;
    const hy = oy + t * dy;
    if (s.sweep < TWO_PI && !inSweep(Math.atan2(hy, hx), s.a0, s.sweep)) continue;
    return { t, nx: (s.sign * hx) / s.r, ny: (s.sign * hy) / s.r };
  }
  return null;
}

function hitParabola(s: Extract<Shape, { type: 'parabola' }>, px: number, py: number, dx: number, dy: number, tMin: number): Hit | null {
  // x = vx + k·Y², Y = y − vy, |Y| ≤ h
  const Y0 = py - s.vy;
  const A = s.k * dy * dy;
  const B = 2 * s.k * Y0 * dy - dx;
  const C = s.k * Y0 * Y0 + s.vx - px;
  const roots: number[] = [];
  if (Math.abs(A) < 1e-14) {
    if (Math.abs(B) > 1e-15) roots.push(-C / B);
  } else {
    const disc = B * B - 4 * A * C;
    if (disc < 0) return null;
    const q = -0.5 * (B + (B >= 0 ? 1 : -1) * Math.sqrt(disc));
    roots.push(q / A);
    if (q !== 0) roots.push(C / q);
  }
  roots.sort((a, b) => a - b);
  for (const t of roots) {
    if (t <= tMin) continue;
    const Y = Y0 + t * dy;
    if (Math.abs(Y) > s.h) continue;
    const gx = 1;
    const gy = -2 * s.k * Y;
    const g = Math.hypot(gx, gy);
    return { t, nx: (s.sign * gx) / g, ny: (s.sign * gy) / g };
  }
  return null;
}

function intersect(shape: Shape, px: number, py: number, dx: number, dy: number, tMin: number): Hit | null {
  if (shape.type === 'segment') return hitSegment(shape, px, py, dx, dy, tMin);
  if (shape.type === 'arc') return hitArc(shape, px, py, dx, dy, tMin);
  return hitParabola(shape, px, py, dx, dy, tMin);
}

function exitDistance(b: Bounds, x: number, y: number, dx: number, dy: number): number {
  const tx = dx > 0 ? (b.xMax - x) / dx : dx < 0 ? (b.xMin - x) / dx : Infinity;
  const ty = dy > 0 ? (b.yMax - y) / dy : dy < 0 ? (b.yMin - y) / dy : Infinity;
  return Math.max(0, Math.min(tx, ty));
}

/** Signed distance used for the optical path of a spherical (or plane) wave. */
function wavePhaseIn(c: Conjugate, qx: number, qy: number, dx: number, dy: number): number {
  if (c.inf) return qx * c.ux + qy * c.uy;
  const ex = qx - c.x;
  const ey = qy - c.y;
  const d = Math.hypot(ex, ey);
  return ex * dx + ey * dy >= 0 ? d : -d;
}

function wavePhaseOut(c: Conjugate, qx: number, qy: number, dx: number, dy: number): number {
  if (c.inf) return -(qx * c.ux + qy * c.uy);
  const ex = c.x - qx;
  const ey = c.y - qy;
  const d = Math.hypot(ex, ey);
  return ex * dx + ey * dy >= 0 ? d : -d;
}

function idealPhase(el: IdealElement, qx: number, qy: number, dx?: number, dy?: number, odx?: number, ody?: number): number {
  if (!el.conjIn || !el.conjOut) return 0;
  // Directions default to the axis ray through the centre
  const ix = dx ?? 1;
  const iy = dy ?? 0;
  const ox = odx ?? (el.mirror ? -1 : 1);
  const oy = ody ?? 0;
  return wavePhaseIn(el.conjIn, qx, qy, ix, iy) + wavePhaseOut(el.conjOut, qx, qy, ox, oy);
}

export function traceRay(
  surfaces: readonly Surface[],
  x0: number,
  y0: number,
  dx0: number,
  dy0: number,
  lambda: number,
  n0: number,
  opts: TraceOptions,
): RayPath {
  const maxEvents = opts.maxEvents ?? 64;
  const minI = opts.minIntensity ?? 1e-4;
  const scale = Math.max(opts.bounds.xMax - opts.bounds.xMin, opts.bounds.yMax - opts.bounds.yMin);
  const tMin = 1e-9 * scale;
  let len = Math.hypot(dx0, dy0);
  let dx = dx0 / len;
  let dy = dy0 / len;
  let x = x0;
  let y = y0;
  let n = n0;
  let I = 1;
  let L = opts.opl0 ?? 0;
  let count = 0;
  const path: RayPath = {
    lambda,
    pts: [x, y],
    opl: [L],
    nSeg: [],
    inten: [],
    leaks: [],
    end: 'max',
    events: 0,
    dirX: dx,
    dirY: dy,
  };

  for (let ev = 0; ev <= maxEvents; ev++) {
    let best: Hit | null = null;
    let bestS: Surface | null = null;
    for (const s of surfaces) {
      const h = intersect(s.shape, x, y, dx, dy, tMin);
      if (h && (!best || h.t < best.t)) {
        best = h;
        bestS = s;
      }
    }
    if (!best || !bestS) {
      const t = exitDistance(opts.bounds, x, y, dx, dy);
      path.pts.push(x + t * dx, y + t * dy);
      L += n * t;
      path.opl.push(L);
      path.nSeg.push(n);
      path.inten.push(I);
      path.end = 'escaped';
      break;
    }
    if (ev === maxEvents) break;
    const hx = x + best.t * dx;
    const hy = y + best.t * dy;
    path.pts.push(hx, hy);
    L += n * best.t;
    path.opl.push(L);
    path.nSeg.push(n);
    path.inten.push(I);
    x = hx;
    y = hy;
    path.events++;
    const s = bestS;

    if (s.behavior === 'absorb') {
      path.end = 'absorbed';
      break;
    }

    if (s.behavior === 'ideal' && s.ideal) {
      const el = s.ideal;
      const yl = hy - el.axisY;
      if (!opts.extendIdeal && Math.abs(yl) > el.apertureHalf) {
        path.end = 'absorbed';
        break;
      }
      if (dx > 0) {
        const sIn = dy / dx;
        const sOut = sIn - yl / el.f;
        const ox = el.mirror ? -1 : 1;
        len = Math.hypot(1, sOut);
        const ndx = ox / len;
        const ndy = sOut / len;
        if (el.conjIn && el.conjOut) {
          // Fermat: the element adds whatever optical path makes every ray from the object
          // conjugate arrive at the image conjugate in phase (referenced to the lens centre).
          L += idealPhase(el, el.x0, el.axisY) - idealPhase(el, hx, hy, dx, dy, ndx, ndy);
          path.opl[path.opl.length - 1] = L;
        }
        dx = ndx;
        dy = ndy;
      }
      continue;
    }

    let Nx = best.nx;
    let Ny = best.ny;
    let cosI = -(dx * Nx + dy * Ny);
    const fromInside = cosI < 0;
    if (fromInside) {
      Nx = -Nx;
      Ny = -Ny;
      cosI = -cosI;
    }

    if (s.behavior === 'mirror') {
      dx += 2 * cosI * Nx;
      dy += 2 * cosI * Ny;
      len = Math.hypot(dx, dy);
      dx /= len;
      dy /= len;
      count++;
      continue;
    }

    const n1 = fromInside ? s.nIn : s.nOut;
    const n2 = fromInside ? s.nOut : s.nIn;
    const fr = fresnel(n1, n2, cosI);
    let choice: Choice = s.wall ? 'reflect' : 'transmit';
    if (opts.choose) choice = opts.choose(count, s, fromInside);
    if (fr.tir && choice === 'transmit') choice = 'reflect';
    count++;
    if (choice === 'stop') {
      path.end = 'absorbed';
      break;
    }
    const eta = n1 / n2;
    const tdx = eta * dx + (eta * cosI - fr.cosT) * Nx;
    const tdy = eta * dy + (eta * cosI - fr.cosT) * Ny;
    if (choice === 'reflect') {
      if (!fr.tir) {
        const tl = Math.hypot(tdx, tdy);
        path.leaks.push({ x: hx, y: hy, dx: tdx / tl, dy: tdy / tl, intensity: I * (1 - fr.R) });
      }
      I *= fr.R;
      dx += 2 * cosI * Nx;
      dy += 2 * cosI * Ny;
      n = n1;
    } else {
      I *= 1 - fr.R;
      dx = tdx;
      dy = tdy;
      n = n2;
    }
    len = Math.hypot(dx, dy);
    dx /= len;
    dy /= len;
    if (I < minI) {
      path.end = 'lost';
      break;
    }
  }
  path.dirX = dx;
  path.dirY = dy;
  return path;
}

/** Point a fraction `s` of the way along the optical path (OPL) of a traced ray, or null. */
export function pointAtOpl(path: RayPath, s: number): { x: number; y: number; seg: number } | null {
  const o = path.opl;
  if (s < 0 || s > o[o.length - 1]) return null;
  let lo = 0;
  let hi = o.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (o[mid] <= s) lo = mid;
    else hi = mid;
  }
  const span = o[hi] - o[lo];
  const u = span > 0 ? (s - o[lo]) / span : 0;
  const p = path.pts;
  return {
    x: p[2 * lo] + u * (p[2 * hi] - p[2 * lo]),
    y: p[2 * lo + 1] + u * (p[2 * hi + 1] - p[2 * lo + 1]),
    seg: lo,
  };
}

// ---------------------------------------------------------------------------
// Scenario 1: lenses & mirrors
// ---------------------------------------------------------------------------

export type ElementKind = 'converging' | 'diverging' | 'concave' | 'convex' | 'two-lens';
export type SurfaceModel = 'ideal' | 'spherical' | 'parabolic';
export type SourceKind = 'object' | 'beam';

export const LENS_GLASS: MaterialId = 'bk7';

export interface LensParams {
  element: ElementKind;
  model: SurfaceModel;
  /** |f| of the (first) element at the d-line, cm */
  f: number;
  /** Signed focal length of the second lens (two-lens system), cm */
  f2: number;
  /** Lens 1 → lens 2 separation, cm */
  separation: number;
  /** Clear aperture diameter, cm */
  aperture: number;
  source: SourceKind;
  /** Object distance from the (first) element, cm */
  objectDist: number;
  objectHeight: number;
  beamAngleDeg: number;
}

export interface LensLayout {
  x1: number;
  x2: number | null;
  view: Bounds;
  objMax: number;
}

export function isMirror(el: ElementKind): boolean {
  return el === 'concave' || el === 'convex';
}

export function lensLayout(p: Pick<LensParams, 'element' | 'separation'>): LensLayout {
  if (isMirror(p.element)) {
    return { x1: 0, x2: null, view: { xMin: -64, xMax: 24, yMin: -26, yMax: 26 }, objMax: 60 };
  }
  if (p.element === 'two-lens') {
    return {
      x1: -22,
      x2: -22 + p.separation,
      view: { xMin: -48, xMax: 48, yMin: -26, yMax: 26 },
      objMax: 24,
    };
  }
  return { x1: 0, x2: null, view: { xMin: -44, xMax: 44, yMin: -26, yMax: 26 }, objMax: 40 };
}

/** Signed focal length of the first element at the d-line. */
export function signedF1(p: Pick<LensParams, 'element' | 'f'>): number {
  return p.element === 'diverging' || p.element === 'convex' ? -p.f : p.f;
}

/** Ideal thin BK7 lens: f(λ) = f_d (n_d − 1)/(n(λ) − 1). Mirrors have no dispersion. */
export function thinLensFocal(fD: number, lambda: number): number {
  const nd = refractiveIndex(LENS_GLASS, LINE_D);
  return (fD * (nd - 1)) / (refractiveIndex(LENS_GLASS, lambda) - 1);
}

export interface RealLensDesign {
  xc: number;
  fD: number;
  /** Radius of curvature (equi-convex: both surfaces bulge out; equi-concave: both hollow) */
  R: number;
  /** Centre thickness */
  t: number;
  sag: number;
  /** Clear half-aperture actually used */
  h: number;
  converging: boolean;
}

const EDGE_THICKNESS = 0.25; // cm, converging lenses
const CENTRE_THICKNESS_NEG = 0.35; // cm, diverging lenses

/**
 * Largest clear half-aperture for an equi-convex/concave lens of radius R: marginal rays of a
 * collimated beam start to suffer TIR at the second surface near h/R ≈ 0.50 (BK7 F-line).
 */
export function maxLensHalfAperture(R: number): number {
  return 0.48 * R;
}

/** Mirrors only need the surface to stay single-valued. */
export function maxMirrorHalfAperture(R: number): number {
  return 0.9 * R;
}

/**
 * Equi-convex / equi-concave BK7 lens whose exact paraxial (thick-lens) focal length equals
 * fD at the d-line: 1/f = (n − 1)[1/R₁ − 1/R₂ + (n − 1)t/(nR₁R₂)].
 */
export function designRealLens(xc: number, fD: number, hWanted: number): RealLensDesign {
  const n = refractiveIndex(LENS_GLASS, LINE_D);
  const F = Math.abs(fD);
  if (fD > 0) {
    let R = 2 * (n - 1) * F;
    let h = Math.min(hWanted, maxLensHalfAperture(R));
    let t = EDGE_THICKNESS;
    for (let i = 0; i < 60; i++) {
      h = Math.min(hWanted, maxLensHalfAperture(R));
      const sag = R - Math.sqrt(R * R - h * h);
      t = EDGE_THICKNESS + 2 * sag;
      const disc = 1 - t / (n * F);
      const Rn = (n - 1) * F * (1 + Math.sqrt(Math.max(0, disc)));
      if (Math.abs(Rn - R) < 1e-13 * R) {
        R = Rn;
        break;
      }
      R = Rn;
    }
    h = Math.min(hWanted, maxLensHalfAperture(R));
    const sag = R - Math.sqrt(R * R - h * h);
    return { xc, fD, R, t: EDGE_THICKNESS + 2 * sag, sag, h, converging: true };
  }
  const tc = CENTRE_THICKNESS_NEG;
  const R = (n - 1) * F * (1 + Math.sqrt(1 + tc / (n * F)));
  const h = Math.min(hWanted, maxLensHalfAperture(R));
  const sag = R - Math.sqrt(R * R - h * h);
  return { xc, fD, R, t: tc, sag, h, converging: false };
}

/** Exact paraxial focal length of the designed lens at wavelength λ (thick-lens formula). */
export function realLensFocal(d: RealLensDesign, lambda: number): number {
  const n = refractiveIndex(LENS_GLASS, lambda);
  const R1 = d.converging ? d.R : -d.R;
  const R2 = -R1;
  const P = (n - 1) * (1 / R1 - 1 / R2 + ((n - 1) * d.t) / (n * R1 * R2));
  return 1 / P;
}

const BIG = 500;

function mountSurfaces(x: number, h: number): Surface[] {
  return [
    { shape: { type: 'segment', ax: x, ay: h, bx: x, by: BIG, nx: -1, ny: 0 }, behavior: 'absorb', nIn: 1, nOut: 1 },
    { shape: { type: 'segment', ax: x, ay: -h, bx: x, by: -BIG, nx: -1, ny: 0 }, behavior: 'absorb', nIn: 1, nOut: 1 },
  ];
}

export function realLensSurfaces(d: RealLensDesign, lambda: number): Surface[] {
  const n = refractiveIndex(LENS_GLASS, lambda);
  const alpha = Math.asin(d.h / d.R);
  const out: Surface[] = [];
  const xv1 = d.xc - d.t / 2;
  const xv2 = d.xc + d.t / 2;
  let xe1: number;
  let xe2: number;
  if (d.converging) {
    out.push({
      shape: { type: 'arc', cx: xv1 + d.R, cy: 0, r: d.R, a0: Math.PI - alpha, sweep: 2 * alpha, sign: 1 },
      behavior: 'refract',
      nIn: n,
      nOut: 1,
    });
    out.push({
      shape: { type: 'arc', cx: xv2 - d.R, cy: 0, r: d.R, a0: -alpha, sweep: 2 * alpha, sign: 1 },
      behavior: 'refract',
      nIn: n,
      nOut: 1,
    });
    xe1 = xv1 + d.sag;
    xe2 = xv2 - d.sag;
  } else {
    out.push({
      shape: { type: 'arc', cx: xv1 - d.R, cy: 0, r: d.R, a0: -alpha, sweep: 2 * alpha, sign: -1 },
      behavior: 'refract',
      nIn: n,
      nOut: 1,
    });
    out.push({
      shape: { type: 'arc', cx: xv2 + d.R, cy: 0, r: d.R, a0: Math.PI - alpha, sweep: 2 * alpha, sign: -1 },
      behavior: 'refract',
      nIn: n,
      nOut: 1,
    });
    xe1 = xv1 - d.sag;
    xe2 = xv2 + d.sag;
  }
  // Blackened edges and the mount
  out.push({ shape: { type: 'segment', ax: xe1, ay: d.h, bx: xe2, by: d.h, nx: 0, ny: 1 }, behavior: 'absorb', nIn: n, nOut: 1 });
  out.push({ shape: { type: 'segment', ax: xe1, ay: -d.h, bx: xe2, by: -d.h, nx: 0, ny: -1 }, behavior: 'absorb', nIn: n, nOut: 1 });
  out.push(...mountSurfaces(d.xc, d.h));
  return out;
}

export interface MirrorDesign {
  xv: number;
  fD: number; // signed: concave > 0
  R: number;
  h: number;
  shape: 'spherical' | 'parabolic';
}

export function designMirror(xv: number, fSigned: number, hWanted: number, shape: 'spherical' | 'parabolic'): MirrorDesign {
  const R = 2 * Math.abs(fSigned);
  return { xv, fD: fSigned, R, h: Math.min(hWanted, maxMirrorHalfAperture(R)), shape };
}

export function realMirrorSurfaces(m: MirrorDesign): Surface[] {
  const concave = m.fD > 0;
  const surf: Surface[] = [];
  if (m.shape === 'spherical') {
    const alpha = Math.asin(m.h / m.R);
    surf.push({
      shape: concave
        ? { type: 'arc', cx: m.xv - m.R, cy: 0, r: m.R, a0: -alpha, sweep: 2 * alpha, sign: 1 }
        : { type: 'arc', cx: m.xv + m.R, cy: 0, r: m.R, a0: Math.PI - alpha, sweep: 2 * alpha, sign: 1 },
      behavior: 'mirror',
      nIn: 1,
      nOut: 1,
    });
  } else {
    // x = xv − Y²/(4f): opens toward the light for a concave mirror
    surf.push({
      shape: { type: 'parabola', vx: m.xv, vy: 0, k: -1 / (4 * m.fD), h: m.h, sign: 1 },
      behavior: 'mirror',
      nIn: 1,
      nOut: 1,
    });
  }
  const xRim = mirrorSurfaceX(m, m.h);
  const xLo = Math.min(xRim, m.xv);
  const xHi = Math.max(xRim, m.xv);
  if (xHi - xLo > 1e-12) {
    surf.push({ shape: { type: 'segment', ax: xLo, ay: m.h, bx: xHi, by: m.h, nx: 0, ny: 1 }, behavior: 'absorb', nIn: 1, nOut: 1 });
    surf.push({ shape: { type: 'segment', ax: xLo, ay: -m.h, bx: xHi, by: -m.h, nx: 0, ny: -1 }, behavior: 'absorb', nIn: 1, nOut: 1 });
  }
  surf.push(...mountSurfaces(xRim, m.h));
  return surf;
}

/** Surface x-position of a mirror at height y (for drawing and mounts). */
export function mirrorSurfaceX(m: MirrorDesign, y: number): number {
  if (m.shape === 'parabolic') return m.xv - (y * y) / (4 * m.fD);
  const concave = m.fD > 0;
  const s = m.R - Math.sqrt(Math.max(0, m.R * m.R - y * y));
  return concave ? m.xv - s : m.xv + s;
}

/** Thin-lens / mirror mapping of a conjugate point through an element at xL with focal length f. */
export function thinMap(c: Conjugate, xL: number, f: number, mirror: boolean): Conjugate {
  if (c.inf) {
    // Plane wave → focal plane point
    const slope = c.uy / c.ux;
    return mirror ? { inf: false, x: xL - f, y: f * slope } : { inf: false, x: xL + f, y: f * slope };
  }
  const dObj = xL - c.x; // > 0: object upstream
  if (Math.abs(dObj) < 1e-12) return { inf: false, x: xL, y: c.y };
  const inv = 1 / f - 1 / dObj;
  if (Math.abs(inv) < 1e-12) {
    // Object in the focal plane → parallel output along the chief ray
    const slope = -c.y / dObj;
    const len = Math.hypot(1, slope);
    return { inf: true, ux: (mirror ? -1 : 1) / len, uy: slope / len };
  }
  const dImg = 1 / inv;
  const m = -dImg / dObj;
  return { inf: false, x: mirror ? xL - dImg : xL + dImg, y: c.y * m };
}

export interface ElementInfo {
  kind: 'ideal-lens' | 'ideal-mirror' | 'real-lens' | 'real-mirror';
  x: number;
  fD: number;
  h: number;
  lens?: RealLensDesign;
  mirror?: MirrorDesign;
}

export interface LensScene {
  layout: LensLayout;
  elements: ElementInfo[];
  /** Source conjugate (object tip or incoming plane wave) */
  source: Conjugate;
  /** Thin-lens predictions at the d-line: intermediate (two-lens) and final */
  predicted: Conjugate[];
}

export function lensElements(p: LensParams): ElementInfo[] {
  const lay = lensLayout(p);
  const hWanted = p.aperture / 2;
  const f1 = signedF1(p);
  const mirror = isMirror(p.element);
  const els: ElementInfo[] = [];
  const add = (x: number, f: number, isMir: boolean) => {
    if (p.model === 'ideal') {
      els.push({ kind: isMir ? 'ideal-mirror' : 'ideal-lens', x, fD: f, h: hWanted });
    } else if (isMir) {
      const md = designMirror(x, f, hWanted, p.model === 'parabolic' ? 'parabolic' : 'spherical');
      els.push({ kind: 'real-mirror', x, fD: f, h: md.h, mirror: md });
    } else {
      const ld = designRealLens(x, f, hWanted);
      els.push({ kind: 'real-lens', x, fD: f, h: ld.h, lens: ld });
    }
  };
  add(lay.x1, f1, mirror);
  if (p.element === 'two-lens' && lay.x2 !== null) add(lay.x2, p.f2, false);
  return els;
}

function lensHalfExtent(d: RealLensDesign): number {
  return d.converging ? d.t / 2 : d.t / 2 + d.sag;
}

/** Minimum safe object distance (cm) so the object clears thick lenses and curved mirrors. */
export function minObjectDistance(p: LensParams): number {
  if (p.model === 'ideal') return 1;
  const e0 = lensElements(p)[0];
  let front = 0;
  if (e0.lens) front = lensHalfExtent(e0.lens);
  else if (e0.mirror && e0.mirror.fD > 0) front = Math.abs(mirrorSurfaceX(e0.mirror, e0.mirror.h) - e0.mirror.xv);
  return Math.max(1, front + 0.5);
}

/** Minimum safe centre-to-centre separation (cm) for a two-lens system. */
export function minLensSeparation(p: LensParams): number {
  if (p.element !== 'two-lens' || p.model === 'ideal') return 4;
  const hWanted = p.aperture / 2;
  const d1 = designRealLens(0, signedF1(p), hWanted);
  const d2 = designRealLens(0, p.f2, hWanted);
  return Math.max(4, lensHalfExtent(d1) + lensHalfExtent(d2) + 0.5);
}

/** Expected surface-interaction count for a ray cleanly traversing all elements once. */
export function expectedElementEvents(els: readonly ElementInfo[]): number {
  let n = 0;
  for (const e of els) n += e.kind === 'real-lens' ? 2 : 1;
  return n;
}

export function lensSource(p: LensParams): Conjugate {
  const lay = lensLayout(p);
  if (p.source === 'beam') {
    const a = (p.beamAngleDeg * Math.PI) / 180;
    return { inf: true, ux: Math.cos(a), uy: Math.sin(a) };
  }
  return { inf: false, x: lay.x1 - p.objectDist, y: p.objectHeight };
}

/** Chain of thin-lens images for focal lengths at wavelength λ. */
export function conjugateChain(p: LensParams, els: ElementInfo[], lambda: number): Conjugate[] {
  let c = lensSource(p);
  const out: Conjugate[] = [];
  for (const e of els) {
    const isMir = e.kind === 'ideal-mirror' || e.kind === 'real-mirror';
    const f = isMir ? e.fD : e.lens ? realLensFocal(e.lens, lambda) : thinLensFocal(e.fD, lambda);
    c = thinMap(c, e.x, f, isMir);
    out.push(c);
  }
  return out;
}

/** Surfaces of the whole system at wavelength λ (ideal elements carry their conjugates). */
export function lensSurfaces(p: LensParams, els: ElementInfo[], lambda: number): Surface[] {
  const surf: Surface[] = [];
  let cIn = lensSource(p);
  for (const e of els) {
    if (e.kind === 'ideal-lens' || e.kind === 'ideal-mirror') {
      const isMir = e.kind === 'ideal-mirror';
      const f = isMir ? e.fD : thinLensFocal(e.fD, lambda);
      const cOut = thinMap(cIn, e.x, f, isMir);
      surf.push({
        shape: { type: 'segment', ax: e.x, ay: -BIG, bx: e.x, by: BIG, nx: -1, ny: 0 },
        behavior: 'ideal',
        nIn: 1,
        nOut: 1,
        ideal: { f, x0: e.x, axisY: 0, mirror: isMir, apertureHalf: e.h, conjIn: cIn, conjOut: cOut },
      });
      cIn = cOut;
    } else if (e.kind === 'real-lens' && e.lens) {
      surf.push(...realLensSurfaces(e.lens, lambda));
      cIn = thinMap(cIn, e.x, realLensFocal(e.lens, lambda), false);
    } else if (e.mirror) {
      surf.push(...realMirrorSurfaces(e.mirror));
      cIn = thinMap(cIn, e.x, e.fD, true);
    }
  }
  return surf;
}

export interface FanRay {
  path: RayPath;
  /** Height where the ray meets the first element's plane */
  h: number;
}

/** Rays from the source spread evenly across the first element's clear aperture. */
export function traceFan(p: LensParams, els: ElementInfo[], surf: Surface[], lambda: number, count: number): FanRay[] {
  const lay = lensLayout(p);
  const src = lensSource(p);
  const h = els[0].h * 0.999;
  const rays: FanRay[] = [];
  const bounds = lay.view;
  for (let i = 0; i < count; i++) {
    const yk = count === 1 ? 0 : -h + (2 * h * i) / (count - 1);
    let sx: number;
    let sy: number;
    let dx: number;
    let dy: number;
    if (src.inf) {
      dx = src.ux;
      dy = src.uy;
      const back = lay.x1 - bounds.xMin;
      sx = bounds.xMin;
      sy = yk - (dy / dx) * back;
    } else {
      sx = src.x;
      sy = src.y;
      dx = lay.x1 - src.x;
      dy = yk - src.y;
    }
    const len = Math.hypot(dx, dy);
    const opl0 = src.inf ? sx * src.ux + sy * src.uy : 0;
    const path = traceRay(surf, sx, sy, dx / len, dy / len, lambda, 1, { bounds: wideBounds(bounds), opl0 });
    rays.push({ path, h: yk });
  }
  return rays;
}

function wideBounds(b: Bounds): Bounds {
  const w = b.xMax - b.xMin;
  const hgt = b.yMax - b.yMin;
  return { xMin: b.xMin - w, xMax: b.xMax + w, yMin: b.yMin - hgt, yMax: b.yMax + hgt };
}

export type PrincipalId = 'parallel' | 'centre' | 'focal';

export interface PrincipalRay {
  id: PrincipalId;
  path: RayPath;
}

/** Textbook principal rays from the object tip through the first element. */
export function tracePrincipal(p: LensParams, els: ElementInfo[], surf: Surface[], lambda: number): PrincipalRay[] {
  const src = lensSource(p);
  if (src.inf) return [];
  const lay = lensLayout(p);
  const e = els[0];
  const isMir = e.kind === 'ideal-mirror' || e.kind === 'real-mirror';
  const f = e.fD;
  const out: PrincipalRay[] = [];
  const opts: TraceOptions = { bounds: wideBounds(lay.view), extendIdeal: true };
  const aimThrough = (px: number, py: number) => {
    let dx = px - src.x;
    let dy = py - src.y;
    if (dx < 0) {
      dx = -dx;
      dy = -dy;
    }
    return { dx, dy };
  };
  out.push({ id: 'parallel', path: traceRay(surf, src.x, src.y, 1, 0, lambda, 1, opts) });
  const centre = isMir ? aimThrough(e.x - 2 * f, 0) : aimThrough(e.x, 0);
  if (centre.dx > 1e-6) out.push({ id: 'centre', path: traceRay(surf, src.x, src.y, centre.dx, centre.dy, lambda, 1, opts) });
  const focal = aimThrough(e.x - f, 0);
  if (focal.dx > 1e-3 * Math.abs(focal.dy) && Math.abs(src.x - (e.x - f)) > 1e-6) {
    out.push({ id: 'focal', path: traceRay(surf, src.x, src.y, focal.dx, focal.dy, lambda, 1, opts) });
  }
  return out;
}

export interface FocusResult {
  /** Best-focus point (minimum RMS spread across the fan) */
  x: number;
  y: number;
  rms: number;
  /** Final rays are (nearly) parallel: image at infinity */
  atInfinity: boolean;
  /** Rays only appear to come from the point (virtual image) */
  virtual: boolean;
  /** Mean final slope (dy/dx) — used for angular magnification */
  meanSlope: number;
  used: number;
}

/**
 * Circle of least confusion along x: final ray segments are lines yᵢ(x) = aᵢ + bᵢx, and
 * Var[y(x)] = Var a + 2x Cov(a, b) + x² Var b is minimized in closed form.
 */
export function bestFocus(rays: RayPath[], expectedEvents: number, expectedDirX = 1): FocusResult | null {
  const A: number[] = [];
  const Bs: number[] = [];
  const startX: number[] = [];
  const dirX: number[] = [];
  for (const r of rays) {
    if (r.end !== 'escaped' || r.events !== expectedEvents) continue;
    if (r.dirX * expectedDirX <= 0 || Math.abs(r.dirX) < 1e-9) continue;
    const k = r.pts.length / 2 - 2; // start of the final segment
    const px = r.pts[2 * k];
    const py = r.pts[2 * k + 1];
    const b = r.dirY / r.dirX;
    A.push(py - b * px);
    Bs.push(b);
    startX.push(px);
    dirX.push(r.dirX);
  }
  const N = A.length;
  if (N < 2) return null;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < N; i++) {
    ma += A[i];
    mb += Bs[i];
  }
  ma /= N;
  mb /= N;
  let vb = 0;
  let cab = 0;
  let va = 0;
  for (let i = 0; i < N; i++) {
    const da = A[i] - ma;
    const db = Bs[i] - mb;
    va += da * da;
    vb += db * db;
    cab += da * db;
  }
  va /= N;
  vb /= N;
  cab /= N;
  if (vb < 1e-14) {
    return { x: Infinity, y: 0, rms: Math.sqrt(va), atInfinity: true, virtual: false, meanSlope: mb, used: N };
  }
  const x = -cab / vb;
  const y = ma + x * mb;
  const rms = Math.sqrt(Math.max(0, va - (cab * cab) / vb));
  let ahead = 0;
  for (let i = 0; i < N; i++) ahead += (x - startX[i]) * dirX[i];
  return { x, y, rms, atInfinity: false, virtual: ahead < 0, meanSlope: mb, used: N };
}

/**
 * Where each ray of an incoming parallel beam crosses the chief (central) ray — the
 * longitudinal aberration curve. Returns the crossing x for each entry height.
 */
export function axisCrossings(fan: FanRay[], expectedEvents: number, expectedDirX = 1): { h: number; x: number }[] {
  const ok = fan.filter(
    (r) =>
      r.path.end === 'escaped' &&
      r.path.events === expectedEvents &&
      r.path.dirX * expectedDirX > 0,
  );
  if (ok.length < 3) return [];
  const chief = ok.reduce((a, b) => (Math.abs(b.h) < Math.abs(a.h) ? b : a));
  const cp = chief.path;
  const ck = cp.pts.length / 2 - 2;
  const cx = cp.pts[2 * ck];
  const cy = cp.pts[2 * ck + 1];
  const out: { h: number; x: number }[] = [];
  for (const r of ok) {
    if (r === chief) continue;
    const p = r.path;
    const k = p.pts.length / 2 - 2;
    const px = p.pts[2 * k];
    const py = p.pts[2 * k + 1];
    // Solve P + s·d = C + u·dc
    const den = p.dirX * cp.dirY - p.dirY * cp.dirX;
    if (Math.abs(den) < 1e-12) continue;
    const s = ((cx - px) * cp.dirY - (cy - py) * cp.dirX) / den;
    out.push({ h: r.h, x: px + s * p.dirX });
  }
  return out.sort((a, b) => a.h - b.h);
}

// ---------------------------------------------------------------------------
// Scenario 2: refraction & dispersion — prism and raindrop
// ---------------------------------------------------------------------------

export interface PrismGeometry {
  apexDeg: number;
  side: number;
  /** Vertices: base-left, apex, base-right */
  v: [number, number][];
  /** Outward normal of the entry (left) face */
  leftNormal: [number, number];
  /** Midpoint of the left face where the beam is aimed */
  aim: [number, number];
}

/** Distance from the drawn light source to the aim point on the entry face. */
export const PRISM_SOURCE_BACK = 14;

export function prismGeometry(apexDeg: number, side = 10): PrismGeometry {
  const A = (apexDeg * Math.PI) / 180;
  const half = side * Math.sin(A / 2);
  const height = side * Math.cos(A / 2);
  // Sit the prism high in the frame: the dispersed light leaves heading downward
  const yBase = -height / 2 + 4;
  const v: [number, number][] = [
    [-half, yBase],
    [0, yBase + height],
    [half, yBase],
  ];
  const nAng = Math.PI - A / 2;
  // Aim a little below the middle of the left face so that steep exits still clear the base
  const u = 0.55;
  const aim: [number, number] = [v[0][0] + u * (v[1][0] - v[0][0]), v[0][1] + u * (v[1][1] - v[0][1])];
  return { apexDeg, side, v, leftNormal: [Math.cos(nAng), Math.sin(nAng)], aim };
}

function polygonSurfaces(v: [number, number][], nGlass: number): Surface[] {
  const cx = v.reduce((s, p) => s + p[0], 0) / v.length;
  const cy = v.reduce((s, p) => s + p[1], 0) / v.length;
  const out: Surface[] = [];
  for (let i = 0; i < v.length; i++) {
    const [ax, ay] = v[i];
    const [bx, by] = v[(i + 1) % v.length];
    const len = Math.hypot(bx - ax, by - ay);
    let nx = -(by - ay) / len;
    let ny = (bx - ax) / len;
    // Outward: away from the centroid
    if (nx * ((ax + bx) / 2 - cx) + ny * ((ay + by) / 2 - cy) < 0) {
      nx = -nx;
      ny = -ny;
    }
    out.push({ shape: { type: 'segment', ax, ay, bx, by, nx, ny }, behavior: 'refract', nIn: nGlass, nOut: 1 });
  }
  return out;
}

export interface PrismRay {
  path: RayPath;
  /** Deviation from the incoming direction (rad, + = toward the base); null unless it leaves by the exit face */
  deviation: number | null;
  /** Totally internally reflected at the exit face */
  tir: boolean;
}

export const PRISM_BOUNDS: Bounds = { xMin: -30, xMax: 30, yMin: -20, yMax: 20 };

/** Incoming direction for incidence angle θ₁ (rad) on the left face (θ₁ > 0: from below the normal). */
export function prismIncoming(g: PrismGeometry, theta1: number): [number, number] {
  const base = Math.atan2(-g.leftNormal[1], -g.leftNormal[0]);
  const a = base + theta1;
  return [Math.cos(a), Math.sin(a)];
}

export function tracePrism(g: PrismGeometry, glass: MaterialId, theta1: number, lambda: number): PrismRay {
  const n = refractiveIndex(glass, lambda);
  const surf = polygonSurfaces(g.v, n);
  const [dx, dy] = prismIncoming(g, theta1);
  const back = PRISM_SOURCE_BACK;
  const path = traceRay(surf, g.aim[0] - back * dx, g.aim[1] - back * dy, dx, dy, lambda, 1, {
    bounds: PRISM_BOUNDS,
    maxEvents: 12,
  });
  // Normal passage: refract in at the left face, out at the right face (exactly two events)
  const p = path.pts;
  const xExit = p[4];
  const passedRight = path.events >= 2 && xExit > g.v[1][0] && p[5] > g.v[0][1] + 1e-9;
  let deviation: number | null = null;
  if (path.end === 'escaped' && path.events === 2 && passedRight) {
    let d = Math.atan2(dy, dx) - Math.atan2(path.dirY, path.dirX);
    while (d > Math.PI) d -= TWO_PI;
    while (d < -Math.PI) d += TWO_PI;
    deviation = d;
  }
  return { path, deviation, tir: path.events > 2 };
}

/** Textbook prism deviation δ = θ₁ + θ₂′ − A (null under TIR at the exit face). */
export function prismDeviationAnalytic(n: number, apexRad: number, theta1: number): number | null {
  const t1p = Math.asin(Math.sin(theta1) / n);
  const t2 = apexRad - t1p;
  const s = n * Math.sin(t2);
  if (Math.abs(s) >= 1) return null;
  return theta1 + Math.asin(s) - apexRad;
}

/** Minimum deviation δ_min = 2·asin(n sin(A/2)) − A, reached at θ₁ = asin(n sin(A/2)). */
export function prismMinDeviation(n: number, apexRad: number): { delta: number; theta1: number } | null {
  const s = n * Math.sin(apexRad / 2);
  if (s >= 1) return null;
  const theta1 = Math.asin(s);
  return { delta: 2 * theta1 - apexRad, theta1 };
}

export const DROP_BOUNDS: Bounds = { xMin: -3.2, xMax: 3.2, yMin: -2.2, yMax: 2.2 };

export interface DropRay {
  path: RayPath;
  /** Total deviation D from the sunlight direction (rad, 0..2π) */
  deviation: number;
  /** Angle from the antisolar point at which an observer sees this light (deg) */
  viewAngleDeg: number;
  /** Fraction of the incoming intensity leaving along this path (Fresnel, unpolarized) */
  intensity: number;
}

/** Ray at impact parameter b (drop radius 1) with k internal reflections. */
export function traceDrop(b: number, k: number, lambda: number): DropRay {
  const n = refractiveIndex('water', lambda);
  const surf: Surface[] = [
    { shape: { type: 'arc', cx: 0, cy: 0, r: 1, a0: 0, sweep: TWO_PI, sign: 1 }, behavior: 'refract', nIn: n, nOut: 1 },
  ];
  const path = traceRay(surf, DROP_BOUNDS.xMin, b, 1, 0, lambda, 1, {
    bounds: DROP_BOUNDS,
    maxEvents: k + 2,
    minIntensity: 0,
    choose: (count) => (count === 0 || count === k + 1 ? 'transmit' : count <= k ? 'reflect' : 'stop'),
  });
  const exact = descartesDeviation(n, Math.abs(b), k);
  const view = Math.abs((exact * 180) / Math.PI - 180);
  return {
    path,
    deviation: exact,
    viewAngleDeg: view,
    intensity: path.inten[path.inten.length - 1] ?? 0,
  };
}

/** Descartes: D = 2(θᵢ − θₜ) + k(π − 2θₜ) for k internal reflections. */
export function descartesDeviation(n: number, b: number, k: number): number {
  const ti = Math.asin(Math.min(1, b));
  const tt = Math.asin(Math.min(1, b) / n);
  return 2 * (ti - tt) + k * (Math.PI - 2 * tt);
}

/** Rainbow (stationary deviation) for k reflections: cos²θᵢ = (n² − 1)/(k(k + 2)). */
export function rainbowRay(n: number, k: number): { b: number; deviation: number; viewAngleDeg: number } {
  const c2 = (n * n - 1) / (k * (k + 2));
  const ti = Math.acos(Math.sqrt(c2));
  const b = Math.sin(ti);
  const D = descartesDeviation(n, b, k);
  return { b, deviation: D, viewAngleDeg: Math.abs((D * 180) / Math.PI - 180) };
}

// ---------------------------------------------------------------------------
// Scenario 3: optical fibres (units: core radius a = 1)
// ---------------------------------------------------------------------------

export type FiberProfile = 'step' | 'graded';

export interface FiberParams {
  profile: FiberProfile;
  nCore: number;
  NA: number;
  bend: boolean;
  bendRadius: number; // in core radii
}

export const FIBER_LENGTH = 22; // straight fibre, core radii
export const FIBER_CLAD = 1.55; // cladding outer radius (drawn)
export const LAUNCH_BACK = 3.2; // laser focus sits on the entry face; source this far back

export function claddingIndex(nCore: number, NA: number): number {
  return Math.sqrt(Math.max(1, nCore * nCore - NA * NA));
}

/** Acceptance half-angle in air: sin θ_a = NA. */
export function acceptanceAngle(NA: number): number {
  return Math.asin(Math.min(1, NA));
}

export interface BendGeometry {
  straightIn: number;
  straightOut: number;
  Rb: number;
  /** Bend centre */
  cx: number;
  cy: number;
}

export function bendGeometry(Rb: number): BendGeometry {
  const straightIn = 9;
  return { straightIn, straightOut: 7, Rb, cx: straightIn, cy: -Rb };
}

export function fiberBounds(p: FiberParams): Bounds {
  if (p.profile === 'step' && p.bend) {
    const g = bendGeometry(p.bendRadius);
    return { xMin: -LAUNCH_BACK - 0.8, xMax: g.cx + g.Rb + 3.2, yMin: g.cy - g.straightOut - 1.6, yMax: 3.4 };
  }
  return { xMin: -LAUNCH_BACK - 0.8, xMax: FIBER_LENGTH + 4, yMin: -4.2, yMax: 4.2 };
}

/** Step-index fibre surfaces: entry face, walls (TIR or Fresnel leak) and the exit face. */
export function stepFiberSurfaces(p: FiberParams): Surface[] {
  const n1 = p.nCore;
  const n2 = claddingIndex(n1, p.NA);
  const wall = (s: Shape): Surface => ({ shape: s, behavior: 'refract', nIn: n1, nOut: n2, wall: true });
  const face = (s: Shape): Surface => ({ shape: s, behavior: 'refract', nIn: n1, nOut: 1 });
  if (!p.bend) {
    const L = FIBER_LENGTH;
    return [
      face({ type: 'segment', ax: 0, ay: -1, bx: 0, by: 1, nx: -1, ny: 0 }),
      wall({ type: 'segment', ax: 0, ay: 1, bx: L, by: 1, nx: 0, ny: 1 }),
      wall({ type: 'segment', ax: 0, ay: -1, bx: L, by: -1, nx: 0, ny: -1 }),
      face({ type: 'segment', ax: L, ay: -1, bx: L, by: 1, nx: 1, ny: 0 }),
    ];
  }
  const g = bendGeometry(p.bendRadius);
  const R = g.Rb;
  const xr = g.cx + R; // centre line of the downward leg
  const yEnd = g.cy - g.straightOut;
  return [
    face({ type: 'segment', ax: 0, ay: -1, bx: 0, by: 1, nx: -1, ny: 0 }),
    wall({ type: 'segment', ax: 0, ay: 1, bx: g.straightIn, by: 1, nx: 0, ny: 1 }),
    wall({ type: 'segment', ax: 0, ay: -1, bx: g.straightIn, by: -1, nx: 0, ny: -1 }),
    // Bend: outer wall radius R + 1 (normal radially out), inner wall R − 1 (core lies outside it)
    wall({ type: 'arc', cx: g.cx, cy: g.cy, r: R + 1, a0: 0, sweep: Math.PI / 2, sign: 1 }),
    wall({ type: 'arc', cx: g.cx, cy: g.cy, r: R - 1, a0: 0, sweep: Math.PI / 2, sign: -1 }),
    wall({ type: 'segment', ax: xr + 1, ay: g.cy, bx: xr + 1, by: yEnd, nx: 1, ny: 0 }),
    wall({ type: 'segment', ax: xr - 1, ay: g.cy, bx: xr - 1, by: yEnd, nx: -1, ny: 0 }),
    face({ type: 'segment', ax: xr - 1, ay: yEnd, bx: xr + 1, by: yEnd, nx: 0, ny: -1 }),
  ];
}

export interface FiberRay {
  path: RayPath;
  launchDeg: number;
  /** Intensity reaching the far end (inside the core, before the exit face) */
  delivered: number;
  /** Wall bounces before the exit */
  bounces: number;
  /** Angle to the axis inside the core (rad) */
  thetaCore: number;
  guided: boolean;
}

/** Launch from air at θ (rad from the fibre axis), focused on the centre of the entry face. */
export function traceStepFiber(p: FiberParams, theta: number): FiberRay {
  const surf = stepFiberSurfaces(p);
  const dx = Math.cos(theta);
  const dy = Math.sin(theta);
  const path = traceRay(surf, -LAUNCH_BACK * dx, -LAUNCH_BACK * dy, dx, dy, LINE_D, 1, {
    bounds: fiberBounds(p),
    maxEvents: 400,
    minIntensity: 1e-3,
  });
  // Delivered: intensity on the last in-core segment (before the exit face refraction)
  let delivered = 0;
  const exited = path.end === 'escaped' && path.nSeg[path.nSeg.length - 1] === 1 && path.events >= 2;
  if (exited) delivered = path.inten[path.inten.length - 2] ?? 0;
  const thetaCore = Math.asin(Math.sin(theta) / p.nCore);
  const n2 = claddingIndex(p.nCore, p.NA);
  return {
    path,
    launchDeg: (theta * 180) / Math.PI,
    delivered,
    bounces: Math.max(0, path.events - 2),
    thetaCore,
    guided: p.nCore * Math.cos(thetaCore) >= n2,
  };
}

/**
 * Graded-index fibre with n²(r) = n₁²(1 − 2Δ r²/a²) in the core. With the ray invariant
 * β = n cos θ, meridional rays obey x'' = −Ω²x exactly: x = A sin(Ωz), Ω = n₁√(2Δ)/β, and
 * the optical path is (1/β)∫n² dz in closed form.
 */
export function traceGradedFiber(p: FiberParams, theta: number, samplesPerRadian = 14): FiberRay {
  const n1 = p.nCore;
  const n2 = claddingIndex(n1, p.NA);
  const Delta = (n1 * n1 - n2 * n2) / (2 * n1 * n1);
  const dx0 = Math.cos(theta);
  const dy0 = Math.sin(theta);
  const pts: number[] = [-LAUNCH_BACK * dx0, -LAUNCH_BACK * dy0, 0, 0];
  const opl: number[] = [0, LAUNCH_BACK];
  const nSeg: number[] = [1];
  const inten: number[] = [1];
  const leaks: Leak[] = [];
  const fr = fresnel(1, n1, Math.cos(theta));
  const I = 1 - fr.R;
  const thetaCore = Math.asin(Math.sin(theta) / n1);
  const beta = n1 * Math.cos(thetaCore);
  const L = FIBER_LENGTH;
  const path: RayPath = {
    lambda: LINE_D,
    pts,
    opl,
    nSeg,
    inten,
    leaks,
    end: 'escaped',
    events: 1,
    dirX: 1,
    dirY: 0,
  };
  const oplAt = (z: number, A: number, Om: number) =>
    (n1 * n1 * (z - 2 * Delta * A * A * (z / 2 - Math.sin(2 * Om * z) / (4 * Om)))) / beta;

  if (Math.abs(thetaCore) < 1e-12) {
    pts.push(L, 0);
    opl.push(LAUNCH_BACK + n1 * L);
    nSeg.push(n1);
    inten.push(I);
  } else {
    const Om = (n1 * Math.sqrt(2 * Delta)) / beta;
    const A = Math.tan(thetaCore) / Om; // amplitude in core radii
    let zEnd = L;
    let escaped = false;
    if (Math.abs(A) >= 1) {
      zEnd = Math.min(L, Math.asin(1 / Math.abs(A)) / Om);
      escaped = zEnd < L;
    }
    const nSamples = Math.max(8, Math.ceil(Om * zEnd * samplesPerRadian));
    for (let i = 1; i <= nSamples; i++) {
      const z = (zEnd * i) / nSamples;
      pts.push(z, A * Math.sin(Om * z));
      opl.push(LAUNCH_BACK + oplAt(z, A, Om));
      const xm = A * Math.sin(Om * (z - zEnd / (2 * nSamples)));
      nSeg.push(n1 * Math.sqrt(Math.max(0, 1 - 2 * Delta * xm * xm)));
      inten.push(I);
    }
    if (escaped) {
      // Leaves the core at r = a and runs straight through the uniform cladding
      const slope = A * Om * Math.cos(Om * zEnd);
      const len = Math.hypot(1, slope);
      leaks.push({ x: zEnd, y: A * Math.sin(Om * zEnd), dx: 1 / len, dy: slope / len, intensity: I });
      path.end = 'lost';
      path.dirX = 1 / len;
      path.dirY = slope / len;
      return { path, launchDeg: (theta * 180) / Math.PI, delivered: 0, bounces: 0, thetaCore, guided: false };
    }
  }
  // Exit face: local index and slope → refraction into air
  const xEnd = pts[pts.length - 1];
  const Om = Math.abs(thetaCore) < 1e-12 ? 0 : (n1 * Math.sqrt(2 * Delta)) / beta;
  const A = Om === 0 ? 0 : Math.tan(thetaCore) / Om;
  const slope = A * Om * Math.cos(Om * L);
  const nLocal = n1 * Math.sqrt(Math.max(0, 1 - 2 * Delta * xEnd * xEnd));
  const sinIn = slope / Math.hypot(1, slope);
  const sinOut = Math.max(-1, Math.min(1, nLocal * sinIn));
  const ox = Math.sqrt(1 - sinOut * sinOut);
  const tail = 3.5;
  pts.push(L + tail * ox, xEnd + tail * sinOut);
  opl.push(opl[opl.length - 1] + tail);
  nSeg.push(1);
  const frOut = fresnel(nLocal, 1, Math.sqrt(1 - sinIn * sinIn));
  inten.push(I * (1 - frOut.R));
  path.events = 2;
  path.dirX = ox;
  path.dirY = sinOut;
  // Guided only if the turning point lies inside the core (|A| < a, i.e. sin²θ_core ≤ 2Δ). A ray
  // with |A| ≥ a that happens to reach the end of the short drawn section still leaves the core
  // further along, so it delivers nothing down a real fibre.
  const guided = A === 0 || Math.abs(A) < 1;
  return { path, launchDeg: (theta * 180) / Math.PI, delivered: guided ? I : 0, bounces: 0, thetaCore, guided };
}

export function traceFiber(p: FiberParams, theta: number): FiberRay {
  return p.profile === 'graded' ? traceGradedFiber(p, theta) : traceStepFiber(p, theta);
}

export const C_LIGHT = 299792458; // m/s

/** Transit time per unit length (s/m) of a guided meridional ray launched at θ_air. */
export function transitTimePerMetre(profile: FiberProfile, nCore: number, NA: number, thetaAir: number): number | null {
  const n2 = claddingIndex(nCore, NA);
  const tc = Math.asin(Math.sin(thetaAir) / nCore);
  if (profile === 'step') {
    if (nCore * Math.cos(tc) < n2) return null;
    return nCore / (C_LIGHT * Math.cos(tc));
  }
  const Delta = (nCore * nCore - n2 * n2) / (2 * nCore * nCore);
  if (Math.sin(tc) * Math.sin(tc) > 2 * Delta + 1e-15) return null;
  const u = Math.cos(tc);
  return (nCore * (1 + u * u)) / (2 * C_LIGHT * u);
}

export interface ModalDispersion {
  /** Spread in arrival time over the full acceptance cone (s per km) */
  stepSpread: number;
  gradedSpread: number;
  /** Histograms of arrival-time excess (ns) for a uniformly filled launch cone */
  bins: number[]; // bin centres (ns)
  stepHist: number[];
  gradedHist: number[];
}

export function modalDispersion(nCore: number, NA: number, lengthKm = 1, binCount = 60, samples = 4000): ModalDispersion {
  const L = lengthKm * 1000;
  const n2 = claddingIndex(nCore, NA);
  const Delta = (nCore * nCore - n2 * n2) / (2 * nCore * nCore);
  const stepSpread = ((nCore * L) / C_LIGHT) * (nCore / n2 - 1);
  // Graded: excess (n₁L/c)(1 − u)²/(2u) with u = cos θ at the edge of the guided cone
  const uMin = Math.sqrt(1 - 2 * Delta);
  const gradedSpread = ((nCore * L) / C_LIGHT) * ((1 - uMin) * (1 - uMin)) / (2 * uMin);
  const tMax = stepSpread * 1e9 * 1.04;
  const bins = Array.from({ length: binCount }, (_, i) => ((i + 0.5) * tMax) / binCount);
  const stepHist = new Array(binCount).fill(0);
  const gradedHist = new Array(binCount).fill(0);
  const t0 = (nCore * L) / C_LIGHT;
  const thetaA = acceptanceAngle(NA);
  for (let i = 0; i < samples; i++) {
    const th = -thetaA + ((i + 0.5) * 2 * thetaA) / samples;
    const ts = transitTimePerMetre('step', nCore, NA, th);
    const tg = transitTimePerMetre('graded', nCore, NA, th);
    if (ts !== null) {
      const b = Math.min(binCount - 1, Math.floor((((ts * L - t0) * 1e9) / tMax) * binCount));
      stepHist[Math.max(0, b)]++;
    }
    if (tg !== null) {
      const b = Math.min(binCount - 1, Math.floor((((tg * L - t0) * 1e9) / tMax) * binCount));
      gradedHist[Math.max(0, b)]++;
    }
  }
  return { stepSpread, gradedSpread, bins, stepHist, gradedHist };
}

/**
 * Bend radius (core radii) above which every ray travelling parallel to the axis stays trapped:
 * the ray hugging the inner wall meets the outer wall at sin i = (R − 1)/(R + 1), and TIR needs
 * sin i ≥ n₂/n₁, so R ≥ (n₁ + n₂)/(n₁ − n₂). Inclined rays leak at even larger radii.
 */
export function safeBendRadius(nCore: number, NA: number): number {
  const n2 = claddingIndex(nCore, NA);
  return (nCore + n2) / (nCore - n2);
}

// ---------------------------------------------------------------------------
// Lens-system analysis used by the UI
// ---------------------------------------------------------------------------

export interface LensAnalysis {
  params: LensParams;
  layout: LensLayout;
  elements: ElementInfo[];
  wavelengths: number[];
  /** Fans drawn on screen (one per wavelength) */
  fans: { lambda: number; rays: FanRay[] }[];
  principal: PrincipalRay[];
  /** Best focus of a dense fan, per wavelength */
  focus: { lambda: number; result: FocusResult | null }[];
  /** Thin-lens images at the d-line (intermediate, final) */
  predicted: Conjugate[];
  /** Beam mode: where each ray crosses the chief ray, per wavelength */
  crossings: { lambda: number; pts: { h: number; x: number }[] }[];
  /** Exact paraxial focal length of each element at the d-line, C-line and F-line */
  focal: { d: number; C: number; F: number }[];
}

const DISPLAY_RAYS = 17;
const ANALYSIS_RAYS = 61;

export function analyzeLens(p: LensParams, white: boolean): LensAnalysis {
  const layout = lensLayout(p);
  const elements = lensElements(p);
  const expectedEvents = expectedElementEvents(elements);
  const expectedDirX = isMirror(p.element) ? -1 : 1;
  const wavelengths = white ? [LINE_C, LINE_D, LINE_F] : [LINE_D];
  const fans: LensAnalysis['fans'] = [];
  const focus: LensAnalysis['focus'] = [];
  const crossings: LensAnalysis['crossings'] = [];
  let principal: PrincipalRay[] = [];
  for (const lam of wavelengths) {
    const surf = lensSurfaces(p, elements, lam);
    fans.push({ lambda: lam, rays: traceFan(p, elements, surf, lam, DISPLAY_RAYS) });
    const dense = traceFan(p, elements, surf, lam, ANALYSIS_RAYS);
    focus.push({ lambda: lam, result: bestFocus(dense.map((r) => r.path), expectedEvents, expectedDirX) });
    if (p.source === 'beam') crossings.push({ lambda: lam, pts: axisCrossings(dense, expectedEvents, expectedDirX) });
    if (lam === LINE_D) principal = tracePrincipal(p, elements, surf, lam);
  }
  // Thin-lens prediction: design focal lengths at the d-line, distances from the lens centre
  const predicted = conjugateChain(p, elements, LINE_D);
  const focal = elements.map((e) => {
    const isMir = e.kind === 'ideal-mirror' || e.kind === 'real-mirror';
    if (isMir) return { d: e.fD, C: e.fD, F: e.fD };
    if (e.lens) return { d: realLensFocal(e.lens, LINE_D), C: realLensFocal(e.lens, LINE_C), F: realLensFocal(e.lens, LINE_F) };
    return { d: e.fD, C: thinLensFocal(e.fD, LINE_C), F: thinLensFocal(e.fD, LINE_F) };
  });
  return { params: p, layout, elements, wavelengths, fans, principal, focus, predicted, crossings, focal };
}

/** Image distance from the last element (+ = real side) for a conjugate point. */
export function imageDistance(p: LensParams, layout: LensLayout, c: Conjugate): number {
  if (c.inf) return Infinity;
  const xLast = layout.x2 ?? layout.x1;
  return isMirror(p.element) ? xLast - c.x : c.x - xLast;
}

export interface CurvePoint {
  x: number;
  y: number;
}

/** Thin-lens image distance vs object distance at the d-line, plus traced best focus for real optics. */
export function imageCurve(p: LensParams, samples = 90): { thin: CurvePoint[]; traced: CurvePoint[] } {
  const layout = lensLayout(p);
  const thin: CurvePoint[] = [];
  const traced: CurvePoint[] = [];
  const elements = lensElements(p);
  const dMin = minObjectDistance(p);
  for (let i = 0; i <= samples; i++) {
    const d = dMin + ((layout.objMax - dMin) * i) / samples;
    const q: LensParams = { ...p, source: 'object', objectDist: d };
    const chain = conjugateChain(q, elements, LINE_D);
    thin.push({ x: d, y: imageDistance(q, layout, chain[chain.length - 1]) });
  }
  if (p.model !== 'ideal') {
    const expectedEvents = expectedElementEvents(elements);
    const expectedDirX = isMirror(p.element) ? -1 : 1;
    const n = 36;
    for (let i = 0; i <= n; i++) {
      const d = dMin + ((layout.objMax - dMin) * i) / n;
      const q: LensParams = { ...p, source: 'object', objectDist: d };
      const surf = lensSurfaces(q, elements, LINE_D);
      const fan = traceFan(q, elements, surf, LINE_D, 31);
      const bf = bestFocus(fan.map((r) => r.path), expectedEvents, expectedDirX);
      if (bf && !bf.atInfinity) traced.push({ x: d, y: imageDistance(q, layout, { inf: false, x: bf.x, y: bf.y }) });
    }
  }
  return { thin, traced };
}
