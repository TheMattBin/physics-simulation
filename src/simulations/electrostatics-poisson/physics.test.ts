import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  GRID_NY,
  IMAGE_WALL_X,
  computeCapacitorMetrics,
  computeShieldingMetrics,
  configurePoissonProblem,
  createPoissonGrid,
  exactImagePotentialV,
  exactImageSurfaceChargeNcM2,
  freeSpaceChargesPotentialV,
  launchTestProbe,
  measureWallSurfaceChargeProfile,
  sampleFieldAt,
  solvePoissonSOR,
  stepTestProbe,
  updateElectricField,
  type CapacitorConfig,
  type ElectrostaticsScenario,
  type ImageChargeConfig,
  type PointCharge2D,
  type ShieldingConfig,
} from './physics.ts';

const DIPOLE: PointCharge2D[] = [
  { id: 1, x: -0.45, y: 0, qNcPerM: 1.6 },
  { id: 2, x: 0.45, y: 0, qNcPerM: -1.6 },
];
const CAP: CapacitorConfig = { voltageDiffV: 20, plateGapM: 0.45, plateLengthM: 1.8, dielectricEpsR: 3.5, slabInsertion: 0 };
const IMG: ImageChargeConfig = { chargeX: 0.15, chargeY: 0, qNcPerM: 1.5, showGhostImage: true };
const SHIELD: ShieldingConfig = { submode: 'cage-closed', extChargeX: 0.8, extChargeY: 0, extChargeNcPerM: 2, overheadPlateV: 60 };

function solve(scenario: ElectrostaticsScenario, over: { charges?: PointCharge2D[]; cap?: CapacitorConfig; img?: ImageChargeConfig; sh?: ShieldingConfig } = {}) {
  const grid = createPoissonGrid();
  configurePoissonProblem(grid, scenario, over.charges ?? DIPOLE, over.cap ?? CAP, over.img ?? IMG, over.sh ?? SHIELD, true);
  for (let k = 0; k < 200; k++) {
    solvePoissonSOR(grid, 50, 1.88);
    if (grid.lastMaxResidualV < 1e-7) break;
  }
  updateElectricField(grid);
  return grid;
}

test('SOR converges to the free-space line-charge potential away from the charges', () => {
  const grid = solve('charges');
  assert.ok(grid.lastMaxResidualV < 1e-6, `residual ${grid.lastMaxResidualV} V`);
  for (const [x, y] of [[0, 0.3], [-0.45, 0.35], [0.9, -0.4], [0, -0.7]]) {
    const exact = freeSpaceChargesPotentialV(x, y, DIPOLE);
    assertClose(sampleFieldAt(grid, x, y).v, exact, { abs: 0.02 * 28.8 }, `V(${x}, ${y})`); // 2 % of λ/2πε₀
  }
});

test('method of images: grounded-wall potential and induced charge match the exact solution', () => {
  const grid = solve('image-charge');
  for (const [x, y] of [[-0.3, 0], [0.5, 0.3], [0, -0.5]]) {
    assertClose(sampleFieldAt(grid, x, y).v, exactImagePotentialV(x, y, IMG), { abs: 0.5 }, `V(${x}, ${y})`);
  }
  const prof = measureWallSurfaceChargeProfile(grid);
  const mid = Math.floor(GRID_NY / 2) - 1;
  assertClose(prof.yValues[mid], 0, { abs: 1e-9 }, 'profile midpoint is opposite the charge');
  assertClose(prof.sigmaPdeNcM2[mid], exactImageSurfaceChargeNcM2(0, IMG), { rel: 0.05 }, 'peak σ');
  assert.ok(IMAGE_WALL_X < IMG.chargeX);
});

test('parallel-plate capacitor: E = V/d in the middle, and a dielectric slab multiplies C', () => {
  const air = solve('capacitor');
  const mAir = computeCapacitorMetrics(air, CAP);
  assertClose(mAir.centerFieldVm, CAP.voltageDiffV / CAP.plateGapM, { rel: 0.03 }, 'centre field');
  assert.ok(mAir.capacitancePfPerM > mAir.idealParallelPfPerM, 'fringing adds capacitance');
  const full = { ...CAP, slabInsertion: 1 };
  const mFull = computeCapacitorMetrics(solve('capacitor', { cap: full }), full);
  const ratio = mFull.capacitancePfPerM / mAir.capacitancePfPerM;
  assert.ok(ratio > 2.5 && ratio < CAP.dielectricEpsR, `C(ε_r = 3.5) / C(air) = ${ratio}`);
});

test('a closed Faraday cage screens the inside; a gap lets the field in; a sharp rod beats a dome', () => {
  const closed = computeShieldingMetrics(solve('shielding'), SHIELD);
  const gapCfg = { ...SHIELD, submode: 'cage-gap' as const };
  const gap = computeShieldingMetrics(solve('shielding', { sh: gapCfg }), gapCfg);
  assert.ok(closed.ratioPercent < 1, `closed cage lets in ${closed.ratioPercent} %`);
  assert.ok(gap.ratioPercent > 5 * closed.ratioPercent, `gap ${gap.ratioPercent} % vs closed ${closed.ratioPercent} %`);
  const rodCfg = { ...SHIELD, submode: 'lightning-rod' as const };
  const rod = computeShieldingMetrics(solve('shielding', { sh: rodCfg }), rodCfg);
  assert.ok(rod.ratioPercent > 150, `tip field is ${rod.ratioPercent} % of the dome's`);
});

test('a test charge released from rest conserves ½v² + (q/m)V', () => {
  const grid = solve('charges');
  const probe = launchTestProbe(grid, -0.2, 0.35);
  let worst = 0;
  for (let i = 0; i < 200 && probe.active; i++) {
    stepTestProbe(probe, grid, 0.002, DIPOLE);
    const e = 0.5 * (probe.vx ** 2 + probe.vy ** 2) + probe.qOverM * sampleFieldAt(grid, probe.x, probe.y).v;
    worst = Math.max(worst, Math.abs(e - probe.initialEnergyPerMass));
  }
  const ke = 0.5 * (probe.vx ** 2 + probe.vy ** 2);
  assert.ok(ke > 1, `probe gained ${ke} J/kg`);
  assert.ok(worst < 0.01 * ke, `energy drift ${worst} J/kg vs KE ${ke}`);
});
