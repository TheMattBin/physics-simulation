import { useEffect, useRef } from 'react';
import { syncCanvasSize } from '../../engine/math';

export interface ChartSeries {
  label: string;
  color: string;
  points: { x: number; y: number }[];
  dashed?: boolean;
  width?: number;
  /** Hide from the legend */
  quiet?: boolean;
}

export interface ChartLine {
  value: number;
  color: string;
  label?: string;
}

interface ChartProps {
  title: string;
  xLabel: string;
  yLabel: string;
  xRange: [number, number];
  yRange: [number, number];
  xLog?: boolean;
  yLog?: boolean;
  series: ChartSeries[];
  vLines?: ChartLine[];
  hLines?: ChartLine[];
  markers?: { x: number; y: number; color: string; label?: string }[];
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
  return v.toFixed(Math.min(3, digits));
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

/** Static x–y chart with linear or logarithmic axes. */
export function Chart({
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
  height = 200,
  version,
}: ChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef<() => void>(() => {});

  // One ResizeObserver for the chart's lifetime; it always calls the latest draw function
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
      const toX = (v: number) => padL + ((tx(v) - x0) / xSpan) * pw;
      const toY = (v: number) => padT + ph - ((ty(v) - y0) / ySpan) * ph;

      ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
      ctx.lineWidth = 1;
      const grid = (vertical: boolean, v: number, major: boolean, text: string | null) => {
        ctx.strokeStyle = major ? 'rgba(148, 163, 184, 0.12)' : 'rgba(148, 163, 184, 0.05)';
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
          for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) {
            for (let m = 1; m < 10; m++) {
              const v = m * Math.pow(10, e);
              if (v < lo * 0.999 || v > hi * 1.001) continue;
              const major = m === 1;
              const show = major || (Math.log10(hi / lo) < 2.2 && (m === 2 || m === 5));
              grid(vertical, v, major, show ? fmtLog(v) : null);
            }
          }
        } else {
          const st = niceStep(hi - lo, vertical ? 6 : 4);
          for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) grid(vertical, v, true, fmtLinear(v, st));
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
      const ref = (l: ChartLine, vertical: boolean) => {
        ctx.strokeStyle = l.color;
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
      for (const s of series) {
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width ?? 1.75;
        if (s.dashed) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        let pen = false;
        for (const p of s.points) {
          const ok = Number.isFinite(p.x) && Number.isFinite(p.y) && (!xLog || p.x > 0) && (!yLog || p.y > 0);
          if (!ok) {
            pen = false;
            continue;
          }
          if (!pen) ctx.moveTo(toX(p.x), toY(p.y));
          else ctx.lineTo(toX(p.x), toY(p.y));
          pen = true;
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
      for (const m of markers) {
        if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
        const X = toX(m.x);
        const Y = toY(m.y);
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
    draw();
    // Redraw only when the caller's data version changes
  }, [version]);

  return (
    <div className="rounded-xl border border-slate-800/90 bg-[#0a0f1c] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold tracking-wide text-slate-200">{title}</h4>
        <div className="flex flex-wrap items-center gap-3">
          {series
            .filter((s) => !s.quiet)
            .map((s) => (
              <div key={s.label} className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <span className="inline-block h-0.5 w-3" style={{ backgroundColor: s.color }} />
                <span>{s.label}</span>
              </div>
            ))}
        </div>
      </div>
      <canvas ref={canvasRef} style={{ height }} className="w-full rounded-lg border border-slate-800/70" />
    </div>
  );
}
