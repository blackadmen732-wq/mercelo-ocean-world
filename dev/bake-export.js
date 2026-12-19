/* Dev tool, not part of the site: writes the beach and the palms, placed exactly as the
 * site places them, to one GLB so Blender can bake their shadows onto the sand. */
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { createBeachPalms } from '../src/world/beachPalms.js';
import { releaseSection, loadCachedGLTF } from '../src/engine/assetPipeline.js';
import { beachHeightAt } from '../src/ocean/abyssalEngine.js';
import { BAKE_REGION } from '../src/world/bakeRegion.js';

const { x0, z0, w, d } = BAKE_REGION;
const segX = 240, segZ = 380;
const geo = new THREE.PlaneGeometry(w, d, segX, segZ);
geo.rotateX(-Math.PI / 2);
geo.translate(x0 + w / 2, 0, z0 + d / 2);
const pos = geo.attributes.position, uv = geo.attributes.uv;
for (let i = 0; i < pos.count; i++) {
  const x = pos.getX(i), z = pos.getZ(i);
  pos.setY(i, beachHeightAt(x, z));
  uv.setXY(i, (x - x0) / w, (z - z0) / d);
}
geo.computeVertexNormals();
const terrain = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xd8c39a, roughness: 1 }));
terrain.name = 'terrain';

const palms = createBeachPalms();
palms.group.name = 'palms';
releaseSection('palms');
await loadCachedGLTF('./assets/models/palm.glb', { section: 'palms' });
await new Promise((r) => setTimeout(r, 300));
const scene = new THREE.Scene();
scene.add(terrain, palms.group);
scene.updateMatrixWorld(true);
// World matrix of each palm model's own root, so Blender can place palm.glb exactly the same
window.__bakeXforms = palms.group.children.map((r) => r.children[0]?.children[0]?.matrixWorld.toArray()).filter(Boolean);
new GLTFExporter().parse(scene, (buf) => {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  window.__bakeGlb = btoa(bin);
  document.getElementById('s').textContent = 'done ' + bytes.length;
}, (e) => { document.getElementById('s').textContent = 'error ' + e; }, { binary: true });
