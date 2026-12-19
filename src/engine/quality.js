/**
 * Three real GPU FFT quality tiers tuned for consistent, stutter-free frame pacing:
 *  - cinematic   : 512x512 3-cascade GPU FFT, SSR reflections, 4-level bloom
 *  - balanced    : 256x256 3-cascade GPU FFT, SSR reflections, 4-level bloom
 *  - lightweight : 128x128 3-cascade GPU FFT, fast reflections, zero extra bloom passes
 */
export const QUALITY_PRESETS = {
  cinematic: {
    key: 'cinematic',
    label: 'Cinematic',
    fftSize: 512,
    rings: 220,
    segs: 320,
    ssr: true,
    bloom: true,
    fastSky: false,
    scale: 1.1,
    sprayCount: 180,
    sandRes: 1024,
  },
  balanced: {
    key: 'balanced',
    label: 'Balanced',
    fftSize: 256,
    rings: 175,
    segs: 248,
    ssr: true,
    bloom: true,
    fastSky: false,
    scale: 1.0,
    sprayCount: 120,
    sandRes: 1024,
  },
  lightweight: {
    key: 'lightweight',
    label: 'Lightweight',
    fftSize: 128,
    rings: 118,
    segs: 164,
    ssr: false,
    bloom: false,
    fastSky: true,
    scale: 0.85,
    sprayCount: 60,
    sandRes: 512,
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
