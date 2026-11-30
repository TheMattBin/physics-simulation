import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import { HeatEquation2D } from './physics.ts';

const ALPHA_STEEL = 0.1; // per-substep diffusion number of material 0
const ALPHA_COPPER = 0.22;

function totalHeat(h: HeatEquation2D): number {
  let s = 0;
  for (let i = 0; i < h.size; i++) s += h.temp[i];
  return s;
}

/** Variance along x of the excess-temperature distribution u = T − 15 (the hot spot's floor). */
function varianceX(h: HeatEquation2D): number {
  let w = 0;
  let mx = 0;
  let mxx = 0;
  for (let y = 0; y < h.ny; y++) {
    for (let x = 0; x < h.nx; x++) {
      const u = h.temp[y * h.nx + x] - 15;
      w += u;
      mx += u * x;
      mxx += u * x * x;
    }
  }
  return mxx / w - (mx / w) ** 2;
}

test('with insulated walls and no sources, heat is conserved and extremes only relax', () => {
  const h = new HeatEquation2D();
  h.loadPreset('hot-spot');
  const q0 = totalHeat(h);
  let { maxTemp, minTemp } = h.getTelemetry();
  for (let i = 0; i < 100; i++) {
    h.step(6);
    const t = h.getTelemetry();
    assert.ok(t.maxTemp <= maxTemp + 1e-4 && t.minTemp >= minTemp - 1e-4, 'maximum principle');
    ({ maxTemp, minTemp } = t);
  }
  assertClose(totalHeat(h), q0, { rel: 1e-5 }, 'total heat after 600 substeps');
});

test('a hot spot spreads diffusively: variance grows by 2α per substep', () => {
  const h = new HeatEquation2D();
  h.loadPreset('hot-spot');
  const v0 = varianceX(h);
  const n = 300;
  h.step(n);
  assertClose(varianceX(h) - v0, 2 * ALPHA_STEEL * n, { rel: 5e-3 }, 'σ²(t) − σ²(0)');
});

test('steady conduction through a steel | copper wall: gradients scale as 1/α (uniform flux)', () => {
  const h = new HeatEquation2D();
  h.loadPreset('hot-spot');
  h.material.fill(0);
  h.fixedTemp.fill(Number.NaN);
  const hotX = 10;
  const coldX = 40;
  const joint = 25; // steel for x ≤ 25, copper beyond
  for (let y = 0; y < h.ny; y++) {
    for (let x = 0; x < h.nx; x++) {
      const i = y * h.nx + x;
      h.temp[i] = 50;
      if (x > joint && x < coldX) h.material[i] = 1;
    }
    h.fixedTemp[y * h.nx + hotX] = 100;
    h.fixedTemp[y * h.nx + coldX] = 0;
  }
  h.step(12000);
  const row = Math.floor(h.ny / 2) * h.nx;
  const T = (x: number) => h.temp[row + x];
  const steelGrad = (T(14) - T(20)) / 6;
  const copperGrad = (T(30) - T(36)) / 6;
  assertClose(steelGrad / copperGrad, ALPHA_COPPER / ALPHA_STEEL, { rel: 1e-3 }, 'gradient ratio');
  // and the profile is linear inside each material
  assertClose(T(17), (T(14) + T(20)) / 2, { abs: 1e-3 }, 'linear in steel');
  assertClose(T(33), (T(30) + T(36)) / 2, { abs: 1e-3 }, 'linear in copper');
});
