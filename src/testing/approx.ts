import assert from 'node:assert/strict';

/**
 * Assert |actual − expected| ≤ max(abs, rel·|expected|). Give the tolerance the physics
 * justifies (integrator order, Monte Carlo noise, tabulated-data precision), not a loose
 * catch-all, so the test fails when the solver drifts.
 */
export function assertClose(
  actual: number,
  expected: number,
  tol: { rel?: number; abs?: number },
  what: string,
): void {
  const allowed = Math.max(tol.abs ?? 0, (tol.rel ?? 0) * Math.abs(expected));
  const err = Math.abs(actual - expected);
  assert.ok(
    Number.isFinite(actual) && err <= allowed,
    `${what}: got ${actual}, expected ${expected} ± ${allowed.toPrecision(3)} (off by ${err.toPrecision(3)})`,
  );
}

/** Assert lo ≤ x ≤ hi. */
export function assertBetween(x: number, lo: number, hi: number, what: string): void {
  assert.ok(Number.isFinite(x) && x >= lo && x <= hi, `${what}: got ${x}, expected within [${lo}, ${hi}]`);
}

/** Seeded PRNG (mulberry32) for solvers that accept an injectable random source. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
