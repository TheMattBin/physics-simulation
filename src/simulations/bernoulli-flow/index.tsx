import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LabShell } from '../../components/LabShell';
import { MetricCard } from '../../components/MetricCard';
import { useShared, useSharedObject } from '../../components/share';
import { bool, num, oneOf, orNone } from '../../engine/share';
import { ParameterSlider } from '../../components/ParameterSlider';
import { syncCanvasSize } from '../../engine/math';
import type { SimulationEntry } from '../../engine/types';
import { XYChart as Chart, type ChartSeries } from '../../components/XYChart';
import { drawMeterScene, drawTankScene, drawViscousScene } from './draw';
import {
  FLUIDS,
  G,
  METER_PIPE_LENGTH,
  ORIFICE_COEFFS,
  RE_LAMINAR_MAX,
  RE_TURBULENT_MIN,
  RHO_WATER,
  ROUGHNESS,
  TANK_HEIGHT,
  colebrook,
  holeDischarge,
  jetRange,
  pipeFlow,
  profileShape,
  siphonState,
  singleHoleLevel,
  solveMeter,
  stepTank,
  type FlowModel,
  type FluidId,
  type MeterKind,
  type MeterParams,
  type OrificeType,
  type RoughnessId,
  type SiphonParams,
  type TankParams,
} from './physics';

type Scenario = 'meter' | 'tank' | 'viscous';
type TankMode = 'holes' | 'siphon';

const FLOW_MODEL = oneOf<FlowModel>(['ideal', 'real']);
const METER_PARTICLES = 320;
const DYE_MAX = 3200;
const THREE_HOLES = [0.25, 0.55, 0.85];

interface MeterState {
  kind: MeterKind;
  model: FlowModel;
  qLs: number;
  d1mm: number;
  beta: number;
  p1kPa: number;
  rise: number;
}

const METER_DEFAULT: MeterState = { kind: 'venturi', model: 'real', qLs: 10, d1mm: 100, beta: 0.5, p1kPa: 30, rise: 0 };

const METER_PRESETS: { id: string; label: string; s: Partial<MeterState> }[] = [
  { id: 'venturi', label: 'Venturi Meter', s: { ...METER_DEFAULT } },
  { id: 'ideal', label: 'Ideal Bernoulli', s: { ...METER_DEFAULT, model: 'ideal' } },
  { id: 'orifice', label: 'Orifice Plate', s: { ...METER_DEFAULT, kind: 'orifice' } },
  { id: 'cavitation', label: 'Cavitating Throat', s: { ...METER_DEFAULT, qLs: 33, beta: 0.5 } },
  { id: 'uphill', label: 'Uphill Pipe (1.5 m)', s: { ...METER_DEFAULT, rise: 1.5, model: 'ideal' } },
];

interface TankState {
  mode: TankMode;
  h0: number;
  DT: number;
  dmm: number;
  orifice: OrificeType;
  layout: 'one' | 'three';
  holeZ: number;
  stand: number;
  zCrest: number;
  zOut: number;
  tubeMm: number;
  sModel: FlowModel;
}

const TANK_DEFAULT: TankState = {
  mode: 'holes',
  h0: 1.1,
  DT: 0.5,
  dmm: 12,
  orifice: 'ideal',
  layout: 'three',
  holeZ: 0.05,
  stand: 0,
  zCrest: 1.6,
  zOut: -0.8,
  tubeMm: 12,
  sModel: 'real',
};

const TANK_PRESETS: { id: string; label: string; s: Partial<TankState> }[] = [
  { id: 'three', label: 'Three Jets (on the floor)', s: { ...TANK_DEFAULT } },
  { id: 'stand', label: 'Three Jets on a Stand', s: { ...TANK_DEFAULT, stand: 0.8 } },
  { id: 'torricelli', label: 'Draining Through One Hole', s: { ...TANK_DEFAULT, layout: 'one', holeZ: 0.05, orifice: 'sharp', stand: 0.6, h0: 1.0 } },
  { id: 'siphon', label: 'Siphon', s: { ...TANK_DEFAULT, mode: 'siphon', h0: 1.0, zCrest: 1.6 } },
  { id: 'siphon-high', label: 'Siphon over 9 m', s: { ...TANK_DEFAULT, mode: 'siphon', h0: 1.0, zCrest: 9.2, sModel: 'ideal' } },
];

interface ViscState {
  fluid: FluidId;
  dmm: number;
  V: number;
  rough: RoughnessId;
}

const VISC_DEFAULT: ViscState = { fluid: 'water', dmm: 25, V: 0.05, rough: 'drawn' };

const VISC_PRESETS: { id: string; label: string; s: ViscState }[] = [
  { id: 'rey-lam', label: 'Reynolds: Laminar Dye', s: { fluid: 'water', dmm: 25, V: 0.05, rough: 'drawn' } },
  { id: 'rey-turb', label: 'Reynolds: Turbulent Dye', s: { fluid: 'water', dmm: 25, V: 0.3, rough: 'drawn' } },
  { id: 'hose', label: 'Garden Hose', s: { fluid: 'water', dmm: 16, V: 2, rough: 'drawn' } },
  { id: 'aorta', label: 'Aorta (mean flow)', s: { fluid: 'blood', dmm: 25, V: 0.2, rough: 'smooth' } },
  { id: 'straw', label: 'Glycerol in a Straw', s: { fluid: 'glycerin', dmm: 6, V: 0.05, rough: 'smooth' } },
  { id: 'duct', label: 'Air Duct', s: { fluid: 'air', dmm: 300, V: 5, rough: 'galvanized' } },
];

function toMeterParams(s: MeterState): MeterParams {
  const D1 = s.d1mm / 1000;
  return { kind: s.kind, model: s.model, Q: s.qLs / 1000, D1, D2: D1 * s.beta, p1: s.p1kPa * 1000, rise: s.rise };
}

function toTankParams(s: TankState): TankParams {
  return {
    DT: s.DT,
    d: s.dmm / 1000,
    orifice: s.orifice,
    holes: s.layout === 'three' ? THREE_HOLES : [s.holeZ],
    stand: s.stand,
  };
}

function toSiphonParams(s: TankState): SiphonParams {
  return { DT: s.DT, d: s.tubeMm / 1000, zIn: 0.05, zCrest: Math.max(s.zCrest, s.h0 + 0.05), zOut: s.zOut, model: s.sModel };
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec)) return '∞';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function gauss(): number {
  const u = Math.max(1e-12, Math.random());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}

/** Advance tank water level over dt, returning exact elapsed time up to drain completion. */
function stepDrainInterval(
  mode: TankMode,
  tp: TankParams,
  sp: SiphonParams,
  h: number,
  dt: number,
): { h: number; dtUsed: number; done: boolean } {
  if (mode === 'holes') {
    const lowest = Math.min(...tp.holes);
    if (h <= lowest + 1e-12) return { h, dtUsed: 0, done: true };
    const singleActive = tp.holes.every((z) => z <= lowest || h <= z);
    if (singleActive) {
      const exact = singleHoleLevel(tp, h, lowest, dt);
      const dtUsed = Math.min(dt, exact.tDrain);
      return { h: exact.h, dtUsed, done: exact.tDrain <= dt };
    }
    const hn = stepTank(tp, h, dt);
    return { h: hn, dtUsed: dt, done: hn <= lowest + 1e-12 };
  }
  if (h <= sp.zIn + 1e-12) return { h, dtUsed: 0, done: true };
  const st = siphonState(sp, h);
  if (st.q <= 0) return { h, dtUsed: 0, done: true };
  const AT = (Math.PI * tp.DT * tp.DT) / 4;
  const hm = Math.max(sp.zIn, h - 0.5 * dt * (st.q / AT));
  const rate = siphonState(sp, hm).q / AT;
  if (rate <= 0) return { h, dtUsed: 0, done: true };
  const dh = dt * rate;
  if (h - dh <= sp.zIn) {
    const dtUsed = (h - sp.zIn) / rate;
    return { h: sp.zIn, dtUsed, done: true };
  }
  return { h: h - dh, dtUsed: dt, done: false };
}

/** Predicted level history h(t) from the start of a drain (RK4 / exact tail / siphon integration). */
function predictLevel(mode: TankMode, tp: TankParams, sp: SiphonParams, h0: number): { t: number; h: number }[] {
  const pts: { t: number; h: number }[] = [{ t: 0, h: h0 }];
  let h = h0;
  let t = 0;
  const AT = (Math.PI * tp.DT * tp.DT) / 4;
  // Pick a step from the initial rate so the whole drain takes a few hundred samples
  const rate0 =
    mode === 'holes'
      ? tp.holes.reduce((q, z) => q + holeDischarge(tp, h0, z).q, 0) / AT
      : h0 > sp.zIn
        ? siphonState(sp, h0).q / AT
        : 0;
  if (rate0 <= 0) return pts;
  const dt = Math.max(0.05, (h0 / rate0) / 180);
  for (let i = 0; i < 6000; i++) {
    const step = stepDrainInterval(mode, tp, sp, h, dt);
    if (step.dtUsed <= 0) break;
    h = step.h;
    t += step.dtUsed;
    pts.push({ t, h });
    if (step.done) break;
  }
  return pts;
}

export function BernoulliFlowLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useShared<Scenario>('scenario', 'meter', oneOf(['meter', 'tank', 'viscous']));
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [tick, setTick] = useState(0);

  const [meter, setMeter] = useSharedObject<MeterState>(
    METER_DEFAULT,
    {
      kind: oneOf(['venturi', 'orifice']),
      model: FLOW_MODEL,
      qLs: num(1, 40),
      d1mm: num(50, 150),
      beta: num(0.3, 0.75),
      p1kPa: num(0, 150),
      rise: num(-1, 2),
    },
    'meter',
  );
  const [meterPreset, setMeterPreset] = useShared('meterPreset', 'venturi', orNone(oneOf(METER_PRESETS.map((p) => p.id))));
  const [showPitot, setShowPitot] = useShared('pitot', true, bool);

  const [tank, setTank] = useSharedObject<TankState>(
    TANK_DEFAULT,
    {
      mode: oneOf(['holes', 'siphon']),
      h0: num(0.3, TANK_HEIGHT),
      DT: num(0.2, 1),
      dmm: num(4, 30),
      orifice: oneOf(['sharp', 'rounded', 'ideal']),
      layout: oneOf(['one', 'three']),
      holeZ: num(0.02, 1.1),
      stand: num(0, 1.5),
      zCrest: num(1.3, 12),
      zOut: num(-2, -0.1),
      tubeMm: num(5, 40),
      sModel: FLOW_MODEL,
    },
    'tank',
  );
  const [tankPreset, setTankPreset] = useShared('tankPreset', 'three', orNone(oneOf(TANK_PRESETS.map((p) => p.id))));
  const [timeLapse, setTimeLapse] = useShared('lapse', 10, num(1, 200, { int: true }));

  const [visc, setVisc] = useSharedObject<ViscState>(
    VISC_DEFAULT,
    {
      fluid: oneOf(['water', 'air', 'blood', 'olive-oil', 'glycerin']),
      // The log sliders' 10^0 … 10^2.5 mm and 10^−3 … 10^1 m/s
      dmm: num(1, 10 ** 2.5),
      V: num(0.001, 10),
      rough: oneOf(['smooth', 'drawn', 'steel', 'galvanized', 'cast-iron', 'concrete']),
    },
    'visc',
  );
  const [viscPreset, setViscPreset] = useShared('viscPreset', 'rey-lam', orNone(oneOf(VISC_PRESETS.map((p) => p.id))));

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const timeLapseRef = useRef(timeLapse);
  timeLapseRef.current = timeLapse;

  // ---------------- Derived physics ----------------
  const meterParams = useMemo(() => toMeterParams(meter), [meter]);
  const meterRes = useMemo(() => solveMeter(meterParams), [meterParams]);
  const tankParams = useMemo(() => toTankParams(tank), [tank]);
  const siphonParams = useMemo(() => toSiphonParams(tank), [tank]);
  const viscParams = useMemo(() => ({ fluid: visc.fluid, D: visc.dmm / 1000, V: visc.V, roughness: visc.rough }), [visc]);
  const viscRes = useMemo(() => pipeFlow(viscParams), [viscParams]);
  const prediction = useMemo(
    () => predictLevel(tank.mode, tankParams, siphonParams, tank.h0),
    [tank.mode, tankParams, siphonParams, tank.h0],
  );

  // ---------------- Runtime state mutated by the animation loop ----------------
  const [runtime] = useState(() => {
    const particles = new Float32Array(2 * METER_PARTICLES);
    for (let i = 0; i < METER_PARTICLES; i++) {
      particles[2 * i] = Math.random() * METER_PIPE_LENGTH;
      particles[2 * i + 1] = (Math.random() * 2 - 1) * 0.92;
    }
    return {
      time: 0,
      particles,
      tankH: tank.h0,
      tankT: 0,
      tankHistory: [{ t: 0, h: tank.h0 }] as { t: number; h: number }[],
      dye: new Float32Array(2 * DYE_MAX),
      dyeTurb: new Uint8Array(DYE_MAX),
      dyeCount: 0,
      puffUntil: 0,
      nextPuffCheck: 0,
    };
  });

  const resetTank = useCallback(
    (h0: number) => {
      runtime.tankH = h0;
      runtime.tankT = 0;
      runtime.tankHistory = [{ t: 0, h: h0 }];
      setTick((n) => n + 1);
    },
    [runtime],
  );

  // Live refs for the loop
  const liveRef = useRef({ scenario, meterRes, meterParams, tankParams, siphonParams, tank, viscRes, viscParams, showPitot });
  liveRef.current = { scenario, meterRes, meterParams, tankParams, siphonParams, tank, viscRes, viscParams, showPitot };

  const advance = useCallback(
    (dt: number) => {
      const L = liveRef.current;
      runtime.time += dt;
      if (L.scenario === 'meter') {
        const pr = L.meterRes.profile;
        const n = pr.x.length;
        // Slow motion: the inlet flow is shown at 0.22 m/s; continuity sets every other speed
        const k = L.meterRes.v1 > 0 ? 0.22 / L.meterRes.v1 : 0;
        const P = runtime.particles;
        for (let i = 0; i < METER_PARTICLES; i++) {
          const x = P[2 * i];
          const j = Math.max(0, Math.min(n - 1, Math.round((x / METER_PIPE_LENGTH) * (n - 1))));
          let xn = x + Math.min(3, pr.v[j] * k) * dt;
          if (xn > METER_PIPE_LENGTH) {
            xn -= METER_PIPE_LENGTH;
            P[2 * i + 1] = (Math.random() * 2 - 1) * 0.92;
          }
          P[2 * i] = xn;
        }
      } else if (L.scenario === 'tank') {
        const simDt = dt * timeLapseRef.current;
        const steps = Math.max(1, Math.ceil(simDt / 0.25));
        const subDt = simDt / steps;
        let dtAccum = 0;
        let finished = false;
        for (let s = 0; s < steps; s++) {
          const res = stepDrainInterval(L.tank.mode, L.tankParams, L.siphonParams, runtime.tankH, subDt);
          runtime.tankH = res.h;
          dtAccum += res.dtUsed;
          if (res.done) {
            finished = true;
            break;
          }
        }
        if (dtAccum > 0) {
          runtime.tankT += dtAccum;
          const last = runtime.tankHistory[runtime.tankHistory.length - 1];
          if (finished || runtime.tankT - last.t >= Math.max(0.5, simDt * 0.5)) {
            runtime.tankHistory.push({ t: runtime.tankT, h: runtime.tankH });
          }
        }
      } else {
        // Dye: carried by the mean profile; turbulent parcels also random-walk across the pipe
        const res = L.viscRes;
        const uMaxTurb = ((res.n + 1) * (2 * res.n + 1)) / (2 * res.n * res.n);
        const vis = 0.22; // pipe lengths per second at the centre line
        const turbStrength = 0.75;
        // Transitional flow: turbulent puffs appear intermittently, more often as Re rises
        if (runtime.time > runtime.nextPuffCheck) {
          runtime.nextPuffCheck = runtime.time + 0.5;
          const gamma = res.regime === 'transitional' ? (res.Re - RE_LAMINAR_MAX) / (RE_TURBULENT_MIN - RE_LAMINAR_MAX) : 0;
          if (Math.random() < gamma) runtime.puffUntil = runtime.time + 0.4 + 0.8 * Math.random();
        }
        const turbulentNow = res.regime === 'turbulent' || runtime.time < runtime.puffUntil;
        const D = runtime.dye;
        const T = runtime.dyeTurb;
        const emit = Math.min(DYE_MAX - runtime.dyeCount, Math.round(260 * dt) + 1);
        for (let e = 0; e < emit; e++) {
          const k = runtime.dyeCount++;
          D[2 * k] = Math.random() * vis * dt;
          D[2 * k + 1] = (Math.random() - 0.5) * 0.03;
          T[k] = turbulentNow ? 1 : 0;
        }
        let w = 0;
        const sq = Math.sqrt(dt);
        for (let k = 0; k < runtime.dyeCount; k++) {
          let x = D[2 * k];
          let r = D[2 * k + 1];
          const shape = res.regime === 'transitional' && !T[k] ? 'laminar' : res.regime;
          const u = (profileShape(shape, res.n, r) / (shape === 'laminar' ? 2 : uMaxTurb)) * vis;
          x += u * dt;
          if (T[k]) {
            r += turbStrength * sq * gauss();
            x += 0.04 * sq * gauss();
            if (r > 0.98) r = 1.96 - r;
            if (r < -0.98) r = -1.96 - r;
            r = Math.max(-0.98, Math.min(0.98, r));
          } else {
            r = Math.max(-0.98, Math.min(0.98, r + 0.004 * sq * gauss()));
          }
          if (x < 1) {
            D[2 * w] = x;
            D[2 * w + 1] = r;
            T[w] = T[k];
            w++;
          }
        }
        runtime.dyeCount = w;
      }
    },
    [runtime],
  );

  const drawRef = useRef<() => void>(() => {});
  drawRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = syncCanvasSize(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    if (scenario === 'meter') {
      drawMeterScene(ctx, width, height, { params: meterParams, res: meterRes, particles: runtime.particles, showPitot, time: runtime.time });
    } else if (scenario === 'tank') {
      const range0 = Math.max(
        0.5,
        ...tankParams.holes.map((z) => jetRange(holeDischarge(tankParams, tank.h0, z).v, tankParams.stand + z)),
      );
      drawTankScene(ctx, width, height, {
        mode: tank.mode,
        tank: tankParams,
        siphon: siphonParams,
        h: runtime.tankH,
        h0: tank.h0,
        sState: tank.mode === 'siphon' ? siphonState(siphonParams, runtime.tankH) : null,
        time: runtime.time,
        viewRange: range0,
      });
    } else {
      drawViscousScene(ctx, width, height, { params: viscParams, res: viscRes, dye: runtime.dye, dyeCount: runtime.dyeCount });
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

  // Changing the tank set-up restarts the drain from the new initial level
  useEffect(() => {
    resetTank(tank.h0);
  }, [tank, resetTank]);

  // Clear the dye when the flow changes
  useEffect(() => {
    runtime.dyeCount = 0;
  }, [visc, runtime]);

  const updateMeter = (patch: Partial<MeterState>) => {
    setMeter((m) => ({ ...m, ...patch }));
    setMeterPreset(null);
  };
  const updateTank = (patch: Partial<TankState>) => {
    setTank((s) => ({ ...s, ...patch }));
    setTankPreset(null);
  };
  const updateVisc = (patch: Partial<ViscState>) => {
    setVisc((s) => ({ ...s, ...patch }));
    setViscPreset(null);
  };

  const pillBtn = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active
        ? 'border-violet-500/45 bg-violet-500/15 text-violet-200'
        : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
    }`;
  const selectCls =
    'w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 text-xs text-slate-200 focus:border-violet-500/50 focus:outline-none';

  // ---------------- Telemetry ----------------
  const mr = meterRes;
  const h = runtime.tankH;
  const activeHoles = tankParams.holes.filter((z) => z < h);
  const lowest = activeHoles.length ? Math.min(...activeHoles) : null;
  const vLow = lowest !== null ? holeDischarge(tankParams, h, lowest).v : 0;
  const qHoles = tankParams.holes.reduce((s, z) => s + holeDischarge(tankParams, h, z).q, 0);
  const sNow = tank.mode === 'siphon' ? siphonState(siphonParams, h) : null;
  const predictedEnd = prediction[prediction.length - 1];
  const remaining =
    tank.mode === 'holes' && tankParams.holes.length === 1
      ? Math.max(0, singleHoleLevel(tankParams, tank.h0, tankParams.holes[0], 0).tDrain - runtime.tankT)
      : Math.max(0, predictedEnd.t - runtime.tankT);
  const ranges = tankParams.holes.map((z) => ({ z, r: jetRange(holeDischarge(tankParams, h, z).v, tankParams.stand + z) }));
  const best = ranges.reduce((a, b) => (b.r > a.r ? b : a), ranges[0]);

  // ---------------- Plot ----------------
  let plot: ReactNode;
  if (scenario === 'meter') {
    const pr = mr.profile;
    const pts = (arr: number[]) => pr.x.map((x, i) => ({ x, y: arr[i] })).filter((_, i) => i % 3 === 0);
    const lo = Math.min(...pr.hgl, ...pr.z);
    const hi = Math.max(...pr.egl, ...pr.z);
    const pad = Math.max(0.2, 0.1 * (hi - lo));
    plot = (
      <Chart
        title="Head along the pipe: EGL − HGL is the velocity head v²/2g; the EGL only falls where energy is lost"
        xLabel="distance along the pipe (m)"
        yLabel="head (m of water)"
        xRange={[0, METER_PIPE_LENGTH]}
        yRange={[lo - pad, hi + pad]}
        series={[
          { label: 'energy line p/ρg + v²/2g + z', color: '#f59e0b', points: pts(pr.egl) },
          { label: 'hydraulic grade p/ρg + z', color: '#38bdf8', points: pts(pr.hgl) },
          { label: 'pipe centre line z', color: '#64748b', points: pts(pr.z), dashed: true },
        ]}
        vLines={[
          { value: mr.taps[0], color: '#94a3b8', label: 'tap 1' },
          { value: mr.taps[1], color: '#94a3b8', label: 'tap 2' },
        ]}
        version={JSON.stringify(meter)}
      />
    );
  } else if (scenario === 'tank') {
    const tMax = Math.max(predictedEnd.t, 1);
    const useMin = tMax > 180;
    const sc = useMin ? 1 / 60 : 1;
    plot = (
      <Chart
        title={
          tank.mode === 'holes'
            ? 'Water level h(t): √(h − z) falls linearly for one hole, so the tank slows as it empties'
            : 'Water level h(t) while the siphon runs: the flow slows as the head h − z_out shrinks'
        }
        xLabel={useMin ? 'time (min)' : 'time (s)'}
        yLabel="level h (m)"
        xRange={[0, tMax * sc * 1.03]}
        yRange={[0, Math.max(0.2, tank.h0 * 1.05)]}
        series={[
          { label: 'predicted', color: '#64748b', points: prediction.map((p) => ({ x: p.t * sc, y: p.h })), dashed: true },
          { label: 'simulated', color: '#38bdf8', points: runtime.tankHistory.map((p) => ({ x: p.t * sc, y: p.h })) },
        ]}
        markers={[{ x: runtime.tankT * sc, y: h, color: '#38bdf8' }]}
        version={`${tick}|${JSON.stringify(tank)}`}
      />
    );
  } else {
    const reGrid = (lo: number, hi: number, n = 80) => Array.from({ length: n + 1 }, (_, i) => lo * Math.pow(hi / lo, i / n));
    const curves: ChartSeries[] = [
      { label: 'laminar 64/Re', color: '#34d399', points: reGrid(100, RE_LAMINAR_MAX).map((re) => ({ x: re, y: 64 / re })) },
      { label: 'laminar (extrap.)', color: '#34d399', points: reGrid(RE_LAMINAR_MAX, RE_TURBULENT_MIN, 10).map((re) => ({ x: re, y: 64 / re })), dashed: true, quiet: true },
    ];
    for (const rr of [0, 1e-5, 1e-4, 1e-3, 5e-3, 0.02, 0.05]) {
      curves.push({
        label: rr === 0 ? 'Colebrook, smooth' : `ε/D = ${rr}`,
        color: rr === 0 ? '#38bdf8' : 'rgba(148, 163, 184, 0.55)',
        points: reGrid(RE_TURBULENT_MIN, 1e8).map((re) => ({ x: re, y: colebrook(re, rr) })),
        width: rr === 0 ? 1.8 : 1,
        quiet: rr !== 0 && rr !== 1e-3,
      });
    }
    const relR = viscRes.relRough;
    if (relR > 0) {
      curves.push({
        label: `this pipe ε/D = ${relR.toExponential(1)}`,
        color: '#f472b6',
        points: reGrid(RE_TURBULENT_MIN, 1e8).map((re) => ({ x: re, y: colebrook(re, relR) })),
        dashed: true,
      });
    }
    plot = (
      <Chart
        title="Moody chart: friction factor f vs Reynolds number (laminar line, then Colebrook curves for each roughness)"
        xLabel="Reynolds number Re"
        yLabel="Darcy friction factor f"
        xRange={[100, 1e8]}
        yRange={[0.006, 0.8]}
        xLog
        yLog
        series={curves}
        vLines={[
          { value: RE_LAMINAR_MAX, color: 'rgba(245, 158, 11, 0.6)', label: '2300' },
          { value: RE_TURBULENT_MIN, color: 'rgba(245, 158, 11, 0.6)', label: '4000' },
        ]}
        markers={[
          viscRes.Re >= 100
            ? { x: Math.min(1e8, viscRes.Re), y: viscRes.f, color: '#ffffff', label: 'this flow' }
            : { x: 100, y: 0.64, color: '#ffffff', label: `← Re = ${viscRes.Re.toPrecision(2)}, f = ${viscRes.f.toPrecision(3)} (off chart)` },
        ]}
        height={230}
        version={JSON.stringify(visc)}
      />
    );
  }

  // ---------------- Metrics ----------------
  let metrics: ReactNode;
  if (scenario === 'meter') {
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        {mr.cavitating && (
          <div className="col-span-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] leading-relaxed text-rose-200">
            <span className="font-semibold text-rose-300">Cavitation choking:</span> throat pressure reached water’s vapour pressure (
            <span className="font-mono">2.34 kPa</span> abs, <span className="font-mono">−99.0 kPa</span> gauge), capping delivered flow at{' '}
            <span className="font-mono">Q_max = {(mr.qActual * 1000).toFixed(1)} L/s</span>
            {mr.choked ? (
              <>
                {' '}
                (demanded <span className="font-mono">{meter.qLs.toFixed(1)} L/s</span>)
              </>
            ) : null}
            . Raise <span className="font-mono">p₁</span> or widen <span className="font-mono">β</span> to pass more flow.
          </div>
        )}
        <MetricCard
          label="Speed v₁ → throat"
          value={`${mr.v1.toFixed(2)} → ${mr.vThroat.toFixed(2)}`}
          unit="m/s"
          color="#38bdf8"
          sublabel={
            mr.choked
              ? `choked at Q_actual = ${(mr.qActual * 1000).toFixed(1)} L/s (set ${meter.qLs.toFixed(1)} L/s) · β = ${mr.beta.toFixed(2)}`
              : `continuity A₁v₁ = A₂v₂ · β = ${mr.beta.toFixed(2)}${meter.kind === 'orifice' ? ' (jet at vena contracta)' : ''}`
          }
        />
        <MetricCard
          label="Meter Reading Δp"
          value={(mr.dpMeter / 1000).toFixed(2)}
          unit="kPa"
          color="#a78bfa"
          sublabel={`Δh = ${(mr.dpMeter / (RHO_WATER * G)).toFixed(3)} m · with C = 1 you would infer ${(mr.qIdealFromDp * 1000).toFixed(2)} L/s`}
        />
        <MetricCard
          label="Lowest Pressure (abs)"
          value={(mr.minPressureAbs / 1000).toFixed(mr.cavitating ? 2 : 1)}
          unit={mr.cavitating ? 'kPa (choked)' : 'kPa'}
          color="#fb7185"
          sublabel={
            mr.cavitating
              ? `vapour pressure (2.34 kPa) · choked at Q_max ≈ ${(mr.qCavitation * 1000).toFixed(1)} L/s`
              : Number.isFinite(mr.qCavitation)
                ? `cavitates above Q ≈ ${(mr.qCavitation * 1000).toFixed(1)} L/s · throat σ = ${mr.sigma.toFixed(2)}`
                : `throat σ = ${mr.sigma.toFixed(2)}`
          }
        />
        <MetricCard
          label="Permanent Loss"
          value={(mr.permanentLoss / 1000).toFixed(2)}
          unit="kPa"
          color="#f59e0b"
          sublabel={`${mr.dpMeter > 0 ? ((100 * mr.permanentLoss) / mr.dpMeter).toFixed(0) : 0} % of Δp · pipe Re = ${Math.round(mr.Re1).toLocaleString('en-US')}`}
        />
      </div>
    );
  } else if (scenario === 'tank') {
    const siphonFlowSublabel = !sNow
      ? ''
      : sNow.broken
        ? 'vapour-locked (no flow)'
        : h <= siphonParams.zIn + 1e-6
          ? 'drained to inlet'
          : h <= siphonParams.zOut + 1e-6
            ? 'outlet ≥ surface (no flow)'
            : `empties to the inlet in ${fmtTime(remaining)}`;
    metrics =
      tank.mode === 'holes' ? (
        <div className="grid grid-cols-2 gap-2.5">
          <MetricCard label="Water Level h" value={h.toFixed(3)} unit="m" color="#38bdf8" sublabel={`t = ${fmtTime(runtime.tankT)} (×${timeLapse} time-lapse)`} />
          <MetricCard
            label="Efflux Speed (lowest)"
            value={vLow.toFixed(2)}
            unit="m/s"
            color="#a78bfa"
            sublabel={lowest !== null ? `Torricelli √(2g·${(h - lowest).toFixed(2)} m) = ${Math.sqrt(2 * G * (h - lowest)).toFixed(2)} · C_v = ${ORIFICE_COEFFS[tank.orifice].Cv}` : 'drained to the hole'}
          />
          <MetricCard
            label="Outflow Q"
            value={(qHoles * 1000).toFixed(3)}
            unit="L/s"
            color="#34d399"
            sublabel={`C_d = C_v·C_c = ${(ORIFICE_COEFFS[tank.orifice].Cv * ORIFICE_COEFFS[tank.orifice].Cc).toFixed(2)} · ${activeHoles.length === 0 ? 'drained to hole' : `drains in ${fmtTime(remaining)}`}`}
          />
          <MetricCard
            label="Farthest Jet"
            value={best ? best.r.toFixed(3) : '0'}
            unit="m"
            color="#f472b6"
            sublabel={best ? `from the hole at z = ${best.z.toFixed(2)} m (stand ${tank.stand.toFixed(2)} m)` : ''}
          />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          <MetricCard label="Water Level h" value={h.toFixed(3)} unit="m" color="#38bdf8" sublabel={`t = ${fmtTime(runtime.tankT)} (×${timeLapse} time-lapse)`} />
          <MetricCard
            label="Tube Speed v"
            value={sNow ? sNow.v.toFixed(2) : '0'}
            unit="m/s"
            color="#a78bfa"
            sublabel={`ideal √(2gΔz) = ${Math.sqrt(2 * G * Math.max(0, h - siphonParams.zOut)).toFixed(2)}${sNow && sNow.kTotal > 0 ? ` · losses ΣK = ${sNow.kTotal.toFixed(1)}` : ''}`}
          />
          <MetricCard
            label="Crest Pressure (abs)"
            value={sNow ? (sNow.pCrest / 1000).toFixed(1) : '—'}
            unit="kPa"
            color="#fb7185"
            sublabel={
              sNow
                ? sNow.broken
                  ? 'below vapour pressure: siphon broken'
                  : h <= siphonParams.zIn + 1e-6
                    ? 'air entered inlet: tube at p_atm'
                    : `crest limit ${sNow.maxCrest.toFixed(2)} m above the floor`
                : ''
            }
          />
          <MetricCard label="Flow Q" value={sNow ? (sNow.q * 1000).toFixed(3) : '0'} unit="L/s" color="#34d399" sublabel={siphonFlowSublabel} />
        </div>
      );
  } else {
    const fl = FLUIDS[visc.fluid];
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard
          label="Reynolds Number"
          value={viscRes.Re < 100 ? viscRes.Re.toFixed(2) : Math.round(viscRes.Re).toLocaleString('en-US')}
          color={viscRes.regime === 'laminar' ? '#34d399' : viscRes.regime === 'transitional' ? '#f59e0b' : '#fb7185'}
          sublabel={`${viscRes.regime} · ν = ${((fl.mu / fl.rho) * 1e6).toPrecision(3)} mm²/s`}
        />
        <MetricCard
          label="Friction Factor f"
          value={viscRes.f.toFixed(4)}
          color="#a78bfa"
          sublabel={viscRes.regime === 'laminar' ? '64/Re (Hagen–Poiseuille)' : viscRes.regime === 'turbulent' ? 'Colebrook–White' : `between ${viscRes.fLaminar.toFixed(3)} and ${viscRes.fTurbulent.toFixed(3)}`}
        />
        <MetricCard
          label="Pressure Drop"
          value={viscRes.dpdx >= 1000 ? (viscRes.dpdx / 1000).toFixed(2) : viscRes.dpdx.toPrecision(3)}
          unit={viscRes.dpdx >= 1000 ? 'kPa/m' : 'Pa/m'}
          color="#fb7185"
          sublabel={`τ_wall = fρV²/8 = ${viscRes.tauW.toPrecision(3)} Pa`}
        />
        <MetricCard
          label="Centre-line Speed"
          value={(viscRes.uMaxOverV * visc.V).toPrecision(3)}
          unit="m/s"
          color="#38bdf8"
          sublabel={`u_max = ${viscRes.uMaxOverV.toFixed(2)} V · develops over ${viscRes.entranceLength < 1 ? `${(viscRes.entranceLength * 100).toFixed(1)} cm` : `${viscRes.entranceLength.toFixed(1)} m`}`}
        />
      </div>
    );
  }

  // ---------------- Controls ----------------
  let controls: ReactNode;
  if (scenario === 'meter') {
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Presets</span>
          <div className="grid grid-cols-2 gap-1.5">
            {METER_PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                onClick={() => {
                  setMeter({ ...METER_DEFAULT, ...pr.s });
                  setMeterPreset(pr.id);
                }}
                className={pillBtn(meterPreset === pr.id)}
              >
                {pr.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => updateMeter({ kind: 'venturi' })} className={pillBtn(meter.kind === 'venturi')}>
            Venturi Tube
          </button>
          <button type="button" onClick={() => updateMeter({ kind: 'orifice' })} className={pillBtn(meter.kind === 'orifice')}>
            Orifice Plate
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => updateMeter({ model: 'ideal' })} className={pillBtn(meter.model === 'ideal')}>
            Ideal (Bernoulli)
          </button>
          <button type="button" onClick={() => updateMeter({ model: 'real' })} className={pillBtn(meter.model === 'real')}>
            Real (friction + losses)
          </button>
        </div>
        <ParameterSlider
          label="Flow Rate Q"
          value={meter.qLs}
          min={1}
          max={40}
          step={0.5}
          unit=" L/s"
          precision={1}
          hint={
            mr.choked
              ? `Choked by cavitation: actual delivered flow is ${(mr.qActual * 1000).toFixed(1)} L/s.`
              : undefined
          }
          onChange={(v) => updateMeter({ qLs: v })}
        />
        <ParameterSlider label="Pipe Diameter D₁" value={meter.d1mm} min={50} max={150} step={5} unit=" mm" precision={0} onChange={(v) => updateMeter({ d1mm: v })} />
        <ParameterSlider
          label="Diameter Ratio β = D₂/D₁"
          value={meter.beta}
          min={0.3}
          max={0.75}
          step={0.01}
          precision={2}
          hint={`Throat / bore D₂ = ${(meter.d1mm * meter.beta).toFixed(1)} mm (ISO 5167 range 0.3–0.75).`}
          onChange={(v) => updateMeter({ beta: v })}
        />
        <ParameterSlider label="Inlet Gauge Pressure p₁" value={meter.p1kPa} min={0} max={150} step={1} unit=" kPa" precision={0} onChange={(v) => updateMeter({ p1kPa: v })} />
        <ParameterSlider label="Pipe Rise (outlet above inlet)" value={meter.rise} min={-1} max={2} step={0.1} unit=" m" precision={1} onChange={(v) => updateMeter({ rise: v })} />
        <button type="button" onClick={() => setShowPitot((s) => !s)} className={pillBtn(showPitot)}>
          Pitot Tubes (total head): {showPitot ? 'ON' : 'OFF'}
        </button>
      </>
    );
  } else if (scenario === 'tank') {
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Presets</span>
          <div className="grid grid-cols-2 gap-1.5">
            {TANK_PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                onClick={() => {
                  setTank({ ...TANK_DEFAULT, ...pr.s });
                  setTankPreset(pr.id);
                }}
                className={pillBtn(tankPreset === pr.id)}
              >
                {pr.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => updateTank({ mode: 'holes' })} className={pillBtn(tank.mode === 'holes')}>
            Holes (Torricelli)
          </button>
          <button type="button" onClick={() => updateTank({ mode: 'siphon' })} className={pillBtn(tank.mode === 'siphon')}>
            Siphon
          </button>
        </div>
        <ParameterSlider label="Initial Water Level h₀" value={tank.h0} min={0.3} max={TANK_HEIGHT} step={0.05} unit=" m" precision={2} onChange={(v) => updateTank({ h0: v })} />
        <ParameterSlider label="Tank Diameter" value={tank.DT} min={0.2} max={1} step={0.05} unit=" m" precision={2} onChange={(v) => updateTank({ DT: v })} />
        {tank.mode === 'holes' ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => updateTank({ layout: 'three' })} className={pillBtn(tank.layout === 'three')}>
                Three Holes
              </button>
              <button type="button" onClick={() => updateTank({ layout: 'one' })} className={pillBtn(tank.layout === 'one')}>
                One Hole
              </button>
            </div>
            {tank.layout === 'one' && (
              <ParameterSlider label="Hole Height z" value={tank.holeZ} min={0.02} max={1.1} step={0.01} unit=" m" precision={2} onChange={(v) => updateTank({ holeZ: v })} />
            )}
            <ParameterSlider label="Hole Diameter d" value={tank.dmm} min={4} max={30} step={1} unit=" mm" precision={0} onChange={(v) => updateTank({ dmm: v })} />
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-300">Hole Type</span>
              <select className={selectCls} value={tank.orifice} onChange={(e) => updateTank({ orifice: e.target.value as OrificeType })}>
                {(Object.keys(ORIFICE_COEFFS) as OrificeType[]).map((k) => (
                  <option key={k} value={k}>
                    {ORIFICE_COEFFS[k].label} (C_v {ORIFICE_COEFFS[k].Cv}, C_c {ORIFICE_COEFFS[k].Cc})
                  </option>
                ))}
              </select>
            </label>
            <ParameterSlider label="Stand Height" value={tank.stand} min={0} max={1.5} step={0.05} unit=" m" precision={2} onChange={(v) => updateTank({ stand: v })} />
          </>
        ) : (
          <>
            <ParameterSlider
              label="Crest Height (above floor)"
              value={tank.zCrest}
              min={1.3}
              max={12}
              step={0.1}
              unit=" m"
              precision={1}
              hint="Above ≈ 10 m the crest pressure would fall below the vapour pressure of water."
              onChange={(v) => updateTank({ zCrest: v })}
            />
            <ParameterSlider label="Outlet Below the Floor" value={-tank.zOut} min={0.1} max={2} step={0.05} unit=" m" precision={2} onChange={(v) => updateTank({ zOut: -v })} />
            <ParameterSlider label="Tube Diameter" value={tank.tubeMm} min={5} max={40} step={1} unit=" mm" precision={0} onChange={(v) => updateTank({ tubeMm: v })} />
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => updateTank({ sModel: 'ideal' })} className={pillBtn(tank.sModel === 'ideal')}>
                Ideal (no losses)
              </button>
              <button type="button" onClick={() => updateTank({ sModel: 'real' })} className={pillBtn(tank.sModel === 'real')}>
                Real (friction + bends)
              </button>
            </div>
          </>
        )}
        <ParameterSlider label="Time-Lapse" value={timeLapse} min={1} max={200} step={1} unit="×" precision={0} onChange={setTimeLapse} />
      </>
    );
  } else {
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Presets</span>
          <div className="grid grid-cols-2 gap-1.5">
            {VISC_PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                onClick={() => {
                  setVisc(pr.s);
                  setViscPreset(pr.id);
                }}
                className={pillBtn(viscPreset === pr.id)}
              >
                {pr.label}
              </button>
            ))}
          </div>
        </div>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-300">Fluid</span>
          <select className={selectCls} value={visc.fluid} onChange={(e) => updateVisc({ fluid: e.target.value as FluidId })}>
            {(Object.keys(FLUIDS) as FluidId[]).map((k) => (
              <option key={k} value={k}>
                {FLUIDS[k].name} · μ = {FLUIDS[k].mu.toPrecision(3)} Pa·s
              </option>
            ))}
          </select>
        </label>
        <ParameterSlider
          label="Pipe Diameter D (log)"
          value={Math.log10(visc.dmm)}
          min={0}
          max={2.5}
          step={0.01}
          precision={2}
          hint={`D = ${visc.dmm < 10 ? visc.dmm.toFixed(2) : visc.dmm.toFixed(0)} mm`}
          onChange={(v) => updateVisc({ dmm: Math.round(Math.pow(10, v) * 100) / 100 })}
        />
        <ParameterSlider
          label="Mean Velocity V (log)"
          value={Math.log10(visc.V)}
          min={-3}
          max={1}
          step={0.01}
          precision={2}
          hint={`V = ${visc.V.toPrecision(3)} m/s · Q = ${(viscRes.Q * 1000).toPrecision(3)} L/s`}
          onChange={(v) => updateVisc({ V: Math.round(Math.pow(10, v) * 10000) / 10000 })}
        />
        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-300">Wall Roughness ε</span>
          <select className={selectCls} value={visc.rough} onChange={(e) => updateVisc({ rough: e.target.value as RoughnessId })}>
            {(Object.keys(ROUGHNESS) as RoughnessId[]).map((k) => (
              <option key={k} value={k}>
                {ROUGHNESS[k].name} ({ROUGHNESS[k].eps === 0 ? '0' : `${(ROUGHNESS[k].eps * 1e6).toPrecision(2)} μm`})
              </option>
            ))}
          </select>
        </label>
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
        if (scenario === 'meter') {
          setMeter(METER_DEFAULT);
          setMeterPreset('venturi');
        } else if (scenario === 'tank') resetTank(tank.h0);
        else runtime.dyeCount = 0;
        setRunning(true);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['meter', 'Venturi & Orifice Meters'],
              ['tank', 'Draining Tank & Siphon'],
              ['viscous', 'Viscous Pipe Flow'],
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
