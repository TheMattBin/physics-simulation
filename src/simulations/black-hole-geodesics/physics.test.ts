import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  B_CRIT_RS,
  E_ISCO,
  L_ISCO,
  circularOrbitConstants,
  circularOrbitExtrema,
  createTimelikeParticle,
  effectivePotential,
  effectivePotentialDerivative,
  exactRadialFallProperTimeToHorizon,
  exactRadialFallProperTimeToSingularity,
  solveEinsteinLens,
  stepTimelikeParticle,
  timelikeHamiltonianError,
  tracePhotonGeodesic,
} from './physics.ts';

test('circular orbits sit at V′_eff = 0 and merge at the ISCO r = 3 r_s', () => {
  for (const r of [3.5, 6, 20, 100]) {
    const { ell, energy } = circularOrbitConstants(r);
    assertClose(effectivePotentialDerivative(r, ell), 0, { abs: 1e-14 }, `V′ at r=${r}`);
    assertClose(energy * energy, effectivePotential(r, ell), { rel: 1e-12 }, `E² = V at r=${r}`);
  }
  const isco = circularOrbitConstants(3);
  assertClose(isco.ell, L_ISCO, { rel: 1e-12 }, 'ℓ_ISCO = √3');
  assertClose(isco.energy, E_ISCO, { rel: 1e-12 }, 'Ẽ_ISCO = √(8/9)');
  const ex = circularOrbitExtrema(L_ISCO);
  assertClose(ex.rStableOuter!, 3, { abs: 1e-6 }, 'stable branch at the ISCO');
  assertClose(ex.rUnstableInner!, 3, { abs: 1e-6 }, 'unstable branch at the ISCO');
});

test('a near-circular orbit at r = 20 r_s precesses by 2π(1/√(1 − 3/r) − 1) per radial period', () => {
  const r0 = 20;
  const { ell, energy } = circularOrbitConstants(r0);
  const p = createTimelikeParticle(r0, ell, energy * (1 + 2e-5)); // tiny eccentricity, starts at a turning point region
  const dTau = 0.5;
  let prevR = p.r;
  let falling = false;
  const periapses: number[] = [];
  let worst = 0;
  for (let i = 0; i < 40000 && periapses.length < 3; i++) {
    stepTimelikeParticle(p, dTau);
    worst = Math.max(worst, timelikeHamiltonianError(p));
    if (p.r < prevR) falling = true;
    else if (falling) {
      periapses.push(p.phi);
      falling = false;
    }
    prevR = p.r;
  }
  assert.equal(periapses.length, 3);
  assert.ok(worst < 1e-9, `Hamiltonian constraint drift ${worst}`);
  const perOrbit = (periapses[2] - periapses[0]) / 2 - 2 * Math.PI;
  assertClose(perOrbit, 2 * Math.PI * (1 / Math.sqrt(1 - 3 / r0) - 1), { rel: 0.01 }, 'periapsis advance');
});

test('radial plunge from rest: proper time to the horizon matches the cycloid solution', () => {
  const r0 = 10;
  const p = createTimelikeParticle(r0, 0, Math.sqrt(1 - 1 / r0), true);
  const dTau = 1e-3;
  while (p.r > 1) stepTimelikeParticle(p, dTau);
  assertClose(p.tau, exactRadialFallProperTimeToHorizon(r0), { abs: 2 * dTau }, 'τ to r = r_s');
  assert.ok(exactRadialFallProperTimeToHorizon(r0) < exactRadialFallProperTimeToSingularity(r0));
  assertClose(exactRadialFallProperTimeToSingularity(r0), (Math.PI / 2) * r0 ** 1.5, { rel: 1e-15 }, 'τ to r = 0');
});

test('light: capture inside b = 3√3/2 r_s, weak-field bending 2r_s/b + 15π r_s²/16b²', () => {
  assert.equal(tracePhotonGeodesic(B_CRIT_RS - 0.02).outcome, 'captured');
  assert.equal(tracePhotonGeodesic(B_CRIT_RS + 0.02).outcome, 'escaped');
  for (const b of [40, 80]) {
    const ray = tracePhotonGeodesic(b);
    assertClose(ray.deflectionRad, 2 / b + (15 * Math.PI) / (16 * b * b), { rel: 0.01 }, `deflection at b=${b}`);
  }
});

test('point-lens images solve β = θ − 1/θ and their magnifications differ by exactly 1', () => {
  for (const u of [0.1, 0.5, 1, 3]) {
    const im = solveEinsteinLens(u);
    for (const th of [im.thetaPlus, im.thetaMinus]) assertClose(th - 1 / th, u, { abs: 1e-12 }, `lens equation u=${u}`);
    assertClose(im.magPlus - im.magMinus, 1, { abs: 1e-12 }, 'μ₊ − μ₋');
  }
});
