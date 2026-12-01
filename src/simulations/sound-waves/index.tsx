import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Square, Volume2 } from 'lucide-react';
import { LabShell } from '../../components/LabShell';
import { MetricCard } from '../../components/MetricCard';
import { useShared, useSharedObject } from '../../components/share';
import { num, oneOf } from '../../engine/share';
import { ParameterSlider } from '../../components/ParameterSlider';
import { XYChart, stickSeries } from '../../components/XYChart';
import { clamp, syncCanvasSize } from '../../engine/math';
import type { SimulationEntry } from '../../engine/types';
import { SAMPLE_RATE, createSoundPlayer } from './audio';
import { drawBeats, drawDoppler, drawFourier, drawPipe, drawString, dopplerTransform } from './draw';
import {
  STRING_PRESETS,
  arrivals,
  boomTime,
  endCorrection,
  fourierCoefficient,
  machAngle,
  modeAmplitudes,
  noteName,
  partialSum,
  pipeEffectiveLength,
  pipeFrequency,
  pipeHarmonic,
  powerFraction,
  presetB,
  renderBeatSound,
  renderDopplerSound,
  renderFourierSound,
  renderPipeSound,
  renderStringSound,
  speedOfSound,
  stringModeFrequency,
  stringModes,
  stringShape,
  stringWaveSpeed,
  type DopplerParams,
  type Excitation,
  type PipeKind,
  type StringParams,
  type Waveform,
} from './physics';

type Scenario = 'string' | 'pipe' | 'fourier' | 'doppler';
type FourierMode = 'synthesis' | 'beats';

/** Displayed frequency of slowed-down vibrations (Hz) */
const SLOW_DISPLAY_HZ = 0.5;
const PLUCK_AMP = 0.003; // m
const DISPLAY_MODES = 60;
const AUDIO_MODES = 120;
const N_XS = 241;

// ---------------- Scenario state ----------------
interface StringUi {
  preset: string;
  excitation: Excitation;
  at: number;
  mode: number;
  T: number;
  fret: number;
}
const presetById = (id: string) => STRING_PRESETS.find((p) => p.id === id) ?? STRING_PRESETS[0];
const STRING_DEFAULT: StringUi = { preset: 'guitar-e4', excitation: 'pluck', at: 0.2, mode: 1, T: presetById('guitar-e4').T, fret: 0 };

interface PipeUi {
  kind: PipeKind;
  L: number;
  radiusCm: number;
  tempC: number;
  n: number;
}
/**
 * Lengths are chosen so each tube sounds its note at 20 °C once the end correction is included
 * (c = 343.2 m/s): an open tube needs L = c/2f − 2Δ, a closed one L = c/4f − Δ.
 */
const PIPE_PRESETS: { id: string; label: string; ui: PipeUi }[] = [
  { id: 'flute', label: 'Flute-like tube, C4 (open)', ui: { kind: 'open', L: 0.6442, radiusCm: 0.95, tempC: 20, n: 1 } },
  { id: 'clarinet', label: 'Clarinet-like tube, D3 (closed)', ui: { kind: 'closed', L: 0.5797, radiusCm: 0.75, tempC: 20, n: 1 } },
  { id: 'organ', label: 'Organ pipe 8′ C2 (open)', ui: { kind: 'open', L: 2.568, radiusCm: 4.5, tempC: 20, n: 1 } },
  { id: 'tube', label: 'Resonance tube, 512 Hz fork', ui: { kind: 'closed', L: 0.1584, radiusCm: 1.5, tempC: 20, n: 1 } },
];

interface DopplerUi {
  preset: string;
  mach: number;
  f0: number;
  dist: number;
  xo: number;
}
const DOPPLER_PRESETS: { id: string; label: string; ui: Omit<DopplerUi, 'preset'> }[] = [
  { id: 'ambulance', label: 'Ambulance 90 km/h', ui: { mach: 25 / 343.2, f0: 700, dist: 15, xo: 0 } },
  { id: 'racecar', label: 'Race car 320 km/h', ui: { mach: 89 / 343.2, f0: 300, dist: 20, xo: 0 } },
  { id: 'airliner', label: 'Airliner, Mach 0.78', ui: { mach: 0.78, f0: 220, dist: 150, xo: 0 } },
  { id: 'concorde', label: 'Concorde, Mach 2', ui: { mach: 2, f0: 150, dist: 150, xo: 0 } },
];
const SCENE = { xMin: -450, xMax: 450, yMin: -260, yMax: 90 };

function dopplerParams(u: Pick<DopplerUi, 'mach' | 'f0'>): DopplerParams {
  const c = speedOfSound(20);
  const v = u.mach * c;
  // Start the source far enough out that slow ones still arrive within a few seconds.
  return { c, v, f0: u.f0, x0: -clamp(6 * v, 220, 520) };
}

/**
 * Time at which the animation loops: the source 150 m past both the scene's centre and the
 * listener, plus the time its sound takes to get from there to the listener, and any boom heard.
 */
function dopplerEnd(p: DopplerParams, xo: number, yo: number): number {
  const xEnd = Math.max(xo, -p.x0) + 150;
  const pass = (xEnd - p.x0) / Math.max(1, p.v) + Math.hypot(xEnd - xo, yo) / p.c;
  const tb = boomTime(p, xo, yo);
  return Math.max(pass, tb !== null ? tb + 2 : 0);
}

function stringParams(u: StringUi): StringParams {
  const pr = presetById(u.preset);
  const L = pr.L * Math.pow(2, -u.fret / 12);
  const B = pr.steelD > 0 ? (presetB(pr) * pr.T * pr.L * pr.L) / (u.T * L * L) : 0;
  return { L, T: u.T, mu: pr.mu, B, excitation: u.excitation, at: u.at, mode: u.mode, sigma1: pr.sigma1, kappa: pr.kappa };
}

function noteText(f: number): string {
  const n = noteName(f);
  return `${n.name} ${n.cents >= 0 ? '+' : '−'}${Math.abs(n.cents)} ¢`;
}

export function SoundWavesLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useShared<Scenario>('scenario', 'string', oneOf(['string', 'pipe', 'fourier', 'doppler']));
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [, setTick] = useState(0);
  const [playing, setPlaying] = useState(false);

  const [str, setStr] = useSharedObject<StringUi>(
    STRING_DEFAULT,
    {
      preset: oneOf(STRING_PRESETS.map((p) => p.id)),
      excitation: oneOf(['pluck', 'strike', 'mode']),
      at: num(0.04, 0.96),
      mode: num(1, 8, { int: true }),
      // Each preset's slider spans 0.5–1.6 × its own tension; these bounds span them all
      T: num(25, 1150),
      fret: num(0, 12, { int: true }),
    },
    'string',
  );
  const [pipe, setPipe] = useSharedObject<PipeUi>(
    PIPE_PRESETS[0].ui,
    {
      kind: oneOf(['open', 'closed']),
      L: num(0.1, 2.7),
      radiusCm: num(0.3, 6),
      tempC: num(-10, 40),
      n: num(1, 5, { int: true }),
    },
    'pipe',
  );
  const [pipePreset, setPipePreset] = useShared('pipePreset', 'flute', oneOf([...PIPE_PRESETS.map((p) => p.id), 'custom']));
  const [fmode, setFmode] = useShared<FourierMode>('fourier', 'synthesis', oneOf(['synthesis', 'beats']));
  const [wave, setWave] = useShared<Waveform>('wave', 'square', oneOf(['square', 'sawtooth', 'triangle']));
  const [nHarm, setNHarm] = useShared('harmonics', 9, num(1, 60, { int: true }));
  const [fTone, setFTone] = useShared('pitch', 220, num(110, 880));
  const [beat, setBeat] = useSharedObject({ f1: 440, f2: 443 }, { f1: num(200, 600), f2: num(200, 600) }, 'beat');
  const [dop, setDop] = useSharedObject<DopplerUi>(
    { preset: 'racecar', ...DOPPLER_PRESETS[1].ui },
    {
      preset: oneOf([...DOPPLER_PRESETS.map((p) => p.id), 'custom']),
      mach: num(0.02, 2.5),
      f0: num(100, 1000),
      // The observer's drag bounds
      dist: num(5, -SCENE.yMin - 30),
      xo: num(SCENE.xMin + 30, SCENE.xMax - 30),
    },
    'doppler',
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  const player = useMemo(() => createSoundPlayer(), []);
  const soundOn = useRef(false);
  useEffect(() => () => player.dispose(), [player]);
  const stopSound = useCallback(() => {
    // Stopping (or leaving the scenario) also stops clicks on the string from making sound.
    soundOn.current = false;
    player.stop();
    setPlaying(false);
  }, [player]);
  const playSound = useCallback(
    (samples: Float32Array) => {
      soundOn.current = true;
      player.play(samples, () => setPlaying(false));
      setPlaying(true);
    },
    [player],
  );

  // ---------------- Derived physics ----------------
  const sp = useMemo(() => stringParams(str), [str]);
  const modes = useMemo(() => stringModes(sp, DISPLAY_MODES, PLUCK_AMP), [sp]);
  const xs = useMemo(() => Float64Array.from({ length: N_XS }, (_, j) => (j / (N_XS - 1)) * sp.L), [sp.L]);
  const f1 = stringModeFrequency(sp, 1);
  const yRef = useMemo(() => {
    // largest excursion over one period, so the drawing never clips
    const out = new Float64Array(N_XS);
    let m = 1e-6;
    for (let k = 0; k < 24; k++) {
      stringShape(sp.L, modes, k / (24 * f1), xs, out);
      for (const v of out) m = Math.max(m, Math.abs(v));
    }
    return m * 1.1;
  }, [sp.L, modes, xs, f1]);

  const c = speedOfSound(pipe.tempC);
  const radius = pipe.radiusCm / 100;
  const fPipe = pipeFrequency(pipe.kind, pipe.n, pipe.L, radius, c);
  // Only the source's speed and pitch define the pass; moving the listener must not restart it.
  const dp = useMemo(() => dopplerParams({ mach: dop.mach, f0: dop.f0 }), [dop.mach, dop.f0]);
  const yo = -dop.dist;

  const [rt] = useState(() => ({ t: 0, dopT: 0, beatT: 0, drag: false }));
  const live = useRef({ scenario, fmode, dp, xo: dop.xo, yo });
  live.current = { scenario, fmode, dp, xo: dop.xo, yo };

  // Restart the motion whenever what is being shown changes
  useEffect(() => {
    rt.t = 0;
  }, [rt, sp, pipe, wave, nHarm]);
  useEffect(() => {
    rt.dopT = 0;
  }, [rt, dp]);
  useEffect(() => {
    stopSound();
  }, [scenario, fmode, stopSound]);

  // ---------------- Loop ----------------
  const drawRef = useRef<() => void>(() => {});
  drawRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = syncCanvasSize(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    if (scenario === 'string') {
      const slow = f1 / SLOW_DISPLAY_HZ;
      const y = stringShape(sp.L, modes, rt.t / slow, xs, new Float64Array(N_XS));
      drawString(ctx, width, height, { L: sp.L, xs, y, yRef, excitation: str.excitation, at: str.at, mode: str.mode, slow, f1, fret: str.fret });
    } else if (scenario === 'pipe') {
      drawPipe(ctx, width, height, {
        kind: pipe.kind,
        L: pipe.L,
        radius,
        n: pipe.n,
        phase: 2 * Math.PI * SLOW_DISPLAY_HZ * rt.t,
        f: fPipe,
        slow: fPipe / SLOW_DISPLAY_HZ,
      });
    } else if (scenario === 'fourier') {
      if (fmode === 'synthesis') drawFourier(ctx, width, height, { wave, N: nHarm, theta: 2 * Math.PI * 0.25 * rt.t });
      else drawBeats(ctx, width, height, { f1: beat.f1, f2: beat.f2, t: rt.beatT });
    } else {
      drawDoppler(ctx, width, height, { p: dp, t: rt.dopT, xo: dop.xo, yo, ...SCENE, pulse: 0.06 });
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
        const h = dt * speedRef.current;
        const L = live.current;
        rt.t += h;
        if (L.scenario === 'fourier' && L.fmode === 'beats') rt.beatT += h;
        if (L.scenario === 'doppler') {
          rt.dopT += h;
          if (rt.dopT > dopplerEnd(L.dp, L.xo, L.yo)) rt.dopT = 0;
        }
        frame++;
        if (frame % 5 === 0) setTick((n) => n + 1);
      }
      drawRef.current();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [rt]);

  // ---------------- Pointer ----------------
  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    if (scenario === 'string') {
      // Pluck where you click (the string spans 70 px from either edge)
      const at = clamp((px - 70) / (rect.width - 140), 0.04, 0.96);
      const next: StringUi = { ...str, at, excitation: str.excitation === 'mode' ? 'pluck' : str.excitation };
      setStr(next);
      rt.t = 0;
      if (soundOn.current) {
        const p = stringParams(next);
        playSound(renderStringSound(p.L, stringModes(p, AUDIO_MODES, PLUCK_AMP), SAMPLE_RATE, 3));
      }
    } else if (scenario === 'doppler') {
      const T = dopplerTransform(rect.width, rect.height, SCENE);
      if (Math.hypot(px - T.toX(dop.xo), py - T.toY(yo)) < 22) {
        rt.drag = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.style.cursor = 'grabbing';
      }
    }
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (scenario !== 'doppler') {
      e.currentTarget.style.cursor = scenario === 'string' ? 'pointer' : 'default';
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const T = dopplerTransform(rect.width, rect.height, SCENE);
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    if (rt.drag) {
      const xo = clamp(T.fromX(px), SCENE.xMin + 30, SCENE.xMax - 30);
      const dist = clamp(-T.fromY(py), 5, -SCENE.yMin - 30);
      setDop((d) => ({ ...d, xo: Math.round(xo), dist: Math.round(dist), preset: 'custom' }));
      return;
    }
    e.currentTarget.style.cursor = Math.hypot(px - T.toX(dop.xo), py - T.toY(yo)) < 22 ? 'grab' : 'default';
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    rt.drag = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    e.currentTarget.style.cursor = 'default';
  };

  // ---------------- UI pieces ----------------
  const pillBtn = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active
        ? 'border-pink-500/45 bg-pink-500/15 text-pink-200'
        : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
    }`;
  const listenButton = (text: string, render: () => Float32Array | null) => (
    <button
      type="button"
      onClick={() => {
        if (playing) return stopSound();
        const samples = render();
        if (samples && samples.length > 0) playSound(samples);
      }}
      className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-pink-500/45 bg-pink-500/15 px-3 py-2 text-xs font-semibold text-pink-200 hover:bg-pink-500/25"
    >
      {playing ? <Square className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
      {playing ? 'Stop' : text}
    </button>
  );

  let metrics: ReactNode;
  let plot: ReactNode;
  let controls: ReactNode;

  if (scenario === 'string') {
    const pr = presetById(str.preset);
    const amps = modeAmplitudes(modes);
    const heard = Array.from(amps, (a, i) => a * (i + 1));
    const maxHeard = Math.max(...heard) || 1;
    const nShow = 20;
    const p10 = 1200 * Math.log2(stringModeFrequency(sp, 10) / (10 * f1));
    const t60 = Math.log(1000) / sp.sigma1;
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label="Fundamental f₁" value={f1.toFixed(2)} unit="Hz" color="#f472b6" sublabel={`${noteText(f1)} · target ${pr.note} ${pr.target} Hz`} />
        <MetricCard
          label="Wave Speed v = √(T/μ)"
          value={stringWaveSpeed(sp.T, sp.mu).toFixed(0)}
          unit="m/s"
          color="#38bdf8"
          sublabel={`λ₁ = 2L = ${(2 * sp.L).toFixed(3)} m · μ = ${(sp.mu * 1000).toFixed(3)} g/m`}
        />
        <MetricCard
          label={sp.B > 0 ? 'Inharmonicity' : 'Overtones'}
          value={sp.B > 0 ? `+${p10.toFixed(1)}` : 'harmonic'}
          unit={sp.B > 0 ? '¢' : ''}
          color="#a78bfa"
          sublabel={sp.B > 0 ? `10th partial sharp · B = ${sp.B.toExponential(1)} (stiff steel)` : 'flexible string: fₙ = n·f₁ exactly'}
        />
        <MetricCard
          label="Ring Time T₆₀"
          value={t60.toFixed(1)}
          unit="s"
          color="#f59e0b"
          sublabel={`fundamental fades 60 dB · 10th mode in ${(Math.log(1000) / modes.sigma[9]).toFixed(1)} s`}
        />
      </div>
    );
    plot = (
      <XYChart
        title="What the bridge hears: mode n weighted by n|aₙ|. Plucking at L/k silences every k-th harmonic"
        xLabel="frequency (Hz)"
        yLabel="relative amplitude"
        xRange={[0, modes.freq[nShow - 1] * 1.04]}
        yRange={[0, 1.08]}
        series={[
          stickSeries(
            'harmonics',
            '#f472b6',
            heard.slice(0, nShow).map((a, i) => ({ x: modes.freq[i], y: a / maxHeard })),
            3,
          ),
          { label: 'ideal n·f₁', color: 'rgba(148, 163, 184, 0.6)', dots: true, points: Array.from({ length: nShow }, (_, i) => ({ x: (i + 1) * f1, y: 0 })) },
        ]}
        version={`${JSON.stringify(str)}`}
        height={170}
      />
    );
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">String</span>
          <div className="grid grid-cols-2 gap-1.5">
            {STRING_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setStr((s) => ({ ...s, preset: p.id, T: p.T, fret: 0 }))}
                className={pillBtn(str.preset === p.id)}
              >
                {p.label} ({p.note})
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Excitation</span>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['pluck', 'Pluck'],
                ['strike', 'Hammer'],
                ['mode', 'One Standing Wave'],
              ] as [Excitation, string][]
            ).map(([id, text]) => (
              <button key={id} type="button" onClick={() => setStr((s) => ({ ...s, excitation: id }))} className={pillBtn(str.excitation === id)}>
                {text}
              </button>
            ))}
          </div>
        </div>
        {str.excitation === 'mode' ? (
          <ParameterSlider label="Mode n" value={str.mode} min={1} max={8} step={1} precision={0} onChange={(v) => setStr((s) => ({ ...s, mode: v }))} />
        ) : (
          <ParameterSlider
            label={str.excitation === 'pluck' ? 'Pluck Position' : 'Hammer Position'}
            value={str.at}
            min={0.04}
            max={0.96}
            step={0.01}
            unit=" L"
            precision={2}
            hint="or click on the string · at L/2 every even harmonic vanishes"
            onChange={(v) => setStr((s) => ({ ...s, at: v }))}
          />
        )}
        <ParameterSlider
          label="Tension T"
          value={str.T}
          min={Math.round(pr.T * 0.5)}
          max={Math.round(pr.T * 1.6)}
          step={pr.T > 300 ? 1 : 0.1}
          unit=" N"
          precision={pr.T > 300 ? 0 : 1}
          hint={`tune to ${pr.note}: f₁ ∝ √T`}
          onChange={(v) => setStr((s) => ({ ...s, T: v }))}
        />
        <ParameterSlider
          label="Fret"
          value={str.fret}
          min={0}
          max={12}
          step={1}
          precision={0}
          hint="each fret shortens L by 2^(−1/12): fret 12 = half length = one octave up"
          onChange={(v) => setStr((s) => ({ ...s, fret: v }))}
        />
        {listenButton('Listen to the String', () => renderStringSound(sp.L, stringModes(sp, AUDIO_MODES, PLUCK_AMP), SAMPLE_RATE, 3))}
      </>
    );
  } else if (scenario === 'pipe') {
    const fOpen = pipeFrequency('open', 1, pipe.L, radius, c);
    const fClosed = pipeFrequency('closed', 1, pipe.L, radius, c);
    const fMax = Math.max(fOpen, fClosed * 2) * 6.3;
    const ladder = (kind: PipeKind) => {
      const pts: { x: number; y: number }[] = [];
      for (let n = 1; pipeFrequency(kind, n, pipe.L, radius, c) <= fMax; n++) pts.push({ x: pipeFrequency(kind, n, pipe.L, radius, c), y: 1 / pipeHarmonic(kind, n) });
      return pts;
    };
    const Le = pipeEffectiveLength(pipe.kind, pipe.L, radius);
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label={`Resonance ${pipe.n}`} value={fPipe.toFixed(1)} unit="Hz" color="#f472b6" sublabel={noteText(fPipe)} />
        <MetricCard label="Speed of Sound c" value={c.toFixed(1)} unit="m/s" color="#38bdf8" sublabel={`√(γRT/M) at ${pipe.tempC} °C`} />
        <MetricCard
          label="Wavelength λ = c/f"
          value={(c / fPipe).toFixed(3)}
          unit="m"
          color="#f59e0b"
          sublabel={`acoustic length L′ = ${Le.toFixed(3)} m (end correction ${(endCorrection(radius) * 1000).toFixed(1)} mm${pipe.kind === 'open' ? ' × 2' : ''})`}
        />
        <MetricCard
          label="Harmonic Number"
          value={String(pipeHarmonic(pipe.kind, pipe.n))}
          color="#a78bfa"
          sublabel={pipe.kind === 'open' ? 'open pipe: every harmonic of c/2L′' : 'closed pipe: odd harmonics of c/4L′ only'}
        />
      </div>
    );
    plot = (
      <XYChart
        title="Resonances of this tube with both ends open (cyan) and with one end closed (amber): the closed pipe is an octave lower and skips even harmonics"
        xLabel="frequency (Hz)"
        yLabel="1 / harmonic number"
        xRange={[0, fMax]}
        yRange={[0, 1.1]}
        series={[stickSeries('open–open', '#38bdf8', ladder('open'), 3), stickSeries('closed–open', '#f59e0b', ladder('closed'), 3)]}
        vLines={[{ value: fPipe, color: '#f472b6', label: 'shown' }]}
        version={JSON.stringify(pipe)}
        height={170}
      />
    );
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Presets</span>
          <div className="grid grid-cols-2 gap-1.5">
            {PIPE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setPipe(p.ui);
                  setPipePreset(p.id);
                }}
                className={pillBtn(pipePreset === p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Pipe Ends</span>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['open', 'Both Open'],
                ['closed', 'One End Closed'],
              ] as [PipeKind, string][]
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setPipe((s) => ({ ...s, kind: id }));
                  setPipePreset('custom');
                }}
                className={pillBtn(pipe.kind === id)}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
        <ParameterSlider
          label="Resonance"
          value={pipe.n}
          min={1}
          max={5}
          step={1}
          precision={0}
          hint="1 = fundamental; higher ones are what overblowing jumps to"
          onChange={(v) => setPipe((s) => ({ ...s, n: v }))}
        />
        <ParameterSlider
          label="Length L"
          value={pipe.L}
          min={0.1}
          max={2.7}
          step={0.0005}
          unit=" m"
          precision={4}
          onChange={(v) => {
            setPipe((s) => ({ ...s, L: v }));
            setPipePreset('custom');
          }}
        />
        <ParameterSlider
          label="Radius r"
          value={pipe.radiusCm}
          min={0.3}
          max={6}
          step={0.05}
          unit=" cm"
          precision={2}
          hint="wider pipes sound flatter: the open end acts 0.61 r further out"
          onChange={(v) => {
            setPipe((s) => ({ ...s, radiusCm: v }));
            setPipePreset('custom');
          }}
        />
        <ParameterSlider
          label="Air Temperature"
          value={pipe.tempC}
          min={-10}
          max={40}
          step={1}
          unit=" °C"
          precision={0}
          hint="warm air carries sound faster, so wind instruments go sharp as they warm up"
          onChange={(v) => setPipe((s) => ({ ...s, tempC: v }))}
        />
        {listenButton('Listen to the Pipe', () => renderPipeSound(pipe.kind, fPipe, SAMPLE_RATE, 2.5))}
      </>
    );
  } else if (scenario === 'fourier') {
    if (fmode === 'synthesis') {
      const terms = Array.from({ length: nHarm }, (_, i) => fourierCoefficient(wave, i + 1)).filter((b) => b !== 0).length;
      const frac = powerFraction(wave, nHarm);
      let peak = 0;
      if (wave !== 'triangle') {
        for (let k = 1; k <= 600; k++) peak = Math.max(peak, partialSum(wave, nHarm, Math.PI - (k / 600) * (5 / nHarm) * Math.PI));
      }
      // (peak − 1) of a jump of 2; a sawtooth with very few harmonics does not reach the top yet
      const overshoot = wave === 'triangle' ? 0 : (peak - 1) / 2;
      metrics = (
        <div className="grid grid-cols-2 gap-2.5">
          <MetricCard label="Harmonics Used" value={String(terms)} color="#f472b6" sublabel={`up to n = ${nHarm}${wave === 'sawtooth' ? '' : ' (odd ones only)'}`} />
          <MetricCard label="Power Captured" value={(100 * frac).toFixed(2)} unit="%" color="#34d399" sublabel="Parseval: Σ bₙ²/2 over the mean square" />
          <MetricCard label="RMS Error" value={(100 * Math.sqrt(Math.max(0, 1 - frac))).toFixed(2)} unit="%" color="#38bdf8" sublabel="of the wave's RMS value" />
          <MetricCard
            label="Overshoot at the Jump"
            value={wave === 'triangle' || overshoot <= 0 ? 'none' : (100 * overshoot).toFixed(2)}
            unit={wave === 'triangle' || overshoot <= 0 ? '' : '%'}
            color="#fb7185"
            sublabel={
              wave === 'triangle'
                ? 'continuous wave: the series converges uniformly'
                : overshoot <= 0
                  ? 'too few harmonics to reach the top of the jump yet'
                  : 'Gibbs: tends to 8.95 % of the jump, not zero'
            }
          />
        </div>
      );
      const nShow = Math.max(15, nHarm);
      plot = (
        <XYChart
          title="Amplitude of each harmonic |bₙ|: square 4/nπ (odd), sawtooth 2/nπ, triangle 8/n²π² (odd)"
          xLabel="harmonic n"
          yLabel="|bₙ|"
          xRange={[0, nShow + 1]}
          yRange={[0, 1.35]}
          series={[
            stickSeries('used', '#f59e0b', Array.from({ length: nHarm }, (_, i) => ({ x: i + 1, y: Math.abs(fourierCoefficient(wave, i + 1)) })), 4),
            stickSeries(
              'left out',
              'rgba(148, 163, 184, 0.45)',
              Array.from({ length: nShow - nHarm }, (_, i) => ({ x: nHarm + i + 1, y: Math.abs(fourierCoefficient(wave, nHarm + i + 1)) })),
              4,
            ),
          ]}
          version={`${wave}|${nHarm}`}
          height={170}
        />
      );
      controls = (
        <>
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Target Waveform</span>
            <div className="flex flex-wrap gap-1.5">
              {(['square', 'sawtooth', 'triangle'] as Waveform[]).map((wv) => (
                <button key={wv} type="button" onClick={() => setWave(wv)} className={pillBtn(wave === wv)}>
                  {wv[0].toUpperCase() + wv.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <ParameterSlider label="Harmonics N" value={nHarm} min={1} max={60} step={1} precision={0} onChange={setNHarm} hint="each added harmonic is one more circle in the chain" />
          <ParameterSlider label="Pitch for Listening" value={fTone} min={110} max={880} step={1} unit=" Hz" precision={0} onChange={setFTone} />
          {listenButton(`Listen to ${nHarm} Harmonic${nHarm > 1 ? 's' : ''}`, () => renderFourierSound(wave, nHarm, fTone, SAMPLE_RATE, 2.5))}
        </>
      );
    } else {
      const df = Math.abs(beat.f1 - beat.f2);
      metrics = (
        <div className="grid grid-cols-2 gap-2.5">
          <MetricCard label="Beat Frequency" value={df.toFixed(2)} unit="Hz" color="#f472b6" sublabel={df > 0 ? `loud every ${(1 / df).toFixed(2)} s = 1/|f₁ − f₂|` : 'in tune: no beats'} />
          <MetricCard label="Pitch Heard" value={((beat.f1 + beat.f2) / 2).toFixed(2)} unit="Hz" color="#f59e0b" sublabel={`average (f₁ + f₂)/2 · ${noteText((beat.f1 + beat.f2) / 2)}`} />
          <MetricCard label="Mistuning" value={(1200 * Math.log2(beat.f2 / beat.f1)).toFixed(1)} unit="¢" color="#a78bfa" sublabel="100 cents = one semitone" />
          <MetricCard label="Above ~15 Hz" value={df > 15 ? 'roughness' : 'beats'} color="#38bdf8" sublabel="fast beats fuse into a rough tone, then two separate notes" />
        </div>
      );
      plot = null;
      controls = (
        <>
          <ParameterSlider label="Tone 1" value={beat.f1} min={200} max={600} step={0.5} unit=" Hz" precision={1} onChange={(v) => setBeat((b) => ({ ...b, f1: v }))} />
          <ParameterSlider
            label="Tone 2"
            value={beat.f2}
            min={200}
            max={600}
            step={0.5}
            unit=" Hz"
            precision={1}
            hint="tune tone 2 until the beats slow down and vanish"
            onChange={(v) => setBeat((b) => ({ ...b, f2: v }))}
          />
          {listenButton('Listen to Both Tones', () => {
            rt.beatT = 0;
            return renderBeatSound(beat.f1, beat.f2, SAMPLE_RATE, 6);
          })}
        </>
      );
    }
  } else {
    const M = dop.mach;
    const now = arrivals(dp, rt.dopT, dop.xo, yo);
    const tb = boomTime(dp, dop.xo, yo);
    const tEnd = dopplerEnd(dp, dop.xo, yo);
    const fCap = 4 * dop.f0;
    const branchA: { x: number; y: number }[] = [];
    const branchB: { x: number; y: number }[] = [];
    for (let i = 0; i <= 500; i++) {
      const t = (i / 500) * tEnd;
      const a = arrivals(dp, t, dop.xo, yo);
      if (a[0]) branchA.push({ x: t, y: Math.min(fCap, Math.abs(a[0].f)) });
      if (a[1]) branchB.push({ x: t, y: Math.min(fCap, Math.abs(a[1].f)) });
    }
    const mu = machAngle(M);
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label="Source Speed" value={M.toFixed(2)} unit="Mach" color="#e2e8f0" sublabel={`${dp.v.toFixed(0)} m/s = ${(dp.v * 3.6).toFixed(0)} km/h`} />
        <MetricCard
          label="Heard Now"
          value={now.length ? now.map((a) => Math.abs(a.f).toFixed(0)).join(' + ') : 'silence'}
          unit={now.length ? 'Hz' : ''}
          color="#38bdf8"
          sublabel={now.length === 1 ? (now[0].cosTheta > 0 ? 'source approaching: higher pitch' : 'source receding: lower pitch') : now.length === 2 ? 'two sounds at once after the boom' : 'ahead of the Mach cone'}
        />
        <MetricCard
          label="Approach / Recede"
          value={M < 1 ? `${(dop.f0 / (1 - M)).toFixed(0)} / ${(dop.f0 / (1 + M)).toFixed(0)}` : `— / ${(dop.f0 / (1 + M)).toFixed(0)}`}
          unit="Hz"
          color="#f59e0b"
          sublabel={M < 1 ? 'f₀/(1 − M) head-on, f₀/(1 + M) going away' : 'head-on sound would arrive time-reversed'}
        />
        <MetricCard
          label={mu !== null ? 'Mach Cone' : 'Subsonic'}
          value={mu !== null ? ((mu * 180) / Math.PI).toFixed(1) : 'no cone'}
          unit={mu !== null ? '°' : ''}
          color="#fb7185"
          sublabel={mu !== null && tb !== null ? `sin μ = 1/M · boom reaches the listener at t = ${tb.toFixed(2)} s` : 'the sound always runs ahead of the source'}
        />
      </div>
    );
    plot = (
      <XYChart
        title="Pitch reaching the listener over the pass (exact retarded time). Supersonic: silence, then the boom, then two sounds at once"
        xLabel="time (s)"
        yLabel="frequency (Hz)"
        xRange={[0, tEnd]}
        yRange={[0, Math.min(fCap, M < 1 ? (dop.f0 / (1 - M)) * 1.15 : fCap)]}
        series={[
          { label: now.length === 2 || M > 1 ? 'earlier emission' : 'received', color: '#38bdf8', points: branchA },
          ...(branchB.length ? [{ label: 'later emission', color: '#a78bfa', points: branchB }] : []),
        ]}
        hLines={[{ value: dop.f0, color: 'rgba(148, 163, 184, 0.6)', label: 'f₀' }]}
        vLines={[
          { value: rt.dopT, color: '#e2e8f0', label: 'now' },
          ...(tb !== null ? [{ value: tb, color: '#fb7185', label: 'boom' }] : []),
        ]}
        version={`${JSON.stringify(dop)}|${Math.round(rt.dopT * 20)}`}
        height={170}
      />
    );
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Sources</span>
          <div className="grid grid-cols-2 gap-1.5">
            {DOPPLER_PRESETS.map((p) => (
              <button key={p.id} type="button" onClick={() => setDop({ preset: p.id, ...p.ui })} className={pillBtn(dop.preset === p.id)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <ParameterSlider
          label="Source Speed"
          value={dop.mach}
          min={0.02}
          max={2.5}
          step={0.01}
          unit=" Mach"
          precision={2}
          hint="cross Mach 1 to see the wavefronts pile up into a cone"
          onChange={(v) => setDop((d) => ({ ...d, mach: v, preset: 'custom' }))}
        />
        <ParameterSlider label="Source Frequency f₀" value={dop.f0} min={100} max={1000} step={10} unit=" Hz" precision={0} onChange={(v) => setDop((d) => ({ ...d, f0: v, preset: 'custom' }))} />
        <ParameterSlider
          label="Listener Distance"
          value={dop.dist}
          min={5}
          max={230}
          step={1}
          unit=" m"
          precision={0}
          hint="from the flight line; or drag the listener"
          onChange={(v) => setDop((d) => ({ ...d, dist: v, preset: 'custom' }))}
        />
        {listenButton('Listen to the Pass', () => {
          // Render the stretch around the closest approach (or the boom) and replay it in step
          const tc = (dop.xo - dp.x0) / Math.max(1, dp.v);
          const t2 = Math.min(tEnd, tb !== null ? tb + 4.5 : Math.max(0, tc) + 4);
          const t1 = Math.max(0, tb !== null ? Math.min(tb - 1.5, t2 - 1) : t2 - 8);
          if (!(t2 - t1 > 0.2)) return null;
          rt.dopT = t1;
          setSpeed(1);
          setRunning(true);
          return renderDopplerSound(dp, dop.xo, yo, t1, t2, SAMPLE_RATE);
        })}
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
        rt.t += 1 / 30;
        rt.beatT += 1 / 30;
        rt.dopT += 1 / 30;
        setTick((n) => n + 1);
      }}
      onReset={() => {
        rt.t = 0;
        rt.beatT = 0;
        rt.dopT = 0;
        stopSound();
        setRunning(true);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['string', 'Vibrating String'],
              ['pipe', 'Air Columns'],
              ['fourier', 'Fourier & Beats'],
              ['doppler', 'Doppler & Sonic Boom'],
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
          {scenario === 'fourier' && (
            <span className="ml-2 flex gap-1.5">
              {(
                [
                  ['synthesis', 'Synthesis'],
                  ['beats', 'Beats'],
                ] as [FourierMode, string][]
              ).map(([id, text]) => (
                <button key={id} type="button" onClick={() => setFmode(id)} className={pillBtn(fmode === id)}>
                  {text}
                </button>
              ))}
            </span>
          )}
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
