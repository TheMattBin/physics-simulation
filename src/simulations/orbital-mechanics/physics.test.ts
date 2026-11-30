import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  GM_SUN,
  KMS_PER_AU_PER_YR,
  PLANETS,
  ROUTH_CRITICAL_MU,
  SUN_JUPITER_MU,
  advanceParticle,
  createParticle,
  equalAreaSectors,
  hohmannTransfer,
  jacobiConstant,
  lagrangePoints,
  orbitElements,
  propagateKepler,
  sectorArea,
  type StateVector,
} from './physics.ts';

const ELLIPSE: StateVector = { x: 1, y: 0, vx: 0, vy: 2 * Math.PI * 1.2 }; // e ≈ 0.44

test('universal-variable propagation closes the orbit after one period and runs backwards', () => {
  const el = orbitElements(ELLIPSE, GM_SUN);
  assertClose(el.period, Math.sqrt(el.a ** 3), { rel: 1e-12 }, 'T² = a³ in AU and years');
  const back = propagateKepler(ELLIPSE, el.period, GM_SUN);
  for (const k of ['x', 'y', 'vx', 'vy'] as const) assertClose(back[k], ELLIPSE[k], { abs: 1e-9 }, `${k} after one period`);
  const hyper: StateVector = { x: 0.5, y: 0, vx: 0, vy: 15 };
  const there = propagateKepler(hyper, 3.7, GM_SUN);
  const again = propagateKepler(there, -3.7, GM_SUN);
  assertClose(again.x, hyper.x, { abs: 1e-9 }, 'hyperbola round trip x');
  assertClose(orbitElements(there, GM_SUN).energy, orbitElements(hyper, GM_SUN).energy, { rel: 1e-10 }, 'energy');
  assertClose(orbitElements(there, GM_SUN).h, orbitElements(hyper, GM_SUN).h, { rel: 1e-10 }, 'angular momentum');
});

test("Kepler's laws: equal areas in equal times, and T² = a³ for the real planets", () => {
  const sectors = equalAreaSectors(ELLIPSE, GM_SUN, 0.1, 8, 200);
  const h = Math.abs(orbitElements(ELLIPSE, GM_SUN).h);
  for (const s of sectors) assertClose(sectorArea(s), 0.5 * h * 0.1, { rel: 1e-4 }, 'sector area');
  // Measured periods vs the tabulated (osculating) a: Saturn is the worst at 0.7 %.
  for (const p of PLANETS) assertClose(p.periodYr, p.aAU ** 1.5, { rel: 0.01 }, `${p.name} period`);
});

test('Hohmann transfer Earth → Mars: 2.94 + 2.65 km/s over 259 days, Mars 44° ahead', () => {
  const mars = PLANETS.find((p) => p.id === 'mars')!;
  const plan = hohmannTransfer(1, mars.aAU);
  assertClose(plan.dv1 * KMS_PER_AU_PER_YR, 2.94, { abs: 0.01 }, 'departure Δv [km/s]');
  assertClose(plan.dv2 * KMS_PER_AU_PER_YR, 2.65, { abs: 0.01 }, 'arrival Δv [km/s]');
  assertClose(plan.timeOfFlightYr * 365.25, 259, { abs: 1 }, 'time of flight [days]');
  assertClose((plan.phaseAngleRad * 180) / Math.PI, 44.3, { abs: 0.2 }, 'phase angle [deg]');
  assertClose(plan.synodicPeriodYr, 2.135, { abs: 0.005 }, 'launch windows recur every synodic period');
});

test('restricted three-body problem: Lagrange points are equilibria and the integrator keeps C_J', () => {
  const mu = SUN_JUPITER_MU;
  const L = lagrangePoints(mu);
  const accel = (x: number, y: number) => {
    const r1 = Math.hypot(x + mu, y);
    const r2 = Math.hypot(x - 1 + mu, y);
    return [
      x - ((1 - mu) * (x + mu)) / r1 ** 3 - (mu * (x - 1 + mu)) / r2 ** 3,
      y - ((1 - mu) * y) / r1 ** 3 - (mu * y) / r2 ** 3,
    ];
  };
  for (const name of ['L1', 'L2', 'L3', 'L4', 'L5'] as const) {
    const [ax, ay] = accel(...L[name]);
    assert.ok(Math.hypot(ax, ay) < 1e-9, `${name} net rotating-frame force ${Math.hypot(ax, ay)}`);
  }
  assertClose(1 - mu - L.L1[0], Math.cbrt(mu / 3), { rel: 0.05 }, 'L1 at the Hill radius');
  assertClose(ROUTH_CRITICAL_MU, 0.0385209, { abs: 1e-7 }, "Routh's critical mass ratio");
  // a Trojan near L4 librates on a tadpole for 20 Jupiter orbits with the Jacobi constant held fixed
  const p = createParticle(L.L4[0] + 0.01, L.L4[1], 0, 0, mu);
  advanceParticle(p, 20 * 2 * Math.PI, mu);
  assert.equal(p.status, 'active');
  assert.ok(p.maxJacobiDrift < 1e-8, `Jacobi drift ${p.maxJacobiDrift}`);
  assertClose(jacobiConstant(p.x, p.y, p.vx, p.vy, mu), p.C0, { abs: 1e-8 }, 'C_J');
  let minY = Infinity;
  for (let i = 1; i < p.trail.length; i += 3) minY = Math.min(minY, p.trail[i]);
  assert.ok(minY > 0, `tadpole stays on the L4 side (min y = ${minY})`);
});
