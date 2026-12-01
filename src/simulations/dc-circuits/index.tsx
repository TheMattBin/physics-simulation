import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ArrowLeftRight, Eraser, ListPlus, MousePointer2, Trash2 } from 'lucide-react';
import { LabShell } from '../../components/LabShell';
import { LivePlot } from '../../components/LivePlot';
import { MetricCard } from '../../components/MetricCard';
import { useShared, useSharedObject } from '../../components/share';
import { bool, formatNumber, num, oneOf, type Field } from '../../engine/share';
import { ParameterSlider } from '../../components/ParameterSlider';
import { XYChart, type XYSeries } from '../../components/XYChart';
import { RingBuffer } from '../../engine/ringBuffer';
import { clamp, syncCanvasSize } from '../../engine/math';
import type { SimulationEntry } from '../../engine/types';
import { COLS, N_NODES, PRESETS, edgeKey } from './circuits';
import { boardGeom, drawBoard, drawCell, drawRc, hitTest, type BoardPart } from './draw';
import { si, siShort, siTime } from './format';
import {
  BULB_RATED_W,
  CELLS,
  analyzeCircuit,
  capEnergy,
  cellCurrent,
  efficiency,
  evolveCaps,
  linearFit,
  loadPower,
  maxLoadPower,
  powerBalance,
  rcAdvance,
  rcSupply,
  solveCircuit,
  sourceWork,
  takeReading,
  terminalVoltage,
  timeConstants,
  dmmRound,
  type CircuitAnalysis,
  type CircuitSolution,
  type Part,
  type PartKind,
  type RcMode,
  type RcParams,
  type RcState,
} from './physics';

type Scenario = 'builder' | 'rc' | 'cell';
type Tool = 'select' | 'erase' | PartKind;

const TOOLS: { id: Tool; label: string }[] = [
  { id: 'select', label: 'Select' },
  { id: 'wire', label: 'Wire' },
  { id: 'resistor', label: 'Resistor' },
  { id: 'bulb', label: 'Bulb' },
  { id: 'battery', label: 'Battery' },
  { id: 'capacitor', label: 'Capacitor' },
  { id: 'switch', label: 'Switch' },
  { id: 'ammeter', label: 'Ammeter' },
  { id: 'voltmeter', label: 'Voltmeter' },
  { id: 'erase', label: 'Erase' },
];

const KIND_NAME: Record<PartKind, string> = {
  wire: 'Wire',
  resistor: 'Resistor',
  bulb: 'Bulb',
  battery: 'Battery',
  capacitor: 'Capacitor',
  switch: 'Switch',
  ammeter: 'Ammeter',
  voltmeter: 'Voltmeter',
};

const DEFAULTS: Record<PartKind, Partial<Part>> = {
  wire: {},
  resistor: { value: 100 },
  bulb: { value: 12 },
  battery: { value: 6, r: 0 },
  capacitor: { value: 1000e-6 },
  switch: { closed: false },
  ammeter: {},
  voltmeter: {},
};

/** Round to 2 significant figures (log sliders snap to values like 4.7 kΩ or 220 µF) */
const sig2 = (x: number) => {
  const m = Math.pow(10, Math.floor(Math.log10(x)) - 1);
  return Math.round(x / m) * m;
};

function newPart(kind: PartKind, n1: number, n2: number, id: number): Part {
  const lo = Math.min(n1, n2);
  const hi = Math.max(n1, n2);
  // A new battery has + on the right (horizontal) or at the top (vertical); other parts run left→right, top→bottom
  const vertical = hi - lo === COLS;
  const [a, b] = kind === 'battery' && vertical ? [hi, lo] : [lo, hi];
  return { id, kind, a, b, value: 0, ...DEFAULTS[kind] };
}

// ---------------- Share links ----------------

/** One letter per part kind in a share link. */
const KIND_CODE: Record<PartKind, string> = {
  wire: 'w',
  resistor: 'r',
  bulb: 'l',
  battery: 'b',
  capacitor: 'c',
  switch: 's',
  ammeter: 'a',
  voltmeter: 'v',
};
const KIND_OF = new Map(Object.entries(KIND_CODE).map(([kind, code]) => [code, kind as PartKind]));

/** Each kind's value range: its editor slider's (resistors 1 Ω–1 MΩ, capacitors 1 µF–10 mF, …). */
const VALUE_RANGE: Partial<Record<PartKind, [number, number]>> = {
  resistor: [1, 1e6],
  bulb: [1, 1e3],
  capacitor: [1e-6, 1e-2],
  battery: [0.5, 24],
};

const MAX_SHARED_PARTS = 120;

/**
 * A breadboard circuit in a share link: parts joined by "*", each "id_kind_a_b_value", plus
 * "_r" for a battery's internal resistance and "_1"/"_0" for a switch. Only characters a query
 * string leaves unescaped, so a link stays short. Part ids are kept (a preset's initial
 * capacitor charges are keyed by them). Every part must join two neighbouring breadboard
 * nodes, at most one part per edge, with its value inside its slider's range.
 */
const CIRCUIT_FIELD: Field<Part[]> = {
  parse(raw) {
    const items = raw.split('*');
    if (raw === '' || items.length > MAX_SHARED_PARTS) return raw === '' ? [] : undefined;
    const parts: Part[] = [];
    const ids = new Set<number>();
    const edges = new Set<number>();
    for (const item of items) {
      const f = item.split('_');
      const kind = KIND_OF.get(f[1]);
      const [id, a, b] = [f[0], f[2], f[3]].map(Number);
      const value = Number(f[4]);
      if (!kind || ![id, a, b].every(Number.isInteger) || !Number.isFinite(value)) return undefined;
      if (id < 1 || ids.has(id) || a < 0 || b < 0 || a >= N_NODES || b >= N_NODES) return undefined;
      const adjacent = Math.abs(a - b) === COLS || (Math.abs(a - b) === 1 && Math.floor(a / COLS) === Math.floor(b / COLS));
      if (!adjacent || edges.has(edgeKey(a, b))) return undefined;
      ids.add(id);
      edges.add(edgeKey(a, b));
      const range = VALUE_RANGE[kind];
      const part: Part = { id, kind, a, b, value: range ? Math.min(range[1], Math.max(range[0], value)) : 0 };
      if (kind === 'battery') part.r = Math.min(5, Math.max(0, Number(f[5]) || 0));
      if (kind === 'switch') part.closed = f[5] === '1';
      parts.push(part);
    }
    return parts;
  },
  format: (parts) =>
    parts
      .map((p) => {
        const fields = [p.id, KIND_CODE[p.kind], p.a, p.b, formatNumber(p.value)];
        if (p.kind === 'battery') fields.push(formatNumber(p.r ?? 0));
        if (p.kind === 'switch') fields.push(p.closed ? 1 : 0);
        return fields.join('_');
      })
      .join('*'),
};

function partName(p: Part): string {
  if (p.kind === 'resistor' || p.kind === 'bulb') return `${KIND_NAME[p.kind]} ${siShort(p.value, 'Ω')}`;
  if (p.kind === 'battery') return `Battery ${siShort(p.value, 'V')}`;
  if (p.kind === 'capacitor') return `Capacitor ${siShort(p.value, 'F')}`;
  return KIND_NAME[p.kind];
}

/** Voltage shown for a part: the terminal voltage for a battery, V_a − V_b otherwise */
function partVoltage(an: CircuitAnalysis, sol: CircuitSolution, i: number, capV: Map<number, number>): number {
  const p = an.parts[i];
  if (p.kind === 'capacitor') return capV.get(p.id) ?? 0;
  if (p.kind === 'voltmeter') return sol.reading[i];
  const d = sol.V[p.a] - sol.V[p.b];
  return p.kind === 'battery' ? -d : d;
}

function scaleCurrent(values: number[]): { f: number; unit: string } {
  const m = Math.max(0, ...values.map((v) => (Number.isFinite(v) ? Math.abs(v) : 0)));
  if (m >= 1) return { f: 1, unit: 'A' };
  if (m >= 1e-3) return { f: 1e3, unit: 'mA' };
  return { f: 1e6, unit: 'µA' };
}

/** si() split into a MetricCard's value and unit */
function splitSi(x: number, unit: string): { value: string; unit?: string } {
  const [value, u] = si(x, unit).split(' ');
  return { value, unit: u };
}
const pct = (f: number) => (Number.isFinite(f) ? { value: (100 * f).toFixed(1), unit: '%' } : { value: '—', unit: '' });

const RC_PRESETS:{ id: string; label: string; emf: number; R: number; C: number }[] = [
  { id: 'class', label: 'Data-logger practical (τ = 4.7 s)', emf: 6, R: 10_000, C: 470e-6 },
  { id: 'fast', label: 'Quick: 1 kΩ, 220 µF (τ = 0.22 s)', emf: 9, R: 1_000, C: 220e-6 },
  { id: 'super', label: 'Supercapacitor 1 F (τ = 10 s)', emf: 5, R: 10, C: 1 },
];

interface RcUi {
  preset: string;
  emf: number;
  R: number;
  C: number;
  steps: number;
}

const HOLD_TAUS = 5;

export function DcCircuitsLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useShared<Scenario>('scenario', 'builder', oneOf(['builder', 'rc', 'cell']));
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [tick, setTick] = useState(0);

  // ---------------- Builder state ----------------
  const [parts, setParts] = useShared<Part[]>('circuit', PRESETS[0].parts, CIRCUIT_FIELD);
  const [presetId, setPresetId] = useShared('preset', PRESETS[0].id, oneOf([...PRESETS.map((p) => p.id), 'custom']));
  const [tool, setTool] = useState<Tool>('select');
  const [selPart, setSelPart] = useState<number | null>(null);
  const [selNode, setSelNode] = useState<number | null>(null);
  const [showReadings, setShowReadings] = useShared('readings', true, bool);
  const an = useMemo(() => analyzeCircuit(parts, N_NODES), [parts]);

  // ---------------- RC & cell state ----------------
  const [rc, setRc] = useSharedObject<RcUi>(
    { preset: 'class', emf: 6, R: 10_000, C: 470e-6, steps: 4 },
    {
      preset: oneOf([...RC_PRESETS.map((p) => p.id), 'custom']),
      emf: num(1, 12),
      // The log sliders' 10 Ω … 1 MΩ and 10 µF … 1 F
      R: num(10, 1e6),
      C: num(1e-5, 1),
      steps: num(2, 10, { int: true }),
    },
    'rc',
  );
  const [rcMode, setRcMode] = useShared<RcMode>('rcMode', 'charge', oneOf(['charge', 'discharge', 'staircase']));
  const [cellId, setCellId] = useShared('cell', 'aa', oneOf(CELLS.map((c) => c.id)));
  const [loadX, setLoadX] = useShared('loadX', Math.log10(5), num(-1.7, 2.7));
  const [readings, setReadings] = useState<{ I: number; V: number; R: number }[]>([]);
  const [scatter, setScatter] = useShared('scatter', true, bool);
  const cell = CELLS.find((c) => c.id === cellId) ?? CELLS[0];
  const Rload = cell.r * Math.pow(10, loadX);

  const tau = rc.R * rc.C;
  const rcParams: RcParams = useMemo(
    () => ({ emf: rc.emf, R: rc.R, C: rc.C, mode: rcMode, steps: rc.steps, hold: HOLD_TAUS * rc.R * rc.C }),
    [rc.emf, rc.R, rc.C, rc.steps, rcMode],
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  // A preset's initial capacitor charges apply to its parts (a shared circuit keeps their ids);
  // new parts get ids above every shared one
  const [rt] = useState(() => {
    const charge = PRESETS.find((p) => p.id === presetId)?.charge ?? {};
    return {
      t: 0,
      capV: new Map<number, number>(
        parts.filter((p) => p.kind === 'capacitor').map((p) => [p.id, charge[p.id] ?? 0]),
      ),
      initCharge: charge as Record<number, number>,
      phase: new Map<number, number>(),
      work: 0,
      u0: 0,
      sol: null as CircuitSolution | null,
      solAn: null as CircuitAnalysis | null,
      nextId: Math.max(1000, ...parts.map((p) => p.id + 1)),
      scopeId: -1,
      scopeV: new RingBuffer<number>(360),
      scopeI: new RingBuffer<number>(360),
      scopeT: new RingBuffer<number>(360),
      frame: 0,
      drag: null as null | { tool: Tool; last: number },
      hover: null as null | { x: number; y: number; edge: [number, number] | null; node: number | null },
      // RC
      rc: { v: 0, work: 0, heat: 0 } as RcState,
      rcT: 0,
      rcStart: { v: 0, work: 0, heat: 0 } as RcState,
      rcLog: [] as { t: number; v: number; vr: number }[],
      rcPhase: 0,
      // cell
      cellPhase: 0,
    };
  });

  // Speed scale for the moving charges: the largest current this circuit could plausibly carry
  const iRef = useMemo(() => {
    let rMin = Infinity;
    let eMax = 0;
    for (const p of parts) {
      if (p.kind === 'resistor' || p.kind === 'bulb') rMin = Math.min(rMin, p.value);
      if (p.kind === 'battery') eMax = Math.max(eMax, p.value);
    }
    if (!Number.isFinite(rMin)) {
      for (const p of parts) if (p.kind === 'battery' && (p.r ?? 0) > 0) rMin = Math.min(rMin, p.r ?? 0);
    }
    if (!Number.isFinite(rMin)) rMin = an.esr;
    for (const v of rt.capV.values()) eMax = Math.max(eMax, Math.abs(v));
    return Math.max(eMax, 0.1) / rMin;
  }, [parts, an, rt]);

  const scopeId = (() => {
    if (selPart !== null && parts.some((p) => p.id === selPart)) return selPart;
    return (parts.find((p) => p.kind === 'capacitor') ?? parts.find((p) => p.kind === 'battery'))?.id ?? -1;
  })();

  const live = useRef({ scenario, an, iRef, rcParams, cell, Rload, scopeId });
  live.current = { scenario, an, iRef, rcParams, cell, Rload, scopeId };

  // A new circuit: restart the energy count and the moving charges; held charge carries over.
  useEffect(() => {
    rt.phase.clear();
    for (const i of an.shortedCaps) rt.capV.set(an.parts[i].id, 0);
    rt.work = 0;
    rt.u0 = capEnergy(
      an,
      an.caps.map((i) => rt.capV.get(an.parts[i].id) ?? 0),
    );
    rt.scopeV.clear();
    rt.scopeI.clear();
    rt.scopeT.clear();
  }, [an, rt]);
  useEffect(() => {
    rt.scopeV.clear();
    rt.scopeI.clear();
    rt.scopeT.clear();
  }, [scopeId, rt]);

  // Throwing the switch or changing R, C or ε restarts the RC record from the present charge
  const restartRc = (v: number) => {
    rt.rcT = 0;
    rt.rc = { v, work: 0, heat: 0 };
    rt.rcStart = rt.rc;
    rt.rcLog = [];
  };
  useEffect(() => restartRc(rt.rc.v), [rcParams]);

  const loadPreset = (id: string) => {
    const pr = PRESETS.find((p) => p.id === id);
    setPresetId(id);
    setSelPart(null);
    setSelNode(null);
    rt.t = 0;
    rt.initCharge = pr?.charge ?? {};
    rt.capV = new Map(Object.entries(rt.initCharge).map(([k, v]) => [Number(k), v]));
    setParts(pr ? pr.parts.map((p) => ({ ...p })) : []);
    setRunning(true);
  };

  // ---------------- Animation loop ----------------
  const stepSim = (h: number) => {
    const L = live.current;
    if (L.scenario === 'builder') {
      const A = L.an;
      let v = Float64Array.from(A.caps, (i) => rt.capV.get(A.parts[i].id) ?? 0);
      if (h > 0) {
        const st = evolveCaps(A, v, h);
        rt.work += sourceWork(A, st.intV, h);
        v = st.v;
        A.caps.forEach((i, j) => rt.capV.set(A.parts[i].id, v[j]));
        rt.t += h;
      }
      const sol = solveCircuit(A, v);
      rt.sol = sol;
      rt.solAn = A;
      A.parts.forEach((p, i) => {
        const x = sol.I[i] / L.iRef;
        const rate = Number.isFinite(x) ? clamp(x, -1.25, 1.25) : Math.sign(sol.I[i]) * 1.25;
        if (Math.abs(rate) > 2e-3) rt.phase.set(p.id, (rt.phase.get(p.id) ?? 0) + 6 * rate * h);
      });
      if (h > 0 && ++rt.frame % 2 === 0) {
        const si = A.parts.findIndex((p) => p.id === L.scopeId);
        if (si >= 0) {
          rt.scopeT.push(rt.t);
          rt.scopeV.push(partVoltage(A, sol, si, rt.capV));
          rt.scopeI.push(Number.isFinite(sol.I[si]) ? sol.I[si] : NaN);
        }
      }
    } else if (L.scenario === 'rc') {
      if (h > 0) {
        rt.rc = rcAdvance(rt.rc, L.rcParams, rt.rcT, h);
        rt.rcT += h;
        const I = (rcSupply(L.rcParams, rt.rcT).u - rt.rc.v) / L.rcParams.R;
        rt.rcPhase += clamp(I / (L.rcParams.emf / L.rcParams.R), -1.2, 1.2) * 2.4 * h;
        const tauNow = L.rcParams.R * L.rcParams.C;
        const last = rt.rcLog[rt.rcLog.length - 1];
        if ((!last || rt.rcT - last.t >= tauNow / 8) && rt.rcLog.length < 400) {
          rt.rcLog.push({ t: rt.rcT, v: rt.rc.v, vr: I * L.rcParams.R });
        }
      }
    } else if (h > 0) {
      const { emf, r } = L.cell;
      rt.cellPhase += (cellCurrent(emf, r, L.Rload) / (emf / r)) * 4 * h;
    }
  };

  const drawRef = useRef<() => void>(() => {});
  drawRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = syncCanvasSize(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    if (scenario === 'builder') drawBuilder(ctx, width, height);
    else if (scenario === 'rc') {
      const u = rcSupply(rcParams, rt.rcT).u;
      drawRc(ctx, width, height, {
        emf: rc.emf,
        R: rc.R,
        C: rc.C,
        v: rt.rc.v,
        I: (u - rt.rc.v) / rc.R,
        u,
        mode: rcMode,
        steps: rc.steps,
        phase: rt.rcPhase,
        work: rt.rc.work,
        heat: rt.rc.heat,
        stored: 0.5 * rc.C * rt.rc.v * rt.rc.v,
        header: `τ = RC = ${siTime(tau)}   ·   t = ${siTime(rt.rcT)} = ${(rt.rcT / tau).toFixed(2)} τ since the switch was thrown`,
      });
    } else {
      const I = cellCurrent(cell.emf, cell.r, Rload);
      const V = terminalVoltage(cell.emf, cell.r, Rload);
      drawCell(ctx, width, height, {
        label: cell.label,
        emf: cell.emf,
        r: cell.r,
        R: Rload,
        I,
        V,
        pLoad: loadPower(cell.emf, cell.r, Rload),
        pInt: I * I * cell.r,
        pMax: maxLoadPower(cell.emf, cell.r),
        phase: rt.cellPhase,
        readingI: si(dmmRound(I), 'A', 4),
        readingV: si(dmmRound(V), 'V', 4),
      });
    }
    ctx.restore();
  };

  const stepRef = useRef(stepSim);
  stepRef.current = stepSim;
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

  // ---------------- Builder drawing ----------------
  const capVolts = (A: CircuitAnalysis) => A.caps.map((i) => rt.capV.get(A.parts[i].id) ?? 0);
  // Fresh at every render, so values edited while paused show at once
  const sol = solveCircuit(an, capVolts(an));
  const shortIds = new Set(sol.shortParts.map((i) => parts[i].id));
  const taus = timeConstants(an);

  function drawBuilder(ctx: CanvasRenderingContext2D, width: number, height: number) {
    const s = rt.sol && rt.solAn === an ? rt.sol : sol;
    let vMin = Infinity;
    let vMax = -Infinity;
    for (const x of s.V) {
      if (Number.isFinite(x)) {
        vMin = Math.min(vMin, x);
        vMax = Math.max(vMax, x);
      }
    }
    if (!Number.isFinite(vMin)) vMin = vMax = 0;
    const vScale = Math.max(vMax - vMin, 1);
    const bps: BoardPart[] = parts.map((p, i) => {
      const I = s.I[i];
      const vd = partVoltage(an, s, i, rt.capV);
      let valueText = '';
      let readingText: string | null = null;
      let readingColor = '#7dd3fc';
      if (p.kind === 'resistor' || p.kind === 'bulb') {
        valueText = siShort(p.value, 'Ω');
        if (showReadings) readingText = si(Math.abs(I), 'A');
      } else if (p.kind === 'battery') {
        valueText = `${siShort(p.value, 'V')}${(p.r ?? 0) > 0 ? ` · r ${siShort(p.r ?? 0, 'Ω')}` : ''}`;
        if (showReadings) readingText = shortIds.has(p.id) ? '∞ A' : si(Math.abs(I), 'A');
        if (shortIds.has(p.id)) readingColor = '#fb7185';
      } else if (p.kind === 'capacitor') {
        valueText = siShort(p.value, 'F');
        if (showReadings) readingText = si(vd, 'V');
        readingColor = '#f472b6';
      } else if (p.kind === 'ammeter') {
        valueText = si(I, 'A');
      } else if (p.kind === 'voltmeter') {
        valueText = si(s.reading[i], 'V');
      }
      return {
        part: p,
        I,
        phase: rt.phase.get(p.id) ?? 0,
        body: {
          power: p.kind === 'resistor' || p.kind === 'bulb' ? I * I * p.value : 0,
          charge: vd / vScale,
          closed: !!p.closed,
          shorted: shortIds.has(p.id),
        },
        valueText,
        readingText,
        readingColor,
      };
    });
    const hov = rt.hover;
    let tooltip: { x: number; y: number; lines: string[] } | null = null;
    if (hov && tool === 'select') {
      const hp = hov.edge ? parts.find((p) => edgeKey(p.a, p.b) === edgeKey(...(hov.edge as [number, number]))) : undefined;
      if (hov.node !== null && Number.isFinite(s.V[hov.node])) tooltip = { x: hov.x, y: hov.y, lines: [`Junction potential ${si(s.V[hov.node], 'V')}`, 'click to check the junction rule'] };
      else if (hp && hp.kind !== 'wire') {
        const i = parts.indexOf(hp);
        const vd = partVoltage(an, s, i, rt.capV);
        const lines = [partName(hp)];
        if (hp.kind === 'voltmeter') lines.push(`reads ${si(s.reading[i], 'V')}`);
        else {
          lines.push(`V = ${si(vd, 'V')}   I = ${shortIds.has(hp.id) ? '∞' : si(Math.abs(s.I[i]), 'A')}`);
          if (hp.kind === 'resistor' || hp.kind === 'bulb') lines.push(`P = I²R = ${si(s.I[i] ** 2 * hp.value, 'W')}`);
          if (hp.kind === 'capacitor') lines.push(`Q = ${si(hp.value * vd, 'C')}   U = ${si(0.5 * hp.value * vd * vd, 'J')}`);
        }
        tooltip = { x: hov.x, y: hov.y, lines };
      }
    }
    const hint =
      tool === 'select'
        ? 'click a part to edit it, a switch to flip it, a junction to check Kirchhoff’s current law'
        : tool === 'erase'
          ? 'click or drag over parts to remove them'
          : tool === 'wire'
            ? 'click or drag along the grid to lay wire'
            : `click a gap between two dots to place a ${KIND_NAME[tool].toLowerCase()}${tool === 'battery' ? '; click it again to flip it' : ''}`;
    drawBoard(ctx, width, height, {
      parts: bps,
      V: s.V,
      vMin,
      vMax,
      selectedPart: selPart,
      selectedNode: selNode,
      hoverEdge: tool !== 'select' && hov ? hov.edge : null,
      ghost: tool === 'select' ? null : tool,
      tooltip,
      header: an.caps.length ? `t = ${siTime(rt.t)}` : '',
      hint,
      warning: an.singular
        ? 'This circuit has no unique solution'
        : !s.shortParts.length
          ? null
          : s.shortParts.some((i) => an.group[parts[i].a] === an.group[parts[i].b])
            ? 'Short circuit! A wire joins the terminals of an ideal battery: the current is unlimited'
            : 'Short circuit! Ideal batteries are joined with no resistance between them: the current is unlimited',
    });
  }

  // ---------------- Builder editing ----------------
  const placeAt = (edge: [number, number], t: Tool, first: boolean) => {
    const key = edgeKey(...edge);
    const existing = parts.find((p) => edgeKey(p.a, p.b) === key);
    if (t === 'erase') {
      if (existing) {
        setParts((ps) => ps.filter((p) => edgeKey(p.a, p.b) !== key));
        setPresetId('custom');
      }
      return;
    }
    if (t === 'select') return;
    if (existing && existing.kind === t) {
      if (first && t === 'battery') {
        setParts((ps) => ps.map((p) => (p.id === existing.id ? { ...p, a: p.b, b: p.a } : p)));
        setPresetId('custom');
      }
      if (first && t === 'switch') setParts((ps) => ps.map((p) => (p.id === existing.id ? { ...p, closed: !p.closed } : p)));
      if (first) setSelPart(existing.id);
      return;
    }
    if (existing && !first) return; // dragging only fills empty gaps
    const id = rt.nextId++;
    const np = newPart(t, edge[0], edge[1], id);
    setParts((ps) => [...ps.filter((p) => edgeKey(p.a, p.b) !== key), np]);
    setPresetId('custom');
    if (t !== 'wire') {
      setSelPart(id);
      setSelNode(null);
    }
  };

  const updatePart = (id: number, patch: Partial<Part>) => {
    setParts((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const pointer = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    return { px, py, hit: hitTest(boardGeom(rect.width, rect.height), px, py) };
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (scenario !== 'builder') return;
    const { hit } = pointer(e);
    if (tool === 'select') {
      const usedNode = hit.node !== null && parts.some((p) => p.a === hit.node || p.b === hit.node);
      if (usedNode) {
        setSelNode(hit.node);
        setSelPart(null);
        return;
      }
      const p = hit.edge ? parts.find((q) => edgeKey(q.a, q.b) === edgeKey(...(hit.edge as [number, number]))) : undefined;
      setSelNode(null);
      setSelPart(p ? p.id : null);
      if (p?.kind === 'switch') updatePart(p.id, { closed: !p.closed });
      return;
    }
    if (!hit.edge) return;
    rt.drag = { tool, last: edgeKey(...hit.edge) };
    e.currentTarget.setPointerCapture(e.pointerId);
    placeAt(hit.edge, tool, true);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (scenario !== 'builder') return;
    const { px, py, hit } = pointer(e);
    rt.hover = { x: px, y: py, edge: hit.edge, node: hit.node };
    e.currentTarget.style.cursor = tool === 'select' ? (hit.edge || hit.node !== null ? 'pointer' : 'default') : 'crosshair';
    if (rt.drag && hit.edge && (rt.drag.tool === 'wire' || rt.drag.tool === 'erase')) {
      const key = edgeKey(...hit.edge);
      if (key !== rt.drag.last) {
        rt.drag.last = key;
        placeAt(hit.edge, rt.drag.tool, false);
      }
    }
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    rt.drag = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  // ---------------- UI pieces ----------------
  const pillBtn = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active ? 'border-rose-500/45 bg-rose-500/15 text-rose-200' : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
    }`;
  const actionBtn =
    'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 hover:bg-slate-800';

  let metrics: ReactNode;
  let plot: ReactNode;
  let controls: ReactNode;

  if (scenario === 'builder') {
    const v = capVolts(an);
    const pb = powerBalance(an, sol, v);
    const U = capEnergy(an, v);
    const heatSoFar = rt.work - (U - rt.u0);
    const sel = parts.find((p) => p.id === selPart) ?? null;
    const selIdx = sel ? parts.indexOf(sel) : -1;
    const cards: ReactNode[] = [];
    if (sel) {
      const I = sol.I[selIdx];
      const vd = partVoltage(an, sol, selIdx, rt.capV);
      const Itext = shortIds.has(sel.id) ? '∞' : si(Math.abs(I), 'A').split(' ')[0];
      const Iunit = shortIds.has(sel.id) ? 'A' : si(Math.abs(I), 'A').split(' ')[1];
      if (sel.kind === 'resistor' || sel.kind === 'bulb') {
        const P = I * I * sel.value;
        cards.push(
          <MetricCard key="i" label="Current I" value={Itext} unit={Iunit} color="#38bdf8" sublabel="the same all along a series path" />,
          <MetricCard key="v" label="Voltage Across" {...splitSi(Math.abs(vd), 'V')} color="#a78bfa" sublabel={`Ohm’s law: V = IR = ${si(Math.abs(I) * sel.value, 'V')}`} />,
          <MetricCard key="p" label="Power P = I²R" {...splitSi(P, 'W')} color="#f59e0b" sublabel={sel.kind === 'bulb' ? `${((100 * P) / BULB_RATED_W).toFixed(0)} % of its 3 W rating` : 'turned into heat'} />,
          <MetricCard key="r" label="Resistance" {...splitSi(sel.value, 'Ω')} color="#fb7185" sublabel={sel.kind === 'bulb' ? 'treated as ohmic (fixed R)' : 'set it in the editor below'} />,
        );
      } else if (sel.kind === 'battery') {
        const r = an.rEff[selIdx];
        cards.push(
          <MetricCard key="e" label="EMF ε" {...splitSi(sel.value, 'V')} color="#f59e0b" sublabel={`internal r = ${siShort(sel.r ?? 0, 'Ω')}`} />,
          <MetricCard key="v" label="Terminal Voltage" {...splitSi(vd, 'V')} color="#a78bfa" sublabel={!Number.isFinite(I) ? 'shorted: both terminals at one potential' : r > 0 ? `ε − Ir: ${si(Math.abs(I * r), 'V')} lost inside` : 'ideal: always equals ε'} />,
          <MetricCard key="i" label="Current" value={Itext} unit={Iunit} color="#38bdf8" sublabel={!Number.isFinite(I) ? 'unlimited: short circuit' : I >= 0 ? 'out of + : discharging' : 'into + : being charged'} />,
          <MetricCard key="p" label="Power Delivered" {...splitSi(Number.isFinite(I) ? sel.value * I - I * I * r : Infinity, 'W')} color="#34d399" sublabel={`ε·I − I²r${r > 0 && Number.isFinite(I) ? ` (${si(I * I * r, 'W')} heats the battery)` : ''}`} />,
        );
      } else if (sel.kind === 'capacitor') {
        const tauHere = taus.length ? siTime(taus[0]) : '—';
        cards.push(
          <MetricCard key="v" label="Voltage v" {...splitSi(vd, 'V')} color="#f472b6" sublabel={`τ of this circuit ${tauHere}`} />,
          <MetricCard key="q" label="Charge Q = Cv" {...splitSi(sel.value * vd, 'C')} color="#fb7185" sublabel="+Q on one plate, −Q on the other" />,
          <MetricCard key="u" label="Energy ½Cv²" {...splitSi(0.5 * sel.value * vd * vd, 'J')} color="#f59e0b" sublabel="stored in the electric field" />,
          <MetricCard key="i" label="Current" value={Itext} unit={Iunit} color="#38bdf8" sublabel={Math.abs(I) < 1e-12 ? 'none: fully charged (no DC through a capacitor)' : I * vd > 0 ? 'charging' : 'discharging'} />,
        );
      } else if (sel.kind === 'switch') {
        cards.push(
          <MetricCard key="s" label="Switch" value={sel.closed ? 'closed' : 'open'} color="#e2e8f0" sublabel="click it to flip" />,
          <MetricCard key="v" label="Voltage Across" {...splitSi(Math.abs(vd), 'V')} color="#a78bfa" sublabel={sel.closed ? 'a closed switch is a wire: 0 V' : 'the whole push of the battery can sit here'} />,
          <MetricCard key="i" label="Current" value={Itext} unit={Iunit} color="#38bdf8" sublabel={sel.closed ? '' : 'no path: no current'} />,
        );
      } else if (sel.kind === 'ammeter') {
        cards.push(
          <MetricCard key="i" label="Ammeter Reading" {...splitSi(I, 'A')} color="#f59e0b" sublabel="current in through the red + lead; ideal: 0 Ω" />,
          <MetricCard key="h" label="How to Use It" value="in series" color="#e2e8f0" sublabel="across a part it shorts that part out" />,
        );
      } else if (sel.kind === 'voltmeter') {
        cards.push(
          <MetricCard key="v" label="Voltmeter Reading" {...splitSi(sol.reading[selIdx], 'V')} color="#a78bfa" sublabel="V(red +) − V(black); ideal: no current" />,
          <MetricCard key="h" label="How to Use It" value="in parallel" color="#e2e8f0" sublabel="in series it blocks the current and reads the EMF" />,
        );
      } else {
        cards.push(<MetricCard key="i" label="Wire Current" value={Itext} unit={Iunit} color="#38bdf8" sublabel="ideal wire: no voltage drop" />);
      }
    } else if (selNode !== null) {
      let sumIn = 0;
      let sumOut = 0;
      let branches = 0;
      let unlimited = false;
      parts.forEach((p, i) => {
        if (p.a !== selNode && p.b !== selNode) return;
        if (p.kind === 'voltmeter' || (p.kind === 'switch' && !p.closed)) return;
        const out = p.a === selNode ? sol.I[i] : -sol.I[i];
        branches++;
        if (!Number.isFinite(out)) unlimited = true;
        else if (out > 0) sumOut += out;
        else sumIn -= out;
      });
      cards.push(
        <MetricCard key="v" label="Potential" {...splitSi(sol.V[selNode], 'V')} color="#a78bfa" sublabel="relative to a battery’s − terminal" />,
        <MetricCard
          key="k"
          label="Junction Rule Σ in = Σ out"
          {...(unlimited ? { value: '∞', unit: 'A' } : splitSi(sumIn, 'A'))}
          color="#34d399"
          sublabel={unlimited ? 'an unlimited short-circuit current passes through here' : `in ${si(sumIn, 'A')} · out ${si(sumOut, 'A')} · ${branches} branches`}
        />,
      );
    } else {
      let battI = 0;
      parts.forEach((p, i) => p.kind === 'battery' && Number.isFinite(sol.I[i]) && (battI += Math.abs(sol.I[i])));
      cards.push(
        <MetricCard key="b" label="Battery Current" {...splitSi(battI, 'A')} color="#38bdf8" sublabel="total from all batteries" />,
        <MetricCard key="u" label="Stored in Capacitors" {...splitSi(U, 'J')} color="#f472b6" sublabel="Σ ½Cv²" />,
      );
    }
    const finite = Number.isFinite(pb.source);
    cards.push(
      <MetricCard
        key="pb"
        label="Power In = Heat + Storage"
        value={finite ? si(pb.source, 'W').split(' ')[0] : '∞'}
        unit={finite ? si(pb.source, 'W').split(' ')[1] : 'W'}
        color="#f59e0b"
        sublabel={finite ? `heat ${si(pb.heat, 'W')} + storing ${si(pb.storage, 'W')}` : 'short circuit'}
      />,
      <MetricCard
        key="tau"
        label={an.caps.length ? 'Time Constants τ' : 'Heat Since Last Change'}
        value={an.caps.length ? (taus.length ? siTime(taus[0]) : 'none') : Number.isFinite(heatSoFar) ? si(heatSoFar, 'J') : '∞'}
        color="#34d399"
        sublabel={
          an.caps.length
            ? `${taus.length > 1 ? `also ${taus.slice(1, 3).map(siTime).join(', ')} · ` : ''}heat so far ${Number.isFinite(heatSoFar) ? si(heatSoFar, 'J') : '∞'}`
            : 'work done by the batteries'
        }
      />,
    );
    metrics = <div className="grid grid-cols-2 gap-2.5">{cards}</div>;

    const scopePart = parts.find((p) => p.id === scopeId);
    const Iv = rt.scopeI.toArray();
    const sc = scaleCurrent(Iv);
    plot = (
      <div className="space-y-3">
        <div className="rounded-xl border border-slate-800/90 bg-[#0a0f1c] p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-200">Parts bin</span>
            <span className="text-[11px] text-slate-500">parts snap between neighbouring dots · tidy circuits read like the textbook diagram</span>
          </div>
          <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
            {TOOLS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTool(t.id)}
                className={`flex flex-col items-center gap-1 rounded-lg border px-1 py-1.5 text-[11px] font-medium transition-colors ${
                  tool === t.id ? 'border-rose-500/50 bg-rose-500/15 text-rose-100' : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <ToolIcon tool={t.id} />
                {t.label}
              </button>
            ))}
          </div>
        </div>
        {scopePart && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <LivePlot
              title={`Voltage: ${partName(scopePart)}`}
              yUnit="V"
              x={{ label: 'Time', unit: 's', values: rt.scopeT.toArray() }}
              series={[{ label: scopePart.kind === 'battery' ? 'terminal V' : 'V', color: '#a78bfa', values: rt.scopeV.toArray() }]}
              version={tick}
              height={120}
            />
            <LivePlot
              title={`Current: ${partName(scopePart)}`}
              yUnit={sc.unit}
              x={{ label: 'Time', unit: 's', values: rt.scopeT.toArray() }}
              series={[{ label: 'I', color: '#38bdf8', values: Iv.map((x) => x * sc.f) }]}
              version={tick}
              height={120}
            />
          </div>
        )}
      </div>
    );

    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Circuits</span>
          <div className="grid grid-cols-2 gap-1.5">
            {PRESETS.map((p) => (
              <button key={p.id} type="button" onClick={() => loadPreset(p.id)} className={pillBtn(presetId === p.id)}>
                {p.label}
              </button>
            ))}
            <button type="button" onClick={() => loadPreset('blank')} className={pillBtn(presetId === 'blank')}>
              Blank Board
            </button>
          </div>
          <p className="text-[11px] leading-snug text-slate-500">
            {PRESETS.find((p) => p.id === presetId)?.note ?? (presetId === 'blank' ? 'Pick a part from the bin under the board and click between two dots.' : 'Your own circuit.')}
          </p>
        </div>
        {sel && (
          <PartEditor
            part={sel}
            onChange={(patch) => {
              updatePart(sel.id, patch);
              // Flipping a battery or a meter's leads changes the circuit; value edits keep the preset's note
              if (patch.a !== undefined) setPresetId('custom');
            }}
            onDelete={() => {
              setParts((ps) => ps.filter((p) => p.id !== sel.id));
              setPresetId('custom');
            }}
            onDischarge={() => rt.capV.set(sel.id, 0)}
          />
        )}
        {!sel && (
          <p className="rounded-lg border border-slate-800 bg-[#080d18] p-2.5 text-[11px] leading-snug text-slate-400">
            Choose <span className="text-slate-200">Select</span> and click a part to change its value, or a junction to check Kirchhoff’s current law. Hover over anything for its voltage and current.
          </p>
        )}
        <label className="flex items-center gap-2 text-xs text-slate-300">
          <input type="checkbox" checked={showReadings} onChange={(e) => setShowReadings(e.target.checked)} className="accent-rose-400" />
          Show currents and capacitor voltages on the board
        </label>
      </>
    );
  } else if (scenario === 'rc') {
    const u = rcSupply(rcParams, rt.rcT).u;
    const I = (u - rt.rc.v) / rc.R;
    const stored = 0.5 * rc.C * rt.rc.v * rt.rc.v;
    const charging = rcMode !== 'discharge';
    const tEnd = rcMode === 'staircase' ? rc.steps * HOLD_TAUS * tau : 6 * tau;
    // exact curves for this phase
    const curveV: { x: number; y: number }[] = [];
    const curveR: { x: number; y: number }[] = [];
    let st = rt.rcStart;
    const N = 300;
    for (let k = 0; k <= N; k++) {
      const t = (k / N) * tEnd;
      if (k > 0) st = rcAdvance(st, rcParams, ((k - 1) / N) * tEnd, tEnd / N);
      curveV.push({ x: t, y: st.v });
      curveR.push({ x: t, y: rcSupply(rcParams, Math.min(t, tEnd * (1 - 1e-9))).u - st.v });
    }
    const vTop = Math.max(rc.emf, rt.rcStart.v, 1e-9) * 1.08;
    const yLo = Math.min(0, ...curveR.map((p) => p.y)) * 1.08;
    const ref = charging ? rc.emf : rt.rcStart.v;
    const series: XYSeries[] = [
      { label: 'v_C exact', color: '#f472b6', points: curveV, dashed: true, width: 1.5 },
      { label: 'v_R = IR exact', color: '#38bdf8', points: curveR, dashed: true, width: 1.5 },
      { label: 'v_C logged', color: '#f472b6', points: rt.rcLog.map((p) => ({ x: p.t, y: p.v })), dots: true },
      { label: 'v_R logged', color: '#38bdf8', points: rt.rcLog.map((p) => ({ x: p.t, y: p.vr })), dots: true },
    ];
    const vLines = [1, 2, 3, 4, 5].filter((k) => k * tau <= tEnd && rcMode !== 'staircase').map((k) => ({ value: k * tau, color: 'rgba(148, 163, 184, 0.35)', label: `${k}τ` }));
    vLines.push({ value: Math.min(rt.rcT, tEnd), color: '#e2e8f0', label: 'now' });
    plot = (
      <XYChart
        title={
          rcMode === 'staircase'
            ? `Staircase charging: ${rc.steps} steps, each held 5τ. v_C + IR always equals the supply (Kirchhoff’s loop rule)`
            : `${charging ? 'Charging' : 'Discharging'}: v_C ${charging ? 'rises to 63 %' : 'falls to 37 %'} in one τ. v_C + IR always equals the supply (Kirchhoff’s loop rule)`
        }
        xLabel="time since the switch (s)"
        yLabel="voltage (V)"
        xRange={[0, tEnd]}
        yRange={[yLo, vTop]}
        series={series}
        vLines={vLines}
        hLines={rcMode === 'staircase' ? [] : [{ value: charging ? 0.632 * ref + 0.368 * rt.rcStart.v : 0.368 * ref, color: 'rgba(244, 114, 182, 0.5)', label: charging ? '63 %' : '37 %' }]}
        version={`${tick}|${rcMode}|${JSON.stringify(rc)}`}
        height={190}
      />
    );
    // Charging from empty, heat/supplied → ½. In N steps, heat/stored → 1/N (heat/supplied → 1/(N + 1)).
    const startU = 0.5 * rc.C * rt.rcStart.v * rt.rcStart.v;
    const lastCard =
      rcMode === 'discharge'
        ? { label: 'Heat Released', ...splitSi(rt.rc.heat, 'J'), sublabel: `all of the ${si(startU, 'J')} it started with, whatever R` }
        : rcMode === 'staircase'
          ? {
              label: 'Heat ÷ Energy Stored',
              ...pct(stored > startU ? rt.rc.heat / (stored - startU) : NaN),
              sublabel: `→ 1/N = ${(100 / rc.steps).toFixed(1)} % for N = ${rc.steps}; one jump gives 100 %`,
            }
          : { label: 'Heat ÷ Energy Supplied', ...pct(rt.rc.work > 0 ? rt.rc.heat / rt.rc.work : NaN), sublabel: 'charging from empty → 50 %, whatever R' };
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label="Time Constant τ = RC" value={siTime(tau).split(' ')[0]} unit={siTime(tau).split(' ')[1]} color="#34d399" sublabel={`half-life τ·ln 2 = ${siTime(tau * Math.LN2)}`} />
        <MetricCard
          label="Capacitor Voltage"
          {...splitSi(rt.rc.v, 'V')}
          color="#f472b6"
          sublabel={`${((100 * rt.rc.v) / rc.emf).toFixed(1)} % of ε`}
        />
        <MetricCard label="Current" {...splitSi(Math.abs(I), 'A')} color="#38bdf8" sublabel={`(supply − v_C)/R · started at ${si(Math.abs((rcSupply(rcParams, 0).u - rt.rcStart.v) / rc.R), 'A')}`} />
        <MetricCard label="Charge Q = Cv" {...splitSi(rc.C * rt.rc.v, 'C')} color="#fb7185" sublabel={`full: Cε = ${si(rc.C * rc.emf, 'C')}`} />
        <MetricCard label="Energy Stored ½Cv²" {...splitSi(stored, 'J')} color="#f472b6" sublabel={`supplied ${si(rt.rc.work, 'J')} since the switch`} />
        <MetricCard label={lastCard.label} value={lastCard.value} unit={lastCard.unit} color="#f59e0b" sublabel={lastCard.sublabel} />
      </div>
    );
    const logSlider = (label: string, x: number, lo: number, hi: number, unit: string, hint: string, set: (v: number) => void) => (
      <ParameterSlider label={label} value={Math.log10(x)} min={lo} max={hi} step={0.01} format={() => siShort(x, unit)} hint={hint} onChange={(v) => set(sig2(Math.pow(10, v)))} />
    );
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Presets</span>
          <div className="grid grid-cols-1 gap-1.5">
            {RC_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  restartRc(0);
                  setRc((s) => ({ ...s, preset: p.id, emf: p.emf, R: p.R, C: p.C }));
                  setRcMode('charge');
                  setRunning(true);
                }}
                className={pillBtn(rc.preset === p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Switch</span>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['charge', 'Charge'],
                ['discharge', 'Discharge'],
                ['staircase', 'Charge in Steps'],
              ] as [RcMode, string][]
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  // Stepped charging is compared with one jump from empty, so it starts discharged
                  restartRc(id === 'staircase' ? 0 : rt.rc.v);
                  setRcMode(id);
                  setRunning(true);
                }}
                className={pillBtn(rcMode === id)}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
        {rcMode === 'staircase' && (
          <ParameterSlider
            label="Steps N"
            value={rc.steps}
            min={2}
            max={10}
            step={1}
            precision={0}
            hint="raise the supply in N equal steps, waiting 5τ at each: only 1/N as much heat"
            onChange={(v) => setRc((s) => ({ ...s, steps: v }))}
          />
        )}
        <ParameterSlider label="Battery EMF ε" value={rc.emf} min={1} max={12} step={0.5} unit=" V" precision={1} onChange={(v) => setRc((s) => ({ ...s, emf: v, preset: 'custom' }))} />
        {logSlider('Resistance R', rc.R, 1, 6, 'Ω', 'larger R: smaller current, slower charging', (v) => setRc((s) => ({ ...s, R: v, preset: 'custom' })))}
        {logSlider('Capacitance C', rc.C, -5, 0, 'F', 'larger C: more charge to move, slower charging', (v) => setRc((s) => ({ ...s, C: v, preset: 'custom' })))}
      </>
    );
  } else {
    const I = cellCurrent(cell.emf, cell.r, Rload);
    const V = terminalVoltage(cell.emf, cell.r, Rload);
    const P = loadPower(cell.emf, cell.r, Rload);
    const Pm = maxLoadPower(cell.emf, cell.r);
    const Isc = cell.emf / cell.r;
    const fit = linearFit(
      readings.map((p) => p.I),
      readings.map((p) => p.V),
    );
    const sciRange: [number, number] = [-1.7, 2.7];
    const curve = (fn: (R: number) => number) =>
      Array.from({ length: 161 }, (_, k) => {
        const x = sciRange[0] + (k / 160) * (sciRange[1] - sciRange[0]);
        const R = cell.r * Math.pow(10, x);
        return { x: R, y: fn(R) };
      });
    plot = (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <XYChart
          title="V–I graph: terminal p.d. against current. Intercept = ε, gradient = −r"
          xLabel="current I (A)"
          yLabel="terminal p.d. V (V)"
          xRange={[0, Isc * 1.04]}
          yRange={[0, cell.emf * 1.12]}
          series={[
            { label: 'V = ε − Ir', color: 'rgba(148, 163, 184, 0.7)', dashed: true, points: [{ x: 0, y: cell.emf }, { x: Isc, y: 0 }] },
            ...(fit && readings.length >= 2 ? [{ label: 'best fit', color: '#34d399', points: [{ x: 0, y: fit.intercept }, { x: Isc, y: fit.intercept + fit.slope * Isc }] }] : []),
            { label: 'readings', color: '#f59e0b', dots: true, points: readings.map((p) => ({ x: p.I, y: p.V })) },
          ]}
          markers={[{ x: I, y: V, color: '#38bdf8', label: 'now' }]}
          version={`${cellId}|${readings.length}|${loadX}`}
          height={200}
        />
        <XYChart
          title="Load power P/P_max and efficiency η against load resistance: P peaks at R = r, where η = 50 %"
          xLabel="load resistance R (Ω)"
          yLabel="fraction"
          xLog
          xRange={[cell.r * Math.pow(10, sciRange[0]), cell.r * Math.pow(10, sciRange[1])]}
          yRange={[0, 1.08]}
          series={[
            { label: 'P / P_max', color: '#34d399', points: curve((R) => loadPower(cell.emf, cell.r, R) / Pm) },
            { label: 'efficiency η', color: '#a78bfa', points: curve((R) => efficiency(cell.r, R)) },
          ]}
          vLines={[{ value: cell.r, color: 'rgba(251, 113, 133, 0.7)', label: 'R = r' }]}
          markers={[{ x: Rload, y: P / Pm, color: '#38bdf8', label: 'now' }]}
          version={`${cellId}|${loadX}`}
          height={200}
        />
      </div>
    );
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label="Current I = ε/(R + r)" {...splitSi(I, 'A')} color="#38bdf8" sublabel={`short-circuit ε/r = ${si(Isc, 'A')}`} />
        <MetricCard label="Terminal p.d. V" {...splitSi(V, 'V')} color="#a78bfa" sublabel={`lost volts Ir = ${si(cell.emf - V, 'V')}`} />
        <MetricCard label="Power to the Load" {...splitSi(P, 'W')} color="#34d399" sublabel={`${((100 * P) / Pm).toFixed(1)} % of the most possible, ε²/4r = ${si(Pm, 'W')}`} />
        <MetricCard label="Efficiency η = R/(R + r)" value={(100 * efficiency(cell.r, Rload)).toFixed(1)} unit="%" color="#f59e0b" sublabel={`${si(I * I * cell.r, 'W')} heats the cell itself`} />
        <MetricCard
          label="Measured EMF (intercept)"
          value={fit ? fit.intercept.toFixed(cell.emf < 2 ? 3 : 2) : '—'}
          unit={fit ? 'V' : ''}
          color="#f59e0b"
          sublabel={fit && Number.isFinite(fit.seIntercept) ? `± ${fit.seIntercept.toPrecision(2)} V from ${fit.n} readings · true ${cell.emf} V` : 'record 3 or more readings'}
        />
        <MetricCard
          label="Measured r (−gradient)"
          value={fit ? siShort(-fit.slope, 'Ω').split(' ')[0] : '—'}
          unit={fit ? siShort(-fit.slope, 'Ω').split(' ')[1] : ''}
          color="#fb7185"
          sublabel={fit && Number.isFinite(fit.seSlope) ? `± ${si(fit.seSlope, 'Ω', 2)} · true ${siShort(cell.r, 'Ω')}` : 'vary R across a wide range'}
        />
      </div>
    );
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Cell</span>
          <div className="grid grid-cols-2 gap-1.5">
            {CELLS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setCellId(c.id);
                  setReadings([]);
                }}
                className={pillBtn(cellId === c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] leading-snug text-slate-500">
            ε = {cell.emf} V, r = {siShort(cell.r, 'Ω')}: {cell.note}.
          </p>
        </div>
        <ParameterSlider
          label="Load Resistance R"
          value={loadX}
          min={-1.7}
          max={2.7}
          step={0.01}
          format={() => `${siShort(sig2(Rload), 'Ω')} = ${Math.pow(10, loadX) < 10 ? Math.pow(10, loadX).toFixed(2) : Math.pow(10, loadX).toFixed(0)} r`}
          hint="turn the rheostat: R = r gives the most power, never the best efficiency"
          onChange={setLoadX}
        />
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" className={actionBtn} onClick={() => setReadings((rs) => [...rs, takeReading(cell, Rload, scatter ? 0.003 : 0, Math.random)])}>
            <ListPlus className="h-3.5 w-3.5" /> Record Reading
          </button>
          <button
            type="button"
            className={actionBtn}
            onClick={() => setReadings(Array.from({ length: 8 }, (_, k) => takeReading(cell, cell.r * Math.pow(10, -0.9 + (k * 2.4) / 7), scatter ? 0.003 : 0, Math.random)))}
          >
            Sweep 8 Loads
          </button>
          <button type="button" className={actionBtn} onClick={() => setReadings([])}>
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </button>
          <label className="flex items-center gap-2 px-1 text-[11px] text-slate-300">
            <input type="checkbox" checked={scatter} onChange={(e) => setScatter(e.target.checked)} className="accent-rose-400" />
            meter scatter 0.3 %
          </label>
        </div>
        {readings.length > 0 && (
          <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-800 bg-[#080d18] p-2 font-mono text-[11px] tabular-nums text-slate-400">
            <div className="grid grid-cols-3 gap-1 text-slate-500">
              <span>R</span>
              <span>I</span>
              <span>V</span>
            </div>
            {readings.map((p, k) => (
              <div key={k} className="grid grid-cols-3 gap-1">
                <span>{siShort(sig2(p.R), 'Ω')}</span>
                <span>{si(p.I, 'A', 4)}</span>
                <span>{si(p.V, 'V', 4)}</span>
              </div>
            ))}
          </div>
        )}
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
        stepRef.current(1 / 30);
        setTick((n) => n + 1);
      }}
      onReset={() => {
        if (scenario === 'builder') {
          rt.t = 0;
          rt.capV = new Map(parts.filter((p) => p.kind === 'capacitor').map((p) => [p.id, rt.initCharge[p.id] ?? 0]));
          rt.work = 0;
          rt.u0 = capEnergy(an, capVolts(an));
          rt.phase.clear();
          rt.scopeV.clear();
          rt.scopeI.clear();
          rt.scopeT.clear();
        } else if (scenario === 'rc') {
          restartRc(0);
          setRcMode('charge');
        } else setReadings([]);
        setRunning(true);
        setTick((n) => n + 1);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['builder', 'Circuit Builder'],
              ['rc', 'RC Charging'],
              ['cell', 'EMF & Internal Resistance'],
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
          onPointerLeave={() => (rt.hover = null)}
        />
      }
      belowCanvas={plot}
      metrics={metrics}
      controls={controls}
    />
  );
}

// ---------------- Part editor ----------------

function PartEditor({ part, onChange, onDelete, onDischarge }: { part: Part; onChange: (patch: Partial<Part>) => void; onDelete: () => void; onDischarge: () => void }) {
  const btn =
    'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 hover:bg-slate-800';
  const logSlider = (label: string, x: number, lo: number, hi: number, unit: string, hint?: string) => (
    <ParameterSlider label={label} value={Math.log10(x)} min={lo} max={hi} step={0.005} format={() => siShort(x, unit)} hint={hint} onChange={(v) => onChange({ value: sig2(Math.pow(10, v)) })} />
  );
  return (
    <div className="space-y-3 rounded-lg border border-sky-500/25 bg-sky-500/5 p-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-sky-200">Selected: {partName(part)}</span>
        <button type="button" onClick={onDelete} className="inline-flex items-center gap-1 text-[11px] text-rose-300 hover:text-rose-200">
          <Trash2 className="h-3.5 w-3.5" /> Remove
        </button>
      </div>
      {part.kind === 'resistor' && logSlider('Resistance', part.value, 0, 6, 'Ω', '1 Ω to 1 MΩ')}
      {part.kind === 'bulb' && logSlider('Filament Resistance', part.value, 0, 3, 'Ω', 'full brightness at 3 W (6 V across 12 Ω)')}
      {part.kind === 'capacitor' && (
        <>
          {logSlider('Capacitance', part.value, -6, -2, 'F', '1 µF to 10 mF')}
          <button type="button" className={btn} onClick={onDischarge}>
            Discharge It (short the plates)
          </button>
        </>
      )}
      {part.kind === 'battery' && (
        <>
          <ParameterSlider label="EMF ε" value={part.value} min={0.5} max={24} step={0.5} unit=" V" precision={1} onChange={(v) => onChange({ value: v })} />
          <ParameterSlider
            label="Internal Resistance r"
            value={part.r ?? 0}
            min={0}
            max={5}
            step={0.05}
            unit=" Ω"
            precision={2}
            hint="0 = ideal battery; real cells lose Ir volts inside"
            onChange={(v) => onChange({ r: v })}
          />
          <button type="button" className={btn} onClick={() => onChange({ a: part.b, b: part.a })}>
            <ArrowLeftRight className="h-3.5 w-3.5" /> Flip Battery
          </button>
        </>
      )}
      {part.kind === 'switch' && (
        <button type="button" className={btn} onClick={() => onChange({ closed: !part.closed })}>
          {part.closed ? 'Open the Switch' : 'Close the Switch'}
        </button>
      )}
      {(part.kind === 'ammeter' || part.kind === 'voltmeter') && (
        <button type="button" className={btn} onClick={() => onChange({ a: part.b, b: part.a })}>
          <ArrowLeftRight className="h-3.5 w-3.5" /> Swap Leads
        </button>
      )}
    </div>
  );
}

// ---------------- Parts-bin icons ----------------

function ToolIcon({ tool }: { tool: Tool }) {
  if (tool === 'select') return <MousePointer2 className="h-4 w-4" />;
  if (tool === 'erase') return <Eraser className="h-4 w-4" />;
  const s = { stroke: 'currentColor', strokeWidth: 1.6, fill: 'none', strokeLinecap: 'round' as const };
  return (
    <svg viewBox="0 0 32 16" className="h-4 w-8">
      {tool === 'wire' && <line x1="2" y1="8" x2="30" y2="8" {...s} />}
      {tool === 'resistor' && <polyline points="2,8 8,8 10,3 13,13 16,3 19,13 22,3 24,8 30,8" {...s} />}
      {tool === 'bulb' && (
        <>
          <line x1="2" y1="8" x2="10" y2="8" {...s} />
          <circle cx="16" cy="8" r="6" {...s} />
          <line x1="22" y1="8" x2="30" y2="8" {...s} />
          <polyline points="12,8 14,5 16,8 18,5 20,8" {...s} strokeWidth={1.1} />
        </>
      )}
      {tool === 'battery' && (
        <>
          <line x1="2" y1="8" x2="13" y2="8" {...s} />
          <line x1="13" y1="5" x2="13" y2="11" {...s} strokeWidth={3} />
          <line x1="18" y1="2" x2="18" y2="14" {...s} />
          <line x1="18" y1="8" x2="30" y2="8" {...s} />
        </>
      )}
      {tool === 'capacitor' && (
        <>
          <line x1="2" y1="8" x2="13" y2="8" {...s} />
          <line x1="13" y1="2" x2="13" y2="14" {...s} strokeWidth={2.2} />
          <line x1="19" y1="2" x2="19" y2="14" {...s} strokeWidth={2.2} />
          <line x1="19" y1="8" x2="30" y2="8" {...s} />
        </>
      )}
      {tool === 'switch' && (
        <>
          <line x1="2" y1="8" x2="9" y2="8" {...s} />
          <circle cx="10" cy="8" r="1.4" fill="currentColor" />
          <line x1="10" y1="8" x2="21" y2="2" {...s} />
          <circle cx="22" cy="8" r="1.4" fill="currentColor" />
          <line x1="23" y1="8" x2="30" y2="8" {...s} />
        </>
      )}
      {(tool === 'ammeter' || tool === 'voltmeter') && (
        <>
          <line x1="2" y1="8" x2="10" y2="8" {...s} />
          <circle cx="16" cy="8" r="6" {...s} />
          <text x="16" y="11" textAnchor="middle" fontSize="8" fill="currentColor" fontWeight="700">
            {tool === 'ammeter' ? 'A' : 'V'}
          </text>
          <line x1="22" y1="8" x2="30" y2="8" {...s} />
        </>
      )}
    </svg>
  );
}
