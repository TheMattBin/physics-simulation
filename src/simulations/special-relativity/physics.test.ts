import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  ONE_G_LY_PER_YR2,
  buildTwinProfile,
  computeMuonTheory,
  computeTwinLightSignals,
  einsteinVelocityAdd,
  gammaFromBeta,
  invariantIntervalSq,
  inverseLorentzBoost,
  lorentzBoost,
  sampleTwinTrajectory,
  solveBarnPole,
  type TwinConfig,
} from './physics.ts';

const TWIN: TwinConfig = { distanceLy: 4, betaMax: 0.8, mode: 'instant', properAccelLyYr2: 1.5 * ONE_G_LY_PER_YR2, pulsePeriodYr: 1 };

test('Lorentz boosts preserve the interval, invert, and compose by velocity addition', () => {
  const a = { x: 0.3, ct: -1.2 };
  const b = { x: 2.9, ct: 4.4 };
  for (const beta of [-0.9, -0.3, 0.5, 0.97]) {
    const ds2 = invariantIntervalSq(a, b);
    assertClose(invariantIntervalSq(lorentzBoost(a, beta), lorentzBoost(b, beta)), ds2, { abs: 1e-12 }, `Δs² at β=${beta}`);
    const back = inverseLorentzBoost(lorentzBoost(b, beta), beta);
    assertClose(back.x, b.x, { abs: 1e-12 }, 'x after boost and inverse');
    assertClose(back.ct, b.ct, { abs: 1e-12 }, 'ct after boost and inverse');
  }
  const twice = lorentzBoost(lorentzBoost(b, 0.6), 0.7);
  const once = lorentzBoost(b, einsteinVelocityAdd(0.6, 0.7));
  assertClose(twice.x, once.x, { abs: 1e-12 }, 'composed boost x');
  assertClose(twice.ct, once.ct, { abs: 1e-12 }, 'composed boost ct');
  assert.ok(einsteinVelocityAdd(0.9, 0.9) < 1);
});

test('twin paradox at 0.8c to 4 ly: Earth ages 10 years, the traveller 6', () => {
  const prof = buildTwinProfile(TWIN);
  assertClose(prof.totalCoordTime, 10, { abs: 1e-12 }, 'Earth time');
  assertClose(prof.totalTwinProperTime, 6, { abs: 1e-12 }, 'traveller time');
  const signals = computeTwinLightSignals(prof);
  const fromEarth = signals.filter((s) => s.sender === 'A');
  const fromShip = signals.filter((s) => s.sender === 'B');
  assert.equal(fromEarth.length, 10);
  assert.equal(fromShip.length, 6);
  // Doppler factor 3: the ship's first three yearly flashes arrive every 3 years, the rest every 1/3 year
  assert.deepEqual(fromShip.map((s) => +s.receiveEvent.ct.toFixed(9)), [3, 6, 9, 9.333333333, 9.666666667, 10]);
  assert.equal(fromEarth.filter((s) => s.receiveEvent.ct <= prof.tHalf + 1e-9).length, 1, 'one Earth flash seen on the way out');
});

test('smooth Rindler turnaround: proper time is ∫dt/γ and the twin comes home at rest', () => {
  const prof = buildTwinProfile({ ...TWIN, mode: 'smooth' });
  const n = 20000;
  const dt = prof.totalCoordTime / n;
  let tau = 0;
  for (let i = 0; i < n; i++) {
    const s = sampleTwinTrajectory(prof, (i + 0.5) * dt);
    tau += dt * Math.sqrt(1 - s.beta * s.beta);
  }
  assertClose(tau, prof.totalTwinProperTime, { rel: 1e-6 }, '∫ dt / γ');
  const end = sampleTwinTrajectory(prof, prof.totalCoordTime);
  assertClose(end.x, 0, { abs: 1e-9 }, 'home');
  assertClose(end.tauB, prof.totalTwinProperTime, { rel: 1e-9 }, 'traveller clock at reunion');
  // hyperbolic motion: rapidity grows linearly in proper time, β = tanh(ατ)
  const mid = sampleTwinTrajectory(prof, 0.5 * prof.tAcc);
  assertClose(Math.atanh(mid.beta), TWIN.properAccelLyYr2 * mid.tauB, { rel: 1e-6 }, 'rapidity = ατ');
});

test('barn and pole: each frame sees the other contracted, and the doors close γβL apart', () => {
  const sol = solveBarnPole({ barnRestLengthM: 10, poleRestLengthM: 16, beta: 0.8, activeFrame: 'primary' });
  const g = gammaFromBeta(0.8);
  assertClose(sol.poleLenInS, 16 / g, { rel: 1e-12 }, 'pole in barn frame');
  assertClose(sol.barnLenInSPrime, 10 / g, { rel: 1e-12 }, 'barn in pole frame');
  assertClose(sol.betaFitThreshold, Math.sqrt(1 - (10 / 16) ** 2), { rel: 1e-12 }, 'speed needed to fit');
  assert.equal(sol.fitsWithoutCollision, true);
  assertClose(sol.doorTimeGapSPrimeM, g * 0.8 * 10, { rel: 1e-12 }, 'c Δt′ between doors');
});

test('cosmic-ray muons: both frames give the same survival, e^(−H/γβcτ₀)', () => {
  const th = computeMuonTheory({ altitudeKm: 15, beta: 0.995, activeFrame: 'primary' });
  assertClose(th.survivalSR, Math.exp(-15 / (th.gamma * 0.995 * 0.299792458 * 2.1969811)), { rel: 1e-12 }, 'survival');
  assertClose(th.contractedAtmosphereKm / th.speedKmPerUs, th.muonProperTransitUs, { rel: 1e-12 }, 'muon-frame transit');
  assert.ok(th.survivalSR > 0.1 && th.survivalNewton < 1e-9, `SR ${th.survivalSR}, Newton ${th.survivalNewton}`);
});
