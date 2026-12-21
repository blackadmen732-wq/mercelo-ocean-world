import * as THREE from 'three';
import { loadCachedGLTF } from '../engine/assetPipeline.js';
import { shoreXAt, groundHeightAt, streamZAt, streamHalfWidth } from '../ocean/abyssalEngine.js';

/**
 * Green undergrowth and beach details, all Poly Haven photoscanned models (CC0):
 *  island_tree_02 (green trees behind the palms), pachira_aquatica_01, shrub_03/04,
 *  fern_02, calathea_orbifolia_01 and anthurium_botany_01 along the
 *  tree line under the palms, and lambis_shell (conch shells) on the sand near the water.
 * Each model is drawn as one instanced mesh per part, so 100+ plants cost a few draw calls.
 * Leaves sway in the wind (vertex shader), stronger toward their tips.
 */

let seed = 1234;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// s = metres inland from the waterline (negative = in the water). Nothing grows in the
// stream bed; 'bank' kinds grow along the stream's banks instead (d = metres from the bank).
function inStream(x, z) {
  const s = x - shoreXAt(z);
  return s > -8 && s < 80 && Math.abs(z - streamZAt(x)) < streamHalfWidth(s) + 0.9;
}
function scatter(n, { zMin, zMax, sMin, sMax, scaleMin, scaleMax, bank, dMin = 1, dMax = 7 }) {
  const out = [];
  let tries = 0;
  while (out.length < n && tries++ < n * 30) {
    let x, z;
    if (bank) {
      // walk along the stream, then step out to one bank
      const s0 = sMin + rnd() * (sMax - sMin);
      x = shoreXAt(22) + s0;
      const side = rnd() < 0.5 ? -1 : 1;
      z = streamZAt(x) + side * (streamHalfWidth(s0) + dMin + rnd() * (dMax - dMin));
    } else {
      z = zMin + rnd() * (zMax - zMin);
      x = shoreXAt(z) + sMin + rnd() * (sMax - sMin);
    }
    if (inStream(x, z)) continue;
    out.push({ x, z, y: groundHeightAt(x, z), rotY: rnd() * Math.PI * 2, scale: scaleMin + rnd() * (scaleMax - scaleMin), tilt: (rnd() - 0.5) * 0.12 });
  }
  return out;
}

const KINDS = [
  // Green trees behind the palms: Poly Haven island_tree_02, thinned for the web
  // (dev: scripts/tree_lod.py keeps 1 leaf card in 8, scaled up, then simplified: 68k triangles)
  { file: 'island_tree_02', height: 7.5, sway: 0.025, place: { n: 9, zMin: -76, zMax: 16, sMin: 27, sMax: 38, scaleMin: 0.8, scaleMax: 1.25 } },
  { file: 'pachira_aquatica_01', height: 2.8, sway: 0.05, place: { n: 10, zMin: -72, zMax: 14, sMin: 20, sMax: 32, scaleMin: 0.8, scaleMax: 1.4 } },
  { file: 'shrub_04', height: 1.7, sway: 0.05, place: { n: 22, zMin: -74, zMax: 16, sMin: 18, sMax: 34, scaleMin: 0.8, scaleMax: 1.5 } },
  { file: 'shrub_03', height: 1.2, sway: 0.06, place: { n: 34, zMin: -72, zMax: 16, sMin: 10, sMax: 30, scaleMin: 0.8, scaleMax: 1.4 } },
  { file: 'fern_02', height: 1.15, sway: 0.09, place: { n: 70, zMin: -72, zMax: 16, sMin: 9, sMax: 28, scaleMin: 0.75, scaleMax: 1.5 } },
  { file: 'calathea_orbifolia_01', height: 0.95, sway: 0.06, place: { n: 30, zMin: -68, zMax: 12, sMin: 15, sMax: 27, scaleMin: 0.75, scaleMax: 1.3 } },
  { file: 'anthurium_botany_01', height: 0.85, sway: 0.06, place: { n: 22, zMin: -66, zMax: 12, sMin: 16, sMax: 27, scaleMin: 0.8, scaleMax: 1.25 } },
  // Green trees and undergrowth along the stream's banks
  { file: 'island_tree_02', height: 7.0, sway: 0.025, place: { bank: true, n: 7, sMin: 16, sMax: 78, dMin: 2.5, dMax: 8, scaleMin: 0.85, scaleMax: 1.2 } },
  { file: 'pachira_aquatica_01', height: 2.6, sway: 0.05, place: { bank: true, n: 10, sMin: 10, sMax: 75, dMin: 1.0, dMax: 6, scaleMin: 0.8, scaleMax: 1.3 } },
  { file: 'fern_02', height: 1.15, sway: 0.09, place: { bank: true, n: 40, sMin: 6, sMax: 78, dMin: 0.2, dMax: 4.5, scaleMin: 0.75, scaleMax: 1.4 } },
  { file: 'calathea_orbifolia_01', height: 0.95, sway: 0.06, place: { bank: true, n: 16, sMin: 8, sMax: 75, dMin: 0.3, dMax: 4, scaleMin: 0.8, scaleMax: 1.3 } },
  { file: 'lambis_shell', size: 0.22, byWidth: true, sway: 0, place: { n: 16, zMin: -50, zMax: 8, sMin: 1.5, sMax: 7, scaleMin: 0.7, scaleMax: 1.3 } },
];

// Poly Haven ships every variant of a plant side by side in one file (measured root points,
// model units, x/z). Placed as one block the clump spread 5-11 m and floated over slopes, so
// each variant is split off and stood on its own patch of ground.
const VARIANT_ROOTS = {
  pachira_aquatica_01: [[-2, 0], [0, 0], [2, 0], [4, 0]],
  shrub_03: [[0, 0], [0.46, 0], [0.85, 0], [1.23, 0]],
  shrub_04: [[0, 0], [0.17, 0], [0.34, 0], [0.51, 0]],
  fern_02: [[0, 0], [1, 0], [0, 1], [1, 1]],
  calathea_orbifolia_01: [[-1, 0], [0, 0], [1, 0], [0.52, 0.81], [-0.52, 0.81]],
  anthurium_botany_01: [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0]],
};

// Split one mesh into the variants: connected pieces (leaves, stems) go to the nearest root
function splitByRoot(mesh, roots) {
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const index = geo.index ? geo.index.array : Uint32Array.from({ length: pos.count }, (_, i) => i);
  const world = [];
  const weld = new Map();
  const id = new Int32Array(pos.count);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    world.push(v.clone());
    const key = `${Math.round(v.x * 2000)},${Math.round(v.y * 2000)},${Math.round(v.z * 2000)}`;
    if (!weld.has(key)) weld.set(key, weld.size);
    id[i] = weld.get(key);
  }
  const parent = Int32Array.from({ length: weld.size }, (_, i) => i);
  const find = (a) => {
    while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; }
    return a;
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = find(id[index[t]]);
    parent[find(id[index[t + 1]])] = a;
    parent[find(id[index[t + 2]])] = a;
  }
  const centre = new Map(); // piece -> [sum x, sum z, count]
  for (let i = 0; i < pos.count; i++) {
    const r = find(id[i]);
    const c = centre.get(r) || [0, 0, 0];
    c[0] += world[i].x; c[1] += world[i].z; c[2]++;
    centre.set(r, c);
  }
  const owner = new Map();
  centre.forEach(([x, z, n], r) => {
    let best = 0, bd = Infinity;
    roots.forEach(([rx, rz], k) => {
      const d = Math.hypot(x / n - rx, z / n - rz);
      if (d < bd) { bd = d; best = k; }
    });
    owner.set(r, best);
  });
  const lists = roots.map(() => []);
  for (let t = 0; t < index.length; t += 3) lists[owner.get(find(id[index[t]]))].push(index[t], index[t + 1], index[t + 2]);
  return lists.map((list) => {
    if (!list.length) return null;
    const g = new THREE.BufferGeometry();
    Object.entries(geo.attributes).forEach(([name, attr]) => g.setAttribute(name, attr));
    g.setIndex(list);
    // bounds of this variant only (the shared vertex buffer holds them all)
    const box = new THREE.Box3();
    const local = new THREE.Vector3();
    let minWorldY = Infinity;
    for (const i of list) {
      box.expandByPoint(local.fromBufferAttribute(pos, i));
      minWorldY = Math.min(minWorldY, world[i].y);
    }
    g.boundingBox = box;
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    return { geometry: g, minWorldY };
  });
}

function addWind(mat, uniforms, sway, height) {
  if (!sway) return;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindT = uniforms.uWindT;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindT;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          // Sway grows with height above the plant's base, phase varies per instance
          vec4 base = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float h = clamp(position.y / ${height.toFixed(3)}, 0.0, 1.0);
          float ph = base.x * 0.37 + base.z * 0.29;
          float gust = sin(uWindT * 1.3 + ph) * 0.6 + sin(uWindT * 2.9 + ph * 1.7) * 0.25;
          transformed.x += gust * ${sway.toFixed(3)} * h * h * ${height.toFixed(3)};
          transformed.z += cos(uWindT * 1.1 + ph) * 0.4 * ${sway.toFixed(3)} * h * h * ${height.toFixed(3)};
        }`
      );
  };
  mat.customProgramCacheKey = () => `wind${sway}${height}`;
}

export function createBeachPlants({ density = 1 } = {}) {
  const group = new THREE.Group();
  const windUniforms = { uWindT: { value: 0 } };
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpE = new THREE.Euler();
  const tmpS = new THREE.Vector3();
  const tmpP = new THREE.Vector3();

  KINDS.forEach((kind, ki) => {
    const spots = scatter(Math.max(2, Math.round(kind.place.n * density)), kind.place);
    // its own seed, so the variant jitter is the same whatever order the files arrive in
    let jseed = 101 + ki * 977;
    const jrnd = () => ((jseed = (jseed * 16807) % 2147483647) / 2147483647);
    loadCachedGLTF(`./assets/models/plants/${kind.file}.glb`, { section: kind.file === 'lambis_shell' ? ['plants', 'reef'] : 'plants' })
      .then((gltf) => {
        const scene = gltf.scene;
        scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(scene);
        const size = new THREE.Vector3();
        box.getSize(size);
        // Plants are sized by their real height (shells by their length)
        const norm = kind.byWidth ? kind.size / Math.max(size.x, size.y, size.z, 1e-4) : kind.height / Math.max(size.y, 1e-4);
        const center = box.getCenter(new THREE.Vector3());
        const roots = VARIANT_ROOTS[kind.file] || [[center.x, center.z]];
        const meshes = [];
        scene.traverse((obj) => { if (obj.isMesh) meshes.push(obj); });
        const split = meshes.map((m) => (roots.length > 1 ? splitByRoot(m, roots) : [{ geometry: m.geometry, minWorldY: box.min.y }]));

        // Where each variant of each clump stands: the clump keeps its layout, but every
        // variant sits on the ground under itself
        const places = roots.map(([rx, rz], k) => {
          const list = [];
          spots.forEach((sp) => {
            const c = Math.cos(sp.rotY), s = Math.sin(sp.rotY);
            const dx = (rx - center.x) * norm * sp.scale, dz = (rz - center.z) * norm * sp.scale;
            const x = sp.x + c * dx + s * dz;
            const z = sp.z - s * dx + c * dz;
            if (roots.length > 1 && inStream(x, z)) return;
            list.push({ x, z, y: roots.length > 1 ? groundHeightAt(x, z) : sp.y, rotY: sp.rotY + (roots.length > 1 ? (jrnd() - 0.5) * 1.4 : 0), scale: sp.scale * (roots.length > 1 ? 0.85 + jrnd() * 0.3 : 1), tilt: sp.tilt });
          });
          return list;
        });

        meshes.forEach((obj, mi) => {
          const mat = obj.material.clone();
          mat.side = THREE.DoubleSide;
          // Leaf cards: cut out with alpha test (no sorting artefacts), soft edges via MSAA
          if (mat.transparent || mat.alphaMap) {
            mat.transparent = false;
            mat.depthWrite = true;
            mat.alphaTest = 0.42;
            mat.alphaToCoverage = true;
          }
          if ('envMapIntensity' in mat) mat.envMapIntensity = 0.9;
          // Light through the leaves, so they read as sunlit green rather than black
          if (mat.emissive && kind.sway) {
            mat.emissive = new THREE.Color(0xdcec9a);
            mat.emissiveMap = mat.map || null;
            mat.emissiveIntensity = 0.22;
          }
          // the geometry's own height (model units) for the sway falloff
          obj.geometry.computeBoundingBox();
          const gh = Math.max(obj.geometry.boundingBox.max.y, 1e-3);
          addWind(mat, windUniforms, kind.sway / Math.max(kind.height || kind.size, 0.2), gh);
          const depthMat = mat.alphaTest > 0 ? new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide, map: mat.map, alphaTest: mat.alphaTest }) : null;
          roots.forEach(([rx, rz], k) => {
            const part = split[mi][k];
            const list = places[k];
            if (!part || !list.length) return;
            // model space -> this variant standing on its base at the origin
            const toBase = new THREE.Matrix4().makeScale(norm, norm, norm).multiply(new THREE.Matrix4().makeTranslation(-rx, -part.minWorldY, -rz));
            const inst = new THREE.InstancedMesh(part.geometry, mat, list.length);
            list.forEach((sp, i) => {
              tmpE.set(sp.tilt, sp.rotY, sp.tilt * 0.6);
              tmpQ.setFromEuler(tmpE);
              tmpS.setScalar(sp.scale);
              tmpP.set(sp.x, sp.y - 0.05, sp.z);
              tmpM.compose(tmpP, tmpQ, tmpS).multiply(toBase).multiply(obj.matrixWorld);
              inst.setMatrixAt(i, tmpM);
            });
            inst.instanceMatrix.needsUpdate = true;
            inst.computeBoundingSphere();
            // trees and big plants cast sun shadows; everything receives the palms' shade
            inst.castShadow = (kind.height || 0) >= 1.0;
            inst.receiveShadow = true;
            if (depthMat) inst.customDepthMaterial = depthMat;
            group.add(inst);
          });
        });
      })
      .catch((err) => console.warn(`${kind.file} load warning:`, err));
  });

  function update(time) {
    windUniforms.uWindT.value = time;
  }

  return { group, update, windUniforms };
}
