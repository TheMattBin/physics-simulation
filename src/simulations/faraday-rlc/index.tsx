import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { LabShell } from '../../components/LabShell';
import { LivePlot } from '../../components/LivePlot';
import { MetricCard } from '../../components/MetricCard';
import { useShared, useSharedObject } from '../../components/share';
import { num, oneOf } from '../../engine/share';
import { ParameterSlider } from '../../components/ParameterSlider';
import { syncCanvasSize } from '../../engine/math';
import { RingBuffer } from '../../engine/ringBuffer';
import type { SimulationEntry } from '../../engine/types';
import { drawFaradayLab, dropTubeGeometry } from './draw';
import {
  coilFluxLinkageWb,
  computeRlcSteadyMetrics,
  createMagnetDropState,
  createRlcState,
  generatorOmegaRadS,
  magnetDropTotalEnergyJ,
  motionalEmfV,
  rlcInstantVoltages,
  sampleGenerator,
  stepDraggedMagnet,
  stepMagnetDrop,
  stepRlcCircuit,
  type CoilCircuitState,
  type FaradayScenario,
  type GeneratorConfig,
  type GeneratorOutputMode,
  type MagnetDropConfig,
  type RlcConfig,
} from './physics';

const PLOT_CAP = 260;
const RLC_SIM_PER_REAL_S = 0.004; // 4 ms per real second (1 full cycle/sec at 250 Hz!)

export function FaradayRlcLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useShared<FaradayScenario>('scenario', 'drop', oneOf(['drop', 'generator', 'rlc']));
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);

  // 1. Falling magnet & Lenz braking controls
  const [dropCfg, setDropCfg] = useSharedObject<MagnetDropConfig>(
    {
      dipoleMomentAm2: 6.0,
      magnetMassKg: 0.045,
      coilTurns: 300,
      coilRadiusM: 0.03,
      coilResistanceOhm: 0.35,
      releaseHeightM: 0.14,
      circuitState: 'closed',
    },
    {
      dipoleMomentAm2: num(1, 9),
      coilTurns: num(80, 500, { int: true }),
      coilResistanceOhm: num(0, 3),
      circuitState: oneOf(['closed', 'open']),
    },
    'drop',
  );

  // 2. Rotating AC / DC generator controls
  const [genCfg, setGenCfg] = useSharedObject<GeneratorConfig>(
    { fieldTesla: 0.45, turns: 120, coilAreaM2: 0.008, rpm: 60, loadResistanceOhm: 12, outputMode: 'ac-slip' },
    {
      fieldTesla: num(0.1, 1.2),
      turns: num(40, 300, { int: true }),
      rpm: num(15, 180),
      loadResistanceOhm: num(2, 50),
      outputMode: oneOf(['ac-slip', 'dc-commutator']),
    },
    'gen',
  );

  // 3. Driven series RLC circuit controls
  const [rlcCfg, setRlcCfg] = useSharedObject<RlcConfig>(
    { sourcePeakV: 10.0, frequencyHz: 251.6, resistanceOhm: 20.0, inductanceMh: 40.0, capacitanceUf: 10.0 },
    {
      frequencyHz: num(50, 1000),
      resistanceOhm: num(4, 160),
      inductanceMh: num(10, 120),
      capacitanceUf: num(2, 35),
    },
    'rlc',
  );

  const [telemetryTick, setTelemetryTick] = useState(0);

  // Live refs read by RAF loop without remounting
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const scenarioRef = useRef(scenario);
  scenarioRef.current = scenario;

  const dropCfgRef = useRef(dropCfg);
  dropCfgRef.current = dropCfg;
  const genCfgRef = useRef(genCfg);
  genCfgRef.current = genCfg;
  const rlcCfgRef = useRef(rlcCfg);
  rlcCfgRef.current = rlcCfg;

  // While dragging, pointer moves only update targetZ; the RAF loop steps the coil every frame
  const draggingMagnetRef = useRef<{ active: boolean; targetZ: number }>({
    active: false,
    targetZ: 0,
  });

  // Lazy init: an expression passed to useRef is re-evaluated (and discarded) on every render
  const [initialRuntime] = useState(() => ({
    drop: createMagnetDropState(dropCfg),
    dropMaxEnergyErrJ: 0,
    genAngleRad: 0, // accumulated rotor angle θ = ∫ ω dt
    genT: 0, // seconds since the generator scenario was reset (the plot's time axis)
    rlc: createRlcState(),
  }));
  const runtimeRef = useRef(initialRuntime);

  const [buffers] = useState(() => ({
    dropEmf: new RingBuffer<number>(PLOT_CAP),
    dropCurr: new RingBuffer<number>(PLOT_CAP),
    dropT: new RingBuffer<number>(PLOT_CAP),
    genFlux: new RingBuffer<number>(PLOT_CAP),
    genVolt: new RingBuffer<number>(PLOT_CAP),
    genT: new RingBuffer<number>(PLOT_CAP),
    rlcT: new RingBuffer<number>(PLOT_CAP),
    rlcVs: new RingBuffer<number>(PLOT_CAP),
    rlcVR: new RingBuffer<number>(PLOT_CAP),
    rlcVC: new RingBuffer<number>(PLOT_CAP),
    rlcVL: new RingBuffer<number>(PLOT_CAP),
  }));

  const resetDrop = useCallback(
    (cfg: MagnetDropConfig) => {
      runtimeRef.current.drop = createMagnetDropState(cfg);
      runtimeRef.current.dropMaxEnergyErrJ = 0;
      buffers.dropEmf.clear();
      buffers.dropCurr.clear();
      buffers.dropT.clear();
      setTelemetryTick((n) => n + 1);
    },
    [buffers],
  );

  const resetRlc = useCallback(() => {
    runtimeRef.current.rlc = createRlcState();
    buffers.rlcT.clear();
    buffers.rlcVs.clear();
    buffers.rlcVR.clear();
    buffers.rlcVC.clear();
    buffers.rlcVL.clear();
    setTelemetryTick((n) => n + 1);
  }, [buffers]);

  const resetActive = useCallback(() => {
    const sc = scenarioRef.current;
    if (sc === 'drop') {
      resetDrop(dropCfgRef.current);
    } else if (sc === 'generator') {
      runtimeRef.current.genAngleRad = 0;
      runtimeRef.current.genT = 0;
      buffers.genFlux.clear();
      buffers.genVolt.clear();
      buffers.genT.clear();
      setTelemetryTick((n) => n + 1);
    } else {
      resetRlc();
    }
  }, [buffers, resetDrop, resetRlc]);

  const advance = useCallback(
    (dtReal: number) => {
      const rt = runtimeRef.current;
      const sc = scenarioRef.current;

      if (sc === 'drop') {
        const cfg = dropCfgRef.current;
        const st = rt.drop;
        if (st.status !== 'dragging') {
          // 0.45x slow-motion time scale so sub-second magnet pass is easy to observe
          stepMagnetDrop(st, cfg, dtReal * 0.45);
          const err = Math.abs(magnetDropTotalEnergyJ(st, cfg) - st.initialTotalEnergyJ);
          rt.dropMaxEnergyErrJ = Math.max(rt.dropMaxEnergyErrJ, err);
          if (st.status !== 'landed' || Math.abs(st.current) > 1e-3) {
            buffers.dropT.push(st.t);
            buffers.dropEmf.push(motionalEmfV(st.z, st.vz, cfg));
            buffers.dropCurr.push(st.current);
          }
        }
      } else if (sc === 'generator') {
        const cfg = genCfgRef.current;
        rt.genAngleRad = (rt.genAngleRad + generatorOmegaRadS(cfg) * dtReal) % (2 * Math.PI);
        rt.genT += dtReal;
        const snap = sampleGenerator(cfg, rt.genAngleRad);
        buffers.genT.push(rt.genT);
        buffers.genVolt.push(snap.terminalVoltageV);
        // Scale flux linkage in Wb × 10 so both curves share readable oscilloscope range
        buffers.genFlux.push(snap.fluxLinkageWb * 10);
      } else {
        const cfg = rlcCfgRef.current;
        stepRlcCircuit(rt.rlc, cfg, dtReal * RLC_SIM_PER_REAL_S);
        const v = rlcInstantVoltages(rt.rlc, cfg);
        buffers.rlcT.push(rt.rlc.t * 1000);
        buffers.rlcVs.push(v.vSource);
        buffers.rlcVR.push(v.vR);
        buffers.rlcVC.push(v.vC);
        buffers.rlcVL.push(v.vL);
      }
    },
    [buffers],
  );

  // Hand-dragged magnet: step toward the latest pointer target in real time (not slowed by the
  // playback speed). Holding still gives v = 0, so the EMF vanishes and the current decays.
  const stepDrag = useCallback(
    (dtReal: number) => {
      const st = runtimeRef.current.drop;
      const cfg = dropCfgRef.current;
      stepDraggedMagnet(st, cfg, draggingMagnetRef.current.targetZ, dtReal);
      buffers.dropT.push(st.t);
      buffers.dropEmf.push(motionalEmfV(st.z, st.vz, cfg));
      buffers.dropCurr.push(st.current);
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
    drawFaradayLab(
      ctx,
      width,
      height,
      scenarioRef.current,
      rt.drop,
      dropCfgRef.current,
      genCfgRef.current,
      rt.genAngleRad,
      rt.rlc,
      rlcCfgRef.current,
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
      const dragging = draggingMagnetRef.current.active && scenarioRef.current === 'drop';
      if (dragging) stepDrag(dt);
      if (runningRef.current) advance(dt * speedRef.current);
      if (runningRef.current || dragging) {
        frame++;
        if (frame % 4 === 0) setTelemetryTick((n) => n + 1);
      }
      drawNow();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [advance, drawNow, stepDrag]);

  // Pointer dragging for the bar magnet in 'drop' mode
  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (scenarioRef.current !== 'drop') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const g = dropTubeGeometry(rect.width, rect.height);
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const st = runtimeRef.current.drop;
    if (Math.abs(px - g.axisX) <= 36 && Math.abs(py - g.zToY(st.z)) <= 36) {
      draggingMagnetRef.current = { active: true, targetZ: st.z };
      st.status = 'dragging';
      st.vz = 0;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (scenarioRef.current !== 'drop') {
      e.currentTarget.style.cursor = 'default';
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const g = dropTubeGeometry(rect.width, rect.height);
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const st = runtimeRef.current.drop;

    if (draggingMagnetRef.current.active) {
      draggingMagnetRef.current.targetZ = g.yToZ(py);
      return;
    }

    const near = Math.abs(px - g.axisX) <= 36 && Math.abs(py - g.zToY(st.z)) <= 36;
    e.currentTarget.style.cursor = near ? 'grab' : 'default';
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (draggingMagnetRef.current.active) {
      draggingMagnetRef.current.active = false;
      const st = runtimeRef.current.drop;
      const cfg = dropCfgRef.current;
      st.vz = 0;
      st.padImpactJ = 0;
      st.status = 'falling';
      st.initialTotalEnergyJ = magnetDropTotalEnergyJ(st, cfg);
      setTelemetryTick((n) => n + 1);
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const rt = runtimeRef.current;
  const dropSt = rt.drop;
  const dropEmfNow = motionalEmfV(dropSt.z, dropSt.vz, dropCfg);
  const dropFluxMs = coilFluxLinkageWb(dropSt.z, dropCfg) * 1e3;
  const genSnap = sampleGenerator(genCfg, rt.genAngleRad);
  const rlcSteady = computeRlcSteadyMetrics(rlcCfg);
  const rlcInst = rlcInstantVoltages(rt.rlc, rlcCfg);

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
        advance(0.05);
        setTelemetryTick((n) => n + 1);
      }}
      onReset={() => {
        resetActive();
        setRunning(true);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['drop', 'Lenz Magnet Drop'],
              ['generator', 'AC / DC Generator'],
              ['rlc', 'RLC Resonance'],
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
        scenario === 'drop' ? (
          <LivePlot
            title="Faraday Bipolar Pulse: Motional EMF ℰ_mot (V) & Induced Current I (A)"
            version={telemetryTick}
            x={{ label: 'Time', unit: 's', values: buffers.dropT.toArray() }}
            series={[
              { label: 'Motional EMF ℰ (V)', color: '#fb7185', values: buffers.dropEmf.toArray() },
              { label: 'Coil Current I (A)', color: '#f59e0b', values: buffers.dropCurr.toArray() },
            ]}
          />
        ) : scenario === 'generator' ? (
          <LivePlot
            title="Generator Waveforms: Terminal Voltage V_out (V) vs. Scaled Flux 10·NΦ (Wb)"
            version={telemetryTick}
            x={{ label: 'Time', unit: 's', values: buffers.genT.toArray() }}
            series={[
              {
                label: 'Terminal V_out (V)',
                color: genCfg.outputMode === 'ac-slip' ? '#fb7185' : '#34d399',
                values: buffers.genVolt.toArray(),
              },
              {
                label: '10 × Flux Linkage (Wb)',
                color: '#a78bfa',
                values: buffers.genFlux.toArray(),
                dashed: true,
              },
            ]}
          />
        ) : (
          <LivePlot
            title="Series RLC Instantaneous Voltages: V_s(t) = V_R(t) + V_L(t) + V_C(t)"
            yUnit="V"
            version={telemetryTick}
            x={{ label: 'Circuit time', unit: 'ms', values: buffers.rlcT.toArray() }}
            series={[
              { label: 'Source V_s', color: '#fb7185', values: buffers.rlcVs.toArray() },
              { label: 'Resistor V_R', color: '#f59e0b', values: buffers.rlcVR.toArray() },
              { label: 'Capacitor V_C', color: '#38bdf8', values: buffers.rlcVC.toArray() },
              { label: 'Inductor V_L', color: '#a78bfa', values: buffers.rlcVL.toArray(), dashed: true },
            ]}
          />
        )
      }
      metrics={
        <div className="grid grid-cols-2 gap-2.5">
          {scenario === 'drop' && (
            <>
              <MetricCard
                label="Motional EMF ℰ"
                value={dropEmfNow.toFixed(2)}
                unit="V"
                color="#fb7185"
                sublabel={`Flux NΦ = ${dropFluxMs.toFixed(2)} mWb`}
              />
              <MetricCard
                label="Induced Current I"
                value={dropSt.current.toFixed(2)}
                unit="A"
                color="#f59e0b"
                sublabel={`Status: ${dropSt.status}`}
              />
              <MetricCard
                label="Joule Braking Heat"
                value={(dropSt.jouleHeatJ * 1e3).toFixed(1)}
                unit="mJ"
                color="#f59e0b"
                sublabel={`${((dropSt.jouleHeatJ / Math.max(1e-5, dropSt.initialTotalEnergyJ)) * 100).toFixed(1)}% of initial E₀`}
              />
              <MetricCard
                label="Energy Drift |ΔE|"
                value={rt.dropMaxEnergyErrJ.toExponential(1)}
                unit="J"
                color="#38bdf8"
                sublabel={`z = ${(dropSt.z * 100).toFixed(1)} cm`}
              />
            </>
          )}

          {scenario === 'generator' && (
            <>
              <MetricCard
                label="Peak EMF N B A ω"
                value={genSnap.peakEmfV.toFixed(2)}
                unit="V"
                color="#fb7185"
                sublabel={`V_rms = ${genSnap.rmsVoltageV.toFixed(2)} V`}
              />
              <MetricCard
                label="Terminal V_out"
                value={genSnap.terminalVoltageV.toFixed(2)}
                unit="V"
                color="#34d399"
                sublabel={`Current I = ${genSnap.loadCurrentA.toFixed(2)} A`}
              />
              <MetricCard
                label="Counter-Torque τ"
                value={genSnap.counterTorqueNm.toFixed(3)}
                unit="N·m"
                color="#a78bfa"
                sublabel={`ω = ${genSnap.omegaRadS.toFixed(1)} rad/s`}
              />
              <MetricCard
                label="Average Power"
                value={genSnap.averagePowerW.toFixed(2)}
                unit="W"
                color="#f59e0b"
                sublabel={`Instant P = ${genSnap.instantPowerW.toFixed(2)} W`}
              />
            </>
          )}

          {scenario === 'rlc' && (
            <>
              <MetricCard
                label="Impedance Z"
                value={rlcSteady.impedanceOhm.toFixed(1)}
                unit="Ω"
                color="#34d399"
                sublabel={`X_L=${rlcSteady.xL.toFixed(1)}Ω · X_C=${rlcSteady.xC.toFixed(1)}Ω`}
              />
              <MetricCard
                label="Resonant f₀ / Q"
                value={rlcSteady.resonantFreqHz.toFixed(1)}
                unit="Hz"
                color="#f59e0b"
                sublabel={`Q = ${rlcSteady.qualityFactor.toFixed(2)} · Δf = ${rlcSteady.bandwidthHz.toFixed(0)} Hz`}
              />
              <MetricCard
                label="Peak V_C (Steady)"
                value={rlcSteady.steadyPeakVC.toFixed(1)}
                unit="V"
                color="#38bdf8"
                sublabel={`Now V_C = ${rlcInst.vC.toFixed(1)} V (V₀=${rlcCfg.sourcePeakV}V)`}
              />
              <MetricCard
                label="Phase Angle φ"
                value={`${rlcSteady.phaseDeg >= 0 ? '+' : ''}${rlcSteady.phaseDeg.toFixed(1)}`}
                unit="°"
                color="#fb7185"
                sublabel={`I_peak = ${(rlcSteady.steadyPeakCurrentA * 1e3).toFixed(0)} mA`}
              />
            </>
          )}
        </div>
      }
      controls={
        <>
          {scenario === 'drop' && (
            <>
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Coil Presets &amp; Circuit Switch</span>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const next: MagnetDropConfig = {
                        ...dropCfg,
                        coilResistanceOhm: 0.35,
                        coilTurns: 300,
                        dipoleMomentAm2: 6.0,
                        circuitState: 'closed',
                      };
                      setDropCfg(next);
                      resetDrop(next);
                      setRunning(true);
                    }}
                    className={pillBtn(
                      dropCfg.circuitState === 'closed' && dropCfg.coilResistanceOhm >= 0.05,
                    )}
                  >
                    Copper Coil
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next: MagnetDropConfig = {
                        ...dropCfg,
                        coilResistanceOhm: 0,
                        coilTurns: 300,
                        dipoleMomentAm2: 6.0,
                        circuitState: 'closed',
                      };
                      setDropCfg(next);
                      resetDrop(next);
                      setRunning(true);
                    }}
                    className={pillBtn(
                      dropCfg.circuitState === 'closed' && dropCfg.coilResistanceOhm < 1e-4,
                    )}
                  >
                    Supercond (R=0)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextState: CoilCircuitState =
                        dropCfg.circuitState === 'closed' ? 'open' : 'closed';
                      const next = { ...dropCfg, circuitState: nextState };
                      setDropCfg(next);
                      resetDrop(next);
                      setRunning(true);
                    }}
                    className={pillBtn(dropCfg.circuitState === 'open')}
                  >
                    {dropCfg.circuitState === 'open' ? 'Switch: OPEN' : 'Open Switch'}
                  </button>
                </div>
              </div>

              <ParameterSlider
                label="Dipole Moment m"
                value={dropCfg.dipoleMomentAm2}
                min={1.0}
                max={9.0}
                step={0.25}
                unit=" A·m²"
                precision={2}
                onChange={(v) => {
                  const next = { ...dropCfg, dipoleMomentAm2: v };
                  setDropCfg(next);
                  resetDrop(next);
                }}
              />
              <ParameterSlider
                label="Solenoid Turns N"
                value={dropCfg.coilTurns}
                min={80}
                max={500}
                step={20}
                precision={0}
                onChange={(v) => {
                  const next = { ...dropCfg, coilTurns: v };
                  setDropCfg(next);
                  resetDrop(next);
                }}
              />
              <ParameterSlider
                label="Coil Resistance R"
                value={dropCfg.coilResistanceOhm}
                min={0.0}
                max={3.0}
                step={0.05}
                unit=" Ω"
                precision={2}
                hint="Set R = 0.00 Ω for lossless flux trapping and magnetic levitation!"
                onChange={(v) => {
                  const next = { ...dropCfg, coilResistanceOhm: v, circuitState: 'closed' as const };
                  setDropCfg(next);
                  resetDrop(next);
                }}
              />
            </>
          )}

          {scenario === 'generator' && (
            <>
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Brush &amp; Ring Configuration</span>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['ac-slip', 'AC Slip Rings'],
                      ['dc-commutator', 'DC Split-Ring'],
                    ] as [GeneratorOutputMode, string][]
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setGenCfg((c) => ({ ...c, outputMode: m }))}
                      className={pillBtn(genCfg.outputMode === m)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <ParameterSlider
                label="Rotation Speed"
                value={genCfg.rpm}
                min={15}
                max={180}
                step={5}
                unit=" RPM"
                precision={0}
                hint="Doubling ω doubles BOTH frequency and peak EMF (P_avg ∝ ω²)!"
                onChange={(v) => setGenCfg((c) => ({ ...c, rpm: v }))}
              />
              <ParameterSlider
                label="Magnetic Field B₀"
                value={genCfg.fieldTesla}
                min={0.1}
                max={1.2}
                step={0.05}
                unit=" T"
                precision={2}
                onChange={(v) => setGenCfg((c) => ({ ...c, fieldTesla: v }))}
              />
              <ParameterSlider
                label="Armature Turns N"
                value={genCfg.turns}
                min={40}
                max={300}
                step={10}
                precision={0}
                onChange={(v) => setGenCfg((c) => ({ ...c, turns: v }))}
              />
              <ParameterSlider
                label="Load Resistance R_load"
                value={genCfg.loadResistanceOhm}
                min={2}
                max={50}
                step={1}
                unit=" Ω"
                precision={0}
                onChange={(v) => setGenCfg((c) => ({ ...c, loadResistanceOhm: v }))}
              />
            </>
          )}

          {scenario === 'rlc' && (
            <>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const f0 = Math.round(rlcSteady.resonantFreqHz * 10) / 10;
                    setRlcCfg((c) => ({ ...c, frequencyHz: Math.max(50, Math.min(1000, f0)) }));
                  }}
                  className={pillBtn(Math.abs(rlcCfg.frequencyHz - rlcSteady.resonantFreqHz) < 1.5)}
                >
                  Snap to Resonance f₀ ({rlcSteady.resonantFreqHz.toFixed(1)} Hz)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRlcCfg({
                      sourcePeakV: 10,
                      frequencyHz: 251.6,
                      resistanceOhm: 8,
                      inductanceMh: 40,
                      capacitanceUf: 10,
                    });
                    resetRlc();
                  }}
                  className={pillBtn(false)}
                >
                  High-Q Ring-Up (Q ≈ 7.9)
                </button>
              </div>

              <ParameterSlider
                label="Driving Frequency f"
                value={rlcCfg.frequencyHz}
                min={50}
                max={1000}
                step={1}
                unit=" Hz"
                precision={1}
                hint="Sweep below f₀ (capacitive, φ < 0) through f₀ (φ = 0) to above f₀ (inductive, φ > 0)."
                onChange={(v) => setRlcCfg((c) => ({ ...c, frequencyHz: v }))}
              />
              <ParameterSlider
                label="Resistance R"
                value={rlcCfg.resistanceOhm}
                min={4}
                max={160}
                step={2}
                unit=" Ω"
                precision={0}
                onChange={(v) => setRlcCfg((c) => ({ ...c, resistanceOhm: v }))}
              />
              <ParameterSlider
                label="Inductance L"
                value={rlcCfg.inductanceMh}
                min={10}
                max={120}
                step={2}
                unit=" mH"
                precision={0}
                onChange={(v) => setRlcCfg((c) => ({ ...c, inductanceMh: v }))}
              />
              <ParameterSlider
                label="Capacitance C"
                value={rlcCfg.capacitanceUf}
                min={2}
                max={35}
                step={0.5}
                unit=" µF"
                precision={1}
                onChange={(v) => setRlcCfg((c) => ({ ...c, capacitanceUf: v }))}
              />
            </>
          )}
        </>
      }
    />
  );
}
