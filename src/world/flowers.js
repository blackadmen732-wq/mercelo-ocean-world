import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';

/**
 * Photorealistic Floating Stemless Plumeria Blossoms (`plumeria.glb`)
 * Rendered inside Abyssal's sceneA for real SSR water reflections and crisp GPU FFT buoyancy
 * (probe indices 4..7) with genuine curved teardrop floating petals.
 */
function createTeardropPetalGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.055);
  shape.bezierCurveTo(0.036, -0.03, 0.044, 0.025, 0.0, 0.062);
  shape.bezierCurveTo(-0.044, 0.025, -0.036, -0.03, 0, -0.055);
  const geo = new THREE.ShapeGeometry(shape, 8);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    pos.setZ(i, x * x * 5.0 + y * y * 2.2);
  }
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

export function createFloatingFlowers(engine) {
  const group = new THREE.Group();

  // Four natural stemless floating Plumeria blossoms in the sunlit shallow cove (probe indices 4..7)
  const SPECS = [
    { x: -0.78, z: -10.55, size: 0.62, yaw: 0.45, tiltX: 0.12, probeIdx: 4 },
    { x:  0.48, z: -11.05, size: 0.56, yaw: 2.35, tiltX: -0.10, probeIdx: 5 },
    { x: -0.10, z: -11.75, size: 0.50, yaw: 1.40, tiltX: 0.08, probeIdx: 6 },
    { x:  1.15, z: -10.35, size: 0.46, yaw: 4.20, tiltX: -0.08, probeIdx: 7 },
    // Extra blooms drifting further out; they share the nearest wave-height probe and
    // add their own small bob, so they still ride the swell.
    { x: -2.10, z: -12.60, size: 0.52, yaw: 0.90, tiltX: 0.06, probeIdx: 6, extra: true },
    { x:  2.35, z: -12.10, size: 0.48, yaw: 3.10, tiltX: -0.05, probeIdx: 5, extra: true },
    { x: -1.55, z:  -9.30, size: 0.44, yaw: 5.10, tiltX: 0.09, probeIdx: 4, extra: true },
    { x:  0.95, z: -13.40, size: 0.58, yaw: 1.95, tiltX: -0.07, probeIdx: 6, extra: true },
    { x: -3.20, z: -10.80, size: 0.40, yaw: 2.60, tiltX: 0.05, probeIdx: 4, extra: true },
    { x:  3.10, z:  -9.70, size: 0.42, yaw: 4.80, tiltX: -0.06, probeIdx: 7, extra: true },
  ];

  const items = SPECS.map((spec, idx) => {
    const root = new THREE.Group();
    root.position.set(spec.x, 0.08, spec.z);
    group.add(root);
    return {
      ...spec,
      root,
      baseX: spec.x,
      baseZ: spec.z,
      phase: idx * 1.65,
      smoothY: 0.08,
      smoothRx: 0,
      smoothRz: 0,
    };
  });

  loadCachedGLTF('./assets/models/plumeria.glb', { section: 'flowers' })
    .then((gltf) => {
      items.forEach((f) => {
        const { root } = instantiateNormalized(gltf, {
          targetSize: f.size,
          anchor: 'bottom',
          envMapIntensity: 0.95,
        });
        root.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            m.side = THREE.DoubleSide;
            if ('roughness' in m) m.roughness = 0.40;
            if ('metalness' in m) m.metalness = 0.0;
            if ('color' in m && m.color) {
              m.color.multiply(new THREE.Color(1.0, 0.99, 0.97));
            }
            // Warm sunlit backlit subsurface glow so creamy petals shine against dark turquoise water
            if ('emissive' in m) {
              m.emissive = new THREE.Color(0x4a3a2a);
              m.emissiveIntensity = 0.12;
            }
          });
        });
        root.rotation.x = f.tiltX;
        f.root.add(root);
      });
    })
    .catch((err) => console.warn('plumeria load warning:', err));

  // Sculpted curved teardrop petals drifting softly around the Plumeria blooms
  const PETAL_COUNT = 48;
  const petalGeo = createTeardropPetalGeometry();
  const petalMat = new THREE.MeshStandardMaterial({
    color: 0xfdf8f2,
    emissive: 0x3d3128,
    emissiveIntensity: 0.10,
    roughness: 0.36,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const petals = new THREE.InstancedMesh(petalGeo, petalMat, PETAL_COUNT);
  const petalSeeds = Array.from({ length: PETAL_COUNT }, (_, i) => ({
    ox: (Math.random() - 0.5) * 7.0,
    oz: (Math.random() - 0.5) * 5.5,
    phase: i * 1.17,
    rot: Math.random() * Math.PI * 2,
    scale: 0.65 + Math.random() * 0.5,
  }));
  group.add(petals);
  const dummy = new THREE.Object3D();

  let avgFlowerH = 0;

  function update(time, dt) {
    const smooth = Math.min(1, dt * 18.0);
    let hSum = 0;
    items.forEach((f, idx) => {
      const wx = f.baseX + Math.sin(time * 0.14 + f.phase) * 0.22;
      const wz = f.baseZ + Math.cos(time * 0.11 + f.phase) * 0.18;

      if (!f.extra) {
        engine.probePositions[f.probeIdx].set(wx, wz);
        engine.flowerCenters[idx].set(wx, 0, wz);
      }

      const sample = engine.probeResults[f.probeIdx];
      if (!f.extra) hSum += sample.h;
      const bob = f.extra ? Math.sin(time * 0.9 + f.phase * 2.3) * 0.05 : 0;
      const targetY = sample.h + 0.055 + bob;
      const targetRx = Math.max(-0.26, Math.min(0.26, sample.sz * 0.38));
      const targetRz = Math.max(-0.26, Math.min(0.26, -sample.sx * 0.38));

      f.smoothY += (targetY - f.smoothY) * smooth;
      f.smoothRx += (targetRx - f.smoothRx) * smooth;
      f.smoothRz += (targetRz - f.smoothRz) * smooth;

      f.root.position.set(wx, f.smoothY, wz);
      f.root.rotation.set(f.smoothRx, f.yaw + Math.sin(time * 0.16 + f.phase) * 0.14, f.smoothRz);
    });

    avgFlowerH = hSum / items.filter((f) => !f.extra).length;
    for (let i = 0; i < PETAL_COUNT; i++) {
      const s = petalSeeds[i];
      const px = 0.1 + s.ox + Math.sin(time * 0.15 + s.phase) * 0.32;
      const pz = -10.9 + s.oz + Math.cos(time * 0.12 + s.phase) * 0.28;
      dummy.position.set(px, avgFlowerH + 0.065 + Math.sin(time * 1.3 + s.phase) * 0.01, pz);
      dummy.rotation.set(
        Math.sin(time * 0.9 + s.phase) * 0.12,
        s.rot + time * 0.09,
        Math.cos(time * 0.8 + s.phase) * 0.12
      );
      dummy.scale.setScalar(s.scale);
      dummy.updateMatrix();
      petals.setMatrixAt(i, dummy.matrix);
    }
    petals.instanceMatrix.needsUpdate = true;
  }

  return {
    group,
    items,
    getFlowerSurfaceY: () => avgFlowerH,
    update,
  };
}
