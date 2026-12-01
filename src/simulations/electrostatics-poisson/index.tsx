import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { LabShell } from '../../components/LabShell';
import { LivePlot } from '../../components/LivePlot';
import { MetricCard } from '../../components/MetricCard';
import { useShared, useSharedObject } from '../../components/share';
import { bool, json, num, oneOf, refine, type Field } from '../../engine/share';
import { ParameterSlider } from '../../components/ParameterSlider';
import { clamp, syncCanvasSize } from '../../engine/math';
import type { SimulationEntry } from '../../engine/types';
import { drawElectrostaticsCanvas, electroViewport } from './draw';
import {
  DOMAIN_HALF_X,
  DOMAIN_HALF_Y,
  IMAGE_WALL_X,
  computeCapacitorMetrics,
  computeShieldingMetrics,
  configurePoissonProblem,
  createPoissonGrid,
  exactImageSurfaceChargeNcM2,
  launchTestProbe,
  measureWallSurfaceChargeProfile,
  sampleFieldAt,
  solvePoissonSOR,
  stepTestProbe,
  type CapacitorConfig,
  type ElectrostaticsScenario,
  type ImageChargeConfig,
  type PointCharge2D,
  type ShieldingConfig,
  type ShieldingSubmode,
  type TestProbeParticle,
} from './physics';

/** Keeps the shielding scenario's external charge outside the cage's outer wall (r > 0.56 m from (−0.35, 0)). */
function outsideCage(x: number, y: number): [number, number] {
  const dx = x - -0.35;
  const r = Math.hypot(dx, y);
  if (r >= 0.58) return [x, y];
  const scale = 0.58 / Math.max(1e-4, r);
  return [-0.35 + dx * scale, y * scale];
}

/** The shielding scenario's external charge: a near-zero λ snaps to 0.5 nC/m (its slider's rule). */
const extCharge = (v: number) => (Math.abs(v) < 0.2 ? 0.5 : v);

/** A free charge's |λ| stays within its slider's 0.4–3.5 nC/m, keeping its sign. */
const freeCharge = (v: number) => (v < 0 ? -1 : 1) * Math.min(3.5, Math.max(0.4, Math.abs(v)));

const MAX_SHARED_CHARGES = 8;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Free charges in a share link as [[x, y, λ], …] (m, m, nC/m), each kept inside the drag bounds. */
const CHARGES_FIELD: Field<PointCharge2D[]> = {
  parse(raw) {
    const list = json((v) => (Array.isArray(v) ? v : undefined)).parse(raw);
    if (!list || list.length === 0 || list.length > MAX_SHARED_CHARGES) return undefined;
    const xs = num(-DOMAIN_HALF_X + 0.14, DOMAIN_HALF_X - 0.14);
    const ys = num(-DOMAIN_HALF_Y + 0.14, DOMAIN_HALF_Y - 0.14);
    const qs = num(-3.5, 3.5);
    const charges: PointCharge2D[] = [];
    for (const [i, item] of list.entries()) {
      if (!Array.isArray(item) || item.length !== 3) return undefined;
      const [x, y, q] = [xs.parse(String(item[0])), ys.parse(String(item[1])), qs.parse(String(item[2]))];
      if (x === undefined || y === undefined || q === undefined) return undefined;
      charges.push({ id: i + 1, x, y, qNcPerM: freeCharge(q) });
    }
    return charges;
  },
  format: (charges) => JSON.stringify(charges.map((c) => [round3(c.x), round3(c.y), round3(c.qNcPerM)])),
};

const CHARGE_PRESETS: { id: string; label: string; charges: PointCharge2D[] }[] = [
  {
    id: 'dipole',
    label: 'Electric Dipole (+/−)',
    charges: [
      { id: 1, x: -0.45, y: 0.0, qNcPerM: 1.6 },
      { id: 2, x: 0.45, y: 0.0, qNcPerM: -1.6 },
    ],
  },
  {
    id: 'like-pair',
    label: 'Repelling Pair (+/+)',
    charges: [
      { id: 1, x: -0.45, y: 0.0, qNcPerM: 1.5 },
      { id: 2, x: 0.45, y: 0.0, qNcPerM: 1.5 },
    ],
  },
  {
    id: 'quadrupole',
    label: '2D Quadrupole',
    charges: [
      { id: 1, x: -0.42, y: 0.36, qNcPerM: 1.6 },
      { id: 2, x: 0.42, y: 0.36, qNcPerM: -1.6 },
      { id: 3, x: -0.42, y: -0.36, qNcPerM: -1.6 },
      { id: 4, x: 0.42, y: -0.36, qNcPerM: 1.6 },
    ],
  },
];

export function ElectrostaticsPoissonLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useShared<ElectrostaticsScenario>(
    'scenario',
    'charges',
    oneOf(['charges', 'capacitor', 'image-charge', 'shielding']),
  );
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);

  // Visual overlays
  const [showEquipotentials, setShowEquipotentials] = useShared('equipotentials', true, bool);
  const [showFieldLines, setShowFieldLines] = useShared('lines', true, bool);
  const [showVectors, setShowVectors] = useShared('vectors', false, bool);

  // 1. Free charges state
  const [charges, setCharges] = useShared<PointCharge2D[]>('charges', CHARGE_PRESETS[0].charges, CHARGES_FIELD);

  // 2. Capacitor state
  const [capCfg, setCapCfg] = useSharedObject<CapacitorConfig>(
    { voltageDiffV: 20.0, plateGapM: 0.45, plateLengthM: 1.8, dielectricEpsR: 3.5, slabInsertion: 0.5 },
    {
      voltageDiffV: num(6, 40),
      plateGapM: num(0.25, 0.85),
      dielectricEpsR: num(1, 7.5),
      slabInsertion: num(0, 1),
    },
    'cap',
  );

  // 3. Method-of-Images state
  const [imgCfg, setImgCfg] = useSharedObject<ImageChargeConfig>(
    { chargeX: 0.15, chargeY: 0.0, qNcPerM: 1.5, showGhostImage: true },
    {
      // The drag bounds
      chargeX: num(IMAGE_WALL_X + 0.2, IMAGE_WALL_X + 1.6),
      chargeY: num(-0.68, 0.68),
      qNcPerM: num(0.5, 3.5),
      showGhostImage: bool,
    },
    'img',
  );

  // 4. Shielding / Lightning-rod state
  // The external charge's position is pushed outside the cage on mount (outsideCage)
  const [shCfg, setShCfg] = useSharedObject<ShieldingConfig>(
    { submode: 'cage-closed', extChargeX: 0.55, extChargeY: 0.0, extChargeNcPerM: 2.2, overheadPlateV: 40.0 },
    {
      submode: oneOf(['cage-closed', 'cage-gap', 'lightning-rod']),
      extChargeX: num(-DOMAIN_HALF_X + 0.14, DOMAIN_HALF_X - 0.14),
      extChargeY: num(-DOMAIN_HALF_Y + 0.14, DOMAIN_HALF_Y - 0.14),
      extChargeNcPerM: refine(num(-3.5, 3.5), extCharge),
      overheadPlateV: num(12, 60),
    },
    'shield',
  );

  const [telemetryTick, setTelemetryTick] = useState(0);

  // Refs for RAF loop
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const scenarioRef = useRef(scenario);
  scenarioRef.current = scenario;

  const chargesRef = useRef(charges);
  chargesRef.current = charges;
  const capCfgRef = useRef(capCfg);
  capCfgRef.current = capCfg;
  const imgCfgRef = useRef(imgCfg);
  imgCfgRef.current = imgCfg;
  const shCfgRef = useRef(shCfg);
  shCfgRef.current = shCfg;
  const flagsRef = useRef({ showEquipotentials, showFieldLines, showVectors });
  flagsRef.current = { showEquipotentials, showFieldLines, showVectors };

  const dragRef = useRef<
    { kind: 'charge'; id: number } | { kind: 'image' } | { kind: 'shield-ext' } | null
  >(null);

  // Lazy init: an expression passed to useRef is re-evaluated on every render, which would
  // allocate (and discard) a full ~400 KB Poisson grid per telemetry tick and drag move
  const [initialRuntime] = useState<{
    grid: ReturnType<typeof createPoissonGrid>;
    probe: TestProbeParticle | null;
    probeMaxEnergyErr: number;
  }>(() => ({
    grid: createPoissonGrid(),
    probe: null,
    probeMaxEnergyErr: 0,
  }));
  const runtimeRef = useRef(initialRuntime);

  const rebuildAndConverge = useCallback(
    (
      sc: ElectrostaticsScenario,
      ch: PointCharge2D[],
      cap: CapacitorConfig,
      img: ImageChargeConfig,
      sh: ShieldingConfig,
      sweeps = 220,
      coldStart = false,
    ) => {
      const g = runtimeRef.current.grid;
      // Any rebuild changes V under a flying probe, invalidating its ½v² + (q/m)V baseline
      runtimeRef.current.probe = null;
      configurePoissonProblem(g, sc, ch, cap, img, sh, coldStart);
      solvePoissonSOR(g, sweeps, 1.88);
      setTelemetryTick((n) => n + 1);
    },
    [],
  );

  // Initial full Poisson solve on mount (from a share link's setup, the external charge moved
  // out of the cage like a drag would)
  useEffect(() => {
    const sh = shCfgRef.current;
    const [cx, cy] = outsideCage(sh.extChargeX, sh.extChargeY);
    if (cx !== sh.extChargeX || cy !== sh.extChargeY) {
      shCfgRef.current = { ...sh, extChargeX: cx, extChargeY: cy };
      setShCfg(shCfgRef.current);
    }
    rebuildAndConverge(
      scenarioRef.current,
      chargesRef.current,
      capCfgRef.current,
      imgCfgRef.current,
      shCfgRef.current,
      320,
      true,
    );
  }, [rebuildAndConverge, setShCfg]);

  const spawnTestCharge = useCallback(() => {
    const g = runtimeRef.current.grid;
    // Settle V before snapshotting the probe's ½v² + (q/m)V baseline. Right after a slider move
    // SOR is still relaxing, and V changing under the probe reads as a ~1 J/kg "drift". Settling
    // to 1e-4 V gives the same ~0.04 J/kg as full convergence (the rest is grid error), for
    // ~300 sweeps (~20 ms) at worst and nothing when the field has already settled.
    for (let b = 0; b < 20 && g.lastMaxResidualV > 1e-4; b++) solvePoissonSOR(g, 30, 1.88);
    // Release slightly off-axis above dipole midpoint so curved streamline vs inertial path is vivid!
    const p = launchTestProbe(g, -0.22, 0.34, 1.0);
    runtimeRef.current.probe = p;
    runtimeRef.current.probeMaxEnergyErr = 0;
    setTelemetryTick((n) => n + 1);
  }, []);

  const advance = useCallback((dtReal: number) => {
    const rt = runtimeRef.current;
    // Polish Poisson convergence continuously (warm-started)
    if (rt.grid.lastMaxResidualV > 1e-7) {
      solvePoissonSOR(rt.grid, 24, 1.88);
    }
    if (rt.probe && rt.probe.active) {
      const activeCharges =
        scenarioRef.current === 'charges'
          ? chargesRef.current
          : scenarioRef.current === 'image-charge'
            ? [{ id: 1, x: imgCfgRef.current.chargeX, y: imgCfgRef.current.chargeY, qNcPerM: imgCfgRef.current.qNcPerM }]
            : [];
      stepTestProbe(rt.probe, rt.grid, dtReal * 0.12, activeCharges);
      if (rt.probe.active) {
        const s = sampleFieldAt(rt.grid, rt.probe.x, rt.probe.y);
        const eNow =
          0.5 * (rt.probe.vx * rt.probe.vx + rt.probe.vy * rt.probe.vy) + rt.probe.qOverM * s.v;
        rt.probeMaxEnergyErr = Math.max(
          rt.probeMaxEnergyErr,
          Math.abs(eNow - rt.probe.initialEnergyPerMass),
        );
      }
    }
  }, []);

  const drawNow = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = syncCanvasSize(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    const rt = runtimeRef.current;
    drawElectrostaticsCanvas(
      ctx,
      width,
      height,
      rt.grid,
      scenarioRef.current,
      chargesRef.current,
      capCfgRef.current,
      imgCfgRef.current,
      shCfgRef.current,
      rt.probe,
      flagsRef.current,
    );
    ctx.restore();
  }, []);

  useEffect(() => {
    let rafId = 0;
    let last = performance.now();
    let frame = 0;
    const loop = (now: number) => {
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      if (runningRef.current) {
        advance(dt * speedRef.current);
        frame++;
        if (frame % 5 === 0) setTelemetryTick((n) => n + 1);
      }
      drawNow();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [advance, drawNow]);

  // Pointer dragging for point charges
  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const sc = scenarioRef.current;
    if (sc === 'capacitor') return;
    if (sc === 'shielding' && shCfgRef.current.submode === 'lightning-rod') return;

    const rect = e.currentTarget.getBoundingClientRect();
    const vp = electroViewport(rect.width, rect.height);
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    if (sc === 'charges') {
      let bestId: number | null = null;
      let bestDist = 20;
      for (const c of chargesRef.current) {
        const d = Math.hypot(px - vp.toPx(c.x), py - vp.toPy(c.y));
        if (d <= bestDist) {
          bestDist = d;
          bestId = c.id;
        }
      }
      if (bestId !== null) {
        dragRef.current = { kind: 'charge', id: bestId };
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    } else if (sc === 'image-charge') {
      const ic = imgCfgRef.current;
      if (Math.hypot(px - vp.toPx(ic.chargeX), py - vp.toPy(ic.chargeY)) <= 22) {
        dragRef.current = { kind: 'image' };
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    } else if (sc === 'shielding') {
      const sh = shCfgRef.current;
      if (Math.hypot(px - vp.toPx(sh.extChargeX), py - vp.toPy(sh.extChargeY)) <= 22) {
        dragRef.current = { kind: 'shield-ext' };
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const sc = scenarioRef.current;
    const rect = e.currentTarget.getBoundingClientRect();
    const vp = electroViewport(rect.width, rect.height);
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    if (dragRef.current) {
      const wx = clamp(vp.fromPx(px), -DOMAIN_HALF_X + 0.14, DOMAIN_HALF_X - 0.14);
      const wy = clamp(vp.fromPy(py), -DOMAIN_HALF_Y + 0.14, DOMAIN_HALF_Y - 0.14);

      if (dragRef.current.kind === 'charge') {
        const targetId = dragRef.current.id;
        const next = chargesRef.current.map((c) =>
          c.id === targetId ? { ...c, x: wx, y: wy } : c,
        );
        setCharges(next);
        chargesRef.current = next;
        runtimeRef.current.probe = null;
        rebuildAndConverge(sc, next, capCfgRef.current, imgCfgRef.current, shCfgRef.current, 90);
      } else if (dragRef.current.kind === 'image') {
        const next = {
          ...imgCfgRef.current,
          // Match the 'Distance From Wall d' slider range (0.2–1.6 m)
          chargeX: clamp(wx, IMAGE_WALL_X + 0.2, IMAGE_WALL_X + 1.6),
          chargeY: clamp(wy, -0.68, 0.68),
        };
        setImgCfg(next);
        imgCfgRef.current = next;
        rebuildAndConverge(sc, chargesRef.current, capCfgRef.current, next, shCfgRef.current, 90);
      } else {
        const [cx, cy] = outsideCage(wx, wy);
        const next = { ...shCfgRef.current, extChargeX: cx, extChargeY: cy };
        setShCfg(next);
        shCfgRef.current = next;
        rebuildAndConverge(sc, chargesRef.current, capCfgRef.current, imgCfgRef.current, next, 90);
      }
      return;
    }

    let hover = false;
    if (sc === 'charges') {
      hover = chargesRef.current.some(
        (c) => Math.hypot(px - vp.toPx(c.x), py - vp.toPy(c.y)) <= 20,
      );
    } else if (sc === 'image-charge') {
      hover =
        Math.hypot(px - vp.toPx(imgCfgRef.current.chargeX), py - vp.toPy(imgCfgRef.current.chargeY)) <= 22;
    } else if (sc === 'shielding' && shCfgRef.current.submode !== 'lightning-rod') {
      hover =
        Math.hypot(px - vp.toPx(shCfgRef.current.extChargeX), py - vp.toPy(shCfgRef.current.extChargeY)) <= 22;
    }
    e.currentTarget.style.cursor = hover ? 'grab' : 'default';
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current) {
      dragRef.current = null;
      solvePoissonSOR(runtimeRef.current.grid, 160, 1.88);
      setTelemetryTick((n) => n + 1);
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  // Telemetry & diagnostic profiles
  const g = runtimeRef.current.grid;
  const originSample = sampleFieldAt(g, 0, 0);
  const capMetrics = computeCapacitorMetrics(g, capCfg);
  const imgProf = scenario === 'image-charge' ? measureWallSurfaceChargeProfile(g) : null;
  const imgExactArr = imgProf
    ? imgProf.yValues.map((y) => exactImageSurfaceChargeNcM2(y, imgCfg))
    : [];
  const shMetrics = scenario === 'shielding' ? computeShieldingMetrics(g, shCfg) : null;

  // Midplane E_y(x) profile across capacitor gap (x ∈ [−1.3, +1.3] m at y = 0)
  const capProfile = (() => {
    if (scenario !== 'capacitor') return { xs: [] as number[], eMag: [] as number[], dDisplacement: [] as number[] };
    const xs: number[] = [];
    const eMag: number[] = [];
    const dDisplacement: number[] = [];
    for (let k = 0; k <= 104; k++) {
      const x = -1.3 + (k / 104) * 2.6;
      xs.push(x);
      const s = sampleFieldAt(g, x, 0);
      const em = Math.hypot(s.ex, s.ey);
      const halfLen = 0.5 * capCfg.plateLengthM;
      const xSlabL = halfLen - capCfg.slabInsertion * capCfg.plateLengthM;
      const inSlab = x >= xSlabL && x <= halfLen ? capCfg.dielectricEpsR : 1.0;
      eMag.push(em);
      dDisplacement.push(em * inSlab);
    }
    return { xs, eMag, dDisplacement };
  })();

  const pillBtn = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active
        ? 'border-rose-500/45 bg-rose-500/15 text-rose-200'
        : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
    }`;

  return (
    <LabShell
      meta={meta}
      running={running}
      speed={speed}
      onToggleRun={() => setRunning((r) => !r)}
      onStep={() => {
        setRunning(false);
        advance(0.08);
        setTelemetryTick((n) => n + 1);
      }}
      onReset={() => {
        if (scenario === 'charges') {
          const def = CHARGE_PRESETS[0].charges;
          setCharges(def);
          chargesRef.current = def;
          runtimeRef.current.probe = null;
          rebuildAndConverge('charges', def, capCfg, imgCfg, shCfg, 280, true);
        } else {
          runtimeRef.current.probe = null;
          rebuildAndConverge(scenario, charges, capCfg, imgCfg, shCfg, 280, true);
        }
        setRunning(true);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['charges', 'Dipole & Quadrupole'],
              ['capacitor', 'Capacitor & Dielectric'],
              ['image-charge', 'Method of Images'],
              ['shielding', 'Faraday Cage & Rod'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setScenario(id);
                scenarioRef.current = id;
                runtimeRef.current.probe = null;
                rebuildAndConverge(
                  id,
                  chargesRef.current,
                  capCfgRef.current,
                  imgCfgRef.current,
                  shCfgRef.current,
                  300,
                  true,
                );
                setRunning(true);
              }}
              className={pillBtn(scenario === id)}
            >
              {label}
            </button>
          ))}
        </div>
      }
      canvas={
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="h-[490px] w-full touch-none select-none sm:h-[530px]"
        />
      }
      belowCanvas={
        scenario === 'image-charge' && imgProf ? (
          <LivePlot
            title="Induced Surface Charge σ(y) Along Grounded Wall: 2D Poisson PDE vs. Exact Method of Images"
            yUnit="nC/m²"
            version={telemetryTick}
            x={{ label: 'Position along the wall y', unit: 'm', values: imgProf.yValues }}
            series={[
              { label: 'Poisson PDE σ_PDE(y)', color: '#38bdf8', values: imgProf.sigmaPdeNcM2 },
              {
                label: 'Exact −λd / [π(d² + Δy²)]',
                color: '#fb7185',
                values: imgExactArr,
                dashed: true,
              },
            ]}
          />
        ) : scenario === 'capacitor' ? (
          <LivePlot
            title="Midplane Cross-Section (y = 0): Electric Field |E(x)| vs. Scaled Displacement ε_r|E(x)|"
            yUnit="V/m"
            version={telemetryTick}
            x={{ label: 'Midplane position x', unit: 'm', values: capProfile.xs }}
            series={[
              { label: '|E(x)| (V/m)', color: '#38bdf8', values: capProfile.eMag, unit: '' },
              {
                label: 'ε_r · |E(x)| ( proportional to D )',
                color: '#a78bfa',
                values: capProfile.dDisplacement,
                dashed: true,
              },
            ]}
          />
        ) : undefined
      }
      metrics={
        <div className="grid grid-cols-2 gap-2.5">
          {scenario === 'charges' && (
            <>
              <MetricCard
                label="Origin Potential V(0,0)"
                value={originSample.v.toFixed(2)}
                unit="V"
                color="#fb7185"
                sublabel={`Net Σλ = ${charges.reduce((s, c) => s + c.qNcPerM, 0).toFixed(1)} nC/m`}
              />
              <MetricCard
                label="Origin Field |E(0,0)|"
                value={Math.hypot(originSample.ex, originSample.ey).toFixed(1)}
                unit="V/m"
                color="#38bdf8"
                sublabel={`(${originSample.ex.toFixed(1)}, ${originSample.ey.toFixed(1)}) V/m`}
              />
              <MetricCard
                label="Poisson Residual"
                value={g.lastMaxResidualV.toExponential(1)}
                unit="V"
                color="#34d399"
                sublabel="121×81 Red–Black SOR"
              />
              <MetricCard
                label="Test Probe |ΔE/m|"
                value={
                  runtimeRef.current.probe
                    ? runtimeRef.current.probeMaxEnergyErr.toExponential(1)
                    : '—'
                }
                unit="J/kg"
                color="#f59e0b"
                sublabel={runtimeRef.current.probe ? '½v² + (q/m)V conserved' : 'Click Launch Probe'}
              />
            </>
          )}

          {scenario === 'capacitor' && (
            <>
              <MetricCard
                label="Center Gap Field |E|"
                value={capMetrics.centerFieldVm.toFixed(1)}
                unit="V/m"
                color="#38bdf8"
                sublabel={`Uniform V₀/d = ${(capCfg.voltageDiffV / capCfg.plateGapM).toFixed(1)} V/m`}
              />
              <MetricCard
                label="Stored Energy U'_E"
                value={capMetrics.energyNanoJPerM.toFixed(2)}
                unit="nJ/m"
                color="#f59e0b"
                sublabel="½ ∫∫ ε₀ε_r |∇V|² dA"
              />
              <MetricCard
                label="Total Capacitance C'"
                value={capMetrics.capacitancePfPerM.toFixed(1)}
                unit="pF/m"
                color="#a78bfa"
                sublabel={`Ideal εA/d = ${capMetrics.idealParallelPfPerM.toFixed(1)} pF/m`}
              />
              <MetricCard
                label="Dielectric ε_r"
                value={capCfg.dielectricEpsR.toFixed(1)}
                color="#34d399"
                sublabel={`${Math.round(capCfg.slabInsertion * 100)}% gap filled`}
              />
            </>
          )}

          {scenario === 'image-charge' && imgProf && (
            <>
              <MetricCard
                label="Wall Distance d"
                value={(imgCfg.chargeX - IMAGE_WALL_X).toFixed(2)}
                unit="m"
                color="#38bdf8"
                sublabel={`Image at x' = ${(2 * IMAGE_WALL_X - imgCfg.chargeX).toFixed(2)} m`}
              />
              <MetricCard
                label="Peak Wall σ_PDE"
                value={Math.min(...imgProf.sigmaPdeNcM2).toFixed(3)}
                unit="nC/m²"
                color="#fb7185"
                sublabel={`Exact: ${exactImageSurfaceChargeNcM2(imgCfg.chargeY, imgCfg).toFixed(3)} nC/m²`}
              />
              <MetricCard
                label="Strip Charge ∫σ dy"
                value={imgProf.totalInducedNcPerM.toFixed(2)}
                unit="nC/m"
                color="#34d399"
                sublabel={`Source +λ = +${imgCfg.qNcPerM.toFixed(2)} nC/m`}
              />
              <MetricCard
                label="Image Attraction F'"
                value={(
                  ((imgCfg.qNcPerM * 1e-9) ** 2 /
                    (4 * Math.PI * 8.8541878e-12 * Math.max(0.1, imgCfg.chargeX - IMAGE_WALL_X))) *
                  1e6
                ).toFixed(2)}
                unit="µN/m"
                color="#fb7185"
                sublabel="Pulled toward grounded wall!"
              />
            </>
          )}

          {scenario === 'shielding' && shMetrics && (
            <>
              <MetricCard
                label={shCfg.submode === 'lightning-rod' ? 'Needle Tip |E_tip|' : 'Cavity |E_inside|'}
                value={shMetrics.primaryFieldVm.toFixed(2)}
                unit="V/m"
                color={shCfg.submode === 'lightning-rod' ? '#f59e0b' : '#34d399'}
                sublabel={
                  shCfg.submode === 'lightning-rod'
                    ? 'High-curvature corona apex'
                    : 'At cage center (−0.35, 0)'
                }
              />
              <MetricCard
                label={shCfg.submode === 'lightning-rod' ? 'Smooth Dome |E|' : 'Unshielded Ref |E|'}
                value={shMetrics.referenceFieldVm.toFixed(1)}
                unit="V/m"
                color="#38bdf8"
                sublabel={
                  shCfg.submode === 'lightning-rod' ? 'Low-curvature boss' : 'Without metal shell'
                }
              />
              <MetricCard
                label={shCfg.submode === 'lightning-rod' ? 'Tip Enhancement' : 'Field Penetration'}
                value={
                  shCfg.submode === 'lightning-rod'
                    ? `${(shMetrics.ratioPercent / 100).toFixed(2)}×`
                    : `${shMetrics.ratioPercent.toFixed(2)}%`
                }
                color="#fb7185"
                sublabel={
                  shCfg.submode === 'cage-closed'
                    ? 'Complete Gauss shielding!'
                    : shCfg.submode === 'cage-gap'
                      ? 'Fringing leaks through slot'
                      : 'Sharp tip crowds equipotentials'
                }
              />
              <MetricCard
                label="Poisson Residual"
                value={g.lastMaxResidualV.toExponential(1)}
                unit="V"
                color="#a78bfa"
                sublabel="Dirichlet V = 0 conductors"
              />
            </>
          )}
        </div>
      }
      controls={
        <>
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Field Overlays</span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setShowEquipotentials((v) => !v)}
                className={pillBtn(showEquipotentials)}
              >
                Equipotentials: {showEquipotentials ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => setShowFieldLines((v) => !v)}
                className={pillBtn(showFieldLines)}
              >
                Field Lines: {showFieldLines ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => setShowVectors((v) => !v)}
                className={pillBtn(showVectors)}
              >
                Vector Grid: {showVectors ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          {scenario === 'charges' && (
            <>
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Charge Configurations</span>
                <div className="grid grid-cols-1 gap-1.5">
                  {CHARGE_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setCharges(p.charges);
                        chargesRef.current = p.charges;
                        runtimeRef.current.probe = null;
                        rebuildAndConverge('charges', p.charges, capCfg, imgCfg, shCfg, 260, true);
                      }}
                      className={pillBtn(false)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <ParameterSlider
                label="Primary Charge |λ₁|"
                value={Math.abs(charges[0]?.qNcPerM ?? 1.6)}
                min={0.4}
                max={3.5}
                step={0.1}
                unit=" nC/m"
                precision={1}
                onChange={(v) => {
                  const next = charges.map((c, idx) =>
                    idx === 0 ? { ...c, qNcPerM: (c.qNcPerM >= 0 ? 1 : -1) * v } : c,
                  );
                  setCharges(next);
                  chargesRef.current = next;
                  rebuildAndConverge('charges', next, capCfg, imgCfg, shCfg, 140);
                }}
              />

              <button
                type="button"
                onClick={spawnTestCharge}
                className="w-full rounded-lg border border-amber-500/45 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25"
              >
                Launch Inertial Test Charge (+q_t)
              </button>
            </>
          )}

          {scenario === 'capacitor' && (
            <>
              <ParameterSlider
                label="Plate Voltage V₀"
                value={capCfg.voltageDiffV}
                min={6}
                max={40}
                step={2}
                unit=" V"
                precision={0}
                onChange={(v) => {
                  const next = { ...capCfg, voltageDiffV: v };
                  setCapCfg(next);
                  capCfgRef.current = next;
                  rebuildAndConverge('capacitor', charges, next, imgCfg, shCfg, 200);
                }}
              />
              <ParameterSlider
                label="Plate Separation d"
                value={capCfg.plateGapM}
                min={0.25}
                max={0.85}
                step={0.05}
                unit=" m"
                precision={2}
                onChange={(v) => {
                  const next = { ...capCfg, plateGapM: v };
                  setCapCfg(next);
                  capCfgRef.current = next;
                  rebuildAndConverge('capacitor', charges, next, imgCfg, shCfg, 240);
                }}
              />
              <ParameterSlider
                label="Dielectric Permittivity ε_r"
                value={capCfg.dielectricEpsR}
                min={1.0}
                max={7.5}
                step={0.5}
                precision={1}
                hint="At fixed V₀, inserting ε_r > 1 boosts D = εE, plate charge Q, and C' = εA/d!"
                onChange={(v) => {
                  const next = { ...capCfg, dielectricEpsR: v };
                  setCapCfg(next);
                  capCfgRef.current = next;
                  rebuildAndConverge('capacitor', charges, next, imgCfg, shCfg, 220);
                }}
              />
              <ParameterSlider
                label="Slab Insertion Fraction"
                value={capCfg.slabInsertion}
                min={0.0}
                max={1.0}
                step={0.05}
                precision={2}
                onChange={(v) => {
                  const next = { ...capCfg, slabInsertion: v };
                  setCapCfg(next);
                  capCfgRef.current = next;
                  rebuildAndConverge('capacitor', charges, next, imgCfg, shCfg, 220);
                }}
              />
            </>
          )}

          {scenario === 'image-charge' && (
            <>
              <ParameterSlider
                label="Source Charge +λ"
                value={imgCfg.qNcPerM}
                min={0.5}
                max={3.5}
                step={0.1}
                unit=" nC/m"
                precision={1}
                onChange={(v) => {
                  const next = { ...imgCfg, qNcPerM: v };
                  setImgCfg(next);
                  imgCfgRef.current = next;
                  rebuildAndConverge('image-charge', charges, capCfg, next, shCfg, 160);
                }}
              />
              <ParameterSlider
                label="Distance From Wall d"
                value={imgCfg.chargeX - IMAGE_WALL_X}
                min={0.2}
                max={1.6}
                step={0.05}
                unit=" m"
                precision={2}
                hint="Move closer to watch σ(y) sharpen into a tall Lorentzian spike!"
                onChange={(d) => {
                  const next = { ...imgCfg, chargeX: IMAGE_WALL_X + d };
                  setImgCfg(next);
                  imgCfgRef.current = next;
                  rebuildAndConverge('image-charge', charges, capCfg, next, shCfg, 180);
                }}
              />
              <button
                type="button"
                onClick={() => setImgCfg((c) => ({ ...c, showGhostImage: !c.showGhostImage }))}
                className={pillBtn(imgCfg.showGhostImage)}
              >
                Ghost Image Charge (−q): {imgCfg.showGhostImage ? 'SHOWN' : 'HIDDEN'}
              </button>
            </>
          )}

          {scenario === 'shielding' && (
            <>
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Conductor Geometry</span>
                <div className="grid grid-cols-1 gap-1.5">
                  {(
                    [
                      ['cage-closed', 'Closed Faraday Cage (V = 0)'],
                      ['cage-gap', 'Slotted Cage (Aperture Leakage)'],
                      ['lightning-rod', 'Sharp Lightning Rod vs. Smooth Dome'],
                    ] as [ShieldingSubmode, string][]
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        const next = { ...shCfg, submode: m };
                        setShCfg(next);
                        shCfgRef.current = next;
                        rebuildAndConverge('shielding', charges, capCfg, imgCfg, next, 320, true);
                      }}
                      className={pillBtn(shCfg.submode === m)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {shCfg.submode === 'lightning-rod' ? (
                <ParameterSlider
                  label="Overhead Cloud Potential"
                  value={shCfg.overheadPlateV}
                  min={12}
                  max={60}
                  step={2}
                  unit=" V"
                  precision={0}
                  onChange={(v) => {
                    const next = { ...shCfg, overheadPlateV: v };
                    setShCfg(next);
                    shCfgRef.current = next;
                    rebuildAndConverge('shielding', charges, capCfg, imgCfg, next, 200);
                  }}
                />
              ) : (
                <ParameterSlider
                  label="External Charge λ_ext"
                  value={shCfg.extChargeNcPerM}
                  min={-3.5}
                  max={3.5}
                  step={0.25}
                  unit=" nC/m"
                  precision={2}
                  onChange={(v) => {
                    const next = { ...shCfg, extChargeNcPerM: extCharge(v) };
                    setShCfg(next);
                    shCfgRef.current = next;
                    rebuildAndConverge('shielding', charges, capCfg, imgCfg, next, 180);
                  }}
                />
              )}
            </>
          )}
        </>
      }
    />
  );
}
