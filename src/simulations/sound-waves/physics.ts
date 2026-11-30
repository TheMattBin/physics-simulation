/**
 * Sound and standing waves: exact (analytic) solutions throughout, so they can be checked in Node.
 *
 *  1. Strings: y(x, t) = Σ (aₙ cos ωₙt + bₙ sin ωₙt) e^(−σₙt) sin(nπx/L) — the Fourier-mode solution
 *     of the wave equation with fixed ends, plus the stiffness of a real steel wire (inharmonicity).
 *  2. Air columns: open–open and closed–open pipes with the Levine–Schwinger end correction and
 *     the speed of sound of dry air from its temperature.
 *  3. Superposition: Fourier series of square, sawtooth and triangle waves (Gibbs overshoot), beats.
 *  4. A moving point source in still air, solved in retarded time: the Doppler shift, the Mach cone
 *     and the sonic boom for a stationary listener.
 *
 * Units are SI (m, s, Hz, N, kg). No imports, so it runs standalone in Node.
 */

export const TWO_PI = 2 * Math.PI;

// ---------------------------------------------------------------------------------------------
// Air
// ---------------------------------------------------------------------------------------------

const GAMMA_AIR = 1.4;
const R_GAS = 8.314462618; // J/(mol·K)
const M_AIR = 0.0289647; // kg/mol, dry air

/** Speed of sound in dry air, c = √(γRT/M): 331.3 m/s at 0 °C, 343.2 m/s at 20 °C. */
export function speedOfSound(tempC: number): number {
  return Math.sqrt((GAMMA_AIR * R_GAS * (tempC + 273.15)) / M_AIR);
}

// ---------------------------------------------------------------------------------------------
// 1. Strings
// ---------------------------------------------------------------------------------------------

export type Excitation = 'pluck' | 'strike' | 'mode';

export interface StringParams {
  /** Vibrating length L (m) */
  L: number;
  /** Tension T (N) */
  T: number;
  /** Linear density μ (kg/m) */
  mu: number;
  /** Inharmonicity coefficient B = π³Ed⁴/(64TL²) of a stiff wire (0 for an ideal string) */
  B: number;
  excitation: Excitation;
  /** Pluck or hammer position as a fraction of L, in (0, 1) */
  at: number;
  /** Mode number for excitation = 'mode' */
  mode: number;
  /** Decay of the fundamental, 1/s (modes decay at σₙ = σ₁·(1 + κ(n² − 1))) */
  sigma1: number;
  /** Extra damping of the higher modes (internal friction grows with frequency) */
  kappa: number;
}

export interface StringPreset {
  id: string;
  label: string;
  note: string;
  /** Equal-tempered target frequency of the open string (Hz) */
  target: number;
  L: number;
  T: number;
  mu: number;
  /** Plain steel wire diameter (m) for the inharmonicity; 0 for wound or gut strings */
  steelD: number;
  sigma1: number;
  kappa: number;
}

const STEEL_DENSITY = 7850; // kg/m³
const STEEL_E = 200e9; // Pa

/** Linear density of a plain round wire of density ρ and diameter d. */
export function wireDensity(rho: number, d: number): number {
  return (rho * Math.PI * d * d) / 4;
}

/** B = π³ E d⁴ / (64 T L²) for a plain wire (Fletcher 1964). */
export function inharmonicity(E: number, d: number, T: number, L: number): number {
  return (Math.PI ** 3 * E * d ** 4) / (64 * T * L * L);
}

/**
 * Real strings. Tensions are representative manufacturer values; the plain steel strings have
 * their μ from the wire gauge, the wound ones from the tension needed for their pitch.
 */
export const STRING_PRESETS: StringPreset[] = [
  {
    id: 'guitar-e4',
    label: 'Guitar high E',
    note: 'E4',
    target: 329.63,
    L: 0.648,
    T: 72.6,
    mu: wireDensity(STEEL_DENSITY, 0.254e-3),
    steelD: 0.254e-3,
    sigma1: 0.9,
    kappa: 0.01,
  },
  {
    id: 'guitar-e2',
    label: 'Guitar low E',
    note: 'E2',
    target: 82.41,
    L: 0.648,
    T: 73.7,
    mu: 73.7 / (2 * 0.648 * 82.41) ** 2,
    steelD: 0,
    sigma1: 0.6,
    kappa: 0.012,
  },
  {
    id: 'violin-a4',
    label: 'Violin A',
    note: 'A4',
    target: 440,
    L: 0.328,
    T: 50,
    mu: 50 / (2 * 0.328 * 440) ** 2,
    steelD: 0,
    sigma1: 2.5,
    kappa: 0.02,
  },
  {
    id: 'piano-c4',
    label: 'Piano middle C',
    note: 'C4',
    target: 261.63,
    L: 0.62,
    T: 715,
    mu: wireDensity(STEEL_DENSITY, 1.05e-3),
    steelD: 1.05e-3,
    sigma1: 0.7,
    kappa: 0.004,
  },
  {
    id: 'bass-e1',
    label: 'Bass guitar E',
    note: 'E1',
    target: 41.2,
    L: 0.864,
    T: 190,
    mu: 190 / (2 * 0.864 * 41.2) ** 2,
    steelD: 0,
    sigma1: 0.35,
    kappa: 0.015,
  },
];

export function presetB(p: StringPreset): number {
  return p.steelD > 0 ? inharmonicity(STEEL_E, p.steelD, p.T, p.L) : 0;
}

/** Transverse wave speed v = √(T/μ). */
export function stringWaveSpeed(T: number, mu: number): number {
  return Math.sqrt(T / mu);
}

/** Frequency of mode n: fₙ = n·(v/2L)·√(1 + Bn²) (Mersenne–Taylor, stretched by stiffness). */
export function stringModeFrequency(p: Pick<StringParams, 'L' | 'T' | 'mu' | 'B'>, n: number): number {
  return ((n * stringWaveSpeed(p.T, p.mu)) / (2 * p.L)) * Math.sqrt(1 + p.B * n * n);
}

export function modeDecayRate(p: Pick<StringParams, 'sigma1' | 'kappa'>, n: number): number {
  return p.sigma1 * (1 + p.kappa * (n * n - 1));
}

export interface StringModes {
  /** 1-based mode numbers n = 1..N stored at index n − 1 */
  freq: Float64Array;
  omega: Float64Array;
  sigma: Float64Array;
  /** Coefficients of cos ωₙt and sin ωₙt (displacement, m) */
  a: Float64Array;
  b: Float64Array;
}

/** Width of the felt hammer as a fraction of L (excitation = 'strike'). */
export const HAMMER_WIDTH = 0.02;

/**
 * Modal coefficients for an initial shape (pluck: triangle of height `amp` at x = βL), an initial
 * velocity (strike: a narrow hammer of width wL at βL, scaled so the largest mode has amplitude
 * `amp`), or a single standing wave.
 */
export function stringModes(p: StringParams, N: number, amp: number): StringModes {
  const freq = new Float64Array(N);
  const omega = new Float64Array(N);
  const sigma = new Float64Array(N);
  const a = new Float64Array(N);
  const b = new Float64Array(N);
  const beta = Math.min(0.999, Math.max(0.001, p.at));
  for (let i = 0; i < N; i++) {
    const n = i + 1;
    freq[i] = stringModeFrequency(p, n);
    omega[i] = TWO_PI * freq[i];
    sigma[i] = modeDecayRate(p, n);
    if (p.excitation === 'pluck') {
      // Fourier sine coefficients of the triangle: 2h sin(nπβ) / (n²π² β(1 − β))
      a[i] = (2 * amp * Math.sin(n * Math.PI * beta)) / (n * n * Math.PI * Math.PI * beta * (1 - beta));
    } else if (p.excitation === 'strike') {
      // v(x, 0) = V on [β − w/2, β + w/2]: bₙωₙ = (2/L)∫v sin(nπx/L)dx = 4V sin(nπβ) sin(nπw/2)/(nπ)
      b[i] = (4 * Math.sin(n * Math.PI * beta) * Math.sin((n * Math.PI * HAMMER_WIDTH) / 2)) / (n * Math.PI * omega[i]);
    } else if (n === Math.round(p.mode)) {
      a[i] = amp;
    }
  }
  if (p.excitation === 'strike') {
    let max = 0;
    for (let i = 0; i < N; i++) max = Math.max(max, Math.abs(b[i]));
    const s = max > 0 ? amp / max : 0;
    for (let i = 0; i < N; i++) b[i] *= s;
  }
  return { freq, omega, sigma, a, b };
}

/** Displacement y(x, t) at the given positions (m from the nut). */
export function stringShape(L: number, m: StringModes, t: number, xs: ArrayLike<number>, out: Float64Array): Float64Array {
  out.fill(0);
  for (let i = 0; i < m.a.length; i++) {
    if (m.a[i] === 0 && m.b[i] === 0) continue;
    const env = Math.exp(-m.sigma[i] * t);
    const c = (m.a[i] * Math.cos(m.omega[i] * t) + m.b[i] * Math.sin(m.omega[i] * t)) * env;
    if (Math.abs(c) < 1e-15) continue;
    const kn = ((i + 1) * Math.PI) / L;
    for (let j = 0; j < xs.length; j++) out[j] += c * Math.sin(kn * xs[j]);
  }
  return out;
}

/**
 * Amplitude of each mode at t = 0, √(aₙ² + bₙ²): the line spectrum of the displacement. What
 * the bridge (and so the body and the ear) feels is the string's slope there, which weights
 * mode n by a further factor n.
 */
export function modeAmplitudes(m: StringModes): Float64Array {
  return m.a.map((ai, i) => Math.hypot(ai, m.b[i]));
}

/**
 * The sound the bridge picks up: the transverse force T ∂y/∂x at x = 0, normalised to a peak of 1.
 * Modes above 18 kHz (inaudible, and the source of aliasing) are left out.
 */
export function renderStringSound(L: number, m: StringModes, sampleRate: number, seconds: number): Float32Array {
  const n = Math.round(sampleRate * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < m.a.length; i++) {
    if (m.freq[i] > Math.min(18000, 0.45 * sampleRate)) break;
    const w = ((i + 1) * Math.PI) / L;
    const ca = m.a[i] * w;
    const cb = m.b[i] * w;
    if (ca === 0 && cb === 0) continue;
    // Rotate a phasor instead of calling cos/sin for every sample
    const dw = m.omega[i] / sampleRate;
    const decay = Math.exp(-m.sigma[i] / sampleRate);
    const cd = Math.cos(dw);
    const sd = Math.sin(dw);
    let c = 1;
    let s = 0;
    let env = 1;
    for (let k = 0; k < n; k++) {
      out[k] += (ca * c + cb * s) * env;
      const c2 = c * cd - s * sd;
      s = s * cd + c * sd;
      c = c2;
      env *= decay;
    }
  }
  return normalizePeak(out, 0.9, sampleRate);
}

// ---------------------------------------------------------------------------------------------
// 2. Air columns
// ---------------------------------------------------------------------------------------------

export type PipeKind = 'open' | 'closed';

/** End correction of an unflanged open end, Δ = 0.6133 r (Levine & Schwinger 1948). */
export function endCorrection(radius: number): number {
  return 0.6133 * radius;
}

/** Acoustic length: the pressure node sits Δ beyond each open end. */
export function pipeEffectiveLength(kind: PipeKind, L: number, radius: number): number {
  return L + (kind === 'open' ? 2 : 1) * endCorrection(radius);
}

/** Resonance n (1-based): open fₙ = n c/2L′ (all harmonics), closed fₙ = (2n − 1) c/4L′ (odd only). */
export function pipeFrequency(kind: PipeKind, n: number, L: number, radius: number, c: number): number {
  const Le = pipeEffectiveLength(kind, L, radius);
  return kind === 'open' ? (n * c) / (2 * Le) : ((2 * n - 1) * c) / (4 * Le);
}

/** Harmonic number (multiple of the fundamental) of resonance n. */
export function pipeHarmonic(kind: PipeKind, n: number): number {
  return kind === 'open' ? n : 2 * n - 1;
}

/**
 * Standing wave of resonance n at x (m from the left end; for the closed pipe the left end is
 * the closed one). Pressure p and air displacement s are in quadrature and normalised to ±1:
 *   open:   p ∝ sin k(x + Δ),  s ∝ cos k(x + Δ)   (pressure nodes at x = −Δ and L + Δ)
 *   closed: p ∝ cos kx,        s ∝ sin kx         (pressure antinode, displacement node at x = 0)
 */
export function pipeModeShape(kind: PipeKind, n: number, L: number, radius: number, x: number): { p: number; s: number } {
  const Le = pipeEffectiveLength(kind, L, radius);
  if (kind === 'open') {
    const k = (n * Math.PI) / Le;
    const u = x + endCorrection(radius);
    return { p: Math.sin(k * u), s: Math.cos(k * u) };
  }
  const k = ((2 * n - 1) * Math.PI) / (2 * Le);
  return { p: Math.cos(k * x), s: Math.sin(k * x) };
}

/**
 * Resonance-tube experiment: a tuning fork of frequency f over a tube closed by a water surface
 * resonates when the air column is L_m = (2m − 1)c/4f − Δ. Successive resonances are λ/2 apart,
 * which gives c = 2f(L₂ − L₁) without knowing Δ.
 */
export function resonanceTubeLengths(f: number, c: number, radius: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => ((2 * i + 1) * c) / (4 * f) - endCorrection(radius));
}

/**
 * Tone of a pipe: harmonic h of resonance n gets amplitude 1/h (a bright, reed-free spectrum),
 * so a closed pipe sounds hollow because its even harmonics are missing.
 */
export function renderPipeSound(kind: PipeKind, f1: number, sampleRate: number, seconds: number): Float32Array {
  const n = Math.round(sampleRate * seconds);
  const out = new Float32Array(n);
  for (let r = 1; r <= 40; r++) {
    const h = pipeHarmonic(kind, r);
    const f = h * f1;
    if (f > Math.min(12000, 0.45 * sampleRate)) break;
    const amp = 1 / h;
    for (let k = 0; k < n; k++) out[k] += amp * Math.sin((TWO_PI * f * k) / sampleRate);
  }
  return normalizePeak(out, 0.6, sampleRate);
}

// ---------------------------------------------------------------------------------------------
// 3. Superposition: Fourier series and beats
// ---------------------------------------------------------------------------------------------

export type Waveform = 'square' | 'sawtooth' | 'triangle';

/** Sine coefficient bₙ of the unit-amplitude waveform f(θ) = Σ bₙ sin nθ. */
export function fourierCoefficient(w: Waveform, n: number): number {
  if (w === 'square') return n % 2 === 1 ? 4 / (n * Math.PI) : 0;
  if (w === 'sawtooth') return (2 * (n % 2 === 1 ? 1 : -1)) / (n * Math.PI);
  if (n % 2 === 0) return 0;
  return (8 * (((n - 1) / 2) % 2 === 0 ? 1 : -1)) / (n * n * Math.PI * Math.PI);
}

/** The exact waveform over one period θ ∈ [0, 2π) (value at a jump: the midpoint). */
export function waveformValue(w: Waveform, theta: number): number {
  const t = ((theta % TWO_PI) + TWO_PI) % TWO_PI;
  if (w === 'square') return t === 0 || t === Math.PI ? 0 : t < Math.PI ? 1 : -1;
  if (w === 'sawtooth') return t === Math.PI ? 0 : t < Math.PI ? t / Math.PI : t / Math.PI - 2;
  // triangle: 0 at θ = 0, peak 1 at π/2, −1 at 3π/2
  if (t < Math.PI / 2) return (2 * t) / Math.PI;
  if (t < (3 * Math.PI) / 2) return 2 - (2 * t) / Math.PI;
  return (2 * t) / Math.PI - 4;
}

/** Partial sum of the first N harmonics. */
export function partialSum(w: Waveform, N: number, theta: number): number {
  let s = 0;
  for (let n = 1; n <= N; n++) {
    const b = fourierCoefficient(w, n);
    if (b !== 0) s += b * Math.sin(n * theta);
  }
  return s;
}

/** Fraction of the waveform's power carried by the first N harmonics (Parseval). */
export function powerFraction(w: Waveform, N: number): number {
  const total = w === 'square' ? 1 : 1 / 3; // mean square of the unit square, sawtooth, triangle
  let s = 0;
  for (let n = 1; n <= N; n++) s += 0.5 * fourierCoefficient(w, n) ** 2;
  return s / total;
}

export function renderFourierSound(w: Waveform, N: number, f1: number, sampleRate: number, seconds: number): Float32Array {
  const n = Math.round(sampleRate * seconds);
  const out = new Float32Array(n);
  for (let h = 1; h <= N; h++) {
    const b = fourierCoefficient(w, h);
    if (b === 0 || h * f1 > 0.45 * sampleRate) continue;
    const dw = (TWO_PI * h * f1) / sampleRate;
    for (let k = 0; k < n; k++) out[k] += b * Math.sin(dw * k);
  }
  return normalizePeak(out, 0.45, sampleRate);
}

/** Two equal tones: cos 2πf₁t + cos 2πf₂t = 2 cos(π(f₁ − f₂)t) cos(π(f₁ + f₂)t). */
export function beatSignal(f1: number, f2: number, t: number): number {
  return Math.cos(TWO_PI * f1 * t) + Math.cos(TWO_PI * f2 * t);
}

/** Envelope 2|cos(π(f₁ − f₂)t)|: loud–soft at the beat frequency |f₁ − f₂|. */
export function beatEnvelope(f1: number, f2: number, t: number): number {
  return 2 * Math.abs(Math.cos(Math.PI * (f1 - f2) * t));
}

export function renderBeatSound(f1: number, f2: number, sampleRate: number, seconds: number): Float32Array {
  const n = Math.round(sampleRate * seconds);
  const out = new Float32Array(n);
  for (let k = 0; k < n; k++) out[k] = beatSignal(f1, f2, k / sampleRate);
  return normalizePeak(out, 0.45, sampleRate);
}

// ---------------------------------------------------------------------------------------------
// 4. Moving source: Doppler shift, Mach cone, sonic boom
// ---------------------------------------------------------------------------------------------

export interface DopplerParams {
  /** Speed of sound (m/s) */
  c: number;
  /** Source speed (m/s), along +x on the line y = 0 */
  v: number;
  /** Source frequency (Hz) */
  f0: number;
  /** Source position at t = 0 (m) */
  x0: number;
}

export interface Arrival {
  /** Emission time of the sound reaching the listener now */
  te: number;
  /** Distance travelled by that sound */
  r: number;
  /** cos θ between the source velocity and the line from the source (at emission) to the listener */
  cosTheta: number;
  /** Received frequency f₀ / (1 − M cos θ); negative when the sound arrives time-reversed */
  f: number;
}

/**
 * Sounds reaching a stationary listener at (xo, yo) at time t: the emission times tₑ ≤ t with
 * |r_o − r_s(tₑ)| = c(t − tₑ), where r_s(tₑ) = (x₀ + vtₑ, 0). Below Mach 1 there is always
 * exactly one; above it there are none (before the Mach cone arrives) or two.
 */
export function arrivals(p: DopplerParams, t: number, xo: number, yo: number): Arrival[] {
  const { c, v } = p;
  const X = xo - p.x0;
  // (X − v tₑ)² + yo² = c²(t − tₑ)²  →  A tₑ² + B tₑ + C = 0
  const A = v * v - c * c;
  const B = 2 * (c * c * t - v * X);
  const C = X * X + yo * yo - c * c * t * t;
  const roots: number[] = [];
  if (Math.abs(A) < 1e-12 * c * c) {
    if (Math.abs(B) > 1e-15) roots.push(-C / B);
  } else {
    const disc = B * B - 4 * A * C;
    if (disc >= 0) {
      const q = -0.5 * (B + Math.sign(B || 1) * Math.sqrt(disc));
      roots.push(q / A);
      if (q !== 0) roots.push(C / q);
    }
  }
  const M = v / c;
  const out: Arrival[] = [];
  for (const te of roots) {
    if (!(te <= t + 1e-12)) continue;
    const dx = X - v * te;
    const r = Math.hypot(dx, yo);
    const cosTheta = r > 0 ? dx / r : 1;
    out.push({ te, r, cosTheta, f: p.f0 / (1 - M * cosTheta) });
  }
  return out.sort((a, b) => a.te - b.te);
}

/** Mach cone half-angle, sin μ = 1/M (null below Mach 1; at Mach 1 the "cone" is a plane, μ = 90°). */
export function machAngle(M: number): number | null {
  return M >= 1 ? Math.asin(1 / M) : null;
}

/**
 * When the Mach cone reaches a listener at perpendicular distance d from the flight line:
 * the source is then d·√(M² − 1) past the listener, i.e. t = (xo − x₀ + d√(M² − 1))/v.
 */
export function boomTime(p: DopplerParams, xo: number, yo: number): number | null {
  const M = p.v / p.c;
  if (M < 1) return null;
  return (xo - p.x0 + Math.abs(yo) * Math.sqrt(M * M - 1)) / p.v;
}

/**
 * What the listener hears from t₁ to t₂: Σ sin(2πf₀tₑ)·(r_ref/r) over the arrivals (a point source
 * in 3D, still air; the 1/r spreading only). Phase is carried by the emission time, so the
 * Doppler shift, the time-reversed branch and the boom where two arrivals merge all come out of
 * the geometry by themselves. Normalised to peak `peak`.
 */
export function renderDopplerSound(
  p: DopplerParams,
  xo: number,
  yo: number,
  t1: number,
  t2: number,
  sampleRate: number,
  peak = 0.6,
): Float32Array {
  const n = Math.max(0, Math.round(sampleRate * (t2 - t1)));
  const out = new Float32Array(n);
  const rRef = Math.max(5, Math.abs(yo));
  for (let k = 0; k < n; k++) {
    const t = t1 + k / sampleRate;
    for (const a of arrivals(p, t, xo, yo)) {
      out[k] += (Math.sin(TWO_PI * p.f0 * a.te) * rRef) / Math.max(a.r, rRef);
    }
  }
  return normalizePeak(out, peak, sampleRate);
}

// ---------------------------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------------------------

/** Scale to the given peak and add 5 ms fades so playback starts and stops without a click. */
export function normalizePeak(buf: Float32Array, peak: number, sampleRate: number): Float32Array {
  let max = 0;
  for (let i = 0; i < buf.length; i++) max = Math.max(max, Math.abs(buf[i]));
  const s = max > 0 ? peak / max : 0;
  const fade = Math.min(Math.floor(buf.length / 2), Math.round(0.005 * sampleRate));
  for (let i = 0; i < buf.length; i++) {
    let g = s;
    if (i < fade) g *= i / fade;
    else if (i >= buf.length - fade) g *= (buf.length - 1 - i) / fade;
    buf[i] *= g;
  }
  return buf;
}

/** Equal-tempered note name and cents offset of a frequency (A4 = 440 Hz). */
export function noteName(f: number): { name: string; cents: number } {
  if (!(f > 0)) return { name: '—', cents: 0 };
  const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const semis = 12 * Math.log2(f / 440) + 57; // semitones above C0
  const k = Math.round(semis);
  return { name: `${names[((k % 12) + 12) % 12]}${Math.floor(k / 12)}`, cents: Math.round(100 * (semis - k)) };
}
