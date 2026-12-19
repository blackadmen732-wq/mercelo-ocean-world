/**
 * Tiny first script: checks the device before downloading the 3D engine.
 * Weak devices, data saver and reduced-motion visitors keep the still picture
 * and never download the engine at all.
 */
import { probeDevice, pickTier } from './engine/deviceProfile.js';

const qs = new URLSearchParams(window.location.search);
const forced = qs.get('quality');
const valid = ['static', 'lightweight', 'balanced', 'cinematic'];
const pick = pickTier(probeDevice(), { forced: valid.includes(forced) ? forced : null });

if (pick.tier === 'static') {
  document.documentElement.classList.add('world-static');
  const hud = document.getElementById('world-hud');
  if (hud) hud.style.display = 'none';
  const plans = document.getElementById('plans');
  if (plans && (qs.get('plans') === '1' || document.body.dataset.plans === 'on')) plans.hidden = false;
  window.__world = { mode: 'static', reasons: pick.reasons };
} else {
  import('./main.js');
}
