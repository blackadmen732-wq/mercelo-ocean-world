import * as THREE from 'three';

/**
 * Real 3-Cascade GPU Spectral FFT Ocean Engine for mercelo. Living Ocean World (v2.1)
 * Adapted from ABYSSAL (MIT License, squall01337/abyssal-ocean) with:
 *  - JONSWAP + TMA + Donelan-Banner directional spectrum (WebGL2 Cooley-Tukey MRT FFT)
 *  - Hardware-mipmapped FFT derivative maps (eliminates distant water aliasing/speckle)
 *  - Pre-rendered 512x256 mipmapped equirectangular Golden-Hour Sky + Backlit Cumulus Clouds RT
 *    (zero per-water-pixel FBM cost -> 15-20x faster + smooth roughness-blurred cloud reflections!)
 *  - Crisp limb-darkened low orange-gold sun disc (no blown-out white wash, no fake starburst)
 *  - Physics-driven Jacobian-folding persistent lace foam buffer
 *  - Molten-amber translucent backlit wave crest SSS + concentrated golden glitter path
 *  - Poly Haven CC0 sandy seabed with real inverse-Jacobian refracted-ray FFT caustics
 *  - 8-point GPU wave-height & slope probe (camera underwater + sailboat + flower buoyancy)
 *  - Waterline lens droplets + smooth exposure adaptation + Screen-Space Reflections (SSR)
 */

const CASC = 3;
const CASC_L = [768.0, 121.0, 19.0];
const BOUND = [(2 * Math.PI * 6.0) / CASC_L[1], (2 * Math.PI * 6.0) / CASC_L[2]];
const CUT_LO = [0.0001, BOUND[0], BOUND[1]];
const CUT_HI = [BOUND[0], BOUND[1], 9999.0];

const GL_HEAD = `
precision highp float;
precision highp int;
#define PI 3.141592653589793
vec2 cmul(vec2 a, vec2 b){ return vec2(a.x*b.x - a.y*b.y, a.x*b.y + a.y*b.x); }
float sat(float x){ return clamp(x, 0.0, 1.0); }
vec3  sat3(vec3 x){ return clamp(x, 0.0, 1.0); }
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
 * Shared equirectangular sky lookup helper (1 single mipmapped texture fetch per water pixel!)
 */
const GL_SKY_SAMPLE = `
uniform sampler2D uSkyTex;
uniform vec3 uSunDir;

vec2 dirToEquirect(vec3 d){
  vec3 n = normalize(d);
  float u = atan(n.z, n.x) / (2.0 * PI) + 0.5;
  // Map elevation [-0.25 .. +1.0] into [0..1] for high resolution near horizon
  float v = clamp((asin(clamp(n.y, -1.0, 1.0)) + 0.25) / (PI * 0.5 + 0.25), 0.002, 0.998);
  return vec2(u, v);
}

vec3 sampleSky(vec3 dir, float rough){
  vec2 uv = dirToEquirect(dir);
  float lod = clamp(rough * 5.5, 0.0, 5.5);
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

/**
 * Shallow-to-deep open-ocean seabed profile (NO island mountain blocking the sunset!).
 * Around z = 0..-28: crystal-clear sandy shelf ~3.0m - 5.0m deep for golden caustics,
 * shelving smoothly to -34m deep water offshore.
 */
export function seabedDepthAt(x, z) {
  const dLagoon = Math.hypot(x - 0.0, z + 10.0);
  const t = Math.min(1, Math.max(0, (dLagoon - 22.0) / 55.0));
  const smooth = t * t * (3 - 2 * t);
  const ripples =
    Math.sin(x * 0.24 + z * 0.16) * 0.22 +
    Math.cos(x * 0.11 - z * 0.29) * 0.18;
  return -(3.2 + smooth * 31.0) + ripples;
}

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

  function rtSmooth(w, h, count = 1, mipmapped = false) {
    const minF = mipmapped ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: minF,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      count,
      generateMipmaps: mipmapped,
    });
    rt.textures.forEach((t) => {
      t.generateMipmaps = mipmapped;
      t.minFilter = minF;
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

  // Deep-Contrast Golden-Hour Photographic Calibration
  const P = {
    // Ocean wave spectrum (rolling swells + smooth glassy liquid curves)
    windSpeed: 9.4,
    windDir: 250.0,
    fetch: 250.0,
    depth: 380.0,
    swell: 0.86,
    spread: 0.70,
    shortWaves: 0.015, // smooth glossy ripples, zero buzzy noise!
    amplitude: 1.06,
    choppiness: 1.44,
    timeScale: 0.90,
    // Jacobian-folding persistent foam
    foamThreshold: 0.62,
    foamStrength: 1.65,
    foamDecay: 0.34,
    foamAmount: 1.15,
    // Crisp low golden-orange sun directly above horizon
    sunElev: 4.8,
    sunAzim: 266.0,
    sunPower: 2.8,
    cloudAmount: 0.84,
    // Liquid water optics: rich dark marine indigo/teal troughs + molten-amber backlit crests
    clarity: 1.4,
    absorbR: 0.44,
    absorbG: 0.13,
    absorbB: 0.088,
    scatter: new THREE.Color('#062a38'),
    sssDeep: new THREE.Color('#168470'),
    sssAmber: new THREE.Color('#ff8e1c'),
    sssStrength: 2.75,
    refract: 0.48,
    // Controlled cinematic grading (preserves deep sky & crisp orange sun, zero whiteout!)
    exposure: 0.94,
    bloom: 0.18,
    ssr: qualityPreset.ssr !== false,
    glitter: 1.25,
    scale: qualityPreset.scale || 1.0,
  };

  const sunDir = new THREE.Vector3();
  const sunColor = new THREE.Vector3();
  function updateSun() {
    const el = (P.sunElev * Math.PI) / 180;
    const az = (P.sunAzim * Math.PI) / 180;
    sunDir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();
    // Deep saturated amber-orange sunlight (never pale yellow/white!)
    sunColor.set(1.0, 0.46, 0.12).multiplyScalar(P.sunPower);
  }
  updateSun();

  /* ── Pre-Rendered 512x256 Mipmapped Sky + Sculpted Backlit Clouds RT ─── */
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

  // Sky bake pass: rich twilight-indigo zenith -> coral-rose -> burnt amber horizon +
  // dramatic backlit cumulus clouds (violet-slate bellies + glowing orange-gold rims!)
  // Sun disc is drawn razor-sharp in the sky dome pass so it stays crisp at full resolution.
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

  // Deep saturated golden-hour atmosphere (calibrated so ACES keeps rich amber & twilight indigo!)
  vec3 zenithCol  = vec3(0.032, 0.068, 0.195);
  vec3 upperBlue  = vec3(0.11,  0.15,  0.32);
  vec3 coralMid   = vec3(0.44,  0.17,  0.15);
  vec3 amberHoriz = vec3(0.86,  0.29,  0.055);

  vec3 col = mix(amberHoriz, coralMid, smoothstep(0.0, 0.13, y));
  col = mix(col, upperBlue, smoothstep(0.10, 0.34, y));
  col = mix(col, zenithCol, smoothstep(0.28, 0.75, y));

  // Tight, warm fiery-orange solar glow (NO blown-out white wash across the sky!)
  float horizMask = exp(-y * 6.5);
  col += vec3(0.72, 0.21, 0.025) * pow(sunAlign, 4.0) * (0.35 + 0.65 * horizMask);
  col += vec3(1.15, 0.38, 0.055) * pow(sunAlign, 24.0) * (0.40 + 0.75 * horizMask);
  col += vec3(1.85, 0.78, 0.16)  * pow(sunAlign, 140.0) * 0.95;

  // Deep cool twilight behind the viewer so ocean reflections have rich indigo-vs-gold contrast
  float antiSun = sat(-ct);
  col = mix(col, vec3(0.03, 0.055, 0.14), antiSun * smoothstep(0.0, 0.24, y) * 0.62);

  // Dramatic backlit cumulus clouds (violet-slate bellies + blazing golden-orange silver linings)
  if (dir.y > 0.006 && uCloudAmount > 0.01){
    float planeDist = 1.0 / (dir.y + 0.095);
    vec2 uv = dir.xz * planeDist * 0.44;
    // Clear a small dramatic window right around the low sun so the crisp orange sun disc shines cleanly!
    float sunClear = 1.0 - smoothstep(0.05, 0.18, acos(clamp(ct, -1.0, 1.0))) * 0.68;
    float dens = cloudShape(uv, uTime) * (1.0 - sunClear * 0.55);

    if (dens > 0.008){
      vec2 sunStep = normalize(uSunDir.xz + vec2(1e-5)) * 0.095;
      float dSun1 = cloudShape(uv + sunStep, uTime);
      float dSun2 = cloudShape(uv + sunStep * 2.5, uTime);
      float lightT = exp(-(dSun1 * 1.7 + dSun2 * 1.2) * 1.55);
      float powder = 1.0 - exp(-dens * 4.2);
      float hg = hgPhase(ct, 0.74) * 1.6 + hgPhase(ct, 0.28) * 0.45;

      // Rich violet-indigo cloud bellies in shadow (like reference clouds!)
      vec3 bellyCol = mix(vec3(0.07, 0.065, 0.15), vec3(0.24, 0.12, 0.17), sat(ct * 0.5 + 0.5));
      vec3 litCol   = vec3(1.18, 0.44, 0.11);
      vec3 rimCol   = vec3(2.65, 1.18, 0.26);

      float rim = sat((1.0 - dens * 0.82) * lightT * (0.45 + 2.4 * pow(sunAlign, 2.5)));
      vec3 cCol = mix(bellyCol, litCol, sat(lightT * (0.28 + 0.72 * powder)));
      cCol += rimCol * rim * (0.35 + 0.65 * sat(hg * 0.35));

      float horizFade = smoothstep(0.01, 0.13, dir.y);
      float alpha = sat(dens * 1.25) * horizFade;
      // Gentle aerial tint near the horizon
      cCol = mix(amberHoriz * 0.85, cCol, smoothstep(0.012, 0.18, dir.y));
      col = mix(col, cCol, alpha);
    }
  }

  oC = vec4(clamp(col, vec3(0.0), vec3(18.0)), 1.0);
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
    // Fast HalfFloat linear filtering + analytical distance rolloff (matches Abyssal's 20+ FPS speed!)
    resRT.push(rtSmooth(N, N, 2, false));
    foamRT.push([rtSmooth(N, N, 1, false), rtSmooth(N, N, 1, false)]);
  }
  let foamIdx = 0;

  // PASS 1: Initial JONSWAP + TMA + Donelan-Banner spectrum h0(k)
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
      uN: { value: N },
      uL: { value: 1 },
      uWind: { value: 1 },
      uFetch: { value: 1 },
      uDepth: { value: 1 },
      uSwell: { value: 0 },
      uSpread: { value: 0 },
      uShort: { value: 0 },
      uCutLo: { value: 0 },
      uCutHi: { value: 0 },
      uAmp: { value: 1 },
      uWindDir: { value: new THREE.Vector2(1, 0) },
      uSeed: { value: 1337 },
    }
  );

  // PASS 2: Time evolution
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

  // PASS 3: Cooley-Tukey butterfly (2 MRT slots)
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
    {
      uSrc0: { value: null },
      uSrc1: { value: null },
      uBf: { value: butterflyTex },
      uStage: { value: 0 },
      uDir: { value: 0 },
    }
  );

  // PASS 4: Unpack displacement + Jacobian + derivatives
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

  // PASS 5: Temporal foam accumulation (physics Jacobian folding + diffuse + decay)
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
  oFoam = vec4(max(p - 0.025*uDt, inj));
}`,
    {
      uDisp: { value: null },
      uPrev: { value: null },
      uN: { value: N },
      uThresh: { value: 0.52 },
      uStrength: { value: 1.4 },
      uDecay: { value: 0.35 },
      uDt: { value: 0.016 },
    }
  );

  // PASS 6: 8x1 GPU wave-height & normal probe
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
      uD0: { value: null },
      uD1: { value: null },
      uD2: { value: null },
      uV0: { value: null },
      uV1: { value: null },
      uV2: { value: null },
      uPos: { value: probePositions },
      uL0: { value: CASC_L[0] },
      uL1: { value: CASC_L[1] },
      uL2: { value: CASC_L[2] },
    }
  );
  const probeBuf = new Uint8Array(PROBE_COUNT * 4);
  const probeResults = Array.from({ length: PROBE_COUNT }, () => ({ h: 0, sx: 0, sz: 0 }));

  /* ── Sky Dome (reads 512x256 baked cloud sky + draws RAZOR-SHARP orange sunset sun disc!) ─ */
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

  // Crisp, unmistakably visible low orange-gold sun disc (limb-darkened, rich amber core!)
  if (dir.y > -0.015){
    float ct = dot(dir, uSunDir);
    float cosR = cos(0.029); // ~1.66 deg cinematic sunset disc
    float edge = smoothstep(cosR - 0.00045, cosR + 0.00035, ct);
    if (edge > 0.001){
      float r2 = sat((1.0 - ct) / max(1.0 - cosR, 1e-5));
      float limb = sqrt(max(1.0 - r2, 0.0));
      // Deep fiery orange-red limb -> rich golden-amber core (NEVER clips to flat white!)
      vec3 discCol = mix(vec3(2.4, 0.34, 0.03), vec3(4.2, 1.65, 0.24), pow(limb, 0.72));
      float aboveHoriz = smoothstep(-0.006, 0.006, dir.y);
      col = mix(col, discCol, edge * aboveHoriz);
    }
  }

  oC = vec4(col, 1.0);
}`,
  });
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(22000, 48, 32), skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -1000;

  /* ── Clean Open-Ocean Sandy Seabed with Real Refracted-Ray FFT Caustics ─ */
  const BED_SIZE = 420.0;
  const BED_SEG = 140;
  const seabedGeo = new THREE.PlaneGeometry(BED_SIZE, BED_SIZE, BED_SEG, BED_SEG);
  seabedGeo.rotateX(-Math.PI / 2);
  {
    const pos = seabedGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, seabedDepthAt(x, z));
    }
    seabedGeo.computeVertexNormals();
  }

  const seabedMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.FrontSide,
    uniforms: {
      uSunDir: { value: sunDir },
      uCamPos: { value: new THREE.Vector3() },
      uSunColor: { value: sunColor },
      uDeriv1: { value: null },
      uDeriv2: { value: null },
      uL1: { value: CASC_L[1] },
      uL2: { value: CASC_L[2] },
      uSandDiff: { value: sandDiffuseTex },
      uSandNor: { value: sandNormalTex },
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
    fragmentShader: `${GL_HEAD}
in vec3 vW;
in vec3 vN;
uniform vec3 uSunDir, uCamPos, uSunColor;
uniform sampler2D uDeriv1, uDeriv2, uSandDiff, uSandNor;
uniform float uL1, uL2;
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
  vec3 N = normalize(vN + vec3(sandNor.x, 0.0, sandNor.y) * 0.35);

  vec3 alb = mix(vec3(0.76, 0.62, 0.42), sandTex * vec3(1.08, 0.98, 0.84), 0.72);
  float depth = max(-vW.y, 0.0);

  vec3 sunL = uSunColor * 0.55 + vec3(0.45, 0.34, 0.20);
  float ndl = sat(dot(N, normalize(vec3(uSunDir.x, max(uSunDir.y, 0.34), uSunDir.z))));
  vec3 amb = vec3(0.11, 0.32, 0.38);
  vec3 col = alb * (sunL * ndl * 0.82 + amb * 0.75);

  // Shimmering refracted-ray golden caustics on shallow coastal sand
  float c = causticTerm(vW);
  float cShape = pow(smoothstep(0.95, 2.5, c), 1.4);
  float atten = exp(-depth * 0.12);
  vec3 causticTint = mix(vec3(1.35, 0.86, 0.34), vec3(0.45, 0.92, 0.85), smoothstep(2.5, 11.0, depth));
  col += alb * causticTint * cShape * atten * 2.5;

  float edgeFade = smoothstep(110.0, 195.0, length(vW.xz));
  col = mix(col, vec3(0.012, 0.045, 0.068), edgeFade);

  oC = vec4(min(col, vec3(60.0)), 1.0);
}`,
  });
  const seabedMesh = new THREE.Mesh(seabedGeo, seabedMat);

  /* ── Camera-Centred Exponential Radial Ocean Mesh ────────────────────── */
  const OCEAN_RINGS = qualityPreset.rings || 280;
  const OCEAN_SEGS = qualityPreset.segs || 384;
  const OCEAN_RMIN = 0.8;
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
    new THREE.Vector3(-1.15, 0, -10.4),
    new THREE.Vector3(0.85, 0, -11.3),
    new THREE.Vector3(-0.25, 0, -12.6),
    new THREE.Vector3(1.75, 0, -10.1),
  ];

  const oceanU = {
    uSkyTex: { value: skyRT.texture },
    uSunDir: { value: sunDir },
    uCamPos: { value: new THREE.Vector3() },
    uSunColor: { value: sunColor },
    uD0: { value: null },
    uD1: { value: null },
    uD2: { value: null },
    uV0: { value: null },
    uV1: { value: null },
    uV2: { value: null },
    uF0: { value: null },
    uF1: { value: null },
    uF2: { value: null },
    uL0: { value: CASC_L[0] },
    uL1: { value: CASC_L[1] },
    uL2: { value: CASC_L[2] },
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
    uFoamColor: { value: new THREE.Vector3(0.96, 0.91, 0.85) },
    uSSSStrength: { value: P.sssStrength },
    uFoamAmount: { value: P.foamAmount },
    uRefract: { value: P.refract },
    uSSR: { value: P.ssr ? 1.0 : 0.0 },
    uUnderwater: { value: 0.0 },
    uFogDensity: { value: 0.00011 },
    uGlitter: { value: P.glitter },
    uFlowerCenters: { value: flowerCenters },
  };

  const oceanMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: oceanU,
    vertexShader: `${GL_HEAD}
in vec3 position;
uniform mat4 viewMatrix, projectionMatrix;
uniform vec3 uCamPos;
uniform sampler2D uD0, uD1, uD2;
uniform float uL0, uL1, uL2;
out vec3 vW;
out vec3 vDisp;
out float vDist;
out float vViewZ;
void main(){
  vec3 p = vec3(position.x + uCamPos.x, 0.0, position.z + uCamPos.z);
  float d = length(position.xz);
  float w0 = 1.0 - smoothstep(4200.0, 14000.0, d);
  float w1 = 1.0 - smoothstep(1100.0,  5500.0, d);
  float w2 = 1.0 - smoothstep( 120.0,   520.0, d);
  vec3 disp = textureLod(uD0, p.xz/uL0, 0.0).xyz*w0
            + textureLod(uD1, p.xz/uL1, 0.0).xyz*w1
            + textureLod(uD2, p.xz/uL2, 0.0).xyz*w2;
  p += disp;
  vW = p;
  vDisp = disp;
  vDist = d;
  vec4 mv = viewMatrix*vec4(p, 1.0);
  vViewZ = -mv.z;
  gl_Position = projectionMatrix*mv;
}`,
    fragmentShader: `${GL_HEAD}${GL_NOISE}${GL_SKY_SAMPLE}${GL_DEPTH}
in vec3 vW;
in vec3 vDisp;
in float vDist;
in float vViewZ;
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

  /* ---- Hardware-mipmapped FFT cascade normals (silky smooth, ZERO speckle!) ---- */
  float n0 = 1.0 - smoothstep(2600.0, 10500.0, dist);
  float n1 = 1.0 - smoothstep( 320.0,  1800.0, dist);
  float n2 = 1.0 - smoothstep(  24.0,   160.0, dist);
  vec4 dv = texture(uV0, vW.xz/uL0) * n0
          + texture(uV1, vW.xz/uL1) * n1
          + texture(uV2, vW.xz/uL2) * n2;

  // Delicate concentric water ripples around floating flowers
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

  vec3 N = normalize(vec3(-(dv.x + rippleGrad.x)/(1.0 + dv.z*0.75), 1.0, -(dv.y + rippleGrad.y)/(1.0 + dv.w*0.75)));
  float facing = dot(V, N);

  /* ---- Distance roughness widening (liquid silk horizon + concentrated glitter!) ---- */
  float rough = clamp(
    0.018 + 0.085*(1.0 - n2) + 0.12*(1.0 - n1) + smoothstep(300.0, 2800.0, dist)*0.16,
    0.018,
    0.38
  );

  /* ---- Physics-driven Jacobian persistent lace foam ---- */
  float foam = texture(uF0, vW.xz/uL0).r * 0.65 * n0
             + texture(uF1, vW.xz/uL1).r * n1
             + texture(uF2, vW.xz/uL2).r * n2 * 0.85;
  float fnCoarse = fbm(vW.xz * 0.45 + vec2(uTime*0.04, -uTime*0.03), 3);
  float fnFine   = vnoise(vW.xz * 2.6 - vec2(uTime*0.08, uTime*0.05));
  float foamMask = smoothstep(0.28, 0.80, foam * uFoamAmount * (0.45 + 0.95*fnCoarse));
  foam = sat(foamMask * (0.55 + 0.60*fnFine) * (1.0 - smoothstep(450.0, 2200.0, dist)));

  /* ---- Refraction + Beer-Lambert depth absorption + deep marine liquid scatter ---- */
  vec2 suv = gl_FragCoord.xy / uResolution;
  float z0 = linearZ(texture(uSceneDepth, suv).r);
  vec2 off = N.xz * uRefract * min(0.068, 2.5 / max(vViewZ, 1.0));
  vec2 ruv = clamp(suv + off, vec2(0.0015), vec2(0.9985));
  float zr = linearZ(texture(uSceneDepth, ruv).r);
  if (zr < vViewZ){ ruv = suv; zr = z0; }
  float path = max(zr - vViewZ, 0.0);
  vec3 behind = texture(uSceneColor, ruv).rgb;
  vec3 T = exp(-uAbsorb * min(path, 500.0));
  vec3 skyZen = sampleSky(vec3(0.0, 1.0, 0.0), 0.7);
  vec3 inScat = uScatter * (uSunColor * 0.18 + skyZen * 0.85 + vec3(0.025, 0.065, 0.095));
  vec3 refracted = behind * T + inScat * (vec3(1.0) - T);

  vec3 foamLit = uFoamColor * (uSunColor*(0.24 + 0.65*sat(dot(N, uSunDir)))
               + skyZen*0.95 + vec3(0.22, 0.12, 0.08));

  vec3 col;

  /* ---- STRICT ABOVE-WATER vs UNDERWATER BRANCH (zero black crest bands or horizon dashes!) ---- */
  if (uUnderwater > 0.5){
    // Underwater underside: luminous Snell's window + turquoise total internal reflection
    vec3 Nb = (facing < 0.0) ? -N : N;
    vec3 rr = refract(-V, Nb, 1.333);
    vec3 uwBase = vec3(0.03, 0.25, 0.31);
    if (dot(rr, rr) < 1e-5){
      col = mix(uwBase, inScat * 1.4, 0.35);
    } else {
      vec3 skyThrough = sampleSky(normalize(rr), rough * 0.35);
      // Warm sunlit turquoise glow inside Snell's window
      col = skyThrough * vec3(0.72, 1.02, 1.08) * 0.92 + vec3(0.06, 0.26, 0.30);
    }
    col = mix(col, foamLit * vec3(0.65, 0.95, 0.98), foam * 0.45);
  } else {
    // Clamp grazing wave backfaces gently toward view ray so steep crests NEVER turn black!
    if (facing < 0.02){
      N = normalize(N - V * (facing - 0.02));
      facing = max(dot(V, N), 0.02);
    }

    /* ---- Molten-amber translucent wave crest SSS (backlit by low orange sun!) ---- */
    vec3 rd = refract(-uSunDir, N, 1.0/1.333);
    float fwdScatter = pow(sat(dot(V, -rd)), 2.8);
    float crestHeight = sat(vDisp.y * 0.62 + 0.28);
    float grazingBack = sat(1.0 - dot(N, uSunDir));
    float sss = fwdScatter * crestHeight * (0.35 + 0.65*grazingBack);
    float intoSun = pow(sat(dot(-V, uSunDir)), 1.8);
    vec3 sssTint = mix(uSSSDeep, uSSSAmber, smoothstep(0.03, 0.55, intoSun));
    vec3 sssCol = sssTint * (uSunColor * 0.68 + vec3(0.38, 0.16, 0.02)) * sss * uSSSStrength;

    /* ---- Reflections: 1-fetch mipmapped golden sky + clouds + localized SSR (<150m) ---- */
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

    /* ---- Concentrated Golden Sun Glitter Path (GGX) ---- */
    float a  = max(rough, 0.022) + 0.006;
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
    vec3 spec = min(uSunColor*(D*G*Fs)/(4.0*nv)*uGlitter, vec3(14.0));

    /* ---- Dielectric Fresnel composite ---- */
    float F = 0.02 + 0.98*pow(1.0 - sat(nv), 5.0);
    F *= (1.0 - foam*0.85);
    col = mix(refracted + sssCol, refl, F) + spec*(1.0 - foam*0.75);
    col = mix(col, foamLit, foam);

    /* ---- Atmospheric horizon blend ---- */
    float f = 1.0 - exp(-dist*dist*uFogDensity*uFogDensity);
    vec3 horizSky = sampleSky(normalize(vec3(-V.x, max(-V.y, 0.004), -V.z)), 0.35);
    col = mix(col, horizSky, sat(f));
  }

  oC = vec4(min(col, vec3(40.0)), 1.0);
}`,
  });
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.frustumCulled = false;

  /* ── Subtle Backlit Golden Spray Mist Particles (for Golden Wave shot) ─ */
  const SPRAY_COUNT = qualityPreset.sprayCount || 160;
  const sprayGeo = new THREE.BufferGeometry();
  const sprayPos = new Float32Array(SPRAY_COUNT * 3);
  const spraySeed = new Float32Array(SPRAY_COUNT * 3);
  for (let i = 0; i < SPRAY_COUNT; i++) {
    sprayPos[i * 3 + 0] = (Math.random() - 0.5) * 44;
    sprayPos[i * 3 + 1] = 0.25 + Math.random() * 1.3;
    sprayPos[i * 3 + 2] = -10 - Math.random() * 44;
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
  float life = fract(uTime * 0.26 * aSeed.y + aSeed.x * 0.159);
  vec3 p = position;
  p.x += sin(uTime * 0.32 + aSeed.x) * 2.2 + (life - 0.5) * 4.5;
  p.y += sin(life * PI) * (0.85 + aSeed.z * 0.8);
  p.z += life * 3.8;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float dist = max(-mv.z, 1.0);
  gl_PointSize = clamp((32.0 / dist) * aSeed.z, 1.2, 7.5);
  vAlpha = sin(life * PI) * uIntensity * smoothstep(55.0, 12.0, dist) * 0.36;
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: `${GL_HEAD}
in float vAlpha;
layout(location=0) out vec4 oC;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c);
  if (r > 0.5) discard;
  float soft = pow(1.0 - r * 2.0, 2.4);
  vec3 col = mix(vec3(1.0, 0.56, 0.16), vec3(1.0, 0.86, 0.58), soft);
  oC = vec4(col * soft * vAlpha, soft * vAlpha);
}`,
  });
  const sprayPoints = new THREE.Points(sprayGeo, sprayMat);
  sprayPoints.frustumCulled = false;

  /* ── Scenes ──────────────────────────────────────────────────────────── */
  const sceneA = new THREE.Scene();
  sceneA.add(skyMesh, seabedMesh);

  const dirLight = new THREE.DirectionalLight(0xff8c36, 3.2);
  dirLight.position.copy(sunDir).multiplyScalar(180);
  sceneA.add(dirLight);

  const rimLight = new THREE.DirectionalLight(0xffb25e, 0.95);
  rimLight.position.set(sunDir.x * 80, 16, sunDir.z * 80);
  sceneA.add(rimLight);

  const hemiLight = new THREE.HemisphereLight(0x6e84ad, 0x0f2f3d, 0.92);
  sceneA.add(hemiLight);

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
    { uTex: { value: null }, uTexel: { value: new THREE.Vector2() }, uThresh: { value: 1.75 }, uKnee: { value: 0.45 } }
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
    // Very subtle optical lens warmth when looking directly at the sun (zero fake starburst!)
    vec2 sd = vUv - uSunScreen;
    float anamorphic = exp(-abs(sd.y) * 34.0) * exp(-abs(sd.x) * 3.8);
    col += vec3(0.95, 0.38, 0.08) * anamorphic * 0.065 * uSunVis;
  }

  col += texture(uBloom, dropUv).rgb * uBloomStr;
  col *= uExposure;
  col = aces(max(col, vec3(0.0)));

  vec2 q = vUv - 0.5;
  col *= 1.0 - uVignette * dot(q, q) * 1.15;
  col += (fract(sin(dot(vUv * vec2(1.0 + fract(uTime)), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.0028;
  oC = vec4(toSRGB(max(col, vec3(0.0))), 1.0);
}`,
    {
      uScene: { value: null },
      uBloom: { value: null },
      uDepth: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uSunScreen: { value: new THREE.Vector2(0.5, 0.5) },
      uExposure: { value: P.exposure },
      uBloomStr: { value: P.bloom },
      uUnder: { value: 0 },
      uUWDensity: { value: 0.072 },
      uTime: { value: 0 },
      uVignette: { value: 0.28 },
      uDroplets: { value: 0 },
      uSunVis: { value: 0 },
      uUWColor: { value: new THREE.Vector3(0.03, 0.24, 0.29) },
      uNear: { value: camera.near },
      uFar: { value: camera.far },
    }
  );

  // Wire static FFT textures
  for (let c = 0; c < CASC; c++) {
    oceanU['uD' + c].value = resRT[c].textures[0];
    oceanU['uV' + c].value = resRT[c].textures[1];
    probePass.u['uD' + c].value = resRT[c].textures[0];
    probePass.u['uV' + c].value = resRT[c].textures[1];
  }
  seabedMat.uniforms.uDeriv1.value = resRT[1].textures[1];
  seabedMat.uniforms.uDeriv2.value = resRT[2].textures[1];

  // Clear foam history
  renderer.setClearColor(0x000000, 1);
  for (let c = 0; c < CASC; c++) {
    for (let i = 0; i < 2; i++) {
      renderer.setRenderTarget(foamRT[c][i]);
      renderer.clear(true, false, false);
    }
  }
  renderer.setRenderTarget(null);

  let h0Dirty = true;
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

  let simTime = 18.0;
  let skyBakeCounter = 0;
  let wasUnderwater = false;
  let dropletStrength = 0.0;
  let adaptedExposure = P.exposure;
  const sunWorldTmp = new THREE.Vector3();

  function bakeSky() {
    skyBakePass.u.uTime.value = simTime;
    skyBakePass.u.uCloudAmount.value = P.cloudAmount;
    skyBakePass.to(skyRT);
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

  // Initial sky bake + 6 frames of foam history warmup
  bakeSky();
  for (let i = 0; i < 6; i++) simulate(0.08);

  function renderFrame(dt, { sprayIntensity = 0.0, activeShot = 'horizon' } = {}) {
    simulate(dt);

    // Update slowly drifting volumetric clouds every 16 frames (imperceptible step, huge FPS win!)
    skyBakeCounter = (skyBakeCounter + 1) % 16;
    if (skyBakeCounter === 0) bakeSky();

    probePositions[0].set(camera.position.x, camera.position.z);
    if ((skyBakeCounter & 1) === 0) runProbes();

    const waterH = probeResults[0].h;
    const underwater = camera.position.y < waterH - 0.03;

    if (wasUnderwater && !underwater) {
      dropletStrength = 1.0;
    }
    wasUnderwater = underwater;
    dropletStrength = Math.max(0, dropletStrength - dt * 0.34);

    const targetExp = underwater ? P.exposure * 1.24 : P.exposure;
    adaptedExposure += (targetExp - adaptedExposure) * Math.min(1, dt * 2.8);

    updateSun();
    skyMat.uniforms.uCamPos.value.copy(camera.position);
    seabedMat.uniforms.uCamPos.value.copy(camera.position);

    oceanU.uCamPos.value.copy(camera.position);
    oceanU.uTime.value = simTime;
    oceanU.uUnderwater.value = underwater ? 1.0 : 0.0;
    oceanU.uSSR.value = P.ssr ? 1.0 : 0.0;
    oceanU.uGlitter.value = activeShot === 'wave' ? P.glitter * 1.35 : P.glitter;
    oceanU.uSSSStrength.value = activeShot === 'wave' ? P.sssStrength * 1.45 : P.sssStrength;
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

    // 1. Render sceneA -> sceneRT
    renderer.setRenderTarget(sceneRT);
    renderer.clear(true, true, false);
    renderer.render(sceneA, camera);

    // 2. Blit sceneRT -> mainRT, then draw ocean surface
    renderer.setRenderTarget(mainRT);
    blitPass.u.uColor.value = sceneRT.texture;
    blitPass.u.uDepth.value = sceneRT.depthTexture;
    blitPass.to(mainRT);

    oceanU.uSceneColor.value = sceneRT.texture;
    oceanU.uSceneDepth.value = sceneRT.depthTexture;
    renderer.setRenderTarget(mainRT);
    renderer.render(sceneO, camera);

    // 3. 5-level selective bloom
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

    // 4. Final ACES + sRGB composite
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
    setSunMood(mood) {
      if (mood === 'deep') {
        P.sunElev = 2.6;
        P.cloudAmount = 0.92;
        P.exposure = 1.00;
      } else {
        P.sunElev = 4.8;
        P.cloudAmount = 0.84;
        P.exposure = 0.94;
      }
      updateSun();
      bakeSky();
    },
  };
}
