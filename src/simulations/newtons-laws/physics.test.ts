import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import { computeForces, initialState, stepNewton, trackLimits, type NewtonParams } from './physics.ts';

const G = 9.81;
const RAMP: NewtonParams = {
  scenario: 'incline',
  ropeAttached: false,
  m1: 2,
  m2: 1,
  thetaDeg: 20,
  muS: 0.5,
  muK: 0.3,
  appliedForce: 0,
  gravity: G,
};
const rad = (deg: number) => (deg * Math.PI) / 180;

test('Atwood machine: a = (m2 − m1) g / (m1 + m2) and T = 2 m1 m2 g / (m1 + m2)', () => {
  const p: NewtonParams = { ...RAMP, scenario: 'atwood', m1: 2, m2: 3 };
  const f = computeForces(initialState(p), p);
  assertClose(f.acceleration, ((3 - 2) * G) / 5, { rel: 1e-12 }, 'acceleration');
  assertClose(f.tension, (2 * 2 * 3 * G) / 5, { rel: 1e-12 }, 'tension');
  // exact kinematics: s = ½ a t² until the track ends
  const s = stepNewton(initialState(p), p, 0.5);
  assertClose(s.s, 0.5 * f.acceleration * 0.25, { rel: 1e-12 }, 'displacement after 0.5 s');
});

test('static friction holds below the angle of repose and lets go above it', () => {
  const holds = computeForces(initialState(RAMP), RAMP); // tan 20° = 0.36 < μs = 0.5
  assert.equal(holds.regime, 'static');
  assert.equal(holds.acceleration, 0);
  assertClose(holds.friction, 2 * G * Math.sin(rad(20)), { rel: 1e-12 }, 'friction balances m g sin θ');

  const steep = { ...RAMP, thetaDeg: 35 }; // tan 35° = 0.70 > μs
  const slides = computeForces(initialState(steep), steep);
  assert.equal(slides.regime, 'kinetic');
  const expected = -G * (Math.sin(rad(35)) - 0.3 * Math.cos(rad(35)));
  assertClose(slides.acceleration, expected, { rel: 1e-12 }, 'a = −g (sin θ − μk cos θ)');
});

test('a block shoved up the ramp stops exactly at v0² / 2g(sin θ + μk cos θ) and stays', () => {
  const v0 = 3;
  let s = { ...initialState(RAMP), v: v0 };
  for (let i = 0; i < 120; i++) s = stepNewton(s, RAMP, 1 / 60);
  const d = v0 ** 2 / (2 * G * (Math.sin(rad(20)) + 0.3 * Math.cos(rad(20))));
  assertClose(s.s, initialState(RAMP).s + d, { abs: 1e-12 }, 'stopping point');
  assert.equal(s.v, 0);
  assert.ok(s.s < trackLimits(RAMP).max, 'stopped before the end of the ramp');
});

test("Newton's second law holds for each body in every regime (ΣF = m a)", () => {
  const cases: NewtonParams[] = [
    RAMP,
    { ...RAMP, thetaDeg: 35 },
    { ...RAMP, ropeAttached: true, m2: 3 },
    { ...RAMP, ropeAttached: true, m2: 0.2, thetaDeg: 50 },
    { ...RAMP, appliedForce: 30 },
    { ...RAMP, scenario: 'atwood', m1: 4, m2: 1 },
  ];
  for (const p of cases) {
    for (const v of [0, 0.7, -0.7]) {
      const f = computeForces({ t: 0, s: initialState(p).s, v }, p);
      assertClose(f.net1, p.m1 * f.acceleration, { abs: 1e-9 }, `ΣF on m1 (${JSON.stringify(p)}, v=${v})`);
      if (f.hasRope) assertClose(f.net2, p.m2 * f.acceleration, { abs: 1e-9 }, `ΣF on m2 (v=${v})`);
      if (v !== 0) assert.ok(Math.sign(f.friction) !== Math.sign(v), 'kinetic friction opposes the motion');
    }
  }
});
