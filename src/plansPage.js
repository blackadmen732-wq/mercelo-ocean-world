/** The two plan pages: the page itself first, then the film, then the glass. */
import { renderPricingPage } from './pages/pricing.js';
import { startScene } from './scene.js';
import { createLiquidGlass } from './glass/liquidGlass.js';

const main = document.getElementById('pricing');
renderPricingPage(main, main.dataset.kind);
const scene = startScene();
let glass = null;
try {
  glass = createLiquidGlass(scene, { still: scene.still });
} catch (err) {
  console.warn('The glass could not start; the browser draws a simpler one', err);
}
if (!glass) document.documentElement.classList.add('glass-plain');
window.__page = { scene, glass };
