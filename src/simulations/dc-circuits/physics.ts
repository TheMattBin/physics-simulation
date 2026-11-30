/**
 * DC circuits: Kirchhoff's laws by modified nodal analysis (MNA), exact RC transients by modal
 * decomposition, the textbook RC circuit with exact energy bookkeeping, and real cells with
 * internal resistance. Pure TypeScript (no React) so every result can be checked in Node.
 *
 * Sign convention for every two-terminal part: its current I enters at terminal a and leaves at b,
 * and the power it absorbs is (V_a − V_b)·I. A battery's a is its negative terminal, so I > 0 means
 * it is discharging. A capacitor tracks v = V_a − V_b across its ideal plates, with C dv/dt = I.
 */

// ---------------- Dense linear algebra ----------------

export interface LU {
  n: number;
  a: Float64Array;
  piv: Int32Array;
  singular: boolean;
}

/** LU factorization with partial pivoting of a row-major n×n matrix. */
export function luFactor(A: Float64Array, n: number): LU {
  const a = Float64Array.from(A);
  const piv = new Int32Array(n);
  let scale = 0;
  for (const x of a) scale = Math.max(scale, Math.abs(x));
  let singular = n > 0 && scale === 0;
  for (let k = 0; k < n; k++) {
    let p = k;
    let m = Math.abs(a[k * n + k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(a[i * n + k]);
      if (v > m) {
        m = v;
        p = i;
      }
    }
    piv[k] = p;
    if (!(m > scale * 1e-15)) {
      singular = true;
      continue;
    }
    if (p !== k) {
      for (let j = 0; j < n; j++) {
        const t = a[k * n + j];
        a[k * n + j] = a[p * n + j];
        a[p * n + j] = t;
      }
    }
    const d = a[k * n + k];
    for (let i = k + 1; i < n; i++) {
      const f = (a[i * n + k] /= d);
      if (f === 0) continue;
      for (let j = k + 1; j < n; j++) a[i * n + j] -= f * a[k * n + j];
    }
  }
  return { n, a, piv, singular };
}

export function luSolve(f: LU, b: ArrayLike<number>): Float64Array {
  const { n, a, piv } = f;
  const x = Float64Array.from(b);
  // The factorization swapped whole rows (multipliers included), so permute b first, then substitute.
  for (let k = 0; k < n; k++) {
    const p = piv[k];
    if (p !== k) {
      const t = x[k];
      x[k] = x[p];
      x[p] = t;
    }
  }
  for (let k = 0; k < n; k++) for (let i = k + 1; i < n; i++) x[i] -= a[i * n + k] * x[k];
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    for (let j = i + 1; j < n; j++) s -= a[i * n + j] * x[j];
    x[i] = s / a[i * n + i];
  }
  return x;
}

/**
 * Eigen-decomposition of a symmetric n×n matrix by cyclic Jacobi rotations. Off-diagonal entries
 * are dropped only when negligible against the geometric mean of their two diagonal entries, which
 * keeps small eigenvalues accurate next to large ones (the slow modes of a circuit that also has a
 * very fast one). Returns the eigenvalues and the eigenvectors as the columns of a row-major matrix.
 */
export function symEigen(S: ArrayLike<number>, n: number): { values: Float64Array; vectors: Float64Array } {
  const a = Float64Array.from(S);
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  for (let sweep = 0; sweep < 80; sweep++) {
    let rotated = false;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (apq === 0) continue;
        const app = a[p * n + p];
        const aqq = a[q * n + q];
        if (Math.abs(apq) <= 1e-18 * Math.sqrt(Math.abs(app * aqq))) {
          a[p * n + q] = a[q * n + p] = 0;
          continue;
        }
        rotated = true;
        const theta = (aqq - app) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p];
          const akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k];
          const aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        a[p * n + q] = a[q * n + p] = 0;
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p];
          const vkq = v[k * n + q];
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
    if (!rotated) break;
  }
  const values = new Float64Array(n);
  for (let i = 0; i < n; i++) values[i] = a[i * n + i];
  return { values, vectors: v };
}

class UnionFind {
  private parent: Int32Array;
  constructor(n: number) {
    this.parent = Int32Array.from({ length: n }, (_, i) => i);
  }
  find(x: number): number {
    const p = this.parent;
    while (p[x] !== x) {
      p[x] = p[p[x]];
      x = p[x];
    }
    return x;
  }
  /** Returns false when a and b were already joined (the new edge closes a loop). */
  union(a: number, b: number): boolean {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return false;
    this.parent[ra] = rb;
    return true;
  }
}

// ---------------- Circuit model ----------------

export type PartKind = 'wire' | 'resistor' | 'bulb' | 'battery' | 'capacitor' | 'switch' | 'ammeter' | 'voltmeter';

export interface Part {
  id: number;
  kind: PartKind;
  /** Terminal a: a battery's negative terminal, a capacitor's tracked plate, a meter's red (+) lead */
  a: number;
  b: number;
  /** Resistance Ω (resistor, bulb), EMF V (battery), capacitance F (capacitor) */
  value: number;
  /** Battery internal resistance (Ω); 0 = ideal */
  r?: number;
  /** Switch closed? */
  closed?: boolean;
}

/** Equivalent series resistance of every capacitor (Ω), as in a real electrolytic. */
export const CAP_ESR = 0.01;
/** Resistance given to ideal batteries only when they form a closed loop of their own. */
const R_LOOP = 1e-6;
/** A battery current above this (A) can only come from an ideal-battery loop: a short circuit. */
export const SHORT_CURRENT = 1e5;
/** Power at which a bulb glows at full brightness (W) */
export const BULB_RATED_W = 3;

/** Parts that are ideal conductors: their two ends are one electrical node. */
export function isConductor(p: Part): boolean {
  return p.kind === 'wire' || p.kind === 'ammeter' || (p.kind === 'switch' && !!p.closed);
}

function isElement(p: Part): boolean {
  return p.kind === 'resistor' || p.kind === 'bulb' || p.kind === 'battery' || p.kind === 'capacitor';
}

export interface CircuitAnalysis {
  parts: readonly Part[];
  nNodes: number;
  esr: number;
  /** grid node → electrical node (wire-joined supernode), −1 if nothing touches it */
  group: Int32Array;
  nGroups: number;
  /** electrical node → connected circuit */
  comp: Int32Array;
  /** electrical node touched by a resistor, bulb, battery or capacitor (else its potential is undefined) */
  live: Uint8Array;
  /** MNA unknown for each electrical node (−1 for the reference node of its circuit) */
  nodeRow: Int32Array;
  /** MNA unknown for the current of each battery and capacitor in the solve (−1 otherwise) */
  srcRow: Int32Array;
  n: number;
  lu: LU | null;
  singular: boolean;
  /** Ideal batteries closed a loop on their own, so they were given R_LOOP each */
  idealLoop: boolean;
  /** Internal resistance actually used for each battery (Ω) */
  rEff: Float64Array;
  /** Capacitors in the solve (part indices) and their capacitances */
  caps: number[];
  capC: Float64Array;
  /** Capacitors with both plates on one wire: held discharged */
  shortedCaps: number[];
  /** Modal form of the capacitor dynamics: rates λ (1/s), eigenvectors Q (columns) and source term */
  lambda: Float64Array;
  Q: Float64Array;
  /** Capacitor currents when every capacitor is at 0 V (A) */
  s0: Float64Array;
  /** Batteries in the solve, with currents I = I0 + G·v (affine in the capacitor voltages) */
  batteries: number[];
  battI0: Float64Array;
  battG: Float64Array;
  /** Wire network: unknown index per grid node (−1 = grounded or not a wire node) */
  wireRow: Int32Array;
  wireLu: LU | null;
}

/**
 * Prepare a circuit for solving. Ideal conductors (wires, ammeters, closed switches) merge grid
 * nodes into electrical nodes; the resistors, bulbs, batteries and capacitors between them are
 * solved by MNA, with one reference node per connected circuit. Capacitors are voltage sources at
 * their present voltage, so the capacitor currents are affine in those voltages, I = s₀ − K v,
 * with K symmetric (reciprocity). The dynamics C dv/dt = s₀ − K v are then diagonalized exactly.
 */
export function analyzeCircuit(parts: readonly Part[], nNodes: number, opts: { esr?: number } = {}): CircuitAnalysis {
  const esr = opts.esr ?? CAP_ESR;
  const uf = new UnionFind(nNodes);
  const used = new Uint8Array(nNodes);
  for (const p of parts) {
    used[p.a] = used[p.b] = 1;
    if (isConductor(p)) uf.union(p.a, p.b);
  }
  const group = new Int32Array(nNodes).fill(-1);
  const rootGroup = new Map<number, number>();
  for (let i = 0; i < nNodes; i++) {
    if (!used[i]) continue;
    const r = uf.find(i);
    let g = rootGroup.get(r);
    if (g === undefined) {
      g = rootGroup.size;
      rootGroup.set(r, g);
    }
    group[i] = g;
  }
  const nGroups = rootGroup.size;

  // Elements between distinct electrical nodes go into the MNA; shorted ones are handled directly.
  const live = new Uint8Array(nGroups);
  const inSolve: number[] = [];
  const shortedCaps: number[] = [];
  const rEff = new Float64Array(parts.length);
  parts.forEach((p, i) => {
    if (!isElement(p)) return;
    const ga = group[p.a];
    const gb = group[p.b];
    live[ga] = live[gb] = 1;
    if (p.kind === 'battery') rEff[i] = Math.max(0, p.r ?? 0);
    if (ga === gb) {
      if (p.kind === 'capacitor') shortedCaps.push(i);
    } else inSolve.push(i);
  });

  const cuf = new UnionFind(nGroups);
  for (const i of inSolve) cuf.union(group[parts[i].a], group[parts[i].b]);
  const comp = new Int32Array(nGroups);
  const compId = new Map<number, number>();
  for (let g = 0; g < nGroups; g++) {
    const r = cuf.find(g);
    let c = compId.get(r);
    if (c === undefined) {
      c = compId.size;
      compId.set(r, c);
    }
    comp[g] = c;
  }
  // Reference node (0 V) per circuit: the negative terminal of its first battery; without a
  // battery, the plate of its first capacitor that is negative when v > 0; else its first node.
  const refOf = new Int32Array(compId.size).fill(-1);
  for (const kind of ['battery', 'capacitor'] as const) {
    for (const i of inSolve) {
      const p = parts[i];
      if (p.kind !== kind) continue;
      const neg = group[kind === 'battery' ? p.a : p.b];
      if (refOf[comp[neg]] < 0) refOf[comp[neg]] = neg;
    }
  }
  for (let g = 0; g < nGroups; g++) if (refOf[comp[g]] < 0) refOf[comp[g]] = g;

  // A loop made only of ideal sources (batteries with r = 0, and capacitors if they have no ESR)
  // has no defined current. Give the ideal batteries of that circuit (not other circuits on the
  // board) a tiny resistance, so equal EMFs share the current and unequal ones show as a short.
  const iuf = new UnionFind(nGroups);
  const loopComps = new Set<number>();
  for (const i of inSolve) {
    const p = parts[i];
    const ideal = (p.kind === 'battery' && rEff[i] === 0) || (p.kind === 'capacitor' && esr === 0);
    if (ideal && !iuf.union(group[p.a], group[p.b])) loopComps.add(comp[group[p.a]]);
  }
  const idealLoop = loopComps.size > 0;
  for (const i of inSolve) {
    if (parts[i].kind === 'battery' && rEff[i] === 0 && loopComps.has(comp[group[parts[i].a]])) rEff[i] = R_LOOP;
  }

  const nodeRow = new Int32Array(nGroups).fill(-1);
  let n = 0;
  for (let g = 0; g < nGroups; g++) if (refOf[comp[g]] !== g) nodeRow[g] = n++;
  const srcRow = new Int32Array(parts.length).fill(-1);
  const caps: number[] = [];
  const batteries: number[] = [];
  for (const i of inSolve) {
    const k = parts[i].kind;
    if (k === 'battery' || k === 'capacitor') {
      srcRow[i] = n++;
      (k === 'battery' ? batteries : caps).push(i);
    }
  }

  const A = new Float64Array(n * n);
  const add = (r: number, c: number, x: number) => {
    if (r >= 0 && c >= 0) A[r * n + c] += x;
  };
  for (const i of inSolve) {
    const p = parts[i];
    const ra = nodeRow[group[p.a]];
    const rb = nodeRow[group[p.b]];
    if (p.kind === 'resistor' || p.kind === 'bulb') {
      const g = 1 / p.value;
      add(ra, ra, g);
      add(rb, rb, g);
      add(ra, rb, -g);
      add(rb, ra, -g);
    } else {
      const m = srcRow[i];
      // KCL: the source current leaves node a and enters node b
      add(ra, m, 1);
      add(rb, m, -1);
      if (p.kind === 'battery') {
        // V_b − V_a = E − r·I
        add(m, ra, -1);
        add(m, rb, 1);
        add(m, m, rEff[i]);
      } else {
        // V_a − V_b = v + ESR·I
        add(m, ra, 1);
        add(m, rb, -1);
        add(m, m, -esr);
      }
    }
  }
  const lu = n > 0 ? luFactor(A, n) : null;
  const singular = !!lu?.singular;

  const an: CircuitAnalysis = {
    parts,
    nNodes,
    esr,
    group,
    nGroups,
    comp,
    live,
    nodeRow,
    srcRow,
    n,
    lu: singular ? null : lu,
    singular,
    idealLoop,
    rEff,
    caps,
    capC: Float64Array.from(caps, (i) => parts[i].value),
    shortedCaps,
    lambda: new Float64Array(0),
    Q: new Float64Array(0),
    s0: new Float64Array(0),
    batteries,
    battI0: new Float64Array(batteries.length),
    battG: new Float64Array(0),
    wireRow: new Int32Array(nNodes).fill(-1),
    wireLu: null,
  };

  // ---- Capacitor dynamics in modal form ----
  const k = caps.length;
  if (an.lu) {
    const x0 = mnaSolve(an, true, new Float64Array(k));
    an.s0 = Float64Array.from(caps, (i) => x0[srcRow[i]]);
    an.battI0 = Float64Array.from(batteries, (i) => x0[srcRow[i]]);
    if (k > 0) {
      const M = new Float64Array(k * k);
      an.battG = new Float64Array(batteries.length * k);
      const e = new Float64Array(k);
      for (let j = 0; j < k; j++) {
        e.fill(0);
        e[j] = 1;
        const xj = mnaSolve(an, false, e);
        for (let i = 0; i < k; i++) M[i * k + j] = xj[srcRow[caps[i]]];
        batteries.forEach((bi, b) => (an.battG[b * k + j] = xj[srcRow[bi]]));
      }
      // C dv/dt = s₀ + M v with M = −K; symmetric scaling S = C^(−½) K C^(−½)
      const S = new Float64Array(k * k);
      for (let i = 0; i < k; i++) {
        for (let j = 0; j < k; j++) {
          S[i * k + j] = (-0.5 * (M[i * k + j] + M[j * k + i])) / Math.sqrt(an.capC[i] * an.capC[j]);
        }
      }
      const eig = symEigen(S, k);
      let lmax = 0;
      for (const l of eig.values) lmax = Math.max(lmax, l);
      // Null modes (charge trapped between capacitors in series) come out as ±roundoff: make them 0.
      an.lambda = eig.values.map((l) => (l > 1e-13 * lmax ? l : 0));
      an.Q = eig.vectors;
    }
  }

  // ---- Wire network: how current divides among the ideal conductors of each electrical node ----
  const wires = parts.filter(isConductor);
  if (wires.length) {
    const grounded = new Set<number>();
    const seen = new Set<number>();
    let nw = 0;
    for (const p of wires) {
      for (const node of [p.a, p.b]) {
        if (seen.has(node)) continue;
        seen.add(node);
        const g = group[node];
        if (!grounded.has(g)) grounded.add(g);
        else an.wireRow[node] = nw++;
      }
    }
    if (nw > 0) {
      const L = new Float64Array(nw * nw);
      for (const p of wires) {
        const ra = an.wireRow[p.a];
        const rb = an.wireRow[p.b];
        if (ra >= 0) L[ra * nw + ra] += 1;
        if (rb >= 0) L[rb * nw + rb] += 1;
        if (ra >= 0 && rb >= 0) {
          L[ra * nw + rb] -= 1;
          L[rb * nw + ra] -= 1;
        }
      }
      an.wireLu = luFactor(L, nw);
    }
  }
  return an;
}

function mnaSolve(an: CircuitAnalysis, withEmf: boolean, v: ArrayLike<number>): Float64Array {
  const rhs = new Float64Array(an.n);
  if (withEmf) for (const i of an.batteries) rhs[an.srcRow[i]] = an.parts[i].value;
  an.caps.forEach((i, j) => (rhs[an.srcRow[i]] = v[j]));
  return an.lu ? luSolve(an.lu, rhs) : rhs.fill(0);
}

export interface CircuitSolution {
  /** Potential of each grid node (V); NaN where undefined */
  V: Float64Array;
  /** Current through each part, entering at its terminal a (A) */
  I: Float64Array;
  /** Voltmeter readings V_a − V_b (V), NaN when its leads are not on one circuit */
  reading: Float64Array;
  /** Batteries whose current is unlimited (shorted by a wire or in an ideal-battery loop) */
  shortParts: number[];
}

/** Solve the circuit with the capacitors at voltages v (ordered as `an.caps`). */
export function solveCircuit(an: CircuitAnalysis, v: ArrayLike<number>): CircuitSolution {
  const { parts, group, nodeRow, srcRow } = an;
  const x = mnaSolve(an, true, v);
  const Vg = new Float64Array(an.nGroups);
  for (let g = 0; g < an.nGroups; g++) Vg[g] = !an.live[g] ? NaN : nodeRow[g] >= 0 ? x[nodeRow[g]] : 0;
  const V = new Float64Array(an.nNodes).fill(NaN);
  for (let i = 0; i < an.nNodes; i++) if (group[i] >= 0) V[i] = Vg[group[i]];

  const I = new Float64Array(parts.length);
  const reading = new Float64Array(parts.length).fill(NaN);
  const shortParts: number[] = [];
  const inj = new Float64Array(an.nNodes); // current leaving each grid node through non-wire parts
  const injShort = new Float64Array(an.nNodes); // the same for unlimited short-circuit currents (unit weight)
  parts.forEach((p, i) => {
    if (!isElement(p)) return;
    const same = group[p.a] === group[p.b];
    let cur = 0;
    if (p.kind === 'resistor' || p.kind === 'bulb') cur = same ? 0 : (Vg[group[p.a]] - Vg[group[p.b]]) / p.value;
    else if (p.kind === 'battery') {
      if (same) cur = an.rEff[i] > 0 ? p.value / an.rEff[i] : Infinity;
      else cur = x[srcRow[i]];
      if (!(Math.abs(cur) < SHORT_CURRENT)) shortParts.push(i);
    } else cur = same || srcRow[i] < 0 ? 0 : x[srcRow[i]];
    if (!Number.isFinite(cur)) cur = Infinity;
    I[i] = cur;
    const target = Number.isFinite(cur) ? inj : injShort;
    const w = Number.isFinite(cur) ? cur : 1;
    target[p.a] += w;
    target[p.b] -= w;
  });

  if (an.wireLu) {
    const rhs = new Float64Array(an.wireLu.n);
    for (let i = 0; i < an.nNodes; i++) if (an.wireRow[i] >= 0) rhs[an.wireRow[i]] = -inj[i];
    const phi = luSolve(an.wireLu, rhs);
    const at = (node: number) => (an.wireRow[node] >= 0 ? phi[an.wireRow[node]] : 0);
    parts.forEach((p, i) => {
      if (isConductor(p)) I[i] = at(p.a) - at(p.b);
    });
    // Wires carrying an unlimited short-circuit current read ±∞ in its direction of flow
    if (injShort.some((x) => x !== 0)) {
      for (let i = 0; i < an.nNodes; i++) if (an.wireRow[i] >= 0) rhs[an.wireRow[i]] = -injShort[i];
      const psi = luSolve(an.wireLu, rhs);
      const ps = (node: number) => (an.wireRow[node] >= 0 ? psi[an.wireRow[node]] : 0);
      parts.forEach((p, i) => {
        const f = isConductor(p) ? ps(p.a) - ps(p.b) : 0;
        if (Math.abs(f) > 1e-9) I[i] = f > 0 ? Infinity : -Infinity;
      });
    }
  }
  parts.forEach((p, i) => {
    if (p.kind === 'ammeter') reading[i] = I[i];
    else if (p.kind === 'voltmeter') {
      const ga = group[p.a];
      const gb = group[p.b];
      reading[i] = an.live[ga] && an.live[gb] && an.comp[ga] === an.comp[gb] ? Vg[ga] - Vg[gb] : NaN;
    }
  });
  return { V, I, reading, shortParts };
}

/** (1 − e^(−x))/x and (x − 1 + e^(−x))/x², evaluated without cancellation for small x */
function phi1(x: number): number {
  return x === 0 ? 1 : -Math.expm1(-x) / x;
}
function phi2(x: number): number {
  return x < 1e-3 ? 0.5 - x / 6 + (x * x) / 24 : (x + Math.expm1(-x)) / (x * x);
}

/**
 * Advance the capacitor voltages exactly by h seconds (no time-step error, however stiff).
 * In modal coordinates z = Qᵀ C^½ v each mode obeys dz/dt = −λz + β, so
 * z(h) = z e^(−λh) + β h φ₁(λh). Also returns ∫v dt over the step, for exact energy accounting.
 */
export function evolveCaps(an: CircuitAnalysis, v: ArrayLike<number>, h: number): { v: Float64Array; intV: Float64Array } {
  const k = an.caps.length;
  const out = Float64Array.from(v);
  const intV = Float64Array.from(v, (x) => x * h);
  if (k === 0 || !(h > 0) || an.Q.length !== k * k) return { v: out, intV };
  const sq = Float64Array.from(an.capC, Math.sqrt);
  const { Q, lambda } = an;
  const z = new Float64Array(k);
  const b = new Float64Array(k);
  for (let j = 0; j < k; j++) {
    let zj = 0;
    let bj = 0;
    for (let i = 0; i < k; i++) {
      zj += Q[i * k + j] * sq[i] * v[i];
      bj += (Q[i * k + j] * an.s0[i]) / sq[i];
    }
    z[j] = zj;
    b[j] = bj;
  }
  const z1 = new Float64Array(k);
  const iz = new Float64Array(k);
  for (let j = 0; j < k; j++) {
    const x = lambda[j] * h;
    const p1 = phi1(x);
    z1[j] = z[j] * Math.exp(-x) + b[j] * h * p1;
    iz[j] = z[j] * h * p1 + b[j] * h * h * phi2(x);
  }
  for (let i = 0; i < k; i++) {
    let a = 0;
    let c = 0;
    for (let j = 0; j < k; j++) {
      a += Q[i * k + j] * z1[j];
      c += Q[i * k + j] * iz[j];
    }
    out[i] = a / sq[i];
    intV[i] = c / sq[i];
  }
  return { v: out, intV };
}

/** The circuit's time constants τ = 1/λ (s), longest first; trapped-charge modes (λ = 0) are omitted. */
export function timeConstants(an: CircuitAnalysis): number[] {
  return Array.from(an.lambda)
    .filter((l) => l > 0)
    .map((l) => 1 / l)
    .sort((x, y) => y - x);
}

/** Energy stored in the capacitors, Σ ½Cv² (J) */
export function capEnergy(an: CircuitAnalysis, v: ArrayLike<number>): number {
  let U = 0;
  an.capC.forEach((C, j) => (U += 0.5 * C * v[j] * v[j]));
  return U;
}

/**
 * Exact work done by the batteries' EMFs over a step, Σ E·∫I dt, from ∫v dt of `evolveCaps`
 * (battery currents are affine in the capacitor voltages). Shorted batteries with internal
 * resistance add E²/r each; an unlimited short gives Infinity.
 */
export function sourceWork(an: CircuitAnalysis, intV: ArrayLike<number>, h: number): number {
  const k = an.caps.length;
  let W = 0;
  // No solution (singular circuit): its batteries deliver no defined work
  if (an.lu) {
    an.batteries.forEach((pi, b) => {
      let q = an.battI0[b] * h;
      for (let j = 0; j < k; j++) q += an.battG[b * k + j] * intV[j];
      W += an.parts[pi].value * q;
    });
  }
  an.parts.forEach((p, i) => {
    if (p.kind === 'battery' && an.group[p.a] === an.group[p.b]) W += an.rEff[i] > 0 ? (p.value * p.value * h) / an.rEff[i] : Infinity;
  });
  return W;
}

export interface PowerBalance {
  /** Power delivered by the EMFs, Σ E·I */
  source: number;
  /** Joule heating in resistors, bulbs, internal resistances and capacitor ESR, Σ I²R */
  heat: number;
  /** Rate of energy storage in the capacitors, Σ v·I */
  storage: number;
}

export function powerBalance(an: CircuitAnalysis, sol: CircuitSolution, v: ArrayLike<number>): PowerBalance {
  let source = 0;
  let heat = 0;
  let storage = 0;
  const capIndex = new Map(an.caps.map((pi, j) => [pi, j]));
  an.parts.forEach((p, i) => {
    const I = sol.I[i];
    if (p.kind === 'resistor' || p.kind === 'bulb') heat += I * I * p.value;
    else if (p.kind === 'battery') {
      source += p.value * I;
      heat += I * I * an.rEff[i];
    } else if (p.kind === 'capacitor') {
      const j = capIndex.get(i);
      if (j !== undefined) {
        storage += v[j] * I;
        heat += I * I * an.esr;
      }
    }
  });
  return { source, heat, storage };
}

// ---------------- The textbook RC circuit ----------------

export type RcMode = 'charge' | 'discharge' | 'staircase';

export interface RcState {
  /** Capacitor voltage (V) */
  v: number;
  /** Work done by the supply (J) */
  work: number;
  /** Heat dissipated in the resistor (J) */
  heat: number;
}

export interface RcParams {
  emf: number;
  R: number;
  C: number;
  mode: RcMode;
  /** Number of equal voltage steps in staircase charging */
  steps: number;
  /** Time each staircase step is held (s) */
  hold: number;
}

/** Supply voltage at time t after the switch was thrown, and when it next changes. */
export function rcSupply(p: RcParams, t: number): { u: number; next: number } {
  if (p.mode === 'charge') return { u: p.emf, next: Infinity };
  if (p.mode === 'discharge') return { u: 0, next: Infinity };
  // The 1e-9 tolerance makes t = k·hold (which may divide to k − ε) count as the start of step k + 1,
  // so the next change is always a whole step ahead and the integrator never stalls on a boundary.
  const k = Math.min(p.steps, Math.floor(t / p.hold + 1e-9) + 1);
  return { u: (p.emf * k) / p.steps, next: k < p.steps ? k * p.hold : Infinity };
}

/**
 * Advance the series RC circuit exactly from time t over h seconds. With the supply at a constant
 * u, d = u − v decays as e^(−t/RC); the supply does u·C·Δv of work and the resistor dissipates
 * ½C(d₀² − d₁²), so work = heat + Δ(½Cv²) holds at every step.
 */
export function rcAdvance(s: RcState, p: RcParams, t: number, h: number): RcState {
  let { v, work, heat } = s;
  const tau = p.R * p.C;
  let now = t;
  let left = h;
  while (left > 0) {
    const { u, next } = rcSupply(p, now);
    // next − now > 0 by construction; if rounding ever said otherwise, finish the step rather than drop time
    const dt = next - now > 0 ? Math.min(left, next - now) : left;
    const d0 = u - v;
    const d1 = d0 * Math.exp(-dt / tau);
    work += u * p.C * (d0 - d1);
    heat += 0.5 * p.C * (d0 * d0 - d1 * d1);
    v = u - d1;
    now += dt;
    left -= dt;
  }
  return { v, work, heat };
}

export function rcCurrent(p: RcParams, v: number, t: number): number {
  return (rcSupply(p, t).u - v) / p.R;
}

/** Capacitor voltage after charging from v₀ toward u for time t: u + (v₀ − u)e^(−t/RC) */
export function rcVoltage(u: number, v0: number, R: number, C: number, t: number): number {
  return u + (v0 - u) * Math.exp(-t / (R * C));
}

// ---------------- Cells with internal resistance ----------------

export interface Cell {
  id: string;
  label: string;
  /** Open-circuit EMF (V) */
  emf: number;
  /** Internal resistance (Ω) */
  r: number;
  note: string;
}

/** Typical values for fresh cells at room temperature (they vary between makes, with age and charge state). */
export const CELLS: Cell[] = [
  { id: 'aa', label: 'AA alkaline', emf: 1.58, r: 0.2, note: 'fresh LR6; datasheets give 150–300 mΩ' },
  { id: 'pp3', label: '9 V alkaline', emf: 9.5, r: 1.5, note: 'six alkaline cells in series, about 1–2 Ω' },
  { id: 'li', label: 'Li-ion 18650', emf: 3.7, r: 0.05, note: 'half charged; 20–80 mΩ depending on the cell' },
  { id: 'car', label: 'Car battery', emf: 12.6, r: 0.01, note: 'lead–acid starter battery: hundreds of amps for the starter motor' },
  { id: 'lemon', label: 'Lemon cell', emf: 0.9, r: 1800, note: 'copper and zinc strips in a lemon: about 0.5 mA when shorted' },
];

export const cellCurrent = (emf: number, r: number, R: number) => emf / (R + r);
export const terminalVoltage = (emf: number, r: number, R: number) => (emf * R) / (R + r);
export const loadPower = (emf: number, r: number, R: number) => (emf * emf * R) / ((R + r) * (R + r));
export const efficiency = (r: number, R: number) => R / (R + r);
/** Most power any load can draw, at R = r: E²/4r */
export const maxLoadPower = (emf: number, r: number) => (emf * emf) / (4 * r);

/**
 * Reading of a 3½-digit autoranging multimeter: 1999 counts on the lowest range that fits,
 * so the last digit is 10^(D−3) for a reading below 2×10^D.
 */
export function dmmRound(x: number): number {
  const ax = Math.abs(x);
  if (!(ax > 0)) return 0;
  const e = Math.ceil(Math.log10(ax / 1.9995)) - 3;
  // Scale by an exact power of ten so the result is the double nearest the decimal reading
  if (e < 0) {
    const m = 10 ** -e;
    return Math.round(x * m) / m;
  }
  const m = 10 ** e;
  return Math.round(x / m) * m;
}

/** Standard normal deviate from a uniform source (Box–Muller). */
export function gaussian(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Meter readings of current and terminal voltage for load R, with relative scatter σ. */
export function takeReading(cell: { emf: number; r: number }, R: number, sigma: number, rand: () => number): { I: number; V: number; R: number } {
  const I = cellCurrent(cell.emf, cell.r, R) * (1 + sigma * gaussian(rand));
  const V = terminalVoltage(cell.emf, cell.r, R) * (1 + sigma * gaussian(rand));
  return { I: dmmRound(I), V: dmmRound(V), R };
}

export interface LineFit {
  slope: number;
  intercept: number;
  seSlope: number;
  seIntercept: number;
  n: number;
}

/** Ordinary least-squares line y = intercept + slope·x with standard errors (n ≥ 3 for errors). */
export function linearFit(xs: readonly number[], ys: readonly number[]): LineFit | null {
  const n = xs.length;
  if (n < 2) return null;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i] / n;
    my += ys[i] / n;
  }
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - mx) ** 2;
    sxy += (xs[i] - mx) * (ys[i] - my);
  }
  if (!(sxx > 0)) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (ys[i] - intercept - slope * xs[i]) ** 2;
  const s = n > 2 ? Math.sqrt(ss / (n - 2)) : NaN;
  return { slope, intercept, seSlope: s / Math.sqrt(sxx), seIntercept: s * Math.sqrt(1 / n + (mx * mx) / sxx), n };
}
