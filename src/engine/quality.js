/**
 * Adaptive 3-tier quality system for mercelo. ocean experience:
 * - cinematic:  high-end desktops & modern laptops (60 FPS target)
 * - balanced:   everyday laptops & mid-range phones (45-60 FPS target)
 * - lightweight: older phones & Chromebooks (stable 30+ FPS target)
 *
 * All three preserve the exact same artistic palette, optical glass clarity,
 * and camera choreography.
 */

export const QUALITY_PRESETS = {
  cinematic: {
    id: 'cinematic',
    label: 'Cinematic',
    maxDpr: 1.75,
    oceanSegments: 220,
    waveCount: 12,
    microRippleOctaves: 4,
    cloudSteps: 3,
    bloom: true,
    bloomStrength: 0.34,
    glassChromatic: 0.0042,
    glassRefraction: 1.0,
    flowerCount: 11,
    petalCount: 110,
    bubbleCount: 280,
    sprayCount: 260,
    seabirdCount: 14,
    waterbirdCount: 4,
    godRayCount: 18,
    causticDetail: 1.0,
    foamDetail: 1.0,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    maxDpr: 1.35,
    oceanSegments: 148,
    waveCount: 9,
    microRippleOctaves: 3,
    cloudSteps: 2,
    bloom: true,
    bloomStrength: 0.28,
    glassChromatic: 0.0028,
    glassRefraction: 0.85,
    flowerCount: 8,
    petalCount: 65,
    bubbleCount: 160,
    sprayCount: 140,
    seabirdCount: 9,
    waterbirdCount: 3,
    godRayCount: 12,
    causticDetail: 0.85,
    foamDetail: 0.85,
  },
  lightweight: {
    id: 'lightweight',
    label: 'Lightweight',
    maxDpr: 1.0,
    oceanSegments: 92,
    waveCount: 6,
    microRippleOctaves: 2,
    cloudSteps: 1,
    bloom: false,
    bloomStrength: 0.0,
    glassChromatic: 0.0,
    glassRefraction: 0.65,
    flowerCount: 5,
    petalCount: 32,
    bubbleCount: 80,
    sprayCount: 60,
    seabirdCount: 5,
    waterbirdCount: 2,
    godRayCount: 7,
    causticDetail: 0.65,
    foamDetail: 0.6,
  },
};

export function detectDefaultQuality() {
  if (typeof window === 'undefined') return 'balanced';
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  if (reducedMotion || (isMobile && (cores <= 4 || mem <= 3))) return 'lightweight';
  if (isMobile || cores <= 4 || mem <= 4) return 'balanced';
  return 'cinematic';
}
