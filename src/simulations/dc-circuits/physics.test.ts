import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertBetween, assertClose, seededRandom } from '../../testing/approx.ts';
import { N_NODES, PRESETS, node, type Preset } from './circuits.ts';
import {
  CAP_ESR,
  CELLS,
  analyzeCircuit,
  capEnergy,
  dmmRound,
  efficiency,
  evolveCaps,
  linearFit,
  loadPower,
  luFactor,
  luSolve,
  maxLoadPower,
  powerBalance,
  rcAdvance,
  solveCircuit,
  sourceWork,
  symEigen,
  takeReading,
  timeConstants,
  type CircuitAnalysis,
  type Part,
  type PartKind,
  type RcParams,
} from './physics.ts';

// All circuit answers below are exact rational numbers, so the solver (LU with pivoting on a
// handful of unknowns) should reproduce them to roundoff: 1e-12 relative is ~10⁴ ulps of headroom.
const EXACT = { rel: 1e-12, abs: 1e-14 };

const preset = (id: string): Preset => PRESETS.find((p) => p.id === id)!;
const capVoltages = (an: CircuitAnalysis, charge: Record<number, number> = {}) =>
  Float64Array.from(an.caps, (i) => charge[an.parts[i].id] ?? 0);

/** Index of the part on the edge between grid points a and b */
function at(parts: readonly Part[], a: [number, number], b: [number, number]): number {
  const na = node(...a);
  const nb = node(...b);
  const i = parts.findIndex((p) => (p.a === na && p.b === nb) || (p.a === nb && p.b === na));
  assert.ok(i >= 0, `no part between ${a} and ${b}`);
  return i;
}

let nextId = 1000;
const part = (kind: PartKind, a: [number, number], b: [number, number], extra: Partial<Part> = {}): Part => ({
  id: nextId++,
  kind,
  a: node(...a),
  b: node(...b),
  value: 0,
  ...extra,
});

/** Sum of currents leaving each grid node through every part (KCL residual) */
function kclResidual(an: CircuitAnalysis, I: Float64Array): { worst: number; scale: number } {
  const net = new Float64Array(an.nNodes);
  let scale = 0;
  an.parts.forEach((p, i) => {
    net[p.a] += I[i];
    net[p.b] -= I[i];
    scale = Math.max(scale, Math.abs(I[i]));
  });
  return { worst: Math.max(...Array.from(net, Math.abs)), scale };
}

test('dense LU and Jacobi eigen-decomposition reproduce known answers', () => {
  // 3×3 system with solution (1, −2, 3), first pivot zero so pivoting is exercised
  const A = Float64Array.from([0, 2, 1, 1, 1, 1, 2, -1, 4]);
  const x = luSolve(luFactor(A, 3), [-1, 2, 16]);
  [1, -2, 3].forEach((e, i) => assertClose(x[i], e, EXACT, `x${i}`));
  assert.ok(luFactor(Float64Array.from([1, 2, 2, 4]), 2).singular, 'rank-1 matrix flagged singular');

  // [[2,1],[1,2]] has eigenvalues 1 and 3; a graded matrix keeps its tiny eigenvalue accurately
  const e = symEigen([2, 1, 1, 2], 2);
  assert.deepEqual(Array.from(e.values, (v) => Math.round(v * 1e12) / 1e12).sort(), [1, 3]);
  const big = 1e9;
  const g = symEigen([big + 1, -big, -big, big + 1], 2); // eigenvalues 1 and 2·10⁹ + 1
  const small = Math.min(...g.values);
  assertClose(small, 1, { rel: 1e-6 }, 'small eigenvalue next to a 10⁹ one');
  // eigenvectors orthonormal
  const v = g.vectors;
  assertClose(v[0] * v[1] + v[2] * v[3], 0, { abs: 1e-14 }, 'orthogonal eigenvectors');
});

test('series vs parallel bulbs: half the voltage and a quarter of the power each in series', () => {
  const { parts } = preset('bulbs');
  const an = analyzeCircuit(parts, N_NODES);
  const sol = solveCircuit(an, []);
  // Series: 6 V across 24 Ω → 0.25 A, 0.75 W per bulb. Parallel: 6 V across each 12 Ω → 0.5 A, 3 W.
  for (const [a, b] of [
    [[1, 1], [2, 1]],
    [[2, 1], [3, 1]],
  ] as [[number, number], [number, number]][]) {
    const i = at(parts, a, b);
    assertClose(Math.abs(sol.I[i]), 0.25, EXACT, 'series bulb current');
    assertClose(sol.I[i] ** 2 * 12, 0.75, EXACT, 'series bulb power');
  }
  for (const x of [7, 8]) {
    const i = at(parts, [x, 2], [x, 3]);
    assertClose(Math.abs(sol.I[i]), 0.5, EXACT, 'parallel bulb current');
  }
  assertClose(sol.I[at(parts, [5, 3], [5, 2])], 1, EXACT, 'parallel battery current');
  assertClose(sol.I[at(parts, [0, 3], [0, 2])], 0.25, EXACT, 'series battery current');
});

test("Kirchhoff's two-battery circuit matches the hand solution, and the 6 V battery is charged", () => {
  const { parts } = preset('kirchhoff');
  const an = analyzeCircuit(parts, N_NODES);
  const sol = solveCircuit(an, []);
  // Node equation at the top rail: (12 − V)/4 + (6 − V)/3 = V/6  ⇒  V = 20/3 V
  assertClose(sol.V[node(4, 1)], 20 / 3, EXACT, 'top rail potential');
  assertClose(sol.reading[at(parts, [1, 4], [1, 3])], 4 / 3, EXACT, 'I₁ (12 V branch)');
  assertClose(sol.reading[at(parts, [4, 3], [4, 4])], 10 / 9, EXACT, 'I₃ (6 Ω branch)');
  assertClose(sol.reading[at(parts, [7, 4], [7, 3])], -2 / 9, EXACT, 'I₂ runs backwards through the 6 V battery');
  const pb = powerBalance(an, sol, []);
  // 12·(4/3) − 6·(2/9) = 16 − 4/3 W delivered; the same is dissipated
  assertClose(pb.source, 16 - 4 / 3, EXACT, 'net EMF power');
  assertClose(pb.heat, pb.source, EXACT, 'all of it heats the resistors');
});

test('Wheatstone bridge: null at balance, Thevenin current when unbalanced', () => {
  const { parts } = preset('bridge');
  const meter = at(parts, [4, 2], [5, 2]);
  const sol = solveCircuit(analyzeCircuit(parts, N_NODES), []);
  assertClose(sol.reading[meter], 0, { abs: 1e-14 }, 'balanced bridge');

  const rx = at(parts, [6, 3], [6, 4]);
  const unbalanced = parts.map((p, i) => (i === rx ? { ...p, value: 330 } : p));
  const I = solveCircuit(analyzeCircuit(unbalanced, N_NODES), []).reading[meter];
  // Thevenin: each arm is a divider with source resistance R₁∥R₂ (resp. R₃∥Rₓ); the ideal meter shorts them
  const E = 9;
  const [R1, R2, R3, Rx] = [100, 200, 150, 330];
  const expected = (E * R2 / (R1 + R2) - E * Rx / (R3 + Rx)) / ((R1 * R2) / (R1 + R2) + (R3 * Rx) / (R3 + Rx));
  assertClose(I, expected, EXACT, 'galvanometer current');
});

test('a voltage divider sags under load; meters behave like ideal meters', () => {
  const { parts } = preset('divider');
  const vm = at(parts, [5, 3], [5, 4]);
  assertClose(solveCircuit(analyzeCircuit(parts, N_NODES), []).reading[vm], 6, EXACT, 'unloaded output');
  const sw = at(parts, [6, 2], [7, 2]);
  const loaded = parts.map((p, i) => (i === sw ? { ...p, closed: true } : p));
  // 10 kΩ ∥ 10 kΩ = 5 kΩ below 10 kΩ: 12·5/15 = 4 V
  assertClose(solveCircuit(analyzeCircuit(loaded, N_NODES), []).reading[vm], 4, EXACT, 'loaded output');

  // An ammeter across a resistor shorts it; a voltmeter in series reads the EMF and stops the current.
  const loop = (meter: Part): Part[] => [
    part('battery', [0, 1], [0, 0], { value: 9 }),
    part('wire', [0, 0], [1, 0]),
    part('resistor', [1, 0], [1, 1], { value: 100 }),
    part('wire', [1, 1], [0, 1]),
    meter,
    part('resistor', [2, 0], [2, 1], { value: 50 }),
    part('wire', [1, 0], [2, 0]),
    part('wire', [1, 1], [2, 1]),
  ];
  const shorted = loop(part('ammeter', [1, 0], [1, 1]));
  // Ammeter and the 100 Ω resistor share the edge (1,0)–(1,1) in this hand-built list, so the meter
  // is in parallel with both resistors: they carry nothing and the battery is shorted (ideal → ∞).
  const s1 = solveCircuit(analyzeCircuit(shorted, N_NODES), []);
  assert.equal(s1.I[2], 0, 'resistor bypassed by the ammeter');
  assert.deepEqual(s1.shortParts, [0], 'battery flagged as short-circuited');
  assert.equal(s1.I[0], Infinity, 'ideal battery: unlimited current');

  const series: Part[] = [
    part('battery', [0, 1], [0, 0], { value: 9 }),
    part('voltmeter', [0, 0], [1, 0]),
    part('resistor', [1, 0], [1, 1], { value: 100 }),
    part('wire', [1, 1], [0, 1]),
  ];
  const s2 = solveCircuit(analyzeCircuit(series, N_NODES), []);
  assert.equal(s2.I[2], 0, 'no current through a voltmeter');
  assertClose(s2.reading[1], 9, EXACT, 'voltmeter in series reads the EMF (red lead on +)');
});

test('short circuits: internal resistance limits the current; ideal loops are flagged', () => {
  const real: Part[] = [part('battery', [0, 1], [0, 0], { value: 12.6, r: 0.01 }), part('wire', [0, 0], [0, 1])];
  const s = solveCircuit(analyzeCircuit(real, N_NODES), []);
  assertClose(s.I[0], 1260, EXACT, 'car battery short-circuit current E/r');
  assertClose(s.I[1], 1260, EXACT, 'same current returns through the wire');
  assert.deepEqual(s.shortParts, [], 'a limited current is not an ideal short');

  // Two ideal batteries in parallel: equal EMFs share the load equally; unequal ones short.
  const parallel = (e2: number): Part[] => [
    part('battery', [0, 1], [0, 0], { value: 6 }),
    part('battery', [1, 1], [1, 0], { value: e2 }),
    part('wire', [0, 0], [1, 0]),
    part('wire', [0, 1], [1, 1]),
    part('wire', [1, 0], [2, 0]),
    part('resistor', [2, 0], [2, 1], { value: 3 }),
    part('wire', [2, 1], [1, 1]),
  ];
  const eq = analyzeCircuit(parallel(6), N_NODES);
  assert.ok(eq.idealLoop);
  const se = solveCircuit(eq, []);
  // The 1 µΩ each battery is given inside the loop shifts the 3 Ω load current by ~2e-7 relative
  assertClose(se.I[0], 1, { rel: 1e-6 }, 'each battery supplies half of 2 A');
  assertClose(se.I[1], 1, { rel: 1e-6 }, 'each battery supplies half of 2 A');
  const su = solveCircuit(analyzeCircuit(parallel(4.5), N_NODES), []);
  assert.deepEqual(su.shortParts, [0, 1], '6 V against 4.5 V with no resistance');

  // The 1 µΩ goes only to batteries of the looped circuit: an ideal battery elsewhere stays ideal
  const elsewhere = [...parallel(4.5), part('battery', [6, 1], [6, 0], { value: 9 }), part('resistor', [6, 0], [7, 0], { value: 9 }), part('wire', [7, 0], [7, 1]), part('wire', [7, 1], [6, 1])];
  const ae = analyzeCircuit(elsewhere, N_NODES);
  assert.ok(ae.rEff[0] > 0 && ae.rEff[1] > 0, 'looped batteries regularized');
  assert.equal(ae.rEff[7], 0, 'separate circuit keeps its ideal battery');
  assertClose(solveCircuit(ae, []).I[7], 1, EXACT, 'and its exact 9 V / 9 Ω current');

  // A wire straight across an ideal battery carries the unlimited current too, out of + and back to −
  const shorted = solveCircuit(analyzeCircuit([part('battery', [0, 1], [0, 0], { value: 6 }), part('wire', [0, 0], [1, 0]), part('wire', [1, 0], [1, 1]), part('wire', [1, 1], [0, 1])], N_NODES), []);
  assert.deepEqual(Array.from(shorted.I), [Infinity, Infinity, Infinity, Infinity], 'whole loop at ∞');
});

/** Random breadboard circuit on a 4×4 corner of the grid, every edge filled with probability 0.75 */
function randomCircuit(rand: () => number): Part[] {
  const kinds: PartKind[] = ['wire', 'resistor', 'resistor', 'bulb', 'battery', 'capacitor', 'switch', 'ammeter', 'voltmeter'];
  const parts: Part[] = [];
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
      ]) {
        if (x + dx > 3 || y + dy > 3 || rand() > 0.75) continue;
        const kind = kinds[Math.floor(rand() * kinds.length)];
        const flip = rand() < 0.5;
        const a: [number, number] = flip ? [x + dx, y + dy] : [x, y];
        const b: [number, number] = flip ? [x, y] : [x + dx, y + dy];
        const value =
          kind === 'resistor' || kind === 'bulb'
            ? Math.round(10 ** (1 + 3 * rand()))
            : kind === 'battery'
              ? 1 + Math.round(rand() * 22) / 2
              : kind === 'capacitor'
                ? 10 ** (-5 + 2 * rand())
                : 0;
        parts.push(part(kind, a, b, { value, r: kind === 'battery' ? Math.round(rand() * 20) / 10 : undefined, closed: rand() < 0.5 }));
      }
    }
  }
  return parts;
}

test("random circuits obey Kirchhoff's current law at every node and conserve energy (Tellegen)", () => {
  const rand = seededRandom(7);
  let checked = 0;
  for (let trial = 0; trial < 300; trial++) {
    const parts = randomCircuit(rand);
    const an = analyzeCircuit(parts, N_NODES);
    const v = Float64Array.from(an.caps, () => 20 * rand() - 10);
    const sol = solveCircuit(an, v);
    if (an.singular || sol.shortParts.length) continue;
    checked++;
    const { worst, scale } = kclResidual(an, sol.I);
    assert.ok(worst <= 1e-9 * scale + 1e-15, `KCL residual ${worst} (scale ${scale}) in trial ${trial}`);
    // Tellegen: Σ (V_a − V_b)·I over every part is zero, i.e. sources = heat + storage
    const pb = powerBalance(an, sol, v);
    // Floor: roundoff currents (~1e-16 A) where the true current is zero, times EMFs of up to 12 V
    const mag = Math.abs(pb.source) + pb.heat + Math.abs(pb.storage);
    assertClose(pb.source, pb.heat + pb.storage, { abs: 1e-9 * mag + 1e-12 }, `power balance, trial ${trial}`);
  }
  assert.ok(checked > 200, `only ${checked} usable random circuits`);
});

test('RC charging in the builder: v = E(1 − e^(−t/τ)) exactly, with τ = (R + ESR)C', () => {
  const { parts } = preset('rc');
  const an = analyzeCircuit(parts, N_NODES);
  const tau = (10_000 + CAP_ESR) * 470e-6;
  assertClose(timeConstants(an)[0], tau, EXACT, 'time constant');
  let v = capVoltages(an);
  let t = 0;
  for (const h of [0.5, 1.7, 2.5, 10]) {
    v = evolveCaps(an, v, h).v;
    t += h;
    assertClose(v[0], 9 * (1 - Math.exp(-t / tau)), EXACT, `v_C at t = ${t} s`);
  }
  // The exact propagator composes: one 4.7 s step equals 470 steps of 10 ms
  let w = capVoltages(an);
  for (let i = 0; i < 470; i++) w = evolveCaps(an, w, 0.01).v;
  assertClose(w[0], evolveCaps(an, capVoltages(an), 4.7).v[0], { rel: 1e-12 }, 'semigroup property');

  // Work summed over 1 ms frames (λh ≈ 2·10⁻⁴: the small-step series branch) equals one 2 s step
  let wf = capVoltages(an);
  let Wf = 0;
  for (let i = 0; i < 2000; i++) {
    const st = evolveCaps(an, wf, 1e-3);
    Wf += sourceWork(an, st.intV, 1e-3);
    wf = st.v;
  }
  assertClose(Wf, sourceWork(an, evolveCaps(an, capVoltages(an), 2).intV, 2), { rel: 1e-11 }, 'work independent of frame size');

  // Battery work over a full charge is Q·E = C·E²; the resistor gets half, the capacitor half.
  const full = evolveCaps(an, capVoltages(an), 60 * tau);
  const W = sourceWork(an, full.intV, 60 * tau);
  assertClose(W, 470e-6 * 81, { rel: 1e-9 }, 'work by the battery');
  assertClose(capEnergy(an, full.v), 0.5 * 470e-6 * 81, { rel: 1e-9 }, 'energy stored');
});

test('a two-stage RC ladder has the two time constants of its characteristic equation', () => {
  const [R1, C1, R2, C2] = [1000, 100e-6, 2000, 50e-6];
  const parts: Part[] = [
    part('battery', [0, 1], [0, 0], { value: 10 }),
    part('resistor', [0, 0], [1, 0], { value: R1 }),
    part('capacitor', [1, 0], [1, 1], { value: C1 }),
    part('resistor', [1, 0], [2, 0], { value: R2 }),
    part('capacitor', [2, 0], [2, 1], { value: C2 }),
    part('wire', [0, 1], [1, 1]),
    part('wire', [1, 1], [2, 1]),
  ];
  // With ideal capacitors: λ² − (1/R₁C₁ + 1/R₂C₁ + 1/R₂C₂)λ + 1/(R₁R₂C₁C₂) = 0
  const an = analyzeCircuit(parts, N_NODES, { esr: 0 });
  const b = 1 / (R1 * C1) + 1 / (R2 * C1) + 1 / (R2 * C2);
  const c = 1 / (R1 * R2 * C1 * C2);
  const disc = Math.sqrt(b * b - 4 * c);
  const expected = [2 / (b - disc), 2 / (b + disc)];
  timeConstants(an).forEach((tau, i) => assertClose(tau, expected[i], EXACT, `τ${i + 1}`));
});

test('exact modal evolution matches fine RK4 integration of the same network', () => {
  // Three-stage ladder with a bleed resistor and a bulb, default ESR: rates span 0.3–30 s⁻¹
  const parts: Part[] = [
    part('battery', [0, 2], [0, 0], { value: 10, r: 0.5 }),
    part('resistor', [0, 0], [1, 0], { value: 1000 }),
    part('capacitor', [1, 0], [1, 1], { value: 100e-6 }),
    part('resistor', [1, 0], [2, 0], { value: 2200 }),
    part('capacitor', [2, 1], [2, 0], { value: 47e-6 }),
    part('resistor', [2, 0], [3, 0], { value: 4700 }),
    part('capacitor', [3, 0], [3, 1], { value: 220e-6 }),
    part('bulb', [3, 0], [4, 0], { value: 10_000 }),
    part('wire', [4, 0], [4, 1]),
    part('wire', [4, 1], [3, 1]),
    part('wire', [1, 1], [2, 1]),
    part('wire', [2, 1], [3, 1]),
    part('wire', [0, 2], [1, 2]),
    part('wire', [1, 2], [1, 1]),
  ];
  const an = analyzeCircuit(parts, N_NODES);
  const v0 = Float64Array.from([2, -3, 5]);
  const rate = (v: Float64Array) => {
    const sol = solveCircuit(an, v);
    return Float64Array.from(an.caps, (pi, j) => sol.I[pi] / an.capC[j]);
  };
  let v = v0;
  const h = 1e-4;
  for (let i = 0; i < 20000; i++) {
    const k1 = rate(v);
    const k2 = rate(v.map((x, j) => x + 0.5 * h * k1[j]));
    const k3 = rate(v.map((x, j) => x + 0.5 * h * k2[j]));
    const k4 = rate(v.map((x, j) => x + h * k3[j]));
    v = v.map((x, j) => x + (h / 6) * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
  }
  const exact = evolveCaps(an, v0, 2).v;
  // RK4 global error ~ (λh)⁴ ≈ (30·10⁻⁴)⁴ ≈ 10⁻¹⁰ relative, so 1e-8 V is a safe bound
  v.forEach((x, j) => assertClose(exact[j], x, { abs: 1e-8 }, `capacitor ${j} after 2 s`));
});

test('capacitors in series split the voltage inversely to C and trap their middle charge', () => {
  const parts: Part[] = [
    part('battery', [0, 1], [0, 0], { value: 12 }),
    part('resistor', [0, 0], [1, 0], { value: 1000 }),
    part('capacitor', [1, 0], [1, 1], { value: 100e-6 }),
    part('capacitor', [1, 1], [1, 2], { value: 300e-6 }),
    part('wire', [1, 2], [0, 2]),
    part('wire', [0, 2], [0, 1]),
  ];
  const an = analyzeCircuit(parts, N_NODES);
  const taus = timeConstants(an);
  assert.equal(taus.length, 1, 'one charging mode; the trapped-charge mode has λ = 0');
  assertClose(taus[0], (1000 + 2 * CAP_ESR) * 75e-6, EXACT, 'τ = R·C_series');
  const v = evolveCaps(an, capVoltages(an), 3).v;
  // C_eq = 75 µF holds 0.9 mC: 9 V across 100 µF and 3 V across 300 µF
  assertClose(v[0], 9, { rel: 1e-9 }, 'v across 100 µF');
  assertClose(v[1], 3, { rel: 1e-9 }, 'v across 300 µF');

  // A capacitor straight across an ideal battery charges through its ESR alone: τ = ESR·C = 10 µs
  const direct: Part[] = [part('battery', [0, 1], [0, 0], { value: 6 }), part('wire', [0, 0], [1, 0]), part('capacitor', [1, 0], [1, 1], { value: 1e-3 }), part('wire', [1, 1], [0, 1])];
  const ad = analyzeCircuit(direct, N_NODES);
  assertClose(timeConstants(ad)[0], CAP_ESR * 1e-3, EXACT, 'ESR time constant');
  assertClose(evolveCaps(ad, [0], 1e-3).v[0], 6, EXACT, 'charged after 100 τ');
});

test('two-capacitor puzzle: half the energy is lost whatever the resistance', () => {
  for (const R of [10, 1000]) {
    const p = preset('twocap');
    const sw = at(p.parts, [2, 1], [3, 1]);
    const rr = at(p.parts, [3, 1], [4, 1]);
    const parts = p.parts.map((q, i) => (i === sw ? { ...q, closed: true } : i === rr ? { ...q, value: R } : q));
    const an = analyzeCircuit(parts, N_NODES);
    const v0 = capVoltages(an, p.charge);
    const U0 = capEnergy(an, v0);
    const tau = timeConstants(an)[0];
    assertClose(tau, (R + 2 * CAP_ESR) * 500e-6, EXACT, 'τ = R·C₁C₂/(C₁ + C₂)');
    // Heat by Simpson's rule on Σ I²R (an independent check of the energy bookkeeping)
    const T = 30 * tau;
    const N = 6000;
    const h = T / N;
    let v = v0;
    let heat = 0;
    for (let i = 0; i <= N; i++) {
      const pb = powerBalance(an, solveCircuit(an, v), v);
      heat += pb.heat * (i === 0 || i === N ? 1 : i % 2 ? 4 : 2) * (h / 3);
      assertClose(1e-3 * v[0] + 1e-3 * v[1], 9e-3, { rel: 1e-12 }, 'charge conserved');
      v = evolveCaps(an, v, h).v;
    }
    assertClose(heat, U0 / 2, { rel: 1e-9 }, `heat with R = ${R} Ω`);
    assertClose(capEnergy(an, v), U0 / 2, { rel: 1e-9 }, 'energy left');
  }
});

const RC: RcParams = { emf: 6, R: 10_000, C: 470e-6, mode: 'charge', steps: 1, hold: 1 };

test('RC circuit: exact exponential, and the resistor always takes half the energy', () => {
  const tau = RC.R * RC.C;
  const s = rcAdvance({ v: 0, work: 0, heat: 0 }, RC, 0, tau);
  assertClose(s.v, 6 * (1 - Math.exp(-1)), EXACT, '63.2 % after one τ');
  for (const R of [100, 100_000]) {
    const p = { ...RC, R, C: 1e-3 };
    const full = rcAdvance({ v: 0, work: 0, heat: 0 }, p, 0, 40 * R * 1e-3);
    assertClose(full.work, 1e-3 * 36, { rel: 1e-12 }, 'battery work Q·E');
    assertClose(full.heat, 0.5 * 1e-3 * 36, { rel: 1e-12 }, `heat with R = ${R}`);
  }
  // Discharge turns all of ½Cv₀² into heat
  const d = rcAdvance({ v: 6, work: 0, heat: 0 }, { ...RC, mode: 'discharge' }, 0, 40 * tau);
  assertClose(d.heat, 0.5 * 470e-6 * 36, { rel: 1e-12 }, 'discharge heat');
  assert.equal(d.work, 0);
});

test('staircase charging in N steps cuts the loss to 1/N, and step splitting does not matter', () => {
  const tau = RC.R * RC.C;
  for (const N of [1, 2, 4, 10]) {
    const p: RcParams = { ...RC, mode: 'staircase', steps: N, hold: 40 * tau };
    const s = rcAdvance({ v: 0, work: 0, heat: 0 }, p, 0, N * p.hold);
    assertClose(s.heat, (0.5 * RC.C * 36) / N, { rel: 1e-12 }, `heat with ${N} steps`);
  }
  // Step boundaries that land on a rounding edge (k·hold/hold just below k) must not drop time.
  // Reference: each held step relaxes exactly, v ← u_k + (v − u_k)e^(−hold/τ), then 5τ at the top.
  for (const [R, C] of [
    [47, 470e-6],
    [4700, 10e-6],
  ]) {
    const t1 = R * C;
    const ps: RcParams = { emf: 6, R, C, mode: 'staircase', steps: 7, hold: 5 * t1 };
    let ref = 0;
    for (let k = 1; k <= 7; k++) ref = (6 * k) / 7 + (ref - (6 * k) / 7) * Math.exp(-5);
    ref = 6 + (ref - 6) * Math.exp(-5);
    assertClose(rcAdvance({ v: 0, work: 0, heat: 0 }, ps, 0, 40 * t1).v, ref, EXACT, `7 steps in one call, R = ${R} Ω`);
  }

  // Same staircase advanced in uneven frames crossing the step boundaries, plus Simpson on I²R
  const p: RcParams = { ...RC, mode: 'staircase', steps: 3, hold: 2 * tau };
  const one = rcAdvance({ v: 0, work: 0, heat: 0 }, p, 0, 6 * tau);
  const rand = seededRandom(3);
  let s = { v: 0, work: 0, heat: 0 };
  let t = 0;
  while (t < 6 * tau) {
    const h = Math.min(6 * tau - t, rand() * 0.5);
    s = rcAdvance(s, p, t, h);
    t += h;
  }
  assertClose(s.v, one.v, EXACT, 'v independent of frame splitting');
  assertClose(s.heat, one.heat, { rel: 1e-12 }, 'heat independent of frame splitting');
  let heat = 0;
  for (let k = 0; k < 3; k++) {
    // Simpson within each held step (the current jumps at the step edges), with Ohm's law for the
    // step's own supply u_k = (k + 1)E/3, so the last sample is not read from the next step
    const n = 2000;
    const h = p.hold / n;
    const u = (p.emf * (k + 1)) / p.steps;
    let st = rcAdvance({ v: 0, work: 0, heat: 0 }, p, 0, k * p.hold);
    for (let i = 0; i <= n; i++) {
      const tt = k * p.hold + i * h;
      const I = (u - st.v) / p.R;
      heat += I * I * p.R * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * (h / 3);
      if (i < n) st = rcAdvance(st, p, tt, h);
    }
  }
  assertClose(heat, one.heat, { rel: 1e-9 }, 'heat from ∫I²R dt');
});

test('internal resistance: maximum load power at R = r, at 50 % efficiency', () => {
  for (const cell of CELLS) {
    let best = 0;
    let bestR = 0;
    for (let k = -3000; k <= 3000; k++) {
      const R = cell.r * 10 ** (k / 1000);
      const P = loadPower(cell.emf, cell.r, R);
      if (P > best) {
        best = P;
        bestR = R;
      }
    }
    assertClose(bestR, cell.r, { rel: 2.4e-3 }, `${cell.label}: optimum load (scan step 0.23 %)`);
    assertClose(best, maxLoadPower(cell.emf, cell.r), { rel: 1e-6 }, `${cell.label}: E²/4r`);
    assertClose(efficiency(cell.r, cell.r), 0.5, EXACT, 'efficiency at matched load');
  }
  const lemon = CELLS.find((c) => c.id === 'lemon')!;
  // Oberlin College's lemon-cell demonstration: about 0.9 V and 0.5 mA into a short
  assertClose(lemon.emf / lemon.r, 0.5e-3, { rel: 0.01 }, 'lemon short-circuit current');
  const aa = CELLS.find((c) => c.id === 'aa')!;
  assertBetween(aa.r, 0.15, 0.3, 'AA internal resistance within the Energizer E91 datasheet range');
});

test('multimeter rounding and the E–r line fit recover the cell', () => {
  assert.equal(dmmRound(1.5794), 1.579);
  assert.equal(dmmRound(9.4567), 9.46);
  assertClose(dmmRound(0.00049876), 0.000499, { rel: 1e-12 }, '1 µA resolution on the 2 mA range');
  assertClose(dmmRound(1.9996), 2.0, EXACT, 'over-range moves up a range');

  const cell = { emf: 1.58, r: 0.2 };
  const loads = [0.1, 0.2, 0.4, 0.8, 1.5, 3, 6, 12];
  const exact = loads.map((R) => ({ I: cell.emf / (R + cell.r), V: (cell.emf * R) / (R + cell.r) }));
  const f0 = linearFit(
    exact.map((p) => p.I),
    exact.map((p) => p.V),
  )!;
  assertClose(f0.intercept, cell.emf, EXACT, 'noiseless intercept = EMF');
  assertClose(-f0.slope, cell.r, EXACT, 'noiseless gradient = −r');

  // Seeded 0.3 % meter scatter: the fit lands within 4 standard errors of the truth
  const rand = seededRandom(42);
  const rs = loads.map((R) => takeReading(cell, R, 0.003, rand));
  const f = linearFit(
    rs.map((p) => p.I),
    rs.map((p) => p.V),
  )!;
  assert.ok(Math.abs(f.intercept - cell.emf) < 4 * f.seIntercept, `EMF ${f.intercept} ± ${f.seIntercept}`);
  assert.ok(Math.abs(-f.slope - cell.r) < 4 * f.seSlope, `r ${-f.slope} ± ${f.seSlope}`);
  assert.ok(f.seSlope < 0.02, 'r is measured to better than 20 mΩ');
});
