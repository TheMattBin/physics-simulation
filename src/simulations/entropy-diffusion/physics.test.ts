import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertBetween, assertClose, seededRandom } from '../../testing/approx.ts';
import { GasChamberSimulation, type EntropyScenario } from './physics.ts';

Math.random = seededRandom(7); // initial positions and Maxwell–Boltzmann velocities

const make = (scenario: EntropyScenario) =>
  new GasChamberSimulation({ count: 280, width: 760, height: 420, radius: 4.5, temperature: 1, scenario });

function kinetic(g: GasChamberSimulation): number {
  let s = 0;
  for (let i = 0; i < g.count; i++) s += g.vx[i] ** 2 + g.vy[i] ** 2;
  return s;
}

/** ⟨|v|⟩ / √⟨v²⟩, which is √π / 2 for a 2D Maxwell–Boltzmann (Rayleigh) speed distribution. */
function speedRatio(g: GasChamberSimulation): number {
  let mean = 0;
  let sq = 0;
  for (let i = 0; i < g.count; i++) {
    const v2 = g.vx[i] ** 2 + g.vy[i] ** 2;
    mean += Math.sqrt(v2);
    sq += v2;
  }
  return mean / g.count / Math.sqrt(sq / g.count);
}

test('elastic collisions and walls conserve kinetic energy', () => {
  const g = make('thermal-mixing');
  g.partitionClosed = false;
  const k0 = kinetic(g);
  for (let f = 0; f < 1200; f++) g.step(1 / 60);
  assertClose(kinetic(g), k0, { rel: 1e-6 }, 'total kinetic energy after 20 s');
});

test('free expansion: the gas fills the box and coarse-grained entropy rises', () => {
  const g = make('free-expansion');
  const before = g.computeTelemetry();
  assert.equal(before.leftFraction, 1);
  g.partitionClosed = false;
  let left = 0;
  let entropy = 0;
  let n = 0;
  for (let f = 1; f <= 1800; f++) {
    g.step(1 / 60);
    if (f > 600 && f % 10 === 0) {
      const t = g.computeTelemetry();
      left += t.leftFraction;
      entropy += t.entropyNormalized;
      n++;
    }
  }
  assertClose(left / n, 0.5, { abs: 0.03 }, 'time-averaged fraction in the left half');
  assert.ok(entropy / n > 0.95 && before.entropyNormalized < 0.8, `S ${before.entropyNormalized} → ${entropy / n}`);
});

test('thermal mixing: both halves reach one temperature with a Maxwell–Boltzmann speed spread', () => {
  const g = make('thermal-mixing');
  const t0 = g.computeTelemetry();
  assert.ok(t0.meanTempLeft > 5 * t0.meanTempRight, 'starts with a hot left and a cold right half');
  assert.ok(speedRatio(g) < 0.82, 'a two-temperature mixture is not Maxwellian');
  g.partitionClosed = false;
  let hot = 0;
  let cold = 0;
  let ratio = 0;
  let n = 0;
  for (let f = 1; f <= 1800; f++) {
    g.step(1 / 60);
    if (f > 600 && f % 10 === 0) {
      const t = g.computeTelemetry();
      hot += t.meanTempLeft;
      cold += t.meanTempRight;
      ratio += speedRatio(g);
      n++;
    }
  }
  assertBetween(hot / cold, 0.9, 1.1, 'time-averaged T_left / T_right');
  assertClose(ratio / n, Math.sqrt(Math.PI) / 2, { rel: 0.015 }, '⟨v⟩/v_rms');
});
