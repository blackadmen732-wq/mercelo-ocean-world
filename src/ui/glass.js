/**
 * Optical glass for HTML panels (subscription cards, buttons, toggles).
 *
 * The glass itself is drawn by the ocean engine's final pass, from the same
 * frame it already renders: no second renderer, no blur, no extra copy of the
 * scene, no reading pixels back to the CPU. This file only tells the engine
 * where the panels are and when someone presses one.
 *
 * Mark any element with data-glass (optionally data-glass-radius="24").
 * Text and buttons stay real HTML on top, so they're sharp and accessible.
 */
export function attachGlass(engine, { root = document, reducedMotion = false } = {}) {
  const els = () => [...root.querySelectorAll('[data-glass]')].filter((el) => el.offsetParent !== null && el.getBoundingClientRect().bottom > 0 && el.getBoundingClientRect().top < window.innerHeight).slice(0, 10);
  let dirtyUntil = performance.now() + 500;
  const press = new Map();

  const markDirty = (ms = 120) => { dirtyUntil = Math.max(dirtyUntil, performance.now() + ms); };
  window.addEventListener('resize', () => markDirty(300));
  window.addEventListener('scroll', () => markDirty(200), { passive: true, capture: true });
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => markDirty(200)) : null;

  function observeAll() {
    if (!ro) return;
    ro.disconnect();
    els().forEach((el) => ro.observe(el));
  }
  observeAll();
  // pages re-render (monthly/yearly switch): pick up the new elements
  document.addEventListener('glass:layout', () => { observeAll(); markDirty(400); });
  // a card lifting on hover or rising in moves without resizing: follow it every frame
  const follow = (e) => { if (e.target.closest && e.target.closest('[data-glass]')) markDirty(700); };
  root.addEventListener('transitionrun', follow);
  root.addEventListener('animationstart', follow);

  root.addEventListener('pointerdown', (e) => {
    const el = e.target.closest && e.target.closest('[data-glass]');
    if (!el) return;
    press.set(el, 1);
    if (!reducedMotion) engine.glassRipple(e.clientX, e.clientY, 1);
    markDirty(600);
  });
  const release = () => { press.forEach((v, k) => press.set(k, 0.999)); markDirty(600); };
  root.addEventListener('pointerup', release);
  root.addEventListener('pointercancel', release);

  let last = [];
  let lastCheck = 0;
  function update() {
    const now = performance.now();
    // Ease press amount back to 0 (spring-like) for a small "give" when tapped
    let animating = false;
    press.forEach((v, k) => {
      if (v > 0 && v < 1) {
        const nv = v * 0.86;
        press.set(k, nv < 0.01 ? 0 : nv);
        animating = true;
      }
    });
    // Outside the dirty window still re-check a few times a second (cheap: a handful of rects),
    // so a slow first frame or a missed layout event never leaves the glass off
    if (now > dirtyUntil && !animating && now - lastCheck < 250) return;
    lastCheck = now;
    const list = els().map((el) => {
      const r = el.getBoundingClientRect();
      const gr = el.dataset.glassRadius;
      const radius = gr !== undefined && gr !== '' ? parseFloat(gr) : parseFloat(getComputedStyle(el).borderTopLeftRadius) || 24;
      return { x: r.left, y: r.top, w: r.width, h: r.height, r: radius, tint: parseFloat(el.dataset.glassTint || '0') || 0, press: press.get(el) || 0 };
    });
    last = list;
    engine.setGlass(list);
  }

  function setVisible(on) {
    if (!on) engine.setGlass([]);
    observeAll();
    markDirty(500);
  }

  return { update, setVisible, get rects() { return last; } };
}
