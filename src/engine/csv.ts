/**
 * CSV export for the lab charts (LivePlot, XYChart). Pure functions, so `csv.test.ts` checks
 * them in Node; the browser download lives in `src/components/CsvButton.tsx`.
 *
 * Output follows RFC 4180 (CRLF rows, double-quoted fields where needed). Numbers keep 10
 * significant figures, far more than any solver here is accurate to, without float noise
 * such as 0.30000000000000004. Non-finite values become empty cells, which spreadsheets and
 * pandas read as missing data.
 */

export type Cell = number | string | null | undefined;

export interface Table {
  header: string[];
  rows: Cell[][];
}

/** A number as a CSV cell: 10 significant figures, shortest form, '' if not finite. */
export function formatNumber(v: number): string {
  if (!Number.isFinite(v)) return '';
  // Number() drops the trailing zeros toPrecision pads with; -0 prints as 0.
  return String(Number(v.toPrecision(10)) + 0);
}

/**
 * A text cell: quoted when it holds a comma, quote or line break, and prefixed with an
 * apostrophe when it starts like a spreadsheet formula (=, +, -, @), so Excel shows the
 * label instead of evaluating it.
 */
export function formatText(s: string): string {
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function formatCell(c: Cell): string {
  if (c === null || c === undefined) return '';
  return typeof c === 'number' ? formatNumber(c) : formatText(c);
}

export function toCsv({ header, rows }: Table): string {
  return [header, ...rows].map((row) => row.map(formatCell).join(',')).join('\r\n') + '\r\n';
}

/** "Mechanical Energy: T + V (J)" → "mechanical-energy-t-v-j", for file names. */
export function slugify(s: string): string {
  return (
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'data'
  );
}

/** A column heading with its unit: "Kinetic T (J)". */
export function withUnit(label: string, unit?: string): string {
  return unit ? `${label} (${unit})` : label;
}

export interface TimeSeriesColumn {
  label: string;
  values: number[];
  unit?: string;
}

/**
 * LivePlot's rolling series as columns beside their shared x (usually time). Ring buffers
 * drop their oldest samples first, so columns of different lengths are aligned at the newest
 * sample (the last row) and padded with empty cells at the top. Without x, the first column
 * counts samples.
 */
export function timeSeriesTable(x: TimeSeriesColumn | undefined, series: TimeSeriesColumn[]): Table {
  const columns = x ? [x, ...series] : series;
  const n = Math.max(0, ...columns.map((c) => c.values.length));
  const header = [x ? withUnit(x.label, x.unit) : 'sample', ...series.map((s) => withUnit(s.label, s.unit))];
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const at = (c: TimeSeriesColumn) => c.values[c.values.length - n + i];
    rows.push([x ? at(x) : i, ...series.map(at)]);
  }
  return { header, rows };
}

export interface XYColumnSeries {
  label: string;
  points: { x: number; y: number }[];
}

/**
 * XYChart series as a table. When every series is sampled at the same x values (theory curves
 * on one grid), one x column is shared: x, y₁, y₂, … Otherwise each series gets its own x and
 * y column pair, padded with empty cells where it has fewer points.
 */
export function xyTable(xLabel: string, yLabel: string, series: XYColumnSeries[]): Table {
  if (series.length === 0) return { header: [xLabel], rows: [] };
  const first = series[0].points;
  const sharedX = series.every(
    (s) => s.points.length === first.length && s.points.every((p, i) => Object.is(p.x, first[i].x)),
  );
  if (sharedX) {
    return {
      header: [xLabel, ...series.map((s) => (series.length === 1 && !s.label ? yLabel : `${s.label}: ${yLabel}`))],
      rows: first.map((p, i) => [p.x, ...series.map((s) => s.points[i].y)]),
    };
  }
  const n = Math.max(...series.map((s) => s.points.length));
  return {
    header: series.flatMap((s) => [`${s.label}: ${xLabel}`, `${s.label}: ${yLabel}`]),
    rows: Array.from({ length: n }, (_, i) => series.flatMap((s) => [s.points[i]?.x, s.points[i]?.y])),
  };
}
