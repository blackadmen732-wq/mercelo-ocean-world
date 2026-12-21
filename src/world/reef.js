import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';
import { beachHeightAt } from '../ocean/abyssalEngine.js';

/**
 * Shallow lagoon floor for the underwater set, laid out like a real tropical lagoon:
 * white rippled sand with scattered boulders in loose groups (Poly Haven photoscans,
 * CC0: rock_07, rock_09, namaqualand_boulder_03), coral heads (coral.glb, Sharon Kunne,
 * CC-BY) growing on and beside the rocks, and conch shells (lambis_shell, CC0) on the sand.
 * Each rock is set partly into the sand, the way rocks settle, so none floats on top.
 * No fish.
 */
let seed = 2027;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// Groups of rocks across the floor the underwater camera drifts over
const GROUPS = [
  { x: -4.5, z: -9.0, n: 5, spread: 2.6 },
  { x: 3.8, z: -12.5, n: 4, spread: 2.2 },
  { x: -1.5, z: -17.5, n: 6, spread: 3.2 },
  { x: 6.5, z: -21.0, n: 4, spread: 2.5 },
  { x: -7.5, z: -23.0, n: 5, spread: 3.0 },
  { x: 1.0, z: -28.0, n: 6, spread: 3.6 },
  { x: -3.0, z: -36.0, n: 5, spread: 4.0 },
];
const ROCK_KINDS = ['rock_07', 'rock_09', 'namaqualand_boulder_03'];

function buildLayout() {
  const rocks = [];
  const coral = [];
  GROUPS.forEach((g) => {
    for (let i = 0; i < g.n; i++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * g.spread;
      const big = i === 0;
      const size = big ? 2.4 + rnd() * 1.8 : 0.5 + rnd() * rnd() * 1.6; // a main rock and smaller ones round it
      rocks.push({ kind: Math.floor(rnd() * ROCK_KINDS.length), x: g.x + Math.cos(a) * r, z: g.z + Math.sin(a) * r, size, rotY: rnd() * 6.283, tilt: (rnd() - 0.5) * 0.5, sink: 0.18 + rnd() * 0.2 });
    }
    const nc = 3 + Math.floor(rnd() * 3);
    for (let i = 0; i < nc; i++) {
      const a = rnd() * Math.PI * 2, r = 0.6 + rnd() * g.spread;
      coral.push({ x: g.x + Math.cos(a) * r, z: g.z + Math.sin(a) * r, size: 0.8 + rnd() * 0.9, rotY: rnd() * 6.283 });
    }
  });
  const shells = [];
  for (let i = 0; i < 14; i++) shells.push({ x: -9 + rnd() * 18, z: -6 - rnd() * 30, size: 0.16 + rnd() * 0.1, rotY: rnd() * 6.283 });
  return { rocks, coral, shells };
}

export function createReef() {
  const group = new THREE.Group();
  const { rocks, coral, shells } = buildLayout();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3();

  // One instanced mesh per rock kind (and per part of it)
  ROCK_KINDS.forEach((kind, k) => {
    const mine = rocks.filter((r) => r.kind === k);
    if (!mine.length) return;
    loadCachedGLTF(`./assets/models/reef/${kind}.glb`, { section: 'reef' })
      .then((gltf) => {
        const scene = gltf.scene;
        scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(scene);
        const size = box.getSize(new THREE.Vector3());
        const centre = box.getCenter(new THREE.Vector3());
        const norm = 1 / Math.max(size.x, size.y, size.z);
        const hUnit = size.y * norm;
        const toBase = new THREE.Matrix4().makeScale(norm, norm, norm).multiply(new THREE.Matrix4().makeTranslation(-centre.x, -box.min.y, -centre.z));
        scene.traverse((obj) => {
          if (!obj.isMesh) return;
          const mat = obj.material.clone();
          if ('envMapIntensity' in mat) mat.envMapIntensity = 0.45;
          const inst = new THREE.InstancedMesh(obj.geometry, mat, mine.length);
          mine.forEach((r, i) => {
            e.set(r.tilt, r.rotY, r.tilt * 0.5);
            q.setFromEuler(e);
            sc.setScalar(r.size);
            p.set(r.x, beachHeightAt(r.x, r.z) - r.sink * hUnit * r.size, r.z);
            m4.compose(p, q, sc).multiply(toBase).multiply(obj.matrixWorld);
            inst.setMatrixAt(i, m4);
          });
          inst.instanceMatrix.needsUpdate = true;
          inst.computeBoundingSphere();
          group.add(inst);
        });
      })
      .catch((err) => console.warn(`${kind} load warning:`, err));
  });

  loadCachedGLTF('./assets/models/coral.glb', { section: 'reef' })
    .then((gltf) => {
      coral.forEach((c) => {
        const { root } = instantiateNormalized(gltf, { targetSize: c.size, anchor: 'bottom', envMapIntensity: 0.7 });
        root.position.set(c.x, beachHeightAt(c.x, c.z) - 0.05, c.z);
        root.rotation.y = c.rotY;
        group.add(root);
      });
    })
    .catch((err) => console.warn('coral load warning:', err));

  loadCachedGLTF('./assets/models/plants/lambis_shell.glb', { section: ['reef', 'plants'] })
    .then((gltf) => {
      shells.forEach((s) => {
        const { root } = instantiateNormalized(gltf, { targetSize: s.size, anchor: 'bottom', envMapIntensity: 0.6 });
        root.position.set(s.x, beachHeightAt(s.x, s.z) - 0.02, s.z);
        root.rotation.y = s.rotY;
        group.add(root);
      });
    })
    .catch((err) => console.warn('shell load warning:', err));

  function update() {}

  return { group, update };
}
