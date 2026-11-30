import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  LINE_D,
  abbeNumber,
  acceptanceAngle,
  analyzeLens,
  brewsterAngle,
  claddingIndex,
  criticalAngle,
  descartesDeviation,
  flatInterface,
  fresnel,
  modalDispersion,
  prismDeviationAnalytic,
  prismGeometry,
  prismMinDeviation,
  rainbowRay,
  refractiveIndex,
  traceDrop,
  tracePrism,
  traceStepFiber,
  type LensParams,
} from './physics.ts';

const LENS: LensParams = {
  element: 'converging',
  model: 'ideal',
  f: 10,
  f2: 6,
  separation: 36,
  aperture: 6,
  source: 'object',
  objectDist: 30,
  objectHeight: 5,
  beamAngleDeg: 0,
};

test('Sellmeier dispersion reproduces catalogue indices and Abbe numbers', () => {
  assertClose(refractiveIndex('bk7', LINE_D), 1.5168, { abs: 2e-4 }, 'BK7 n_d');
  assertClose(abbeNumber('bk7'), 64.17, { abs: 0.2 }, 'BK7 ν_d');
  assertClose(refractiveIndex('water', LINE_D), 1.333, { abs: 1e-3 }, 'water n_d');
  assert.ok(refractiveIndex('bk7', 450) > refractiveIndex('bk7', 650), 'normal dispersion: blue bends more');
});

test('Fresnel equations: normal incidence, Brewster, total internal reflection, Snell', () => {
  const n = 1.5;
  assertClose(fresnel(1, n, 1).R, ((n - 1) / (n + 1)) ** 2, { rel: 1e-12 }, 'R at normal incidence');
  const thB = brewsterAngle(1, n)!;
  assertClose(fresnel(1, n, Math.cos(thB)).Rp, 0, { abs: 1e-15 }, 'Rp at Brewster');
  const thC = criticalAngle(n, 1)!;
  assert.equal(flatInterface(n, 1, thC + 1e-6).tir, true);
  assert.equal(flatInterface(n, 1, thC - 1e-6).tir, false);
  const out = flatInterface(1, n, 0.6);
  assertClose(n * Math.sin(out.thetaT!), Math.sin(0.6), { rel: 1e-12 }, 'n₁ sin θ₁ = n₂ sin θ₂');
  // reciprocity: same reflectance going in or out along the same ray
  assertClose(flatInterface(n, 1, out.thetaT!).R, out.R, { rel: 1e-12 }, 'Stokes reciprocity');
});

test('prism: traced deviation equals the textbook formula, minimum at symmetric passage', () => {
  const g = prismGeometry(60);
  const n = refractiveIndex('bk7', LINE_D);
  const A = Math.PI / 3;
  for (const t1 of [0.6, 0.8, 1.0]) {
    assertClose(tracePrism(g, 'bk7', t1, LINE_D).deviation!, prismDeviationAnalytic(n, A, t1)!, { abs: 1e-9 }, `δ(θ₁=${t1})`);
  }
  const min = prismMinDeviation(n, A)!;
  assertClose(Math.sin((A + min.delta) / 2) / Math.sin(A / 2), n, { rel: 1e-12 }, 'n = sin((A + δ_min)/2) / sin(A/2)');
  let best = Infinity;
  for (let t = 0.5; t < 1.2; t += 0.001) best = Math.min(best, tracePrism(g, 'bk7', t, LINE_D).deviation ?? Infinity);
  assertClose(best, min.delta, { abs: 1e-6 }, 'traced minimum deviation');
});

test('rainbows: primary at 42°, secondary at 51°, red outside violet on the primary', () => {
  const nD = refractiveIndex('water', LINE_D);
  assertClose(rainbowRay(nD, 1).viewAngleDeg, 42.0, { abs: 0.3 }, 'primary bow');
  assertClose(rainbowRay(nD, 2).viewAngleDeg, 50.9, { abs: 0.3 }, 'secondary bow');
  const red = rainbowRay(refractiveIndex('water', 656), 1).viewAngleDeg;
  const violet = rainbowRay(refractiveIndex('water', 410), 1).viewAngleDeg;
  assert.ok(red > violet + 1, `red ${red}°, violet ${violet}°`);
  // the traced ray leaves the drop along the Descartes direction
  const r = rainbowRay(nD, 1);
  const ray = traceDrop(r.b, 1, LINE_D);
  const traced = Math.atan2(ray.path.dirY, ray.path.dirX);
  const exact = descartesDeviation(nD, r.b, 1);
  assertClose(Math.cos(traced), Math.cos(exact), { abs: 1e-9 }, 'exit direction (cos)');
  assertClose(Math.abs(Math.sin(traced)), Math.abs(Math.sin(exact)), { abs: 1e-9 }, 'exit direction (|sin|)');
});

test('step-index fibre guides inside its acceptance cone; graded index cuts modal dispersion', () => {
  const p = { profile: 'step' as const, nCore: 1.48, NA: 0.2, bend: false, bendRadius: 20 };
  const thA = acceptanceAngle(p.NA);
  assertClose(Math.sqrt(p.nCore ** 2 - claddingIndex(p.nCore, p.NA) ** 2), p.NA, { rel: 1e-12 }, 'NA');
  assert.equal(traceStepFiber(p, 0.9 * thA).guided, true);
  assert.equal(traceStepFiber(p, 1.2 * thA).guided, false);
  const md = modalDispersion(p.nCore, p.NA, 1);
  const n2 = claddingIndex(p.nCore, p.NA);
  assertClose(md.stepSpread, ((p.nCore * 1000) / 299792458) * (p.nCore / n2 - 1), { rel: 1e-12 }, 'step Δt per km');
  assert.ok(md.gradedSpread < md.stepSpread / 50, `graded ${md.gradedSpread} vs step ${md.stepSpread}`);
});

test('ideal thin lens images at 1/dₒ + 1/dᵢ = 1/f; a parabolic mirror focuses a beam perfectly', () => {
  const a = analyzeLens(LENS, false);
  const focus = a.focus[0].result!;
  assertClose(focus.x - a.layout.x1, 1 / (1 / 10 - 1 / 30), { rel: 1e-6 }, 'image distance');
  assertClose(focus.y, -5 * (15 / 30), { rel: 1e-6 }, 'inverted image height');
  const beam = (model: 'parabolic' | 'spherical') =>
    analyzeLens({ ...LENS, element: 'concave', model, f: 30, aperture: 16, source: 'beam' }, false).focus[0].result!.rms;
  assert.ok(beam('parabolic') < 1e-6, `parabolic spot ${beam('parabolic')}`);
  assert.ok(beam('spherical') > 1e3 * beam('parabolic'), `spherical spot ${beam('spherical')}`);
});
