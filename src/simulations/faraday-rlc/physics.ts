/**
 * Pure physics engine for Faraday Induction, Lenz Eddy Braking, AC/DC Generation,
 * and Driven Series RLC Resonance.
 *
 * Zero React/DOM imports so every solver and conservation law can be verified
 * standalone in Node (`node --experimental-strip-types`).
 */

export const MU_0 = 4 * Math.PI * 1e-7; // T·m/A (H/m)
export const GRAVITY = 9.80665; // m/s²

export type FaradayScenario = 'drop' | 'generator' | 'rlc';
export type CoilCircuitState = 'closed' | 'open';
export type GeneratorOutputMode = 'ac-slip' | 'dc-commutator';

// ============================================================================
// 1. FALLING MAGNETIC DIPOLE THROUGH COAXIAL N-TURN SOLENOID COIL
// ============================================================================

export interface MagnetDropConfig {
  dipoleMomentAm2: number; // m in A·m² (typical NdFeB cylinder: 1–10 A·m²)
  magnetMassKg: number; // M in kg
  coilTurns: number; // N turns
  coilRadiusM: number; // a in m
  coilResistanceOhm: number; // R in Ω (0 = superconducting ring!)
  releaseHeightM: number; // z₀ > 0 above coil center z = 0
  circuitState: CoilCircuitState; // 'closed' allows induced current; 'open' measures open-circuit EMF only
}

export interface MagnetDropState {
  t: number; // s
  z: number; // magnet center height (m), coil at z = 0
  vz: number; // vertical velocity dz/dt (m/s)
  current: number; // induced coil current I (A); positive follows right-hand rule around +z
  jouleHeatJ: number; // cumulative ∫ I²R dt dissipated in coil (J)
  padImpactJ: number; // mechanical energy absorbed by the cushioned floor pad and top stop (J)
  initialTotalEnergyJ: number; // exact initial mechanical + magnetic energy (J)
  status: 'falling' | 'levitating' | 'landed' | 'dragging';
}

export const DROP_Z_MIN = -0.18; // cushioned base pad (m)
export const DROP_Z_MAX = 0.20; // top rail limit (m)
const COIL_INDUCTANCE_GEOM = 1.75; // dimensionless Nagaoka/Wheeler factor for compact multilayer coil

/**
 * Self-inductance L_c = μ₀ N² a κ (H) of a compact N-turn circular coil of radius a.
 */
export function coilSelfInductanceH(turns: number, radiusM: number): number {
  const N = Math.max(1, turns);
  const a = Math.max(0.005, radiusM);
  return MU_0 * N * N * a * COIL_INDUCTANCE_GEOM;
}

/**
 * Exact magnetic flux Φ₁(z) = μ₀ m a² / (2 (a² + z²)^(3/2)) through a single coaxial loop
 * of radius a at z = 0 from an axial point dipole m·ẑ at height z (derived via Stokes' theorem
 * on vector potential A_φ(a, -z)).
 */
export function singleTurnDipoleFluxWb(z: number, dipoleMomentAm2: number, coilRadiusM: number): number {
  const a2 = coilRadiusM * coilRadiusM;
  const r2 = a2 + z * z;
  return (0.5 * MU_0 * dipoleMomentAm2 * a2) / (r2 * Math.sqrt(r2));
}

/**
 * Total external flux linkage Λ_ext(z) = N · Φ₁(z) (Wb·turns).
 */
export function coilFluxLinkageWb(z: number, cfg: MagnetDropConfig): number {
  return cfg.coilTurns * singleTurnDipoleFluxWb(z, cfg.dipoleMomentAm2, cfg.coilRadiusM);
}

/**
 * Spatial coupling factor G(z) ≡ −dΛ_ext/dz = 3 μ₀ N m a² z / (2 (a² + z²)^(5/2))  (Wb/m = N/A = V·s/m).
 *
 * Notice the exact reciprocity identity:
 *   • Motional EMF in coil:     ℰ_mot = −dΛ_ext/dt = G(z) · v_z
 *   • Axial force on magnet:    F_mag,z = I · (dΛ_ext/dz) = −G(z) · I
 * Together with L_c dI/dt + R I = G(z) v_z, mechanical + inductive + Joule energy is conserved identically!
 */
export function fluxGradientFactor(z: number, cfg: MagnetDropConfig): number {
  const a2 = cfg.coilRadiusM * cfg.coilRadiusM;
  const r2 = a2 + z * z;
  const r5 = r2 * r2 * Math.sqrt(r2);
  return (1.5 * MU_0 * cfg.coilTurns * cfg.dipoleMomentAm2 * a2 * z) / r5;
}

/**
 * Motional open-circuit EMF ℰ_mot = −N dΦ₁/dt = G(z) · v_z (Volts).
 */
export function motionalEmfV(z: number, vz: number, cfg: MagnetDropConfig): number {
  return fluxGradientFactor(z, cfg) * vz;
}

/**
 * Axial magnetic braking force F_mag,z = −G(z) · I (Newtons) exerted by coil current I on the dipole.
 */
export function magneticForceOnDipoleN(z: number, current: number, cfg: MagnetDropConfig): number {
  return -fluxGradientFactor(z, cfg) * current;
}

/**
 * Total accounted energy E_tot = ½ M v_z² + M g (z − DROP_Z_MIN) + ½ L_c I² + E_Joule + E_pad (Joules).
 */
export function magnetDropTotalEnergyJ(state: MagnetDropState, cfg: MagnetDropConfig): number {
  const ke = 0.5 * cfg.magnetMassKg * state.vz * state.vz;
  const pe = cfg.magnetMassKg * GRAVITY * (state.z - DROP_Z_MIN);
  const Lc = coilSelfInductanceH(cfg.coilTurns, cfg.coilRadiusM);
  const uMag = 0.5 * Lc * state.current * state.current;
  return ke + pe + uMag + state.jouleHeatJ + state.padImpactJ;
}

export function createMagnetDropState(cfg: MagnetDropConfig): MagnetDropState {
  const z0 = Math.max(DROP_Z_MIN + 0.01, Math.min(DROP_Z_MAX, cfg.releaseHeightM));
  const st: MagnetDropState = {
    t: 0,
    z: z0,
    vz: 0,
    current: 0,
    jouleHeatJ: 0,
    padImpactJ: 0,
    initialTotalEnergyJ: 0,
    status: 'falling',
  };
  st.initialTotalEnergyJ = magnetDropTotalEnergyJ(st, cfg);
  return st;
}

/**
 * Advance coupled (z, v_z, I, E_Joule) system by dt using adaptive-substep RK4.
 */
export function stepMagnetDrop(state: MagnetDropState, cfg: MagnetDropConfig, dt: number): void {
  if (dt <= 0 || state.status === 'dragging') return;

  const Lc = coilSelfInductanceH(cfg.coilTurns, cfg.coilRadiusM);
  const R = Math.max(0, cfg.coilResistanceOhm);
  const closed = cfg.circuitState === 'closed';

  if (!closed) {
    state.current = 0;
  }

  if (state.status === 'landed') {
    // Magnet rests on cushioned floor; let any residual inductive current decay L dI/dt = -R I
    if (closed && Math.abs(state.current) > 1e-9 && R > 0) {
      const i0 = state.current;
      const decay = Math.exp((-R / Lc) * dt);
      state.current = i0 * decay;
      // Exact Joule heat released during exponential L-R decay: ½ L (i0² − i1²)
      state.jouleHeatJ += 0.5 * Lc * (i0 * i0 - state.current * state.current);
    }
    state.t += dt;
    return;
  }

  // Keep RK4 step well inside inductive time constant L_c / R when R > 0
  const tauL = R > 1e-6 ? Lc / R : 0.01;
  const maxH = Math.min(0.0004, 0.32 * tauL);
  const subSteps = Math.max(4, Math.min(2000, Math.ceil(dt / maxH)));
  const h = dt / subSteps;
  const invM = 1 / Math.max(0.005, cfg.magnetMassKg);
  const invL = 1 / Lc;

  const deriv = (
    z: number,
    vz: number,
    curr: number,
  ): [number, number, number, number] => {
    if (!closed) {
      return [vz, -GRAVITY, 0, 0];
    }
    const G = fluxGradientFactor(z, cfg);
    const dvz = -GRAVITY - G * curr * invM;
    const dI = (G * vz - R * curr) * invL;
    const dJoule = curr * curr * R;
    return [vz, dvz, dI, dJoule];
  };

  for (let s = 0; s < subSteps; s++) {
    const z0 = state.z;
    const v0 = state.vz;
    const i0 = state.current;

    const [kz1, kv1, ki1, kj1] = deriv(z0, v0, i0);
    const [kz2, kv2, ki2, kj2] = deriv(z0 + 0.5 * h * kz1, v0 + 0.5 * h * kv1, i0 + 0.5 * h * ki1);
    const [kz3, kv3, ki3, kj3] = deriv(z0 + 0.5 * h * kz2, v0 + 0.5 * h * kv2, i0 + 0.5 * h * ki2);
    const [kz4, kv4, ki4, kj4] = deriv(z0 + h * kz3, v0 + h * kv3, i0 + h * ki3);

    const h6 = h / 6;
    const zNext = z0 + h6 * (kz1 + 2 * kz2 + 2 * kz3 + kz4);
    const vNext = v0 + h6 * (kv1 + 2 * kv2 + 2 * kv3 + kv4);
    const iNext = closed ? i0 + h6 * (ki1 + 2 * ki2 + 2 * ki3 + ki4) : 0;
    const jNext = state.jouleHeatJ + (closed ? h6 * (kj1 + 2 * kj2 + 2 * kj3 + kj4) : 0);

    if (zNext <= DROP_Z_MIN && vNext < 0) {
      // Interpolate landing instant cleanly onto z = DROP_Z_MIN
      const frac = (z0 - DROP_Z_MIN) / Math.max(1e-12, z0 - zNext);
      const vImpact = v0 + frac * (vNext - v0);
      state.z = DROP_Z_MIN;
      state.vz = 0;
      state.current = closed ? i0 + frac * (iNext - i0) : 0;
      state.jouleHeatJ = state.jouleHeatJ + frac * (jNext - state.jouleHeatJ);
      state.padImpactJ += 0.5 * cfg.magnetMassKg * vImpact * vImpact;
      state.t += h * frac;
      state.status = 'landed';
      // Finish remaining fraction of this step as landed L-R decay
      const remDt = (subSteps - 1 - s + (1 - frac)) * h;
      if (remDt > 0) stepMagnetDrop(state, cfg, remDt);
      return;
    }

    if (zNext >= DROP_Z_MAX && vNext > 0) {
      // Cushioned top stop: absorb all mechanical energy above the stop so E_tot stays exact
      state.padImpactJ +=
        0.5 * cfg.magnetMassKg * vNext * vNext + cfg.magnetMassKg * GRAVITY * (zNext - DROP_Z_MAX);
      state.z = DROP_Z_MAX;
      state.vz = 0;
    } else {
      state.z = zNext;
      state.vz = vNext;
    }
    state.current = iNext;
    state.jouleHeatJ = jNext;
    state.t += h;
  }

  // Classify superconducting levitation bounce when R ≈ 0 and magnet turns upward above z = 0
  if (closed && R < 1e-4 && state.z > 0 && state.vz > 0.01) {
    state.status = 'levitating';
  } else if (state.status === 'levitating' && R >= 1e-4) {
    state.status = 'falling';
  }
}

/**
 * Advance coil current I while the user drags the magnet from state.z to targetZ over dt.
 * The current is integrated along the magnet's actual displacement at v = Δz/dt, so the
 * induced EMF always matches the real flux change. Call it every frame while dragging:
 * holding still (targetZ = z) gives v = 0 and lets the current decay as L dI/dt = −R I.
 */
export function stepDraggedMagnet(
  state: MagnetDropState,
  cfg: MagnetDropConfig,
  targetZ: number,
  dt: number,
): void {
  const clampedZ = Math.max(DROP_Z_MIN + 0.005, Math.min(DROP_Z_MAX, targetZ));
  const z0 = state.z;
  const dz = clampedZ - z0;
  const dtSafe = Math.max(0, dt);
  const vz = dtSafe > 1e-6 ? dz / dtSafe : 0;
  const Lc = coilSelfInductanceH(cfg.coilTurns, cfg.coilRadiusM);
  const R = Math.max(0, cfg.coilResistanceOhm);
  const closed = cfg.circuitState === 'closed';

  state.z = clampedZ;
  state.vz = vz;
  state.t += dtSafe;

  if (!closed) {
    state.current = 0;
    return;
  }

  if (R < 1e-9 || dtSafe <= 1e-6) {
    // Exact: with no resistive loss over the move, L·I + NΦ(z) is invariant (flux trapping)
    state.current += (coilFluxLinkageWb(z0, cfg) - coilFluxLinkageWb(clampedZ, cfg)) / Lc;
    return;
  }

  // Resolve both the L/R time constant and the spatial variation of G(z) (scale ~ coil radius a)
  const subT = Math.ceil(dtSafe / Math.min(0.0005, 0.32 * (Lc / R)));
  const subZ = Math.ceil(Math.abs(dz) / (0.05 * Math.max(0.005, cfg.coilRadiusM)));
  const sub = Math.max(2, Math.min(4000, Math.max(subT, subZ)));
  const h = dtSafe / sub;
  const invL = 1 / Lc;
  let zCur = z0;
  let iCur = state.current;
  for (let s = 0; s < sub; s++) {
    const zMid = zCur + 0.5 * h * vz;
    const zEnd = zCur + h * vz;
    const g0 = fluxGradientFactor(zCur, cfg);
    const gM = fluxGradientFactor(zMid, cfg);
    const g1 = fluxGradientFactor(zEnd, cfg);
    const k1 = (g0 * vz - R * iCur) * invL;
    const k2 = (gM * vz - R * (iCur + 0.5 * h * k1)) * invL;
    const k3 = (gM * vz - R * (iCur + 0.5 * h * k2)) * invL;
    const k4 = (g1 * vz - R * (iCur + h * k3)) * invL;
    const iNext = iCur + (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
    state.jouleHeatJ += 0.5 * (iCur * iCur + iNext * iNext) * R * h;
    iCur = iNext;
    zCur = zEnd;
  }
  state.current = iCur;
}

/**
 *Magnetic dipole field B = (μ₀ / 4π r³) [3(m·r̂)r̂ − m] at cylindrical offset (x, z) from dipole at (0, zMag).
 */
export function dipoleFieldAt(
  x: number,
  z: number,
  zMag: number,
  dipoleMomentAm2: number,
): { bx: number; bz: number } {
  const dz = z - zMag;
  const r2 = Math.max(1e-5, x * x + dz * dz);
  const r = Math.sqrt(r2);
  const r5 = r2 * r2 * r;
  const pref = (1e-7 * dipoleMomentAm2) / r5; // μ₀ / 4π = 10⁻⁷
  return {
    bx: pref * 3 * x * dz,
    bz: pref * (3 * dz * dz - r2),
  };
}

// ============================================================================
// 2. ROTATING AC / SPLIT-RING DC GENERATOR IN UNIFORM MAGNETIC FIELD
// ============================================================================

export interface GeneratorConfig {
  fieldTesla: number; // B₀ (T)
  turns: number; // N
  coilAreaM2: number; // A (m²)
  rpm: number; // mechanical rotation rate (rev/min)
  loadResistanceOhm: number; // R_load (Ω)
  outputMode: GeneratorOutputMode; // 'ac-slip' or 'dc-commutator'
}

export interface GeneratorSnapshot {
  angleRad: number; // θ = ∫ ω dt
  omegaRadS: number; // ω = 2π · rpm / 60
  fluxLinkageWb: number; // Λ(t) = N B₀ A cos θ
  rawCoilEmfV: number; // ℰ(t) = N B₀ A ω sin θ
  terminalVoltageV: number; // ℰ(t) for slip rings, |ℰ(t)| for split-ring commutator
  peakEmfV: number; // N B₀ A ω
  rmsVoltageV: number; // peakEmfV / √2
  loadCurrentA: number; // V_out / R_load
  counterTorqueNm: number; // τ_mag = (N B₀ A)² ω sin²θ / R_load
  instantPowerW: number; // τ_mag · ω === I² · R_load
  averagePowerW: number; // ½ · peakEmfV² / R_load
}

export function generatorOmegaRadS(cfg: GeneratorConfig): number {
  return (2 * Math.PI * Math.max(0, cfg.rpm)) / 60;
}

/**
 * Generator state at rotor angle θ. The caller accumulates θ += ω·dt each frame (rather than
 * using ω·t) so changing the RPM mid-run changes the rotation rate without jumping the rotor.
 */
export function sampleGenerator(cfg: GeneratorConfig, angleRad: number): GeneratorSnapshot {
  const omega = generatorOmegaRadS(cfg);
  const nba = cfg.turns * cfg.fieldTesla * cfg.coilAreaM2;
  const peakEmfV = nba * omega;
  const fluxLinkageWb = nba * Math.cos(angleRad);
  const rawCoilEmfV = peakEmfV * Math.sin(angleRad);
  const terminalVoltageV =
    cfg.outputMode === 'dc-commutator' ? Math.abs(rawCoilEmfV) : rawCoilEmfV;
  const R = Math.max(0.5, cfg.loadResistanceOhm);
  const loadCurrentA = terminalVoltageV / R;
  const instantPowerW = loadCurrentA * terminalVoltageV;
  const counterTorqueNm = omega > 1e-9 ? instantPowerW / omega : 0;
  return {
    angleRad,
    omegaRadS: omega,
    fluxLinkageWb,
    rawCoilEmfV,
    terminalVoltageV,
    peakEmfV,
    rmsVoltageV: peakEmfV / Math.SQRT2,
    loadCurrentA,
    counterTorqueNm,
    instantPowerW,
    averagePowerW: (0.5 * peakEmfV * peakEmfV) / R,
  };
}

// ============================================================================
// 3. DRIVEN SERIES RLC CIRCUIT, PHASORS & RESONANCE
// ============================================================================

export interface RlcConfig {
  sourcePeakV: number; // V₀ (V)
  frequencyHz: number; // f (Hz)
  resistanceOhm: number; // R (Ω)
  inductanceMh: number; // L (mH)
  capacitanceUf: number; // C (µF)
}

export interface RlcState {
  t: number; // circuit time (s)
  phase: number; // source phase θ = ∫ ω dt (rad, wrapped to [0, 2π)); V_s = V₀ sin θ
  q: number; // capacitor charge (C)
  current: number; // series current I = dq/dt (A)
  sourceWorkJ: number; // cumulative ∫ V_s(t) I(t) dt
  jouleHeatJ: number; // cumulative ∫ I(t)² R dt
}

export interface RlcSteadyMetrics {
  omega: number; // 2π f (rad/s)
  resonantFreqHz: number; // f₀ = 1 / (2π√(LC))
  qualityFactor: number; // Q = (1/R)√(L/C)
  bandwidthHz: number; // Δf = f₀ / Q
  xL: number; // ω L (Ω)
  xC: number; // 1 / (ω C) (Ω)
  impedanceOhm: number; // Z = √(R² + (X_L − X_C)²)
  phaseRad: number; // φ = atan2(X_L − X_C, R) (voltage leads current by φ)
  phaseDeg: number;
  steadyPeakCurrentA: number; // V₀ / Z
  steadyPeakVR: number; // I_peak · R
  steadyPeakVL: number; // I_peak · X_L
  steadyPeakVC: number; // I_peak · X_C
  averagePowerW: number; // ½ V₀ I_peak cos φ
}

export function computeRlcSteadyMetrics(cfg: RlcConfig, freqOverrideHz?: number): RlcSteadyMetrics {
  const f = Math.max(1, freqOverrideHz ?? cfg.frequencyHz);
  const omega = 2 * Math.PI * f;
  const R = Math.max(0.5, cfg.resistanceOhm);
  const L = Math.max(1e-4, cfg.inductanceMh * 1e-3);
  const C = Math.max(1e-8, cfg.capacitanceUf * 1e-6);

  const omega0 = 1 / Math.sqrt(L * C);
  const resonantFreqHz = omega0 / (2 * Math.PI);
  const qualityFactor = (1 / R) * Math.sqrt(L / C);
  const bandwidthHz = resonantFreqHz / Math.max(1e-6, qualityFactor);

  const xL = omega * L;
  const xC = 1 / (omega * C);
  const netX = xL - xC;
  const impedanceOhm = Math.hypot(R, netX);
  const phaseRad = Math.atan2(netX, R);
  const phaseDeg = (phaseRad * 180) / Math.PI;

  const steadyPeakCurrentA = cfg.sourcePeakV / impedanceOhm;
  const steadyPeakVR = steadyPeakCurrentA * R;
  const steadyPeakVL = steadyPeakCurrentA * xL;
  const steadyPeakVC = steadyPeakCurrentA * xC;
  const averagePowerW = 0.5 * cfg.sourcePeakV * steadyPeakCurrentA * Math.cos(phaseRad);

  return {
    omega,
    resonantFreqHz,
    qualityFactor,
    bandwidthHz,
    xL,
    xC,
    impedanceOhm,
    phaseRad,
    phaseDeg,
    steadyPeakCurrentA,
    steadyPeakVR,
    steadyPeakVL,
    steadyPeakVC,
    averagePowerW,
  };
}

export function createRlcState(): RlcState {
  return {
    t: 0,
    phase: 0,
    q: 0,
    current: 0,
    sourceWorkJ: 0,
    jouleHeatJ: 0,
  };
}

/**
 * Instantaneous voltages (V_s, V_R, V_L, V_C) satisfying KVL: V_s = V_R + V_L + V_C identically.
 */
export function rlcInstantVoltages(state: RlcState, cfg: RlcConfig): {
  vSource: number;
  vR: number;
  vL: number;
  vC: number;
  uElectricJ: number;
  uMagneticJ: number;
} {
  const L = Math.max(1e-4, cfg.inductanceMh * 1e-3);
  const C = Math.max(1e-8, cfg.capacitanceUf * 1e-6);
  const vSource = cfg.sourcePeakV * Math.sin(state.phase);
  const vR = state.current * cfg.resistanceOhm;
  const vC = state.q / C;
  const vL = vSource - vR - vC; // L dI/dt = V_s − R I − q/C
  const uElectricJ = (0.5 * state.q * state.q) / C;
  const uMagneticJ = 0.5 * L * state.current * state.current;
  return { vSource, vR, vL, vC, uElectricJ, uMagneticJ };
}

/**
 * Exact energy conservation residual |(U_E + U_B + E_Joule) − W_source| for zero-initial-state RLC run.
 */
export function rlcEnergyBalanceErrorJ(state: RlcState, cfg: RlcConfig): number {
  const { uElectricJ, uMagneticJ } = rlcInstantVoltages(state, cfg);
  return Math.abs(uElectricJ + uMagneticJ + state.jouleHeatJ - state.sourceWorkJ);
}

/**
 * Advance driven series RLC ODE:
 *   dq/dt = I
 *   dI/dt = (V₀ sin θ − R I − q/C) / L,   dθ/dt = ω
 * via adaptive-substep RK4 so both transient ring-up and steady state remain exact.
 * The source phase θ is accumulated, so a frequency change never makes V_s jump.
 */
export function stepRlcCircuit(state: RlcState, cfg: RlcConfig, dt: number): void {
  if (dt <= 0) return;
  const omega = 2 * Math.PI * cfg.frequencyHz;
  const R = Math.max(0.5, cfg.resistanceOhm);
  const L = Math.max(1e-4, cfg.inductanceMh * 1e-3);
  const C = Math.max(1e-8, cfg.capacitanceUf * 1e-6);
  const omega0 = 1 / Math.sqrt(L * C);

  // Respect all three timescales: driving period, LC oscillation period, and L/R damping time
  const tauL = L / R;
  const maxOmega = Math.max(omega, omega0, 200);
  const maxH = Math.min(2e-5, 0.2 / maxOmega, 0.35 * tauL);
  const subSteps = Math.max(2, Math.min(2000, Math.ceil(dt / maxH)));
  const h = dt / subSteps;
  const invL = 1 / L;
  const invC = 1 / C;

  // tau = time since the start of the current substep (phase advances linearly at fixed ω)
  let phase0 = state.phase;
  const deriv = (
    tau: number,
    q: number,
    curr: number,
  ): [number, number, number, number] => {
    const vs = cfg.sourcePeakV * Math.sin(phase0 + omega * tau);
    const dI = (vs - R * curr - q * invC) * invL;
    return [curr, dI, vs * curr, curr * curr * R];
  };

  for (let s = 0; s < subSteps; s++) {
    const t0 = state.t;
    const q0 = state.q;
    const i0 = state.current;

    const [kq1, ki1, kw1, kj1] = deriv(0, q0, i0);
    const [kq2, ki2, kw2, kj2] = deriv(0.5 * h, q0 + 0.5 * h * kq1, i0 + 0.5 * h * ki1);
    const [kq3, ki3, kw3, kj3] = deriv(0.5 * h, q0 + 0.5 * h * kq2, i0 + 0.5 * h * ki2);
    const [kq4, ki4, kw4, kj4] = deriv(h, q0 + h * kq3, i0 + h * ki3);

    const h6 = h / 6;
    state.q = q0 + h6 * (kq1 + 2 * kq2 + 2 * kq3 + kq4);
    state.current = i0 + h6 * (ki1 + 2 * ki2 + 2 * ki3 + ki4);
    state.sourceWorkJ += h6 * (kw1 + 2 * kw2 + 2 * kw3 + kw4);
    state.jouleHeatJ += h6 * (kj1 + 2 * kj2 + 2 * kj3 + kj4);
    state.t = t0 + h;
    phase0 = (phase0 + omega * h) % (2 * Math.PI);
  }
  state.phase = phase0;
}
