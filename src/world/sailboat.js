import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';

/**
 * Graceful Distant Teak Sailing Yacht
 * Rendered inside Abyssal's sceneA for real SSR water reflections and exact 3-point GPU FFT buoyancy.
 */
export function createSailboat(engine, opts = {}) {
  const { x = -22.0, z = -74.0, heading = 0.72, size = 13.8, probes = true, drift = 1.0 } = opts;
  const root = new THREE.Group();
  const holder = new THREE.Group();
  root.add(holder);

  let golden = 1; // which light the boat is dressed for (see setMood)
  const sailMats = [];
  const hullMats = [];

  function applyMood() {
    hullMats.forEach(({ mat, base }) => {
      mat.color.copy(base);
      if (golden > 0.5) mat.color.multiply(new THREE.Color(0.98, 0.92, 0.84));
    });
    sailMats.forEach(({ mat, base }) => {
      mat.color.copy(base);
      if (!mat.emissive) return;
      // Midday: white canvas with daylight coming through. Low sun: warm canvas lit from behind.
      if (golden > 0.5) {
        mat.color.multiply(new THREE.Color(1.0, 0.93, 0.83));
        mat.emissive.setHex(0x6e3610);
        mat.emissiveIntensity = 0.3;
      } else {
        mat.emissive.setHex(0x8f98a3);
        mat.emissiveIntensity = 0.32;
      }
    });
  }

  loadCachedGLTF('./assets/models/yacht.glb', { section: 'yacht' })
    .then((gltf) => {
      const { root: yachtRoot } = instantiateNormalized(gltf, {
        targetSize: size,
        anchor: 'bottom',
        envMapIntensity: 0.95,
      });

      const hullBox = new THREE.Box3();
      yachtRoot.updateMatrixWorld(true);
      yachtRoot.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        // Every part is exported as "blended", so none of them wrote depth and the sea was
        // drawn straight over the hull. The textures are solid, so draw them as solid.
        obj.material = obj.material.clone();
        const m = obj.material;
        m.transparent = false;
        m.depthWrite = true;
        m.alphaTest = 0.5;
        if ('roughness' in m) m.roughness = Math.max(0.28, m.roughness ?? 0.48);
        const entry = { mat: m, base: m.color.clone() };
        if (/canvas/i.test(m.name)) sailMats.push(entry);
        else hullMats.push(entry);
        if (/bottom_boat|top_boat/i.test(m.name)) hullBox.expandByObject(obj, true);
      });
      applyMood();

      // Float the hull at its waterline: the model's lowest point is the rudder, so
      // standing it on that left the whole boat riding above the sea.
      if (!hullBox.isEmpty()) {
        yachtRoot.position.y -= hullBox.min.y + (hullBox.max.y - hullBox.min.y) * 0.3;
      }
      holder.add(yachtRoot);
    })
    .catch((err) => console.warn('yacht.glb load warning:', err));

  const state = {
    x,
    z,
    heading,
    smoothY: -0.1,
    smoothPitch: 0,
    smoothRoll: 0,
  };

  function update(time, dt) {
    const driftX = state.x + Math.sin(time * 0.032 + x) * 10.5 * drift;
    const driftZ = state.z + Math.cos(time * 0.025 + x) * 6.5 * drift;
    const yaw = state.heading + Math.sin(time * 0.04) * 0.14;

    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);

    let hCenter, hBow, hStbd;
    if (probes) {
      engine.probePositions[1].set(driftX, driftZ);
      engine.probePositions[2].set(driftX + fx * 4.5, driftZ + fz * 4.5);
      engine.probePositions[3].set(driftX + rx * 2.2, driftZ + rz * 2.2);
      hCenter = engine.probeResults[1].h;
      hBow = engine.probeResults[2].h;
      hStbd = engine.probeResults[3].h;
    } else {
      // Far boats: gentle analytic swell instead of spending GPU height probes
      hCenter = Math.sin(time * 0.55 + x) * 0.35;
      hBow = Math.sin(time * 0.55 + x + 0.9) * 0.35;
      hStbd = Math.sin(time * 0.61 + x + 0.4) * 0.3;
    }

    const avgH = hCenter * 0.5 + hBow * 0.25 + hStbd * 0.25;
    // Ride on the averaged swell so the hull stays visible (v4 sank it below the waterline)
    const targetY = avgH - 0.06;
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
    /** 0 = daylight, 1 = golden hour */
    setMood(g) {
      golden = g;
      applyMood();
    },
    update,
  };
}
