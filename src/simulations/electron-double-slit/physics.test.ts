import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  computePattern,
  electronWavelength,
  fraunhofer,
  fresnel,
  fresnelNumber,
  fringeSpacing,
  sampleDetection,
  screenPoint,
  visibility,
  type SlitParams,
} from './physics.ts';

const BACH: SlitParams = { energy: 600, width: 62, separation: 272, distance: 0.24e9, mode: 'both', which: 0 };

test('relativistic de Broglie wavelength: 50.05 pm at 600 eV, 3.70 pm at 100 keV, 1.97 pm at 300 keV', () => {
  assertClose(electronWavelength(600) * 1000, 50.05, { abs: 0.01 }, 'λ(600 eV) in pm');
  assertClose(electronWavelength(100e3) * 1000, 3.701, { abs: 0.001 }, 'λ(100 keV) in pm');
  assertClose(electronWavelength(300e3) * 1000, 1.969, { abs: 0.001 }, 'λ(300 keV) in pm');
});

test('Fresnel integrals: C(1), S(1), odd symmetry and the ½ limit', () => {
  const [c1, s1] = fresnel(1);
  assertClose(c1, 0.7798934, { abs: 1e-6 }, 'C(1)');
  assertClose(s1, 0.4382591, { abs: 1e-6 }, 'S(1)');
  assert.deepEqual(fresnel(-1), [-c1, -s1]);
  const [cInf, sInf] = fresnel(1e4);
  assertClose(cInf, 0.5, { abs: 1e-4 }, 'C(∞)');
  assertClose(sInf, 0.5, { abs: 1e-4 }, 'S(∞)');
});

test('far from the slits (a²/λL ≪ 1) the Fresnel pattern becomes the Fraunhofer pattern', () => {
  assert.ok(fresnelNumber(BACH) < 1e-3);
  const ref = screenPoint(BACH, 0).intensity / fraunhofer(BACH, 0);
  const X = fringeSpacing(BACH);
  for (const x of [0.13, 0.5, 1, 2.4, 3.7].map((f) => f * X)) {
    assertClose(screenPoint(BACH, x).intensity / ref, fraunhofer(BACH, x), { abs: 2e-3 * fraunhofer(BACH, 0) }, `I(${x.toFixed(0)} nm)`);
  }
});

test('which-path information reduces fringe visibility to √(1 − D²)', () => {
  for (const D of [0, 0.6, 0.95]) {
    const p = { ...BACH, which: D };
    // I = I_L + I_R + 2V√(I_L I_R) cos φ with I_L ≈ I_R, so V = |I − I_no-interference| / I_no-interference
    for (const [x, sign] of [[0, 1], [fringeSpacing(p) / 2, -1]] as const) {
      const sp = screenPoint(p, x);
      assertClose((sign * (sp.intensity - sp.noInterference)) / sp.noInterference, visibility(D), { abs: 1e-3 }, `V at D=${D}, X=${x}`);
    }
  }
  // one slit closed: no cross term at all
  const left = { ...BACH, mode: 'left' as const };
  const sp = screenPoint(left, 0.37 * fringeSpacing(left));
  assertClose(sp.intensity, sp.noInterference, { abs: 1e-15 }, 'single slit has no interference term');
});

test('detections drawn from |ψ|² are symmetric about the axis', () => {
  const pat = computePattern(BACH);
  assertClose(sampleDetection(pat, 0.5), 0, { abs: 1e-6 * pat.halfWidth }, 'median detection');
  assertClose(sampleDetection(pat, 0.2), -sampleDetection(pat, 0.8), { abs: 1e-3 * pat.halfWidth }, 'quantiles mirror');
});
