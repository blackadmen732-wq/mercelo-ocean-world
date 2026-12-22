/**
 * Liquid glass for normal HTML. Any element marked data-glass="card" (or "pill", "bar") becomes a
 * slab of clear glass over the film behind the page: it bends the real picture at its edges, splits
 * the light a little, catches the sun, and calms down where the sea is bright so its words stay
 * easy to read. The words and buttons are ordinary HTML on top.
 *
 * Optics: glass/shaders.js (adapted from liquid-glass-studio, MIT).
 *
 * How it draws: one hidden WebGL picture holds every panel in view; each panel has its own small
 * canvas and gets its part copied in. So a panel's glass is part of the panel and can never lag
 * behind it while scrolling, and the phone only keeps one copy of the film.
 */
import { VERT, SHRINK, BLUR, GLASS } from './shaders.js';

// The look of each kind of panel. Lengths are page pixels.
const KINDS = {
  card: { refThickness: 26, refDistance: 62, refDispersion: 7, lens: 0.05, frost: 0.55, calm: 0.09, rich: 1.35 },
  pill: { refThickness: 16, refDistance: 36, refDispersion: 7, lens: 0.04, frost: 0.6, calm: 0.115, rich: 1.1, tint: [128, 16, 40, 0.2] },
  bar: { refThickness: 18, refDistance: 40, refDispersion: 7, lens: 0.02, frost: 0.7, calm: 0.09, rich: 1.4 },
};
const BLUR_PX = 5.5; // how soft the soft copy is
const TINT = [96, 16, 44, 0.14]; // a breath of wine red: dimmed orange stays rosy instead of turning brown
const LOOK = {
  refFactor: 1.4, refFresnelRange: 30, refFresnelFactor: 0.2, refFresnelHardness: 0.2,
  glareRange: 30, glareConvergence: 0.5, glareOppositeFactor: 0.8, glareFactor: 0.9, glareHardness: 0.2,
};
const MARGIN = 160; // panels this close to the window are ready before they scroll in
const RIPPLE = 1.6; // seconds

function program(gl, fragment) {
  const p = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fragment]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    gl.attachShader(p, s);
  }
  gl.bindAttribLocation(p, 0, 'a_pos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const why = gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)).join('\n') || gl.getProgramInfoLog(p);
    throw new Error(`glass: ${why}`);
  }
  const at = {};
  for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
    const { name } = gl.getActiveUniform(p, i);
    at[name] = gl.getUniformLocation(p, name);
  }
  return { p, at };
}

export function createLiquidGlass(scene, { root = document.body, still = false } = {}) {
  const sheet = document.createElement('canvas'); // every panel in view, side by side
  const gl = sheet.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'default' });
  if (!gl) return null;

  let gpu;
  function setUp() {
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 2, 0, 0, 2]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const texture = (min = gl.LINEAR) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, min], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    };
    const target = () => ({ t: texture(), f: gl.createFramebuffer(), w: 0, h: 0 });
    gpu = { shrink: program(gl, SHRINK), blur: program(gl, BLUR), glass: program(gl, GLASS), film: texture(gl.LINEAR_MIPMAP_LINEAR), a: target(), b: target(), moodA: target(), moodB: target() };
  }
  setUp();

  const size = (to, w, h) => {
    if (to.w === w && to.h === h) return;
    Object.assign(to, { w, h });
    gl.bindTexture(gl.TEXTURE_2D, to.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to.t, 0);
  };
  const bind = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };
  const pass = ({ p, at }, from, to, step, sigma) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.f);
    gl.viewport(0, 0, to.w, to.h);
    gl.useProgram(p);
    bind(0, from);
    gl.uniform1i(at.u_tex, 0);
    gl.uniform2f(at.u_step, step[0], step[1]);
    if (at.u_sigma) gl.uniform1f(at.u_sigma, sigma);
    gl.uniform4f(at.u_slice, 0, 0, 1, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  // A new film picture: copy it to the graphics chip and make the two softened copies
  function takeFilm(filmBox) {
    const { node, w, h } = scene.source();
    if (!node) return false;
    filmWidth = w;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gpu.film);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, node);
    gl.generateMipmap(gl.TEXTURE_2D); // smaller copies, so the strongly bent edge stays smooth
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    const sw = Math.max(2, Math.round(w / 4)), sh = Math.max(2, Math.round(h / 4));
    size(gpu.a, sw, sh); size(gpu.b, sw, sh);
    const sigma = Math.min(9, Math.max(0.8, (BLUR_PX * sw) / filmBox.w));
    pass(gpu.shrink, gpu.film, gpu.a, [1 / w, 1 / h]);
    pass(gpu.blur, gpu.a.t, gpu.b, [1 / sw, 0], sigma);
    pass(gpu.blur, gpu.b.t, gpu.a, [0, 1 / sh], sigma);
    const mw = Math.max(2, Math.round(sw / 8)), mh = Math.max(2, Math.round(sh / 8));
    size(gpu.moodA, mw, mh); size(gpu.moodB, mw, mh);
    const wide = Math.max(0.8, (26 * mw) / filmBox.w);
    pass(gpu.shrink, gpu.a.t, gpu.moodB, [2 / sw, 2 / sh]);
    pass(gpu.blur, gpu.moodB.t, gpu.moodA, [1 / mw, 0], wide);
    pass(gpu.blur, gpu.moodA.t, gpu.moodB, [0, 1 / mh], wide);
    return true;
  }

  /* ---------- the panels ---------- */
  let panels = [];
  const grow = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => measure());
  function measure() {
    panels.forEach((p) => { p.radius = parseFloat(getComputedStyle(p.el).borderTopLeftRadius) || 0; });
    wake(500);
  }
  function collect() {
    const found = [...root.querySelectorAll('[data-glass]')];
    panels = found.map((el) => {
      const old = panels.find((p) => p.el === el);
      if (old) return old;
      const canvas = document.createElement('canvas');
      canvas.className = 'glass-skin';
      canvas.setAttribute('aria-hidden', 'true');
      el.prepend(canvas);
      grow?.observe(el);
      return { el, canvas, ctx: canvas.getContext('2d'), kind: KINDS[el.dataset.glass] || KINDS.card, tint: el.dataset.glassTint?.split(' ').map(Number) || (KINDS[el.dataset.glass] || KINDS.card).tint || TINT, radius: 0, drop: null };
    });
    measure();
  }

  // Lay the panels in view out on the sheet, row by row
  function layOut(dpr) {
    const vw = window.innerWidth, vh = window.innerHeight, list = [];
    const maxW = Math.min(4096, Math.max(1024, Math.ceil(vw * dpr) + 8));
    let x = 0, y = 0, row = 0;
    for (const p of panels) {
      const r = p.el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom < -MARGIN || r.top > vh + MARGIN || r.right < 0 || r.left > vw) continue;
      const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
      if (p.canvas.width !== W || p.canvas.height !== H) { p.canvas.width = W; p.canvas.height = H; }
      // only the part near the window is drawn (the open compare table is several screens tall)
      const top = Math.max(0, Math.floor((-MARGIN - r.top) * dpr)), bottom = Math.min(H, Math.ceil((vh + MARGIN - r.top) * dpr));
      const w = Math.min(W, maxW), h = bottom - top;
      if (h <= 0) continue;
      if (x + w > maxW) { x = 0; y += row + 2; row = 0; }
      list.push({ p, r, W, H, w, h, top, x, y });
      x += w + 2;
      row = Math.max(row, h);
    }
    return { list, w: maxW, h: y + row };
  }

  function draw() {
    const film = scene.box();
    if (fresh) { if (!takeFilm(film)) return; fresh = false; }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const { list, w, h } = layOut(dpr);
    if (!list.length) return;
    if (sheet.width < w || sheet.height < h) { sheet.width = Math.max(sheet.width, w); sheet.height = Math.max(sheet.height, Math.min(8192, Math.ceil(h / 256) * 256)); }
    const { p, at } = gpu.glass, sun = scene.sun(), now = performance.now() / 1000;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(p);
    bind(0, gpu.film); bind(1, gpu.a.t); bind(2, gpu.moodB.t);
    gl.uniform1i(at.u_bg, 0); gl.uniform1i(at.u_blurredBg, 1); gl.uniform1i(at.u_mood, 2);
    gl.uniform4f(at.u_film, film.x, film.y, film.w, film.h);
    gl.uniform2f(at.u_sun, sun.x, sun.y);
    gl.uniform1f(at.u_dpr, dpr);
    gl.uniform1f(at.u_smooth, Math.max(0, Math.log2((3 * filmWidth) / film.w)));
    for (const k in LOOK) gl.uniform1f(at[`u_${k}`], LOOK[k]);
    for (const it of list) {
      const { p: panel, r } = it, k = panel.kind;
      // small panels get a finer edge, so it never reaches the words
      const edge = Math.min(k.refThickness, panel.radius || k.refThickness, Math.min(r.width, r.height) * 0.13 + 1);
      gl.viewport(it.x, sheet.height - it.y - it.h, it.w, it.h);
      gl.uniform4f(at.u_slice, 0, it.top / dpr, it.w / dpr, it.h / dpr);
      gl.uniform2f(at.u_size, it.W / dpr, it.H / dpr);
      gl.uniform1f(at.u_radius, panel.radius);
      gl.uniform2f(at.u_origin, r.left, r.top);
      gl.uniform1f(at.u_refThickness, edge);
      gl.uniform1f(at.u_refDistance, (k.refDistance * edge) / k.refThickness);
      gl.uniform1f(at.u_refDispersion, k.refDispersion);
      gl.uniform1f(at.u_lens, k.lens);
      gl.uniform1f(at.u_frost, k.frost);
      gl.uniform1f(at.u_calm, k.calm);
      gl.uniform1f(at.u_rich, k.rich);
      const [tr, tg, tb, ta] = panel.tint;
      gl.uniform4f(at.u_tint, tr / 255, tg / 255, tb / 255, ta);
      const age = panel.drop ? now - panel.drop.t : -1;
      if (age > RIPPLE) panel.drop = null;
      gl.uniform3f(at.u_drop, panel.drop?.x || 0, panel.drop?.y || 0, panel.drop ? age : -1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    for (const it of list) {
      const c = it.p.ctx;
      c.clearRect(0, it.top, it.W, it.h);
      c.drawImage(sheet, it.x, it.y, it.w, it.h, 0, it.top, it.w, it.h);
    }
    if (!ready) { ready = true; document.documentElement.classList.add('glass-on'); }
  }

  /* ---------- when to draw: a new film picture, or a panel that moved ---------- */
  let filmWidth = 1080, fresh = true, ready = false, awakeUntil = 0, busy = false, lost = false;
  const wake = (ms) => { awakeUntil = Math.max(awakeUntil, performance.now() + ms); ask(); };
  const ask = () => { if (!busy) { busy = true; requestAnimationFrame(tick); } };
  function tick() {
    busy = false;
    if (lost || document.hidden) return;
    try { draw(); } catch (err) { console.warn('glass stopped', err); lost = true; document.documentElement.classList.remove('glass-on'); return; }
    if (performance.now() < awakeUntil || panels.some((p) => p.drop)) ask();
  }
  scene.onFrame(() => { fresh = true; ask(); });
  window.addEventListener('scroll', () => wake(160), { passive: true, capture: true });
  window.addEventListener('resize', () => wake(400));
  window.visualViewport?.addEventListener('resize', () => wake(400));
  document.addEventListener('visibilitychange', () => { fresh = true; wake(100); });
  document.addEventListener('glass:layout', collect);
  root.addEventListener('transitionrun', () => wake(700));
  root.addEventListener('animationstart', () => wake(900));
  if (!still) root.addEventListener('pointerdown', (e) => {
    const el = e.target.closest?.('[data-glass]'), p = el && panels.find((x) => x.el === el);
    if (!p) return;
    const r = el.getBoundingClientRect();
    p.drop = { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() / 1000 };
    ask();
  });
  sheet.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; ready = false; document.documentElement.classList.remove('glass-on'); });
  sheet.addEventListener('webglcontextrestored', () => { setUp(); lost = false; fresh = true; wake(100); });

  collect();
  return { draw: () => { fresh = true; draw(); }, get panels() { return panels.length; }, wake };
}
