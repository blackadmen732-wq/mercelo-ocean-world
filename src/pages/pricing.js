/**
 * Mercelo's two subscription pages over the ocean world, each its own page:
 *   plans.html    -> Mila plans (Essential, Business, Pro), monthly or yearly, plus "Make it yours"
 *   websites.html -> Websites (Launch, Growth, Commerce), built and run for you
 *
 * Built from the app's own pricing page (blackadmen732-wq/mercelo: components/Pricing.jsx,
 * PlanArt.jsx, PlanBuilder.jsx, Ink.jsx, app/pricing.css): the Mercelo header and footer, the
 * plan drawings (Mila's branches to each connected account, the website that grows into a shop),
 * the swipeable card rail on phones, the plan builder with its hand-written bill, and the
 * compare table. Plans, prices and wording come from the app's lib/plans.js and lib/pricing.js
 * (copied into ./data). Every button goes to the same place in the Mercelo app.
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
const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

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
        <a class="btn btn-cream" href="${APP}/login">Get started</a>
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
  return `<div class="pg-tabs" data-glass data-glass-radius="14" data-glass-tint="0.7">
    <a href="./plans.html"${current === 'plans' ? ' aria-current="page"' : ''}>Mila plans</a>
    <a href="./websites.html"${current === 'sites' ? ' aria-current="page"' : ''}>Websites</a>
    <span class="pg-tab-pill at-${current}" aria-hidden="true"></span>
  </div>`;
}

function planCard(id) {
  const p = PLANS[id];
  const feats = CARD_FEATURES[id].filter(([, soon]) => !soon).map(([f]) => `<li>${check}${esc(f)}</li>`).join('');
  const next = CARD_FEATURES[id].filter(([, soon]) => soon).map(([f]) => f);
  return `<article class="pg-card${p.recommended ? ' rec' : ''}" data-glass data-glass-radius="22" data-glass-tint="${p.recommended ? 0.74 : 0.8}">
    ${p.recommended ? '<span class="pg-badge">Best value</span>' : ''}
    ${planArt(id)}
    <h2 class="pg-name">${esc(p.name)}</h2>
    <p class="pg-tag">${esc(p.tagline)}</p>
    <p class="pg-price" data-price="${id}"><b>$${p.monthly}</b><span>per month</span></p>
    <a class="btn ${p.recommended ? 'btn-brick' : 'btn-ivory'} pg-cta" data-plan="${id}" href="${APP}/login?plan=${id}">Get started</a>
    <ul class="pg-limits">${LIMITS(p).map(([big, small]) => `<li><b>${esc(big)}</b>${small ? `<span>${esc(small)}</span>` : ''}</li>`).join('')}</ul>
    <ul class="pg-feats">${feats}</ul>
    ${next.length ? `<p class="pg-next"><b>Coming next</b>${esc(next.join(', '))}</p>` : ''}
  </article>`;
}

function siteCard(w) {
  const coming = w.coming || [];
  return `<article class="pg-card${w.recommended ? ' rec' : ''}" data-glass data-glass-radius="22" data-glass-tint="${w.recommended ? 0.74 : 0.8}">
    ${w.recommended ? '<span class="pg-badge">Best value</span>' : ''}
    ${planArt(w.id)}
    <h2 class="pg-name">${esc(w.name)}</h2>
    <p class="pg-tag">${esc(w.tagline)}</p>
    <p class="pg-price"><b>$${w.monthly}</b><span>per month</span></p>
    <p class="pg-build">+ $${w.build} to build it</p>
    <a class="btn ${w.recommended ? 'btn-brick' : 'btn-ivory'} pg-cta" href="${APP}/websites/request?plan=${w.id}">Request this website</a>
    <ul class="pg-feats">${w.features.map((f) => `<li>${check}${esc(f)}</li>`).join('')}</ul>
    ${coming.length ? `<p class="pg-next"><b>Coming next</b>${esc(coming.join(', '))}</p>` : ''}
  </article>`;
}

// Cards side by side on a wide screen; on a narrow one a swipeable rail that opens on the
// recommended plan, centred in front, the others tucked behind it on either side.
function rail(cardsHtml, names) {
  return `<div class="pg-cards">${cardsHtml}</div>
    <div class="pg-dots">${names.map((n) => `<button type="button" aria-label="Show ${esc(n)}"></button>`).join('')}</div>`;
}

function wireRail(root) {
  const el = root.querySelector('.pg-cards');
  const dots = [...root.querySelectorAll('.pg-dots button')];
  const cards = [...el.children];
  const center = (i) => cards[i].offsetLeft - (el.clientWidth - cards[i].offsetWidth) / 2;
  const rec = Math.max(0, cards.findIndex((c) => c.classList.contains('rec')));
  const setActive = (best) => {
    cards.forEach((c, i) => c.classList.toggle('pg-front', i === best));
    dots.forEach((d, i) => d.setAttribute('aria-current', String(i === best)));
  };
  let raf = 0;
  const onScroll = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const mid = el.scrollLeft + el.clientWidth / 2;
      let best = 0, dist = Infinity;
      cards.forEach((c, i) => { const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid); if (d < dist) { dist = d; best = i; } });
      setActive(best);
      root.dispatchEvent(new CustomEvent('glass:layout', { bubbles: true }));
    });
  };
  const sync = () => {
    if (el.scrollWidth > el.clientWidth + 4) el.scrollLeft = center(rec);
    onScroll();
  };
  requestAnimationFrame(sync);
  window.addEventListener('resize', sync);
  el.addEventListener('scroll', onScroll, { passive: true });
  dots.forEach((d, i) => d.addEventListener('click', () => el.scrollTo({ left: center(i), behavior: reduceMotion() ? 'auto' : 'smooth' })));
}

function compareTable() {
  const head = PLAN_ORDER.map((id) => `<th scope="col" class="${PLANS[id].recommended ? 'rec' : ''}">${esc(PLANS[id].name)}</th>`).join('');
  const cell = (v, i) => {
    const rc = PLANS[PLAN_ORDER[i]].recommended ? ' class="rec"' : '';
    return v === true
      ? `<td${rc}>${check}<span class="sr-only">Included</span></td>`
      : v === false
        ? `<td${rc}><span class="pg-no" aria-hidden="true">–</span><span class="sr-only">Not included</span></td>`
        : `<td${rc}>${esc(v)}</td>`;
  };
  const rows = COMPARE.map(
    (r) => `<tr><th scope="row">${esc(r.label)}${r.soon ? ' <span class="pg-soon">Soon</span>' : ''}</th>${r.values.map(cell).join('')}</tr>`
  ).join('');
  return `<details class="pg-compare" data-glass data-glass-radius="14" data-glass-tint="0.82"><summary>Compare every feature</summary><div class="pg-scroll"><table><thead><tr><th scope="col"><span class="sr-only">Feature</span></th>${head}</tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

/* ---------- "Make it yours": pick a plan, add accounts and conversations, watch the bill write itself ---------- */
// The app's Ink motion: a word or number written in from left to right with a small nib riding the
// edge; a sentence that arrives word by word; a hand-made underline that redraws.
const written = (text, delay = 0) => `<span class="ink ink-d${delay}">${esc(text)}<i class="ink-nib" aria-hidden="true"></i></span>`;
const stream = (text) => `<span class="ink-stream">${text.split(' ').map((w) => `<span>${esc(w)} </span>`).join('')}</span>`;
const stroke = () =>
  '<svg class="ink-stroke" viewBox="0 0 120 10" preserveAspectRatio="none" aria-hidden="true"><path d="M2 7.2c14-3.4 30-4.6 47-3.9 15 .6 25 2.2 39 1.6 10-.4 19-1.8 30-3.4" pathLength="1"/></svg>';

function builderHtml() {
  return `<section class="pb" aria-labelledby="pb-title" data-glass data-glass-radius="18" data-glass-tint="0.82">
    <div class="pb-pick">
      <h2 id="pb-title" class="pb-title">Make it yours</h2>
      <p class="pb-sub">Start with a plan. Add accounts whenever you grow.</p>
      <div class="pb-plans" role="radiogroup" aria-label="Plan">
        ${PLAN_ORDER.map((id) => `<button type="button" role="radio" data-pb-plan="${id}"><b>${esc(PLANS[id].name)}</b><span data-pb-price="${id}"></span></button>`).join('')}
      </div>
      <div class="pb-row" data-pb-extra-row>
        <div class="pb-row-text"><b>Extra accounts</b><span data-pb-extra-note></span></div>
        <div class="pb-step" role="group" aria-label="Extra accounts">
          <button type="button" aria-label="Fewer extra accounts" data-pb-step="extra" data-d="-1">−</button>
          <output aria-live="polite" data-pb-out="extra">0</output>
          <button type="button" aria-label="More extra accounts" data-pb-step="extra" data-d="1">+</button>
        </div>
      </div>
      <ol class="pb-pips" aria-hidden="true"></ol>
      <div class="pb-row">
        <div class="pb-row-text"><b>Extra conversations</b><span>${fmt(CONVERSATION_PACK.size)} for $${CONVERSATION_PACK.price}, paid once, for a busy month</span></div>
        <div class="pb-step" role="group" aria-label="Conversation packs">
          <button type="button" aria-label="Fewer conversation packs" data-pb-step="packs" data-d="-1">−</button>
          <output aria-live="polite" data-pb-out="packs">0</output>
          <button type="button" aria-label="More conversation packs" data-pb-step="packs" data-d="1">+</button>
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
    root.querySelectorAll('[data-pb-plan]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.pbPlan === st.plan)));
    PLAN_ORDER.forEach((id) => { $(`[data-pb-price="${id}"]`).textContent = `$${yearly ? PLANS[id].yearly : PLANS[id].monthly}/${yearly ? 'yr' : 'mo'}`; });
    $('[data-pb-extra-row]').classList.toggle('off', !plan.extraSlots);
    $('[data-pb-extra-note]').textContent = plan.extraSlots ? `$${EXTRA_SLOT_PRICE} a month each, on top of the ${plan.slots} included` : 'Business and Pro can add accounts';
    const outE = $('[data-pb-out="extra"]'), outP = $('[data-pb-out="packs"]');
    if (outE.textContent !== String(q.extra)) { outE.textContent = q.extra; outE.style.animation = 'none'; void outE.offsetWidth; outE.style.animation = ''; }
    if (outP.textContent !== String(q.packs)) { outP.textContent = q.packs; outP.style.animation = 'none'; void outP.offsetWidth; outP.style.animation = ''; }
    root.querySelectorAll('[data-pb-step]').forEach((b) => {
      const k = b.dataset.pbStep, d = +b.dataset.d, v = k === 'extra' ? q.extra : q.packs, max = k === 'extra' ? MAX_EXTRA_SLOTS : 20;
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
  root.querySelectorAll('[data-pb-plan]').forEach((b) => b.addEventListener('click', () => { st.plan = b.dataset.pbPlan; draw(); }));
  // − / + buttons: holding one keeps counting, a little faster the longer it is held
  root.querySelectorAll('[data-pb-step]').forEach((b) => {
    let timer = 0;
    const stop = () => { clearTimeout(timer); timer = 0; };
    const bump = () => {
      const k = b.dataset.pbStep, before = st[k];
      st[k] = Math.max(0, Math.min(k === 'extra' ? MAX_EXTRA_SLOTS : 20, st[k] + +b.dataset.d));
      if (st[k] !== before) draw();
      return st[k] !== before;
    };
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || b.disabled) return;
      e.preventDefault();
      let delay = 380;
      const step = () => { if (bump()) { delay = Math.max(70, delay * 0.78); timer = setTimeout(step, delay); } };
      step();
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => b.addEventListener(ev, stop));
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); bump(); } });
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
        <div class="pg-period">
          <span class="on" data-period="m">Monthly</span>
          <button type="button" role="switch" aria-checked="false" aria-label="Pay yearly" class="pg-switch" data-glass data-glass-radius="999" data-glass-tint="0.7"><span></span></button>
          <span data-period="y">Yearly <em>Save ${YEARLY_SAVING}%</em></span>
        </div>
        ${rail(PLAN_ORDER.map(planCard).join(''), PLAN_ORDER.map((id) => PLANS[id].name))}
        ${builderHtml()}
      </section>
      <section class="pg-lower" aria-label="Compare plans">${compareTable()}</section>`;
    wireRail(root);
    const redrawBuilder = wireBuilder(root, () => yearly);
    const sw = root.querySelector('.pg-switch');
    sw.addEventListener('click', () => {
      yearly = !yearly;
      sw.setAttribute('aria-checked', String(yearly));
      root.querySelector('[data-period="m"]').classList.toggle('on', !yearly);
      root.querySelector('[data-period="y"]').classList.toggle('on', yearly);
      PLAN_ORDER.forEach((id) => {
        const p = PLANS[id];
        const el = root.querySelector(`[data-price="${id}"]`);
        el.innerHTML = `<b>$${yearly ? p.yearly : p.monthly}</b><span>${yearly ? 'per year, 2 months free' : 'per month'}</span>`;
        el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
        const a = root.querySelector(`.pg-cta[data-plan="${id}"]`);
        a.href = `${APP}/login?plan=${id}${yearly ? '&yearly=1' : ''}`;
      });
      redrawBuilder();
    });
    root.querySelectorAll('.pg-cta[data-plan]').forEach((a) => a.addEventListener('click', () => savePick(a.dataset.plan, yearly)));
  } else {
    root.innerHTML = `<section class="pg-stage" aria-labelledby="pg-title">
        <header class="pg-hero">
          <h1 id="pg-title" class="pg-title">Your website, built and run for you</h1>
          <p class="pg-lede">One price. No cut of your sales.</p>
          ${tabs('sites')}
        </header>
        <p class="pg-sites-lede">Pick a plan. We design it, build it and keep it running.</p>
        ${rail(WEBSITES.map(siteCard).join(''), WEBSITES.map((w) => w.name))}
        <p class="pg-promise" data-glass data-glass-radius="16" data-glass-tint="0.82">Nothing is charged when you send a request. We reply by email to plan your site. Mila plans are separate, and domain renewals are billed at cost.</p>
      </section>`;
    wireRail(root);
  }
  root.insertAdjacentHTML('afterend', footer());
  // the dot of the logo hops when the logo is hovered, as on mercelo.app
  document.querySelectorAll('.wordmark').forEach((w) => w.addEventListener('pointerenter', () => {
    const d = w.querySelector('.wordmark-dot');
    d.classList.remove('hop'); void d.offsetWidth; d.classList.add('hop');
  }));
  root.dispatchEvent(new CustomEvent('glass:layout', { bubbles: true }));
}
