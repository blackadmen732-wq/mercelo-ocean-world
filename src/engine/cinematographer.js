import * as THREE from 'three';

/**
 * Autonomous Nature-Documentary Cinematographer + Interactive Camera Controls (v3)
 *  - Opening Rise : underwater sandy caustics -> waterline breach (lens droplets) -> golden sunset
 *  - 01 Sunset    : blazing low sun, backlit clouds, rolling foam-crested swells, distant beach & yacht
 *  - 02 Beach Top : high bird's-eye / drone top-down POV over curved golden beach, wet sand, palms & breaking surf!
 *  - 03 Wave      : low-angle skim across rolling backlit swells & crashing surf foam
 *  - 04 Flowers   : intimate golden-hour macro orbit around floating Plumeria blooms & SSR reflections
 *  - 05 Sailboat  : serene approach toward teak yacht offshore against the sunset
 *  - 06 Underwater: meditative turquoise drift above golden caustics sandy floor (zero fish)
 *  + Live Camera Height slider offset & interactive pointer drag orbit!
 */

const SHOT_CYCLE = ['horizon', 'beach', 'wave', 'flowers', 'sailboat', 'horizon'];

export function createCinematographer(camera, { getSailboatPos, getWaterHeight }) {
  const pos = new THREE.Vector3();
  const target = new THREE.Vector3();
  const desiredPos = new THREE.Vector3();
  const desiredTarget = new THREE.Vector3();
  const boatPos = new THREE.Vector3();

  let mode = 'auto';
  let riseProgress = 0;
  let riseActive = true;
  let cycleIndex = 0;
  let shotElapsed = 0;
  const SHOT_DURATION = 16.0;

  let pointerX = 0;
  let pointerY = 0;
  let smoothPx = 0;
  let smoothPy = 0;

  // Interactive user drag orbit + camera height slider offset
  let dragYaw = 0;
  let dragPitch = 0;
  let heightOffset = 0;
  let desiredFov = 46;
  let currentFov = 46;

  pos.set(1.8, -2.1, 1.5);
  target.set(-1.5, 0.8, -14.0);

  function setPointer(nx, ny) {
    pointerX = Math.max(-1, Math.min(1, nx));
    pointerY = Math.max(-1, Math.min(1, ny));
  }

  function addDrag(dx, dy) {
    dragYaw = Math.max(-1.6, Math.min(1.6, dragYaw - dx * 0.0045));
    dragPitch = Math.max(-0.85, Math.min(0.65, dragPitch - dy * 0.0038));
  }

  function setHeightOffset(val) {
    heightOffset = Math.max(-4.0, Math.min(32.0, val));
  }

  function resetOffsets() {
    dragYaw = 0;
    dragPitch = 0;
    heightOffset = 0;
  }

  function setMode(nextMode, instant = false) {
    mode = nextMode;
    dragYaw = 0;
    dragPitch = 0;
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
    dragYaw = 0;
    dragPitch = 0;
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
      const t = riseProgress;
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      outPos.set(
        THREE.MathUtils.lerp(1.8, -2.0, ease) + Math.sin(time * 0.25) * 0.35,
        THREE.MathUtils.lerp(-2.05, 5.2, Math.pow(ease, 1.15)),
        THREE.MathUtils.lerp(1.5, 17.0, ease)
      );
      outTarget.set(
        THREE.MathUtils.lerp(-1.5, -3.5, ease),
        THREE.MathUtils.lerp(-0.4, 2.3, ease),
        THREE.MathUtils.lerp(-14.0, -95.0, ease)
      );
      desiredFov = 48 + fovPad;
      return;
    }

    if (shot === 'horizon') {
      // 01 — The Sunset: blazing low sun, rolling foam-crested swells, distant yacht & coastal cove
      const drift = Math.sin(time * 0.08) * 3.4;
      outPos.set(-2.5 + drift, 5.2 + Math.sin(time * 0.15) * 0.35, 17.0 - Math.cos(time * 0.07) * 2.5);
      outTarget.set(-4.0 + drift * 0.35, 2.2, -98.0);
      desiredFov = 46 + fovPad;
      return;
    }

    if (shot === 'beach') {
      // 02 — Aerial Beach (Top-Down Drone POV!): high bird's-eye view over golden beach, palms,
      // glistening wet swash sand, turquoise sandbar, and parallel breaking whitewater surf waves!
      const glideZ = Math.sin(time * 0.08) * 14.0;
      const alt = portrait ? 38.0 : 34.0;
      outPos.set(11.0 + Math.cos(time * 0.07) * 3.0, alt, 14.0 + glideZ);
      outTarget.set(22.0, 0.0, -28.0 + glideZ * 0.75);
      desiredFov = 52 + fovPad;
      return;
    }

    if (shot === 'wave') {
      // 03 — The Golden Wave: low-angle skim right beside breaking surf & backlit molten-amber swells
      const glideX = 1.5 + Math.sin(time * 0.12) * 3.5;
      const glideZ = -12.0 - Math.cos(time * 0.10) * 5.0;
      const waterH = getWaterHeight ? getWaterHeight() : 0;
      outPos.set(glideX, Math.max(waterH + 1.35, 2.15), glideZ);
      outTarget.set(glideX - 2.0, 1.15, glideZ - 52.0);
      desiredFov = 40 + fovPad;
      return;
    }

    if (shot === 'flowers') {
      // 04 — The Flowers: intimate golden-hour macro orbit over stemless floating Plumeria blooms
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
      // 05 — The Sailboat: serene golden-hour approach offshore opposite the sunset beach
      getSailboatPos(boatPos);
      const ang = -0.52 + Math.sin(time * 0.08) * 0.20;
      const dist = portrait ? 42.0 : 35.5;
      outPos.set(
        boatPos.x - Math.sin(ang) * dist,
        4.6 + Math.sin(time * 0.18) * 0.28,
        boatPos.z + Math.cos(ang) * dist
      );
      outTarget.set(boatPos.x + 1.4, boatPos.y + 4.4, boatPos.z - 1.0);
      desiredFov = 44 + fovPad;
      return;
    }

    if (shot === 'underwater') {
      // 06 — Underwater: meditative clear-water drift above golden caustics sandy floor (zero fish)
      const driftX = Math.sin(time * 0.15) * 2.4;
      const driftZ = -2.5 + Math.cos(time * 0.12) * 2.0;
      outPos.set(driftX, -2.05 + Math.sin(time * 0.28) * 0.15, driftZ);
      outTarget.set(driftX - 1.0, 0.35, driftZ - 12.0);
      desiredFov = 54 + fovPad;
    }
  }

  const offsetVec = new THREE.Vector3();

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

    // Apply live Camera Height slider offset (lets you soar up to top-down POV from any shot!)
    if (active !== 'underwater' && active !== 'rise') {
      desiredPos.y += heightOffset;
    }

    // Apply interactive pointer drag orbit cleanly around target
    if (Math.abs(dragYaw) > 0.001 || Math.abs(dragPitch) > 0.001) {
      offsetVec.subVectors(desiredPos, desiredTarget);
      const r = offsetVec.length();
      const baseYaw = Math.atan2(offsetVec.x, offsetVec.z);
      const basePitch = Math.asin(Math.max(-0.98, Math.min(0.98, offsetVec.y / Math.max(r, 0.01))));
      const nextYaw = baseYaw + dragYaw;
      const nextPitch = Math.max(-0.15, Math.min(1.42, basePitch + dragPitch));
      desiredPos.set(
        desiredTarget.x + r * Math.cos(nextPitch) * Math.sin(nextYaw),
        desiredTarget.y + r * Math.sin(nextPitch),
        desiredTarget.z + r * Math.cos(nextPitch) * Math.cos(nextYaw)
      );
    }

    smoothPx += (pointerX - smoothPx) * Math.min(1, dt * 3.0);
    smoothPy += (pointerY - smoothPy) * Math.min(1, dt * 3.0);
    const pxScale = active === 'flowers' ? 0.28 : active === 'beach' ? 1.8 : 0.95;
    desiredPos.x += smoothPx * pxScale;
    desiredPos.y += smoothPy * (pxScale * 0.32);

    if (active !== 'underwater' && active !== 'rise' && getWaterHeight) {
      const minClear = getWaterHeight() + 0.9;
      if (desiredPos.y < minClear) desiredPos.y = minClear;
    }

    const damp = active === 'rise' ? Math.min(1, dt * 2.6) : Math.min(1, dt * 1.8);
    pos.lerp(desiredPos, damp);
    target.lerp(desiredTarget, damp);
    currentFov += (desiredFov - currentFov) * Math.min(1, dt * 2.0);

    camera.fov = currentFov;
    camera.position.copy(pos);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    return {
      shot: active,
      mode,
      sprayIntensity: active === 'wave' ? 1.0 : active === 'beach' ? 0.55 : active === 'horizon' ? 0.32 : 0.0,
    };
  }

  return {
    setMode,
    setPointer,
    addDrag,
    setHeightOffset,
    resetOffsets,
    replayRise,
    getActiveShot,
    update,
  };
}
