import { rk4Step } from '../../engine/integrators.ts';
import { clamp } from '../../engine/math.ts';

export const G = 9.81;

// ============================================================================
// Mode 1: Rolling Race on an Incline (Pure Rolling vs. Rolling with Slipping)
// ============================================================================

export type BodyShapeId = 'block' | 'solid-sphere' | 'solid-cylinder' | 'hollow-sphere' | 'hollow-hoop';

export interface RollingBodySpec {
  id: BodyShapeId;
  label: string;
  shortLabel: string;
  /** Dimensionless shape factor beta = I / (m R^2); 0 for frictionless sliding block */
  beta: number;
  formula: string;
  color: string;
}

export const ROLLING_BODIES: readonly RollingBodySpec[] = [
  {
    id: 'block',
    label: 'Frictionless Block',
    shortLabel: 'Block (β=0)',
    beta: 0,
    formula: 'slides (μ = 0)',
    color: '#94a3b8',
  },
  {
    id: 'solid-sphere',
    label: 'Solid Sphere',
    shortLabel: 'Solid Sphere',
    beta: 2 / 5,
    formula: 'I = 2/5 mR²',
    color: '#38bdf8',
  },
  {
    id: 'solid-cylinder',
    label: 'Solid Cylinder',
    shortLabel: 'Cylinder',
    beta: 1 / 2,
    formula: 'I = 1/2 mR²',
    color: '#34d399',
  },
  {
    id: 'hollow-sphere',
    label: 'Hollow Sphere',
    shortLabel: 'Hollow Sphere',
    beta: 2 / 3,
    formula: 'I = 2/3 mR²',
    color: '#f59e0b',
  },
  {
    id: 'hollow-hoop',
    label: 'Hollow Hoop',
    shortLabel: 'Hoop',
    beta: 1,
    formula: 'I = mR²',
    color: '#fb7185',
  },
];

export interface RollingParams {
  /** Incline angle in degrees [5, 65] */
  angleDeg: number;
  /** Static friction coefficient mu_s [0, 1.2] */
  muS: number;
  /** Kinetic friction coefficient mu_k [0, muS] */
  muK: number;
  /** Ramp length in meters */
  rampLength: number;
  /** Reference body mass in kg (cancels for acceleration, scales energy/forces) */
  mass: number;
  /** Reference body radius in meters (cancels for acceleration, scales omega) */
  radius: number;
}

export interface RollingBodyDynamics {
  spec: RollingBodySpec;
  /** True when mu_s is insufficient for pure rolling */
  slipping: boolean;
  /** Minimum static friction required for pure rolling */
  muSRequired: number;
  /** Critical angle (deg) where slipping begins for this mu_s */
  criticalAngleDeg: number;
  /** Linear acceleration down the incline (m/s^2) */
  accel: number;
  /** Angular acceleration (rad/s^2) */
  alpha: number;
  /** Friction force acting up the ramp (N) */
  frictionForce: number;
  /** Normal force (N) */
  normalForce: number;
  /** Exact time to travel rampLength from rest (s) */
  finishTime: number;
  /** Final translational speed at bottom (m/s) */
  finishSpeed: number;
  /** Translational share of the kinetic energy (constant through a race started from rest) */
  transEnergyFraction: number;
  /** Rotational share of the kinetic energy: β/(1+β) rolling, β(Rα)²/(a² + β(Rα)²) slipping */
  rotEnergyFraction: number;
}

export interface RollingBodyState {
  id: BodyShapeId;
  /** Distance traveled down ramp (m) */
  s: number;
  /** Linear speed down ramp (m/s) */
  v: number;
  /** Rotation angle (rad) */
  phi: number;
  /** Angular velocity (rad/s) */
  omega: number;
  /** Cumulative thermal energy dissipated by slip friction (J) */
  heatLoss: number;
  /** Finished flag and exact recorded finish time */
  finished: boolean;
  finishTime: number | null;
}

/** Minimum static friction required to roll without slipping on incline angleRad */
export function requiredStaticFriction(beta: number, angleRad: number): number {
  if (beta <= 0) return 0;
  return (beta / (1 + beta)) * Math.tan(angleRad);
}

/** Critical incline angle (radians) above which pure rolling breaks down */
export function criticalSlipAngle(beta: number, muS: number): number {
  if (beta <= 0) return Math.PI / 2;
  return Math.atan(((1 + beta) / beta) * Math.max(0, muS));
}

export function solveRollingDynamics(spec: RollingBodySpec, params: RollingParams): RollingBodyDynamics {
  const theta = (clamp(params.angleDeg, 1, 85) * Math.PI) / 180;
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const muS = Math.max(0, params.muS);
  const muK = clamp(params.muK, 0, muS);
  const m = Math.max(0.05, params.mass);
  const R = Math.max(0.02, params.radius);
  const L = Math.max(0.5, params.rampLength);

  const normalForce = m * G * cosT;

  // Frictionless reference block: pure translation, zero friction
  if (spec.beta <= 0) {
    const accel = G * sinT;
    const finishTime = Math.sqrt((2 * L) / accel);
    return {
      spec,
      slipping: false,
      muSRequired: 0,
      criticalAngleDeg: 90,
      accel,
      alpha: 0,
      frictionForce: 0,
      normalForce,
      finishTime,
      finishSpeed: accel * finishTime,
      transEnergyFraction: 1,
      rotEnergyFraction: 0,
    };
  }

  const muSReq = requiredStaticFriction(spec.beta, theta);
  const critDeg = (criticalSlipAngle(spec.beta, muS) * 180) / Math.PI;
  const slipping = muS + 1e-12 < muSReq;

  let accel: number;
  let alpha: number;
  let frictionForce: number;

  if (!slipping) {
    accel = (G * sinT) / (1 + spec.beta);
    alpha = accel / R;
    frictionForce = m * G * sinT * (spec.beta / (1 + spec.beta));
  } else {
    // Rolling with kinetic slipping: f_k = mu_k m g cos(theta)
    frictionForce = muK * normalForce;
    accel = Math.max(0, G * (sinT - muK * cosT));
    alpha = (frictionForce * R) / (spec.beta * m * R * R);
  }

  const finishTime = accel > 1e-9 ? Math.sqrt((2 * L) / accel) : Infinity;
  const finishSpeed = Number.isFinite(finishTime) ? accel * finishTime : 0;

  return {
    spec,
    slipping,
    muSRequired: muSReq,
    criticalAngleDeg: critDeg,
    accel,
    alpha,
    frictionForce,
    normalForce,
    finishTime,
    finishSpeed,
    // From rest v = a t and Rω = Rα t, so K_rot/K = β(Rα)² / (a² + β(Rα)²) for the whole race;
    // rolling (Rα = a) this is β/(1+β), slipping (Rα < a) it is less
    ...kineticShares(spec.beta, accel, alpha * R),
  };
}

function kineticShares(beta: number, a: number, rAlpha: number) {
  const rot = beta * rAlpha * rAlpha;
  const total = a * a + rot;
  if (total <= 0) return { transEnergyFraction: 1 / (1 + beta), rotEnergyFraction: beta / (1 + beta) };
  return { transEnergyFraction: (a * a) / total, rotEnergyFraction: rot / total };
}

export function createRollingStates(specs: readonly RollingBodySpec[] = ROLLING_BODIES): RollingBodyState[] {
  return specs.map((s) => ({
    id: s.id,
    s: 0,
    v: 0,
    phi: 0,
    omega: 0,
    heatLoss: 0,
    finished: false,
    finishTime: null,
  }));
}

/** Exact constant-acceleration step for a rolling/slipping body on the incline */
export function stepRollingBody(
  state: RollingBodyState,
  dyn: RollingBodyDynamics,
  params: RollingParams,
  tBefore: number,
  dt: number,
): RollingBodyState {
  if (state.finished || dt <= 0 || dyn.accel <= 1e-12) return state;

  const L = Math.max(0.5, params.rampLength);
  const rem = L - state.s;
  // Exact time to reach L under constant accel: 0.5*a*tau^2 + v*tau - rem = 0
  const disc = state.v * state.v + 2 * dyn.accel * rem;
  const tauFinish = (-state.v + Math.sqrt(Math.max(0, disc))) / dyn.accel;

  const stepDt = Math.min(dt, tauFinish);
  const reachedFinish = tauFinish <= dt + 1e-12;

  const sNext = reachedFinish ? L : state.s + state.v * stepDt + 0.5 * dyn.accel * stepDt * stepDt;
  const vNext = state.v + dyn.accel * stepDt;
  const phiNext = state.phi + state.omega * stepDt + 0.5 * dyn.alpha * stepDt * stepDt;
  const omegaNext = state.omega + dyn.alpha * stepDt;

  // Exact work dissipated by kinetic friction during slip:
  // P(tau) = f_k * (v(tau) - R*omega(tau)) = f_k * [(v0 - R*w0) + (a - R*alpha)*tau]
  let heatGain = 0;
  if (dyn.slipping && dyn.frictionForce > 0) {
    const R = Math.max(0.02, params.radius);
    const vSlip0 = Math.max(0, state.v - R * state.omega);
    const aSlip = Math.max(0, dyn.accel - R * dyn.alpha);
    heatGain = dyn.frictionForce * (vSlip0 * stepDt + 0.5 * aSlip * stepDt * stepDt);
  }

  return {
    id: state.id,
    s: sNext,
    v: vNext,
    phi: phiNext,
    omega: omegaNext,
    heatLoss: state.heatLoss + heatGain,
    finished: reachedFinish,
    finishTime: reachedFinish ? tBefore + stepDt : null,
  };
}

export function rollingBodyEnergy(
  state: RollingBodyState,
  spec: RollingBodySpec,
  params: RollingParams,
): { trans: number; rot: number; pot: number; heat: number; total: number } {
  const theta = (clamp(params.angleDeg, 1, 85) * Math.PI) / 180;
  const m = Math.max(0.05, params.mass);
  const R = Math.max(0.02, params.radius);
  const L = Math.max(0.5, params.rampLength);

  const I = spec.beta * m * R * R;
  const trans = 0.5 * m * state.v * state.v;
  const rot = 0.5 * I * state.omega * state.omega;
  const height = Math.max(0, L - state.s) * Math.sin(theta);
  const pot = m * G * height;
  const heat = state.heatLoss;
  return { trans, rot, pot, heat, total: trans + rot + pot + heat };
}

// ============================================================================
// Mode 2: Angular Momentum Conservation (Skater Platform & Coaxial Clutch)
// ============================================================================

export interface SkaterParams {
  /** Base platform moment of inertia I0 (kg m^2) */
  baseInertia: number;
  /** Mass of EACH sliding weight (kg) — two symmetric weights */
  armMass: number;
  /** Initial radius r0 (m) */
  initialRadius: number;
  /** Initial angular velocity omega0 (rad/s) */
  initialOmega: number;
}

export interface SkaterReadout {
  radius: number;
  inertia: number;
  angularMomentum: number;
  omega: number;
  kineticEnergy: number;
  initialKineticEnergy: number;
  radialWorkDone: number;
  centrifugalForceEach: number;
}

export function skaterInertia(params: SkaterParams, radius: number): number {
  const r = Math.max(0.05, radius);
  return Math.max(0.05, params.baseInertia) + 2 * Math.max(0, params.armMass) * r * r;
}

export function evaluateSkater(params: SkaterParams, radius: number): SkaterReadout {
  const r0 = Math.max(0.05, params.initialRadius);
  const r = Math.max(0.05, radius);
  const I0 = skaterInertia(params, r0);
  const I = skaterInertia(params, r);
  const L = I0 * params.initialOmega;
  const omega = L / I;
  const K0 = 0.5 * I0 * params.initialOmega * params.initialOmega;
  const K = (L * L) / (2 * I);
  return {
    radius: r,
    inertia: I,
    angularMomentum: L,
    omega,
    kineticEnergy: K,
    initialKineticEnergy: K0,
    radialWorkDone: K - K0,
    centrifugalForceEach: Math.max(0, params.armMass) * omega * omega * r,
  };
}

export interface SkaterState {
  /** Current radius of the two weights (m) */
  r: number;
  /** Platform rotation angle (rad) */
  angle: number;
}

/**
 * Move the weights toward rTarget at a steady radial speed, and advance the platform angle
 * exactly: while r(t) changes linearly, ∫ ω dt = (L / ṙ) ∫ dr / (I₀ + 2m r²), an arctangent.
 */
export function stepSkater(
  state: SkaterState,
  params: SkaterParams,
  rTarget: number,
  radialSpeed: number,
  dt: number,
): SkaterState {
  if (dt <= 0) return state;
  const I0 = Math.max(0.05, params.baseInertia);
  const m = Math.max(0, params.armMass);
  const L = skaterInertia(params, params.initialRadius) * params.initialOmega;
  const r = Math.max(0.05, state.r);
  const target = Math.max(0.05, rTarget);
  const v = Math.max(1e-6, radialSpeed);

  const gap = target - r;
  const tau = Math.min(dt, Math.abs(gap) / v);
  const rNext = tau < dt ? target : r + Math.sign(gap) * v * tau;

  let dAngle = 0;
  if (tau > 0 && Math.abs(rNext - r) > 0) {
    if (m > 1e-9) {
      const c = Math.sqrt((2 * m) / I0);
      dAngle = (L / (Math.sign(gap) * v * Math.sqrt(2 * m * I0))) * (Math.atan(rNext * c) - Math.atan(r * c));
    } else {
      dAngle = (L / I0) * tau;
    }
  }
  dAngle += (L / skaterInertia(params, rNext)) * (dt - tau);
  return { r: rNext, angle: state.angle + dAngle };
}

export interface ClutchParams {
  /** Lower flywheel moment of inertia I1 (kg m^2) */
  I1: number;
  /** Upper flywheel moment of inertia I2 (kg m^2) */
  I2: number;
  /** Initial angular velocity of lower flywheel (rad/s) */
  omega1Init: number;
  /** Initial angular velocity of upper flywheel (rad/s) */
  omega2Init: number;
  /** Constant kinetic friction torque when clutch engaged (N m) */
  frictionTorque: number;
}

export interface ClutchState {
  t: number;
  engaged: boolean;
  locked: boolean;
  /** Time the clutch was engaged, and the time it locked (null until then) */
  engagedAt: number | null;
  lockedAt: number | null;
  omega1: number;
  omega2: number;
  phi1: number;
  phi2: number;
  heatDissipated: number;
}

export interface ClutchExactPrediction {
  totalL: number;
  omegaFinal: number;
  initialK: number;
  finalK: number;
  expectedHeat: number;
  lockDuration: number;
}

export function predictClutch(params: ClutchParams): ClutchExactPrediction {
  const I1 = Math.max(0.05, params.I1);
  const I2 = Math.max(0.05, params.I2);
  const w1 = params.omega1Init;
  const w2 = params.omega2Init;
  const tau = Math.max(0.05, params.frictionTorque);

  const totalL = I1 * w1 + I2 * w2;
  const omegaFinal = totalL / (I1 + I2);
  const initialK = 0.5 * I1 * w1 * w1 + 0.5 * I2 * w2 * w2;
  const finalK = 0.5 * (I1 + I2) * omegaFinal * omegaFinal;
  const expectedHeat = Math.max(0, initialK - finalK);
  const Ired = (I1 * I2) / (I1 + I2);
  const lockDuration = (Math.abs(w1 - w2) * Ired) / tau;

  return { totalL, omegaFinal, initialK, finalK, expectedHeat, lockDuration };
}

export function createClutchState(params: ClutchParams, engaged = false): ClutchState {
  const locked = engaged && Math.abs(params.omega1Init - params.omega2Init) < 1e-12;
  return {
    t: 0,
    engaged,
    locked,
    engagedAt: engaged ? 0 : null,
    lockedAt: locked ? 0 : null,
    omega1: params.omega1Init,
    omega2: params.omega2Init,
    phi1: 0,
    phi2: 0,
    heatDissipated: 0,
  };
}

/** Press the clutch together at the state's current time */
export function engageClutch(state: ClutchState): ClutchState {
  if (state.engaged) return state;
  const locked = Math.abs(state.omega1 - state.omega2) < 1e-12;
  return { ...state, engaged: true, locked, engagedAt: state.t, lockedAt: locked ? state.t : null };
}

/** Exact piecewise-analytic time step for the coaxial friction clutch */
export function stepClutch(state: ClutchState, params: ClutchParams, dt: number): ClutchState {
  if (dt <= 0) return state;
  const I1 = Math.max(0.05, params.I1);
  const I2 = Math.max(0.05, params.I2);
  const tau = Math.max(0.05, params.frictionTorque);

  if (!state.engaged || state.locked) {
    return {
      ...state,
      t: state.t + dt,
      phi1: state.phi1 + state.omega1 * dt,
      phi2: state.phi2 + state.omega2 * dt,
    };
  }

  const dw = state.omega1 - state.omega2;
  const sign = dw >= 0 ? 1 : -1;
  const alpha1 = (-sign * tau) / I1;
  const alpha2 = (sign * tau) / I2;
  const relativeDecel = tau * (1 / I1 + 1 / I2);
  const timeToLock = Math.abs(dw) / relativeDecel;

  if (dt < timeToLock) {
    const w1Next = state.omega1 + alpha1 * dt;
    const w2Next = state.omega2 + alpha2 * dt;
    const phi1Next = state.phi1 + state.omega1 * dt + 0.5 * alpha1 * dt * dt;
    const phi2Next = state.phi2 + state.omega2 * dt + 0.5 * alpha2 * dt * dt;
    // Exact thermal work = integral of tau * |w1(t) - w2(t)| dt
    const avgSlip = 0.5 * (Math.abs(dw) + Math.abs(w1Next - w2Next));
    const heat = tau * avgSlip * dt;
    return {
      ...state,
      t: state.t + dt,
      omega1: w1Next,
      omega2: w2Next,
      phi1: phi1Next,
      phi2: phi2Next,
      heatDissipated: state.heatDissipated + heat,
    };
  }

  // Locks during this step! Advance to lock, then coast together for remainder
  const rem = dt - timeToLock;
  const wFinal = (I1 * state.omega1 + I2 * state.omega2) / (I1 + I2);
  const phi1Lock = state.phi1 + state.omega1 * timeToLock + 0.5 * alpha1 * timeToLock * timeToLock;
  const phi2Lock = state.phi2 + state.omega2 * timeToLock + 0.5 * alpha2 * timeToLock * timeToLock;
  const heatToLock = 0.5 * tau * Math.abs(dw) * timeToLock;

  return {
    ...state,
    t: state.t + dt,
    locked: true,
    lockedAt: state.t + timeToLock,
    omega1: wFinal,
    omega2: wFinal,
    phi1: phi1Lock + wFinal * rem,
    phi2: phi2Lock + wFinal * rem,
    heatDissipated: state.heatDissipated + heatToLock,
  };
}

// ============================================================================
// Mode 3: 3D Heavy Symmetric Gyroscope (Exact Euler-Angle RK4 Solver)
// ============================================================================

/**
 * Smallest sin θ (and distance from a pole, rad) the top's Euler-angle formulas allow. A slow top can
 * legitimately swing to within ~0.01 rad of hanging straight down, so this guard must sit far closer.
 */
const POLE_EPS = 1e-7;

/**
 * Launch conditions for the three textbook tip traces plus steady precession:
 * 'rest' (cusps), 'looping' (pushed backward), 'wavy' (pushed forward, slower than steady), 'steady'.
 */
export type GyroLaunchMode = 'rest' | 'steady' | 'looping' | 'wavy';

export interface GyroParams {
  /** Rotor mass (kg) */
  mass: number;
  /** Rotor radius (m) */
  rotorRadius: number;
  /** Pivot-to-center-of-mass axle length l (m) */
  pivotLength: number;
  /** Spin angular speed omega_s along symmetry axis (rad/s) */
  spinOmega: number;
  /** Initial tilt angle from vertical +z in degrees (clamped to [10, 140]; the lab's slider spans 10–130) */
  tiltDeg: number;
  /** Launch condition */
  launchMode: GyroLaunchMode;
}

export interface GyroInertias {
  /** Spin-axis moment of inertia I3 = 0.5 m R^2 (solid flywheel) */
  I3: number;
  /** Transverse moment about pivot I1 = I2 = 0.25 m R^2 + m l^2 */
  I1: number;
  /** Gravity torque coefficient Mgl */
  mgl: number;
}

export interface GyroState {
  t: number;
  /** Precession azimuth phi (rad) */
  phi: number;
  /** Nutation tilt theta from +z (rad) */
  theta: number;
  /** Nutation velocity dtheta/dt (rad/s) */
  thetaDot: number;
  /** Rotor spin angle psi (rad) */
  psi: number;
  /** Conserved spin angular momentum L3 = I3 * omega_s (kg m^2 / s) */
  L3: number;
  /** Conserved vertical angular momentum Lz = I1*phiDot*sin^2(theta) + L3*cos(theta) */
  Lz: number;
}

export interface GyroAnalysis {
  inertias: GyroInertias;
  /** Fast-spin textbook precession rate Omega_approx = mgl / L3 (rad/s) */
  approxPrecessionRate: number;
  /** Exact slow steady precession root (null if spin below critical threshold) */
  exactSteadyPrecession: number | null;
  /** Minimum spin speed for steady precession at this tilt */
  criticalSpinOmega: number;
  /** Whether steady precession is physically possible at current spinOmega */
  canPrecessSteadily: boolean;
  /** Fast-spin nutation frequency omega_nut = L3 / I1 (rad/s) */
  nutationFreq: number;
}

export function gyroInertias(params: GyroParams): GyroInertias {
  const m = Math.max(0.05, params.mass);
  const R = Math.max(0.03, params.rotorRadius);
  const l = Math.max(0.03, params.pivotLength);
  const I3 = 0.5 * m * R * R;
  const I1 = 0.25 * m * R * R + m * l * l;
  return { I3, I1, mgl: m * G * l };
}

export function analyzeGyro(params: GyroParams): GyroAnalysis {
  const inertias = gyroInertias(params);
  const theta0 = (clamp(params.tiltDeg, 10, 140) * Math.PI) / 180;
  const cos0 = Math.cos(theta0);
  const L3 = inertias.I3 * params.spinOmega;

  const approxPrecessionRate = Math.abs(L3) > 1e-9 ? inertias.mgl / L3 : 0;
  const nutationFreq = Math.abs(L3) / inertias.I1;

  // Steady precession quadratic: I1 * cos(theta0) * Omega^2 - L3 * Omega + mgl = 0
  const critDiscTerm = 4 * inertias.I1 * inertias.mgl * cos0;
  const criticalSpinOmega =
    critDiscTerm > 0 ? Math.sqrt(critDiscTerm) / inertias.I3 : 0;

  let exactSteadyPrecession: number | null = null;
  if (Math.abs(cos0) < 1e-8) {
    exactSteadyPrecession = Math.abs(L3) > 1e-9 ? inertias.mgl / L3 : null;
  } else {
    const disc = L3 * L3 - critDiscTerm;
    if (disc >= 0 && Math.abs(L3) > 1e-9) {
      // Numerically stable slow root: 2*mgl / (L3 + sgn(L3)*sqrt(disc))
      const sgn = L3 >= 0 ? 1 : -1;
      exactSteadyPrecession = (2 * inertias.mgl) / (L3 + sgn * Math.sqrt(disc));
    }
  }

  return {
    inertias,
    approxPrecessionRate,
    exactSteadyPrecession,
    criticalSpinOmega,
    canPrecessSteadily: exactSteadyPrecession !== null,
    nutationFreq,
  };
}

export function createGyroState(params: GyroParams): GyroState {
  const analysis = analyzeGyro(params);
  const { I1, I3 } = analysis.inertias;
  const theta0 = (clamp(params.tiltDeg, 10, 140) * Math.PI) / 180;
  const L3 = I3 * params.spinOmega;

  let phiDot0 = 0;
  if (params.launchMode === 'steady') {
    phiDot0 = analysis.exactSteadyPrecession ?? analysis.approxPrecessionRate;
  } else if (params.launchMode === 'looping') {
    // Initial backward push produces classic looping rosette nutation
    phiDot0 = -1.2 * analysis.approxPrecessionRate;
  } else if (params.launchMode === 'wavy') {
    // A forward push slower than steady precession: the axis dips but never stops precessing
    phiDot0 = 0.5 * (analysis.exactSteadyPrecession ?? analysis.approxPrecessionRate);
  }

  const sin0 = Math.sin(theta0);
  const Lz = I1 * phiDot0 * sin0 * sin0 + L3 * Math.cos(theta0);

  return {
    t: 0,
    phi: 0,
    theta: theta0,
    thetaDot: 0,
    psi: 0,
    L3,
    Lz,
  };
}

export function gyroPhiDot(theta: number, L3: number, Lz: number, I1: number): number {
  const sinT = Math.max(POLE_EPS, Math.sin(theta));
  return (Lz - L3 * Math.cos(theta)) / (I1 * sinT * sinT);
}

/** Effective nutation potential V_eff(theta) (Joules), excluding constant spin energy L3^2/(2 I3) */
export function gyroEffectivePotential(
  theta: number,
  state: Pick<GyroState, 'L3' | 'Lz'>,
  inertias: GyroInertias,
): number {
  const sinT = Math.max(POLE_EPS, Math.sin(theta));
  const num = state.Lz - state.L3 * Math.cos(theta);
  return (num * num) / (2 * inertias.I1 * sinT * sinT) + inertias.mgl * Math.cos(theta);
}

export function gyroEnergy(
  state: GyroState,
  inertias: GyroInertias,
): {
  spinK: number;
  nutationK: number;
  precessionK: number;
  potential: number;
  effectiveTotal: number;
  total: number;
} {
  const sinT = Math.max(POLE_EPS, Math.sin(state.theta));
  const phiDot = gyroPhiDot(state.theta, state.L3, state.Lz, inertias.I1);
  const spinK = (state.L3 * state.L3) / (2 * inertias.I3);
  const nutationK = 0.5 * inertias.I1 * state.thetaDot * state.thetaDot;
  const precessionK = 0.5 * inertias.I1 * phiDot * phiDot * sinT * sinT;
  const potential = inertias.mgl * Math.cos(state.theta);
  const effectiveTotal = nutationK + precessionK + potential;
  return {
    spinK,
    nutationK,
    precessionK,
    potential,
    effectiveTotal,
    total: spinK + effectiveTotal,
  };
}

/** 3D vectors in lab frame (+z up) for visualization and verification */
export function gyroLabVectors(
  state: GyroState,
  inertias: GyroInertias,
  pivotLength: number,
): {
  axis: [number, number, number];
  cmPos: [number, number, number];
  L: [number, number, number];
  torque: [number, number, number];
  phiDot: number;
} {
  const sinT = Math.sin(state.theta);
  const cosT = Math.cos(state.theta);
  const sinP = Math.sin(state.phi);
  const cosP = Math.cos(state.phi);

  // Right-handed spherical basis (e_r x e_theta = e_phi)
  const er: [number, number, number] = [sinT * cosP, sinT * sinP, cosT];
  const et: [number, number, number] = [cosT * cosP, cosT * sinP, -sinT];
  const ep: [number, number, number] = [-sinP, cosP, 0];

  const phiDot = gyroPhiDot(state.theta, state.L3, state.Lz, inertias.I1);
  const Lr = state.L3;
  const Lt = -inertias.I1 * phiDot * sinT;
  const Lp = inertias.I1 * state.thetaDot;

  const L: [number, number, number] = [
    Lr * er[0] + Lt * et[0] + Lp * ep[0],
    Lr * er[1] + Lt * et[1] + Lp * ep[1],
    Lr * er[2] + Lt * et[2] + Lp * ep[2],
  ];

  // tau = (l e_r) x (-mg z_hat) = +mgl sin(theta) e_phi
  const tauMag = inertias.mgl * sinT;
  const torque: [number, number, number] = [
    tauMag * ep[0],
    tauMag * ep[1],
    tauMag * ep[2],
  ];

  const cmPos: [number, number, number] = [
    pivotLength * er[0],
    pivotLength * er[1],
    pivotLength * er[2],
  ];

  return { axis: er, cmPos, L, torque, phiDot };
}

/**
 * Advance the heavy symmetric gyroscope with adaptive RK4 sub-steps on the exact Euler-angle ODEs.
 *
 * The base step resolves the fast nutation (≈ L3/I1) and the pendulum rate √(mgl/I1). Near the
 * poles φ̇ = (Lz − L3 cos θ)/(I1 sin²θ) grows as 1/sin²θ, so each step is also limited to 0.02 rad
 * of azimuth: a slow top swinging past the bottom then takes a few dozen extra steps, not an energy jump.
 */
export function stepGyro(state: GyroState, params: GyroParams, dt: number): GyroState {
  if (dt <= 0) return state;
  const { I1, I3, mgl } = gyroInertias(params);
  const { L3, Lz } = state;

  const hBase = Math.min(0.0005, 0.08 / (Math.abs(L3) / I1 + Math.sqrt(mgl / I1)));

  const deriv = (s: readonly number[]): number[] => {
    const theta = clamp(s[1], POLE_EPS, Math.PI - POLE_EPS);
    const thetaDot = s[2];
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const phiDot = (Lz - L3 * cosT) / (I1 * sinT * sinT);
    const psiDot = L3 / I3 - phiDot * cosT;
    const thetaDDot = phiDot * phiDot * sinT * cosT - (L3 / I1) * phiDot * sinT + (mgl / I1) * sinT;
    return [phiDot, thetaDot, thetaDDot, psiDot];
  };

  let vec = [state.phi, state.theta, state.thetaDot, state.psi];
  let elapsed = 0;
  for (let guard = 0; dt - elapsed > 1e-12 && guard < 200_000; guard++) {
    const sinT = Math.max(POLE_EPS, Math.sin(vec[1]));
    const phiDot = Math.abs((Lz - L3 * Math.cos(vec[1])) / (I1 * sinT * sinT));
    const h = Math.min(dt - elapsed, hBase, 0.02 / Math.max(1e-9, phiDot));
    vec = rk4Step(vec, h, deriv);
    elapsed += h;
    // Last-resort guard against leaving (0, π); the azimuth limit above keeps real motion off it
    if (vec[1] < POLE_EPS) {
      vec[1] = POLE_EPS;
      if (vec[2] < 0) vec[2] = -vec[2];
    } else if (vec[1] > Math.PI - POLE_EPS) {
      vec[1] = Math.PI - POLE_EPS;
      if (vec[2] > 0) vec[2] = -vec[2];
    }
  }

  return {
    ...state,
    // Equals dt unless the step guard ran out; never claim time that was not integrated
    t: state.t + elapsed,
    phi: vec[0],
    theta: vec[1],
    thetaDot: vec[2],
    psi: vec[3],
  };
}

export interface GyroNutation {
  /** Highest axis position: smallest tilt from vertical (rad) */
  thetaMin: number;
  /** Lowest axis position: largest tilt from vertical (rad) */
  thetaMax: number;
  /** Exact nutation period (s): time between successive lowest points */
  period: number;
  /** Exact precession rate averaged over one nutation period (rad/s) */
  meanPrecessionRate: number;
  /** Fast-top nutation period 2π I1 / L3 (s) */
  fastTopPeriod: number;
}

/**
 * Exact nutation band, period and mean precession of the heavy symmetric top.
 *
 * With u = cos θ, energy conservation gives u̇² = f(u) = (2/I1)(E − mgl u)(1 − u²) − ((Lz − L3 u)/I1)²,
 * a cubic with roots u1 ≤ u2 ≤ 1 ≤ u3. The axis nutates between u1 and u2. Substituting
 * u = u1 + (u2 − u1) sin²χ turns dt = du/√f into 2 dχ / √(c3 (u3 − u1)(1 − k² sin²χ)), whose
 * integrand is smooth and π-periodic in χ, so the midpoint rule converges exponentially.
 */
export function gyroNutation(
  state: Pick<GyroState, 'theta' | 'thetaDot' | 'L3' | 'Lz'>,
  inertias: GyroInertias,
): GyroNutation {
  const { I1, mgl } = inertias;
  const { L3, Lz } = state;
  const uNow = Math.cos(state.theta);
  const sinNow = Math.max(POLE_EPS, Math.sin(state.theta));
  const pNow = Lz - L3 * uNow;
  const E =
    0.5 * I1 * state.thetaDot * state.thetaDot + (pNow * pNow) / (2 * I1 * sinNow * sinNow) + mgl * uNow;

  const f = (u: number) => {
    const p = (Lz - L3 * u) / I1;
    return (2 / I1) * (E - mgl * u) * (1 - u * u) - p * p;
  };

  // Expanded cubic c3 u³ + c2 u² + c1 u + c0 (for the local maximum and Vieta's u3)
  const c3 = (2 * mgl) / I1;
  const c2 = -(2 * E) / I1 - (L3 * L3) / (I1 * I1);
  const c1 = -(2 * mgl) / I1 + (2 * Lz * L3) / (I1 * I1);

  // The local maximum of f (smaller root of f′ = 3c3u² + 2c2u + c1) lies between u1 and u2.
  // Numerically stable quadratic: c2 < 0, so q > 0 and the small root is c1 / q.
  const disc = Math.max(0, 4 * c2 * c2 - 12 * c3 * c1);
  const q = (-2 * c2 + Math.sqrt(disc)) / 2;
  let uIn = clamp(q !== 0 ? c1 / q : uNow, -1, 1);
  if (f(uNow) > f(uIn)) uIn = uNow;

  let u1 = uIn;
  let u2 = uIn;
  const fMax = f(uIn);
  if (fMax > 0) {
    let lo = -1;
    let hi = uIn;
    for (let i = 0; i < 200 && hi - lo > 1e-16; i++) {
      const mid = 0.5 * (lo + hi);
      if (f(mid) > 0) hi = mid;
      else lo = mid;
    }
    u1 = 0.5 * (lo + hi);
    lo = uIn;
    hi = 1;
    for (let i = 0; i < 200 && hi - lo > 1e-16; i++) {
      const mid = 0.5 * (lo + hi);
      if (f(mid) > 0) lo = mid;
      else hi = mid;
    }
    u2 = 0.5 * (lo + hi);
  }
  const u3 = Math.max(1, -c2 / c3 - u1 - u2);
  const span = Math.max(1e-300, c3 * (u3 - u1));
  const k2 = (u2 - u1) / (u3 - u1);

  const N = 96;
  let period = 0;
  let dPhi = 0;
  for (let i = 0; i < N; i++) {
    const chi = ((i + 0.5) * (Math.PI / 2)) / N;
    const s2 = Math.sin(chi) ** 2;
    const u = u1 + (u2 - u1) * s2;
    const dtdchi = 2 / Math.sqrt(span * (1 - k2 * s2));
    const phiDot = (Lz - L3 * u) / (I1 * Math.max(1e-12, 1 - u * u));
    period += dtdchi;
    dPhi += phiDot * dtdchi;
  }
  // Half a period runs u1 → u2 over χ ∈ [0, π/2]; double it for the full cycle
  const h = (Math.PI / 2) / N;
  period *= 2 * h;
  dPhi *= 2 * h;

  return {
    thetaMin: Math.acos(clamp(u2, -1, 1)),
    thetaMax: Math.acos(clamp(u1, -1, 1)),
    period,
    meanPrecessionRate: dPhi / period,
    fastTopPeriod: Math.abs(L3) > 1e-12 ? (2 * Math.PI * I1) / Math.abs(L3) : Infinity,
  };
}
