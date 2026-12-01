import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { LabShell } from '../../components/LabShell';
import { LivePlot } from '../../components/LivePlot';
import { MetricCard } from '../../components/MetricCard';
import { useShared, useSharedObject } from '../../components/share';
import { bool, num, oneOf } from '../../engine/share';
import { ParameterSlider } from '../../components/ParameterSlider';
import { XYChart, type XYMarker, type XYSeries } from '../../components/XYChart';
import { clamp, syncCanvasSize } from '../../engine/math';
import { RingBuffer } from '../../engine/ringBuffer';
import type { SimulationEntry } from '../../engine/types';
import { COLORS, drawClutch, drawGyro, drawRace, drawSkater } from './draw';
import {
  G,
  ROLLING_BODIES,
  analyzeGyro,
  createClutchState,
  createGyroState,
  engageClutch,
  createRollingStates,
  evaluateSkater,
  gyroEffectivePotential,
  gyroEnergy,
  gyroInertias,
  gyroLabVectors,
  gyroNutation,
  predictClutch,
  rollingBodyEnergy,
  skaterInertia,
  solveRollingDynamics,
  stepClutch,
  stepGyro,
  stepRollingBody,
  stepSkater,
  type ClutchParams,
  type ClutchState,
  type GyroLaunchMode,
  type GyroParams,
  type GyroState,
  type RollingBodyState,
  type RollingParams,
  type SkaterParams,
  type SkaterState,
} from './physics';

type Scenario = 'race' | 'skater' | 'clutch' | 'gyro';
type V3 = [number, number, number];

const PLOT_CAP = 420;
const DEG = 180 / Math.PI;
const SKATER_TRAIL = 240;
const GYRO_TRAIL = 1500;
const R_MIN = 0.15;
const R_MAX = 1.0;

const RACE_DEFAULT: RollingParams = { angleDeg: 15, muS: 0.6, muK: 0.4, rampLength: 6, mass: 2, radius: 0.15 };
const SKATER_DEFAULT: SkaterParams = { baseInertia: 1.0, armMass: 2.0, initialRadius: 0.8, initialOmega: 2.0 };
const CLUTCH_DEFAULT: ClutchParams = { I1: 0.8, I2: 0.8, omega1Init: 20, omega2Init: 0, frictionTorque: 2 };
const GYRO_DEFAULT: GyroParams = {
  mass: 0.8,
  rotorRadius: 0.12,
  pivotLength: 0.18,
  spinOmega: 80,
  tiltDeg: 55,
  launchMode: 'rest',
};
const CAMERA_DEFAULT = { az: -0.95, el: 0.38 };

const CLUTCH_PRESETS: { id: string; label: string; p: ClutchParams }[] = [
  { id: 'drop', label: 'Drop a still disk', p: CLUTCH_DEFAULT },
  { id: 'counter', label: 'Equal & opposite', p: { I1: 0.8, I2: 0.8, omega1Init: 15, omega2Init: -15, frictionTorque: 2 } },
  { id: 'catchup', label: 'Same way, faster', p: { I1: 1.2, I2: 0.4, omega1Init: 10, omega2Init: 25, frictionTorque: 2 } },
  { id: 'light', label: 'Light onto heavy', p: { I1: 2.0, I2: 0.2, omega1Init: 20, omega2Init: 0, frictionTorque: 2 } },
];

const LAUNCHES: { id: GyroLaunchMode; label: string; hint: string }[] = [
  { id: 'rest', label: 'Let go (cusps)', hint: 'released at rest: the axis dips and stops at the top of each nutation' },
  { id: 'looping', label: 'Push back (loops)', hint: 'nudged against the precession: the axis loops backwards' },
  { id: 'wavy', label: 'Push forward (waves)', hint: 'nudged with the precession, but slower than steady: wavy path' },
  { id: 'steady', label: 'Steady precession', hint: 'launched at the exact steady rate: no nutation at all' },
];

function fmt(x: number, digits = 2): string {
  if (!Number.isFinite(x)) return '∞';
  return x.toFixed(digits);
}

export function RotationalDynamicsLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useShared<Scenario>('scenario', 'race', oneOf(['race', 'skater', 'clutch', 'gyro']));
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [, setTick] = useState(0);

  // The reset effects below rebuild each scenario's runtime from these on mount
  const [race, setRace] = useSharedObject<RollingParams>(
    RACE_DEFAULT,
    {
      angleDeg: num(5, 65),
      muS: num(0, 1.2),
      // Its slider stops at μs; the solver clamps μk ≤ μs too
      muK: num(0, 1.2),
      rampLength: num(1, 10),
      mass: num(0.2, 20),
      radius: num(0.03, 0.5),
    },
    'race',
  );
  const [focus, setFocus] = useShared('focus', 1, num(0, ROLLING_BODIES.length - 1, { int: true }));
  const [skater, setSkater] = useSharedObject<SkaterParams>(
    SKATER_DEFAULT,
    { baseInertia: num(0.2, 4), armMass: num(0.2, 5), initialRadius: num(R_MIN, R_MAX), initialOmega: num(0.5, 6) },
    'skater',
  );
  // Where the arms are heading: live state, which resetting the skater returns to r₀ (not shared)
  const [rTarget, setRTarget] = useState(skater.initialRadius);
  const [radialSpeed, setRadialSpeed] = useShared('armSpeed', 0.4, num(0.05, 1));
  const [clutch, setClutch] = useSharedObject<ClutchParams>(
    CLUTCH_DEFAULT,
    {
      I1: num(0.1, 2),
      I2: num(0.1, 2),
      omega1Init: num(-30, 30),
      omega2Init: num(-30, 30),
      frictionTorque: num(0.2, 10),
    },
    'clutch',
  );
  const [gyro, setGyro] = useSharedObject<GyroParams>(
    GYRO_DEFAULT,
    {
      mass: num(0.1, 2),
      rotorRadius: num(0.05, 0.2),
      pivotLength: num(0.05, 0.3),
      spinOmega: num(20, 400),
      tiltDeg: num(10, 130),
      launchMode: oneOf(['rest', 'steady', 'looping', 'wavy']),
    },
    'gyro',
  );
  const [showVectors, setShowVectors] = useShared('vectors', true, bool);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  const raceDyns = useMemo(() => ROLLING_BODIES.map((b) => solveRollingDynamics(b, race)), [race]);
  const gyroInert = useMemo(() => gyroInertias(gyro), [gyro]);
  const gyroInfo = useMemo(() => analyzeGyro(gyro), [gyro]);
  const clutchPred = useMemo(() => predictClutch(clutch), [clutch]);

  const [rt] = useState(() => ({
    race: { t: 0, states: createRollingStates() as RollingBodyState[] },
    sk: {
      state: { r: SKATER_DEFAULT.initialRadius, angle: 0 } as SkaterState,
      trails: [[], []] as [number, number][][],
      t: 0,
    },
    cl: createClutchState(CLUTCH_DEFAULT, false) as ClutchState,
    gy: {
      state: createGyroState(GYRO_DEFAULT) as GyroState,
      trail: [] as V3[],
      psiVis: 0,
      nut: gyroNutation(createGyroState(GYRO_DEFAULT), gyroInertias(GYRO_DEFAULT)),
      E0: gyroEnergy(createGyroState(GYRO_DEFAULT), gyroInertias(GYRO_DEFAULT)).effectiveTotal,
    },
    cam: { ...CAMERA_DEFAULT, drag: null as null | { x: number; y: number; az: number; el: number } },
  }));
  const [buffers] = useState(() => ({
    race: ROLLING_BODIES.map(() => new RingBuffer<number>(PLOT_CAP)),
    raceT: new RingBuffer<number>(PLOT_CAP),
    skT: new RingBuffer<number>(PLOT_CAP),
    skW: new RingBuffer<number>(PLOT_CAP),
    skI: new RingBuffer<number>(PLOT_CAP),
    skL: new RingBuffer<number>(PLOT_CAP),
    w1: new RingBuffer<number>(PLOT_CAP),
    w2: new RingBuffer<number>(PLOT_CAP),
    wf: new RingBuffer<number>(PLOT_CAP),
    clT: new RingBuffer<number>(PLOT_CAP),
    theta: new RingBuffer<number>(PLOT_CAP),
    phiDot: new RingBuffer<number>(PLOT_CAP),
    gyT: new RingBuffer<number>(PLOT_CAP),
  }));

  const live = useRef({ scenario, race, raceDyns, skater, rTarget, radialSpeed, clutch, clutchPred, gyro, gyroInert, showVectors });
  live.current = { scenario, race, raceDyns, skater, rTarget, radialSpeed, clutch, clutchPred, gyro, gyroInert, showVectors };

  // ---------------- Resets ----------------
  const resetRace = useCallback(() => {
    rt.race = { t: 0, states: createRollingStates() };
    buffers.race.forEach((b) => b.clear());
    buffers.raceT.clear();
    setTick((n) => n + 1);
  }, [rt, buffers]);

  const resetSkater = useCallback(() => {
    const p = live.current.skater;
    rt.sk = { state: { r: p.initialRadius, angle: 0 }, trails: [[], []], t: 0 };
    setRTarget(p.initialRadius);
    live.current.rTarget = p.initialRadius;
    buffers.skT.clear();
    buffers.skW.clear();
    buffers.skI.clear();
    buffers.skL.clear();
    setTick((n) => n + 1);
  }, [rt, buffers]);

  const resetClutch = useCallback(() => {
    rt.cl = createClutchState(live.current.clutch, false);
    buffers.clT.clear();
    buffers.w1.clear();
    buffers.w2.clear();
    buffers.wf.clear();
    setTick((n) => n + 1);
  }, [rt, buffers]);

  const resetGyro = useCallback(() => {
    const p = live.current.gyro;
    const inert = gyroInertias(p);
    const st = createGyroState(p);
    rt.gy = { state: st, trail: [], psiVis: 0, nut: gyroNutation(st, inert), E0: gyroEnergy(st, inert).effectiveTotal };
    buffers.gyT.clear();
    buffers.theta.clear();
    buffers.phiDot.clear();
    setTick((n) => n + 1);
  }, [rt, buffers]);

  useEffect(() => resetRace(), [race, resetRace]);
  useEffect(() => resetSkater(), [skater, resetSkater]);
  useEffect(() => resetClutch(), [clutch, resetClutch]);
  useEffect(() => resetGyro(), [gyro, resetGyro]);

  // ---------------- Physics advance ----------------
  const advance = useCallback(
    (dt: number) => {
      const L = live.current;
      if (L.scenario === 'race') {
        const r = rt.race;
        if (r.states.every((s) => s.finished)) return;
        const t0 = r.t;
        r.states = r.states.map((s, i) => stepRollingBody(s, L.raceDyns[i], L.race, t0, dt));
        r.t += dt;
        if (r.states.every((s) => s.finished)) r.t = Math.max(...r.states.map((s) => s.finishTime ?? 0));
        buffers.raceT.push(r.t);
        r.states.forEach((s, i) => buffers.race[i].push(s.v));
      } else if (L.scenario === 'skater') {
        const sk = rt.sk;
        sk.state = stepSkater(sk.state, L.skater, L.rTarget, L.radialSpeed, dt);
        const { r, angle } = sk.state;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        sk.trails[0].push([r * c, r * s]);
        sk.trails[1].push([-r * c, -r * s]);
        for (const tr of sk.trails) if (tr.length > SKATER_TRAIL) tr.shift();
        const ev = evaluateSkater(L.skater, r);
        sk.t += dt;
        buffers.skT.push(sk.t);
        buffers.skW.push(ev.omega / L.skater.initialOmega);
        buffers.skI.push(ev.inertia / skaterInertia(L.skater, L.skater.initialRadius));
        buffers.skL.push(ev.angularMomentum / (skaterInertia(L.skater, L.skater.initialRadius) * L.skater.initialOmega));
      } else if (L.scenario === 'clutch') {
        rt.cl = stepClutch(rt.cl, L.clutch, dt);
        buffers.clT.push(rt.cl.t);
        buffers.w1.push(rt.cl.omega1);
        buffers.w2.push(rt.cl.omega2);
        buffers.wf.push(L.clutchPred.omegaFinal);
      } else {
        const g = rt.gy;
        g.state = stepGyro(g.state, L.gyro, dt);
        const st = g.state;
        const l = L.gyro.pivotLength;
        g.trail.push([l * Math.sin(st.theta) * Math.cos(st.phi), l * Math.sin(st.theta) * Math.sin(st.phi), l * Math.cos(st.theta)]);
        if (g.trail.length > GYRO_TRAIL) g.trail.splice(0, g.trail.length - GYRO_TRAIL);
        const phiDot = gyroLabVectors(st, L.gyroInert, l).phiDot;
        // Display spin: true rate ψ̇ = L3/I3 − φ̇ cos θ, but at most 9 rad/s so the spokes stay readable
        const psiDot = st.L3 / L.gyroInert.I3 - phiDot * Math.cos(st.theta);
        g.psiVis += Math.sign(psiDot) * Math.min(Math.abs(psiDot), 9) * dt;
        buffers.gyT.push(st.t);
        buffers.theta.push(st.theta * DEG);
        buffers.phiDot.push(phiDot);
      }
    },
    [rt, buffers],
  );

  // ---------------- Drawing ----------------
  const drawRef = useRef<() => void>(() => {});
  drawRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = syncCanvasSize(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    if (scenario === 'race') {
      drawRace(ctx, width, height, { params: race, states: rt.race.states, dyns: raceDyns, t: rt.race.t, focus });
    } else if (scenario === 'skater') {
      const ev = evaluateSkater(skater, rt.sk.state.r);
      const I0 = skaterInertia(skater, skater.initialRadius);
      const ratioMax = Math.max(1.5, skaterInertia(skater, R_MAX) / skaterInertia(skater, R_MIN), I0 / skaterInertia(skater, R_MIN));
      drawSkater(ctx, width, height, {
        r: rt.sk.state.r,
        angle: rt.sk.state.angle,
        omega: ev.omega,
        massEach: skater.armMass,
        trails: rt.sk.trails,
        forceEach: ev.centrifugalForceEach,
        L: ev.angularMomentum,
        ratioMax,
        gauges: [
          { label: 'I  moment of inertia', sub: 'I = I₀ + 2 m r²', ratio: ev.inertia / I0, text: `${fmt(ev.inertia / I0)}×`, color: '#94a3b8' },
          { label: 'ω  angular velocity', sub: 'ω = L / I', ratio: ev.omega / skater.initialOmega, text: `${fmt(ev.omega / skater.initialOmega)}×`, color: COLORS.trans },
          { label: 'L  angular momentum', sub: 'no external torque: constant', ratio: 1, text: '1.00×', color: COLORS.L },
          { label: 'K  rotational energy', sub: 'K = ½Lω: rises exactly as ω does', ratio: ev.kineticEnergy / ev.initialKineticEnergy, text: `${fmt(ev.kineticEnergy / ev.initialKineticEnergy)}×`, color: COLORS.energy },
        ],
      });
    } else if (scenario === 'clutch') {
      const c = rt.cl;
      const Lscale = Math.max(1e-9, Math.abs(clutch.I1 * clutch.omega1Init) + Math.abs(clutch.I2 * clutch.omega2Init));
      drawClutch(ctx, width, height, {
        I1: clutch.I1,
        I2: clutch.I2,
        phi1: c.phi1,
        phi2: c.phi2,
        omega1: c.omega1,
        omega2: c.omega2,
        engaged: c.engaged,
        locked: c.locked,
        heat: c.heatDissipated,
        K: 0.5 * clutch.I1 * c.omega1 * c.omega1 + 0.5 * clutch.I2 * c.omega2 * c.omega2,
        K0: clutchPred.initialK,
        L1: clutch.I1 * c.omega1,
        L2: clutch.I2 * c.omega2,
        Lscale,
        slipPower: c.engaged && !c.locked ? Math.max(0.05, clutch.frictionTorque) * Math.abs(c.omega1 - c.omega2) : 0,
        slipPowerMax: Math.max(0.05, clutch.frictionTorque) * Math.abs(clutch.omega1Init - clutch.omega2Init),
      });
    } else {
      const g = rt.gy;
      drawGyro(ctx, width, height, {
        state: g.state,
        inertias: gyroInert,
        pivotLength: gyro.pivotLength,
        rotorRadius: gyro.rotorRadius,
        az: rt.cam.az,
        el: rt.cam.el,
        trail: g.trail,
        psiVis: g.psiVis,
        showVectors,
        band: g.nut,
        spinRpm: (gyro.spinOmega * 60) / (2 * Math.PI),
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

  // ---------------- Camera orbit (gyroscope) ----------------
  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (scenario !== 'gyro') return;
    rt.cam.drag = { x: e.clientX, y: e.clientY, az: rt.cam.az, el: rt.cam.el };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.style.cursor = 'grabbing';
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = rt.cam.drag;
    if (!d) return;
    rt.cam.az = d.az - (e.clientX - d.x) * 0.008;
    rt.cam.el = clamp(d.el + (e.clientY - d.y) * 0.006, -0.15, 1.35);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    rt.cam.drag = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    e.currentTarget.style.cursor = scenario === 'gyro' ? 'grab' : 'default';
  };

  const pillBtn = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active
        ? 'border-sky-500/45 bg-sky-500/15 text-sky-200'
        : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
    }`;

  // ---------------- Telemetry, plots, controls ----------------
  let metrics: ReactNode;
  let below: ReactNode;
  let controls: ReactNode;

  if (scenario === 'race') {
    const states = rt.race.states;
    const fd = raceDyns[focus];
    const fs = states[focus];
    const E0 = Math.max(0.05, race.mass) * G * race.rampLength * Math.sin((race.angleDeg * Math.PI) / 180);
    let worstDrift = 0;
    states.forEach((s, i) => {
      const e = rollingBodyEnergy(s, ROLLING_BODIES[i], race);
      worstDrift = Math.max(worstDrift, Math.abs(e.total - E0) / E0);
    });
    const finished = states
      .map((s, i) => ({ i, t: s.finishTime }))
      .filter((x): x is { i: number; t: number } => x.t !== null)
      .sort((a, b) => a.t - b.t);
    const slip = fs && focus !== 0 ? fs.v - Math.max(0.02, race.radius) * fs.omega : null;
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard
          label="Winner"
          value={finished.length ? ROLLING_BODIES[finished[0].i].shortLabel : '…'}
          color="#f59e0b"
          sublabel={finished.length ? `${fmt(finished[0].t, 3)} s` : 'racing'}
        />
        <MetricCard
          label={`${ROLLING_BODIES[focus].shortLabel}: acceleration`}
          value={fmt(fd.accel, 3)}
          unit="m/s²"
          color={COLORS.trans}
          sublabel={fd.slipping ? 'slipping: g(sin θ − μk cos θ)' : focus === 0 ? 'g sin θ (no rotation)' : `g sin θ / (1 + ${fmt(fd.spec.beta, 3)})`}
        />
        <MetricCard
          label="Grip needed (μs)"
          value={fmt(fd.muSRequired, 3)}
          color={fd.slipping ? '#fbbf24' : COLORS.work}
          sublabel={focus === 0 ? 'frictionless block' : `${fd.slipping ? 'more than' : 'within'} μs = ${fmt(race.muS)} · slips above ${fmt(fd.criticalAngleDeg, 1)}°`}
        />
        <MetricCard
          label="Friction force"
          value={fmt(fd.frictionForce, 2)}
          unit="N"
          color={COLORS.torque}
          sublabel={`${fmt((100 * fd.frictionForce) / (Math.max(0.05, race.mass) * G), 1)} % of mg, pointing up the slope`}
        />
        <MetricCard
          label="Rotational share of K"
          value={fmt(100 * fd.rotEnergyFraction, 1)}
          unit="%"
          color={COLORS.rot}
          sublabel={fd.slipping ? `slipping: below the rolling β/(1+β) = ${fmt((100 * fd.spec.beta) / (1 + fd.spec.beta), 1)} %` : 'β / (1 + β) when rolling'}
        />
        <MetricCard
          label="Slip speed v − Rω"
          value={slip === null ? 'n/a' : fmt(slip, 3)}
          unit={slip === null ? undefined : 'm/s'}
          color={fd.slipping ? '#fbbf24' : '#64748b'}
          sublabel={`energy book-keeping error ${worstDrift.toExponential(1)}`}
        />
      </div>
    );

    const sinT = Math.sin((race.angleDeg * Math.PI) / 180);
    const curve = Array.from({ length: 101 }, (_, k) => {
      const beta = k / 100;
      const dyn = solveRollingDynamics({ ...ROLLING_BODIES[1], beta }, race);
      return { x: beta, y: dyn.finishTime };
    });
    const tMaxChart = Math.max(...curve.map((p) => p.y), ...raceDyns.map((d) => d.finishTime)) * 1.08;
    const markers: XYMarker[] = finished.map(({ i, t }) => ({ x: ROLLING_BODIES[i].beta, y: t, color: ROLLING_BODIES[i].color }));
    const timeSeries: XYSeries[] = [
      { label: 'theory', color: '#94a3b8', points: curve },
      {
        label: 'rolling, no slip',
        color: 'rgba(148, 163, 184, 0.35)',
        points: curve.map((p) => ({ x: p.x, y: Math.sqrt((2 * race.rampLength * (1 + p.x)) / (G * sinT)) })),
        dashed: true,
        width: 1,
        quiet: true,
      },
    ];

    below = (
      <div className="space-y-4">
        <div className="overflow-x-auto rounded-xl border border-slate-800/90 bg-[#0b101d]">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="border-b border-slate-800 font-mono text-[10.5px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2">Body (click to inspect)</th>
                <th className="px-2 py-2 text-right">β = I/mR²</th>
                <th className="px-2 py-2 text-right">a (m/s²)</th>
                <th className="px-2 py-2 text-right">μs needed</th>
                <th className="px-2 py-2 text-right">Predicted</th>
                <th className="px-2 py-2 text-right">Finished</th>
                <th className="px-3 py-2">Energy now</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {ROLLING_BODIES.map((b, i) => {
                const s = states[i];
                const d = raceDyns[i];
                const e = rollingBodyEnergy(s, b, race);
                const pct = (x: number) => `${clamp((100 * x) / E0, 0, 100)}%`;
                return (
                  <tr
                    key={b.id}
                    onClick={() => setFocus(i)}
                    className={`cursor-pointer border-b border-slate-800/60 last:border-0 ${i === focus ? 'bg-slate-800/40' : 'hover:bg-slate-800/20'}`}
                  >
                    <td className="whitespace-nowrap px-3 py-1.5 font-sans font-medium" style={{ color: b.color }}>
                      {b.label}
                    </td>
                    <td className="px-2 py-1.5 text-right text-slate-300">{fmt(b.beta, 3)}</td>
                    <td className="px-2 py-1.5 text-right text-slate-300">{fmt(d.accel, 3)}</td>
                    <td className={`px-2 py-1.5 text-right ${d.slipping ? 'text-amber-300' : 'text-slate-300'}`}>
                      {i === 0 ? 'none' : fmt(d.muSRequired, 3)}
                      {d.slipping ? ' slips' : ''}
                    </td>
                    <td className="px-2 py-1.5 text-right text-slate-400">{fmt(d.finishTime, 3)} s</td>
                    <td className="px-2 py-1.5 text-right text-slate-100">{s.finishTime !== null ? `${fmt(s.finishTime, 3)} s` : '…'}</td>
                    <td className="px-3 py-1.5">
                      <div className="flex h-2.5 w-full min-w-[160px] overflow-hidden rounded-sm bg-slate-800">
                        <div style={{ width: pct(e.trans), backgroundColor: COLORS.trans }} />
                        <div style={{ width: pct(e.rot), backgroundColor: COLORS.rot }} />
                        <div style={{ width: pct(e.pot), backgroundColor: COLORS.pot }} />
                        <div style={{ width: pct(e.heat), backgroundColor: COLORS.heat }} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-800 px-3 py-2 text-[11px] text-slate-400">
            {(
              [
                ['translation ½mv²', COLORS.trans],
                ['rotation ½Iω²', COLORS.rot],
                ['height mgh', COLORS.pot],
                ['heat from slipping', COLORS.heat],
              ] as const
            ).map(([text, color]) => (
              <span key={text} className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: color }} />
                {text}
              </span>
            ))}
            <span className="text-slate-500">· each bar is the body's share of its starting energy mgh</span>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <LivePlot
            title="Speed down the ramp v(t)"
            yUnit="m/s"
            minY={0}
            x={{ label: 'Time', unit: 's', values: buffers.raceT.toArray() }}
            series={ROLLING_BODIES.map((b, i) => ({ label: b.shortLabel, color: b.color, values: buffers.race[i].toArray() }))}
            version={rt.race.t}
          />
          <XYChart
            title="Finish time vs shape factor β"
            xLabel="β = I / mR²"
            yLabel="time (s)"
            xRange={[0, 1]}
            yRange={[0, tMaxChart]}
            series={timeSeries}
            markers={markers}
            height={148}
            version={`${race.angleDeg}-${race.muS}-${race.muK}-${race.rampLength}-${finished.length}`}
          />
        </div>
      </div>
    );

    controls = (
      <>
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-slate-300">Inspect body</div>
          <div className="flex flex-wrap gap-1.5">
            {ROLLING_BODIES.map((b, i) => (
              <button key={b.id} type="button" onClick={() => setFocus(i)} className={pillBtn(focus === i)}>
                {b.shortLabel}
              </button>
            ))}
          </div>
        </div>
        <ParameterSlider label="Ramp Angle θ" value={race.angleDeg} min={5} max={65} step={1} unit="°" precision={0} onChange={(v) => setRace((s) => ({ ...s, angleDeg: v }))} />
        <ParameterSlider
          label="Static Friction μs"
          value={race.muS}
          min={0}
          max={1.2}
          step={0.01}
          precision={2}
          hint="Grip available before the contact point skids"
          onChange={(v) => setRace((s) => ({ ...s, muS: v, muK: Math.min(s.muK, v) }))}
        />
        <ParameterSlider
          label="Kinetic Friction μk"
          value={race.muK}
          min={0}
          max={race.muS}
          step={0.01}
          precision={2}
          hint="Friction while slipping (never more than μs)"
          onChange={(v) => setRace((s) => ({ ...s, muK: Math.min(v, s.muS) }))}
        />
        <ParameterSlider label="Ramp Length" value={race.rampLength} min={1} max={10} step={0.5} unit=" m" precision={1} onChange={(v) => setRace((s) => ({ ...s, rampLength: v }))} />
        <ParameterSlider
          label="Mass (every body)"
          value={race.mass}
          min={0.2}
          max={20}
          step={0.1}
          unit=" kg"
          precision={1}
          hint="Changes the forces and energies, not the race"
          onChange={(v) => setRace((s) => ({ ...s, mass: v }))}
        />
        <ParameterSlider
          label="Radius (every body)"
          value={race.radius}
          min={0.03}
          max={0.5}
          step={0.01}
          unit=" m"
          precision={2}
          hint="Changes how fast they spin, not the race"
          onChange={(v) => setRace((s) => ({ ...s, radius: v }))}
        />
      </>
    );
  } else if (scenario === 'skater') {
    const ev = evaluateSkater(skater, rt.sk.state.r);
    const rpm = (ev.omega * 60) / (2 * Math.PI);
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label="Angular Velocity ω" value={fmt(ev.omega, 2)} unit="rad/s" color={COLORS.trans} sublabel={`${fmt(rpm, 1)} rpm`} />
        <MetricCard label="Moment of Inertia I" value={fmt(ev.inertia, 3)} unit="kg·m²" color="#94a3b8" sublabel={`weights at r = ${fmt(ev.radius, 2)} m`} />
        <MetricCard label="Angular Momentum L" value={fmt(ev.angularMomentum, 3)} unit="kg·m²/s" color={COLORS.L} sublabel="L = Iω stays fixed" />
        <MetricCard label="Rotational Energy K" value={fmt(ev.kineticEnergy, 2)} unit="J" color={COLORS.energy} sublabel={`started at ${fmt(ev.initialKineticEnergy, 2)} J`} />
        <MetricCard
          label="Work Done by Your Arms"
          value={`${ev.radialWorkDone >= 0 ? '+' : ''}${fmt(ev.radialWorkDone, 2)}`}
          unit="J"
          color={COLORS.work}
          sublabel={ev.radialWorkDone >= 0 ? 'pulling in costs energy: W = ΔK' : 'letting out returns energy to you'}
        />
        <MetricCard label="Pull on Each Weight" value={fmt(ev.centrifugalForceEach, 1)} unit="N" color={COLORS.torque} sublabel="m ω² r, inward" />
      </div>
    );
    const rs = Array.from({ length: 121 }, (_, k) => R_MIN + ((R_MAX - R_MIN) * k) / 120);
    const I0 = skaterInertia(skater, skater.initialRadius);
    const wCurve = rs.map((r) => ({ x: r, y: evaluateSkater(skater, r).omega / skater.initialOmega }));
    const iCurve = rs.map((r) => ({ x: r, y: skaterInertia(skater, r) / I0 }));
    const yTop = Math.max(...wCurve.map((p) => p.y), ...iCurve.map((p) => p.y)) * 1.08;
    below = (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <LivePlot
          title="Compared with the start"
          x={{ label: 'Time', unit: 's', values: buffers.skT.toArray() }}
          series={[
            { label: 'ω/ω₀ = K/K₀', color: COLORS.trans, values: buffers.skW.toArray() },
            { label: 'I/I₀', color: '#94a3b8', values: buffers.skI.toArray() },
            { label: 'L/L₀', color: COLORS.L, values: buffers.skL.toArray(), dashed: true },
          ]}
          minY={0}
          version={rt.sk.state.angle}
        />
        <XYChart
          title="With L fixed: ω/ω₀ = K/K₀ = I₀/I"
          xLabel="radius of the weights r (m)"
          yLabel="× start value"
          xRange={[0, R_MAX]}
          yRange={[0, yTop]}
          series={[
            { label: 'ω/ω₀ = K/K₀', color: COLORS.trans, points: wCurve },
            { label: 'I/I₀', color: '#94a3b8', points: iCurve },
          ]}
          vLines={[{ value: skater.initialRadius, color: 'rgba(148, 163, 184, 0.6)', label: 'start' }]}
          markers={[
            { x: ev.radius, y: ev.omega / skater.initialOmega, color: COLORS.trans },
            { x: ev.radius, y: ev.inertia / I0, color: '#94a3b8' },
          ]}
          height={148}
          version={`${skater.baseInertia}-${skater.armMass}-${skater.initialRadius}-${fmt(ev.radius, 4)}`}
        />
      </div>
    );
    controls = (
      <>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              setRTarget(R_MIN);
              setRunning(true);
            }}
            className={pillBtn(rTarget === R_MIN)}
          >
            Pull Weights In
          </button>
          <button
            type="button"
            onClick={() => {
              setRTarget(R_MAX);
              setRunning(true);
            }}
            className={pillBtn(rTarget === R_MAX)}
          >
            Push Weights Out
          </button>
          <button
            type="button"
            onClick={() => {
              setRTarget(skater.initialRadius);
              setRunning(true);
            }}
            className={pillBtn(false)}
          >
            Back to Start
          </button>
        </div>
        <ParameterSlider
          label="Weights' Radius (target)"
          value={rTarget}
          min={R_MIN}
          max={R_MAX}
          step={0.01}
          unit=" m"
          precision={2}
          hint="The arms move the weights here at the speed below"
          onChange={setRTarget}
        />
        <ParameterSlider label="Arm Speed" value={radialSpeed} min={0.05} max={1} step={0.05} unit=" m/s" precision={2} onChange={setRadialSpeed} />
        <div className="border-t border-slate-800 pt-3 text-[11px] text-slate-500">These restart the spin:</div>
        <ParameterSlider
          label="Starting Spin ω₀"
          value={skater.initialOmega}
          min={0.5}
          max={6}
          step={0.1}
          unit=" rad/s"
          precision={1}
          onChange={(v) => setSkater((s) => ({ ...s, initialOmega: v }))}
        />
        <ParameterSlider
          label="Starting Radius r₀"
          value={skater.initialRadius}
          min={R_MIN}
          max={R_MAX}
          step={0.01}
          unit=" m"
          precision={2}
          onChange={(v) => setSkater((s) => ({ ...s, initialRadius: v }))}
        />
        <ParameterSlider
          label="Mass of Each Weight m"
          value={skater.armMass}
          min={0.2}
          max={5}
          step={0.1}
          unit=" kg"
          precision={1}
          onChange={(v) => setSkater((s) => ({ ...s, armMass: v }))}
        />
        <ParameterSlider
          label="Body + Stool Inertia I₀"
          value={skater.baseInertia}
          min={0.2}
          max={4}
          step={0.05}
          unit=" kg·m²"
          precision={2}
          onChange={(v) => setSkater((s) => ({ ...s, baseInertia: v }))}
        />
      </>
    );
  } else if (scenario === 'clutch') {
    const c = rt.cl;
    const K = 0.5 * clutch.I1 * c.omega1 * c.omega1 + 0.5 * clutch.I2 * c.omega2 * c.omega2;
    const Lnow = clutch.I1 * c.omega1 + clutch.I2 * c.omega2;
    const Ired = (clutch.I1 * clutch.I2) / (clutch.I1 + clutch.I2);
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label="Lower Disk ω₁" value={fmt(c.omega1, 2)} unit="rad/s" color={COLORS.disk1} sublabel={`I₁ = ${fmt(clutch.I1, 2)} kg·m²`} />
        <MetricCard label="Upper Disk ω₂" value={fmt(c.omega2, 2)} unit="rad/s" color={COLORS.disk2} sublabel={`I₂ = ${fmt(clutch.I2, 2)} kg·m²`} />
        <MetricCard label="Total L = I₁ω₁ + I₂ω₂" value={fmt(Lnow, 3)} unit="kg·m²/s" color={COLORS.L} sublabel={`started at ${fmt(clutchPred.totalL, 3)}`} />
        <MetricCard label="Shared Final ω" value={fmt(clutchPred.omegaFinal, 3)} unit="rad/s" color={COLORS.work} sublabel="predicted: L / (I₁ + I₂)" />
        <MetricCard
          label="Heat from Slipping"
          value={fmt(c.heatDissipated, 2)}
          unit="J"
          color={COLORS.heat}
          sublabel={`predicted ½ I_red Δω² = ${fmt(clutchPred.expectedHeat, 2)} J`}
        />
        <MetricCard
          label="Time to Lock"
          value={
            c.lockedAt !== null && c.engagedAt !== null
              ? fmt(c.lockedAt - c.engagedAt, 3)
              : c.engaged && c.engagedAt !== null
                ? `${fmt(c.t - c.engagedAt, 2)}…`
                : 'not engaged'
          }
          unit={c.engaged ? 's' : undefined}
          color="#94a3b8"
          sublabel={`predicted I_red |Δω| / τ = ${fmt(clutchPred.lockDuration, 3)} s`}
        />
      </div>
    );
    const wAbs = Math.max(Math.abs(clutch.omega1Init), Math.abs(clutch.omega2Init), 1) * 1.1;
    below = (
      <LivePlot
        title={`Angular velocities (I_red = ${fmt(Ired, 3)} kg·m², K = ${fmt(K, 1)} J)`}
        yUnit="rad/s"
        minY={-wAbs}
        x={{ label: 'Time', unit: 's', values: buffers.clT.toArray() }}
        maxY={wAbs}
        series={[
          { label: 'ω₁ lower', color: COLORS.disk1, values: buffers.w1.toArray() },
          { label: 'ω₂ upper', color: COLORS.disk2, values: buffers.w2.toArray() },
          { label: 'L/(I₁+I₂)', color: COLORS.L, values: buffers.wf.toArray(), dashed: true },
        ]}
        version={c.t}
      />
    );
    controls = (
      <>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={c.engaged}
            onClick={() => {
              rt.cl = engageClutch(rt.cl);
              setRunning(true);
              setTick((n) => n + 1);
            }}
            className={`${pillBtn(c.engaged)} disabled:cursor-default`}
          >
            {c.engaged ? 'Clutch Engaged' : 'Engage Clutch'}
          </button>
          <button type="button" onClick={resetClutch} className={pillBtn(false)}>
            Separate & Restart
          </button>
        </div>
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-slate-300">Presets</div>
          <div className="flex flex-wrap gap-1.5">
            {CLUTCH_PRESETS.map((p) => (
              <button key={p.id} type="button" onClick={() => setClutch({ ...p.p })} className={pillBtn(false)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <ParameterSlider label="Lower Disk ω₁ (start)" value={clutch.omega1Init} min={-30} max={30} step={0.5} unit=" rad/s" precision={1} onChange={(v) => setClutch((s) => ({ ...s, omega1Init: v }))} />
        <ParameterSlider label="Upper Disk ω₂ (start)" value={clutch.omega2Init} min={-30} max={30} step={0.5} unit=" rad/s" precision={1} onChange={(v) => setClutch((s) => ({ ...s, omega2Init: v }))} />
        <ParameterSlider label="Lower Disk Inertia I₁" value={clutch.I1} min={0.1} max={2} step={0.05} unit=" kg·m²" precision={2} onChange={(v) => setClutch((s) => ({ ...s, I1: v }))} />
        <ParameterSlider label="Upper Disk Inertia I₂" value={clutch.I2} min={0.1} max={2} step={0.05} unit=" kg·m²" precision={2} onChange={(v) => setClutch((s) => ({ ...s, I2: v }))} />
        <ParameterSlider
          label="Clutch Friction Torque τ"
          value={clutch.frictionTorque}
          min={0.2}
          max={10}
          step={0.1}
          unit=" N·m"
          precision={1}
          hint="Changes how long the slipping lasts, not where it ends"
          onChange={(v) => setClutch((s) => ({ ...s, frictionTorque: v }))}
        />
      </>
    );
  } else {
    const g = rt.gy;
    const st = g.state;
    const vecs = gyroLabVectors(st, gyroInert, gyro.pivotLength);
    const E = gyroEnergy(st, gyroInert).effectiveTotal;
    const drift = Math.abs(E - g.E0) / (Math.abs(g.E0) + gyroInert.mgl);
    const measuredPrec = st.t > 0 ? st.phi / st.t : NaN;
    const launch = LAUNCHES.find((l) => l.id === gyro.launchMode)!;
    const steadyImpossible = gyro.launchMode === 'steady' && !gyroInfo.canPrecessSteadily;
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard
          label="Steady Precession Ω"
          value={gyroInfo.exactSteadyPrecession !== null ? fmt(gyroInfo.exactSteadyPrecession, 3) : 'none'}
          unit={gyroInfo.exactSteadyPrecession !== null ? 'rad/s' : undefined}
          color={COLORS.L}
          sublabel={`fast-top estimate mgl / I₃ω_s = ${fmt(gyroInfo.approxPrecessionRate, 3)}`}
        />
        <MetricCard
          label="Mean Precession"
          value={fmt(g.nut.meanPrecessionRate, 3)}
          unit="rad/s"
          color={COLORS.trans}
          sublabel={`exact for this launch · measured φ/t = ${Number.isFinite(measuredPrec) ? fmt(measuredPrec, 3) : '…'}`}
        />
        <MetricCard
          label="Nutation Band θ"
          value={`${fmt(g.nut.thetaMin * DEG, 1)}–${fmt(g.nut.thetaMax * DEG, 1)}`}
          unit="°"
          color={COLORS.energy}
          sublabel={`now ${fmt(st.theta * DEG, 2)}° from vertical`}
        />
        <MetricCard
          label="Nutation Period"
          value={g.nut.thetaMax - g.nut.thetaMin > 1e-6 ? fmt(g.nut.period, 3) : 'none'}
          unit={g.nut.thetaMax - g.nut.thetaMin > 1e-6 ? 's' : undefined}
          color="#f472b6"
          sublabel={`fast-top estimate 2π I₁ / L₃ = ${fmt(g.nut.fastTopPeriod, 3)} s`}
        />
        <MetricCard
          label="Critical Spin ω_c"
          value={gyroInfo.criticalSpinOmega > 0 ? fmt(gyroInfo.criticalSpinOmega, 1) : 'any'}
          unit={gyroInfo.criticalSpinOmega > 0 ? 'rad/s' : undefined}
          color={gyroInfo.canPrecessSteadily ? COLORS.work : '#fbbf24'}
          sublabel={gyroInfo.canPrecessSteadily ? `steady precession needs ω_s ≥ ω_c: possible at ${fmt(gyro.spinOmega, 0)} rad/s` : 'spin too slow: no steady precession at this tilt'}
        />
        <MetricCard
          label="Torque |τ| = mgl sin θ"
          value={fmt(Math.hypot(...vecs.torque), 3)}
          unit="N·m"
          color={COLORS.torque}
          sublabel={`energy drift ${drift.toExponential(1)}`}
        />
      </div>
    );
    // Effective potential around the nutation band
    const band = g.nut;
    const pad = Math.max(8 / DEG, 1.2 * (band.thetaMax - band.thetaMin));
    const th0 = Math.max(0.5 / DEG, band.thetaMin - pad);
    const th1 = Math.min(Math.PI - 0.5 / DEG, band.thetaMax + pad);
    const pts = Array.from({ length: 241 }, (_, k) => {
      const th = th0 + ((th1 - th0) * k) / 240;
      return { th, V: gyroEffectivePotential(th, st, gyroInert) };
    });
    const Vmin = Math.min(...pts.map((p) => p.V));
    const toMJ = (V: number) => (V - Vmin) * 1000;
    const Eabove = toMJ(g.E0);
    const yTop = Math.max(Eabove * 2.2, 0.5);
    below = (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <LivePlot
            title="Tilt from vertical θ(t)"
            yUnit="°"
            x={{ label: 'Time', unit: 's', values: buffers.gyT.toArray() }}
            series={[{ label: 'θ', color: COLORS.energy, values: buffers.theta.toArray() }]}
            version={st.t}
          />
          <LivePlot
            title="Precession rate φ̇(t)"
            yUnit="rad/s"
            x={{ label: 'Time', unit: 's', values: buffers.gyT.toArray() }}
            series={[{ label: 'φ̇', color: COLORS.trans, values: buffers.phiDot.toArray() }]}
            version={st.t}
          />
        </div>
        <XYChart
          title="Effective potential: the axis rolls between the walls where V_eff = E"
          xLabel="tilt θ (degrees)"
          yLabel="V_eff (mJ)"
          xRange={[th0 * DEG, th1 * DEG]}
          yRange={[0, yTop]}
          series={[{ label: 'V_eff(θ)', color: COLORS.L, points: pts.map((p) => ({ x: p.th * DEG, y: toMJ(p.V) })) }]}
          hLines={[{ value: Eabove, color: COLORS.energy, label: 'energy E' }]}
          vLines={[
            { value: band.thetaMin * DEG, color: 'rgba(245, 158, 11, 0.5)' },
            { value: band.thetaMax * DEG, color: 'rgba(245, 158, 11, 0.5)' },
          ]}
          markers={[{ x: st.theta * DEG, y: toMJ(gyroEffectivePotential(st.theta, st, gyroInert)), color: '#f8fafc' }]}
          height={170}
          version={`${st.t}`}
        />
      </div>
    );
    controls = (
      <>
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-slate-300">Launch</div>
          <div className="flex flex-wrap gap-1.5">
            {LAUNCHES.map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => {
                  setGyro((s) => ({ ...s, launchMode: l.id }));
                  if (l.id === gyro.launchMode) resetGyro();
                  setRunning(true);
                }}
                className={pillBtn(gyro.launchMode === l.id)}
              >
                {l.label}
              </button>
            ))}
          </div>
          <p className={`text-[11px] leading-snug ${steadyImpossible ? 'text-amber-300/90' : 'text-slate-500'}`}>
            {steadyImpossible
              ? `Spin is below ω_c = ${fmt(gyroInfo.criticalSpinOmega, 1)} rad/s, so no steady precession exists at this tilt: launched at the fast-top rate mgl/L₃ instead, it nutates.`
              : launch.hint}
          </p>
        </div>
        <ParameterSlider
          label="Spin ω_s"
          value={gyro.spinOmega}
          min={20}
          max={400}
          step={5}
          unit=" rad/s"
          precision={0}
          format={(v) => `${v.toFixed(0)} rad/s · ${((v * 60) / (2 * Math.PI)).toFixed(0)} rpm`}
          onChange={(v) => setGyro((s) => ({ ...s, spinOmega: v }))}
        />
        <ParameterSlider label="Starting Tilt θ₀" value={gyro.tiltDeg} min={10} max={130} step={1} unit="°" precision={0} onChange={(v) => setGyro((s) => ({ ...s, tiltDeg: v }))} />
        <ParameterSlider
          label="Pivot to Rotor l"
          value={gyro.pivotLength}
          min={0.05}
          max={0.3}
          step={0.01}
          unit=" m"
          precision={2}
          onChange={(v) => setGyro((s) => ({ ...s, pivotLength: v }))}
        />
        <ParameterSlider
          label="Rotor Radius R"
          value={gyro.rotorRadius}
          min={0.05}
          max={0.2}
          step={0.005}
          unit=" m"
          precision={3}
          onChange={(v) => setGyro((s) => ({ ...s, rotorRadius: v }))}
        />
        <ParameterSlider
          label="Rotor Mass m"
          value={gyro.mass}
          min={0.1}
          max={2}
          step={0.05}
          unit=" kg"
          precision={2}
          hint="Uniform disk: I₃ = ½mR², I₁ = ¼mR² + ml² about the pivot"
          onChange={(v) => setGyro((s) => ({ ...s, mass: v }))}
        />
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setShowVectors((x) => !x)} className={pillBtn(showVectors)}>
            Vectors: {showVectors ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            onClick={() => {
              rt.cam.az = CAMERA_DEFAULT.az;
              rt.cam.el = CAMERA_DEFAULT.el;
            }}
            className={pillBtn(false)}
          >
            Reset Camera
          </button>
          <button
            type="button"
            onClick={() => {
              rt.cam.az = 0;
              rt.cam.el = 1.35;
            }}
            className={pillBtn(false)}
          >
            View from Above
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
        if (scenario === 'race') resetRace();
        else if (scenario === 'skater') resetSkater();
        else if (scenario === 'clutch') resetClutch();
        else resetGyro();
        setRunning(true);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['race', 'Rolling Race'],
              ['skater', 'Spinning Platform'],
              ['clutch', 'Clutch'],
              ['gyro', 'Gyroscope'],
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
          style={{ cursor: scenario === 'gyro' ? 'grab' : 'default' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
      }
      belowCanvas={below}
      metrics={metrics}
      controls={controls}
    />
  );
}
