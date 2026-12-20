/**
 * The sets. Each one is matched to one of Mark's reference photos and is its own
 * look: its own camera move, sky, sun, water, grade and models. The director cuts
 * between them through a flash of sunlight or a dip through the water, so the jump
 * is hidden instead of the camera flying across one big world.
 *
 * sky:        which photographed sky ('day', 'sunset', 'goldrays' or 'goldclear')
 * sun:        daytime sets: azim = where the midday photo's sun is turned to, in degrees
 *             (its elevation is the photo's own, 48 deg; the palm-shadow bake matches it)
 * golden:     0 = neutral camera grade, 1 = golden-hour grade
 * params:     water and light settings for this set
 * sections:   which model groups this set shows
 * bake:       [shadow at the high sun, shadow at the mid sun, AO] from the Blender bake
 * cut:        'light' or 'water' (how the cut into this set is hidden)
 */

const DAY_WATER = {
  clarity: 1.6,
  absorbR: 0.36,
  absorbG: 0.07,
  absorbB: 0.05,
  sssStrength: 2.4,
  refract: 0.6,
  cloudAmount: 0.35,
  exposure: 1.0,
  bloom: 0.1,
  glitter: 1.2,
};

export const SETS = [
  {
    id: 'lagoon',
    label: 'Lagoon',
    shot: 'lagoon',
    sky: 'day',
    sun: { azim: 215 },
    golden: 0,
    params: { ...DAY_WATER, clarity: 2.1, amplitude: 0.55, choppiness: 1.1, surfHeight: 0.35, foamAmount: 0.4 },
    sections: ['palms', 'plants'],
    bake: [1, 0, 1],
    cut: 'light',
  },
  {
    id: 'lilies',
    label: 'Lilies',
    shot: 'lilies',
    sky: 'day',
    sun: { azim: 250 },
    golden: 0,
    params: { ...DAY_WATER, clarity: 1.5, absorbR: 0.5, absorbG: 0.07, absorbB: 0.03, sssStrength: 1.2, amplitude: 0.45, choppiness: 0.9, foamAmount: 0.15, glitter: 0.9, exposure: 1.05 },
    scatter: '#0a4a7a',
    sections: ['lilies'],
    cut: 'water',
  },
  {
    id: 'aerial',
    label: 'Reef from above',
    shot: 'aerial',
    sky: 'day',
    sun: { azim: 215 },
    golden: 0,
    params: { ...DAY_WATER, clarity: 1.8, amplitude: 0.8, surfHeight: 0.8, foamAmount: 0.8, exposure: 0.86 },
    sections: ['palms', 'plants'],
    bake: [1, 0, 1],
    cut: 'light',
  },
  {
    id: 'shore',
    label: 'Shoreline',
    shot: 'shore',
    sky: 'day',
    sun: { azim: 240 },
    golden: 0,
    params: { ...DAY_WATER, amplitude: 0.9, surfHeight: 1.0, foamAmount: 1.2 },
    sections: ['palms', 'plants'],
    bake: [0, 1, 1],
    cut: 'light',
  },
  {
    id: 'palmshade',
    label: 'Palm shade',
    shot: 'palmshade',
    sky: 'day',
    sun: { azim: 240 },
    golden: 0,
    params: { ...DAY_WATER, exposure: 0.95 },
    sections: ['palms', 'plants'],
    bake: [0, 1, 1],
    cut: 'light',
  },
  {
    id: 'sparkle',
    label: 'Sun on the sea',
    shot: 'horizon',
    sky: 'day',
    sun: { azim: 268 },
    golden: 0,
    params: { ...DAY_WATER, clarity: 1.0, amplitude: 1.2, glitter: 2.4, foamAmount: 0.6, sunPower: 3.4 },
    sections: ['yacht', 'birds'],
    cut: 'light',
  },
  {
    id: 'curl',
    label: 'Curling wave',
    shot: 'waveface',
    sky: 'day',
    sun: { azim: 195 },
    golden: 0,
    params: { ...DAY_WATER, clarity: 1.1, absorbR: 0.48, absorbG: 0.07, absorbB: 0.06, sssStrength: 4.2, amplitude: 0.55, surfHeight: 0.9, foamAmount: 0.7 },
    scatter: '#06507a',
    sections: ['surfwave', 'birds'],
    cut: 'water',
  },
  {
    id: 'tube',
    label: 'Under the curl',
    shot: 'barrel',
    sky: 'day',
    sun: { azim: 195 },
    golden: 0,
    params: { ...DAY_WATER, clarity: 1.1, absorbR: 0.48, absorbG: 0.07, absorbB: 0.06, sssStrength: 4.2, amplitude: 0.5, surfHeight: 0.9, foamAmount: 0.7 },
    scatter: '#06507a',
    sections: ['surfwave', 'palms'],
    cut: 'water',
  },
  {
    id: 'underwater',
    label: 'Under the water',
    shot: 'underwater',
    sky: 'day',
    sun: { azim: 250 },
    golden: 0,
    params: { ...DAY_WATER, clarity: 2.8, amplitude: 0.7 },
    sections: ['reef'],
    cut: 'water',
  },
  {
    id: 'sailboat',
    label: 'Sailboat',
    shot: 'sailboat',
    sky: 'goldrays',
    golden: 1,
    params: {},
    sections: ['yacht', 'birds'],
    cut: 'light',
  },
  {
    id: 'petals',
    label: 'Flowers',
    shot: 'flowers',
    sky: 'goldrays',
    golden: 1,
    params: {},
    sections: ['flowers'],
    cut: 'water',
  },
  {
    id: 'dusk',
    label: 'Sunset',
    shot: 'dusk',
    sky: 'goldclear',
    golden: 1,
    params: { clarity: 1.0 },
    scatter: '#06222a',
    sections: ['yacht', 'birds'],
    cut: 'light',
  },
  {
    id: 'beach',
    label: 'Golden beach',
    shot: 'beach',
    sky: 'goldclear',
    golden: 1,
    params: {},
    sections: ['palms', 'plants'],
    bake: [0, 0, 1],
    cut: 'light',
  },
];

export const SET_BY_ID = Object.fromEntries(SETS.map((s) => [s.id, s]));
