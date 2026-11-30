import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  computeKinematics,
  stepDoublePendulum,
  type DoublePendulumParams,
  type DoublePendulumState,
} from './physics.ts';

const LAB_DEFAULT: DoublePendulumParams = { m1: 1.5, m2: 1, l1: 1.2, l2: 1, g: 9.81, damping: 0 };

function run(s: DoublePendulumState, p: DoublePendulumParams, seconds: number, dt = 1 / 60) {
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) s = stepDoublePendulum(s, p, dt);
  return s;
}

test('undamped chaotic swing conserves total energy at the lab frame rate', () => {
  const s0 = { theta1: (125 * Math.PI) / 180, omega1: 0, theta2: (150 * Math.PI) / 180, omega2: 0 };
  const e0 = computeKinematics(s0, LAB_DEFAULT).total;
  let s = s0;
  let worst = 0;
  for (let i = 0; i < 60 * 30; i++) {
    s = stepDoublePendulum(s, LAB_DEFAULT, 1 / 60);
    worst = Math.max(worst, Math.abs(computeKinematics(s, LAB_DEFAULT).total - e0));
  }
  assert.ok(worst / e0 < 1e-4, `relative energy drift ${worst / e0} over 30 s`);
});

test('small-angle in-phase normal mode returns after one period ω² = (2 − √2) g/l', () => {
  const p = { m1: 1, m2: 1, l1: 1, l2: 1, g: 9.81, damping: 0 };
  const a = 1e-3;
  const s0 = { theta1: a, omega1: 0, theta2: Math.SQRT2 * a, omega2: 0 };
  const period = (2 * Math.PI) / Math.sqrt((2 - Math.SQRT2) * p.g);
  const dt = period / 2000;
  const s = run(s0, p, period, dt);
  assertClose(s.theta1, s0.theta1, { abs: 1e-3 * a }, 'θ1 after one period');
  assertClose(s.theta2, s0.theta2, { abs: 1e-3 * a }, 'θ2 after one period');
  // and it stays in the mode: the ratio θ2/θ1 is √2 throughout
  const mid = run(s0, p, period / 8, dt);
  assertClose(mid.theta2 / mid.theta1, Math.SQRT2, { rel: 1e-5 }, 'mode shape θ2/θ1');
});

test('viscous damping only removes energy', () => {
  const p = { ...LAB_DEFAULT, damping: 0.3 };
  let s = { theta1: 1.5, omega1: 0, theta2: 2, omega2: 0 };
  let e = computeKinematics(s, p).total;
  for (let i = 0; i < 600; i++) {
    s = stepDoublePendulum(s, p, 1 / 60);
    const next = computeKinematics(s, p).total;
    assert.ok(next <= e + 1e-9, `energy rose at step ${i}: ${e} → ${next}`);
    e = next;
  }
});
