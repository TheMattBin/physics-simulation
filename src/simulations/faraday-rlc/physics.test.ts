import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  GRAVITY,
  coilFluxLinkageWb,
  coilSelfInductanceH,
  computeRlcSteadyMetrics,
  createMagnetDropState,
  createRlcState,
  fluxGradientFactor,
  magnetDropTotalEnergyJ,
  rlcEnergyBalanceErrorJ,
  sampleGenerator,
  stepMagnetDrop,
  stepRlcCircuit,
  type MagnetDropConfig,
  type RlcConfig,
} from './physics.ts';

const DROP: MagnetDropConfig = {
  dipoleMomentAm2: 6,
  magnetMassKg: 0.045,
  coilTurns: 300,
  coilRadiusM: 0.03,
  coilResistanceOhm: 0.35,
  releaseHeightM: 0.14,
  circuitState: 'closed',
};
const RLC: RlcConfig = { sourcePeakV: 10, frequencyHz: 251.6, resistanceOhm: 20, inductanceMh: 40, capacitanceUf: 10 };

test('G(z) = −dΛ/dz, so the motional EMF is −dΛ/dt', () => {
  for (const z of [-0.08, -0.01, 0.02, 0.1]) {
    const h = 1e-7;
    const dLdz = (coilFluxLinkageWb(z + h, DROP) - coilFluxLinkageWb(z - h, DROP)) / (2 * h);
    assertClose(fluxGradientFactor(z, DROP), -dLdz, { rel: 1e-6 }, `G(${z})`);
  }
});

test('a copper coil brakes the magnet and every joule is accounted for', () => {
  const s = createMagnetDropState(DROP);
  let worst = 0;
  for (let i = 0; i < 600; i++) {
    stepMagnetDrop(s, DROP, 1 / 600);
    worst = Math.max(worst, Math.abs(magnetDropTotalEnergyJ(s, DROP) - s.initialTotalEnergyJ));
  }
  assert.ok(s.jouleHeatJ > 1e-4, `Joule heat ${s.jouleHeatJ} J`);
  assert.ok(worst < 1e-7, `energy bookkeeping error ${worst} J`);
});

test('an open coil leaves the fall free: z = z₀ − ½gt²', () => {
  const cfg = { ...DROP, circuitState: 'open' as const };
  const s = createMagnetDropState(cfg);
  for (let i = 0; i < 60; i++) stepMagnetDrop(s, cfg, 1 / 600);
  assertClose(s.z, DROP.releaseHeightM - 0.5 * GRAVITY * s.t ** 2, { abs: 1e-9 }, 'height after 0.1 s');
  assert.equal(s.current, 0);
});

test('a superconducting coil conserves its total flux linkage: L·I + Λ_ext(z) = Λ_ext(z₀)', () => {
  const cfg = { ...DROP, coilResistanceOhm: 0 };
  const s = createMagnetDropState(cfg);
  const L = coilSelfInductanceH(cfg.coilTurns, cfg.coilRadiusM);
  const lambda0 = coilFluxLinkageWb(cfg.releaseHeightM, cfg);
  for (let i = 0; i < 600; i++) {
    stepMagnetDrop(s, cfg, 1 / 600);
    assertClose(L * s.current + coilFluxLinkageWb(s.z, cfg), lambda0, { rel: 1e-7 }, `flux at t=${s.t}`);
  }
  assertClose(s.jouleHeatJ, 0, { abs: 1e-15 }, 'no Joule heat');
});

test('driven RLC at resonance: I → V₀/R in phase with the source, energy balanced', () => {
  const m = computeRlcSteadyMetrics(RLC);
  assertClose(m.resonantFreqHz, 1 / (2 * Math.PI * Math.sqrt(40e-3 * 10e-6)), { rel: 1e-12 }, 'f₀');
  assertClose(m.qualityFactor, Math.sqrt(40e-3 / 10e-6) / 20, { rel: 1e-12 }, 'Q');
  const cfg = { ...RLC, frequencyHz: m.resonantFreqHz };
  const s = createRlcState();
  const T = 1 / cfg.frequencyHz;
  for (let i = 0; i < 400; i++) stepRlcCircuit(s, cfg, T / 4); // 100 cycles ≫ 2L/R ring-up
  let peak = 0;
  let sourceAtPeak = 0;
  for (let i = 0; i < 400; i++) {
    stepRlcCircuit(s, cfg, T / 400);
    if (Math.abs(s.current) > Math.abs(peak)) {
      peak = s.current;
      sourceAtPeak = Math.sin(s.phase);
    }
  }
  assertClose(Math.abs(peak), cfg.sourcePeakV / cfg.resistanceOhm, { rel: 1e-3 }, 'peak current');
  assertClose(Math.abs(sourceAtPeak), 1, { abs: 1e-3 }, 'current peaks with the source voltage');
  assert.ok(rlcEnergyBalanceErrorJ(s, cfg) < 1e-6 * s.sourceWorkJ, 'source work = stored + Joule heat (RK4: ~2e-8)');
});

test('generator: peak EMF N·B·A·ω, and the mean load power is ½ε₀²/R for AC and DC output', () => {
  const base = { fieldTesla: 0.2, turns: 100, coilAreaM2: 0.01, rpm: 600, loadResistanceOhm: 10, outputMode: 'ac-slip' as const };
  for (const outputMode of ['ac-slip', 'dc-commutator'] as const) {
    const cfg = { ...base, outputMode };
    const n = 3600;
    let mean = 0;
    for (let i = 0; i < n; i++) mean += sampleGenerator(cfg, (2 * Math.PI * (i + 0.5)) / n).instantPowerW / n;
    const snap = sampleGenerator(cfg, Math.PI / 2);
    assertClose(snap.peakEmfV, 100 * 0.2 * 0.01 * 20 * Math.PI, { rel: 1e-12 }, 'peak EMF');
    assertClose(mean, snap.averagePowerW, { rel: 1e-6 }, `${outputMode} mean power`);
  }
});
