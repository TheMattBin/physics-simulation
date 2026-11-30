import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertBetween, assertClose, seededRandom } from '../../testing/approx.ts';
import {
  C14,
  DAY,
  HOUR,
  ISOTOPES,
  SR_Y,
  TC_GENERATOR,
  U238_SERIES,
  YEAR,
  c14Activity,
  chainActivities,
  chainMonteCarlo,
  customChain,
  daughterPeakTime,
  decayConstant,
  fitDecayCounts,
  evolveChain,
  lnGamma,
  poissonPmf,
  radiocarbonAge,
  restartClocks,
  sampleLifetimes,
  samplePoisson,
  survivors,
  type ChainSpec,
} from './physics.ts';

test('random lifetimes follow the exponential law: half survive one half-life, mean life 1/λ', () => {
  const rand = seededRandom(11);
  const T = 55.6; // radon-220
  const lam = decayConstant(T);
  const n = 200_000;
  const times = sampleLifetimes(n, lam, rand);
  // Binomial survivors: sd √(np(1 − p)), so allow 4σ
  for (const k of [1, 2, 3]) {
    const p = Math.pow(2, -k);
    const sd = Math.sqrt(n * p * (1 - p));
    assertClose(survivors(times, k * T), n * p, { abs: 4 * sd }, `survivors after ${k} half-lives`);
  }
  let mean = 0;
  for (const t of times) mean += t / n;
  // The exponential's sd equals its mean, so the sample mean has sd (1/λ)/√n
  assertClose(mean, 1 / lam, { abs: (4 / lam) / Math.sqrt(n) }, 'mean lifetime 1/λ');
  // Memorylessness: of those alive at T, half are still alive at 2T
  const alive = survivors(times, T);
  const later = survivors(times, 2 * T);
  assertClose(later / alive, 0.5, { abs: 4 * Math.sqrt(0.25 / alive) }, 'no memory of age');
});

test('fitting the counted intervals recovers the half-life, with a correctly sized error', () => {
  // Noise-free expected counts (with background) give back λ exactly
  const lam = decayConstant(55.6);
  const width = 55.6 / 4;
  const bg = 0.4 * width;
  const expected = Array.from({ length: 24 }, (_, i) => 350 * (Math.exp(-lam * i * width) - Math.exp(-lam * (i + 1) * width)) + bg);
  const exact = fitDecayCounts(expected, width, bg)!;
  assertClose(exact.lambda, lam, { rel: 1e-7 }, 'λ from noise-free counts');

  // Repeated Poisson runs: the z-scores (λ̂ − λ)/σ have unit variance, so the quoted error is honest
  const rand = seededRandom(17);
  for (const b of [0, bg]) {
    const runs = 1500;
    let z2 = 0;
    for (let r = 0; r < runs; r++) {
      const counts = expected.map((e) => samplePoisson(e - bg + b, rand));
      const f = fitDecayCounts(counts, width, b)!;
      z2 += ((f.lambda - lam) / f.se) ** 2 / runs;
    }
    // var of a mean of z² is 2/runs for normal z; ML estimates from ~350 counts are close to normal
    assertClose(z2, 1, { abs: 4 * Math.sqrt(2 / runs) + 0.03 }, `z-score variance (background ${b > 0 ? 'on' : 'off'})`);
  }
  assert.equal(fitDecayCounts([5], width, 0), null, 'one interval cannot fix a decay rate');
});

test('ln Γ and the Poisson distribution: known values, normalization, sampled mean and variance', () => {
  assertClose(lnGamma(5), Math.log(24), { abs: 1e-13 }, 'Γ(5) = 24');
  assertClose(lnGamma(0.5), 0.5 * Math.log(Math.PI), { abs: 1e-13 }, 'Γ(½) = √π');
  assertClose(lnGamma(171), 706.5730622457874, { rel: 1e-13 }, 'ln 170!');
  for (const mu of [0.3, 4, 250, 5000]) {
    let s = 0;
    let m1 = 0;
    for (let k = 0; k <= mu + 60 * Math.sqrt(mu) + 60; k++) {
      const p = poissonPmf(k, mu);
      s += p;
      m1 += k * p;
    }
    // k·ln μ, μ and ln k! are each up to ~4·10⁴ at μ = 5000, so roundoff in their sum is ~5·10⁻¹²
    assertClose(s, 1, { abs: 2e-11 }, `pmf sums to 1 (μ = ${mu})`);
    assertClose(m1, mu, { rel: 1e-11 }, `pmf mean (μ = ${mu})`);
  }
  const rand = seededRandom(9);
  for (const mu of [0.7, 12, 900, 40_000, 3e7]) {
    const n = 20_000;
    let s = 0;
    let s2 = 0;
    for (let i = 0; i < n; i++) {
      const k = samplePoisson(mu, rand);
      s += k;
      s2 += k * k;
    }
    const mean = s / n;
    const v = s2 / n - mean * mean;
    // sample mean sd √(μ/n); sample variance sd ≈ μ√(2/n) (+ the 4th-cumulant term μ/√n)
    assertClose(mean, mu, { abs: 4 * Math.sqrt(mu / n) }, `sampled mean (μ = ${mu})`);
    assertClose(v, mu, { abs: 4 * (mu * Math.sqrt(2 / n) + Math.sqrt(mu / n)) }, `sampled variance (μ = ${mu})`);
  }
});

/** Classic Bateman sum for a straight chain (fine when the λs are moderate and t not tiny) */
function bateman(lams: number[], t: number): number[] {
  return lams.map((_, k) => {
    let prod = 1;
    for (let j = 0; j < k; j++) prod *= lams[j];
    let sum = 0;
    for (let i = 0; i <= k; i++) {
      let den = 1;
      for (let j = 0; j <= k; j++) if (j !== i) den *= lams[j] - lams[i];
      sum += Math.exp(-lams[i] * t) / den;
    }
    return prod * sum;
  });
}

test('chain propagator matches the Bateman solution where that is well conditioned', () => {
  const halfLives = [10 * HOUR, 3 * HOUR, 25 * HOUR, 1 * HOUR];
  const c: ChainSpec = { names: ['A', 'B', 'C', 'D', 'E'], halfLives: [...halfLives, Infinity], feeds: [[[1, 1]], [[2, 1]], [[3, 1]], [[4, 1]], []] };
  const lams = halfLives.map(decayConstant);
  for (const t of [0.5 * HOUR, 7 * HOUR, 40 * HOUR, 300 * HOUR]) {
    const N = evolveChain(c, [1, 0, 0, 0, 0], t);
    const ref = bateman(lams, t);
    ref.forEach((x, k) => assertClose(N[k], x, { rel: 1e-11, abs: 1e-15 }, `member ${k} at ${t / HOUR} h`));
    const total = N.reduce((a, b) => a + b, 0);
    assertClose(total, 1, { abs: 1e-14 }, 'nuclei conserved');
  }
  // Composition: P(t₁ + t₂) = P(t₂)·P(t₁)
  const N1 = evolveChain(c, evolveChain(c, [0.3, 0.2, 0.1, 0.4, 0], 5 * HOUR), 11 * HOUR);
  const N2 = evolveChain(c, [0.3, 0.2, 0.1, 0.4, 0], 16 * HOUR);
  N1.forEach((x, k) => assertClose(x, N2[k], { rel: 1e-12, abs: 1e-16 }, `semigroup member ${k}`));
});

test('uranium series: exact early ingrowth (where Bateman cancels) and secular equilibrium', () => {
  const c = U238_SERIES;
  const lam = c.halfLives.map(decayConstant);
  // At t = 1 ns every member grows as N₀·Πλ·tᵏ/k!·(1 − tΣλ/(k + 1)); Bateman's terms here are ~10⁵⁰
  // times larger than the answer. The neglected next term is ~(tΣλ)² ≈ 2·10⁻¹¹.
  const t = 1e-9;
  const N = evolveChain(c, [1, ...new Array(14).fill(0)], t);
  let prod = 1;
  let fact = 1;
  let sumLam = lam[0];
  for (let k = 1; k < 15; k++) {
    prod *= lam[k - 1] * t;
    fact *= k;
    sumLam += lam[k];
    const lead = (prod / fact) * (1 - (t * sumLam) / (k + 1));
    if (lead < 1e-300) break;
    assertClose(N[k], lead, { rel: 1e-9 }, `${c.names[k]} at 1 ns`);
  }
  // After 10 million years (40 half-lives of ²³⁴U) the chain is in equilibrium with ²³⁸U:
  // A_k/A₁ = Π_{j≤k} λ_j/(λ_j − λ₁), which exceeds 1 by Σ λ₁/λ_j ≈ 7.2·10⁻⁵ (mostly ²³⁴U and ²³⁰Th).
  const Neq = evolveChain(c, [1, ...new Array(14).fill(0)], 1e7 * YEAR);
  const A = chainActivities(c, Neq);
  let ratio = 1;
  for (let k = 1; k < 14; k++) {
    ratio *= lam[k] / (lam[k] - lam[0]);
    assertClose(A[k] / A[0], ratio, { rel: 1e-9 }, `${c.names[k]} activity ratio`);
    assertBetween(A[k] / A[0], 1, 1 + 8e-5, `${c.names[k]} within secular equilibrium`);
  }
});

test('technetium generator: peak at 22.9 h and transient equilibrium at 0.875·λ_B/(λ_B − λ_A)', () => {
  const c = TC_GENERATOR;
  const [la, lb] = c.halfLives.slice(0, 2).map(decayConstant);
  const tPeak = daughterPeakTime(la, lb);
  assertClose(tPeak / HOUR, 22.85, { abs: 0.01 }, 'textbook t_max ≈ 22.9 h');
  // the propagator's activity peaks there (golden-section search on A_Tc)
  let lo = 10 * HOUR;
  let hi = 40 * HOUR;
  const aTc = (t: number) => chainActivities(c, evolveChain(c, [1, 0, 0], t))[1];
  for (let i = 0; i < 80; i++) {
    const m1 = hi - 0.618 * (hi - lo);
    const m2 = lo + 0.618 * (hi - lo);
    if (aTc(m1) < aTc(m2)) lo = m1;
    else hi = m2;
  }
  assertClose((lo + hi) / 2, tPeak, { rel: 1e-6 }, 'peak of the solved activity');
  const A = chainActivities(c, evolveChain(c, [1, 0, 0], 10 * DAY));
  assertClose(A[1] / A[0], (0.875 * lb) / (lb - la), { rel: 1e-9 }, 'transient-equilibrium ratio (0.962)');

  // Secular equilibrium for ⁹⁰Sr/⁹⁰Y within a month; Y grows as 1 − e^(−λ_Y t)
  const sr = chainActivities(SR_Y, evolveChain(SR_Y, [1, 0, 0], 64.05 * HOUR));
  assertClose(sr[1] / sr[0], 0.5, { rel: 1e-3 }, 'Y-90 at half its equilibrium after one Y half-life');
});

test('Monte Carlo nuclei follow the exact chain solution within counting noise', () => {
  const rand = seededRandom(21);
  const c = customChain(2, 0.7);
  const n = 40_000;
  const state = new Int8Array(n);
  const next = new Float64Array(n);
  restartClocks(c, state, next, 0, rand);
  let t = 0;
  for (const tt of [0.5, 1.5, 3, 6]) {
    // Event-driven decays are exact for any frame length, so use long uneven frames (up to ~λ⁻¹/2):
    // a nucleus whose clock restarted at the frame end instead of its decay time would lag visibly.
    while (t < tt) {
      t = Math.min(tt, t + 0.05 + 0.25 * rand());
      chainMonteCarlo(c, state, next, t, rand);
    }
    const exact = evolveChain(c, [1, 0, 0], t);
    for (let k = 0; k < 3; k++) {
      let count = 0;
      for (const s of state) if (s === k) count++;
      const p = exact[k];
      assertClose(count / n, p, { abs: 4 * Math.sqrt((p * (1 - p)) / n) + 1e-9 }, `member ${k} at t = ${t}`);
    }
  }
});

test('radiocarbon: modern activity, exact ages from expected counts, and the counting limit', () => {
  // 0.226 Bq per gram is ¹⁴C/C ≈ 1.2 × 10⁻¹² by number (the textbook ratio)
  const atomsPerGram = C14.modernActivity / decayConstant(C14.halfLife);
  assertClose(atomsPerGram / (6.02214076e23 / 12.011), 1.18e-12, { rel: 0.02 }, '¹⁴C/C ratio');

  // Noise-free counts give back the true age; the conventional age uses the Libby mean life
  const eff = 0.8;
  const grams = 5;
  const T = 2 * DAY;
  for (const age of [0, 3000 * YEAR, 20_000 * YEAR]) {
    const bgRate = 1 / 60;
    const G = (eff * c14Activity(grams, age) + bgRate) * T;
    const r = radiocarbonAge(G, T, bgRate * T, T, eff, grams);
    assertClose(r.age, age, { abs: 1e-6 * YEAR }, `age ${age / YEAR} y`);
    assertClose(r.conventionalAge, (8033 / (5700 / Math.LN2)) * age, { abs: 1e-6 * YEAR }, 'conventional age');
  }
  // One seeded measurement lands within 3σ; a 100 000-year sample only gives a lower limit
  const rand = seededRandom(4);
  const age = 12_000 * YEAR;
  const G = samplePoisson((eff * c14Activity(grams, age) + 1 / 60) * T, rand);
  const B = samplePoisson(T / 60, rand);
  const r = radiocarbonAge(G, T, B, T, eff, grams);
  assert.ok(Math.abs(r.age - age) < 3 * r.ageSigma, `${r.age / YEAR} ± ${r.ageSigma / YEAR} y`);
  assertBetween(r.ageSigma / YEAR, 20, 200, 'tens of years of uncertainty for 5 g counted 2 days');
  // The quoted σ is right: over many repeated runs the z-scores (R − R_true)/σ have unit variance.
  // A young sample with background comparable to the signal (1 g, 2 h, 3 cpm background).
  const runs = 4000;
  let z2 = 0;
  const trueNet = eff * c14Activity(1, 0);
  for (let i = 0; i < runs; i++) {
    const Tc = 2 * HOUR;
    const g = samplePoisson((trueNet + 3 / 60) * Tc, rand);
    const b = samplePoisson((3 / 60) * Tc, rand);
    const res = radiocarbonAge(g, Tc, b, Tc, eff, 1);
    z2 += ((res.net - trueNet) / res.sigma) ** 2 / runs;
  }
  assertClose(z2, 1, { abs: 4 * Math.sqrt(2 / runs) }, 'variance of the z-scores');
  const old = radiocarbonAge(Math.round((eff * c14Activity(grams, 1e5 * YEAR) + 1 / 60) * T), T, Math.round(T / 60), T, eff, grams);
  assert.ok(old.minAge !== null && Number.isNaN(old.age), 'too old to date: only a limit');
  assertBetween(old.minAge! / YEAR, 35_000, 60_000, 'limit near the 50 000-year reach of decay counting');
});

test('isotope table: the half-lives quoted in the lab', () => {
  const byId = (id: string) => ISOTOPES.find((i) => i.id === id)!;
  assertClose(byId('tc99m').halfLife / HOUR, 6.0067, { rel: 1e-12 }, 'Tc-99m');
  assertClose(byId('i131').halfLife / DAY, 8.0252, { rel: 1e-12 }, 'I-131');
  assertClose(byId('u238').halfLife / YEAR, 4.468e9, { rel: 1e-12 }, 'U-238');
  // Every isotope can be animated: a half-life on screen of a few seconds needs a scale factor
  for (const iso of ISOTOPES) assert.ok(iso.halfLife > 0 && Number.isFinite(iso.halfLife), iso.name);
});
