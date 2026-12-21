import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';
import { shoreXAt, groundHeightAt } from '../ocean/abyssalEngine.js';

/**
 * Tropical Coconut Palms lining the curved golden coastal beach dunes (v4)
 * Uses Sketchfab CC-BY `palm.glb` (486 KB Draco + WebP) with realistic sunlit golden-green
 * backlit frond translucency & PMREM environment reflections (never dark flat silhouettes!).
 */
// Fronds bend and flutter in the trade wind: the sway grows with distance from the crown,
// with a slow gust, a faster flutter that runs out along each frond, and a little lift.
function addFrondWind(mat, windU, crown, height, phase) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindT = windU.uWindT;
    shader.uniforms.uCrown = { value: crown };
    shader.uniforms.uPalmH = { value: height };
    shader.uniforms.uPhase = { value: phase };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindT, uPalmH, uPhase;\nuniform vec3 uCrown;')
      .replace(
        '#include <project_vertex>',
        `vec4 wPos = modelMatrix * vec4(transformed, 1.0);
        {
          vec2 rel = wPos.xz - uCrown.xz;
          float r = length(rel);
          float w = smoothstep(0.35, 3.2, r) * smoothstep(uCrown.y - uPalmH * 0.35, uCrown.y - uPalmH * 0.05, wPos.y);
          vec2 windDir = normalize(vec2(0.8, 0.6));
          float gust = 0.55 + 0.45 * sin(uWindT * 0.45 + uPhase);
          float flutter = sin(uWindT * 3.1 - r * 1.7 + uPhase * 2.3) * 0.5 + sin(uWindT * 5.3 - r * 2.9 + uPhase) * 0.22;
          float amt = w * r * 0.055;
          wPos.xz += windDir * amt * (gust * 1.4 + flutter * 0.35);
          wPos.y  += amt * (flutter * 0.9 - gust * 0.5);
        }
        vec4 mvPosition = viewMatrix * wPos;
        gl_Position = projectionMatrix * mvPosition;`
      );
  };
  mat.customProgramCacheKey = () => 'palmwind';
}

// Where the trunk meets the ground in the model (two trunks share one foot, well off the
// middle of the model): the point to plant and lean each palm on.
function trunkBase(gltf) {
  gltf.scene.updateMatrixWorld(true);
  const pts = [];
  gltf.scene.traverse((o) => {
    if (!o.isMesh || !/Tree_0/i.test(o.name)) return;
    const a = o.geometry.attributes.position;
    for (let i = 0; i < a.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld));
  });
  if (!pts.length) return null;
  const lo = Math.min(...pts.map((v) => v.y));
  const ring = pts.filter((v) => v.y < lo + 0.05);
  return ring.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(ring.length);
}

// Soft shade where a trunk meets the sand, so it sits in the ground instead of on it
function contactShadow() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
    const k = Math.max(0, 1 - r);
    const o = (y * size + x) * 4;
    data[o] = data[o + 1] = data[o + 2] = 255;
    data[o + 3] = Math.round(255 * Math.min(1, k * k * 1.9));
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({
    color: 0x2b1a0c, map: tex, transparent: true, opacity: 0.72, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  // laid over the ground's own shape
  return (cx, cz, radius) => {
    const geo = new THREE.PlaneGeometry(radius * 2, radius * 2, 6, 6);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + cx, z = pos.getZ(i) + cz;
      pos.setXYZ(i, x, groundHeightAt(x, z) + 0.02, z);
    }
    geo.computeBoundingSphere();
    return new THREE.Mesh(geo, mat);
  };
}

export function createBeachPalms() {
  const group = new THREE.Group();
  const windU = { uWindT: { value: 0 } };

  // Palm groves: trees of different heights, leans and turns in loose clumps, so the
  // beach never repeats the same tree. Seeded, so every visit (and the shadow bake) matches.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const SPECS = [];
  const CLUMPS = [10, 3, -6, -14, -22, -30, -39, -47, -56, -65];
  CLUMPS.forEach((cz, ci) => {
    const n = 2 + Math.floor(rnd() * 2.2);
    for (let k = 0; k < n; k++) {
      SPECS.push({
        z: cz + (rnd() - 0.5) * 6.5,
        offset: 12.5 + rnd() * 11.0 + (ci % 2) * 1.5,
        height: 8.5 + rnd() * 6.5,
        yaw: rnd() * Math.PI * 2,
        lean: 0.05 + rnd() * 0.27,
      });
    }
  });

  const palms = SPECS.map((s, idx) => {
    const x = shoreXAt(s.z) + s.offset;
    const y = groundHeightAt(x, s.z);
    const root = new THREE.Group();
    root.position.set(x, y, s.z);
    root.rotation.set(0, s.yaw, s.lean);
    group.add(root);
    return { ...s, root, phase: idx * 1.37 };
  });

  loadCachedGLTF('./assets/models/palm.glb', { section: 'palms' })
    .then((gltf) => {
      const base = trunkBase(gltf);
      const shade = contactShadow();
      palms.forEach((p) => {
        const { root, inner } = instantiateNormalized(gltf, {
          targetSize: p.height,
          anchor: 'bottom',
          envMapIntensity: 1.45,
        });
        if (base) {
          // Lean from the foot of the trunk, sunk a little into the sand. The root moves to
          // where the foot already stood, so every palm keeps its place in the frame
          inner.updateMatrix();
          const b = base.clone().applyMatrix4(inner.matrix);
          inner.position.x -= b.x;
          inner.position.z -= b.z;
          inner.position.y -= b.y + 0.18 + p.lean * 0.5;
          p.root.updateMatrix();
          const at = b.setY(0).applyMatrix4(p.root.matrix);
          p.root.position.set(at.x, groundHeightAt(at.x, at.z), at.z);
          group.add(shade(at.x, at.z, 0.4 + p.height * 0.07));
        }
        // Palm shading by part: Tree_2 fronds and Tree_3 frond stems let light through,
        // Tree_4 are the coconuts, Tree_0/1 the trunk and crown shaft.
        root.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            m.side = THREE.DoubleSide;
            if ('roughness' in m) m.roughness = Math.min(0.68, Math.max(0.42, m.roughness ?? 0.56));
            if ('metalness' in m) m.metalness = 0.0;
            const isLeaf = /Tree_[23]/i.test(m.name || '');
            const isNut = /Tree_4/i.test(m.name || '');
            // Young coconuts are yellow-green, not orange
            if (isNut && m.color) m.color.setRGB(0.66, 0.8, 0.45);
            if ('emissive' in m) {
              // Light through the fronds: the leaf's own texture glows a little, so the shaded
              // side reads as sunlit green instead of black (and keeps its detail)
              m.emissive = new THREE.Color(isLeaf ? 0xe4ee8a : 0x8a6a4a);
              m.emissiveMap = m.map || null;
              m.emissiveIntensity = isLeaf ? 0.34 : isNut ? 0.05 : 0.14;
            }
          });
        });
        p.root.add(root);
        // Wind in the fronds: each palm gets its own copies of the materials so its crown
        // position can drive the vertex sway (programs are shared, so this costs no compiles)
        p.root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(root);
        p.crown = new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y - p.height * 0.08, (box.min.z + box.max.z) / 2);
        root.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          obj.material = obj.material.clone();
          addFrondWind(obj.material, windU, p.crown, p.height, p.phase);
          // Casts a live sun shadow; the shadow pass uses the same frond wind, so the shade moves
          obj.castShadow = true;
          const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide, map: obj.material.map || null, alphaTest: obj.material.alphaTest || (obj.material.transparent ? 0.4 : 0) });
          addFrondWind(dm, windU, p.crown, p.height, p.phase);
          dm.customProgramCacheKey = () => 'palmwinddepth';
          obj.customDepthMaterial = dm;
        });
      });
    })
    .catch((err) => console.warn('palm.glb load warning:', err));

  function update(time) {
    windU.uWindT.value = time;
    palms.forEach((p) => {
      p.root.rotation.z = p.lean + Math.sin(time * 0.85 + p.phase) * 0.024;
      p.root.rotation.x = Math.cos(time * 0.65 + p.phase) * 0.016;
    });
  }

  // Crown of one palm (for the shot looking down from the top of a palm)
  function getCrown(i, out) {
    const p = palms[i % palms.length];
    if (p.crown) return out.copy(p.crown);
    return out.set(p.root.position.x, p.root.position.y + p.height * 0.92, p.root.position.z);
  }

  return { group, update, getCrown, count: palms.length };
}
