import * as THREE from 'three';
import { shoreXAt, GL_SKY_SAMPLE } from '../ocean/abyssalEngine.js';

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
function sectionPoints(s, h0, out, rag = 0) {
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
  const thMax = (10 + 178 * curl + 40 * collapse + rag * 26 * curl) * Math.PI / 180;
  const th0 = h * mix(0.42, 0.2, curl);
  const O = [0, h - R];
  const lipTh = (t) => th0 * (1 - 0.88 * Math.min(1, t / Math.max(thMax, 1e-3)));
  // white water starts feathering along the crest before the lip throws
  const foamLip = (t) => sstep(0.42, 0.95, t / Math.max(thMax, 1e-3)) * sstep(0.26, 0.5, s) + collapse * 0.85 + 0.42 * sstep(0.28, 0.42, s) * (1 - sstep(0.5, 0.65, s)) * Math.max(0, 0.6 + rag);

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

const GL_NOISE3 = `
float h31(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(h31(i), h31(i+vec3(1,0,0)), f.x), mix(h31(i+vec3(0,1,0)), h31(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i+vec3(0,0,1)), h31(i+vec3(1,0,1)), f.x), mix(h31(i+vec3(0,1,1)), h31(i+vec3(1,1,1)), f.x), f.y), f.z); }
float fb3(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * vn3(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
`;

// The same water as the sea around it: it mirrors the same sky, scatters the same light in
// its body, lets the sun through where the sheet is thin and turns to white foam where it breaks
function waterMaterial(engine) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uSkyTex: { value: engine.skyTexture },
      uSunDir: { value: engine.sunDir },
      uSunColor: { value: engine.sunColor },
      uHaze: engine.hazeUniform,
      uTime: { value: 0 },
    },
    vertexShader: `
      attribute float aThick;
      attribute float aFoam;
      uniform float uTime;
      varying float vThick;
      varying float vFoam;
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vSheet;
      ${GL_NOISE3}
      void main(){
        vThick = aThick; vFoam = aFoam; vSheet = uv;
        vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 n = normalize(mat3(modelMatrix) * normal);
        // small running ripples on the face, and lumpy churning whitewater where it has broken
        float rip = (fb3(vec3(wp.xz * 0.9, uTime * 0.35) + vec3(uTime * 0.5, 0.0, 0.0)) - 0.47) * 0.2;
        float lump = (fb3(wp * 0.8 + vec3(uTime * 1.1, -uTime * 0.6, uTime * 0.4)) - 0.45) * 1.25;
        float fw = smoothstep(0.25, 0.9, aFoam);
        wp += n * (rip * (1.0 - fw) + lump * fw) * smoothstep(-0.1, 0.3, wp.y);
        vW = wp;
        vN = n;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: `
      #include <common>
      ${GL_SKY_SAMPLE}
      uniform vec3 uSunColor;
      uniform vec4 uHaze;
      uniform float uTime;
      varying float vThick;
      varying float vFoam;
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vSheet;
      ${GL_NOISE3}
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
      float fb(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * vn(p); p *= 2.07; a *= 0.5; } return s; }

      void main(){
        vec3 V = normalize(cameraPosition - vW);
        vec3 N = normalize(vN);
        if (dot(N, V) < 0.0) N = -N;
        float foamW = smoothstep(0.25, 0.9, vFoam);

        // wind ripples, plus long streaks where water is drawn up the face
        vec2 q = vW.xz * 2.6 + vec2(uTime * 0.9, uTime * 0.3);
        float n0 = fb(q);
        vec3 g = vec3(fb(q + vec2(0.08, 0.0)) - n0, 0.0, fb(q + vec2(0.0, 0.08)) - n0) / 0.08;
        vec2 sq = vec2(vW.z * 1.9, vSheet.y * 13.0 - uTime * 1.2);
        float s0 = fb(sq);
        float ds = (fb(sq + vec2(0.1, 0.0)) - s0) / 0.1;
        N = normalize(N + (g * 0.11 + vec3(0.0, 0.0, ds * 0.17)) * (1.0 - foamW));
        float nv = max(dot(N, V), 0.02);
        float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0);

        vec3 skyZen = sampleSky(vec3(0.0, 1.0, 0.0), 0.7);
        vec3 light = uSunColor * 0.2 + skyZen * 0.85 + vec3(0.025, 0.07, 0.10);

        // Body of the wave: deep teal at the foot, glowing turquoise where the water stands
        // high and thin
        float hgt = clamp(vW.y / 2.6, 0.0, 1.0);
        float thin = exp(-vThick * 1.3);
        float glow = clamp(hgt * 0.45 + thin * 0.68 + (s0 - 0.47) * 1.25 - 0.1, 0.0, 1.0);
        vec3 body = mix(vec3(0.004, 0.115, 0.15), vec3(0.008, 0.23, 0.28), smoothstep(0.0, 0.5, glow));
        body = mix(body, vec3(0.045, 0.52, 0.43), smoothstep(0.45, 1.0, glow));
        body *= light;
        // sunlight coming through the sheet, strongest when looking toward the sun
        float behind = pow(clamp(dot(-V, uSunDir) * 0.5 + 0.5, 0.0, 1.0), 3.0);
        body += vec3(0.07, 0.42, 0.30) * uSunColor * thin * (0.10 + 0.7 * behind);

        vec3 R = reflect(-V, N);
        vec3 refl = sampleSky(vec3(R.x, abs(R.y), R.z), 0.05);
        // a downward ray sees the sea in front of the wave, not the sky
        refl = mix(refl, vec3(0.014, 0.26, 0.29) * light + refl * 0.12, smoothstep(0.02, -0.25, R.y));
        vec3 col = mix(body, refl, clamp(F, 0.0, 0.9));

        // small sharp sun glints
        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 320.0) * 3.0;
        col += vec3(1.0, 0.95, 0.85) * min(spec, 1.4) * (1.0 - foamW);

        // Foam: bubbly, broken into patches and lace, boiling with time
        vec3 fq = vW * 2.2 + vec3(uTime * 0.7, -uTime * 0.5, uTime * 0.3);
        float fN = fb3(fq);
        float lace = fb3(vW * 6.5 - uTime * 0.8);
        float foamM = smoothstep(0.30, 0.62, vFoam * (0.35 + fN * 1.15)) * mix(0.55, 1.0, smoothstep(0.35, 0.6, lace));
        // lace trailing down the face from the lip, and a fringe of foam where the face meets
        // the flat water, so there is no hard seam
        float trail = smoothstep(0.56, 0.74, fb(vec2(vW.z * 3.1, vSheet.y * 8.0 - uTime * 0.9))) * smoothstep(0.35, 1.4, vW.y) * 0.45;
        float fringe = (1.0 - smoothstep(0.02, 0.5, abs(vW.y - 0.05))) * smoothstep(0.22, 0.55, lace * 0.55 + fN * 0.45);
        // white streaks falling with the thrown lip
        float falls = smoothstep(0.57, 0.72, s0) * smoothstep(0.22, 0.6, thin) * smoothstep(0.3, 1.0, vW.y) * smoothstep(0.3, 0.7, lace);
        foamM = clamp(max(foamM, max(max(trail * lace * 1.6, fringe * 0.85), falls * 0.75)), 0.0, 1.0);
        float fsun = clamp(dot(N, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
        vec3 foamCol = vec3(0.92, 0.96, 0.98) * (uSunColor * 0.42 + skyZen * 0.55 + 0.34) * (0.78 + 0.3 * fsun) * (0.78 + 0.34 * smoothstep(0.25, 0.75, fN));
        col = mix(col, foamCol, foamM);

        float dist = length(cameraPosition - vW);
        float fogF = 1.0 - exp(-dist * dist * uHaze.w * uHaze.w);
        col = mix(col, uHaze.rgb, clamp(fogF, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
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

  // Fine mist that hangs over the whitewater where the lip has landed
  const NMIST = 260;
  const mistGeo = new THREE.BufferGeometry();
  const mp = new Float32Array(NMIST * 3);
  const mv = new Float32Array(NMIST * 3);
  const ml = new Float32Array(NMIST);
  mistGeo.setAttribute('position', new THREE.BufferAttribute(mp, 3).setUsage(THREE.DynamicDrawUsage));
  mistGeo.setAttribute('aLife', new THREE.BufferAttribute(ml, 1).setUsage(THREE.DynamicDrawUsage));
  const mistMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uSunCol: { value: engine.sunColor }, uScale: { value: 700 } },
    vertexShader: `attribute float aLife; varying float vL; uniform float uScale;
      void main(){ vL = aLife; vec4 mvp = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aLife > 0.0 ? clamp(uScale * (0.7 + 0.9 * (1.0 - aLife * 0.5)) / -mvp.z, 2.0, 120.0) : 0.0;
        gl_Position = projectionMatrix * mvp; }`,
    fragmentShader: `varying float vL; uniform vec3 uSunCol;
      void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d, d); if (r > 0.25) discard;
        float a = smoothstep(0.25, 0.02, r) * clamp(vL, 0.0, 1.0) * smoothstep(1.7, 1.2, vL) * 0.16;
        gl_FragColor = vec4(vec3(0.93, 0.97, 1.0) * (0.6 + uSunCol * 0.45), a); }`,
  });
  const mist = new THREE.Points(mistGeo, mistMat);
  mist.frustumCulled = false;
  group.add(mist);
  let mistNext = 0;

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
      // uneven crest and a torn lip, moving along the wave
      const lift = 1 + 0.055 * Math.sin(z * 0.57 + time * 0.5) + 0.035 * Math.sin(z * 1.43 - time * 0.9) + 0.02 * Math.sin(z * 3.2 + time * 1.6);
      // (slow enough along the crest that neighbouring slices stay a smooth line)
      const rag = 0.6 * Math.sin(z * 1.15 + time * 2.2) * Math.sin(z * 0.47 - time) + 0.4 * Math.sin(z * 2.3 - time * 3.1);
      sectionPoints(s, H * (0.35 + 0.65 * shoulder) * shoulder * lift + 0.0001, tmp, rag);
      resample(tmp, col);
      const x0 = shoreXAt(z) - 30 + travel;
      for (let j = 0; j < NV; j++) {
        const k = i * NV + j;
        pos[k * 3] = x0 + col[j * 4];
        pos[k * 3 + 1] = col[j * 4 + 1] - 0.05;
        pos[k * 3 + 2] = z;
        thick[k] = col[j * 4 + 2];
        foam[k] = col[j * 4 + 3] * sstep(0, 0.07, u) * sstep(1, 0.92, u);
      }
    }
    state.waveX = (z) => shoreXAt(z) - 30 + travel;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aThick.needsUpdate = true;
    geo.attributes.aFoam.needsUpdate = true;
    geo.computeVertexNormals();
    mat.uniforms.uTime.value = time;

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

    for (let n = Math.floor(step * 220 + Math.random()); n > 0; n--) {
      const i = Math.floor(Math.random() * NU);
      const z = Z0 - (i / (NU - 1)) * LEN;
      const { s } = stageAt(z, cycleT);
      if (s < 0.62) continue;
      const q = mistNext;
      mistNext = (mistNext + 1) % NMIST;
      mp[q * 3] = state.waveX(z) + 0.5 + Math.random() * 3.0;
      mp[q * 3 + 1] = 0.1 + Math.random() * 0.9;
      mp[q * 3 + 2] = z + (Math.random() - 0.5);
      mv[q * 3] = 0.6 + Math.random() * 1.2; mv[q * 3 + 1] = 0.25 + Math.random() * 0.7; mv[q * 3 + 2] = (Math.random() - 0.5) * 0.6;
      ml[q] = 1.7;
    }
    for (let q = 0; q < NMIST; q++) {
      if (ml[q] <= 0) continue;
      ml[q] -= step * 0.9;
      mp[q * 3] += mv[q * 3] * step; mp[q * 3 + 1] += mv[q * 3 + 1] * step; mp[q * 3 + 2] += mv[q * 3 + 2] * step;
    }
    mistGeo.attributes.position.needsUpdate = true;
    mistGeo.attributes.aLife.needsUpdate = true;
  }

  let pendingRestart = true;
  function restart() { pendingRestart = true; }

  return { group, update, state, restart };
}
