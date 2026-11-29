import {
  DROP_Z_MAX,
  DROP_Z_MIN,
  coilFluxLinkageWb,
  coilSelfInductanceH,
  computeRlcSteadyMetrics,
  dipoleFieldAt,
  magneticForceOnDipoleN,
  motionalEmfV,
  rlcInstantVoltages,
  sampleGenerator,
  type FaradayScenario,
  type GeneratorConfig,
  type MagnetDropConfig,
  type MagnetDropState,
  type RlcConfig,
  type RlcState,
} from './physics';

const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
const FONT_SANS = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  head = 6,
  lineWidth = 1.7,
) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1.5) return;
  const ang = Math.atan2(dy, dx);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(ang - 0.42), y2 - head * Math.sin(ang - 0.42));
  ctx.lineTo(x2 - head * Math.cos(ang + 0.42), y2 - head * Math.sin(ang + 0.42));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function dropTubeGeometry(width: number, height: number) {
  const splitX = Math.floor(width * 0.56);
  const axisX = Math.floor(splitX * 0.48);
  const topY = 58;
  const botY = height - 48;
  const spanM = DROP_Z_MAX - DROP_Z_MIN;
  const pxPerM = (botY - topY) / spanM;
  const zToY = (z: number) => botY - ((z - DROP_Z_MIN) / spanM) * (botY - topY);
  const yToZ = (py: number) => DROP_Z_MIN + ((botY - py) / (botY - topY)) * spanM;
  return { splitX, axisX, topY, botY, pxPerM, zToY, yToZ };
}

// ============================================================================
// 1. FALLING MAGNET & LENZ BRAKING RENDERER
// ============================================================================

export function drawMagnetDropCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: MagnetDropState,
  cfg: MagnetDropConfig,
) {
  ctx.fillStyle = '#060911';
  ctx.fillRect(0, 0, width, height);

  const { splitX, axisX, topY, botY, pxPerM, zToY } = dropTubeGeometry(width, height);
  const coilY = zToY(0);
  const magY = zToY(state.z);
  const coilRx = Math.max(36, Math.min(82, cfg.coilRadiusM * pxPerM * 1.45));
  const coilRy = 13;

  // Vertical ruler & guide axis
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(axisX, topY - 12);
  ctx.lineTo(axisX, botY);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#64748b';
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  for (let zCm = -15; zCm <= 20; zCm += 5) {
    const py = zToY(zCm / 100);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.beginPath();
    ctx.moveTo(36, py);
    ctx.lineTo(44, py);
    ctx.stroke();
    ctx.fillText(`${zCm > 0 ? '+' : ''}${zCm} cm`, 33, py + 3);
  }

  // Cushioned catch pad at z = DROP_Z_MIN
  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1.2;
  ctx.fillRect(axisX - 58, botY, 116, 10);
  ctx.strokeRect(axisX - 58, botY, 116, 10);

  // Back half of copper/superconducting solenoid windings (behind magnet & field lines)
  const isSuper = cfg.coilResistanceOhm < 1e-4 && cfg.circuitState === 'closed';
  const currNorm = Math.min(1, Math.abs(state.current) / 3.5);
  const baseCoilStroke = isSuper
    ? '#38bdf8'
    : cfg.circuitState === 'open'
      ? '#64748b'
      : `rgba(245, 158, 11, ${0.55 + 0.45 * currNorm})`;

  const nLoopsDraw = 7;
  for (let k = 0; k < nLoopsDraw; k++) {
    const oy = coilY + (k - (nLoopsDraw - 1) / 2) * 3.8;
    ctx.strokeStyle = isSuper ? 'rgba(56, 189, 248, 0.45)' : 'rgba(180, 83, 9, 0.55)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(axisX, oy, coilRx, coilRy, 0, Math.PI, Math.PI * 2);
    ctx.stroke();
  }

  // Dipole magnetic field lines (streamlines traced in (x, z) plane)
  ctx.save();
  ctx.beginPath();
  ctx.rect(48, topY - 26, splitX - 56, botY - topY + 26);
  ctx.clip();
  const seeds = [-0.055, -0.036, -0.02, 0.02, 0.036, 0.055];
  for (const sx of seeds) {
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.34)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    let x = sx;
    let z = state.z;
    // Trace forward & backward from equatorial plane of magnet
    const ptsF: [number, number][] = [[x, z]];
    let xf = sx;
    let zf = state.z;
    let xb = sx;
    let zb = state.z;
    for (let step = 0; step < 52; step++) {
      const bf = dipoleFieldAt(xf, zf, state.z, cfg.dipoleMomentAm2);
      const mf = Math.hypot(bf.bx, bf.bz) + 1e-12;
      xf += (bf.bx / mf) * 0.0055;
      zf += (bf.bz / mf) * 0.0055;
      ptsF.push([xf, zf]);

      const bb = dipoleFieldAt(xb, zb, state.z, cfg.dipoleMomentAm2);
      const mb = Math.hypot(bb.bx, bb.bz) + 1e-12;
      xb -= (bb.bx / mb) * 0.0055;
      zb -= (bb.bz / mb) * 0.0055;
      ptsF.unshift([xb, zb]);
    }
    for (let i = 0; i < ptsF.length; i++) {
      const px = axisX + ptsF[i][0] * pxPerM;
      const py = zToY(ptsF[i][1]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    // Direction arrowhead on equatorial crossing (pointing −z outside magnet for +z North top)
    const eqPx = axisX + sx * pxPerM;
    const eqPy = zToY(state.z);
    drawArrow(ctx, eqPx, eqPy - 5, eqPx, eqPy + 6, 'rgba(167, 139, 250, 0.65)', 4.5, 1.2);
  }
  ctx.restore();

  // Bar magnet body (North +z top in coral, South −z bottom in cyan)
  const magW = 28;
  const magH = 54;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 10;
  // North half (top)
  ctx.fillStyle = '#e11d48';
  ctx.fillRect(axisX - magW / 2, magY - magH / 2, magW, magH / 2);
  // South half (bottom)
  ctx.fillStyle = '#0284c7';
  ctx.fillRect(axisX - magW / 2, magY, magW, magH / 2);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(axisX - magW / 2, magY - magH / 2, magW, magH);
  ctx.restore();

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 11px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.fillText('N', axisX, magY - magH * 0.25 + 4);
  ctx.fillText('S', axisX, magY + magH * 0.25 + 4);

  // Front half of solenoid windings (occluding the magnet as it passes through z = 0!)
  if (currNorm > 0.02) {
    ctx.save();
    ctx.shadowColor = isSuper ? '#38bdf8' : '#f59e0b';
    ctx.shadowBlur = 16 * currNorm;
    for (let k = 0; k < nLoopsDraw; k++) {
      const oy = coilY + (k - (nLoopsDraw - 1) / 2) * 3.8;
      ctx.strokeStyle = baseCoilStroke;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.ellipse(axisX, oy, coilRx, coilRy, 0, 0, Math.PI);
      ctx.stroke();
    }
    ctx.restore();
  } else {
    for (let k = 0; k < nLoopsDraw; k++) {
      const oy = coilY + (k - (nLoopsDraw - 1) / 2) * 3.8;
      ctx.strokeStyle = baseCoilStroke;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(axisX, oy, coilRx, coilRy, 0, 0, Math.PI);
      ctx.stroke();
    }
  }

  // Induced current direction arrows along front coil arc
  if (Math.abs(state.current) > 0.03 && cfg.circuitState === 'closed') {
    // Positive I (right-hand rule around +z) flows left -> right across front (+y/+viewer) side
    const dir = state.current > 0 ? 1 : -1;
    drawArrow(
      ctx,
      axisX - dir * 22,
      coilY + coilRy + 12,
      axisX + dir * 22,
      coilY + coilRy + 12,
      isSuper ? '#38bdf8' : '#fbbf24',
      6,
      2,
    );
    ctx.fillStyle = isSuper ? '#7dd3fc' : '#fde68a';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.fillText(`I = ${state.current >= 0 ? '+' : ''}${state.current.toFixed(2)} A`, axisX, coilY + coilRy + 26);
  }

  // Force vectors on magnet: Gravity M·g (slate, down) vs Lenz force F_mag (coral)
  const fGrav = -cfg.magnetMassKg * 9.80665;
  const fMag = magneticForceOnDipoleN(state.z, state.current, cfg);
  const fScale = 68; // px per Newton
  const vecX = axisX + magW / 2 + 22;
  drawArrow(ctx, vecX, magY, vecX, magY - fGrav * fScale, '#94a3b8', 5.5, 1.8);
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 9.5px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.fillText('Mg', vecX + 6, magY - fGrav * fScale);

  if (Math.abs(fMag) > 0.008) {
    const lenPx = Math.max(-110, Math.min(110, fMag * fScale));
    drawArrow(ctx, vecX + 16, magY, vecX + 16, magY - lenPx, '#fb7185', 6, 2.2);
    ctx.fillStyle = '#fb7185';
    ctx.fillText('F_Lenz', vecX + 22, magY - lenPx);
  }

  // Left header & drag hint
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    isSuper
      ? 'Superconducting Ring (R = 0 Ω → Flux Trapping & Magnetic Levitation)'
      : cfg.circuitState === 'open'
        ? 'Open-Circuit Coil (I = 0 → Free Fall, Motional EMF Still Induced!)'
        : `Closed ${cfg.coilTurns}-Turn Solenoid (Lenz Braking)`,
    16,
    24,
  );
  ctx.fillStyle = '#64748b';
  ctx.font = `10px ${FONT_SANS}`;
  ctx.fillText('Tip: Grab and drag the N/S magnet vertically with your mouse!', 16, height - 14);

  // Divider
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.beginPath();
  ctx.moveTo(splitX, 14);
  ctx.lineTo(splitX, height - 14);
  ctx.stroke();

  // ---------------- Right 44%: Analog Galvanometer + Live Energy Partition ----------------
  const rx = splitX + 20;
  const rw = width - rx - 18;

  // 1. Galvanometer dial
  const emf = motionalEmfV(state.z, state.vz, cfg);
  const dialCx = rx + rw * 0.5;
  const dialCy = 138;
  const dialR = Math.min(86, rw * 0.38);

  ctx.fillStyle = '#0a101f';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(dialCx, dialCy, dialR, Math.PI * 1.08, Math.PI * 1.92);
  ctx.lineTo(dialCx, dialCy);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Scale ticks (-5V to +5V)
  const maxEmfScale = 4.0;
  for (let v = -4; v <= 4; v += 1) {
    const u = v / maxEmfScale;
    const a = -Math.PI / 2 + u * 1.15;
    const x1 = dialCx + Math.cos(a) * (dialR - 10);
    const y1 = dialCy + Math.sin(a) * (dialR - 10);
    const x2 = dialCx + Math.cos(a) * (dialR - 3);
    const y2 = dialCy + Math.sin(a) * (dialR - 3);
    ctx.strokeStyle = v === 0 ? '#e2e8f0' : 'rgba(148, 163, 184, 0.4)';
    ctx.lineWidth = v % 2 === 0 ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  const needleFrac = Math.max(-1, Math.min(1, emf / maxEmfScale));
  const needleAng = -Math.PI / 2 + needleFrac * 1.15;
  drawArrow(
    ctx,
    dialCx,
    dialCy,
    dialCx + Math.cos(needleAng) * (dialR - 14),
    dialCy + Math.sin(needleAng) * (dialR - 14),
    '#fb7185',
    6,
    2.2,
  );
  ctx.fillStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.arc(dialCx, dialCy, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText('Motional EMF Galvanometer (−N dΦ/dt)', dialCx, 28);
  ctx.font = `600 12px ${FONT_MONO}`;
  ctx.fillStyle = '#fb7185';
  ctx.fillText(`ℰ_mot = ${emf >= 0 ? '+' : ''}${emf.toFixed(2)} V`, dialCx, dialCy + 24);
  ctx.font = `10px ${FONT_MONO}`;
  ctx.fillStyle = '#a78bfa';
  const fluxMs = coilFluxLinkageWb(state.z, cfg) * 1e3;
  ctx.fillText(`Flux linkage NΦ = ${fluxMs.toFixed(2)} mWb·turns`, dialCx, dialCy + 41);

  // 2. Exact Energy Partition Bar Chart (KE + Gravitational PE + Coil Magnetic ½LI² + Joule Heat + Pad)
  const barTop = 232;
  const barAreaH = height - barTop - 44;
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText('Exact Energy Conservation Budget', rx, barTop - 12);

  const Lc = coilSelfInductanceH(cfg.coilTurns, cfg.coilRadiusM);
  const ke = 0.5 * cfg.magnetMassKg * state.vz * state.vz;
  const pe = Math.max(0, cfg.magnetMassKg * 9.80665 * (state.z - DROP_Z_MIN));
  const uMag = 0.5 * Lc * state.current * state.current;
  const joule = state.jouleHeatJ;
  const padE = state.padImpactJ;
  const eRef = Math.max(1e-4, ke + pe + uMag + joule + padE, state.initialTotalEnergyJ);

  const items: { label: string; valJ: number; color: string }[] = [
    { label: 'Grav. PE', valJ: pe, color: '#38bdf8' },
    { label: 'Kinetic KE', valJ: ke, color: '#34d399' },
    { label: 'Coil ½LI²', valJ: uMag, color: '#a78bfa' },
    { label: 'Joule ∫I²Rdt', valJ: joule, color: '#f59e0b' },
  ];

  const colW = (rw - 24) / items.length;
  const maxBarH = Math.max(60, barAreaH - 36);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const bx = rx + i * (colW + 8);
    const frac = Math.max(0, Math.min(1, it.valJ / eRef));
    const bh = frac * maxBarH;
    const by = barTop + maxBarH - bh;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
    ctx.fillRect(bx, barTop, colW, maxBarH);
    ctx.fillStyle = it.color;
    ctx.fillRect(bx, by, colW, bh);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.strokeRect(bx, barTop, colW, maxBarH);

    ctx.font = `600 9.5px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(`${(it.valJ * 1e3).toFixed(1)}`, bx + colW / 2, by - 5);
    ctx.fillStyle = '#94a3b8';
    ctx.font = `500 9.5px ${FONT_SANS}`;
    ctx.fillText(it.label, bx + colW / 2, barTop + maxBarH + 15);
  }
  ctx.fillStyle = '#64748b';
  ctx.font = `9.5px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText('Units: mJ', rx + rw, barTop - 12);
}

// ============================================================================
// 2. ROTATING AC / SPLIT-RING DC GENERATOR RENDERER
// ============================================================================

export function drawGeneratorCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cfg: GeneratorConfig,
  angleRad: number,
) {
  ctx.fillStyle = '#060911';
  ctx.fillRect(0, 0, width, height);

  const snap = sampleGenerator(cfg, angleRad);
  const splitX = Math.floor(width * 0.54);
  const cx = splitX * 0.5;
  const cy = height * 0.47;
  const poleW = 36;
  const poleH = 190;
  const gapHalf = Math.min(145, splitX * 0.36);

  // N and S stator poles
  ctx.fillStyle = '#be123c';
  ctx.fillRect(cx - gapHalf - poleW, cy - poleH / 2, poleW, poleH);
  ctx.strokeStyle = '#fda4af';
  ctx.strokeRect(cx - gapHalf - poleW, cy - poleH / 2, poleW, poleH);

  ctx.fillStyle = '#0369a1';
  ctx.fillRect(cx + gapHalf, cy - poleH / 2, poleW, poleH);
  ctx.strokeStyle = '#7dd3fc';
  ctx.strokeRect(cx + gapHalf, cy - poleH / 2, poleW, poleH);

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 16px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.fillText('N', cx - gapHalf - poleW / 2, cy + 6);
  ctx.fillText('S', cx + gapHalf + poleW / 2, cy + 6);

  // Uniform B-field horizontal lines (N -> S along +x)
  for (let row = -3; row <= 3; row++) {
    const y = cy + row * 24;
    drawArrow(
      ctx,
      cx - gapHalf + 8,
      y,
      cx + gapHalf - 8,
      y,
      'rgba(56, 189, 248, 0.25)',
      5,
      1.2,
    );
  }

  // Rotating armature loop cross-section / 3D perspective
  // θ = 0 means coil normal n̂ points along +x (parallel to B -> max flux, ZERO EMF!)
  // Coil plane sits perpendicular to n̂ = (cos θ, sin θ), so coil edge vector is (-sin θ, cos θ)
  const theta = snap.angleRad;
  const armR = Math.min(92, gapHalf - 24);
  const ex = -Math.sin(theta) * armR;
  const ey = Math.cos(theta) * armR * 0.72;
  const depthOffset = 22;

  const p1x = cx - ex - depthOffset;
  const p1y = cy - ey - depthOffset * 0.55;
  const p2x = cx + ex - depthOffset;
  const p2y = cy + ey - depthOffset * 0.55;
  const p3x = cx + ex + depthOffset;
  const p3y = cy + ey + depthOffset * 0.55;
  const p4x = cx - ex + depthOffset;
  const p4y = cy - ey + depthOffset * 0.55;

  // Shaded flux area projected onto B
  ctx.fillStyle = `rgba(167, 139, 250, ${0.08 + 0.22 * Math.abs(Math.cos(theta))})`;
  ctx.beginPath();
  ctx.moveTo(p1x, p1y);
  ctx.lineTo(p2x, p2y);
  ctx.lineTo(p3x, p3y);
  ctx.lineTo(p4x, p4y);
  ctx.closePath();
  ctx.fill();

  // Coil frame colored by instantaneous current intensity
  const iNorm = Math.min(1, Math.abs(snap.rawCoilEmfV) / Math.max(0.5, snap.peakEmfV));
  ctx.strokeStyle = `rgb(${Math.round(148 + 103 * iNorm)}, ${Math.round(163 + 28 * iNorm)}, ${Math.round(184 - 148 * iNorm)})`;
  ctx.lineWidth = 3.2;
  ctx.stroke();

  // Normal vector n̂
  const nx = Math.cos(theta) * 52;
  const ny = Math.sin(theta) * 52 * 0.72;
  drawArrow(ctx, cx, cy, cx + nx, cy + ny, '#34d399', 6, 2);
  ctx.fillStyle = '#34d399';
  ctx.font = `600 10px ${FONT_MONO}`;
  ctx.fillText('n̂', cx + nx + (nx >= 0 ? 10 : -10), cy + ny);

  // Commutator / Slip-ring indicator at bottom of left panel
  const ringY = height - 66;
  ctx.fillStyle = '#0b101d';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 1;
  ctx.fillRect(cx - 128, ringY - 22, 256, 48);
  ctx.strokeRect(cx - 128, ringY - 22, 256, 48);

  if (cfg.outputMode === 'ac-slip') {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx - 78, ringY + 2, 13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(cx - 44, ringY + 2, 13, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    // Split-ring commutator halves rotating with θ
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(cx - 61, ringY + 2, 14, theta + 0.22, theta + Math.PI - 0.22);
    ctx.stroke();
    ctx.strokeStyle = '#fb7185';
    ctx.beginPath();
    ctx.arc(cx - 61, ringY + 2, 14, theta + Math.PI + 0.22, theta + Math.PI * 2 - 0.22);
    ctx.stroke();
  }
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 10.5px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    cfg.outputMode === 'ac-slip' ? 'AC Slip Rings (Sinusoidal)' : 'Split-Ring Commutator (|sin ωt| DC)',
    cx - 22,
    ringY - 2,
  );
  ctx.fillStyle = '#94a3b8';
  ctx.font = `10px ${FONT_MONO}`;
  ctx.fillText(`θ = ${(((theta * 180) / Math.PI) % 360).toFixed(0)}° · τ = ${snap.counterTorqueNm.toFixed(3)} N·m`, cx - 22, ringY + 14);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.fillText('Rotating Armature in Uniform B Field', 18, 24);

  // Divider
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.beginPath();
  ctx.moveTo(splitX, 14);
  ctx.lineTo(splitX, height - 14);
  ctx.stroke();

  // ---------------- Right 46%: Phase Portrait of Φ(θ) vs. V_out(θ) over 1 Full Cycle ----------------
  const padL = splitX + 46;
  const padR = 22;
  const padT = 52;
  const padB = 46;
  const pW = Math.max(80, width - padL - padR);
  const pH = Math.max(80, height - padT - padB);
  const midY = padT + pH * 0.5;

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, midY);
  ctx.lineTo(padL + pW, midY);
  ctx.stroke();

  for (let deg = 0; deg <= 360; deg += 90) {
    const x = padL + (deg / 360) * pW;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + pH);
    ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.font = `10px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.fillText(`${deg}°`, x, padT + pH + 16);
  }

  // Normalized Flux cos(θ) in violet
  const amp = pH * 0.42;
  ctx.strokeStyle = '#a78bfa';
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 180; i++) {
    const a = (i / 180) * Math.PI * 2;
    const x = padL + (i / 180) * pW;
    const y = midY - Math.cos(a) * amp;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Normalized Output Voltage sin(θ) or |sin(θ)| in coral/emerald
  ctx.strokeStyle = cfg.outputMode === 'ac-slip' ? '#fb7185' : '#34d399';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let i = 0; i <= 180; i++) {
    const a = (i / 180) * Math.PI * 2;
    const s = cfg.outputMode === 'ac-slip' ? Math.sin(a) : Math.abs(Math.sin(a));
    const x = padL + (i / 180) * pW;
    const y = midY - s * amp;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Current rotor angle cursor
  const phaseMod = ((theta % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const curX = padL + (phaseMod / (Math.PI * 2)) * pW;
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(curX, padT);
  ctx.lineTo(curX, padT + pH);
  ctx.stroke();

  ctx.fillStyle = '#a78bfa';
  ctx.beginPath();
  ctx.arc(curX, midY - Math.cos(phaseMod) * amp, 4.5, 0, Math.PI * 2);
  ctx.fill();

  const curVNorm = cfg.outputMode === 'ac-slip' ? Math.sin(phaseMod) : Math.abs(Math.sin(phaseMod));
  ctx.fillStyle = cfg.outputMode === 'ac-slip' ? '#fb7185' : '#34d399';
  ctx.beginPath();
  ctx.arc(curX, midY - curVNorm * amp, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText('90° Phase Quadrature: Flux NΦ(θ) vs. Terminal Voltage V(θ)', padL - 22, 24);
  ctx.font = `10px ${FONT_MONO}`;
  ctx.fillStyle = '#a78bfa';
  ctx.fillText('--- Flux NΦ = NBA cos θ', padL - 22, 41);
  ctx.fillStyle = cfg.outputMode === 'ac-slip' ? '#fb7185' : '#34d399';
  ctx.fillText(
    cfg.outputMode === 'ac-slip' ? '─── V_out = NBAω sin θ' : '─── V_out = |NBAω sin θ|',
    padL + 138,
    41,
  );
}

// ============================================================================
// 3. DRIVEN SERIES RLC CIRCUIT, ROTATING PHASORS & RESONANCE BODE PLOT
// ============================================================================

export function drawRlcCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: RlcState,
  cfg: RlcConfig,
) {
  ctx.fillStyle = '#060911';
  ctx.fillRect(0, 0, width, height);

  const steady = computeRlcSteadyMetrics(cfg);
  const inst = rlcInstantVoltages(state, cfg);
  const splitX = Math.floor(width * 0.52);

  // ---------------- Left Top: Live Animated RLC Schematic ----------------
  const loopTop = 44;
  const loopBot = 188;
  const loopL = 38;
  const loopR = splitX - 28;
  const loopMidX = (loopL + loopR) / 2;

  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2.2;
  ctx.strokeRect(loopL, loopTop, loopR - loopL, loopBot - loopTop);

  // AC Voltage Source on left branch
  const srcY = (loopTop + loopBot) / 2;
  ctx.fillStyle = '#060911';
  ctx.beginPath();
  ctx.arc(loopL, srcY, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 1.8;
  ctx.stroke();
  // Sine glyph inside AC source
  ctx.beginPath();
  for (let i = -9; i <= 9; i++) {
    const sx = loopL + i;
    const sy = srcY - Math.sin((i / 9) * Math.PI) * 5.5;
    if (i === -9) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.stroke();

  // Resistor R on top branch (glows amber with I²R)
  const rHalf = 34;
  ctx.fillStyle = '#060911';
  ctx.fillRect(loopMidX - rHalf, loopTop - 10, rHalf * 2, 20);
  const pFrac = Math.min(1, Math.abs(inst.vR * state.current) / Math.max(0.5, steady.averagePowerW * 2));
  ctx.strokeStyle = `rgb(245, ${Math.round(158 + 50 * pFrac)}, 11)`;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(loopMidX - rHalf, loopTop);
  const zigs = 6;
  for (let k = 0; k < zigs; k++) {
    const x1 = loopMidX - rHalf + ((k + 0.25) / zigs) * rHalf * 2;
    const x2 = loopMidX - rHalf + ((k + 0.75) / zigs) * rHalf * 2;
    ctx.lineTo(x1, loopTop - 7);
    ctx.lineTo(x2, loopTop + 7);
  }
  ctx.lineTo(loopMidX + rHalf, loopTop);
  ctx.stroke();

  ctx.font = `600 10px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f59e0b';
  ctx.fillText(`R=${cfg.resistanceOhm}Ω (${inst.vR.toFixed(1)}V)`, loopMidX, loopTop - 14);

  // Inductor L on right branch (violet loops + magnetic glow ∝ |I|)
  const lY0 = srcY - 30;
  const lY1 = srcY + 30;
  ctx.fillStyle = '#060911';
  ctx.fillRect(loopR - 14, lY0, 28, lY1 - lY0);
  const iGlow = Math.min(1, Math.abs(state.current) / Math.max(0.08, steady.steadyPeakCurrentA));
  if (iGlow > 0.05) {
    ctx.fillStyle = `rgba(167, 139, 250, ${0.24 * iGlow})`;
    ctx.beginPath();
    ctx.ellipse(loopR, srcY, 18, 34, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#a78bfa';
  ctx.lineWidth = 2.2;
  const nCoils = 4;
  for (let k = 0; k < nCoils; k++) {
    const cyCoil = lY0 + ((k + 0.5) / nCoils) * (lY1 - lY0);
    ctx.beginPath();
    ctx.arc(loopR, cyCoil, (lY1 - lY0) / (2 * nCoils), -Math.PI / 2, Math.PI / 2);
    ctx.stroke();
  }
  ctx.fillStyle = '#a78bfa';
  ctx.textAlign = 'right';
  ctx.fillText(`V_L=${inst.vL.toFixed(1)}V`, loopR - 14, srcY + 4);

  // Capacitor C on bottom branch (plates + cyan/rose E-field ∝ V_C)
  ctx.fillStyle = '#060911';
  ctx.fillRect(loopMidX - 10, loopBot - 16, 20, 32);
  const vcGlow = Math.min(1, Math.abs(inst.vC) / Math.max(2, steady.steadyPeakVC));
  if (vcGlow > 0.04) {
    ctx.fillStyle = inst.vC >= 0 ? `rgba(56, 189, 248, ${0.35 * vcGlow})` : `rgba(251, 113, 133, ${0.35 * vcGlow})`;
    ctx.fillRect(loopMidX - 7, loopBot - 13, 14, 26);
  }
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(loopMidX - 8, loopBot - 14);
  ctx.lineTo(loopMidX - 8, loopBot + 14);
  ctx.moveTo(loopMidX + 8, loopBot - 14);
  ctx.lineTo(loopMidX + 8, loopBot + 14);
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(`C=${cfg.capacitanceUf}µF (V_C=${inst.vC.toFixed(1)}V)`, loopMidX, loopBot + 27);

  // Current direction arrow on top wire
  if (Math.abs(state.current) > 1e-3) {
    const dir = state.current >= 0 ? 1 : -1;
    drawArrow(ctx, loopL + 30 - dir * 12, loopTop, loopL + 30 + dir * 12, loopTop, '#34d399', 5.5, 2);
  }

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText('Driven Series RLC Loop & Rotating Phasor Diagram', 16, 22);

  // ---------------- Left Bottom: Rotating Voltage Phasors (V_R, V_L, V_C, V_s) ----------------
  const phCx = splitX * 0.5;
  const phCy = Math.floor((226 + height - 16) * 0.5);
  const phR = Math.min(108, (height - 252) * 0.46, splitX * 0.36);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(phCx, phCy, phR, 0, Math.PI * 2);
  ctx.moveTo(phCx - phR - 8, phCy);
  ctx.lineTo(phCx + phR + 8, phCy);
  ctx.moveTo(phCx, phCy - phR - 8);
  ctx.lineTo(phCx, phCy + phR + 8);
  ctx.stroke();

  const maxPhasorV = Math.max(
    cfg.sourcePeakV,
    steady.steadyPeakVR,
    steady.steadyPeakVL,
    steady.steadyPeakVC,
    1,
  );
  const vScale = (phR * 0.92) / maxPhasorV;
  // Steady-state current angle θ_I = θ_V − φ (since I(t) = I_peak sin(θ_V − φ)), θ_V = ∫ ω dt
  const thetaV = state.phase;
  const thetaI = thetaV - steady.phaseRad;

  const drawPhasor = (mag: number, angle: number, color: string, label: string) => {
    const len = mag * vScale;
    if (len < 2) return;
    // Canvas y points down; standard math counter-clockwise phasor has y_screen = cy − len·sin(angle)
    const x2 = phCx + Math.cos(angle) * len;
    const y2 = phCy - Math.sin(angle) * len;
    drawArrow(ctx, phCx, phCy, x2, y2, color, 5.5, 2.1);
    ctx.fillStyle = color;
    ctx.font = `600 9.5px ${FONT_MONO}`;
    ctx.textAlign = Math.cos(angle) >= 0 ? 'left' : 'right';
    ctx.fillText(label, x2 + (Math.cos(angle) >= 0 ? 5 : -5), y2 + 3);
  };

  drawPhasor(steady.steadyPeakVR, thetaI, '#f59e0b', 'V_R');
  drawPhasor(steady.steadyPeakVL, thetaI + Math.PI / 2, '#a78bfa', 'V_L');
  drawPhasor(steady.steadyPeakVC, thetaI - Math.PI / 2, '#38bdf8', 'V_C');
  drawPhasor(cfg.sourcePeakV, thetaV, '#fb7185', 'V_s');

  ctx.fillStyle = '#94a3b8';
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    `Phase φ = ${steady.phaseDeg >= 0 ? '+' : ''}${steady.phaseDeg.toFixed(1)}° (${
      Math.abs(steady.phaseDeg) < 2 ? 'RESONANCE' : steady.phaseDeg > 0 ? 'Inductive' : 'Capacitive'
    })`,
    phCx,
    height - 12,
  );

  // Divider
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.beginPath();
  ctx.moveTo(splitX, 14);
  ctx.lineTo(splitX, height - 14);
  ctx.stroke();

  // ---------------- Right 48%: Resonance Curve I_peak(f) & Phase φ(f) ----------------
  const padL = splitX + 48;
  const padR = 26;
  const topPlotT = 48;
  const topPlotH = Math.floor((height - 130) * 0.58);
  const botPlotT = topPlotT + topPlotH + 38;
  const botPlotH = height - botPlotT - 38;
  const pW = Math.max(80, width - padL - padR);

  const fMin = 50;
  const fMax = 1000;
  const mapF = (f: number) => padL + ((f - fMin) / (fMax - fMin)) * pW;
  const iResPeak = cfg.sourcePeakV / Math.max(0.5, cfg.resistanceOhm);

  // Top Plot: Current Amplitude Response I_peak(f)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.strokeRect(padL, topPlotT, pW, topPlotH);

  // −3 dB bandwidth band around f₀ if visible
  if (steady.resonantFreqHz >= fMin && steady.resonantFreqHz <= fMax) {
    const fLo = Math.max(fMin, steady.resonantFreqHz - 0.5 * steady.bandwidthHz);
    const fHi = Math.min(fMax, steady.resonantFreqHz + 0.5 * steady.bandwidthHz);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.09)';
    ctx.fillRect(mapF(fLo), topPlotT, Math.max(2, mapF(fHi) - mapF(fLo)), topPlotH);

    const xRes = mapF(steady.resonantFreqHz);
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.5)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(xRes, topPlotT);
    ctx.lineTo(xRes, botPlotT + botPlotH);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 2.3;
  ctx.beginPath();
  for (let i = 0; i <= 180; i++) {
    const f = fMin + (i / 180) * (fMax - fMin);
    const m = computeRlcSteadyMetrics(cfg, f);
    const x = mapF(f);
    const y = topPlotT + topPlotH - (m.steadyPeakCurrentA / (iResPeak * 1.08)) * topPlotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Active driving frequency marker on I_peak(f)
  const curFX = mapF(Math.max(fMin, Math.min(fMax, cfg.frequencyHz)));
  const curIY =
    topPlotT + topPlotH - (steady.steadyPeakCurrentA / (iResPeak * 1.08)) * topPlotH;
  ctx.fillStyle = '#fde047';
  ctx.beginPath();
  ctx.arc(curFX, curIY, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    `Resonance Curve I_peak(f)  [f₀ = ${steady.resonantFreqHz.toFixed(1)} Hz · Q = ${steady.qualityFactor.toFixed(2)}]`,
    padL - 28,
    24,
  );
  ctx.fillStyle = '#64748b';
  ctx.font = `9.5px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText(`${iResPeak.toFixed(2)}A`, padL - 6, topPlotT + 8);
  ctx.fillText('0', padL - 6, topPlotT + topPlotH);

  // Bottom Plot: Phase Angle φ(f) ∈ [−90°, +90°]
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.strokeRect(padL, botPlotT, pW, botPlotH);
  const phZeroY = botPlotT + botPlotH * 0.5;
  ctx.beginPath();
  ctx.moveTo(padL, phZeroY);
  ctx.lineTo(padL + pW, phZeroY);
  ctx.stroke();

  ctx.strokeStyle = '#fb7185';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 180; i++) {
    const f = fMin + (i / 180) * (fMax - fMin);
    const m = computeRlcSteadyMetrics(cfg, f);
    const x = mapF(f);
    const y = phZeroY - (m.phaseDeg / 95) * (botPlotH * 0.5);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  const curPhY = phZeroY - (steady.phaseDeg / 95) * (botPlotH * 0.5);
  ctx.fillStyle = '#fde047';
  ctx.beginPath();
  ctx.arc(curFX, curPhY, 4.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#94a3b8';
  ctx.font = `10px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText('Impedance Phase φ(f) = arctan((X_L − X_C)/R)', padL, botPlotT - 8);
  ctx.fillStyle = '#64748b';
  ctx.font = `9.5px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText('+90°', padL - 6, botPlotT + 8);
  ctx.fillText('0°', padL - 6, phZeroY + 3);
  ctx.fillText('−90°', padL - 6, botPlotT + botPlotH);

  ctx.textAlign = 'center';
  for (const fv of [100, 250, 500, 750, 1000]) {
    ctx.fillText(`${fv}`, mapF(fv), botPlotT + botPlotH + 14);
  }
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 10px ${FONT_SANS}`;
  ctx.fillText('Driving Frequency f (Hz)', padL + pW * 0.5, height - 8);
}

export function drawFaradayLab(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scenario: FaradayScenario,
  dropState: MagnetDropState,
  dropCfg: MagnetDropConfig,
  genCfg: GeneratorConfig,
  genAngleRad: number,
  rlcState: RlcState,
  rlcCfg: RlcConfig,
) {
  if (scenario === 'drop') {
    drawMagnetDropCanvas(ctx, width, height, dropState, dropCfg);
  } else if (scenario === 'generator') {
    drawGeneratorCanvas(ctx, width, height, genCfg, genAngleRad);
  } else {
    drawRlcCanvas(ctx, width, height, rlcState, rlcCfg);
  }
}
