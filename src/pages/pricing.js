/**
 * Mercelo's two subscription pages over the ocean world, each its own page:
 *   plans.html    -> Mila plans (Essential, Business, Pro), monthly or yearly, plus "Make it yours"
 *   websites.html -> Websites (Launch, Growth, Commerce), built and run for you
 *
 * Built from the app's own pricing page (blackadmen732-wq/mercelo: components/Pricing.jsx,
 * PlanArt.jsx, PlanBuilder.jsx, Ink.jsx, app/pricing.css): the Mercelo header and footer, the
 * plan drawings (Mila's branches to each connected account, the website that grows into a shop),
 * the plan cards side by side on every screen (compact columns on phones, with the compare table
 * lined up under them), and the plan builder with its hand-written bill. Plans, prices and wording
 * come from the app's lib/plans.js and lib/pricing.js (copied into ./data). Every button goes to
 * the same place in the Mercelo app.
 */
import { PLANS, PLAN_ORDER, WEBSITES, EXTRA_SLOT_PRICE, MAX_EXTRA_SLOTS, CONVERSATION_PACK, buildQuote } from './data/plans.js';
import { LIMITS, CARD_FEATURES, COMPARE } from './data/pricing.js';
import { planArt } from './planArt.js';

const APP = 'https://mercelo.app';
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
const fmt = (n) => n.toLocaleString('en-US');
const check = '<svg class="pg-ck" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>';
const YEARLY_SAVING = Math.round((1 - PLANS.business.yearly / (PLANS.business.monthly * 12)) * 100);
const MAX_PACKS = 20; // the app's buildQuote caps conversation packs at 20
const priceOf = (p, yearly) => (yearly ? p.yearly : p.monthly);

// Same key and shape the app's lib/plan-pick.js reads, so the pick carries over on mercelo.app
function savePick(plan, yearly, accounts = 0) {
  try {
    localStorage.setItem('mercelo-plan-pick', JSON.stringify({ plan, accounts, yearly: !!yearly, at: Date.now() }));
  } catch (_) {
    /* private mode */
  }
}

const wordmark = (cls = '') =>
  `<a class="wordmark ${cls}" href="${APP}/" aria-label="Mercelo home"><img src="./wordmark.png" alt="" width="1411" height="282"/><span class="wordmark-dot"></span></a>`;

function header() {
  return `<header class="pg-top">
    <div class="pg-top-inner">
      ${wordmark()}
      <nav class="pg-links" aria-label="Main">
        <a class="pg-plain pg-how" href="${APP}/#how">How it works</a>
        <a class="pg-plain pg-pricing" href="./plans.html" aria-current="page">Pricing</a>
        <a class="pg-plain pg-signin" href="${APP}/login">Sign in</a>
        <a class="btn btn-ink" href="${APP}/login">Get started</a>
      </nav>
    </div>
  </header>`;
}

function footer() {
  return `<footer class="pg-foot">
    <div class="pg-foot-inner">
      ${wordmark('small')}
      <p><a href="./plans.html">Pricing</a></p>
      <p><a href="./websites.html">Websites</a></p>
      <p><a href="${APP}/login">Sign in</a></p>
      <p><a href="${APP}/privacy">Privacy</a></p>
      <p><a href="${APP}/terms">Terms</a></p>
      <p>© 2026 Mercelo</p>
    </div>
  </footer>`;
}

// The two tabs: one glass pill, the lit half slides to the page you're on
function tabs(current) {
  return `<div class="pg-tabs" data-glass data-glass-radius="16" data-glass-tint="0">
    <a href="./plans.html"${current === 'plans' ? ' aria-current="page"' : ''}>Mila plans</a>
    <a href="./websites.html"${current === 'sites' ? ' aria-current="page"' : ''}>Websites</a>
    <span class="pg-tab-pill at-${current}" aria-hidden="true"></span>
  </div>`;
}

function planCard(id) {
  const p = PLANS[id];
  const feats = CARD_FEATURES[id].filter(([, soon]) => !soon).map(([f]) => `<li>${check}${esc(f)}</li>`).join('');
  const next = CARD_FEATURES[id].filter(([, soon]) => soon).map(([f]) => f);
  return `<article class="pg-card${p.recommended ? ' rec' : ''}" data-glass data-glass-radius="22" data-glass-tint="0">
    ${p.recommended ? '<span class="pg-badge">Best value</span>' : ''}
    ${planArt(id)}
    <h2 class="pg-name">${esc(p.name)}</h2>
    <p class="pg-tag">${esc(p.tagline)}</p>
    <p class="pg-price" data-price="${id}"><b>$${p.monthly}</b><span>per month</span></p>
    <a class="btn ${p.recommended ? 'btn-brick' : 'btn-ink'} pg-cta" data-plan="${id}" href="${APP}/login?plan=${id}">Get started</a>
    <ul class="pg-limits">${LIMITS(p).map(([big, small]) => `<li><b>${esc(big)}</b>${small ? `<span>${esc(small)}</span>` : ''}</li>`).join('')}</ul>
    <ul class="pg-feats">${feats}</ul>
    ${next.length ? `<p class="pg-next"><b>Coming next</b>${esc(next.join(', '))}</p>` : ''}
  </article>`;
}

function siteCard(w) {
  const coming = w.coming || [];
  return `<article class="pg-card pg-site${w.recommended ? ' rec' : ''}" data-glass data-glass-radius="22" data-glass-tint="0">
    ${w.recommended ? '<span class="pg-badge">Best value</span>' : ''}
    ${planArt(w.id)}
    <h2 class="pg-name">${esc(w.name)}</h2>
    <p class="pg-tag">${esc(w.tagline)}</p>
    <p class="pg-price"><b>$${w.monthly}</b><span>per month</span></p>
    <p class="pg-build">+ $${w.build} <span>to build it</span></p>
    <a class="btn ${w.recommended ? 'btn-brick' : 'btn-ink'} pg-cta" href="${APP}/websites/request?plan=${w.id}">Request this website</a>
    <ul class="pg-feats">${w.features.map((f) => `<li>${check}${esc(f)}</li>`).join('')}</ul>
    ${coming.length ? `<p class="pg-next"><b>Coming next</b>${esc(coming.join(', '))}</p>` : ''}
  </article>`;
}

// The three cards always sit side by side; on phones they become compact columns (see styles.css)
const cardGrid = (cardsHtml) => `<div class="pg-cards">${cardsHtml}</div>`;

// A few card features have no row in the app's table. On phones the table is where the details
// live (the compact cards only keep the main limit), so give those a row too, from the card lists.
const CARD_ONLY_ROWS = ['Team inbox', 'Context for each account', 'Team roles and permissions'];

function compareRows() {
  const extra = CARD_ONLY_ROWS.flatMap((label) => {
    const from = PLAN_ORDER.findIndex((id) => CARD_FEATURES[id].some(([f]) => f === label));
    if (from < 0 || COMPARE.some((r) => r.label === label)) return [];
    const soon = !!CARD_FEATURES[PLAN_ORDER[from]].find(([f]) => f === label)[1];
    return [{ label, soon, values: PLAN_ORDER.map((_, i) => i >= from) }];
  });
  const at = COMPARE.findIndex((r) => r.label === 'Support');
  return at < 0 ? [...COMPARE, ...extra] : [...COMPARE.slice(0, at), ...extra, ...COMPARE.slice(at)];
}

function compareTable() {
  const head = PLAN_ORDER.map((id) => `<th role="columnheader" scope="col" class="${PLANS[id].recommended ? 'rec' : ''}">${esc(PLANS[id].name)}</th>`).join('');
  const cell = (v, i) => {
    const id = PLAN_ORDER[i];
    const attrs = `role="cell"${PLANS[id].recommended ? ' class="rec"' : ''}`;
    return v === true
      ? `<td ${attrs}>${check}<span class="sr-only">Included</span></td>`
      : v === false
        ? `<td ${attrs}><span class="pg-no" aria-hidden="true">–</span><span class="sr-only">Not included</span></td>`
        : `<td ${attrs}>${esc(v)}</td>`;
  };
  const rows = compareRows()
    .map((r) => {
      // the card's note about which apps can connect goes under the accounts row
      const note = r.label === 'Connected accounts' ? LIMITS(PLANS[PLAN_ORDER[0]])[0][1] : '';
      const price = r.label === 'Price' ? ' data-price-row' : '';
      return `<tr role="row"${price}><th role="rowheader" scope="row">${esc(r.label)}${r.soon ? ' <span class="pg-soon">Soon</span>' : ''}${note ? `<small>${esc(note)}</small>` : ''}</th>${r.values.map(cell).join('')}</tr>`;
    })
    .join('');
  return `<details class="pg-compare" data-glass data-glass-radius="18" data-glass-tint="0"><summary>Compare every feature</summary><div class="pg-scroll"><table role="table"><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col"><span class="sr-only">Feature</span></th>${head}</tr></thead><tbody role="rowgroup">${rows}</tbody></table></div></details>`;
}

/* ---------- "Make it yours": pick a plan, add accounts and conversations, watch the bill write itself ---------- */
// The app's Ink motion: a word or number written in from left to right with a small nib riding the
// edge; a sentence that arrives word by word; a hand-made underline that redraws.
const written = (text, delay = 0) => `<span class="ink ink-d${delay}">${esc(text)}<i class="ink-nib" aria-hidden="true"></i></span>`;
const stream = (text) => `<span class="ink-stream">${text.split(' ').map((w) => `<span>${esc(w)} </span>`).join('')}</span>`;
const stroke = () =>
  '<svg class="ink-stroke" viewBox="0 0 120 10" preserveAspectRatio="none" aria-hidden="true"><path d="M2 7.2c14-3.4 30-4.6 47-3.9 15 .6 25 2.2 39 1.6 10-.4 19-1.8 30-3.4" pathLength="1"/></svg>';

function builderHtml() {
  return `<section class="pb" aria-labelledby="pb-title" data-glass data-glass-radius="20" data-glass-tint="0">
    <div class="pb-pick">
      <h2 id="pb-title" class="pb-title">Make it yours</h2>
      <p class="pb-sub">Start with a plan. Add accounts whenever you grow.</p>
      <div class="pb-plans" role="radiogroup" aria-label="Plan">
        ${PLAN_ORDER.map((id) => `<button type="button" role="radio" data-pb-plan="${id}"><b>${esc(PLANS[id].name)}</b><span data-pb-price="${id}"></span></button>`).join('')}
      </div>
      <div class="pb-rows">
        <div class="pb-row" data-pb-extra-row>
          <div class="pb-row-text"><b>Extra accounts</b><span data-pb-extra-note></span></div>
          <div class="pb-step" role="group" aria-label="Extra accounts">
            <button type="button" aria-label="Fewer extra accounts" data-pb-step="extra" data-d="-1">−</button>
            <output aria-live="polite" data-pb-out="extra">0</output>
            <button type="button" aria-label="More extra accounts" data-pb-step="extra" data-d="1">+</button>
          </div>
          <ol class="pb-pips" aria-hidden="true"></ol>
        </div>
        <div class="pb-row">
          <div class="pb-row-text"><b>Extra conversations</b><span>${fmt(CONVERSATION_PACK.size)} for $${CONVERSATION_PACK.price}, paid once, for a busy month</span></div>
          <div class="pb-step" role="group" aria-label="Conversation packs">
            <button type="button" aria-label="Fewer conversation packs" data-pb-step="packs" data-d="-1">−</button>
            <output aria-live="polite" data-pb-out="packs">0</output>
            <button type="button" aria-label="More conversation packs" data-pb-step="packs" data-d="1">+</button>
          </div>
        </div>
      </div>
    </div>
    <div class="pb-note" aria-live="polite">
      <p class="pb-stream"></p>
      <ul class="pb-lines"></ul>
      <div class="pb-total"><span></span><b></b></div>
      <a class="btn btn-brick pb-cta" href="${APP}/login">Start with this plan</a>
      <p class="pb-fine">Change it any time. No commission on your sales.</p>
    </div>
  </section>`;
}

function wireBuilder(root, getYearly) {
  const st = { plan: 'business', extra: 0, packs: 0 };
  const $ = (s) => root.querySelector(s);
  let lastTotal = null;
  const draw = (changed = true) => {
    const yearly = getYearly();
    const q = buildQuote(st.plan, { extra: st.extra, packs: st.packs, yearly });
    const plan = q.plan;
    st.extra = q.extra;
    root.querySelectorAll('[data-pb-plan]').forEach((b) => {
      const on = b.dataset.pbPlan === st.plan;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    PLAN_ORDER.forEach((id) => { $(`[data-pb-price="${id}"]`).textContent = `$${yearly ? PLANS[id].yearly : PLANS[id].monthly}/${yearly ? 'yr' : 'mo'}`; });
    $('[data-pb-extra-row]').classList.toggle('off', !plan.extraSlots);
    $('[data-pb-extra-note]').textContent = plan.extraSlots ? `$${EXTRA_SLOT_PRICE} a month each, on top of the ${plan.slots} included` : 'Business and Pro can add accounts';
    const outE = $('[data-pb-out="extra"]'), outP = $('[data-pb-out="packs"]');
    if (outE.textContent !== String(q.extra)) { outE.textContent = q.extra; outE.style.animation = 'none'; void outE.offsetWidth; outE.style.animation = ''; }
    if (outP.textContent !== String(q.packs)) { outP.textContent = q.packs; outP.style.animation = 'none'; void outP.offsetWidth; outP.style.animation = ''; }
    root.querySelectorAll('[data-pb-step]').forEach((b) => {
      const k = b.dataset.pbStep, d = +b.dataset.d, v = k === 'extra' ? q.extra : q.packs, max = k === 'extra' ? MAX_EXTRA_SLOTS : MAX_PACKS;
      b.disabled = (k === 'extra' && !plan.extraSlots) || (d < 0 ? v <= 0 : v >= max);
    });
    const shown = Math.min(q.slots, 30);
    $('.pb-pips').innerHTML = Array.from({ length: shown }, (_, i) => `<li class="${i >= plan.slots ? 'add' : ''}"></li>`).join('') + (q.slots > shown ? `<li class="more">+${q.slots - shown}</li>` : '');
    if (!changed) return;
    const summary = `${q.slots === 1 ? '1 account' : `${q.slots} accounts`}, ${fmt(q.conversations + q.packConversations)} conversations${q.packs ? ' this month' : ' a month'} and ${q.seats === 1 ? '1 team member' : `${q.seats} team members`}.`;
    $('.pb-stream').innerHTML = stream(summary);
    $('.pb-lines').innerHTML =
      q.lines.map((l, i) => `<li><span>${esc(l.label)}</span>${written(`$${fmt(l.amount)}`, Math.min(i, 2))}</li>`).join('') +
      (q.once > 0 ? `<li class="once"><span>${fmt(q.packConversations)} more conversations, once</span>${written(`$${fmt(q.once)}`, 1)}</li>` : '');
    $('.pb-total').innerHTML = `<span>Each ${q.per}</span><b>${written(`$${fmt(q.recurring)}`, 2)}</b>${lastTotal !== q.recurring ? stroke() : $('.pb-total .ink-stroke')?.outerHTML || stroke()}`;
    lastTotal = q.recurring;
    const cta = $('.pb-cta');
    cta.href = `${APP}/login?plan=${st.plan}${q.extra ? `&accounts=${q.extra}` : ''}${yearly ? '&yearly=1' : ''}`;
    cta.onclick = () => savePick(st.plan, yearly, q.extra);
  };
  const radios = [...root.querySelectorAll('[data-pb-plan]')];
  radios.forEach((b, i) => {
    b.addEventListener('click', () => { st.plan = b.dataset.pbPlan; draw(); });
    b.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const next = radios[(i + d + radios.length) % radios.length];
      next.focus();
      next.click();
    });
  });
  // - / + buttons: one click is one step (mouse, finger, keyboard, screen reader); holding keeps
  // counting, a little faster the longer it is held. Scrolling over a button doesn't count.
  root.querySelectorAll('[data-pb-step]').forEach((b) => {
    let timer = 0, held = false;
    const stop = () => { clearTimeout(timer); timer = 0; };
    const bump = () => {
      const k = b.dataset.pbStep, before = st[k];
      st[k] = Math.max(0, Math.min(k === 'extra' ? MAX_EXTRA_SLOTS : MAX_PACKS, st[k] + +b.dataset.d));
      if (st[k] !== before) draw();
      return st[k] !== before;
    };
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      stop();
      held = false;
      let delay = 380;
      const repeat = () => {
        held = true;
        if (!bump() || b.disabled) return;
        delay = Math.max(70, delay * 0.78);
        timer = setTimeout(repeat, delay);
      };
      timer = setTimeout(repeat, delay);
    });
    ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((ev) => b.addEventListener(ev, stop));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    b.addEventListener('click', (e) => { if (!held || e.detail === 0) bump(); held = false; });
  });
  draw();
  return draw;
}

export function renderPricingPage(root, kind) {
  let yearly = false;
  document.body.classList.add('pg-body');
  document.body.insertAdjacentHTML('afterbegin', header());
  if (kind === 'plans') {
    root.innerHTML = `<section class="pg-stage" aria-labelledby="pg-title">
        <header class="pg-hero">
          <h1 id="pg-title" class="pg-title">Pick how much Mila handles</h1>
          <p class="pg-lede">One price. No cut of your sales.</p>
          ${tabs('plans')}
        </header>
        <div class="pg-period" data-glass data-glass-radius="999" data-glass-tint="0">
          <span class="on" data-period="m">Monthly</span>
          <button type="button" role="switch" aria-checked="false" aria-label="Pay yearly" class="pg-switch"><span></span></button>
          <span data-period="y">Yearly <em>Save ${YEARLY_SAVING}%</em></span>
        </div>
        ${cardGrid(PLAN_ORDER.map(planCard).join(''))}
        ${compareTable()}
        ${builderHtml()}
      </section>`;
    const redrawBuilder = wireBuilder(root, () => yearly);
    const sw = root.querySelector('.pg-switch');
    const setYearly = (on) => {
      if (on === yearly) return;
      yearly = on;
      sw.setAttribute('aria-checked', String(yearly));
      root.querySelector('[data-period="m"]').classList.toggle('on', !yearly);
      root.querySelector('[data-period="y"]').classList.toggle('on', yearly);
      PLAN_ORDER.forEach((id) => {
        const p = PLANS[id];
        const el = root.querySelector(`[data-price="${id}"]`);
        el.innerHTML = `<b>$${priceOf(p, yearly)}</b><span>${yearly ? 'per year<span class="pg-free">, 2 months free</span>' : 'per month'}</span>`;
        el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
        const a = root.querySelector(`.pg-cta[data-plan="${id}"]`);
        a.href = `${APP}/login?plan=${id}${yearly ? '&yearly=1' : ''}`;
      });
      root.querySelectorAll('[data-price-row] td').forEach((td, i) => { td.textContent = `$${priceOf(PLANS[PLAN_ORDER[i]], yearly)}/${yearly ? 'yr' : 'mo'}`; });
      redrawBuilder();
    };
    sw.addEventListener('click', () => setYearly(!yearly));
    // the words Monthly / Yearly work too
    root.querySelector('[data-period="m"]').addEventListener('click', () => setYearly(false));
    root.querySelector('[data-period="y"]').addEventListener('click', () => setYearly(true));
    root.querySelector('.pg-compare').addEventListener('toggle', () => root.dispatchEvent(new CustomEvent('glass:layout', { bubbles: true })));
    root.querySelectorAll('.pg-cta[data-plan]').forEach((a) => a.addEventListener('click', () => savePick(a.dataset.plan, yearly)));
  } else {
    root.innerHTML = `<section class="pg-stage" aria-labelledby="pg-title">
        <header class="pg-hero">
          <h1 id="pg-title" class="pg-title">Your website, built and run for you</h1>
          <p class="pg-lede">One price. No cut of your sales.</p>
          ${tabs('sites')}
          <p class="pg-sites-lede">Pick a plan. We design it, build it and keep it running.</p>
        </header>
        ${cardGrid(WEBSITES.map(siteCard).join(''))}
        <p class="pg-promise" data-glass data-glass-radius="16" data-glass-tint="0">Nothing is charged when you send a request. We reply by email to plan your site. Mila plans are separate, and domain renewals are billed at cost.</p>
      </section>`;
  }
  root.insertAdjacentHTML('afterend', footer());
  // the dot of the logo hops when the logo is hovered, as on mercelo.app
  document.querySelectorAll('.wordmark').forEach((w) => w.addEventListener('pointerenter', () => {
    const d = w.querySelector('.wordmark-dot');
    d.classList.remove('hop'); void d.offsetWidth; d.classList.add('hop');
  }));
  root.dispatchEvent(new CustomEvent('glass:layout', { bubbles: true }));
}
