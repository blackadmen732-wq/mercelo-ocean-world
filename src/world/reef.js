import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';
import { beachHeightAt } from '../ocean/abyssalEngine.js';

/**
 * Shallow reef for the underwater and reef-from-above sets:
 *  - coast_rocks_01 (Poly Haven, CC0) photoscanned rocks set into the sand
 *  - coral.glb (Sharon Kunne, CC-BY) clusters around the rocks
 *  - fish_school.glb (LasquetiSpice, CC-BY) animated schools swimming loops
 * The water here is only about 2.5 m deep, so everything is sized to sit under the surface.
 */
export function createReef(engine) {
  const group = new THREE.Group();
  const mixers = [];
  const schools = [];

  // The scan is a wide, low rock shelf (about 60 m across, 3 m tall), so it's placed as
  // patches of reef a few metres across that rise about half a metre out of the sand.
  const ROCKS = [
    { x: -3.0, z: -9.0, size: 9.0, rotY: 0.4 },
    { x: 3.2, z: -12.5, size: 7.5, rotY: 2.1 },
    { x: -1.0, z: -17.0, size: 11.0, rotY: 1.3 },
  ];
  const CORAL = [
    { x: -1.4, z: -9.4, size: 0.9, rotY: 0.6 },
    { x: 1.6, z: -10.0, size: 0.75, rotY: 2.4 },
    { x: -3.6, z: -12.0, size: 1.0, rotY: 1.2 },
    { x: 1.4, z: -14.2, size: 0.85, rotY: 4.1 },
    { x: 3.6, z: -8.2, size: 0.7, rotY: 5.0 },
    { x: -0.4, z: -12.8, size: 0.6, rotY: 0.2 },
  ];
  const ORBITS = [
    { cx: -0.6, cz: -8.0, y: -1.5, r: 2.2, spd: 0.2, phase: 0.3, size: 1.6 },
    { cx: 0.8, cz: -10.5, y: -1.8, r: 2.8, spd: -0.16, phase: 2.2, size: 1.8 },
  ];

  loadCachedGLTF('./assets/models/coast_rocks_01.glb', { section: 'reef' })
    .then((gltf) => {
      ROCKS.forEach((p) => {
        const { root } = instantiateNormalized(gltf, { targetSize: p.size, anchor: 'bottom', envMapIntensity: 0.5 });
        root.position.set(p.x, beachHeightAt(p.x, p.z) - 0.12, p.z);
        root.rotation.y = p.rotY;
        root.scale.y = 3.2; // the shelf scan is very flat; lift it into reef boulders
        group.add(root);
      });
    })
    .catch((err) => console.warn('rocks load warning:', err));

  loadCachedGLTF('./assets/models/coral.glb', { section: 'reef' })
    .then((gltf) => {
      CORAL.forEach((p) => {
        const { root } = instantiateNormalized(gltf, { targetSize: p.size, anchor: 'bottom', envMapIntensity: 0.7 });
        root.position.set(p.x, beachHeightAt(p.x, p.z) - 0.06, p.z);
        root.rotation.y = p.rotY;
        group.add(root);
      });
    })
    .catch((err) => console.warn('coral load warning:', err));

  loadCachedGLTF('./assets/models/fish_school.glb', { section: 'reef' })
    .then((gltf) => {
      ORBITS.forEach((orb, idx) => {
        const { root, animations } = instantiateNormalized(gltf, { targetSize: orb.size, anchor: 'center', envMapIntensity: 0.9 });
        group.add(root);
        if (animations && animations.length) {
          const mixer = new THREE.AnimationMixer(root);
          const action = mixer.clipAction(animations[0]);
          action.timeScale = 0.85 + idx * 0.12;
          action.play();
          mixers.push(mixer);
        }
        schools.push({ root, ...orb });
      });
    })
    .catch((err) => console.warn('fish load warning:', err));

  function update(time, dt) {
    if (!group.visible) return;
    for (const m of mixers) m.update(dt);
    for (const s of schools) {
      const ang = time * s.spd + s.phase;
      s.root.position.set(
        s.cx + Math.cos(ang) * s.r,
        s.y + Math.sin(time * 0.6 + s.phase) * 0.15,
        s.cz + Math.sin(ang) * s.r * 0.7
      );
      s.root.rotation.y = Math.atan2(-Math.sin(ang) * s.spd, Math.cos(ang) * s.spd * 0.7);
    }
  }

  return { group, update };
}
