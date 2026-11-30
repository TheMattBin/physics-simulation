import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  R_KJ,
  ReactionGas,
  equilibriumConstant,
  equilibriumExtent,
  fractionAbove,
  rateConstant,
  type KineticsParams,
} from './physics.ts';

const BASE: KineticsParams = {
  nA: 150,
  nB: 150,
  temperature: 700,
  activationEnergy: 20,
  enthalpy: -5,
  stericFactor: 1,
  catalyst: false,
  catalystDrop: 10,
  thermal: 'isothermal',
  reversible: false,
};

test('A–B collision frequency matches 2D collision theory with the Enskog contact factor', () => {
  // No reactions: in equilibrium the hard-disk collision rate is set exactly by the contact value
  // g(σ). (When every collision reacts, prompt re-collisions of a pair count as C–D instead and
  // the A–B rate drops ~6 % at this density: the cage effect, which collision theory ignores.)
  const g = new ReactionGas({ ...BASE, nA: 300, nB: 300, activationEnergy: 1000 }, 5);
  g.advance(5);
  g.resetWindow();
  g.advance(150);
  const { exposure, collisionsAB } = g.window;
  assert.ok(collisionsAB > 4000, `${collisionsAB} collisions`);
  assertClose(collisionsAB / exposure, rateConstant(700, 0, 1, 600), { rel: 0.03 }, 'Z / (n_A n_B / area)');
});

test('collision energies along the line of centres follow P(E ≥ Eₐ) = e^(−Eₐ/RT)', () => {
  const g = new ReactionGas({ ...BASE, nA: 300, nB: 300, activationEnergy: 1000 }, 9); // nothing reacts
  g.advance(60);
  const sample = g.energySample();
  assert.ok(sample.length >= 5000, `${sample.length} sampled collisions`);
  const RT = R_KJ * 700;
  for (const E of [0.5 * RT, RT, 2 * RT]) {
    assertClose(fractionAbove(sample, E), Math.exp(-E / RT), { rel: 0.05 }, `fraction above ${(E / RT).toFixed(1)} RT`);
  }
});

test('an insulated exothermic run conserves kinetic + chemical energy and heats up', () => {
  const g = new ReactionGas({ ...BASE, nA: 130, nB: 130, temperature: 500, activationEnergy: 15, enthalpy: -25, thermal: 'adiabatic' }, 2);
  const e0 = g.totalEnergy();
  const T0 = g.temperature();
  g.advance(40);
  assert.ok(g.forward > 20, `${g.forward} reactions`);
  assertClose(g.totalEnergy(), e0, { rel: 1e-9 }, 'total energy');
  assertClose(g.temperature() - T0, (25 * (g.forward - g.reverse)) / (g.n * R_KJ), { rel: 1e-6 }, 'ΔT = ΔH·ξ / (N R)');
});

test('the reversible reaction settles at K = e^(−ΔH/RT)', () => {
  const p = { ...BASE, activationEnergy: 15, enthalpy: -5, reversible: true };
  const g = new ReactionGas(p, 3);
  g.advance(100);
  let sum = 0;
  const samples = 40;
  for (let i = 0; i < samples; i++) {
    g.advance(5);
    sum += g.counts[2];
  }
  assertClose(sum / samples, equilibriumExtent(equilibriumConstant(700, p), 150, 150), { abs: 4 }, '⟨N_C⟩');
});
