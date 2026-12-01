import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { LabShell } from '../../components/LabShell';
import { MetricCard } from '../../components/MetricCard';
import { useShared, useSharedObject } from '../../components/share';
import { bool, num, oneOf } from '../../engine/share';
import { ParameterSlider } from '../../components/ParameterSlider';
import { XYChart, stickSeries } from '../../components/XYChart';
import { clamp, syncCanvasSize } from '../../engine/math';
import type { SimulationEntry } from '../../engine/types';
import { drawChainGrid, drawDating, drawSample, drawSeries, MODE_LABEL } from './draw';
import { fmtCount, fmtTime, si, unitFor } from './format';
import { MAX_CLICKS_PER_FRAME, createGeiger } from './geiger';
import {
  C14,
  HOUR,
  ISOTOPES,
  MINUTE,
  SR_Y,
  TC_GENERATOR,
  U238_SERIES,
  YEAR,
  applyPropagator,
  c14Activity,
  chainActivities,
  chainMonteCarlo,
  chainPropagator,
  customChain,
  daughterPeakTime,
  decayConstant,
  fitDecayCounts,
  evolveChain,
  radiocarbonAge,
  restartClocks,
  samplePoisson,
  sampleLifetimes,
  type ChainSpec,
  type DatingResult,
} from './physics';

type Scenario = 'halflife' | 'chain' | 'dating';
type ChainId = 'tc' | 'sry' | 'custom' | 'u238';

/** Background in a typical classroom: about 25 counts per minute on a Geiger counter */
const BACKGROUND_RATE = 0.4;
/** Background only matters (and is only shown) for the short-lived school sources */
const BACKGROUND_MAX_HALF_LIFE = 10 * MINUTE;
/** One half-life takes this many display seconds at 1× */
const HALF_LIFE_SECONDS = 4;
/** The half-life run stops after this many half-lives (1/4096 of the sample left) */
const MAX_HALF_LIVES = 12;
/** Chain history is thinned to every other point beyond this length */
const MAX_HISTORY = 1500;
const CHAIN_NUCLEI = 1600;
const DATING_EFF = 0.8;
const COUNT_RUN_SECONDS = 4;

const CHAIN_LABELS: [ChainId, string][] = [
  ['tc', '⁹⁹ᵐTc Generator'],
  ['sry', '⁹⁰Sr → ⁹⁰Y'],
  ['custom', 'Custom Parent → Daughter'],
  ['u238', 'Uranium-238 Series'],
];

const DATING_PRESETS: { id: string; label: string; age: number; grams: number }[] = [
  { id: 'modern', label: 'Modern reference (1950)', age: 0, grams: 5 },
  { id: 'charcoal', label: 'Charcoal, 4,500 years', age: 4500, grams: 5 },
  { id: 'bone', label: 'Bone collagen, 18,000 years', age: 18_000, grams: 2 },
  { id: 'mammoth', label: 'Mammoth tusk, 40,000 years', age: 40_000, grams: 5 },
  { id: 'mystery', label: 'Mystery Sample', age: NaN, grams: 5 },
];

/** Sorted copy, for counting survivors at many times by binary search */
function sortedCopy(a: Float64Array): Float64Array {
  return Float64Array.from(a).sort();
}
function survivorsSorted(sorted: Float64Array, t: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return sorted.length - lo;
}

function splitText(text: string): { value: string; unit?: string } {
  const i = text.indexOf(' ');
  return i < 0 ? { value: text } : { value: text.slice(0, i), unit: text.slice(i + 1) };
}

/** Window (s) for a two-step chain's plot: long enough to show ingrowth and equilibrium */
function chainWindow(c: ChainSpec): number {
  const [ta, tb] = c.halfLives;
  return Math.min(Math.max(8 * tb, 3 * ta), 20 * tb);
}

/** Age (years) at which this counting setup's net signal falls to 2σ: the reach of the method */
function datingReach(grams: number, T: number, bgRate: number): number {
  let lo = 0;
  let hi = 120_000;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const net = DATING_EFF * c14Activity(grams, mid * YEAR);
    const sigma = Math.sqrt((net + bgRate) / T + bgRate / T);
    if (net > 2 * sigma) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function RadioactiveDecayLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useShared<Scenario>('scenario', 'halflife', oneOf(['halflife', 'chain', 'dating']));
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [tick, setTick] = useState(0);

  // half-life
  const [isoId, setIsoId] = useShared('isotope', 'rn220', oneOf(ISOTOPES.map((i) => i.id)));
  const [n0, setN0] = useShared('n0', 900, num(100, 2500, { int: true }));
  const [eff, setEff] = useShared('eff', 0.4, num(0.05, 1));
  const [background, setBackground] = useShared('bg', true, bool);
  // Geiger clicks are not shared: a link shouldn't open with sound on
  const [sound, setSound] = useState(false);
  const iso = ISOTOPES.find((i) => i.id === isoId) ?? ISOTOPES[0];
  const lambda = decayConstant(iso.halfLife);
  const hlScale = iso.halfLife / HALF_LIFE_SECONDS;
  const bgOn = background && iso.halfLife <= BACKGROUND_MAX_HALF_LIFE;
  const binWidth = iso.halfLife / 4;

  // chains
  const [chainId, setChainId] = useShared<ChainId>('chain', 'tc', oneOf(['tc', 'sry', 'custom', 'u238']));
  // Half-lives in hours (the log sliders' 10^−1 … 10^3)
  const [custom, setCustom] = useSharedObject({ ta: 10, tb: 1 }, { ta: num(0.1, 1000), tb: num(0.1, 1000) }, 'custom');
  const [autoElute, setAutoElute] = useShared('autoElute', false, bool);
  const spec: ChainSpec = useMemo(
    () => (chainId === 'tc' ? TC_GENERATOR : chainId === 'sry' ? SR_Y : chainId === 'u238' ? U238_SERIES : customChain(custom.ta * HOUR, custom.tb * HOUR)),
    [chainId, custom.ta, custom.tb],
  );
  const W = chainId === 'u238' ? 0 : chainWindow(spec);

  // dating
  // A shared mystery sample keeps its (hidden) age, so a whole class dates the same sample;
  // the age is readable in the link, so the blind test is on trust
  const [datingId, setDatingId] = useShared('sample', 'charcoal', oneOf([...DATING_PRESETS.map((p) => p.id), 'custom']));
  const [age, setAge] = useShared('age', 4500, num(0, 60_000));
  const [grams, setGrams] = useShared('grams', 5, num(0.1, 20));
  const [countH, setCountH] = useShared('countH', 24, num(1 / 6, 168));
  const [bgCpm, setBgCpm] = useShared('bgCpm', 1, num(0.1, 10));
  const [hidden, setHidden] = useShared('hidden', false, bool);
  const [measurements, setMeasurements] = useState<(DatingResult & { T: number; G: number; B: number; grams: number })[]>([]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const geiger = useMemo(() => createGeiger(), []);
  useEffect(() => () => geiger.dispose(), [geiger]);

  const [rt] = useState(() => ({
    clock: 0,
    /** advances only while the dating scenario is shown, so a counting run pauses with it */
    datingClock: 0,
    sampleKey: '',
    spec: null as ChainSpec | null,
    // half-life sample
    times: new Float64Array(0),
    sorted: new Float64Array(0),
    detected: new Uint8Array(0),
    t: 0,
    counts: 0,
    bins: [] as number[],
    bgNext: Infinity,
    lastCount: -1,
    // chain
    ct: 0,
    N: Float64Array.from([1, 0, 0]),
    state: new Int8Array(CHAIN_NUCLEI),
    next: new Float64Array(CHAIN_NUCLEI),
    history: [] as { t: number; a: number; b: number }[],
    elutions: [] as { t: number; b: number }[],
    nextElute: 24 * HOUR,
    flash: 0,
    logT: 0,
    // dating
    run: null as null | { start: number; T: number; G: number; B: number; shown: number; grams: number },
    datingFlash: 0,
  }));

  // ---------------- (Re)starting ----------------
  const newSample = () => {
    rt.times = sampleLifetimes(n0, lambda, Math.random);
    rt.sorted = sortedCopy(rt.times);
    rt.detected = Uint8Array.from(rt.times, () => (Math.random() < eff ? 1 : 0));
    rt.t = 0;
    rt.counts = 0;
    rt.bins = [];
    rt.bgNext = bgOn ? -Math.log(1 - Math.random()) / BACKGROUND_RATE : Infinity;
    rt.lastCount = -1;
  };
  const sampleKey = `${isoId}|${n0}|${eff}|${bgOn}`;
  if (rt.sampleKey !== sampleKey) {
    rt.sampleKey = sampleKey;
    newSample();
  }

  const resetChain = () => {
    rt.spec = spec;
    rt.ct = 0;
    rt.N = Float64Array.from({ length: spec.halfLives.length }, (_, k) => (k === 0 ? 1 : 0));
    rt.state.fill(0);
    restartClocks(spec, rt.state, rt.next, 0, Math.random);
    rt.history = [{ t: 0, a: 1, b: 0 }];
    rt.elutions = [];
    rt.nextElute = 24 * HOUR;
    rt.logT = 0;
  };
  if (rt.spec !== spec) resetChain();

  const elute = () => {
    const A = chainActivities(spec, rt.N);
    rt.elutions.push({ t: rt.ct, b: A[1] / decayConstant(spec.halfLives[0]) });
    rt.N[1] = 0;
    rt.N[2] = 0;
    for (let i = 0; i < rt.state.length; i++) if (rt.state[i] > 0) rt.state[i] = -1;
    rt.history.push({ t: rt.ct, a: A[0] / decayConstant(spec.halfLives[0]), b: 0 });
    rt.flash = 1;
  };

  const live = useRef({ scenario, spec, chainId, hlScale, autoElute, W, lambda, bgOn, binWidth });
  live.current = { scenario, spec, chainId, hlScale, autoElute, W, lambda, bgOn, binWidth };

  // ---------------- Simulation step (display seconds) ----------------
  const stepSim = (h: number) => {
    const L = live.current;
    rt.clock += h;
    rt.flash = Math.max(0, rt.flash - h * 2);
    rt.datingFlash = Math.max(0, rt.datingFlash - h * 4);
    if (h <= 0) return;
    if (L.scenario === 'halflife') {
      const t0 = rt.t;
      const t1 = Math.min(t0 + h * L.hlScale, MAX_HALF_LIVES * (Math.LN2 / L.lambda));
      if (t1 <= t0) return;
      const realDt = h / speedRef.current;
      let clicks = 0;
      const count = (tau: number) => {
        rt.counts++;
        const bin = Math.floor(tau / L.binWidth);
        while (rt.bins.length <= bin) rt.bins.push(0);
        rt.bins[bin]++;
        rt.lastCount = rt.clock;
        if (clicks++ < MAX_CLICKS_PER_FRAME) geiger.click(((tau - t0) / (t1 - t0)) * realDt);
      };
      for (let i = 0; i < rt.times.length; i++) {
        const tau = rt.times[i];
        if (tau > t0 && tau <= t1 && rt.detected[i]) count(tau);
      }
      while (rt.bgNext <= t1) {
        if (rt.bgNext > t0) count(rt.bgNext);
        rt.bgNext += -Math.log(1 - Math.random()) / BACKGROUND_RATE;
      }
      rt.t = t1;
    } else if (L.scenario === 'chain') {
      if (L.chainId === 'u238') {
        rt.logT = Math.min(Math.log10(4.468e9 * YEAR), rt.logT + 0.5 * h);
        return;
      }
      let left = h * (L.W / 20);
      while (left > 0) {
        const until = L.chainId === 'tc' && L.autoElute ? rt.nextElute - rt.ct : Infinity;
        const dt = Math.min(left, Math.max(0, until));
        rt.N = applyPropagator(chainPropagator(L.spec, dt), rt.N);
        chainMonteCarlo(L.spec, rt.state, rt.next, rt.ct + dt, Math.random);
        rt.ct += dt;
        left -= dt;
        if (dt === until || until <= 0) {
          elute();
          rt.nextElute += 24 * HOUR;
        }
      }
      const last = rt.history[rt.history.length - 1];
      if (rt.ct - last.t >= L.W / 150) {
        const A = chainActivities(L.spec, rt.N);
        const a0 = decayConstant(L.spec.halfLives[0]);
        rt.history.push({ t: rt.ct, a: A[0] / a0, b: A[1] / a0 });
        if (rt.history.length > MAX_HISTORY) rt.history = rt.history.filter((_, i) => i % 2 === 0 || i === rt.history.length - 1);
      }
    } else if (rt.run) {
      rt.datingClock += h;
      const r = rt.run;
      const p = clamp((rt.datingClock - r.start) / COUNT_RUN_SECONDS, 0, 1);
      const shown = Math.floor(r.G * p);
      if (shown > r.shown) rt.datingFlash = 1;
      r.shown = shown;
      if (p >= 1) {
        const res = radiocarbonAge(r.G, r.T, r.B, r.T, DATING_EFF, r.grams);
        setMeasurements((ms) => [{ ...res, T: r.T, G: r.G, B: r.B, grams: r.grams }, ...ms].slice(0, 8));
        rt.run = null;
      }
    }
  };
  const stepRef = useRef(stepSim);
  stepRef.current = stepSim;

  // ---------------- Drawing ----------------
  const unit = unitFor(iso.halfLife);
  const drawRef = useRef<() => void>(() => {});
  drawRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = syncCanvasSize(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    if (scenario === 'halflife') {
      const N = survivorsSorted(rt.sorted, rt.t);
      const lastBin = Math.floor(rt.t / binWidth) - 1;
      const rate = lastBin >= 0 ? (rt.bins[lastBin] ?? 0) / (binWidth / unit.seconds) : NaN;
      drawSample(ctx, width, height, {
        times: rt.times,
        t: rt.t,
        timeScale: hlScale,
        mode: iso.mode,
        parent: iso.symbol,
        daughter: iso.daughter,
        counts: rt.counts,
        rateText: Number.isFinite(rate) ? `${rate.toFixed(rate < 10 ? 1 : 0)} /${unit.label}` : '—',
        led: rt.clock - rt.lastCount < 0.06,
        header: `${iso.name}: ${MODE_LABEL[iso.mode]} decay to ${iso.daughter}, half-life ${fmtTime(iso.halfLife)}`,
        sub: `t = ${fmtTime(rt.t)} = ${(rt.t / iso.halfLife).toFixed(2)} half-lives   ·   ${fmtCount(N)} of ${fmtCount(n0)} nuclei left${rt.t >= MAX_HALF_LIVES * iso.halfLife * (1 - 1e-9) ? `   ·   run over after ${MAX_HALF_LIVES} half-lives: press Reset` : ''}`,
      });
    } else if (scenario === 'chain' && chainId === 'u238') {
      const t = Math.pow(10, rt.logT);
      const N = evolveChain(spec, [1, ...new Array(spec.halfLives.length - 1).fill(0)], t);
      const A = chainActivities(spec, N);
      drawSeries(ctx, width, height, {
        names: spec.names,
        z: U238_SERIES.z,
        a: U238_SERIES.a,
        halfLives: spec.halfLives,
        ratio: spec.halfLives.map((T, k) => (Number.isFinite(T) ? A[k] / A[0] : N[k] / N[0])),
        header: `Uranium-238 series: ${fmtTime(t)} after pure ²³⁸U was sealed in a rock`,
        sub: 'each square glows with its activity relative to ²³⁸U; the end product ²⁰⁶Pb shows atoms per ²³⁸U atom',
      });
    } else if (scenario === 'chain') {
      const a0 = decayConstant(spec.halfLives[0]);
      const A = chainActivities(spec, rt.N);
      const [la, lb] = spec.halfLives.slice(0, 2).map(decayConstant);
      drawChainGrid(ctx, width, height, {
        state: rt.state,
        names: spec.names,
        activity: [A[0] / a0, A[1] / a0],
        header: `${spec.names[0]} (${fmtTime(spec.halfLives[0])}) → ${spec.names[1]} (${fmtTime(spec.halfLives[1])}) → ${spec.names[2]}`,
        sub: `t = ${fmtTime(rt.ct)}   ·   ${CHAIN_NUCLEI} nuclei; empty circles have been washed out of the generator`,
        equilibrium: la < lb / 100 ? 'secular equilibrium: activities become equal' : la < lb ? 'transient equilibrium: daughter follows parent' : 'no equilibrium: daughter outlives parent',
        flash: rt.flash,
      });
    } else {
      const r = rt.run;
      const latest = measurements[0];
      const preset = DATING_PRESETS.find((p) => p.id === datingId);
      drawDating(ctx, width, height, {
        gross: r ? r.shown : latest ? latest.G : 0,
        bg: r ? Math.floor(r.B * clamp((rt.datingClock - r.start) / COUNT_RUN_SECONDS, 0, 1)) : latest ? latest.B : 0,
        progress: r ? clamp((rt.datingClock - r.start) / COUNT_RUN_SECONDS, 0, 1) : NaN,
        runText: r ? `counting ${fmtTime(r.T * clamp((rt.datingClock - r.start) / COUNT_RUN_SECONDS, 0, 1))} of ${fmtTime(r.T)}` : '',
        flash: rt.datingFlash,
        fraction: hidden ? null : Math.exp(-decayConstant(C14.halfLife) * age * YEAR),
        grams,
        header: `Radiocarbon dating by decay counting: ${hidden ? 'mystery sample' : !preset ? `sample ${age.toLocaleString('en-US')} years old` : preset.id === 'mystery' ? `mystery sample, really ${age.toLocaleString('en-US')} years old` : preset.label}`,
        sub: `liquid scintillation counter, ${Math.round(DATING_EFF * 100)} % efficient · living carbon: ${C14.modernActivity} Bq per gram (13.6 decays per minute)`,
        result: latest ? (latest.minAge !== null ? `last run: older than ${Math.round(latest.minAge / YEAR).toLocaleString('en-US')} years` : `last run: ${Math.round(latest.age / YEAR).toLocaleString('en-US')} ± ${Math.round(latest.ageSigma / YEAR).toLocaleString('en-US')} years`) : '',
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
      stepRef.current(runningRef.current ? dt * speedRef.current : 0);
      if (runningRef.current && ++frame % 5 === 0) setTick((n) => n + 1);
      drawRef.current();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ---------------- U-238 curves (fixed chain: computed once) ----------------
  const seriesCurves = useMemo(() => {
    const c = U238_SERIES;
    const pts: { t: number; ratio: number[] }[] = [];
    const tEnd = 4.468e9 * YEAR;
    for (let i = 0; i <= 260; i++) {
      const t = Math.pow(10, (i / 260) * Math.log10(tEnd));
      const N = evolveChain(c, [1, ...new Array(14).fill(0)], t);
      const A = chainActivities(c, N);
      pts.push({ t, ratio: c.halfLives.map((T, k) => (Number.isFinite(T) ? A[k] / A[0] : N[k] / N[0])) });
    }
    return pts;
  }, []);

  // ---------------- UI ----------------
  const pillBtn = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active ? 'border-yellow-500/45 bg-yellow-500/15 text-yellow-100' : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
    }`;
  const actionBtn =
    'inline-flex items-center justify-center gap-1.5 rounded-lg border border-yellow-500/40 bg-yellow-500/10 px-3 py-2 text-xs font-semibold text-yellow-100 hover:bg-yellow-500/20 disabled:opacity-40';

  let metrics: ReactNode;
  let plot: ReactNode;
  let controls: ReactNode;

  if (scenario === 'halflife') {
    const N = survivorsSorted(rt.sorted, rt.t);
    const p = Math.exp(-lambda * rt.t);
    const sdN = Math.sqrt(n0 * p * (1 - p));
    // fitted to the completed counting intervals, with the background known (as measured beforehand)
    const done = rt.bins.slice(0, Math.floor(rt.t / binWidth + 1e-9));
    const fit = fitDecayCounts(done, binWidth, bgOn ? BACKGROUND_RATE * binWidth : 0);
    const Thalf = fit ? Math.LN2 / fit.lambda : NaN;
    const Tse = fit ? (Thalf * fit.se) / fit.lambda : NaN;
    const tMax = Math.max(6 * iso.halfLife, rt.t);
    const u = unit.seconds;
    const nPts: { x: number; y: number }[] = [];
    for (let k = 0; k <= 240; k++) {
      const tt = (k / 240) * Math.min(rt.t, tMax);
      nPts.push({ x: tt / u, y: survivorsSorted(rt.sorted, tt) });
    }
    const expPts = (f: (q: number) => number) =>
      Array.from({ length: 121 }, (_, k) => {
        const tt = (k / 120) * tMax;
        const q = Math.exp(-lambda * tt);
        return { x: tt / u, y: f(q) };
      });
    const nb = Math.floor(rt.t / binWidth);
    const bars = rt.bins.slice(0, nb).map((c, k) => ({ x: ((k + 0.5) * binWidth) / u, y: c }));
    const expected = Array.from({ length: Math.ceil(tMax / binWidth) }, (_, k) => {
      const t1 = k * binWidth;
      const t2 = t1 + binWidth;
      return { x: ((k + 0.5) * binWidth) / u, y: eff * n0 * (Math.exp(-lambda * t1) - Math.exp(-lambda * t2)) + (bgOn ? BACKGROUND_RATE * binWidth : 0) };
    });
    const yMaxBins = Math.max(4, ...bars.map((b) => b.y), ...expected.map((e) => e.y + 2 * Math.sqrt(e.y))) * 1.1;
    plot = (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <XYChart
          title="Nuclei left: each run is random, but follows N₀·2^(−t/T½) within about ±2√(N₀p(1 − p))"
          xLabel={`time (${unit.label})`}
          yLabel="undecayed nuclei"
          xRange={[0, tMax / u]}
          yRange={[0, n0 * 1.05]}
          series={[
            { label: 'N₀·2^(−t/T½)', color: 'rgba(148, 163, 184, 0.8)', dashed: true, points: expPts((q) => n0 * q) },
            { label: '±2σ', color: 'rgba(148, 163, 184, 0.35)', dashed: true, points: expPts((q) => n0 * q + 2 * Math.sqrt(n0 * q * (1 - q))) },
            { label: '', quiet: true, color: 'rgba(148, 163, 184, 0.35)', dashed: true, points: expPts((q) => Math.max(0, n0 * q - 2 * Math.sqrt(n0 * q * (1 - q)))) },
            { label: 'this sample', color: '#facc15', points: nPts, width: 2 },
          ]}
          vLines={[1, 2, 3, 4, 5].map((k) => ({ value: (k * iso.halfLife) / u, color: 'rgba(148, 163, 184, 0.25)', label: `${k}T½` }))}
          version={`${tick}|${isoId}|${n0}`}
          height={200}
        />
        <XYChart
          title={`Counts in each ${fmtTime(binWidth)}: Poisson scatter of about ±√(counts) around the expected value${bgOn ? ' (background included)' : ''}`}
          xLabel={`time (${unit.label})`}
          yLabel="counts"
          xRange={[0, tMax / u]}
          yRange={[0, yMaxBins]}
          series={[
            stickSeries('counted', '#facc15', bars, 5),
            { label: 'expected', color: 'rgba(148, 163, 184, 0.8)', dashed: true, points: expected },
          ]}
          hLines={bgOn ? [{ value: BACKGROUND_RATE * binWidth, color: 'rgba(251, 113, 133, 0.6)', label: 'background' }] : []}
          version={`${tick}|${isoId}|${n0}|${eff}`}
          height={200}
        />
      </div>
    );
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label="Nuclei Left" value={fmtCount(N)} unit={`of ${fmtCount(n0)}`} color="#facc15" sublabel={`expected ${(n0 * p).toFixed(0)} ± ${sdN.toFixed(0)}`} />
        <MetricCard label="Time" {...splitText(fmtTime(rt.t))} color="#e2e8f0" sublabel={`${(rt.t / iso.halfLife).toFixed(2)} half-lives`} />
        <MetricCard label="Activity A = λN" {...splitText(si(lambda * N, 'Bq'))} color="#fb7185" sublabel={`decays per second; started at ${si(lambda * n0, 'Bq')}`} />
        <MetricCard label="Counts" value={fmtCount(rt.counts)} color="#38bdf8" sublabel={`${Math.round(eff * 100)} % of decays reach the tube${bgOn ? ' + background' : ''}`} />
        <MetricCard
          label="Half-Life From the Data"
          {...splitText(Number.isFinite(Thalf) && Number.isFinite(Tse) ? fmtTime(Thalf) : '—')}
          color="#34d399"
          sublabel={fit && Number.isFinite(Tse) ? `± ${fmtTime(Tse, 2)}, fit to ${fmtCount(fit.counts)} counts in ${done.length} intervals · true ${fmtTime(iso.halfLife)}` : 'fitted once two intervals are counted'}
        />
        <MetricCard
          label="Decay Constant λ"
          value={(() => {
            const perUnit = lambda * unit.seconds;
            return perUnit >= 0.01 ? perUnit.toPrecision(3) : perUnit.toExponential(2);
          })()}
          unit={`per ${unit.label}`}
          color="#a78bfa"
          sublabel={`ln 2/T½ · mean life 1/λ = ${fmtTime(1 / lambda)}`}
        />
      </div>
    );
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Isotope</span>
          <div className="grid grid-cols-2 gap-1.5">
            {ISOTOPES.map((i) => (
              <button key={i.id} type="button" onClick={() => setIsoId(i.id)} className={pillBtn(isoId === i.id)}>
                {i.symbol} · {fmtTime(i.halfLife, 3)}
              </button>
            ))}
          </div>
          <p className="text-[11px] leading-snug text-slate-500">
            {iso.name} ({MODE_LABEL[iso.mode]} → {iso.daughter}): {iso.note}. Shown {HALF_LIFE_SECONDS} s per half-life at 1×.
          </p>
        </div>
        <ParameterSlider label="Nuclei N₀" value={n0} min={100} max={2500} step={100} precision={0} hint="fewer nuclei: a more ragged decay; more: closer to the smooth curve" onChange={setN0} />
        <ParameterSlider label="Detector Efficiency" value={eff * 100} min={5} max={100} step={5} unit=" %" precision={0} hint="the fraction of decays whose radiation reaches the Geiger tube" onChange={(v) => setEff(v / 100)} />
        <label className={`flex items-center gap-2 text-xs ${iso.halfLife <= BACKGROUND_MAX_HALF_LIFE ? 'text-slate-300' : 'text-slate-600'}`}>
          <input type="checkbox" checked={bgOn} disabled={iso.halfLife > BACKGROUND_MAX_HALF_LIFE} onChange={(e) => setBackground(e.target.checked)} className="accent-yellow-400" />
          Background radiation (25 counts per minute)
        </label>
        {iso.halfLife > BACKGROUND_MAX_HALF_LIFE && (
          <p className="-mt-2 text-[11px] leading-snug text-slate-500">Over this isotope’s half-life, real background would swamp a sample this small, so it is left out.</p>
        )}
        <button
          type="button"
          className={actionBtn}
          onClick={() => {
            if (sound) geiger.disable();
            else geiger.enable();
            setSound(!sound);
          }}
        >
          {sound ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          {sound ? 'Mute the Geiger Counter' : 'Hear the Geiger Counter'}
        </button>
      </>
    );
  } else if (scenario === 'chain' && chainId === 'u238') {
    const t = Math.pow(10, rt.logT);
    const N = evolveChain(spec, [1, ...new Array(14).fill(0)], t);
    const A = chainActivities(spec, N);
    const lam = spec.halfLives.map(decayConstant);
    let inEq = 0;
    for (let k = 1; k < 14; k++) if (Math.abs(A[k] / A[0] - 1) < 0.01) inEq++;
    const pbu = N[14] / N[0];
    const show = [1, 3, 4, 5, 6, 11, 13];
    const colors = ['#38bdf8', '#a78bfa', '#f472b6', '#fb7185', '#f59e0b', '#34d399', '#e2e8f0'];
    const yr = (x: number) => x / YEAR;
    plot = (
      <XYChart
        title="Activity of each member ÷ activity of ²³⁸U, starting from pure uranium: each one climbs to 1 (secular equilibrium) after a few of its own half-lives"
        xLabel="time since the rock formed (years)"
        yLabel="A / A(²³⁸U)"
        xLog
        yLog
        xRange={[1e-7, 4.468e9]}
        yRange={[1e-12, 3]}
        series={[
          ...show.map((k, i) => ({ label: spec.names[k], color: colors[i], points: seriesCurves.map((p) => ({ x: yr(p.t), y: Math.max(p.ratio[k], 1e-13) })) })),
          { label: '²⁰⁶Pb atoms ÷ ²³⁸U', color: 'rgba(148, 163, 184, 0.8)', dashed: true, points: seriesCurves.map((p) => ({ x: yr(p.t), y: Math.max(p.ratio[14], 1e-13) })) },
        ]}
        vLines={[{ value: yr(t), color: '#e2e8f0', label: 'now' }]}
        version={`u238|${Math.round(rt.logT * 20)}`}
        height={220}
      />
    );
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label="Time Since Sealing" {...splitText(fmtTime(t))} color="#e2e8f0" sublabel="the rock started as pure ²³⁸U" />
        <MetricCard label="Members in Equilibrium" value={`${inEq} of 13`} color="#34d399" sublabel="activity within 1 % of ²³⁸U’s" />
        <MetricCard label="²²⁶Ra Activity ÷ ²³⁸U" value={(A[5] / A[0]).toPrecision(3)} color="#fb7185" sublabel="1600-year radium waits for ²³⁰Th (75,000 y)" />
        <MetricCard label="²²²Rn Activity ÷ ²³⁸U" value={(A[6] / A[0]).toPrecision(3)} color="#f59e0b" sublabel="the radon gas seeping from uranium-rich ground" />
        <MetricCard label="²³⁴U Activity ÷ ²³⁸U" value={(A[3] / A[0]).toPrecision(3)} color="#a78bfa" sublabel={`slowest to settle: T½ = ${fmtTime(spec.halfLives[3])}`} />
        <MetricCard
          label="²⁰⁶Pb ÷ ²³⁸U Atoms"
          value={pbu > 1e-3 ? pbu.toPrecision(3) : pbu.toExponential(2)}
          color="#94a3b8"
          sublabel={pbu > 1e-6 ? `U–Pb clock ln(1 + Pb/U)/λ reads ${fmtTime(Math.log1p(pbu) / lam[0])}${t < 2e6 * YEAR ? ' (lags until the chain fills)' : ''}` : 'lead has barely started to build up'}
        />
      </div>
    );
    const jumps: [string, number][] = [
      ['1 day', 86400],
      ['1 year', YEAR],
      ['1,000 y', 1e3 * YEAR],
      ['1 million y', 1e6 * YEAR],
      ['4.5 billion y', 4.468e9 * YEAR],
    ];
    controls = (
      <>
        {chainPills()}
        <p className="text-[11px] leading-snug text-slate-500">
          Time runs on a log scale: half a decade per second at 1×. Equilibrium works its way down the chain: ²³⁴Th within months, radium and radon only after ²³⁰Th and ²³⁴U catch up, about a million years.
        </p>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Jump To</span>
          <div className="grid grid-cols-3 gap-1.5">
            {jumps.map(([lbl, tt]) => (
              <button key={lbl} type="button" className={pillBtn(Math.abs(rt.logT - Math.log10(tt)) < 0.01)} onClick={() => {
                  rt.logT = Math.log10(tt);
                  setTick((n) => n + 1);
                }}>
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </>
    );
  } else if (scenario === 'chain') {
    const [la, lb] = spec.halfLives.slice(0, 2).map(decayConstant);
    const feed = spec.feeds[0].find(([to]) => to === 1)?.[1] ?? 1;
    const A = chainActivities(spec, rt.N);
    const aA = A[0] / la;
    const aB = A[1] / la;
    const tPeak = la !== lb ? daughterPeakTime(la, lb) : 1 / la;
    const u = unitFor(W);
    const xMax = Math.max(W, rt.ct);
    const proj: { a: number; b: number; t: number }[] = [];
    if (rt.ct < xMax) {
      for (let k = 0; k <= 80; k++) {
        const tt = rt.ct + (k / 80) * (xMax - rt.ct);
        const A2 = chainActivities(spec, evolveChain(spec, rt.N, tt - rt.ct));
        proj.push({ t: tt, a: A2[0] / la, b: A2[1] / la });
      }
    }
    const eqRatio = la < lb ? (feed * lb) / (lb - la) : NaN;
    const regime = la < lb / 100 ? 'secular' : la < lb ? 'transient' : 'none';
    const yMax = Math.max(1.05, ...rt.history.map((p) => p.b), ...proj.map((p) => p.b)) * 1.08;
    plot = (
      <XYChart
        title={`Activities relative to the parent’s starting activity: the daughter grows in until ${regime === 'none' ? 'it outlives its parent' : 'it decays as fast as it is made'}${chainId === 'tc' ? '; each elution resets it' : ''}`}
        xLabel={`time (${u.label})`}
        yLabel="activity ÷ A₀(parent)"
        xRange={[0, xMax / u.seconds]}
        yRange={[0, yMax]}
        series={[
          { label: spec.names[0], color: '#facc15', points: rt.history.map((p) => ({ x: p.t / u.seconds, y: p.a })) },
          { label: spec.names[1], color: '#38bdf8', points: rt.history.map((p) => ({ x: p.t / u.seconds, y: p.b })) },
          { label: 'ahead (exact)', color: 'rgba(250, 204, 21, 0.45)', dashed: true, points: proj.map((p) => ({ x: p.t / u.seconds, y: p.a })) },
          { label: '', quiet: true, color: 'rgba(56, 189, 248, 0.45)', dashed: true, points: proj.map((p) => ({ x: p.t / u.seconds, y: p.b })) },
        ]}
        vLines={[
          ...(rt.elutions.length === 0 && regime !== 'secular' && tPeak < xMax ? [{ value: tPeak / u.seconds, color: 'rgba(56, 189, 248, 0.4)', label: 't_max' }] : []),
          { value: rt.ct / u.seconds, color: '#e2e8f0', label: 'now' },
        ]}
        version={`${tick}|${chainId}|${custom.ta}|${custom.tb}|${rt.elutions.length}`}
        height={210}
      />
    );
    const lastE = rt.elutions[rt.elutions.length - 1];
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label={`${spec.names[0]} Activity`} value={aA.toFixed(3)} color="#facc15" sublabel={`× starting activity · T½ = ${fmtTime(spec.halfLives[0])}`} />
        <MetricCard label={`${spec.names[1]} Activity`} value={aB.toFixed(3)} color="#38bdf8" sublabel={`T½ = ${fmtTime(spec.halfLives[1])}`} />
        <MetricCard
          label="Activity Ratio B ÷ A"
          value={aA > 0 ? (aB / aA).toFixed(3) : '—'}
          color="#34d399"
          sublabel={regime === 'none' ? 'no equilibrium: the ratio keeps growing' : `equilibrium ${feed < 1 ? `${feed}·` : ''}λ_B/(λ_B − λ_A) = ${eqRatio.toFixed(regime === 'secular' ? 5 : 3)}`}
        />
        <MetricCard label="Daughter Peak t_max" {...splitText(fmtTime(tPeak))} color="#a78bfa" sublabel="ln(λ_B/λ_A)/(λ_B − λ_A), from pure parent" />
        <MetricCard label="Atoms B per Atom A" value={rt.N[0] > 0 ? (rt.N[1] / rt.N[0]).toPrecision(3) : '—'} color="#f472b6" sublabel={regime === 'secular' ? 'same activity from far fewer atoms: N_B/N_A = λ_A/λ_B' : 'the count of nuclei, not their activity'} />
        {lastE ? (
          <MetricCard label="Last Elution Yield" value={lastE.b.toFixed(3)} color="#e2e8f0" sublabel={`daughter activity washed out at ${fmtTime(lastE.t)} (× starting parent activity)`} />
        ) : (
          <MetricCard label="Time" {...splitText(fmtTime(rt.ct))} color="#e2e8f0" sublabel={`${(rt.ct / spec.halfLives[1]).toFixed(1)} daughter half-lives · not separated yet`} />
        )}
      </div>
    );
    controls = (
      <>
        {chainPills()}
        <p className="text-[11px] leading-snug text-slate-500">
          {chainId === 'tc'
            ? 'A hospital technetium generator: ⁹⁹Mo (from a reactor) sits on an alumina column; saline washes out the ⁹⁹ᵐTc that has grown in. 87.5 % of ⁹⁹Mo decays feed ⁹⁹ᵐTc.'
            : chainId === 'sry'
              ? '⁹⁰Sr from fission decays to ⁹⁰Y, used in cancer therapy. The 28.8-year parent barely changes while the daughter grows in over two weeks.'
              : 'Set the two half-lives: parent much longer gives secular equilibrium, somewhat longer gives transient equilibrium, shorter gives none.'}
        </p>
        {chainId === 'custom' && (
          <>
            <ParameterSlider label="Parent Half-Life" value={Math.log10(custom.ta)} min={-1} max={3} step={0.01} format={() => fmtTime(custom.ta * HOUR)} onChange={(v) => setCustom((c) => ({ ...c, ta: Number(Math.pow(10, v).toPrecision(2)) }))} />
            <ParameterSlider label="Daughter Half-Life" value={Math.log10(custom.tb)} min={-1} max={3} step={0.01} format={() => fmtTime(custom.tb * HOUR)} onChange={(v) => setCustom((c) => ({ ...c, tb: Number(Math.pow(10, v).toPrecision(2)) }))} />
          </>
        )}
        <button
          type="button"
          className={actionBtn}
          onClick={() => {
            elute();
            setTick((n) => n + 1);
          }}
        >
          {chainId === 'tc' ? 'Elute: Milk the Generator' : 'Separate Out the Daughter'}
        </button>
        {chainId === 'tc' && (
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={autoElute}
              onChange={(e) => {
                // the first automatic milking comes 24 h after switching on, not in a burst of missed ones
                rt.nextElute = rt.ct + 24 * HOUR;
                setAutoElute(e.target.checked);
              }}
              className="accent-yellow-400"
            />
            Milk it every 24 hours, as a hospital does
          </label>
        )}
      </>
    );
  } else {
    const T = countH * HOUR;
    const bgRate = bgCpm / 60;
    const netRate = DATING_EFF * c14Activity(grams, age * YEAR);
    const reach = datingReach(grams, T, bgRate);
    const latest = measurements[0];
    const curve = Array.from({ length: 121 }, (_, k) => {
      const a = (k / 120) * 60;
      return { x: a, y: Math.pow(2, (-a * 1000) / 5700) };
    });
    const ok = measurements.filter((m) => m.minAge === null);
    plot = (
      <XYChart
        title="Fraction of ¹⁴C left against age (5,700-year half-life). Each run: measured fraction with its ±2σ age range; runs too faint to date give only a lower limit"
        xLabel="age (thousand years)"
        yLabel="¹⁴C left (fraction of living)"
        xRange={[0, 60]}
        yRange={[0, 1.08]}
        series={[
          { label: 'F = 2^(−t/5700 y)', color: 'rgba(148, 163, 184, 0.8)', dashed: true, points: curve },
          { label: 'runs (±2σ)', color: '#34d399', dots: true, points: ok.map((m) => ({ x: m.age / YEAR / 1000, y: m.fraction })) },
          ...ok.map((m) => ({
            label: '',
            quiet: true,
            color: 'rgba(52, 211, 153, 0.6)',
            width: 3,
            points: [
              { x: Math.max(0, m.age - 2 * m.ageSigma) / YEAR / 1000, y: m.fraction },
              { x: (m.age + 2 * m.ageSigma) / YEAR / 1000, y: m.fraction },
            ],
          })),
        ]}
        markers={measurements.filter((m) => m.minAge !== null).map((m) => ({ x: m.minAge! / YEAR / 1000, y: 0.04, color: '#fb7185', label: '≥' }))}
        vLines={[
          { value: reach / 1000, color: 'rgba(251, 113, 133, 0.5)', label: 'reach' },
          ...(hidden ? [] : [{ value: age / 1000, color: 'rgba(250, 204, 21, 0.6)', label: 'true age' }]),
        ]}
        version={`${measurements.length}|${age}|${hidden}|${grams}|${countH}|${bgCpm}`}
        height={210}
      />
    );
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard
          label="Expected Net Rate"
          value={hidden ? '?' : (netRate * 60).toPrecision(3)}
          unit={hidden ? '' : 'cpm'}
          color="#facc15"
          sublabel={`counts per minute from the sample, vs ${bgCpm} cpm background`}
        />
        <MetricCard label="Counts (Sample · Blank)" value={latest ? `${fmtCount(latest.G)} · ${fmtCount(latest.B)}` : '—'} color="#38bdf8" sublabel={latest ? `in ${fmtTime(latest.T)} each` : 'press Count'} />
        <MetricCard
          label="¹⁴C Left F = A/A₀"
          value={latest ? latest.fraction.toFixed(4) : '—'}
          color="#a78bfa"
          sublabel={latest ? `± ${(latest.sigma / (DATING_EFF * C14.modernActivity * latest.grams)).toFixed(4)} (Poisson)` : 'net rate ÷ living carbon’s'}
        />
        <MetricCard
          label="Age (T½ = 5,700 y)"
          value={latest ? (latest.minAge !== null ? `> ${Math.round(latest.minAge / YEAR).toLocaleString('en-US')}` : Math.round(latest.age / YEAR).toLocaleString('en-US')) : '—'}
          unit={latest ? 'y' : ''}
          color="#34d399"
          sublabel={latest ? (latest.minAge !== null ? 'signal under 2σ: only a lower limit' : `± ${Math.round(latest.ageSigma / YEAR).toLocaleString('en-US')} y (1σ)`) : 't = −ln(F)/λ'}
        />
        <MetricCard
          label="Conventional ¹⁴C Age"
          value={latest && latest.minAge === null ? Math.round(latest.conventionalAge / YEAR).toLocaleString('en-US') : '—'}
          unit={latest && latest.minAge === null ? 'BP' : ''}
          color="#f59e0b"
          sublabel="−8033·ln F: Libby’s half-life, as labs report before calibration"
        />
        <MetricCard label="Reach of This Setup" value={Math.round(reach).toLocaleString('en-US')} unit="y" color="#fb7185" sublabel="age where the signal falls to 2σ: more carbon or time pushes it out slowly" />
      </div>
    );
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Sample</span>
          <div className="grid grid-cols-2 gap-1.5">
            {DATING_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  rt.run = null;
                  setDatingId(p.id);
                  setGrams(p.grams);
                  setMeasurements([]);
                  if (p.id === 'mystery') {
                    setAge(Math.round(1000 + Math.random() * 44_000));
                    setHidden(true);
                  } else {
                    setAge(p.age);
                    setHidden(false);
                  }
                }}
                className={pillBtn(datingId === p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        {hidden ? (
          <button type="button" className={actionBtn} onClick={() => setHidden(false)}>
            Reveal the True Age
          </button>
        ) : (
          <ParameterSlider
            label="True Age"
            value={age}
            min={0}
            max={60_000}
            step={100}
            precision={0}
            format={(v) => `${v.toLocaleString('en-US')} y`}
            onChange={(v) => {
              setAge(v);
              rt.run = null;
              setDatingId('custom');
            }}
          />
        )}
        <ParameterSlider label="Carbon in the Sample" value={Math.log10(grams)} min={-1} max={1.3} step={0.01} format={() => `${grams < 1 ? grams.toFixed(2) : grams.toFixed(1)} g`} onChange={(v) => setGrams(Number(Math.pow(10, v).toPrecision(2)))} />
        <ParameterSlider label="Counting Time" value={Math.log10(countH)} min={Math.log10(1 / 6)} max={Math.log10(168)} step={0.01} format={() => fmtTime(countH * HOUR)} hint="the blank (background) is counted for the same time" onChange={(v) => setCountH(Number(Math.pow(10, v).toPrecision(2)))} />
        <ParameterSlider label="Background" value={Math.log10(bgCpm)} min={-1} max={1} step={0.01} format={() => `${bgCpm} cpm`} hint="cosmic rays and the counter itself; shielding brings it down" onChange={(v) => setBgCpm(Number(Math.pow(10, v).toPrecision(2)))} />
        <button
          type="button"
          className={actionBtn}
          disabled={!!rt.run}
          onClick={() => {
            const muG = (DATING_EFF * c14Activity(grams, age * YEAR) + bgRate) * T;
            rt.run = { start: rt.datingClock, T, G: samplePoisson(muG, Math.random), B: samplePoisson(bgRate * T, Math.random), shown: 0, grams };
            setRunning(true);
          }}
        >
          Count the Sample and a Blank
        </button>
        {measurements.length > 0 && (
          <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-800 bg-[#080d18] p-2 font-mono text-[11px] tabular-nums text-slate-400">
            <div className="grid grid-cols-3 gap-1 text-slate-500">
              <span>time · mass</span>
              <span>F</span>
              <span>age (y)</span>
            </div>
            {measurements.map((m, k) => (
              <div key={k} className="grid grid-cols-3 gap-1">
                <span>
                  {fmtTime(m.T, 2)} · {m.grams} g
                </span>
                <span>{m.fraction.toFixed(4)}</span>
                <span>{m.minAge !== null ? `> ${Math.round(m.minAge / YEAR).toLocaleString('en-US')}` : `${Math.round(m.age / YEAR).toLocaleString('en-US')} ± ${Math.round(m.ageSigma / YEAR)}`}</span>
              </div>
            ))}
          </div>
        )}
      </>
    );
  }

  function chainPills() {
    return (
      <div className="space-y-1.5">
        <span className="text-xs font-medium text-slate-300">Chain</span>
        <div className="grid grid-cols-2 gap-1.5">
          {CHAIN_LABELS.map(([id, text]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setChainId(id);
                setRunning(true);
              }}
              className={pillBtn(chainId === id)}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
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
        stepRef.current(1 / 30);
        setTick((n) => n + 1);
      }}
      onReset={() => {
        if (scenario === 'halflife') newSample();
        else if (scenario === 'chain') resetChain();
        else {
          rt.run = null;
          setMeasurements([]);
        }
        setRunning(true);
        setTick((n) => n + 1);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['halflife', 'Half-Life'],
              ['chain', 'Decay Chains'],
              ['dating', 'Radiocarbon Dating'],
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
      canvas={<canvas ref={canvasRef} className="h-[500px] w-full select-none sm:h-[540px]" />}
      belowCanvas={plot}
      metrics={metrics}
      controls={controls}
    />
  );
}
