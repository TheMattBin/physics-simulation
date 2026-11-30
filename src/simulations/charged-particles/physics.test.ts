import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  NEON_ISOTOPES,
  advanceParticle,
  cyclotronPeriod,
  kineticEnergy,
  landingDistance,
  larmorRadius,
  launchUniform,
  massFromLanding,
  potentialEnergy,
  selectedSpeed,
  spawnBeamParticle,
  uniformStep,
  type FieldParams,
} from './physics.ts';

const CYCLOTRON: FieldParams = { scenario: 'uniform', speciesId: 'proton', v0: 100e3, E: 0, B: 0.02, B2: 0.3 };
const EXB: FieldParams = { scenario: 'uniform', speciesId: 'proton', v0: 0, E: 2000, B: 0.04, B2: 0.3 };
const SELECTOR_P: FieldParams = { scenario: 'selector', speciesId: 'proton', v0: 100e3, E: 500, B: 0.005, B2: 0.3 };
const SPECTRO: FieldParams = { scenario: 'spectrometer', speciesId: 'proton', v0: 100e3, E: 30000, B: 0.3, B2: 0.3 };

test('pure magnetic field: |v| is exact and the orbit has the Larmor radius', () => {
  const pt = launchUniform(CYCLOTRON);
  const T = cyclotronPeriod(pt.m, pt.q, CYCLOTRON.B);
  const steps = 2000;
  let xMin = Infinity;
  let xMax = -Infinity;
  advanceParticle(pt, CYCLOTRON, T, (p) => {
    xMin = Math.min(xMin, p.x);
    xMax = Math.max(xMax, p.x);
  }, T / steps);
  assert.equal(pt.state, 'flying');
  assertClose(Math.hypot(pt.vx, pt.vy), CYCLOTRON.v0, { rel: 1e-12 }, 'speed after one gyration');
  assertClose((xMax - xMin) / 2, larmorRadius(pt.m, pt.q, CYCLOTRON.v0, CYCLOTRON.B), { rel: 1e-4 }, 'radius');
});

test('crossed E and B: the guiding centre drifts at E/B and KE + qφ is conserved', () => {
  const pt = launchUniform(EXB);
  const T = cyclotronPeriod(pt.m, pt.q, EXB.B);
  const dt = uniformStep(pt, EXB);
  const x0 = pt.x;
  const e0 = kineticEnergy(pt) + potentialEnergy(pt, EXB);
  const periods = 3;
  const n = Math.round((periods * T) / dt);
  advanceParticle(pt, EXB, n * dt, undefined, dt);
  assert.equal(pt.state, 'flying');
  assertClose((pt.x - x0) / (n * dt), EXB.E / EXB.B, { rel: 1e-3 }, 'mean drift speed');
  const e = kineticEnergy(pt) + potentialEnergy(pt, EXB);
  assertClose(e, e0, { abs: 1e-6 * 0.5 * pt.m * (2 * EXB.E / EXB.B) ** 2 }, 'KE + qφ');
});

test('velocity selector passes only ions near v = E/B', () => {
  const v = selectedSpeed(SELECTOR_P);
  const passed: number[] = [];
  for (let n = 0; n < 400; n++) {
    const pt = spawnBeamParticle(SELECTOR_P, n);
    advanceParticle(pt, SELECTOR_P, 20e-6);
    if (pt.state === 'transmitted') passed.push(pt.launchSpeed);
  }
  assert.ok(passed.length > 5 && passed.length < 120, `${passed.length} of 400 transmitted`);
  for (const s of passed) assertClose(s, v, { rel: 0.05 }, 'transmitted speed');
  assertClose(passed.reduce((a, b) => a + b, 0) / passed.length, v, { rel: 5e-3 }, 'mean transmitted speed');
});

test('mass spectrometer resolves the neon isotopes at D = 2 m v / (q B)', () => {
  const masses = new Map<number, number[]>();
  for (let n = 0; n < 3000; n++) {
    const pt = spawnBeamParticle(SPECTRO, n);
    advanceParticle(pt, SPECTRO, 30e-6);
    if (pt.state !== 'detected') continue;
    const m = massFromLanding(pt.detectorD!, SPECTRO);
    // resolved: every ion reads within 0.3 u of its own isotope, never past the 0.5 u midpoint
    assertClose(m, NEON_ISOTOPES[pt.speciesIndex].massU, { abs: 0.3 }, `${NEON_ISOTOPES[pt.speciesIndex].short} ion`);
    masses.set(pt.speciesIndex, [...(masses.get(pt.speciesIndex) ?? []), m]);
  }
  assert.deepEqual([...masses.keys()].sort(), [0, 1, 2], 'all three isotopes reach the plate (Ne-21 is 0.27 %)');
  for (const i of [0, 2]) {
    const m = masses.get(i)!;
    const iso = NEON_ISOTOPES[i];
    assertClose(m.reduce((a, b) => a + b, 0) / m.length, iso.massU, { abs: 0.03 }, `${iso.short} mean mass`);
    assertClose(landingDistance(iso.massU, SPECTRO), (2 * iso.massU * 1.6605390666e-27 * 1e5) / (1.602176634e-19 * 0.3), { rel: 1e-12 }, 'D = 2mv/qB');
  }
});
