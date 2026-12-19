import * as THREE from 'three';
import { loadCachedGLTF, instantiateNormalized } from '../engine/assetPipeline.js';
import { WIND } from '../engine/waves.js';

/**
 * Connected Underwater Reef Ecosystem:
 *  - Poly Haven CC0 `coast_rocks_01` photoscanned reef boulders anchored in seabed sand
 *  - Sketchfab CC-BY `coral.glb` coral clusters nestled among the rocks
 *  - Sketchfab CC-BY `fish_school.glb` animated swimming schools of tropical fish weaving
 *    smoothly around the reef & through volumetric underwater god rays
 *  - Current-swaying instanced underwater seagrass reacting to the shared ocean current!
 */

function seabedHeightAt(x, z) {
  const dune = Math.sin(x * 0.18) * Math.cos(z * 0.15) * 0.52 + Math.sin(x * 0.52 + z * 0.38) * 0.14;
  const reef = Math.max(0, Math.sin(x * 0.11 + 1.4) * Math.cos(z * 0.12 - 0.8) - 0.46) * 3.4;
  return -7.4 + dune + reef;
}

export function createUnderwaterReef(quality) {
  const group = new THREE.Group();
  const reefRoot = new THREE.Group();
  const fishGroup = new THREE.Group();
  group.add(reefRoot, fishGroup);

  const mixers = [];
  const fishSchools = [];

  // 1. Load Poly Haven CC0 Photoscanned Coastal Reef Rocks (`coast_rocks_01_1k.gltf`)
  const ROCK_PLACES = [
    { x: -1.8, z:  1.4, size: 4.2, rotY: 0.4 },
    { x:  4.2, z: -2.2, size: 3.6, rotY: 2.1 },
    { x: -5.4, z: -2.8, size: 5.0, rotY: 1.3 },
    { x:  1.2, z: -5.4, size: 4.4, rotY: 3.8 },
    { x:  7.8, z:  2.2, size: 3.8, rotY: 4.9 },
  ];

  loadCachedGLTF('./assets/models/coast_rocks_01.glb', { deferMs: 250 })
    .then((gltf) => {
      ROCK_PLACES.forEach((p) => {
        const { root } = instantiateNormalized(gltf, {
          targetSize: p.size,
          anchor: 'bottom',
          envMapIntensity: 0.45,
          underwater: true,
        });
        root.position.set(p.x, seabedHeightAt(p.x, p.z) - 0.25, p.z);
        root.rotation.y = p.rotY;
        reefRoot.add(root);
      });
    })
    .catch((err) => console.warn('Poly Haven coast_rocks_01 load warning:', err));

  // 2. Load Sketchfab CC-BY Sculpted Coral Clusters (`coral.glb`) around reef boulders
  const CORAL_PLACES = [
    { x: -0.6, z:  2.2, size: 1.65, rotY: 0.6 },
    { x:  3.1, z: -1.1, size: 1.45, rotY: 2.4 },
    { x: -3.2, z: -0.9, size: 1.85, rotY: 1.2 },
    { x:  0.8, z: -3.2, size: 1.55, rotY: 4.1 },
    { x:  5.2, z:  1.6, size: 1.35, rotY: 5.0 },
  ];

  loadCachedGLTF('./assets/models/coral.glb', { deferMs: 150 })
    .then((gltf) => {
      CORAL_PLACES.forEach((p) => {
        const { root } = instantiateNormalized(gltf, {
          targetSize: p.size,
          anchor: 'bottom',
          envMapIntensity: 0.6,
          underwater: true,
        });
        root.position.set(p.x, seabedHeightAt(p.x, p.z) - 0.08, p.z);
        root.rotation.y = p.rotY;
        reefRoot.add(root);
      });
    })
    .catch((err) => console.warn('Sketchfab coral.glb load warning:', err));

  // 3. Load Sketchfab CC-BY Animated Swimming Tropical Fish Schools (`fish_school.glb`)
  const SCHOOL_ORBITS = [
    { cx:  1.4, cz:  2.6, y: -3.8, r: 3.4, spd:  0.22, phase: 0.3, size: 3.4 },
    { cx: -2.2, cz: -0.5, y: -4.6, r: 4.2, spd: -0.18, phase: 2.2, size: 3.9 },
  ];

  loadCachedGLTF('./assets/models/fish_school.glb', { deferMs: 100 })
    .then((gltf) => {
      SCHOOL_ORBITS.forEach((orb, idx) => {
        const { root, animations } = instantiateNormalized(gltf, {
          targetSize: orb.size,
          anchor: 'center',
          envMapIntensity: 0.85,
          underwater: false, // keep tropical clownfish & blue tangs vibrant under god rays!
        });
        fishGroup.add(root);
        if (animations.length > 0) {
          const mixer = new THREE.AnimationMixer(root);
          const action = mixer.clipAction(animations[0]);
          action.timeScale = 0.85 + idx * 0.12;
          action.play();
          mixers.push(mixer);
        }
        fishSchools.push({ root, ...orb });
      });
    })
    .catch((err) => console.warn('Sketchfab fish_school.glb load warning:', err));

  // 4. Current-Swaying Underwater Seagrass Blades (GPU Instanced Shader)
  const MAX_GRASS = 360;
  const bladeGeom = new THREE.PlaneGeometry(0.11, 1.35, 1, 6);
  bladeGeom.translate(0, 0.675, 0);
  // Taper blade gracefully toward tip
  const gPos = bladeGeom.attributes.position;
  for (let i = 0; i < gPos.count; i++) {
    const h = gPos.getY(i) / 1.35;
    gPos.setX(i, gPos.getX(i) * (1.0 - h * 0.82));
  }
  bladeGeom.computeVertexNormals();

  const grassUniforms = {
    uTime: { value: 0 },
    uWindDir: { value: WIND.dir.clone() },
  };
  const grassMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: grassUniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec2 uWindDir;
      varying float vH;
      varying vec3 vWorldPos;
      void main() {
        vH = clamp(position.y / 1.35, 0.0, 1.0);
        vec3 p = position;
        vec4 baseW = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        // Organic underwater current surge bending tips gracefully!
        float sway = sin(uTime * 1.35 + baseW.x * 0.65 + baseW.z * 0.55) * 0.42 + 0.22;
        float bend = vH * vH * sway;
        p.x += uWindDir.x * bend;
        p.z += uWindDir.y * bend;
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying float vH;
      varying vec3 vWorldPos;
      void main() {
        float dist = length(cameraPosition - vWorldPos);
        vec3 rootCol = vec3(0.03, 0.17, 0.14);
        vec3 tipCol  = vec3(0.14, 0.48, 0.34);
        // Sunlit caustic shimmer on swaying seagrass tips
        float shimmer = sin(vWorldPos.x * 2.2 + vWorldPos.z * 2.0) * 0.5 + 0.5;
        vec3 col = mix(rootCol, tipCol, vH) + vec3(0.08, 0.24, 0.20) * shimmer * vH;
        float fog = 1.0 - exp(-dist * 0.038);
        col = mix(col, vec3(0.014, 0.21, 0.33), clamp(fog, 0.0, 0.96));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const grassMesh = new THREE.InstancedMesh(bladeGeom, grassMat, MAX_GRASS);
  grassMesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < MAX_GRASS; i++) {
    // Cluster seagrass naturally in tufts around the sandy floor & reef rocks
    const tuft = i % 18;
    const tAng = tuft * 1.7;
    const tRad = 2.2 + (tuft % 5) * 2.4;
    const x = Math.cos(tAng) * tRad + (Math.random() - 0.5) * 2.2;
    const z = Math.sin(tAng) * tRad + (Math.random() - 0.5) * 2.2 + 1.2;
    dummy.position.set(x, seabedHeightAt(x, z) - 0.08, z);
    dummy.rotation.set((Math.random() - 0.5) * 0.2, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.2);
    dummy.scale.set(0.8 + Math.random() * 0.6, 0.65 + Math.random() * 0.95, 1.0);
    dummy.updateMatrix();
    grassMesh.setMatrixAt(i, dummy.matrix);
  }
  grassMesh.instanceMatrix.needsUpdate = true;
  group.add(grassMesh);

  function applyQuality(q) {
    grassMesh.count = q.id === 'cinematic' ? MAX_GRASS : q.id === 'balanced' ? 220 : 100;
  }
  applyQuality(quality);

  function update(time, dt, camera) {
    // Only animate underwater ecosystem when camera is underwater or skimming low over the cove
    const visible = camera.position.y < 1.8;
    group.visible = visible;
    if (!visible) return;

    grassUniforms.uTime.value = time;
    for (let i = 0; i < mixers.length; i++) mixers[i].update(dt);

    for (let i = 0; i < fishSchools.length; i++) {
      const s = fishSchools[i];
      const ang = time * s.spd + s.phase;
      const x = s.cx + Math.cos(ang) * s.r;
      const z = s.cz + Math.sin(ang) * s.r * 0.72;
      const y = s.y + Math.sin(time * 0.65 + s.phase) * 0.45;
      const heading = Math.atan2(-Math.sin(ang) * s.spd, Math.cos(ang) * s.spd * 0.72);
      s.root.position.set(x, y, z);
      s.root.rotation.y = heading;
    }
  }

  return { group, update, applyQuality };
}
