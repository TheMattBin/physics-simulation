import { useEffect, useRef } from 'react';
import { clamp, syncCanvasSize } from '../engine/math';
import { xyTable } from '../engine/csv';
import { CsvButton } from './CsvButton';

export interface XYSeries {
  label: string;
  color: string;
  points: { x: number; y: number }[];
  dashed?: boolean;
  dots?: boolean;
  /** Fill the area under the curve to yRange[0] (for histograms / pulse profiles) */
  fill?: boolean;
  width?: number;
  /** Hide from the legend */
  quiet?: boolean;
  /** The values the series stands for, exported as CSV in place of the points that draw it (see stickSeries). */
  data?: { x: number; y: number }[];
}

/** Vertical sticks up from y = 0 (a line spectrum, a histogram's bars), drawn as one polyline. */
export function stickSeries(label: string, color: string, pts: { x: number; y: number }[], width = 2): XYSeries {
  const points: { x: number; y: number }[] = [];
  for (const p of pts) points.push({ x: p.x, y: 0 }, { x: p.x, y: p.y }, { x: p.x, y: 0 });
  return { label, color, points, width, data: pts };
}

export type ChartSeries = XYSeries;

export interface XYLine {
  value: number;
  color: string;
  label?: string;
}

export type ChartLine = XYLine;

export interface XYMarker {
  x: number;
  y: number;
  color: string;
  label?: string;
}

export interface XYChartProps {
  title: string;
  xLabel: string;
  yLabel: string;
  xRange: [number, number];
  yRange: [number, number];
  xLog?: boolean;
  yLog?: boolean;
  series: XYSeries[];
  vLines?: XYLine[];
  hLines?: XYLine[];
  markers?: XYMarker[];
  height?: number;
  version: string | number;
}

function niceStep(span: number, target: number): number {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const r = raw / mag;
  return (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag;
}

function fmtLinear(v: number, step: number): string {
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const clean = Math.abs(v) < step * 1e-9 ? 0 : v;
  return clean.toFixed(Math.min(3, digits));
}

function fmtLog(v: number): string {
  const e = Math.round(Math.log10(v));
  if (Math.abs(Math.log10(v) - e) > 1e-9) return v.toPrecision(2);
  if (e >= -2 && e <= 3) return String(Math.pow(10, e));
  const sup = '⁰¹²³⁴⁵⁶⁷⁸⁹';
  const s = String(Math.abs(e))
    .split('')
    .map((c) => sup[Number(c)])
    .join('');
  return `10${e < 0 ? '⁻' : ''}${s}`;
}

/** Static x–y chart with linear or logarithmic axes (LivePlot is the rolling time-series oscilloscope). */
export function XYChart({
  title,
  xLabel,
  yLabel,
  xRange,
  yRange,
  xLog = false,
  yLog = false,
  series,
  vLines = [],
  hLines = [],
  markers = [],
  height = 195,
  version,
}: XYChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef<() => void>(() => {});
  // Every labelled series with data, including quiet ones (comparison curves left out of the legend).
  const exported = series
    .filter((s) => s.label && (s.data ?? s.points).length > 0)
    .map((s) => ({ label: s.label, points: s.data ?? s.points }));
  // What the canvas last drew: the CSV exports this, so it always matches the chart on screen
  const drawnRef = useRef(exported);

  // One ResizeObserver for the chart's lifetime; it always invokes the latest draw function
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => drawRef.current());
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => {
      const { width, height: h, dpr } = syncCanvasSize(canvas);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = '#070b14';
      ctx.fillRect(0, 0, width, h);

      const padL = 50;
      const padR = 12;
      const padT = 10;
      const padB = 30;
      const pw = Math.max(10, width - padL - padR);
      const ph = Math.max(10, h - padT - padB);
      const tx = (v: number) => (xLog ? Math.log10(v) : v);
      const ty = (v: number) => (yLog ? Math.log10(v) : v);
      const x0 = tx(xRange[0]);
      const x1 = tx(xRange[1]);
      const y0 = ty(yRange[0]);
      const y1 = ty(yRange[1]);
      const xSpan = x1 - x0 || 1;
      const ySpan = y1 - y0 || 1;
      const toX = (v: number) => clamp(padL + ((tx(v) - x0) / xSpan) * pw, -2000, width + 2000);
      const toY = (v: number) => clamp(padT + ph - ((ty(v) - y0) / ySpan) * ph, -2000, h + 2000);

      ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
      ctx.lineWidth = 1;
      const grid = (vertical: boolean, v: number, major: boolean, zeroAxis: boolean, text: string | null) => {
        ctx.strokeStyle = zeroAxis
          ? 'rgba(148, 163, 184, 0.26)'
          : major
            ? 'rgba(148, 163, 184, 0.11)'
            : 'rgba(148, 163, 184, 0.05)';
        ctx.beginPath();
        if (vertical) {
          ctx.moveTo(toX(v), padT);
          ctx.lineTo(toX(v), padT + ph);
        } else {
          ctx.moveTo(padL, toY(v));
          ctx.lineTo(padL + pw, toY(v));
        }
        ctx.stroke();
        if (text) {
          ctx.fillStyle = '#64748b';
          if (vertical) {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillText(text, toX(v), padT + ph + 4);
          } else {
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, padL - 6, toY(v));
          }
        }
      };

      const axisTicks = (vertical: boolean, log: boolean, lo: number, hi: number) => {
        if (log) {
          // Many decades in little space: label every stride-th decade and drop the minor lines
          const pxPerDecade = (vertical ? pw : ph) / Math.max(1e-9, Math.log10(hi / lo));
          const stride = Math.max(1, Math.ceil((vertical ? 42 : 16) / pxPerDecade));
          // Count strides down from the top decade so the high end always keeps its label
          const eTop = Math.floor(Math.log10(hi) + 1e-9);
          for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) {
            for (let m = 1; m < 10; m++) {
              const v = m * Math.pow(10, e);
              if (v < lo * 0.999 || v > hi * 1.001) continue;
              const major = m === 1;
              if (!major && pxPerDecade < 24) continue;
              const show = (major && (eTop - e) % stride === 0) || (Math.log10(hi / lo) < 2.2 && (m === 2 || m === 5));
              grid(vertical, v, major, false, show ? fmtLog(v) : null);
            }
          }
        } else {
          const st = niceStep(hi - lo, vertical ? 6 : 4);
          for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) {
            const zeroAxis = !vertical && lo < 0 && hi > 0 && Math.abs(v) < st * 1e-6;
            grid(vertical, v, true, zeroAxis, fmtLinear(v, st));
          }
        }
      };

      axisTicks(true, xLog, xRange[0], xRange[1]);
      axisTicks(false, yLog, yRange[0], yRange[1]);

      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(xLabel, padL + pw / 2, h - 1);
      ctx.save();
      ctx.translate(11, padT + ph / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textBaseline = 'middle';
      ctx.fillText(yLabel, 0, 0);
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, padT, pw, ph);
      ctx.clip();

      const ref = (l: XYLine, vertical: boolean) => {
        if (!Number.isFinite(l.value) || (vertical && xLog && l.value <= 0) || (!vertical && yLog && l.value <= 0)) {
          return;
        }
        ctx.strokeStyle = l.color;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        if (vertical) {
          ctx.moveTo(toX(l.value), padT);
          ctx.lineTo(toX(l.value), padT + ph);
        } else {
          ctx.moveTo(padL, toY(l.value));
          ctx.lineTo(padL + pw, toY(l.value));
        }
        ctx.stroke();
        ctx.setLineDash([]);
        if (l.label) {
          ctx.fillStyle = l.color;
          ctx.font = '10px Inter, sans-serif';
          ctx.textAlign = vertical ? 'left' : 'right';
          ctx.textBaseline = vertical ? 'top' : 'bottom';
          if (vertical) ctx.fillText(l.label, toX(l.value) + 4, padT + 3);
          else ctx.fillText(l.label, padL + pw - 4, toY(l.value) - 2);
        }
      };
      vLines.forEach((l) => ref(l, true));
      hLines.forEach((l) => ref(l, false));

      const linearSpanY = Math.abs(yRange[1] - yRange[0]);
      const crossesZeroY = !yLog && yRange[0] < 0 && yRange[1] > 0;

      for (const s of series) {
        ctx.strokeStyle = s.color;
        ctx.fillStyle = s.color;
        ctx.lineWidth = s.width ?? 1.75;
        if (s.dots) {
          for (const p of s.points) {
            const ok = Number.isFinite(p.x) && Number.isFinite(p.y) && (!xLog || p.x > 0) && (!yLog || p.y > 0);
            if (!ok) continue;
            ctx.beginPath();
            ctx.arc(toX(p.x), toY(p.y), 2.4, 0, Math.PI * 2);
            ctx.fill();
          }
          continue;
        }
        if (s.fill && !yLog && s.points.length > 1) {
          const valid = s.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && (!xLog || p.x > 0));
          if (valid.length > 1) {
            ctx.globalAlpha = 0.18;
            ctx.beginPath();
            ctx.moveTo(toX(valid[0].x), toY(yRange[0]));
            for (const p of valid) ctx.lineTo(toX(p.x), toY(p.y));
            ctx.lineTo(toX(valid[valid.length - 1].x), toY(yRange[0]));
            ctx.closePath();
            ctx.fill();
            ctx.globalAlpha = 1;
          }
        }
        if (s.dashed) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        let pen = false;
        let prev: { x: number; y: number } | null = null;
        for (const p of s.points) {
          const ok = Number.isFinite(p.x) && Number.isFinite(p.y) && (!xLog || p.x > 0) && (!yLog || p.y > 0);
          if (!ok) {
            pen = false;
            prev = null;
            continue;
          }
          // Break lines across opposite-sign poles (e.g. d_i hyperbola at d_o = f)
          const poleJump =
            crossesZeroY &&
            prev !== null &&
            Math.sign(prev.y) !== Math.sign(p.y) &&
            Math.abs(prev.y - p.y) > linearSpanY * 1.2;
          if (poleJump) pen = false;
          if (!pen) {
            ctx.moveTo(toX(p.x), toY(p.y));
            pen = true;
          } else {
            ctx.lineTo(toX(p.x), toY(p.y));
          }
          prev = p;
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const yLo = Math.min(yRange[0], yRange[1]);
      const yHi = Math.max(yRange[0], yRange[1]);
      for (const m of markers) {
        if (!Number.isFinite(m.x) || !Number.isFinite(m.y) || (xLog && m.x <= 0) || (yLog && m.y <= 0)) continue;
        const X = toX(m.x);
        const Y = toY(yLog ? m.y : clamp(m.y, yLo, yHi));
        ctx.fillStyle = m.color;
        ctx.strokeStyle = '#070b14';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(X, Y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (m.label) {
          ctx.fillStyle = m.color;
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(m.label, X + 7, Y - 4);
        }
      }
      ctx.restore();

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);
      ctx.restore();
    };
    drawRef.current = draw;
    drawnRef.current = exported;
    draw();
    // Redraw only when the caller's data version changes
  }, [version]);

  return (
    <div className="rounded-xl border border-slate-800/90 bg-[#0a0f1c] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold tracking-wide text-slate-200">{title}</h4>
        <div className="flex flex-wrap items-center gap-3">
          {series
            .filter((s) => !s.quiet && Boolean(s.label))
            .map((s) => (
              <div key={s.label} className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <span
                  className={`inline-block ${s.dots ? 'h-2 w-2 rounded-full' : 'h-0.5 w-3'}`}
                  style={{ backgroundColor: s.color }}
                />
                <span>{s.label}</span>
              </div>
            ))}
          <CsvButton
            title={title}
            disabled={exported.length === 0}
            table={() => xyTable(xLabel, yLabel, drawnRef.current)}
          />
        </div>
      </div>
      <canvas ref={canvasRef} style={{ height }} className="w-full rounded-lg border border-slate-800/70" />
    </div>
  );
}
