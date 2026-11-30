import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  FLUIDS,
  G,
  P_ATM,
  VENTURI_C,
  colebrook,
  frictionFactor,
  haaland,
  holeDischarge,
  jetRange,
  pipeFlow,
  poiseuilleDrop,
  profileShape,
  siphonState,
  singleHoleLevel,
  solveMeter,
  stepTank,
  type MeterParams,
  type TankParams,
} from './physics.ts';

const VENTURI: MeterParams = { kind: 'venturi', model: 'ideal', Q: 0.01, D1: 0.1, D2: 0.05, p1: 150e3, rise: 0 };
const TANK: TankParams = { DT: 0.4, d: 0.02, orifice: 'sharp', holes: [0.1], stand: 0.5 };

test('ideal Venturi: Bernoulli + continuity give Δp = ½ρ(v_t² − v₁²) and read back Q exactly', () => {
  const r = solveMeter(VENTURI);
  const v1 = VENTURI.Q / ((Math.PI / 4) * VENTURI.D1 ** 2);
  const vt = VENTURI.Q / ((Math.PI / 4) * VENTURI.D2 ** 2);
  assertClose(r.v1, v1, { rel: 1e-12 }, 'v₁');
  assertClose(r.vThroat, vt, { rel: 1e-12 }, 'v_throat');
  assertClose(r.dpMeter, 0.5 * 998.2 * (vt * vt - v1 * v1), { rel: 1e-6 }, 'Δp');
  assertClose(r.qIdealFromDp, VENTURI.Q, { rel: 1e-6 }, 'Q from Δp');
  // a real as-cast Venturi reads high by 1/C
  const real = solveMeter({ ...VENTURI, model: 'real' });
  assertClose(VENTURI.Q / real.qIdealFromDp, VENTURI_C, { rel: 1e-6 }, 'discharge coefficient');
});

test('Moody chart: 64/Re when laminar, Colebrook when turbulent, Haaland within 2 %', () => {
  assertClose(frictionFactor(1000, 0).f, 0.064, { rel: 1e-12 }, 'f at Re = 1000');
  assertClose(colebrook(1e5, 1e-4), 0.0185, { abs: 2e-4 }, 'f(Re = 1e5, ε/D = 1e-4)');
  assertClose(colebrook(1e6, 0), 0.0116, { abs: 2e-4 }, 'smooth pipe at Re = 1e6');
  for (const [Re, e] of [[5e3, 0], [1e5, 1e-3], [1e7, 1e-5]]) assertClose(haaland(Re, e), colebrook(Re, e), { rel: 0.02 }, `Haaland(${Re}, ${e})`);
  const x = 1 / Math.sqrt(colebrook(3e4, 2e-3));
  assertClose(x, -2 * Math.log10(2e-3 / 3.7 + 2.51 * x / 3e4), { rel: 1e-12 }, 'Colebrook residual');
});

test('laminar pipe flow obeys Hagen–Poiseuille and velocity profiles carry the mean flow', () => {
  const r = pipeFlow({ fluid: 'glycerin', D: 0.02, V: 0.5, roughness: 'smooth' });
  assert.equal(r.regime, 'laminar');
  assertClose(r.dpdx, poiseuilleDrop(FLUIDS.glycerin.mu, 1, r.Q, 0.01), { rel: 1e-12 }, 'Δp per metre');
  for (const [regime, n] of [['laminar', 0], ['turbulent', 7]] as const) {
    let s = 0;
    const N = 20000;
    for (let i = 0; i < N; i++) {
      const rr = (i + 0.5) / N;
      s += profileShape(regime, n, rr) * 2 * rr * (1 / N);
    }
    assertClose(s, 1, { rel: 1e-4 }, `∫ u/V · 2r dr (${regime})`);
  }
});

test('Torricelli draining: v = C_v√(2gh), level follows the exact √h law, jets land at v√(2z/g)', () => {
  const ideal = { ...TANK, orifice: 'ideal' as const };
  assertClose(holeDischarge(ideal, 1.1, 0.1).v, Math.sqrt(2 * G * 1.0), { rel: 1e-12 }, 'Torricelli speed');
  let h = 1.1;
  const dt = 0.05;
  for (let i = 0; i < 400; i++) h = stepTank(TANK, h, dt);
  assertClose(h, singleHoleLevel(TANK, 1.1, 0.1, 400 * dt).h, { abs: 1e-6 }, 'RK4 level vs exact');
  const v = holeDischarge(ideal, 1.1, 0.1).v;
  assertClose(jetRange(v, 0.6), 2 * Math.sqrt(1.0 * 0.6), { rel: 1e-12 }, 'ideal range 2√(h·z)');
});

test('siphon: ideal speed √(2gΔh), crest pressure from Bernoulli, and it breaks near 10 m of water', () => {
  const s = { DT: 0.4, d: 0.01, zIn: 0.1, zCrest: 1.5, zOut: -0.5, model: 'ideal' as const };
  const st = siphonState(s, 1.0);
  assertClose(st.v, Math.sqrt(2 * G * 1.5), { rel: 1e-12 }, 'outlet speed');
  assertClose(st.pCrest, P_ATM - 998.2 * G * 0.5 - 0.5 * 998.2 * st.v ** 2, { rel: 1e-9 }, 'crest pressure');
  assert.equal(st.broken, false);
  assert.ok(st.maxCrest > 7 && st.maxCrest < 10.4, `highest working crest ${st.maxCrest} m`);
  assert.equal(siphonState({ ...s, zCrest: st.maxCrest + 0.2 }, 1.0).broken, true);
});
