import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  PROJECTILE_PRESETS,
  findOptimalAngleWithDrag,
  initialProjectileState,
  simulateFullTrajectory,
  stepProjectile,
  terminalVelocity,
  type ProjectileParams,
} from './physics.ts';

const baseball = PROJECTILE_PRESETS.find((b) => b.id === 'baseball')!;
const BASE: ProjectileParams = {
  v0: 40,
  angleDeg: 35,
  mass: baseball.mass,
  radius: baseball.radius,
  cd: baseball.cd,
  airDensity: 1.225,
  gravity: 9.81,
  windSpeed: 0,
  launchHeight: 0,
};

test('vacuum trajectory matches the parabola: range, apex, flight time', () => {
  const p = { ...BASE, v0: 30, angleDeg: 50 };
  const r = simulateFullTrajectory(p, false);
  const th = (p.angleDeg * Math.PI) / 180;
  const g = p.gravity;
  assertClose(r.range, (p.v0 ** 2 * Math.sin(2 * th)) / g, { rel: 1e-4 }, 'range');
  assertClose(r.flightTime, (2 * p.v0 * Math.sin(th)) / g, { rel: 1e-4 }, 'flight time');
  assertClose(r.maxHeight, (p.v0 * Math.sin(th)) ** 2 / (2 * g), { rel: 1e-3 }, 'apex height');
  assertClose(r.impactSpeed, p.v0, { rel: 1e-4 }, 'impact speed');
});

test('without air the best launch angle from the ground is 45°', () => {
  const best = findOptimalAngleWithDrag({ ...BASE, airDensity: 0 });
  assertClose(best.angle, 45, { abs: 0.5 }, 'optimal angle');
});

test('quadratic drag lowers the optimal angle below 45° and shortens the range', () => {
  const best = findOptimalAngleWithDrag(BASE);
  assert.ok(best.angle < 43, `optimal angle with drag ${best.angle}°`);
  const vac = simulateFullTrajectory({ ...BASE, angleDeg: 45 }, false).range;
  assert.ok(best.range < 0.8 * vac, `drag range ${best.range} vs vacuum ${vac}`);
});

test('vertical drop follows v(t) = v_t tanh(g t / v_t)', () => {
  const p = { ...BASE, v0: 0, angleDeg: -90, launchHeight: 1e4 };
  const vt = terminalVelocity(p);
  let s = initialProjectileState(p);
  const dt = 0.01;
  for (let i = 0; i < 400; i++) s = stepProjectile(s, p, dt, true);
  assertClose(-s.vy, vt * Math.tanh((p.gravity * s.t) / vt), { rel: 1e-6 }, 'fall speed at 4 s');
  assertClose(s.vx, 0, { abs: 1e-9 }, 'no sideways drift');
});

test('a tailwind carries the ball further than a headwind', () => {
  const tail = simulateFullTrajectory({ ...BASE, windSpeed: 8 }, true).range;
  const calm = simulateFullTrajectory(BASE, true).range;
  const head = simulateFullTrajectory({ ...BASE, windSpeed: -8 }, true).range;
  assert.ok(tail > calm && calm > head, `ranges tail ${tail}, calm ${calm}, head ${head}`);
});
