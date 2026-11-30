import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  BEAM_MATERIALS,
  buildBeam,
  computeCrossSection,
  deflectionAt,
  fundamentalBetaL,
  momentAt,
  sectionShear,
  shearAt,
  slopeAt,
  solveBeam,
  stressAt,
  type BeamParams,
} from './physics.ts';

const BASE: BeamParams = {
  support: 'simply-supported',
  section: 'rectangular',
  material: 'steel-a36',
  length: 6,
  depthMm: 300,
  pointLoadKN: 0,
  loadPos: 0.5,
  udlKNm: 0,
  supportBFrac: 0.7,
  selfWeight: false,
};

test('simply supported, central point load: M = PL/4 and δ = PL³/48EI', () => {
  const s = solveBeam({ ...BASE, pointLoadKN: 50 });
  const { EI, L, P } = s.model;
  assertClose(s.maxMomentNm, (P * L) / 4, { rel: 1e-12 }, 'M_max');
  assertClose(s.maxDeflM, (P * L ** 3) / (48 * EI), { rel: 1e-9 }, 'δ_max');
  assertClose(s.maxDeflX, L / 2, { abs: 1e-9 }, 'at midspan');
});

test('simply supported, uniform load: M = qL²/8 and δ = 5qL⁴/384EI', () => {
  const s = solveBeam({ ...BASE, udlKNm: 12 });
  const { EI, L, q } = s.model;
  assertClose(s.maxMomentNm, (q * L * L) / 8, { rel: 1e-12 }, 'M_max');
  assertClose(s.maxDeflM, (5 * q * L ** 4) / (384 * EI), { rel: 1e-9 }, 'δ_max');
});

test('cantilever with an end load: wall moment −PL, tip deflection PL³/3EI, clamped root', () => {
  const p = { ...BASE, support: 'cantilever' as const, pointLoadKN: 10, loadPos: 1 };
  const m = buildBeam(p);
  assertClose(momentAt(m, 0), -m.P * m.L, { rel: 1e-12 }, 'wall moment');
  assertClose(deflectionAt(m, m.L), (m.P * m.L ** 3) / (3 * m.EI), { rel: 1e-12 }, 'tip deflection');
  assert.equal(deflectionAt(m, 0), 0);
  assert.equal(slopeAt(m, 0), 0);
});

test('overhanging beam: statics, w = 0 at both supports, and dM/dx = V', () => {
  const p = { ...BASE, support: 'overhanging' as const, pointLoadKN: 20, loadPos: 0.9, udlKNm: 4 };
  const m = buildBeam(p);
  assertClose(m.RA + m.RB, m.P + m.q * m.L, { rel: 1e-12 }, 'vertical equilibrium');
  assertClose(deflectionAt(m, 0), 0, { abs: 1e-15 }, 'w at the pin');
  assertClose(deflectionAt(m, m.b), 0, { abs: 1e-12 }, 'w at the roller');
  assertClose(momentAt(m, m.L), 0, { abs: 1e-6 }, 'free end carries no moment');
  for (const x of [0.7, 2.3, 4.9, 5.7]) {
    const h = 1e-5;
    assertClose((momentAt(m, x + h) - momentAt(m, x - h)) / (2 * h), shearAt(m, x), { rel: 1e-6 }, `dM/dx at ${x}`);
  }
});

test('section properties and Jourawski shear: I = bh³/12 and τ_max = 3V/2A for a rectangle', () => {
  const sec = computeCrossSection('rectangular', 300);
  assertClose(sec.I, (sec.width * sec.depth ** 3) / 12, { rel: 1e-15 }, 'I');
  const V = 1e5;
  const st = stressAt(0, V, sec, BEAM_MATERIALS['steel-a36'], 0);
  assertClose(st.tau, ((1.5 * V) / sec.area) * 1e-6, { rel: 1e-12 }, 'τ at the neutral axis [MPa]');
  assert.equal(sectionShear(sec, sec.depth / 2).Q, 0, 'no shear flow at the free surface');
  const pipe = computeCrossSection('circular-pipe', 300);
  const Ro = pipe.depth / 2;
  const Ri = Ro - pipe.flangeThickness;
  assertClose(sectionShear(pipe, 0).Q, (2 / 3) * (Ro ** 3 - Ri ** 3), { rel: 1e-12 }, 'pipe Q at the axis');
});

test('fundamental frequency: βL = π (pinned–pinned), 1.8751 (cantilever)', () => {
  assert.equal(fundamentalBetaL('simply-supported'), Math.PI);
  assertClose(fundamentalBetaL('cantilever'), 1.8751040687, { rel: 1e-9 }, 'cantilever βL');
  const s = solveBeam(BASE);
  const f = (Math.PI / (2 * s.model.L ** 2)) * Math.sqrt(s.model.EI / s.massPerLengthKgM);
  assertClose(s.f1Hz, f, { rel: 1e-12 }, 'f₁ = (π/2L²)√(EI/μ)');
  // an overhang adds a cantilever arm, so the first mode is slower than a span of length b
  const o = fundamentalBetaL('overhanging', 0.7);
  assert.ok(o < Math.PI / 0.7 && o > 1.8751, `βL for b = 0.7L: ${o}`);
});
