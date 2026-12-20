import * as THREE from 'three';
import { shoreXAt } from '../ocean/abyssalEngine.js';

/**
 * A hero breaking wave that curls and folds over, peeling down the beach.
 *
 * Why this is built here and not exported from Blender: a Blender fluid simulation of a
 * barrel exports a new mesh for every frame (tens of MB per second of animation), far too
 * heavy for the subscription page. Instead the wave is a real 3D water sheet rebuilt every
 * frame from the shape a plunging breaker goes through:
 *   swell rises -> the face steepens -> the lip throws forward and curls over (a tube) ->
 *   the lip lands and the wave collapses into whitewater.
 * Each slice along the crest is at its own stage, so the curl travels down the line
 * (a peeling wave), and the camera can ride inside the tube.
 *
 * Cross-section of one slice (x forward toward the beach, y up), as one continuous sheet:
 *   back trough -> back slope -> crest -> outer lip -> lip tip -> inner lip (tube ceiling)
 *   -> concave face -> front trough.
 * The lip has real thickness, so light comes through its thin edge (turquoise by day,
 * gold at low sun); foam forms on the tip and spreads when the lip lands; spray flies off
 * the lip.
 */

const NU = 150; // slices along the crest
const NV = 96;  // points around each slice
const LEN = 74; // metres of crest
const Z0 = -2;  // crest runs from Z0 down to Z0 - LEN
const H = 3.1;  // full wave height (m)
export const WAVE_CYCLE = 12; // seconds per breaking cycle (one set)

const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// Points of one cross-section at stage s (0 swell .. 0.5 tube .. 1 collapsed). Each point
// carries [x, y, thickness of water behind it, foam]
function sectionPoints(s, h0, out) {
  out.length = 0;
  const grow = sstep(0.0, 0.32, s);
  const curl = sstep(0.18, 0.62, s);
  const collapse = sstep(0.7, 1.0, s);
  const h = h0 * (0.45 + 0.55 * grow) * (1 - 0.68 * collapse);
  if (h < 0.02) {
    for (let i = 0; i <= 8; i++) out.push([-3 + i * 1.0, -0.4, 3, 0]);
    return;
  }
  const R = h * mix(0.3, 0.4, curl) * (1 + 0.35 * collapse);
  const thMax = (10 + 178 * curl + 40 * collapse) * Math.PI / 180;
  const th0 = h * mix(0.42, 0.2, curl);
  const O = [0, h - R];
  const lipTh = (t) => th0 * (1 - 0.88 * Math.min(1, t / Math.max(thMax, 1e-3)));
  const foamLip = (t) => sstep(0.55, 1.0, t / Math.max(thMax, 1e-3)) * sstep(0.35, 0.6, s) + collapse * 0.85;

  // back slope (gentle, long), ending level at the crest's outer surface
  const backL = h * 3.6;
  for (let i = 0; i < 16; i++) {
    const t = i / 16;
    const y = -0.4 + (h + th0 * 0.5 + 0.4) * Math.pow(0.5 - 0.5 * Math.cos(Math.PI * t), 1.25);
    out.push([-backL * (1 - t), y, 6, collapse * 0.25 * t]);
  }
  // outer surface of the lip
  const nOut = 22;
  for (let i = 0; i <= nOut; i++) {
    const t = (i / nOut) * thMax;
    const r = R + lipTh(t) * 0.5;
    out.push([O[0] + r * Math.sin(t), O[1] + r * Math.cos(t), lipTh(t), foamLip(t)]);
  }
  // rounded tip
  {
    const t = thMax;
    out.push([O[0] + (R + 0.0) * Math.sin(t) + Math.cos(t) * lipTh(t) * 0.35, O[1] + R * Math.cos(t) - Math.sin(t) * lipTh(t) * 0.35, 0.05, 1]);
  }
  // inner surface: back along the lip (tube ceiling), then round the back of the tube
  const thFace = mix(thMax * 0.9, -100 * Math.PI / 180, curl);
  const nIn = 28;
  for (let i = 0; i <= nIn; i++) {
    const t = mix(thMax, thFace, i / nIn);
    const r = t > 0 ? R - lipTh(t) * 0.5 : R;
    out.push([O[0] + r * Math.sin(t), O[1] + r * Math.cos(t), t > 0 ? lipTh(t) : 1.5, t > 0 ? foamLip(t) * 0.6 : collapse * 0.5]);
  }
  // concave face down to the trough, then out in front
  const E = out[out.length - 1];
  const M = [mix(0.75 * h, -0.8 * R, curl), mix(0.32 * h, 0.32 * h, curl)];
  const B = [mix(1.55 * h, -0.35 * R, curl), 0.03 * h];
  const F = [B[0] + 2.2 + h * 0.4, -0.55];
  for (let i = 1; i <= 14; i++) {
    const t = i / 14;
    // quadratic Bezier E -> M -> B
    const a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
    out.push([a * E[0] + b * M[0] + c * B[0], a * E[1] + b * M[1] + c * B[1], 2, collapse * 0.7 * (1 - t * 0.5)]);
  }
  for (let i = 1; i <= 8; i++) {
    const t = i / 8;
    out.push([mix(B[0], F[0], t), mix(B[1], F[1], Math.sqrt(t)), 3, collapse * 0.8 * (1 - t)]);
  }
}

// Resample the polyline to exactly NV points evenly spaced by length
function resample(pts, dst) {
  const L = [0];
  for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const tot = L[L.length - 1];
  let k = 0;
  for (let j = 0; j < NV; j++) {
    const d = (j / (NV - 1)) * tot;
    while (k < pts.length - 2 && L[k + 1] < d) k++;
    const f = (d - L[k]) / Math.max(L[k + 1] - L[k], 1e-6);
    const a = pts[k], b = pts[k + 1];
    dst[j * 4] = mix(a[0], b[0], f);
    dst[j * 4 + 1] = mix(a[1], b[1], f);
    dst[j * 4 + 2] = mix(a[2], b[2], f);
    dst[j * 4 + 3] = mix(a[3], b[3], f);
  }
}

function waterMaterial(engine) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.012, 0.09, 0.1),
    roughness: 0.045,
    metalness: 0,
    ior: 1.333,
    specularIntensity: 1,
    envMapIntensity: 1.25,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDirW = { value: engine.sunDir };
    shader.uniforms.uSunColW = { value: engine.sunColor };
    shader.uniforms.uTimeW = { value: 0 };
    shader.uniforms.uBody = { value: new THREE.Color(0.05, 0.62, 0.6) };
    mat.userData.shader = shader;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aThick;\nattribute float aFoam;\nvarying float vThick;\nvarying float vFoam;\nvarying vec3 vWPos;')
      .replace('#include <common>', `#include <common>
        uniform float uTimeW;
        float h31v(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float vn3v(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(mix(h31v(i), h31v(i+vec3(1,0,0)), f.x), mix(h31v(i+vec3(0,1,0)), h31v(i+vec3(1,1,0)), f.x), f.y),
                     mix(mix(h31v(i+vec3(0,0,1)), h31v(i+vec3(1,0,1)), f.x), mix(h31v(i+vec3(0,1,1)), h31v(i+vec3(1,1,1)), f.x), f.y), f.z); }
        float fb3v(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * vn3v(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vThick = aThick; vFoam = aFoam;
        vec3 wp0 = (modelMatrix * vec4(position, 1.0)).xyz;
        // small running ripples on the face, and lumpy churning whitewater where it has broken
        float rip = (fb3v(vec3(wp0.xz * 0.9, uTimeW * 0.35) + vec3(uTimeW * 0.5, 0.0, 0.0)) - 0.47) * 0.16;
        // churning whitewater: big tumbling lumps that boil (noise moving through time)
        float lump = (fb3v(vec3(wp0 * 0.75) + vec3(uTimeW * 1.1, -uTimeW * 0.6, uTimeW * 0.4)) - 0.45) * 1.25;
        float fw = smoothstep(0.25, 0.9, aFoam);
        transformed += objectNormal * (rip * (1.0 - fw) + lump * fw);
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDirW, uSunColW, uBody;
        uniform float uTimeW;
        varying float vThick;
        varying float vFoam;
        varying vec3 vWPos;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
        float fb(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * vn(p); p *= 2.07; a *= 0.5; } return s; }
        float h31(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(mix(h31(i), h31(i+vec3(1,0,0)), f.x), mix(h31(i+vec3(0,1,0)), h31(i+vec3(1,1,0)), f.x), f.y),
                     mix(mix(h31(i+vec3(0,0,1)), h31(i+vec3(1,0,1)), f.x), mix(h31(i+vec3(0,1,1)), h31(i+vec3(1,1,1)), f.x), f.y), f.z); }
        float fb3(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * vn3(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Foam: streaky, broken up, moving with the water
        // Foam: bubbly, broken into patches and lace, boiling with time (3D noise, no stripes)
        vec3 fq = vWPos * 2.2 + vec3(uTimeW * 0.7, -uTimeW * 0.5, uTimeW * 0.3);
        float fN = fb3(fq);
        float lace = fb3(vWPos * 6.5 - uTimeW * 0.8);
        float foamM = smoothstep(0.32, 0.62, vFoam * (0.35 + fN * 1.15)) * mix(0.55, 1.0, smoothstep(0.35, 0.6, lace));
        float foamShade = mix(0.62, 1.0, smoothstep(0.25, 0.75, fN)); // crevices between lumps are darker
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.96, 0.97) * foamShade, foamM);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // capillary ripples: perturb the normal from the gradient of a moving noise field
          vec2 q = vWPos.xz * 3.2 + vec2(uTimeW * 0.9, uTimeW * 0.3);
          float e = 0.07;
          float n0 = fb(q), nx = fb(q + vec2(e, 0.0)), nz = fb(q + vec2(0.0, e));
          vec3 g = vec3(nx - n0, 0.0, nz - n0) / e;
          vec3 gv = (viewMatrix * vec4(g, 0.0)).xyz;
          // plus long streaks where water is drawn up the face (stretched vertically)
          float st = fb(vec2(vWPos.z * 1.1 + uTimeW * 0.2, vWPos.y * 0.25 - uTimeW * 0.4));
          float st2 = fb(vec2(vWPos.z * 1.1 + 0.05 + uTimeW * 0.2, vWPos.y * 0.25 - uTimeW * 0.4));
          vec3 gs = (viewMatrix * vec4(0.0, 0.0, (st2 - st) / 0.05, 0.0)).xyz;
          normal = normalize(normal - (gv * 0.05 + gs * 0.03) * (1.0 - smoothstep(0.3, 0.8, vFoam)));
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.85, foamM);'
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          // Light through the water: strong where the sheet is thin (the lip), when the sun
          // is behind it, plus the sky's light scattered out of the body of the wave
          vec3 Lv = normalize((viewMatrix * vec4(uSunDirW, 0.0)).xyz);
          vec3 Vv = normalize(vViewPosition);
          float behind = pow(clamp(dot(Vv, Lv) * 0.5 + 0.5, 0.0, 1.0), 4.0);
          float thin = exp(-vThick * 1.6);
          vec3 through = uBody * uSunColW * (behind * 1.6 + 0.12) * thin;
          // the body of the wave glows aqua from sky light scattered inside it; thin water glows most
          float hgt = clamp(vWPos.y / 3.0, 0.0, 1.0);
          vec3 bodyCol = mix(vec3(0.02, 0.32, 0.42), uBody * vec3(1.0, 1.08, 1.0), hgt);
          vec3 bodyAmb = bodyCol * (0.14 + 0.36 * thin) * (0.55 + 0.45 * hgt);
          reflectedLight.directDiffuse += (through + bodyAmb) * (1.0 - foamM);
        }`
      );
  };
  return mat;
}

export function createBreakingWave(engine) {
  const group = new THREE.Group();
  group.userData.section = 'surfwave';
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(NU * NV * 3);
  const thick = new Float32Array(NU * NV);
  const foam = new Float32Array(NU * NV);
  const uv = new Float32Array(NU * NV * 2);
  const idx = [];
  for (let i = 0; i < NU - 1; i++) {
    for (let j = 0; j < NV - 1; j++) {
      const a = i * NV + j, b = a + NV;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) { uv[(i * NV + j) * 2] = i / (NU - 1); uv[(i * NV + j) * 2 + 1] = j / (NV - 1); }
  geo.setIndex(idx);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aThick', new THREE.BufferAttribute(thick, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aFoam', new THREE.BufferAttribute(foam, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const mat = waterMaterial(engine);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  group.add(mesh);

  // Spray off the lip
  const NSPRAY = 2600;
  const sprayGeo = new THREE.BufferGeometry();
  const sp = new Float32Array(NSPRAY * 3);
  const sv = new Float32Array(NSPRAY * 3);
  const sl = new Float32Array(NSPRAY); // life left
  sprayGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3).setUsage(THREE.DynamicDrawUsage));
  sprayGeo.setAttribute('aLife', new THREE.BufferAttribute(sl, 1).setUsage(THREE.DynamicDrawUsage));
  const sprayMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uSunCol: { value: engine.sunColor }, uScale: { value: 300 } },
    vertexShader: `attribute float aLife; varying float vL; uniform float uScale;
      void main(){ vL = aLife; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aLife > 0.0 ? clamp(uScale * (0.03 + 0.05 * (1.0 - aLife)) / -mv.z, 1.0, 18.0) : 0.0;
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vL; uniform vec3 uSunCol;
      void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d, d); if (r > 0.25) discard;
        float a = smoothstep(0.25, 0.0, r) * clamp(vL * 1.6, 0.0, 1.0) * 0.55;
        gl_FragColor = vec4(vec3(0.9, 0.95, 0.97) * (0.35 + uSunCol * 0.4), a); }`,
  });
  const spray = new THREE.Points(sprayGeo, sprayMat);
  spray.frustumCulled = false;
  group.add(spray);
  let sprayNext = 0;

  const tmp = [];
  const col = new Float32Array(NV * 4);
  let cycleT = 0;
  let t0 = 0;
  const state = { peelZ: Z0, waveX: (z) => shoreXAt(z) - 30, h: H, lipAt: new THREE.Vector3(), tubeAt: new THREE.Vector3() };

  function stageAt(z, t) {
    // peel point travels from Z0-6 to Z0-LEN+10 over the cycle; behind it the wave has
    // broken, ahead of it the wave is still a swell
    const peel = mix(Z0 - 6, Z0 - LEN + 10, t);
    return { s: Math.min(1, Math.max(0, 0.5 + (z - peel) / 26)), peel };
  }

  function update(time, dt) {
    if (!group.visible) return;
    if (pendingRestart) { t0 = time; pendingRestart = false; }
    // the cycle starts when the set starts, so every visit sees the whole break
    cycleT = (((time - t0) % WAVE_CYCLE) + WAVE_CYCLE) % WAVE_CYCLE / WAVE_CYCLE;
    const travel = cycleT * 7.0; // the wave moves toward the beach as it breaks
    const p = [];
    for (let i = 0; i < NU; i++) {
      const u = i / (NU - 1);
      const z = Z0 - u * LEN;
      const { s, peel } = stageAt(z, cycleT);
      if (i === 0) state.peelZ = peel;
      // shoulders: the wave dies out at both ends of the crest
      const shoulder = sstep(0, 0.12, u) * sstep(1, 0.86, u);
      sectionPoints(s, H * (0.35 + 0.65 * shoulder) * shoulder + 0.0001, tmp);
      resample(tmp, col);
      const x0 = shoreXAt(z) - 30 + travel;
      for (let j = 0; j < NV; j++) {
        const k = i * NV + j;
        pos[k * 3] = x0 + col[j * 4];
        pos[k * 3 + 1] = col[j * 4 + 1] - 0.05;
        pos[k * 3 + 2] = z;
        thick[k] = col[j * 4 + 2];
        foam[k] = col[j * 4 + 3];
      }
    }
    state.waveX = (z) => shoreXAt(z) - 30 + travel;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aThick.needsUpdate = true;
    geo.attributes.aFoam.needsUpdate = true;
    geo.computeVertexNormals();
    if (mat.userData.shader) mat.userData.shader.uniforms.uTimeW.value = time;

    // spray: emit from the lip tips of slices that are throwing or landing
    const step = Math.min(dt, 0.05);
    let emit = Math.floor(step * 1800);
    for (let n = 0; n < emit; n++) {
      const i = Math.floor(Math.random() * NU);
      const z = Z0 - (i / (NU - 1)) * LEN;
      const { s } = stageAt(z, cycleT);
      if (s < 0.45 || s > 0.95) continue;
      // tip vertex = the one with the most foam on the lip
      let best = 0, bj = 0;
      for (let j = 20; j < 60; j++) { const f = foam[i * NV + j]; if (f > best) { best = f; bj = j; } }
      const k = i * NV + bj, q = sprayNext;
      sprayNext = (sprayNext + 1) % NSPRAY;
      sp[q * 3] = pos[k * 3]; sp[q * 3 + 1] = pos[k * 3 + 1]; sp[q * 3 + 2] = pos[k * 3 + 2];
      sv[q * 3] = 2.5 + Math.random() * 3.5; sv[q * 3 + 1] = 1.5 + Math.random() * 4.5; sv[q * 3 + 2] = (Math.random() - 0.5) * 2.0;
      sl[q] = 0.8 + Math.random() * 0.8;
    }
    for (let q = 0; q < NSPRAY; q++) {
      if (sl[q] <= 0) continue;
      sl[q] -= step;
      sv[q * 3 + 1] -= 9.8 * step;
      sv[q * 3] *= 1 - 0.8 * step; sv[q * 3 + 2] *= 1 - 0.8 * step;
      sp[q * 3] += sv[q * 3] * step; sp[q * 3 + 1] += sv[q * 3 + 1] * step; sp[q * 3 + 2] += sv[q * 3 + 2] * step;
      if (sp[q * 3 + 1] < -0.1) sl[q] = 0;
    }
    sprayGeo.attributes.position.needsUpdate = true;
    sprayGeo.attributes.aLife.needsUpdate = true;
  }

  let pendingRestart = true;
  function restart() { pendingRestart = true; }

  return { group, update, state, restart };
}
