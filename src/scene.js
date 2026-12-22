/**
 * The beach behind the plan pages.
 *
 * The picture is a real photo of a real sunrise (Umhlanga beach, by Greg Zaal, Poly Haven, CC0).
 * It can move: name a muted film that starts and ends on the photo in FILMS below and it plays over it.
 * None was made (this direction is parked, see HANDOFF.md), so the photo is what shows. No 3D engine is loaded here.
 *
 * Tall screens and wide screens each have their own film and still picture. The still shows first,
 * and stays for people who ask for less motion or save data, or if the phone refuses to play films.
 */
export const FILMS = {
  tall: { film: '', w: 1080, h: 2376, sun: [0.5, 0.33] },
  wide: { film: '', w: 1920, h: 1200, sun: [0.5, 0.435] },
};
export const TALL = '(max-aspect-ratio: 4/5)';

export function wantsStill() {
  const c = navigator.connection || {};
  return matchMedia('(prefers-reduced-motion: reduce)').matches || !!c.saveData || /(^|-)2g$/.test(c.effectiveType || '') || new URLSearchParams(location.search).has('still');
}

export function startScene({ still = wantsStill() } = {}) {
  const img = document.getElementById('world-poster'), video = document.getElementById('world-film');
  const query = matchMedia(TALL), listeners = [];
  let shape = query.matches ? 'tall' : 'wide', live = false;
  const tell = () => listeners.forEach((f) => f());

  // Put the sun in the open sky between the buttons and the cards, on any screen: the picture is made
  // just big enough to still cover the whole window from there.
  const tallest = document.createElement('div');
  tallest.style.cssText = 'position:fixed;top:0;height:100vh;height:100lvh;visibility:hidden;pointer-events:none';
  document.body.append(tallest);
  function place() {
    const f = FILMS[shape], from = document.querySelector('.pg-pills'), to = document.querySelector('.pg-cards');
    const vw = document.documentElement.clientWidth, vh = Math.max(tallest.offsetHeight, window.innerHeight);
    let y = vh * f.sun[1];
    if (from && to) {
      const top = (el) => (el ? el.offsetTop + top(el.offsetParent) : 0); // where it rests, not where it is while it slides in
      y = (top(from) + from.offsetHeight + Math.min(...[...to.querySelectorAll('.pg-card, .pg-badge')].map(top))) / 2;
    }
    const h = Math.ceil(Math.max(y / f.sun[1], (vh - y) / (1 - f.sun[1]), (vw * f.h) / f.w)), w = (h * f.w) / f.h;
    const at = { left: `${vw / 2 - w * f.sun[0]}px`, top: `${y - h * f.sun[1]}px`, width: `${w}px`, height: `${h}px` };
    Object.assign(img.style, at);
    Object.assign(video.style, at);
    tell();
  }

  function stop() {
    live = false;
    video.classList.remove('on');
  }
  function play() {
    const { film } = FILMS[shape];
    if (still || !film) return;
    if (video.getAttribute('src') !== film) { stop(); video.src = film; }
    video.play().catch(stop); // a phone saving battery may say no: the still picture stays
  }
  // Each new film picture, once; browsers without that signal are asked on every screen refresh
  const step = video.requestVideoFrameCallback
    ? (f) => video.requestVideoFrameCallback(f)
    : (f) => requestAnimationFrame(f);
  let last = -1;
  function onPicture() {
    if (!video.paused && video.currentTime !== last && video.readyState >= 2) {
      last = video.currentTime;
      if (!live) { live = true; video.classList.add('on'); }
      tell();
    }
    step(onPicture);
  }

  query.addEventListener('change', () => { shape = query.matches ? 'tall' : 'wide'; stop(); place(); play(); });
  let width = 0;
  const resized = () => { if (window.innerWidth !== width) { width = window.innerWidth; place(); } }; // not when only the address bar moves
  window.addEventListener('resize', resized);
  document.fonts?.ready.then(place);
  place();
  img.addEventListener('load', tell);
  document.addEventListener('visibilitychange', () => { if (document.hidden) video.pause(); else play(); });
  video.addEventListener('emptied', stop);
  if (!still) { play(); step(onPicture); }
  // some phones only allow a film after the first touch
  const nudge = () => { if (!still && video.paused) play(); };
  ['touchend', 'click'].forEach((e) => document.addEventListener(e, nudge, { passive: true }));

  return {
    still,
    get live() { return live; },
    onFrame: (f) => listeners.push(f),
    /** what the glass should bend right now */
    source() {
      if (live && video.readyState >= 2) return { node: video, w: video.videoWidth, h: video.videoHeight };
      return img.complete && img.naturalWidth ? { node: img, w: img.naturalWidth, h: img.naturalHeight } : { node: null };
    },
    /** where the whole picture sits in the window (parts of it hang outside) */
    box() {
      const r = img.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    },
    sun() {
      const f = FILMS[shape], b = this.box();
      return { x: b.x + b.w * f.sun[0], y: b.y + b.h * f.sun[1] };
    },
  };
}
