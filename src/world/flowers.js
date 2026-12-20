import * as THREE from 'three';
import { createFloatingLilies, addPetalTranslucency } from './lilies.js';

/**
 * Flowers set: white lilies (see lilies.js) floating in clear shallow water with loose
 * white and blush-pink petals drifting around them, like your flowers-on-water photo.
 * The water reflects them through the ocean's screen-space reflections.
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

  // White lilies drifting in the clear shallow cove (the first four drive wave probes 4..7)
  const lilies = createFloatingLilies(engine, {
    centerX: 0,
    centerZ: 0,
    section: 'flowers',
    dropsPerFlower: 22,
    specs: [
      { x: -0.78, z: -10.55, size: 0.62, yaw: 0.45, probeIdx: 4 },
      { x: 0.48, z: -11.05, size: 0.56, yaw: 2.35, probeIdx: 5 },
      { x: -0.10, z: -11.75, size: 0.50, yaw: 1.40, probeIdx: 6 },
      { x: 1.15, z: -10.35, size: 0.46, yaw: 4.20, probeIdx: 7 },
      { x: -2.10, z: -12.60, size: 0.52, yaw: 0.90, probeIdx: 6, extra: true },
      { x: 2.35, z: -12.10, size: 0.48, yaw: 3.10, probeIdx: 5, extra: true },
      { x: -1.55, z: -9.30, size: 0.44, yaw: 5.10, probeIdx: 4, extra: true },
      { x: 0.95, z: -13.40, size: 0.58, yaw: 1.95, probeIdx: 6, extra: true },
      { x: -3.20, z: -10.80, size: 0.40, yaw: 2.60, probeIdx: 4, extra: true },
      { x: 3.10, z: -9.70, size: 0.42, yaw: 4.80, probeIdx: 7, extra: true },
    ],
  });
  group.add(lilies.group);
  const items = lilies.items;

  // Loose curved petals drifting around the lilies
  const PETAL_COUNT = 48;
  const petalGeo = createTeardropPetalGeometry();
  const petalMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.0,
    sheen: 0.6,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color(1.0, 0.95, 0.95),
    clearcoat: 0.4,
    clearcoatRoughness: 0.15,
    side: THREE.DoubleSide,
  });
  addPetalTranslucency(petalMat, engine, 0.9);
  const petals = new THREE.InstancedMesh(petalGeo, petalMat, PETAL_COUNT);
  // Mix of white lily petals and blush-pink petals, each a slightly different shade
  const pc = new THREE.Color();
  for (let i = 0; i < PETAL_COUNT; i++) {
    if (i % 3 === 0) pc.setRGB(0.98, 0.975, 0.955);
    else pc.setRGB(0.97, 0.62 + (i % 5) * 0.035, 0.68 + (i % 4) * 0.03);
    petals.setColorAt(i, pc);
  }
  let pseed = 4242;
  const prnd = () => ((pseed = (pseed * 16807) % 2147483647) / 2147483647);
  const petalSeeds = Array.from({ length: PETAL_COUNT }, (_, i) => ({
    ox: (prnd() - 0.5) * 7.0,
    oz: (prnd() - 0.5) * 5.5,
    phase: i * 1.17,
    rot: prnd() * Math.PI * 2,
    scale: 0.65 + prnd() * 0.5,
  }));
  group.add(petals);
  const dummy = new THREE.Object3D();

  let avgFlowerH = 0;

  function update(time, dt) {
    lilies.update(time, dt);
    let hSum = 0;
    items.forEach((f, idx) => {
      if (f.extra) return;
      engine.flowerCenters[idx].set(f.root.position.x, 0, f.root.position.z);
      hSum += engine.probeResults[f.probeIdx].h;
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
