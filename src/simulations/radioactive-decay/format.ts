import { DAY, HOUR, MINUTE, YEAR } from './physics.ts';

export interface TimeUnit {
  label: string;
  seconds: number;
}

const UNITS: TimeUnit[] = [
  { label: 'µs', seconds: 1e-6 },
  { label: 'ms', seconds: 1e-3 },
  { label: 's', seconds: 1 },
  { label: 'min', seconds: MINUTE },
  { label: 'h', seconds: HOUR },
  { label: 'd', seconds: DAY },
  { label: 'y', seconds: YEAR },
  { label: 'thousand y', seconds: 1e3 * YEAR },
  { label: 'million y', seconds: 1e6 * YEAR },
  { label: 'billion y', seconds: 1e9 * YEAR },
];

/** The unit in which a time scale reads as roughly 1–1000 (minutes up to 2 h, hours up to 2 d, …) */
export function unitFor(seconds: number): TimeUnit {
  // below: µs, ms, s, min, h, d, y, thousand y, million y; above the last: billion y
  const limits = [1e-3, 1, 120, 2 * HOUR, 2 * DAY, YEAR, 1e5 * YEAR, 1e6 * YEAR, 1e9 * YEAR];
  for (let i = 0; i < limits.length; i++) if (seconds < limits[i]) return UNITS[i];
  return UNITS[UNITS.length - 1];
}

function sig(v: number, digits: number): string {
  const a = Math.abs(v);
  if (a >= 10 ** digits) return Math.round(v).toLocaleString('en-US');
  const d = Math.max(0, digits - 1 - Math.floor(Math.log10(Math.max(a, 1e-300))));
  return v.toFixed(Math.min(d, 6));
}

/** A duration in its natural unit: "55.6 s", "6.01 h", "5,700 y", "4.47 billion y" */
export function fmtTime(seconds: number, digits = 3): string {
  if (!Number.isFinite(seconds)) return '∞';
  if (seconds === 0) return '0 s';
  const u = unitFor(Math.abs(seconds));
  return `${sig(seconds / u.seconds, digits)} ${u.label}`;
}

const PREFIX: [number, string][] = [
  [1e12, 'T'],
  [1e9, 'G'],
  [1e6, 'M'],
  [1e3, 'k'],
  [1, ''],
  [1e-3, 'm'],
  [1e-6, 'µ'],
  [1e-9, 'n'],
  [1e-12, 'p'],
];

/** SI prefix notation: si(0.0123, 'Bq') → "12.3 mBq" */
export function si(x: number, unit: string, digits = 3): string {
  if (!Number.isFinite(x)) return '—';
  const a = Math.abs(x);
  if (a < 1e-15) return `0 ${unit}`;
  for (const [f, p] of PREFIX) {
    if (a >= f * 0.9995) {
      const v = x / f;
      const d = Math.max(0, digits - 1 - Math.floor(Math.log10(Math.abs(Number(v.toPrecision(digits))))));
      return `${v.toFixed(d)} ${p}${unit}`;
    }
  }
  return `${(x / 1e-12).toPrecision(digits)} p${unit}`;
}

/** Large counts with thousands separators */
export const fmtCount = (n: number) => Math.round(n).toLocaleString('en-US');
