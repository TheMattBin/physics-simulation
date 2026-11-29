/**
 * Coupled oscillators, resonance and tuned mass dampers.
 *
 * - Damped harmonic oscillators are advanced with their exact closed-form solution (any dt).
 * - Harmonic driving is exact as well: steady-state particular solution + exactly decaying
 *   homogeneous part re-anchored at every step, so the drive frequency may change between steps.
 * - A chain of spring-coupled pendulums is solved by exact modal decomposition.
 * - The two-degree-of-freedom tuned-mass-damper model (non-proportional damping) is integrated
 *   with RK4 and checked against its analytic complex frequency response.
 *
 * Pure TypeScript (no React) so it can be verified standalone in Node.
 */

export const G = 9.80665;
export const TWO_PI = Math.PI * 2;

// ---------------------------------------------------------------------------
// Single damped oscillator: x'' + 2ζω₀x' + ω₀²x = f(t)
// ---------------------------------------------------------------------------

/** Exact free evolution of x'' + 2ζω₀x' + ω₀²x = 0 over dt (under-, critically or over-damped). */
export function freeDamped(x: number, v: number, w0: number, zeta: number, dt: number): [number, number] {
  if (w0 <= 0) return [x + v * dt, v];
  if (Math.abs(zeta - 1) < 1e-7) {
    const e = Math.exp(-w0 * dt);
    const b = v + w0 * x;
    return [e * (x + b * dt), e * (v - w0 * b * dt)];
  }
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const e = Math.exp(-zeta * w0 * dt);
    const c = Math.cos(wd * dt);
    const s = Math.sin(wd * dt);
    return [
      e * (x * c + ((v + zeta * w0 * x) / wd) * s),
      e * (v * c - ((zeta * w0 * v + w0 * w0 * x) / wd) * s),
    ];
  }
  const q = Math.sqrt(zeta * zeta - 1);
  const r1 = -w0 * (zeta - q);
  const r2 = -w0 * (zeta + q);
  const B = (v - r1 * x) / (r2 - r1);
  const A = x - B;
  const e1 = Math.exp(r1 * dt);
  const e2 = Math.exp(r2 * dt);
  return [A * e1 + B * e2, A * r1 * e1 + B * r2 * e2];
}

/**
 * Steady-state response to x'' + 2ζω₀x' + ω₀²x = a ω₀² cos ωt:
 * x = a·gain·cos(ωt − δ), gain = 1/√((1 − r²)² + (2ζr)²), tan δ = 2ζr/(1 − r²).
 */
export function steadyResponse(w0: number, zeta: number, w: number): { gain: number; delta: number } {
  if (w0 <= 0) return { gain: 0, delta: Math.PI };
  const r = w / w0;
  const re = 1 - r * r;
  const im = 2 * zeta * r;
  const den = Math.hypot(re, im);
  if (den === 0) return { gain: Infinity, delta: Math.PI / 2 };
  return { gain: 1 / den, delta: Math.atan2(im, re) };
}

/**
 * Exact step of the oscillator driven through its spring, x'' + 2ζω₀x' + ω₀²x = a ω₀² cos φ(t),
 * with φ(t) = phase + ω(t − t₀) over the step. Returns the new state.
 */
export function drivenStep(
  x: number,
  v: number,
  w0: number,
  zeta: number,
  a: number,
  w: number,
  phase: number,
  dt: number,
): [number, number] {
  if (dt === 0) return [x, v];
  if (w0 <= 0) return [x + v * dt, v];
  const r = w / w0;
  const det = Math.hypot(1 - r * r, 2 * zeta * r);
  if (det >= 1e-3) {
    const gain = 1 / det;
    const delta = Math.atan2(2 * zeta * r, 1 - r * r);
    const A = a * gain;
    const xp0 = A * Math.cos(phase - delta);
    const vp0 = -A * w * Math.sin(phase - delta);
    const [xh, vh] = freeDamped(x - xp0, v - vp0, w0, zeta, dt);
    const ph1 = phase + w * dt - delta;
    return [xh + A * Math.cos(ph1), vh - A * w * Math.sin(ph1)];
  }
  // Near undamped resonance (det < 1e-3): avoid subtracting huge steady-state terms (~1/det).
  // Decompose by linearity into exact free evolution + zero-IC forced response.
  const [xf, vf] = freeDamped(x, v, w0, zeta, dt);
  if (zeta === 0 && Math.abs(w - w0) <= 1e-12 * w0) {
    const wt = w0 * dt;
    const xp = 0.5 * a * (wt * Math.sin(phase + wt) - Math.sin(phase) * Math.sin(wt));
    const vp = 0.5 * a * w0 * (Math.cos(phase) * Math.sin(wt) + wt * Math.cos(phase + wt));
    return [xf + xp, vf + vp];
  }
  const wScale = Math.max(w0, Math.abs(w));
  const steps = Math.max(1, Math.ceil((Math.abs(dt) * wScale) / 0.005));
  const h = dt / steps;
  const c1 = 2 * zeta * w0;
  const k1 = w0 * w0;
  const fAmp = a * k1;
  let xp = 0;
  let vp = 0;
  for (let i = 0; i < steps; i++) {
    const t0 = i * h;
    const f0 = fAmp * Math.cos(phase + w * t0);
    const fm = fAmp * Math.cos(phase + w * (t0 + 0.5 * h));
    const f1 = fAmp * Math.cos(phase + w * (t0 + h));

    const dx1 = vp;
    const dv1 = f0 - c1 * vp - k1 * xp;

    const xp2 = xp + 0.5 * h * dx1;
    const vp2 = vp + 0.5 * h * dv1;
    const dx2 = vp2;
    const dv2 = fm - c1 * vp2 - k1 * xp2;

    const xp3 = xp + 0.5 * h * dx2;
    const vp3 = vp + 0.5 * h * dv2;
    const dx3 = vp3;
    const dv3 = fm - c1 * vp3 - k1 * xp3;

    const xp4 = xp + h * dx3;
    const vp4 = vp + h * dv3;
    const dx4 = vp4;
    const dv4 = f1 - c1 * vp4 - k1 * xp4;

    xp += (h / 6) * (dx1 + 2 * dx2 + 2 * dx3 + dx4);
    vp += (h / 6) * (dv1 + 2 * dv2 + 2 * dv3 + dv4);
  }
  return [xf + xp, vf + vp];
}

/**
 * Composite response phasor Z = x + i·im whose real part is x, whose steady-state radius and angle
 * equal (a·gain, phase − δ) identically at every drive frequency ω, and whose transient velocity is
 * scaled by ω₀ rather than ω so slow drives (ω ≪ ω₀) never blow up the instantaneous amplitude.
 */
export function responsePhasor(
  x: number,
  v: number,
  w0: number,
  zeta: number,
  a: number,
  w: number,
  phase: number,
): { re: number; im: number; amp: number; angle: number } {
  if (w0 <= 0) {
    return { re: x, im: 0, amp: Math.abs(x), angle: x >= 0 ? 0 : Math.PI };
  }
  const { gain, delta } = steadyResponse(w0, zeta, w);
  const A = a * gain;
  const im =
    Number.isFinite(A) && w !== w0
      ? -v / w0 + A * (1 - w / w0) * Math.sin(phase - delta)
      : -v / w0;
  return { re: x, im, amp: Math.hypot(x, im), angle: Math.atan2(im, x) };
}

/** Quality factor and half-power bandwidth of a lightly damped oscillator. */
export function qualityFactor(zeta: number): number {
  return 1 / (2 * zeta);
}

/** Frequency of the amplitude peak (exists for ζ < 1/√2): ω_peak = ω₀√(1 − 2ζ²). */
export function peakFrequency(w0: number, zeta: number): number | null {
  return zeta < Math.SQRT1_2 ? w0 * Math.sqrt(1 - 2 * zeta * zeta) : null;
}

/** Mean power absorbed by the damper per unit mass in steady state: ½·(2ζω₀)·ω²·X². */
export function absorbedPowerPerMass(w0: number, zeta: number, w: number, X: number): number {
  return 0.5 * 2 * zeta * w0 * w * w * X * X;
}

// ---------------------------------------------------------------------------
// Chain of N pendulums coupled by springs (free ends), exact modal solution
// ---------------------------------------------------------------------------

export interface ChainParams {
  N: number;
  /** Pendulum frequency √(g/L), rad/s */
  wp: number;
  /** Coupling k_c/m, s⁻² */
  kappa: number;
  /** Damping rate γ = c/(2m), s⁻¹ (each bob damped alike → modes stay decoupled) */
  gamma: number;
}

/** Normal-mode angular frequencies ωₙ² = ω_p² + 4κ sin²(nπ/2N), n = 0…N−1. */
export function chainFrequencies(p: ChainParams): number[] {
  return Array.from({ length: p.N }, (_, n) => Math.sqrt(p.wp * p.wp + 4 * p.kappa * Math.sin((n * Math.PI) / (2 * p.N)) ** 2));
}

/** Orthonormal mode shapes φₙ[j] = cₙ cos(nπ(j + ½)/N). */
export function chainModes(N: number): number[][] {
  return Array.from({ length: N }, (_, n) => {
    const c = n === 0 ? 1 / Math.sqrt(N) : Math.sqrt(2 / N);
    return Array.from({ length: N }, (_, j) => c * Math.cos((n * Math.PI * (j + 0.5)) / N));
  });
}

export interface ChainState {
  x: number[];
  v: number[];
}

/** Exact advance of the chain: project on the modes, evolve each one, recombine. */
export function stepChain(p: ChainParams, s: ChainState, dt: number, modes = chainModes(p.N), freqs = chainFrequencies(p)): ChainState {
  const N = p.N;
  const x = new Array(N).fill(0);
  const v = new Array(N).fill(0);
  for (let n = 0; n < N; n++) {
    const phi = modes[n];
    let q = 0;
    let dq = 0;
    for (let j = 0; j < N; j++) {
      q += phi[j] * s.x[j];
      dq += phi[j] * s.v[j];
    }
    const [q1, dq1] = freeDamped(q, dq, freqs[n], p.gamma / freqs[n], dt);
    for (let j = 0; j < N; j++) {
      x[j] += phi[j] * q1;
      v[j] += phi[j] * dq1;
    }
  }
  return { x, v };
}

/** Modal amplitudes: energy per unit mass in each mode, ½(q̇² + ωₙ²q²). */
export function modalEnergies(p: ChainParams, s: ChainState, modes = chainModes(p.N), freqs = chainFrequencies(p)): number[] {
  const nLim = Math.min(p.N, s.x.length, s.v.length);
  return modes.map((phi, n) => {
    let q = 0;
    let dq = 0;
    for (let j = 0; j < nLim; j++) {
      q += phi[j] * s.x[j];
      dq += phi[j] * s.v[j];
    }
    return 0.5 * (dq * dq + freqs[n] * freqs[n] * q * q);
  });
}

/**
 * Energy per unit mass of each pendulum: its kinetic and gravitational energy plus half of each
 * spring it shares with a neighbour. The sum is the exact total.
 */
export function pendulumEnergies(p: ChainParams, s: ChainState): number[] {
  const n = Math.min(p.N, s.x.length, s.v.length);
  const e = Array.from({ length: n }, (_, j) => 0.5 * s.v[j] * s.v[j] + 0.5 * p.wp * p.wp * s.x[j] * s.x[j]);
  for (let j = 0; j + 1 < n; j++) {
    const half = 0.25 * p.kappa * (s.x[j + 1] - s.x[j]) ** 2;
    e[j] += half;
    e[j + 1] += half;
  }
  return e;
}

export function chainEnergy(p: ChainParams, s: ChainState): number {
  return pendulumEnergies(p, s).reduce((a, b) => a + b, 0);
}

// ---------------------------------------------------------------------------
// Tuned mass damper: primary structure (M = 1) + absorber (m = μ)
// ---------------------------------------------------------------------------

export interface TmdParams {
  /** Structure natural frequency, Hz */
  fs: number;
  /** Structure damping ratio */
  zetaS: number;
  /** Mass ratio m/M */
  mu: number;
  /** Tuning f_d/f_s */
  fRatio: number;
  /** Absorber damping ratio c₂/(2mω_d) */
  zetaD: number;
}

export interface TmdState {
  x1: number;
  v1: number;
  x2: number;
  v2: number;
}

/** Den Hartog / Brock equal-peak optimum for a harmonically forced, undamped primary (ζ_d = c₂ / (2mω_d)). */
export function denHartog(mu: number): { fRatio: number; zetaD: number; peak: number } {
  return {
    fRatio: 1 / (1 + mu),
    zetaD: Math.sqrt((3 * mu) / (8 * (1 + mu))),
    peak: Math.sqrt(1 + 2 / mu),
  };
}

function tmdCoeffs(p: TmdParams) {
  const ws = TWO_PI * p.fs;
  const wd = p.fRatio * ws;
  return {
    k1: ws * ws,
    c1: 2 * p.zetaS * ws,
    m: p.mu,
    k2: p.mu * wd * wd,
    c2: 2 * p.zetaD * p.mu * wd,
  };
}

/** Accelerations of the 2-DOF system under force F (per unit structure mass). */
function tmdDeriv(p: TmdParams, s: TmdState, F: number, locked: boolean): [number, number, number, number] {
  const k = tmdCoeffs(p);
  if (locked) {
    // Absorber clamped to the structure: one body of mass 1 + μ
    const a = (F - k.c1 * s.v1 - k.k1 * s.x1) / (1 + k.m);
    return [s.v1, a, s.v1, a];
  }
  const rel = s.x1 - s.x2;
  const relV = s.v1 - s.v2;
  const a1 = F - k.c1 * s.v1 - k.k1 * s.x1 - k.c2 * relV - k.k2 * rel;
  const a2 = (k.c2 * relV + k.k2 * rel) / k.m;
  return [s.v1, a1, s.v2, a2];
}

/** RK4 step with force F(t) evaluated at t, t + dt/2, t + dt. */
export function stepTmd(p: TmdParams, s: TmdState, force: (t: number) => number, t: number, dt: number, locked = false): TmdState {
  const add = (a: TmdState, d: [number, number, number, number], h: number): TmdState => ({
    x1: a.x1 + h * d[0],
    v1: a.v1 + h * d[1],
    x2: a.x2 + h * d[2],
    v2: a.v2 + h * d[3],
  });
  const k1 = tmdDeriv(p, s, force(t), locked);
  const k2 = tmdDeriv(p, add(s, k1, dt / 2), force(t + dt / 2), locked);
  const k3 = tmdDeriv(p, add(s, k2, dt / 2), force(t + dt / 2), locked);
  const k4 = tmdDeriv(p, add(s, k3, dt), force(t + dt), locked);
  const out: TmdState = {
    x1: s.x1 + (dt / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]),
    v1: s.v1 + (dt / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]),
    x2: s.x2 + (dt / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]),
    v2: s.v2 + (dt / 6) * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3]),
  };
  if (locked) {
    out.x2 = out.x1;
    out.v2 = out.v1;
  }
  return out;
}

/** Total mechanical energy per unit structure mass. */
export function tmdEnergy(p: TmdParams, s: TmdState): number {
  const k = tmdCoeffs(p);
  return 0.5 * s.v1 * s.v1 + 0.5 * k.k1 * s.x1 * s.x1 + 0.5 * k.m * s.v2 * s.v2 + 0.5 * k.k2 * (s.x1 - s.x2) ** 2;
}

/**
 * Steady-state amplitudes under F = K·X_st·cos ωt, as multiples of the static deflection X_st:
 * structure |X₁|/X_st and absorber stroke |X₂ − X₁|/X_st.
 */
export function tmdResponse(p: TmdParams, w: number): { x1: number; stroke: number; phase1: number } {
  const k = tmdCoeffs(p);
  // Complex arithmetic: Z = a + ib
  const aRe = k.k1 + k.k2 - w * w;
  const aIm = w * (k.c1 + k.c2);
  const bRe = k.k2 - k.m * w * w;
  const bIm = w * k.c2;
  const cRe = k.k2;
  const cIm = w * k.c2;
  // den = a·b − c²
  const denRe = aRe * bRe - aIm * bIm - (cRe * cRe - cIm * cIm);
  const denIm = aRe * bIm + aIm * bRe - 2 * cRe * cIm;
  const denMag = Math.hypot(denRe, denIm);
  if (denMag === 0) {
    return { x1: Infinity, stroke: Infinity, phase1: Math.PI / 2 };
  }
  // X₁/F = b/den, X₂ − X₁ = ((c − b)/den)·F = (m ω² / den)·F with F = k₁·X_st (cancelling b analytically)
  const bMag = Math.hypot(bRe, bIm);
  const x1Mag = (bMag / denMag) * k.k1;
  const stroke = (k.m * w * w * k.k1) / denMag;
  const phase1 =
    bMag === 0
      ? 0
      : Math.atan2(-(bIm * denRe - bRe * denIm), bRe * denRe + bIm * denIm);
  return { x1: x1Mag, stroke, phase1 };
}

/** Structure without an absorber (and with the same damping): dynamic amplification factor. */
export function bareResponse(p: TmdParams, w: number): number {
  return steadyResponse(TWO_PI * p.fs, p.zetaS, w).gain;
}

/** Largest |X₁|/X_st over a frequency band (grid + golden-section refinement). */
export function peakResponse(f: (w: number) => number, wLo: number, wHi: number, samples = 600): { w: number; value: number } {
  let bestW = wLo;
  let best = -Infinity;
  const step = (wHi - wLo) / samples;
  for (let i = 0; i <= samples; i++) {
    const w = wLo + i * step;
    const val = f(w);
    if (val > best) {
      best = val;
      bestW = w;
    }
  }
  let a = Math.max(wLo, bestW - step);
  let b = Math.min(wHi, bestW + step);
  const gr = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 60; i++) {
    const c = b - gr * (b - a);
    const d = a + gr * (b - a);
    if (f(c) > f(d)) b = d;
    else a = c;
  }
  const w = (a + b) / 2;
  return { w, value: f(w) };
}
