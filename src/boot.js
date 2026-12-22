/**
 * Tiny first script: checks the device before downloading the 3D engine.
 * Weak devices, data saver and reduced-motion visitors keep the still picture
 * and never download the engine at all.
 */
import { probeDevice, pickTier } from './engine/deviceProfile.js';
import { renderPricingPage } from './pages/pricing.js';

// Plan cards are usable straight away, before any 3D has loaded
const pricingRoot = document.getElementById('pricing');
if (pricingRoot) renderPricingPage(pricingRoot, pricingRoot.dataset.kind);

const qs = new URLSearchParams(window.location.search);
const forced = qs.get('quality');
const valid = ['static', 'lightweight', 'balanced', 'cinematic'];
const pick = pickTier(probeDevice(), { forced: valid.includes(forced) ? forced : null });

function showStill(reasons) {
  document.documentElement.classList.add('world-static');
  const hud = document.getElementById('world-hud');
  if (hud) hud.style.display = 'none';
  window.__world = { mode: 'static', reasons };
}

if (pick.tier === 'static') {
  showStill(pick.reasons);
} else {
  // if the 3D code can't download or start, keep the still picture with fully drawn cards
  import('./main.js').catch((err) => {
    console.warn('3D world did not load', err);
    showStill(['3D world failed to load']);
  });
}
