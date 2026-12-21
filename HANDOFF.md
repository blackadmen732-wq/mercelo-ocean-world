# Mercelo ocean world: handoff

This repo is the live 3D ocean background for Mercelo's subscription section,
with the pricing pages drawn on top in real optical glass. It is separate from
the main `mercelo` app repo and is not live anywhere.

- Branch: `claude/ocean-sets` (draft PR #2, built on `claude/device-tiers-streaming`, PR #1)
- Rules from Mark: test branch only. No push to `main` or `gh-pages`, nothing merged or live
  until he says so. Never swap in a cheaper or simpler version of what he asked for: build the
  real thing, or tell him first if it can't be done or costs more than his budget.
  GPU (Runpod) budget he set: $6 total. About $1.14 went on an earlier Blender bake; nothing since.

## Run it

```
npm install
npm run dev        # http://localhost:4173/plans.html and /websites.html
npm run build      # outputs dist/
```

Useful URL options: `?set=<id>` pins one shot, `?quality=low|balanced|high|static`,
`?hud=0` hides the debug HUD, `?glass=0` turns the glass off, `?sliders=1` opens the tuning
sliders, `?governor=0` stops automatic quality drops (useful in slow headless browsers).

Set ids: lagoon, lilies, aerial, shore, palmshade, sparkle, waterline, palmtop, river, curl,
underwater, sailboat, petals, dusk, beach.

## Where things are

- `src/ocean/abyssalEngine.js`: renderer. The final pass ray-traces a glass slab for every
  HTML element marked `data-glass` (10 at most): refraction (IOR 1.5 with dispersion),
  Fresnel, total internal reflection, a polished rim, and a smoked tint set by
  `data-glass-tint` (0 to 1). There is no blur anywhere, on purpose.
- `src/ui/glass.js`: sends each `data-glass` element's rect, radius and tint to the engine.
  It re-checks every 250 ms so slow devices never miss the glass.
- `src/main.js`, `src/sets/`, `src/world/`, `src/engine/`: the 15 camera sets, Poly Haven
  models, sky HDRs, sand, water, palms, the stream, the curling wave, and device-tier loading.
- `src/boot.js`: renders the pricing page before the 3D world loads.
- `src/pages/pricing.js`: the Mila plans page and the Websites page. This is a port of the old
  Mercelo pricing page (`mercelo` repo `components/Pricing.jsx`, `PlanBuilder.jsx`, `app/pricing.css`):
  - Mercelo header and footer with the wordmark
  - plan cards, the monthly/yearly switch, and the swipe rail with dots on phones
  - "Make it yours" plan builder, with extra accounts and the conversation pack
  - compare table
- `src/pages/planArt.js`: port of `PlanArt.jsx`. These are the "branch" drawings (Mila's red dot
  with a branch to each connected account) and the website drawings (browser pages, shop bag).
- `src/pages/data/`: plan prices, limits and features, copied from the mercelo repo's `lib/`.
- `src/styles.css`: page styles (Bricolage Grotesque and Source Serif 4 fonts in `public/fonts/`).
- `dev/`: helper scripts used while making assets.

## Buttons

- Mila plan buttons: `https://mercelo.app/login?plan=<id>`. The builder adds `&accounts=` and
  `&yearly=1`, and saves the pick to localStorage `mercelo-plan-pick`.
- Website buttons: `https://mercelo.app/websites/request?plan=<id>`. That page only exists on the
  mercelo repo's Websites request form branch (mercelo PR #9), which is not merged yet, so these
  buttons won't work until it is.

## Done

- 15 real 3D sets matched to Mark's reference photos, all screenshot-checked with no errors.
- Golden-hour skies, a live sun shadow map, palms and trees, a stream, a curling wave, and lilies
  with veins and water drops. No fish. The tube shot was dropped because it looked broken.
- Both pricing tabs rebuilt from the old Mercelo page, readable smoked glass, and no smear at
  the screen edges.
- Photos of the latest version (Claude Duet project files): `ocean-review/v8/`.

## Open

- Mark said "fix the connection". I took that to mean the buttons going to the Mercelo app plus
  the branch drawings. It may instead mean putting this page into the live Mercelo site. Ask him
  before doing that.
- The website buttons need mercelo PR #9 merged first (see Buttons).
- Nothing is wired into the `mercelo` app yet. The `mercelo` repo and its PR #9 were left untouched.
