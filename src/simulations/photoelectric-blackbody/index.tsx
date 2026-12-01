import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LabShell } from '../../components/LabShell';
import { MetricCard } from '../../components/MetricCard';
import { useShared, useSharedRef } from '../../components/share';
import { bool, num, oneOf, orNone } from '../../engine/share';
import { ParameterSlider } from '../../components/ParameterSlider';
import { XYChart, type XYMarker, type XYSeries } from '../../components/XYChart';
import { clamp, syncCanvasSize } from '../../engine/math';
import type { SimulationEntry } from '../../engine/types';
import {
  COLORS,
  drawBlackbody,
  drawPhoto,
  formatCurrent,
  formatLength,
  lightCss,
  sourceLayout,
  type DrawElectron,
  type FlyingPhoton,
  type PinnedCurve,
} from './draw';
import {
  AMMETER_NOISE,
  BLACKBODY_PRESETS,
  C,
  DRAPER_T,
  H,
  HC_EV_NM,
  HG_LINES,
  KB,
  METALS,
  QE,
  X_WIEN_LAMBDA,
  bandFraction,
  blackbodyLuminance,
  blackbodyXYZ,
  classicalDelaySeconds,
  extrapolateStoppingVoltage,
  fitLine,
  frequencyHz,
  gaussian,
  kMaxEv,
  meanPhotonEnergy,
  peakFrequency,
  peakLambda,
  photocurrent,
  photonEnergyEv,
  photonRate,
  photonWavelength,
  quantumYield,
  sampleNormalEnergy,
  samplePhotonX,
  saturationCurrent,
  thresholdNm,
  totalExitance,
  xyzToDisplayRgb,
  type IVPoint,
  type LineFit,
} from './physics';

type Scenario = 'photo' | 'blackbody';

interface Electron extends DrawElectron {
  /** Speed across the gap (gap widths per display second) */
  v: number;
  vy: number;
  age: number;
}

interface IVGroup {
  key: string;
  lambdaNm: number;
  metalId: string;
  powerW: number;
  points: IVPoint[];
}

interface MillikanPoint {
  id: number;
  lambdaNm: number;
  metalId: string;
  f: number;
  vs: number;
  method: 'reading' | 'extrapolated';
}

/** Cathode area for the wave-picture estimate (m²): a 1 cm² photocathode */
const CATHODE_AREA = 1e-4;
const SWEEP_STEP = 0.02;
const SWEEP_DT = 0.04;
const READ_DT = 0.2;
const MIN_FIT_CURRENT = 10 * AMMETER_NOISE;
const BB_PHOTON_RATE = 45;
const T_MIN = 2.5;
const T_MAX = 40000;

function perDot(rate: number, target: number): number {
  if (!(rate > target)) return 1;
  return 10 ** Math.ceil(Math.log10(rate / target));
}

function fmt(x: number, digits = 2): string {
  return Number.isFinite(x) ? x.toFixed(digits) : '—';
}

function formatPower(W: number): string {
  if (W >= 1e-3) return `${(W * 1e3).toPrecision(3)} mW`;
  if (W >= 1e-6) return `${(W * 1e6).toPrecision(3)} µW`;
  return `${(W * 1e9).toPrecision(3)} nW`;
}

function formatSI(x: number, unit: string): string {
  const prefixes: [number, string][] = [
    [1e12, 'T'],
    [1e9, 'G'],
    [1e6, 'M'],
    [1e3, 'k'],
    [1, ''],
    [1e-3, 'm'],
    [1e-6, 'µ'],
    [1e-9, 'n'],
  ];
  for (const [f, p] of prefixes) if (Math.abs(x) >= f) return `${(x / f).toPrecision(3)} ${p}${unit}`;
  return `${x.toExponential(2)} ${unit}`;
}

/** 2.0×10¹³ */
function sci(x: number, digits = 2): string {
  if (!(x > 0)) return '0';
  const e = Math.floor(Math.log10(x));
  const m = x / 10 ** e;
  const sup = '⁰¹²³⁴⁵⁶⁷⁸⁹';
  const exp = String(Math.abs(e))
    .split('')
    .map((c) => sup[Number(c)])
    .join('');
  return `${m.toPrecision(digits)}×10${e < 0 ? '⁻' : ''}${exp}`;
}

function formatSeconds(s: number): string {
  const two = (x: number) => String(Number(x.toPrecision(2)));
  if (s >= 86400 * 2) return `${two(s / 86400)} days`;
  if (s >= 3600) return `${two(s / 3600)} h`;
  if (s >= 60) return `${two(s / 60)} min`;
  if (s >= 1) return `${two(s)} s`;
  if (s >= 1e-3) return `${two(s * 1e3)} ms`;
  if (s >= 1e-6) return `${two(s * 1e6)} µs`;
  if (s >= 1e-9) return `${two(s * 1e9)} ns`;
  return `${two(s * 1e12)} ps`;
}

const STARS = ['betelgeuse', 'sun', 'sirius', 'rigel'];
let lumRange: [number, number] | null = null;
const presetLooks = new Map<string, ReturnType<typeof blackbodyLook>>();

/** The presets' colours never change: integrate each once */
function presetLook(id: string, T: number) {
  let look = presetLooks.get(id);
  if (!look) {
    look = blackbodyLook(T);
    presetLooks.set(id, look);
  }
  return look;
}

/** Blackbody colour as an rgba template ('ALPHA' to be replaced) and a 0–1 glow strength */
function blackbodyLook(T: number): { css: string; solid: string; glow: number } {
  const [r, g, b] = xyzToDisplayRgb(blackbodyXYZ(T));
  // Glow scale: log luminance from the Draper point (just visible in the dark) to a 6000 K surface
  lumRange ??= [Math.log10(blackbodyLuminance(DRAPER_T)), Math.log10(blackbodyLuminance(6000))];
  const [lumLo, lumHi] = lumRange;
  const t = T < DRAPER_T ? 0 : clamp((Math.log10(blackbodyLuminance(T)) - lumLo) / (lumHi - lumLo), 0, 1);
  return {
    css: `rgba(${r}, ${g}, ${b}, ALPHA)`,
    solid: T < DRAPER_T ? COLORS.ir : `rgb(${r}, ${g}, ${b})`,
    glow: T < DRAPER_T ? 0 : 0.08 + 0.92 * Math.pow(t, 0.6),
  };
}

export function PhotoelectricBlackbodyLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useShared<Scenario>('scenario', 'photo', oneOf(['photo', 'blackbody']));
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [, setTick] = useState(0);

  // Photoelectric
  const [metalId, setMetalId] = useShared('metal', 'na', oneOf(METALS.map((m) => m.id)));
  const [lambdaNm, setLambdaNm] = useShared('lambda', 404.7, num(200, 700));
  const [logPower, setLogPower] = useShared('logP', -5, num(-8, -4));
  const [sqrtMode, setSqrtMode] = useShared('sqrt', false, bool);
  const [showTheory, setShowTheory] = useShared('theory', true, bool);
  const [millikan, setMillikan] = useState<MillikanPoint[]>([]);
  // Blackbody
  const [logT, setLogT] = useShared('logT', Math.log10(5772), num(Math.log10(T_MIN), Math.log10(T_MAX)));
  const [presetId, setPresetId] = useShared<string | null>('source', 'sun', orNone(oneOf(BLACKBODY_PRESETS.map((p) => p.id))));
  const [showRJ, setShowRJ] = useShared('rj', true, bool);
  const [showWien, setShowWien] = useShared('wien', false, bool);
  const [logY, setLogY] = useShared('logY', false, bool);
  const [pinned, setPinned] = useState<PinnedCurve[]>([]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  const metal = METALS.find((m) => m.id === metalId) ?? METALS[0];
  const powerW = 10 ** logPower;
  const T = 10 ** logT;
  const look = useMemo(() => blackbodyLook(T), [T]);
  const preset = BLACKBODY_PRESETS.find((p) => p.id === presetId) ?? null;

  // The voltage lives in rt (see setVoltage); a link sets where it starts
  const initialV = useSharedRef<number>('V', 0, num(-5, 1), (): number => rt.V);
  const [rt] = useState(() => ({
    V: initialV,
    electrons: [] as Electron[],
    photons: [] as number[],
    eAcc: 0,
    pAcc: 0,
    readTimer: 0,
    reading: 0,
    flash: 0,
    sweep: null as null | { V: number; end: number; timer: number },
    groups: [] as IVGroup[],
    bb: [] as FlyingPhoton[],
    bbAcc: 0,
    dims: { w: 800, h: 540 },
    nextId: 1,
  }));

  const isStar = preset !== null && STARS.includes(preset.id);
  const live = useRef({ scenario, metal, lambdaNm, powerW, T, isStar });
  live.current = { scenario, metal, lambdaNm, powerW, T, isStar };

  // The voltage lives in rt (the sweep moves it every frame); controls re-read it on the throttled tick
  const setVoltage = useCallback(
    (V: number) => {
      rt.V = V;
      setTick((n) => n + 1);
    },
    [rt],
  );
  const voltage = rt.V;

  const groupKey = (m: string, l: number, p: number) => `${m}|${l.toFixed(1)}|${p.toPrecision(3)}`;
  const currentGroup = (): IVGroup => {
    const L = live.current;
    const key = groupKey(L.metal.id, L.lambdaNm, L.powerW);
    let g = rt.groups.find((x) => x.key === key);
    if (!g) {
      g = { key, lambdaNm: L.lambdaNm, metalId: L.metal.id, powerW: L.powerW, points: [] };
      rt.groups.push(g);
      if (rt.groups.length > 8) rt.groups.shift();
    }
    return g;
  };

  // A new colour, metal or brightness empties the tube: old dots stood for a different number per dot
  useEffect(() => {
    rt.electrons = [];
    rt.photons = [];
  }, [metalId, lambdaNm, logPower, rt]);

  // ---------------- Physics advance ----------------
  const advance = useCallback(
    (dt: number) => {
      const L = live.current;
      if (L.scenario === 'photo') {
        const p = { lambdaNm: L.lambdaNm, phi: L.metal.phi, powerW: L.powerW };
        const K = kMaxEv(p.lambdaNm, p.phi);
        // Readings and the automatic sweep
        const takeReading = (V: number) => {
          const I = photocurrent(p, V) + AMMETER_NOISE * gaussian(Math.random);
          rt.reading = I;
          const g = currentGroup();
          const last = g.points[g.points.length - 1];
          if (!last || Math.abs(last.V - V) > 0.004) g.points.push({ V, I });
          if (g.points.length > 600) g.points.shift();
        };
        if (rt.sweep) {
          rt.sweep.timer += dt;
          while (rt.sweep && rt.sweep.timer >= SWEEP_DT) {
            rt.sweep.timer -= SWEEP_DT;
            rt.V = rt.sweep.V;
            takeReading(rt.sweep.V);
            rt.sweep.V = Math.round((rt.sweep.V - SWEEP_STEP) * 100) / 100;
            if (rt.sweep.V < rt.sweep.end) rt.sweep = null;
          }
        } else {
          rt.readTimer += dt;
          if (rt.readTimer >= READ_DT) {
            rt.readTimer = 0;
            takeReading(rt.V);
          }
        }

        // Photons down the beam
        const pps = photonRate(p.powerW, p.lambdaNm);
        rt.pAcc += (pps / perDot(pps, 30)) * dt;
        while (rt.pAcc >= 1) {
          rt.pAcc -= 1;
          rt.photons.push(0);
        }
        rt.photons = rt.photons.map((t) => t + 1.4 * dt).filter((t) => t < 1);
        if (rt.photons.length > 80) rt.photons.splice(0, rt.photons.length - 80);

        // Electrons: E_n sampled from the collection law, then a uniform field across the gap.
        // Display units: ½·2·v² = E (eV) and s'' = V/2, so an electron arrives exactly when E_n > −V.
        const eps = saturationCurrent(p.powerW, p.lambdaNm, p.phi) / QE;
        if (K > 0 && eps > 0) {
          rt.eAcc += (eps / perDot(eps, 25)) * dt;
          while (rt.eAcc >= 1) {
            rt.eAcc -= 1;
            rt.electrons.push({ s: 0, v: Math.sqrt(sampleNormalEnergy(K, Math.random)), y: 1.6 * Math.random() - 0.8, vy: 0.25 * (Math.random() - 0.5), age: 0 });
          }
        }
        const a = rt.V / 2;
        const next: Electron[] = [];
        for (const e of rt.electrons) {
          e.s += e.v * dt + 0.5 * a * dt * dt;
          e.v += a * dt;
          e.y = clamp(e.y + e.vy * dt, -1, 1);
          e.age += dt;
          if (e.s >= 1) rt.flash = 1;
          else if (e.s > 0 && e.age < 10) next.push(e);
        }
        rt.electrons = next.slice(-160);
        rt.flash = Math.max(0, rt.flash - dt * 4);
      } else {
        // Photons sampled from the Planck photon-number spectrum fly out of the source
        const { cx, cy, r } = sourceLayout(rt.dims.w, rt.dims.h);
        rt.bbAcc += BB_PHOTON_RATE * dt;
        while (rt.bbAcc >= 1) {
          rt.bbAcc -= 1;
          const lam = photonWavelength(samplePhotonX(Math.random), L.T) * 1e9;
          const ang = (Math.random() - 0.5) * 1.6;
          const ox = L.isStar ? cx + r * Math.cos(ang) : cx + r * 1.05 - 10;
          const oy = L.isStar ? cy + r * Math.sin(ang) : cy;
          rt.bb.push({ x: ox, y: oy, vx: 120 * Math.cos(ang), vy: 120 * Math.sin(ang), lambdaNm: lam });
        }
        const maxX = rt.dims.w * 0.35;
        rt.bb = rt.bb
          .map((ph) => ({ ...ph, x: ph.x + ph.vx * dt, y: ph.y + ph.vy * dt }))
          .filter((ph) => ph.x < maxX && ph.y > 0 && ph.y < rt.dims.h && ph.x > 0)
          .slice(-220);
      }
    },
    // currentGroup only reads rt and the live ref, so the first render's copy stays correct
    [rt],
  );

  // ---------------- Drawing ----------------
  const drawRef = useRef<() => void>(() => {});
  drawRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = syncCanvasSize(canvas);
    rt.dims = { w: width, h: height };
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    if (scenario === 'photo') {
      const eps = saturationCurrent(powerW, lambdaNm, metal.phi) / QE;
      const pps = photonRate(powerW, lambdaNm);
      drawPhoto(ctx, width, height, {
        lambdaNm,
        phi: metal.phi,
        metalLabel: metal.label,
        voltage: rt.V,
        photonEv: photonEnergyEv(lambdaNm),
        kMax: kMaxEv(lambdaNm, metal.phi),
        reading: rt.reading,
        electrons: rt.electrons,
        photons: rt.photons,
        electronsPerDot: perDot(eps, 25),
        photonsPerDot: perDot(pps, 30),
        powerW,
        flash: rt.flash,
        sweeping: rt.sweep !== null,
      });
    } else {
      drawBlackbody(ctx, width, height, {
        T,
        presetLabel: preset?.label ?? null,
        isStar,
        glowCss: look.css,
        glow: look.glow,
        showRJ,
        showWien,
        logY,
        pinned,
        photons: rt.bb,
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
        if (frame % 5 === 0) setTick((n) => n + 1);
      }
      drawRef.current();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [advance]);

  const pillBtn = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active
        ? 'border-lime-500/45 bg-lime-500/15 text-lime-200'
        : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
    }`;

  let metrics: ReactNode;
  let below: ReactNode;
  let controls: ReactNode;

  if (scenario === 'photo') {
    const hf = photonEnergyEv(lambdaNm);
    const K = kMaxEv(lambdaNm, metal.phi);
    const pps = photonRate(powerW, lambdaNm);
    const eps = saturationCurrent(powerW, lambdaNm, metal.phi) / QE;
    const group = rt.groups.find((g) => g.key === groupKey(metal.id, lambdaNm, powerW));
    const extrap = group ? extrapolateStoppingVoltage(group.points, MIN_FIT_CURRENT) : null;
    // One straight line per metal and method: metals share the slope h but not the intercept −φ/e
    const fitFor = (mId: string, m: MillikanPoint['method']) => {
      const pts = millikan.filter((p) => p.method === m && p.metalId === mId);
      return new Set(pts.map((p) => p.f)).size >= 2 ? fitLine(pts.map((p) => ({ x: p.f, y: p.vs }))) : null;
    };
    const fits = [fitFor(metal.id, 'reading'), fitFor(metal.id, 'extrapolated')];
    const hText = (fit: LineFit | null) =>
      fit ? `${fmt((fit.slope * QE) / 1e-34, 3)}${Number.isFinite(fit.slopeErr) ? ` ± ${fmt((fit.slopeErr * QE) / 1e-34, 3)}` : ''}` : '—';

    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard
          label="Photon Energy hf"
          value={fmt(hf, 3)}
          unit="eV"
          color={COLORS.photon}
          sublabel={`f = ${fmt(frequencyHz(lambdaNm) / 1e14, 3)} × 10¹⁴ Hz`}
        />
        <MetricCard
          label="Einstein: K_max = hf − φ"
          value={K > 0 ? fmt(K, 3) : 'none'}
          unit={K > 0 ? 'eV' : undefined}
          color={K > 0 ? COLORS.work : '#fbbf24'}
          sublabel={K > 0 ? `stopping voltage ${fmt(K, 3)} V` : `needs λ < ${fmt(thresholdNm(metal.phi), 0)} nm for ${metal.label.toLowerCase()}`}
        />
        <MetricCard label="Ammeter" value={formatCurrent(rt.reading)} color={COLORS.electron} sublabel="noise ±2 pA per reading" />
        <MetricCard
          label="Photons per Second"
          value={sci(pps)}
          color={COLORS.energy}
          sublabel={K > 0 ? `→ ${sci(eps)} electrons/s (yield ${sci(quantumYield(lambdaNm, metal.phi), 2)})` : '→ no electrons at any brightness'}
        />
        <MetricCard
          label="Wave-Picture Delay"
          value={formatSeconds(classicalDelaySeconds(powerW, CATHODE_AREA, metal.phi))}
          color={COLORS.force}
          sublabel={K > 0 ? `photon picture: first within ~${formatSeconds(1 / eps)}` : 'and wave theory says brighter would always work'}
        />
        <MetricCard
          label="h from your Millikan plot"
          value={fits[1] ? hText(fits[1]) : fits[0] ? hText(fits[0]) : '—'}
          unit={fits[0] || fits[1] ? '× 10⁻³⁴ J·s' : undefined}
          color={COLORS.field}
          sublabel={
            fits[1]
              ? `${metal.label}, extrapolated V_s · accepted 6.626`
              : fits[0]
                ? `${metal.label}, your readings · accepted 6.626`
                : `record ${metal.label.toLowerCase()} stopping voltages at ≥ 2 colours`
          }
        />
      </div>
    );

    // I–V chart
    const Vlo = -Math.max(1, ...rt.groups.map((g) => kMaxEv(g.lambdaNm, METALS.find((m) => m.id === g.metalId)!.phi) + 0.3), K + 0.3);
    const Vhi = 1;
    const toY = (I: number) => (sqrtMode ? Math.sqrt(Math.max(0, I) / 1e-9) : I / 1e-9);
    const series: XYSeries[] = rt.groups
      .filter((g) => g.points.length > 0)
      .map((g) => ({
        label: `${g.lambdaNm.toFixed(1)} nm · ${formatPower(g.powerW)}${g.metalId !== metal.id ? ` · ${METALS.find((m) => m.id === g.metalId)!.label}` : ''}`,
        color: lightCss(g.lambdaNm),
        points: g.points.map((p) => ({ x: p.V, y: toY(p.I) })),
        dots: true,
      }));
    if (showTheory && K > 0) {
      const pts = Array.from({ length: 161 }, (_, i) => Vlo + ((Vhi - Vlo) * i) / 160).map((V) => ({ x: V, y: toY(photocurrent({ lambdaNm, phi: metal.phi, powerW }, V)) }));
      series.push({ label: 'theory', color: 'rgba(226, 232, 240, 0.55)', points: pts, dashed: true, width: 1.2 });
    }
    if (sqrtMode && extrap !== null && group) {
      const use = group.points.filter((p) => p.V < 0 && p.I > MIN_FIT_CURRENT).map((p) => ({ x: p.V, y: Math.sqrt(p.I / 1e-9) }));
      const f = fitLine(use);
      if (f) series.push({ label: 'straight-line fit', color: COLORS.work, points: [{ x: -extrap, y: 0 }, { x: 0, y: f.intercept }], width: 1.5 });
    }
    let yTop = 0;
    for (const s of series) for (const p of s.points) yTop = Math.max(yTop, p.y);
    yTop = Math.max(yTop * 1.1, sqrtMode ? 0.2 : 0.02);

    // Millikan chart
    const mSeries: XYSeries[] = [];
    if (showTheory) {
      mSeries.push({
        label: `hf − φ (${metal.label})`,
        color: 'rgba(148, 163, 184, 0.5)',
        points: [4, 15.5].map((f14) => ({ x: f14, y: (H * f14 * 1e14) / QE - metal.phi })),
        dashed: true,
        width: 1,
      });
    }
    for (const mId of new Set(millikan.map((p) => p.metalId))) {
      for (const m of ['reading', 'extrapolated'] as const) {
        const fit = fitFor(mId, m);
        if (!fit) continue;
        const name = METALS.find((x) => x.id === mId)!.label;
        mSeries.push({
          label: `${name}: ${m === 'reading' ? 'your readings' : 'extrapolated'}`,
          color: m === 'reading' ? COLORS.energy : COLORS.work,
          points: [4, 15.5].map((f14) => ({ x: f14, y: fit.slope * f14 * 1e14 + fit.intercept })),
          width: mId === metal.id ? 1.6 : 1,
          quiet: mId !== metal.id,
        });
      }
    }
    const mMarkers: XYMarker[] = millikan.map((p) => ({ x: p.f / 1e14, y: p.vs, color: p.method === 'reading' ? COLORS.energy : COLORS.work }));

    below = (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <XYChart
          title={sqrtMode ? '√(photocurrent) vs voltage: a straight line to V_s' : 'Photocurrent vs voltage'}
          xLabel="anode − cathode voltage V (V)"
          yLabel={sqrtMode ? '√I (√nA)' : 'I (nA)'}
          xRange={[Vlo, Vhi]}
          yRange={[sqrtMode ? 0 : -0.01 * yTop, yTop]}
          series={series}
          vLines={[{ value: rt.V, color: 'rgba(167, 139, 250, 0.7)', label: 'V' }]}
          height={210}
          version={`${rt.groups.map((g) => g.points.length).join(',')}-${sqrtMode}-${showTheory}-${lambdaNm}-${metalId}-${logPower}-${rt.V}`}
        />
        <XYChart
          title="Millikan plot: stopping voltage vs frequency"
          xLabel="frequency f (10¹⁴ Hz)"
          yLabel="V_s (V)"
          xRange={[4, 15.5]}
          yRange={[0, 4.5]}
          series={mSeries}
          markers={mMarkers}
          height={210}
          version={`${millikan.length}-${showTheory}-${metalId}`}
        />
      </div>
    );

    controls = (
      <>
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-slate-300">Cathode metal (work function φ)</div>
          <div className="flex flex-wrap gap-1.5">
            {METALS.map((m) => (
              <button key={m.id} type="button" onClick={() => setMetalId(m.id)} className={pillBtn(metalId === m.id)}>
                {m.label} {m.phi.toFixed(2)}
              </button>
            ))}
          </div>
        </div>
        <ParameterSlider
          label="Wavelength λ"
          value={lambdaNm}
          min={200}
          max={700}
          step={0.1}
          precision={1}
          format={(v) => `${v.toFixed(1)} nm · ${(HC_EV_NM / v).toFixed(2)} eV`}
          onChange={setLambdaNm}
        />
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-slate-300">Mercury lamp lines (as Millikan used)</div>
          <div className="flex flex-wrap gap-1.5">
            {HG_LINES.map((l) => (
              <button key={l.nm} type="button" onClick={() => setLambdaNm(l.nm)} className={pillBtn(Math.abs(lambdaNm - l.nm) < 0.05)}>
                <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: lightCss(l.nm) }} />
                {l.label}
              </button>
            ))}
          </div>
        </div>
        <ParameterSlider
          label="Light Power on the Cathode"
          value={logPower}
          min={-8}
          max={-4}
          step={0.05}
          format={(v) => formatPower(10 ** v)}
          hint="Log scale: 10 nW to 100 µW"
          onChange={setLogPower}
        />
        <ParameterSlider
          label="Voltage V (anode − cathode)"
          value={voltage}
          min={-5}
          max={1}
          step={0.01}
          format={(v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} V`}
          hint="Negative V repels electrons back toward the cathode"
          onChange={(v) => {
            rt.sweep = null;
            setVoltage(v);
          }}
        />
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              rt.sweep = { V: 0.5, end: -Math.max(1, K + 0.4), timer: 0 };
              setRunning(true);
            }}
            className={pillBtn(rt.sweep !== null)}
          >
            Sweep V (+0.5 → −{fmt(Math.max(1, K + 0.4), 1)} V)
          </button>
          <button
            type="button"
            onClick={() => {
              rt.groups = [];
              setTick((n) => n + 1);
            }}
            className={pillBtn(false)}
          >
            Clear curves
          </button>
        </div>
        <div className="space-y-1.5 border-t border-slate-800 pt-3">
          <div className="text-xs font-medium text-slate-300">Record a stopping voltage for the Millikan plot</div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={!(voltage < 0) || K <= 0}
              onClick={() =>
                setMillikan((m) => [...m, { id: rt.nextId++, lambdaNm, metalId, f: frequencyHz(lambdaNm), vs: -voltage, method: 'reading' }])
              }
              className={`${pillBtn(false)} disabled:cursor-not-allowed disabled:opacity-40`}
            >
              {K > 0 ? `My reading: V_s = ${fmt(Math.max(0, -voltage), 2)} V` : 'No electrons: nothing to stop'}
            </button>
            <button
              type="button"
              disabled={extrap === null}
              onClick={() =>
                extrap !== null &&
                setMillikan((m) => [...m, { id: rt.nextId++, lambdaNm, metalId, f: frequencyHz(lambdaNm), vs: extrap, method: 'extrapolated' }])
              }
              className={`${pillBtn(false)} disabled:cursor-not-allowed disabled:opacity-40`}
            >
              Extrapolated √I: {extrap !== null ? `${fmt(extrap, 3)} V` : 'sweep first'}
            </button>
            <button type="button" onClick={() => setMillikan([])} className={pillBtn(false)}>
              Clear plot
            </button>
          </div>
          <p className="text-[11px] leading-snug text-slate-500">
            {fits[0] ? `Your readings: h = ${hText(fits[0])} × 10⁻³⁴ J·s, φ = ${fmt(-fits[0].intercept, 2)} eV. ` : ''}
            {fits[1] ? `Extrapolated: h = ${hText(fits[1])} × 10⁻³⁴ J·s, φ = ${fmt(-fits[1].intercept, 2)} eV.` : ''}
            {!fits[0] && !fits[1] ? 'Set V where the current just vanishes, or sweep and use the √I extrapolation, then repeat at other colours.' : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setSqrtMode((x) => !x)} className={pillBtn(sqrtMode)}>
            Plot √I: {sqrtMode ? 'ON' : 'OFF'}
          </button>
          <button type="button" onClick={() => setShowTheory((x) => !x)} className={pillBtn(showTheory)}>
            Theory lines: {showTheory ? 'ON' : 'OFF'}
          </button>
        </div>
      </>
    );
  } else {
    const lm = peakLambda(T);
    const nuMax = peakFrequency(T);
    const vis = bandFraction(380e-9, 750e-9, T);
    const presetPoints: XYMarker[] = BLACKBODY_PRESETS.map((p) => ({ x: p.T, y: totalExitance(p.T), color: presetLook(p.id, p.T).solid }));
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label="Peak Wavelength λ_max" value={formatLength(lm)} color={COLORS.energy} sublabel={`Wien: b / T, b = 2.898 mm·K`} />
        <MetricCard label="Total Power σT⁴" value={formatSI(totalExitance(T), 'W/m²')} color={COLORS.force} sublabel="per square metre of surface" />
        <MetricCard
          label="Visible Share"
          value={vis === 0 ? 'none' : vis < 1e-4 ? sci(vis) : `${(100 * vis).toPrecision(3)} %`}
          color={COLORS.work}
          sublabel={T < DRAPER_T ? '380–750 nm: too little to see' : '380–750 nm, of the total power'}
        />
        <MetricCard
          label="Average Photon Energy"
          value={(meanPhotonEnergy(T) / QE).toPrecision(3)}
          unit="eV"
          color={COLORS.photon}
          sublabel={`2.70 kT · λ = ${formatLength((H * C) / meanPhotonEnergy(T))}`}
        />
        <MetricCard
          label="Peak of B_ν (per Hz)"
          value={formatSI(nuMax, 'Hz')}
          color={COLORS.field}
          sublabel={`c/ν_max = ${formatLength(C / nuMax)} ≠ λ_max`}
        />
        <MetricCard
          label="Classical Theory at λ_max"
          value={`${(Math.expm1(X_WIEN_LAMBDA) / X_WIEN_LAMBDA).toFixed(1)}×`}
          color={COLORS.force}
          sublabel="too high, and infinite in total"
        />
      </div>
    );
    const xs = Array.from({ length: 241 }, (_, i) => 0.02 + (12 * i) / 240);
    const visX = [750, 380].map((nm) => (H * C) / (nm * 1e-9 * KB * T));
    below = (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <XYChart
          title="Energy per mode: where classical physics fails"
          xLabel="photon energy hf / kT"
          yLabel="⟨E⟩ / kT"
          xRange={[0, 12]}
          yRange={[0, 1.2]}
          series={[
            { label: 'classical: kT for every mode', color: COLORS.force, points: [{ x: 0, y: 1 }, { x: 12, y: 1 }], dashed: true },
            { label: 'Planck: hf / (e^(hf/kT) − 1)', color: COLORS.energy, points: xs.map((x) => ({ x, y: x / Math.expm1(x) })) },
          ]}
          vLines={visX.filter((x) => x < 12).map((x, k) => ({ value: x, color: 'rgba(148, 163, 184, 0.5)', label: k === 0 ? 'visible →' : undefined }))}
          height={190}
          version={`${T}`}
        />
        <XYChart
          title="Stefan–Boltzmann: M = σT⁴"
          xLabel="temperature T (K)"
          yLabel="M (W/m²)"
          xRange={[1, 1e5]}
          yRange={[1e-7, 1e13]}
          xLog
          yLog
          series={[{ label: 'σT⁴', color: COLORS.force, points: [1, 1e5].map((t) => ({ x: t, y: totalExitance(t) })) }]}
          markers={[...presetPoints, { x: T, y: totalExitance(T), color: '#f8fafc' }]}
          height={190}
          version={`${T}`}
        />
      </div>
    );
    controls = (
      <>
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-slate-300">Sources</div>
          <div className="flex flex-wrap gap-1.5">
            {BLACKBODY_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setLogT(Math.log10(p.T));
                  setPresetId(p.id);
                  rt.bb = [];
                }}
                className={pillBtn(presetId === p.id)}
              >
                <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: presetLook(p.id, p.T).solid }} />
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <ParameterSlider
          label="Temperature T"
          value={logT}
          min={Math.log10(T_MIN)}
          max={Math.log10(T_MAX)}
          step={0.002}
          format={(v) => `${10 ** v >= 100 ? (10 ** v).toFixed(0) : (10 ** v).toPrecision(3)} K`}
          hint="Log scale: 2.5 K to 40 000 K"
          onChange={(v) => {
            setLogT(v);
            setPresetId(null);
          }}
        />
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setShowRJ((x) => !x)} className={pillBtn(showRJ)}>
            Rayleigh–Jeans: {showRJ ? 'ON' : 'OFF'}
          </button>
          <button type="button" onClick={() => setShowWien((x) => !x)} className={pillBtn(showWien)}>
            Wien: {showWien ? 'ON' : 'OFF'}
          </button>
          <button type="button" onClick={() => setLogY((x) => !x)} className={pillBtn(logY)}>
            Log y-axis: {logY ? 'ON' : 'OFF'}
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={pinned.length >= 4 || pinned.some((p) => Math.abs(p.T - T) < 1e-6)}
            onClick={() => setPinned((ps) => [...ps, { T, css: look.solid }])}
            className={`${pillBtn(false)} disabled:cursor-not-allowed disabled:opacity-40`}
          >
            Pin this curve
          </button>
          <button type="button" onClick={() => setPinned([])} className={pillBtn(false)}>
            Clear pins
          </button>
        </div>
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
        if (scenario === 'photo') {
          rt.electrons = [];
          rt.photons = [];
          rt.groups = [];
          rt.sweep = null;
          setVoltage(0);
          setMillikan([]);
        } else {
          rt.bb = [];
          setPinned([]);
        }
        setRunning(true);
        setTick((n) => n + 1);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['photo', 'Photoelectric Effect'],
              ['blackbody', 'Blackbody Radiation'],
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
      canvas={<canvas ref={canvasRef} className="h-[500px] w-full touch-none select-none sm:h-[540px]" />}
      belowCanvas={below}
      metrics={metrics}
      controls={controls}
    />
  );
}
