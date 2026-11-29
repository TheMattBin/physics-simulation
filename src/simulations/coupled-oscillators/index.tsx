import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { LabShell } from '../../components/LabShell';
import { LivePlot } from '../../components/LivePlot';
import { MetricCard } from '../../components/MetricCard';
import { ParameterSlider } from '../../components/ParameterSlider';
import { clamp, syncCanvasSize } from '../../engine/math';
import { RingBuffer } from '../../engine/ringBuffer';
import type { SimulationEntry } from '../../engine/types';
import { Chart, type ChartSeries } from './Chart';
import { PEND_COLORS, bobPosition, drawPendulums, drawResonance, drawTmd, pendulumLayout } from './draw';
import {
  G,
  TWO_PI,
  bareResponse,
  chainEnergy,
  chainFrequencies,
  chainModes,
  denHartog,
  drivenStep,
  freeDamped,
  modalEnergies,
  peakFrequency,
  peakResponse,
  pendulumEnergies,
  qualityFactor,
  stepChain,
  stepTmd,
  steadyResponse,
  tmdResponse,
  type ChainParams,
  type ChainState,
  type TmdParams,
  type TmdState,
} from './physics';

type Scenario = 'pendulums' | 'resonance' | 'tmd';
type TmdLoad = 'harmonic' | 'sweep' | 'gust';

const PLOT_CAP = 400;
const DEG = 180 / Math.PI;

interface PendState {
  N: number;
  L: number;
  kappa: number;
  gamma: number;
}
const PEND_DEFAULT: PendState = { N: 2, L: 0.8, kappa: 0.7, gamma: 0 };

interface ResState {
  f0: number;
  zeta: number;
  fDrive: number;
  aCm: number;
}
const RES_DEFAULT: ResState = { f0: 1.0, zeta: 0.05, fDrive: 0.8, aCm: 1.0 };

interface TmdUi {
  preset: string;
  fs: number;
  zetaS: number;
  mu: number;
  fRatio: number;
  zetaD: number;
  xstMm: number;
  driveRatio: number;
}

function tmdPreset(id: string): TmdUi {
  const base = (fs: number, zetaS: number, mu: number, xstMm: number, label: string): TmdUi => {
    const dh = denHartog(mu);
    return { preset: label, fs, zetaS, mu, fRatio: dh.fRatio, zetaD: dh.zetaD, xstMm, driveRatio: 1 };
  };
  if (id === 'bridge') return base(1.8, 0.005, 0.02, 0.3, 'bridge');
  if (id === 'floor') return base(2.4, 0.02, 0.05, 0.2, 'floor');
  if (id === 'mistuned') return { ...base(0.15, 0.01, 0.01, 4, 'mistuned'), fRatio: 1.12 };
  return base(0.15, 0.01, 0.01, 4, 'building');
}

const TMD_PRESETS: { id: string; label: string }[] = [
  { id: 'building', label: 'Tall Building (0.15 Hz)' },
  { id: 'bridge', label: 'Footbridge (1.8 Hz bounce)' },
  { id: 'floor', label: 'Grandstand (2.4 Hz)' },
  { id: 'mistuned', label: 'Mistuned Damper' },
];

function chainParams(s: PendState): ChainParams {
  return { N: s.N, wp: Math.sqrt(G / s.L), kappa: s.kappa, gamma: s.gamma };
}

function tmdParams(u: TmdUi): TmdParams {
  return { fs: u.fs, zetaS: u.zetaS, mu: u.mu, fRatio: u.fRatio, zetaD: u.zetaD };
}

export function CoupledOscillatorsLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useState<Scenario>('pendulums');
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [tick, setTick] = useState(0);

  const [pend, setPend] = useState<PendState>(PEND_DEFAULT);
  const [res, setRes] = useState<ResState>(RES_DEFAULT);
  const [sweeping, setSweeping] = useState(false);
  const [tmd, setTmd] = useState<TmdUi>(tmdPreset('building'));
  const [load, setLoad] = useState<TmdLoad>('harmonic');
  const [locked, setLocked] = useState(false);
  const [timeLapse, setTimeLapse] = useState(4);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  const cp = useMemo(() => chainParams(pend), [pend]);
  const modes = useMemo(() => chainModes(pend.N), [pend.N]);
  const freqs = useMemo(() => chainFrequencies(cp), [cp]);
  const tp = useMemo(() => tmdParams(tmd), [tmd]);
  const resonanceSeries = useMemo((): ChartSeries[] => {
    const ratios = Array.from({ length: 301 }, (_, i) => (i / 300) * 3);
    const curve = (z: number) => ratios.map((rr) => ({ x: rr, y: steadyResponse(1, z, rr).gain }));
    return [
      ...[0.02, 0.1, 0.3, Math.SQRT1_2].map((z): ChartSeries => ({ label: `ζ ${z.toFixed(2)}`, color: 'rgba(148, 163, 184, 0.35)', points: curve(z), width: 1, quiet: true })),
      { label: `ζ = ${res.zeta.toFixed(3)}`, color: '#38bdf8', points: curve(res.zeta) },
    ];
  }, [res.zeta]);

  const [rt] = useState(() => ({
    chain: { x: [0.06, 0], v: [0, 0] } as ChainState,
    chainE0: 0,
    res: { x: 0, v: 0, phase: 0, f: RES_DEFAULT.fDrive },
    tmd: {
      bare: { x: 0, v: 0 },
      sys: { x1: 0, v1: 0, x2: 0, v2: 0 } as TmdState,
      phase: 0,
      t: 0,
      f: 0,
      bareEnv: 0,
      tmdEnv: 0,
      strokeEnv: 0,
    },
    drag: -1,
  }));
  const [buffers] = useState(() => ({
    pend: Array.from({ length: 8 }, () => new RingBuffer<number>(PLOT_CAP)),
    drive: new RingBuffer<number>(PLOT_CAP),
    resp: new RingBuffer<number>(PLOT_CAP),
    bare: new RingBuffer<number>(PLOT_CAP),
    damped: new RingBuffer<number>(PLOT_CAP),
  }));

  const live = useRef({ scenario, cp, modes, freqs, res, sweeping, tp, tmd, load, locked, timeLapse });
  live.current = { scenario, cp, modes, freqs, res, sweeping, tp, tmd, load, locked, timeLapse };

  // ---------------- Resets ----------------
  /** Pendulum 1 pulled aside by ~4.3° (6 cm for L = 0.8 m), all others at rest. */
  const pullFirst = (N: number, L: number) => {
    const x = new Array(N).fill(0);
    x[0] = (0.06 * L) / 0.8;
    return x;
  };

  const resetChain = useCallback(
    (x: number[]) => {
      rt.chain = { x: [...x], v: new Array(x.length).fill(0) };
      rt.chainE0 = chainEnergy(live.current.cp, rt.chain);
      buffers.pend.forEach((b) => b.clear());
      setTick((n) => n + 1);
    },
    [rt, buffers],
  );

  const resetRes = useCallback(() => {
    const L = live.current;
    rt.res = { x: 0, v: 0, phase: 0, f: L.sweeping ? 0.3 * L.res.f0 : L.res.fDrive };
    buffers.drive.clear();
    buffers.resp.clear();
    setTick((n) => n + 1);
  }, [rt, buffers]);

  const resetTmd = useCallback(() => {
    const t = rt.tmd;
    t.bare = { x: 0, v: 0 };
    t.sys = { x1: 0, v1: 0, x2: 0, v2: 0 };
    t.phase = 0;
    t.t = 0;
    t.f = live.current.load === 'sweep' ? 0.7 * live.current.tp.fs : live.current.tmd.driveRatio * live.current.tp.fs;
    t.bareEnv = 0;
    t.tmdEnv = 0;
    t.strokeEnv = 0;
    buffers.bare.clear();
    buffers.damped.clear();
    setTick((n) => n + 1);
  }, [rt, buffers]);

  useEffect(() => {
    rt.chainE0 = chainEnergy(cp, rt.chain);
  }, [cp, rt]);
  useEffect(() => {
    resetTmd();
  }, [tmd.preset, load, resetTmd]);

  // ---------------- Physics advance ----------------
  const advance = useCallback(
    (dt: number) => {
      const L = live.current;
      if (L.scenario === 'pendulums') {
        // A new chain size is applied before React re-renders: skip until both agree
        if (rt.chain.x.length !== L.cp.N) return;
        if (rt.drag < 0) rt.chain = stepChain(L.cp, rt.chain, dt, L.modes, L.freqs);
        const e = pendulumEnergies(L.cp, rt.chain);
        const tot = e.reduce((a, b) => a + b, 0) || 1;
        for (let j = 0; j < L.cp.N; j++) buffers.pend[j].push((100 * e[j]) / tot);
      } else if (L.scenario === 'resonance') {
        const r = rt.res;
        const w0 = TWO_PI * L.res.f0;
        const a = L.res.aCm / 100;
        if (L.sweeping) {
          // Linear chirp from 0.3 f₀ to 2 f₀ in 90 s
          r.f = Math.min(2 * L.res.f0, r.f + ((1.7 * L.res.f0) / 90) * dt);
        } else r.f = L.res.fDrive;
        const w = TWO_PI * r.f;
        const n = Math.max(1, Math.ceil(dt / 0.01));
        for (let i = 0; i < n; i++) {
          [r.x, r.v] = drivenStep(r.x, r.v, w0, L.res.zeta, a, w, r.phase, dt / n);
          r.phase += w * (dt / n);
        }
        r.phase %= TWO_PI * 1e6;
        buffers.drive.push(Math.cos(r.phase));
        buffers.resp.push(r.x / a);
      } else {
        const t = rt.tmd;
        const p = L.tp;
        const ws = TWO_PI * p.fs;
        const xst = L.tmd.xstMm / 1000;
        const simDt = dt * L.timeLapse;
        const wMax = ws * Math.max(1, p.fRatio) * 1.5;
        const n = Math.max(1, Math.ceil(simDt / ((TWO_PI / wMax) / 120)));
        const h = simDt / n;
        for (let i = 0; i < n; i++) {
          if (L.load === 'sweep') t.f = Math.min(1.3 * p.fs, t.f + ((0.6 * p.fs) / (160 / p.fs)) * h);
          else if (L.load === 'harmonic') t.f = L.tmd.driveRatio * p.fs;
          const w = TWO_PI * t.f;
          const amp = L.load === 'gust' ? 0 : xst;
          [t.bare.x, t.bare.v] =
            amp > 0 ? drivenStep(t.bare.x, t.bare.v, ws, p.zetaS, amp, w, t.phase, h) : freeDamped(t.bare.x, t.bare.v, ws, p.zetaS, h);
          const ph0 = t.phase;
          const t0 = t.t;
          t.sys = stepTmd(p, t.sys, (tt) => ws * ws * amp * Math.cos(ph0 + w * (tt - t0)), t.t, h, L.locked);
          t.phase += w * h;
          t.t += h;
          // Peak detectors decaying over ~3 drive (or natural) periods
          const decay = Math.exp(-h / (3 / Math.max(t.f, p.fs)));
          t.bareEnv = Math.max(Math.abs(t.bare.x), t.bareEnv * decay);
          t.tmdEnv = Math.max(Math.abs(t.sys.x1), t.tmdEnv * decay);
          t.strokeEnv = Math.max(Math.abs(t.sys.x2 - t.sys.x1), t.strokeEnv * decay);
        }
        buffers.bare.push(t.bare.x * 1000);
        buffers.damped.push(t.sys.x1 * 1000);
      }
    },
    [rt, buffers],
  );

  // ---------------- Drawing ----------------
  const drawRef = useRef<() => void>(() => {});
  const hoverRef = useRef(-1);
  drawRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = syncCanvasSize(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    if (scenario === 'pendulums') {
      if (rt.chain.x.length !== cp.N) {
        ctx.restore();
        return;
      }
      drawPendulums(ctx, width, height, {
        p: cp,
        s: rt.chain,
        L: pend.L,
        modalE: modalEnergies(cp, rt.chain, modes, freqs),
        pendE: pendulumEnergies(cp, rt.chain),
        freqs,
        hover: hoverRef.current,
      });
    } else if (scenario === 'resonance') {
      const r = rt.res;
      const w0 = TWO_PI * res.f0;
      const a = res.aCm / 100;
      const w = TWO_PI * r.f;
      const ss = steadyResponse(w0, res.zeta, w);
      // Largest steady amplitude over all drive frequencies: a/(2ζ√(1 − ζ²)) below ζ = 1/√2, else a
      const maxGain = res.zeta < Math.SQRT1_2 ? 1 / (2 * res.zeta * Math.sqrt(1 - res.zeta * res.zeta)) : 1;
      const xPeak = a * maxGain;
      const scale = (0.24 * height) / Math.max(a * 1.5, Math.min(xPeak, 50 * a) * 1.05, Math.abs(r.x) * 1.05);
      drawResonance(ctx, width, height, {
        x: r.x,
        v: r.v,
        drive: a * Math.cos(r.phase),
        a,
        phase: r.phase,
        w,
        Xss: a * ss.gain,
        delta: ss.delta,
        scale,
      });
    } else {
      const t = rt.tmd;
      const xst = tmd.xstMm / 1000;
      const peak = xst / (2 * tmd.zetaS);
      const kind = tmd.preset === 'bridge' || tmd.preset === 'floor' ? 'bridge' : 'building';
      const scale = ((kind === 'bridge' ? 0.09 * height : 0.13 * width)) / Math.max(peak, t.bareEnv, 1e-6);
      drawTmd(ctx, width, height, {
        p: tp,
        bare: t.bare,
        tmd: t.sys,
        force: load === 'gust' ? 0 : Math.cos(t.phase),
        scale,
        bareEnv: t.bareEnv,
        tmdEnv: t.tmdEnv,
        strokeEnv: t.strokeEnv,
        locked,
        kind,
      });
    }
    ctx.restore();
  };

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let frame = 0;
    const loop = (now: number) => {
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      if (runningRef.current) {
        advance(dt * speedRef.current);
        frame++;
        if (frame % 4 === 0) setTick((n) => n + 1);
      }
      drawRef.current();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [advance]);

  // ---------------- Pointer: drag a pendulum bob ----------------
  const bobAt = (px: number, py: number, w: number, h: number): number => {
    for (let j = 0; j < pend.N; j++) {
      const [bx, by] = bobPosition(w, h, pend.N, pend.L, j, rt.chain.x[j]);
      if (Math.hypot(px - bx, py - by) < 20) return j;
    }
    return -1;
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (scenario !== 'pendulums') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const j = bobAt(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
    if (j >= 0) {
      rt.drag = j;
      rt.chain = { x: [...rt.chain.x], v: new Array(pend.N).fill(0) };
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.style.cursor = 'grabbing';
    }
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (scenario !== 'pendulums') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    if (rt.drag >= 0) {
      const lay = pendulumLayout(rect.width, rect.height, pend.N, pend.L);
      const pivot = lay.x0 + rt.drag * lay.gap;
      // Small angles (≤ ~8.6°) and never more than 40 % of the way to a neighbour
      const maxX = Math.min(0.15 * pend.L, (0.4 * lay.gap) / lay.mPx);
      const x = clamp((px - pivot) / lay.mPx, -maxX, maxX);
      const xs = [...rt.chain.x];
      xs[rt.drag] = x;
      rt.chain = { x: xs, v: new Array(pend.N).fill(0) };
      rt.chainE0 = chainEnergy(cp, rt.chain);
      return;
    }
    hoverRef.current = bobAt(px, py, rect.width, rect.height);
    e.currentTarget.style.cursor = hoverRef.current >= 0 ? 'grab' : 'default';
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (rt.drag >= 0) {
      rt.drag = -1;
      rt.chainE0 = chainEnergy(cp, rt.chain);
      buffers.pend.forEach((b) => b.clear());
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    e.currentTarget.style.cursor = hoverRef.current >= 0 ? 'grab' : 'default';
  };

  const pillBtn = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active
        ? 'border-orange-500/45 bg-orange-500/15 text-orange-200'
        : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
    }`;

  // ---------------- Telemetry, plots, controls ----------------
  let metrics: ReactNode;
  let plot: ReactNode;
  let controls: ReactNode;

  if (scenario === 'pendulums') {
    const fHz = freqs.map((w) => w / TWO_PI);
    const pe = pendulumEnergies(cp, rt.chain);
    const tot = pe.reduce((a, b) => a + b, 0) || 1;
    const drift = rt.chainE0 > 0 && pend.gamma === 0 ? Math.abs(chainEnergy(cp, rt.chain) / rt.chainE0 - 1) : null;
    const exchange = pend.N === 2 ? 1 / (2 * (fHz[1] - fHz[0])) : null;
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard
          label="Pendulum Frequency"
          value={fHz[0].toFixed(3)}
          unit="Hz"
          color="#38bdf8"
          sublabel={`√(g/L)/2π for L = ${pend.L.toFixed(2)} m · mode 1 (all in step)`}
        />
        <MetricCard
          label={pend.N === 2 ? 'Out-of-Step Mode' : 'Highest Mode'}
          value={fHz[pend.N - 1].toFixed(3)}
          unit="Hz"
          color="#f59e0b"
          sublabel={`ωₙ² = g/L + 4(k_c/m) sin²(nπ/2N)`}
        />
        <MetricCard
          label={pend.N === 2 ? 'Energy Swaps Every' : 'Pendulum 1 Energy'}
          value={exchange !== null ? exchange.toFixed(2) : ((100 * pe[0]) / tot).toFixed(1)}
          unit={exchange !== null ? 's' : '%'}
          color="#34d399"
          sublabel={exchange !== null ? `beat: 1/(2Δf), Δf = ${(fHz[1] - fHz[0]).toFixed(4)} Hz` : 'of the total, sloshing between pendulums'}
        />
        <MetricCard
          label="Total Energy Drift"
          value={drift !== null ? drift.toExponential(1) : 'damped'}
          color="#a78bfa"
          sublabel={drift !== null ? 'exact modal solution (round-off only)' : `γ = ${pend.gamma.toFixed(3)} s⁻¹: each mode decays as e^(−γt)`}
        />
      </div>
    );
    plot = (
      <LivePlot
        title="Share of the energy held by each pendulum: it sloshes back and forth (beats)"
        yUnit="%"
        minY={0}
        maxY={100}
        version={tick}
        series={Array.from({ length: pend.N }, (_, j) => ({
          label: `pendulum ${j + 1}`,
          color: PEND_COLORS[j % PEND_COLORS.length],
          values: buffers.pend[j].toArray(),
        }))}
      />
    );
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Number of Pendulums</span>
          <div className="flex flex-wrap gap-1.5">
            {[2, 3, 4, 6, 8].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => {
                  resetChain(pullFirst(n, pend.L));
                  setPend((s) => ({ ...s, N: n }));
                }}
                className={pillBtn(pend.N === n)}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Start From</span>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                resetChain(pullFirst(pend.N, pend.L));
                setRunning(true);
              }}
              className={pillBtn(false)}
            >
              Pull Pendulum 1
            </button>
            {modes.map((phi, n) => (
              <button
                key={n}
                type="button"
                onClick={() => {
                  const amp = (0.06 * pend.L) / 0.8 / Math.max(...phi.map(Math.abs));
                  resetChain(phi.map((c) => c * amp));
                  setRunning(true);
                }}
                className={pillBtn(false)}
                style={{ borderColor: `${PEND_COLORS[n % PEND_COLORS.length]}55` }}
              >
                Mode {n + 1}
              </button>
            ))}
          </div>
        </div>
        <ParameterSlider
          label="Pendulum Length L"
          value={pend.L}
          min={0.2}
          max={2}
          step={0.05}
          unit=" m"
          precision={2}
          onChange={(v) => {
            resetChain(pullFirst(pend.N, v));
            setPend((s) => ({ ...s, L: v }));
          }}
        />
        <ParameterSlider
          label="Coupling Spring k_c/m"
          value={pend.kappa}
          min={0.05}
          max={12}
          step={0.05}
          unit=" s⁻²"
          precision={2}
          hint="Weak coupling → slow beats; strong coupling → widely spaced mode frequencies."
          onChange={(v) => setPend((s) => ({ ...s, kappa: v }))}
        />
        <ParameterSlider
          label="Damping γ"
          value={pend.gamma}
          min={0}
          max={0.3}
          step={0.005}
          unit=" s⁻¹"
          precision={3}
          onChange={(v) => setPend((s) => ({ ...s, gamma: v }))}
        />
      </>
    );
  } else if (scenario === 'resonance') {
    const r = rt.res;
    const w0 = TWO_PI * res.f0;
    const a = res.aCm / 100;
    const w = TWO_PI * r.f;
    const ss = steadyResponse(w0, res.zeta, w);
    const ampNow = Math.hypot(r.x, r.v / w);
    const Q = qualityFactor(res.zeta);
    const wPk = peakFrequency(w0, res.zeta);
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label="Natural Frequency f₀" value={res.f0.toFixed(2)} unit="Hz" color="#38bdf8" sublabel={`Q = 1/(2ζ) = ${Q.toFixed(1)} · bandwidth ${(res.f0 / Q).toFixed(3)} Hz`} />
        <MetricCard
          label="Amplitude (now)"
          value={(ampNow * 100).toFixed(2)}
          unit="cm"
          color="#a78bfa"
          sublabel={`steady state ${(a * ss.gain * 100).toFixed(2)} cm = ${ss.gain.toFixed(2)} × drive`}
        />
        <MetricCard label="Phase Lag δ" value={(ss.delta * DEG).toFixed(1)} unit="°" color="#34d399" sublabel="0° slow drive · 90° at resonance · 180° fast drive" />
        <MetricCard
          label="Drive Frequency"
          value={r.f.toFixed(3)}
          unit="Hz"
          color="#f59e0b"
          sublabel={wPk ? `amplitude peaks at ${(wPk / TWO_PI).toFixed(3)} Hz = f₀√(1 − 2ζ²)` : 'overdamped enough: no peak'}
        />
      </div>
    );
    const yTop = Math.min(60, Math.max(3, 1.15 / (2 * res.zeta)));
    plot = (
      <div className="space-y-4">
        <LivePlot
          title="Drive (amber) and response (blue), both in units of the drive amplitude: watch the transient and the phase lag"
          version={tick}
          series={[
            { label: 'drive', color: '#f59e0b', values: buffers.drive.toArray() },
            { label: 'response x/a', color: '#38bdf8', values: buffers.resp.toArray() },
          ]}
        />
        <Chart
          title="Resonance curve: steady-state amplitude ÷ drive amplitude vs f/f₀ (faint: ζ = 0.02, 0.1, 0.3, 0.71)"
          xLabel="drive frequency f / f₀"
          yLabel="amplitude gain"
          xRange={[0, 3]}
          yRange={[0, yTop]}
          series={resonanceSeries}
          markers={[
            { x: r.f / res.f0, y: ss.gain, color: '#f59e0b', label: 'steady' },
            { x: r.f / res.f0, y: ampNow / a, color: '#ffffff' },
          ]}
          version={`${JSON.stringify(res)}|${(r.f / res.f0).toFixed(3)}|${(ampNow / a).toFixed(2)}`}
          height={180}
        />
      </div>
    );
    controls = (
      <>
        <ParameterSlider label="Natural Frequency f₀" value={res.f0} min={0.3} max={2.5} step={0.05} unit=" Hz" precision={2} onChange={(v) => setRes((s) => ({ ...s, f0: v, fDrive: clamp(s.fDrive, 0.05, 3 * v) }))} />
        <ParameterSlider
          label="Damping Ratio ζ (log)"
          value={Math.log10(res.zeta)}
          min={-2.5}
          max={0}
          step={0.01}
          precision={2}
          hint={`ζ = ${res.zeta.toPrecision(3)}${res.zeta >= 1 ? ' (critically/over-damped)' : ''}`}
          onChange={(v) => setRes((s) => ({ ...s, zeta: Math.round(Math.pow(10, v) * 10000) / 10000 }))}
        />
        <ParameterSlider
          label="Drive Frequency f"
          value={res.fDrive}
          min={0.05}
          max={3 * res.f0}
          step={0.005}
          unit=" Hz"
          precision={3}
          disabled={sweeping}
          onChange={(v) => setRes((s) => ({ ...s, fDrive: v }))}
        />
        <ParameterSlider label="Drive Amplitude a" value={res.aCm} min={0.2} max={3} step={0.1} unit=" cm" precision={1} onChange={(v) => setRes((s) => ({ ...s, aCm: v }))} />
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              setRes((s) => ({ ...s, fDrive: s.f0 }));
              setSweeping(false);
            }}
            className={pillBtn(false)}
          >
            Drive at f₀
          </button>
          <button
            type="button"
            onClick={() => {
              if (!sweeping) {
                live.current.sweeping = true;
                resetRes();
              }
              setSweeping((s) => !s);
            }}
            className={pillBtn(sweeping)}
          >
            Slow Sweep 0.3 f₀ → 2 f₀: {sweeping ? 'ON' : 'OFF'}
          </button>
          <button type="button" onClick={resetRes} className={pillBtn(false)}>
            Start From Rest
          </button>
        </div>
      </>
    );
  } else {
    const t = rt.tmd;
    const ws = TWO_PI * tmd.fs;
    const dh = denHartog(tmd.mu);
    const barePeak = 1 / (2 * tmd.zetaS);
    const tmdPeak = peakResponse((w) => tmdResponse(tp, w).x1, 0.5 * ws, 1.6 * ws).value;
    const optPeak = peakResponse((w) => tmdResponse({ ...tp, fRatio: dh.fRatio, zetaD: dh.zetaD }, w).x1, 0.5 * ws, 1.6 * ws).value;
    // Shown drive frequency follows the slider even while paused
    const driveF = load === 'harmonic' ? tmd.driveRatio * tmd.fs : t.f;
    const atDrive = tmdResponse(tp, TWO_PI * driveF);
    // Locked damper: one body of mass 1 + μ on the same spring and dashpot → ζ_eff = ζ_s/√(1 + μ)
    const lockedPeak = Math.sqrt(1 + tmd.mu) / (2 * tmd.zetaS);
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard
          label="Peak Amplification"
          value={`${barePeak.toFixed(0)} → ${(locked ? lockedPeak : tmdPeak).toFixed(1)}`}
          unit="×"
          color="#34d399"
          sublabel={locked ? 'damper locked: just extra mass' : `${(100 * (1 - tmdPeak / barePeak)).toFixed(0)} % lower peak · optimum ${optPeak.toFixed(1)}×`}
        />
        <MetricCard
          label={tmd.preset === 'bridge' || tmd.preset === 'floor' ? 'Deck Bounce (now)' : 'Roof Sway (now)'}
          value={`${(t.bareEnv * 1000).toFixed(1)} / ${(t.tmdEnv * 1000).toFixed(1)}`}
          unit="mm"
          color="#fb7185"
          sublabel={`without / with damper · static ${tmd.xstMm.toFixed(1)} mm`}
        />
        <MetricCard
          label="Damper Stroke"
          value={(t.strokeEnv * 1000).toFixed(1)}
          unit="mm"
          color="#f59e0b"
          sublabel={
            load === 'harmonic'
              ? `steady state ${(atDrive.stroke * tmd.xstMm).toFixed(1)} mm at ${driveF.toFixed(3)} Hz`
              : load === 'sweep'
                ? `drive now ${driveF.toFixed(3)} Hz`
                : `free vibration after the gust (f_s = ${tmd.fs.toFixed(2)} Hz)`
          }
        />
        <MetricCard
          label="Den Hartog Optimum"
          value={`${dh.fRatio.toFixed(3)} · ${(dh.zetaD * 100).toFixed(1)}%`}
          color="#a78bfa"
          sublabel={`f_d/f_s and ζ_d for μ = ${(tmd.mu * 100).toFixed(1)} % (now ${tmd.fRatio.toFixed(3)} · ${(tmd.zetaD * 100).toFixed(1)} %)`}
        />
      </div>
    );
    const ratios = Array.from({ length: 401 }, (_, i) => 0.6 + (0.8 * i) / 400);
    const yMax = Math.min(barePeak * 1.08, 120);
    plot = (
      <div className="space-y-4">
        <Chart
          title="Frequency response of the structure: |X|/X_static. The damper splits one tall peak into two low ones"
          xLabel="forcing frequency f / f_s"
          yLabel="amplification"
          xRange={[0.6, 1.4]}
          yRange={[0, yMax]}
          series={[
            { label: 'no damper', color: '#fb7185', points: ratios.map((r) => ({ x: r, y: bareResponse(tp, r * ws) })) },
            { label: 'with this damper', color: '#34d399', points: ratios.map((r) => ({ x: r, y: tmdResponse(tp, r * ws).x1 })) },
            {
              label: 'Den Hartog optimum',
              color: '#f59e0b',
              dashed: true,
              points: ratios.map((r) => ({ x: r, y: tmdResponse({ ...tp, fRatio: dh.fRatio, zetaD: dh.zetaD }, r * ws).x1 })),
            },
          ]}
          vLines={load === 'gust' ? [] : [{ value: driveF / tmd.fs, color: '#e2e8f0', label: 'drive' }]}
          version={`${JSON.stringify(tmd)}|${load}|${Math.round(driveF * 1000)}`}
          height={180}
        />
        <LivePlot
          title={tmd.preset === 'bridge' || tmd.preset === 'floor' ? 'Midspan bounce (mm): without the damper (rose) vs with it (green)' : 'Roof sway (mm): without the damper (rose) vs with it (green)'}
          yUnit="mm"
          version={tick}
          series={[
            { label: 'no damper', color: '#fb7185', values: buffers.bare.toArray() },
            { label: 'with TMD', color: '#34d399', values: buffers.damped.toArray() },
          ]}
        />
      </div>
    );
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Structures</span>
          <div className="grid grid-cols-2 gap-1.5">
            {TMD_PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                onClick={() => {
                  setTmd(tmdPreset(pr.id));
                  setLocked(false);
                  setRunning(true);
                }}
                className={pillBtn(tmd.preset === pr.id)}
              >
                {pr.label}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Loading</span>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['harmonic', 'Steady Rhythm'],
                ['sweep', 'Frequency Sweep'],
                ['gust', 'Single Gust'],
              ] as [TmdLoad, string][]
            ).map(([id, text]) => (
              <button key={id} type="button" onClick={() => setLoad(id)} className={pillBtn(load === id)}>
                {text}
              </button>
            ))}
          </div>
        </div>
        {load === 'harmonic' && (
          <ParameterSlider
            label="Forcing Frequency f / f_s"
            value={tmd.driveRatio}
            min={0.6}
            max={1.4}
            step={0.005}
            precision={3}
            onChange={(v) => setTmd((s) => ({ ...s, driveRatio: v }))}
          />
        )}
        {load === 'gust' && (
          <button
            type="button"
            onClick={() => {
              // Same impulse J = M·kick to both structures (~20 static deflections of sway). A locked
              // damper moves with the structure, so the heavier body (1 + μ) picks up less speed.
              const kick = ws * 20 * (tmd.xstMm / 1000);
              rt.tmd.bare.v += kick;
              const k1 = locked ? kick / (1 + tmd.mu) : kick;
              rt.tmd.sys = { ...rt.tmd.sys, v1: rt.tmd.sys.v1 + k1, v2: locked ? rt.tmd.sys.v2 + k1 : rt.tmd.sys.v2 };
            }}
            className="rounded-lg border border-rose-500/45 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
          >
            Hit Both Towers With a Gust
          </button>
        )}
        <ParameterSlider
          label="Mass Ratio μ = m/M"
          value={tmd.mu * 100}
          min={0.25}
          max={10}
          step={0.05}
          unit=" %"
          precision={2}
          onChange={(v) => setTmd((s) => ({ ...s, mu: v / 100 }))}
        />
        <ParameterSlider label="Damper Tuning f_d/f_s" value={tmd.fRatio} min={0.8} max={1.2} step={0.001} precision={3} onChange={(v) => setTmd((s) => ({ ...s, fRatio: v }))} />
        <ParameterSlider
          label="Damper Damping ζ_d"
          value={tmd.zetaD * 100}
          min={0.1}
          max={30}
          step={0.1}
          unit=" %"
          precision={1}
          onChange={(v) => setTmd((s) => ({ ...s, zetaD: v / 100 }))}
        />
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setTmd((s) => ({ ...s, fRatio: dh.fRatio, zetaD: dh.zetaD }))} className={pillBtn(false)}>
            Apply Den Hartog Optimum
          </button>
          <button type="button" onClick={() => setLocked((l) => !l)} className={pillBtn(locked)}>
            Lock Damper: {locked ? 'ON' : 'OFF'}
          </button>
        </div>
        <ParameterSlider
          label="Structure Damping ζ_s"
          value={tmd.zetaS * 100}
          min={0.2}
          max={5}
          step={0.1}
          unit=" %"
          precision={1}
          onChange={(v) => setTmd((s) => ({ ...s, zetaS: v / 100 }))}
        />
        <ParameterSlider label="Time-Lapse" value={timeLapse} min={1} max={10} step={1} unit="×" precision={0} onChange={setTimeLapse} />
      </>
    );
  }

  return (
    <LabShell
      meta={meta}
      running={running}
      speed={speed}
      onToggleRun={() => setRunning((r) => !r)}
      onStep={() => {
        setRunning(false);
        advance(1 / 30);
        setTick((n) => n + 1);
      }}
      onReset={() => {
        if (scenario === 'pendulums') resetChain(pullFirst(pend.N, pend.L)); else if (scenario === 'resonance') {
          setSweeping(false);
          resetRes();
        } else resetTmd();
        setRunning(true);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['pendulums', 'Coupled Pendulums'],
              ['resonance', 'Driven Resonance'],
              ['tmd', 'Tuned Mass Damper'],
            ] as const
          ).map(([id, text]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setScenario(id);
                setRunning(true);
              }}
              className={pillBtn(scenario === id)}
            >
              {text}
            </button>
          ))}
        </div>
      }
      canvas={
        <canvas
          ref={canvasRef}
          className="h-[500px] w-full touch-none select-none sm:h-[540px]"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
      }
      belowCanvas={plot}
      metrics={metrics}
      controls={controls}
    />
  );
}
