import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';

/**
 * White water lilies (lilies.glb, sligocreatures, CC-BY) floating on the swell.
 * Each lily reads the real wave height and slope from the engine's GPU probes, so it
 * rises, falls and tilts with the water. Petals get light coming through them from
 * behind (translucency) and a wet clear-coat sheen.
 */

// Light that passes through a thin petal: strongest when the sun is behind the petal
// and the viewer looks toward the sun, plus a soft wrap on the shadowed side.
function addPetalTranslucency(mat, engine, strength, whiten = false) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDirL = { value: engine.sunDir };
    shader.uniforms.uSunColL = { value: engine.sunColor };
    shader.uniforms.uTransl = { value: strength };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 uSunDirL;\nuniform vec3 uSunColL;\nuniform float uTransl;'
      )
      .replace(
        '#include <map_fragment>',
        whiten
          ? `#include <map_fragment>
        // White lily: keep the petal texture's veins and shading, drop its pink
        float pl = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(vec3(0.86, 0.9, 0.8), vec3(1.0, 0.995, 0.98), smoothstep(0.25, 0.75, pl)) * (0.82 + 0.18 * pl);`
          : '#include <map_fragment>'
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          vec3 Lv = normalize((viewMatrix * vec4(uSunDirL, 0.0)).xyz);
          vec3 Vv = normalize(vViewPosition);
          float through = pow(clamp(dot(Vv, Lv), 0.0, 1.0), 3.0);
          float wrap = clamp(dot(-normal, Lv) * 0.6 + 0.4, 0.0, 1.0);
          vec3 tint = diffuseColor.rgb * vec3(1.0, 0.97, 0.9);
          reflectedLight.directDiffuse += tint * uSunColL * (through * 0.55 + wrap * 0.25) * uTransl;
        }`
      );
  };
}

export function createFloatingLilies(engine) {
  const group = new THREE.Group();
  group.userData.section = 'lilies';

  // Cluster around the same patch of water the lily camera looks at.
  // The first four drive probes 4..7; the rest share the nearest probe and add their own bob.
  const SPECS = [
    { x: -0.70, z: -10.55, size: 0.95, yaw: 0.4, probeIdx: 4 },
    { x: 0.55, z: -11.20, size: 0.85, yaw: 2.3, probeIdx: 5 },
    { x: -0.20, z: -11.95, size: 0.78, yaw: 1.4, probeIdx: 6 },
    { x: 1.20, z: -10.30, size: 0.72, yaw: 4.2, probeIdx: 7 },
    { x: -1.90, z: -12.40, size: 0.80, yaw: 0.9, probeIdx: 6, extra: true },
    { x: 2.20, z: -12.20, size: 0.70, yaw: 3.1, probeIdx: 5, extra: true },
    { x: -1.60, z: -9.50, size: 0.66, yaw: 5.1, probeIdx: 4, extra: true },
    { x: 0.90, z: -13.30, size: 0.88, yaw: 1.9, probeIdx: 6, extra: true },
  ];

  // Out past the sandbar, where the water is deep and blue like the photo (about 20 m deep)
  const LILY_X = -62.0;
  const items = SPECS.map((s0, idx) => {
    const spec = { ...s0, x: s0.x + LILY_X };
    const root = new THREE.Group();
    root.position.set(spec.x, 0, spec.z);
    group.add(root);
    return { ...spec, root, phase: idx * 1.37, smoothY: 0, smoothRx: 0, smoothRz: 0 };
  });

  loadCachedGLTF('./assets/models/lilies.glb', { section: 'lilies' })
    .then((gltf) => {
      items.forEach((it) => {
        const { root } = instantiateNormalized(gltf, { targetSize: it.size, anchor: 'center', envMapIntensity: 1.0 });
        root.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          const name = (obj.material.name || '').toLowerCase();
          const old = obj.material;
          if (name.startsWith('petal')) {
            const m = new THREE.MeshPhysicalMaterial({
              map: old.map,
              color: new THREE.Color(1.0, 0.995, 0.985),
              roughness: 0.42,
              metalness: 0,
              sheen: 0.6,
              sheenRoughness: 0.5,
              sheenColor: new THREE.Color(1.0, 0.98, 0.95),
              clearcoat: 0.55,
              clearcoatRoughness: 0.12,
              side: THREE.DoubleSide,
            });
            addPetalTranslucency(m, engine, 1.0, true);
            obj.material = m;
          } else if (name === 'leaf') {
            // Lily pad: waxy, wet top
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
      });
      // Sit the pad on the water: find the pad's height inside the model once
      items.forEach((it) => {
        if (!it.model) return;
        const box = new THREE.Box3();
        it.root.updateMatrixWorld(true);
        it.model.traverse((o) => {
          if (o.isMesh && o.visible) {
            o.geometry.computeBoundingBox();
            const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
            box.union(b);
          }
        });
        // Pad floats at the bottom of the visible parts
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

  return { group, update };
}
