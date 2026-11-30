import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import { analyzeCycle, sampleCycleAtPhase, type CycleAnalysis, type EngineParams } from './physics.ts';

const CARNOT: EngineParams = { cycle: 'carnot', tHot: 900, tCold: 300, compressionRatio: 6, gamma: 1.4 };
const OTTO: EngineParams = { cycle: 'otto', tHot: 1800, tCold: 300, compressionRatio: 8, gamma: 1.4 };

/** ∮ P dV of the plotted loop (shoelace), in kJ since 1 kPa·L = 1 J. */
function loopArea(a: CycleAnalysis): number {
  const pts = a.curvePoints;
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    area += (q.V - p.V) * (q.P + p.P) * 0.5;
  }
  return Math.abs(area) / 1000;
}

test('Carnot cycle: efficiency 1 − Tc/Th and Q_out/Q_in = Tc/Th (no net entropy)', () => {
  for (const gamma of [1.67, 1.4, 1.33]) {
    const a = analyzeCycle({ ...CARNOT, gamma });
    assertClose(a.netWork / a.qIn, 1 - 300 / 900, { rel: 1e-12 }, `W/Q_in, γ=${gamma}`);
    assertClose(a.qOut / a.qIn, 300 / 900, { rel: 1e-12 }, `Q_out/Q_in, γ=${gamma}`);
    assertClose(a.efficiency, a.carnotLimit, { rel: 1e-15 }, 'Carnot is its own limit');
  }
});

test('Otto cycle: efficiency 1 − r^(1−γ), below the Carnot limit of its extreme temperatures', () => {
  for (const r of [4, 8, 10]) {
    const a = analyzeCycle({ ...OTTO, compressionRatio: r });
    assertClose(a.netWork / a.qIn, 1 - r ** (1 - 1.4), { rel: 1e-12 }, `W/Q_in at r=${r}`);
    assert.ok(a.efficiency < a.carnotLimit, `η ${a.efficiency} < Carnot ${a.carnotLimit}`);
  }
});

test('the plotted P–V loop encloses the reported net work', () => {
  // 36 straight chords per stroke over-estimate the area under the steep Otto adiabats by ~0.3 %.
  for (const p of [CARNOT, OTTO]) {
    const a = analyzeCycle(p);
    assertClose(loopArea(a), a.netWork, { rel: 5e-3 }, `${p.cycle} loop area`);
  }
});

test('adiabats obey P V^γ = const and the gas law P V = n R T holds at every vertex', () => {
  const a = analyzeCycle(OTTO);
  const [v1, v2, v3, v4] = a.vertices;
  assertClose(v1.P * v1.V ** 1.4, v2.P * v2.V ** 1.4, { rel: 1e-12 }, 'compression adiabat');
  assertClose(v3.P * v3.V ** 1.4, v4.P * v4.V ** 1.4, { rel: 1e-12 }, 'power-stroke adiabat');
  for (const v of a.vertices) assertClose(v.P * v.V, 8.314 * v.T, { rel: 1e-12 }, 'PV = nRT');
});

test('the animated phase wraps continuously around the cycle', () => {
  const a = analyzeCycle(CARNOT);
  const start = sampleCycleAtPhase(a, 0);
  const end = sampleCycleAtPhase(a, 1 - 1e-9);
  assertClose(end.V, start.V, { rel: 1e-6 }, 'V at phase 1');
  assertClose(end.P, start.P, { rel: 1e-6 }, 'P at phase 1');
  assert.deepEqual(sampleCycleAtPhase(a, 1.25), sampleCycleAtPhase(a, 0.25));
});
