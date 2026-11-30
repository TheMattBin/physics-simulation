/**
 * Radioactive decay: exact random lifetimes for a sample of nuclei, counting statistics,
 * decay chains solved by an accurate matrix exponential, and radiocarbon dating from counts.
 * Pure TypeScript (no React) so every result can be checked in Node. Times are in seconds.
 */

export const MINUTE = 60;
export const HOUR = 3600;
export const DAY = 86400;
/** Julian year (s) */
export const YEAR = 365.25 * DAY;

export const decayConstant = (halfLife: number) => (Number.isFinite(halfLife) ? Math.LN2 / halfLife : 0);

// ---------------- Isotopes ----------------

export type DecayMode = 'alpha' | 'beta-' | 'beta+' | 'gamma';

export interface Isotope {
  id: string;
  name: string;
  /** e.g. ²²⁰Rn */
  symbol: string;
  daughter: string;
  halfLife: number;
  mode: DecayMode;
  note: string;
}

/** Half-lives from the evaluated nuclear data (ENSDF / DDEP). */
export const ISOTOPES: Isotope[] = [
  { id: 'rn220', name: 'Radon-220 (thoron)', symbol: '²²⁰Rn', daughter: '²¹⁶Po', halfLife: 55.6, mode: 'alpha', note: 'the school thoron-generator experiment' },
  { id: 'pa234m', name: 'Protactinium-234m', symbol: '²³⁴ᵐPa', daughter: '²³⁴U', halfLife: 1.159 * MINUTE, mode: 'beta-', note: 'the school protactinium generator' },
  { id: 'f18', name: 'Fluorine-18', symbol: '¹⁸F', daughter: '¹⁸O', halfLife: 109.77 * MINUTE, mode: 'beta+', note: 'PET scans: its positrons annihilate into two gamma rays' },
  { id: 'tc99m', name: 'Technetium-99m', symbol: '⁹⁹ᵐTc', daughter: '⁹⁹Tc', halfLife: 6.0067 * HOUR, mode: 'gamma', note: 'the most used medical imaging isotope' },
  { id: 'i131', name: 'Iodine-131', symbol: '¹³¹I', daughter: '¹³¹Xe', halfLife: 8.0252 * DAY, mode: 'beta-', note: 'thyroid therapy; released by reactor accidents' },
  { id: 'co60', name: 'Cobalt-60', symbol: '⁶⁰Co', daughter: '⁶⁰Ni', halfLife: 5.2714 * YEAR, mode: 'beta-', note: 'radiotherapy and sterilising medical equipment' },
  { id: 'c14', name: 'Carbon-14', symbol: '¹⁴C', daughter: '¹⁴N', halfLife: 5700 * YEAR, mode: 'beta-', note: 'radiocarbon dating' },
  { id: 'u238', name: 'Uranium-238', symbol: '²³⁸U', daughter: '²³⁴Th', halfLife: 4.468e9 * YEAR, mode: 'alpha', note: 'about as old as the Earth: half of the original is left' },
];

// ---------------- A sample of nuclei ----------------

/** Exact random decay times of n nuclei: t = −ln(1 − U)/λ (inversion of the exponential law). */
export function sampleLifetimes(n: number, lambda: number, rand: () => number): Float64Array {
  return Float64Array.from({ length: n }, () => -Math.log(1 - rand()) / lambda);
}

export function survivors(times: ArrayLike<number>, t: number): number {
  let n = 0;
  for (let i = 0; i < times.length; i++) if (times[i] > t) n++;
  return n;
}

/**
 * Half-life from the counts in successive equal intervals, as in a lab practical (the counter sees
 * only the detected decays, plus background). Poisson maximum likelihood for counts cᵢ with mean
 * μᵢ = a(e^(−λtᵢ) − e^(−λtᵢ₊₁)) + b, where b is the background per interval, measured beforehand.
 * For each λ the best amplitude a solves Σ cᵢfᵢ/μᵢ = Σ fᵢ; λ maximizes that profile likelihood, and
 * its standard error comes from the profile's curvature. Needs two or more intervals.
 */
export function fitDecayCounts(counts: readonly number[], width: number, bg: number): { lambda: number; se: number; counts: number } | null {
  const n = counts.length;
  let total = 0;
  for (const c of counts) total += c;
  if (n < 2 || !(total > bg * n)) return null;
  const f = new Float64Array(n);
  const profile = (lam: number): number => {
    const q = Math.exp(-lam * width);
    const g = -Math.expm1(-lam * width);
    let F = 0;
    for (let i = 0, e = 1; i < n; i++, e *= q) F += f[i] = e * g;
    let a = total / F;
    if (bg > 0) {
      // Σ cf/(af + b) − F falls with a, is positive at 0 (if a > 0 is best) and negative at total/F
      const h = (x: number) => {
        let s = -F;
        for (let i = 0; i < n; i++) s += (counts[i] * f[i]) / (x * f[i] + bg);
        return s;
      };
      if (h(0) <= 0) a = 0;
      else {
        let lo = 0;
        let hi = a;
        for (let k = 0; k < 100; k++) {
          const mid = 0.5 * (lo + hi);
          if (h(mid) > 0) lo = mid;
          else hi = mid;
        }
        a = 0.5 * (lo + hi);
      }
    }
    let L = 0;
    for (let i = 0; i < n; i++) {
      const mu = a * f[i] + bg;
      if (mu > 0) L += counts[i] * Math.log(mu) - mu;
      else if (counts[i] > 0) return -Infinity;
    }
    return L;
  };
  // golden-section search on ln λ, from 10⁻⁴ to 20 e-foldings per interval
  let lo = Math.log(1e-4 / width);
  let hi = Math.log(20 / width);
  const r = (Math.sqrt(5) - 1) / 2;
  let x1 = hi - r * (hi - lo);
  let x2 = lo + r * (hi - lo);
  let f1 = profile(Math.exp(x1));
  let f2 = profile(Math.exp(x2));
  for (let k = 0; k < 120; k++) {
    if (f1 < f2) {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + r * (hi - lo);
      f2 = profile(Math.exp(x2));
    } else {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - r * (hi - lo);
      f1 = profile(Math.exp(x1));
    }
  }
  const lambda = Math.exp(0.5 * (lo + hi));
  const d = lambda * 1e-3;
  const curv = (profile(lambda + d) - 2 * profile(lambda) + profile(lambda - d)) / (d * d);
  return { lambda, se: curv < 0 ? 1 / Math.sqrt(-curv) : Infinity, counts: total };
}

// ---------------- Counting statistics ----------------

/** ln Γ(x) for x > 0 (Lanczos, g = 7, n = 9: about 15 significant digits) */
export function lnGamma(x: number): number {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
  const z = x - 1;
  let a = c[0];
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

export function poissonPmf(k: number, mu: number): number {
  if (k < 0 || !Number.isInteger(k)) return 0;
  if (mu === 0) return k === 0 ? 1 : 0;
  return Math.exp(k * Math.log(mu) - mu - lnGamma(k + 1));
}

/**
 * Poisson random count by exact inversion, searching outward from the mode (so it works for
 * any mean without underflow). Means above 10⁷ use the normal approximation (relative error < 10⁻⁶).
 */
export function samplePoisson(mu: number, rand: () => number): number {
  if (!(mu > 0)) return 0;
  if (mu > 1e7) {
    const u = Math.max(rand(), 1e-300);
    const g = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
    return Math.max(0, Math.round(mu + Math.sqrt(mu) * g));
  }
  const u = rand();
  const m = Math.floor(mu);
  const pm = poissonPmf(m, mu);
  // cumulative probability below the mode, summed downward (terms shrink geometrically away from it)
  let below = 0;
  for (let k = m - 1, p = pm; k >= 0; k--) {
    p *= (k + 1) / mu;
    below += p;
    if (p < 1e-17 * below) break;
  }
  if (u < below) {
    // walk down from the mode until the cumulative from the top reaches u
    let cum = below;
    let p = pm;
    for (let k = m - 1; k >= 0; k--) {
      p *= (k + 1) / mu;
      cum -= p;
      if (u >= cum) return k;
    }
    return 0;
  }
  let cum = below;
  let p = pm;
  for (let k = m; ; k++) {
    cum += p;
    if (u < cum || p < 1e-300) return k;
    p *= mu / (k + 1);
  }
}

// ---------------- Decay chains ----------------

export interface ChainSpec {
  names: string[];
  /** Half-lives (s); Infinity for a stable end product */
  halfLives: number[];
  /** feeds[k]: where member k decays to, as [member index (> k), fraction] */
  feeds: [number, number][][];
}

/**
 * Propagator P(t) = exp(Mt) of a decay chain, dN/dt = MN with M = −diag(λ) + feeds; N(t) = P(t)N(0).
 * Members only feed later members, so M is lower triangular with a non-negative off-diagonal and
 * P(t) is non-negative. The classic Bateman sum of exponentials cancels catastrophically for deep
 * members at early times (its terms are ~1/Πλ while the answer is ~Πλ·tᵏ). Instead: a Taylor series
 * for a short step h with max λh ≤ ½, which is well conditioned (in a straight chain each power of M
 * even has entries of one sign), then repeated squaring of the non-negative P(h): only positive
 * numbers are added, so nothing cancels, and the diagonal is reset to the exact e^(−λh) at every
 * stage. Accurate to roundoff for any t.
 */
export function chainPropagator(c: ChainSpec, t: number): Float64Array {
  const n = c.halfLives.length;
  const lam = c.halfLives.map(decayConstant);
  const P = new Float64Array(n * n);
  if (!(t > 0)) {
    for (let k = 0; k < n; k++) P[k * n + k] = 1;
    return P;
  }
  const lmax = Math.max(...lam);
  const s = lmax * t > 0.5 ? Math.ceil(Math.log2((lmax * t) / 0.5)) : 0;
  const h = t / Math.pow(2, s);
  const Mh = new Float64Array(n * n);
  for (let k = 0; k < n; k++) {
    Mh[k * n + k] = -lam[k] * h;
    for (const [to, f] of c.feeds[k]) Mh[to * n + k] += f * lam[k] * h;
  }
  // Taylor: run past n − 1 terms so every entry gets its leading term, then 30 more (ratio ≤ ½/m)
  let term = new Float64Array(n * n);
  for (let k = 0; k < n; k++) term[k * n + k] = P[k * n + k] = 1;
  for (let m = 1; m < n + 30; m++) {
    const next = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= i; j++) {
        let acc = 0;
        for (let l = j; l <= i; l++) acc += Mh[i * n + l] * term[l * n + j];
        next[i * n + j] = acc / m;
      }
    }
    term = next;
    for (let q = 0; q < n * n; q++) P[q] += term[q];
  }
  for (let k = 0; k < n; k++) P[k * n + k] = Math.exp(-lam[k] * h);
  let step = h;
  for (let r = 0; r < s; r++) {
    const Q = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= i; j++) {
        let acc = 0;
        for (let l = j; l <= i; l++) acc += P[i * n + l] * P[l * n + j];
        Q[i * n + j] = acc;
      }
    }
    step *= 2;
    for (let k = 0; k < n; k++) Q[k * n + k] = Math.exp(-lam[k] * step);
    P.set(Q);
  }
  return P;
}

export function applyPropagator(P: Float64Array, N: ArrayLike<number>): Float64Array {
  const n = Math.round(Math.sqrt(P.length));
  if (N.length !== n) throw new Error(`state has ${N.length} members, propagator ${n}`);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = 0; j <= i; j++) acc += P[i * n + j] * N[j];
    out[i] = acc;
  }
  return out;
}

export function evolveChain(c: ChainSpec, N0: ArrayLike<number>, t: number): Float64Array {
  return applyPropagator(chainPropagator(c, t), N0);
}

export function chainActivities(c: ChainSpec, N: ArrayLike<number>): Float64Array {
  return Float64Array.from(c.halfLives, (T, k) => decayConstant(T) * N[k]);
}

/** Time of the daughter's peak activity starting from pure parent: ln(λ_B/λ_A)/(λ_B − λ_A) */
export function daughterPeakTime(lambdaA: number, lambdaB: number): number {
  return Math.log(lambdaB / lambdaA) / (lambdaB - lambdaA);
}

/**
 * Event-driven Monte Carlo of individual nuclei moving down a chain: each nucleus has a state and
 * the exact time of its next decay; every decay due by `tTo` is carried out in order (a short-lived
 * member may decay several times within one frame). Eluted nuclei have state −1.
 */
export function chainMonteCarlo(c: ChainSpec, state: Int8Array, next: Float64Array, tTo: number, rand: () => number): number[] {
  const lam = c.halfLives.map(decayConstant);
  const decays = new Array<number>(lam.length).fill(0);
  for (let i = 0; i < state.length; i++) {
    while (state[i] >= 0 && next[i] <= tTo) {
      const k = state[i];
      decays[k]++;
      let u = rand();
      let to = -1;
      for (const [dest, f] of c.feeds[k]) {
        if (u < f) {
          to = dest;
          break;
        }
        u -= f;
      }
      if (to < 0) {
        state[i] = -1;
        break;
      }
      state[i] = to;
      next[i] = lam[to] > 0 ? next[i] - Math.log(1 - rand()) / lam[to] : Infinity;
    }
  }
  return decays;
}

/** Start every nucleus in `state` with a fresh exponential waiting time from time t0. */
export function restartClocks(c: ChainSpec, state: Int8Array, next: Float64Array, t0: number, rand: () => number): void {
  const lam = c.halfLives.map(decayConstant);
  for (let i = 0; i < state.length; i++) {
    const k = state[i];
    next[i] = k >= 0 && lam[k] > 0 ? t0 - Math.log(1 - rand()) / lam[k] : Infinity;
  }
}

export const TC_GENERATOR: ChainSpec = {
  names: ['⁹⁹Mo', '⁹⁹ᵐTc', '⁹⁹Tc'],
  // ⁹⁹Tc itself lives 211 000 years: stable on this scale
  halfLives: [65.976 * HOUR, 6.0067 * HOUR, Infinity],
  feeds: [
    [
      [1, 0.875],
      [2, 0.125],
    ],
    [[2, 1]],
    [],
  ],
};

export const SR_Y: ChainSpec = {
  names: ['⁹⁰Sr', '⁹⁰Y', '⁹⁰Zr'],
  halfLives: [28.79 * YEAR, 64.05 * HOUR, Infinity],
  feeds: [[[1, 1]], [[2, 1]], []],
};

/** Main line of the uranium-238 series (side branches below 0.2 % are folded into it). */
export const U238_SERIES: ChainSpec & { z: number[]; a: number[] } = {
  names: ['²³⁸U', '²³⁴Th', '²³⁴ᵐPa', '²³⁴U', '²³⁰Th', '²²⁶Ra', '²²²Rn', '²¹⁸Po', '²¹⁴Pb', '²¹⁴Bi', '²¹⁴Po', '²¹⁰Pb', '²¹⁰Bi', '²¹⁰Po', '²⁰⁶Pb'],
  halfLives: [
    4.468e9 * YEAR,
    24.1 * DAY,
    1.159 * MINUTE,
    2.455e5 * YEAR,
    7.538e4 * YEAR,
    1600 * YEAR,
    3.8235 * DAY,
    3.098 * MINUTE,
    26.8 * MINUTE,
    19.9 * MINUTE,
    164.3e-6,
    22.2 * YEAR,
    5.012 * DAY,
    138.376 * DAY,
    Infinity,
  ],
  feeds: Array.from({ length: 15 }, (_, k) => (k < 14 ? [[k + 1, 1] as [number, number]] : [])),
  z: [92, 90, 91, 92, 90, 88, 86, 84, 82, 83, 84, 82, 83, 84, 82],
  a: [238, 234, 234, 234, 230, 226, 222, 218, 214, 214, 214, 210, 210, 210, 206],
};

export function customChain(halfLifeA: number, halfLifeB: number): ChainSpec {
  return { names: ['A', 'B', 'C'], halfLives: [halfLifeA, halfLifeB, Infinity], feeds: [[[1, 1]], [[2, 1]], []] };
}

// ---------------- Radiocarbon dating ----------------

export const C14 = {
  /** Physical half-life (DDEP evaluation, ± 30 y) */
  halfLife: 5700 * YEAR,
  /** Libby mean life used, by convention, for "conventional radiocarbon ages" (5568 y / ln 2) */
  libbyMeanLife: 8033 * YEAR,
  /** Activity of modern carbon (the 1950 reference: 95 % of oxalic acid I), Bq per gram of carbon */
  modernActivity: 0.226,
};

export function c14Activity(grams: number, age: number): number {
  return C14.modernActivity * grams * Math.exp(-decayConstant(C14.halfLife) * age);
}

export interface DatingResult {
  /** Net count rate (s⁻¹) and its standard deviation */
  net: number;
  sigma: number;
  /** Fraction of modern ¹⁴C left, F = A/A₀ */
  fraction: number;
  /** Age (s) from the physical half-life, with its 1σ uncertainty; NaN when only a limit is possible */
  age: number;
  ageSigma: number;
  /** Conventional radiocarbon age (Libby mean life 8033 y) */
  conventionalAge: number;
  /** When the net signal is under 2σ: the sample is at least this old (95 % one-sided) */
  minAge: number | null;
}

/**
 * Age from a counting run: gross counts G in time T on the sample, background counts B in time Tb
 * on a blank, detector efficiency ε and carbon mass m. Net rate R = G/T − B/Tb with
 * σ_R = √(G/T² + B/Tb²); F = R/(ε·A₀·m); t = −ln(F)/λ, σ_t = σ_R/(λR).
 */
export function radiocarbonAge(G: number, T: number, B: number, Tb: number, eff: number, grams: number): DatingResult {
  const lam = decayConstant(C14.halfLife);
  const net = G / T - B / Tb;
  const sigma = Math.sqrt(G / (T * T) + B / (Tb * Tb));
  const full = eff * C14.modernActivity * grams;
  const fraction = net / full;
  if (!(net > 2 * sigma)) {
    const fMax = Math.max(net, 0) / full + (2 * sigma) / full;
    return { net, sigma, fraction, age: NaN, ageSigma: NaN, conventionalAge: NaN, minAge: fMax < 1 ? -Math.log(fMax) / lam : 0 };
  }
  return {
    net,
    sigma,
    fraction,
    age: -Math.log(fraction) / lam,
    ageSigma: sigma / (lam * net),
    conventionalAge: -C14.libbyMeanLife * Math.log(fraction),
    minAge: null,
  };
}
