/**
 * Device check + frame-rate governor for mercelo. live backgrounds.
 *
 * No three.js dependency, so the same file can drop into the Mercelo app's
 * subscription page. Three parts:
 *
 *  1. probeDevice()      reads graphics chip, memory, cores, screen, connection,
 *                        phone/tablet, reduced motion and saved results from earlier visits.
 *  2. pickTier(profile)  turns that into one of: 'static' (still image only),
 *                        'lightweight', 'balanced', 'cinematic', with the reasons.
 *  3. createFrameGovernor()  watches real frame times after start. It lowers the render
 *                        resolution when frames are slow, raises it when there is room,
 *                        and gives up to the still image if even the lowest resolution is
 *                        too slow. The result is saved so the next visit starts on the
 *                        right tier straight away.
 *
 * The background is something people glance at, so the rules favour a fast, steady
 * first look over the highest possible detail.
 */

export const TIERS = ['static', 'lightweight', 'balanced', 'cinematic'];
const STORE_KEY = 'mercelo.world.tier.v1';

/* ------------------------------------------------------------------ */
/* 1. Read the device                                                  */
/* ------------------------------------------------------------------ */

function readGpu() {
  const out = { webgl2: false, renderer: '', vendor: '', maxTexture: 0, software: false, majorPerformanceCaveat: false };
  try {
    const c = document.createElement('canvas');
    let gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    if (!gl) {
      gl = c.getContext('webgl2');
      if (gl) out.majorPerformanceCaveat = true;
    }
    if (!gl) return out;
    out.webgl2 = true;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    out.renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
    out.vendor = String(dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR) || '');
    out.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;
    out.software = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/i.test(out.renderer);
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
  } catch (_) {
    /* no WebGL at all */
  }
  return out;
}

/**
 * Rough graphics-chip score 0..3 from the renderer name.
 * 0 = software or very old, 1 = weak (most Chromebooks, older phones),
 * 2 = mid (recent phones, integrated laptop chips), 3 = strong (Apple M-series, discrete GPUs).
 * Unknown names get 1 on phones and 2 elsewhere, then the frame governor corrects it.
 */
export function scoreGpu(renderer = '', isMobile = false) {
  const r = renderer.toLowerCase();
  if (!r) return isMobile ? 1 : 2;
  if (/swiftshader|llvmpipe|softpipe|software|basic render/.test(r)) return 0;

  // Desktop discrete chips
  if (/rtx|radeon rx|radeon pro|arc a\d|geforce gtx 1[6-9]|quadro rtx|nvidia a\d/.test(r)) return 3;
  if (/geforce|nvidia|radeon/.test(r)) return 2;
  // Apple: M-series laptops strong; iPhone/iPad report "Apple GPU" (A12+ are fine)
  if (/apple m\d/.test(r)) return 3;
  if (/apple gpu|apple/.test(r)) return isMobile ? 2 : 3;
  // Qualcomm Adreno: 6xx and newer are capable, 7xx/8xx strong
  const adreno = r.match(/adreno[^\d]*(\d{3})/);
  if (adreno) {
    const n = +adreno[1];
    if (n >= 730) return 3;
    if (n >= 640) return 2;
    if (n >= 600) return 1;
    return 0;
  }
  // ARM Mali: G7x/G6xx/Immortalis fine, older G5x/T weak
  if (/immortalis|mali-g7[1-9]|mali-g[6-9]\d\d/.test(r)) return 2;
  if (/mali-g[5-7]\d|mali-g\d\d/.test(r)) return 1;
  if (/mali|powervr|videocore|tegra/.test(r)) return 0;
  // Intel integrated: Iris Xe ok, older UHD/HD weak (typical Chromebook)
  if (/iris\(r\) xe|iris xe|intel\(r\) arc|intel arc/.test(r)) return 2;
  if (/intel/.test(r)) return 1;
  // AMD integrated on Chromebooks/laptops
  if (/amd|ati/.test(r)) return 2;
  return isMobile ? 1 : 2;
}

function readSaved() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    // Forget after 14 days so browser/driver updates get re-tested
    if (!s || Date.now() - (s.at || 0) > 14 * 864e5) return null;
    return s;
  } catch (_) {
    return null;
  }
}

export function saveMeasuredTier(tier, extra = {}) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ tier, at: Date.now(), ...extra }));
  } catch (_) {
    /* private mode */
  }
}

export function probeDevice() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const ua = nav.userAgent || '';
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection || null;
  const ios = /iPad|iPhone|iPod/.test(ua) || (nav.platform === 'MacIntel' && (nav.maxTouchPoints || 0) > 1);
  const android = /Android/i.test(ua);
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const isMobile = ios || android || (coarse && Math.min(screen.width, screen.height) < 820);
  const gpu = readGpu();

  return {
    ...gpu,
    gpuScore: scoreGpu(gpu.renderer, isMobile),
    memoryGB: nav.deviceMemory || null, // Chrome-only; Safari reports nothing
    cores: nav.hardwareConcurrency || null,
    dpr: window.devicePixelRatio || 1,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    screenPixels: Math.round(window.innerWidth * window.innerHeight * Math.pow(Math.min(window.devicePixelRatio || 1, 2), 2)),
    ios,
    android,
    isMobile,
    cros: /CrOS/.test(ua),
    saveData: !!(conn && conn.saveData),
    network: conn ? conn.effectiveType || null : null, // 'slow-2g' | '2g' | '3g' | '4g'
    downlinkMbps: conn ? conn.downlink || null : null,
    reducedMotion: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
    saved: readSaved(),
  };
}

/* ------------------------------------------------------------------ */
/* 2. Pick a starting tier                                             */
/* ------------------------------------------------------------------ */

export function pickTier(p, { forced = null, maxTier = 'balanced' } = {}) {
  const reasons = [];
  if (forced && TIERS.includes(forced)) return { tier: forced, reasons: [`forced by ?quality=${forced}`] };

  if (!p.webgl2) return { tier: 'static', reasons: ['no WebGL2'] };
  if (p.software) return { tier: 'static', reasons: ['software graphics (no real GPU)'] };
  if (p.reducedMotion) return { tier: 'static', reasons: ['visitor asked for reduced motion'] };
  if (p.saveData || p.network === 'slow-2g' || p.network === '2g') {
    return { tier: 'static', reasons: ['data saver or very slow connection'] };
  }

  // Start from the chip score
  let score = p.gpuScore;
  reasons.push(`gpu score ${score} (${p.renderer || 'unknown chip'})`);

  if (p.majorPerformanceCaveat) { score -= 1; reasons.push('browser flags a performance caveat'); }
  if (p.memoryGB && p.memoryGB <= 2) { score -= 1; reasons.push(`${p.memoryGB} GB memory`); }
  if (p.cores && p.cores <= 2) { score -= 1; reasons.push(`${p.cores} cores`); }
  if (p.network === '3g') { score = Math.min(score, 1); reasons.push('3G connection'); }
  if (p.isMobile) { score = Math.min(score, 1); reasons.push('phone or tablet'); }
  // Very large screens cost more pixels per frame
  if (p.screenPixels > 2560 * 1440) { score -= 1; reasons.push('very large screen'); }

  let tier = score <= 0 ? 'static' : score === 1 ? 'lightweight' : score === 2 ? 'balanced' : 'cinematic';

  // A measured result from an earlier visit wins over the guess (it saw real frame times)
  if (p.saved && TIERS.includes(p.saved.tier)) {
    tier = p.saved.tier;
    reasons.push(`measured on an earlier visit: ${p.saved.tier}`);
  }

  // Cap: a background people glance at doesn't need the heaviest tier to start
  if (TIERS.indexOf(tier) > TIERS.indexOf(maxTier)) {
    tier = maxTier;
    reasons.push(`capped at ${maxTier} for a fast first look`);
  }
  return { tier, reasons };
}

/* ------------------------------------------------------------------ */
/* 3. Frame governor (dynamic resolution, game style)                  */
/* ------------------------------------------------------------------ */

/**
 * Feed it every frame's duration. It calls onScale(newScale) when the render
 * resolution should change, and onGiveUp() once if the device can't keep up
 * even at the lowest resolution.
 */
export function createFrameGovernor({
  targetFps = 50,
  minScale = 0.5,
  maxScale = 1.0,
  startScale = 0.85,
  step = 0.1,
  warmupFrames = 30,
  windowFrames = 40,
  onScale = () => {},
  onGiveUp = () => {},
  onSettled = () => {},
} = {}) {
  const budget = 1000 / targetFps;
  let scale = startScale;
  let frames = 0;
  let samples = [];
  let slowWindowsAtMin = 0;
  let fastWindows = 0;
  let stableWindows = 0;
  let gaveUp = false;
  let settled = false;

  function median(a) {
    const s = a.slice().sort((x, y) => x - y);
    return s[s.length >> 1];
  }

  function push(ms) {
    if (gaveUp) return;
    frames++;
    if (frames <= warmupFrames) return; // shader compile and uploads make the first frames noisy
    // Ignore huge gaps (tab switch, debugger)
    if (ms > 1000) return;
    samples.push(ms);
    if (samples.length < windowFrames) return;

    const m = median(samples);
    samples = [];

    if (m > budget * 1.15) {
      fastWindows = 0;
      stableWindows = 0;
      if (scale > minScale + 1e-3) {
        // Drop faster when far over budget
        const drop = m > budget * 1.8 ? step * 2 : step;
        scale = Math.max(minScale, +(scale - drop).toFixed(2));
        onScale(scale, m);
      } else if (++slowWindowsAtMin >= 3) {
        gaveUp = true;
        onGiveUp(m);
      }
    } else if (m < budget * 0.7 && scale < maxScale - 1e-3) {
      slowWindowsAtMin = 0;
      if (++fastWindows >= 3) {
        fastWindows = 0;
        scale = Math.min(maxScale, +(scale + step * 0.5).toFixed(2));
        onScale(scale, m);
      }
    } else {
      slowWindowsAtMin = 0;
      fastWindows = 0;
      if (!settled && ++stableWindows >= 3) {
        settled = true;
        onSettled(scale, m);
      }
    }
  }

  return {
    push,
    get scale() { return scale; },
    get gaveUp() { return gaveUp; },
    get settled() { return settled; },
  };
}
