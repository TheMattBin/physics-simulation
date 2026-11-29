/**
 * 2D Square-Lattice Ising Model Physics Engine:
 *   H = −J ∑_{⟨i,j⟩} s_i s_j − h ∑_i s_i,   s_i ∈ {−1, +1}
 * on an L × L periodic torus (default L = 128, N = 16,384 spins).
 *
 * Includes:
 *  • Precomputed-table Checkerboard Metropolis single-spin updates (Glauber/Model-A kinetics)
 *  • True O(N)-per-sweep Wolff cluster updates (sparse cluster buffer cleanup, exact Zeeman
 *    detailed balance + Metropolis sweep for any h ≠ 0, and global Z₂ gauge locking at h = 0
 *    so majority-cluster flips never strobe the display below T_c)
 *  • Onsager (1944) & Yang (1952) exact thermodynamic solutions: T_c, spontaneous magnetization
 *    m_Onsager(T), internal energy u_Onsager(T) via AGM complete elliptic integral K(κ), and c_V(T)
 *  • Exact integer bond/magnetization bookkeeping, radial spin-spin correlation G(r), and
 *    domain-wall length scale ξ_dom.
 *
 * Zero React/DOM imports for standalone Node verification.
 */

export const LATTICE_L = 128;
export const LATTICE_N = LATTICE_L * LATTICE_L; // 16,384 spins
export const ONSAGER_TC = 2 / Math.log(1 + Math.SQRT2); // ≈ 2.269185314213022

export type IsingScenario = 'phase' | 'hysteresis' | 'correlations';
export type McAlgorithm = 'metropolis' | 'wolff';
export type CouplingSign = 1 | -1; // +1 Ferromagnetic, −1 Antiferromagnetic (Néel)

export interface IsingConfig {
  temperature: number; // T in units of |J|/k_B ∈ [0.4, 5.0]
  externalField: number; // h in units of |J|/μ_B ∈ [−1.5, +1.5]
  coupling: CouplingSign; // +1 or −1
  algorithm: McAlgorithm;
}

export interface PhaseSamplePoint {
  temperature: number;
  absMag: number;
  energyPerSpin: number;
}

export interface IsingLattice {
  L: number;
  N: number;
  spins: Int8Array; // +1 or −1, row-major y * L + x
  inCluster: Uint8Array; // sparse O(|C|) BFS membership scratchpad (always zero between calls)
  wolffQueue: Int32Array; // BFS queue of length N
  lastCluster: Uint8Array; // 1 on sites visually highlighted as most recent flipped cluster
  lastClusterIndices: Int32Array; // indices currently set to 1 in lastCluster for O(|C|) clearing
  lastClusterSize: number;
  sumSpins: number; // exact integer M = ∑_i s_i
  sumStaggered: number; // exact integer M_stag = ∑_{x,y} (−1)^(x+y) s_{x,y}
  sumBonds: number; // exact integer B = ∑_{⟨i,j⟩} s_i s_j (2N undirected nearest-neighbor bonds)
  sweeps: number; // Monte Carlo sweeps elapsed
  avgClusterSize: number; // moving average of grown Wolff cluster sizes for O(N) batching
  needsScaleProbe: boolean; // run 1 probe cluster after T/J/spin resets so K adapts on sweep 1
  rngState: number; // deterministic Mulberry32 Weyl-sequence counter
}

function nextUniform(lat: IsingLattice): number {
  const s = (lat.rngState + 0x6d2b79f5) | 0;
  lat.rngState = s;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function clearLastClusterHighlight(lat: IsingLattice): void {
  const n = lat.lastClusterSize;
  const idxArr = lat.lastClusterIndices;
  const mask = lat.lastCluster;
  for (let i = 0; i < n; i++) {
    mask[idxArr[i]] = 0;
  }
  lat.lastClusterSize = 0;
}

/**
 * Reset the adaptive Wolff cluster-size estimate whenever (T, J, h) or spin state changes
 * abruptly so batch sizing K = round(N / avgClusterSize) adapts immediately without stalling.
 */
export function resetWolffClusterScale(lat: IsingLattice): void {
  lat.needsScaleProbe = true;
  clearLastClusterHighlight(lat);
}

/**
 * Recompute exact integer M, M_stag, and nearest-neighbor bond sum B = ∑_{x,y} s_{x,y}(s_{x+1,y} + s_{x,y+1}).
 */
export function recomputeExactTotals(lat: IsingLattice): void {
  const { L, spins } = lat;
  let m = 0;
  let mStag = 0;
  let bonds = 0;

  for (let y = 0; y < L; y++) {
    const row = y * L;
    const nextRow = (y + 1 === L ? 0 : y + 1) * L;
    for (let x = 0; x < L; x++) {
      const s = spins[row + x];
      m += s;
      mStag += ((x + y) & 1) === 0 ? s : -s;
      const xRight = x + 1 === L ? 0 : x + 1;
      bonds += s * (spins[row + xRight] + spins[nextRow + x]);
    }
  }

  lat.sumSpins = m;
  lat.sumStaggered = mStag;
  lat.sumBonds = bonds;
}

export function createIsingLattice(
  initMode: 'all-up' | 'all-down' | 'random' | 'neel' = 'random',
  seed = 1337,
  sizeL = LATTICE_L,
): IsingLattice {
  const N = sizeL * sizeL;
  const lat: IsingLattice = {
    L: sizeL,
    N,
    spins: new Int8Array(N),
    inCluster: new Uint8Array(N),
    wolffQueue: new Int32Array(N),
    lastCluster: new Uint8Array(N),
    lastClusterIndices: new Int32Array(N),
    lastClusterSize: 0,
    sumSpins: 0,
    sumStaggered: 0,
    sumBonds: 0,
    sweeps: 0,
    avgClusterSize: 16,
    needsScaleProbe: true,
    rngState: seed | 0,
  };
  resetLatticeSpins(lat, initMode);
  return lat;
}

export function resetLatticeSpins(
  lat: IsingLattice,
  mode: 'all-up' | 'all-down' | 'random' | 'neel',
): void {
  const { L, spins } = lat;
  clearLastClusterHighlight(lat);
  lat.sweeps = 0;
  lat.avgClusterSize = 16;
  lat.needsScaleProbe = true;

  for (let y = 0; y < L; y++) {
    const row = y * L;
    for (let x = 0; x < L; x++) {
      if (mode === 'all-up') spins[row + x] = 1;
      else if (mode === 'all-down') spins[row + x] = -1;
      else if (mode === 'neel') spins[row + x] = ((x + y) & 1) === 0 ? 1 : -1;
      else spins[row + x] = nextUniform(lat) < 0.5 ? 1 : -1;
    }
  }
  recomputeExactTotals(lat);
}

/**
 * Total Hamiltonian energy H = −J · B − h · M and intensive observables per spin.
 */
export function computeInstantObservables(
  lat: IsingLattice,
  cfg: IsingConfig,
): {
  magnetization: number; // m = M / N ∈ [−1, +1]
  staggeredMag: number; // m_stag = M_stag / N ∈ [−1, +1]
  orderParameter: number; // |m| for J = +1, |m_stag| for J = −1
  energyPerSpin: number; // u = H / N
  domainWallDensity: number; // fraction of frustrated bonds ∈ [0, 1]
  domainScaleSites: number; // characteristic domain size ξ_dom ≈ 1 / max(1/L, wallDensity * 2)
} {
  const invN = 1 / lat.N;
  const magnetization = lat.sumSpins * invN;
  const staggeredMag = lat.sumStaggered * invN;
  const orderParameter = cfg.coupling === 1 ? Math.abs(magnetization) : Math.abs(staggeredMag);
  const totalEnergy = -cfg.coupling * lat.sumBonds - cfg.externalField * lat.sumSpins;
  const energyPerSpin = totalEnergy * invN;

  const wallDensity = Math.max(0, (2 * lat.N - cfg.coupling * lat.sumBonds) / (4 * lat.N));
  const domainScaleSites = Math.min(lat.L, 1 / Math.max(1 / lat.L, wallDensity * 2));

  return {
    magnetization,
    staggeredMag,
    orderParameter,
    energyPerSpin,
    domainWallDensity: wallDensity,
    domainScaleSites,
  };
}

/**
 * Perform one full Checkerboard Metropolis sweep (N single-spin flip proposals).
 * Uses a 10-entry Boltzmann lookup table indexed by (s ∈ {−1,+1}, nnSum ∈ {−4,−2,0,2,4})
 * so zero Math.exp calls occur inside the spin loop.
 */
export function stepMetropolisSweep(lat: IsingLattice, cfg: IsingConfig): void {
  const { L, spins } = lat;
  const T = Math.max(0.05, cfg.temperature);
  const beta = 1 / T;
  const J = cfg.coupling;
  const h = cfg.externalField;

  const acceptProb = new Float64Array(10);
  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const s = sIdx === 1 ? 1 : -1;
    for (let k = 0; k < 5; k++) {
      const nnSum = -4 + 2 * k;
      const dE = 2 * s * (J * nnSum + h);
      acceptProb[sIdx * 5 + k] = dE <= 0 ? 1.0 : Math.exp(-beta * dE);
    }
  }

  let m = lat.sumSpins;
  let mStag = lat.sumStaggered;
  let bonds = lat.sumBonds;

  for (let parity = 0; parity < 2; parity++) {
    for (let y = 0; y < L; y++) {
      const row = y * L;
      const upRow = (y === 0 ? L - 1 : y - 1) * L;
      const dnRow = (y + 1 === L ? 0 : y + 1) * L;
      const xStart = (y + parity) & 1;

      for (let x = xStart; x < L; x += 2) {
        const idx = row + x;
        const s = spins[idx];
        const xLeft = x === 0 ? L - 1 : x - 1;
        const xRight = x + 1 === L ? 0 : x + 1;
        const nnSum =
          spins[row + xLeft] + spins[row + xRight] + spins[upRow + x] + spins[dnRow + x];

        const lutIdx = (s > 0 ? 5 : 0) + ((nnSum + 4) >> 1);
        const pAcc = acceptProb[lutIdx];
        if (pAcc >= 1.0 || nextUniform(lat) < pAcc) {
          spins[idx] = -s;
          const ds = -2 * s;
          m += ds;
          mStag += ((x + y) & 1) === 0 ? ds : -ds;
          bonds += ds * nnSum;
        }
      }
    }
  }

  lat.sumSpins = m;
  lat.sumStaggered = mStag;
  lat.sumBonds = bonds;
  clearLastClusterHighlight(lat);
  lat.sweeps += 1;
}

/**
 * Grow and propose flipping a single Wolff cluster in strict O(|C|) time (clearing only the
 * visited queue entries in `inCluster`, never touching the rest of the lattice).
 * Returns { grownSize, accepted }.
 */
export function stepWolffCluster(
  lat: IsingLattice,
  cfg: IsingConfig,
  syncTotals = true,
  recordHighlight = true,
): { grownSize: number; accepted: boolean } {
  const { L, N, spins, inCluster, wolffQueue } = lat;
  const T = Math.max(0.05, cfg.temperature);
  const pAdd = 1 - Math.exp(-2 / T);
  const J = cfg.coupling;
  const h = cfg.externalField;

  const seed = Math.min(N - 1, Math.floor(nextUniform(lat) * N));
  wolffQueue[0] = seed;
  inCluster[seed] = 1;
  let head = 0;
  let tail = 1;
  let clusterSpinSum = 0;

  while (head < tail) {
    const cur = wolffQueue[head++];
    const sCur = spins[cur];
    clusterSpinSum += sCur;
    const targetSpin = J === 1 ? sCur : -sCur;

    const y = Math.floor(cur / L);
    const x = cur - y * L;
    const row = y * L;

    const nRight = row + (x + 1 === L ? 0 : x + 1);
    if (!inCluster[nRight] && spins[nRight] === targetSpin && nextUniform(lat) < pAdd) {
      inCluster[nRight] = 1;
      wolffQueue[tail++] = nRight;
    }
    const nLeft = row + (x === 0 ? L - 1 : x - 1);
    if (!inCluster[nLeft] && spins[nLeft] === targetSpin && nextUniform(lat) < pAdd) {
      inCluster[nLeft] = 1;
      wolffQueue[tail++] = nLeft;
    }
    const nDown = (y + 1 === L ? 0 : y + 1) * L + x;
    if (!inCluster[nDown] && spins[nDown] === targetSpin && nextUniform(lat) < pAdd) {
      inCluster[nDown] = 1;
      wolffQueue[tail++] = nDown;
    }
    const nUp = (y === 0 ? L - 1 : y - 1) * L + x;
    if (!inCluster[nUp] && spins[nUp] === targetSpin && nextUniform(lat) < pAdd) {
      inCluster[nUp] = 1;
      wolffQueue[tail++] = nUp;
    }
  }

  // Sparse O(|C|) cleanup of BFS membership table
  for (let k = 0; k < tail; k++) {
    inCluster[wolffQueue[k]] = 0;
  }

  // Exact Zeeman acceptance when h ≠ 0: ΔM = −2 · clusterSpinSum => ΔE_Z = +2 h clusterSpinSum
  const dEZeeman = 2 * h * clusterSpinSum;
  const accepted = dEZeeman <= 0 || nextUniform(lat) < Math.exp(-dEZeeman / T);

  if (accepted) {
    for (let k = 0; k < tail; k++) {
      const idx = wolffQueue[k];
      spins[idx] = -spins[idx];
    }
    if (recordHighlight) {
      clearLastClusterHighlight(lat);
      // Only tint non-percolating clusters (≤ 45% of lattice) so full-sea flips never flash violet
      if (tail <= 0.45 * N) {
        const { lastCluster, lastClusterIndices } = lat;
        for (let k = 0; k < tail; k++) {
          const idx = wolffQueue[k];
          lastCluster[idx] = 1;
          lastClusterIndices[k] = idx;
        }
        lat.lastClusterSize = tail;
      }
    }
    if (syncTotals) {
      recomputeExactTotals(lat);
      if (Math.abs(h) <= 1e-9) enforceZeroFieldGaugeSymmetry(lat, J);
    }
    lat.sweeps += tail / N;
  }

  return { grownSize: tail, accepted };
}

/**
 * At h = 0, H = −J ∑ s_i s_j is strictly invariant under global Z₂ inversion s_i -> −s_i.
 * Locking the majority order parameter ≥ 0 (M ≥ 0 for J = +1; M_stag ≥ 0 for J = −1)
 * prevents system-spanning Wolff cluster flips below T_c from strobing the entire lattice
 * at ~14 Hz (WCAG photosensitivity hazard) without altering any thermodynamic or correlation
 * observable whatsoever.
 */
function enforceZeroFieldGaugeSymmetry(lat: IsingLattice, coupling: CouplingSign): void {
  const orderSigned = coupling === 1 ? lat.sumSpins : lat.sumStaggered;
  if (orderSigned >= 0) return;
  const { spins } = lat;
  for (let i = 0; i < spins.length; i++) {
    spins[i] = -spins[i];
  }
  lat.sumSpins = -lat.sumSpins;
  lat.sumStaggered = -lat.sumStaggered;
}

/**
 * Advance one full O(N)-work Wolff sweep:
 *  • Chooses a deterministic cluster count K = clamp(round(N / avgClusterSize), 1, N) BEFORE
 *    the batch (avoiding stopping-time size bias while flipping ~N spins even at high T).
 *  • Updates avgClusterSize from every grown cluster, accepted or field-rejected, since growth
 *    is the CPU cost that K is budgeting.
 *  • Ends the batch early once it has grown 4N spins and re-probes the scale next sweep. At
 *    equilibrium K·⟨|C|⟩ ≈ N, so this only binds when the estimate is stale (e.g. a Néel lattice
 *    switched to J = +1: the probe sees 1-spin clusters, K = N, then clusters percolate mid-batch
 *    and the work would be ~K·N, a multi-second freeze). Such transients fall in the burn-in.
 *  • Whenever h ≠ 0, supplements with 1 Checkerboard Metropolis sweep so single-spin Zeeman
 *    relaxation never freezes when large clusters are field-rejected.
 */
export function stepWolffSweep(lat: IsingLattice, cfg: IsingConfig): void {
  const hasField = Math.abs(cfg.externalField) > 1e-9;
  clearLastClusterHighlight(lat);

  if (lat.needsScaleProbe) {
    // 2 quick probe clusters calibrate avgClusterSize immediately before choosing K
    const p1 = stepWolffCluster(lat, cfg, false, false);
    const p2 = stepWolffCluster(lat, cfg, false, false);
    lat.avgClusterSize = Math.max(1, 0.5 * (p1.grownSize + p2.grownSize));
    lat.needsScaleProbe = false;
  }

  const K = Math.max(1, Math.min(lat.N, Math.round(lat.N / Math.max(1, lat.avgClusterSize))));
  const workCap = 4 * lat.N;
  let grownSum = 0;
  let clustersRun = 0;

  for (let i = 0; i < K; i++) {
    const isLast = i === K - 1;
    const res = stepWolffCluster(lat, cfg, false, isLast && !hasField);
    grownSum += res.grownSize;
    clustersRun++;
    if (!isLast && grownSum >= workCap) {
      lat.needsScaleProbe = true;
      break;
    }
  }

  // Track mean grown cluster size so K · ⟨|C|⟩ ≈ N keeps every sweep strictly O(N) in CPU work
  const batchMean = grownSum / clustersRun;
  lat.avgClusterSize = 0.75 * lat.avgClusterSize + 0.25 * Math.max(1, batchMean);

  recomputeExactTotals(lat);

  if (hasField) {
    stepMetropolisSweep(lat, cfg);
  } else {
    enforceZeroFieldGaugeSymmetry(lat, cfg.coupling);
  }
}

/**
 * Paint a circular spin droplet of radius `radiusSites` centered at lattice coordinate (cx, cy).
 */
export function paintSpinDroplet(
  lat: IsingLattice,
  cx: number,
  cy: number,
  spinVal: 1 | -1,
  radiusSites = 6,
): void {
  const { L, spins } = lat;
  const r2 = radiusSites * radiusSites;
  for (let dy = -radiusSites; dy <= radiusSites; dy++) {
    for (let dx = -radiusSites; dx <= radiusSites; dx++) {
      if (dx * dx + dy * dy > r2) continue;
      const x = (((cx + dx) % L) + L) % L;
      const y = (((cy + dy) % L) + L) % L;
      spins[y * L + x] = spinVal;
    }
  }
  recomputeExactTotals(lat);
}

// ============================================================================
// ONSAGER (1944) & YANG (1952) EXACT 2D ISING ANALYTICAL BENCHMARKS (h = 0)
// ============================================================================

/**
 * Complete elliptic integral of the first kind K(k) = ∫₀^(π/2) dθ / √(1 − k² sin²θ)
 * computed to 15-digit IEEE precision via Gauss's Arithmetic-Geometric Mean (AGM).
 */
export function completeEllipticK(k: number): number {
  const kAbs = Math.min(0.999999999999, Math.abs(k));
  let a = 1.0;
  let b = Math.sqrt(Math.max(1e-24, 1.0 - kAbs * kAbs));
  for (let i = 0; i < 8; i++) {
    const nextA = 0.5 * (a + b);
    b = Math.sqrt(a * b);
    a = nextA;
  }
  return Math.PI / (2 * a);
}

/**
 * Yang's (1952) exact zero-field spontaneous magnetization per spin in the thermodynamic limit:
 *   m_Onsager(T) = (1 − sinh⁻⁴(2 / T))^(1/8)  for T < T_c,  and 0 for T ≥ T_c.
 */
export function onsagerSpontaneousMag(temperature: number): number {
  if (temperature <= 0) return 1;
  if (temperature >= ONSAGER_TC - 1e-12) return 0;
  const s = Math.sinh(2 / temperature);
  const s4 = s * s * s * s;
  if (s4 <= 1) return 0;
  return Math.pow(1 - 1 / s4, 0.125);
}

/**
 * Onsager's (1944) exact zero-field internal energy per spin u(T) = ⟨H⟩ / (N |J|):
 *   u(T) = −coth(2β) · [ 1 + (2/π)(2 tanh²(2β) − 1) K(κ) ],  κ = 2 sinh(2β) / cosh²(2β).
 * Valid for both J = +1 and J = −1 at h = 0 by bipartite sublattice gauge symmetry!
 */
export function onsagerEnergyPerSpin(temperature: number): number {
  const T = Math.max(0.08, temperature);
  if (2 / T > 25) return -2.0;
  const twoBeta = 2 / T;
  const sh = Math.sinh(twoBeta);
  const ch = Math.cosh(twoBeta);
  const th = sh / ch;
  const coth = ch / sh;
  const coeff = 2 * th * th - 1;
  if (Math.abs(coeff) < 1e-11) {
    return -Math.SQRT2;
  }
  const kappa = (2 * sh) / (ch * ch);
  return -coth * (1 + (2 / Math.PI) * coeff * completeEllipticK(kappa));
}

/**
 * Zero-field specific heat per spin c_V(T) = du_Onsager / dT (in units of k_B),
 * rounded over the Ferdinand–Fisher finite-size window |T − T_c|/T_c ~ 0.45 / L
 * so the peak at L = 128 matches the exact 128×128 torus specific-heat maximum (~2.49 k_B).
 */
export function onsagerSpecificHeat(temperature: number, finiteSizeL = LATTICE_L): number {
  const T = Math.max(0.12, temperature);
  const minDist = (0.45 * ONSAGER_TC) / finiteSizeL;
  const tEval =
    Math.abs(T - ONSAGER_TC) < minDist
      ? ONSAGER_TC + (T >= ONSAGER_TC ? minDist : -minDist)
      : T;
  const dT = 1e-4;
  return (onsagerEnergyPerSpin(tEval + dT) - onsagerEnergyPerSpin(tEval - dT)) / (2 * dT);
}

/**
 * Measure axis-averaged spin–spin correlation function G(r) = (1 / 2N) ∑_{x,y} s_{x,y}(s_{x+r,y} + s_{x,y+r})
 * for integer separations r = 0 .. maxR (multiplied by (−1)^r when J = −1 so staggered Néel order is positive).
 */
export function computeSpinCorrelationProfile(
  lat: IsingLattice,
  coupling: CouplingSign,
  maxR = 32,
): number[] {
  const { L, spins } = lat;
  const corr = new Array<number>(maxR + 1).fill(0);
  corr[0] = 1.0;

  let count = 0;
  for (let y = 0; y < L; y += 2) {
    const row = y * L;
    for (let x = 0; x < L; x += 2) {
      const s0 = spins[row + x];
      count++;
      for (let r = 1; r <= maxR; r++) {
        const xr = x + r >= L ? (x + r) % L : x + r;
        const yr = y + r >= L ? (y + r) % L : y + r;
        corr[r] += s0 * (spins[row + xr] + spins[yr * L + x]);
      }
    }
  }
  const invNorm = 1 / Math.max(1, 2 * count);
  for (let r = 1; r <= maxR; r++) {
    const staggerSign = coupling === -1 && (r & 1) === 1 ? -1 : 1;
    corr[r] = corr[r] * invNorm * staggerSign;
  }
  return corr;
}
