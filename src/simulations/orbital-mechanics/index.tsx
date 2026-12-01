import { useCallback, useEffect, useRef, useState } from 'react';
import { LabShell } from '../../components/LabShell';
import { LivePlot } from '../../components/LivePlot';
import { MetricCard } from '../../components/MetricCard';
import { useShared } from '../../components/share';
import { bool, num, oneOf } from '../../engine/share';
import { ParameterSlider } from '../../components/ParameterSlider';
import { syncCanvasSize } from '../../engine/math';
import { RingBuffer } from '../../engine/ringBuffer';
import type { SimulationEntry } from '../../engine/types';
import { drawKeplerCanvas, drawThreeBodyCanvas, drawTransferCanvas } from './draw';
import {
  DAYS_PER_YEAR,
  EARTH_ORBITAL_SPEED_KMS,
  GM_SUN,
  JUPITER_A_AU,
  KMS_PER_AU_PER_YR,
  ROUTH_CRITICAL_MU,
  SUN_JUPITER_SPEED_KMS,
  advanceParticle,
  equalAreaSectors,
  heliocentricOrbit,
  hohmannTransfer,
  inertialEnergyAndMomentum,
  lagrangeJacobi,
  lagrangePoints,
  meanMotion,
  orbitElements,
  planetById,
  propagateKepler,
  threeBodyDefaultMu,
  threeBodyPreset,
  timeToNextWindowYr,
  wrapAngle,
  type Cr3bpParticle,
  type HohmannPlan,
  type OrbitElements,
  type OrbitScenario,
  type PlanetInfo,
  type StateVector,
  type ThreeBodyPresetId,
} from './physics';

const PLOT_CAP = 260;
const TRANSFER_YR_PER_SEC = 0.3;
const TRANSFER_SAMPLE_YR = 0.01; // plot sample spacing (2.6 yr of history ≥ one Mars synodic period)
const RAD2DEG = 180 / Math.PI;

/** Primary orbits per real second for each three-body preset (librations are slow). */
const THREE_BODY_ORBITS_PER_SEC: Record<ThreeBodyPresetId, number> = {
  trojans: 1.5,
  routh: 0.75,
  horseshoe: 4,
  'l1-saddle': 0.25,
  flyby: 0.1,
};

const THREE_BODY_TRAILS: Record<ThreeBodyPresetId, { step: number; max: number }> = {
  trojans: { step: 0.006, max: 500 },
  routh: { step: 0.006, max: 500 },
  horseshoe: { step: 0.004, max: 2400 },
  'l1-saddle': { step: 0.004, max: 900 },
  flyby: { step: 0.003, max: 4000 },
};

const THREE_BODY_PRESETS: { id: ThreeBodyPresetId; label: string }[] = [
  { id: 'trojans', label: 'Jupiter Trojans (L4)' },
  { id: 'routh', label: 'Above Routh Limit' },
  { id: 'horseshoe', label: 'Horseshoe Orbits' },
  { id: 'l1-saddle', label: 'L1 Saddle (Earth–Moon)' },
  { id: 'flyby', label: 'Jupiter Slingshot' },
];

const KEPLER_PRESETS: { id: string; label: string; r0: number; k: number }[] = [
  { id: 'earth', label: 'Earth (circle)', r0: 1.0, k: 1.0 },
  { id: 'mercury', label: 'Mercury (e = 0.21)', r0: 0.3075, k: Math.sqrt(1.2056) },
  { id: 'comet', label: 'Comet (e = 0.90)', r0: 0.5, k: Math.sqrt(1.9) },
  { id: 'aphelion', label: 'Slow launch (k = 0.6)', r0: 1.5, k: 0.6 },
  { id: 'escape', label: 'Escape speed (k = √2)', r0: 1.0, k: Math.SQRT2 },
  { id: 'hyperbolic', label: 'Hyperbolic (k = 1.6)', r0: 1.0, k: 1.6 },
];

const TRANSFER_TARGETS: PlanetInfo['id'][] = ['venus', 'mars', 'jupiter'];

// ---------------------------------------------------------------------------
// Runtime builders (plain objects mutated by the RAF loop)
// ---------------------------------------------------------------------------

interface KeplerRuntime {
  launch: StateVector;
  state: StateVector;
  el0: OrbitElements;
  t: number;
  trail: number[];
  trailStep: number;
  sectors: number[][];
  sectorDt: number;
  viewMaxR: number;
  rateYrPerSec: number;
  arrowTimeYr: number;
  maxDrift: number;
  escaped: boolean;
  sampleDt: number; // plot sample spacing in sim time (one orbit ≈ 240 samples)
  nextSampleT: number;
}

function buildKepler(r0: number, k: number): KeplerRuntime {
  const vc = Math.sqrt(GM_SUN / r0);
  const launch: StateVector = { x: r0, y: 0, vx: 0, vy: k * vc };
  const el0 = orbitElements(launch, GM_SUN);
  let viewMaxR: number;
  let span: number; // time the animation is built around (one period, or the escape)
  if (el0.bound) {
    viewMaxR = el0.apoapsis * 1.02;
    span = el0.period;
  } else {
    // Open orbit: launched at periapsis, follow it out to 4 r₀
    viewMaxR = Math.max(4 * r0, 3);
    let s = launch;
    span = 0;
    const dt = (0.02 * r0) / (k * vc);
    for (let i = 0; i < 20000 && Math.hypot(s.x, s.y) < viewMaxR; i++) {
      s = propagateKepler(s, dt, GM_SUN);
      span += dt;
    }
  }
  const sectorCount = el0.bound ? 12 : 10;
  const sectorDt = span / sectorCount;
  return {
    launch,
    state: { ...launch },
    el0,
    t: 0,
    trail: [launch.x, launch.y],
    trailStep: viewMaxR * 0.004,
    sectors: equalAreaSectors(launch, GM_SUN, sectorDt, sectorCount),
    sectorDt,
    viewMaxR,
    rateYrPerSec: el0.bound ? span / 8 : span / 6,
    arrowTimeYr: span / 14,
    maxDrift: 0,
    escaped: false,
    sampleDt: span / 240,
    nextSampleT: 0,
  };
}

interface TransferRuntime {
  target: PlanetInfo;
  plan: HohmannPlan;
  nEarth: number;
  nTarget: number;
  targetTheta0: number;
  t: number;
  phase: 'parked' | 'transfer' | 'arrived';
  launchT: number | null;
  launchAngle: number | null;
  craft: StateVector;
  trail: number[];
  missDeg: number | null;
  nextSampleT: number;
  requiredUnwrapped: number | null; // unwrapped phase the next (or used) window occurs at
}

function buildTransfer(targetId: PlanetInfo['id']): TransferRuntime {
  const target = planetById(targetId);
  const plan = hohmannTransfer(1, target.aAU, GM_SUN);
  const nEarth = meanMotion(1);
  const nTarget = meanMotion(target.aAU);
  // Start so that the next launch window opens 30% of a synodic period from now
  const targetTheta0 = plan.phaseAngleRad - (nTarget - nEarth) * 0.3 * plan.synodicPeriodYr;
  return {
    target,
    plan,
    nEarth,
    nTarget,
    targetTheta0,
    t: 0,
    phase: 'parked',
    launchT: null,
    launchAngle: null,
    craft: { x: 1, y: 0, vx: 0, vy: Math.sqrt(GM_SUN) },
    trail: [],
    missDeg: null,
    nextSampleT: 0,
    requiredUnwrapped: null,
  };
}

function transferAngles(rt: TransferRuntime) {
  const earth = rt.nEarth * rt.t;
  const target = rt.targetTheta0 + rt.nTarget * rt.t;
  return { earth, target, phase: wrapAngle(target - earth) };
}

function launchTransfer(rt: TransferRuntime) {
  const theta = rt.nEarth * rt.t;
  const speed = Math.sqrt(GM_SUN / rt.plan.r1) + rt.plan.dv1;
  rt.craft = {
    x: rt.plan.r1 * Math.cos(theta),
    y: rt.plan.r1 * Math.sin(theta),
    vx: -speed * Math.sin(theta),
    vy: speed * Math.cos(theta),
  };
  rt.phase = 'transfer';
  rt.launchT = rt.t;
  rt.launchAngle = theta;
  rt.trail = [rt.craft.x, rt.craft.y];
}

function pushTrail(trail: number[], x: number, y: number, step: number, cap: number) {
  const n = trail.length;
  if (n < 2 || Math.hypot(x - trail[n - 2], y - trail[n - 1]) > step) {
    trail.push(x, y);
    if (trail.length > cap * 2) trail.splice(0, trail.length - cap * 2);
  }
}

/** Advance the mission by dtYr, applying both burns at their exact instants. */
function advanceTransfer(rt: TransferRuntime, dtYr: number, autoLaunch: boolean) {
  const step = Math.max(rt.plan.r1, rt.plan.r2) * 0.006;
  let remaining = dtYr;
  for (let guard = 0; guard < 8 && remaining > 1e-15; guard++) {
    if (rt.phase === 'parked') {
      if (autoLaunch) {
        const { phase } = transferAngles(rt);
        const tw = timeToNextWindowYr(phase, rt.plan.phaseAngleRad, rt.nEarth, rt.nTarget);
        if (tw <= remaining) {
          rt.t += tw;
          remaining -= tw;
          launchTransfer(rt);
          continue;
        }
      }
      rt.t += remaining;
      remaining = 0;
    } else if (rt.phase === 'transfer') {
      const tArrive = (rt.launchT ?? 0) + rt.plan.timeOfFlightYr;
      const dt = Math.min(remaining, tArrive - rt.t);
      rt.craft = propagateKepler(rt.craft, dt, GM_SUN);
      rt.t += dt;
      remaining -= dt;
      pushTrail(rt.trail, rt.craft.x, rt.craft.y, step, 3000);
      if (rt.t >= tArrive - 1e-12) {
        // Burn 2: circularize at the apsis r₂
        const r = Math.hypot(rt.craft.x, rt.craft.y);
        const vc = Math.sqrt(GM_SUN / r);
        rt.craft = { x: rt.craft.x, y: rt.craft.y, vx: (-vc * rt.craft.y) / r, vy: (vc * rt.craft.x) / r };
        rt.phase = 'arrived';
        const craftAngle = Math.atan2(rt.craft.y, rt.craft.x);
        rt.missDeg = wrapAngle(craftAngle - transferAngles(rt).target) * RAD2DEG;
      }
    } else {
      rt.craft = propagateKepler(rt.craft, remaining, GM_SUN);
      rt.t += remaining;
      remaining = 0;
      pushTrail(rt.trail, rt.craft.x, rt.craft.y, step, 3000);
    }
  }
}

interface ThreeBodyRuntime {
  preset: ThreeBodyPresetId;
  mu: number;
  particles: Cr3bpParticle[];
  t: number;
  startHelioA: number;
  minDistToPlanet: number; // closest any particle has come to the small primary
  nextSampleT: number;
}

function buildThreeBody(preset: ThreeBodyPresetId, muOverride?: number): ThreeBodyRuntime {
  const setup = threeBodyPreset(preset, muOverride);
  const p0 = setup.particles[0];
  return {
    preset,
    mu: setup.mu,
    particles: setup.particles,
    t: 0,
    startHelioA: heliocentricOrbit(p0, setup.mu).a,
    minDistToPlanet: Math.min(...setup.particles.map((p) => Math.hypot(p.x - 1 + setup.mu, p.y))),
    nextSampleT: 0,
  };
}

// ---------------------------------------------------------------------------

export function OrbitalMechanicsLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useShared<OrbitScenario>('scenario', 'kepler', oneOf(['kepler', 'transfer', 'three-body']));
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);

  // 1. Kepler controls
  // Default: Mercury's real orbit (perihelion 0.3075 AU, e = 0.2056)
  const [launchR, setLaunchR] = useShared('r0', 0.3075, num(0.3, 3));
  const [speedRatio, setSpeedRatio] = useShared('k', Math.sqrt(1.2056), num(0.3, 1.6));
  const [showSectors, setShowSectors] = useShared('sectors', true, bool);
  const [showVectors, setShowVectors] = useShared('vectors', true, bool);

  // 2. Transfer controls
  const [targetId, setTargetId] = useShared<PlanetInfo['id']>('target', 'mars', oneOf(TRANSFER_TARGETS));
  const [autoLaunch, setAutoLaunch] = useShared('autoLaunch', true, bool);

  // 3. Three-body controls
  const [preset, setPreset] = useShared<ThreeBodyPresetId>(
    'preset',
    'trojans',
    oneOf(['trojans', 'routh', 'horseshoe', 'l1-saddle', 'flyby']),
  );
  const [logMu, setLogMu] = useShared('logMu', Math.log10(9.537e-4), num(-4, -1));
  const [frame, setFrame] = useShared<'rotating' | 'inertial'>('frame', 'rotating', oneOf(['rotating', 'inertial']));
  const [showForbidden, setShowForbidden] = useShared('forbidden', true, bool);

  const [telemetryTick, setTelemetryTick] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const scenarioRef = useRef(scenario);
  scenarioRef.current = scenario;
  const flagsRef = useRef({ showSectors, showVectors, autoLaunch, frame, showForbidden });
  flagsRef.current = { showSectors, showVectors, autoLaunch, frame, showForbidden };

  // From the starting setup (a share link's, or the defaults), built as Reset builds them
  const [initialRuntime] = useState(() => ({
    kepler: buildKepler(launchR, speedRatio),
    transfer: buildTransfer(targetId),
    threeBody: buildThreeBody(preset, preset === 'flyby' ? undefined : Math.pow(10, logMu)),
  }));
  const runtimeRef = useRef(initialRuntime);

  const [buffers] = useState(() => ({
    keplerT: new RingBuffer<number>(PLOT_CAP),
    keplerR: new RingBuffer<number>(PLOT_CAP),
    keplerV: new RingBuffer<number>(PLOT_CAP),
    transferT: new RingBuffer<number>(PLOT_CAP),
    phaseNow: new RingBuffer<number>(PLOT_CAP),
    phaseReq: new RingBuffer<number>(PLOT_CAP),
    tbOrbits: new RingBuffer<number>(PLOT_CAP),
    tbEnergy: new RingBuffer<number>(PLOT_CAP),
    tbMomentum: new RingBuffer<number>(PLOT_CAP),
    tbJacobi: new RingBuffer<number>(PLOT_CAP),
  }));

  const resetKepler = useCallback(
    (r0: number, k: number) => {
      runtimeRef.current.kepler = buildKepler(r0, k);
      buffers.keplerT.clear();
      buffers.keplerR.clear();
      buffers.keplerV.clear();
      setTelemetryTick((n) => n + 1);
    },
    [buffers],
  );

  const resetTransfer = useCallback(
    (id: PlanetInfo['id']) => {
      runtimeRef.current.transfer = buildTransfer(id);
      buffers.transferT.clear();
      buffers.phaseNow.clear();
      buffers.phaseReq.clear();
      setTelemetryTick((n) => n + 1);
    },
    [buffers],
  );

  const resetThreeBody = useCallback(
    (id: ThreeBodyPresetId, muOverride?: number) => {
      runtimeRef.current.threeBody = buildThreeBody(id, muOverride);
      buffers.tbOrbits.clear();
      buffers.tbEnergy.clear();
      buffers.tbMomentum.clear();
      buffers.tbJacobi.clear();
      setTelemetryTick((n) => n + 1);
    },
    [buffers],
  );

  const advance = useCallback(
    (dtReal: number) => {
      const rt = runtimeRef.current;
      const sc = scenarioRef.current;
      if (sc === 'kepler') {
        const k = rt.kepler;
        if (k.escaped) return;
        const dt = dtReal * k.rateYrPerSec;
        k.state = propagateKepler(k.state, dt, GM_SUN);
        k.t += dt;
        const el = orbitElements(k.state, GM_SUN);
        // A parabola has ε₀ = 0, so measure its energy drift against GM/r₀ instead
        const eScale =
          k.el0.kind === 'parabola' ? GM_SUN / Math.hypot(k.launch.x, k.launch.y) : Math.abs(k.el0.energy);
        const dE = Math.abs(el.energy - k.el0.energy) / eScale;
        const dH = Math.abs(el.h - k.el0.h) / Math.abs(k.el0.h);
        k.maxDrift = Math.max(k.maxDrift, dE, dH);
        pushTrail(k.trail, k.state.x, k.state.y, k.trailStep, k.el0.bound ? 900 : 3000);
        const r = Math.hypot(k.state.x, k.state.y);
        if (!k.el0.bound && r > k.viewMaxR) k.escaped = true;
        // Sample in sim time (≈240 per orbit) so the plot spans a full orbit at any refresh rate
        if (k.t >= k.nextSampleT) {
          buffers.keplerT.push(k.t);
          buffers.keplerR.push(r);
          buffers.keplerV.push(
            (Math.hypot(k.state.vx, k.state.vy) * KMS_PER_AU_PER_YR) / EARTH_ORBITAL_SPEED_KMS,
          );
          k.nextSampleT = k.t + k.sampleDt;
        }
      } else if (sc === 'transfer') {
        const tr = rt.transfer;
        advanceTransfer(tr, dtReal * TRANSFER_YR_PER_SEC, flagsRef.current.autoLaunch);
        if (tr.t >= tr.nextSampleT) {
          // Plot the unwrapped phase (no ±180° jumps); the dashed line is the value it will
          // have at the next window while waiting, frozen once the craft has launched
          const rate = tr.nTarget - tr.nEarth;
          const phiU = tr.targetTheta0 + rate * tr.t;
          if (tr.phase === 'parked') {
            const tw = timeToNextWindowYr(wrapAngle(phiU), tr.plan.phaseAngleRad, tr.nEarth, tr.nTarget);
            tr.requiredUnwrapped = phiU + rate * tw;
          }
          buffers.transferT.push(tr.t);
          buffers.phaseNow.push(phiU * RAD2DEG);
          buffers.phaseReq.push((tr.requiredUnwrapped ?? phiU) * RAD2DEG);
          tr.nextSampleT = tr.t + TRANSFER_SAMPLE_YR;
        }
      } else {
        const tb = rt.threeBody;
        const orbitsPerSec = THREE_BODY_ORBITS_PER_SEC[tb.preset];
        const trail = THREE_BODY_TRAILS[tb.preset];
        tb.t += dtReal * orbitsPerSec * 2 * Math.PI;
        for (const p of tb.particles) {
          // Advance to the shared time; a particle that hit the per-call step cap catches up
          advanceParticle(p, tb.t - p.t, tb.mu, 1e-11, undefined, trail.step, trail.max);
          tb.minDistToPlanet = Math.min(tb.minDistToPlanet, Math.hypot(p.x - 1 + tb.mu, p.y));
        }
        if (tb.t >= tb.nextSampleT) {
          const em = inertialEnergyAndMomentum(tb.particles[0], tb.mu);
          buffers.tbOrbits.push(tb.t / (2 * Math.PI));
          buffers.tbEnergy.push(em.energy);
          buffers.tbMomentum.push(em.angularMomentum);
          buffers.tbJacobi.push(em.energy - em.angularMomentum);
          tb.nextSampleT = tb.t + (orbitsPerSec * 2 * Math.PI) / 60;
        }
      }
    },
    [buffers],
  );

  const drawNow = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = syncCanvasSize(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    const rt = runtimeRef.current;
    const flags = flagsRef.current;
    const sc = scenarioRef.current;
    if (sc === 'kepler') {
      const k = rt.kepler;
      const activeSector = k.el0.bound
        ? Math.floor((k.t % k.el0.period) / k.sectorDt) % k.sectors.length
        : k.t < k.sectorDt * k.sectors.length
          ? Math.floor(k.t / k.sectorDt)
          : -1;
      drawKeplerCanvas(ctx, width, height, {
        state: k.state,
        elements: k.el0,
        trail: k.trail,
        sectors: k.sectors,
        activeSector,
        sectorArea: 0.5 * Math.abs(k.el0.h) * k.sectorDt,
        timeYr: k.t,
        escaped: k.escaped,
        viewMaxR: k.viewMaxR,
        showSectors: flags.showSectors,
        showVectors: flags.showVectors,
        arrowTimeYr: k.arrowTimeYr,
      });
    } else if (sc === 'transfer') {
      const tr = rt.transfer;
      const ang = transferAngles(tr);
      drawTransferCanvas(ctx, width, height, {
        plan: tr.plan,
        target: tr.target,
        earthAngle: ang.earth,
        targetAngle: ang.target,
        craft: tr.craft,
        craftTrail: tr.trail,
        phase: tr.phase,
        missDeg: tr.missDeg,
        timeYr: tr.t,
        daysToWindow:
          timeToNextWindowYr(ang.phase, tr.plan.phaseAngleRad, tr.nEarth, tr.nTarget) * DAYS_PER_YEAR,
        launchAngle: tr.launchAngle,
      });
    } else {
      const tb = rt.threeBody;
      // Shade only what is forbidden to EVERY particle: use the smallest Jacobi constant
      const actives = tb.particles.filter((p) => p.status === 'active');
      const cMin = actives.length > 0 ? Math.min(...actives.map((p) => p.C0)) : tb.particles[0].C0;
      drawThreeBodyCanvas(ctx, width, height, {
        mu: tb.mu,
        particles: tb.particles,
        timeRot: tb.t,
        frame: flags.frame,
        preset: tb.preset,
        showForbidden: flags.showForbidden,
        jacobiForRegion: cMin,
      });
    }
    ctx.restore();
  }, []);

  useEffect(() => {
    let rafId = 0;
    let last = performance.now();
    let frameCount = 0;
    const loop = (now: number) => {
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      if (runningRef.current) {
        advance(dt * speedRef.current);
        frameCount++;
        if (frameCount % 4 === 0) setTelemetryTick((n) => n + 1);
      }
      drawNow();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [advance, drawNow]);

  // ---------------- Telemetry ----------------
  const rt = runtimeRef.current;
  const kep = rt.kepler;
  const kepR = Math.hypot(kep.state.x, kep.state.y);
  const kepSpeedKms = Math.hypot(kep.state.vx, kep.state.vy) * KMS_PER_AU_PER_YR;
  const tr = rt.transfer;
  const trAngles = transferAngles(tr);
  const trDaysToWindow =
    timeToNextWindowYr(trAngles.phase, tr.plan.phaseAngleRad, tr.nEarth, tr.nTarget) * DAYS_PER_YEAR;
  const tb = rt.threeBody;
  const tbJac = lagrangeJacobi(tb.mu);
  const tbMaxDrift = Math.max(...tb.particles.map((p) => p.maxJacobiDrift));
  const l4 = lagrangePoints(tb.mu).L4;
  const l1 = lagrangePoints(tb.mu).L1;
  const nearL4 = tb.particles.filter(
    (p) => p.status === 'active' && Math.hypot(p.x - l4[0], p.y - l4[1]) < 0.5,
  ).length;
  const leftL1 = tb.particles.filter((p) => Math.hypot(p.x - l1[0], p.y) > 0.05).length;
  const goneCount = tb.particles.filter((p) => p.status !== 'active').length;
  const laggingCount = tb.particles.filter((p) => p.status === 'active' && tb.t - p.t > 1e-9).length;
  const helioNow = heliocentricOrbit(tb.particles[0], tb.mu);

  const pillBtn = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active
        ? 'border-indigo-500/45 bg-indigo-500/15 text-indigo-200'
        : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
    }`;

  const missionLabel =
    tr.phase === 'parked'
      ? 'Waiting'
      : tr.phase === 'transfer'
        ? 'En route'
        : Math.abs(tr.missDeg ?? 99) < 2
          ? 'Rendezvous'
          : 'Missed';

  return (
    <LabShell
      meta={meta}
      running={running}
      speed={speed}
      onToggleRun={() => setRunning((r) => !r)}
      onStep={() => {
        setRunning(false);
        advance(1 / 30);
        setTelemetryTick((n) => n + 1);
      }}
      onReset={() => {
        if (scenario === 'kepler') resetKepler(launchR, speedRatio);
        else if (scenario === 'transfer') resetTransfer(targetId);
        else resetThreeBody(preset, preset === 'flyby' ? undefined : Math.pow(10, logMu));
        setRunning(true);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['kepler', "Kepler's Laws"],
              ['transfer', 'Hohmann Transfer'],
              ['three-body', 'Three-Body & Lagrange Points'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setScenario(id);
                scenarioRef.current = id;
                setRunning(true);
                setTelemetryTick((n) => n + 1);
              }}
              className={pillBtn(scenario === id)}
            >
              {label}
            </button>
          ))}
        </div>
      }
      canvas={<canvas ref={canvasRef} className="h-[500px] w-full select-none sm:h-[540px]" />}
      belowCanvas={
        scenario === 'kepler' ? (
          <LivePlot
            title="Distance r(t) and Speed v(t): fastest at perihelion (Kepler's second law)"
            version={telemetryTick}
            x={{ label: 'Time', unit: 'yr', values: buffers.keplerT.toArray() }}
            series={[
              { label: 'r (AU)', color: '#818cf8', values: buffers.keplerR.toArray() },
              { label: 'v / v⊕ (Earth = 1)', color: '#38bdf8', values: buffers.keplerV.toArray() },
            ]}
          />
        ) : scenario === 'transfer' ? (
          <LivePlot
            title="Phase Angle φ = θ_target − θ_Earth (unwrapped): launch when it meets the dashed line"
            yUnit="°"
            version={telemetryTick}
            x={{ label: 'Time', unit: 'yr', values: buffers.transferT.toArray() }}
            series={[
              { label: 'φ(t)', color: '#a78bfa', values: buffers.phaseNow.toArray() },
              {
                label: 'required φ',
                color: '#fb7185',
                values: buffers.phaseReq.toArray(),
                dashed: true,
              },
            ]}
          />
        ) : (
          <LivePlot
            title="Inertial Energy ε and Angular Momentum h change, but ε − h = −C/2 (Jacobi) stays fixed"
            version={telemetryTick}
            x={{ label: 'Time', unit: 'planet orbits', values: buffers.tbOrbits.toArray() }}
            series={[
              { label: 'ε (energy)', color: '#f59e0b', values: buffers.tbEnergy.toArray() },
              { label: 'h (ang. mom.)', color: '#38bdf8', values: buffers.tbMomentum.toArray() },
              {
                label: 'ε − h = −C/2',
                color: '#34d399',
                values: buffers.tbJacobi.toArray(),
                dashed: true,
              },
            ]}
          />
        )
      }
      metrics={
        <div className="grid grid-cols-2 gap-2.5">
          {scenario === 'kepler' && (
            <>
              <MetricCard
                label="Distance r"
                value={kepR.toFixed(3)}
                unit="AU"
                color="#818cf8"
                sublabel={`speed v = ${kepSpeedKms.toFixed(2)} km/s`}
              />
              <MetricCard
                label="Eccentricity e"
                value={kep.el0.e.toFixed(3)}
                color="#a78bfa"
                sublabel={
                  kep.el0.bound
                    ? `a = ${kep.el0.a.toFixed(3)} AU (${kep.el0.kind})`
                    : `${kep.el0.kind}: unbound`
                }
              />
              <MetricCard
                label="Period T"
                value={kep.el0.bound ? kep.el0.period.toFixed(3) : '∞'}
                unit={kep.el0.bound ? 'yr' : ''}
                color="#34d399"
                sublabel={
                  kep.el0.bound
                    ? `T² / a³ = ${((kep.el0.period * kep.el0.period) / Math.pow(kep.el0.a, 3)).toFixed(4)} yr²/AU³`
                    : 'never returns'
                }
              />
              <MetricCard
                label="Invariant Drift"
                value={kep.maxDrift.toExponential(1)}
                color="#f59e0b"
                sublabel={`${kep.el0.kind === 'parabola' ? '|ΔE|/(GM/r₀)' : 'max |ΔE/E|'}, |Δh/h| · dA/dt = ${(0.5 * Math.abs(kep.el0.h)).toFixed(3)} AU²/yr`}
              />
            </>
          )}

          {scenario === 'transfer' && (
            <>
              <MetricCard
                label="Δv Budget"
                value={((Math.abs(tr.plan.dv1) + Math.abs(tr.plan.dv2)) * KMS_PER_AU_PER_YR).toFixed(2)}
                unit="km/s"
                color="#fb7185"
                sublabel={`Δv₁ = ${(tr.plan.dv1 * KMS_PER_AU_PER_YR).toFixed(2)} · Δv₂ = ${(tr.plan.dv2 * KMS_PER_AU_PER_YR).toFixed(2)}`}
              />
              <MetricCard
                label="Time of Flight"
                value={(tr.plan.timeOfFlightYr * DAYS_PER_YEAR).toFixed(0)}
                unit="days"
                color="#34d399"
                sublabel={`transfer a = ${tr.plan.aTransfer.toFixed(3)} AU`}
              />
              <MetricCard
                label="Phase Angle φ"
                value={`${(trAngles.phase * RAD2DEG).toFixed(1)}`}
                unit="°"
                color="#a78bfa"
                sublabel={
                  tr.phase === 'parked'
                    ? `launch at ${(tr.plan.phaseAngleRad * RAD2DEG).toFixed(1)}° · in ${trDaysToWindow.toFixed(0)} d`
                    : `windows every ${(tr.plan.synodicPeriodYr * DAYS_PER_YEAR).toFixed(0)} d (synodic)`
                }
              />
              <MetricCard
                label="Mission"
                value={missionLabel}
                color="#f59e0b"
                sublabel={
                  tr.phase === 'transfer'
                    ? `arrives in ${(((tr.launchT ?? 0) + tr.plan.timeOfFlightYr - tr.t) * DAYS_PER_YEAR).toFixed(0)} d`
                    : tr.phase === 'arrived'
                      ? `offset from ${tr.target.name}: ${Math.abs(tr.missDeg ?? 0).toFixed(2)}°`
                      : `t = ${(tr.t * DAYS_PER_YEAR).toFixed(0)} d`
                }
              />
            </>
          )}

          {scenario === 'three-body' && (
            <>
              <MetricCard
                label="Mass Ratio μ"
                value={tb.mu.toPrecision(3)}
                color="#818cf8"
                sublabel={`Routh limit ${ROUTH_CRITICAL_MU.toFixed(4)}: L4/L5 ${tb.mu < ROUTH_CRITICAL_MU ? 'stable' : 'unstable'}`}
              />
              <MetricCard
                label="Jacobi Constant C"
                value={tb.particles[0].C0.toFixed(5)}
                color="#34d399"
                sublabel={`C_L1 = ${tbJac.L1.toFixed(4)} · C_L4 = ${tbJac.L4.toFixed(4)}`}
              />
              <MetricCard
                label="Jacobi Drift |ΔC|"
                value={tbMaxDrift.toExponential(1)}
                color="#f59e0b"
                sublabel={
                  laggingCount > 0
                    ? `Dormand–Prince 5(4) · ${laggingCount} catching up`
                    : 'adaptive Dormand–Prince 5(4)'
                }
              />
              {tb.preset === 'trojans' || tb.preset === 'routh' ? (
                <MetricCard
                  label="Trojans Near L4"
                  value={`${nearL4}/${tb.particles.length}`}
                  color="#38bdf8"
                  sublabel={
                    nearL4 === tb.particles.length
                      ? 'all still librating around L4'
                      : `${tb.particles.length - nearL4} have left L4`
                  }
                />
              ) : tb.preset === 'horseshoe' ? (
                <MetricCard
                  label="Closest to Planet"
                  value={tb.minDistToPlanet.toFixed(3)}
                  unit="× a"
                  color="#38bdf8"
                  sublabel={
                    goneCount > 0
                      ? `${goneCount}/${tb.particles.length} escaped or collided`
                      : 'all turned back without an encounter'
                  }
                />
              ) : tb.preset === 'l1-saddle' ? (
                <MetricCard
                  label="Left L1"
                  value={`${leftL1}/${tb.particles.length}`}
                  color="#38bdf8"
                  sublabel="released at rest 10⁻⁵ from L1"
                />
              ) : (
                <MetricCard
                  label="Heliocentric a"
                  value={(helioNow.a * JUPITER_A_AU).toFixed(2)}
                  unit="AU"
                  color="#38bdf8"
                  sublabel={`was ${(tb.startHelioA * JUPITER_A_AU).toFixed(2)} AU · v = ${(helioNow.speed * SUN_JUPITER_SPEED_KMS).toFixed(1)} km/s`}
                />
              )}
            </>
          )}
        </div>
      }
      controls={
        <>
          {scenario === 'kepler' && (
            <>
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Orbit Presets</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {KEPLER_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setLaunchR(p.r0);
                        setSpeedRatio(p.k);
                        resetKepler(p.r0, p.k);
                        setRunning(true);
                      }}
                      className={pillBtn(Math.abs(launchR - p.r0) < 1e-6 && Math.abs(speedRatio - p.k) < 1e-6)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <ParameterSlider
                label="Launch Distance r₀"
                value={launchR}
                min={0.3}
                max={3.0}
                step={0.05}
                unit=" AU"
                precision={2}
                onChange={(v) => {
                  setLaunchR(v);
                  resetKepler(v, speedRatio);
                }}
              />
              <ParameterSlider
                label="Launch Speed k = v₀ / v_circ"
                value={speedRatio}
                min={0.3}
                max={1.6}
                step={0.01}
                precision={3}
                hint="Launched sideways: k = 1 circle, k < 1 starts at aphelion, k > 1 at perihelion, k ≥ √2 ≈ 1.414 escapes."
                onChange={(v) => {
                  setSpeedRatio(v);
                  resetKepler(launchR, v);
                }}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setShowSectors((v) => !v)}
                  className={pillBtn(showSectors)}
                >
                  Equal-Area Sectors: {showSectors ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowVectors((v) => !v)}
                  className={pillBtn(showVectors)}
                >
                  Vectors: {showVectors ? 'ON' : 'OFF'}
                </button>
              </div>
            </>
          )}

          {scenario === 'transfer' && (
            <>
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Destination (from Earth)</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {TRANSFER_TARGETS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setTargetId(id);
                        resetTransfer(id);
                        setRunning(true);
                      }}
                      className={pillBtn(targetId === id)}
                    >
                      {planetById(id).name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={tr.phase !== 'parked'}
                  onClick={() => {
                    launchTransfer(runtimeRef.current.transfer);
                    setTelemetryTick((n) => n + 1);
                  }}
                  className="rounded-lg border border-rose-500/45 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Launch Now (Burn 1)
                </button>
                <button
                  type="button"
                  onClick={() => setAutoLaunch((v) => !v)}
                  className={pillBtn(autoLaunch)}
                >
                  Auto-Launch at Window: {autoLaunch ? 'ON' : 'OFF'}
                </button>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500">
                Turn auto-launch off and fire Burn 1 early or late: the craft still reaches the target&apos;s
                orbit after the same time of flight, but the planet isn&apos;t there.
              </p>
            </>
          )}

          {scenario === 'three-body' && (
            <>
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Scenarios</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {THREE_BODY_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setPreset(p.id);
                        setLogMu(Math.log10(threeBodyDefaultMu(p.id)));
                        resetThreeBody(p.id);
                        setFrame(p.id === 'flyby' ? 'inertial' : 'rotating');
                        setRunning(true);
                      }}
                      className={pillBtn(preset === p.id)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <ParameterSlider
                label="Mass Ratio log₁₀ μ"
                value={logMu}
                min={-4}
                max={-1}
                step={0.01}
                precision={2}
                disabled={preset === 'flyby'}
                hint={`μ = m₂/(m₁ + m₂) = ${Math.pow(10, logMu).toPrecision(3)}. Routh limit μ_c = 0.0385 (log₁₀ = −1.41). Sun–Jupiter −3.02, Earth–Moon −1.92.`}
                onChange={(v) => {
                  setLogMu(v);
                  resetThreeBody(preset, Math.pow(10, v));
                }}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setFrame('rotating')}
                  className={pillBtn(frame === 'rotating')}
                >
                  Rotating Frame
                </button>
                <button
                  type="button"
                  onClick={() => setFrame('inertial')}
                  className={pillBtn(frame === 'inertial')}
                >
                  Inertial Frame
                </button>
                <button
                  type="button"
                  onClick={() => setShowForbidden((v) => !v)}
                  className={pillBtn(showForbidden)}
                >
                  Forbidden Region: {showForbidden ? 'ON' : 'OFF'}
                </button>
              </div>
            </>
          )}
        </>
      }
    />
  );
}
