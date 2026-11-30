import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  SYSTEMS,
  advance,
  equilibriumState,
  haberYield,
  lnQ,
  no2Dissociation,
  rates,
  syncGasLaw,
  type ChemState,
} from './physics.ts';

const no2 = SYSTEMS.no2;
const haber = SYSTEMS.haber;
const ATM = 1.01325;

test('equilibrium constants match measured data', () => {
  // N₂O₄ ⇌ 2NO₂: K_p ≈ 0.15 at 25 °C (1 bar standard state)
  assertClose(Math.exp(no2.lnK(298.15)), 0.148, { rel: 0.05 }, 'K(N₂O₄, 298 K)');
  // N₂ + 3H₂ ⇌ 2NH₃: K_p = 1.64e-4 atm⁻² at 400 °C and 1.45e-5 atm⁻² at 500 °C (K_atm = K_bar · 1.01325²)
  assertClose(Math.exp(haber.lnK(673.15)) * ATM ** 2, 1.64e-4, { rel: 0.05 }, 'K(NH₃, 673 K)');
  assertClose(Math.exp(haber.lnK(773.15)) * ATM ** 2, 1.45e-5, { rel: 0.05 }, 'K(NH₃, 773 K)');
});

test('ammonia yield at 10 atm matches Larson & Dodge (1923), where the gas is nearly ideal', () => {
  assertClose(haberYield(673.15, 10 * ATM), 0.0385, { rel: 0.05 }, 'x_NH₃ at 400 °C');
  assertClose(haberYield(723.15, 10 * ATM), 0.0204, { rel: 0.05 }, 'x_NH₃ at 450 °C');
});

test("Le Chatelier: compression and cooling favour N₂O₄, heating favours NO₂, inert gas only matters at constant P", () => {
  const base = no2Dissociation(298.15, 0.05, 0.002);
  assert.ok(no2Dissociation(298.15, 0.025, 0.002) < base, 'halving V lowers dissociation');
  assert.ok(no2Dissociation(330, 0.05, 0.002) > base, 'heating raises dissociation');
  assert.ok(haberYield(723.15, 300) > haberYield(723.15, 100), 'pressure raises NH₃ yield');
  assert.ok(haberYield(723.15, 200, 0.2) < haberYield(723.15, 200), 'argon at constant P dilutes the yield');
  // At constant V, argon changes no partial pressure, so the NO₂ equilibrium does not move.
  const s: ChemState = { n: [0.002, 0, 0.004], T: 298.15, V: 0.05, P: 1, catalyst: false, time: 0, extent: 0 };
  syncGasLaw(no2, s);
  assertClose(equilibriumState(no2, s).n[1], equilibriumState(no2, { ...s, n: [0.002, 0, 0] }).n[1], { rel: 1e-12 }, 'n_NO₂ with Ar');
});

test('kinetics relax Q → K, where forward and reverse rates meet', () => {
  for (const [sys, s] of [
    [no2, { n: [0.002, 0, 0], T: 298.15, V: 0.05, P: 1, catalyst: false, time: 0, extent: 0 }],
    [haber, { n: [0.25, 0.75, 0, 0], T: 723.15, V: 1, P: 200, catalyst: true, time: 0, extent: 0 }],
  ] as const) {
    const st: ChemState = { ...s, n: [...s.n] };
    syncGasLaw(sys, st);
    const target = equilibriumState(sys, st);
    for (let i = 0; i < 2000; i++) advance(sys, st, 0.05);
    assertClose(lnQ(sys, st), sys.lnK(st.T), { abs: 1e-6 }, `${sys.id} ln Q − ln K`);
    st.n.forEach((ni, k) => assertClose(ni, target.n[k], { rel: 1e-6, abs: 1e-12 }, `${sys.id} n[${k}]`));
    const r = rates(sys, st);
    assertClose(r.reverse, r.forward, { rel: 1e-5 }, `${sys.id} r_r = r_f`);
  }
});
