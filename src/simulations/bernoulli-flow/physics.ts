/**
 * Bernoulli & pipe-flow engine: 1D steady incompressible flow through Venturi and orifice
 * meters (Bernoulli + Darcy–Weisbach friction + ISO 5167 discharge coefficients), Torricelli
 * draining and siphons, and fully developed viscous pipe flow (Hagen–Poiseuille, Colebrook).
 *
 * SI units throughout. Pure TypeScript (no React) so it can be verified standalone in Node.
 */

export const G = 9.80665; // m/s²
export const P_ATM = 101325; // Pa
export const RHO_WATER = 998.2; // kg/m³ at 20 °C
export const MU_WATER = 1.002e-3; // Pa·s at 20 °C
export const P_VAPOR_WATER = 2339; // Pa at 20 °C

// ---------------------------------------------------------------------------
// Friction factor
// ---------------------------------------------------------------------------

export type Regime = 'laminar' | 'transitional' | 'turbulent';

export const RE_LAMINAR_MAX = 2300;
export const RE_TURBULENT_MIN = 4000;

/** Haaland's explicit approximation (used as the Newton starting point). */
export function haaland(Re: number, relRough: number): number {
  const x = -1.8 * Math.log10(Math.pow(relRough / 3.7, 1.11) + 6.9 / Re);
  return 1 / (x * x);
}

/** Colebrook–White: 1/√f = −2 log₁₀(ε/3.7D + 2.51/(Re√f)), solved by Newton in x = 1/√f. */
export function colebrook(Re: number, relRough: number): number {
  let x = 1 / Math.sqrt(haaland(Re, relRough));
  for (let i = 0; i < 50; i++) {
    const arg = relRough / 3.7 + (2.51 * x) / Re;
    const F = x + 2 * Math.log10(arg);
    const dF = 1 + (2 / Math.LN10) * ((2.51 / Re) / arg);
    const dx = F / dF;
    x -= dx;
    if (Math.abs(dx) < 1e-14 * x) break;
  }
  return 1 / (x * x);
}

export interface FrictionResult {
  f: number;
  regime: Regime;
  fLaminar: number;
  fTurbulent: number;
}

/**
 * Darcy friction factor. Laminar: 64/Re (exact, Hagen–Poiseuille). Turbulent: Colebrook.
 * In the transitional band the flow is intermittent; f is interpolated in log Re between the
 * laminar value at 2300 and the turbulent value at 4000 (real pipes can sit anywhere in it).
 */
export function frictionFactor(Re: number, relRough: number): FrictionResult {
  const fLaminar = 64 / Math.max(Re, 1e-9);
  const fTurbulent = colebrook(Math.max(Re, RE_TURBULENT_MIN * 0.5), relRough);
  if (Re <= RE_LAMINAR_MAX) return { f: fLaminar, regime: 'laminar', fLaminar, fTurbulent };
  if (Re >= RE_TURBULENT_MIN) return { f: fTurbulent, regime: 'turbulent', fLaminar, fTurbulent };
  const a = 64 / RE_LAMINAR_MAX;
  const b = colebrook(RE_TURBULENT_MIN, relRough);
  const u = Math.log(Re / RE_LAMINAR_MAX) / Math.log(RE_TURBULENT_MIN / RE_LAMINAR_MAX);
  return { f: a + u * (b - a), regime: 'transitional', fLaminar, fTurbulent };
}

// ---------------------------------------------------------------------------
// Scenario 1: Venturi and orifice meters (1D steady flow)
// ---------------------------------------------------------------------------

export type MeterKind = 'venturi' | 'orifice';
export type FlowModel = 'ideal' | 'real';

export interface MeterParams {
  kind: MeterKind;
  model: FlowModel;
  /** Volume flow rate, m³/s */
  Q: number;
  /** Pipe diameter, m */
  D1: number;
  /** Throat / orifice bore diameter, m */
  D2: number;
  /** Inlet gauge pressure, Pa */
  p1: number;
  /** Rise of the pipe outlet above the inlet, m */
  rise: number;
}

/** Commercial steel pipe roughness (m). */
export const STEEL_ROUGHNESS = 45e-6;
export const METER_PIPE_LENGTH = 2.4; // m
export const METER_INLET_LENGTH = 0.55; // m
const CONVERGENT_HALF_ANGLE = (10.5 * Math.PI) / 180; // 21° included (ISO 5167-4)
const DIFFUSER_HALF_ANGLE = (3.5 * Math.PI) / 180; // 7° included
/** ISO 5167-4 classical Venturi tube with an as-cast convergent section */
export const VENTURI_C = 0.984;
/** Gibson's loss coefficient for a 7° conical diffuser, on (v_t − v₂)²/2g */
export const DIFFUSER_K = 0.14;

export interface MeterGeometry {
  /** Station boundaries (m): convergent start/end, throat end, diffuser end; orifice plate & vena contracta */
  xc0: number;
  xc1: number;
  xt1: number;
  xd1: number;
  xPlate: number;
  xVc: number;
  xRecover: number;
}

export function meterGeometry(p: MeterParams): MeterGeometry {
  const dD = (p.D1 - p.D2) / 2;
  const xc0 = METER_INLET_LENGTH;
  const xc1 = xc0 + dD / Math.tan(CONVERGENT_HALF_ANGLE);
  const xt1 = xc1 + p.D2;
  const xd1 = xt1 + dD / Math.tan(DIFFUSER_HALF_ANGLE);
  const xPlate = 0.8;
  return { xc0, xc1, xt1, xd1, xPlate, xVc: xPlate + 0.5 * p.D1, xRecover: xPlate + 6 * p.D1 };
}

/** Wall diameter at x. */
export function wallDiameter(p: MeterParams, g: MeterGeometry, x: number): number {
  if (p.kind === 'orifice') return p.D1;
  if (x <= g.xc0 || x >= g.xd1) return p.D1;
  if (x <= g.xc1) return p.D1 - (2 * (x - g.xc0)) * Math.tan(CONVERGENT_HALF_ANGLE);
  if (x <= g.xt1) return p.D2;
  return p.D2 + 2 * (x - g.xt1) * Math.tan(DIFFUSER_HALF_ANGLE);
}

/**
 * ISO 5167-2 Reader-Harris/Gallagher discharge coefficient for an orifice plate with corner
 * taps (the tapping terms vanish), including the small-pipe correction for D < 71.12 mm.
 */
export function orificeC(beta: number, ReD: number, D: number): number {
  const A = Math.pow((19000 * beta) / ReD, 0.8);
  let C =
    0.5961 +
    0.0261 * beta * beta -
    0.216 * Math.pow(beta, 8) +
    0.000521 * Math.pow((1e6 * beta) / ReD, 0.7) +
    (0.0188 + 0.0063 * A) * Math.pow(beta, 3.5) * Math.pow(1e6 / ReD, 0.3);
  if (D < 0.07112) C += 0.011 * (0.75 - beta) * (2.8 - D / 0.0254);
  return C;
}

/** Jet contraction C_c implied by the discharge coefficient: C_c = C/√(1 − β⁴(1 − C²)). */
export function contractionFromC(C: number, beta: number): number {
  return C / Math.sqrt(1 - Math.pow(beta, 4) * (1 - C * C));
}

export interface MeterProfile {
  x: number[];
  /** Wall diameter and effective flow diameter (jet) */
  D: number[];
  Dflow: number[];
  v: number[];
  /** Gauge pressure (Pa) */
  p: number[];
  /** Pipe centre-line elevation (m) */
  z: number[];
  /** Hydraulic grade line p/ρg + z and energy grade line + v²/2g (m) */
  hgl: number[];
  egl: number[];
}

export interface MeterResult {
  geometry: MeterGeometry;
  profile: MeterProfile;
  beta: number;
  v1: number;
  vThroat: number;
  Re1: number;
  /** Discharge coefficient used (1 for the ideal Venturi) */
  C: number;
  /** Differential pressure read between the upstream tap and the throat / vena-contracta tap */
  dpMeter: number;
  /** Tap positions (m) */
  taps: [number, number];
  /** Lowest absolute pressure anywhere in the pipe */
  minPressureAbs: number;
  /** Flow rate an engineer infers from dp with C = 1 (ideal Bernoulli) */
  qIdealFromDp: number;
  pThroat: number;
  pThroatAbs: number;
  pOutlet: number;
  /** Unrecovered pressure drop across the meter (excluding pipe friction) */
  permanentLoss: number;
  /** Total pressure lost inlet → outlet, including friction (Pa) */
  totalLoss: number;
  cavitating: boolean;
  /** Cavitation number σ = (p_abs − p_v)/(½ρv_t²) at the throat */
  sigma: number;
  /** Flow rate at which the throat reaches vapour pressure */
  qCavitation: number;
  fPipe: number;
}

const RHO = RHO_WATER;

/** Darcy friction gradient dH/dx (m of head per m) for flow velocity v in diameter D. */
function frictionSlope(v: number, D: number): number {
  const Re = (RHO * v * D) / MU_WATER;
  const f = frictionFactor(Re, STEEL_ROUGHNESS / D).f;
  return (f / D) * (v * v) / (2 * G);
}

export function solveMeter(p: MeterParams, samples = 480): MeterResult {
  const g = meterGeometry(p);
  const A1 = (Math.PI * p.D1 * p.D1) / 4;
  const A2 = (Math.PI * p.D2 * p.D2) / 4;
  const beta = p.D2 / p.D1;
  const v1 = p.Q / A1;
  const Re1 = (RHO * v1 * p.D1) / MU_WATER;
  const L = METER_PIPE_LENGTH;
  const real = p.model === 'real';

  // Ideal model: Bernoulli all the way (C = 1, no jet contraction, no loss) for either meter
  let C = 1;
  let Cc = 1;
  if (real && p.kind === 'venturi') C = VENTURI_C;
  else if (real) {
    C = orificeC(beta, Re1, p.D1);
    Cc = contractionFromC(C, beta);
  }
  // Meter equation: Q = C A₂ √(2Δp/ρ) / √(1 − β⁴)
  const dpEquation = (RHO / 2) * Math.pow((p.Q * Math.sqrt(1 - Math.pow(beta, 4))) / (C * A2), 2);
  const vThroat = p.kind === 'venturi' ? p.Q / A2 : p.Q / (Cc * A2);

  const x: number[] = [];
  const D: number[] = [];
  const Dflow: number[] = [];
  const v: number[] = [];
  const pp: number[] = [];
  const z: number[] = [];
  const hgl: number[] = [];
  const egl: number[] = [];

  const H0 = p.p1 / (RHO * G) + (v1 * v1) / (2 * G); // datum: inlet centre line
  const vOut = v1;
  const at = (xs: number) => Math.max(0, Math.min(samples, Math.round((xs / L) * samples)));
  const iUp = at(p.kind === 'venturi' ? g.xc0 - 0.5 * p.D1 : g.xPlate - p.D1);
  const iT = at(p.kind === 'venturi' ? 0.5 * (g.xc1 + g.xt1) : g.xVc);

  // Pass 1: geometry, jet diameter, velocity and accumulated wall friction
  const fric: number[] = [];
  let friction = 0;
  for (let i = 0; i <= samples; i++) {
    const xi = (L * i) / samples;
    const Dw = wallDiameter(p, g, xi);
    let Df = Dw;
    if (p.kind === 'orifice' && xi >= g.xPlate) {
      // Jet: bore → vena contracta → reattaches to the wall by ~6 D downstream
      const Dvc = p.D2 * Math.sqrt(Cc);
      if (xi <= g.xVc) {
        const u = (xi - g.xPlate) / (g.xVc - g.xPlate);
        Df = p.D2 + (Dvc - p.D2) * (1 - (1 - u) * (1 - u));
      } else if (xi <= g.xRecover) {
        const u = (xi - g.xVc) / (g.xRecover - g.xVc);
        Df = Dvc + (p.D1 - Dvc) * (u * u * (3 - 2 * u));
      }
    } else if (p.kind === 'orifice' && xi > g.xPlate - p.D1) {
      // Streamlines start converging about one diameter upstream of the plate
      const u = (xi - (g.xPlate - p.D1)) / p.D1;
      Df = p.D1 + (p.D2 - p.D1) * u * u * u;
    }
    if (real && i > 0) {
      const xPrev = x[i - 1];
      const dPrev = D[i - 1];
      const vw = (dd: number) => p.Q / ((Math.PI * dd * dd) / 4);
      friction += 0.5 * (frictionSlope(vw(dPrev), dPrev) + frictionSlope(vw(Dw), Dw)) * (xi - xPrev);
    }
    x.push(xi);
    D.push(Dw);
    Dflow.push(Df);
    v.push(p.Q / ((Math.PI * Df * Df) / 4));
    z.push((p.rise * xi) / L);
    fric.push(friction);
  }

  // Meter losses (real model). Orifice: Borda–Carnot from the vena contracta. Venturi: 7° diffuser
  // loss, plus a convergent loss calibrated so that the tap reading reproduces the ISO discharge
  // coefficient (C already contains the wall friction between the taps).
  let meterLossHead = 0;
  if (p.kind === 'venturi' && real) meterLossHead = (DIFFUSER_K * (vThroat - vOut) ** 2) / (2 * G);
  if (p.kind === 'orifice' && real) meterLossHead = ((vThroat - v1) ** 2) / (2 * G);
  const vt2 = (p.Q / A2) ** 2;
  const idealDpHead = (vt2 - v1 * v1) / (2 * G);
  const convergentLossHead =
    p.kind === 'venturi' && real ? Math.max(0, dpEquation / (RHO * G) - idealDpHead - (fric[iT] - fric[iUp])) : 0;

  // Pass 2: energy and hydraulic grade lines
  for (let i = 0; i <= samples; i++) {
    const xi = x[i];
    const vi = v[i];
    let local = 0;
    if (p.kind === 'venturi' && real) {
      if (xi > g.xc0) {
        const w = xi > g.xt1 ? 1 : (vi * vi - v1 * v1) / (vt2 - v1 * v1);
        local += convergentLossHead * Math.max(0, Math.min(1, w));
      }
      if (xi > g.xt1) {
        const w = xi >= g.xd1 ? 1 : (vt2 - vi * vi) / (vt2 - vOut * vOut);
        local += meterLossHead * Math.max(0, Math.min(1, w));
      }
    } else if (p.kind === 'orifice' && real && xi > g.xVc) {
      const vv = vThroat * vThroat;
      const w = xi >= g.xRecover ? 1 : (vv - vi * vi) / (vv - v1 * v1);
      local += meterLossHead * Math.max(0, Math.min(1, w));
    }
    // For the orifice, Bernoulli to the vena contracta with C_c from C reproduces the meter
    // equation exactly, so the tap reading matches the ISO discharge coefficient.
    const Htot = H0 - fric[i] - local;
    const pressureHead = Htot - (vi * vi) / (2 * G) - z[i];
    pp.push(pressureHead * RHO * G);
    hgl.push(pressureHead + z[i]);
    egl.push(Htot);
  }

  // Taps: half a diameter upstream of the convergent (one diameter for the plate) and the throat
  // centre (vena contracta). A differential manometer reads the piezometric difference Δ(p + ρgz).
  let iMin = 0;
  for (let i = 0; i < x.length; i++) if (pp[i] < pp[iMin]) iMin = i;
  const pThroat = pp[iT];
  const pThroatAbs = P_ATM + pThroat;
  const pOutlet = pp[pp.length - 1];
  const fPipe = frictionFactor(Re1, STEEL_ROUGHNESS / p.D1).f;
  const sigma = (pThroatAbs - P_VAPOR_WATER) / (0.5 * RHO * vThroat * vThroat);
  // The dynamic part of the throat pressure drop scales as Q² (elevation does not):
  // p_t = p₁ − ρg z_t − kQ², so the throat reaches vapour pressure at Q = √((p_atm + p₁ − ρg z_t − p_v)/k)
  // Use the lowest-pressure point (normally the throat; further along it if friction or a rising
  // pipe pull the pressure lower), the same point that decides whether the pipe cavitates
  const elev = RHO * G * z[iMin];
  const k = (p.p1 - elev - pp[iMin]) / (p.Q * p.Q);
  const qCav = k > 0 ? Math.sqrt(Math.max(0, P_ATM + p.p1 - elev - P_VAPOR_WATER) / k) : Infinity;
  const dpTaps = (hgl[iUp] - hgl[iT]) * RHO * G;
  return {
    geometry: g,
    profile: { x, D, Dflow, v, p: pp, z, hgl, egl },
    beta,
    v1,
    vThroat,
    Re1,
    C,
    dpMeter: dpTaps,
    qIdealFromDp: (A2 / Math.sqrt(1 - Math.pow(beta, 4))) * Math.sqrt((2 * Math.max(0, dpTaps)) / RHO),
    taps: [x[iUp], x[iT]],
    minPressureAbs: P_ATM + pp[iMin],
    pThroat,
    pThroatAbs,
    pOutlet,
    permanentLoss: (meterLossHead + convergentLossHead) * RHO * G,
    totalLoss: p.p1 - pOutlet - RHO * G * p.rise,
    cavitating: P_ATM + pp[iMin] <= P_VAPOR_WATER,
    sigma,
    qCavitation: qCav,
    fPipe,
  };
}

// ---------------------------------------------------------------------------
// Scenario 2: Torricelli draining and the siphon
// ---------------------------------------------------------------------------

export type OrificeType = 'sharp' | 'rounded' | 'ideal';

/** Velocity and contraction coefficients (C_d = C_v · C_c). */
export const ORIFICE_COEFFS: Record<OrificeType, { Cv: number; Cc: number; label: string }> = {
  sharp: { Cv: 0.98, Cc: 0.62, label: 'Sharp-edged hole' },
  rounded: { Cv: 0.98, Cc: 1.0, label: 'Rounded nozzle' },
  ideal: { Cv: 1, Cc: 1, label: 'Ideal (Torricelli)' },
};

export const TANK_HEIGHT = 1.2; // m

export interface TankParams {
  /** Tank inner diameter, m */
  DT: number;
  /** Hole (or siphon tube) diameter, m */
  d: number;
  orifice: OrificeType;
  /** Hole heights above the tank floor, m */
  holes: number[];
  /** Height of the tank floor above the ground, m */
  stand: number;
}

export function holeDischarge(p: TankParams, h: number, zHole: number): { v: number; q: number } {
  if (h <= zHole) return { v: 0, q: 0 };
  const c = ORIFICE_COEFFS[p.orifice];
  const v = c.Cv * Math.sqrt(2 * G * (h - zHole));
  const a = (Math.PI * p.d * p.d) / 4;
  return { v, q: c.Cc * a * v };
}

/** dh/dt for the open holes (quasi-steady Torricelli). */
export function tankRate(p: TankParams, h: number): number {
  const AT = (Math.PI * p.DT * p.DT) / 4;
  let q = 0;
  for (const z of p.holes) q += holeDischarge(p, h, z).q;
  return -q / AT;
}

/**
 * Exact level for a single hole: √(h − z) falls linearly at C_d (a/A_T)√(g/2).
 * Returns the time to drain to the hole as well.
 */
export function singleHoleLevel(p: TankParams, h0: number, zHole: number, t: number): { h: number; tDrain: number } {
  const c = ORIFICE_COEFFS[p.orifice];
  const k = ((c.Cv * c.Cc * p.d * p.d) / (p.DT * p.DT)) * Math.sqrt(G / 2);
  const s0 = Math.sqrt(Math.max(0, h0 - zHole));
  const tDrain = s0 / k;
  const s = Math.max(0, s0 - k * t);
  return { h: zHole + s * s, tDrain };
}

/** RK4 step of the level (multi-hole draining has no closed form). */
export function stepTank(p: TankParams, h: number, dt: number): number {
  const f = (y: number) => tankRate(p, y);
  const k1 = f(h);
  const k2 = f(h + 0.5 * dt * k1);
  const k3 = f(h + 0.5 * dt * k2);
  const k4 = f(h + dt * k3);
  const lowest = Math.min(...p.holes);
  // Water below every hole stays put; otherwise the level cannot drain past the lowest hole
  if (h <= lowest) return h;
  return Math.max(lowest, h + (dt / 6) * (k1 + 2 * k2 + 2 * k3 + k4));
}

/** Jet launched horizontally from a hole: landing distance on the ground. */
export function jetRange(v: number, heightAboveGround: number): number {
  return v * Math.sqrt((2 * Math.max(0, heightAboveGround)) / G);
}

export interface SiphonParams {
  DT: number;
  /** Tube inner diameter, m */
  d: number;
  /** Tube inlet height above the tank floor, m */
  zIn: number;
  /** Crest height above the tank floor, m */
  zCrest: number;
  /** Outlet height relative to the tank floor (negative: below), m */
  zOut: number;
  model: FlowModel;
}

export const SIPHON_K_ENTRANCE = 0.5;
export const SIPHON_K_BEND = 0.3; // each of the two crest bends
export const SIPHON_HORIZONTAL = 0.4; // m of tube across the crest

export interface SiphonState {
  v: number;
  q: number;
  /** Absolute pressure at the crest, Pa */
  pCrest: number;
  /** Losses: Σ K + f L/d */
  kTotal: number;
  f: number;
  broken: boolean;
  /** Highest crest that still runs at this water level, m above the tank floor */
  maxCrest: number;
}

function tubeLengths(s: SiphonParams, h: number) {
  const up = Math.max(0, s.zCrest - s.zIn) + 0.1;
  const down = Math.max(0, s.zCrest - s.zOut);
  return { up, down, total: up + SIPHON_HORIZONTAL + down, h };
}

/** Steady siphon at water level h: v from the energy equation, crest pressure from Bernoulli. */
export function siphonState(s: SiphonParams, h: number): SiphonState {
  const head = h - s.zOut;
  const lens = tubeLengths(s, h);
  if (head <= 0 || h <= s.zIn) {
    return { v: 0, q: 0, pCrest: P_ATM - RHO * G * (s.zCrest - h), kTotal: 0, f: 0, broken: false, maxCrest: s.zCrest };
  }
  let v = Math.sqrt(2 * G * head);
  let f = 0;
  let kTotal = 0;
  let kUp = 0;
  if (s.model === 'real') {
    for (let i = 0; i < 60; i++) {
      const Re = (RHO * v * s.d) / MU_WATER;
      f = frictionFactor(Re, 1.5e-6 / s.d).f;
      kTotal = SIPHON_K_ENTRANCE + 2 * SIPHON_K_BEND + (f * lens.total) / s.d;
      const vNew = Math.sqrt((2 * G * head) / (1 + kTotal));
      if (Math.abs(vNew - v) < 1e-12) {
        v = vNew;
        break;
      }
      v = vNew;
    }
    kUp = SIPHON_K_ENTRANCE + SIPHON_K_BEND + (f * (lens.up + SIPHON_HORIZONTAL / 2)) / s.d;
  }
  // Energy from the free surface to the crest: p_c = p_atm − ρg(z_c − h) − ½ρv²(1 + K_up)
  const pCrest = P_ATM - RHO * G * (s.zCrest - h) - 0.5 * RHO * v * v * (1 + kUp);
  const maxCrest = h + (P_ATM - P_VAPOR_WATER - 0.5 * RHO * v * v * (1 + kUp)) / (RHO * G);
  const broken = pCrest <= P_VAPOR_WATER;
  const a = (Math.PI * s.d * s.d) / 4;
  return broken
    ? { v: 0, q: 0, pCrest: P_VAPOR_WATER, kTotal, f, broken, maxCrest }
    : { v, q: v * a, pCrest, kTotal, f, broken, maxCrest };
}

// ---------------------------------------------------------------------------
// Scenario 3: fully developed viscous pipe flow
// ---------------------------------------------------------------------------

export type FluidId = 'water' | 'air' | 'blood' | 'olive-oil' | 'glycerin';

export interface Fluid {
  id: FluidId;
  name: string;
  rho: number;
  mu: number;
  note: string;
}

export const FLUIDS: Record<FluidId, Fluid> = {
  water: { id: 'water', name: 'Water (20 °C)', rho: 998.2, mu: 1.002e-3, note: 'ν = 1.0 mm²/s' },
  air: { id: 'air', name: 'Air (20 °C)', rho: 1.204, mu: 1.825e-5, note: 'ν = 15 mm²/s' },
  blood: { id: 'blood', name: 'Blood (37 °C)', rho: 1060, mu: 3.5e-3, note: 'Newtonian at high shear' },
  'olive-oil': { id: 'olive-oil', name: 'Olive Oil (20 °C)', rho: 911, mu: 0.084, note: 'ν ≈ 92 mm²/s' },
  glycerin: { id: 'glycerin', name: 'Glycerol (20 °C)', rho: 1261, mu: 1.412, note: 'ν ≈ 1120 mm²/s' },
};

export type RoughnessId = 'smooth' | 'drawn' | 'steel' | 'galvanized' | 'cast-iron' | 'concrete';

/** Equivalent sand-grain roughness ε (Moody 1944). */
export const ROUGHNESS: Record<RoughnessId, { name: string; eps: number }> = {
  smooth: { name: 'Hydraulically smooth', eps: 0 },
  drawn: { name: 'Drawn tubing (glass, copper)', eps: 1.5e-6 },
  steel: { name: 'Commercial steel', eps: 45e-6 },
  galvanized: { name: 'Galvanized iron', eps: 150e-6 },
  'cast-iron': { name: 'Cast iron', eps: 260e-6 },
  concrete: { name: 'Concrete', eps: 1e-3 },
};

export interface PipeFlowParams {
  fluid: FluidId;
  /** Diameter, m */
  D: number;
  /** Mean velocity, m/s */
  V: number;
  roughness: RoughnessId;
}

export interface PipeFlowResult {
  Re: number;
  regime: Regime;
  f: number;
  fLaminar: number;
  fTurbulent: number;
  relRough: number;
  /** Pressure gradient (Pa/m) */
  dpdx: number;
  /** Wall shear stress τ_w = fρV²/8 (Pa) */
  tauW: number;
  Q: number;
  /** Pumping power per metre of pipe (W/m) */
  powerPerM: number;
  /** Development length (m) */
  entranceLength: number;
  /** Power-law exponent n of the turbulent profile u/u_max = (1 − r/R)^(1/n) */
  n: number;
  uMaxOverV: number;
}

export function pipeFlow(p: PipeFlowParams): PipeFlowResult {
  const fl = FLUIDS[p.fluid];
  const Re = (fl.rho * p.V * p.D) / fl.mu;
  const relRough = ROUGHNESS[p.roughness].eps / p.D;
  const fr = frictionFactor(Re, relRough);
  const dpdx = (fr.f * fl.rho * p.V * p.V) / (2 * p.D);
  const Q = (p.V * Math.PI * p.D * p.D) / 4;
  // Turbulent mean profile: power law with n ≈ 1/√f (Prandtl's estimate), u_max/V = (n+1)(2n+1)/(2n²)
  const n = 1 / Math.sqrt(fr.fTurbulent);
  const uMaxTurb = ((n + 1) * (2 * n + 1)) / (2 * n * n);
  return {
    Re,
    regime: fr.regime,
    f: fr.f,
    fLaminar: fr.fLaminar,
    fTurbulent: fr.fTurbulent,
    relRough,
    dpdx,
    tauW: (fr.f * fl.rho * p.V * p.V) / 8,
    Q,
    powerPerM: dpdx * Q,
    entranceLength: fr.regime === 'laminar' ? 0.05 * Re * p.D : 4.4 * Math.pow(Re, 1 / 6) * p.D,
    n,
    uMaxOverV: fr.regime === 'laminar' ? 2 : uMaxTurb,
  };
}

/** Mean velocity profile u(r)/V for r/R ∈ [0, 1]. */
export function profileShape(regime: Regime, n: number, rOverR: number): number {
  const r = Math.min(1, Math.abs(rOverR));
  const lam = 2 * (1 - r * r);
  const turb = (((n + 1) * (2 * n + 1)) / (2 * n * n)) * Math.pow(1 - r, 1 / n);
  return regime === 'laminar' ? lam : turb;
}

/** Hagen–Poiseuille: Δp = 8μLQ/(πR⁴), identical to f = 64/Re. */
export function poiseuilleDrop(mu: number, L: number, Q: number, R: number): number {
  return (8 * mu * L * Q) / (Math.PI * Math.pow(R, 4));
}
