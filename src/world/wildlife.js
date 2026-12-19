import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';

/**
 * Living Coastal Seabirds — Powered by REAL Sketchfab CC-BY Animated Seagull (`seagull.glb`,
 * by Dayvable) with real coastal gull plumage (white body, grey mantle, black-tipped wings,
 * yellow beak) and skeletal wing-flap animation + natural soaring glides & coastal swoops!
 */

export function createWildlifeSystem(sunDir, ripplePool, quality) {
  const group = new THREE.Group();
  const flockRoot = new THREE.Group();
  group.add(flockRoot);

  const birdSlots = [];
  const mixers = [];

  const MAX_BIRDS = 12;
  for (let i = 0; i < MAX_BIRDS; i++) {
    const flock = i < 7 ? 0 : 1;
    const slot = {
      root: new THREE.Group(),
      flock,
      orbitRadius: flock === 0 ? 17 + (i % 5) * 4.0 : 28 + (i % 4) * 5.0,
      orbitSpeed: flock === 0 ? 0.14 + (i % 3) * 0.012 : -0.115 - (i % 3) * 0.010,
      altitude: flock === 0 ? 4.4 + (i % 4) * 1.45 : 8.6 + (i % 3) * 2.0,
      angleOffset: i * 0.58 + (flock ? 1.7 : 0.0),
      centerX: flock === 0 ? -6.0 : 8.0,
      centerZ: flock === 0 ? -18.0 : -30.0,
      wingspan: 1.25 + (i % 4) * 0.18, // realistic coastal gull wingspan (~1.25m–1.8m)
      bobPhase: i * 1.17,
      diveCycle: i === 2 || i === 5, // two gulls occasionally swoop gracefully down toward waves!
      pos: new THREE.Vector3(-6, 5.5, -18),
    };
    flockRoot.add(slot.root);
    birdSlots.push(slot);
  }

  // Load real Sketchfab CC-BY animated coastal Seagull (`seagull.glb`)
  loadCachedGLTF('./assets/models/seagull.glb')
    .then((gltf) => {
      birdSlots.forEach((slot, idx) => {
        const { root, animations } = instantiateNormalized(gltf, {
          targetSize: slot.wingspan,
          anchor: 'center',
          envMapIntensity: 0.9,
        });
        slot.root.add(root);

        if (animations.length > 0) {
          const mixer = new THREE.AnimationMixer(root);
          const clip = animations[0];
          const action = mixer.clipAction(clip);
          action.timeScale = 0.78 + (idx % 5) * 0.11;
          action.play();
          mixer.setTime((idx * 0.31) % Math.max(clip.duration, 0.1));
          mixers.push({ mixer, action, phase: slot.bobPhase });
        }
      });
    })
    .catch((err) => console.warn('Sketchfab seagull.glb load warning:', err));

  function applyQuality(q) {
    birdSlots.forEach((s, i) => {
      s.root.visible = i < Math.min(q.seabirdCount, MAX_BIRDS);
    });
  }
  applyQuality(quality);

  function update(time, dt) {
    // Natural gull rhythm: alternate rhythmic wingbeats with calm soaring glides
    for (let i = 0; i < mixers.length; i++) {
      const m = mixers[i];
      const glide = Math.sin(time * 0.45 + m.phase) > 0.35 ? 0.22 : 1.0;
      m.mixer.update(dt * glide);
    }

    for (let i = 0; i < birdSlots.length; i++) {
      const b = birdSlots[i];
      if (!b.root.visible) continue;
      const ang = time * b.orbitSpeed + b.angleOffset;
      const rMod = b.orbitRadius + Math.sin(time * 0.20 + b.bobPhase) * 3.6;
      const x = b.centerX + Math.cos(ang) * rMod;
      const z = b.centerZ + Math.sin(ang) * rMod * 0.60;

      // Occasional graceful coastal dive/swoop down near the golden wave crests
      let diveDip = 0;
      if (b.diveCycle) {
        const cycle = Math.sin(time * 0.24 + b.bobPhase);
        if (cycle > 0.55) {
          diveDip = -Math.pow((cycle - 0.55) / 0.45, 2.0) * 2.8;
        }
      }
      const y = Math.max(1.4, b.altitude + Math.sin(time * 0.50 + b.bobPhase) * 0.9 + diveDip);

      const angN = ang + 0.08 * Math.sign(b.orbitSpeed);
      const nx = b.centerX + Math.cos(angN) * rMod;
      const nz = b.centerZ + Math.sin(angN) * rMod * 0.60;
      const heading = Math.atan2(nx - x, nz - z);
      const bank = Math.sign(b.orbitSpeed) * 0.26 + Math.sin(time * 0.55 + b.bobPhase) * 0.08;

      b.pos.set(x, y, z);
      b.root.position.set(x, y, z);
      b.root.rotation.set(diveDip * 0.14, heading, bank, 'YXZ');
    }
  }

  function getLeadBirdPos(out = new THREE.Vector3()) {
    return out.copy(birdSlots[0].pos);
  }

  return { group, update, applyQuality, getLeadBirdPos };
}
