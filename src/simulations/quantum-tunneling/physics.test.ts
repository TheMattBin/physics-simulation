import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  ALPHA,
  GRID,
  Schrodinger1D,
  buildPotential,
  freeWidth,
  groupVelocity,
  packetStart,
  packetTransmission,
  transmission,
  type QuantumParams,
} from './physics.ts';

const FREE: QuantumParams = { kind: 'free', E0: 5, sigma0: 0.6, V0: 6, width: 0.2, gap: 1 };
const TUNNEL: QuantumParams = { kind: 'barrier', E0: 4, sigma0: 1, V0: 6, width: 0.2, gap: 1 };
const OVER: QuantumParams = { kind: 'barrier', E0: 6, sigma0: 1, V0: 4, width: 0.3, gap: 1 };

function launch(p: QuantumParams) {
  const pot = buildPotential(p);
  const s = new Schrodinger1D(pot);
  s.setGaussian(packetStart(p, pot), p.sigma0, p.E0);
  return { pot, s };
}

test('free packet: probability is conserved, it moves at ħk/m and spreads as σ₀√(1 + (ħt/2mσ₀²)²)', () => {
  const { pot, s } = launch(FREE);
  const x0 = s.observables(pot).meanX;
  const steps = 2500; // 25 fs, still well clear of the absorber
  for (let i = 0; i < steps; i++) s.step();
  const o = s.observables(pot);
  assertClose(o.inside + s.absorbedLeft + s.absorbedRight, 1, { abs: 1e-10 }, 'inside + absorbed');
  assert.ok(s.absorbedLeft + s.absorbedRight < 1e-6, 'nothing reached the absorbers yet');
  const t = steps * GRID.dt;
  // The grid packet is 0.36 % slower than ħk/m: finite-difference dispersion sin(kΔx)/kΔx (−0.22 %)
  // plus the Crank–Nicolson phase lag 1/(1 + (EΔt/2ħ)²) (−0.14 %). The same two effects slow the
  // spreading (grid mass ×1/cos kΔx, CN curvature ≈ −4(EΔt/2ħ)²), so σ runs 1.3 % narrow at 25 fs.
  assertClose((o.meanX - x0) / t, groupVelocity(FREE.E0), { rel: 5e-3 }, 'group velocity');
  assertClose(o.sigmaX, freeWidth(FREE.sigma0, t), { rel: 0.02 }, 'packet width');
});

function scatter(p: QuantumParams): number {
  const { pot, s } = launch(p);
  for (let i = 0; i < 20000; i++) {
    s.step();
    if (i % 500 === 499) {
      const o = s.observables(pot);
      if (o.middle < 1e-6 && o.inside < 1e-4) break;
    }
  }
  return s.absorbedRight + s.observables(pot).right;
}

test('time-dependent tunneling matches stationary T(E) averaged over the packet', () => {
  for (const p of [TUNNEL, OVER]) {
    const pot = buildPotential(p);
    assertClose(scatter(p), packetTransmission(p, pot), { rel: 0.02 }, `${p.E0} eV on ${p.V0} eV barrier`);
  }
});

test('rectangular barrier: transfer matrix reproduces the closed-form T(E)', () => {
  const pot = buildPotential(TUNNEL);
  const a = pot.right - pot.left;
  const V0 = TUNNEL.V0;
  for (const E of [0.5, 2, 4, 5.9, 6.5, 9, 20]) {
    let exact: number;
    if (E < V0) {
      const kappa = Math.sqrt((V0 - E) / ALPHA);
      exact = 1 / (1 + (V0 * V0 * Math.sinh(kappa * a) ** 2) / (4 * E * (V0 - E)));
    } else {
      const k2 = Math.sqrt((E - V0) / ALPHA);
      exact = 1 / (1 + (V0 * V0 * Math.sin(k2 * a) ** 2) / (4 * E * (E - V0)));
    }
    assertClose(transmission(E, pot), exact, { rel: 1e-7 }, `T(${E} eV)`);
  }
});

test('symmetric double barrier has a resonance with T → 1 below the barrier top', () => {
  const pot = buildPotential({ kind: 'double', E0: 2.38, sigma0: 3, V0: 5, width: 0.2, gap: 1 });
  let best = 0;
  for (let E = 0.5; E < 4.5; E += 0.0005) best = Math.max(best, transmission(E, pot));
  assert.ok(best > 0.999, `peak T = ${best}`);
  assert.ok(transmission(1, pot) < 0.05, 'off resonance the two barriers mostly reflect');
});
