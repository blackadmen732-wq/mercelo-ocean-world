import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * Unified 3D Asset Pipeline for mercelo. Living Ocean World:
 *  - Self-hosted Draco WASM decoder (`/draco/`) + WebP textures (total GLB payload: 3.8 MB!)
 *  - Progressive priority loading (`high` assets load immediately; `deferred` stream after first paint)
 *  - Cached GLB / glTF loader (zero redundant downloads)
 *  - Auto-normalization via exact Mesh Box3 + PBR / underwater material optimization
 */

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('./draco/');

const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

const modelCache = new Map();

/* Section gates: a model tagged with a section waits until main.js releases that
 * section (the current camera view first, the rest once the first frames are up). */
const sectionGates = new Map();
function gateFor(section) {
  if (!sectionGates.has(section)) {
    let open;
    const p = new Promise((r) => { open = r; });
    sectionGates.set(section, { promise: p, open, released: false });
  }
  return sectionGates.get(section);
}
export function releaseSection(section) {
  const g = gateFor(section);
  if (!g.released) {
    g.released = true;
    g.open();
  }
}
export function releasedSections() {
  return [...sectionGates.entries()].filter(([, g]) => g.released).map(([k]) => k);
}

let pendingLoads = 0;
let totalLoaded = 0;
const loadErrors = [];

export function getAssetLoadStatus() {
  return { pendingLoads, totalLoaded, errors: loadErrors.slice() };
}

export function loadCachedGLTF(url, { deferMs = 0, section = null } = {}) {
  if (!modelCache.has(url)) {
    pendingLoads++;
    modelCache.set(
      url,
      new Promise((resolve, reject) => {
        const startLoad = () => {
          gltfLoader.load(
            url,
            (gltf) => {
              pendingLoads--;
              totalLoaded++;
              resolve(gltf);
            },
            undefined,
            (err) => {
              pendingLoads--;
              loadErrors.push(`${url}: ${err?.message || String(err)}`);
              reject(err);
            }
          );
        };
        const go = () => (deferMs > 0 ? setTimeout(startLoad, deferMs) : startLoad());
        // A model shared by several sections loads when the first of them is released
        if (section) Promise.race((Array.isArray(section) ? section : [section]).map((sec) => gateFor(sec).promise)).then(go);
        else go();
      })
    );
  }
  return modelCache.get(url);
}

/**
 * Clone a loaded GLTF scene safely (preserving skinned bones for animated gulls/fish),
 * normalize its scale strictly from rendered Mesh bounds to `targetSize` meters,
 * and align its anchor (`bottom` | `center`).
 */
export function instantiateNormalized(
  gltf,
  { targetSize = 1.0, anchor = 'center', envMapIntensity = 1.0, tintColor = null, underwater = false } = {}
) {
  const cloned = cloneSkinned(gltf.scene);
  cloned.updateMatrixWorld(true);

  // Measure strictly from actual Mesh geometry bounds (ignores stray lights/cameras/empties)
  const box = new THREE.Box3();
  const meshBox = new THREE.Box3();
  cloned.traverse((obj) => {
    if (obj.isMesh && obj.geometry) {
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
      meshBox.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
      if (isFinite(meshBox.min.x) && isFinite(meshBox.max.x)) {
        box.union(meshBox);
      }
    }
  });
  if (box.isEmpty()) box.setFromObject(cloned);

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
  const scale = targetSize / maxDim;

  const wrapper = new THREE.Group();
  cloned.scale.setScalar(scale);

  const yOffset = anchor === 'bottom' ? -box.min.y * scale : -center.y * scale;
  cloned.position.set(-center.x * scale, yOffset, -center.z * scale);

  // Optimize materials & textures
  cloned.traverse((obj) => {
    if (!obj.isMesh) return;
    // Let three.js skip models the camera can't see; skinned meshes keep drawing
    // because their animated bounds aren't tracked.
    obj.frustumCulled = !obj.isSkinnedMesh;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    mats.forEach((m) => {
      if (!m) return;
      if ('envMapIntensity' in m) m.envMapIntensity = envMapIntensity;
      if (tintColor && m.color) m.color.lerp(tintColor, 0.42);
      if (underwater && m.color) {
        // Subtle turquoise water absorption tint for submerged reef rocks, coral & fish
        m.color.multiply(new THREE.Color(0.74, 0.98, 1.05));
      }
      ['map', 'normalMap', 'roughnessMap', 'metalnessMap'].forEach((k) => {
        if (m[k]) {
          m[k].anisotropy = 4;
        }
      });
    });
  });

  wrapper.add(cloned);
  return { root: wrapper, inner: cloned, animations: gltf.animations || [] };
}
