import * as THREE from 'three';
import { MeshSurfaceSampler } from 'three/examples/jsm/math/MeshSurfaceSampler.js';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';

/**
 * White lilies (lilies.glb, sligocreatures, CC-BY) floating on the swell.
 * Each lily reads the real wave height and slope from the engine's GPU probes, so it
 * rises, falls and tilts with the water.
 *
 * Petals: our own white-lily petal texture and normal map (dev: scripts/lily_tex.py) with
 * soft parallel veins, the midrib groove and the green throat, light coming through the
 * petal from behind (translucency), a satin sheen and a wet clear coat. Water drops sit on
 * the upturned petal surfaces: real refractive spheres (transmission, IOR 1.33), so each
 * drop bends the petal behind it and catches a bright sun highlight.
 * The water reflects the flowers through the ocean's screen-space reflections.
 */

const texLoader = new THREE.TextureLoader();
let petalTex = null;
function petalTextures() {
  if (!petalTex) {
    const diff = texLoader.load('./assets/models/lily_petal_diff.webp');
    diff.colorSpace = THREE.SRGBColorSpace;
    diff.flipY = false; // glTF UV convention
    diff.anisotropy = 8;
    const nor = texLoader.load('./assets/models/lily_petal_nor.webp');
    nor.flipY = false;
    nor.anisotropy = 8;
    petalTex = { diff, nor };
  }
  return petalTex;
}

// Light that passes through a thin petal: strongest when the sun is behind the petal
// and the viewer looks toward the sun, plus a soft wrap on the shadowed side.
export function addPetalTranslucency(mat, engine, strength) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDirL = { value: engine.sunDir };
    shader.uniforms.uSunColL = { value: engine.sunColor };
    shader.uniforms.uTransl = { value: strength };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunDirL;\nuniform vec3 uSunColL;\nuniform float uTransl;')
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          vec3 Lv = normalize((viewMatrix * vec4(uSunDirL, 0.0)).xyz);
          vec3 Vv = normalize(vViewPosition);
          float through = pow(clamp(dot(Vv, Lv), 0.0, 1.0), 3.0);
          float wrap = clamp(dot(-normal, Lv) * 0.6 + 0.4, 0.0, 1.0);
          vec3 tint = diffuseColor.rgb * vec3(1.0, 0.98, 0.9);
          reflectedLight.directDiffuse += tint * uSunColL * (through * 0.6 + wrap * 0.28) * uTransl;
        }`
      );
  };
}

function petalMaterial(engine) {
  const { diff, nor } = petalTextures();
  const m = new THREE.MeshPhysicalMaterial({
    map: diff,
    normalMap: nor,
    normalScale: new THREE.Vector2(0.9, 0.9),
    color: new THREE.Color(1, 1, 1),
    roughness: 0.46,
    metalness: 0,
    sheen: 0.7,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color(1.0, 0.985, 0.96),
    clearcoat: 0.35,
    clearcoatRoughness: 0.18,
    side: THREE.DoubleSide,
  });
  addPetalTranslucency(m, engine, 1.0);
  return m;
}

const dropMat = new THREE.MeshPhysicalMaterial({
  color: 0xffffff,
  metalness: 0,
  roughness: 0.02,
  transmission: 1.0,
  thickness: 0.01,
  ior: 1.333,
  clearcoat: 1.0,
  clearcoatRoughness: 0.0,
  envMapIntensity: 1.4,
});
const dropGeo = new THREE.SphereGeometry(1, 16, 10);

// Scatter water drops over the upward-facing parts of the petals (in the model's own space)
function addDrops(model, count, sizeScale, seed) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const petals = [];
  model.traverse((o) => { if (o.isMesh && o.userData.isPetal) petals.push(o); });
  if (!petals.length) return;
  model.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
  const drops = new THREE.InstancedMesh(dropGeo, dropMat, count);
  drops.frustumCulled = false;
  const p = new THREE.Vector3(), n = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion(), sc = new THREE.Vector3(), m4 = new THREE.Matrix4();
  const nm = new THREE.Matrix3();
  let placed = 0, tries = 0;
  const samplers = petals.map((mesh) => new MeshSurfaceSampler(mesh).setRandomGenerator(rnd).build());
  while (placed < count && tries < count * 40) {
    tries++;
    const k = Math.floor(rnd() * petals.length);
    samplers[k].sample(p, n);
    const mw = new THREE.Matrix4().multiplyMatrices(inv, petals[k].matrixWorld);
    p.applyMatrix4(mw);
    nm.getNormalMatrix(mw);
    n.applyMatrix3(nm).normalize();
    if (n.y < 0) n.negate(); // double-sided petals: use the side facing the sky
    if (n.y < 0.45) continue; // drops only rest where the petal faces up
    const r = (0.006 + rnd() * rnd() * 0.016) * sizeScale;
    q.setFromUnitVectors(up, n);
    sc.set(r, r * 0.62, r); // a resting drop is flattened by its weight
    p.addScaledVector(n, r * 0.45);
    m4.compose(p, q, sc);
    drops.setMatrixAt(placed++, m4);
  }
  drops.count = placed;
  drops.instanceMatrix.needsUpdate = true;
  model.add(drops);
}

/**
 * opts: centerX/centerZ (patch of water), section(s) for the loading gate, specs
 * (offsets from the centre; probeIdx 4..7 drive the real wave probes)
 */
export function createFloatingLilies(engine, opts = {}) {
  const { centerX = -62.0, centerZ = 0, section = 'lilies', specs, dropsPerFlower = 16 } = opts;
  const group = new THREE.Group();
  group.userData.section = section;

  const SPECS = specs || [
    { x: -0.70, z: -10.55, size: 0.95, yaw: 0.4, probeIdx: 4 },
    { x: 0.55, z: -11.20, size: 0.85, yaw: 2.3, probeIdx: 5 },
    { x: -0.20, z: -11.95, size: 0.78, yaw: 1.4, probeIdx: 6 },
    { x: 1.20, z: -10.30, size: 0.72, yaw: 4.2, probeIdx: 7 },
    { x: -1.90, z: -12.40, size: 0.80, yaw: 0.9, probeIdx: 6, extra: true },
    { x: 2.20, z: -12.20, size: 0.70, yaw: 3.1, probeIdx: 5, extra: true },
    { x: -1.60, z: -9.50, size: 0.66, yaw: 5.1, probeIdx: 4, extra: true },
    { x: 0.90, z: -13.30, size: 0.88, yaw: 1.9, probeIdx: 6, extra: true },
  ];

  const items = SPECS.map((s0, idx) => {
    const spec = { ...s0, x: s0.x + centerX, z: s0.z + centerZ };
    const root = new THREE.Group();
    root.position.set(spec.x, 0, spec.z);
    group.add(root);
    return { ...spec, root, phase: idx * 1.37, smoothY: 0, smoothRx: 0, smoothRz: 0 };
  });

  loadCachedGLTF('./assets/models/lilies.glb', { section: ['lilies', 'flowers'] })
    .then((gltf) => {
      const pMat = petalMaterial(engine);
      items.forEach((it, idx) => {
        const { root } = instantiateNormalized(gltf, { targetSize: it.size, anchor: 'center', envMapIntensity: 1.0 });
        root.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          const name = (obj.material.name || '').toLowerCase();
          const old = obj.material;
          if (name.startsWith('petal')) {
            obj.material = pMat;
            obj.userData.isPetal = true;
          } else if (name === 'leaf') {
            const m = new THREE.MeshPhysicalMaterial({
              map: old.map,
              roughness: 0.38,
              metalness: 0,
              clearcoat: 0.8,
              clearcoatRoughness: 0.08,
              side: THREE.DoubleSide,
            });
            addPetalTranslucency(m, engine, 0.35);
            obj.material = m;
          } else if (name === 'stem') {
            obj.visible = false; // hangs under the water, never seen from above
          }
        });
        it.root.add(root);
        it.model = root;
        if (dropsPerFlower > 0) addDrops(root, dropsPerFlower, 1.0, 977 + idx * 131);
      });
      // Sit the flower on the water: find the bottom of its visible parts once
      items.forEach((it) => {
        if (!it.model) return;
        const box = new THREE.Box3();
        it.root.updateMatrixWorld(true);
        it.model.traverse((o) => {
          if (o.isMesh && o.visible && !o.isInstancedMesh) {
            o.geometry.computeBoundingBox();
            box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));
          }
        });
        it.floatOffset = -(box.min.y - it.root.position.y);
      });
    })
    .catch((err) => console.warn('lilies load warning:', err));

  function update(time, dt) {
    if (!group.visible) return;
    const smooth = Math.min(1, dt * 14.0);
    items.forEach((it) => {
      const wx = it.x + Math.sin(time * 0.11 + it.phase) * 0.16;
      const wz = it.z + Math.cos(time * 0.09 + it.phase) * 0.13;
      if (!it.extra) engine.probePositions[it.probeIdx].set(wx, wz);
      const s = engine.probeResults[it.probeIdx];
      const bob = it.extra ? Math.sin(time * 0.8 + it.phase * 2.1) * 0.04 : 0;
      const ty = s.h + bob + (it.floatOffset || 0) - 0.02;
      const trx = Math.max(-0.22, Math.min(0.22, s.sz * 0.34));
      const trz = Math.max(-0.22, Math.min(0.22, -s.sx * 0.34));
      it.smoothY += (ty - it.smoothY) * smooth;
      it.smoothRx += (trx - it.smoothRx) * smooth;
      it.smoothRz += (trz - it.smoothRz) * smooth;
      it.root.position.set(wx, it.smoothY, wz);
      it.root.rotation.set(it.smoothRx, it.yaw + Math.sin(time * 0.12 + it.phase) * 0.1, it.smoothRz);
    });
  }

  return { group, update, items };
}
