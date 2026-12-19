import * as THREE from 'three';
import { sampleOcean, WIND } from '../engine/waves.js';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';

/**
 * Hero Luxury Teak Sailing Yacht — Powered by REAL Sketchfab CC-BY `yacht.glb`
 * (by MesXwi: real teak wood deck planking, cockpit, cleats, ropes, lifebuoy, mast & sails)
 * riding our exact 4-point ocean wave buoyancy physics and emitting persistent hull wakes!
 */

export function createSailboat(sunDir, wakeTrail) {
  const root = new THREE.Group();
  const modelHolder = new THREE.Group();
  root.add(modelHolder);

  // Load real Sketchfab CC-BY Teak Sailing Yacht (`yacht.glb`, 935 KB Draco+WebP) progressively
  loadCachedGLTF('./assets/models/yacht.glb', { deferMs: 300 })
    .then((gltf) => {
      const { root: yachtRoot } = instantiateNormalized(gltf, {
        targetSize: 12.8, // Realistic ~12.8m luxury day-sailer height/length extent
        anchor: 'bottom',
        envMapIntensity: 1.15,
      });

      // Sit the yacht keel naturally so the teak wooden hull & cockpit ride clearly above swells!
      const box = new THREE.Box3().setFromObject(yachtRoot);
      const sz = new THREE.Vector3();
      box.getSize(sz);
      yachtRoot.position.y = -sz.y * 0.045;

      // Ensure sails/hull catch warm golden sunset lighting cleanly
      yachtRoot.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          m.side = THREE.DoubleSide;
          if ('roughness' in m && m.roughness > 0.85) m.roughness = 0.72;
        });
      });

      modelHolder.add(yachtRoot);
    })
    .catch((err) => console.warn('Sketchfab yacht.glb load warning:', err));

  const state = {
    position: new THREE.Vector3(-10, 0, -29),
    heading: 0.65,
    pitch: 0,
    roll: 0,
    heave: 0,
  };

  const sBow = { y: 0 };
  const sStern = { y: 0 };
  const sPort = { y: 0 };
  const sStbd = { y: 0 };

  function getBoatTargetXZ(t) {
    const w = t * 0.026 + 0.62;
    const x = -10.0 + Math.sin(w) * 26.0;
    const z = -28.0 + Math.sin(w * 2.0) * 10.0;
    return { x, z };
  }

  function update(time, dt, activeWaves) {
    const cur = getBoatTargetXZ(time);
    const next = getBoatTargetXZ(time + 0.45);
    const vx = (next.x - cur.x) / 0.45;
    const vz = (next.z - cur.z) / 0.45;
    const speed = Math.hypot(vx, vz);
    const targetHeading = Math.atan2(vx, vz);

    let dh = targetHeading - state.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    state.heading += dh * Math.min(1, dt * 1.4);

    const sinH = Math.sin(state.heading);
    const cosH = Math.cos(state.heading);

    // 4-point physical wave buoyancy (bow, stern, port, starboard)
    const L = 3.8;
    const B = 1.3;
    sampleOcean(cur.x + sinH * L, cur.z + cosH * L, time, activeWaves, sBow);
    sampleOcean(cur.x - sinH * L, cur.z - cosH * L, time, activeWaves, sStern);
    sampleOcean(cur.x - cosH * B, cur.z + sinH * B, time, activeWaves, sPort);
    sampleOcean(cur.x + cosH * B, cur.z - sinH * B, time, activeWaves, sStbd);

    const targetHeave = (sBow.y + sStern.y + sPort.y + sStbd.y) * 0.25 + 0.02;
    const targetPitch = -Math.atan2(sBow.y - sStern.y, L * 2.0) * 0.85;
    const targetRoll = Math.atan2(sStbd.y - sPort.y, B * 2.0) * 0.72 + 0.085 * WIND.strength;

    const damp = Math.min(1, dt * 3.0);
    state.heave = THREE.MathUtils.lerp(state.heave, targetHeave, damp);
    state.pitch = THREE.MathUtils.lerp(state.pitch, targetPitch, damp);
    state.roll = THREE.MathUtils.lerp(state.roll, targetRoll, damp);

    state.position.set(cur.x, state.heave, cur.z);
    root.position.copy(state.position);
    root.rotation.set(state.pitch, state.heading, state.roll, 'YXZ');

    // Feed trailing stern position into the ocean wake foam shader
    wakeTrail.update(
      cur.x - sinH * 4.2,
      cur.z - cosH * 4.2,
      time,
      THREE.MathUtils.clamp(speed * 0.95, 0.45, 1.4)
    );
  }

  return { group: root, state, update };
}
