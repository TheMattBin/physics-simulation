const PREFIXES: [number, string][] = [
  [1e6, 'M'],
  [1e3, 'k'],
  [1, ''],
  [1e-3, 'm'],
  [1e-6, 'µ'],
  [1e-9, 'n'],
];

function sig(v: number, digits: number): string {
  const a = Math.abs(v);
  const dec = a >= 100 ? digits - 3 : a >= 10 ? digits - 2 : digits - 1;
  return v.toFixed(Math.max(0, dec));
}

/** Engineering notation with an SI prefix: si(0.0047, 'F') → "4.70 mF" */
export function si(x: number, unit: string, digits = 3): string {
  if (Number.isNaN(x)) return '—';
  if (!Number.isFinite(x)) return `${x < 0 ? '−' : ''}∞ ${unit}`;
  const a = Math.abs(x);
  if (a < 1e-12) return `0 ${unit}`;
  for (const [f, p] of PREFIXES) {
    // 0.9995 so that 999.96 becomes "1.00 k", not "1000"
    if (a >= f * 0.9995) return `${sig(x / f, digits).replace('-', '−')} ${p}${unit}`;
  }
  return `${sig(x / 1e-9, digits).replace('-', '−')} n${unit}`;
}

/** Compact component value: 10 kΩ, 4.7 kΩ, 470 µF (trailing zeros dropped) */
export function siShort(x: number, unit: string): string {
  return si(x, unit, 3).replace(/\.0+ /, ' ').replace(/(\.\d*?)0+ /, '$1 ');
}

/** Time in s, ms or µs */
export function siTime(t: number): string {
  if (!Number.isFinite(t)) return '∞';
  if (t >= 3600) return `${(t / 3600).toFixed(2)} h`;
  if (t >= 120) return `${(t / 60).toFixed(1)} min`;
  return si(t, 's');
}
