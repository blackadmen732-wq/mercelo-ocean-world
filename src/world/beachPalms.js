import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';
import { shoreXAt, beachHeightAt } from '../ocean/abyssalEngine.js';

/**
 * Tropical Coconut Palms lining the curved golden coastal beach dunes (v4)
 * Uses Sketchfab CC-BY `palm.glb` (486 KB Draco + WebP) with realistic sunlit golden-green
 * backlit frond translucency & PMREM environment reflections (never dark flat silhouettes!).
 */
export function createBeachPalms() {
  const group = new THREE.Group();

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
    root.rotation.set(0, s.yaw, s.lean);
    group.add(root);
    return { ...s, root, phase: idx * 1.37 };
  });

  loadCachedGLTF('./assets/models/palm.glb', { section: 'palms' })
    .then((gltf) => {
      palms.forEach((p) => {
        const { root } = instantiateNormalized(gltf, {
          targetSize: p.height,
          anchor: 'bottom',
          envMapIntensity: 1.45,
        });
        // Realistic golden-hour palm frond & bark shading:
        // Lift dark baked textures, enable double-sided sunlit frond translucency & warm bounce!
        root.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            m.side = THREE.DoubleSide;
            if ('roughness' in m) m.roughness = Math.min(0.68, Math.max(0.42, m.roughness ?? 0.56));
            if ('metalness' in m) m.metalness = 0.0;
            const isLeaf =
              (obj.name && /leaf|frond|palm|foliage/i.test(obj.name)) ||
              (m.name && /leaf|frond|palm|foliage|green/i.test(m.name));
            if ('color' in m && m.color) {
              // Brighten & warm foliage/bark so sunset light reveals texture instead of crushing to black
              if (isLeaf) {
                m.color.setRGB(
                  Math.min(1, m.color.r * 1.45 + 0.14),
                  Math.min(1, m.color.g * 1.55 + 0.18),
                  Math.min(1, m.color.b * 1.10 + 0.04)
                );
              } else {
                m.color.setRGB(
                  Math.min(1, m.color.r * 1.35 + 0.14),
                  Math.min(1, m.color.g * 1.25 + 0.11),
                  Math.min(1, m.color.b * 1.15 + 0.07)
                );
              }
            }
            if ('emissive' in m) {
              // Subtle backlit golden-olive subsurface glow streaming through palm fronds!
              m.emissive = new THREE.Color(isLeaf ? 0x465218 : 0x3b2816);
              m.emissiveIntensity = isLeaf ? 0.34 : 0.18;
            }
          });
        });
        p.root.add(root);
      });
    })
    .catch((err) => console.warn('palm.glb load warning:', err));

  function update(time) {
    palms.forEach((p) => {
      p.root.rotation.z = p.lean + Math.sin(time * 0.85 + p.phase) * 0.024;
      p.root.rotation.x = Math.cos(time * 0.65 + p.phase) * 0.016;
    });
  }

  return { group, update };
}
