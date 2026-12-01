import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { LabShell } from '../../components/LabShell';
import { MetricCard } from '../../components/MetricCard';
import { useShared, useSharedObject } from '../../components/share';
import { bool, num, oneOf, orNone } from '../../engine/share';
import { ParameterSlider } from '../../components/ParameterSlider';
import { clamp, syncCanvasSize } from '../../engine/math';
import type { SimulationEntry } from '../../engine/types';
import {
  drawDropScene,
  drawFiberScene,
  drawInterfaceScene,
  drawLensScene,
  drawPrismScene,
  dropHandlePx,
  dropView,
  interfaceGeometry,
  lensView,
  objectTipPx,
  prismView,
  type Polarization,
} from './draw';
import {
  LINE_C,
  LINE_D,
  LINE_F,
  MATERIALS,
  PRISM_SOURCE_BACK,
  abbeNumber,
  acceptanceAngle,
  analyzeLens,
  brewsterAngle,
  claddingIndex,
  criticalAngle,
  descartesDeviation,
  expectedElementEvents,
  flatInterface,
  fresnel,
  imageCurve,
  imageDistance,
  isMirror,
  lensLayout,
  minLensSeparation,
  minObjectDistance,
  modalDispersion,
  prismGeometry,
  prismIncoming,
  prismMinDeviation,
  rainbowRay,
  refractiveIndex,
  safeBendRadius,
  traceDrop,
  traceFiber,
  tracePrism,
  wavelengthColor,
  whiteLightWavelengths,
  type ElementKind,
  type FiberParams,
  type LensParams,
  type MaterialId,
  type SurfaceModel,
} from './physics';
import { XYChart as XYPlot, type XYSeries } from '../../components/XYChart';

type Scenario = 'lenses' | 'refraction' | 'fiber';
type RefractMode = 'interface' | 'prism' | 'drop';

const DEG = Math.PI / 180;
const stepCeil = (v: number) => Math.ceil(v * 2 - 1e-9) / 2;

/** Optical path advanced per second of animation in each scene (sets how fast crests move). */
const LIGHT_SPEED = { lenses: 7, interface: 55, prism: 2.4, drop: 0.32, fiber: 13 };

const ELEMENTS: { id: ElementKind; label: string }[] = [
  { id: 'converging', label: 'Converging Lens' },
  { id: 'diverging', label: 'Diverging Lens' },
  { id: 'concave', label: 'Concave Mirror' },
  { id: 'convex', label: 'Convex Mirror' },
  { id: 'two-lens', label: 'Two Lenses' },
];

const BASE_LENS: LensParams = {
  element: 'converging',
  model: 'ideal',
  f: 10,
  f2: 6,
  separation: 36,
  aperture: 6,
  source: 'object',
  objectDist: 30,
  objectHeight: 5,
  beamAngleDeg: 0,
};

/**
 * The rules every lens setup keeps (applied on each change, and to a share link's setup):
 * a parabolic surface only on mirrors, no second lens weaker than |f₂| = 3 cm (f₂ = 0 is
 * no lens at all), an object at least 0.5 cm tall, and the lens separation and object
 * distance inside the ranges the layout allows.
 */
function normalizeLens(p: LensParams): LensParams {
  const next = { ...p };
  if (next.model === 'parabolic' && !isMirror(next.element)) next.model = 'spherical';
  if (Math.abs(next.f2) < 3) next.f2 = next.f2 < 0 ? -3 : 3;
  if (Math.abs(next.objectHeight) < 0.5) next.objectHeight = 0.5;
  next.separation = clamp(next.separation, stepCeil(minLensSeparation(next)), 60);
  const lay = lensLayout(next);
  next.objectDist = clamp(next.objectDist, stepCeil(minObjectDistance(next)), lay.objMax);
  return next;
}

/** The rules every fiber keeps: graded-index fibers stay straight, and NA < √(n₁² − 1). */
function normalizeFiber(p: FiberParams): FiberParams {
  const next = { ...p };
  if (next.profile === 'graded') next.bend = false;
  next.NA = Math.min(next.NA, Math.sqrt(next.nCore * next.nCore - 1) * 0.999);
  return next;
}

const MATERIAL = oneOf(Object.keys(MATERIALS) as MaterialId[]);

const LENS_PRESETS: { id: string; label: string; p: Partial<LensParams> }[] = [
  { id: 'camera', label: 'Camera (dₒ > 2f)', p: { element: 'converging', f: 10, objectDist: 30, objectHeight: 5, source: 'object' } },
  { id: 'projector', label: 'Projector (f < dₒ < 2f)', p: { element: 'converging', f: 10, objectDist: 14, objectHeight: 3, source: 'object' } },
  { id: 'magnifier', label: 'Magnifier (dₒ < f)', p: { element: 'converging', f: 14, objectDist: 8, objectHeight: 3, source: 'object' } },
  { id: 'diverging', label: 'Diverging Lens', p: { element: 'diverging', f: 12, objectDist: 26, objectHeight: 5, source: 'object' } },
  { id: 'shaving', label: 'Shaving Mirror', p: { element: 'concave', f: 30, objectDist: 12, objectHeight: 4, aperture: 12, source: 'object' } },
  { id: 'security', label: 'Security Mirror', p: { element: 'convex', f: 16, objectDist: 40, objectHeight: 8, aperture: 12, source: 'object' } },
  { id: 'telescope', label: 'Telescope (afocal)', p: { element: 'two-lens', f: 30, f2: 6, separation: 36, source: 'beam', beamAngleDeg: 2 } },
  { id: 'microscope', label: 'Microscope', p: { element: 'two-lens', f: 4, f2: 8, separation: 26, aperture: 8, objectDist: 5, objectHeight: 0.5, source: 'object' } },
];

const INTERFACE_MEDIA: MaterialId[] = ['air', 'water', 'pmma', 'bk7', 'sf11', 'diamond'];
const PRISM_GLASSES: MaterialId[] = ['fused-silica', 'bk7', 'f2', 'sf11', 'diamond'];

const INTERFACE_PRESETS: { id: string; label: string; m1: MaterialId; m2: MaterialId; theta: number; pol: Polarization }[] = [
  { id: 'air-water', label: 'Air → Water', m1: 'air', m2: 'water', theta: 40, pol: 'unpolarized' },
  { id: 'brewster', label: 'Brewster (Air → Glass)', m1: 'air', m2: 'bk7', theta: 56.6, pol: 'p' },
  { id: 'tir', label: 'TIR (Water → Air)', m1: 'water', m2: 'air', theta: 55, pol: 'unpolarized' },
  { id: 'diamond', label: 'Diamond Sparkle', m1: 'diamond', m2: 'air', theta: 30, pol: 'unpolarized' },
];

const FIBER_PRESETS: { id: string; label: string; p: Partial<FiberParams>; hint: string }[] = [
  { id: 'pof', label: 'Plastic POF (PMMA)', p: { profile: 'step', nCore: 1.492, NA: 0.5 }, hint: '1 mm PMMA core, fluorinated cladding' },
  { id: 'silica-step', label: 'Silica Step-Index', p: { profile: 'step', nCore: 1.457, NA: 0.22 }, hint: '200 μm multimode, NA 0.22' },
  { id: 'grin', label: 'Graded-Index OM', p: { profile: 'graded', nCore: 1.48, NA: 0.2, bend: false }, hint: '50 μm telecom multimode' },
];

const PRISM_RAYS = 25;
const DROP_BUNDLE = 26;

export function GeometricOpticsLab({ meta }: { meta: SimulationEntry }) {
  const [scenario, setScenario] = useShared<Scenario>('scenario', 'lenses', oneOf(['lenses', 'refraction', 'fiber']));
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);

  // 1. Lenses & mirrors
  // A link's lens and fiber are held to normalizeLens / normalizeFiber on mount
  const [lens, setLens] = useSharedObject<LensParams>(
    BASE_LENS,
    {
      element: oneOf(['converging', 'diverging', 'concave', 'convex', 'two-lens']),
      model: oneOf(['ideal', 'spherical', 'parabolic']),
      f: num(4, 30),
      f2: num(-20, 20),
      separation: num(0, 60),
      aperture: num(2, 14),
      source: oneOf(['object', 'beam']),
      objectDist: num(0, 200),
      objectHeight: num(-10, 10),
      beamAngleDeg: num(-10, 10),
    },
    'lens',
  );
  const [lensPreset, setLensPreset] = useShared('lensPreset', 'camera', orNone(oneOf(LENS_PRESETS.map((p) => p.id))));
  const [white, setWhite] = useShared('white', false, bool);
  const [showPrincipal, setShowPrincipal] = useShared('principal', true, bool);
  const [showWaves, setShowWaves] = useShared('wavefronts', true, bool);

  // 2. Refraction & dispersion
  const [rmode, setRmode] = useShared<RefractMode>('refract', 'interface', oneOf(['interface', 'prism', 'drop']));
  const [m1, setM1] = useShared<MaterialId>('m1', 'air', MATERIAL);
  const [m2, setM2] = useShared<MaterialId>('m2', 'water', MATERIAL);
  const [theta, setTheta] = useShared('theta', 40, num(-89, 89));
  const [pol, setPol] = useShared<Polarization>('pol', 'unpolarized', oneOf(['s', 'p', 'unpolarized']));
  const [lambda, setLambda] = useShared('lambda', 589, num(400, 700));
  const [glass, setGlass] = useShared<MaterialId>('glass', 'sf11', MATERIAL);
  const [apex, setApex] = useShared('apex', 60, num(20, 75));
  const [prismTheta, setPrismTheta] = useShared('prismTheta', 64, num(-10, 89));
  const [prismWhite, setPrismWhite] = useShared('prismWhite', true, bool);
  const [dropB, setDropB] = useShared('b', 0.86, num(0.01, 0.999));
  const [dropK, setDropK] = useShared<1 | 2>('bow', 1, { parse: (raw) => (raw === '1' ? 1 : raw === '2' ? 2 : undefined), format: String });
  const [dropWhite, setDropWhite] = useShared('dropWhite', true, bool);

  // 3. Fibre optics
  const [fiber, setFiber] = useSharedObject<FiberParams>(
    { profile: 'step', nCore: 1.492, NA: 0.5, bend: false, bendRadius: 20 },
    { profile: oneOf(['step', 'graded']), nCore: num(1.4, 1.6), NA: num(0.05, 0.65), bend: bool, bendRadius: num(3, 40) },
    'fiber',
  );
  const [fiberPreset, setFiberPreset] = useShared('fiberPreset', 'pof', orNone(oneOf(FIBER_PRESETS.map((p) => p.id))));
  const [launchDeg, setLaunchDeg] = useShared('launch', 18, num(-60, 60));
  const [bundle, setBundle] = useShared('bundle', false, bool);
  useEffect(() => {
    setLens(normalizeLens);
    setFiber(normalizeFiber);
  }, [setLens, setFiber]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const timeRef = useRef(0);
  const hoverRef = useRef(false);
  const dragRef = useRef<null | 'object' | 'laser' | 'prism' | 'drop'>(null);

  // ---------------- Derived physics (recomputed only when inputs change) ----------------
  const lensAn = useMemo(() => analyzeLens(lens, white), [lens, white]);
  // The dᵢ(dₒ) curve ignores the object distance; it does depend on the object height (off-axis
  // aberrations), so it trails behind drags via a deferred value instead of blocking them
  const curveLens = useDeferredValue(lens);
  const curveKey = `${curveLens.element}|${curveLens.model}|${curveLens.f}|${curveLens.f2}|${curveLens.separation}|${curveLens.aperture}|${curveLens.objectHeight}`;
  const lensCurve = useMemo(
    () => imageCurve({ ...curveLens, source: 'object' }),
    // curveKey lists every field the curve depends on
    [curveKey],
  );

  const n1 = refractiveIndex(m1, lambda);
  const n2 = refractiveIndex(m2, lambda);
  const iface = flatInterface(n1, n2, theta * DEG);
  const ifaceR = pol === 's' ? iface.Rs : pol === 'p' ? iface.Rp : iface.R;
  const ifaceCurve = useMemo(() => {
    const s: { x: number; y: number }[] = [];
    const pp: { x: number; y: number }[] = [];
    const u: { x: number; y: number }[] = [];
    for (let i = 0; i <= 180; i++) {
      const th = (i / 2) * DEG;
      const fr = fresnel(n1, n2, Math.cos(th));
      s.push({ x: i / 2, y: fr.Rs });
      pp.push({ x: i / 2, y: fr.Rp });
      u.push({ x: i / 2, y: fr.R });
    }
    return { s, p: pp, u };
  }, [n1, n2]);

  const prismG = useMemo(() => prismGeometry(apex), [apex]);
  const prismRays = useMemo(() => {
    const lams = prismWhite ? whiteLightWavelengths(PRISM_RAYS) : [lambda];
    return lams.map((l) => tracePrism(prismG, glass, prismTheta * DEG, l));
  }, [prismG, glass, prismTheta, prismWhite, lambda]);
  const prismCurves = useMemo(() => {
    const lines = [
      { lam: LINE_C, label: 'C 656 nm', color: wavelengthColor(LINE_C) },
      { lam: LINE_D, label: 'd 588 nm', color: wavelengthColor(LINE_D) },
      { lam: LINE_F, label: 'F 486 nm', color: wavelengthColor(LINE_F) },
    ];
    return lines.map((ln) => {
      const pts: { x: number; y: number }[] = [];
      for (let t = -10; t <= 90; t += 0.5) {
        const r = tracePrism(prismG, glass, t * DEG, ln.lam);
        pts.push({ x: t, y: r.deviation === null ? NaN : r.deviation / DEG });
      }
      return { ...ln, pts };
    });
  }, [prismG, glass]);
  // The card and the plot marker always report the d-line, whatever colour is being drawn
  const prismD = useMemo(() => tracePrism(prismG, glass, prismTheta * DEG, LINE_D), [prismG, glass, prismTheta]);
  const prismSource = useMemo((): [number, number] => {
    const [dx, dy] = prismIncoming(prismG, prismTheta * DEG);
    return [prismG.aim[0] - PRISM_SOURCE_BACK * dx, prismG.aim[1] - PRISM_SOURCE_BACK * dy];
  }, [prismG, prismTheta]);

  const dropBundle = useMemo(
    () => Array.from({ length: DROP_BUNDLE }, (_, i) => traceDrop(0.04 + (0.955 * i) / (DROP_BUNDLE - 1), dropK, LINE_D)),
    [dropK],
  );
  const dropSelected = useMemo(() => {
    const lams = dropWhite ? whiteLightWavelengths(9, 410, 690) : [lambda];
    return lams.map((l) => traceDrop(dropB, dropK, l));
  }, [dropB, dropK, dropWhite, lambda]);
  const rainbowD = rainbowRay(refractiveIndex('water', LINE_D), dropK);
  const rainbowRed = rainbowRay(refractiveIndex('water', 700), dropK);
  const rainbowViolet = rainbowRay(refractiveIndex('water', 405), dropK);
  const dropCurves = useMemo(() => {
    const mk = (lam: number, k: number) => {
      const pts: { x: number; y: number }[] = [];
      for (let i = 0; i <= 200; i++) {
        const b = i / 200;
        pts.push({ x: b, y: traceDropAngle(b, k, lam) });
      }
      return pts;
    };
    return { red1: mk(700, 1), violet1: mk(405, 1), red2: mk(700, 2), violet2: mk(405, 2) };
  }, []);

  const fiberRays = useMemo(() => {
    if (!bundle) return [traceFiber(fiber, launchDeg * DEG)];
    const ta = acceptanceAngle(fiber.NA);
    const N = 13;
    return Array.from({ length: N }, (_, i) => traceFiber(fiber, -0.96 * ta + (1.92 * ta * i) / (N - 1)));
  }, [fiber, launchDeg, bundle]);
  const modal = useMemo(() => modalDispersion(fiber.nCore, fiber.NA), [fiber.nCore, fiber.NA]);
  // Transmission vs bend radius (independent of the current radius, so the slider stays smooth)
  const bendCurve = useMemo(() => {
    if (scenario !== 'fiber' || !fiber.bend || fiber.profile !== 'step') return null;
    const pts: { x: number; y: number }[] = [];
    for (let R = 3; R <= 40; R += 1) pts.push({ x: R, y: bendTransmission(fiber.nCore, fiber.NA, R) });
    return pts;
  }, [scenario, fiber.bend, fiber.profile, fiber.nCore, fiber.NA]);
  const bendNow = useMemo(
    () => (scenario === 'fiber' && fiber.bend && fiber.profile === 'step' ? bendTransmission(fiber.nCore, fiber.NA, fiber.bendRadius) : 0),
    [scenario, fiber.bend, fiber.profile, fiber.nCore, fiber.NA, fiber.bendRadius],
  );

  // ---------------- Animation loop (mounted once; draws through a ref refreshed every render) ----------------
  const drawDataRef = useRef<() => void>(() => {});

  const fiberPeriod = useMemo(() => {
    if (!bundle) return 7;
    return Math.max(...fiberRays.map((r) => r.path.opl[r.path.opl.length - 1])) + 4;
  }, [bundle, fiberRays]);

  drawDataRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = syncCanvasSize(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    const t = timeRef.current;
    if (scenario === 'lenses') {
      drawLensScene(ctx, width, height, {
        an: lensAn,
        white,
        showPrincipal,
        showWavefronts: showWaves,
        phase: (LIGHT_SPEED.lenses * t) % 1e6,
        hoverObject: hoverRef.current,
      });
    } else if (scenario === 'refraction') {
      if (rmode === 'interface') {
        drawInterfaceScene(ctx, width, height, {
          m1,
          m2,
          n1,
          n2,
          thetaDeg: theta,
          thetaTDeg: iface.thetaT === null ? null : iface.thetaT / DEG,
          R: ifaceR,
          pol,
          lambda,
          phase: LIGHT_SPEED.interface * t,
          hoverLaser: hoverRef.current,
        });
      } else if (rmode === 'prism') {
        drawPrismScene(ctx, width, height, {
          g: prismG,
          glass,
          rays: prismRays,
          white: prismWhite,
          phase: LIGHT_SPEED.prism * t,
          hoverSource: hoverRef.current,
          sourcePoint: prismSource,
        });
      } else {
        drawDropScene(ctx, width, height, {
          bundle: dropBundle,
          selected: dropSelected,
          b: dropB,
          k: dropK,
          rainbowB: rainbowD.b,
          white: dropWhite,
          phase: LIGHT_SPEED.drop * t,
          hover: hoverRef.current,
        });
      }
    } else {
      const s = LIGHT_SPEED.fiber * t;
      drawFiberScene(ctx, width, height, {
        params: fiber,
        rays: fiberRays,
        bundle,
        launchDeg,
        phase: bundle ? s % fiberPeriod : s,
        period: fiberPeriod,
      });
    }
    ctx.restore();
  };

  useEffect(() => {
    let rafId = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      if (runningRef.current) timeRef.current += dt * speedRef.current;
      drawDataRef.current();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // ---------------- Parameter helpers ----------------
  const updateLens = useCallback((patch: Partial<LensParams>, keepPreset = false) => {
    setLens((prev) => {
      return normalizeLens({ ...prev, ...patch });
    });
    if (!keepPreset) setLensPreset(null);
  }, []);

  const updateFiber = useCallback((patch: Partial<FiberParams>, keepPreset = false) => {
    setFiber((prev) => {
      return normalizeFiber({ ...prev, ...patch });
    });
    if (!keepPreset) setFiberPreset(null);
  }, []);

  // ---------------- Pointer interaction ----------------
  const pointerWorld = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { px: e.clientX - rect.left, py: e.clientY - rect.top, w: rect.width, h: rect.height };
  };

  const hitTest = (px: number, py: number, w: number, h: number): typeof dragRef.current => {
    if (scenario === 'lenses') {
      const tip = objectTipPx(w, h, lensAn);
      if (!tip) return null;
      const v = lensView(w, h, lensAn.layout.view);
      const X = v.toX(lensAn.layout.x1 - lens.objectDist);
      const onShaft = Math.abs(px - X) < 10 && py >= Math.min(tip[1], v.toY(0)) - 6 && py <= Math.max(tip[1], v.toY(0)) + 6;
      return Math.hypot(px - tip[0], py - tip[1]) < 16 || onShaft ? 'object' : null;
    }
    if (scenario === 'refraction') {
      if (rmode === 'interface') {
        const { cx, cy, rad } = interfaceGeometry(w, h);
        const lx = cx - rad * Math.sin(theta * DEG);
        const ly = cy - rad * Math.cos(theta * DEG);
        return Math.hypot(px - lx, py - ly) < 30 ? 'laser' : null;
      }
      if (rmode === 'prism') {
        const v = prismView(w, h);
        return Math.hypot(px - v.toX(prismSource[0]), py - v.toY(prismSource[1])) < 22 ? 'prism' : null;
      }
      const [hx, hy] = dropHandlePx(w, h, dropB);
      return Math.hypot(px - hx, py - hy) < 18 ? 'drop' : null;
    }
    return null;
  };

  const applyDrag = (kind: NonNullable<typeof dragRef.current>, px: number, py: number, w: number, h: number) => {
    if (kind === 'object') {
      const v = lensView(w, h, lensAn.layout.view);
      const lay = lensAn.layout;
      const minD = stepCeil(minObjectDistance(lens));
      const d = Math.round(clamp(lay.x1 - v.fromX(px), minD, lay.objMax) * 2) / 2;
      let hh = Math.round(clamp(v.fromY(py), -10, 10) * 2) / 2;
      if (Math.abs(hh) < 0.5) hh = hh < 0 ? -0.5 : 0.5;
      updateLens({ objectDist: d, objectHeight: hh });
    } else if (kind === 'laser') {
      const { cx, cy } = interfaceGeometry(w, h);
      const th = Math.atan2(cx - px, Math.max(1, cy - py)) / DEG;
      setTheta(Math.round(clamp(th, -89, 89) * 10) / 10);
    } else if (kind === 'prism') {
      const v = prismView(w, h);
      const wx = v.fromX(px);
      const wy = v.fromY(py);
      const dx = prismG.aim[0] - wx;
      const dy = prismG.aim[1] - wy;
      const base = Math.atan2(-prismG.leftNormal[1], -prismG.leftNormal[0]);
      let t1 = (Math.atan2(dy, dx) - base) / DEG;
      while (t1 > 180) t1 -= 360;
      while (t1 < -180) t1 += 360;
      setPrismTheta(Math.round(clamp(t1, -10, 89) * 10) / 10);
    } else if (kind === 'drop') {
      const v = dropView(w, h);
      setDropB(Math.round(clamp(v.fromY(py), 0.01, 0.999) * 1000) / 1000);
    }
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const { px, py, w, h } = pointerWorld(e);
    const kind = hitTest(px, py, w, h);
    if (kind) {
      dragRef.current = kind;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.style.cursor = 'grabbing';
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const { px, py, w, h } = pointerWorld(e);
    if (dragRef.current) {
      applyDrag(dragRef.current, px, py, w, h);
      return;
    }
    const hover = hitTest(px, py, w, h) !== null;
    hoverRef.current = hover;
    e.currentTarget.style.cursor = hover ? 'grab' : 'default';
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    e.currentTarget.style.cursor = hoverRef.current ? 'grab' : 'default';
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  // ---------------- Telemetry ----------------
  const pillBtn = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active
        ? 'border-pink-500/45 bg-pink-500/15 text-pink-200'
        : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
    }`;
  const selectCls =
    'w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 text-xs text-slate-200 focus:border-pink-500/50 focus:outline-none';

  const lay = lensAn.layout;
  const finalPred = lensAn.predicted[lensAn.predicted.length - 1];
  const dI = imageDistance(lens, lay, finalPred);
  const mPred = finalPred.inf ? Infinity : finalPred.y / lens.objectHeight;
  const focusD = lensAn.focus.find((f) => f.lambda === LINE_D)?.result ?? null;
  const tracedDI = focusD && !focusD.atInfinity ? imageDistance(lens, lay, { inf: false, x: focusD.x, y: focusD.y }) : Infinity;
  const mirror = isMirror(lens.element);
  const e0 = lensAn.elements[0];
  const focalInfo = lensAn.focal[0];
  const crossD = lensAn.crossings.find((c) => c.lambda === LINE_D)?.pts ?? [];
  const crossRel = (x: number) => (mirror ? e0.x - x : x - (lay.x2 ?? lay.x1));
  const paraxial = crossD.length ? crossD.reduce((a, b) => (Math.abs(b.h) < Math.abs(a.h) ? b : a)) : null;
  const marginal = crossD.length ? crossD.reduce((a, b) => (Math.abs(b.h) > Math.abs(a.h) ? b : a)) : null;
  const colourSpread = (() => {
    const fc = lensAn.focus.find((f) => f.lambda === LINE_C)?.result;
    const ff = lensAn.focus.find((f) => f.lambda === LINE_F)?.result;
    if (!fc || !ff || fc.atInfinity || ff.atInfinity) return null;
    return Math.abs(fc.x - ff.x);
  })();
  const angularMag = (() => {
    if (lens.element !== 'two-lens' || lens.source !== 'beam' || !focusD) return null;
    // Angular magnification of an afocal system: ratio of the slopes tan θ_out / tan θ_in
    const outDeg = Math.atan(focusD.meanSlope) / DEG;
    const tIn = Math.tan(lens.beamAngleDeg * DEG);
    return { measured: tIn !== 0 ? focusD.meanSlope / tIn : NaN, predicted: -lens.f / lens.f2, outDeg, collimated: focusD.atInfinity };
  })();
  const imageType = finalPred.inf
    ? 'image at infinity'
    : `${dI > 0 ? 'real' : 'virtual'} · ${mPred < 0 ? 'inverted' : 'upright'} · ${Math.abs(mPred) > 1 ? 'enlarged' : 'diminished'}`;

  const tc = criticalAngle(n1, n2);
  const tB = brewsterAngle(n1, n2);
  const prismN = refractiveIndex(glass, LINE_D);
  const prismMin = prismMinDeviation(prismN, apex * DEG);
  const prismSpread = (() => {
    const rC = tracePrism(prismG, glass, prismTheta * DEG, LINE_C).deviation;
    const rF = tracePrism(prismG, glass, prismTheta * DEG, LINE_F).deviation;
    return rC !== null && rF !== null ? (rF - rC) / DEG : null;
  })();
  const dropMid = dropSelected[Math.floor(dropSelected.length / 2)];

  const fn2 = claddingIndex(fiber.nCore, fiber.NA);
  const fta = acceptanceAngle(fiber.NA) / DEG;
  const ftc = (Math.asin(fn2 / fiber.nCore) * 180) / Math.PI;
  const fray = fiberRays[0];
  const fDelivered = bundle ? fiberRays.reduce((s, r) => s + r.delivered, 0) / fiberRays.length : fray.delivered;
  const fSpread = fiber.profile === 'graded' ? modal.gradedSpread : modal.stepSpread;
  const fWallInc = 90 - Math.abs(fray.thetaCore / DEG);
  const fLeakPerBounce = fray.guided ? 0 : 1 - fresnel(fiber.nCore, fn2, Math.cos(fWallInc * DEG)).R;

  // ---------------- Plots ----------------
  let plot: ReactNode;
  if (scenario === 'lenses') {
    if (lens.source === 'object') {
      const series: XYSeries[] = [{ label: 'thin-lens dᵢ(dₒ)', color: '#f472b6', points: lensCurve.thin }];
      if (lens.model !== 'ideal') series.push({ label: 'traced best focus', color: '#e2e8f0', points: lensCurve.traced, dots: true });
      const vLines = lens.element === 'two-lens' ? [] : [
        { value: Math.abs(e0.fD), color: '#fbbf24', label: e0.fD > 0 ? 'f' : '|f|' },
        { value: 2 * Math.abs(e0.fD), color: '#64748b', label: e0.fD > 0 ? (mirror ? 'C = 2f' : '2f') : '' },
      ];
      plot = (
        <XYPlot
          title={`Image distance vs object distance: ${mirror ? 'dᵢ > 0 in front of the mirror' : 'dᵢ > 0 beyond the lens'} (real), dᵢ < 0 virtual`}
          xLabel="object distance dₒ (cm)"
          yLabel="dᵢ (cm)"
          xRange={[0, lay.objMax]}
          yRange={[-60, 80]}
          series={series}
          vLines={vLines}
          markers={[{ x: lens.objectDist, y: dI, color: '#f472b6' }]}
          version={`${curveKey}|${lens.objectDist}|${lens.source}`}
        />
      );
    } else if (lens.element === 'two-lens') {
      const expEv = expectedElementEvents(lensAn.elements);
      const pts = (lensAn.fans.find((f) => f.lambda === LINE_D)?.rays ?? [])
        .filter((r) => r.path.end === 'escaped' && r.path.events === expEv && r.path.dirX > 0)
        .map((r) => ({ x: r.h, y: Math.atan2(r.path.dirY, r.path.dirX) / DEG }));
      plot = (
        <XYPlot
          title="Output angle of every ray: an afocal telescope sends a parallel beam out parallel, tilted by M = −f₁/f₂"
          xLabel="ray height at lens 1 (cm)"
          yLabel="exit angle (°)"
          xRange={[-e0.h, e0.h]}
          yRange={[-30, 30]}
          series={[{ label: 'traced exit angle', color: '#fde68a', points: pts, dots: true }]}
          hLines={[{ value: (-lens.f / lens.f2) * lens.beamAngleDeg, color: '#f472b6', label: 'M·α (thin lens)' }]}
          version={`${JSON.stringify(lens)}|${white}`}
        />
      );
    } else {
      const series: XYSeries[] = lensAn.crossings.map((c) => ({
        label: white ? `${c.lambda.toFixed(0)} nm` : 'traced crossing',
        color: white ? wavelengthColor(c.lambda) : '#fde68a',
        points: c.pts.map((q) => ({ x: q.h, y: crossRel(q.x) })),
      }));
      const fAbs = Math.abs(e0.fD);
      plot = (
        <XYPlot
          title="Longitudinal aberration: where each ray of the beam crosses the central ray (flat = perfect focus)"
          xLabel="ray height at the element (cm)"
          yLabel={mirror ? 'focus in front (cm)' : 'focus distance (cm)'}
          xRange={[-e0.h, e0.h]}
          yRange={e0.fD > 0 ? [fAbs * 0.6, fAbs * 1.15] : [-fAbs * 1.15, -fAbs * 0.6]}
          series={series}
          hLines={[{ value: e0.fD, color: '#f472b6', label: 'f (paraxial)' }]}
          version={`${JSON.stringify(lens)}|${white}`}
        />
      );
    }
  } else if (scenario === 'refraction') {
    if (rmode === 'interface') {
      const vLines = [{ value: Math.abs(theta), color: '#fde68a', label: 'θ₁' }];
      if (tB !== null) vLines.push({ value: tB / DEG, color: '#34d399', label: 'θB' });
      if (tc !== null) vLines.push({ value: tc / DEG, color: '#fb7185', label: 'θc' });
      plot = (
        <XYPlot
          title="Fresnel reflectance vs angle of incidence: Rp vanishes at Brewster's angle, everything reflects past θc"
          xLabel="angle of incidence θ₁ (°)"
          yLabel="reflectance R"
          xRange={[0, 90]}
          yRange={[0, 1.02]}
          series={[
            { label: 'Rs (⊥)', color: '#38bdf8', points: ifaceCurve.s },
            { label: 'Rp (∥)', color: '#f472b6', points: ifaceCurve.p },
            { label: 'unpolarized', color: '#e2e8f0', points: ifaceCurve.u, dashed: true },
          ]}
          vLines={vLines}
          markers={[{ x: Math.abs(theta), y: ifaceR, color: '#fde68a' }]}
          version={`${n1}|${n2}|${theta}|${pol}`}
        />
      );
    } else if (rmode === 'prism') {
      const dMin = prismMin ? prismMin.delta / DEG : 40;
      plot = (
        <XYPlot
          title="Deviation δ vs angle of incidence θ₁: a minimum where the ray crosses the prism symmetrically; blue bends most"
          xLabel="angle of incidence θ₁ (°)"
          yLabel="deviation δ (°)"
          xRange={[-10, 90]}
          yRange={[Math.max(0, dMin - 8), dMin + 34]}
          series={prismCurves.map((c) => ({ label: c.label, color: c.color, points: c.pts }))}
          vLines={prismMin ? [{ value: prismMin.theta1 / DEG, color: '#34d399', label: 'δmin' }] : []}
          markers={prismD.deviation !== null ? [{ x: prismTheta, y: prismD.deviation / DEG, color: '#ffffff' }] : []}
          version={`${glass}|${apex}|${prismTheta}|${prismWhite}|${lambda}`}
        />
      );
    } else {
      const series: XYSeries[] =
        dropK === 1
          ? [
              { label: 'red 700 nm', color: wavelengthColor(700), points: dropCurves.red1 },
              { label: 'violet 405 nm', color: wavelengthColor(405), points: dropCurves.violet1 },
            ]
          : [
              { label: 'red 700 nm', color: wavelengthColor(700), points: dropCurves.red2 },
              { label: 'violet 405 nm', color: wavelengthColor(405), points: dropCurves.violet2 },
            ];
      plot = (
        <XYPlot
          title={
            dropK === 1
              ? 'Angle from the antisolar point vs impact parameter: rays pile up at the maximum (≈ 42°): the primary bow'
              : 'Secondary bow: rays pile up at the minimum (≈ 51°), with red on the inside this time'
          }
          xLabel="impact parameter b / R"
          yLabel="angle (°)"
          xRange={[0, 1]}
          yRange={dropK === 1 ? [0, 46] : [48, 90]}
          series={series}
          hLines={[{ value: rainbowD.viewAngleDeg, color: '#34d399', label: `rainbow ${rainbowD.viewAngleDeg.toFixed(1)}°` }]}
          vLines={[{ value: dropB, color: '#fde68a', label: 'b' }]}
          markers={[{ x: dropB, y: traceDropAngle(dropB, dropK, LINE_D), color: '#ffffff' }]}
          version={`${dropK}|${dropB}`}
        />
      );
    }
  } else if (bendCurve) {
    plot = (
      <XYPlot
        title="Power surviving the 90° bend (full launch cone) vs bend radius: tight bends spill light into the cladding"
        xLabel="bend radius R_b (core radii a)"
        yLabel="transmitted (%)"
        xRange={[3, 40]}
        yRange={[0, 105]}
        series={[{ label: 'traced bundle', color: '#fde68a', points: bendCurve }]}
        vLines={[
          { value: fiber.bendRadius, color: '#e2e8f0', label: 'now' },
          ...(safeBendRadius(fiber.nCore, fiber.NA) <= 40
            ? [{ value: safeBendRadius(fiber.nCore, fiber.NA), color: '#34d399', label: 'axial rays safe' }]
            : []),
        ]}
        markers={[{ x: fiber.bendRadius, y: bendNow, color: '#fde68a' }]}
        version={`${JSON.stringify(fiber)}|${bundle}|${launchDeg}`}
      />
    );
  } else {
    const maxS = Math.max(1, ...modal.stepHist);
    const maxG = Math.max(1, ...modal.gradedHist);
    plot = (
      <XYPlot
        title="Output pulse after 1 km for a short input pulse filling the acceptance cone: modal dispersion"
        xLabel="arrival delay after the axial ray (ns)"
        yLabel="power (rel.)"
        xRange={[0, modal.bins[modal.bins.length - 1] + (modal.bins[1] - modal.bins[0]) / 2]}
        yRange={[0, 1.05]}
        series={[
          { label: `step-index Δt = ${(modal.stepSpread * 1e9).toFixed(1)} ns`, color: '#fb923c', points: modal.bins.map((x, i) => ({ x, y: modal.stepHist[i] / maxS })), fill: true },
          { label: `graded-index Δt = ${(modal.gradedSpread * 1e9).toFixed(2)} ns`, color: '#38bdf8', points: modal.bins.map((x, i) => ({ x, y: modal.gradedHist[i] / maxG })), fill: true },
        ]}
        version={`${fiber.nCore}|${fiber.NA}`}
      />
    );
  }

  // ---------------- Metrics ----------------
  let metrics: ReactNode;
  if (scenario === 'lenses') {
    if (lens.source === 'object') {
      metrics = (
        <>
          <MetricCard
            label="Image Distance dᵢ"
            value={Number.isFinite(dI) ? dI.toFixed(2) : '∞'}
            unit="cm"
            color="#f472b6"
            sublabel={
              lens.model === 'ideal'
                ? 'thin-lens equation (traced rays agree exactly)'
                : `traced best focus ${Number.isFinite(tracedDI) ? tracedDI.toFixed(2) : '∞'} cm (aberrations)`
            }
          />
          <MetricCard label="Magnification m" value={Number.isFinite(mPred) ? mPred.toFixed(3) : '∞'} unit="×" color="#34d399" sublabel={imageType} />
        </>
      );
    } else if (angularMag) {
      metrics = (
        <>
          <MetricCard
            label="Angular Magnification"
            value={Number.isFinite(angularMag.measured) ? angularMag.measured.toFixed(2) : '—'}
            unit="×"
            color="#f472b6"
            sublabel={`tan θ′/tan θ · thin lens −f₁/f₂ = ${angularMag.predicted.toFixed(2)}${angularMag.collimated ? '' : ' · not afocal'}`}
          />
          <MetricCard label="Exit Angle" value={angularMag.outDeg.toFixed(2)} unit="°" color="#34d399" sublabel={`beam in at ${lens.beamAngleDeg.toFixed(1)}° · narrower by f₂/f₁`} />
        </>
      );
    } else {
      metrics = (
        <>
          <MetricCard
            label="Paraxial Focus"
            value={paraxial ? crossRel(paraxial.x).toFixed(2) : '—'}
            unit="cm"
            color="#f472b6"
            sublabel={mirror ? 'in front of the vertex (f = R/2)' : 'behind the lens (back focal distance)'}
          />
          <MetricCard
            label="Spherical Aberration"
            value={paraxial && marginal ? (crossRel(marginal.x) - crossRel(paraxial.x)).toFixed(3) : '—'}
            unit="cm"
            color="#fb7185"
            sublabel={lens.model === 'ideal' ? 'ideal element: none' : lens.model === 'parabolic' ? 'parabola: exact on-axis focus' : 'marginal − paraxial focus'}
          />
        </>
      );
    }
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        {metrics}
        <MetricCard
          label={lens.element === 'two-lens' ? 'Focal Lengths' : 'Focal Length f'}
          value={lens.element === 'two-lens' ? `${focalInfo.d.toFixed(1)} / ${lensAn.focal[1]?.d.toFixed(1)}` : focalInfo.d.toFixed(2)}
          unit="cm"
          color="#fbbf24"
          sublabel={
            mirror
              ? `R = 2f = ${(2 * Math.abs(e0.fD)).toFixed(1)} cm · mirrors have no colour error`
              : e0.lens
                ? `R = ${e0.lens.R.toFixed(2)} cm, t = ${e0.lens.t.toFixed(2)} cm · f_C − f_F = ${(focalInfo.C - focalInfo.F).toFixed(3)}`
                : `BK7 thin lens · f_C − f_F = ${(focalInfo.C - focalInfo.F).toFixed(3)} cm`
          }
        />
        <MetricCard
          label="Blur (RMS spot)"
          value={focusD ? (focusD.rms * 10).toFixed(3) : '—'}
          unit="mm"
          color="#38bdf8"
          sublabel={white && colourSpread !== null ? `colour foci spread ${colourSpread.toFixed(2)} cm (C → F)` : `best focus of ${focusD?.used ?? 0} traced rays`}
        />
      </div>
    );
  } else if (scenario === 'refraction') {
    if (rmode === 'interface') {
      metrics = (
        <div className="grid grid-cols-2 gap-2.5">
          <MetricCard
            label="Refraction Angle θ₂"
            value={iface.thetaT === null ? 'TIR' : Math.abs(iface.thetaT / DEG).toFixed(2)}
            unit={iface.thetaT === null ? '' : '°'}
            color="#38bdf8"
            sublabel={`n₁ sin θ₁ = ${(n1 * Math.sin(Math.abs(theta) * DEG)).toFixed(4)}`}
          />
          <MetricCard label="Reflected R" value={(100 * ifaceR).toFixed(2)} unit="%" color="#f472b6" sublabel={`transmitted T = ${(100 * (1 - ifaceR)).toFixed(2)} % · ${pol}`} />
          <MetricCard label="Critical Angle θc" value={tc === null ? 'none' : (tc / DEG).toFixed(2)} unit={tc === null ? '' : '°'} color="#fb7185" sublabel={tc === null ? 'needs n₁ > n₂' : 'sin θc = n₂/n₁'} />
          <MetricCard
            label="Brewster Angle θB"
            value={tB === null ? 'none' : (tB / DEG).toFixed(2)}
            unit={tB === null ? '' : '°'}
            color="#34d399"
            sublabel={tB === null ? 'same medium (R = 0)' : 'tan θB = n₂/n₁ · Rp = 0'}
          />
        </div>
      );
    } else if (rmode === 'prism') {
      metrics = (
        <div className="grid grid-cols-2 gap-2.5">
          <MetricCard
            label="Deviation δ (d-line)"
            value={prismD.deviation !== null ? (prismD.deviation / DEG).toFixed(2) : prismD.tir ? 'TIR' : '—'}
            unit={prismD.deviation !== null ? '°' : ''}
            color="#34d399"
            sublabel={`θ₁ = ${prismTheta.toFixed(1)}° on the entry face`}
          />
          <MetricCard
            label="Minimum Deviation"
            value={prismMin ? (prismMin.delta / DEG).toFixed(2) : '—'}
            unit="°"
            color="#a78bfa"
            sublabel={prismMin ? `at θ₁ = ${(prismMin.theta1 / DEG).toFixed(2)}° · n = sin((A+δ)/2)/sin(A/2)` : 'apex too large for this glass'}
          />
          <MetricCard label="Spread δ_F − δ_C" value={prismSpread !== null ? prismSpread.toFixed(3) : '—'} unit="°" color="#f472b6" sublabel="blue (486 nm) vs red (656 nm)" />
          <MetricCard label="Glass n_d · V_d" value={prismN.toFixed(4)} color="#38bdf8" sublabel={`Abbe number V = ${abbeNumber(glass).toFixed(1)} (low V: more colour)`} />
        </div>
      );
    } else {
      metrics = (
        <div className="grid grid-cols-2 gap-2.5">
          <MetricCard label="Total Deviation D" value={(dropMid.deviation / DEG).toFixed(2)} unit="°" color="#a78bfa" sublabel={`seen ${dropMid.viewAngleDeg.toFixed(2)}° from the antisolar point`} />
          <MetricCard
            label={dropK === 1 ? 'Primary Rainbow' : 'Secondary Rainbow'}
            value={rainbowD.viewAngleDeg.toFixed(2)}
            unit="°"
            color="#34d399"
            sublabel={`Descartes ray at b = ${rainbowD.b.toFixed(4)} R (d-line)`}
          />
          <MetricCard
            label="Bow Width (red − violet)"
            value={Math.abs(rainbowRed.viewAngleDeg - rainbowViolet.viewAngleDeg).toFixed(2)}
            unit="°"
            color="#f472b6"
            sublabel={`red ${rainbowRed.viewAngleDeg.toFixed(2)}° · violet ${rainbowViolet.viewAngleDeg.toFixed(2)}°`}
          />
          <MetricCard label="Light in This Path" value={(100 * dropMid.intensity).toFixed(2)} unit="%" color="#f59e0b" sublabel={`Fresnel T·R${dropK === 2 ? '²' : ''}·T (unpolarized)`} />
        </div>
      );
    }
  } else {
    metrics = (
      <div className="grid grid-cols-2 gap-2.5">
        <MetricCard label="Numerical Aperture" value={fiber.NA.toFixed(3)} color="#34d399" sublabel={`acceptance ±${fta.toFixed(2)}° · n₂ = ${fn2.toFixed(4)}`} />
        <MetricCard
          label={bundle ? 'Power Delivered (cone)' : 'Power Delivered'}
          value={(100 * fDelivered).toFixed(1)}
          unit="%"
          color="#f59e0b"
          sublabel={
            bundle
              ? 'mean over the launch bundle'
              : fray.path.leaks.length > 0
                ? fray.guided
                  ? `bend spills light: ${fray.path.leaks.length} leaky bounce${fray.path.leaks.length > 1 ? 's' : ''}`
                  : `leaks ${(100 * fLeakPerBounce).toFixed(1)} % per bounce`
                : fray.guided
                  ? 'TIR: only end-face Fresnel loss'
                  : 'refracted out of the core'
          }
        />
        <MetricCard
          label="Wall Incidence"
          value={bundle ? '—' : fiber.profile === 'graded' ? (fray.guided ? 'turns' : 'escapes') : fWallInc.toFixed(2)}
          unit={bundle || fiber.profile === 'graded' ? '' : '°'}
          color={fray.guided ? '#34d399' : '#fb7185'}
          sublabel={`critical angle θc = ${ftc.toFixed(2)}° from the normal`}
        />
        <MetricCard
          label="Modal Dispersion"
          value={(fSpread * 1e9).toFixed(fiber.profile === 'graded' ? 3 : 1)}
          unit="ns/km"
          color="#38bdf8"
          sublabel={`bit rate ≲ 1/(2Δt) ≈ ${(1 / (2 * fSpread) / 1e6).toFixed(0)} Mb/s over 1 km`}
        />
      </div>
    );
  }

  // ---------------- Controls ----------------
  let controls: ReactNode;
  if (scenario === 'lenses') {
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Presets</span>
          <div className="grid grid-cols-2 gap-1.5">
            {LENS_PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                onClick={() => {
                  // Presets show the textbook (ideal) case; switch to real surfaces afterwards
                  setLens({ ...BASE_LENS, ...pr.p });
                  setLensPreset(pr.id);
                }}
                className={pillBtn(lensPreset === pr.id)}
              >
                {pr.label}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Optical Element</span>
          <div className="grid grid-cols-2 gap-1.5">
            {ELEMENTS.map((el) => (
              <button key={el.id} type="button" onClick={() => updateLens({ element: el.id })} className={pillBtn(lens.element === el.id)}>
                {el.label}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Surface Model</span>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['ideal', 'Ideal (thin)'],
                ['spherical', mirror ? 'Spherical' : 'Real BK7 Glass'],
                ...(mirror ? [['parabolic', 'Parabolic']] : []),
              ] as [SurfaceModel, string][]
            ).map(([id, text]) => (
              <button key={id} type="button" onClick={() => updateLens({ model: id }, true)} className={pillBtn(lens.model === id)}>
                {text}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => updateLens({ source: 'object' }, true)} className={pillBtn(lens.source === 'object')}>
            Object Arrow
          </button>
          <button type="button" onClick={() => updateLens({ source: 'beam' }, true)} className={pillBtn(lens.source === 'beam')}>
            Parallel Beam (∞)
          </button>
        </div>
        <ParameterSlider
          label={lens.element === 'two-lens' ? 'Lens 1 Focal Length f₁' : mirror ? 'Mirror Focal Length |f| = R/2' : 'Focal Length |f|'}
          value={lens.f}
          min={4}
          max={30}
          step={0.5}
          unit=" cm"
          precision={1}
          onChange={(v) => updateLens({ f: v })}
        />
        {lens.element === 'two-lens' && (
          <>
            <ParameterSlider
              label="Lens 2 Focal Length f₂"
              value={lens.f2}
              min={-20}
              max={20}
              step={0.5}
              unit=" cm"
              precision={1}
              hint="Negative f₂ makes a Galilean telescope (diverging eyepiece)."
              onChange={(v) => updateLens({ f2: v })}
            />
            <ParameterSlider label="Lens Separation" value={lens.separation} min={stepCeil(minLensSeparation(lens))} max={60} step={0.5} unit=" cm" precision={1} onChange={(v) => updateLens({ separation: v })} />
          </>
        )}
        {lens.source === 'object' ? (
          <>
            <ParameterSlider
              label="Object Distance dₒ"
              value={lens.objectDist}
              min={stepCeil(minObjectDistance(lens))}
              max={lay.objMax}
              step={0.5}
              unit=" cm"
              precision={1}
              hint="Or drag the green object arrow on the canvas."
              onChange={(v) => updateLens({ objectDist: v })}
            />
            <ParameterSlider label="Object Height" value={lens.objectHeight} min={-10} max={10} step={0.5} unit=" cm" precision={1} onChange={(v) => updateLens({ objectHeight: v })} />
          </>
        ) : (
          <ParameterSlider label="Beam Angle α" value={lens.beamAngleDeg} min={-10} max={10} step={0.5} unit="°" precision={1} onChange={(v) => updateLens({ beamAngleDeg: v })} />
        )}
        <ParameterSlider
          label="Aperture Diameter D"
          value={lens.aperture}
          min={2}
          max={14}
          step={0.5}
          unit=" cm"
          precision={1}
          hint={lens.model !== 'ideal' && !mirror ? `Real lens clear aperture is capped at 0.96R to avoid TIR at the edge (now ${(2 * e0.h).toFixed(1)} cm).` : 'Wider apertures expose spherical aberration.'}
          onChange={(v) => updateLens({ aperture: v })}
        />
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setWhite((w) => !w)} className={pillBtn(white)}>
            White Light (C · d · F): {white ? 'ON' : 'OFF'}
          </button>
          <button type="button" onClick={() => setShowPrincipal((s) => !s)} className={pillBtn(showPrincipal)}>
            Principal Rays: {showPrincipal ? 'ON' : 'OFF'}
          </button>
          <button type="button" onClick={() => setShowWaves((s) => !s)} className={pillBtn(showWaves)}>
            Wavefronts: {showWaves ? 'ON' : 'OFF'}
          </button>
        </div>
      </>
    );
  } else if (scenario === 'refraction') {
    controls = (
      <>
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              ['interface', 'Snell & TIR'],
              ['prism', 'Prism'],
              ['drop', 'Raindrop'],
            ] as const
          ).map(([id, text]) => (
            <button key={id} type="button" onClick={() => setRmode(id)} className={pillBtn(rmode === id)}>
              {text}
            </button>
          ))}
        </div>
        {rmode === 'interface' && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              {INTERFACE_PRESETS.map((pr) => (
                <button
                  key={pr.id}
                  type="button"
                  onClick={() => {
                    setM1(pr.m1);
                    setM2(pr.m2);
                    const tb = pr.id === 'brewster' ? brewsterAngle(refractiveIndex(pr.m1, lambda), refractiveIndex(pr.m2, lambda)) : null;
                    setTheta(tb !== null ? Math.round((tb / DEG) * 10) / 10 : pr.theta);
                    setPol(pr.pol);
                  }}
                  className={pillBtn(m1 === pr.m1 && m2 === pr.m2)}
                >
                  {pr.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-xs font-medium text-slate-300">Medium 1 (top)</span>
                <select className={selectCls} value={m1} onChange={(e) => setM1(e.target.value as MaterialId)}>
                  {INTERFACE_MEDIA.map((m) => (
                    <option key={m} value={m}>
                      {MATERIALS[m].name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-slate-300">Medium 2 (bottom)</span>
                <select className={selectCls} value={m2} onChange={(e) => setM2(e.target.value as MaterialId)}>
                  {INTERFACE_MEDIA.map((m) => (
                    <option key={m} value={m}>
                      {MATERIALS[m].name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <ParameterSlider label="Angle of Incidence θ₁" value={theta} min={-89} max={89} step={0.1} unit="°" precision={1} hint="Or drag the laser around the normal." onChange={setTheta} />
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-300">Polarization</span>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['s', 's (⊥ plane)'],
                    ['p', 'p (∥ plane)'],
                    ['unpolarized', 'Unpolarized'],
                  ] as [Polarization, string][]
                ).map(([id, text]) => (
                  <button key={id} type="button" onClick={() => setPol(id)} className={pillBtn(pol === id)}>
                    {text}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        {rmode === 'prism' && (
          <>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-300">Prism Glass</span>
              <select className={selectCls} value={glass} onChange={(e) => setGlass(e.target.value as MaterialId)}>
                {PRISM_GLASSES.map((m) => (
                  <option key={m} value={m}>
                    {MATERIALS[m].name} (n_d {refractiveIndex(m, LINE_D).toFixed(3)}, V {abbeNumber(m).toFixed(0)})
                  </option>
                ))}
              </select>
            </label>
            <ParameterSlider label="Apex Angle A" value={apex} min={20} max={75} step={1} unit="°" precision={0} onChange={setApex} />
            <ParameterSlider label="Angle of Incidence θ₁" value={prismTheta} min={-10} max={89} step={0.1} unit="°" precision={1} hint="Or drag the light source." onChange={setPrismTheta} />
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => prismMin && setPrismTheta(Math.round((prismMin.theta1 / DEG) * 10) / 10)} className={pillBtn(false)} disabled={!prismMin}>
                Go to Minimum Deviation
              </button>
              <button type="button" onClick={() => setPrismWhite((w) => !w)} className={pillBtn(prismWhite)}>
                White Light: {prismWhite ? 'ON' : 'OFF'}
              </button>
            </div>
          </>
        )}
        {rmode === 'drop' && (
          <>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => setDropK(1)} className={pillBtn(dropK === 1)}>
                Primary (1 reflection)
              </button>
              <button type="button" onClick={() => setDropK(2)} className={pillBtn(dropK === 2)}>
                Secondary (2 reflections)
              </button>
            </div>
            <ParameterSlider label="Impact Parameter b" value={dropB} min={0.01} max={0.999} step={0.001} unit=" R" precision={3} hint="Or drag the yellow handle at the left edge." onChange={setDropB} />
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => setDropB(Math.round(rainbowD.b * 1000) / 1000)} className={pillBtn(false)}>
                Go to Rainbow Ray
              </button>
              <button type="button" onClick={() => setDropWhite((w) => !w)} className={pillBtn(dropWhite)}>
                White Light: {dropWhite ? 'ON' : 'OFF'}
              </button>
            </div>
          </>
        )}
        {((rmode === 'interface') || (rmode === 'prism' && !prismWhite) || (rmode === 'drop' && !dropWhite)) && (
          <ParameterSlider
            label="Wavelength λ"
            value={lambda}
            min={400}
            max={700}
            step={1}
            unit=" nm"
            precision={0}
            hint={`n(λ) from Sellmeier fits · ${MATERIALS[rmode === 'prism' ? glass : rmode === 'drop' ? 'water' : m2].short}: ${refractiveIndex(rmode === 'prism' ? glass : rmode === 'drop' ? 'water' : m2, lambda).toFixed(4)}`}
            onChange={setLambda}
          />
        )}
      </>
    );
  } else {
    controls = (
      <>
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Fibre Presets</span>
          <div className="grid grid-cols-3 gap-1.5">
            {FIBER_PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                title={pr.hint}
                onClick={() => {
                  updateFiber(pr.p, true);
                  setFiberPreset(pr.id);
                  const limit = (0.7 * acceptanceAngle(pr.p.NA ?? fiber.NA)) / DEG;
                  setLaunchDeg((d) => Math.sign(d) * Math.min(Math.abs(d), limit));
                }}
                className={pillBtn(fiberPreset === pr.id)}
              >
                {pr.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => updateFiber({ profile: 'step' })} className={pillBtn(fiber.profile === 'step')}>
            Step-Index
          </button>
          <button type="button" onClick={() => updateFiber({ profile: 'graded' })} className={pillBtn(fiber.profile === 'graded')}>
            Graded-Index
          </button>
          <button type="button" disabled={fiber.profile === 'graded'} onClick={() => updateFiber({ bend: !fiber.bend })} className={`${pillBtn(fiber.bend)} disabled:opacity-40`}>
            90° Bend: {fiber.bend ? 'ON' : 'OFF'}
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setBundle(false)} className={pillBtn(!bundle)}>
            Single Ray
          </button>
          <button type="button" onClick={() => setBundle(true)} className={pillBtn(bundle)}>
            Pulse Filling the Cone
          </button>
        </div>
        <ParameterSlider
          label="Launch Angle θ_air"
          value={launchDeg}
          min={-60}
          max={60}
          step={0.5}
          unit="°"
          precision={1}
          disabled={bundle}
          hint={`Acceptance angle ±${fta.toFixed(1)}°: beyond it the ray refracts into the cladding at every bounce.`}
          onChange={setLaunchDeg}
        />
        <ParameterSlider label="Core Index n₁" value={fiber.nCore} min={1.4} max={1.6} step={0.001} precision={3} onChange={(v) => updateFiber({ nCore: v })} />
        <ParameterSlider
          label="Numerical Aperture NA"
          value={fiber.NA}
          min={0.05}
          max={0.65}
          step={0.005}
          precision={3}
          hint={`NA = √(n₁² − n₂²) → cladding n₂ = ${fn2.toFixed(4)}`}
          onChange={(v) => updateFiber({ NA: v })}
        />
        {fiber.bend && fiber.profile === 'step' && (
          <ParameterSlider
            label="Bend Radius R_b"
            value={fiber.bendRadius}
            min={3}
            max={40}
            step={0.5}
            unit=" a"
            precision={1}
            hint={`Axial rays stay trapped for R_b ≥ (n₁ + n₂)/(n₁ − n₂) = ${safeBendRadius(fiber.nCore, fiber.NA).toFixed(1)} core radii.`}
            onChange={(v) => updateFiber({ bendRadius: v })}
          />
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
        timeRef.current += 1 / 30;
      }}
      onReset={() => {
        timeRef.current = 0;
        if (scenario === 'lenses') {
          setLens(BASE_LENS);
          setLensPreset('camera');
          setWhite(false);
        } else if (scenario === 'refraction') {
          if (rmode === 'interface') {
            setM1('air');
            setM2('water');
            setTheta(40);
            setPol('unpolarized');
            setLambda(589);
          } else if (rmode === 'prism') {
            setGlass('sf11');
            setApex(60);
            setPrismTheta(64);
            setPrismWhite(true);
          } else {
            setDropB(0.86);
            setDropK(1);
            setDropWhite(true);
          }
        } else {
          setFiber({ profile: 'step', nCore: 1.492, NA: 0.5, bend: false, bendRadius: 20 });
          setFiberPreset('pof');
          setLaunchDeg(18);
          setBundle(false);
        }
        setRunning(true);
      }}
      onSpeedChange={setSpeed}
      extraToolbar={
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['lenses', 'Lenses & Mirrors'],
              ['refraction', 'Refraction & Dispersion'],
              ['fiber', 'Fibre Optics'],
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
          onPointerLeave={() => {
            if (!dragRef.current) hoverRef.current = false;
          }}
        />
      }
      belowCanvas={plot}
      metrics={metrics}
      controls={controls}
    />
  );
}

/** Percent of a cone-filling bundle that survives the 90° bend, relative to a straight fibre. */
function bendTransmission(nCore: number, NA: number, bendRadius: number): number {
  const base: FiberParams = { profile: 'step', nCore, NA, bend: true, bendRadius };
  const ta = acceptanceAngle(NA);
  const straight = traceFiber({ ...base, bend: false }, 0).delivered || 1;
  const N = 15;
  let tot = 0;
  for (let i = 0; i < N; i++) tot += traceFiber(base, -0.96 * ta + (1.92 * ta * i) / (N - 1)).delivered;
  return (100 * tot) / N / straight;
}

/** Angle from the antisolar point (deg) for impact parameter b and k internal reflections. */
function traceDropAngle(b: number, k: number, lambda: number): number {
  return Math.abs(descartesDeviation(refractiveIndex('water', lambda), b, k) / DEG - 180);
}
