import * as THREE from 'three';

/**
 * Real 3-Cascade GPU Spectral FFT Ocean + Breaking Shoreline Surf + Golden Beach Engine (v3)
 * Foundations (MIT licensed):
 *  - ABYSSAL (squall01337/abyssal-ocean): 3-cascade Cooley-Tukey GPU WebGL2 FFT,
 *    Jacobian persistent whitecap foam, refracted seabed caustics, Snell's window, SSR
 *  - Ocean Water Lab (rahulbhola877/ocean-water-lab): Green's-law shoaling & breaking surf waves
 *    (`water_surf.glsl`) + directionally-streaked organic breaker lace foam
 * Upgrades in v3:
 *  - Monotonic blazing golden-orange sun disc (zero dark outline ring, zero fake starburst)
 *  - Curved golden coastal sandy beach with wet reflective swash & shallow turquoise sandbar
 *  - Stronger 3D FFT swells + rich organic whitecap foam + multi-line crashing surf waves
 *  - Full live real-time parameter API for interactive sliders (sun, waves, surf, foam, clouds, glitter, exposure)
 */

const CASC = 3;
const CASC_L = [768.0, 121.0, 19.0];
const BOUND = [(2 * Math.PI * 6.0) / CASC_L[1], (2 * Math.PI * 6.0) / CASC_L[2]];
const CUT_LO = [0.0001, BOUND[0], BOUND[1]];
const CUT_HI = [BOUND[0], BOUND[1], 9999.0];

/**
 * Shared Crescent Golden Beach & Bathymetry Profile (identical in JS & GLSL!)
 *  - Open ocean down -Z (never blocks the sunset horizon!)
 *  - Curved golden sandy coastline along the right flank (+X) with wide shallow turquoise sandbar
 *    so 3-4 parallel surf waves shoal, curl, break into organic whitewater lace, and wash onto wet sand!
 */
export function shoreXAt(z) {
  const dz = z + 24.0;
  return 27.0 + 9.5 * Math.sin((z + 18.0) * 0.024) + 0.0020 * dz * dz;
}

export function beachHeightAt(x, z) {
  const s = x - shoreXAt(z); // > 0 landward (beach), < 0 seaward (ocean)
  const ripples =
    Math.sin(x * 0.16 + z * 0.12) * 0.14 +
    Math.cos(x * 0.07 - z * 0.19) * 0.18;

  if (s >= 0.0) {
    // Smooth wet swash ramp (0..10m) rising into soft golden coastal dunes (+4.8m max)
    const swash = Math.min(s, 12.0) * 0.085;
    const duneT = Math.max(0.0, s - 10.0);
    const dune = 4.2 * (1.0 - Math.exp(-duneT * 0.038));
    const microDune =
      (Math.sin(x * 0.065 + z * 0.05) * 0.45 + Math.cos(x * 0.04 - z * 0.085) * 0.35) *
      Math.min(1.0, duneT / 14.0);
    return swash + dune + microDune + ripples * 0.25;
  }

  // Seaward: gentle turquoise sandbar slope (~0.062) for breaking surf waves, shelving to deep ocean (-32m)
  const sea = -s; // positive metres seaward of waterline
  const bar = sea * 0.068; // 0..4.1m deep over first 60m (perfect shoaling surf zone!)
  const dropT = Math.min(1.0, Math.max(0.0, (sea - 48.0) / 52.0));
  const dropSmooth = dropT * dropT * (3.0 - 2.0 * dropT);
  const depth = bar + dropSmooth * 28.0;
  return -depth + ripples * Math.max(0.15, 1.0 - dropSmooth * 0.8);
}

const GL_HEAD = `
precision highp float;
precision highp int;
#define PI 3.141592653589793
vec2 cmul(vec2 a, vec2 b){ return vec2(a.x*b.x - a.y*b.y, a.x*b.y + a.y*b.x); }
float sat(float x){ return clamp(x, 0.0, 1.0); }
vec3  sat3(vec3 x){ return clamp(x, 0.0, 1.0); }
`;

const GL_BEACH = `
float shoreXAt(float z){
  float dz = z + 24.0;
  return 27.0 + 9.5 * sin((z + 18.0) * 0.024) + 0.0020 * dz * dz;
}

float beachHeightAt(vec2 p){
  float s = p.x - shoreXAt(p.y);
  float ripples = sin(p.x * 0.16 + p.y * 0.12) * 0.14 + cos(p.x * 0.07 - p.y * 0.19) * 0.18;
  if (s >= 0.0){
    float swash = min(s, 12.0) * 0.085;
    float duneT = max(0.0, s - 10.0);
    float dune = 4.2 * (1.0 - exp(-duneT * 0.038));
    float microDune = (sin(p.x * 0.065 + p.y * 0.05) * 0.45 + cos(p.x * 0.04 - p.y * 0.085) * 0.35)
                    * min(1.0, duneT / 14.0);
    return swash + dune + microDune + ripples * 0.25;
  }
  float sea = -s;
  float bar = sea * 0.068;
  float dropT = sat((sea - 48.0) / 52.0);
  float dropSmooth = dropT * dropT * (3.0 - 2.0 * dropT);
  float depth = bar + dropSmooth * 28.0;
  return -depth + ripples * max(0.15, 1.0 - dropSmooth * 0.8);
}

float waterDepthAt(vec2 p){
  return max(-beachHeightAt(p), 0.0);
}
`;

const GL_NOISE = `
float vhash(vec2 p){
  p = fract(p*vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x*p.y);
}
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f*f*(3.0 - 2.0*f);
  return mix(mix(vhash(i), vhash(i+vec2(1.0,0.0)), u.x),
             mix(vhash(i+vec2(0.0,1.0)), vhash(i+vec2(1.0,1.0)), u.x), u.y);
}
float fbm(vec2 p, int oct){
  float s = 0.0, a = 0.5;
  mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 6; i++){
    if (i >= oct) break;
    s += a*vnoise(p);
    p = m*p*2.04 + vec2(17.1, 13.7);
    a *= 0.5;
  }
  return s;
}
`;

/**
 * Breaking shoreline surf waves & streaky lace foam
 * Adapted directly from Ocean Water Lab (MIT License, rahulbhola877/ocean-water-lab/kit/glsl/water_surf.glsl)
 */
const GL_SURF = `
uniform vec4 uSurf;     // deep-water height (m), period (s), breaker index, foam gain
uniform vec4 uSurfFoam; // trail fraction, streakiness 0..1, texture scale, lingering lace 0..1

struct WaterSurf {
  float height;
  vec2  push;
  vec2  grad;
  float foam;
  float breaking;
  vec2  dir;
  float phase;
};

WaterSurf waterSurf(vec2 p, float time){
  WaterSurf s;
  s.height = 0.0; s.push = vec2(0.0); s.grad = vec2(0.0);
  s.foam = 0.0; s.breaking = 0.0; s.dir = vec2(1.0, 0.0); s.phase = 0.5;
  float H0 = uSurf.x, T = max(uSurf.y, 1.0), gam = uSurf.z;
  if (H0 <= 0.001) return s;
  float h = waterDepthAt(p);
  float h0 = clamp(1.5613 * T * T * 0.06, 3.0, 12.0);
  if (h >= h0 * 1.9 || h <= 0.0) return s;

  vec2 e = vec2(1.4, 0.0);
  vec2 g = vec2(waterDepthAt(p + e.xy) - waterDepthAt(p - e.xy),
                waterDepthAt(p + e.yx) - waterDepthAt(p - e.yx)) / 2.8;
  float sl = length(g);
  if (sl < 1e-3) return s;
  vec2 shore = -g / sl; // towards beach

  float slope = 0.062;
  float tau = 2.0 * sqrt(h / 9.81) / slope;
  float vary = 0.55 * sin(dot(p, vec2(0.032, -0.028))) + 0.35 * sin(dot(p, vec2(-0.015, 0.044)));
  float psi = 6.2831853 * (time + tau) / T + vary;
  float c = 0.5 + 0.5 * cos(psi);
  float fadeIn = smoothstep(h0 * 1.9, h0, h);
  float Hraw = H0 * pow(h0 / max(h, 0.06), 0.25) * fadeIn; // Green's law shoaling
  float Hb = gam * h;
  s.breaking = smoothstep(0.68, 1.0, Hraw / max(Hb, 1e-3));
  float H = min(Hraw, Hb);
  float k = mix(1.0, 5.2, smoothstep(h0, h0 * 0.22, h));
  float ck = pow(c, k);
  float edge = smoothstep(0.0, 0.28, h);
  s.height = H * (ck - 0.50 / sqrt(k + 0.2)) * edge;
  // Crests steepen and pitch forward toward the beach as they break!
  s.push = shore * (0.35 * H * sin(psi) + 0.45 * H * s.breaking * smoothstep(0.65, 1.0, c)) * edge;
  s.dir = shore;
  vec2 dpsi = (6.2831853 / T) / (slope * sqrt(9.81 * max(h, 0.06))) * g;
  s.grad = H * k * pow(c, max(k - 1.0, 0.0)) * (-0.5 * sin(psi)) * dpsi * edge;
  float ph = fract(psi / 6.2831853);
  s.phase = ph;
  s.foam = s.breaking * (smoothstep(0.45, 0.0, ph) + 0.85 * smoothstep(0.92, 1.0, ph)) * uSurf.w;
  return s;
}

float waterSurfFoam(vec2 p, WaterSurf s, float footprint){
  if (s.breaking <= 0.001) return 0.0;
  float sc = max(uSurfFoam.z, 0.05);
  vec2 q = p * sc * 1.25;
  // Directionally streaked foam along the breaking flow (follows curving shoreline cleanly!)
  vec2 sd = s.dir * ((0.2 + 3.6 * uSurfFoam.y) / 5.0);
  float n = 0.0;
  for (int k = 0; k < 5; k++) n += vnoise(q + sd * (float(k) - 2.0));
  n = clamp((n / 5.0 - 0.5) * mix(1.15, 1.85, uSurfFoam.y) + 0.5, 0.0, 1.0);
  n = n * 0.78 + vnoise(q * 4.2 + 3.1) * 0.22;
  float ph = s.phase;
  float age = smoothstep(0.0, max(uSurfFoam.x, 0.02), ph);
  float amount = max(1.0 - age, smoothstep(0.96, 1.0, ph)) * s.breaking;
  float soft = 0.18 + footprint * sc * 0.55;
  float thr = mix(0.10, 0.86, pow(1.0 - amount, 0.52));
  float cov = smoothstep(thr, thr + soft, n) * smoothstep(0.0, 0.18, amount);
  cov *= 0.78 + 0.22 * vnoise(p * sc * 9.0);
  float lt = 1.0 - 0.42 * uSurfFoam.w;
  cov = max(cov, smoothstep(lt, lt + soft, n + 0.12) * s.breaking * uSurfFoam.w);
  return clamp(cov, 0.0, 1.0) * uSurf.w;
}
`;

const GL_SKY_SAMPLE = `
uniform sampler2D uSkyTex;
uniform vec3 uSunDir;

vec2 dirToEquirect(vec3 d){
  vec3 n = normalize(d);
  float u = atan(n.z, n.x) / (2.0 * PI) + 0.5;
  float v = clamp((asin(clamp(n.y, -1.0, 1.0)) + 0.25) / (PI * 0.5 + 0.25), 0.002, 0.998);
  return vec2(u, v);
}

vec3 sampleSky(vec3 dir, float rough){
  vec2 uv = dirToEquirect(dir);
  float lod = clamp(rough * 5.2, 0.0, 5.2);
  return textureLod(uSkyTex, uv, lod).rgb;
}
`;

const GL_DEPTH = `
uniform float uNear;
uniform float uFar;
float linearZ(float d){
  float z = d*2.0 - 1.0;
  return (2.0*uNear*uFar)/(uFar + uNear - z*(uFar - uNear));
}
`;

const QUAD_VS = `${GL_HEAD}
in vec3 position;
out vec2 vUv;
void main(){ vUv = position.xy*0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function makeButterflyTexture(n) {
  const stages = Math.round(Math.log2(n));
  const rev = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i, r = 0;
    for (let b = 0; b < stages; b++) { r = (r << 1) | (x & 1); x >>= 1; }
    rev[i] = r;
  }
  const data = new Float32Array(stages * n * 4);
  for (let s = 0; s < stages; s++) {
    for (let y = 0; y < n; y++) {
      const k = (y * (n >> (s + 1))) % n;
      const ang = (2.0 * Math.PI * k) / n;
      const span = 1 << s;
      const top = (y % (1 << (s + 1))) < span;
      let z, w;
      if (s === 0) {
        if (top) { z = rev[y]; w = rev[y + 1]; }
        else { z = rev[y - 1]; w = rev[y]; }
      } else {
        if (top) { z = y; w = y + span; }
        else { z = y - span; w = y; }
      }
      const o = (y * stages + s) * 4;
      data[o] = Math.cos(ang);
      data[o + 1] = Math.sin(ang);
      data[o + 2] = z;
      data[o + 3] = w;
    }
  }
  const t = new THREE.DataTexture(data, stages, n, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

export const DEFAULT_WORLD_PARAMS = {
  windSpeed: 12.2,
  windDir: 252.0,
  fetch: 280.0,
  depth: 380.0,
  swell: 0.88,
  spread: 0.70,
  shortWaves: 0.013,
  amplitude: 1.28,
  choppiness: 1.58,
  timeScale: 0.94,
  // Much richer, realistic open-ocean whitecap foam!
  foamThreshold: 0.86,
  foamStrength: 2.15,
  foamDecay: 0.25,
  foamAmount: 1.45,
  // Real shoreline breaking surf parameters (MIT water_surf.glsl)
  surfHeight: 1.15,
  surfPeriod: 6.4,
  surfBreaker: 0.78,
  surfFoamGain: 1.25,
  // Crisp glowing low golden-hour sun
  sunElev: 5.2,
  sunAzim: 266.0,
  sunPower: 3.2,
  cloudAmount: 0.80,
  // Liquid water optics
  clarity: 1.45,
  absorbR: 0.42,
  absorbG: 0.125,
  absorbB: 0.085,
  sssStrength: 2.85,
  refract: 0.50,
  // Rendering & grading
  exposure: 0.98,
  bloom: 0.24,
  glitter: 1.45,
};

export function createAbyssalOceanEngine({
  renderer,
  camera,
  qualityPreset,
  sandDiffuseTex,
  sandNormalTex,
}) {
  const gl = renderer.getContext();
  if (!gl.getExtension('EXT_color_buffer_float')) {
    throw new Error('EXT_color_buffer_float is required for GPU FFT ocean simulation.');
  }
  gl.getExtension('OES_texture_float_linear');
  gl.getExtension('EXT_float_blend');

  const N = qualityPreset.fftSize || 256;
  const LOG2N = Math.round(Math.log2(N));

  const quadGeom = new THREE.PlaneGeometry(2, 2);
  const quadCam = new THREE.Camera();

  function makePass(fs, uniforms, opts = {}) {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: QUAD_VS,
      fragmentShader: fs,
      uniforms,
      depthTest: !!opts.depthTest,
      depthWrite: !!opts.depthWrite,
    });
    if (opts.depthFunc) mat.depthFunc = opts.depthFunc;
    const mesh = new THREE.Mesh(quadGeom, mat);
    mesh.frustumCulled = false;
    const scn = new THREE.Scene();
    scn.add(mesh);
    return {
      mat,
      u: uniforms,
      to(target) {
        renderer.setRenderTarget(target);
        renderer.render(scn, quadCam);
      },
    };
  }

  function rtRaw(w, h, count = 1) {
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.FloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
      count,
      generateMipmaps: false,
    });
    rt.textures.forEach((t) => {
      t.generateMipmaps = false;
      t.minFilter = THREE.NearestFilter;
      t.magFilter = THREE.NearestFilter;
    });
    return rt;
  }

  function rtSmooth(w, h, count = 1) {
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      count,
      generateMipmaps: false,
    });
    rt.textures.forEach((t) => {
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
    });
    return rt;
  }

  function colorRT(w, h, withDepth) {
    const o = {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: !!withDepth,
      stencilBuffer: false,
      generateMipmaps: false,
    };
    if (withDepth) o.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    const rt = new THREE.WebGLRenderTarget(w, h, o);
    rt.texture.generateMipmaps = false;
    return rt;
  }

  const P = {
    ...DEFAULT_WORLD_PARAMS,
    scatter: new THREE.Color('#062e3c'),
    sssDeep: new THREE.Color('#148c78'),
    sssAmber: new THREE.Color('#ff9422'),
    ssr: qualityPreset.ssr !== false,
    scale: qualityPreset.scale || 1.0,
  };

  const sunDir = new THREE.Vector3();
  const sunColor = new THREE.Vector3();
  const dirLight = new THREE.DirectionalLight(0xff963c, 3.3);
  const rimLight = new THREE.DirectionalLight(0xffbe68, 1.0);
  const hemiLight = new THREE.HemisphereLight(0x7892bf, 0x113644, 0.95);

  function updateSun() {
    const el = (P.sunElev * Math.PI) / 180;
    const az = (P.sunAzim * Math.PI) / 180;
    sunDir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();

    // Smooth physical color transition as user slides sun from low sunset (1°) to afternoon (28°)
    const highT = Math.min(1, Math.max(0, (P.sunElev - 3.0) / 22.0));
    const r = 1.0;
    const g = 0.48 + highT * 0.40;
    const b = 0.14 + highT * 0.56;
    sunColor.set(r, g, b).multiplyScalar(P.sunPower);

    dirLight.position.copy(sunDir).multiplyScalar(180);
    dirLight.color.setRGB(r, g, b);
    dirLight.intensity = 2.6 + highT * 1.1;
    rimLight.position.set(sunDir.x * 80, 16 + highT * 30, sunDir.z * 80);
  }
  updateSun();

  /* ── Pre-Rendered 512x256 Mipmapped Atmospheric Sky + Backlit Cumulus Clouds RT ── */
  const skyRT = new THREE.WebGLRenderTarget(512, 256, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: true,
  });

  const skyBakePass = makePass(
    `${GL_HEAD}${GL_NOISE}
in vec2 vUv;
uniform vec3 uSunDir;
uniform float uTime, uCloudAmount;
layout(location=0) out vec4 oC;

float hgPhase(float ct, float g){
  float g2 = g*g;
  return (1.0 - g2) / (4.0*PI*pow(max(1.0 + g2 - 2.0*g*ct, 0.004), 1.5));
}

float cloudShape(vec2 p, float t){
  vec2 wind = vec2(t * 0.011, -t * 0.006);
  vec2 q = p + wind;
  float warp = fbm(q * 0.42 + vec2(3.1, -2.4), 3);
  float base = fbm(q * 0.92 + vec2(warp * 0.72, -warp * 0.48), 5);
  float billow = fbm(q * 2.5 - wind * 1.2, 3);
  return smoothstep(0.45, 0.78, base + (billow - 0.5) * 0.25) * uCloudAmount;
}

void main(){
  float phi = (vUv.x - 0.5) * 2.0 * PI;
  float elev = vUv.y * (PI * 0.5 + 0.25) - 0.25;
  vec3 dir = normalize(vec3(cos(elev)*cos(phi), sin(elev), cos(elev)*sin(phi)));

  float y = max(dir.y, 0.0);
  float ct = dot(dir, uSunDir);
  float sunAlign = sat(ct);
  float highSun = sat((uSunDir.y - 0.05) / 0.38);

  // Smoothly adapts as you slide Sun Elevation from deep golden sunset to bright coastal afternoon!
  vec3 zenithCol  = mix(vec3(0.032, 0.072, 0.21), vec3(0.08, 0.24, 0.58), highSun);
  vec3 upperBlue  = mix(vec3(0.12,  0.16,  0.34), vec3(0.24, 0.46, 0.78), highSun);
  vec3 coralMid   = mix(vec3(0.46,  0.19,  0.16), vec3(0.48, 0.64, 0.82), highSun);
  vec3 amberHoriz = mix(vec3(0.92,  0.34,  0.07), vec3(0.76, 0.82, 0.88), highSun);

  vec3 col = mix(amberHoriz, coralMid, smoothstep(0.0, 0.14, y));
  col = mix(col, upperBlue, smoothstep(0.11, 0.36, y));
  col = mix(col, zenithCol, smoothstep(0.28, 0.76, y));

  // Warm smooth Mie atmospheric scatter around sun (STRICTLY dimmer than the crisp sun disc!)
  float horizMask = exp(-y * 5.8);
  vec3 warmGlow = mix(vec3(0.85, 0.28, 0.04), vec3(0.75, 0.68, 0.52), highSun);
  col += warmGlow * pow(sunAlign, 4.0) * (0.32 + 0.55 * horizMask);
  col += mix(vec3(1.15, 0.44, 0.08), vec3(1.1, 0.95, 0.72), highSun) * pow(sunAlign, 22.0) * 0.55;

  float antiSun = sat(-ct);
  col = mix(col, mix(vec3(0.03, 0.055, 0.14), vec3(0.10, 0.22, 0.44), highSun), antiSun * smoothstep(0.0, 0.24, y) * 0.55);

  // Sculpted backlit cumulus clouds (violet-slate bellies + molten-gold silver-lined rims)
  if (dir.y > 0.006 && uCloudAmount > 0.01){
    float planeDist = 1.0 / (dir.y + 0.095);
    vec2 uv = dir.xz * planeDist * 0.44;
    float sunClear = 1.0 - smoothstep(0.04, 0.16, acos(clamp(ct, -1.0, 1.0))) * 0.72;
    float dens = cloudShape(uv, uTime) * (1.0 - sunClear * 0.58);

    if (dens > 0.008){
      vec2 sunStep = normalize(uSunDir.xz + vec2(1e-5)) * 0.095;
      float dSun1 = cloudShape(uv + sunStep, uTime);
      float dSun2 = cloudShape(uv + sunStep * 2.5, uTime);
      float lightT = exp(-(dSun1 * 1.7 + dSun2 * 1.2) * 1.55);
      float powder = 1.0 - exp(-dens * 4.2);
      float hg = hgPhase(ct, 0.74) * 1.6 + hgPhase(ct, 0.28) * 0.45;

      vec3 bellySunset = mix(vec3(0.075, 0.07, 0.16), vec3(0.26, 0.13, 0.18), sat(ct * 0.5 + 0.5));
      vec3 bellyCol = mix(bellySunset, vec3(0.42, 0.48, 0.58), highSun);
      vec3 litCol   = mix(vec3(1.22, 0.48, 0.12), vec3(1.35, 1.32, 1.28), highSun);
      vec3 rimCol   = mix(vec3(2.85, 1.30, 0.30), vec3(2.40, 2.30, 2.10), highSun);

      float rim = sat((1.0 - dens * 0.82) * lightT * (0.45 + 2.4 * pow(sunAlign, 2.5)));
      vec3 cCol = mix(bellyCol, litCol, sat(lightT * (0.30 + 0.70 * powder)));
      cCol += rimCol * rim * (0.35 + 0.65 * sat(hg * 0.35));

      float horizFade = smoothstep(0.01, 0.13, dir.y);
      float alpha = sat(dens * 1.25) * horizFade;
      cCol = mix(amberHoriz * 0.88, cCol, smoothstep(0.012, 0.18, dir.y));
      col = mix(col, cCol, alpha);
    }
  }

  oC = vec4(clamp(col, vec3(0.0), vec3(16.0)), 1.0);
}`,
    {
      uSunDir: { value: sunDir },
      uTime: { value: 0 },
      uCloudAmount: { value: P.cloudAmount },
    }
  );

  /* ── FFT Simulation Targets & Passes ─────────────────────────────────── */
  const butterflyTex = makeButterflyTexture(N);
  const ppA = rtRaw(N, N, 2);
  const ppB = rtRaw(N, N, 2);
  const h0RT = [];
  const resRT = [];
  const foamRT = [];
  for (let c = 0; c < CASC; c++) {
    h0RT.push(rtRaw(N, N, 1));
    resRT.push(rtSmooth(N, N, 2));
    foamRT.push([rtSmooth(N, N, 1), rtSmooth(N, N, 1)]);
  }
  let foamIdx = 0;

  const h0Pass = makePass(
    `${GL_HEAD}
uniform float uN, uL, uWind, uFetch, uDepth, uSwell, uSpread, uShort, uCutLo, uCutHi, uAmp;
uniform vec2  uWindDir;
uniform int   uSeed;
layout(location=0) out vec4 oH0;
const float G = 9.81;

uint pcg(uint v){ uint s = v*747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s)*277803737u; return (w >> 22u) ^ w; }
float rnd(uint s){ return float(pcg(s))*(1.0/4294967296.0); }
vec2 gauss2(int nx, int nz){
  uint h = pcg(uint(nx + 262144)*1973u + uint(nz + 262144)*9277u + uint(uSeed)*26699u);
  float u1 = max(1e-7, rnd(h));
  float u2 = rnd(h ^ 0x9E3779B9u);
  float r  = sqrt(-2.0*log(u1));
  return vec2(r*cos(2.0*PI*u2), r*sin(2.0*PI*u2));
}
float disp(float k){ return sqrt(G*k*tanh(min(k*uDepth, 20.0))); }
float dispD(float k){
  float a  = min(k*uDepth, 20.0);
  float th = tanh(a), ch = cosh(a);
  float w  = max(sqrt(G*k*th), 1e-6);
  return G*(uDepth*k/(ch*ch) + th)/(2.0*w);
}
float jonswap(float w, float wp, float alpha){
  float sg = (w <= wp) ? 0.07 : 0.09;
  float r  = exp(-(w-wp)*(w-wp)/(2.0*sg*sg*wp*wp));
  float iw = 1.0/max(w, 1e-4);
  float p  = wp*iw; p = p*p*p*p;
  return alpha*G*G*pow(iw, 5.0)*exp(-1.25*p)*pow(3.3, r);
}
float tma(float w){
  float wh = w*sqrt(uDepth/G);
  if (wh <= 1.0) return 0.5*wh*wh;
  if (wh <  2.0) return 1.0 - 0.5*(2.0-wh)*(2.0-wh);
  return 1.0;
}
float normFac(float s){
  float s2 = s*s, s3 = s2*s, s4 = s3*s;
  if (s < 5.0) return -0.000564*s4 + 0.00776*s3 - 0.044*s2 + 0.192*s + 0.163;
  return -4.80e-8*s4 + 1.07e-5*s3 - 9.53e-4*s2 + 5.90e-2*s + 3.93e-1;
}
float cos2s(float th, float s){ return normFac(s)*pow(abs(cos(0.5*th)), 2.0*s); }
float spreadPow(float w, float wp){ return (w > wp) ? 9.77*pow(w/wp, -2.5) : 6.97*pow(w/wp, 5.0); }
float dirSpectrum(float th, float w, float wp){
  float s = spreadPow(w, wp) + 16.0*tanh(min(w/wp, 20.0))*uSwell*uSwell;
  float c = cos(th);
  return mix((2.0/PI)*c*c*step(0.0, c), cos2s(th, s), uSpread);
}
void main(){
  ivec2 id = ivec2(gl_FragCoord.xy);
  int nx = id.x - int(uN)/2;
  int nz = id.y - int(uN)/2;
  float dk = 2.0*PI/uL;
  vec2  k  = vec2(float(nx), float(nz))*dk;
  float kl = length(k);
  vec2 a = vec2(0.0), b = vec2(0.0);
  if (kl > 1e-6 && kl >= uCutLo && kl < uCutHi){
    float U     = max(uWind, 0.6);
    float F     = max(uFetch, 100.0);
    float wp    = 22.0*pow(G*G/(U*F), 1.0/3.0);
    float alpha = 0.076*pow(U*U/(F*G), 0.22);
    float w     = disp(kl);
    float base  = jonswap(w, wp, alpha)*tma(w)
                * exp(-kl*kl*uShort*uShort)
                * abs(dispD(kl))/kl * dk*dk;
    float thK = atan(k.y, k.x);
    float thW = atan(uWindDir.y, uWindDir.x);
    float dth = thK - thW;
    const float KCAL = 0.13;
    a = gauss2( nx,  nz)*sqrt(KCAL*max(base*dirSpectrum(dth,      w, wp), 0.0))*uAmp;
    b = gauss2(-nx, -nz)*sqrt(KCAL*max(base*dirSpectrum(dth + PI, w, wp), 0.0))*uAmp;
  }
  oH0 = vec4(a, b.x, -b.y);
}`,
    {
      uN: { value: N }, uL: { value: 1 }, uWind: { value: 1 }, uFetch: { value: 1 },
      uDepth: { value: 1 }, uSwell: { value: 0 }, uSpread: { value: 0 }, uShort: { value: 0 },
      uCutLo: { value: 0 }, uCutHi: { value: 0 }, uAmp: { value: 1 },
      uWindDir: { value: new THREE.Vector2(1, 0) }, uSeed: { value: 1337 },
    }
  );

  const specPass = makePass(
    `${GL_HEAD}
uniform sampler2D uH0;
uniform float uN, uL, uTime, uDepth;
layout(location=0) out vec4 o0;
layout(location=1) out vec4 o1;
void main(){
  ivec2 id = ivec2(gl_FragCoord.xy);
  vec2  k  = (vec2(id) - uN*0.5)*(2.0*PI/uL);
  float kl = length(k);
  if (kl < 1e-6){ o0 = vec4(0.0); o1 = vec4(0.0); return; }
  vec4  h0 = texelFetch(uH0, id, 0);
  float w  = sqrt(9.81*kl*tanh(min(kl*uDepth, 20.0)));
  float c  = cos(w*uTime), s = sin(w*uTime);
  vec2  h  = cmul(h0.xy, vec2(c, s)) + cmul(h0.zw, vec2(c, -s));
  vec2  kn = k/kl;
  o0 = vec4( cmul(h, vec2(kn.y, -kn.x)), cmul(h, vec2(1.0, k.x*k.y/kl)) );
  o1 = vec4( cmul(h, vec2(-k.y, k.x)),   cmul(h, vec2(k.x*k.x/kl, k.y*k.y/kl)) );
}`,
    { uH0: { value: null }, uN: { value: N }, uL: { value: 1 }, uTime: { value: 0 }, uDepth: { value: 1 } }
  );

  const bfPass = makePass(
    `${GL_HEAD}
uniform sampler2D uSrc0, uSrc1, uBf;
uniform int uStage, uDir;
layout(location=0) out vec4 o0;
layout(location=1) out vec4 o1;
void main(){
  ivec2 id = ivec2(gl_FragCoord.xy);
  int   ix = (uDir == 0) ? id.x : id.y;
  vec4  bf = texelFetch(uBf, ivec2(uStage, ix), 0);
  ivec2 pa = (uDir == 0) ? ivec2(int(bf.z), id.y) : ivec2(id.x, int(bf.z));
  ivec2 pb = (uDir == 0) ? ivec2(int(bf.w), id.y) : ivec2(id.x, int(bf.w));
  vec2  tw = bf.xy;
  vec4 a0 = texelFetch(uSrc0, pa, 0), b0 = texelFetch(uSrc0, pb, 0);
  vec4 a1 = texelFetch(uSrc1, pa, 0), b1 = texelFetch(uSrc1, pb, 0);
  o0 = vec4(a0.rg + cmul(tw, b0.rg), a0.ba + cmul(tw, b0.ba));
  o1 = vec4(a1.rg + cmul(tw, b1.rg), a1.ba + cmul(tw, b1.ba));
}`,
    { uSrc0: { value: null }, uSrc1: { value: null }, uBf: { value: butterflyTex }, uStage: { value: 0 }, uDir: { value: 0 } }
  );

  const asmPass = makePass(
    `${GL_HEAD}
uniform sampler2D uSrc0, uSrc1;
uniform float uN, uChop;
layout(location=0) out vec4 oDisp;
layout(location=1) out vec4 oDeriv;
void main(){
  ivec2 id = ivec2(gl_FragCoord.xy);
  float perm = (mod(float(id.x + id.y), 2.0) < 0.5) ? 1.0 : -1.0;
  vec4 A = texelFetch(uSrc0, id, 0)*perm;
  vec4 B = texelFetch(uSrc1, id, 0)*perm;
  float lam  = uChop;
  float dxdx = B.z*lam, dzdz = B.w*lam, dxdz = A.w*lam;
  float J    = (1.0 + dxdx)*(1.0 + dzdz) - dxdz*dxdz;
  oDisp  = vec4(A.x*lam, A.z, A.y*lam, J);
  oDeriv = vec4(B.x, B.y, dxdx, dzdz);
}`,
    { uSrc0: { value: null }, uSrc1: { value: null }, uN: { value: N }, uChop: { value: 1 } }
  );

  const foamPass = makePass(
    `${GL_HEAD}
uniform sampler2D uDisp, uPrev;
uniform float uN, uThresh, uStrength, uDecay, uDt;
layout(location=0) out vec4 oFoam;
void main(){
  vec2 uv = gl_FragCoord.xy/uN;
  float J  = texture(uDisp, uv).w;
  float inj = sat((uThresh - J)*uStrength);
  float t = 1.0/uN;
  float p = texture(uPrev, uv).r*0.40
          + (texture(uPrev, uv + vec2( t, 0.0)).r + texture(uPrev, uv + vec2(-t, 0.0)).r
          +  texture(uPrev, uv + vec2(0.0, t)).r + texture(uPrev, uv + vec2(0.0,-t)).r)*0.12
          + (texture(uPrev, uv + vec2( t, t)).r + texture(uPrev, uv + vec2( t,-t)).r
          +  texture(uPrev, uv + vec2(-t, t)).r + texture(uPrev, uv + vec2(-t,-t)).r)*0.03;
  p *= exp(-uDecay*uDt);
  oFoam = vec4(max(p - 0.02*uDt, inj));
}`,
    {
      uDisp: { value: null }, uPrev: { value: null }, uN: { value: N },
      uThresh: { value: P.foamThreshold }, uStrength: { value: P.foamStrength },
      uDecay: { value: P.foamDecay }, uDt: { value: 0.016 },
    }
  );

  // 8x1 GPU wave-height & normal probe
  const PROBE_COUNT = 8;
  const probeRT = new THREE.WebGLRenderTarget(PROBE_COUNT, 1, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
    stencilBuffer: false,
  });
  const probePositions = Array.from({ length: PROBE_COUNT }, () => new THREE.Vector2(0, 0));
  const probePass = makePass(
    `${GL_HEAD}
uniform sampler2D uD0, uD1, uD2, uV0, uV1, uV2;
uniform vec2 uPos[${PROBE_COUNT}];
uniform float uL0, uL1, uL2;
layout(location=0) out vec4 oC;
vec3 D(vec2 p){
  return textureLod(uD0, p/uL0, 0.0).xyz
       + textureLod(uD1, p/uL1, 0.0).xyz
       + textureLod(uD2, p/uL2, 0.0).xyz;
}
void main(){
  int idx = clamp(int(gl_FragCoord.x), 0, ${PROBE_COUNT - 1});
  vec2 pos = uPos[idx];
  vec2 p = pos;
  for (int i = 0; i < 4; i++) p = pos - D(p).xz;
  float h = D(p).y;
  vec4 dv = textureLod(uV0, p/uL0, 0.0) + textureLod(uV1, p/uL1, 0.0) + textureLod(uV2, p/uL2, 0.0);
  float sx = clamp(-dv.x / max(1.0 + dv.z, 0.35), -1.0, 1.0);
  float sz = clamp(-dv.y / max(1.0 + dv.w, 0.35), -1.0, 1.0);
  float v = sat((h + 12.0)/24.0)*65535.0;
  float hi = floor(v/256.0);
  oC = vec4(hi/255.0, (v - hi*256.0)/255.0, sx*0.5 + 0.5, sz*0.5 + 0.5);
}`,
    {
      uD0: { value: null }, uD1: { value: null }, uD2: { value: null },
      uV0: { value: null }, uV1: { value: null }, uV2: { value: null },
      uPos: { value: probePositions },
      uL0: { value: CASC_L[0] }, uL1: { value: CASC_L[1] }, uL2: { value: CASC_L[2] },
    }
  );
  const probeBuf = new Uint8Array(PROBE_COUNT * 4);
  const probeResults = Array.from({ length: PROBE_COUNT }, () => ({ h: 0, sx: 0, sz: 0 }));

  /* ── Sky Dome — FIXED Photographic Monotonic Blazing Sun (ZERO dark ring!) ─ */
  const skyMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uSkyTex: { value: skyRT.texture },
      uSunDir: { value: sunDir },
      uCamPos: { value: new THREE.Vector3() },
    },
    vertexShader: `${GL_HEAD}
in vec3 position;
uniform mat4 modelViewMatrix, projectionMatrix, modelMatrix;
out vec3 vW;
void main(){
  vW = (modelMatrix*vec4(position,1.0)).xyz;
  gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);
}`,
    fragmentShader: `${GL_HEAD}${GL_SKY_SAMPLE}
in vec3 vW;
uniform vec3 uCamPos;
layout(location=0) out vec4 oC;
void main(){
  vec3 dir = normalize(vW - uCamPos);
  vec3 col = sampleSky(dir, 0.0);

  // FIXED PHOTOGRAPHIC SUN: strictly monotonic brightness outward (zero dark outline ring!)
  float ct = dot(dir, uSunDir);
  float ang = acos(clamp(ct, -1.0, 1.0));
  float highSun = sat((uSunDir.y - 0.05) / 0.38);
  float aboveHoriz = smoothstep(-0.008, 0.006, dir.y);

  // 1. Soft atmospheric corona tightly hugging the sun disc (additive so NEVER darker than sky!)
  float coronaTight = exp(-ang * 22.0);
  float coronaBroad = exp(-ang * 6.5);
  vec3 coronaCol = mix(vec3(2.3, 0.72, 0.12), vec3(1.8, 1.45, 0.95), highSun);
  col += coronaCol * (coronaTight * 1.15 + coronaBroad * 0.28) * aboveHoriz;

  // 2. Crisp blazing solar disc with bright golden-white core -> warm molten-amber rim
  float sunRadius = 0.0255; // ~1.46 deg cinematic golden-hour sun
  float discMask = smoothstep(sunRadius + 0.0022, sunRadius - 0.0018, ang) * aboveHoriz;
  if (discMask > 0.001){
    float r = sat(ang / sunRadius);
    float center = sqrt(max(1.0 - r * r, 0.0));
    vec3 rimCol  = mix(vec3(5.5, 1.9, 0.28), vec3(6.5, 4.8, 2.4), highSun);
    vec3 coreCol = mix(vec3(11.5, 6.4, 2.1), vec3(13.0, 11.5, 8.8), highSun);
    vec3 sunDisc = mix(rimCol, coreCol, pow(center, 0.55));
    // Additive-safe max/mix guarantees sun edge is ALWAYS brighter than surrounding sky!
    col = max(col, mix(col, sunDisc, discMask));
  }

  oC = vec4(col, 1.0);
}`,
  });
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(22000, 48, 32), skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -1000;

  /* ── Golden Sandy Beach + Shallow Turquoise Seabed Mesh (Poly Haven CC0 Sand PBR!) ─ */
  const BED_W = 260.0;
  const BED_D = 320.0;
  const BED_SEG = 160;
  const seabedGeo = new THREE.PlaneGeometry(BED_W, BED_D, BED_SEG, BED_SEG);
  seabedGeo.rotateX(-Math.PI / 2);
  // Center terrain slightly right (+36, -24) so the curved beach & dunes are super detailed!
  seabedGeo.translate(36.0, 0.0, -24.0);
  {
    const pos = seabedGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, beachHeightAt(x, z));
    }
    seabedGeo.computeVertexNormals();
  }

  const seabedMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.FrontSide,
    uniforms: {
      uSkyTex: { value: skyRT.texture },
      uSunDir: { value: sunDir },
      uCamPos: { value: new THREE.Vector3() },
      uSunColor: { value: sunColor },
      uDeriv1: { value: null },
      uDeriv2: { value: null },
      uL1: { value: CASC_L[1] },
      uL2: { value: CASC_L[2] },
      uSandDiff: { value: sandDiffuseTex },
      uSandNor: { value: sandNormalTex },
      uTime: { value: 0 },
    },
    vertexShader: `${GL_HEAD}
in vec3 position;
in vec3 normal;
uniform mat4 modelViewMatrix, projectionMatrix, modelMatrix;
out vec3 vW;
out vec3 vN;
void main(){
  vW = (modelMatrix*vec4(position,1.0)).xyz;
  vN = normalize(mat3(modelMatrix)*normal);
  gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);
}`,
    fragmentShader: `${GL_HEAD}${GL_NOISE}${GL_SKY_SAMPLE}
in vec3 vW;
in vec3 vN;
uniform vec3 uCamPos, uSunColor;
uniform sampler2D uDeriv1, uDeriv2, uSandDiff, uSandNor;
uniform float uL1, uL2, uTime;
layout(location=0) out vec4 oC;

vec2 slopeAt(vec2 p){
  return texture(uDeriv1, p/uL1).xy + texture(uDeriv2, p/uL2).xy;
}

float causticTerm(vec3 wp){
  float depth = max(-wp.y, 0.2);
  vec2 p = wp.xz + uSunDir.xz / max(uSunDir.y + 0.25, 0.35) * depth * 0.55;
  float e = 0.26;
  vec2 s0 = slopeAt(p);
  vec2 sx = slopeAt(p + vec2(e, 0.0));
  vec2 sz = slopeAt(p + vec2(0.0, e));
  float axx = (sx.x - s0.x)/e, azz = (sz.y - s0.y)/e;
  float axz = (sz.x - s0.x)/e, azx = (sx.y - s0.y)/e;
  float d = min(depth, 16.0)*0.22;
  float J = (1.0 + d*axx)*(1.0 + d*azz) - d*d*axz*azx;
  return 1.0/max(abs(J), 0.08);
}

void main(){
  vec2 uv = vW.xz * 0.14;
  vec3 sandTex = texture(uSandDiff, uv).rgb;
  vec3 sandNor = texture(uSandNor, uv).rgb * 2.0 - 1.0;
  // Wind-rippled fine sand micro-normal
  float duneRipple = sin(vW.x * 3.8 + fbm(vW.xz * 0.4, 2) * 3.0) * 0.06;
  vec3 N = normalize(vN + vec3(sandNor.x + duneRipple, 0.0, sandNor.y) * 0.32);
  vec3 V = normalize(uCamPos - vW);

  // Dry warm golden tropical beach sand vs dark glistening wet swash sand!
  vec3 drySand = mix(vec3(0.84, 0.70, 0.48), sandTex * vec3(1.16, 1.04, 0.86), 0.68);
  vec3 wetSand = drySand * vec3(0.46, 0.43, 0.40);
  // Swash wetness reaches smoothly up to y = +0.75m with natural organic waterline wave edge
  float swashEdge = 0.72 + 0.18 * sin(vW.z * 0.14 + uTime * 0.45) + 0.12 * fbm(vW.xz * 0.25, 2);
  float wetness = 1.0 - smoothstep(-0.05, swashEdge, vW.y);
  vec3 alb = mix(drySand, wetSand, wetness * 0.82);

  vec3 sunL = uSunColor * 0.68 + vec3(0.32, 0.22, 0.12);
  vec3 effSunDir = normalize(vec3(uSunDir.x, max(uSunDir.y, 0.18), uSunDir.z));
  float ndl = sat(dot(N, effSunDir));
  vec3 skyAmb = sampleSky(vec3(0.0, 1.0, 0.0), 0.85) * 0.75 + sampleSky(N, 0.65) * 0.35;
  vec3 col = alb * (sunL * ndl * 0.92 + skyAmb * 0.72);

  // ABOVE WATER: Glistening wet beach sand reflects the golden sunset sky & sun!
  if (vW.y >= -0.05){
    float wetSpecMask = wetness * smoothstep(-0.05, 0.08, vW.y);
    if (wetSpecMask > 0.01){
      vec3 R = reflect(-V, N);
      if (R.y < 0.0) R.y = abs(R.y) * 0.35;
      float F = 0.03 + 0.97 * pow(1.0 - sat(dot(N, V)), 5.0);
      vec3 skyRefl = sampleSky(R, 0.18);
      vec3 H = normalize(uSunDir + V);
      float sunGlint = pow(sat(dot(N, H)), 90.0);
      col = mix(col, skyRefl, wetSpecMask * F * 0.78);
      col += uSunColor * sunGlint * wetSpecMask * 0.95;
    }
    // Aerial perspective on distant dunes
    float dist = length(uCamPos - vW);
    float fogF = 1.0 - exp(-dist * dist * 0.000000012);
    col = mix(col, sampleSky(normalize(vW - uCamPos), 0.35), sat(fogF));
  } else {
    // UNDERWATER SEABED: Real refracted-ray GPU FFT caustics dancing on shallow golden sand!
    float depth = -vW.y;
    float c = causticTerm(vW);
    float cShape = pow(smoothstep(0.92, 2.45, c), 1.38);
    float atten = exp(-depth * 0.13);
    vec3 causticTint = mix(vec3(1.45, 0.94, 0.38), vec3(0.42, 0.94, 0.86), smoothstep(2.2, 10.0, depth));
    col += alb * causticTint * cShape * atten * 2.65;
  }

  // Smooth fade at far underwater border so there's never a hard mesh seam
  float farEdge = smoothstep(105.0, 145.0, length(vW.xz - vec2(36.0, -24.0)));
  if (vW.y < -1.0) col = mix(col, vec3(0.012, 0.048, 0.068), farEdge);

  oC = vec4(min(col, vec3(60.0)), 1.0);
}`,
  });
  const seabedMesh = new THREE.Mesh(seabedGeo, seabedMat);

  /* ── Camera-Centred Exponential Radial Ocean Mesh ────────────────────── */
  const OCEAN_RINGS = qualityPreset.rings || 180;
  const OCEAN_SEGS = qualityPreset.segs || 260;
  const OCEAN_RMIN = 0.75;
  const OCEAN_RMAX = 22000.0;
  const oceanGeo = new THREE.BufferGeometry();
  {
    const growth = Math.pow(OCEAN_RMAX / OCEAN_RMIN, 1 / OCEAN_RINGS);
    const nv = (OCEAN_RINGS + 1) * OCEAN_SEGS + 1;
    const pos = new Float32Array(nv * 3);
    let p = 3;
    for (let i = 0; i <= OCEAN_RINGS; i++) {
      const r = OCEAN_RMIN * Math.pow(growth, i);
      for (let j = 0; j < OCEAN_SEGS; j++) {
        const a = (j / OCEAN_SEGS) * Math.PI * 2;
        pos[p++] = Math.cos(a) * r;
        pos[p++] = 0;
        pos[p++] = Math.sin(a) * r;
      }
    }
    const idx = new Uint32Array(OCEAN_SEGS * 3 + OCEAN_RINGS * OCEAN_SEGS * 6);
    let q = 0;
    for (let j = 0; j < OCEAN_SEGS; j++) {
      idx[q++] = 0;
      idx[q++] = 1 + ((j + 1) % OCEAN_SEGS);
      idx[q++] = 1 + j;
    }
    for (let i = 0; i < OCEAN_RINGS; i++) {
      const a0 = 1 + i * OCEAN_SEGS;
      const a1 = 1 + (i + 1) * OCEAN_SEGS;
      for (let j = 0; j < OCEAN_SEGS; j++) {
        const jn = (j + 1) % OCEAN_SEGS;
        idx[q++] = a0 + j;
        idx[q++] = a1 + jn;
        idx[q++] = a1 + j;
        idx[q++] = a0 + j;
        idx[q++] = a0 + jn;
        idx[q++] = a1 + jn;
      }
    }
    oceanGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    oceanGeo.setIndex(new THREE.BufferAttribute(idx, 1));
  }

  const flowerCenters = [
    new THREE.Vector3(-0.78, 0, -10.55),
    new THREE.Vector3(0.48, 0, -11.05),
    new THREE.Vector3(-0.10, 0, -11.75),
    new THREE.Vector3(1.15, 0, -10.35),
  ];

  const oceanU = {
    uSkyTex: { value: skyRT.texture },
    uSunDir: { value: sunDir },
    uCamPos: { value: new THREE.Vector3() },
    uSunColor: { value: sunColor },
    uD0: { value: null }, uD1: { value: null }, uD2: { value: null },
    uV0: { value: null }, uV1: { value: null }, uV2: { value: null },
    uF0: { value: null }, uF1: { value: null }, uF2: { value: null },
    uL0: { value: CASC_L[0] }, uL1: { value: CASC_L[1] }, uL2: { value: CASC_L[2] },
    uSceneColor: { value: null },
    uSceneDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uNear: { value: camera.near },
    uFar: { value: camera.far },
    uTime: { value: 0 },
    uAbsorb: { value: new THREE.Vector3(P.absorbR, P.absorbG, P.absorbB) },
    uScatter: { value: new THREE.Vector3(P.scatter.r, P.scatter.g, P.scatter.b) },
    uSSSDeep: { value: new THREE.Vector3(P.sssDeep.r, P.sssDeep.g, P.sssDeep.b) },
    uSSSAmber: { value: new THREE.Vector3(P.sssAmber.r, P.sssAmber.g, P.sssAmber.b) },
    uFoamColor: { value: new THREE.Vector3(0.98, 0.95, 0.90) },
    uSSSStrength: { value: P.sssStrength },
    uFoamAmount: { value: P.foamAmount },
    uRefract: { value: P.refract },
    uSSR: { value: P.ssr ? 1.0 : 0.0 },
    uUnderwater: { value: 0.0 },
    uFogDensity: { value: 0.000105 },
    uGlitter: { value: P.glitter },
    uFlowerCenters: { value: flowerCenters },
    uSurf: { value: new THREE.Vector4(P.surfHeight, P.surfPeriod, P.surfBreaker, P.surfFoamGain) },
    uSurfFoam: { value: new THREE.Vector4(0.62, 0.78, 0.24, 0.55) },
  };

  const oceanMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: oceanU,
    vertexShader: `${GL_HEAD}${GL_BEACH}${GL_NOISE}${GL_SURF}
in vec3 position;
uniform mat4 viewMatrix, projectionMatrix;
uniform vec3 uCamPos;
uniform sampler2D uD0, uD1, uD2;
uniform float uL0, uL1, uL2, uTime;
out vec3 vW;
out vec3 vDisp;
out float vDist;
out float vViewZ;
out float vShoal;
void main(){
  vec3 p = vec3(position.x + uCamPos.x, 0.0, position.z + uCamPos.z);
  float d = length(position.xz);
  float w0 = 1.0 - smoothstep(4200.0, 14000.0, d);
  float w1 = 1.0 - smoothstep(1100.0,  5500.0, d);
  float w2 = 1.0 - smoothstep( 120.0,   520.0, d);
  vec3 disp = textureLod(uD0, p.xz/uL0, 0.0).xyz*w0
            + textureLod(uD1, p.xz/uL1, 0.0).xyz*w1
            + textureLod(uD2, p.xz/uL2, 0.0).xyz*w2;

  // Dampen deep-water FFT smoothly right at the beach edge, and ADD real shoaling breaking surf!
  float bed = beachHeightAt(p.xz);
  float wd = max(-bed, 0.0);
  float shoal = smoothstep(0.0, 4.5, wd);
  disp.xz *= mix(0.10, 1.0, shoal);
  disp.y  *= mix(0.18, 1.0, shoal);

  // Real Green's-law shoaling & leaning breaking surf waves along the golden beach!
  WaterSurf surf = waterSurf(p.xz, uTime);
  disp.y  += surf.height;
  disp.xz += surf.push;

  // Gentle shoreline swash run-up tongue over wet sand
  if (bed > -0.35 && bed < 0.55){
    float swashWave = 0.24 * (0.5 + 0.5 * sin(uTime * 0.95 - p.z * 0.055));
    disp.y = max(disp.y, swashWave * smoothstep(0.55, -0.1, bed));
  }

  p += disp;
  vW = p;
  vDisp = disp;
  vDist = d;
  vShoal = shoal;
  vec4 mv = viewMatrix*vec4(p, 1.0);
  vViewZ = -mv.z;
  gl_Position = projectionMatrix*mv;
}`,
    fragmentShader: `${GL_HEAD}${GL_BEACH}${GL_NOISE}${GL_SURF}${GL_SKY_SAMPLE}${GL_DEPTH}
in vec3 vW;
in vec3 vDisp;
in float vDist;
in float vViewZ;
in float vShoal;
uniform mat4 viewMatrix, projectionMatrix;
uniform vec3 uCamPos, uSunColor, uAbsorb, uScatter, uSSSDeep, uSSSAmber, uFoamColor;
uniform sampler2D uV0, uV1, uV2, uF0, uF1, uF2, uSceneColor, uSceneDepth;
uniform float uL0, uL1, uL2, uTime, uFoamAmount, uSSSStrength, uRefract, uSSR, uUnderwater, uFogDensity, uGlitter;
uniform vec2 uResolution;
uniform vec3 uFlowerCenters[4];
layout(location=0) out vec4 oC;

void main(){
  vec3 toEye = uCamPos - vW;
  float dist = length(toEye);
  vec3 V = toEye / max(dist, 1e-4);

  // Smooth shoreline clip (avoids jagged triangle notches along wet swash edge!)
  float bed = beachHeightAt(vW.xz);
  float wd = vW.y - bed;
  if (wd < -0.18 && uUnderwater < 0.5) discard;

  /* ---- Smooth distance-filtered FFT + Breaking Surf Normals ---- */
  float n0 = 1.0 - smoothstep(2600.0, 10500.0, dist);
  float n1 = 1.0 - smoothstep( 320.0,  1800.0, dist);
  float n2 = 1.0 - smoothstep(  24.0,   160.0, dist);
  vec4 dv = texture(uV0, vW.xz/uL0) * n0
          + texture(uV1, vW.xz/uL1) * n1
          + texture(uV2, vW.xz/uL2) * n2;

  WaterSurf surf = waterSurf(vW.xz, uTime);

  vec2 rippleGrad = vec2(0.0);
  if (dist < 36.0){
    for (int i = 0; i < 4; i++){
      vec2 dF = vW.xz - uFlowerCenters[i].xz;
      float r = length(dF);
      if (r > 0.08 && r < 4.2){
        float phase = r * 7.8 - uTime * 2.2 + float(i) * 1.9;
        float env = exp(-r * 0.82) * smoothstep(0.08, 0.32, r);
        rippleGrad += (dF / r) * cos(phase) * env * 0.055;
      }
    }
  }

  float sn = mix(0.28, 1.0, vShoal);
  vec3 N = normalize(vec3(
    -(dv.x * sn + surf.grad.x + rippleGrad.x) / (1.0 + dv.z * 0.72),
    1.0,
    -(dv.y * sn + surf.grad.y + rippleGrad.y) / (1.0 + dv.w * 0.72)
  ));
  float facing = dot(V, N);

  float rough = clamp(
    0.017 + 0.085*(1.0 - n2) + 0.12*(1.0 - n1) + smoothstep(300.0, 2800.0, dist)*0.16,
    0.017,
    0.38
  );

  /* ---- MULTI-LAYER REALISTIC SEA FOAM:
          1) Open-ocean FFT Jacobian whitecaps + lace trails
          2) Shoreline breaking surf rollers + directionally-streaked bubble foam
          3) Receding shoreline swash lace right along the golden sand! ---- */
  float fftFoam = texture(uF0, vW.xz/uL0).r * 0.75 * n0
                + texture(uF1, vW.xz/uL1).r * n1 * 1.1
                + texture(uF2, vW.xz/uL2).r * n2 * 0.95;
  float fnCoarse = fbm(vW.xz * 0.38 + vec2(uTime*0.04, -uTime*0.03), 3);
  float fnFine   = vnoise(vW.xz * 2.8 - vec2(uTime*0.09, uTime*0.06));
  // Organic bubble-lace holes so foam looks frothy & textured, never flat white paint
  float whitecap = smoothstep(0.18, 0.74, fftFoam * uFoamAmount * (0.45 + 1.05*fnCoarse));
  whitecap *= (0.62 + 0.55*fnFine) * (1.0 - smoothstep(480.0, 2400.0, dist));

  // Real breaking surf foam along the beach sandbar (from water_surf.glsl)
  float footprint = max(dist * 0.0022, 0.02);
  float surfFoam = waterSurfFoam(vW.xz, surf, footprint) * clamp(uFoamAmount * 0.82, 0.0, 2.0);

  // Delicate bubbly shoreline swash edge where water kisses the wet golden sand!
  float swashBand = (1.0 - smoothstep(0.0, 1.35, max(wd, 0.0))) * smoothstep(-0.02, 0.05, wd);
  float swashLace = smoothstep(0.28, 0.76, fnCoarse * 0.75 + fnFine * 0.45 + 0.25 * sin(wd * 5.2 - uTime * 2.1));
  float shoreFoam = swashBand * (0.55 + 0.55 * swashLace) * clamp(uFoamAmount * 0.85, 0.0, 1.6);

  float foam = sat(max(max(whitecap, surfFoam), shoreFoam));

  /* ---- Refraction + Beer-Lambert depth absorption + shallow turquoise glow ---- */
  vec2 suv = gl_FragCoord.xy / uResolution;
  float z0 = linearZ(texture(uSceneDepth, suv).r);
  vec2 off = N.xz * uRefract * min(0.065, 2.4 / max(vViewZ, 1.0)) * smoothstep(0.0, 0.5, wd);
  vec2 ruv = clamp(suv + off, vec2(0.0015), vec2(0.9985));
  float zr = linearZ(texture(uSceneDepth, ruv).r);
  if (zr < vViewZ){ ruv = suv; zr = z0; }
  float path = max(zr - vViewZ, 0.0);
  vec3 behind = texture(uSceneColor, ruv).rgb;
  vec3 T = exp(-uAbsorb * min(path, 500.0));
  vec3 skyZen = sampleSky(vec3(0.0, 1.0, 0.0), 0.7);
  // Entrained micro-bubbles under breaking surf brighten shallow water into luminous tropical turquoise!
  vec3 bubbleTurq = vec3(0.08, 0.44, 0.46) * (surf.breaking * 0.65 + surfFoam * 0.45);
  vec3 inScat = (uScatter + bubbleTurq) * (uSunColor * 0.20 + skyZen * 0.90 + vec3(0.03, 0.075, 0.11));
  vec3 refracted = behind * T + inScat * (vec3(1.0) - T);

  // Warm sunset-lit frothy foam with self-relief shading
  float foamRelief = 0.78 + 0.22 * fnFine;
  vec3 foamLit = uFoamColor * foamRelief * (uSunColor * (0.28 + 0.72 * sat(dot(N, uSunDir)))
               + skyZen * 0.95 + vec3(0.24, 0.15, 0.10));

  vec3 col;

  if (uUnderwater > 0.5){
    vec3 Nb = (facing < 0.0) ? -N : N;
    vec3 rr = refract(-V, Nb, 1.333);
    vec3 uwBase = vec3(0.03, 0.25, 0.31);
    if (dot(rr, rr) < 1e-5){
      col = mix(uwBase, inScat * 1.4, 0.35);
    } else {
      vec3 skyThrough = sampleSky(normalize(rr), rough * 0.35);
      col = skyThrough * vec3(0.72, 1.02, 1.08) * 0.92 + vec3(0.06, 0.26, 0.30);
    }
    col = mix(col, foamLit * vec3(0.65, 0.95, 0.98), foam * 0.45);
  } else {
    if (facing < 0.02){
      N = normalize(N - V * (facing - 0.02));
      facing = max(dot(V, N), 0.02);
    }

    /* ---- Translucent molten-amber & emerald wave crest SSS ---- */
    vec3 rd = refract(-uSunDir, N, 1.0/1.333);
    float fwdScatter = pow(sat(dot(V, -rd)), 2.6);
    float crestHeight = sat((vDisp.y + surf.height * 0.8) * 0.65 + 0.28);
    float grazingBack = sat(1.0 - dot(N, uSunDir));
    float sss = fwdScatter * crestHeight * (0.35 + 0.65*grazingBack);
    float intoSun = pow(sat(dot(-V, uSunDir)), 1.7);
    vec3 sssTint = mix(uSSSDeep, uSSSAmber, smoothstep(0.03, 0.55, intoSun));
    vec3 sssCol = sssTint * (uSunColor * 0.72 + vec3(0.36, 0.16, 0.03)) * sss * uSSSStrength;

    /* ---- Reflections: 1-fetch mipmapped sky+clouds + localized SSR (<150m) ---- */
    vec3 R = reflect(-V, N);
    if (R.y < 0.0) R = normalize(vec3(R.x, -R.y*0.42, R.z));
    vec3 refl = sampleSky(R, rough);

    if (uSSR > 0.5 && dist < 150.0){
      float ssrDistFade = 1.0 - smoothstep(105.0, 150.0, dist);
      vec3 pos = vW + N*0.05;
      float sl = max(0.32, dist*0.005);
      for (int i = 0; i < 18; i++){
        pos += R*sl;
        sl *= 1.28;
        vec4 clip = projectionMatrix*viewMatrix*vec4(pos, 1.0);
        if (clip.w <= 0.0) break;
        vec2 up = clip.xy/clip.w*0.5 + 0.5;
        if (up.x < 0.0 || up.x > 1.0 || up.y < 0.0 || up.y > 1.0) break;
        float pz = -(viewMatrix*vec4(pos, 1.0)).z;
        float sz = linearZ(texture(uSceneDepth, up).r);
        if (sz < pz && pz - sz < sl*2.6 + 1.1){
          vec2 e = abs(up - 0.5)*2.0;
          float edge = 1.0 - sat(max(e.x, e.y)*6.0 - 5.0);
          refl = mix(refl, texture(uSceneColor, up).rgb, edge * ssrDistFade * (1.0 - sat(rough*2.4)));
          break;
        }
      }
    }

    /* ---- Concentrated Molten-Gold Sun Glitter Path (GGX) ---- */
    float a  = max(rough, 0.020) + 0.005;
    float a2 = a*a;
    vec3  H  = normalize(uSunDir + V);
    float nh = sat(dot(N, H));
    float nv = max(facing, 1e-3);
    float nl = sat(dot(N, uSunDir));
    float denom = nh*nh*(a2*a2 - 1.0) + 1.0;
    float D  = (a2*a2)/(PI*max(denom*denom, 1e-5));
    float kk = a2*0.5;
    float G  = (nv/(nv*(1.0-kk)+kk))*(nl/(nl*(1.0-kk)+kk));
    float Fs = 0.02 + 0.98*pow(1.0 - sat(dot(H, V)), 5.0);
    vec3 spec = min(uSunColor*(D*G*Fs)/(4.0*nv)*uGlitter, vec3(18.0));

    float F = 0.02 + 0.98*pow(1.0 - sat(nv), 5.0);
    F *= (1.0 - foam*0.86);
    col = mix(refracted + sssCol, refl, F) + spec*(1.0 - foam*0.78);
    col = mix(col, foamLit, foam);

    // Feather ultra-thin shoreline water edge seamlessly into wet sand
    float shoreBlend = smoothstep(0.0, 0.14, max(wd, 0.0));
    col = mix(behind, col, max(shoreBlend, foam * 0.92));

    float f = 1.0 - exp(-dist*dist*uFogDensity*uFogDensity);
    vec3 horizSky = sampleSky(normalize(vec3(-V.x, max(-V.y, 0.004), -V.z)), 0.35);
    col = mix(col, horizSky, sat(f));
  }

  oC = vec4(min(col, vec3(48.0)), 1.0);
}`,
  });
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.frustumCulled = false;

  /* ── Subtle Backlit Golden Spray Mist Particles ──────────────────────── */
  const SPRAY_COUNT = qualityPreset.sprayCount || 160;
  const sprayGeo = new THREE.BufferGeometry();
  const sprayPos = new Float32Array(SPRAY_COUNT * 3);
  const spraySeed = new Float32Array(SPRAY_COUNT * 3);
  for (let i = 0; i < SPRAY_COUNT; i++) {
    sprayPos[i * 3 + 0] = -12 + Math.random() * 44;
    sprayPos[i * 3 + 1] = 0.25 + Math.random() * 1.45;
    sprayPos[i * 3 + 2] = -6 - Math.random() * 52;
    spraySeed[i * 3 + 0] = Math.random() * 6.283;
    spraySeed[i * 3 + 1] = 0.5 + Math.random() * 1.0;
    spraySeed[i * 3 + 2] = 0.4 + Math.random() * 0.9;
  }
  sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
  sprayGeo.setAttribute('aSeed', new THREE.BufferAttribute(spraySeed, 3));
  const sprayMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.0 },
    },
    vertexShader: `${GL_HEAD}
in vec3 position;
in vec3 aSeed;
uniform mat4 viewMatrix, projectionMatrix;
uniform float uTime, uIntensity;
out float vAlpha;
void main(){
  float life = fract(uTime * 0.28 * aSeed.y + aSeed.x * 0.159);
  vec3 p = position;
  p.x += sin(uTime * 0.32 + aSeed.x) * 2.2 + (life - 0.5) * 4.5;
  p.y += sin(life * PI) * (0.95 + aSeed.z * 0.85);
  p.z += life * 3.8;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float dist = max(-mv.z, 1.0);
  gl_PointSize = clamp((32.0 / dist) * aSeed.z, 1.2, 7.5);
  vAlpha = sin(life * PI) * uIntensity * smoothstep(65.0, 12.0, dist) * 0.42;
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: `${GL_HEAD}
in float vAlpha;
layout(location=0) out vec4 oC;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c);
  if (r > 0.5) discard;
  float soft = pow(1.0 - r * 2.0, 2.3);
  vec3 col = mix(vec3(1.0, 0.62, 0.20), vec3(1.0, 0.90, 0.66), soft);
  oC = vec4(col * soft * vAlpha, soft * vAlpha);
}`,
  });
  const sprayPoints = new THREE.Points(sprayGeo, sprayMat);
  sprayPoints.frustumCulled = false;

  /* ── Scenes ──────────────────────────────────────────────────────────── */
  const sceneA = new THREE.Scene();
  sceneA.add(skyMesh, seabedMesh, dirLight, rimLight, hemiLight);

  const sceneO = new THREE.Scene();
  sceneO.add(oceanMesh, sprayPoints);

  /* ── Framebuffers & Post-Processing ──────────────────────────────────── */
  const BLOOM_LEVELS = 5;
  let RW = 1;
  let RH = 1;
  let sceneRT = null;
  let mainRT = null;
  let bloomRT = [];

  function allocTargets(w, h) {
    RW = Math.max(2, Math.round(w * P.scale));
    RH = Math.max(2, Math.round(h * P.scale));
    [sceneRT, mainRT].forEach((rt) => {
      if (rt) {
        if (rt.depthTexture) rt.depthTexture.dispose();
        rt.dispose();
      }
    });
    bloomRT.forEach((rt) => rt.dispose());
    sceneRT = colorRT(RW, RH, true);
    mainRT = colorRT(RW, RH, true);
    bloomRT = [];
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      bloomRT.push(colorRT(Math.max(2, RW >> (i + 1)), Math.max(2, RH >> (i + 1)), false));
    }
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    oceanU.uResolution.value.set(RW, RH);
  }

  const blitPass = makePass(
    `${GL_HEAD}
in vec2 vUv;
uniform sampler2D uColor, uDepth;
layout(location=0) out vec4 oC;
void main(){ oC = texture(uColor, vUv); gl_FragDepth = texture(uDepth, vUv).r; }`,
    { uColor: { value: null }, uDepth: { value: null } },
    { depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth }
  );

  const brightPass = makePass(
    `${GL_HEAD}
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uThresh, uKnee;
layout(location=0) out vec4 oC;
vec3 tap(vec2 o){
  vec3 c = texture(uTex, vUv + o*uTexel).rgb;
  if (any(isnan(c)) || any(isinf(c))) return vec3(0.0);
  return clamp(c, vec3(0.0), vec3(32.0));
}
void main(){
  vec3 c = (tap(vec2(-1,-1)) + tap(vec2(1,-1)) + tap(vec2(-1,1)) + tap(vec2(1,1)))*0.25;
  float br = max(c.r, max(c.g, c.b));
  float s = clamp(br - uThresh + uKnee, 0.0, 2.0*uKnee);
  s = s*s/(4.0*uKnee + 1e-4);
  oC = vec4(c*max(s, br - uThresh)/max(br, 1e-4), 1.0);
}`,
    { uTex: { value: null }, uTexel: { value: new THREE.Vector2() }, uThresh: { value: 1.55 }, uKnee: { value: 0.45 } }
  );

  const downPass = makePass(
    `${GL_HEAD}
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
layout(location=0) out vec4 oC;
vec3 t(vec2 o){ return texture(uTex, vUv + o*uTexel).rgb; }
void main(){
  vec3 c = t(vec2(0,0))*0.125;
  c += (t(vec2(-1,-1)) + t(vec2(1,-1)) + t(vec2(-1,1)) + t(vec2(1,1)))*0.125;
  c += (t(vec2(-2,0)) + t(vec2(2,0)) + t(vec2(0,-2)) + t(vec2(0,2)))*0.0625;
  c += (t(vec2(-2,-2)) + t(vec2(2,-2)) + t(vec2(-2,2)) + t(vec2(2,2)))*0.03125;
  c += (t(vec2(-1,0)) + t(vec2(1,0)) + t(vec2(0,-1)) + t(vec2(0,1)))*0.0625;
  oC = vec4(c, 1.0);
}`,
    { uTex: { value: null }, uTexel: { value: new THREE.Vector2() } }
  );

  const upPass = makePass(
    `${GL_HEAD}
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uRadius;
layout(location=0) out vec4 oC;
vec3 t(vec2 o){ return texture(uTex, vUv + o*uTexel*uRadius).rgb; }
void main(){
  vec3 c = t(vec2(0,0))*0.25;
  c += (t(vec2(-1,0)) + t(vec2(1,0)) + t(vec2(0,-1)) + t(vec2(0,1)))*0.125;
  c += (t(vec2(-1,-1)) + t(vec2(1,-1)) + t(vec2(-1,1)) + t(vec2(1,1)))*0.0625;
  oC = vec4(c, 1.0);
}`,
    { uTex: { value: null }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1.0 } }
  );
  upPass.mat.blending = THREE.AdditiveBlending;
  upPass.mat.transparent = true;

  const finalPass = makePass(
    `${GL_HEAD}${GL_NOISE}${GL_DEPTH}
in vec2 vUv;
uniform sampler2D uScene, uBloom, uDepth;
uniform vec2 uTexel, uSunScreen;
uniform float uExposure, uBloomStr, uUnder, uUWDensity, uTime, uVignette, uDroplets, uSunVis;
uniform vec3 uUWColor;
layout(location=0) out vec4 oC;

vec3 aces(vec3 x){
  const mat3 m1 = mat3(0.59719,0.07600,0.02840, 0.35458,0.90834,0.13383, 0.04823,0.01566,0.83777);
  const mat3 m2 = mat3( 1.60475,-0.10208,-0.00327, -0.53108,1.10813,-0.07276, -0.07367,-0.00605,1.07602);
  vec3 v = m1*x;
  vec3 a = v*(v + 0.0245786) - 0.000090537;
  vec3 b = v*(0.983729*v + 0.4329510) + 0.238081;
  return sat3(m2*(a/b));
}
vec3 toSRGB(vec3 c){
  return mix(c*12.92, 1.055*pow(max(c, vec3(0.0)), vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c));
}

vec2 dropletOffset(vec2 uv, float strength){
  if (strength < 0.01) return vec2(0.0);
  vec2 grid = uv * vec2(11.0, 6.5);
  grid.y += uTime * 0.22;
  vec2 id = floor(grid);
  vec2 gv = fract(grid) - 0.5;
  float h = vhash(id);
  if (h < 0.58) return vec2(0.0);
  vec2 center = (vec2(vhash(id + 3.1), vhash(id + 7.7)) - 0.5) * 0.5;
  vec2 d = gv - center;
  float rad = 0.14 + 0.14 * vhash(id + 11.3);
  float dist = length(d * vec2(1.0, 0.78));
  float mask = smoothstep(rad, rad * 0.35, dist);
  return d * mask * strength * 0.065;
}

void main(){
  vec2 dropUv = clamp(vUv + dropletOffset(vUv, uDroplets), vec2(0.001), vec2(0.999));

  vec3 col = texture(uScene, dropUv).rgb * 0.4;
  col += (texture(uScene, dropUv + vec2( uTexel.x,  uTexel.y)*0.75).rgb
        + texture(uScene, dropUv + vec2(-uTexel.x,  uTexel.y)*0.75).rgb
        + texture(uScene, dropUv + vec2( uTexel.x, -uTexel.y)*0.75).rgb
        + texture(uScene, dropUv + vec2(-uTexel.x, -uTexel.y)*0.75).rgb) * 0.15;

  if (any(isnan(col)) || any(isinf(col))) col = vec3(0.0);

  if (uUnder > 0.5){
    float d = linearZ(texture(uDepth, dropUv).r);
    float f = 1.0 - exp(-d * uUWDensity);
    col = mix(col, uUWColor, sat(f));
    float rays = pow(fbm(vec2(vUv.x * 7.5 + vUv.y * 1.4 + uTime * 0.08, vUv.y * 1.2), 3), 2.2);
    float topFade = smoothstep(0.05, 0.95, vUv.y);
    col += vec3(0.24, 0.56, 0.52) * rays * topFade * 0.36;
  } else if (uSunVis > 0.01){
    vec2 sd = vUv - uSunScreen;
    float anamorphic = exp(-abs(sd.y) * 32.0) * exp(-abs(sd.x) * 3.4);
    col += vec3(1.05, 0.44, 0.10) * anamorphic * 0.075 * uSunVis;
  }

  col += texture(uBloom, dropUv).rgb * uBloomStr;
  col *= uExposure;
  col = aces(max(col, vec3(0.0)));

  vec2 q = vUv - 0.5;
  col *= 1.0 - uVignette * dot(q, q) * 1.1;
  col += (fract(sin(dot(vUv * vec2(1.0 + fract(uTime)), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.0028;
  oC = vec4(toSRGB(max(col, vec3(0.0))), 1.0);
}`,
    {
      uScene: { value: null }, uBloom: { value: null }, uDepth: { value: null },
      uTexel: { value: new THREE.Vector2() }, uSunScreen: { value: new THREE.Vector2(0.5, 0.5) },
      uExposure: { value: P.exposure }, uBloomStr: { value: P.bloom },
      uUnder: { value: 0 }, uUWDensity: { value: 0.072 }, uTime: { value: 0 },
      uVignette: { value: 0.25 }, uDroplets: { value: 0 }, uSunVis: { value: 0 },
      uUWColor: { value: new THREE.Vector3(0.03, 0.24, 0.29) },
      uNear: { value: camera.near }, uFar: { value: camera.far },
    }
  );

  for (let c = 0; c < CASC; c++) {
    oceanU['uD' + c].value = resRT[c].textures[0];
    oceanU['uV' + c].value = resRT[c].textures[1];
    probePass.u['uD' + c].value = resRT[c].textures[0];
    probePass.u['uV' + c].value = resRT[c].textures[1];
  }
  seabedMat.uniforms.uDeriv1.value = resRT[1].textures[1];
  seabedMat.uniforms.uDeriv2.value = resRT[2].textures[1];

  renderer.setClearColor(0x000000, 1);
  for (let c = 0; c < CASC; c++) {
    for (let i = 0; i < 2; i++) {
      renderer.setRenderTarget(foamRT[c][i]);
      renderer.clear(true, false, false);
    }
  }
  renderer.setRenderTarget(null);

  let h0Dirty = true;
  let skyDirty = true;

  function rebuildSpectrum() {
    const ang = (P.windDir * Math.PI) / 180;
    for (let c = 0; c < CASC; c++) {
      const u = h0Pass.u;
      u.uL.value = CASC_L[c];
      u.uWind.value = P.windSpeed;
      u.uFetch.value = P.fetch * 1000;
      u.uDepth.value = P.depth;
      u.uSwell.value = P.swell;
      u.uSpread.value = P.spread;
      u.uShort.value = P.shortWaves;
      u.uCutLo.value = CUT_LO[c];
      u.uCutHi.value = CUT_HI[c];
      u.uAmp.value = P.amplitude;
      u.uWindDir.value.set(Math.cos(ang), Math.sin(ang));
      h0Pass.to(h0RT[c]);
    }
    h0Dirty = false;
  }

  let simTime = 24.0;
  let skyBakeCounter = 0;
  let wasUnderwater = false;
  let dropletStrength = 0.0;
  let adaptedExposure = P.exposure;
  const sunWorldTmp = new THREE.Vector3();

  function bakeSky() {
    skyBakePass.u.uTime.value = simTime;
    skyBakePass.u.uCloudAmount.value = P.cloudAmount;
    skyBakePass.to(skyRT);
    skyDirty = false;
  }

  function simulate(dt) {
    simTime += dt * P.timeScale;
    if (h0Dirty) rebuildSpectrum();

    for (let c = 0; c < CASC; c++) {
      specPass.u.uH0.value = h0RT[c].texture;
      specPass.u.uL.value = CASC_L[c];
      specPass.u.uTime.value = simTime;
      specPass.u.uDepth.value = P.depth;
      specPass.to(ppA);

      let src = ppA;
      let dst = ppB;
      for (let d = 0; d < 2; d++) {
        for (let s = 0; s < LOG2N; s++) {
          bfPass.u.uSrc0.value = src.textures[0];
          bfPass.u.uSrc1.value = src.textures[1];
          bfPass.u.uStage.value = s;
          bfPass.u.uDir.value = d;
          bfPass.to(dst);
          const tmp = src;
          src = dst;
          dst = tmp;
        }
      }
      asmPass.u.uSrc0.value = src.textures[0];
      asmPass.u.uSrc1.value = src.textures[1];
      asmPass.u.uChop.value = P.choppiness;
      asmPass.to(resRT[c]);

      foamPass.u.uDisp.value = resRT[c].textures[0];
      foamPass.u.uPrev.value = foamRT[c][foamIdx].texture;
      foamPass.u.uThresh.value = P.foamThreshold;
      foamPass.u.uStrength.value = P.foamStrength;
      foamPass.u.uDecay.value = P.foamDecay;
      foamPass.u.uDt.value = dt;
      foamPass.to(foamRT[c][1 - foamIdx]);
    }
    foamIdx = 1 - foamIdx;
  }

  function runProbes() {
    probePass.to(probeRT);
    renderer.readRenderTargetPixels(probeRT, 0, 0, PROBE_COUNT, 1, probeBuf);
    for (let i = 0; i < PROBE_COUNT; i++) {
      const o = i * 4;
      const v = (probeBuf[o] * 256 + probeBuf[o + 1]) / 65535;
      probeResults[i].h = v * 24.0 - 12.0;
      probeResults[i].sx = (probeBuf[o + 2] / 255) * 2.0 - 1.0;
      probeResults[i].sz = (probeBuf[o + 3] / 255) * 2.0 - 1.0;
    }
    return probeResults;
  }

  // Initial sky bake + 10 frames of foam warmup so rich frothy whitecaps appear from frame 1!
  bakeSky();
  for (let i = 0; i < 10; i++) simulate(0.10);

  function renderFrame(dt, { sprayIntensity = 0.0, activeShot = 'horizon' } = {}) {
    simulate(dt);

    skyBakeCounter = (skyBakeCounter + 1) % 16;
    if (skyDirty || skyBakeCounter === 0) bakeSky();

    probePositions[0].set(camera.position.x, camera.position.z);
    if ((skyBakeCounter & 1) === 0) runProbes();

    const waterH = probeResults[0].h;
    const underwater = camera.position.y < waterH - 0.03 && beachHeightAt(camera.position.x, camera.position.z) < 0.0;

    if (wasUnderwater && !underwater) {
      dropletStrength = 1.0;
    }
    wasUnderwater = underwater;
    dropletStrength = Math.max(0, dropletStrength - dt * 0.34);

    const targetExp = underwater ? P.exposure * 1.24 : P.exposure;
    adaptedExposure += (targetExp - adaptedExposure) * Math.min(1, dt * 3.0);

    updateSun();
    skyMat.uniforms.uCamPos.value.copy(camera.position);
    seabedMat.uniforms.uCamPos.value.copy(camera.position);
    seabedMat.uniforms.uTime.value = simTime;

    oceanU.uCamPos.value.copy(camera.position);
    oceanU.uTime.value = simTime;
    oceanU.uUnderwater.value = underwater ? 1.0 : 0.0;
    oceanU.uSSR.value = P.ssr ? 1.0 : 0.0;
    oceanU.uFoamAmount.value = P.foamAmount;
    oceanU.uGlitter.value = activeShot === 'wave' ? P.glitter * 1.25 : P.glitter;
    oceanU.uSSSStrength.value = activeShot === 'wave' ? P.sssStrength * 1.35 : P.sssStrength;
    oceanU.uSurf.value.set(P.surfHeight, P.surfPeriod, P.surfBreaker, P.surfFoamGain);

    for (let c = 0; c < CASC; c++) {
      oceanU['uF' + c].value = foamRT[c][foamIdx].texture;
    }

    sprayMat.uniforms.uTime.value = simTime;
    sprayMat.uniforms.uIntensity.value = underwater ? 0.0 : sprayIntensity;

    sunWorldTmp.copy(camera.position).addScaledVector(sunDir, 1000.0).project(camera);
    const sunOnScreen =
      sunWorldTmp.z < 1.0 &&
      Math.abs(sunWorldTmp.x) < 1.35 &&
      Math.abs(sunWorldTmp.y) < 1.35;
    finalPass.u.uSunScreen.value.set(sunWorldTmp.x * 0.5 + 0.5, sunWorldTmp.y * 0.5 + 0.5);
    finalPass.u.uSunVis.value = !underwater && sunOnScreen ? 1.0 : 0.0;

    renderer.setRenderTarget(sceneRT);
    renderer.clear(true, true, false);
    renderer.render(sceneA, camera);

    renderer.setRenderTarget(mainRT);
    blitPass.u.uColor.value = sceneRT.texture;
    blitPass.u.uDepth.value = sceneRT.depthTexture;
    blitPass.to(mainRT);

    oceanU.uSceneColor.value = sceneRT.texture;
    oceanU.uSceneDepth.value = sceneRT.depthTexture;
    renderer.setRenderTarget(mainRT);
    renderer.render(sceneO, camera);

    brightPass.u.uTex.value = mainRT.texture;
    brightPass.u.uTexel.value.set(1 / RW, 1 / RH);
    brightPass.to(bloomRT[0]);
    for (let i = 1; i < BLOOM_LEVELS; i++) {
      downPass.u.uTex.value = bloomRT[i - 1].texture;
      downPass.u.uTexel.value.set(1 / bloomRT[i - 1].width, 1 / bloomRT[i - 1].height);
      downPass.to(bloomRT[i]);
    }
    for (let i = BLOOM_LEVELS - 1; i > 0; i--) {
      upPass.u.uTex.value = bloomRT[i].texture;
      upPass.u.uTexel.value.set(1 / bloomRT[i].width, 1 / bloomRT[i].height);
      upPass.to(bloomRT[i - 1]);
    }

    finalPass.u.uScene.value = mainRT.texture;
    finalPass.u.uBloom.value = bloomRT[0].texture;
    finalPass.u.uDepth.value = mainRT.depthTexture;
    finalPass.u.uTexel.value.set(1 / RW, 1 / RH);
    finalPass.u.uUnder.value = underwater ? 1.0 : 0.0;
    finalPass.u.uExposure.value = adaptedExposure;
    finalPass.u.uBloomStr.value = P.bloom;
    finalPass.u.uTime.value = simTime;
    finalPass.u.uDroplets.value = dropletStrength;
    finalPass.to(null);

    return { underwater, waterH, simTime, fftSize: N };
  }

  return {
    sceneA,
    sceneO,
    sunDir,
    sunColor,
    params: P,
    probePositions,
    probeResults,
    flowerCenters,
    fftSize: N,
    allocTargets,
    renderFrame,
    setParam(key, value) {
      if (!(key in P)) return;
      P[key] = value;
      if (['windSpeed', 'windDir', 'fetch', 'amplitude', 'swell'].includes(key)) {
        h0Dirty = true;
      }
      if (['sunElev', 'sunAzim', 'cloudAmount', 'sunPower'].includes(key)) {
        updateSun();
        skyDirty = true;
      }
    },
    resetParams() {
      Object.assign(P, DEFAULT_WORLD_PARAMS);
      h0Dirty = true;
      updateSun();
      skyDirty = true;
    },
    setSunMood(mood) {
      if (mood === 'deep') {
        P.sunElev = 2.6;
        P.cloudAmount = 0.88;
        P.exposure = 1.02;
      } else {
        P.sunElev = 5.2;
        P.cloudAmount = 0.80;
        P.exposure = 0.98;
      }
      updateSun();
      skyDirty = true;
    },
  };
}
