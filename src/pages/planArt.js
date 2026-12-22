/**
 * Mercelo's plan drawings, ported from the app's components/PlanArt.jsx (blackadmen732-wq/mercelo).
 * Mila is the red dot at the bottom (the dot of the Mercelo logo); each branch reaches one
 * connected account, so the drawing grows with the plan: 1, 5, then 10 accounts. Small messages
 * travel along the branches. Website plans draw a page that grows into a full site, then a shop.
 * Everything draws itself in with CSS (see .pa rules in styles.css).
 */
const HUB = [70, 80];
const at = (r, deg, [x, y] = HUB) => [+(x + r * Math.cos((deg * Math.PI) / 180)).toFixed(1), +(y + r * Math.sin((deg * Math.PI) / 180)).toFixed(1)];
// A stem that leaves its root going up, then bends toward the account, like a plant reaching for light.
const stem = ([x1, y1], [x2, y2]) => `M${x1} ${y1} Q${x1 + (x2 - x1) * 0.12} ${y2 + (y1 - y2) * 0.35} ${x2} ${y2}`;

function tree(kind) {
  if (kind === 'essential') return [{ from: HUB, to: [70, 26], fill: 'cream' }];
  if (kind === 'business') {
    return [-152, -121, -90, -59, -28].map((d, i) => ({ from: HUB, to: at(50, d), fill: i % 2 ? 'lamp' : 'cream' }));
  }
  // pro: four accounts near Mila, six further out growing from them
  const inner = [-146, -112, -68, -34].map((d) => at(32, d));
  const outer = [[-166, 0], [-136, 0], [-104, 1], [-76, 2], [-44, 3], [-14, 3]].map(([d, j]) => ({ to: at(60, d), from: inner[j] }));
  return [
    ...inner.map((to, i) => ({ from: HUB, to, fill: i % 2 ? 'brick' : 'lamp' })),
    ...outer.map((o, i) => ({ ...o, fill: ['cream', 'brick', 'lamp', 'cream', 'brick', 'lamp'][i] })),
  ];
}

function accounts(kind) {
  const branches = tree(kind);
  const travelers = branches.filter((b) => b.from === HUB).slice(0, 3);
  const lines = branches.map((b, i) => `<path class="pa-line s${i}" d="${stem(b.from, b.to)}" pathLength="1"/>`).join('');
  // each dot stays hidden until its own motion starts, or it would sit in the drawing's corner
  const msgs = travelers
    .map((b, i) => `<circle class="pa-msg" r="2.2" style="animation-delay:${1.6 + i * 0.7}s"><animateMotion dur="${2.2 + i * 0.5}s" begin="${1.6 + i * 0.7}s" repeatCount="indefinite" path="${stem(b.from, b.to)}"/></circle>`)
    .join('');
  const nodes = branches
    .map(
      (b, i) => `<g transform="translate(${b.to[0]} ${b.to[1]})"><g class="pa-node s${i}"><circle r="${kind === 'essential' ? 7.5 : 6}" class="pa-fill-${b.fill}"/>${kind === 'essential' ? '<circle r="2.6" class="pa-core"/>' : ''}</g></g>`
    )
    .join('');
  return `<g class="pa-tree">${lines}${msgs}${nodes}</g><g class="pa-hub" transform="translate(${HUB[0]} ${HUB[1]})"><circle r="10" class="pa-glow"/><circle r="5.5" class="pa-dot"/></g>`;
}

// A browser window; stacked pages behind it for the bigger sites.
function site(kind) {
  const back = kind === 'launch' ? 0 : 2;
  let s = '<g class="pa-tree">';
  for (let i = 0; i < back; i++) s += `<rect class="pa-line pa-back s${i}" x="${32 + (back - i) * 7}" y="${22 - (back - i) * 6}" width="76" height="56" rx="6" pathLength="1"/>`;
  s += `<rect class="pa-line pa-page s${back}" x="32" y="22" width="76" height="56" rx="6" pathLength="1"/>`;
  s += `<path class="pa-line s${back + 1}" d="M32 32H108" pathLength="1"/>`;
  s += `<g class="pa-node s${back + 1}"><circle cx="38" cy="27" r="1.6" class="pa-fill-brick"/><circle cx="43" cy="27" r="1.6" class="pa-fill-lamp"/><circle cx="48" cy="27" r="1.6" class="pa-fill-cream"/></g>`;
  if (kind === 'commerce') {
    [40, 63, 86].forEach((x, i) => { s += `<rect class="pa-line s${back + 2 + i}" x="${x}" y="40" width="15" height="15" rx="3" pathLength="1"/>`; });
    [40, 63, 86].forEach((x, i) => { s += `<path class="pa-line s${back + 3 + i}" d="M${x} 61H${x + 11}" pathLength="1"/>`; });
    s += `<g transform="translate(104 70)"><g class="pa-node s${back + 6}"><path d="M-9 -6H9L7 9H-7Z" class="pa-fill-brick"/><path d="M-4 -6V-9A4 4 0 0 1 4 -9V-6" class="pa-handle"/></g></g>`;
  } else {
    s += `<path class="pa-line s${back + 2}" d="M42 44H84" pathLength="1"/>`;
    s += `<path class="pa-line s${back + 3}" d="M42 52H96" pathLength="1"/>`;
    s += `<path class="pa-line s${back + 4}" d="M42 60H72" pathLength="1"/>`;
    s += `<g transform="translate(92 66)"><g class="pa-node s${back + 5}"><rect x="-10" y="-5" width="20" height="10" rx="5" class="pa-fill-brick"/></g></g>`;
    if (kind === 'growth') s += `<g transform="translate(114 74)"><g class="pa-node s${back + 6}"><circle r="9" class="pa-fill-lamp"/><path d="M-4 0l3 3 5-6" class="pa-handle"/></g></g>`;
  }
  return `${s}</g>`;
}

export function planArt(kind) {
  const isSite = ['launch', 'growth', 'commerce'].includes(kind);
  return `<svg class="pa pa-${kind}" viewBox="0 0 140 92" width="140" height="92" aria-hidden="true" focusable="false">${isSite ? site(kind) : accounts(kind)}</svg>`;
}
