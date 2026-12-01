import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertBetween, assertClose, seededRandom } from '../../testing/approx.ts';
import {
  AMMETER_NOISE,
  C,
  H,
  HC_EV_NM,
  HG_LINES,
  KB,
  METALS,
  QE,
  SIGMA,
  WIEN_B,
  X_WIEN_NU,
  ZETA3,
  bandFraction,
  blackbodyLuminance,
  blackbodyXYZ,
  chromaticity,
  collectedFraction,
  extrapolateStoppingVoltage,
  fitLine,
  fractionBelow,
  frequencyHz,
  gaussian,
  kMaxEv,
  meanPhotonEnergy,
  peakFrequency,
  peakLambda,
  photocurrent,
  photonWavelength,
  planckLambda,
  quantumYield,
  rayleighJeansLambda,
  sampleNormalEnergy,
  samplePhotonX,
  saturationCurrent,
  thresholdNm,
  totalExitance,
  wienLambda,
  xyzToDisplayRgb,
  type PhotoParams,
} from './physics.ts';

const sodium = METALS.find((m) => m.id === 'na')!;

/** Composite Simpson rule in ln λ over [a, b] (m) with n (even) panels */
function simpsonLog(f: (lambda: number) => number, a: number, b: number, n: number): number {
  const u0 = Math.log(a);
  const h = (Math.log(b) - u0) / n;
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const lam = Math.exp(u0 + i * h);
    const w = i === 0 || i === n ? 1 : i % 2 === 1 ? 4 : 2;
    s += w * f(lam) * lam;
  }
  return (s * h) / 3;
}

describe('Photoelectric effect (Einstein, Fowler–DuBridge collection)', () => {
  it('uses the exact SI constants: hc = 1239.84198 eV·nm', () => {
    assertClose(HC_EV_NM, 1239.841984, { rel: 1e-9 }, 'hc in eV·nm');
    assertClose(frequencyHz(500), C / 500e-9, { rel: 1e-15 }, 'f = c/λ');
  });

  it('frees electrons only above the threshold frequency, with K_max = hf − φ', () => {
    // Sodium (φ = 2.36 eV): threshold 525.4 nm, so mercury's green line frees nothing however bright
    assertClose(thresholdNm(sodium.phi), 1239.841984 / 2.36, { rel: 1e-9 }, 'λ₀ = hc/φ');
    assert.equal(kMaxEv(546.1, sodium.phi), 0, 'green 546.1 nm is below threshold');
    assert.equal(saturationCurrent(1, 546.1, sodium.phi), 0, 'no current even at 1 W');
    assertClose(kMaxEv(404.7, sodium.phi), HC_EV_NM / 404.7 - 2.36, { rel: 1e-12 }, 'violet 404.7 nm');
    // Fowler's law near threshold: yield ∝ (hf − φ)², so 0.1 eV above gives 4 % of 0.5 eV above
    const lam = (k: number) => HC_EV_NM / (sodium.phi + k);
    assertClose(quantumYield(lam(0.1), sodium.phi) / quantumYield(lam(0.5), sodium.phi), 0.04, { rel: 1e-9 }, 'Fowler (hf − φ)²');
  });

  it('brighter light gives more current, never a higher stopping voltage', () => {
    const p: PhotoParams = { lambdaNm: 404.7, phi: sodium.phi, powerW: 10e-6 };
    const bright: PhotoParams = { ...p, powerW: 100e-6 };
    const K = kMaxEv(p.lambdaNm, p.phi);
    assertClose(photocurrent(bright, 0) / photocurrent(p, 0), 10, { rel: 1e-12 }, 'saturation current ∝ power');
    for (const q of [p, bright]) {
      assert.equal(photocurrent(q, -K), 0, 'zero at V = −K_max');
      assert.ok(photocurrent(q, -K + 1e-3) > 0, 'non-zero just above −K_max');
    }
    // 10 µW of 404.7 nm on sodium: 2.0e13 photons/s × 5e-4 = 1.0e10 electrons/s = 1.63 nA
    assertClose(photocurrent(p, 0), (10e-6 / (QE * (HC_EV_NM / 404.7))) * 5e-4 * QE, { rel: 1e-12 }, 'I_sat = eYP/hf');
  });

  it('samples electron energies that reproduce the retarding curve', () => {
    const rand = seededRandom(7);
    const K = 0.8;
    const N = 200_000;
    const cuts = [0.1, 0.3, 0.5, 0.7];
    const above = cuts.map(() => 0);
    let mean = 0;
    for (let i = 0; i < N; i++) {
      const e = sampleNormalEnergy(K, rand);
      mean += e / N;
      cuts.forEach((c, k) => {
        if (e > c) above[k]++;
      });
    }
    cuts.forEach((c, k) => {
      const p = collectedFraction(-c, K);
      // Binomial: 4σ = 4√(p(1−p)/N) ≤ 0.0045
      assertClose(above[k] / N, p, { abs: 4 * Math.sqrt((p * (1 - p)) / N) }, `fraction above ${c} eV`);
    });
    // E_n = K(1 − √u) has mean K/3 and standard deviation K/(3√2): 4σ/√N = 0.0024 K
    assertClose(mean, K / 3, { abs: (4 * K) / (3 * Math.SQRT2 * Math.sqrt(N)) }, 'mean energy across the gap');
  });

  it('recovers h and φ from a Millikan plot of mercury lines', () => {
    const lines = HG_LINES.filter((l) => kMaxEv(l.nm, sodium.phi) > 0);
    assert.equal(lines.length, 6, 'six mercury lines free electrons from sodium');
    const exact = fitLine(lines.map((l) => ({ x: frequencyHz(l.nm), y: kMaxEv(l.nm, sodium.phi) })))!;
    assertClose(exact.slope * QE, H, { rel: 1e-12 }, 'h = e × slope');
    assertClose(-exact.intercept, sodium.phi, { rel: 1e-12 }, 'φ = −e × intercept');

    // A noisy measurement at 10 µW: sweep V down in 10 mV steps, reading the picoammeter each time
    const rand = seededRandom(11);
    const naive: { x: number; y: number }[] = [];
    const extrapolated: { x: number; y: number }[] = [];
    for (const l of lines) {
      const p: PhotoParams = { lambdaNm: l.nm, phi: sodium.phi, powerW: 10e-6 };
      const K = kMaxEv(l.nm, sodium.phi);
      const sweep: { V: number; I: number }[] = [];
      let firstZero: number | null = null;
      for (let V = 0; V > -K - 0.3; V -= 0.01) {
        const I = photocurrent(p, V) + AMMETER_NOISE * gaussian(rand);
        sweep.push({ V, I });
        if (firstZero === null && I < 3 * AMMETER_NOISE) firstZero = -V;
      }
      // "First reading under 3σ" misses the foot hidden in the noise, K√(3σ/I_sat), which grows with K
      const hidden = K * Math.sqrt((3 * AMMETER_NOISE) / photocurrent(p, 0));
      assertBetween(firstZero!, K - hidden - 0.06, K + 0.01, `${l.nm} nm: first zero`);
      naive.push({ x: frequencyHz(l.nm), y: firstZero! });
      // √I is linear in V: extrapolating readings above 10σ lands within ~10 mV of K_max
      const vs = extrapolateStoppingVoltage(sweep, 10 * AMMETER_NOISE)!;
      assertClose(vs, K, { abs: 0.01 }, `${l.nm} nm: extrapolated V_s`);
      extrapolated.push({ x: frequencyHz(l.nm), y: vs });
    }
    // The naive bias is proportional to K, so it tilts the Millikan line: h comes out several % low
    const hNaive = fitLine(naive)!.slope * QE;
    assertBetween(hNaive / H, 0.85, 0.97, 'h from first-zero voltages is biased low');
    const fit = fitLine(extrapolated)!;
    assertClose(fit.slope * QE, H, { rel: 0.005 }, 'h from extrapolated voltages');
    assertClose(-fit.intercept, sodium.phi, { abs: 0.02 }, 'φ from extrapolated voltages');
    assert.ok(Number.isFinite(fit.slopeErr) && fit.slopeErr > 0, 'slope has a standard error');
  });
});

describe('Blackbody radiation (Planck, Wien, Stefan–Boltzmann)', () => {
  it('peaks where Wien’s displacement law says, for every temperature', () => {
    assertClose(WIEN_B, 2.897771955e-3, { rel: 1e-9 }, 'b = 2.897771955 mm·K (CODATA)');
    for (const T of [300, 2700, 5772, 12100]) {
      // Golden-section search for the maximum of B_λ
      let a = 0.3 * peakLambda(T);
      let b = 3 * peakLambda(T);
      const g = (Math.sqrt(5) - 1) / 2;
      for (let i = 0; i < 200; i++) {
        const c = b - g * (b - a);
        const d = a + g * (b - a);
        if (planckLambda(c, T) > planckLambda(d, T)) b = d;
        else a = c;
      }
      // A smooth maximum is located to ~√ε relative
      assertClose((a + b) / 2, WIEN_B / T, { rel: 1e-7 }, `λ_max at ${T} K`);
    }
    // The B_ν peak is at hν = 2.821 kT: its wavelength is 1.76× λ_max, not λ_max
    assertClose(C / peakFrequency(5772) / peakLambda(5772), 4.965114231744276 / X_WIEN_NU, { rel: 1e-12 }, 'c/ν_max ÷ λ_max');
  });

  it('integrates to σT⁴, and the band fractions match quadrature', () => {
    assertClose(SIGMA, 5.670374419e-8, { rel: 1e-9 }, 'σ = 2π⁵k⁴/15h³c² (CODATA)');
    for (const T of [307, 5772]) {
      const lm = peakLambda(T);
      // Simpson in ln λ over 0.02–2000 λ_max (the tails beyond hold < 1e-15 of the total)
      const total = Math.PI * simpsonLog((l) => planckLambda(l, T), 0.02 * lm, 2000 * lm, 4000);
      assertClose(total, totalExitance(T), { rel: 1e-9 }, `π∫B_λ dλ = σT⁴ at ${T} K`);
      const band = Math.PI * simpsonLog((l) => planckLambda(l, T), 0.5 * lm, 2 * lm, 2000);
      assertClose(bandFraction(0.5 * lm, 2 * lm, T), band / totalExitance(T), { rel: 1e-9 }, 'series vs quadrature');
    }
    assertClose(fractionBelow(1e-12, 5772), 0, { abs: 1e-15 }, 'nothing below 1 pm');
    assertClose(fractionBelow(1, 5772), 1, { abs: 1e-9 }, 'everything below 1 m');
    // Visible (380–750 nm) share: 44 % of sunlight, 7 % from a 2700 K filament
    assertBetween(bandFraction(380e-9, 750e-9, 5772), 0.43, 0.45, 'Sun visible fraction');
    assertBetween(bandFraction(380e-9, 750e-9, 2700), 0.065, 0.075, 'bulb visible fraction');
  });

  it('reduces to Rayleigh–Jeans at long wavelengths and to Wien at short ones', () => {
    for (const x of [1e-3, 0.1, 1, 5, 20]) {
      const T = 3000;
      const lam = (H * C) / (x * KB * T);
      assertClose(planckLambda(lam, T) / rayleighJeansLambda(lam, T), x / Math.expm1(x), { rel: 1e-12 }, `Planck/RJ at x = ${x}`);
      assertClose(planckLambda(lam, T) / wienLambda(lam, T), 1 / -Math.expm1(-x), { rel: 1e-12 }, `Planck/Wien at x = ${x}`);
    }
  });

  it('emits photons whose mean energy is 2.701 kT', () => {
    const T = 5772;
    // Photon number per ln λ is B_λ λ²/hc; energy-weighted mean from quadrature
    const lm = peakLambda(T);
    // Photon number per ln λ falls only as λ⁻² in the infrared, so integrate out to 2·10⁵ λ_max (tail < 1e-10)
    const energy = simpsonLog((l) => planckLambda(l, T), 0.02 * lm, 2e5 * lm, 8000);
    const number = simpsonLog((l) => (planckLambda(l, T) * l) / (H * C), 0.02 * lm, 2e5 * lm, 8000);
    assertClose(energy / number, meanPhotonEnergy(T), { rel: 1e-9 }, '⟨E⟩ by quadrature');
    assertClose(meanPhotonEnergy(T) / (KB * T), Math.PI ** 4 / (30 * ZETA3), { rel: 1e-15 }, 'π⁴/30ζ(3)');
    assertClose(Math.PI ** 4 / (30 * ZETA3), 2.701178, { rel: 1e-6 }, '≈ 2.701');

    // The sampler: 100 000 photons; x = hν/kT has variance ⟨x²⟩ − ⟨x⟩² = 24ζ(5)/2ζ(3) − 2.701² ≈ 3.08
    const rand = seededRandom(3);
    const N = 100_000;
    let sum = 0;
    for (let i = 0; i < N; i++) sum += (H * C) / photonWavelength(samplePhotonX(rand), T);
    assertClose(sum / N / (KB * T), 2.701178, { abs: 4 * Math.sqrt(3.08 / N) }, 'sampled mean photon energy');
  });

  it('gives the colours of the Planckian locus', () => {
    // CIE illuminant A is a 2856 K blackbody with the old c₂ = 1.435e-2 m·K: (0.44757, 0.40745).
    // The multi-lobe CIE fit is least accurate in the red tail, which this warm light weights most.
    const c2 = (H * C) / KB;
    const [xa, ya] = chromaticity(blackbodyXYZ((2856 * c2) / 1.435e-2));
    assertClose(xa, 0.44757, { abs: 0.0025 }, 'illuminant A x');
    assertClose(ya, 0.40745, { abs: 0.0025 }, 'illuminant A y');
    const [x65, y65] = chromaticity(blackbodyXYZ(6500));
    assertClose(x65, 0.3135, { abs: 5e-4 }, '6500 K x');
    assertClose(y65, 0.3236, { abs: 5e-4 }, '6500 K y');
    // Hot stars are bluish, warm ones reddish
    const [r1, , b1] = xyzToDisplayRgb(blackbodyXYZ(3000));
    const [r2, , b2] = xyzToDisplayRgb(blackbodyXYZ(12000));
    assert.ok(r1 > b1 && b2 > r2, 'red at 3000 K, blue at 12 000 K');
    // The glow is (25 orders of magnitude) brighter as a filament than as skin, and grows steeply
    assert.ok(blackbodyLuminance(2700) / blackbodyLuminance(1000) > 1e4, 'luminance rises steeply with T');
  });
});
