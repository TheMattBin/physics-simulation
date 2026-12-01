/**
 * Shareable lab setups: a lab's parameters round-trip through the URL's query string
 * (`#/sim/<id>?m1=2&theta1=140`). Pure functions, so `share.test.ts` checks them in Node;
 * the React hooks live in `src/components/share.tsx`.
 *
 * A link is untrusted input (old, hand-edited or truncated), so every value is parsed by a
 * field that knows its type and range: numbers are clamped into the slider's range, unknown
 * choices are dropped, and anything unreadable falls back to the lab's default. A shared
 * value stays inside the range its sliders allow (the union over scenarios or presets, where
 * a slider's range depends on them); rules that tie values together are the lab's to apply
 * when it starts (see normalizeLens in the optics lab).
 */

export interface Field<T> {
  /** The value a link's text stands for, or undefined if it isn't one. */
  parse(raw: string): T | undefined;
  format(value: T): string;
}

/** Shortest text for a number: 12 significant figures, no float noise, -0 as 0. */
export function formatNumber(v: number): string {
  return String(Number(v.toPrecision(12)) + 0);
}

/** A number, clamped into [min, max] (a slider's range); `int` rounds it to a whole number. */
export function num(min: number, max: number, options: { int?: boolean } = {}): Field<number> {
  return {
    parse(raw) {
      if (raw.trim() === '') return undefined;
      const v = Number(raw);
      if (!Number.isFinite(v)) return undefined;
      const clamped = Math.min(max, Math.max(min, v));
      return options.int ? Math.round(clamped) : clamped;
    },
    format: formatNumber,
  };
}

/** An on/off switch: written as 1 or 0. */
export const bool: Field<boolean> = {
  parse(raw) {
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
    return undefined;
  },
  format: (v) => (v ? '1' : '0'),
};

/** One of a fixed list of choices (a scenario, a preset, a material). */
export function oneOf<const T extends string>(values: readonly T[]): Field<T> {
  return {
    parse: (raw) => (values as readonly string[]).includes(raw) ? (raw as T) : undefined,
    format: (v) => v,
  };
}

/** A 2D position (a draggable marker) as "a,b", each coordinate clamped into [min, max]. */
export function pair<A extends string, B extends string>(a: A, b: B, min: number, max: number): Field<Record<A | B, number>> {
  const field = num(min, max);
  return {
    parse(raw) {
      const parts = raw.split(',');
      if (parts.length !== 2) return undefined;
      const [va, vb] = parts.map((v) => field.parse(v));
      return va === undefined || vb === undefined ? undefined : ({ [a]: va, [b]: vb } as Record<A | B, number>);
    },
    format: (v) => `${formatNumber(v[a])},${formatNumber(v[b])}`,
  };
}

/** A field whose value then goes through a lab's own rule (a snap away from zero, say). */
export function refine<T>(field: Field<T>, rule: (value: T) => T): Field<T> {
  return {
    parse(raw) {
      const value = field.parse(raw);
      return value === undefined ? undefined : rule(value);
    },
    format: field.format,
  };
}

/** A field that can also be empty (no preset highlighted): written as "none". */
export function orNone<T>(field: Field<T>): Field<T | null> {
  return {
    parse: (raw) => (raw === 'none' ? null : field.parse(raw)),
    format: (v) => (v === null ? 'none' : field.format(v)),
  };
}

/**
 * Structured data (a list of circuit parts) as JSON. `check` validates and rebuilds the value
 * from whatever the link held, returning undefined to reject it.
 */
export function json<T>(check: (value: unknown) => T | undefined): Field<T> {
  return {
    parse(raw) {
      try {
        return check(JSON.parse(raw));
      } catch {
        return undefined;
      }
    },
    format: (v) => JSON.stringify(v),
  };
}

/** A field's value from a link, or `fallback` when the link lacks it or holds nonsense. */
export function readField<T>(params: URLSearchParams, key: string, field: Field<T>, fallback: T): T {
  const raw = params.get(key);
  if (raw === null) return fallback;
  // Not `??`: null is a real value for an orNone field ("no preset")
  const value = field.parse(raw);
  return value === undefined ? fallback : value;
}

/** The query string for a setup: `entries` in order, with values already formatted. */
export function setupQuery(entries: [key: string, value: string][]): string {
  return new URLSearchParams(entries).toString();
}

/**
 * A lab's share link: same page, hash route to the lab, plus the setup query. `base` is the
 * page URL without its hash (origin + path + search), so a link from a GitHub Pages subpath
 * points back to that subpath.
 */
export function shareUrl(base: string, labId: string, query: string): string {
  return `${base}#/sim/${labId}${query ? `?${query}` : ''}`;
}
