import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  dipoleStrength,
  lifetime,
  meanRadius,
  mostProbableRadius,
  mulberry32,
  photonWavelength,
  radialDistribution,
  sampleOrbital,
  type Orbital,
} from './physics.ts';

const orb = (n: number, l: number, m = 0): Orbital => ({ n, l, m });

function integrate(n: number, l: number, f: (r: number) => number): number {
  const { r, P } = radialDistribution(n, l, 20000);
  const dr = r[1] - r[0];
  let s = 0;
  for (let i = 1; i < r.length; i++) s += 0.5 * (P[i] * f(r[i]) + P[i - 1] * f(r[i - 1])) * dr;
  return s;
}

test('radial functions are normalized and ⟨r⟩ = (3n² − l(l+1)) a₀ / 2', () => {
  for (let n = 1; n <= 4; n++) {
    for (let l = 0; l < n; l++) {
      assertClose(integrate(n, l, () => 1), 1, { abs: 1e-6 }, `∫P dr for ${n},${l}`);
      assertClose(integrate(n, l, (r) => r), meanRadius(n, l), { rel: 1e-6 }, `⟨r⟩ for ${n},${l}`);
    }
  }
});

test('circular orbitals (l = n − 1) peak at the Bohr radius n² a₀', () => {
  for (let n = 1; n <= 4; n++) assertClose(mostProbableRadius(n, n - 1), n * n, { rel: 5e-3 }, `r_mp for n=${n}`);
});

test('spectral lines: Lyman α 121.57 nm and Balmer Hα 656.47 nm (vacuum, reduced mass)', () => {
  assertClose(photonWavelength(2, 1), 121.567, { abs: 0.01 }, 'Lyman α');
  assertClose(photonWavelength(3, 2), 656.47, { abs: 0.02 }, 'Hα');
  assertClose(photonWavelength(4, 2), 486.27, { abs: 0.02 }, 'Hβ');
});

test('dipole selection rules: Δl = ±1 only', () => {
  assert.ok(dipoleStrength(orb(2, 1), orb(1, 0)) > 0.1, '2p → 1s allowed');
  assert.equal(dipoleStrength(orb(2, 0), orb(1, 0)), 0, '2s → 1s forbidden');
  assert.equal(dipoleStrength(orb(3, 2), orb(1, 0)), 0, '3d → 1s forbidden (Δl = 2)');
  assert.equal(dipoleStrength(orb(3, 0), orb(2, 0)), 0, '3s → 2s forbidden');
  assert.equal(lifetime(orb(2, 0)), Infinity, '2s is metastable to one-photon decay');
});

test('radiative lifetimes match the textbook values', () => {
  // Bethe & Salpeter / Wiese et al.: 2p 1.596 ns, 3s 158.4 ns, 3p 5.27 ns, 3d 15.6 ns, 4f 72.6 ns
  const cases: [Orbital, number][] = [
    [orb(2, 1), 1.596e-9],
    [orb(3, 0), 158.4e-9],
    [orb(3, 1, 1), 5.27e-9],
    [orb(3, 2, -2), 15.6e-9],
    [orb(4, 3, 1), 72.6e-9],
  ];
  for (const [o, tau] of cases) assertClose(lifetime(o), tau, { rel: 0.01 }, `τ(${o.n},${o.l})`);
});

test('the sampled electron cloud reproduces ⟨r⟩', () => {
  const rand = mulberry32(12345);
  for (const o of [orb(1, 0), orb(3, 2, 1)]) {
    const pts = sampleOrbital(o, 20000, rand);
    let s = 0;
    for (let i = 0; i < pts.length; i += 3) s += Math.hypot(pts[i], pts[i + 1], pts[i + 2]);
    assertClose(s / (pts.length / 3), meanRadius(o.n, o.l), { rel: 0.02 }, `sampled ⟨r⟩ ${o.n},${o.l}`);
  }
});
