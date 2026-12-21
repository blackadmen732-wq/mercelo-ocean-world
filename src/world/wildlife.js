import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';

/**
 * Occasional Distant Silhouetted Seabirds
 * Gliding gracefully far across the golden sunset sky (matching reference photography —
 * distant, atmospheric, never distracting in the foreground).
 */
export function createDistantSeabirds() {
  const flockRoot = new THREE.Group();
  const BIRD_COUNT = 6;
  const mixers = [];
  const slots = [];

  for (let i = 0; i < BIRD_COUNT; i++) {
    const slot = {
      root: new THREE.Group(),
      cx: 6.0 + (i - 2.5) * 8.5,
      cz: -88.0 - (i % 3) * 18.0,
      radiusX: 28 + (i % 3) * 11,
      radiusZ: 18 + (i % 2) * 9,
      alt: 12.5 + (i % 4) * 3.6,
      speed: 0.14 + (i % 3) * 0.025,
      phase: i * 1.15,
      wingspan: 1.55 + (i % 2) * 0.25,
      mixer: null,
    };
    flockRoot.add(slot.root);
    slots.push(slot);
  }

  let golden = 1;
  const tints = [];
  // White gulls by day; warm dark shapes against a low sun
  const applyMood = () => tints.forEach(({ mat, base }) => {
    mat.color.copy(base);
    if (golden > 0.5) mat.color.multiply(new THREE.Color(0.55, 0.48, 0.44));
    else mat.color.multiplyScalar(1.15);
    if (mat.emissive) {
      mat.emissive.setRGB(1, 1, 1);
      mat.emissiveIntensity = golden > 0.5 ? 0.0 : 0.16;
    }
  });

  loadCachedGLTF('./assets/models/seagull.glb', { section: 'birds' })
    .then((gltf) => {
      slots.forEach((slot, idx) => {
        const { root, animations } = instantiateNormalized(gltf, {
          targetSize: slot.wingspan,
          anchor: 'center',
          envMapIntensity: 0.5,
        });
        root.traverse((obj) => {
          if (obj.isMesh && obj.material && obj.material.color) {
            obj.material = obj.material.clone();
            obj.material.emissiveMap = obj.material.map || null;
            tints.push({ mat: obj.material, base: obj.material.color.clone() });
          }
        });
        applyMood();
        slot.root.add(root);
        if (animations.length > 0) {
          const mixer = new THREE.AnimationMixer(root);
          const action = mixer.clipAction(animations[0]);
          action.timeScale = 0.85 + (idx % 3) * 0.1;
          action.time = idx * 0.55;
          action.play();
          slot.mixer = mixer;
          mixers.push(mixer);
        }
      });
    })
    .catch((err) => console.warn('seagull.glb load warning:', err));

  function update(time, dt) {
    slots.forEach((s) => {
      const a = time * s.speed + s.phase;
      const x = s.cx + Math.cos(a) * s.radiusX;
      const z = s.cz + Math.sin(a) * s.radiusZ;
      const y = s.alt + Math.sin(a * 1.7) * 1.6;

      const vx = -Math.sin(a) * s.radiusX * s.speed;
      const vz = Math.cos(a) * s.radiusZ * s.speed;
      const heading = Math.atan2(vx, vz);

      s.root.position.set(x, y, z);
      s.root.rotation.set(Math.sin(a * 1.7) * 0.08, heading, Math.cos(a) * 0.16);

      if (s.mixer) {
        const glide = Math.sin(time * 0.45 + s.phase) > 0.3;
        s.mixer.update(dt * (glide ? 0.25 : 0.95));
      }
    });
  }

  return {
    group: flockRoot,
    /** 0 = daylight, 1 = golden hour */
    setMood(g) {
      golden = g;
      applyMood();
    },
    update,
  };
}
