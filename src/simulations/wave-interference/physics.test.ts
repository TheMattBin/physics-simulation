import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import { WaveTank2D, gridWavelength, type WavePreset } from './physics.ts';

const MID = 56; // tank midline, Math.floor(WAVE_NY / 2)
const DETECTOR_X = 166;
const LAMBDA = gridWavelength(0.055, 0.46); // the wavelength the grid carries at the default drive

function settled(preset: WavePreset, setup: (w: WaveTank2D) => void = () => {}): WaveTank2D {
  const w = new WaveTank2D();
  setup(w);
  w.configure(preset);
  for (let i = 0; i < 1000; i++) w.step(2);
  return w;
}

/** Two coherent line sources: |e^{ikr₁}/√r₁ + e^{i(kr₂+φ)}/√r₂|² on the detector column. */
function twoSourceTheory(y: number, phase: number): number {
  const k = (2 * Math.PI) / LAMBDA;
  const r1 = Math.hypot(DETECTOR_X - 46, y - 44);
  const r2 = Math.hypot(DETECTOR_X - 46, y - 68);
  const re = Math.cos(k * r1) / Math.sqrt(r1) + Math.cos(k * r2 + phase) / Math.sqrt(r2);
  const im = Math.sin(k * r1) / Math.sqrt(r1) + Math.sin(k * r2 + phase) / Math.sqrt(r2);
  return re * re + im * im;
}

test('two coherent sources reproduce the exact interference pattern on the screen, in and out of phase', () => {
  for (const deg of [0, 180]) {
    const I = settled('two-sources', (w) => (w.phaseOffsetDeg = deg)).detectorIntensity;
    // least-squares scale, then compare across the screen (absorbing edges: no standing waves)
    let num = 0;
    let den = 0;
    for (let y = 16; y <= 96; y++) {
      num += I[y] * twoSourceTheory(y, (deg * Math.PI) / 180);
      den += twoSourceTheory(y, (deg * Math.PI) / 180) ** 2;
    }
    const A = num / den;
    let peak = 0;
    let sq = 0;
    for (let y = 16; y <= 96; y++) peak = Math.max(peak, A * twoSourceTheory(y, (deg * Math.PI) / 180));
    for (let y = 16; y <= 96; y++) sq += ((I[y] - A * twoSourceTheory(y, (deg * Math.PI) / 180)) / peak) ** 2;
    assert.ok(Math.sqrt(sq / 81) < 0.08, `phase ${deg}°: rms deviation ${Math.sqrt(sq / 81)} of the peak`);
  }
});

test('double slit: brightest central fringe on the axis, first dark fringes where the path difference is λ/2', () => {
  const I = settled('double-slit').detectorIntensity;
  let best = { y: 0, v: 0 };
  for (let y = 26; y <= 86; y++) if (I[y] > best.v) best = { y, v: I[y] };
  assert.ok(Math.abs(best.y - MID) <= 1, `brightest fringe at y=${best.y}`);
  // Slits are centred at y = 44 and 68 (mirror line y = 56) in the barrier at x = 62–63.
  const pathDiff = (y: number) => Math.hypot(DETECTOR_X - 63, y - 68) - Math.hypot(DETECTOR_X - 63, y - 44);
  let yDark = MID;
  while (pathDiff(yDark) < LAMBDA / 2) yDark -= 0.01;
  for (const predicted of [yDark, 2 * MID - yDark]) {
    let dark = { y: 0, v: Infinity };
    for (let y = Math.round(predicted) - 6; y <= Math.round(predicted) + 6; y++) if (I[y] < dark.v) dark = { y, v: I[y] };
    assertClose(dark.y, predicted, { abs: 1.5 }, 'first dark fringe');
    assert.ok(dark.v < 0.1 * best.v, `dark fringe depth ${dark.v / best.v}`);
  }
  // the screen is mirror-symmetric about the axis
  for (let y = 30; y < MID; y += 3) assertClose(I[y], I[2 * MID - y], { abs: 0.06 * best.v }, `I(${y}) vs I(${2 * MID - y})`);
});

test('telemetry reports the wavelength actually on the grid, and Δy = λL/d', () => {
  const w = settled('refraction');
  // upward zero crossings along the midline in air (between the emitter and the glass)
  const xs: number[] = [];
  for (let x = 14; x < 70; x++) {
    const a = w.u[MID * w.nx + x];
    const b = w.u[MID * w.nx + x + 1];
    if (a <= 0 && b > 0) xs.push(x + a / (a - b));
  }
  const measured = (xs[xs.length - 1] - xs[0]) / (xs.length - 1);
  const t = w.getTelemetry();
  assertClose(t.wavelengthPx, measured, { rel: 0.01 }, 'λ on screen');
  assertClose(t.fringeSpacing, (t.wavelengthPx * (DETECTOR_X - 62)) / w.slitSeparation, { rel: 1e-12 }, 'Δy');
});
