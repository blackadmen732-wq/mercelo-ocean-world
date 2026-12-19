import * as THREE from 'three';

/**
 * Shared Spectral + Gerstner Ocean Physics + Dynamic Ripple & Wake Engine.
 *
 * Both the GLSL ocean vertex shader and CPU buoyancy samplers (flowers, petals,
 * sailboat hull, waterbirds) evaluate the exact same wave spectrum so every
 * floating element genuinely rides, pitches, and drifts with the ocean.
 */

// Shared wind vector (drives swells, sail billow, petal drift, foam stretch, birds)
export const WIND = {
  dir: new THREE.Vector2(0.84, -0.54).normalize(),
  speed: 1.0,
  strength: 0.78,
};

// 12 directional JONSWAP-inspired spectral wave components (long swells -> choppy cross-waves)
// Each entry: [dirX, dirZ, amplitude(m), wavelength(m), steepness, speedMul]
export const WAVE_SPECTRUM = [
  // Primary golden swells rolling gently toward camera/right
  [ 0.86, -0.51, 0.34, 29.0, 0.48, 0.92],
  [ 0.94, -0.34, 0.24, 19.5, 0.46, 1.02],
  [ 0.72, -0.69, 0.19, 14.2, 0.42, 0.96],
  // Cross swells creating natural organic ocean peaks (no regular grid!)
  [ 0.44, -0.90, 0.14, 10.8, 0.38, 1.05],
  [ 0.98,  0.18, 0.12,  8.4, 0.36, 1.08],
  [ 0.61,  0.79, 0.085, 6.6, 0.34, 1.12],
  // Medium wind chop
  [ 0.82, -0.57, 0.068, 4.9, 0.35, 1.15],
  [-0.31, -0.95, 0.052, 3.8, 0.30, 1.10],
  [ 0.91, -0.41, 0.040, 2.9, 0.32, 1.18],
  // Short brisk waves
  [ 0.55, -0.83, 0.028, 2.15, 0.28, 1.22],
  [ 0.96,  0.27, 0.021, 1.65, 0.26, 1.25],
  [-0.65, -0.76, 0.015, 1.25, 0.24, 1.28],
];

// Precompute dispersion angular frequencies (deep water: omega = sqrt(g * k))
const GRAVITY = 9.81;
export const WAVE_DATA = WAVE_SPECTRUM.map(([dx, dz, amp, wl, steep, sp]) => {
  const len = Math.hypot(dx, dz) || 1;
  const dirX = dx / len;
  const dirZ = dz / len;
  const k = (Math.PI * 2) / wl;
  const omega = Math.sqrt(GRAVITY * k) * sp * 0.68; // calm, dreamy luxury pace
  return { dirX, dirZ, amp, k, steep, omega };
});

// Pack into Vector4 arrays for Three.js GLSL uniforms (MAX_WAVES = 12)
export const MAX_WAVES = 12;
export function createWaveUniformArrays() {
  const waveA = []; // (dirX, dirZ, amp, k)
  const waveB = []; // (steep, omega, 0, 0)
  for (let i = 0; i < MAX_WAVES; i++) {
    const w = WAVE_DATA[i];
    waveA.push(new THREE.Vector4(w.dirX, w.dirZ, w.amp, w.k));
    waveB.push(new THREE.Vector4(w.steep, w.omega, 0, 0));
  }
  return { waveA, waveB };
}

// Hero rolling golden wave parameters (backlit curling swell in foreground-midground)
export const HERO_WAVE = {
  dirX: 0.78,
  dirZ: -0.62,
  speed: 2.35,
  wavelength: 34.0,
  amplitude: 0.52,
  curl: 0.72,
};

/**
 * Dynamic concentric ripples pool (blooming flowers, swimming waterbirds, droplets).
 * Each slot: vec4(worldX, worldZ, startTime, strength)
 */
export const MAX_RIPPLES = 16;
export class RipplePool {
  constructor() {
    this.slots = [];
    for (let i = 0; i < MAX_RIPPLES; i++) {
      this.slots.push(new THREE.Vector4(9999, 9999, -999, 0));
    }
    this.cursor = 0;
  }

  emit(x, z, time, strength = 1.0) {
    this.slots[this.cursor].set(x, z, time, strength);
    this.cursor = (this.cursor + 1) % MAX_RIPPLES;
  }
}

/**
 * Sailboat wake trail ring buffer (passed to ocean shader for hull separation + foam trail).
 * Each slot: vec4(worldX, worldZ, birthTime, speed)
 */
export const MAX_WAKE = 24;
export class WakeTrail {
  constructor() {
    this.slots = [];
    for (let i = 0; i < MAX_WAKE; i++) {
      this.slots.push(new THREE.Vector4(9999, 9999, -999, 0));
    }
    this.cursor = 0;
    this.lastEmit = -10;
  }

  update(boatX, boatZ, time, speed) {
    if (time - this.lastEmit >= 0.32) {
      this.slots[this.cursor].set(boatX, boatZ, time, speed);
      this.cursor = (this.cursor + 1) % MAX_WAKE;
      this.lastEmit = time;
    }
  }
}

/**
 * Evaluate exact ocean height, surface normal, horizontal orbital drift, and crest factor
 * at any world (x, z, t) — matches the GLSL vertex shader 1:1.
 */
export function sampleOcean(x, z, t, activeWaves = MAX_WAVES, out = null) {
  let y = 0;
  let dispX = 0;
  let dispZ = 0;
  let slopeX = 0;
  let slopeZ = 0;
  let crest = 0;

  // Gentle spatial calm-zone modulation around the near floral cove so flowers float gracefully
  const flowerZoneDist = Math.hypot(x - 1.5, z - 4.0);
  const calmFactor = 0.52 + 0.48 * THREE.MathUtils.smoothstep(flowerZoneDist, 3.0, 22.0);

  const count = Math.min(activeWaves, WAVE_DATA.length);
  for (let i = 0; i < count; i++) {
    const w = WAVE_DATA[i];
    const amp = w.amp * calmFactor;
    const phase = w.k * (w.dirX * x + w.dirZ * z) - w.omega * t;
    const s = Math.sin(phase);
    const c = Math.cos(phase);
    const qa = w.steep * amp;

    dispX += w.dirX * qa * c;
    dispZ += w.dirZ * qa * c;
    y += amp * s;

    const akc = amp * w.k * c;
    slopeX += w.dirX * akc;
    slopeZ += w.dirZ * akc;
    crest += Math.max(0, s) * w.steep * (amp / 0.34);
  }

  // Hero golden rolling wave crest (stronger in the wave showcase zone around x: -8..-28, z: -6..-26)
  const hwPhase = ((HERO_WAVE.dirX * x + HERO_WAVE.dirZ * z) / HERO_WAVE.wavelength) * Math.PI * 2 - t * 0.72;
  const waveEnv = THREE.MathUtils.smoothstep(Math.hypot(x + 12, z + 10), 42.0, 6.0);
  // Sharpened trocho-crest shape so the wave peaks like a real rolling breaker
  const rawSin = Math.sin(hwPhase);
  const peak = Math.pow(Math.max(0, rawSin * 0.5 + 0.5), 2.35) * 2.0 - 0.55;
  const hwAmp = HERO_WAVE.amplitude * waveEnv;
  y += peak * hwAmp;
  const dPeak = 2.35 * Math.pow(Math.max(0.001, rawSin * 0.5 + 0.5), 1.35) * Math.cos(hwPhase) * ((Math.PI * 2) / HERO_WAVE.wavelength) * hwAmp;
  slopeX += HERO_WAVE.dirX * dPeak;
  slopeZ += HERO_WAVE.dirZ * dPeak;
  crest += Math.max(0, peak) * waveEnv * 1.15;

  const invLen = 1 / Math.hypot(-slopeX, 1, -slopeZ);
  const nx = -slopeX * invLen;
  const ny = invLen;
  const nz = -slopeZ * invLen;

  if (out) {
    out.y = y;
    out.dispX = dispX;
    out.dispZ = dispZ;
    out.nx = nx;
    out.ny = ny;
    out.nz = nz;
    out.crest = crest;
    return out;
  }
  return { y, dispX, dispZ, nx, ny, nz, crest };
}
