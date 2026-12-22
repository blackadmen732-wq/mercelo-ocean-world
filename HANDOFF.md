# Mercelo ocean world: handoff

This repo is the live 3D ocean background for Mercelo's subscription section,
with the pricing pages drawn on top in real optical glass. It is separate from
the main `mercelo` app repo and is not live anywhere.

- Newest branch: `claude/wonderful-gauss-lo81tk` (the better scene and the light plan pages, joined). It builds on
  `claude/ocean-sets` (draft PR #2), which builds on `claude/device-tiers-streaming` (draft PR #1).
- Rules from Mark: test branch only. No push to `main` or `gh-pages`, nothing merged or live
  until he says so. Never swap in a cheaper or simpler version of what he asked for: build the
  real thing, or tell him first if it can't be done or costs more than his budget.
  GPU (Runpod) budget he set: $6 total. About $1.14 went on an earlier Blender bake; nothing since.

## Parked (Dec 22)

Mark chose a different look for the plans page: one horizon that never moves while the ground under it keeps changing
(mercelo PR #11, `components/HorizonFilm.jsx`). So nothing here is on its way to the site. What the branch holds:

- Newest commit: the plan pages in real liquid glass over a photo of a real sunrise (`src/glass/`, adapted from the MIT
  project liquid-glass-studio; `src/scene.js`; `src/plansPage.js`). Mark did not want glass everywhere.
- One commit back (`4b33cbb`): the same pages on light cards over the live 3D ocean.

`index.html` still opens the 3D ocean itself. The notes below are about that 3D version.

## Run it

```
npm install
npm run dev        # http://localhost:4173/plans.html and /websites.html
npm run build      # outputs dist/
```

Useful URL options: `?set=<id>` pins one shot, `?quality=static|lightweight|balanced|cinematic`,
`?hud=0` hides the debug HUD, `?glass=0` turns the glass off, `?sliders=1` opens the tuning
sliders, `?governor=0` stops automatic quality drops (useful in slow headless browsers).

Set ids: lagoon, lilies, aerial, shore, palmshade, sparkle, waterline, palmtop, river, curl,
underwater, sailboat, petals, dusk, beach.

## Where things are

- `src/ocean/abyssalEngine.js`: renderer. The final pass ray-traces a glass slab for every
  HTML element marked `data-glass` (10 at most): refraction (IOR 1.5 with dispersion),
  Fresnel, total internal reflection, a polished rim, and an optional smoked tint set by
  `data-glass-tint` (0 to 1; the pages use 0, and the milky white comes from the CSS).
  There is no blur anywhere, on purpose.
- `src/ui/glass.js`: sends each `data-glass` element's rect, radius and tint to the engine.
  It re-checks every 250 ms so slow devices never miss the glass.
- `src/main.js`, `src/sets/`, `src/world/`, `src/engine/`: the 15 camera sets, Poly Haven
  models, sky HDRs, sand, water, palms, the stream, the curling wave, and device-tier loading.
- `src/boot.js`: renders the pricing page before the 3D world loads.
- `src/pages/pricing.js`: the Mila plans page and the Websites page. This is a port of the old
  Mercelo pricing page (`mercelo` repo `components/Pricing.jsx`, `PlanBuilder.jsx`, `app/pricing.css`):
  - Mercelo header and footer with the wordmark
  - plan cards, side by side on every screen, phones too, and the monthly/yearly switch
  - "Make it yours" plan builder, with extra accounts and the conversation pack
  - compare table (on phones it is folded right under the cards)
- `src/pages/planArt.js`: port of `PlanArt.jsx`. These are the "branch" drawings (Mila's red dot
  with a branch to each connected account) and the website drawings (browser pages, shop bag).
- `src/pages/data/`: plan prices, limits and features, copied from the mercelo repo's `lib/`.
- `src/styles.css`: page styles (Bricolage Grotesque and Source Serif 4 fonts in `public/fonts/`).
- `public/poster.webp` and `public/poster-tall.webp`: still pictures of the first scene (wide, and tall for phones).
  They paint first, then melt into the live view, and stay on devices that can't run it. If the lagoon scene
  changes, take them again: 1600x900 and 780x1688, `index.html?set=lagoon&quality=cinematic` with the HUD hidden.
- `dev/`: helper scripts used while making assets.

## Buttons

- Mila plan buttons: `https://mercelo.app/login?plan=<id>`. The builder adds `&accounts=` and
  `&yearly=1`, and saves the pick to localStorage `mercelo-plan-pick`.
- Website buttons: `https://mercelo.app/websites/request?plan=<id>`. That page is built in the mercelo repo's work
  branch (mercelo PR #11) and starts working when Mark says "Push it live" there.

## Done

- 15 real 3D sets matched to Mark's reference photos, all screenshot-checked with no errors.
- Golden-hour skies, a live sun shadow map, palms and trees, a stream, a curling wave, and lilies
  with veins and water drops. No fish. The tube shot was dropped because it looked broken.
- Both pricing tabs rebuilt from the old Mercelo page, on light glass, with no smear at the screen edges.
- Text checked for contrast over all 15 scenes, phone and desktop: all of it passes, except the minus button
  while it is switched off, which is meant to look faint.
- Photos of the latest version (Claude Duet project files): `ocean-review/v8/`.

## Open

- Putting this page into the live Mercelo site: ask Mark first. It would replace the photographs behind
  mercelo's `/pricing`, which now has the same light cards. It needs about 16 MB of files, loaded piece by piece,
  and mercelo's page security would have to allow workers, WebAssembly and blob URLs on that page.
- Not proven yet: speed and look on a real phone. Every check here ran on a computer with no graphics card.
- Scenes that could still look better: the lilies, underwater, the foam at the shore, and the stream.
