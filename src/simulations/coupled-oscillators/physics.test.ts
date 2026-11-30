import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  bareResponse,
  chainEnergy,
  chainFrequencies,
  chainModes,
  denHartog,
  drivenStep,
  freeDamped,
  modalEnergies,
  pendulumEnergies,
  peakFrequency,
  peakResponse,
  stepChain,
  stepTmd,
  steadyResponse,
  tmdEnergy,
  tmdResponse,
  type ChainParams,
  type TmdParams,
} from './physics.ts';

test('free damped motion matches x(t) = e^(−ζω₀t)(x₀ cos ω_d t + …) in all three regimes', () => {
  const w0 = 3;
  for (const zeta of [0.1, 1, 2.5]) {
    let s: [number, number] = [1, 0];
    for (let i = 0; i < 100; i++) s = freeDamped(s[0], s[1], w0, zeta, 0.01);
    const one = freeDamped(1, 0, w0, zeta, 1);
    assertClose(s[0], one[0], { abs: 1e-12 }, `composition x, ζ=${zeta}`);
    assertClose(s[1], one[1], { abs: 1e-12 }, `composition v, ζ=${zeta}`);
  }
  const wd = 3 * Math.sqrt(1 - 0.01);
  const exact = Math.exp(-0.3) * (Math.cos(wd) + (0.3 / wd) * Math.sin(wd));
  assertClose(freeDamped(1, 0, 3, 0.1, 1)[0], exact, { abs: 1e-14 }, 'underdamped closed form');
});

test('driven oscillator settles onto the steady response, peaking at ω₀√(1 − 2ζ²) with a 90° lag at ω₀', () => {
  const w0 = 2 * Math.PI;
  const zeta = 0.05;
  const w = 0.9 * w0;
  let s: [number, number] = [0, 0];
  const dt = 0.01;
  let t = 0;
  for (let i = 0; i < 6000; i++) {
    s = drivenStep(s[0], s[1], w0, zeta, 1, w, w * t, dt);
    t += dt;
  }
  let amp = 0;
  for (let i = 0; i < 200; i++) {
    s = drivenStep(s[0], s[1], w0, zeta, 1, w, w * t, dt);
    t += dt;
    amp = Math.max(amp, Math.abs(s[0]));
  }
  assertClose(amp, steadyResponse(w0, zeta, w).gain, { rel: 2e-3 }, 'steady amplitude');
  const peak = peakResponse((x) => steadyResponse(w0, zeta, x).gain, 0.5 * w0, 1.5 * w0);
  assertClose(peak.w, peakFrequency(w0, zeta)!, { rel: 1e-6 }, 'peak frequency');
  assertClose(steadyResponse(w0, zeta, w0).delta, Math.PI / 2, { abs: 1e-15 }, 'phase lag at resonance');
  assertClose(peak.value, 1 / (2 * zeta * Math.sqrt(1 - zeta * zeta)), { rel: 1e-6 }, 'peak gain');
});

test('pendulum chain: modes are exact eigenvectors and energy sits still in each mode', () => {
  const p: ChainParams = { N: 5, wp: 3, kappa: 2, gamma: 0 };
  const modes = chainModes(p.N);
  const freqs = chainFrequencies(p);
  // K φ = ω² φ for the chain stiffness K = ω_p² I + κ·(free-end Laplacian)
  for (let n = 0; n < p.N; n++) {
    for (let j = 0; j < p.N; j++) {
      const left = j > 0 ? modes[n][j] - modes[n][j - 1] : 0;
      const right = j < p.N - 1 ? modes[n][j] - modes[n][j + 1] : 0;
      const Kphi = p.wp ** 2 * modes[n][j] + p.kappa * (left + right);
      assertClose(Kphi, freqs[n] ** 2 * modes[n][j], { abs: 1e-12 }, `mode ${n}, bob ${j}`);
    }
  }
  let s = { x: [0.2, 0, 0, 0, 0], v: [0, 0, 0, 0, 0] };
  const e0 = modalEnergies(p, s);
  const E0 = chainEnergy(p, s);
  for (let i = 0; i < 500; i++) s = stepChain(p, s, 0.02);
  modalEnergies(p, s).forEach((e, n) => assertClose(e, e0[n], { abs: 1e-14 }, `mode ${n} energy`));
  assertClose(chainEnergy(p, s), E0, { rel: 1e-12 }, 'total energy');
});

test('two coupled pendulums beat: the energy moves across in π / (ω₂ − ω₁)', () => {
  const p: ChainParams = { N: 2, wp: 3, kappa: 0.1, gamma: 0 };
  const [w1, w2] = chainFrequencies(p);
  const s = stepChain(p, { x: [0.1, 0], v: [0, 0] }, Math.PI / (w2 - w1));
  assertClose(s.x[0], 0, { abs: 1e-12 }, 'first pendulum sits at the node of its beat envelope');
  // Transfer is complete only for weak coupling: the shared spring and the (Δω/2ω̄)² velocity
  // term leave ~0.6 % with the first pendulum at κ = 0.1.
  const [ea, eb] = pendulumEnergies(p, s);
  assert.ok(ea < 0.01 * (ea + eb), `first pendulum keeps ${ea / (ea + eb)} of the energy`);
});

test("Den Hartog tuning flattens the resonance to two peaks near √(1 + 2/μ)", () => {
  const mu = 0.05;
  const opt = denHartog(mu);
  const p: TmdParams = { fs: 1, zetaS: 0, mu, fRatio: opt.fRatio, zetaD: opt.zetaD };
  const ws = 2 * Math.PI;
  const lo = peakResponse((w) => tmdResponse(p, w).x1, 0.6 * ws, ws);
  const hi = peakResponse((w) => tmdResponse(p, w).x1, ws, 1.4 * ws);
  assertClose(lo.value, opt.peak, { rel: 0.03 }, 'lower peak');
  assertClose(hi.value, opt.peak, { rel: 0.03 }, 'upper peak');
  assert.ok(bareResponse({ ...p, zetaS: 0.01 }, ws) > 5 * opt.peak, 'far below the bare resonance');
  // detuning makes it worse
  const off = { ...p, fRatio: 1.1 * opt.fRatio };
  assert.ok(peakResponse((w) => tmdResponse(off, w).x1, 0.6 * ws, 1.4 * ws).value > 1.2 * opt.peak);
});

test('unforced 2-DOF structure + absorber: energy conserved without damping, dissipated with it', () => {
  const free: TmdParams = { fs: 1, zetaS: 0, mu: 0.05, fRatio: 0.95, zetaD: 0 };
  let s = { x1: 0.1, v1: 0, x2: 0, v2: 0 };
  const E0 = tmdEnergy(free, s);
  for (let i = 0; i < 2000; i++) s = stepTmd(free, s, () => 0, i * 0.005, 0.005);
  assertClose(tmdEnergy(free, s), E0, { rel: 1e-6 }, 'undamped energy');
  const damped = { ...free, zetaD: 0.1 };
  let d = { x1: 0.1, v1: 0, x2: 0, v2: 0 };
  let prev = tmdEnergy(damped, d);
  for (let i = 0; i < 2000; i++) {
    d = stepTmd(damped, d, () => 0, i * 0.005, 0.005);
    const e = tmdEnergy(damped, d);
    assert.ok(e <= prev * (1 + 1e-9), 'energy never rises');
    prev = e;
  }
  assert.ok(prev < 0.5 * E0, `absorber removed ${1 - prev / E0} of the energy`);
});
