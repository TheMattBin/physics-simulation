import { useEffect, useRef } from 'react';
import { syncCanvasSize } from '../../engine/math';

export interface XYSeries {
  label: string;
  color: string;
  points: { x: number; y: number }[];
  dashed?: boolean;
  dots?: boolean;
  width?: number;
  /** Fill the area under the curve (for histograms) */
  fill?: boolean;
}

export interface XYLine {
  value: number;
  color: string;
  label?: string;
}

interface XYPlotProps {
  title: string;
  xLabel: string;
  yLabel: string;
  xRange: [number, number];
  yRange: [number, number];
  series: XYSeries[];
  vLines?: XYLine[];
  hLines?: XYLine[];
  markers?: { x: number; y: number; color: string }[];
  height?: number;
  version: string | number;
}

function niceStep(span: number, target: number): number {
  const raw = span / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const r = raw / mag;
  const nice = r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10;
  return nice * mag;
}

function fmtTick(v: number, step: number): string {
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return v.toFixed(Math.min(3, digits));
}

/** Static x–y chart with real axes (the shared LivePlot is a time-series oscilloscope). */
export function XYPlot({
  title,
  xLabel,
  yLabel,
  xRange,
  yRange,
  series,
  vLines = [],
  hLines = [],
  markers = [],
  height = 190,
  version,
}: XYPlotProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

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
      const padL = 46;
      const padR = 12;
      const padT = 10;
      const padB = 30;
      const pw = Math.max(10, width - padL - padR);
      const ph = Math.max(10, h - padT - padB);
      const [x0, x1] = xRange;
      const [y0, y1] = yRange;
      const toX = (x: number) => padL + ((x - x0) / (x1 - x0)) * pw;
      const toY = (y: number) => padT + ph - ((y - y0) / (y1 - y0)) * ph;

      ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
      ctx.lineWidth = 1;
      const xs = niceStep(x1 - x0, 6);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (let v = Math.ceil(x0 / xs) * xs; v <= x1 + 1e-9; v += xs) {
        const X = toX(v);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
        ctx.beginPath();
        ctx.moveTo(X, padT);
        ctx.lineTo(X, padT + ph);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.fillText(fmtTick(v, xs), X, padT + ph + 4);
      }
      const ys = niceStep(y1 - y0, 4);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let v = Math.ceil(y0 / ys) * ys; v <= y1 + 1e-9; v += ys) {
        const Y = toY(v);
        ctx.strokeStyle = Math.abs(v) < ys * 1e-6 ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.09)';
        ctx.beginPath();
        ctx.moveTo(padL, Y);
        ctx.lineTo(padL + pw, Y);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.fillText(fmtTick(v, ys), padL - 6, Y);
      }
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

      const refLine = (l: XYLine, vertical: boolean) => {
        ctx.strokeStyle = l.color;
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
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
          if (vertical) {
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(l.label, toX(l.value) + 4, padT + 3);
          } else {
            ctx.textAlign = 'right';
            ctx.textBaseline = 'bottom';
            ctx.fillText(l.label, padL + pw - 4, toY(l.value) - 2);
          }
        }
      };
      vLines.forEach((l) => refLine(l, true));
      hLines.forEach((l) => refLine(l, false));

      const yLimit = (y1 - y0) * 3;
      for (const s of series) {
        ctx.strokeStyle = s.color;
        ctx.fillStyle = s.color;
        ctx.lineWidth = s.width ?? 1.75;
        if (s.dots) {
          for (const p of s.points) {
            if (!Number.isFinite(p.y)) continue;
            ctx.beginPath();
            ctx.arc(toX(p.x), toY(p.y), 2.4, 0, Math.PI * 2);
            ctx.fill();
          }
          continue;
        }
        if (s.fill && s.points.length > 1) {
          ctx.globalAlpha = 0.18;
          ctx.beginPath();
          ctx.moveTo(toX(s.points[0].x), toY(y0));
          for (const p of s.points) ctx.lineTo(toX(p.x), toY(Math.min(y1 * 2, p.y)));
          ctx.lineTo(toX(s.points[s.points.length - 1].x), toY(y0));
          ctx.closePath();
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        if (s.dashed) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        let pen = false;
        let prev: { x: number; y: number } | null = null;
        for (const p of s.points) {
          const ok = Number.isFinite(p.y) && Math.abs(p.y - (y0 + y1) / 2) < yLimit;
          // Break the line across poles (e.g. the image distance at d_o = f)
          const jump = prev !== null && Math.sign(prev.y) !== Math.sign(p.y) && Math.abs(prev.y - p.y) > (y1 - y0) * 1.2;
          if (!ok || jump) {
            pen = false;
            prev = ok ? p : null;
            if (!ok) continue;
          }
          if (!pen) {
            ctx.moveTo(toX(p.x), toY(p.y));
            pen = true;
          } else ctx.lineTo(toX(p.x), toY(p.y));
          prev = p;
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      for (const m of markers) {
        if (!Number.isFinite(m.y)) continue;
        ctx.fillStyle = m.color;
        ctx.strokeStyle = '#070b14';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(toX(m.x), toY(Math.max(y0, Math.min(y1, m.y))), 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);
      ctx.restore();
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
    // Redraw only when the caller's data version changes
  }, [version]);

  return (
    <div className="rounded-xl border border-slate-800/90 bg-[#0a0f1c] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold tracking-wide text-slate-200">{title}</h4>
        <div className="flex flex-wrap items-center gap-3">
          {series
            .filter((s) => s.label)
            .map((s) => (
              <div key={s.label} className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <span
                  className={`inline-block ${s.dots ? 'h-2 w-2 rounded-full' : 'h-0.5 w-3'}`}
                  style={{ backgroundColor: s.color }}
                />
                <span>{s.label}</span>
              </div>
            ))}
        </div>
      </div>
      <canvas ref={canvasRef} style={{ height }} className="w-full rounded-lg border border-slate-800/70" />
    </div>
  );
}
