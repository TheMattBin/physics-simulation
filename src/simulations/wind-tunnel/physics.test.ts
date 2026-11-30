import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose, seededRandom } from '../../testing/approx.ts';
import { WindTunnelLBM, type ObstaclePreset } from './physics.ts';

Math.random = seededRandom(3); // smoke tracers only

/** Mean C_D and C_L once the wake has developed (2000 LBM steps, averaged over the last 800). */
function coefficients(preset: ObstaclePreset, angleDeg = 0): { cd: number; cl: number } {
  const sim = new WindTunnelLBM();
  sim.setPreset(preset, angleDeg);
  sim.resetFlow();
  let cd = 0;
  let cl = 0;
  let n = 0;
  for (let frame = 0; frame < 250; frame++) {
    sim.step(8);
    if (frame >= 150) {
      const t = sim.getTelemetry();
      cd += t.cd;
      cl += t.cl;
      n++;
    }
  }
  return { cd: cd / n, cl: cl / n };
}

test('an empty tunnel keeps a uniform free stream (BGK equilibrium is a fixed point)', () => {
  const sim = new WindTunnelLBM();
  sim.clearObstacles();
  sim.resetFlow();
  for (let i = 0; i < 100; i++) sim.step(8);
  let du = 0;
  let drho = 0;
  for (let y = 1; y < sim.ny - 1; y++) {
    for (let x = 1; x < sim.nx - 1; x++) {
      const i = y * sim.nx + x;
      du = Math.max(du, Math.hypot(sim.ux[i] - sim.inletSpeed, sim.uy[i]));
      drho = Math.max(drho, Math.abs(sim.rho[i] - 1));
    }
  }
  assert.ok(du < 0.01 * sim.inletSpeed, `velocity deviation ${du}`);
  assert.ok(drho < 1e-4, `density deviation ${drho}`);
  assert.equal(sim.getTelemetry().dragForce, 0);
});

test('bluff bodies out-drag streamlined ones, and symmetric bodies carry no mean lift', () => {
  const plate = coefficients('plate');
  const cylinder = coefficients('cylinder');
  const teardrop = coefficients('teardrop');
  assert.ok(plate.cd > cylinder.cd && cylinder.cd > teardrop.cd, `C_D plate ${plate.cd}, cylinder ${cylinder.cd}, teardrop ${teardrop.cd}`);
  assert.ok(teardrop.cd > 0.5, `teardrop C_D ${teardrop.cd} is positive and finite`);
  for (const [name, c] of Object.entries({ plate, cylinder, teardrop })) {
    assert.ok(Math.abs(c.cl) < 0.1, `${name} mean C_L ${c.cl}`);
  }
});

test('airfoil lift follows the angle of attack', () => {
  const up = coefficients('airfoil', 8);
  const down = coefficients('airfoil', -8);
  assert.ok(up.cl > 0.2, `C_L at +8° = ${up.cl}`);
  assert.ok(down.cl < -0.2, `C_L at −8° = ${down.cl}`);
});

test('Reynolds number telemetry is U L / ν', () => {
  const sim = new WindTunnelLBM();
  const t = sim.getTelemetry();
  assertClose(t.reynolds, (sim.inletSpeed * t.characteristicLen) / sim.viscosity, { rel: 1e-12 }, 'Re');
});
