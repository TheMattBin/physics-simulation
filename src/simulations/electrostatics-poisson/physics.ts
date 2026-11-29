/**
 * 2D Electrostatics & Variable-Permittivity Poisson PDE Solver:
 *   ∇ · (ε_r(x, y) ∇V(x, y)) = −ρ(x, y) / ε₀
 * solved via Red–Black Successive Over-Relaxation (SOR) with harmonic-mean interface
 * permittivities (exact continuity of normal displacement D_n = ε E_n), paired with
 * analytical Method-of-Images benchmarks and RK4 test-particle dynamics.
 *
 * Zero React/DOM imports for standalone Node verification.
 */

export const EPS_0 = 8.8541878128e-12; // F/m (vacuum permittivity)

export const GRID_NX = 121;
export const GRID_NY = 81;
export const GRID_H = 0.025; // 2.5 cm uniform square cell => 3.00 m × 2.00 m domain
export const DOMAIN_HALF_X = ((GRID_NX - 1) * GRID_H) / 2; // 1.50 m
export const DOMAIN_HALF_Y = ((GRID_NY - 1) * GRID_H) / 2; // 1.00 m
export const IMAGE_WALL_INDEX = 36; // x_wall = −1.50 + 36 * 0.025 = −0.60 m
export const IMAGE_WALL_X = -DOMAIN_HALF_X + IMAGE_WALL_INDEX * GRID_H;

export type ElectrostaticsScenario = 'charges' | 'capacitor' | 'image-charge' | 'shielding';
export type ShieldingSubmode = 'cage-closed' | 'cage-gap' | 'lightning-rod';

export interface PointCharge2D {
  id: number;
  x: number; // m in [−1.35, +1.35]
  y: number; // m in [−0.85, +0.85]
  qNcPerM: number; // line charge λ in nC/m
}

export interface CapacitorConfig {
  voltageDiffV: number; // V₀ (plates at +V₀/2 and −V₀/2)
  plateGapM: number; // vertical separation d (m)
  plateLengthM: number; // horizontal length L_p (m)
  dielectricEpsR: number; // relative permittivity ε_r ∈ [1, 8]
  slabInsertion: number; // fraction ∈ [0, 1] inserted from right into the gap
}

export interface ImageChargeConfig {
  chargeX: number; // x_q > IMAGE_WALL_X + 0.15
  chargeY: number; // y_q ∈ [−0.65, 0.65]
  qNcPerM: number; // λ > 0 in nC/m
  showGhostImage: boolean;
}

export interface ShieldingConfig {
  submode: ShieldingSubmode;
  extChargeX: number;
  extChargeY: number;
  extChargeNcPerM: number;
  overheadPlateV: number; // V_cloud for lightning-rod submode
}

export interface TestProbeParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  qOverM: number; // C/kg (default +1.0 C/kg so 1 V gives Δ(½v²) = 1 J/kg)
  initialEnergyPerMass: number; // ½ v₀² + (q/m) V(x₀, y₀)
  trail: number[]; // flat [x0, y0, x1, y1, ...]
}

export interface PoissonGrid {
  nx: number;
  ny: number;
  h: number;
  v: Float64Array; // Electrostatic potential V (Volts), row-major j * nx + i
  epsR: Float64Array; // Relative permittivity ε_r ≥ 1
  rhs: Float64Array; // Discrete charge term (h² / ε₀) ρ_{i,j} = λ_cell / ε₀ (Volts)
  fixed: Uint8Array; // 1 = Dirichlet conductor/boundary node, 0 = interior free node
  ex: Float64Array; // Electric field E_x = −∂V/∂x (V/m)
  ey: Float64Array; // Electric field E_y = −∂V/∂y (V/m)
  lastMaxResidualV: number;
}

export function createPoissonGrid(): PoissonGrid {
  const n = GRID_NX * GRID_NY;
  const epsR = new Float64Array(n);
  epsR.fill(1.0);
  return {
    nx: GRID_NX,
    ny: GRID_NY,
    h: GRID_H,
    v: new Float64Array(n),
    epsR,
    rhs: new Float64Array(n),
    fixed: new Uint8Array(n),
    ex: new Float64Array(n),
    ey: new Float64Array(n),
    lastMaxResidualV: 0,
  };
}

export function gridIndex(i: number, j: number): number {
  return j * GRID_NX + i;
}

export function indexToWorld(i: number, j: number): { x: number; y: number } {
  return {
    x: -DOMAIN_HALF_X + i * GRID_H,
    y: -DOMAIN_HALF_Y + j * GRID_H,
  };
}

export function worldToGridFloat(x: number, y: number): { fi: number; fj: number } {
  return {
    fi: (x + DOMAIN_HALF_X) / GRID_H,
    fj: (y + DOMAIN_HALF_Y) / GRID_H,
  };
}

/**
 * Exact 2D line-charge potential V(r) = −(λ / 2π ε₀) ln(r / r_ref) with r_ref = 1.5 m.
 */
export function freeSpaceChargesPotentialV(x: number, y: number, charges: PointCharge2D[]): number {
  let sum = 0;
  const rRef = 1.5;
  for (const c of charges) {
    const r = Math.max(0.02, Math.hypot(x - c.x, y - c.y));
    const lambda = c.qNcPerM * 1e-9;
    sum += -(lambda / (2 * Math.PI * EPS_0)) * Math.log(r / rRef);
  }
  return sum;
}

/**
 * Exact 2D Method-of-Images potential for line charge +λ at (xq, yq) in front of grounded plane x = x_wall:
 *   V(x, y) = (λ / 4π ε₀) ln( ((x − x_img)² + (y − yq)²) / ((x − xq)² + (y − yq)²) )
 * where x_img = 2 x_wall − xq. Identically zero on x = x_wall!
 */
export function exactImagePotentialV(x: number, y: number, cfg: ImageChargeConfig): number {
  if (x <= IMAGE_WALL_X) return 0;
  const xImg = 2 * IMAGE_WALL_X - cfg.chargeX;
  const dy2 = (y - cfg.chargeY) * (y - cfg.chargeY);
  const rReal2 = Math.max(1e-4, (x - cfg.chargeX) * (x - cfg.chargeX) + dy2);
  const rImg2 = Math.max(1e-4, (x - xImg) * (x - xImg) + dy2);
  const lambda = cfg.qNcPerM * 1e-9;
  return (lambda / (4 * Math.PI * EPS_0)) * Math.log(rImg2 / rReal2);
}

/**
 * Exact analytical induced surface charge density σ_exact(y) (nC/m²) on grounded wall x = x_wall:
 *   σ(y) = −ε₀ (∂V/∂x)|_{x = x_wall+} = −λ d / (π (d² + (y − y_q)²)),  where d = x_q − x_wall > 0.
 * Integrating ∫_{-∞}^{+∞} σ(y) dy = −λ identically!
 */
export function exactImageSurfaceChargeNcM2(y: number, cfg: ImageChargeConfig): number {
  const d = Math.max(0.05, cfg.chargeX - IMAGE_WALL_X);
  const dy = y - cfg.chargeY;
  return -(cfg.qNcPerM * d) / (Math.PI * (d * d + dy * dy));
}

function depositLineChargeCIC(grid: PoissonGrid, x: number, y: number, qNcPerM: number): void {
  const { fi, fj } = worldToGridFloat(x, y);
  const i0 = Math.max(1, Math.min(GRID_NX - 3, Math.floor(fi)));
  const j0 = Math.max(1, Math.min(GRID_NY - 3, Math.floor(fj)));
  const tx = Math.max(0, Math.min(1, fi - i0));
  const ty = Math.max(0, Math.min(1, fj - j0));
  const termVolts = (qNcPerM * 1e-9) / EPS_0; // (h² / ε₀) * (λ / h²) = λ / ε₀

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  const idx00 = gridIndex(i0, j0);
  const idx10 = gridIndex(i0 + 1, j0);
  const idx01 = gridIndex(i0, j0 + 1);
  const idx11 = gridIndex(i0 + 1, j0 + 1);

  if (!grid.fixed[idx00]) grid.rhs[idx00] += termVolts * w00;
  if (!grid.fixed[idx10]) grid.rhs[idx10] += termVolts * w10;
  if (!grid.fixed[idx01]) grid.rhs[idx01] += termVolts * w01;
  if (!grid.fixed[idx11]) grid.rhs[idx11] += termVolts * w11;
}

/**
 * Stamp boundary conditions, conductors, dielectrics, and charge density for the active scenario.
 */
export function configurePoissonProblem(
  grid: PoissonGrid,
  scenario: ElectrostaticsScenario,
  charges: PointCharge2D[],
  capCfg: CapacitorConfig,
  imgCfg: ImageChargeConfig,
  shCfg: ShieldingConfig,
  resetPotential = false,
): void {
  grid.epsR.fill(1.0);
  grid.rhs.fill(0.0);
  grid.fixed.fill(0);
  if (resetPotential) grid.v.fill(0.0);

  if (scenario === 'charges') {
    // Open-space logarithmic boundary conditions on outer perimeter
    for (let i = 0; i < GRID_NX; i++) {
      for (const j of [0, GRID_NY - 1]) {
        const { x, y } = indexToWorld(i, j);
        const idx = gridIndex(i, j);
        grid.fixed[idx] = 1;
        grid.v[idx] = freeSpaceChargesPotentialV(x, y, charges);
      }
    }
    for (let j = 1; j < GRID_NY - 1; j++) {
      for (const i of [0, GRID_NX - 1]) {
        const { x, y } = indexToWorld(i, j);
        const idx = gridIndex(i, j);
        grid.fixed[idx] = 1;
        grid.v[idx] = freeSpaceChargesPotentialV(x, y, charges);
      }
    }
    for (const c of charges) {
      depositLineChargeCIC(grid, c.x, c.y, c.qNcPerM);
    }
  } else if (scenario === 'capacitor') {
    // Grounded outer lab enclosure V = 0
    for (let i = 0; i < GRID_NX; i++) {
      grid.fixed[gridIndex(i, 0)] = 1;
      grid.v[gridIndex(i, 0)] = 0;
      grid.fixed[gridIndex(i, GRID_NY - 1)] = 1;
      grid.v[gridIndex(i, GRID_NY - 1)] = 0;
    }
    for (let j = 0; j < GRID_NY; j++) {
      grid.fixed[gridIndex(0, j)] = 1;
      grid.v[gridIndex(0, j)] = 0;
      grid.fixed[gridIndex(GRID_NX - 1, j)] = 1;
      grid.v[gridIndex(GRID_NX - 1, j)] = 0;
    }

    const halfLen = 0.5 * capCfg.plateLengthM;
    const halfGap = 0.5 * capCfg.plateGapM;
    const jTop = Math.min(GRID_NY - 5, Math.max(4, Math.round((halfGap + DOMAIN_HALF_Y) / GRID_H)));
    const jBot = Math.max(4, Math.min(GRID_NY - 5, Math.round((-halfGap + DOMAIN_HALF_Y) / GRID_H)));
    const iLeft = Math.max(6, Math.round((-halfLen + DOMAIN_HALF_X) / GRID_H));
    const iRight = Math.min(GRID_NX - 7, Math.round((halfLen + DOMAIN_HALF_X) / GRID_H));

    // Dielectric slab inserted from right edge of plates across fraction slabInsertion
    // Include plate rows jBot..jTop in epsR so the dielectric makes flush contact with no air gap
    if (capCfg.dielectricEpsR > 1.01 && capCfg.slabInsertion > 0.01) {
      const spanI = iRight - iLeft;
      const slabStartI = Math.round(iRight - capCfg.slabInsertion * spanI);
      for (let j = jBot; j <= jTop; j++) {
        for (let i = slabStartI; i <= iRight; i++) {
          grid.epsR[gridIndex(i, j)] = capCfg.dielectricEpsR;
        }
      }
    }

    // Conducting plates (2 grid cells thick for crisp equipotential surfaces)
    const vHalf = 0.5 * capCfg.voltageDiffV;
    for (let i = iLeft; i <= iRight; i++) {
      for (const dj of [0, 1]) {
        const idxT = gridIndex(i, Math.min(GRID_NY - 2, jTop + dj));
        grid.fixed[idxT] = 1;
        grid.v[idxT] = +vHalf;

        const idxB = gridIndex(i, Math.max(1, jBot - dj));
        grid.fixed[idxB] = 1;
        grid.v[idxB] = -vHalf;
      }
    }
  } else if (scenario === 'image-charge') {
    // Grounded conducting half-space for i <= IMAGE_WALL_INDEX (x <= −0.60 m)
    for (let j = 0; j < GRID_NY; j++) {
      for (let i = 0; i <= IMAGE_WALL_INDEX; i++) {
        const idx = gridIndex(i, j);
        grid.fixed[idx] = 1;
        grid.v[idx] = 0;
      }
    }
    // Asymptotic open half-space boundary on far right/top/bottom edges
    for (let i = IMAGE_WALL_INDEX + 1; i < GRID_NX; i++) {
      for (const j of [0, GRID_NY - 1]) {
        const { x, y } = indexToWorld(i, j);
        const idx = gridIndex(i, j);
        grid.fixed[idx] = 1;
        grid.v[idx] = exactImagePotentialV(x, y, imgCfg);
      }
    }
    for (let j = 1; j < GRID_NY - 1; j++) {
      const { x, y } = indexToWorld(GRID_NX - 1, j);
      const idx = gridIndex(GRID_NX - 1, j);
      grid.fixed[idx] = 1;
      grid.v[idx] = exactImagePotentialV(x, y, imgCfg);
    }
    depositLineChargeCIC(
      grid,
      Math.max(IMAGE_WALL_X + 0.12, imgCfg.chargeX),
      imgCfg.chargeY,
      imgCfg.qNcPerM,
    );
  } else {
    // 'shielding': Faraday Cage (closed or gapped) OR Sharp-Tip Lightning Rod
    if (shCfg.submode === 'lightning-rod') {
      // Top high-voltage cloud plate at j = GRID_NY - 2, grounded Earth floor at j = 0..2,
      // Neumann-like linear ramp on far left/right walls
      const vTop = shCfg.overheadPlateV;
      for (let i = 0; i < GRID_NX; i++) {
        for (let j = 0; j <= 2; j++) {
          const idx = gridIndex(i, j);
          grid.fixed[idx] = 1;
          grid.v[idx] = 0;
        }
        for (let j = GRID_NY - 3; j < GRID_NY; j++) {
          const idx = gridIndex(i, j);
          grid.fixed[idx] = 1;
          grid.v[idx] = vTop;
        }
      }
      for (let j = 3; j < GRID_NY - 3; j++) {
        const frac = (j - 2) / (GRID_NY - 5);
        for (const i of [0, GRID_NX - 1]) {
          const idx = gridIndex(i, j);
          grid.fixed[idx] = 1;
          grid.v[idx] = vTop * frac;
        }
      }
      // Left grounded smooth dome centered at x = −0.55 m (radius 0.25 m)
      // Right grounded sharp needle/wedge centered at x = +0.55 m (height 0.55 m, sharp 1-cell apex!)
      for (let j = 2; j < GRID_NY - 8; j++) {
        const { y } = indexToWorld(0, j);
        const hAboveGround = y - (-DOMAIN_HALF_Y + 2 * GRID_H);
        for (let i = 4; i < GRID_NX - 4; i++) {
          const { x } = indexToWorld(i, j);
          // Smooth broad rounded dome on left (radius 0.34 m, height 0.30 m)
          const dxDome = x - -0.55;
          const dyDome = hAboveGround + 0.04;
          const inDome = hAboveGround >= 0 && dxDome * dxDome + dyDome * dyDome <= 0.34 * 0.34;

          // Slender sharp lightning rod needle on right (height 0.58 m, 1-cell sharp tip!)
          const rodH = 0.58;
          const dxRod = Math.abs(x - 0.55);
          const halfWidth =
            hAboveGround > rodH - 0.14
              ? 0.008
              : Math.max(0.015, 0.075 * (1 - hAboveGround / rodH));
          const inRod = hAboveGround >= 0 && hAboveGround <= rodH && dxRod <= halfWidth;

          if (inDome || inRod) {
            const idx = gridIndex(i, j);
            grid.fixed[idx] = 1;
            grid.v[idx] = 0;
          }
        }
      }
    } else {
      // Closed or Gapped Faraday Cage centered at (-0.35, 0) with radius R_cage = 0.45 m
      for (let i = 0; i < GRID_NX; i++) {
        grid.fixed[gridIndex(i, 0)] = 1;
        grid.v[gridIndex(i, 0)] = 0;
        grid.fixed[gridIndex(i, GRID_NY - 1)] = 1;
        grid.v[gridIndex(i, GRID_NY - 1)] = 0;
      }
      for (let j = 0; j < GRID_NY; j++) {
        grid.fixed[gridIndex(0, j)] = 1;
        grid.v[gridIndex(0, j)] = 0;
        grid.fixed[gridIndex(GRID_NX - 1, j)] = 1;
        grid.v[gridIndex(GRID_NX - 1, j)] = 0;
      }

      const cageCx = -0.35;
      const cageCy = 0.0;
      const rIn = 0.40;
      const rOut = 0.46;
      for (let j = 2; j < GRID_NY - 2; j++) {
        for (let i = 2; i < GRID_NX - 2; i++) {
          const { x, y } = indexToWorld(i, j);
          const r = Math.hypot(x - cageCx, y - cageCy);
          if (r >= rIn && r <= rOut) {
            const ang = Math.atan2(y - cageCy, x - cageCx);
            // In 'cage-gap' mode, cut a wide aperture facing +x (|ang| < 0.58 rad ≈ 33°) so field leaks in!
            if (shCfg.submode === 'cage-gap' && Math.abs(ang) < 0.58) continue;
            const idx = gridIndex(i, j);
            grid.fixed[idx] = 1;
            grid.v[idx] = 0;
          }
        }
      }

      depositLineChargeCIC(grid, shCfg.extChargeX, shCfg.extChargeY, shCfg.extChargeNcPerM);
    }
  }
}

/**
 * Red–Black Successive Over-Relaxation (SOR) solver for ∇·(ε_r ∇V) = −ρ/ε₀
 * using harmonic-mean face permittivities ε_{f} = 2 ε_A ε_B / (ε_A + ε_B).
 */
export function solvePoissonSOR(grid: PoissonGrid, sweeps = 50, omega = 1.88): number {
  const { nx, ny, v, epsR, rhs, fixed } = grid;
  let maxRes = 0;

  for (let iter = 0; iter < sweeps; iter++) {
    const trackRes = iter === sweeps - 1;
    if (trackRes) maxRes = 0;

    for (let color = 0; color < 2; color++) {
      for (let j = 1; j < ny - 1; j++) {
        let iStart = 1 + ((j + color) & 1);
        for (let i = iStart; i < nx - 1; i += 2) {
          const idx = j * nx + i;
          if (fixed[idx]) continue;

          const eC = epsR[idx];
          const eR = (2 * eC * epsR[idx + 1]) / (eC + epsR[idx + 1]);
          const eL = (2 * eC * epsR[idx - 1]) / (eC + epsR[idx - 1]);
          const eU = (2 * eC * epsR[idx + nx]) / (eC + epsR[idx + nx]);
          const eD = (2 * eC * epsR[idx - nx]) / (eC + epsR[idx - nx]);
          const eSum = eR + eL + eU + eD;

          const vStar =
            (eR * v[idx + 1] + eL * v[idx - 1] + eU * v[idx + nx] + eD * v[idx - nx] + rhs[idx]) /
            eSum;
          const dv = vStar - v[idx];
          v[idx] += omega * dv;
          if (trackRes) {
            const absDv = Math.abs(dv);
            if (absDv > maxRes) maxRes = absDv;
          }
        }
      }
    }
  }

  grid.lastMaxResidualV = maxRes;
  updateElectricField(grid);
  return maxRes;
}

/**
 * Compute centered finite-difference electric field E = −∇V (one-sided adjacent to boundaries).
 */
export function updateElectricField(grid: PoissonGrid): void {
  const { nx, ny, h, v, fixed, ex, ey } = grid;
  const inv2h = 0.5 / h;
  const invH = 1 / h;

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const idx = j * nx + i;
      if (fixed[idx]) {
        // Inside bulk conductor E = 0
        const allFixedNeighbors =
          i > 0 &&
          i < nx - 1 &&
          j > 0 &&
          j < ny - 1 &&
          fixed[idx - 1] &&
          fixed[idx + 1] &&
          fixed[idx - nx] &&
          fixed[idx + nx];
        if (allFixedNeighbors) {
          ex[idx] = 0;
          ey[idx] = 0;
          continue;
        }
      }

      if (i > 0 && i < nx - 1) {
        ex[idx] = -(v[idx + 1] - v[idx - 1]) * inv2h;
      } else if (i === 0) {
        ex[idx] = -(v[idx + 1] - v[idx]) * invH;
      } else {
        ex[idx] = -(v[idx] - v[idx - 1]) * invH;
      }

      if (j > 0 && j < ny - 1) {
        ey[idx] = -(v[idx + nx] - v[idx - nx]) * inv2h;
      } else if (j === 0) {
        ey[idx] = -(v[idx + nx] - v[idx]) * invH;
      } else {
        ey[idx] = -(v[idx] - v[idx - nx]) * invH;
      }
    }
  }
}

/**
 * Bilinear interpolation of potential V and electric field (E_x, E_y) at world point (x, y).
 */
export function sampleFieldAt(
  grid: PoissonGrid,
  x: number,
  y: number,
): { v: number; ex: number; ey: number; insideConductor: boolean } {
  const { fi, fj } = worldToGridFloat(x, y);
  const i0 = Math.max(0, Math.min(grid.nx - 2, Math.floor(fi)));
  const j0 = Math.max(0, Math.min(grid.ny - 2, Math.floor(fj)));
  const tx = Math.max(0, Math.min(1, fi - i0));
  const ty = Math.max(0, Math.min(1, fj - j0));

  const idx00 = j0 * grid.nx + i0;
  const idx10 = idx00 + 1;
  const idx01 = idx00 + grid.nx;
  const idx11 = idx01 + 1;

  const bilerp = (arr: Float64Array) =>
    (1 - ty) * ((1 - tx) * arr[idx00] + tx * arr[idx10]) +
    ty * ((1 - tx) * arr[idx01] + tx * arr[idx11]);

  const nearIdx = Math.round(fj) * grid.nx + Math.round(fi);
  const insideConductor =
    nearIdx >= 0 && nearIdx < grid.fixed.length ? grid.fixed[nearIdx] === 1 : false;

  return {
    v: bilerp(grid.v),
    ex: bilerp(grid.ex),
    ey: bilerp(grid.ey),
    insideConductor,
  };
}

/**
 * Numerical PDE induced surface charge density σ_PDE(y) (nC/m²) along the grounded wall i = IMAGE_WALL_INDEX
 * using second-order one-sided normal derivative:
 *   σ = −ε₀ (∂V/∂x)|_{wall+} ≈ −ε₀ (4 V_{w+1,j} − V_{w+2,j}) / (2 h).
 */
export function measureWallSurfaceChargeProfile(grid: PoissonGrid): {
  yValues: number[];
  sigmaPdeNcM2: number[];
  totalInducedNcPerM: number;
} {
  const yValues: number[] = [];
  const sigmaPdeNcM2: number[] = [];
  let integral = 0;
  const iw = IMAGE_WALL_INDEX;

  for (let j = 1; j < grid.ny - 1; j++) {
    const { y } = indexToWorld(iw, j);
    const v1 = grid.v[gridIndex(iw + 1, j)];
    const v2 = grid.v[gridIndex(iw + 2, j)];
    const dVdx = (4 * v1 - v2) / (2 * grid.h);
    const sigmaNcM2 = (-EPS_0 * dVdx) * 1e9;
    yValues.push(y);
    sigmaPdeNcM2.push(sigmaNcM2);
    integral += sigmaNcM2 * grid.h;
  }

  return { yValues, sigmaPdeNcM2, totalInducedNcPerM: integral };
}

/**
 * Compute stored electrostatic field energy per unit depth U'_E = ½ ∫∫ ε₀ ε_r |∇V|² dx dy (J/m)
 * and effective capacitance per unit length C' = 2 U'_E / V₀² (pF/m).
 */
export function computeCapacitorMetrics(
  grid: PoissonGrid,
  cfg: CapacitorConfig,
): {
  energyNanoJPerM: number;
  capacitancePfPerM: number;
  idealParallelPfPerM: number;
  centerFieldVm: number;
} {
  let uJPerM = 0;
  const h2 = grid.h * grid.h;
  for (let j = 1; j < grid.ny - 1; j++) {
    for (let i = 1; i < grid.nx - 1; i++) {
      const idx = j * grid.nx + i;
      if (grid.fixed[idx]) continue;
      // Face-centered squared gradients for clean discrete energy norm
      const gx = (grid.v[idx + 1] - grid.v[idx - 1]) / (2 * grid.h);
      const gy = (grid.v[idx + grid.nx] - grid.v[idx - grid.nx]) / (2 * grid.h);
      uJPerM += 0.5 * EPS_0 * grid.epsR[idx] * (gx * gx + gy * gy) * h2;
    }
  }
  const v0 = Math.max(0.5, cfg.voltageDiffV);
  const cFaradPerM = (2 * uJPerM) / (v0 * v0);
  const effEpsR = 1 + (cfg.dielectricEpsR - 1) * cfg.slabInsertion;
  const idealFaradPerM = (EPS_0 * effEpsR * cfg.plateLengthM) / Math.max(0.05, cfg.plateGapM);
  const centerSample = sampleFieldAt(grid, 0, 0);

  return {
    energyNanoJPerM: uJPerM * 1e9,
    capacitancePfPerM: cFaradPerM * 1e12,
    idealParallelPfPerM: idealFaradPerM * 1e12,
    centerFieldVm: Math.hypot(centerSample.ex, centerSample.ey),
  };
}

/**
 * Shielding & tip-enhancement diagnostics for Scenario 4.
 */
export function computeShieldingMetrics(
  grid: PoissonGrid,
  cfg: ShieldingConfig,
): {
  primaryFieldVm: number;
  referenceFieldVm: number;
  ratioPercent: number;
} {
  if (cfg.submode === 'lightning-rod') {
    // Compare peak |E| just above sharp needle tip (x ≈ +0.55) vs smooth dome top (x ≈ −0.55)
    let peakRod = 0;
    let peakDome = 0;
    for (let j = 4; j < grid.ny - 4; j++) {
      for (let i = 4; i < grid.nx - 4; i++) {
        const idx = j * grid.nx + i;
        if (grid.fixed[idx]) continue;
        const { x } = indexToWorld(i, j);
        const emag = Math.hypot(grid.ex[idx], grid.ey[idx]);
        if (x > 0.1) peakRod = Math.max(peakRod, emag);
        else if (x < -0.1) peakDome = Math.max(peakDome, emag);
      }
    }
    const ref = Math.max(1e-3, peakDome);
    return {
      primaryFieldVm: peakRod,
      referenceFieldVm: peakDome,
      ratioPercent: (peakRod / ref) * 100,
    };
  }

  // Faraday cage center (-0.35, 0) vs unshielded symmetric reference distance from external charge
  const inside = sampleFieldAt(grid, -0.35, 0);
  const eIn = Math.hypot(inside.ex, inside.ey);
  const dist = Math.max(0.25, Math.hypot(cfg.extChargeX - -0.35, cfg.extChargeY));
  const eFreeRef = (Math.abs(cfg.extChargeNcPerM) * 1e-9) / (2 * Math.PI * EPS_0 * dist);
  return {
    primaryFieldVm: eIn,
    referenceFieldVm: eFreeRef,
    ratioPercent: (eIn / Math.max(1e-6, eFreeRef)) * 100,
  };
}

/**
 * Launch and advance an inertial test charge in E(x, y) = −∇V(x, y) via RK4.
 */
export function launchTestProbe(grid: PoissonGrid, x: number, y: number, qOverM = 1.0): TestProbeParticle {
  const s = sampleFieldAt(grid, x, y);
  return {
    active: true,
    x,
    y,
    vx: 0,
    vy: 0,
    qOverM,
    initialEnergyPerMass: qOverM * s.v,
    trail: [x, y],
  };
}

export function stepTestProbe(
  probe: TestProbeParticle,
  grid: PoissonGrid,
  dt: number,
  charges: PointCharge2D[],
): void {
  if (!probe.active || dt <= 0) return;
  const sub = 6;
  const h = dt / sub;

  const accel = (px: number, py: number): [number, number] => {
    const s = sampleFieldAt(grid, px, py);
    return [probe.qOverM * s.ex, probe.qOverM * s.ey];
  };

  for (let k = 0; k < sub; k++) {
    const x0 = probe.x;
    const y0 = probe.y;
    const vx0 = probe.vx;
    const vy0 = probe.vy;

    const [ax1, ay1] = accel(x0, y0);
    const [ax2, ay2] = accel(x0 + 0.5 * h * vx0, y0 + 0.5 * h * vy0);
    const vxMid1 = vx0 + 0.5 * h * ax1;
    const vyMid1 = vy0 + 0.5 * h * ay1;
    const [ax3, ay3] = accel(x0 + 0.5 * h * vxMid1, y0 + 0.5 * h * vyMid1);
    const vxMid2 = vx0 + 0.5 * h * ax2;
    const vyMid2 = vy0 + 0.5 * h * ay2;
    const [ax4, ay4] = accel(x0 + h * vxMid2, y0 + h * vyMid2);

    const h6 = h / 6;
    probe.x = x0 + h6 * (vx0 + 2 * vxMid1 + 2 * vxMid2 + (vx0 + h * ax3));
    probe.y = y0 + h6 * (vy0 + 2 * vyMid1 + 2 * vyMid2 + (vy0 + h * ay3));
    probe.vx = vx0 + h6 * (ax1 + 2 * ax2 + 2 * ax3 + ax4);
    probe.vy = vy0 + h6 * (ay1 + 2 * ay2 + 2 * ay3 + ay4);

    // Stop if probe exits domain, hits a conductor, or captures onto a negative sink charge
    if (
      Math.abs(probe.x) >= DOMAIN_HALF_X - 0.04 ||
      Math.abs(probe.y) >= DOMAIN_HALF_Y - 0.04 ||
      sampleFieldAt(grid, probe.x, probe.y).insideConductor
    ) {
      probe.active = false;
      break;
    }
    for (const c of charges) {
      if (Math.hypot(probe.x - c.x, probe.y - c.y) < 0.055) {
        probe.active = false;
        break;
      }
    }
    if (!probe.active) break;

    const n = probe.trail.length;
    if (n < 2 || Math.hypot(probe.x - probe.trail[n - 2], probe.y - probe.trail[n - 1]) > 0.015) {
      probe.trail.push(probe.x, probe.y);
      if (probe.trail.length > 800) probe.trail.splice(0, probe.trail.length - 600);
    }
  }
}
