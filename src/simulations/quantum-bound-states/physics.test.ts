import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  HBAR,
  PLANCK,
  boxLevel,
  buildBasis,
  evaluate,
  finiteWellLevels,
  hoLength,
  hoLevel,
  levelProbabilities,
  measureEnergy,
  observables,
  prepareState,
  type WellParams,
} from './physics.ts';

const BASE: WellParams = { kind: 'box', L: 1, V0: 3, hw: 1, barrier: 0.12 };

function stateAt(p: WellParams, spec: Parameters<typeof prepareState>[1], t: number) {
  const basis = buildBasis(p);
  const c = prepareState(basis, spec, p);
  const re = new Float64Array(basis.x.length);
  const im = new Float64Array(basis.x.length);
  evaluate(basis, c, t, re, im);
  return { basis, c, re, im, obs: observables(basis, re, im) };
}

test('eigenstates are orthonormal on the grid', () => {
  for (const kind of ['box', 'harmonic', 'finite', 'double'] as const) {
    const b = buildBasis({ ...BASE, kind });
    for (const [i, j] of [[0, 0], [0, 1], [1, 1], [2, 5], [7, 7]]) {
      let s = 0;
      for (let k = 0; k < b.x.length; k++) s += b.states[i][k] * b.states[j][k];
      assertClose(s * b.dx, i === j ? 1 : 0, { abs: 1e-9 }, `${kind} ⟨φ${i}|φ${j}⟩`);
    }
  }
});

test('energy levels: box n², oscillator (n − ½)ħω, finite well from its transcendental equation', () => {
  const box = buildBasis({ ...BASE, kind: 'box' });
  for (let n = 1; n <= 6; n++) assertClose(box.energies[n - 1], boxLevel(n, 1), { rel: 1e-3 }, `box E${n}`);
  const ho = buildBasis({ ...BASE, kind: 'harmonic' });
  for (let n = 1; n <= 6; n++) assertClose(ho.energies[n - 1], hoLevel(n, 1), { rel: 1e-3 }, `oscillator E${n}`);
  const well = buildBasis({ ...BASE, kind: 'finite' });
  const exact = finiteWellLevels(3, well.regions[0].x1 - well.regions[0].x0);
  assert.equal(well.boundCount, exact.length, 'number of bound states');
  exact.forEach((E, i) => assertClose(well.energies[i], E, { abs: 2e-3 }, `finite well E${i + 1}`));
});

test('a coherent state oscillates as x_d cos ωt without spreading', () => {
  const p = { ...BASE, kind: 'harmonic' as const };
  const xd = 0.8;
  const T = PLANCK / p.hw;
  for (const [frac, expected] of [[0, xd], [0.25, 0], [0.5, -xd], [1, xd]]) {
    const { obs } = stateAt(p, { type: 'coherent', xd }, frac * T);
    assertClose(obs.meanX, expected, { abs: 2e-3 }, `⟨x⟩ at ${frac} T`);
    assertClose(obs.sigmaX, hoLength(p.hw) / Math.SQRT2, { rel: 2e-3 }, `σ at ${frac} T`);
  }
});

test('double well: the lowest pair tunnels between wells with period h / (E₂ − E₁)', () => {
  const p = { ...BASE, kind: 'double' as const, L: 0.6 };
  const basis = buildBasis(p);
  const T = PLANCK / (basis.energies[1] - basis.energies[0]);
  const start = stateAt(p, { type: 'levels', levels: [1, 2] }, 0).obs.pLeft;
  const half = stateAt(p, { type: 'levels', levels: [1, 2] }, T / 2).obs.pLeft;
  assert.ok(Math.abs(start - 0.5) > 0.45, `starts in one well: P_left = ${start}`);
  assertClose(half, 1 - start, { abs: 1e-6 }, 'swapped wells after half a period');
});

test('box revival: the packet re-forms at T_rev = h / E₁', () => {
  const p = { ...BASE, kind: 'box' as const };
  const basis = buildBasis(p);
  const t0 = stateAt(p, { type: 'revival' }, 0);
  const tr = stateAt(p, { type: 'revival' }, PLANCK / basis.energies[0]);
  // numerical levels deviate from n² slightly, so compare densities, not phases
  let diff = 0;
  let norm = 0;
  for (let j = 0; j < t0.re.length; j++) {
    const a = t0.re[j] ** 2 + t0.im[j] ** 2;
    const b = tr.re[j] ** 2 + tr.im[j] ** 2;
    diff += Math.abs(a - b);
    norm += a;
  }
  assert.ok(diff / norm < 0.05, `|ψ|² mismatch ${diff / norm}`);
  assert.ok(HBAR > 0);
});

test('an energy measurement collapses onto level k with probability |c_k|²', () => {
  const basis = buildBasis({ ...BASE, kind: 'box' });
  const c = prepareState(basis, { type: 'levels', levels: [1, 3] }, BASE);
  const probs = levelProbabilities(c);
  assertClose(probs[0], 0.5, { abs: 1e-15 }, '|c₁|²');
  assert.equal(measureEnergy(c, 0.25).level, 0);
  assert.equal(measureEnergy(c, 0.75).level, 2);
  assert.deepEqual(levelProbabilities(measureEnergy(c, 0.75).coeffs).slice(0, 4), [0, 0, 1, 0]);
});
