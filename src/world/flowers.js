import * as THREE from 'three';
import { sampleOcean, WIND } from '../engine/waves.js';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';

/**
 * Realistic Floating & Blooming Surface Flora — Powered by REAL Sketchfab CC-BY Models:
 *  - `plumeria.glb` (Tropical Hawaiian white-and-yellow Frangipani, by metabrains.ai)
 *  - `lilies.glb`   (Sculpted botanical lilies, by sligocreatures, softly graded pearly-white/blush)
 *  + GPU-instanced drifting rose-pink petals floating along the ocean current!
 *
 * Every bloom rises buoyantly during the opening entrance, unfurls/scales smoothly,
 * emits expanding concentric ripple rings into the water shader, and rides the exact
 * shared ocean wave surface normal.
 */

function createLoosePinkPetalGeom() {
  const geom = new THREE.PlaneGeometry(1, 1, 6, 8);
  const pos = geom.attributes.position;
  const uvs = geom.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const u = (uvs.getX(i) - 0.5) * 2.0;
    const v = uvs.getY(i);
    const w = Math.sin(Math.pow(v, 0.65) * Math.PI) * 0.16;
    const x = u * w;
    const z = v * 0.22;
    const y = Math.sin(v * Math.PI) * 0.024 + u * u * 0.025 * Math.sin(v * Math.PI);
    pos.setXYZ(i, x, y, z);
  }
  geom.computeVertexNormals();
  return geom;
}

export function createFlowerSystem(sunDir, ripplePool, quality) {
  const group = new THREE.Group();

  // Curated composition in the crystal-clear foreground cove (inspired by download_16 & download_17!)
  const FLOWER_SPECS = [
    { kind: 'plumeria', x:  1.1, z:  4.3, size: 1.05, bloomStart: 2.1, rot: 0.4 },
    { kind: 'plumeria', x:  2.3, z:  3.1, size: 0.96, bloomStart: 2.6, rot: 1.7 },
    { kind: 'lilies',   x:  1.4, z:  1.9, size: 1.35, bloomStart: 3.0, rot: 2.8 },
    { kind: 'plumeria', x: -1.1, z:  4.7, size: 0.92, bloomStart: 2.4, rot: 0.9 },
    { kind: 'plumeria', x:  3.7, z:  4.6, size: 0.88, bloomStart: 3.2, rot: 2.2 },
    { kind: 'plumeria', x: -2.3, z:  2.6, size: 0.85, bloomStart: 3.5, rot: 3.7 },
    { kind: 'lilies',   x:  4.2, z:  1.5, size: 1.25, bloomStart: 3.9, rot: 1.2 },
    { kind: 'plumeria', x:  0.1, z:  6.1, size: 0.82, bloomStart: 2.9, rot: 4.5 },
    { kind: 'plumeria', x: -3.5, z:  5.4, size: 0.90, bloomStart: 4.2, rot: 0.3 },
    { kind: 'plumeria', x: -0.5, z:  0.1, size: 0.84, bloomStart: 4.5, rot: 2.5 },
    { kind: 'plumeria', x:  5.2, z:  3.4, size: 0.86, bloomStart: 4.7, rot: 5.1 },
  ];

  const flowers = FLOWER_SPECS.map((spec, idx) => {
    const root = new THREE.Group();
    group.add(root);
    return {
      root,
      ...spec,
      rippled: false,
      lastPulseRipple: -10,
      driftPhase: idx * 1.37,
    };
  });

  // Load real Sketchfab CC-BY Hawaiian Plumeria (`plumeria.glb`)
  loadCachedGLTF('./assets/models/plumeria.glb')
    .then((gltf) => {
      flowers
        .filter((f) => f.kind === 'plumeria')
        .forEach((f) => {
          const { root } = instantiateNormalized(gltf, {
            targetSize: f.size,
            anchor: 'bottom',
            envMapIntensity: 1.15,
          });
          // Slight subtle warm glow so white petals look backlit in golden hour
          root.traverse((obj) => {
            if (obj.isMesh && obj.material) {
              obj.material.side = THREE.DoubleSide;
              if ('emissive' in obj.material) {
                obj.material.emissive = new THREE.Color(0x281c0e);
                obj.material.emissiveIntensity = 0.25;
              }
            }
          });
          f.root.add(root);
        });
    })
    .catch((err) => console.warn('Sketchfab plumeria.glb load warning:', err));

  // Load real Sketchfab CC-BY Sculpted Lilies (`lilies.glb`)
  loadCachedGLTF('./assets/models/lilies.glb')
    .then((gltf) => {
      flowers
        .filter((f) => f.kind === 'lilies')
        .forEach((f) => {
          const { root } = instantiateNormalized(gltf, {
            targetSize: f.size,
            anchor: 'center',
            envMapIntensity: 1.1,
            tintColor: new THREE.Color(1.0, 0.96, 0.94), // soft pearly blush-white lily grade
          });
          root.position.y = 0.12;
          root.traverse((obj) => {
            if (obj.isMesh && obj.material) {
              obj.material.side = THREE.DoubleSide;
            }
          });
          f.root.add(root);
        });
    })
    .catch((err) => console.warn('Sketchfab lilies.glb load warning:', err));

  // Loose drifting rose-pink petals floating on the surface current (`download_17.png`)
  const maxPetals = 110;
  const pinkMat = new THREE.MeshStandardMaterial({
    color: 0xf4a4b4,
    emissive: 0x3b151e,
    emissiveIntensity: 0.22,
    roughness: 0.35,
    side: THREE.DoubleSide,
  });
  const petalInstanced = new THREE.InstancedMesh(createLoosePinkPetalGeom(), pinkMat, maxPetals);
  petalInstanced.frustumCulled = false;
  const petalSeeds = [];
  for (let i = 0; i < maxPetals; i++) {
    const angle = Math.random() * Math.PI * 2;
    const radius = 0.7 + Math.random() * 12.5;
    petalSeeds.push({
      x: 1.4 + Math.cos(angle) * radius,
      z: 3.8 + Math.sin(angle) * radius * 0.85,
      rotY: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.28,
      scale: 0.95 + Math.random() * 0.85,
      driftSpeed: 0.05 + Math.random() * 0.07,
      phase: Math.random() * Math.PI * 2,
    });
  }
  group.add(petalInstanced);

  let introStartTime = 0;
  let activeWaveCount = quality.waveCount;

  function applyQuality(q) {
    activeWaveCount = q.waveCount;
    flowers.forEach((f, i) => {
      f.root.visible = i < q.flowerCount;
    });
    petalInstanced.count = q.petalCount;
  }
  applyQuality(quality);

  function resetBloom(nowTime) {
    introStartTime = nowTime;
    flowers.forEach((f) => {
      f.rippled = false;
    });
  }

  const upVec = new THREE.Vector3(0, 1, 0);
  const surfNorm = new THREE.Vector3();
  const tiltQuat = new THREE.Quaternion();
  const spinQuat = new THREE.Quaternion();
  const sampleOut = { y: 0, dispX: 0, dispZ: 0, nx: 0, ny: 1, nz: 0 };
  const dummy = new THREE.Object3D();

  function update(time) {
    const sinceIntro = time - introStartTime;

    for (let i = 0; i < flowers.length; i++) {
      const f = flowers[i];
      if (!f.root.visible) continue;

      const wx = f.x + Math.sin(time * 0.18 + f.driftPhase) * 0.34;
      const wz = f.z + Math.cos(time * 0.14 + f.driftPhase * 1.2) * 0.28;
      sampleOcean(wx, wz, time, activeWaveCount, sampleOut);

      const rawT = THREE.MathUtils.clamp((sinceIntro - f.bloomStart) / 3.2, 0, 1);
      const bloom = 1.0 - Math.pow(1.0 - rawT, 3.0);

      if (!f.rippled && rawT > 0.15) {
        f.rippled = true;
        ripplePool.emit(wx + sampleOut.dispX, wz + sampleOut.dispZ, time, 1.15);
        f.lastPulseRipple = time;
      } else if (rawT >= 1.0 && time - f.lastPulseRipple > 7.2 + (i % 4) * 2.0) {
        ripplePool.emit(wx + sampleOut.dispX, wz + sampleOut.dispZ, time, 0.48);
        f.lastPulseRipple = time;
      }

      const submerge = (1.0 - bloom) * -0.50;
      f.root.position.set(
        wx + sampleOut.dispX * 0.85,
        sampleOut.y + 0.08 + submerge,
        wz + sampleOut.dispZ * 0.85
      );

      // Gentle buoyant bloom expansion + organic breathing sway
      const breath = 1.0 + Math.sin(time * 0.9 + f.driftPhase) * 0.03 * bloom;
      f.root.scale.setScalar((0.18 + 0.82 * bloom) * breath);

      surfNorm.set(sampleOut.nx * 0.72, 1.0, sampleOut.nz * 0.72).normalize();
      tiltQuat.setFromUnitVectors(upVec, surfNorm);
      spinQuat.setFromAxisAngle(upVec, f.rot + Math.sin(time * 0.22 + f.driftPhase) * 0.22 + (1.0 - bloom) * 1.4);
      f.root.quaternion.copy(tiltQuat).multiply(spinQuat);
    }

    const pCount = petalInstanced.count;
    for (let i = 0; i < pCount; i++) {
      const p = petalSeeds[i];
      const drift = time * p.driftSpeed;
      const wx = p.x + Math.sin(drift + p.phase) * 1.1 + WIND.dir.x * Math.sin(drift * 0.4) * 0.8;
      const wz = p.z + Math.cos(drift * 0.85 + p.phase) * 0.9 + WIND.dir.y * Math.sin(drift * 0.4) * 0.8;
      sampleOcean(wx, wz, time, Math.min(activeWaveCount, 8), sampleOut);

      dummy.position.set(wx + sampleOut.dispX * 0.8, sampleOut.y + 0.095, wz + sampleOut.dispZ * 0.8);
      surfNorm.set(sampleOut.nx * 0.78, 1.0, sampleOut.nz * 0.78).normalize();
      tiltQuat.setFromUnitVectors(upVec, surfNorm);
      spinQuat.setFromAxisAngle(upVec, p.rotY + time * p.spin);
      dummy.quaternion.copy(tiltQuat).multiply(spinQuat);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      petalInstanced.setMatrixAt(i, dummy.matrix);
    }
    petalInstanced.instanceMatrix.needsUpdate = true;
  }

  function getHeroFlowerPos(out = new THREE.Vector3()) {
    return out.copy(flowers[0].root.position);
  }

  return { group, update, resetBloom, applyQuality, getHeroFlowerPos };
}
