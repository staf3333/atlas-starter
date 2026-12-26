export type BubbleParticle = {
  xFrac: number;
  yFrac: number;
  r: number;
  speed: number;
  phase: number;
  wobble: number;
};

export type EmberParticle = {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  colorIdx: number;
  swayPhase: number;
  swayAmp: number;
};

export type OverdrivePalette = {
  isDark: boolean;
  greenLockedTop: string;
  greenLockedBottom: string;
  greenCrest: string;
  lavaBackTop: string;
  lavaBackBottom: string;
  lavaFrontTop: string;
  lavaFrontMid: string;
  lavaFrontBottom: string;
  lavaCrest: string;
  lavaCrestGlow: string;
  bubbleLava: string;
  fireOuterTop: string;
  fireOuterMid: string;
  fireOuterBase: string;
  fireMidTop: string;
  fireMidMid: string;
  fireMidBase: string;
  fireCoreTop: string;
  fireCoreBase: string;
  emberColors: readonly string[];
  ringFireCore: string;
  ringFireHot: string;
  ringTipGlow: string;
};

export function isLightTheme(): boolean {
  if (typeof document === "undefined") return false;
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "light") return true;
  if (attr === "dark") return false;
  return typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function getOverdrivePalette(light: boolean): OverdrivePalette {
  if (light) {
    return {
      isDark: false,
      greenLockedTop: "rgba(31, 111, 80, 0.34)",
      greenLockedBottom: "rgba(31, 111, 80, 0.14)",
      greenCrest: "rgba(31, 111, 80, 0.72)",
      lavaBackTop: "rgba(226, 85, 37, 0.30)",
      lavaBackBottom: "rgba(186, 125, 16, 0.10)",
      lavaFrontTop: "rgba(226, 120, 26, 0.56)",
      lavaFrontMid: "rgba(204, 124, 22, 0.38)",
      lavaFrontBottom: "rgba(168, 96, 16, 0.18)",
      lavaCrest: "rgba(210, 88, 28, 0.88)",
      lavaCrestGlow: "rgba(226, 85, 37, 0.45)",
      bubbleLava: "rgba(255, 246, 214, 0.88)",
      fireOuterTop: "rgba(226, 85, 37, 0.03)",
      fireOuterMid: "rgba(226, 85, 37, 0.42)",
      fireOuterBase: "rgba(198, 68, 23, 0.56)",
      fireMidTop: "rgba(234, 120, 20, 0.07)",
      fireMidMid: "rgba(232, 99, 53, 0.50)",
      fireMidBase: "rgba(217, 119, 6, 0.60)",
      fireCoreTop: "rgba(245, 180, 48, 0.12)",
      fireCoreBase: "rgba(253, 224, 130, 0.78)",
      emberColors: ["#E25525", "#D97706", "#B45309", "#F59E0B"],
      ringFireCore: "#E25525",
      ringFireHot: "#F59E0B",
      ringTipGlow: "rgba(226, 85, 37, 0.48)"
    };
  }
  return {
    isDark: true,
    greenLockedTop: "rgba(38, 108, 79, 0.48)",
    greenLockedBottom: "rgba(22, 62, 46, 0.32)",
    greenCrest: "rgba(130, 228, 185, 0.65)",
    lavaBackTop: "rgba(232, 99, 53, 0.36)",
    lavaBackBottom: "rgba(226, 169, 59, 0.12)",
    lavaFrontTop: "rgba(245, 152, 48, 0.68)",
    lavaFrontMid: "rgba(218, 124, 34, 0.46)",
    lavaFrontBottom: "rgba(176, 86, 22, 0.24)",
    lavaCrest: "rgba(255, 224, 152, 0.92)",
    lavaCrestGlow: "rgba(232, 99, 53, 0.58)",
    bubbleLava: "rgba(255, 238, 186, 0.82)",
    fireOuterTop: "rgba(232, 99, 53, 0.0)",
    fireOuterMid: "rgba(232, 99, 53, 0.46)",
    fireOuterBase: "rgba(201, 71, 27, 0.66)",
    fireMidTop: "rgba(245, 158, 11, 0.05)",
    fireMidMid: "rgba(245, 158, 11, 0.52)",
    fireMidBase: "rgba(232, 99, 53, 0.62)",
    fireCoreTop: "rgba(253, 230, 138, 0.08)",
    fireCoreBase: "rgba(253, 230, 138, 0.78)",
    emberColors: ["#FDE68A", "#F59E0B", "#E86335", "#FF9A62"],
    ringFireCore: "#E86335",
    ringFireHot: "#FDE68A",
    ringTipGlow: "rgba(253, 230, 138, 0.78)"
  };
}

export function createBubblePool(count: number): BubbleParticle[] {
  const arr: BubbleParticle[] = [];
  for (let i = 0; i < count; i++) {
    arr.push({
      xFrac: (i + 0.5) / count,
      yFrac: (i * 0.37) % 1,
      r: 1.4 + (i % 4) * 0.55,
      speed: 0.14 + (i % 5) * 0.04,
      phase: i * 1.13,
      wobble: 2 + (i % 3) * 1.5
    });
  }
  return arr;
}

export function createEmberPool(count: number): EmberParticle[] {
  const arr: EmberParticle[] = [];
  for (let i = 0; i < count; i++) {
    arr.push({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      size: 1.6,
      colorIdx: i % 4,
      swayPhase: i * 0.9,
      swayAmp: 6 + (i % 5) * 2.5
    });
  }
  return arr;
}

export function spawnEmber(
  pool: EmberParticle[],
  x: number,
  y: number,
  vx: number,
  vy: number,
  maxLife: number,
  size: number
): void {
  for (let i = 0; i < pool.length; i++) {
    const p = pool[i]!;
    if (!p.active) {
      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = vx;
      p.vy = vy;
      p.life = 0;
      p.maxLife = maxLife;
      p.size = size;
      p.colorIdx = Math.floor(Math.random() * 4);
      p.swayPhase = Math.random() * Math.PI * 2;
      p.swayAmp = 5 + Math.random() * 12;
      return;
    }
  }
}

export function burstVaultEmbers(
  pool: EmberParticle[],
  w: number,
  h: number,
  originYFrac: number,
  count = 24
): void {
  for (let i = 0; i < count; i++) {
    const x = w * (0.08 + Math.random() * 0.84);
    const y = h * originYFrac + (Math.random() - 0.5) * 14;
    spawnEmber(
      pool,
      x,
      y,
      (Math.random() - 0.5) * 46,
      -(42 + Math.random() * 72),
      0.85 + Math.random() * 1.15,
      1.5 + Math.random() * 2.0
    );
  }
}

export function syncCanvasHiDpi(canvas: HTMLCanvasElement): {
  ctx: CanvasRenderingContext2D | null;
  w: number;
  h: number;
} {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const targetW = Math.round(w * dpr);
  const targetH = Math.round(h * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function waveHeightAt(nx: number, topY: number, amp: number, freq: number, phase: number): number {
  return (
    topY +
    Math.sin(nx * Math.PI * 2 * freq + phase) * amp +
    Math.sin(nx * Math.PI * 2 * (freq * 1.75) - phase * 0.72) * (amp * 0.38)
  );
}

function drawWaveLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  topY: number,
  amp: number,
  freq: number,
  phase: number,
  fillStyle: string | CanvasGradient,
  crestStyle: string | null,
  crestWidth = 1.6
): void {
  const step = Math.max(4, w / 48);
  ctx.beginPath();
  ctx.moveTo(0, h + 2);
  for (let x = 0; x <= w + step; x += step) {
    const nx = x / w;
    ctx.lineTo(x, waveHeightAt(nx, topY, amp, freq, phase));
  }
  ctx.lineTo(w, h + 2);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();

  if (crestStyle) {
    ctx.beginPath();
    for (let x = 0; x <= w + step; x += step) {
      const nx = x / w;
      const y = waveHeightAt(nx, topY, amp, freq, phase);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = crestStyle;
    ctx.lineWidth = crestWidth;
    ctx.stroke();
  }
}

function drawFlameRibbon(
  ctx: CanvasRenderingContext2D,
  w: number,
  baseY: number,
  skirtDepth: number,
  maxHeight: number,
  t: number,
  speed: number,
  freq1: number,
  freq2: number,
  phaseOffset: number,
  fillStyle: CanvasGradient,
  intensity: number,
  surge: number
): void {
  const heightScale = (0.36 + 0.64 * intensity) * (1 + surge * 0.45);
  const effH = maxHeight * heightScale;
  const step = Math.max(3, w / 64);

  ctx.beginPath();
  ctx.moveTo(0, baseY + skirtDepth);
  for (let x = 0; x <= w + step; x += step) {
    const nx = x / w;
    const edgeEnvelope = Math.sin(Math.min(1, Math.max(0, nx)) * Math.PI);
    const envelope = 0.28 + 0.72 * Math.pow(edgeEnvelope, 0.5);

    const wave1 = Math.sin(nx * Math.PI * freq1 + t * speed + phaseOffset);
    const wave2 = Math.sin(nx * Math.PI * freq2 - t * speed * 1.42 + phaseOffset * 1.7);
    const wave3 = Math.cos(nx * Math.PI * (freq1 + freq2) * 0.65 + t * speed * 0.92);
    const raw = Math.max(0, 0.46 + 0.30 * wave1 + 0.24 * wave2 + 0.14 * wave3);
    const tongue = Math.pow(raw, 1.55);

    const y = baseY - effH * envelope * (0.18 + 0.86 * tongue);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(w, baseY + skirtDepth);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
}

function updateAndDrawEmbers(
  ctx: CanvasRenderingContext2D,
  pool: EmberParticle[],
  dt: number,
  t: number,
  pal: OverdrivePalette,
  reducedMotion: boolean
): void {
  ctx.save();
  if (pal.isDark) ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < pool.length; i++) {
    const p = pool[i]!;
    if (!p.active) continue;
    if (!reducedMotion) {
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      p.x += (p.vx + Math.sin(t * 4.2 + p.swayPhase) * p.swayAmp) * dt;
      p.y += p.vy * dt;
      p.vy *= 0.992;
    }
    const progress = p.life / p.maxLife;
    const alpha = Math.sin(progress * Math.PI) * 0.92;
    const radius = Math.max(0.4, p.size * (1 - progress * 0.45));
    const col = pal.emberColors[p.colorIdx % pal.emberColors.length]!;

    ctx.globalAlpha = Math.max(0, alpha);
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fill();

    if (radius > 1.15) {
      ctx.globalAlpha = Math.max(0, alpha * 0.28);
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius * 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function renderVaultOverdriveFrame(params: {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  rawPct: number;
  overdrivePct: number;
  intensity: number;
  isLive: boolean;
  surge: number;
  t: number;
  dt: number;
  reducedMotion: boolean;
  bubbles: BubbleParticle[];
  embers: EmberParticle[];
  pal: OverdrivePalette;
}): void {
  const { ctx, w, h, rawPct, overdrivePct, intensity, isLive, surge, t, dt, reducedMotion, bubbles, embers, pal } = params;
  ctx.clearRect(0, 0, w, h);

  // 1. Locked pine-green 100% base underneath second-lap overdrive
  const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
  baseGrad.addColorStop(0, pal.greenLockedTop);
  baseGrad.addColorStop(1, pal.greenLockedBottom);
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = pal.greenCrest;
  ctx.globalAlpha = 0.24;
  ctx.fillRect(0, 0, w, 1.5);
  ctx.globalAlpha = 1;

  // 2. Soft thermal glow radiating across the upper vault
  const auraGrad = ctx.createLinearGradient(0, 0, 0, h);
  auraGrad.addColorStop(
    0,
    pal.isDark
      ? `rgba(232, 99, 53, ${(0.14 + 0.18 * intensity + surge * 0.18).toFixed(3)})`
      : `rgba(226, 85, 37, ${(0.09 + 0.12 * intensity + surge * 0.14).toFixed(3)})`
  );
  auraGrad.addColorStop(
    0.58,
    pal.isDark
      ? `rgba(245, 158, 11, ${(0.06 + 0.08 * intensity).toFixed(3)})`
      : `rgba(232, 99, 53, ${(0.04 + 0.05 * intensity).toFixed(3)})`
  );
  auraGrad.addColorStop(1, "rgba(232, 99, 53, 0)");
  ctx.fillStyle = auraGrad;
  ctx.fillRect(0, 0, w, h);

  // 3. Second-lap molten amber/orange lava wave (100% -> 200%)
  const lapFrac = Math.min(1, Math.max(0, overdrivePct / 100));
  const visualLap = Math.max(0.14, lapFrac);
  const moltenTopY = h - visualLap * (h - 16);
  const motionScale = reducedMotion ? 0 : isLive ? 1 : 0.48;
  const amp = 3.2 * motionScale + surge * 6.5;
  const freq = 1.6;
  const phase = t * 1.72 * motionScale;

  // Radiant heat mist just above the lava crest
  const mistTop = Math.max(0, moltenTopY - 34);
  const mistGrad = ctx.createLinearGradient(0, mistTop, 0, moltenTopY + 8);
  mistGrad.addColorStop(0, "rgba(232, 99, 53, 0)");
  mistGrad.addColorStop(
    1,
    pal.isDark
      ? `rgba(232, 99, 53, ${(0.18 + 0.16 * lapFrac + surge * 0.2).toFixed(3)})`
      : `rgba(226, 85, 37, ${(0.11 + 0.10 * lapFrac + surge * 0.14).toFixed(3)})`
  );
  ctx.fillStyle = mistGrad;
  ctx.fillRect(0, mistTop, w, moltenTopY + 8 - mistTop);

  // Back harmonic lava wave
  const backGrad = ctx.createLinearGradient(0, moltenTopY - 8, 0, h);
  backGrad.addColorStop(0, pal.lavaBackTop);
  backGrad.addColorStop(1, pal.lavaBackBottom);
  drawWaveLayer(ctx, w, h, moltenTopY - 2.5, amp * 0.9, 1.3, -t * 1.2 * motionScale + 0.7, backGrad, null);

  // Front molten lava body with incandescent meniscus
  const frontGrad = ctx.createLinearGradient(0, moltenTopY - 6, 0, h);
  frontGrad.addColorStop(0, pal.lavaFrontTop);
  frontGrad.addColorStop(0.42, pal.lavaFrontMid);
  frontGrad.addColorStop(1, pal.lavaFrontBottom);

  ctx.save();
  if (pal.isDark) {
    ctx.shadowColor = pal.lavaCrestGlow;
    ctx.shadowBlur = 9 + surge * 10;
  }
  drawWaveLayer(ctx, w, h, moltenTopY, amp, freq, phase, frontGrad, pal.lavaCrest, 1.8);
  ctx.restore();

  // 4. Concept B silky layered flame licks riding along the rising molten crest
  const flameBaseY = Math.min(h - 10, moltenTopY + 4);
  const skirtDepth = Math.min(26, Math.max(10, h - flameBaseY));
  const ft = reducedMotion ? 0 : t * (0.92 + intensity * 0.42);
  const flameMotion = reducedMotion ? 0 : isLive ? 1 : 0.55;

  ctx.save();
  if (pal.isDark) ctx.globalCompositeOperation = "screen";

  const outerGrad = ctx.createLinearGradient(0, flameBaseY - 56, 0, flameBaseY + skirtDepth);
  outerGrad.addColorStop(0.0, pal.fireOuterTop);
  outerGrad.addColorStop(0.38, pal.fireOuterMid);
  outerGrad.addColorStop(0.72, pal.fireOuterBase);
  outerGrad.addColorStop(1.0, "rgba(232, 99, 53, 0)");
  drawFlameRibbon(ctx, w, flameBaseY, skirtDepth, 52, ft, 2.3 * flameMotion, 4.8, 8.6, 0.4, outerGrad, intensity, surge);

  const midGrad = ctx.createLinearGradient(0, flameBaseY - 42, 0, flameBaseY + skirtDepth * 0.85);
  midGrad.addColorStop(0.0, pal.fireMidTop);
  midGrad.addColorStop(0.42, pal.fireMidMid);
  midGrad.addColorStop(0.74, pal.fireMidBase);
  midGrad.addColorStop(1.0, "rgba(245, 158, 11, 0)");
  drawFlameRibbon(ctx, w, flameBaseY, skirtDepth * 0.85, 38, ft, 3.2 * flameMotion, 6.4, 11.8, 2.3, midGrad, intensity, surge);

  const coreGrad = ctx.createLinearGradient(0, flameBaseY - 24, 0, flameBaseY + skirtDepth * 0.55);
  coreGrad.addColorStop(0.0, pal.fireCoreTop);
  coreGrad.addColorStop(0.68, pal.fireCoreBase);
  coreGrad.addColorStop(1.0, "rgba(253, 230, 138, 0)");
  drawFlameRibbon(ctx, w, flameBaseY, skirtDepth * 0.55, 22, ft, 4.1 * flameMotion, 8.2, 14.5, 4.7, coreGrad, intensity, surge);

  ctx.restore();

  // 5. Bubbling lava micro-bubbles rising inside the molten body + crest blisters
  const bandH = h - moltenTopY;
  if (bandH > 10) {
    ctx.fillStyle = pal.bubbleLava;
    const speedMult = 1.15 + surge * 1.2;
    for (let i = 0; i < bubbles.length; i++) {
      const b = bubbles[i]!;
      if (!reducedMotion) {
        b.yFrac -= b.speed * speedMult * (isLive ? 1 : 0.45) * dt;
        if (b.yFrac < 0) {
          b.yFrac = 1;
          b.xFrac = 0.05 + Math.random() * 0.9;
        }
      }
      const y = moltenTopY + 5 + b.yFrac * Math.max(8, bandH - 8);
      const x = b.xFrac * w + (reducedMotion ? 0 : Math.sin(t * 2.4 + b.phase) * b.wobble);
      const edgeFade = Math.sin(b.yFrac * Math.PI);
      ctx.globalAlpha = Math.max(0, edgeFade * (isLive ? 0.78 : 0.45));
      ctx.beginPath();
      ctx.arc(x, y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Deep surplus (>200%) burnished warm rim highlight
  if (rawPct > 200) {
    const extra = Math.min(1, (rawPct - 200) / 25);
    const rimGrad = ctx.createLinearGradient(0, 0, 0, 24);
    rimGrad.addColorStop(0, `rgba(253, 224, 138, ${(0.28 * extra).toFixed(3)})`);
    rimGrad.addColorStop(1, "rgba(253, 224, 138, 0)");
    ctx.fillStyle = rimGrad;
    ctx.fillRect(0, 0, w, 24);
  }

  // 6. Drifting embers radiating off the bubbling crest & across the whole vault
  if (!reducedMotion) {
    const spawnRate = (isLive ? 17 : 7.5) * (0.45 + 0.8 * intensity) + surge * 42;
    if (Math.random() < spawnRate * dt) {
      const nx = 0.06 + Math.random() * 0.88;
      const ex = nx * w;
      const fromCrest = Math.random() < 0.72;
      const ey = fromCrest
        ? waveHeightAt(nx, moltenTopY, amp, freq, phase) - 1
        : h * (0.25 + Math.random() * 0.65);
      const centerPull = (w * 0.5 - ex) * (0.10 + Math.random() * 0.12);
      spawnEmber(
        embers,
        ex,
        ey,
        centerPull + (Math.random() - 0.5) * 16,
        -(24 + Math.random() * 38 + intensity * 16 + surge * 34),
        1.0 + Math.random() * 1.3,
        1.25 + Math.random() * 1.85
      );
    }
  }
  updateAndDrawEmbers(ctx, embers, dt, t, pal, reducedMotion);

  // 7. Calibrated right-wall gauge ticks (matching SVG vault gauge)
  ctx.save();
  ctx.strokeStyle = pal.isDark ? "rgba(180, 188, 198, 0.35)" : "rgba(96, 90, 76, 0.38)";
  ctx.lineWidth = 1;
  for (const frac of [0.25, 0.5, 0.75]) {
    const ty = Math.round(h * (1 - frac)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(w - 16, ty);
    ctx.lineTo(w - 4, ty);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderRingOverdriveFrame(params: {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  overdrivePct: number;
  intensity: number;
  t: number;
  dt: number;
  reducedMotion: boolean;
  embers: EmberParticle[];
  pal: OverdrivePalette;
}): void {
  const { ctx, w, h, overdrivePct, intensity, t, dt, reducedMotion, embers, pal } = params;
  ctx.clearRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2;
  // Matches DailyGoalCard SVG (108px box, viewBox 0..112, base r=44, second-lap r=51)
  const svgBox = Math.max(1, w - 24);
  const baseRadius = svgBox * (44 / 112);
  const outerRadius = svgBox * (51 / 112);

  const lapFrac = Math.min(1, Math.max(0, overdrivePct / 100));
  const startAngle = -Math.PI / 2;
  const endAngle = startAngle + lapFrac * Math.PI * 2;
  const breathe = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(t * 2.4);

  // 1. Radiant heat/ember aura radiating off the whole ring
  const halo = ctx.createRadialGradient(cx, cy, baseRadius - 4, cx, cy, outerRadius + 12);
  halo.addColorStop(0, "rgba(232, 99, 53, 0)");
  halo.addColorStop(
    0.58,
    pal.isDark
      ? `rgba(232, 99, 53, ${(0.14 + 0.18 * intensity + 0.08 * breathe).toFixed(3)})`
      : `rgba(226, 85, 37, ${(0.09 + 0.12 * intensity + 0.05 * breathe).toFixed(3)})`
  );
  halo.addColorStop(1, "rgba(232, 99, 53, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, outerRadius + 12, 0, Math.PI * 2);
  ctx.fill();

  // 2. Subtle undulating whole-ring forge corona so the entire ring feels energized
  const segments = 60;
  const coronaMotion = reducedMotion ? 0 : 1;
  ctx.save();
  if (pal.isDark) ctx.globalCompositeOperation = "screen";
  ctx.beginPath();
  for (let i = 0; i <= segments; i++) {
    const ang = (i / segments) * Math.PI * 2;
    const flicker =
      Math.sin(ang * 5 + t * 3.6 * coronaMotion) * 1.1 +
      Math.sin(ang * 9 - t * 5.0 * coronaMotion) * 0.7;
    const r = outerRadius + 1.2 + (0.6 + intensity * 1.8) * (0.5 + 0.5 * (flicker / 1.8));
    const x = cx + Math.cos(ang) * r;
    const y = cy + Math.sin(ang) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.strokeStyle = pal.ringFireCore;
  ctx.lineWidth = 1.4 + intensity * 1.3;
  ctx.globalAlpha = 0.30 + intensity * 0.28;
  ctx.stroke();

  // 3. Incandescent glow pulse right around the leading-edge ember dot
  const tipX = cx + Math.cos(endAngle) * outerRadius;
  const tipY = cy + Math.sin(endAngle) * outerRadius;
  const tipHalo = ctx.createRadialGradient(tipX, tipY, 0.5, tipX, tipY, 8.5 + breathe * 2.5);
  tipHalo.addColorStop(0, pal.ringTipGlow);
  tipHalo.addColorStop(0.55, pal.isDark ? "rgba(232, 99, 53, 0.45)" : "rgba(226, 85, 37, 0.32)");
  tipHalo.addColorStop(1, "rgba(232, 99, 53, 0)");
  ctx.globalAlpha = 1;
  ctx.fillStyle = tipHalo;
  ctx.beginPath();
  ctx.arc(tipX, tipY, 8.5 + breathe * 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 4. Drifting micro-embers: ~55% trailing off the leading-edge ember dot, ~45% radiating off the whole ring
  if (!reducedMotion) {
    const rate = 13 * (0.45 + 0.85 * intensity);
    if (Math.random() < rate * dt) {
      if (Math.random() < 0.55) {
        const tangentX = -Math.sin(endAngle);
        const tangentY = Math.cos(endAngle);
        const radialX = Math.cos(endAngle);
        const radialY = Math.sin(endAngle);
        spawnEmber(
          embers,
          tipX,
          tipY,
          -tangentX * (9 + Math.random() * 13) + radialX * (6 + Math.random() * 10),
          -tangentY * (9 + Math.random() * 13) + radialY * (6 + Math.random() * 10) - 8,
          0.55 + Math.random() * 0.55,
          1.15 + Math.random() * 1.35
        );
      } else {
        const ang = Math.random() * Math.PI * 2;
        const px = cx + Math.cos(ang) * outerRadius;
        const py = cy + Math.sin(ang) * outerRadius;
        spawnEmber(
          embers,
          px,
          py,
          Math.cos(ang) * (7 + Math.random() * 12) - Math.sin(ang) * 7,
          Math.sin(ang) * (7 + Math.random() * 12) + Math.cos(ang) * 7 - 10,
          0.5 + Math.random() * 0.55,
          0.95 + Math.random() * 1.25
        );
      }
    }
  }
  updateAndDrawEmbers(ctx, embers, dt, t, pal, reducedMotion);
}
