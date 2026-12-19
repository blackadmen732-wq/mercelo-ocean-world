import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';
import { shoreXAt, beachHeightAt } from '../ocean/abyssalEngine.js';

/**
 * Graceful Tropical Coconut Palms lining the curved golden coastal beach dunes
 * Uses real Sketchfab CC-BY `palm.glb` (486 KB Draco + WebP), gently swaying in the sea breeze.
 */
export function createBeachPalms() {
  const group = new THREE.Group();

  // Place 7 leaning palms organically along the upper golden sand dunes behind the wet swash zone
  const SPECS = [
    { z:   4.0, offset: 14.5, height: 11.5, yaw: 1.8, lean: 0.14 },
    { z:  -5.5, offset: 18.0, height: 13.2, yaw: 2.5, lean: 0.18 },
    { z: -14.0, offset: 13.5, height: 10.6, yaw: 1.4, lean: 0.20 },
    { z: -22.5, offset: 16.5, height: 12.8, yaw: 2.9, lean: 0.15 },
    { z: -31.0, offset: 14.0, height: 11.2, yaw: 2.1, lean: 0.22 },
    { z: -41.0, offset: 19.5, height: 13.8, yaw: 1.6, lean: 0.16 },
    { z: -52.0, offset: 16.0, height: 11.8, yaw: 2.7, lean: 0.19 },
  ];

  const palms = SPECS.map((s, idx) => {
    const x = shoreXAt(s.z) + s.offset;
    const y = beachHeightAt(x, s.z) - 0.18;
    const root = new THREE.Group();
    root.position.set(x, y, s.z);
    root.rotation.set(0, s.yaw, s.lean); // lean naturally seaward toward the breeze!
    group.add(root);
    return { ...s, root, phase: idx * 1.37 };
  });

  loadCachedGLTF('./assets/models/palm.glb', { deferMs: 250 })
    .then((gltf) => {
      palms.forEach((p) => {
        const { root } = instantiateNormalized(gltf, {
          targetSize: p.height,
          anchor: 'bottom',
          envMapIntensity: 0.75,
        });
        // Harmonize tropical foliage into golden-hour lighting
        root.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            if ('roughness' in m) m.roughness = Math.max(0.55, m.roughness ?? 0.75);
            if ('color' in m && m.color) {
              m.color.multiply(new THREE.Color(1.05, 1.0, 0.85));
            }
            if ('emissive' in m) {
              m.emissive = new THREE.Color(0x1f2c0d);
              m.emissiveIntensity = 0.22;
            }
          });
        });
        p.root.add(root);
      });
    })
    .catch((err) => console.warn('palm.glb load warning:', err));

  function update(time) {
    palms.forEach((p) => {
      p.root.rotation.z = p.lean + Math.sin(time * 0.85 + p.phase) * 0.025;
      p.root.rotation.x = Math.cos(time * 0.65 + p.phase) * 0.018;
    });
  }

  return { group, update };
}
