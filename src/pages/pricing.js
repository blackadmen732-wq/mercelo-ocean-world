/**
 * Mercelo's two subscription pages over the ocean world, each its own page:
 *   plans.html    -> Mila plans (Essential, Business, Pro), monthly or yearly
 *   websites.html -> Websites (Launch, Growth, Commerce), built and run for you
 * Plans, prices and wording come from the app's own lib/plans.js and lib/pricing.js
 * (copied into ./data from blackadmen732-wq/mercelo, branch fix/plans-and-website-request).
 * Buttons go where the app's own pricing page sends signed-out visitors.
 */
import { PLANS, PLAN_ORDER, WEBSITES } from './data/plans.js';
import { LIMITS, CARD_FEATURES, COMPARE } from './data/pricing.js';

const APP = 'https://mercelo.app';
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
const check = '<svg class="pg-ck" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>';
const YEARLY_SAVING = Math.round((1 - PLANS.business.yearly / (PLANS.business.monthly * 12)) * 100);

// Same key and shape the app's lib/plan-pick.js reads, so the pick carries over on mercelo.app
function savePick(plan, yearly) {
  try {
    localStorage.setItem('mercelo-plan-pick', JSON.stringify({ plan, accounts: 0, yearly: !!yearly, at: Date.now() }));
  } catch (_) {
    /* private mode */
  }
}

function nav(current) {
  return `<nav class="pg-nav" aria-label="Pricing">
    <a href="./plans.html" data-glass data-glass-radius="12"${current === 'plans' ? ' aria-current="page"' : ''}>Mila plans</a>
    <a href="./websites.html" data-glass data-glass-radius="12"${current === 'sites' ? ' aria-current="page"' : ''}>Websites</a>
  </nav>`;
}

function planCard(id, yearly) {
  const p = PLANS[id];
  const feats = CARD_FEATURES[id].filter(([, soon]) => !soon).map(([f]) => `<li>${check}${esc(f)}</li>`).join('');
  const next = CARD_FEATURES[id].filter(([, soon]) => soon).map(([f]) => f);
  return `<article class="pg-card${p.recommended ? ' rec' : ''}" data-glass data-glass-radius="24">
    ${p.recommended ? '<span class="pg-badge">Best value</span>' : ''}
    <h2>${esc(p.name)}</h2>
    <p class="pg-tag">${esc(p.tagline)}</p>
    <p class="pg-price"><b>$${yearly ? p.yearly : p.monthly}</b><span>${yearly ? 'per year, 2 months free' : 'per month'}</span></p>
    <a class="pg-cta" data-glass data-glass-radius="999" data-plan="${id}" href="${APP}/login?plan=${id}${yearly ? '&amp;yearly=1' : ''}">Get started</a>
    <ul class="pg-limits">${LIMITS(p).map(([big, small]) => `<li><b>${esc(big)}</b>${small ? `<span>${esc(small)}</span>` : ''}</li>`).join('')}</ul>
    <ul class="pg-feats">${feats}</ul>
    ${next.length ? `<p class="pg-next"><b>Coming next</b>${esc(next.join(', '))}</p>` : ''}
  </article>`;
}

function siteCard(w) {
  const coming = w.coming || [];
  return `<article class="pg-card${w.recommended ? ' rec' : ''}" data-glass data-glass-radius="24">
    ${w.recommended ? '<span class="pg-badge">Best value</span>' : ''}
    <h2>${esc(w.name)}</h2>
    <p class="pg-tag">${esc(w.tagline)}</p>
    <p class="pg-price"><b>$${w.monthly}</b><span>per month</span></p>
    <p class="pg-build">+ $${w.build} to build it</p>
    <a class="pg-cta" data-glass data-glass-radius="999" href="${APP}/websites/request?plan=${w.id}">Request this website</a>
    <ul class="pg-feats">${w.features.map((f) => `<li>${check}${esc(f)}</li>`).join('')}</ul>
    ${coming.length ? `<p class="pg-next"><b>Coming next</b>${esc(coming.join(', '))}</p>` : ''}
  </article>`;
}

function compareTable() {
  const head = PLAN_ORDER.map((id) => `<th scope="col">${esc(PLANS[id].name)}</th>`).join('');
  const cell = (v) =>
    v === true
      ? `<td>${check}<span class="sr-only">Included</span></td>`
      : v === false
        ? '<td><span aria-hidden="true">–</span><span class="sr-only">Not included</span></td>'
        : `<td>${esc(v)}</td>`;
  const rows = COMPARE.map(
    (r) => `<tr><th scope="row">${esc(r.label)}${r.soon ? ' <span class="pg-soon">Soon</span>' : ''}</th>${r.values.map(cell).join('')}</tr>`
  ).join('');
  return `<details class="pg-compare"><summary>Compare every feature</summary><div class="pg-scroll"><table><thead><tr><th scope="col"><span class="sr-only">Feature</span></th>${head}</tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

export function renderPricingPage(root, kind) {
  let yearly = false;
  const draw = () => {
    if (kind === 'plans') {
      root.innerHTML = `${nav('plans')}
        <header class="pg-head"><h1>Pick how much Mila handles</h1><p>One price. No cut of your sales.</p></header>
        <div class="pg-period">
          <span class="${yearly ? '' : 'on'}">Monthly</span>
          <button type="button" role="switch" aria-checked="${yearly}" aria-label="Pay yearly" class="pg-switch" data-glass data-glass-radius="999"><span></span></button>
          <span class="${yearly ? 'on' : ''}">Yearly <em>Save ${YEARLY_SAVING}%</em></span>
        </div>
        <div class="pg-grid">${PLAN_ORDER.map((id) => planCard(id, yearly)).join('')}</div>
        ${compareTable()}`;
      root.querySelector('.pg-switch').addEventListener('click', () => {
        yearly = !yearly;
        draw();
      });
      root.querySelectorAll('[data-plan]').forEach((a) => a.addEventListener('click', () => savePick(a.dataset.plan, yearly)));
    } else {
      root.innerHTML = `${nav('sites')}
        <header class="pg-head"><h1>Your website, built and run for you</h1><p>One price. No cut of your sales.</p></header>
        <p class="pg-lede">Pick a plan. We design it, build it and keep it running.</p>
        <div class="pg-grid">${WEBSITES.map(siteCard).join('')}</div>
        <p class="pg-promise">Nothing is charged when you send a request. We reply by email to plan your site. Mila plans are separate, and domain renewals are billed at cost.</p>`;
    }
    root.dispatchEvent(new CustomEvent('glass:layout', { bubbles: true }));
  };
  draw();
}
