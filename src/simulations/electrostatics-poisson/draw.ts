import {
  DOMAIN_HALF_X,
  DOMAIN_HALF_Y,
  GRID_NX,
  GRID_NY,
  IMAGE_WALL_X,
  indexToWorld,
  sampleFieldAt,
  type CapacitorConfig,
  type ElectrostaticsScenario,
  type ImageChargeConfig,
  type PointCharge2D,
  type PoissonGrid,
  type ShieldingConfig,
  type TestProbeParticle,
} from './physics';

const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
const FONT_SANS = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';

// Reusable offscreen 121×81 canvas for zero-allocation 60fps potential heatmap rendering
let offCanvas: HTMLCanvasElement | null = null;
let offImgData: ImageData | null = null;

function ensureOffscreen(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; img: ImageData } | null {
  if (typeof document === 'undefined') return null;
  if (!offCanvas) {
    offCanvas = document.createElement('canvas');
    offCanvas.width = GRID_NX;
    offCanvas.height = GRID_NY;
  }
  const octx = offCanvas.getContext('2d');
  if (!octx) return null;
  if (!offImgData) {
    offImgData = octx.createImageData(GRID_NX, GRID_NY);
  }
  return { canvas: offCanvas, ctx: octx, img: offImgData };
}

export function electroViewport(width: number, height: number) {
  const padX = 36;
  const padTop = 38;
  const padBot = 30;
  const availW = Math.max(100, width - 2 * padX);
  const availH = Math.max(100, height - padTop - padBot);
  const aspect = DOMAIN_HALF_X / DOMAIN_HALF_Y; // 1.5
  let plotW = availW;
  let plotH = plotW / aspect;
  if (plotH > availH) {
    plotH = availH;
    plotW = plotH * aspect;
  }
  const left = (width - plotW) * 0.5;
  const top = padTop + (availH - plotH) * 0.5;
  const toPx = (x: number) => left + ((x + DOMAIN_HALF_X) / (2 * DOMAIN_HALF_X)) * plotW;
  const toPy = (y: number) => top + plotH - ((y + DOMAIN_HALF_Y) / (2 * DOMAIN_HALF_Y)) * plotH;
  const fromPx = (px: number) => ((px - left) / plotW) * (2 * DOMAIN_HALF_X) - DOMAIN_HALF_X;
  const fromPy = (py: number) => ((top + plotH - py) / plotH) * (2 * DOMAIN_HALF_Y) - DOMAIN_HALF_Y;
  return { left, top, plotW, plotH, toPx, toPy, fromPx, fromPy };
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ang: number,
  size: number,
  color: string,
) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x + Math.cos(ang) * size * 0.6, y + Math.sin(ang) * size * 0.6);
  ctx.lineTo(x - size * Math.cos(ang - 0.48), y - size * Math.sin(ang - 0.48));
  ctx.lineTo(x - size * Math.cos(ang + 0.48), y - size * Math.sin(ang + 0.48));
  ctx.closePath();
  ctx.fill();
}

/**
 * Marching-squares isoline contour segment renderer for potential level `isoV`.
 */
function drawEquipotentialContour(
  ctx: CanvasRenderingContext2D,
  grid: PoissonGrid,
  isoV: number,
  toPx: (x: number) => number,
  toPy: (y: number) => number,
) {
  const { nx, ny, v } = grid;
  ctx.beginPath();
  for (let j = 0; j < ny - 1; j++) {
    const w0 = indexToWorld(0, j);
    const w1 = indexToWorld(0, j + 1);
    const y0 = w0.y;
    const y1 = w1.y;

    for (let i = 0; i < nx - 1; i++) {
      const idx00 = j * nx + i;
      const v00 = v[idx00] - isoV;
      const v10 = v[idx00 + 1] - isoV;
      const v11 = v[idx00 + nx + 1] - isoV;
      const v01 = v[idx00 + nx] - isoV;

      let mask = 0;
      if (v00 >= 0) mask |= 1;
      if (v10 >= 0) mask |= 2;
      if (v11 >= 0) mask |= 4;
      if (v01 >= 0) mask |= 8;
      if (mask === 0 || mask === 15) continue;

      const x0 = -DOMAIN_HALF_X + i * grid.h;
      const x1 = x0 + grid.h;

      const interp = (a: number, b: number) => {
        const d = a - b;
        return Math.abs(d) < 1e-12 ? 0.5 : a / d;
      };

      // Edge midpoints: 0=bottom(00-10), 1=right(10-11), 2=top(01-11), 3=left(00-01)
      const edgePt = (edge: number): [number, number] => {
        if (edge === 0) {
          const t = interp(v00, v10);
          return [toPx(x0 + t * grid.h), toPy(y0)];
        }
        if (edge === 1) {
          const t = interp(v10, v11);
          return [toPx(x1), toPy(y0 + t * grid.h)];
        }
        if (edge === 2) {
          const t = interp(v01, v11);
          return [toPx(x0 + t * grid.h), toPy(y1)];
        }
        const t = interp(v00, v01);
        return [toPx(x0), toPy(y0 + t * grid.h)];
      };

      const seg = (eA: number, eB: number) => {
        const [ax, ay] = edgePt(eA);
        const [bx, by] = edgePt(eB);
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      };

      switch (mask) {
        case 1:
        case 14:
          seg(3, 0);
          break;
        case 2:
        case 13:
          seg(0, 1);
          break;
        case 3:
        case 12:
          seg(3, 1);
          break;
        case 4:
        case 11:
          seg(1, 2);
          break;
        case 5:
          seg(3, 2);
          seg(0, 1);
          break;
        case 6:
        case 9:
          seg(0, 2);
          break;
        case 7:
        case 8:
          seg(3, 2);
          break;
        case 10:
          seg(3, 0);
          seg(1, 2);
          break;
      }
    }
  }
  ctx.stroke();
}

function traceStreamline(
  ctx: CanvasRenderingContext2D,
  grid: PoissonGrid,
  startX: number,
  startY: number,
  sign: 1 | -1,
  toPx: (x: number) => number,
  toPy: (y: number) => number,
) {
  let x = startX;
  let y = startY;
  const ds = 0.022;
  ctx.beginPath();
  ctx.moveTo(toPx(x), toPy(y));
  let arrowX = 0;
  let arrowY = 0;
  let arrowAng = 0;
  let hasArrow = false;

  for (let step = 0; step < 145; step++) {
    const s1 = sampleFieldAt(grid, x, y);
    if (s1.insideConductor && step > 2) break;
    const m1 = Math.hypot(s1.ex, s1.ey);
    if (m1 < 0.08) break;
    const dx1 = sign * (s1.ex / m1);
    const dy1 = sign * (s1.ey / m1);

    // RK2 midpoint streamline step
    const s2 = sampleFieldAt(grid, x + 0.5 * ds * dx1, y + 0.5 * ds * dy1);
    const m2 = Math.hypot(s2.ex, s2.ey);
    if (m2 < 0.08) break;
    const ux = sign * (s2.ex / m2);
    const uy = sign * (s2.ey / m2);

    const nx = x + ds * ux;
    const ny = y + ds * uy;
    if (Math.abs(nx) > DOMAIN_HALF_X - 0.02 || Math.abs(ny) > DOMAIN_HALF_Y - 0.02) break;

    const px = toPx(nx);
    const py = toPy(ny);
    ctx.lineTo(px, py);

    if (step === 18) {
      arrowX = px;
      arrowY = py;
      // Forward E-field tangent in screen coordinates (note screen y is inverted!)
      arrowAng = Math.atan2(-sign * uy, sign * ux);
      hasArrow = true;
    }

    x = nx;
    y = ny;
  }
  ctx.stroke();

  if (hasArrow) {
    drawArrowHead(ctx, arrowX, arrowY, arrowAng, 5.2, 'rgba(226, 232, 240, 0.72)');
  }
}

export function drawElectrostaticsCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  grid: PoissonGrid,
  scenario: ElectrostaticsScenario,
  charges: PointCharge2D[],
  capCfg: CapacitorConfig,
  imgCfg: ImageChargeConfig,
  shCfg: ShieldingConfig,
  probe: TestProbeParticle | null,
  opts: { showEquipotentials: boolean; showFieldLines: boolean; showVectors: boolean },
) {
  ctx.fillStyle = '#060911';
  ctx.fillRect(0, 0, width, height);

  const vp = electroViewport(width, height);
  const { left, top, plotW, plotH, toPx, toPy } = vp;

  // 1. Potential Heatmap via 121×81 offscreen buffer
  const off = ensureOffscreen();
  const vScale = scenario === 'shielding' && shCfg.submode === 'lightning-rod' ? 24 : 14;
  if (off) {
    const data = off.img.data;
    for (let j = 0; j < GRID_NY; j++) {
      // Canvas row 0 is top (y = +DOMAIN_HALF_Y => grid row GRID_NY - 1 - j)
      const gj = GRID_NY - 1 - j;
      for (let i = 0; i < GRID_NX; i++) {
        const gIdx = gj * GRID_NX + i;
        const pIdx = (j * GRID_NX + i) * 4;

        // Interior conductor styling (exclude outer domain perimeter!)
        const isInteriorConductor =
          grid.fixed[gIdx] === 1 &&
          ((scenario === 'image-charge' && i <= 36) ||
            (scenario !== 'image-charge' && i > 0 && i < GRID_NX - 1 && gj > 0 && gj < GRID_NY - 1));

        if (isInteriorConductor) {
          const vc = grid.v[gIdx];
          if (vc > 0.5) {
            data[pIdx] = 225;
            data[pIdx + 1] = 65;
            data[pIdx + 2] = 95;
          } else if (vc < -0.5) {
            data[pIdx] = 38;
            data[pIdx + 1] = 148;
            data[pIdx + 2] = 225;
          } else {
            data[pIdx] = 51;
            data[pIdx + 1] = 65;
            data[pIdx + 2] = 85;
          }
          data[pIdx + 3] = 255;
          continue;
        }

        const u = Math.tanh(grid.v[gIdx] / vScale); // in (−1, +1)
        if (u >= 0) {
          // Deep #070b14 -> warm coral/amber
          data[pIdx] = Math.round(7 + 235 * u);
          data[pIdx + 1] = Math.round(11 + 88 * u * u);
          data[pIdx + 2] = Math.round(20 + 95 * u * (1 - 0.5 * u));
        } else {
          // Deep #070b14 -> cool sky/cyan
          const m = -u;
          data[pIdx] = Math.round(7 + 35 * m * m);
          data[pIdx + 1] = Math.round(11 + 165 * m);
          data[pIdx + 2] = Math.round(20 + 225 * m);
        }
        data[pIdx + 3] = 255;
      }
    }
    off.ctx.putImageData(off.img, 0, 0);
    // Each buffer pixel is one grid node, so it must be centred on toPx(x_i): extend the image
    // half a cell past every domain edge and clip the overhang to the plot
    const cellW = plotW / (GRID_NX - 1);
    const cellH = plotH / (GRID_NY - 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, plotW, plotH);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off.canvas, left - 0.5 * cellW, top - 0.5 * cellH, plotW + cellW, plotH + cellH);
    ctx.restore();
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, plotW, plotH);
  ctx.clip();

  // Dielectric slab overlay in 'capacitor' scenario
  if (scenario === 'capacitor' && capCfg.dielectricEpsR > 1.01 && capCfg.slabInsertion > 0.01) {
    const halfLen = 0.5 * capCfg.plateLengthM;
    const halfGap = 0.5 * capCfg.plateGapM;
    const xSlabL = halfLen - capCfg.slabInsertion * capCfg.plateLengthM;
    const pxL = toPx(xSlabL);
    const pxR = toPx(halfLen);
    const pyT = toPy(halfGap);
    const pyB = toPy(-halfGap);

    ctx.fillStyle = 'rgba(167, 139, 250, 0.20)';
    ctx.fillRect(pxL, pyT, pxR - pxL, pyB - pyT);
    ctx.strokeStyle = 'rgba(196, 181, 253, 0.75)';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(pxL, pyT, pxR - pxL, pyB - pyT);
    ctx.setLineDash([]);

    ctx.fillStyle = '#ddd6fe';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    if (pxR - pxL > 56) {
      ctx.fillText(`ε_r = ${capCfg.dielectricEpsR.toFixed(1)}`, (pxL + pxR) * 0.5, (pyT + pyB) * 0.5 + 4);
    }
  }

  // 2. Equipotential Contours (Marching Squares)
  if (opts.showEquipotentials) {
    const levels =
      scenario === 'shielding' && shCfg.submode === 'lightning-rod'
        ? [4, 8, 12, 16, 20, 24, 28, 32, 36]
        : [-24, -16, -10, -6, -3, -1.2, 1.2, 3, 6, 10, 16, 24];

    ctx.lineWidth = 1.05;
    for (const lv of levels) {
      ctx.strokeStyle =
        lv > 0 ? 'rgba(253, 164, 175, 0.36)' : 'rgba(125, 211, 252, 0.36)';
      drawEquipotentialContour(ctx, grid, lv, toPx, toPy);
    }

    // V = 0 neutral symmetry / ground contour
    if (scenario !== 'capacitor' || Math.abs(capCfg.voltageDiffV) > 0) {
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.45)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.2;
      drawEquipotentialContour(ctx, grid, 0, toPx, toPy);
      ctx.setLineDash([]);
    }
  }

  // 3. Electric Field Vector Lattice
  if (opts.showVectors) {
    for (let j = 4; j < GRID_NY - 4; j += 5) {
      for (let i = 4; i < GRID_NX - 4; i += 5) {
        const idx = j * GRID_NX + i;
        if (grid.fixed[idx]) continue;
        const ex = grid.ex[idx];
        const ey = grid.ey[idx];
        const mag = Math.hypot(ex, ey);
        if (mag < 0.25) continue;

        const { x, y } = indexToWorld(i, j);
        const px = toPx(x);
        const py = toPy(y);
        const alpha = Math.min(0.65, 0.14 + 0.5 * Math.tanh(mag / 35));
        const len = Math.min(13, 5 + 7 * Math.tanh(mag / 30));
        const ang = Math.atan2(-ey, ex);

        const x2 = px + Math.cos(ang) * len * 0.5;
        const y2 = py + Math.sin(ang) * len * 0.5;
        const x1 = px - Math.cos(ang) * len * 0.5;
        const y1 = py - Math.sin(ang) * len * 0.5;

        ctx.strokeStyle = `rgba(226, 232, 240, ${alpha})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        drawArrowHead(ctx, x2, y2, ang, 3.6, `rgba(226, 232, 240, ${alpha})`);
      }
    }
  }

  // 4. Continuous Electric Field Streamlines
  if (opts.showFieldLines) {
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.52)';
    ctx.lineWidth = 1.3;

    if (scenario === 'charges') {
      const hasPos = charges.some((c) => c.qNcPerM > 0);
      for (const c of charges) {
        if (hasPos && c.qNcPerM < 0) continue;
        const dir: 1 | -1 = c.qNcPerM >= 0 ? 1 : -1;
        const nRays = Math.max(8, Math.round(Math.abs(c.qNcPerM) * 8));
        for (let k = 0; k < nRays; k++) {
          const a = (k / nRays) * Math.PI * 2 + 0.18;
          traceStreamline(ctx, grid, c.x + 0.065 * Math.cos(a), c.y + 0.065 * Math.sin(a), dir, toPx, toPy);
        }
      }
    } else if (scenario === 'image-charge') {
      const nRays = 16;
      for (let k = 0; k < nRays; k++) {
        const a = (k / nRays) * Math.PI * 2 + 0.12;
        traceStreamline(
          ctx,
          grid,
          imgCfg.chargeX + 0.065 * Math.cos(a),
          imgCfg.chargeY + 0.065 * Math.sin(a),
          1,
          toPx,
          toPy,
        );
      }
    } else if (scenario === 'capacitor') {
      const halfLen = 0.5 * capCfg.plateLengthM;
      const halfGap = 0.5 * capCfg.plateGapM;
      const nSeeds = 13;
      for (let k = 0; k < nSeeds; k++) {
        const sx = -halfLen + ((k + 0.5) / nSeeds) * capCfg.plateLengthM;
        traceStreamline(ctx, grid, sx, halfGap - 0.04, 1, toPx, toPy);
      }
      // Outer fringing seeds at plate tips
      traceStreamline(ctx, grid, -halfLen - 0.03, halfGap, 1, toPx, toPy);
      traceStreamline(ctx, grid, halfLen + 0.03, halfGap, 1, toPx, toPy);
    } else {
      if (shCfg.submode === 'lightning-rod') {
        // Trace from the cloud plate down onto the rod and dome: along E when V_cloud > 0
        const dir: 1 | -1 = shCfg.overheadPlateV >= 0 ? 1 : -1;
        for (let k = 0; k < 15; k++) {
          const sx = -1.32 + (k / 14) * 2.64;
          traceStreamline(ctx, grid, sx, DOMAIN_HALF_Y - 0.1, dir, toPx, toPy);
        }
      } else {
        const dir: 1 | -1 = shCfg.extChargeNcPerM >= 0 ? 1 : -1;
        for (let k = 0; k < 16; k++) {
          const a = (k / 16) * Math.PI * 2 + 0.15;
          traceStreamline(
            ctx,
            grid,
            shCfg.extChargeX + 0.065 * Math.cos(a),
            shCfg.extChargeY + 0.065 * Math.sin(a),
            dir,
            toPx,
            toPy,
          );
        }
      }
    }
  }

  // 5. Method-of-Images Wall Surface Charge Glow & Ghost Image Charge
  if (scenario === 'image-charge') {
    const wallPx = toPx(IMAGE_WALL_X);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(wallPx, top);
    ctx.lineTo(wallPx, top + plotH);
    ctx.stroke();

    // Cyan negative induced surface charge glow along x = IMAGE_WALL_X
    const d = Math.max(0.08, imgCfg.chargeX - IMAGE_WALL_X);
    for (let j = 2; j < GRID_NY - 2; j += 2) {
      const { y } = indexToWorld(0, j);
      const dy = y - imgCfg.chargeY;
      const weight = (d * d) / (d * d + dy * dy);
      ctx.fillStyle = `rgba(56, 189, 248, ${0.75 * weight})`;
      ctx.fillRect(wallPx - 5, toPy(y) - 3, 5, 6);
    }

    ctx.fillStyle = '#cbd5e1';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.fillText('Grounded Conductor (V = 0)', left + 10, top + 18);

    if (imgCfg.showGhostImage) {
      const xImg = 2 * IMAGE_WALL_X - imgCfg.chargeX;
      const gx = toPx(xImg);
      const gy = toPy(imgCfg.chargeY);
      ctx.strokeStyle = '#38bdf8';
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(gx, gy, 11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#7dd3fc';
      ctx.font = `700 11px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText('−q (image)', gx, gy - 15);
    }
  }

  // 6. Faraday Cage / Lightning Rod annotations
  if (scenario === 'shielding') {
    if (shCfg.submode === 'lightning-rod') {
      ctx.fillStyle = '#cbd5e1';
      ctx.font = `600 10px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText('Smooth Dome (V=0)', toPx(-0.55), top + plotH - 12);
      ctx.fillStyle = '#fde047';
      ctx.fillText('Sharp Needle Tip (Corona E-Peak!)', toPx(0.55), top + plotH - 12);
    } else {
      ctx.fillStyle = '#34d399';
      ctx.font = `600 10px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText(
        shCfg.submode === 'cage-closed' ? 'Shielded Cavity (E ≈ 0)' : 'Aperture Leakage',
        toPx(-0.35),
        toPy(0) + 4,
      );
    }
  }

  // 7. Test Probe Trajectory & Marker
  if (probe && probe.trail.length >= 2) {
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    for (let i = 0; i < probe.trail.length; i += 2) {
      const px = toPx(probe.trail[i]);
      const py = toPy(probe.trail[i + 1]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    const lastX = toPx(probe.x);
    const lastY = toPy(probe.y);
    ctx.fillStyle = '#fde047';
    ctx.strokeStyle = '#060911';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(lastX, lastY, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // 8. Draggable Point Charge Handles
  const drawChargeHandle = (x: number, y: number, q: number) => {
    const px = toPx(x);
    const py = toPy(y);
    const pos = q >= 0;
    ctx.save();
    ctx.shadowColor = pos ? '#fb7185' : '#38bdf8';
    ctx.shadowBlur = 12;
    ctx.fillStyle = pos ? '#e11d48' : '#0284c7';
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(px, py, 10.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#ffffff';
    ctx.font = `700 12px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.fillText(pos ? '+' : '−', px, py + 4);
  };

  if (scenario === 'charges') {
    for (const c of charges) drawChargeHandle(c.x, c.y, c.qNcPerM);
  } else if (scenario === 'image-charge') {
    drawChargeHandle(imgCfg.chargeX, imgCfg.chargeY, imgCfg.qNcPerM);
  } else if (scenario === 'shielding' && shCfg.submode !== 'lightning-rod') {
    drawChargeHandle(shCfg.extChargeX, shCfg.extChargeY, shCfg.extChargeNcPerM);
  }

  ctx.restore(); // end viewport clip

  // Outer viewport border & title bar
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(left, top, plotW, plotH);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  const titles: Record<ElectrostaticsScenario, string> = {
    charges: '2D Poisson Field: Superposition, Equipotentials & Inertial Test Charge',
    capacitor: 'Parallel-Plate Capacitor: Fringing Field & Dielectric Polarization (∇·(ε∇V) = 0)',
    'image-charge': 'Method of Images: Point Charge Near a Grounded Conducting Plane',
    shielding:
      shCfg.submode === 'lightning-rod'
        ? 'Conductor Curvature: Sharp Lightning-Rod Tip vs. Smooth Grounded Dome'
        : 'Faraday Cage Electrostatic Shielding (Closed Shell vs. Slotted Aperture)',
  };
  ctx.fillText(titles[scenario], left, 23);

  ctx.fillStyle = '#64748b';
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    scenario === 'capacitor'
      ? 'Slide ε_r and Insertion Fraction to polarize the capacitor gap'
      : 'Drag charge handles directly on the canvas · Equipotentials ⊥ E-field lines everywhere',
    width * 0.5,
    height - 9,
  );
}
