/**
 * Three real GPU FFT quality tiers preserving identical golden-hour artistry:
 *  - cinematic   : 512x512 3-cascade GPU FFT, SSR reflections, 1.25x supersample
 *  - balanced    : 256x256 3-cascade GPU FFT, SSR reflections, 1.0x native resolution
 *  - lightweight : 128x128 3-cascade GPU FFT, fast sky reflections, 1.0x resolution
 */
export const QUALITY_PRESETS = {
  cinematic: {
    key: 'cinematic',
    label: 'Cinematic',
    fftSize: 512,
    rings: 240,
    segs: 360,
    ssr: true,
    scale: 1.15,
    sprayCount: 200,
  },
  balanced: {
    key: 'balanced',
    label: 'Balanced',
    fftSize: 256,
    rings: 180,
    segs: 260,
    ssr: true,
    scale: 1.0,
    sprayCount: 140,
  },
  lightweight: {
    key: 'lightweight',
    label: 'Lightweight',
    fftSize: 128,
    rings: 130,
    segs: 180,
    ssr: false,
    scale: 0.9,
    sprayCount: 80,
  },
};

export function detectDefaultQuality() {
  const qs = new URLSearchParams(window.location.search);
  const forced = qs.get('quality');
  if (forced && QUALITY_PRESETS[forced]) return forced;

  const isCoarse = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 820;
  const mem = navigator.deviceMemory || 4;
  const cores = navigator.hardwareConcurrency || 4;
  if (isCoarse || mem <= 4 || cores <= 4) return 'lightweight';
  return 'balanced';
}
