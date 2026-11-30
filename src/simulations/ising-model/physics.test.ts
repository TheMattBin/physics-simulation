import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  ONSAGER_TC,
  computeInstantObservables,
  createIsingLattice,
  onsagerEnergyPerSpin,
  onsagerSpontaneousMag,
  recomputeExactTotals,
  stepMetropolisSweep,
  stepWolffSweep,
  type IsingConfig,
} from './physics.ts';

const cfg = (temperature: number, over: Partial<IsingConfig> = {}): IsingConfig => ({
  temperature,
  externalField: 0,
  coupling: 1,
  algorithm: 'metropolis',
  ...over,
});

function average(lat: ReturnType<typeof createIsingLattice>, c: IsingConfig, burn: number, samples: number) {
  const step = c.algorithm === 'wolff' ? stepWolffSweep : stepMetropolisSweep;
  for (let i = 0; i < burn; i++) step(lat, c);
  let m = 0;
  let u = 0;
  for (let i = 0; i < samples; i++) {
    step(lat, c);
    const o = computeInstantObservables(lat, c);
    m += o.orderParameter;
    u += o.energyPerSpin;
  }
  return { m: m / samples, u: u / samples };
}

test("Onsager's exact results: T_c = 2/ln(1+√2), M(T) = (1 − sinh⁻⁴(2/T))^(1/8), u(T_c) = −√2", () => {
  assertClose(ONSAGER_TC, 2.269185314213022, { rel: 1e-15 }, 'T_c');
  assertClose(onsagerSpontaneousMag(2), 0.911319, { abs: 1e-6 }, 'M(2.0)');
  assert.equal(onsagerSpontaneousMag(2.5), 0);
  assertClose(onsagerEnergyPerSpin(ONSAGER_TC), -Math.SQRT2, { abs: 1e-4 }, 'u(T_c)');
});

test('Metropolis reproduces the exact magnetization and energy deep in the ordered phase', () => {
  const lat = createIsingLattice('all-up', 7);
  const r = average(lat, cfg(1.8), 300, 300);
  assertClose(r.m, onsagerSpontaneousMag(1.8), { abs: 0.005 }, '|m| at T = 1.8');
  assertClose(r.u, onsagerEnergyPerSpin(1.8), { abs: 0.005 }, 'u at T = 1.8');
});

test('above T_c the lattice disorders and the energy matches Onsager', () => {
  const lat = createIsingLattice('all-up', 9);
  const r = average(lat, cfg(3.5), 300, 300);
  assert.ok(r.m < 0.03, `|m| at T = 3.5: ${r.m}`);
  assertClose(r.u, onsagerEnergyPerSpin(3.5), { abs: 0.01 }, 'u at T = 3.5');
});

test('Wolff clusters equilibrate a random start below T_c to the exact magnetization', () => {
  const lat = createIsingLattice('random', 3);
  const r = average(lat, cfg(2.1, { algorithm: 'wolff' }), 100, 200);
  assertClose(r.m, onsagerSpontaneousMag(2.1), { abs: 0.015 }, '|m| at T = 2.1');
});

test('the antiferromagnet orders into a Néel state, and running totals stay exact', () => {
  const c = cfg(1.5, { coupling: -1 });
  const lat = createIsingLattice('random', 5);
  const r = average(lat, c, 400, 100);
  assertClose(r.m, onsagerSpontaneousMag(1.5), { abs: 0.01 }, 'staggered |m| at T = 1.5');
  const tracked = { m: lat.sumSpins, s: lat.sumStaggered, b: lat.sumBonds };
  recomputeExactTotals(lat);
  assert.deepEqual({ m: lat.sumSpins, s: lat.sumStaggered, b: lat.sumBonds }, tracked);
});
