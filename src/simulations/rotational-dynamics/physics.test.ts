import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertBetween, assertClose } from '../../testing/approx.ts';
import {
  G,
  ROLLING_BODIES,
  analyzeGyro,
  createClutchState,
  engageClutch,
  createGyroState,
  createRollingStates,
  criticalSlipAngle,
  evaluateSkater,
  gyroEffectivePotential,
  gyroEnergy,
  gyroInertias,
  gyroLabVectors,
  gyroNutation,
  predictClutch,
  requiredStaticFriction,
  rollingBodyEnergy,
  solveRollingDynamics,
  stepClutch,
  stepGyro,
  stepRollingBody,
  stepSkater,
  type ClutchParams,
  type GyroLaunchMode,
  type GyroParams,
  type RollingParams,
  type SkaterParams,
} from './physics.ts';

describe('Rolling Race on an Incline', () => {
  const highGrip: RollingParams = {
    angleDeg: 30,
    muS: 0.8,
    muK: 0.6,
    rampLength: 4.0,
    mass: 2.0,
    radius: 0.25,
  };

  it('reproduces exact pure-rolling accelerations a = g sin(theta) / (1 + beta)', () => {
    const sin30 = 0.5;
    for (const body of ROLLING_BODIES) {
      const dyn = solveRollingDynamics(body, highGrip);
      assert.equal(dyn.slipping, false, `${body.id} should not slip at mu_s = 0.8, 30 deg`);
      const expectedA = (G * sin30) / (1 + body.beta);
      assertClose(dyn.accel, expectedA, { rel: 1e-12 }, `${body.id} accel`);
      if (body.beta > 0) {
        assertClose(dyn.alpha, expectedA / highGrip.radius, { rel: 1e-12 }, `${body.id} alpha = a/R`);
      }
    }

    // Strict finish order: block < solid sphere < solid cylinder < hollow sphere < hollow hoop
    const times = ROLLING_BODIES.map((b) => solveRollingDynamics(b, highGrip).finishTime);
    for (let i = 1; i < times.length; i++) {
      assert.ok(times[i] > times[i - 1], `Expected finish time order to increase strictly at index ${i}`);
    }
  });

  it('acceleration and finish time are independent of mass and radius', () => {
    const sphere = ROLLING_BODIES.find((b) => b.id === 'solid-sphere')!;
    const d1 = solveRollingDynamics(sphere, highGrip);
    const d2 = solveRollingDynamics(sphere, { ...highGrip, mass: 17.5, radius: 0.9 });
    assertClose(d1.accel, d2.accel, { rel: 1e-12 }, 'accel mass/radius invariance');
    assertClose(d1.finishTime, d2.finishTime, { rel: 1e-12 }, 'finishTime mass/radius invariance');
  });

  it('detects slip threshold mu_s_req = (beta/(1+beta)) tan(theta) and conserves total E + Q during slip', () => {
    const hoop = ROLLING_BODIES.find((b) => b.id === 'hollow-hoop')!;
    // For hoop (beta = 1) at 45 deg: mu_s_req = 0.5 * tan(45) = 0.5
    assertClose(requiredStaticFriction(1, Math.PI / 4), 0.5, { rel: 1e-12 }, 'hoop slip mu_s at 45 deg');
    assertClose(criticalSlipAngle(1, 0.5), Math.PI / 4, { rel: 1e-12 }, 'hoop critical angle at mu_s=0.5');

    const icy: RollingParams = {
      angleDeg: 45,
      muS: 0.3,
      muK: 0.2,
      rampLength: 5.0,
      mass: 1.5,
      radius: 0.2,
    };
    const dyn = solveRollingDynamics(hoop, icy);
    assert.equal(dyn.slipping, true, 'hoop must slip when mu_s = 0.3 < 0.5 at 45 deg');

    const theta = Math.PI / 4;
    assertClose(dyn.accel, G * (Math.sin(theta) - icy.muK * Math.cos(theta)), { rel: 1e-12 }, 'slipping accel');

    // Step to finish and verify exact energy accounting (K_trans + K_rot + U + Q_slip = U_0)
    let st = createRollingStates([hoop])[0];
    const E0 = rollingBodyEnergy(st, hoop, icy).total;
    let t = 0;
    const dt = 0.01;
    while (!st.finished && t < 10) {
      st = stepRollingBody(st, dyn, icy, t, dt);
      t += dt;
    }
    assert.equal(st.finished, true, 'hoop reaches bottom of ramp');
    assertClose(st.finishTime!, dyn.finishTime, { rel: 1e-11 }, 'exact finish time hit');

    const Efinal = rollingBodyEnergy(st, hoop, icy);
    assert.ok(Efinal.heat > 0.1, 'slipping hoop must dissipate thermal energy');
    // Slipping from rest, the rotational share of K is the constant β(Rα)²/(a² + β(Rα)²), below β/(1+β)
    assertClose(Efinal.rot / (Efinal.rot + Efinal.trans), dyn.rotEnergyFraction, { rel: 1e-12 }, 'slipping K_rot share');
    assert.ok(dyn.rotEnergyFraction < 0.5 - 0.1, `slipping hoop spins less than a rolling one (${dyn.rotEnergyFraction})`);
    assertClose(Efinal.total, E0, { rel: 1e-11 }, 'K_trans + K_rot + U + Q_heat = E0');
  });

  it('conserves mechanical energy exactly in pure rolling with K_rot/K_trans = beta', () => {
    const cyl = ROLLING_BODIES.find((b) => b.id === 'solid-cylinder')!;
    const dyn = solveRollingDynamics(cyl, highGrip);
    let st = createRollingStates([cyl])[0];
    const E0 = rollingBodyEnergy(st, cyl, highGrip).total;
    let t = 0;
    while (!st.finished && t < 10) {
      st = stepRollingBody(st, dyn, highGrip, t, 0.016);
      t += 0.016;
    }
    const Efinal = rollingBodyEnergy(st, cyl, highGrip);
    assertClose(Efinal.heat, 0, { abs: 1e-12 }, 'zero heat loss in pure rolling');
    assertClose(Efinal.total, E0, { rel: 1e-11 }, 'pure rolling energy conservation');
    assertClose(Efinal.rot / Efinal.trans, cyl.beta, { rel: 1e-11 }, 'K_rot / K_trans = beta');
  });
});

describe('Angular Momentum Conservation (Skater & Coaxial Clutch)', () => {
  it('conserves L = I(r)*omega(r) and matches radial work W = Delta K', () => {
    const params: SkaterParams = {
      baseInertia: 0.4,
      armMass: 1.5,
      initialRadius: 0.9,
      initialOmega: 3.0,
    };
    const rOut = evaluateSkater(params, 0.9);
    const rIn = evaluateSkater(params, 0.25);

    assertClose(rIn.angularMomentum, rOut.angularMomentum, { rel: 1e-12 }, 'L conservation');
    assert.ok(rIn.omega > rOut.omega, 'pulling arms inward speeds up rotation');
    assert.ok(rIn.kineticEnergy > rOut.kineticEnergy, 'kinetic energy increases when pulling inward');

    // Verify W = integral_{r_in}^{r_out} 2*m*omega(r)^2*r dr numerically via midpoint rule
    const N = 2000;
    const dr = (0.9 - 0.25) / N;
    let workIntegral = 0;
    for (let i = 0; i < N; i++) {
      const r = 0.25 + (i + 0.5) * dr;
      const cur = evaluateSkater(params, r);
      workIntegral += 2 * cur.centrifugalForceEach * dr;
    }
    // Midpoint rule error O(dr^2) < 1e-5
    assertClose(rIn.radialWorkDone, workIntegral, { rel: 1e-5 }, 'Delta K equals radial work against centrifugal force');
  });

  it('advances the platform angle exactly while the weights move in at constant speed', () => {
    const params: SkaterParams = { baseInertia: 0.4, armMass: 1.5, initialRadius: 0.9, initialOmega: 3.0 };
    // 0.9 m → 0.25 m at 0.5 m/s takes 1.3 s, then 0.7 s at the final radius
    const one = stepSkater({ r: 0.9, angle: 0 }, params, 0.25, 0.5, 2.0);
    assert.equal(one.r, 0.25);

    // Reference: midpoint quadrature of ω(r(t)) on 200 000 steps (error ~ ω''h²/24 ≈ 1e-12 rel)
    const N = 200_000;
    const h = 2.0 / N;
    let angle = 0;
    for (let i = 0; i < N; i++) {
      const r = Math.max(0.25, 0.9 - 0.5 * (i + 0.5) * h);
      angle += evaluateSkater(params, r).omega * h;
    }
    // The kink where r stops (t = 1.3 s) falls inside one midpoint cell: error ≤ |Δω'| h² ≈ 1e-9 rel
    assertClose(one.angle, angle, { rel: 1e-9 }, 'exact arctangent angle matches quadrature');

    // Splitting the motion into many frames gives the same angle (the step is exact, not O(dt^n))
    let many = { r: 0.9, angle: 0 };
    for (let i = 0; i < 37; i++) many = stepSkater(many, params, 0.25, 0.5, 2.0 / 37);
    assertClose(many.angle, one.angle, { rel: 1e-13 }, 'step composition');
    assertClose(many.r, 0.25, { abs: 1e-15 }, 'weights stop exactly at the target radius');
  });

  it('coaxial clutch conserves L identically and dissipates exact reduced-inertia heat', () => {
    const params: ClutchParams = {
      I1: 0.8,
      I2: 0.4,
      omega1Init: 12.0,
      omega2Init: -3.0,
      frictionTorque: 2.5,
    };
    const pred = predictClutch(params);
    assertClose(pred.omegaFinal, (0.8 * 12 + 0.4 * -3) / 1.2, { rel: 1e-12 }, 'exact final omega');

    const Ired = (params.I1 * params.I2) / (params.I1 + params.I2);
    assertClose(pred.expectedHeat, 0.5 * Ired * 15 * 15, { rel: 1e-12 }, 'exact reduced-inertia heat loss');

    let st = createClutchState(params, true);
    for (let i = 0; i < 400; i++) {
      st = stepClutch(st, params, 0.01);
      const L = params.I1 * st.omega1 + params.I2 * st.omega2;
      assertClose(L, pred.totalL, { rel: 1e-12 }, 'L conserved at every clutch step');
      const K = 0.5 * params.I1 * st.omega1 * st.omega1 + 0.5 * params.I2 * st.omega2 * st.omega2;
      assertClose(K + st.heatDissipated, pred.initialK, { rel: 1e-11 }, 'K + Q conserved at every clutch step');
    }
    assert.equal(st.locked, true, 'clutch locks within 4s');
    assertClose(st.lockedAt! - st.engagedAt!, pred.lockDuration, { rel: 1e-12 }, 'measured lock time = I_red |Δω| / τ');

    // Engaging later, mid-run, times the slip from that moment
    let late = createClutchState(params, false);
    for (let i = 0; i < 70; i++) late = stepClutch(late, params, 0.01);
    late = engageClutch(late);
    for (let i = 0; i < 400; i++) late = stepClutch(late, params, 0.01);
    assertClose(late.engagedAt!, 0.7, { rel: 1e-12 }, 'engaged at t = 0.7 s');
    assertClose(late.lockedAt! - late.engagedAt!, pred.lockDuration, { rel: 1e-12 }, 'lock time after a late engage');
    assertClose(st.omega1, pred.omegaFinal, { rel: 1e-12 }, 'locked omega1');
    assertClose(st.omega2, pred.omegaFinal, { rel: 1e-12 }, 'locked omega2');
    assertClose(st.heatDissipated, pred.expectedHeat, { rel: 1e-11 }, 'total clutch heat dissipated');
  });
});

describe('3D Heavy Symmetric Gyroscope (Exact Euler-Angle RK4)', () => {
  it('holds constant tilt theta and precesses at exact steady root when launched in steady mode', () => {
    const params: GyroParams = {
      mass: 0.8,
      rotorRadius: 0.12,
      pivotLength: 0.18,
      spinOmega: 80,
      tiltDeg: 55,
      launchMode: 'steady',
    };
    const analysis = analyzeGyro(params);
    assert.equal(analysis.canPrecessSteadily, true);
    assert.ok(analysis.exactSteadyPrecession !== null);

    // Exact root satisfies I1 cos(theta0) Omega^2 - L3 Omega + mgl = 0 to machine precision
    const theta0Rad = (params.tiltDeg * Math.PI) / 180;
    const Omega = analysis.exactSteadyPrecession!;
    const L3 = analysis.inertias.I3 * params.spinOmega;
    const residual =
      analysis.inertias.I1 * Math.cos(theta0Rad) * Omega * Omega - L3 * Omega + analysis.inertias.mgl;
    assertClose(residual, 0, { abs: 1e-12 }, 'exact steady precession satisfies quadratic');

    // In the fast-spin limit (4*I1*mgl*cos(theta0) << L3^2), exact root converges to mgl/L3
    const fast = analyzeGyro({ ...params, spinOmega: 250 });
    assertClose(
      fast.exactSteadyPrecession!,
      fast.approxPrecessionRate,
      { rel: 0.015 },
      'fast-spin exact steady precession converges to textbook mgl/L3',
    );

    let st = createGyroState(params);
    const theta0 = st.theta;
    const inertias = gyroInertias(params);
    const E0 = gyroEnergy(st, inertias).total;

    const T = 2.0;
    const steps = 200;
    const dt = T / steps;
    for (let i = 0; i < steps; i++) {
      st = stepGyro(st, params, dt);
    }

    // RK4 with h <= 0.0005s holds steady theta to ~1e-10 rad and E to ~1e-10 rel
    assertClose(st.theta, theta0, { abs: 1e-8 }, 'steady precession tilt stays constant');
    assertClose(st.phi, analysis.exactSteadyPrecession! * T, { rel: 1e-7 }, 'steady precession angle = Omega * t');
    assertClose(gyroEnergy(st, inertias).total, E0, { rel: 1e-9 }, 'steady precession energy conserved');
  });

  it('conserves energy and bounces between exact V_eff turning points when released from rest', () => {
    const params: GyroParams = {
      mass: 0.6,
      rotorRadius: 0.1,
      pivotLength: 0.15,
      spinOmega: 45,
      tiltDeg: 60,
      launchMode: 'rest',
    };
    let st = createGyroState(params);
    const inertias = gyroInertias(params);
    const E0 = gyroEnergy(st, inertias);

    let maxTheta = st.theta;
    let minTheta = st.theta;

    for (let i = 0; i < 300; i++) {
      st = stepGyro(st, params, 0.01);
      if (st.theta > maxTheta) maxTheta = st.theta;
      if (st.theta < minTheta) minTheta = st.theta;
    }

    // Released from rest: must nutate downward (maxTheta > theta0) and rebound back to theta0
    assert.ok(maxTheta > (60 * Math.PI) / 180 + 0.02, 'released top tips downward during nutation');
    assertClose(minTheta, (60 * Math.PI) / 180, { abs: 1e-3 }, 'rebounds cleanly to initial tilt');

    // Total energy conserved to RK4 accuracy (~1e-8 over 3 seconds)
    const Efinal = gyroEnergy(st, inertias);
    assertClose(Efinal.total, E0.total, { rel: 1e-8 }, 'nutating gyroscope energy conserved');

    // At the deepest nutation angle maxTheta, V_eff(maxTheta) matches E_eff
    const vAtBottom = gyroEffectivePotential(maxTheta, st, inertias);
    assertClose(vAtBottom, E0.effectiveTotal, { rel: 5e-3 }, 'bottom turning point matches V_eff = E_eff');

    // Check right-handed torque and L_z consistency in 3D lab vectors
    const vecs = gyroLabVectors(st, inertias, params.pivotLength);
    assertClose(vecs.L[2], st.Lz, { rel: 1e-12 }, '3D lab L_z equals conserved canonical momentum');
    assertBetween(vecs.torque[2], -1e-12, 1e-12, 'gravity torque is strictly horizontal');
  });
});

describe('Exact nutation of the heavy top (cubic turning points, quadrature period)', () => {
  const base: GyroParams = {
    mass: 0.8,
    rotorRadius: 0.12,
    pivotLength: 0.18,
    spinOmega: 80,
    tiltDeg: 55,
    launchMode: 'rest',
  };

  /** Run the RK4 top for 20 s, recording θ extremes, θ maxima (θ̇: + → −) and φ there. */
  function simulate(params: GyroParams) {
    const inertias = gyroInertias(params);
    let st = createGyroState(params);
    const nut = gyroNutation(st, inertias);
    const dt = 0.001;
    let thMin = st.theta;
    let thMax = st.theta;
    let minPhiDot = Infinity;
    let maxPhiDot = -Infinity;
    const tMax: number[] = [];
    const phiMax: number[] = [];
    for (let i = 0; i < 20_000; i++) {
      const prev = st;
      st = stepGyro(st, params, dt);
      thMin = Math.min(thMin, st.theta);
      thMax = Math.max(thMax, st.theta);
      if (prev.thetaDot > 0 && st.thetaDot <= 0) {
        const f = prev.thetaDot / (prev.thetaDot - st.thetaDot);
        tMax.push(prev.t + f * dt);
        phiMax.push(prev.phi + f * (st.phi - prev.phi));
      }
      const phiDot = gyroLabVectors(st, inertias, params.pivotLength).phiDot;
      minPhiDot = Math.min(minPhiDot, phiDot);
      maxPhiDot = Math.max(maxPhiDot, phiDot);
    }
    return { nut, thMin, thMax, minPhiDot, maxPhiDot, tMax, phiMax };
  }

  it('predicts the nutation band, period and mean precession of every launch mode', () => {
    for (const launchMode of ['rest', 'looping', 'wavy'] as GyroLaunchMode[]) {
      const r = simulate({ ...base, launchMode });
      // Sampling θ every 1 ms misses an extremum by at most |θ̈| dt²/8 ≈ 40 · 1e-6 / 8 = 5e-6 rad
      assertClose(r.thMin, r.nut.thetaMin, { abs: 5e-6 }, `${launchMode}: top of the nutation band`);
      assertClose(r.thMax, r.nut.thetaMax, { abs: 5e-6 }, `${launchMode}: bottom of the nutation band`);

      // Period and precession from θ̇ zero crossings over ~40 cycles. Linear interpolation of the
      // crossing errs by ~θ⃛ dt²; the RK4 phase error at h = 0.5 ms is far smaller (seen: 1e-10 rel)
      const n = r.tMax.length - 1;
      assert.ok(n >= 35, `${launchMode}: at least 35 nutation cycles in 20 s (got ${n})`);
      const span = r.tMax[n] - r.tMax[0];
      assertClose(span / n, r.nut.period, { rel: 1e-7 }, `${launchMode}: nutation period`);
      assertClose((r.phiMax[n] - r.phiMax[0]) / span, r.nut.meanPrecessionRate, { rel: 1e-7 }, `${launchMode}: mean precession`);
    }
  });

  it('released, pushed back, or pushed forward, the tip traces cusps, loops or waves', () => {
    const rest = simulate({ ...base, launchMode: 'rest' });
    const loops = simulate({ ...base, launchMode: 'looping' });
    const waves = simulate({ ...base, launchMode: 'wavy' });
    // Cusps: φ̇ = (Lz − L3 cos θ)/(I1 sin²θ) is exactly 0 at the release tilt and positive below it
    assertBetween(rest.minPhiDot, 0, 1e-6, 'cusps: precession stops momentarily at the top');
    assert.ok(loops.minPhiDot < -1, `loops: precession reverses at the top (min φ̇ = ${loops.minPhiDot})`);
    assert.ok(waves.minPhiDot > 1, `waves: precession never stops (min φ̇ = ${waves.minPhiDot})`);
    // Each starts at the top of its band (θ̇ = 0 and the top falls first)
    for (const r of [rest, loops, waves]) assertClose(r.nut.thetaMin, (55 * Math.PI) / 180, { abs: 1e-12 }, 'released at the top');
  });

  it('holds a zero-width band at the steady precession root', () => {
    const params: GyroParams = { ...base, launchMode: 'steady' };
    const nut = gyroNutation(createGyroState(params), gyroInertias(params));
    const steady = analyzeGyro(params).exactSteadyPrecession!;
    // A double root of the cubic is only resolved to ~√ε relative: about 1e-8 rad here
    assert.ok(nut.thetaMax - nut.thetaMin < 2e-8, `band width ${nut.thetaMax - nut.thetaMin}`);
    assertClose(nut.meanPrecessionRate, steady, { rel: 1e-7 }, 'mean precession = steady root');
  });

  it('stays accurate when a slow top swings to within 1° of hanging straight down', () => {
    // Pushed backward from 10° with little spin, the axis dips to 179.09°, where φ̇ ∝ 1/sin²θ is
    // ~4000× its usual size. (A guard that reflected θ at π − 0.02 once broke energy by 37 % here.)
    const params: GyroParams = { mass: 2, rotorRadius: 0.05, pivotLength: 0.3, spinOmega: 60, tiltDeg: 10, launchMode: 'looping' };
    const inertias = gyroInertias(params);
    let st = createGyroState(params);
    const E0 = gyroEnergy(st, inertias).effectiveTotal;
    const nut = gyroNutation(st, inertias);
    assert.ok(Math.PI - nut.thetaMax < 0.02, `band reaches within 0.02 rad of the pole (${Math.PI - nut.thetaMax})`);
    let thMax = 0;
    for (let i = 0; i < 30 * 60; i++) {
      st = stepGyro(st, params, 1 / 60);
      thMax = Math.max(thMax, st.theta);
    }
    // ~52 near-pole passes in 30 s; each costs ~1e-7 of energy with 0.02 rad azimuth steps (seen: 5e-6)
    assertClose(gyroEnergy(st, inertias).effectiveTotal, E0, { abs: 5e-5 * (Math.abs(E0) + inertias.mgl) }, 'energy after 30 s');
    // Sampled every 1/60 s, the deepest point is missed by ≤ |θ̈| dt²/8 ≈ 2e-4 rad here (seen: 1.5e-4)
    assertClose(thMax, nut.thetaMax, { abs: 3e-4 }, 'deepest dip matches the cubic root');
  });

  it('approaches the fast-top limits as 1/ω_s²', () => {
    const errs = [200, 400, 800].map((spinOmega) => {
      const params: GyroParams = { ...base, spinOmega };
      const inertias = gyroInertias(params);
      const nut = gyroNutation(createGyroState(params), inertias);
      const L3 = inertias.I3 * spinOmega;
      const theta0 = (55 * Math.PI) / 180;
      return {
        period: nut.period / nut.fastTopPeriod - 1,
        precession: nut.meanPrecessionRate / analyzeGyro(params).approxPrecessionRate - 1,
        // Fast top released from rest dips by 2 mgl I1 sin θ0 / L3²
        dip: (nut.thetaMax - nut.thetaMin) / ((2 * inertias.mgl * inertias.I1 * Math.sin(theta0)) / (L3 * L3)) - 1,
      };
    });
    for (let i = 1; i < errs.length; i++) {
      // Doubling the spin quarters the leading 1/ω² correction (next order makes it 3.8–4.0)
      assertBetween(errs[i - 1].period / errs[i].period, 3.7, 4.1, 'nutation period → 2π I1 / L3');
      assertBetween(errs[i - 1].precession / errs[i].precession, 3.7, 4.1, 'mean precession → mgl / L3');
    }
    assert.ok(errs[2].period > 0 && errs[2].period < 3e-3, 'period within 0.3 % of 2π I1/L3 at 800 rad/s');
    assertBetween(errs[2].dip, 0, 5e-3, 'dip within 0.5 % of 2 mgl I1 sin θ / L3² at 800 rad/s');
  });
});
