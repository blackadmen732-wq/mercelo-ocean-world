import * as THREE from 'three';

/**
 * Autonomous Nature-Documentary Cinematographer for mercelo. Living Ocean World
 * Built around the four essential luxury compositions + smooth underwater-to-surface rise:
 *  - Opening Rise : peaceful underwater sandy seabed -> waterline breach (lens droplets) -> golden sunset
 *  - 01 Sunset    : low orange sun, rich backlit clouds, concentrated molten-gold reflection path
 *  - 02 Wave      : low-angle telephoto skim across backlit translucent amber FFT swells & foam
 *  - 03 Flowers   : intimate overhead/low orbit over floating Plumeria & Lilies with gentle ripples
 *  - 04 Sailboat  : serene approach toward teak yacht & distant silhouetted seabirds
 *  - 05 Underwater: meditative drift above sunlit caustics sandy seabed (zero fish)
 */

const SHOT_CYCLE = ['horizon', 'wave', 'flowers', 'sailboat', 'horizon'];

export function createCinematographer(camera, { getSailboatPos, getWaterHeight }) {
  const pos = new THREE.Vector3();
  const target = new THREE.Vector3();
  const desiredPos = new THREE.Vector3();
  const desiredTarget = new THREE.Vector3();
  const boatPos = new THREE.Vector3();

  let mode = 'auto'; // 'auto' | 'horizon' | 'wave' | 'flowers' | 'sailboat' | 'underwater'
  let riseProgress = 0; // 0..1 opening rise from underwater seabed to sunset horizon
  let riseActive = true;
  let cycleIndex = 0;
  let shotElapsed = 0;
  const SHOT_DURATION = 16.0;

  let pointerX = 0;
  let pointerY = 0;
  let smoothPx = 0;
  let smoothPy = 0;
  let desiredFov = 46;
  let currentFov = 46;

  // Initialize submerged looking up toward golden Snell's window
  pos.set(1.8, -2.1, 1.5);
  target.set(-1.5, 0.8, -14.0);

  function setPointer(nx, ny) {
    pointerX = Math.max(-1, Math.min(1, nx));
    pointerY = Math.max(-1, Math.min(1, ny));
  }

  function setMode(nextMode, instant = false) {
    mode = nextMode;
    if (nextMode !== 'auto') {
      riseActive = false;
      riseProgress = 1;
    }
    shotElapsed = 0;
    if (instant) {
      computeShot(getActiveShot(), performance.now() * 0.001, desiredPos, desiredTarget);
      pos.copy(desiredPos);
      target.copy(desiredTarget);
      currentFov = desiredFov;
      camera.fov = currentFov;
      camera.position.copy(pos);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
    }
  }

  function replayRise() {
    mode = 'auto';
    riseActive = true;
    riseProgress = 0;
    cycleIndex = 0;
    shotElapsed = 0;
    pos.set(1.8, -2.1, 1.5);
    target.set(-1.5, 0.8, -14.0);
  }

  function getActiveShot() {
    if (riseActive) return 'rise';
    if (mode !== 'auto') return mode;
    return SHOT_CYCLE[cycleIndex % SHOT_CYCLE.length];
  }

  function computeShot(shot, time, outPos, outTarget) {
    const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    const portrait = aspect < 0.88;
    const fovPad = portrait ? 7 : 0;

    if (shot === 'rise') {
      // Smooth 7.5-second cinema rise: underwater sandy cove -> waterline breach -> sunset horizon
      const t = riseProgress;
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      outPos.set(
        THREE.MathUtils.lerp(1.8, 0.0, ease) + Math.sin(time * 0.25) * 0.35,
        THREE.MathUtils.lerp(-2.05, 4.6, Math.pow(ease, 1.15)),
        THREE.MathUtils.lerp(1.5, 16.0, ease)
      );
      outTarget.set(
        THREE.MathUtils.lerp(-1.5, -1.8, ease),
        THREE.MathUtils.lerp(-0.4, 2.2, ease),
        THREE.MathUtils.lerp(-14.0, -90.0, ease)
      );
      desiredFov = 48 + fovPad;
      return;
    }

    if (shot === 'horizon') {
      // 01 — The Sunset: serene wide glide facing low amber sun, backlit clouds & golden path
      const drift = Math.sin(time * 0.09) * 3.8;
      outPos.set(drift, 4.6 + Math.sin(time * 0.16) * 0.35, 16.0 - Math.cos(time * 0.07) * 2.5);
      outTarget.set(-2.5 + drift * 0.35, 2.1, -95.0);
      desiredFov = 46 + fovPad;
      return;
    }

    if (shot === 'wave') {
      // 02 — The Golden Wave: low-angle telephoto skim right above rolling backlit FFT swells
      const glideX = -6.0 + Math.sin(time * 0.14) * 5.0;
      const glideZ = -18.0 - Math.cos(time * 0.11) * 6.0;
      const waterH = getWaterHeight ? getWaterHeight() : 0;
      outPos.set(glideX, Math.max(waterH + 1.15, 1.75), glideZ);
      outTarget.set(glideX - 4.5, 0.95, glideZ - 48.0);
      desiredFov = 38 + fovPad;
      return;
    }

    if (shot === 'flowers') {
      // 03 — The Flowers: intimate romantic golden-hour macro orbit across floating Plumeria blooms
      const ang = Math.sin(time * 0.16) * 0.45;
      const r = portrait ? 3.2 : 2.55;
      const cx = -0.15;
      const cz = -10.9;
      const waterH = getWaterHeight ? getWaterHeight() : 0;
      outPos.set(
        cx + Math.sin(ang) * r,
        Math.max(waterH + 0.92, 1.05) + Math.sin(time * 0.22) * 0.12,
        cz + Math.cos(ang) * r
      );
      outTarget.set(cx - 0.1, waterH + 0.14, cz - 0.35);
      desiredFov = 38 + fovPad;
      return;
    }

    if (shot === 'sailboat') {
      // 04 — The Sailboat: peaceful golden-hour approach framing full teak hull + full mast tip
      getSailboatPos(boatPos);
      const ang = 0.54 + Math.sin(time * 0.08) * 0.22;
      const dist = portrait ? 42.0 : 35.5;
      outPos.set(
        boatPos.x - Math.sin(ang) * dist,
        4.6 + Math.sin(time * 0.18) * 0.28,
        boatPos.z + Math.cos(ang) * dist
      );
      outTarget.set(boatPos.x - 1.4, boatPos.y + 4.6, boatPos.z - 1.0);
      desiredFov = 44 + fovPad;
      return;
    }

    if (shot === 'underwater') {
      // 05 — Underwater: meditative clear-water drift showing both sandy caustics & Snell's window
      const driftX = Math.sin(time * 0.15) * 2.4;
      const driftZ = -2.5 + Math.cos(time * 0.12) * 2.0;
      outPos.set(driftX, -2.05 + Math.sin(time * 0.28) * 0.15, driftZ);
      outTarget.set(driftX - 1.0, 0.35, driftZ - 12.0);
      desiredFov = 54 + fovPad;
    }
  }

  function update(time, dt) {
    if (riseActive) {
      riseProgress = Math.min(1, riseProgress + dt / 7.5);
      if (riseProgress >= 1) {
        riseActive = false;
        shotElapsed = 0;
      }
    } else if (mode === 'auto') {
      shotElapsed += dt;
      if (shotElapsed >= SHOT_DURATION) {
        shotElapsed = 0;
        cycleIndex = (cycleIndex + 1) % SHOT_CYCLE.length;
      }
    }

    const active = getActiveShot();
    computeShot(active, time, desiredPos, desiredTarget);

    // Subtle, silky parallax from mouse / touch
    smoothPx += (pointerX - smoothPx) * Math.min(1, dt * 3.0);
    smoothPy += (pointerY - smoothPy) * Math.min(1, dt * 3.0);
    const pxScale = active === 'flowers' ? 0.32 : 1.1;
    desiredPos.x += smoothPx * pxScale;
    desiredPos.y += smoothPy * (pxScale * 0.38);

    // Prevent above-water shots from accidentally dipping under a large FFT crest
    if (active !== 'underwater' && active !== 'rise' && getWaterHeight) {
      const minClear = getWaterHeight() + 0.85;
      if (desiredPos.y < minClear) desiredPos.y = minClear;
    }

    const damp = active === 'rise' ? Math.min(1, dt * 2.6) : Math.min(1, dt * 1.45);
    pos.lerp(desiredPos, damp);
    target.lerp(desiredTarget, damp);
    currentFov += (desiredFov - currentFov) * Math.min(1, dt * 1.8);

    camera.fov = currentFov;
    camera.position.copy(pos);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    return {
      shot: active,
      mode,
      sprayIntensity: active === 'wave' ? 0.95 : active === 'horizon' ? 0.25 : 0.0,
    };
  }

  return {
    setMode,
    setPointer,
    replayRise,
    getActiveShot,
    update,
  };
}
