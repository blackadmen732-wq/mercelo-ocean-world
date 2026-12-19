import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';

/**
 * Graceful Distant Teak Sailing Yacht
 * Rendered inside Abyssal's sceneA for real SSR water reflections and exact 3-point GPU FFT buoyancy.
 */
export function createSailboat(engine) {
  const root = new THREE.Group();
  const holder = new THREE.Group();
  root.add(holder);

  loadCachedGLTF('./assets/models/yacht.glb', { deferMs: 200 })
    .then((gltf) => {
      const { root: yachtRoot } = instantiateNormalized(gltf, {
        targetSize: 13.8,
        anchor: 'bottom',
        envMapIntensity: 0.95,
      });

      // Harmonize sailboat PBR materials + add warm backlit sunset translucency to sails
      yachtRoot.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if ('roughness' in m) m.roughness = Math.max(0.28, m.roughness ?? 0.48);
          if ('color' in m && m.color) {
            const lum = m.color.r * 0.3 + m.color.g * 0.59 + m.color.b * 0.11;
            m.color.multiply(new THREE.Color(0.98, 0.90, 0.80));
            // Light-colored sails catch warm golden sunset glow when backlit!
            if (lum > 0.55 && 'emissive' in m) {
              m.emissive = new THREE.Color(0x6e3610);
              m.emissiveIntensity = 0.28;
            }
          }
        });
      });

      const box = new THREE.Box3().setFromObject(yachtRoot);
      const sz = box.getSize(new THREE.Vector3());
      // Seat hull cleanly so teak gunwales & cockpit ride clearly above swells!
      yachtRoot.position.y -= sz.y * 0.012;
      holder.add(yachtRoot);
    })
    .catch((err) => console.warn('yacht.glb load warning:', err));

  const state = {
    x: -22.0,
    z: -74.0,
    heading: 0.72,
    smoothY: -0.28,
    smoothPitch: 0,
    smoothRoll: 0,
  };

  function update(time, dt) {
    const driftX = state.x + Math.sin(time * 0.032) * 10.5;
    const driftZ = state.z + Math.cos(time * 0.025) * 6.5;
    const yaw = state.heading + Math.sin(time * 0.04) * 0.14;

    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);

    engine.probePositions[1].set(driftX, driftZ);
    engine.probePositions[2].set(driftX + fx * 4.5, driftZ + fz * 4.5);
    engine.probePositions[3].set(driftX + rx * 2.2, driftZ + rz * 2.2);

    const hCenter = engine.probeResults[1].h;
    const hBow = engine.probeResults[2].h;
    const hStbd = engine.probeResults[3].h;

    const avgH = hCenter * 0.5 + hBow * 0.25 + hStbd * 0.25;
    const targetY = Math.min(avgH, hCenter) - 0.34;
    const targetPitch = Math.max(-0.13, Math.min(0.13, Math.atan2(hBow - hCenter, 4.5) * 0.48));
    const targetRoll = Math.max(-0.16, Math.min(0.16, Math.atan2(hCenter - hStbd, 2.2) * 0.50 + 0.03));

    const k = Math.min(1, dt * 4.5);
    state.smoothY += (targetY - state.smoothY) * k;
    state.smoothPitch += (targetPitch - state.smoothPitch) * k;
    state.smoothRoll += (targetRoll - state.smoothRoll) * k;

    root.position.set(driftX, state.smoothY, driftZ);
    root.rotation.set(state.smoothPitch, yaw, state.smoothRoll);
  }

  return {
    root,
    getPosition(out = new THREE.Vector3()) {
      return out.copy(root.position);
    },
    update,
  };
}
