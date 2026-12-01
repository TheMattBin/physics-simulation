// ============================================================================
// Physical constants (SI; h, c, k_B and e are exact since the 2019 SI redefinition)
// ============================================================================

export const H = 6.62607015e-34;
export const C = 299792458;
export const KB = 1.380649e-23;
export const QE = 1.602176634e-19;
/** Stefan–Boltzmann constant σ = 2π⁵k⁴/(15h³c²) (W m⁻² K⁻⁴) */
export const SIGMA = (2 * Math.PI ** 5 * KB ** 4) / (15 * H ** 3 * C ** 2);
/** hc in eV·nm (photon energy E[eV] = HC_EV_NM / λ[nm]) */
export const HC_EV_NM = ((H * C) / QE) * 1e9;
/** Root of x = 5(1 − e⁻ˣ): the peak of B_λ sits at hc/(λkT) = X_WIEN_LAMBDA */
export const X_WIEN_LAMBDA = 4.965114231744276;
/** Root of x = 3(1 − e⁻ˣ): the peak of B_ν sits at hν/kT = X_WIEN_NU */
export const X_WIEN_NU = 2.821439372122079;
/** Wien displacement constant b = hc/(k·X_WIEN_LAMBDA) (m K) */
export const WIEN_B = (H * C) / (KB * X_WIEN_LAMBDA);
/** Riemann ζ(3) (Apéry's constant) */
export const ZETA3 = 1.2020569031595942;

// ============================================================================
// Photoelectric effect
// ============================================================================

export interface Metal {
  id: string;
  label: string;
  /** Work function φ (eV): typical polycrystalline value; real surfaces vary by a few tenths of an eV */
  phi: number;
}

export const METALS: readonly Metal[] = [
  { id: 'cs', label: 'Caesium', phi: 2.1 },
  { id: 'k', label: 'Potassium', phi: 2.29 },
  { id: 'na', label: 'Sodium', phi: 2.36 },
  { id: 'ca', label: 'Calcium', phi: 2.87 },
  { id: 'mg', label: 'Magnesium', phi: 3.66 },
  { id: 'zn', label: 'Zinc', phi: 4.3 },
  { id: 'cu', label: 'Copper', phi: 4.7 },
];

/** Mercury arc lines (nm) isolated with filters, as in Millikan's 1916 measurement of h */
export const HG_LINES: readonly { nm: number; label: string }[] = [
  { nm: 253.7, label: '253.7 UV' },
  { nm: 296.7, label: '296.7 UV' },
  { nm: 312.6, label: '312.6 UV' },
  { nm: 365.0, label: '365.0 UV' },
  { nm: 404.7, label: '404.7 violet' },
  { nm: 435.8, label: '435.8 blue' },
  { nm: 546.1, label: '546.1 green' },
  { nm: 577.0, label: '577.0 yellow' },
];

export function photonEnergyEv(lambdaNm: number): number {
  return HC_EV_NM / lambdaNm;
}

export function frequencyHz(lambdaNm: number): number {
  return C / (lambdaNm * 1e-9);
}

/** Longest wavelength that can free an electron: λ₀ = hc/φ (nm) */
export function thresholdNm(phi: number): number {
  return HC_EV_NM / phi;
}

/** Einstein: K_max = hf − φ (eV), zero below threshold */
export function kMaxEv(lambdaNm: number, phi: number): number {
  return Math.max(0, photonEnergyEv(lambdaNm) - phi);
}

/** Electrons emitted per incident photon at the top of the yield curve (illustrative clean-metal value) */
export const YIELD_MAX = 5e-4;
/** Above threshold by this much (eV) the yield has reached YIELD_MAX */
export const YIELD_RISE_EV = 0.5;

/**
 * Quantum yield: zero below threshold, then Fowler's T = 0 law Y ∝ (hf − φ)² near threshold,
 * levelling off at YIELD_MAX once hf − φ ≥ YIELD_RISE_EV.
 */
export function quantumYield(lambdaNm: number, phi: number): number {
  const x = kMaxEv(lambdaNm, phi) / YIELD_RISE_EV;
  return YIELD_MAX * (x >= 1 ? 1 : x * x);
}

/** Photons per second in a beam of power P (W) */
export function photonRate(powerW: number, lambdaNm: number): number {
  return powerW / (photonEnergyEv(lambdaNm) * QE);
}

/** Saturation photocurrent (A): every emitted electron collected */
export function saturationCurrent(powerW: number, lambdaNm: number, phi: number): number {
  return QE * quantumYield(lambdaNm, phi) * photonRate(powerW, lambdaNm);
}

/**
 * Fraction of emitted electrons that reach the collector at anode-minus-cathode voltage V.
 * Plane-parallel electrodes at T = 0 (Fowler–DuBridge): electrons must carry more energy
 * across the gap than e|V|, which acts like raising the work function, so the collected
 * fraction is ((K_max − e|V|)/K_max)² for retarding V; any V ≥ 0 collects them all.
 */
export function collectedFraction(voltage: number, kMax: number): number {
  if (kMax <= 0) return 0;
  if (voltage >= 0) return 1;
  const r = -voltage;
  if (r >= kMax) return 0;
  const q = (kMax - r) / kMax;
  return q * q;
}

export interface PhotoParams {
  lambdaNm: number;
  phi: number;
  /** Light power reaching the cathode (W) */
  powerW: number;
}

/** Noise-free photocurrent (A) at anode-minus-cathode voltage V */
export function photocurrent(p: PhotoParams, voltage: number): number {
  return saturationCurrent(p.powerW, p.lambdaNm, p.phi) * collectedFraction(voltage, kMaxEv(p.lambdaNm, p.phi));
}

/**
 * Energy an emitted electron carries along the gap (eV), sampled so that
 * P(E_n > x) = ((K_max − x)/K_max)², matching collectedFraction: E_n = K_max (1 − √u).
 */
export function sampleNormalEnergy(kMax: number, rand: () => number): number {
  return kMax * (1 - Math.sqrt(rand()));
}

/** Standard normal deviate (Box–Muller) from a uniform source */
export function gaussian(rand: () => number): number {
  const u = Math.max(1e-300, rand());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Picoammeter noise (A, one standard deviation of a single reading) */
export const AMMETER_NOISE = 2e-12;

/**
 * Wave-picture estimate of the delay before the first electron could escape: an atom-sized
 * absorber (cross-section σ_atom) soaking up energy from irradiance I until it has φ.
 */
export const ATOM_CROSS_SECTION = 1e-19;
export function classicalDelaySeconds(powerW: number, areaM2: number, phi: number): number {
  const irradiance = powerW / areaM2;
  return (phi * QE) / Math.max(1e-300, irradiance * ATOM_CROSS_SECTION);
}

export interface LineFit {
  slope: number;
  intercept: number;
  /** Standard error of the slope (NaN with fewer than 3 points) */
  slopeErr: number;
  n: number;
}

/** Ordinary least squares y = slope·x + intercept */
export function fitLine(points: readonly { x: number; y: number }[]): LineFit | null {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0;
  let sxy = 0;
  for (const p of points) {
    sxx += (p.x - mx) ** 2;
    sxy += (p.x - mx) * (p.y - my);
  }
  if (sxx <= 0) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let ssr = 0;
  for (const p of points) ssr += (p.y - (slope * p.x + intercept)) ** 2;
  const slopeErr = n > 2 ? Math.sqrt(ssr / (n - 2) / sxx) : NaN;
  return { slope, intercept, slopeErr, n };
}

export interface IVPoint {
  /** Anode-minus-cathode voltage (V) */
  V: number;
  /** Measured current (A) */
  I: number;
}

/**
 * Stopping voltage (V, positive) from the foot of a retarding curve. With the plane-parallel
 * collection law √I = √I_sat (K_max − e|V|)/K_max, so √I is a straight line in V that reaches zero
 * exactly at V = −V_s. Fitting that line to readings well above the noise (I > minCurrent) and
 * extrapolating avoids the bias of "the first reading that looks like zero", which misses the
 * part of the foot hidden in the noise. Returns null without at least 3 usable readings.
 */
export function extrapolateStoppingVoltage(points: readonly IVPoint[], minCurrent: number): number | null {
  const use = points.filter((p) => p.V < 0 && p.I > minCurrent).map((p) => ({ x: p.V, y: Math.sqrt(p.I) }));
  if (use.length < 3) return null;
  const fit = fitLine(use);
  if (!fit || !(fit.slope > 0)) return null;
  return fit.intercept / fit.slope;
}

// ============================================================================
// Blackbody radiation
// ============================================================================

/** Planck spectral radiance B_λ (W sr⁻¹ m⁻³) */
export function planckLambda(lambdaM: number, T: number): number {
  const x = (H * C) / (lambdaM * KB * T);
  if (x > 700) return 0;
  return (2 * H * C * C) / lambdaM ** 5 / Math.expm1(x);
}

/** Rayleigh–Jeans (classical equipartition) B_λ = 2ckT/λ⁴ */
export function rayleighJeansLambda(lambdaM: number, T: number): number {
  return (2 * C * KB * T) / lambdaM ** 4;
}

/** Wien's approximation B_λ = (2hc²/λ⁵) e^(−hc/λkT) */
export function wienLambda(lambdaM: number, T: number): number {
  const x = (H * C) / (lambdaM * KB * T);
  return ((2 * H * C * C) / lambdaM ** 5) * Math.exp(-x);
}

/** Wavelength of the B_λ peak (m) */
export function peakLambda(T: number): number {
  return WIEN_B / T;
}

/** Frequency of the B_ν peak (Hz): not c/λ_max, since the two spectra weight bands differently */
export function peakFrequency(T: number): number {
  return (X_WIEN_NU * KB * T) / H;
}

/** Radiant exitance σT⁴ (W m⁻²) */
export function totalExitance(T: number): number {
  return SIGMA * T ** 4;
}

/** Mean photon energy (J): (π⁴ / 30ζ(3)) kT ≈ 2.701 kT */
export function meanPhotonEnergy(T: number): number {
  return ((Math.PI ** 4) / (30 * ZETA3)) * KB * T;
}

/**
 * Fraction of σT⁴ emitted at wavelengths below λ: (15/π⁴) Σₙ e^(−nx)(x³/n + 3x²/n² + 6x/n³ + 6/n⁴),
 * x = hc/(λkT). Every term is positive, so the sum converges (slowest, like Σ6/n⁴, as x → 0).
 */
export function fractionBelow(lambdaM: number, T: number): number {
  if (!(lambdaM > 0)) return 0;
  if (!Number.isFinite(lambdaM)) return 1;
  const x = (H * C) / (lambdaM * KB * T);
  if (x > 700) return 0;
  let sum = 0;
  for (let n = 1; n <= 20000; n++) {
    const e = Math.exp(-n * x);
    const term = e * (x ** 3 / n + (3 * x * x) / n ** 2 + (6 * x) / n ** 3 + 6 / n ** 4);
    sum += term;
    if (term < 1e-17 * sum) break;
  }
  return Math.min(1, (15 / Math.PI ** 4) * sum);
}

export function bandFraction(lambda1M: number, lambda2M: number, T: number): number {
  return Math.max(0, fractionBelow(lambda2M, T) - fractionBelow(lambda1M, T));
}

// ============================================================================
// Colour: CIE 1931 2° observer (Wyman, Sloan & Shirley 2013 multi-lobe fit) → sRGB
// ============================================================================

function lobe(lambdaNm: number, mu: number, left: number, right: number): number {
  const t = (lambdaNm - mu) * (lambdaNm < mu ? left : right);
  return Math.exp(-0.5 * t * t);
}

/** CIE 1931 colour-matching functions x̄, ȳ, z̄ (fit error ~2e-4, below observer variability) */
export function cieXYZ(lambdaNm: number): [number, number, number] {
  const x =
    0.362 * lobe(lambdaNm, 442.0, 0.0624, 0.0374) +
    1.056 * lobe(lambdaNm, 599.8, 0.0264, 0.0323) -
    0.065 * lobe(lambdaNm, 501.1, 0.049, 0.0382);
  const y = 0.821 * lobe(lambdaNm, 568.8, 0.0213, 0.0247) + 0.286 * lobe(lambdaNm, 530.9, 0.0613, 0.0322);
  const z = 1.217 * lobe(lambdaNm, 437.0, 0.0845, 0.0278) + 0.681 * lobe(lambdaNm, 459.0, 0.0385, 0.0725);
  return [x, y, z];
}

/** Tristimulus XYZ of a blackbody (arbitrary scale), integrated 360–830 nm at 1 nm */
export function blackbodyXYZ(T: number): [number, number, number] {
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (let nm = 360; nm <= 830; nm++) {
    const b = planckLambda(nm * 1e-9, T);
    const [xb, yb, zb] = cieXYZ(nm);
    X += b * xb;
    Y += b * yb;
    Z += b * zb;
  }
  return [X, Y, Z];
}

export function chromaticity(xyz: readonly [number, number, number]): [number, number] {
  const s = xyz[0] + xyz[1] + xyz[2];
  return s > 0 ? [xyz[0] / s, xyz[1] / s] : [1 / 3, 1 / 3];
}

function srgbGamma(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/**
 * Displayable sRGB (0–255) for a colour given in XYZ: brightest channel set to 1, colours
 * outside the sRGB gamut pulled toward white just enough to be shown.
 */
export function xyzToDisplayRgb(xyz: readonly [number, number, number]): [number, number, number] {
  const [X, Y, Z] = xyz;
  let r = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  let g = -0.969266 * X + 1.8760108 * Y + 0.041556 * Z;
  let b = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
  const lo = Math.min(r, g, b);
  if (lo < 0) {
    r -= lo;
    g -= lo;
    b -= lo;
  }
  const hi = Math.max(r, g, b);
  if (hi <= 0) return [0, 0, 0];
  return [r / hi, g / hi, b / hi].map((c) => Math.round(255 * srgbGamma(Math.min(1, c)))) as [number, number, number];
}

/**
 * Display colour of monochromatic light (Bruton's piecewise approximation, 380–780 nm, dimmed toward
 * both ends). Single wavelengths lie outside the sRGB gamut, so any on-screen rendering is a stand-in;
 * this one keeps the familiar rainbow order. Returns null outside the visible range.
 */
export function spectralColor(lambdaNm: number): [number, number, number] | null {
  const l = lambdaNm;
  if (l < 380 || l > 780) return null;
  let r = 0;
  let g = 0;
  let b = 0;
  if (l < 440) {
    r = (440 - l) / 60;
    b = 1;
  } else if (l < 490) {
    g = (l - 440) / 50;
    b = 1;
  } else if (l < 510) {
    g = 1;
    b = (510 - l) / 20;
  } else if (l < 580) {
    r = (l - 510) / 70;
    g = 1;
  } else if (l < 645) {
    r = 1;
    g = (645 - l) / 65;
  } else {
    r = 1;
  }
  const f = l < 420 ? 0.3 + (0.7 * (l - 380)) / 40 : l > 700 ? 0.3 + (0.7 * (780 - l)) / 80 : 1;
  return [r, g, b].map((c) => Math.round(255 * Math.pow(c * f, 0.8))) as [number, number, number];
}

/** Luminous efficacy of 555 nm light (lm/W): links radiance to luminance via ȳ */
export const KM = 683;

/** Luminance of a blackbody surface (cd/m²): 683 ∫ B_λ ȳ dλ over 360–830 nm */
export function blackbodyLuminance(T: number): number {
  let sum = 0;
  for (let nm = 360; nm <= 830; nm++) sum += planckLambda(nm * 1e-9, T) * cieXYZ(nm)[1];
  return KM * sum * 1e-9;
}

/** Draper point: around this temperature (K) a hot body starts to glow a dull red in the dark */
export const DRAPER_T = 798;

/**
 * Sample x = hν/kT of one emitted photon: the photon number spectrum is ∝ x²/(eˣ − 1).
 * Rejection under its maximum (0.6476 at x ≈ 1.594) with x ≤ 30 (the tail beyond holds < 1e-10).
 */
export function samplePhotonX(rand: () => number): number {
  const fMax = 0.6476;
  for (;;) {
    const x = 30 * rand();
    if (x <= 0) continue;
    if (rand() * fMax <= (x * x) / Math.expm1(x)) return x;
  }
}

/** Wavelength (m) of a photon with x = hν/kT */
export function photonWavelength(x: number, T: number): number {
  return (H * C) / (x * KB * T);
}

export interface BlackbodyPreset {
  id: string;
  label: string;
  T: number;
}

export const BLACKBODY_PRESETS: readonly BlackbodyPreset[] = [
  { id: 'cmb', label: 'Cosmic background', T: 2.72548 },
  { id: 'body', label: 'Human skin', T: 307 },
  { id: 'stove', label: 'Red-hot stove', T: 1000 },
  { id: 'bulb', label: 'Light bulb filament', T: 2700 },
  { id: 'betelgeuse', label: 'Betelgeuse', T: 3600 },
  { id: 'sun', label: 'Sun', T: 5772 },
  { id: 'sirius', label: 'Sirius A', T: 9940 },
  { id: 'rigel', label: 'Rigel', T: 12100 },
];
