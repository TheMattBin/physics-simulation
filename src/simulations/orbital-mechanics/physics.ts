/**
 * Pure orbital-mechanics engine (zero React/DOM imports, verifiable in Node).
 *
 *  1. Two-body Kepler motion propagated EXACTLY with Stumpff-function universal variables
 *     (one formula for ellipses, parabolas and hyperbolas), plus orbital elements, the
 *     Runge–Lenz (eccentricity) vector and equal-area sectors.
 *  2. Hohmann transfers between circular coplanar orbits: Δv budget, time of flight,
 *     launch-window phase angle and synodic period.
 *  3. The circular restricted three-body problem (CR3BP) in the rotating frame: Lagrange
 *     points, Jacobi constant, zero-velocity curves and an adaptive Dormand–Prince 5(4)
 *     integrator, used for Trojan tadpoles, horseshoes, the L1 saddle and a Jupiter flyby.
 *
 * Solar-system units: AU, years and solar masses, so GM_sun = 4π² AU³/yr² and T² = a³.
 * CR3BP units: primary separation 1, total mass 1, angular velocity 1 (period 2π).
 */

export type OrbitScenario = 'kepler' | 'transfer' | 'three-body';

export const GM_SUN = 4 * Math.PI * Math.PI; // AU³ / yr²
export const AU_KM = 1.495978707e8;
export const YEAR_S = 365.25 * 86400;
export const DAYS_PER_YEAR = 365.25;
export const KMS_PER_AU_PER_YR = AU_KM / YEAR_S; // ≈ 4.7405 km/s
export const EARTH_ORBITAL_SPEED_KMS = 2 * Math.PI * KMS_PER_AU_PER_YR; // ≈ 29.78 km/s

export interface StateVector {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface PlanetInfo {
  id: 'mercury' | 'venus' | 'earth' | 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune';
  name: string;
  aAU: number; // semi-major axis
  periodYr: number; // measured sidereal period (for the Kepler III data plot)
  color: string;
}

export const PLANETS: PlanetInfo[] = [
  { id: 'mercury', name: 'Mercury', aAU: 0.387098, periodYr: 0.2408467, color: '#94a3b8' },
  { id: 'venus', name: 'Venus', aAU: 0.723332, periodYr: 0.61519726, color: '#fbbf24' },
  { id: 'earth', name: 'Earth', aAU: 1.0, periodYr: 1.0000174, color: '#38bdf8' },
  { id: 'mars', name: 'Mars', aAU: 1.523679, periodYr: 1.8808476, color: '#fb7185' },
  { id: 'jupiter', name: 'Jupiter', aAU: 5.2044, periodYr: 11.862615, color: '#f59e0b' },
  { id: 'saturn', name: 'Saturn', aAU: 9.5826, periodYr: 29.447498, color: '#fde68a' },
  { id: 'uranus', name: 'Uranus', aAU: 19.2184, periodYr: 84.016846, color: '#67e8f9' },
  { id: 'neptune', name: 'Neptune', aAU: 30.110387, periodYr: 164.79132, color: '#818cf8' },
];

export function planetById(id: PlanetInfo['id']): PlanetInfo {
  return PLANETS.find((p) => p.id === id) ?? PLANETS[2];
}

// ============================================================================
// 1. EXACT TWO-BODY (KEPLER) PROPAGATION
// ============================================================================

/** Stumpff C(z) = (1 − cos√z)/z, written without cancellation (series for small |z|). */
export function stumpffC(z: number): number {
  if (z > 0.1) {
    const s = Math.sin(0.5 * Math.sqrt(z));
    return (2 * s * s) / z;
  }
  if (z < -0.1) {
    const s = Math.sinh(0.5 * Math.sqrt(-z));
    return (2 * s * s) / -z;
  }
  return 1 / 2 - z / 24 + (z * z) / 720 - (z * z * z) / 40320 + (z * z * z * z) / 3628800;
}

/** Stumpff S(z) = (√z − sin√z)/√z³ (series for small |z|). */
export function stumpffS(z: number): number {
  if (z > 0.1) {
    const s = Math.sqrt(z);
    return (s - Math.sin(s)) / (s * s * s);
  }
  if (z < -0.1) {
    const s = Math.sqrt(-z);
    return (Math.sinh(s) - s) / (s * s * s);
  }
  return (
    1 / 6 - z / 120 + (z * z) / 5040 - (z * z * z) / 362880 + (z * z * z * z) / 39916800
  );
}

/**
 * Propagate a two-body state by dt with universal variables (Curtis, Alg. 3.3–3.4).
 * Exact for every conic; Newton's method converges monotonically because dF/dχ = r > 0.
 * Intended for modest dt (a frame, or a fraction of an orbit).
 */
export function propagateKepler(s: StateVector, dt: number, mu: number): StateVector {
  if (dt === 0) return { ...s };
  const r0 = Math.hypot(s.x, s.y);
  const v0sq = s.vx * s.vx + s.vy * s.vy;
  const rdotv = s.x * s.vx + s.y * s.vy;
  const sqrtMu = Math.sqrt(mu);
  const alpha = 2 / r0 - v0sq / mu; // 1/a (0 for a parabola, < 0 for a hyperbola)
  const sigma = rdotv / sqrtMu;

  let chi = (sqrtMu * dt) / r0;
  for (let i = 0; i < 80; i++) {
    const chi2 = chi * chi;
    const z = alpha * chi2;
    const C = stumpffC(z);
    const S = stumpffS(z);
    const F = sigma * chi2 * C + (1 - alpha * r0) * chi2 * chi * S + r0 * chi - sqrtMu * dt;
    const dF = sigma * chi * (1 - z * S) + (1 - alpha * r0) * chi2 * C + r0;
    const delta = F / dF;
    chi -= delta;
    if (Math.abs(delta) <= 1e-15 * Math.max(1, Math.abs(chi))) break;
  }

  const chi2 = chi * chi;
  const z = alpha * chi2;
  const C = stumpffC(z);
  const S = stumpffS(z);
  const f = 1 - (chi2 / r0) * C;
  const g = dt - (chi2 * chi * S) / sqrtMu;
  const x = f * s.x + g * s.vx;
  const y = f * s.y + g * s.vy;
  const r = Math.hypot(x, y);
  const fdot = (sqrtMu / (r * r0)) * chi * (z * S - 1);
  const gdot = 1 - (chi2 / r) * C;
  return { x, y, vx: fdot * s.x + gdot * s.vx, vy: fdot * s.y + gdot * s.vy };
}

export interface OrbitElements {
  energy: number; // specific orbital energy ε = v²/2 − μ/r
  h: number; // specific angular momentum (z component)
  a: number; // semi-major axis (negative for hyperbolas, Infinity for a parabola)
  e: number; // eccentricity
  ex: number; // eccentricity (Runge–Lenz / μ) vector, pointing to periapsis
  ey: number;
  periapsis: number;
  apoapsis: number; // Infinity when unbound
  period: number; // Infinity when unbound
  bound: boolean;
  kind: 'circle' | 'ellipse' | 'parabola' | 'hyperbola';
}

export function orbitElements(s: StateVector, mu: number): OrbitElements {
  const r = Math.hypot(s.x, s.y);
  const v2 = s.vx * s.vx + s.vy * s.vy;
  const rdotv = s.x * s.vx + s.y * s.vy;
  const energy = 0.5 * v2 - mu / r;
  const h = s.x * s.vy - s.y * s.vx;
  const ex = ((v2 - mu / r) * s.x - rdotv * s.vx) / mu;
  const ey = ((v2 - mu / r) * s.y - rdotv * s.vy) / mu;
  const e = Math.hypot(ex, ey);
  const p = (h * h) / mu;
  // One threshold, relative to the local potential μ/r, decides parabola vs. bound/unbound, so
  // round-off (e.g. ε = −4e-15 at k = √2) can never give a "bound" orbit with a = ∞
  const parabolic = Math.abs(energy) < 1e-12 * (mu / r);
  const bound = !parabolic && energy < 0;
  const a = parabolic ? Number.POSITIVE_INFINITY : -mu / (2 * energy);
  const kind: OrbitElements['kind'] = parabolic
    ? 'parabola'
    : e < 1e-6
      ? 'circle'
      : bound
        ? 'ellipse'
        : 'hyperbola';
  return {
    energy,
    h,
    a,
    e,
    ex,
    ey,
    periapsis: p / (1 + e),
    apoapsis: bound ? p / (1 - e) : Number.POSITIVE_INFINITY,
    period: bound ? 2 * Math.PI * Math.sqrt((a * a * a) / mu) : Number.POSITIVE_INFINITY,
    bound,
    kind,
  };
}

/** Points along the osculating conic, r(ν) = p / (1 + e cos(ν − ω)), as a flat [x, y, …] list. */
export function conicPolyline(el: OrbitElements, mu: number, maxR: number, n = 360): number[] {
  const p = (el.h * el.h) / mu;
  const omega = Math.atan2(el.ey, el.ex);
  const sense = el.h >= 0 ? 1 : -1;
  const pts: number[] = [];
  const nuMax = el.e < 1 ? Math.PI : Math.acos(-1 / el.e) - 1e-3;
  for (let i = 0; i <= n; i++) {
    const nu = -nuMax + (2 * nuMax * i) / n;
    const denom = 1 + el.e * Math.cos(nu);
    if (denom <= 1e-9) continue;
    const r = p / denom;
    if (r > maxR) continue;
    const ang = omega + sense * nu;
    pts.push(r * Math.cos(ang), r * Math.sin(ang));
  }
  return pts;
}

/**
 * Kepler's second law: sectors swept in equal times from the launch state. Each sector is a
 * flat [x, y, …] arc (the focus is the origin) and every sector's area equals |h|·Δt/2.
 */
export function equalAreaSectors(
  launch: StateVector,
  mu: number,
  sectorDt: number,
  count: number,
  samplesPerSector = 24,
): number[][] {
  const sectors: number[][] = [];
  let s = { ...launch };
  const sub = sectorDt / samplesPerSector;
  for (let k = 0; k < count; k++) {
    const arc: number[] = [s.x, s.y];
    for (let j = 0; j < samplesPerSector; j++) {
      s = propagateKepler(s, sub, mu);
      arc.push(s.x, s.y);
    }
    sectors.push(arc);
  }
  return sectors;
}

/** Shoelace area of the fan polygon (origin + arc), used to verify equal areas. */
export function sectorArea(arc: number[]): number {
  let area = 0;
  for (let i = 0; i + 3 < arc.length; i += 2) {
    area += arc[i] * arc[i + 3] - arc[i + 2] * arc[i + 1];
  }
  return 0.5 * Math.abs(area);
}

// ============================================================================
// 2. HOHMANN TRANSFERS & LAUNCH WINDOWS (heliocentric, circular coplanar planets)
// ============================================================================

export interface HohmannPlan {
  r1: number;
  r2: number;
  aTransfer: number;
  dv1: number; // AU/yr, signed (+ prograde, − retrograde)
  dv2: number; // AU/yr, signed
  timeOfFlightYr: number;
  phaseAngleRad: number; // target must lead the origin planet by this angle at launch
  synodicPeriodYr: number;
}

export function hohmannTransfer(r1: number, r2: number, mu = GM_SUN): HohmannPlan {
  const aT = 0.5 * (r1 + r2);
  const vCirc1 = Math.sqrt(mu / r1);
  const vCirc2 = Math.sqrt(mu / r2);
  const vDepart = Math.sqrt(mu * (2 / r1 - 1 / aT));
  const vArrive = Math.sqrt(mu * (2 / r2 - 1 / aT));
  const tof = Math.PI * Math.sqrt((aT * aT * aT) / mu);
  const n2 = Math.sqrt(mu / (r2 * r2 * r2));
  const T1 = 2 * Math.PI * Math.sqrt((r1 * r1 * r1) / mu);
  const T2 = 2 * Math.PI * Math.sqrt((r2 * r2 * r2) / mu);
  return {
    r1,
    r2,
    aTransfer: aT,
    dv1: vDepart - vCirc1,
    dv2: vCirc2 - vArrive,
    timeOfFlightYr: tof,
    phaseAngleRad: wrapAngle(Math.PI - n2 * tof),
    synodicPeriodYr: 1 / Math.abs(1 / T1 - 1 / T2),
  };
}

/** Wrap an angle to (−π, π]. */
export function wrapAngle(a: number): number {
  let w = a % (2 * Math.PI);
  if (w <= -Math.PI) w += 2 * Math.PI;
  if (w > Math.PI) w -= 2 * Math.PI;
  return w;
}

/** Mean motion n = 2π/T of a circular heliocentric orbit of radius a (rad/yr). */
export function meanMotion(aAU: number, mu = GM_SUN): number {
  return Math.sqrt(mu / (aAU * aAU * aAU));
}

/** Time until the phase angle φ(t) = φ₀ + (n_target − n_origin)·t next equals φ_required. */
export function timeToNextWindowYr(
  phaseNow: number,
  phaseRequired: number,
  nOrigin: number,
  nTarget: number,
): number {
  const rate = nTarget - nOrigin;
  if (Math.abs(rate) < 1e-12) return Number.POSITIVE_INFINITY;
  let gap = (phaseRequired - phaseNow) / rate;
  const period = (2 * Math.PI) / Math.abs(rate);
  gap %= period;
  if (gap < 0) gap += period;
  return gap;
}

// ============================================================================
// 3. CIRCULAR RESTRICTED THREE-BODY PROBLEM (rotating frame)
// ============================================================================

/** Routh's critical mass ratio: L4/L5 are linearly stable only for μ < μ_c ≈ 0.03852. */
export const ROUTH_CRITICAL_MU = 0.5 * (1 - Math.sqrt(23 / 27));

export const SUN_JUPITER_MU = 9.537e-4;
export const JUPITER_A_AU = 5.2044;
/** Sun–Jupiter CR3BP speed unit (Jupiter's orbital speed) in km/s. */
export const SUN_JUPITER_SPEED_KMS =
  ((2 * Math.PI * JUPITER_A_AU) / Math.pow(JUPITER_A_AU, 1.5)) * KMS_PER_AU_PER_YR;

/** 2Ω(x, y) = x² + y² + 2(1 − μ)/r₁ + 2μ/r₂ (the Jacobi "potential"). */
export function twoOmega(x: number, y: number, mu: number): number {
  const r1 = Math.hypot(x + mu, y);
  const r2 = Math.hypot(x - 1 + mu, y);
  return x * x + y * y + (2 * (1 - mu)) / r1 + (2 * mu) / r2;
}

/** Jacobi constant C = 2Ω − |v_rot|², conserved along every CR3BP trajectory. */
export function jacobiConstant(x: number, y: number, vx: number, vy: number, mu: number): number {
  return twoOmega(x, y, mu) - (vx * vx + vy * vy);
}

export interface LagrangePoints {
  L1: [number, number];
  L2: [number, number];
  L3: [number, number];
  L4: [number, number];
  L5: [number, number];
}

function collinearForce(x: number, mu: number): number {
  const d1 = x + mu;
  const d2 = x - 1 + mu;
  return x - ((1 - mu) * d1) / Math.abs(d1 * d1 * d1) - (mu * d2) / Math.abs(d2 * d2 * d2);
}

function bisect(f: (x: number) => number, lo: number, hi: number): number {
  let a = lo;
  let b = hi;
  let fa = f(a);
  for (let i = 0; i < 200; i++) {
    const m = 0.5 * (a + b);
    const fm = f(m);
    if (fm === 0) return m;
    if (Math.sign(fm) === Math.sign(fa)) {
      a = m;
      fa = fm;
    } else {
      b = m;
    }
  }
  return 0.5 * (a + b);
}

export function lagrangePoints(mu: number): LagrangePoints {
  const eps = 1e-9;
  const f = (x: number) => collinearForce(x, mu);
  return {
    L1: [bisect(f, -mu + eps, 1 - mu - eps), 0],
    L2: [bisect(f, 1 - mu + eps, 2.5), 0],
    L3: [bisect(f, -2.5, -mu - eps), 0],
    L4: [0.5 - mu, Math.sqrt(3) / 2],
    L5: [0.5 - mu, -Math.sqrt(3) / 2],
  };
}

export function lagrangeJacobi(mu: number): { L1: number; L2: number; L3: number; L4: number } {
  const lp = lagrangePoints(mu);
  return {
    L1: twoOmega(lp.L1[0], 0, mu),
    L2: twoOmega(lp.L2[0], 0, mu),
    L3: twoOmega(lp.L3[0], 0, mu),
    L4: twoOmega(lp.L4[0], lp.L4[1], mu),
  };
}

export interface Cr3bpParticle {
  x: number;
  y: number;
  vx: number; // rotating-frame velocity
  vy: number;
  t: number; // time since release (rotating-frame units; 2π = one primary orbit)
  h: number; // current adaptive step size
  C0: number; // Jacobi constant at release
  maxJacobiDrift: number;
  status: 'active' | 'collided' | 'escaped';
  trail: number[]; // flat [x, y, t, …] in rotating coordinates
}

export function createParticle(x: number, y: number, vx: number, vy: number, mu: number): Cr3bpParticle {
  return {
    x,
    y,
    vx,
    vy,
    t: 0,
    h: 1e-3,
    C0: jacobiConstant(x, y, vx, vy, mu),
    maxJacobiDrift: 0,
    status: 'active',
    trail: [x, y, 0],
  };
}

/** Rotating-frame equations of motion: ẍ − 2ẏ = ∂Ω/∂x, ÿ + 2ẋ = ∂Ω/∂y. */
function cr3bpRhs(s: Float64Array, mu: number, out: Float64Array): void {
  const x = s[0];
  const y = s[1];
  const vx = s[2];
  const vy = s[3];
  const d1 = x + mu;
  const d2 = x - 1 + mu;
  const r1sq = d1 * d1 + y * y;
  const r2sq = d2 * d2 + y * y;
  const k1 = (1 - mu) / (r1sq * Math.sqrt(r1sq));
  const k2 = mu / (r2sq * Math.sqrt(r2sq));
  out[0] = vx;
  out[1] = vy;
  out[2] = 2 * vy + x - k1 * d1 - k2 * d2;
  out[3] = -2 * vx + y - k1 * y - k2 * y;
}

// Dormand–Prince 5(4) tableau
const A21 = 1 / 5;
const A31 = 3 / 40;
const A32 = 9 / 40;
const A41 = 44 / 45;
const A42 = -56 / 15;
const A43 = 32 / 9;
const A51 = 19372 / 6561;
const A52 = -25360 / 2187;
const A53 = 64448 / 6561;
const A54 = -212 / 729;
const A61 = 9017 / 3168;
const A62 = -355 / 33;
const A63 = 46732 / 5247;
const A64 = 49 / 176;
const A65 = -5103 / 18656;
const B1 = 35 / 384;
const B3 = 500 / 1113;
const B4 = 125 / 192;
const B5 = -2187 / 6784;
const B6 = 11 / 84;
const E1 = 71 / 57600;
const E3 = -71 / 16695;
const E4 = 71 / 1920;
const E5 = -17253 / 339200;
const E6 = 22 / 525;
const E7 = -1 / 40;

const dpY = new Float64Array(4);
const dpTmp = new Float64Array(4);
const dpOut = new Float64Array(4);
const dpK = [1, 2, 3, 4, 5, 6, 7].map(() => new Float64Array(4));

export interface Cr3bpLimits {
  collideR1: number; // capture radius around the large primary
  collideR2: number; // capture radius around the small primary
  escapeR: number;
}

export const DEFAULT_LIMITS: Cr3bpLimits = { collideR1: 0.002, collideR2: 2e-4, escapeR: 4 };

/** Max Dormand–Prince steps per call, so a near-collision can't freeze a frame. */
const MAX_STEPS_PER_CALL = 20000;

/**
 * Advance one particle by up to `duration` with adaptive Dormand–Prince 5(4) steps (mixed
 * absolute/relative tolerance `tol`), recording the Jacobi-constant drift and a trail.
 * If a close approach needs more than MAX_STEPS_PER_CALL steps it stops early and p.t shows
 * how far it got; callers pass `targetTime − p.t` so the next call catches up.
 * A trail point is saved after moving `trailStep` OR after `trailDt` of time, so particles
 * nearly at rest in the rotating frame still trace smooth curves in the inertial view.
 */
export function advanceParticle(
  p: Cr3bpParticle,
  duration: number,
  mu: number,
  tol = 1e-11,
  limits: Cr3bpLimits = DEFAULT_LIMITS,
  trailStep = 0.004,
  maxTrailPoints = 1800,
  trailDt = 0.1,
): void {
  if (p.status !== 'active' || duration <= 0) return;
  const [k1, k2, k3, k4, k5, k6, k7] = dpK;
  dpY[0] = p.x;
  dpY[1] = p.y;
  dpY[2] = p.vx;
  dpY[3] = p.vy;
  let t = 0;
  let h = Math.min(p.h, duration);
  let steps = 0;

  while (t < duration - 1e-15) {
    if (++steps > MAX_STEPS_PER_CALL) break;
    const hTry = Math.min(h, duration - t);
    cr3bpRhs(dpY, mu, k1);
    for (let i = 0; i < 4; i++) dpTmp[i] = dpY[i] + hTry * A21 * k1[i];
    cr3bpRhs(dpTmp, mu, k2);
    for (let i = 0; i < 4; i++) dpTmp[i] = dpY[i] + hTry * (A31 * k1[i] + A32 * k2[i]);
    cr3bpRhs(dpTmp, mu, k3);
    for (let i = 0; i < 4; i++) dpTmp[i] = dpY[i] + hTry * (A41 * k1[i] + A42 * k2[i] + A43 * k3[i]);
    cr3bpRhs(dpTmp, mu, k4);
    for (let i = 0; i < 4; i++)
      dpTmp[i] = dpY[i] + hTry * (A51 * k1[i] + A52 * k2[i] + A53 * k3[i] + A54 * k4[i]);
    cr3bpRhs(dpTmp, mu, k5);
    for (let i = 0; i < 4; i++)
      dpTmp[i] =
        dpY[i] + hTry * (A61 * k1[i] + A62 * k2[i] + A63 * k3[i] + A64 * k4[i] + A65 * k5[i]);
    cr3bpRhs(dpTmp, mu, k6);
    for (let i = 0; i < 4; i++)
      dpOut[i] = dpY[i] + hTry * (B1 * k1[i] + B3 * k3[i] + B4 * k4[i] + B5 * k5[i] + B6 * k6[i]);
    cr3bpRhs(dpOut, mu, k7);

    let errNorm = 0;
    for (let i = 0; i < 4; i++) {
      const err =
        hTry * (E1 * k1[i] + E3 * k3[i] + E4 * k4[i] + E5 * k5[i] + E6 * k6[i] + E7 * k7[i]);
      const scale = tol * (1 + Math.max(Math.abs(dpY[i]), Math.abs(dpOut[i])));
      errNorm = Math.max(errNorm, Math.abs(err) / scale);
    }

    if (errNorm <= 1) {
      t += hTry;
      for (let i = 0; i < 4; i++) dpY[i] = dpOut[i];
      const x = dpY[0];
      const y = dpY[1];
      const r1 = Math.hypot(x + mu, y);
      const r2 = Math.hypot(x - 1 + mu, y);
      if (r1 < limits.collideR1 || r2 < limits.collideR2) p.status = 'collided';
      else if (Math.hypot(x, y) > limits.escapeR) p.status = 'escaped';
      const n = p.trail.length;
      if (
        Math.hypot(x - p.trail[n - 3], y - p.trail[n - 2]) > trailStep ||
        p.t + t - p.trail[n - 1] > trailDt ||
        p.status !== 'active'
      ) {
        p.trail.push(x, y, p.t + t);
        if (p.trail.length > maxTrailPoints * 3) p.trail.splice(0, p.trail.length - maxTrailPoints * 3);
      }
      if (p.status !== 'active') break;
    }
    // Standard step-size controller; only grow h from steps that were not truncated
    const factor = errNorm === 0 ? 5 : Math.min(5, Math.max(0.2, 0.9 * Math.pow(errNorm, -0.2)));
    if (hTry === h || errNorm > 1) h = hTry * factor;
  }

  p.x = dpY[0];
  p.y = dpY[1];
  p.vx = dpY[2];
  p.vy = dpY[3];
  p.t += t;
  p.h = Math.max(1e-9, h);
  const drift = Math.abs(jacobiConstant(p.x, p.y, p.vx, p.vy, mu) - p.C0);
  if (drift > p.maxJacobiDrift) p.maxJacobiDrift = drift;
}

/** Inertial (barycentric) state from rotating-frame state at time t (ω = 1). */
export function rotatingToInertial(
  x: number,
  y: number,
  vx: number,
  vy: number,
  t: number,
): StateVector {
  const c = Math.cos(t);
  const s = Math.sin(t);
  // v_inertial = R(t)(v_rot + ẑ × r)
  const ux = vx - y;
  const uy = vy + x;
  return { x: c * x - s * y, y: s * x + c * y, vx: c * ux - s * uy, vy: s * ux + c * uy };
}

/**
 * Barycentric inertial energy ε = v²/2 − (1 − μ)/r₁ − μ/r₂ and angular momentum h = (r × v)_z.
 * Neither is conserved (the potential rotates), but ε − h = −C/2 exactly: the Jacobi integral.
 */
export function inertialEnergyAndMomentum(
  p: Pick<Cr3bpParticle, 'x' | 'y' | 'vx' | 'vy'>,
  mu: number,
): { energy: number; angularMomentum: number; speed: number } {
  const ux = p.vx - p.y;
  const uy = p.vy + p.x;
  const r1 = Math.hypot(p.x + mu, p.y);
  const r2 = Math.hypot(p.x - 1 + mu, p.y);
  const v2 = ux * ux + uy * uy;
  return {
    energy: 0.5 * v2 - (1 - mu) / r1 - mu / r2,
    angularMomentum: p.x * uy - p.y * ux,
    speed: Math.sqrt(v2),
  };
}

/**
 * Osculating two-body orbit about the large primary alone (the "heliocentric" orbit), valid
 * away from the small primary: energy ε = v²/2 − (1 − μ)/r, semi-major axis and speed.
 */
export function heliocentricOrbit(
  p: Pick<Cr3bpParticle, 'x' | 'y' | 'vx' | 'vy'>,
  mu: number,
): { energy: number; a: number; e: number; speed: number } {
  const ux = p.vx - p.y;
  const uy = p.vy + p.x + mu; // inertial velocity minus the Sun's own velocity (0, −μ)
  const rx = p.x + mu;
  const ry = p.y;
  const r = Math.hypot(rx, ry);
  const v2 = ux * ux + uy * uy;
  const gm = 1 - mu;
  const energy = 0.5 * v2 - gm / r;
  const h = rx * uy - ry * ux;
  return {
    energy,
    a: -gm / (2 * energy),
    e: Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (gm * gm))),
    speed: Math.sqrt(v2),
  };
}

export type ThreeBodyPresetId = 'trojans' | 'routh' | 'horseshoe' | 'l1-saddle' | 'flyby';

export interface ThreeBodySetup {
  mu: number;
  particles: Cr3bpParticle[];
  frame: 'rotating' | 'inertial';
}

/** Deterministic pseudo-random sequence for reproducible swarms. */
function seeded(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Swarm released at rest (rotating frame) near L4, displaced along the orbit by up to ±maxDeg. */
export function trojanSwarm(mu: number, count = 28, maxDeg = 9, seed = 7): Cr3bpParticle[] {
  const rnd = seeded(seed);
  const out: Cr3bpParticle[] = [];
  for (let i = 0; i < count; i++) {
    const dTheta = ((2 * rnd() - 1) * maxDeg * Math.PI) / 180;
    const dr = (2 * rnd() - 1) * 0.004;
    const theta = Math.PI / 3 + dTheta;
    const r = 1 + dr;
    // L4 sits at distance 1 from both primaries; measure the angle about the large primary
    const x = -mu + r * Math.cos(theta);
    const y = r * Math.sin(theta);
    out.push(createParticle(x, y, 0, 0, mu));
  }
  return out;
}

/**
 * Release on the far side (near L3) at radius 1 + δ on a locally circular orbit: in the rotating
 * frame it drifts slowly toward the small primary and is turned back before reaching it.
 */
export function horseshoeParticles(mu: number, deltas = [0.006, 0.009, 0.012]): Cr3bpParticle[] {
  return deltas.map((d) => {
    const r = 1 + d;
    const x = -mu - r;
    // Inertial circular speed about the large primary is √((1−μ)/r); subtract frame rotation ω·r
    const vTan = Math.sqrt((1 - mu) / r) - r;
    // Counter-clockwise tangent at angle π is (0, −1)
    return createParticle(x, 0, 0, -vTan, mu);
  });
}

/**
 * A tiny cloud released at rest around L1, an unstable saddle point. With a 1e-5 spread it
 * balances for ~0.4 primary orbits before peeling off toward both primaries (Earth–Moon μ).
 */
export function l1Cloud(mu: number, count = 18, spread = 1e-5, seed = 11): Cr3bpParticle[] {
  const rnd = seeded(seed);
  const lp = lagrangePoints(mu);
  const out: Cr3bpParticle[] = [];
  for (let i = 0; i < count; i++) {
    const a = rnd() * 2 * Math.PI;
    const rr = spread * Math.sqrt(rnd());
    out.push(createParticle(lp.L1[0] + rr * Math.cos(a), rr * Math.sin(a), 0, 0, mu));
  }
  return out;
}

/** Mirror symmetry of the CR3BP: (x, y, vx, vy, t) → (x, −y, −vx, vy, −t) maps solutions to solutions. */
function mirrorInTime(p: Cr3bpParticle, mu: number): Cr3bpParticle {
  return createParticle(p.x, -p.y, -p.vx, p.vy, mu);
}

/**
 * A Jupiter gravity assist, specified at closest approach and integrated backwards (via the
 * mirror symmetry) for `leadTime`, so the forward run from the returned state reproduces it.
 * Periapsis is at distance d on Jupiter's −y side (behind it, since Jupiter moves +y), where the
 * Jupiter-relative inertial velocity is (sense·v_p, 0) with v_p = √(v∞² + 2μ/d).
 */
export function flybyParticle(
  mu = SUN_JUPITER_MU,
  d = 0.006,
  vInf = 0.42,
  sense: 1 | -1 = 1,
  leadTime = 1.6,
): Cr3bpParticle {
  const jx = 1 - mu;
  const vp = Math.sqrt(vInf * vInf + (2 * mu) / d);
  const px = jx;
  const py = -d;
  // Inertial velocity = Jupiter's (ẑ × r_J = (0, jx)) + relative; rotating = inertial − ẑ × r
  const vInX = sense * vp;
  const vInY = jx;
  const peri = createParticle(px, py, vInX + py, vInY - px, mu);
  const reversed = mirrorInTime(peri, mu);
  const limits = { collideR1: 0.002, collideR2: 1e-5, escapeR: 10 };
  for (let i = 0; i < 100 && reversed.status === 'active' && reversed.t < leadTime - 1e-15; i++) {
    advanceParticle(reversed, leadTime - reversed.t, mu, 1e-13, limits);
  }
  return mirrorInTime(reversed, mu);
}

/** Default mass ratio of each preset (Sun–Jupiter, above Routh's limit, or Earth–Moon). */
export function threeBodyDefaultMu(id: ThreeBodyPresetId): number {
  return id === 'routh' ? 0.05 : id === 'l1-saddle' ? 0.01215 : SUN_JUPITER_MU;
}

export function threeBodyPreset(id: ThreeBodyPresetId, muOverride?: number): ThreeBodySetup {
  const mu = id === 'flyby' ? SUN_JUPITER_MU : (muOverride ?? threeBodyDefaultMu(id));
  switch (id) {
    case 'trojans':
    case 'routh':
      return { mu, particles: trojanSwarm(mu), frame: 'rotating' };
    case 'horseshoe':
      return { mu, particles: horseshoeParticles(mu), frame: 'rotating' };
    case 'l1-saddle':
      return { mu, particles: l1Cloud(mu), frame: 'rotating' };
    case 'flyby':
    default:
      return { mu, particles: [flybyParticle(mu)], frame: 'inertial' };
  }
}
