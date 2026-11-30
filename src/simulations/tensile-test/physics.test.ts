import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import { TENSILE_MATERIALS, analyze, considereStrain, runToFracture, swiftEps0, type TensileMaterialId } from './physics.ts';

const run = (material: TensileMaterialId, gaugeLength = 50) => {
  const t = runToFracture({ material, gaugeLength, diameter: 10 });
  return { t, r: analyze(t), mat: TENSILE_MATERIALS[material] };
};

test('every material fractures and the elastic slope reads back Young’s modulus', () => {
  for (const id of Object.keys(TENSILE_MATERIALS) as TensileMaterialId[]) {
    const { t, r, mat } = run(id);
    assert.ok(t.fractured, `${id} fractured`);
    assertClose(r.E!, mat.E, { rel: 5e-3 }, `${id} E`);
  }
});

test('Considère: a Swift-hardening bar necks at ε_u = n − ε₀ with UTS = K nⁿ e^(−ε_u)', () => {
  for (const id of ['aluminium', 'copper', 'titanium'] as const) {
    const { r, mat } = run(id);
    const eu = considereStrain(mat);
    assert.ok(r.necked);
    assertClose(Math.log(1 + r.utsStrain), eu, { abs: 0.02 }, `${id} true uniform strain`);
    const uts = mat.K * mat.n ** mat.n * Math.exp(-eu);
    assertClose(r.uts, uts, { rel: 0.01 }, `${id} tensile strength`);
  }
});

test('0.2 % offset yield sits on the Swift curve at 0.2 % plastic strain', () => {
  const { r, mat } = run('aluminium');
  assert.ok(r.offsetYield);
  assertClose(r.yieldStrength!, mat.K * (swiftEps0(mat) + 0.002) ** mat.n, { rel: 0.01 }, 'σ_0.2');
});

test('low-carbon steel shows an upper and lower yield point with a Lüders plateau', () => {
  const { r, mat } = run('steel');
  assertClose(r.upperYield!, mat.upperYield!, { rel: 0.02 }, 'upper yield');
  assertClose(r.yieldStrength!, mat.yield0, { rel: 0.02 }, 'lower yield');
});

test('fracture: ductile necks reach the handbook reduction of area; alumina breaks elastically', () => {
  for (const id of ['steel', 'aluminium', 'copper'] as const) {
    const { r, mat } = run(id);
    assertClose(r.reductionOfArea, 1 - Math.exp(-mat.fractureStrain), { abs: 0.01 }, `${id} RA`);
  }
  const { r, mat } = run('alumina');
  assertClose(r.uts, mat.fractureStress!, { rel: 0.01 }, 'alumina fracture stress');
  assertClose(r.elongationAtBreak!, 0, { abs: 1e-6 }, 'no permanent elongation');
});

test('a longer gauge length shows less elongation at break (the neck is a smaller share)', () => {
  const short = run('copper', 25).r.elongationAtBreak!;
  const long = run('copper', 100).r.elongationAtBreak!;
  assert.ok(short > long * 1.1, `A(25 mm) = ${short}, A(100 mm) = ${long}`);
});
