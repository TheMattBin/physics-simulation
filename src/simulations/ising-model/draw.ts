import {
  LATTICE_L,
  ONSAGER_TC,
  computeInstantObservables,
  onsagerEnergyPerSpin,
  onsagerSpecificHeat,
  onsagerSpontaneousMag,
  type IsingConfig,
  type IsingLattice,
  type IsingScenario,
  type PhaseSamplePoint,
} from './physics';

const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
const FONT_SANS = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';

let offSpinCanvas: HTMLCanvasElement | null = null;
let offSpinImg: ImageData | null = null;

function ensureSpinSurface(sizeL: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  img: ImageData;
} | null {
  if (typeof document === 'undefined') return null;
  if (!offSpinCanvas || offSpinCanvas.width !== sizeL || offSpinCanvas.height !== sizeL) {
    offSpinCanvas = document.createElement('canvas');
    offSpinCanvas.width = sizeL;
    offSpinCanvas.height = sizeL;
    offSpinImg = null;
  }
  const octx = offSpinCanvas.getContext('2d');
  if (!octx) return null;
  if (!offSpinImg) {
    offSpinImg = octx.createImageData(sizeL, sizeL);
  }
  return { canvas: offSpinCanvas, ctx: octx, img: offSpinImg };
}

export function spinBoxLayout(width: number, height: number, sizeL = LATTICE_L) {
  const splitX = Math.floor(width * 0.52);
  const availW = splitX - 24;
  const availH = height - 74;
  const rawMax = Math.max(sizeL, Math.floor(Math.min(availW, availH)));
  // Snap boxSize to an exact integer multiple of L (e.g. 256 = 2×128 or 384 = 3×128) so every
  // spin maps to an identical k×k CSS pixel block with zero moiré bands on Néel checkerboards.
  const cellPx = Math.max(1, Math.floor(rawMax / sizeL));
  const boxSize = cellPx * sizeL;
  const left = Math.floor((splitX - boxSize) * 0.5);
  const top = 38 + Math.floor((availH - boxSize) * 0.5);
  return { splitX, left, top, boxSize };
}

export function drawIsingCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  lat: IsingLattice,
  cfg: IsingConfig,
  scenario: IsingScenario,
  opts: {
    showClusterHighlight: boolean;
    recordedPoints: PhaseSamplePoint[];
    hysteresisTrail: { h: number; m: number }[];
    hysteresisSpan: number;
    correlationProfile: number[];
  },
) {
  ctx.fillStyle = '#060911';
  ctx.fillRect(0, 0, width, height);

  const { splitX, left, top, boxSize } = spinBoxLayout(width, height, lat.L);
  const obs = computeInstantObservables(lat, cfg);

  // ---------------- Left 52%: Crisp Integer-Scaled L×L Spin Lattice ----------------
  const surf = ensureSpinSurface(lat.L);
  if (surf) {
    const data = surf.img.data;
    const { spins, lastCluster } = lat;
    const showCl =
      opts.showClusterHighlight &&
      cfg.algorithm === 'wolff' &&
      scenario !== 'hysteresis' &&
      lat.lastClusterSize > 0;

    for (let i = 0; i < spins.length; i++) {
      const p = i * 4;
      const up = spins[i] > 0;
      const inCl = showCl && lastCluster[i] === 1;
      if (inCl) {
        data[p] = up ? 196 : 139;
        data[p + 1] = up ? 181 : 92;
        data[p + 2] = up ? 253 : 246;
      } else if (up) {
        data[p] = 56;
        data[p + 1] = 189;
        data[p + 2] = 248;
      } else {
        data[p] = 11;
        data[p + 1] = 18;
        data[p + 2] = 34;
      }
      data[p + 3] = 255;
    }
    surf.ctx.putImageData(surf.img, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(surf.canvas, left, top, boxSize, boxSize);
    ctx.restore();
  }

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
  ctx.lineWidth = 1.3;
  ctx.strokeRect(left, top, boxSize, boxSize);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    `${lat.L}×${lat.L} Periodic Spin Lattice (${cfg.coupling === 1 ? 'Ferromagnet J = +1' : 'Antiferromagnet J = −1'})`,
    Math.max(12, left),
    24,
  );

  // Legend below lattice
  const legY = top + boxSize + 18;
  ctx.font = `10px ${FONT_MONO}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('■ +1', left, legY);
  ctx.fillStyle = '#64748b';
  ctx.fillText('■ −1', left + 46, legY);
  if (opts.showClusterHighlight && cfg.algorithm === 'wolff' && scenario !== 'hysteresis') {
    ctx.fillStyle = '#a78bfa';
    ctx.fillText('■ Wolff cluster · Drag to paint', left + 92, legY);
  } else {
    ctx.fillStyle = '#64748b';
    ctx.fillText('Drag lattice to paint spins', left + 92, legY);
  }

  // Divider
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.beginPath();
  ctx.moveTo(splitX, 14);
  ctx.lineTo(splitX, height - 14);
  ctx.stroke();

  // ---------------- Right 48%: Scenario-Specific Diagnostic Panel ----------------
  if (scenario === 'phase') {
    drawPhaseTransitionPanel(ctx, splitX, width, height, lat.L, cfg, obs, opts.recordedPoints);
  } else if (scenario === 'hysteresis') {
    drawHysteresisPanel(ctx, splitX, width, height, cfg, obs, opts.hysteresisTrail, opts.hysteresisSpan);
  } else {
    drawCorrelationPanel(ctx, splitX, width, height, cfg, obs, opts.correlationProfile);
  }
}

function buildTemperatureSamples(tMin: number, tMax: number, steps: number): number[] {
  const arr: number[] = [];
  let insertedTc = false;
  for (let i = 0; i <= steps; i++) {
    const t = tMin + (i / steps) * (tMax - tMin);
    if (!insertedTc && t > ONSAGER_TC) {
      arr.push(ONSAGER_TC - 1e-6, ONSAGER_TC);
      insertedTc = true;
    }
    arr.push(t);
  }
  return arr;
}

function drawPhaseTransitionPanel(
  ctx: CanvasRenderingContext2D,
  splitX: number,
  width: number,
  height: number,
  sizeL: number,
  cfg: IsingConfig,
  obs: ReturnType<typeof computeInstantObservables>,
  recordedPoints: PhaseSamplePoint[],
) {
  const padL = splitX + 46;
  const padR = 34;
  const pW = Math.max(80, width - padL - padR);
  const topT = 46;
  const topH = Math.floor((height - 128) * 0.54);
  const botT = topT + topH + 38;
  const botH = height - botT - 38;

  const tMin = 0.5;
  const tMax = 4.5;
  const mapT = (t: number) => padL + ((t - tMin) / (tMax - tMin)) * pW;
  const tcX = mapT(ONSAGER_TC);
  const tSamples = buildTemperatureSamples(tMin, tMax, 240);

  // ---- Top Chart: Order Parameter |m|(T) vs. Exact Yang-Onsager Curve ----
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(padL, topT, pW, topH);

  const mapM = (m: number) => topT + topH - Math.max(0, Math.min(1.05, m)) * (topH / 1.06);

  // Vertical dashed Onsager T_c = 2.269 line spanning both plots
  ctx.strokeStyle = 'rgba(251, 113, 133, 0.5)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(tcX, topT);
  ctx.lineTo(tcX, botT + botH);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#fda4af';
  ctx.font = `600 9.5px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.fillText(`T_c = ${ONSAGER_TC.toFixed(3)}`, tcX + 5, topT + 13);

  // Exact Onsager spontaneous magnetization curve (includes exact T_c knot so it hits 0 cleanly)
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let i = 0; i < tSamples.length; i++) {
    const t = tSamples[i];
    const x = mapT(t);
    const y = mapM(onsagerSpontaneousMag(t));
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Recorded user Monte Carlo sample dots
  for (const pt of recordedPoints) {
    if (pt.temperature < tMin || pt.temperature > tMax) continue;
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(mapT(pt.temperature), mapM(pt.absMag), 3.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Live current state marker (T, |m| or |m_stag|)
  const curTX = mapT(Math.max(tMin, Math.min(tMax, cfg.temperature)));
  ctx.fillStyle = '#fde047';
  ctx.strokeStyle = '#060911';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(curTX, mapM(obs.orderParameter), 5.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    cfg.coupling === 1
      ? 'Order |m|(T) vs. Exact Onsager–Yang'
      : 'Staggered Néel |m_stag|(T) vs. Exact Onsager',
    padL - 26,
    24,
  );

  ctx.fillStyle = '#64748b';
  ctx.font = `9.5px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText('1.0', padL - 6, mapM(1.0) + 3);
  ctx.fillText('0.5', padL - 6, mapM(0.5) + 3);
  ctx.fillText('0.0', padL - 6, mapM(0.0) + 3);

  // ---- Bottom Chart: Exact Internal Energy u(T) & Specific Heat Peak c_V(T) ----
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(padL, botT, pW, botH);

  const mapU = (u: number) => botT + botH - ((u - -2.1) / 2.2) * botH;
  const mapCv = (cv: number) => botT + botH - (Math.max(0, Math.min(2.7, cv)) / 2.7) * botH;

  // Specific heat c_V(T) curve (dashed coral, hits exact finite-size peak ~2.49 k_B at T_c)
  ctx.strokeStyle = 'rgba(251, 113, 133, 0.78)';
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  for (let i = 0; i < tSamples.length; i++) {
    const t = tSamples[i];
    const x = mapT(t);
    const y = mapCv(onsagerSpecificHeat(t, sizeL));
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Onsager internal energy u(T) curve (solid amber)
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2.1;
  ctx.beginPath();
  for (let i = 0; i < tSamples.length; i++) {
    const t = tSamples[i];
    const x = mapT(t);
    const y = mapU(onsagerEnergyPerSpin(t));
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  for (const pt of recordedPoints) {
    if (pt.temperature < tMin || pt.temperature > tMax) continue;
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(mapT(pt.temperature), mapU(pt.energyPerSpin), 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#fde047';
  ctx.strokeStyle = '#060911';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(curTX, mapU(Math.max(-2.1, Math.min(0.1, obs.energyPerSpin))), 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f59e0b';
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.fillText('─── u(T) / |J|', padL, botT - 8);
  ctx.fillStyle = '#fb7185';
  ctx.fillText('--- c_V(T) / k_B', padL + 114, botT - 8);

  ctx.fillStyle = '#64748b';
  ctx.font = `9.5px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText('0', padL - 6, mapU(0) + 3);
  ctx.fillText('−1', padL - 6, mapU(-1) + 3);
  ctx.fillText('−2', padL - 6, mapU(-2) + 3);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#fb7185';
  ctx.fillText('2.5', padL + pW + 5, mapCv(2.5) + 3);
  ctx.fillText('0', padL + pW + 5, mapCv(0) + 3);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748b';
  for (const tv of [1.0, 2.0, 3.0, 4.0]) {
    ctx.fillText(tv.toFixed(1), mapT(tv), botT + botH + 15);
  }
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 10px ${FONT_SANS}`;
  ctx.fillText('Dimensionless Temperature k_B T / |J|', padL + pW * 0.5, height - 8);
}

function drawHysteresisPanel(
  ctx: CanvasRenderingContext2D,
  splitX: number,
  width: number,
  height: number,
  cfg: IsingConfig,
  obs: ReturnType<typeof computeInstantObservables>,
  trail: { h: number; m: number }[],
  hSpan: number,
) {
  const padL = splitX + 48;
  const padR = 24;
  const padT = 50;
  const padB = 46;
  const pW = Math.max(80, width - padL - padR);
  const pH = Math.max(80, height - padT - padB);

  let effectiveSpan = Math.max(0.2, hSpan, Math.abs(cfg.externalField));
  for (let i = 0; i < trail.length; i++) {
    const ah = Math.abs(trail[i].h);
    if (ah > effectiveSpan) effectiveSpan = ah;
  }
  const maxH = effectiveSpan * 1.12;
  const cx = padL + pW * 0.5;
  const cy = padT + pH * 0.5;
  const mapH = (h: number) => cx + (h / maxH) * (pW * 0.5);
  const mapM = (m: number) => cy - (m / 1.08) * (pH * 0.5);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(padL, padT, pW, pH);

  // Zero-field & zero-magnetization crosshair axes
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
  ctx.beginPath();
  ctx.moveTo(padL, cy);
  ctx.lineTo(padL + pW, cy);
  ctx.moveTo(cx, padT);
  ctx.lineTo(cx, padT + pH);
  ctx.stroke();

  // Clip trail and live marker strictly inside the plot frame
  ctx.save();
  ctx.beginPath();
  ctx.rect(padL, padT, pW, pH);
  ctx.clip();

  if (trail.length >= 2) {
    ctx.strokeStyle = cfg.temperature < ONSAGER_TC ? '#34d399' : '#38bdf8';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i < trail.length; i++) {
      const x = mapH(trail[i].h);
      const y = mapM(trail[i].m);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  const curX = mapH(cfg.externalField);
  const curY = mapM(obs.magnetization);
  ctx.fillStyle = '#fde047';
  ctx.strokeStyle = '#060911';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(curX, curY, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    cfg.temperature < ONSAGER_TC
      ? `Hysteresis Loop m(h)  [T = ${cfg.temperature.toFixed(2)} < T_c]`
      : `Paramagnetic Curve m(h)  [T = ${cfg.temperature.toFixed(2)} > T_c]`,
    padL - 26,
    24,
  );

  ctx.fillStyle = '#64748b';
  ctx.font = `9.5px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText('+1.0', padL - 6, mapM(1) + 3);
  ctx.fillText('0.0', padL - 6, cy + 3);
  ctx.fillText('−1.0', padL - 6, mapM(-1) + 3);

  ctx.textAlign = 'center';
  for (const frac of [-1, -0.5, 0, 0.5, 1]) {
    const hv = frac * effectiveSpan;
    ctx.fillText(hv.toFixed(2), mapH(hv), padT + pH + 16);
  }

  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 10px ${FONT_SANS}`;
  ctx.fillText('External Magnetic Field h / |J|', cx, height - 10);
  ctx.save();
  ctx.translate(splitX + 15, cy);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('Magnetization m = ⟨s⟩', 0, 0);
  ctx.restore();
}

function drawCorrelationPanel(
  ctx: CanvasRenderingContext2D,
  splitX: number,
  width: number,
  height: number,
  cfg: IsingConfig,
  obs: ReturnType<typeof computeInstantObservables>,
  corr: number[],
) {
  const padL = splitX + 48;
  const padR = 24;
  const padT = 54;
  const padB = 46;
  const pW = Math.max(80, width - padL - padR);
  const pH = Math.max(80, height - padT - padB);

  const maxR = Math.max(1, corr.length - 1);
  const mapR = (r: number) => padL + (r / maxR) * pW;
  const mapG = (g: number) => padT + pH - ((Math.max(-0.1, Math.min(1.05, g)) - -0.1) / 1.15) * pH;

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(padL, padT, pW, pH);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
  ctx.beginPath();
  ctx.moveTo(padL, mapG(0));
  ctx.lineTo(padL + pW, mapG(0));
  ctx.stroke();

  if (Math.abs(cfg.externalField) < 0.02 && cfg.temperature < ONSAGER_TC - 1e-6) {
    const m0 = onsagerSpontaneousMag(cfg.temperature);
    const gInf = m0 * m0;
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.45)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, mapG(gInf));
    ctx.lineTo(padL + pW, mapG(gInf));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#34d399';
    ctx.font = `9.5px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText(`m₀² = ${gInf.toFixed(2)}`, padL + pW - 6, mapG(gInf) - 5);
  }

  ctx.strokeStyle = 'rgba(167, 139, 250, 0.65)';
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let r = 1; r <= maxR; r++) {
    const gCrit = 0.7034 * Math.pow(r, -0.25);
    const x = mapR(r);
    const y = mapG(gCrit);
    if (r === 1) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  if (corr.length >= 2) {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let r = 0; r < corr.length; r++) {
      const x = mapR(r);
      const y = mapG(corr[r]);
      if (r === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = '#7dd3fc';
    for (let r = 0; r < corr.length; r += 2) {
      ctx.beginPath();
      ctx.arc(mapR(r), mapG(corr[r]), 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    `Spin Correlation G(r) = ⟨s₀ s_r⟩  [ξ_dom ≈ ${obs.domainScaleSites.toFixed(1)} sites]`,
    padL - 26,
    24,
  );
  ctx.font = `10px ${FONT_MONO}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('─── Averaged G(r)', padL, 42);
  ctx.fillStyle = '#a78bfa';
  ctx.fillText('--- Critical r^(−1/4)', padL + 130, 42);

  ctx.fillStyle = '#64748b';
  ctx.font = `9.5px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  for (const gv of [0.0, 0.5, 1.0]) {
    ctx.fillText(gv.toFixed(1), padL - 6, mapG(gv) + 3);
  }
  ctx.textAlign = 'center';
  for (let rv = 0; rv <= maxR; rv += 8) {
    ctx.fillText(`${rv}`, mapR(rv), padT + pH + 16);
  }
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 10px ${FONT_SANS}`;
  ctx.fillText('Lattice Separation r (sites)', padL + pW * 0.5, height - 10);
}
