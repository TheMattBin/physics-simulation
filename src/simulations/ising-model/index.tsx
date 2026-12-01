import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { LabShell } from '../../components/LabShell';
import { LivePlot } from '../../components/LivePlot';
import { useShared, useSharedObject } from '../../components/share';
import { bool, num, oneOf, type Field } from '../../engine/share';
import { MetricCard } from '../../components/MetricCard';
import { ParameterSlider } from '../../components/ParameterSlider';
import { clamp, syncCanvasSize } from '../../engine/math';
import { RingBuffer } from '../../engine/ringBuffer';
import type { SimulationEntry } from '../../engine/types';
import { drawIsingCanvas, spinBoxLayout } from './draw';
import {
  ONSAGER_TC,
  computeInstantObservables,
  computeSpinCorrelationProfile,
  createIsingLattice,
  onsagerEnergyPerSpin,
  onsagerSpontaneousMag,
  paintSpinDroplet,
  resetLatticeSpins,
  resetWolffClusterScale,
  stepMetropolisSweep,
  stepWolffSweep,
  type IsingConfig,
  type IsingScenario,
  type McAlgorithm,
  type PhaseSamplePoint,
} from './physics';

const PLOT_CAP = 260;
const MANUAL_FIELD_MAX = 1.2;

/** Exact Onsager T_c ≈ 2.269185, so |m|_Onsager = 0.000 out of the box. */
const DEFAULT_CFG: IsingConfig = { temperature: ONSAGER_TC, externalField: 0, coupling: 1, algorithm: 'wolff' };

/** ±1 (the coupling J's sign, the paint brush's spin) in a share link. */
const SIGN_FIELD: Field<1 | -1> = {
  parse: (raw) => (raw === '1' ? 1 : raw === '-1' ? -1 : undefined),
  format: (v) => String(v),
};
const MANUAL_TRAIL_CAP = 900;
const AUTO_TRAIL_CAP = 2400;

interface HysteresisSample {
  h: number;
  m: number;
  phase: number;
}

export function IsingModelLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useShared<IsingScenario>('scenario', 'phase', oneOf(['phase', 'hysteresis', 'correlations']));
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);

  const [cfg, setCfg] = useSharedObject<IsingConfig>(DEFAULT_CFG, {
    temperature: num(0.5, 4.5),
    externalField: num(-MANUAL_FIELD_MAX, MANUAL_FIELD_MAX),
    coupling: SIGN_FIELD,
    algorithm: oneOf(['metropolis', 'wolff']),
  });

  const [showClusterHighlight, setShowClusterHighlight] = useShared('clusters', true, bool);
  const [brushSpin, setBrushSpin] = useShared<1 | -1>('brush', 1, SIGN_FIELD);

  // Hysteresis sweep controls
  const [autoSweepField, setAutoSweepField] = useShared('autoSweep', true, bool);
  const [fieldAmplitude, setFieldAmplitude] = useShared('hMax', 0.55, num(0.2, 1.2));
  const [cycleRateHz, setCycleRateHz] = useShared('sweepHz', 0.14, num(0.05, 0.4));

  const [telemetryTick, setTelemetryTick] = useState(0);

  // Refs for zero-remount RAF loop
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const scenarioRef = useRef(scenario);
  scenarioRef.current = scenario;

  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const showClusterRef = useRef(showClusterHighlight);
  showClusterRef.current = showClusterHighlight;
  const brushSpinRef = useRef(brushSpin);
  brushSpinRef.current = brushSpin;
  const hystCtrlRef = useRef({ autoSweepField, fieldAmplitude, cycleRateHz });
  hystCtrlRef.current = { autoSweepField, fieldAmplitude, cycleRateHz };

  const paintingRef = useRef(false);

  // Lazy-initialized persistent runtime state (allocated once!)
  const [initialRuntime] = useState(() => {
    const lat = createIsingLattice('random', 2026);
    for (let i = 0; i < 24; i++) stepWolffSweep(lat, DEFAULT_CFG);
    return {
      lattice: lat,
      sweepAccumulator: 0,
      hysteresisTotalPhase: 0, // monotonically unwrapped ∫ 2π f dt so low-f loop pruning is exact
      hysteresisTrail: [] as HysteresisSample[],
      recordedPoints: [] as PhaseSamplePoint[],
      correlationProfile: computeSpinCorrelationProfile(lat, 1, 32),
      corrEnsembleCount: 1,
      burnInRemaining: 0,
      runningAvgMag: 0,
      runningAvgEnergy: 0,
      runningSamples: 0,
    };
  });
  const runtimeRef = useRef(initialRuntime);

  const [buffers] = useState(() => ({
    magSeries: new RingBuffer<number>(PLOT_CAP),
    energySeries: new RingBuffer<number>(PLOT_CAP),
    sweepSeries: new RingBuffer<number>(PLOT_CAP),
  }));

  /** Fresh spins restart the sweep count, so the time series (and its CSV) starts over too. */
  const resetSpins = useCallback(
    (init: Parameters<typeof resetLatticeSpins>[1]) => {
      resetLatticeSpins(runtimeRef.current.lattice, init);
      buffers.magSeries.clear();
      buffers.energySeries.clear();
      buffers.sweepSeries.clear();
    },
    [buffers],
  );

  const resetEnsembleAndBurnIn = useCallback((nextCfg?: IsingConfig) => {
    const rt = runtimeRef.current;
    const c = nextCfg ?? cfgRef.current;
    resetWolffClusterScale(rt.lattice);
    rt.burnInRemaining = c.algorithm === 'wolff' ? 18 : 65;
    rt.runningAvgMag = 0;
    rt.runningAvgEnergy = 0;
    rt.runningSamples = 0;
    rt.corrEnsembleCount = 0;
    rt.correlationProfile = computeSpinCorrelationProfile(rt.lattice, c.coupling, 32);
  }, []);

  // The boot lattice is equilibrated for the default setup only; a share link's temperature,
  // field, coupling or algorithm starts a fresh burn-in before the averages count
  useEffect(() => {
    const c = cfgRef.current;
    const d = DEFAULT_CFG;
    if (c.temperature !== d.temperature || c.externalField !== d.externalField || c.coupling !== d.coupling || c.algorithm !== d.algorithm) {
      resetEnsembleAndBurnIn(c);
    }
  }, [resetEnsembleAndBurnIn]);

  const recordPostSweepObservables = useCallback(
    (activeCfg: IsingConfig, sc: IsingScenario) => {
      const rt = runtimeRef.current;
      const obs = computeInstantObservables(rt.lattice, activeCfg);
      buffers.sweepSeries.push(rt.lattice.sweeps);
      buffers.magSeries.push(sc === 'hysteresis' ? obs.magnetization : obs.orderParameter);
      buffers.energySeries.push(obs.energyPerSpin);

      if (rt.burnInRemaining > 0) {
        rt.burnInRemaining -= 1;
      } else {
        rt.runningAvgMag += obs.orderParameter;
        rt.runningAvgEnergy += obs.energyPerSpin;
        rt.runningSamples += 1;
      }

      if (sc === 'correlations') {
        const snap = computeSpinCorrelationProfile(rt.lattice, activeCfg.coupling, 32);
        if (activeCfg.algorithm === 'wolff' && rt.burnInRemaining <= 0) {
          // Stationary equilibrium ensemble average -> smooth power-law / plateau curve
          rt.corrEnsembleCount += 1;
          const w = 1 / rt.corrEnsembleCount;
          for (let r = 0; r < snap.length; r++) {
            rt.correlationProfile[r] += (snap[r] - rt.correlationProfile[r]) * w;
          }
        } else {
          // Non-equilibrium quench coarsening or burn-in -> responsive EMA
          const alpha = 0.18;
          for (let r = 0; r < snap.length; r++) {
            rt.correlationProfile[r] += (snap[r] - rt.correlationProfile[r]) * alpha;
          }
        }
      }

      if (sc === 'hysteresis') {
        const trail = rt.hysteresisTrail;
        const last = trail.length > 0 ? trail[trail.length - 1] : null;
        if (
          !last ||
          Math.abs(activeCfg.externalField - last.h) >= 0.002 ||
          Math.abs(obs.magnetization - last.m) >= 0.004
        ) {
          trail.push({
            h: activeCfg.externalField,
            m: obs.magnetization,
            phase: rt.hysteresisTotalPhase,
          });
        }
        if (hystCtrlRef.current.autoSweepField) {
          // Retain ~1.08 full field cycles at ANY sweep frequency (including 0.05 Hz = 20 s period)
          const minPhase = rt.hysteresisTotalPhase - 2.16 * Math.PI;
          let dropCount = 0;
          while (dropCount < trail.length - 2 && trail[dropCount].phase < minPhase) {
            dropCount++;
          }
          if (dropCount > 0) trail.splice(0, dropCount);
          if (trail.length > AUTO_TRAIL_CAP) trail.splice(0, trail.length - AUTO_TRAIL_CAP);
        } else if (trail.length > MANUAL_TRAIL_CAP) {
          trail.splice(0, trail.length - MANUAL_TRAIL_CAP);
        }
      }
    },
    [buffers],
  );

  const advance = useCallback(
    (dtReal: number) => {
      const rt = runtimeRef.current;
      const sc = scenarioRef.current;
      let activeCfg = cfgRef.current;

      if (sc === 'hysteresis') {
        const hc = hystCtrlRef.current;
        if (hc.autoSweepField) {
          rt.hysteresisTotalPhase += 2 * Math.PI * hc.cycleRateHz * dtReal;
          const hNow = hc.fieldAmplitude * Math.sin(rt.hysteresisTotalPhase);
          activeCfg = { ...activeCfg, externalField: hNow, coupling: 1, algorithm: 'metropolis' };
          cfgRef.current = activeCfg;
        } else {
          activeCfg = { ...activeCfg, coupling: 1, algorithm: 'metropolis' };
        }
      }

      const ratePerSec = activeCfg.algorithm === 'wolff' && sc !== 'hysteresis' ? 14 : 32;
      rt.sweepAccumulator += dtReal * ratePerSec;
      const nSweeps = Math.min(12, Math.floor(rt.sweepAccumulator));
      rt.sweepAccumulator -= nSweeps;

      for (let s = 0; s < nSweeps; s++) {
        if (activeCfg.algorithm === 'wolff' && sc !== 'hysteresis') {
          stepWolffSweep(rt.lattice, activeCfg);
        } else {
          stepMetropolisSweep(rt.lattice, activeCfg);
        }
        recordPostSweepObservables(activeCfg, sc);
      }
    },
    [recordPostSweepObservables],
  );

  // Deterministic 1-sweep Step handler (never runs 2–3 sweeps or leaves h readout stale)
  const stepSingleSweep = useCallback(() => {
    const rt = runtimeRef.current;
    const sc = scenarioRef.current;
    rt.sweepAccumulator = 0;
    let activeCfg = cfgRef.current;

    if (sc === 'hysteresis') {
      const hc = hystCtrlRef.current;
      if (hc.autoSweepField) {
        rt.hysteresisTotalPhase += 2 * Math.PI * hc.cycleRateHz * (1 / 32);
        const hNow = hc.fieldAmplitude * Math.sin(rt.hysteresisTotalPhase);
        activeCfg = { ...activeCfg, externalField: hNow, coupling: 1, algorithm: 'metropolis' };
        cfgRef.current = activeCfg;
        setCfg(activeCfg);
      } else {
        activeCfg = { ...activeCfg, coupling: 1, algorithm: 'metropolis' };
      }
    }

    if (activeCfg.algorithm === 'wolff' && sc !== 'hysteresis') {
      stepWolffSweep(rt.lattice, activeCfg);
    } else {
      stepMetropolisSweep(rt.lattice, activeCfg);
    }
    recordPostSweepObservables(activeCfg, sc);
    setTelemetryTick((n) => n + 1);
  }, [recordPostSweepObservables]);

  const drawNow = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = syncCanvasSize(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    const rt = runtimeRef.current;
    const hc = hystCtrlRef.current;
    drawIsingCanvas(ctx, width, height, rt.lattice, cfgRef.current, scenarioRef.current, {
      showClusterHighlight: showClusterRef.current,
      recordedPoints: rt.recordedPoints,
      hysteresisTrail: rt.hysteresisTrail,
      hysteresisSpan: hc.autoSweepField ? hc.fieldAmplitude : MANUAL_FIELD_MAX,
      correlationProfile: rt.correlationProfile,
    });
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
        if (frame % 4 === 0) {
          if (scenarioRef.current === 'hysteresis' && hystCtrlRef.current.autoSweepField) {
            setCfg((prev) => ({ ...prev, externalField: cfgRef.current.externalField }));
          }
          setTelemetryTick((n) => n + 1);
        }
      }
      drawNow();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [advance, drawNow]);

  // Pointer spin-droplet painting on the L×L lattice
  const applyBrushAtPointer = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const lat = runtimeRef.current.lattice;
    const rect = e.currentTarget.getBoundingClientRect();
    const lay = spinBoxLayout(rect.width, rect.height, lat.L);
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    if (px < lay.left || px > lay.left + lay.boxSize || py < lay.top || py > lay.top + lay.boxSize) {
      return false;
    }
    const lx = clamp(Math.floor(((px - lay.left) / lay.boxSize) * lat.L), 0, lat.L - 1);
    const ly = clamp(Math.floor(((py - lay.top) / lay.boxSize) * lat.L), 0, lat.L - 1);
    const spin: 1 | -1 = e.shiftKey
      ? brushSpinRef.current === 1
        ? -1
        : 1
      : brushSpinRef.current;
    paintSpinDroplet(lat, lx, ly, spin, 6);
    resetEnsembleAndBurnIn();
    setTelemetryTick((n) => n + 1);
    return true;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (applyBrushAtPointer(e)) {
      paintingRef.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const lat = runtimeRef.current.lattice;
    const rect = e.currentTarget.getBoundingClientRect();
    const lay = spinBoxLayout(rect.width, rect.height, lat.L);
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const inside =
      px >= lay.left && px <= lay.left + lay.boxSize && py >= lay.top && py <= lay.top + lay.boxSize;
    e.currentTarget.style.cursor = inside ? 'crosshair' : 'default';

    if (paintingRef.current) {
      applyBrushAtPointer(e);
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    paintingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const rt = runtimeRef.current;
  const obs = computeInstantObservables(rt.lattice, cfg);
  const exactMag = Math.abs(cfg.externalField) < 1e-3 ? onsagerSpontaneousMag(cfg.temperature) : null;
  const exactU = Math.abs(cfg.externalField) < 1e-3 ? onsagerEnergyPerSpin(cfg.temperature) : null;
  const avgMag = rt.runningSamples > 0 ? rt.runningAvgMag / rt.runningSamples : obs.orderParameter;

  const pillBtn = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active
        ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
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
        stepSingleSweep();
      }}
      onReset={() => {
        const initState =
          cfg.coupling === -1
            ? 'neel'
            : cfg.temperature < ONSAGER_TC - 1e-6 && scenario !== 'correlations'
              ? 'all-up'
              : 'random';
        resetSpins(initState);
        rt.sweepAccumulator = 0;
        rt.hysteresisTrail = [];
        rt.hysteresisTotalPhase = 0;
        resetEnsembleAndBurnIn();
        setRunning(true);
        setTelemetryTick((n) => n + 1);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['phase', 'Curie Phase Transition'],
              ['hysteresis', 'Magnetic Hysteresis'],
              ['correlations', 'Correlations & Quench'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setScenario(id);
                scenarioRef.current = id;
                let next = cfgRef.current;
                if (id === 'hysteresis') {
                  next = {
                    temperature: 1.65,
                    externalField: 0,
                    coupling: 1,
                    algorithm: 'metropolis',
                  };
                  setCfg(next);
                  cfgRef.current = next;
                  rt.hysteresisTrail = [];
                  rt.hysteresisTotalPhase = 0;
                } else {
                  next = { ...cfgRef.current, externalField: 0 };
                  setCfg(next);
                  cfgRef.current = next;
                }
                resetEnsembleAndBurnIn(next);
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
        <LivePlot
          title="Monte Carlo Time Series: Order Parameter & Internal Energy per Spin u(t)"
          version={telemetryTick}
          x={{ label: 'Monte Carlo sweep', values: buffers.sweepSeries.toArray() }}
          series={[
            {
              label:
                scenario === 'hysteresis'
                  ? 'Magnetization m(t)'
                  : cfg.coupling === 1
                    ? 'Order |m(t)|'
                    : 'Néel Order |m_stag(t)|',
              color: '#34d399',
              values: buffers.magSeries.toArray(),
            },
            {
              label: 'Energy u(t) / |J|',
              color: '#f59e0b',
              values: buffers.energySeries.toArray(),
            },
          ]}
        />
      }
      metrics={
        <div className="grid grid-cols-2 gap-2.5">
          <MetricCard
            label={cfg.coupling === 1 ? 'Magnetization m' : 'Néel Order m_stag'}
            value={(cfg.coupling === 1 ? obs.magnetization : obs.staggeredMag).toFixed(3)}
            color="#34d399"
            sublabel={
              exactMag !== null
                ? `Onsager |m| = ${exactMag.toFixed(3)} · ⟨|m|⟩ = ${avgMag.toFixed(3)}`
                : `External h = ${cfg.externalField >= 0 ? '+' : ''}${cfg.externalField.toFixed(2)}`
            }
          />
          <MetricCard
            label="Energy u = H / N"
            value={obs.energyPerSpin.toFixed(3)}
            unit="|J|"
            color="#f59e0b"
            sublabel={
              exactU !== null
                ? `Onsager u = ${exactU.toFixed(3)} |J|`
                : `Wall density ${(obs.domainWallDensity * 100).toFixed(1)}%`
            }
          />
          <MetricCard
            label="Temperature T / T_c"
            value={(cfg.temperature / ONSAGER_TC).toFixed(3)}
            color="#f59e0b"
            sublabel={`T = ${cfg.temperature.toFixed(3)} (T_c = ${ONSAGER_TC.toFixed(3)})`}
          />
          <MetricCard
            label="Domain Scale ξ_dom"
            value={obs.domainScaleSites.toFixed(1)}
            unit="sites"
            color="#38bdf8"
            sublabel={`${Math.floor(rt.lattice.sweeps)} sweeps (${
              scenario === 'hysteresis' ? 'metropolis' : cfg.algorithm
            })`}
          />
        </div>
      }
      controls={
        <>
          {scenario !== 'hysteresis' && (
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-300">Monte Carlo Sampler</span>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['wolff', 'Wolff Cluster'],
                    ['metropolis', 'Metropolis Spin'],
                  ] as [McAlgorithm, string][]
                ).map(([alg, label]) => (
                  <button
                    key={alg}
                    type="button"
                    onClick={() => {
                      const next = { ...cfg, algorithm: alg };
                      setCfg(next);
                      cfgRef.current = next;
                      resetEnsembleAndBurnIn(next);
                    }}
                    className={pillBtn(cfg.algorithm === alg)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {scenario === 'phase' && (
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-300">Thermodynamic Regime Presets</span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next: IsingConfig = {
                      ...cfg,
                      temperature: 1.45,
                      externalField: 0,
                      coupling: 1,
                    };
                    setCfg(next);
                    cfgRef.current = next;
                    resetEnsembleAndBurnIn(next);
                  }}
                  className={pillBtn(cfg.coupling === 1 && Math.abs(cfg.temperature - 1.45) < 0.04)}
                >
                  Ordered (T = 1.45)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: IsingConfig = {
                      ...cfg,
                      temperature: ONSAGER_TC,
                      externalField: 0,
                      coupling: 1,
                    };
                    setCfg(next);
                    cfgRef.current = next;
                    resetEnsembleAndBurnIn(next);
                  }}
                  className={pillBtn(
                    cfg.coupling === 1 && Math.abs(cfg.temperature - ONSAGER_TC) < 0.015,
                  )}
                >
                  Critical T_c (2.269)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: IsingConfig = {
                      ...cfg,
                      temperature: 3.4,
                      externalField: 0,
                      coupling: 1,
                    };
                    setCfg(next);
                    cfgRef.current = next;
                    resetEnsembleAndBurnIn(next);
                  }}
                  className={pillBtn(cfg.coupling === 1 && Math.abs(cfg.temperature - 3.4) < 0.04)}
                >
                  Paramagnet (T = 3.40)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: IsingConfig = {
                      ...cfg,
                      temperature: 1.35,
                      externalField: 0,
                      coupling: -1,
                    };
                    setCfg(next);
                    cfgRef.current = next;
                    resetSpins('random');
                    resetEnsembleAndBurnIn(next);
                  }}
                  className={pillBtn(cfg.coupling === -1)}
                >
                  Antiferro Néel (J = −1)
                </button>
              </div>
            </div>
          )}

          <ParameterSlider
            label="Temperature k_B T / |J|"
            value={cfg.temperature}
            min={0.5}
            max={4.5}
            step={0.01}
            precision={2}
            hint={`Exact Onsager critical point: T_c = 2 / ln(1 + √2) ≈ ${ONSAGER_TC.toFixed(3)}`}
            onChange={(v) => {
              const next = { ...cfg, temperature: v };
              setCfg(next);
              cfgRef.current = next;
              resetEnsembleAndBurnIn(next);
              if (scenario === 'hysteresis') rt.hysteresisTrail = [];
            }}
          />

          {scenario === 'phase' && (
            <>
              <ParameterSlider
                label="Bias Field h / |J|"
                value={cfg.externalField}
                min={-0.6}
                max={0.6}
                step={0.02}
                precision={2}
                hint="h ≠ 0 explicitly breaks Z₂ spin-flip symmetry, smoothing the sharp transition."
                onChange={(v) => {
                  const next = { ...cfg, externalField: v };
                  setCfg(next);
                  cfgRef.current = next;
                  resetEnsembleAndBurnIn(next);
                }}
              />
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const mVal =
                      rt.runningSamples >= 1
                        ? rt.runningAvgMag / rt.runningSamples
                        : obs.orderParameter;
                    const uVal =
                      rt.runningSamples >= 1
                        ? rt.runningAvgEnergy / rt.runningSamples
                        : obs.energyPerSpin;
                    rt.recordedPoints = [
                      ...rt.recordedPoints.slice(-39),
                      { temperature: cfg.temperature, absMag: mVal, energyPerSpin: uVal },
                    ];
                    setTelemetryTick((n) => n + 1);
                  }}
                  className="rounded-lg border border-sky-500/45 bg-sky-500/15 px-2.5 py-1.5 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/25"
                >
                  Record (T, ⟨|m|⟩) Point
                </button>
                <button
                  type="button"
                  onClick={() => {
                    rt.recordedPoints = [];
                    setTelemetryTick((n) => n + 1);
                  }}
                  className={pillBtn(false)}
                >
                  Clear Points
                </button>
                {cfg.algorithm === 'wolff' && (
                  <button
                    type="button"
                    onClick={() => setShowClusterHighlight((v) => !v)}
                    className={pillBtn(showClusterHighlight)}
                  >
                    Cluster Tint: {showClusterHighlight ? 'ON' : 'OFF'}
                  </button>
                )}
              </div>
            </>
          )}

          {scenario === 'hysteresis' && (
            <>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setAutoSweepField((v) => !v);
                    rt.hysteresisTrail = [];
                    setTelemetryTick((n) => n + 1);
                  }}
                  className={pillBtn(autoSweepField)}
                >
                  Auto-Cycle h(t): {autoSweepField ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    rt.hysteresisTrail = [];
                    setTelemetryTick((n) => n + 1);
                  }}
                  className={pillBtn(false)}
                >
                  Clear Loop
                </button>
              </div>

              {autoSweepField ? (
                <>
                  <ParameterSlider
                    label="Field Sweep Amplitude h_max"
                    value={fieldAmplitude}
                    min={0.2}
                    max={1.2}
                    step={0.05}
                    precision={2}
                    hint="Uses local Metropolis dynamics so metastable nucleation & coercivity emerge naturally."
                    onChange={(v) => {
                      setFieldAmplitude(v);
                      rt.hysteresisTrail = [];
                    }}
                  />
                  <ParameterSlider
                    label="Sweep Frequency"
                    value={cycleRateHz}
                    min={0.05}
                    max={0.4}
                    step={0.01}
                    unit=" Hz"
                    precision={2}
                    onChange={(v) => setCycleRateHz(v)}
                  />
                </>
              ) : (
                <ParameterSlider
                  label="Manual External Field h"
                  value={cfg.externalField}
                  min={-MANUAL_FIELD_MAX}
                  max={MANUAL_FIELD_MAX}
                  step={0.02}
                  precision={2}
                  onChange={(v) => {
                    const next = { ...cfg, externalField: v };
                    setCfg(next);
                    cfgRef.current = next;
                  }}
                />
              )}
            </>
          )}

          {scenario === 'correlations' && (
            <div className="space-y-2">
              <span className="text-xs font-medium text-slate-300">Thermal Quench Experiments</span>
              <div className="grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    resetSpins('random');
                    const next: IsingConfig = {
                      temperature: 1.35,
                      externalField: 0,
                      coupling: 1,
                      algorithm: 'metropolis',
                    };
                    setCfg(next);
                    cfgRef.current = next;
                    resetEnsembleAndBurnIn(next);
                    setRunning(true);
                  }}
                  className={pillBtn(false)}
                >
                  Quench T = ∞ → 1.35 (Domain Coarsening)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetSpins('random');
                    const next: IsingConfig = {
                      temperature: ONSAGER_TC,
                      externalField: 0,
                      coupling: 1,
                      algorithm: 'wolff',
                    };
                    setCfg(next);
                    cfgRef.current = next;
                    resetEnsembleAndBurnIn(next);
                    setRunning(true);
                  }}
                  className={pillBtn(false)}
                >
                  Equilibrate at T_c (Power-Law G(r) ∝ r^−1/4)
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-slate-800/80 pt-2.5">
            <span className="text-xs text-slate-400">Canvas Paint Polarity</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setBrushSpin(1)}
                className={pillBtn(brushSpin === 1)}
              >
                Paint +1
              </button>
              <button
                type="button"
                onClick={() => setBrushSpin(-1)}
                className={pillBtn(brushSpin === -1)}
              >
                Paint −1
              </button>
            </div>
          </div>
        </>
      }
    />
  );
}
