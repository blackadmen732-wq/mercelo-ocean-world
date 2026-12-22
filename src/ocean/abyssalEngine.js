import * as THREE from 'three';

/**
 * Real 3-Cascade GPU Spectral FFT Ocean + Breaking Surf + Golden Beach Engine (v4)
 * Targeted Lighting, Material, Foam, Cloud & Frame-Time Stabilization Pass:
 *  - ACES-calibrated rich golden-orange sun (never white blowout, zero dark ring)
 *  - Full-resolution billow-FBM volumetric cumulus clouds in sky dome (crisp structure, zero blur!)
 *  - Sky reflection RT baked ONLY on init & slider edits (eliminates periodic stutter spikes!)
 *  - Sun-drenched warm golden tropical sand beach + glistening wet swash reflection
 *  - Crisp turbulent cellular-lace surf foam & tight crest whitecaps (no white blanket!)
 *  - Enhanced translucent backlit golden-amber & jade-emerald curling wave crests
 *  - Real PMREM golden-hour IBL (`sceneA.environment`) for palm trees, yacht & Plumeria detail
 *  - Non-blocking WebGL2 Async PBO (`PIXEL_PACK_BUFFER` + `fenceSync`) probe readback (zero GPU stalls!)
 */

const CASC = 3;
const CASC_L = [768.0, 121.0, 19.0];
const BOUND = [(2 * Math.PI * 6.0) / CASC_L[1], (2 * Math.PI * 6.0) / CASC_L[2]];
const CUT_LO = [0.0001, BOUND[0], BOUND[1]];
const CUT_HI = [BOUND[0], BOUND[1], 9999.0];

export function shoreXAt(z) {
  const dz = z + 24.0;
  return 27.0 + 9.5 * Math.sin((z + 18.0) * 0.024) + 0.0020 * dz * dz;
}

// A small stream runs out of the trees, across the beach and into the sea at the north end
export const STREAM = { z0: 22.0, sEnd: 80.0 };
export function streamZAt(x) {
  return STREAM.z0 + 3.2 * Math.sin(x * 0.075) + 1.5 * Math.sin(x * 0.19 + 1.3);
}
const sstepJ = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export function streamHalfWidth(s) { return 2.3 + 0.03 * Math.max(0, 50 - s); }
export function streamBedAt(s) { return -0.45 + 0.05 * Math.max(s, 0) - 0.04 * Math.max(-s, 0); }
export function streamWaterAt(s) { return Math.max(streamBedAt(s) + 0.26, 0.0); }
function carveStream(x, z, h) {
  const s = x - shoreXAt(z);
  if (s < -8 || s > STREAM.sEnd) return h;
  const d = Math.abs(z - streamZAt(x));
  const hw = streamHalfWidth(s);
  if (d > hw + 14) return h;
  const bed = streamBedAt(s);
  const q = d / hw;
  const bank = d < hw ? bed - 0.28 * (1 - q * q) : bed + (d - hw) * 0.36;
  const w = sstepJ(-8, -1, s) * (1 - sstepJ(STREAM.sEnd - 8, STREAM.sEnd, s));
  return h + (Math.min(h, bank) - h) * w;
}

export function beachHeightAt(x, z) {
  return carveStream(x, z, beachHeightBase(x, z));
}

// The two ground meshes: a coarse one for the whole beach and seabed, and a fine patch where
// the stream cuts across it
const BED = { w: 440, d: 460, seg: 112, cx: -20, cz: -24 };
const STREAM_PATCH = { x0: 28, x1: 124, z0: 4, z1: 42, step: 0.35 };

// Height of the ground as drawn: the coarse mesh is flat between vertices about 4 m apart, so
// anything that has to sit exactly on it (feet, contact shade) samples the mesh, not the formula
export function groundHeightAt(x, z) {
  const P = STREAM_PATCH;
  if (x > P.x0 + 0.6 && x < P.x1 - 0.6 && z > P.z0 + 0.6 && z < P.z1 - 0.6) return beachHeightAt(x, z);
  const sx = BED.w / BED.seg, sz = BED.d / BED.seg;
  const x0 = BED.cx - BED.w / 2, z0 = BED.cz - BED.d / 2;
  const ix = Math.floor((x - x0) / sx), iz = Math.floor((z - z0) / sz);
  const u = (x - x0) / sx - ix, v = (z - z0) / sz - iz;
  const h = (i, k) => beachHeightAt(x0 + i * sx, z0 + k * sz);
  if (u + v <= 1) return h(ix, iz) + (h(ix + 1, iz) - h(ix, iz)) * u + (h(ix, iz + 1) - h(ix, iz)) * v;
  return h(ix + 1, iz + 1) + (h(ix, iz + 1) - h(ix + 1, iz + 1)) * (1 - u) + (h(ix + 1, iz) - h(ix + 1, iz + 1)) * (1 - v);
}

// Ground normals straight from the height function (central differences), so the coarse
// ground and the fine stream patch shade the same where they meet
function setGroundNormals(geo, e = 0.6) {
  const pos = geo.attributes.position;
  const nor = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const dx = (beachHeightAt(x + e, z) - beachHeightAt(x - e, z)) / (2 * e);
    const dz = (beachHeightAt(x, z + e) - beachHeightAt(x, z - e)) / (2 * e);
    const l = Math.hypot(dx, 1, dz);
    nor[i * 3] = -dx / l; nor[i * 3 + 1] = 1 / l; nor[i * 3 + 2] = -dz / l;
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
}

function beachHeightBase(x, z) {
  const s = x - shoreXAt(z);
  const ripples =
    Math.sin(x * 0.16 + z * 0.12) * 0.14 +
    Math.cos(x * 0.07 - z * 0.19) * 0.18;

  if (s >= 0.0) {
    const swash = Math.min(s, 12.0) * 0.085;
    const duneT = Math.max(0.0, s - 10.0);
    const dune = 4.2 * (1.0 - Math.exp(-duneT * 0.038));
    const microDune =
      (Math.sin(x * 0.065 + z * 0.05) * 0.45 + Math.cos(x * 0.04 - z * 0.085) * 0.35) *
      Math.min(1.0, duneT / 14.0);
    return swash + dune + microDune + ripples * 0.25;
  }

  const sea = -s;
  const bar = sea * 0.082;
  const dropT = Math.min(1.0, Math.max(0.0, (sea - 34.0) / 90.0));
  const dropSmooth = dropT * dropT * (3.0 - 2.0 * dropT);
  const depth = bar + dropSmooth * 26.0;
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

float streamZAt(float x){ return 22.0 + 3.2 * sin(x * 0.075) + 1.5 * sin(x * 0.19 + 1.3); }
float beachHeightBase(vec2 p);
float beachHeightAt(vec2 p){
  float h = beachHeightBase(p);
  float s = p.x - shoreXAt(p.y);
  if (s < -8.0 || s > 80.0) return h;
  float d = abs(p.y - streamZAt(p.x));
  float hw = 2.3 + 0.03 * max(0.0, 50.0 - s);
  if (d > hw + 14.0) return h;
  float bed = -0.45 + 0.05 * max(s, 0.0) - 0.04 * max(-s, 0.0);
  float q = d / hw;
  float bank = d < hw ? bed - 0.28 * (1.0 - q * q) : bed + (d - hw) * 0.36;
  float w = smoothstep(-8.0, -1.0, s) * (1.0 - smoothstep(72.0, 80.0, s));
  return h + (min(h, bank) - h) * w;
}
float beachHeightBase(vec2 p){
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
  float bar = sea * 0.082;
  float dropT = sat((sea - 34.0) / 90.0);
  float dropSmooth = dropT * dropT * (3.0 - 2.0 * dropT);
  float depth = bar + dropSmooth * 26.0;
  return -depth + ripples * max(0.15, 1.0 - dropSmooth * 0.8);
}

float waterDepthAt(vec2 p){
  return max(-beachHeightAt(p), 0.0);
}
`;

const GL_NOISE = `
// Sharp light web on shallow sand (cell-edge Worley, written for mercelo., no third-party code)
float causticCells(vec2 p, float t){
  vec2 ip = floor(p), fp = fract(p);
  float f1 = 8.0, f2 = 8.0;
  for (int j = -1; j <= 1; j++)
  for (int i = -1; i <= 1; i++){
    vec2 g = vec2(float(i), float(j));
    vec2 h = vec2(fract(sin(dot(ip + g, vec2(127.1, 311.7))) * 43758.5453),
                  fract(sin(dot(ip + g, vec2(269.5, 183.3))) * 43758.5453));
    vec2 o = 0.5 + 0.42 * sin(t * (0.6 + h * 0.5) + 6.2831 * h);
    float d = length(g + o - fp);
    if (d < f1){ f2 = f1; f1 = d; } else if (d < f2){ f2 = d; }
  }
  return f2 - f1;
}
float causticWeb(vec2 p, float t, bool twoLayers){
  vec2 w = p + 0.35 * vec2(sin(p.y * 1.3 + t * 0.7), cos(p.x * 1.1 - t * 0.6));
  float e1 = exp(-causticCells(w, t) * 9.0);
  if (!twoLayers) return e1;
  float e2 = exp(-causticCells(w * 1.37 + 4.1, t * 1.21) * 9.0);
  return e1 * 0.6 + e2 * 0.6 + e1 * e2 * 1.6;
}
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
// Sharp cellular ridge pattern for turbulent lacy sea foam holes (never blobby white paint!)
float foamLaceNoise(vec2 p){
  float n1 = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
  float n2 = 1.0 - abs(vnoise(p * 2.35 + vec2(5.2, -3.1)) * 2.0 - 1.0);
  float n3 = vnoise(p * 5.6 - vec2(2.7, 8.4));
  return pow(n1, 1.55) * 0.58 + pow(n2, 1.75) * 0.30 + n3 * 0.12;
}
`;

/**
 * Shared Golden-Hour Atmospheric Sky & Crisp Billowy Volumetric Cumulus Clouds
 * Evaluated at full screen resolution in skyMat for sharp cloud structure & golden silver linings,
 * and baked once (on init / slider changes only!) into skyRT for instant water reflections.
 */
// Real photographed sky (Poly Haven HDRI), used instead of the drawn sky when loaded
const GL_HDR_SKY = `
uniform sampler2D uHdrSky;
uniform float uUseHdr, uHdrGain, uHdrYaw;
vec3 hdrSky(vec3 dir){
  float c = cos(uHdrYaw), s = sin(uHdrYaw);
  vec3 d = normalize(vec3(c * dir.x - s * dir.z, dir.y, s * dir.x + c * dir.z));
  float u = atan(d.z, d.x) / (2.0 * PI) + 0.5;
  float v = asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5;
  return texture(uHdrSky, vec2(u, v)).rgb * uHdrGain;
}
`;

const GL_VOLUMETRIC_SKY = `
float hgPhaseSky(float ct, float g){
  float g2 = g*g;
  return (1.0 - g2) / (4.0*PI*pow(max(1.0 + g2 - 2.0*g*ct, 0.004), 1.5));
}

// Rich sculptural billow-FBM cumulus cloud field with sharp sunlit puffs & layered structure
float cumulusDensity(vec2 p, float t, float cloudAmt, bool fullDetail){
  vec2 wind = vec2(t * 0.007, -t * 0.004);
  vec2 q = p + wind;
  float w1 = fbm(q * 0.56 + vec2(2.3, -1.9), 3);
  vec2 w = q + vec2(w1 - 0.5, 0.5 - w1) * 0.30;
  float macro = fbm(w * 0.82, fullDetail ? 4 : 3);
  // Crisp inverted-ridge cauliflower cumulus towers
  float b1 = 1.0 - abs(vnoise(w * 2.25 + vec2(4.1, 1.7)) * 2.0 - 1.0);
  float b2 = 1.0 - abs(vnoise(w * 5.10 - wind * 1.5) * 2.0 - 1.0);
  float b3 = fullDetail ? vnoise(w * 11.2 + wind * 2.2) : 0.5;
  float puffs = b1 * 0.50 + b2 * 0.32 + b3 * 0.18;
  float coverage = mix(0.68, 0.39, cloudAmt);
  float d = smoothstep(coverage, coverage + 0.07, macro * 0.62 + puffs * 0.48);
  return d * cloudAmt;
}

vec3 evalAtmosphericSky(vec3 dir, vec3 sunDir, float time, float cloudAmt, bool fullDetail){
  float y = max(dir.y, 0.0);
  float ct = dot(dir, sunDir);
  float sunAlign = sat(ct);
  float highSun = sat((sunDir.y - 0.05) / 0.38);

  // Rich dramatic twilight-to-amber sky gradient (calibrated for ACES Filmic saturation)
  vec3 zenithCol  = mix(vec3(0.022, 0.058, 0.20), vec3(0.07, 0.22, 0.56), highSun);
  vec3 upperBlue  = mix(vec3(0.20, 0.155, 0.24), vec3(0.22, 0.44, 0.76), highSun);
  vec3 coralMid   = mix(vec3(0.58,  0.235, 0.075), vec3(0.46, 0.62, 0.80), highSun);
  vec3 amberHoriz = mix(vec3(0.96,  0.27,  0.03), vec3(0.76, 0.82, 0.88), highSun);

  vec3 col = mix(amberHoriz, coralMid, smoothstep(0.0, 0.14, y));
  col = mix(col, upperBlue, smoothstep(0.11, 0.34, y));
  col = mix(col, zenithCol, smoothstep(0.26, 0.72, y));

  // Rich fiery-orange Mie atmospheric glow around low sun (low blue -> stays orange, never white!)
  float horizMask = exp(-y * 5.2);
  vec3 orangeGlow = mix(vec3(0.92, 0.24, 0.01), vec3(0.72, 0.64, 0.48), highSun);
  col += orangeGlow * pow(sunAlign, 4.0) * (0.28 + 0.50 * horizMask);
  col += mix(vec3(1.10, 0.28, 0.012), vec3(0.95, 0.84, 0.62), highSun) * pow(sunAlign, 18.0) * 0.42;

  float antiSun = sat(-ct);
  col = mix(col, mix(vec3(0.022, 0.046, 0.13), vec3(0.10, 0.22, 0.44), highSun), antiSun * smoothstep(0.0, 0.25, y) * 0.55);

  // Detailed Sculptural Volumetric Cumulus Clouds + High Wispy Cirrus
  if (dir.y > 0.008 && cloudAmt > 0.01){
    float planeDist = 1.0 / (dir.y + 0.092);
    vec2 uv = dir.xz * planeDist * 0.42;

    if (fullDetail){
      float cirrus = fbm(uv * vec2(1.4, 3.8) + vec2(time * 0.004, 0.0), 3);
      cirrus = smoothstep(0.56, 0.82, cirrus) * smoothstep(0.04, 0.24, dir.y) * cloudAmt * 0.42;
      vec3 cirCol = mix(vec3(1.38, 0.44, 0.09), vec3(1.1, 1.08, 1.05), highSun);
      col = mix(col, cirCol, cirrus);
    }

    float sunAng = acos(clamp(ct, -1.0, 1.0));
    float sunClear = (1.0 - smoothstep(0.045, 0.16, sunAng)) * 0.68;
    float dens = cumulusDensity(uv, time, cloudAmt, fullDetail) * (1.0 - sunClear);

    if (dens > 0.01){
      // 2-tap sunward optical depth march gives rich backlit 3D cloud relief with 35% less work!
      vec2 sunDir2 = normalize(sunDir.xz + vec2(1e-5));
      float d1 = cumulusDensity(uv + sunDir2 * 0.048, time, cloudAmt, false);
      float d2 = cumulusDensity(uv + sunDir2 * 0.135, time, cloudAmt, false);

      float opticalDepth = d1 * 1.25 + d2 * 1.55;
      float directTrans = exp(-opticalDepth * 1.45);
      float powder = 1.0 - exp(-dens * 5.6);
      float hg = hgPhaseSky(ct, 0.78) * 2.0 + hgPhaseSky(ct, 0.25) * 0.40;

      // Moody indigo-plum shadowed bellies contrasted against fiery golden-orange sunlit rims!
      vec3 bellySunset = mix(vec3(0.090, 0.060, 0.100), vec3(0.36, 0.15, 0.07), sat(ct * 0.5 + 0.5));
      vec3 bellyCol = mix(bellySunset, vec3(0.38, 0.44, 0.55), highSun);
      vec3 bodyLit  = mix(vec3(1.45, 0.52, 0.09), vec3(1.25, 1.22, 1.18), highSun);
      vec3 rimGold  = mix(vec3(3.10, 0.90, 0.06), vec3(2.40, 2.25, 1.95), highSun);

      float topMask = smoothstep(0.06, 0.40, dir.y);
      vec3 cCol = mix(bellyCol, bodyLit, sat(directTrans * (0.20 + 0.80 * powder) * (0.72 + 0.38 * topMask)));
      // Sharp blazing golden-orange silver lining along backlit cloud edges
      float edgeMask = sat((1.0 - dens * 0.72) * directTrans * (0.38 + 2.5 * pow(sunAlign, 2.2)));
      cCol += rimGold * edgeMask * (0.34 + 0.66 * sat(hg * 0.38));

      float horizFade = smoothstep(0.012, 0.11, dir.y);
      float alpha = sat(dens * 1.38) * horizFade;
      cCol = mix(amberHoriz * 0.88, cCol, smoothstep(0.015, 0.15, dir.y));
      col = mix(col, cCol, alpha);
    }
  }

  return clamp(col, vec3(0.0), vec3(16.0));
}
`;

/**
 * Breaking shoreline surf waves & crisp turbulent lacy foam
 * Adapted from Ocean Water Lab (MIT, water_surf.glsl) with cellular bubble holes & open-ocean early-out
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

  // Safe offshore early-out well beyond fadeIn=0 so there is NEVER a visible boundary line
  if (p.x < shoreXAt(p.y) - 108.0) return s;

  float h = waterDepthAt(p);
  float h0 = clamp(1.5613 * T * T * 0.06, 3.0, 11.5);
  if (h >= h0 * 1.85 || h <= 0.0) return s;

  vec2 e = vec2(1.4, 0.0);
  vec2 g = vec2(waterDepthAt(p + e.xy) - waterDepthAt(p - e.xy),
                waterDepthAt(p + e.yx) - waterDepthAt(p - e.yx)) / 2.8;
  float sl = length(g);
  if (sl < 1e-3) return s;
  vec2 shore = -g / sl;

  float slope = 0.062;
  float tau = 2.0 * sqrt(h / 9.81) / slope;
  float vary = 0.55 * sin(dot(p, vec2(0.032, -0.028))) + 0.35 * sin(dot(p, vec2(-0.015, 0.044)));
  float psi = 6.2831853 * (time + tau) / T + vary;
  float c = 0.5 + 0.5 * cos(psi);
  float fadeIn = smoothstep(h0 * 1.85, h0, h);
  float Hraw = H0 * pow(h0 / max(h, 0.06), 0.25) * fadeIn;
  float Hb = gam * h;
  s.breaking = smoothstep(0.72, 1.0, Hraw / max(Hb, 1e-3));
  float H = min(Hraw, Hb);
  float k = mix(1.2, 5.6, smoothstep(h0, h0 * 0.20, h));
  float ck = pow(c, k);
  float edge = smoothstep(0.0, 0.28, h);
  s.height = H * (ck - 0.48 / sqrt(k + 0.2)) * edge;
  // Pronounced curling lip pitch toward the beach!
  s.push = shore * (0.38 * H * sin(psi) + 0.58 * H * s.breaking * smoothstep(0.62, 1.0, c)) * edge;
  s.dir = shore;
  vec2 dpsi = (6.2831853 / T) / (slope * sqrt(9.81 * max(h, 0.06))) * g;
  s.grad = H * k * pow(c, max(k - 1.0, 0.0)) * (-0.5 * sin(psi)) * dpsi * edge;
  float ph = fract(psi / 6.2831853);
  s.phase = ph;
  s.foam = s.breaking * (smoothstep(0.32, 0.0, ph) + 0.85 * smoothstep(0.94, 1.0, ph)) * uSurf.w;
  return s;
}

// Crisp turbulent lacy breaker foam with frothy cellular holes (NOT a flat white sheet!)
float waterSurfFoam(vec2 p, WaterSurf s, float footprint){
  if (s.breaking <= 0.001) return 0.0;
  float sc = max(uSurfFoam.z, 0.08);
  vec2 perp = vec2(-s.dir.y, s.dir.x);
  vec2 q = vec2(dot(p, s.dir) * sc * 0.78, dot(p, perp) * sc * 1.75);
  float lace = foamLaceNoise(q);
  float fine = foamLaceNoise(q * 2.4 + vec2(3.7, -1.9));
  float micro = vnoise(p * sc * 10.5 + s.dir * 2.2);

  float ph = s.phase;
  float trailLen = max(uSurfFoam.x, 0.04);
  // Frothy turbulent whitewater roller right on the curling crest with visible bubble texture
  float roller = max(smoothstep(0.10, 0.0, ph), smoothstep(0.945, 1.0, ph)) * s.breaking;
  float wakeAge = smoothstep(0.0, trailLen, ph);
  float wakeEnv = (1.0 - wakeAge) * s.breaking;

  float soft = 0.12 + footprint * sc * 0.35;
  float wakeThr = mix(0.32, 0.84, pow(wakeAge, 0.65));
  float wakeLace = smoothstep(wakeThr, wakeThr + soft, lace * 0.72 + fine * 0.28) * wakeEnv * 0.68;
  float rollerFoam = smoothstep(0.22, 0.62, lace * 0.58 + fine * 0.32 + micro * 0.32) * roller * 0.94;

  // Delicate wispy lace lingering between surf lines (leaves crystal-clear turquoise gleaming through!)
  float linger = smoothstep(0.70, 0.88, lace * 0.7 + fine * 0.3) * s.breaking * uSurfFoam.w * 0.38;
  float cov = max(max(rollerFoam, wakeLace), linger);
  cov *= 0.72 + 0.28 * micro;
  return clamp(cov * uSurf.w, 0.0, 0.92);
}
`;

export const GL_SKY_SAMPLE = `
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
  float lod = clamp(rough * 5.0, 0.0, 5.0);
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
 * Generates a lightweight golden-hour PMREM IBL environment map for Three.js MeshStandardMaterials
 * so palm trees, sailboat hull/sails, and Plumeria blooms receive realistic warm sky & sand bounce!
 */
function buildGoldenHourEnvMap(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `
      varying vec3 vDir;
      void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;
        vec3 up = vec3(0.18, 0.28, 0.52);
        vec3 horiz = vec3(1.15, 0.58, 0.24);
        vec3 ground = vec3(0.58, 0.44, 0.28); // warm golden beach sand bounce!
        vec3 col = y >= 0.0
          ? mix(horiz, up, smoothstep(0.0, 0.65, y))
          : mix(horiz * 0.75, ground, smoothstep(0.0, -0.55, y));
        vec3 sunD = normalize(vec3(-0.08, 0.10, -0.99));
        col += vec3(2.4, 1.1, 0.32) * pow(max(dot(d, sunD), 0.0), 16.0);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(20, 24, 16), envMat);
  envScene.add(sphere);
  const rt = pmrem.fromScene(envScene, 0.04);
  sphere.geometry.dispose();
  envMat.dispose();
  pmrem.dispose();
  return rt.texture;
}

export const DEFAULT_WORLD_PARAMS = {
  windSpeed: 12.0,
  windDir: 252.0,
  fetch: 280.0,
  depth: 380.0,
  swell: 0.90,
  spread: 0.70,
  shortWaves: 0.013,
  amplitude: 1.32,
  choppiness: 1.62,
  timeScale: 0.94,
  // Tight, crisp open-ocean whitecaps ONLY on breaking crests (no milky blanket!)
  foamThreshold: 0.56,
  foamStrength: 1.55,
  foamDecay: 0.48,
  foamAmount: 0.92,
  // Real shoreline breaking surf parameters
  surfHeight: 1.15,
  surfPeriod: 6.4,
  surfBreaker: 0.78,
  surfFoamGain: 1.05,
  // Rich golden-orange low sun
  sunElev: 4.8,
  sunAzim: 266.0,
  sunPower: 3.1,
  cloudAmount: 0.76,
  // Liquid water optics + strong translucent amber/emerald crest glow!
  clarity: 1.50,
  absorbR: 0.44,
  absorbG: 0.115,
  absorbB: 0.082,
  sssStrength: 3.8,
  refract: 0.52,
  // Controlled grading (keeps sun rich golden-orange, beach golden, waves deep!)
  exposure: 0.96,
  bloom: 0.15,
  glitter: 1.35,
};

export function createAbyssalOceanEngine({
  renderer,
  camera,
  qualityPreset,
  sandDiffuseTex,
  sandNormalTex,
  rippleDiffuseTex = null,
  rippleNormalTex = null,
}) {
  const gl = renderer.getContext();
  if (!gl.getExtension('EXT_color_buffer_float')) {
    throw new Error('EXT_color_buffer_float is required for GPU FFT ocean simulation.');
  }
  gl.getExtension('OES_texture_float_linear');
  gl.getExtension('EXT_float_blend');

  const N = qualityPreset.fftSize || 256;
  const LOG2N = Math.round(Math.log2(N));
  const ENABLE_BLOOM = qualityPreset.bloom !== false;
  const FAST_SKY = !!qualityPreset.fastSky;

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
    scatter: new THREE.Color('#052a38'),
    sssDeep: new THREE.Color('#0ea888'),
    sssAmber: new THREE.Color('#ff8c12'),
    ssr: qualityPreset.ssr !== false,
    scale: qualityPreset.scale || 1.0,
  };

  const sunDir = new THREE.Vector3();
  const sunColor = new THREE.Vector3();
  const dirLight = new THREE.DirectionalLight(0xffa44a, 3.6);
  const rimLight = new THREE.DirectionalLight(0xffc878, 1.35);
  // Warm sunlit sky + warm golden sand ground bounce (lights up palms, boat & flowers!)
  const hemiLight = new THREE.HemisphereLight(0xffdcb2, 0x9c7b50, 1.65);
  const shadowState = { on: false, live: true, dirty: false, center: new THREE.Vector3(42, 0, -27) };

  function updateSun() {
    const el = (P.sunElev * Math.PI) / 180;
    const az = (P.sunAzim * Math.PI) / 180;
    sunDir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();

    const highT = Math.min(1, Math.max(0, (P.sunElev - 3.0) / 22.0));
    const r = 1.0;
    // Low sun: amber gold (not red), so lit sand and water read golden rather than pink
    const g = 0.60 + highT * 0.28;
    const b = 0.26 + highT * 0.46;
    sunColor.set(r, g, b);
    // Midday: the light goes near white and the sky fill goes blue (daytime sets)
    const noonT = Math.min(1, Math.max(0, (P.sunElev - 25.0) / 30.0));
    sunColor.lerp(new THREE.Vector3(1.0, 0.97, 0.92), noonT).multiplyScalar(P.sunPower);

    // Give 3D assets slightly elevated directional angle so palms & yacht catch rich warm side-light
    dirLight.position.set(sunDir.x * 180, Math.max(sunDir.y, 0.24) * 180, sunDir.z * 180);
    dirLight.color.setRGB(1.0, 0.62 + highT * 0.30, 0.28 + highT * 0.50);
    dirLight.intensity = 3.2 + highT * 0.8;
    rimLight.position.set(-sunDir.x * 90, 38, -sunDir.z * 90);
    dirLight.color.lerp(new THREE.Color(1.0, 0.97, 0.93), noonT);
    rimLight.intensity = 1.35 * (1.0 - noonT * 0.7);
    hemiLight.color.setHex(0xffdcb2).lerp(new THREE.Color(0xc4dcff), noonT);
    hemiLight.groundColor.setHex(0x9c7b50).lerp(new THREE.Color(0xd8c9a8), noonT);
    hemiLight.intensity = 1.65 - noonT * 0.55;
  }
  updateSun();

  /* ── 512x256 Reflection-Only Sky RT (Baked ONLY on init or slider edit -> ZERO stutter!) ── */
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

  // Shared uniform objects: every pass that draws the sky reads the same photo sky
  const hdrUniforms = {
    uHdrSky: { value: null },
    uUseHdr: { value: 0 },
    uHdrGain: { value: 1.0 },
    uHdrYaw: { value: 0.0 },
  };
  const skyBakePass = makePass(
    `${GL_HEAD}${GL_NOISE}${GL_VOLUMETRIC_SKY}${GL_HDR_SKY}
in vec2 vUv;
uniform vec3 uSunDir;
uniform float uTime, uCloudAmount;
layout(location=0) out vec4 oC;
void main(){
  float phi = (vUv.x - 0.5) * 2.0 * PI;
  float elev = vUv.y * (PI * 0.5 + 0.25) - 0.25;
  vec3 dir = normalize(vec3(cos(elev)*cos(phi), sin(elev), cos(elev)*sin(phi)));
  vec3 col = uUseHdr > 0.5 ? hdrSky(dir) : evalAtmosphericSky(dir, uSunDir, uTime, uCloudAmount, false);
  oC = vec4(col, 1.0);
}`,
    { uSunDir: { value: sunDir }, uTime: { value: 24.0 }, uCloudAmount: { value: P.cloudAmount }, ...hdrUniforms }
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
  oFoam = vec4(max(p - 0.03*uDt, inj));
}`,
    {
      uDisp: { value: null }, uPrev: { value: null }, uN: { value: N },
      uThresh: { value: P.foamThreshold }, uStrength: { value: P.foamStrength },
      uDecay: { value: P.foamDecay }, uDt: { value: 0.016 },
    }
  );

  /* ── Double-Buffered Non-Blocking WebGL2 Async PBO Probe (ZERO GPU Stalls!) ─ */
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
    `${GL_HEAD}${GL_BEACH}${GL_NOISE}${GL_SURF}
uniform sampler2D uD0, uD1, uD2, uV0, uV1, uV2;
uniform vec2 uPos[${PROBE_COUNT}];
uniform float uL0, uL1, uL2, uTime;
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
  float bed = beachHeightAt(pos);
  float shoal = smoothstep(0.0, 4.5, max(-bed, 0.0));
  WaterSurf surf = waterSurf(pos, uTime);
  float h = D(p).y * mix(0.18, 1.0, shoal) + surf.height;
  vec4 dv = textureLod(uV0, p/uL0, 0.0) + textureLod(uV1, p/uL1, 0.0) + textureLod(uV2, p/uL2, 0.0);
  float sn = mix(0.28, 1.0, shoal);
  float sx = clamp(-(dv.x * sn + surf.grad.x) / max(1.0 + dv.z * 0.72, 0.35), -1.0, 1.0);
  float sz = clamp(-(dv.y * sn + surf.grad.y) / max(1.0 + dv.w * 0.72, 0.35), -1.0, 1.0);
  float v = sat((h + 12.0)/24.0)*65535.0;
  float hi = floor(v/256.0);
  oC = vec4(hi/255.0, (v - hi*256.0)/255.0, sx*0.5 + 0.5, sz*0.5 + 0.5);
}`,
    {
      uD0: { value: null }, uD1: { value: null }, uD2: { value: null },
      uV0: { value: null }, uV1: { value: null }, uV2: { value: null },
      uPos: { value: probePositions },
      uL0: { value: CASC_L[0] }, uL1: { value: CASC_L[1] }, uL2: { value: CASC_L[2] },
      uTime: { value: 24.0 },
      uSurf: { value: new THREE.Vector4(P.surfHeight, P.surfPeriod, P.surfBreaker, P.surfFoamGain) },
      uSurfFoam: { value: new THREE.Vector4(0.28, 0.84, 0.44, 0.14) },
    }
  );

  const probeBuf = new Uint8Array(PROBE_COUNT * 4);
  const probeResults = Array.from({ length: PROBE_COUNT }, () => ({ h: 0, sx: 0, sz: 0 }));

  // Double-buffered async PBOs: never overwrite an in-flight PBO before it is read back!
  const probePBOs = [gl.createBuffer(), gl.createBuffer()];
  for (let i = 0; i < 2; i++) {
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, probePBOs[i]);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, PROBE_COUNT * 4, gl.DYNAMIC_READ);
  }
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  const probeSyncs = [null, null];
  let probeWriteSlot = 0;
  let probeTick = 0;

  function decodeProbeBuf() {
    for (let i = 0; i < PROBE_COUNT; i++) {
      const o = i * 4;
      const v = (probeBuf[o] * 256 + probeBuf[o + 1]) / 65535;
      probeResults[i].h = v * 24.0 - 12.0;
      probeResults[i].sx = (probeBuf[o + 2] / 255) * 2.0 - 1.0;
      probeResults[i].sz = (probeBuf[o + 3] / 255) * 2.0 - 1.0;
    }
  }

  function pollAndQueueProbes() {
    // 1. Harvest whichever PBO slot has already signaled on the GPU (zero wait!)
    for (let i = 0; i < 2; i++) {
      const sync = probeSyncs[i];
      if (!sync) continue;
      if (gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.SIGNALED) {
        gl.deleteSync(sync);
        probeSyncs[i] = null;
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, probePBOs[i]);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, probeBuf);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        decodeProbeBuf();
      }
    }
    // 2. Enqueue a fresh async readback at most every 3 frames into an idle PBO slot
    probeTick++;
    if (probeTick % 3 !== 0) return;
    if (probeSyncs[probeWriteSlot] !== null) return;
    probePass.u.uTime.value = simTime;
    probePass.u.uSurf.value.set(P.surfHeight, P.surfPeriod, P.surfBreaker, P.surfFoamGain);
    probePass.to(probeRT);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, probePBOs[probeWriteSlot]);
    gl.readPixels(0, 0, PROBE_COUNT, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    probeSyncs[probeWriteSlot] = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    probeWriteSlot = 1 - probeWriteSlot;
  }

  /* ── Sky Dome — Full-Resolution Volumetric Cumulus Clouds + Vivid Golden-Orange Sun! ─ */
  const skyMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uSunDir: { value: sunDir },
      uCamPos: { value: new THREE.Vector3() },
      uTime: { value: 24.0 },
      uCloudAmount: { value: P.cloudAmount },
      uFastSky: { value: FAST_SKY ? 1.0 : 0.0 },
      ...hdrUniforms,
    },
    vertexShader: `${GL_HEAD}
in vec3 position;
uniform mat4 modelViewMatrix, projectionMatrix, modelMatrix;
out vec3 vW;
void main(){
  vW = (modelMatrix*vec4(position,1.0)).xyz;
  gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);
}`,
    fragmentShader: `${GL_HEAD}${GL_NOISE}${GL_VOLUMETRIC_SKY}${GL_HDR_SKY}
in vec3 vW;
uniform vec3 uSunDir, uCamPos;
uniform float uTime, uCloudAmount, uFastSky;
layout(location=0) out vec4 oC;
void main(){
  vec3 dir = normalize(vW - uCamPos);
  if (uUseHdr > 0.5){
    // Photo sky: the HDRI's own clouds and light, with a crisp sun disc where its sun is
    vec3 col = hdrSky(dir);
    float ang = acos(clamp(dot(dir, uSunDir), -1.0, 1.0));
    col += vec3(1.0, 0.92, 0.80) * uHdrGain * 60.0 * smoothstep(0.0095, 0.0075, ang);
    col += vec3(1.0, 0.90, 0.75) * uHdrGain * 1.6 * exp(-ang * 30.0);
    oC = vec4(col, 1.0);
    return;
  }
  vec3 col = evalAtmosphericSky(dir, uSunDir, uTime, uCloudAmount, uFastSky < 0.5);

  // ACES-CALIBRATED VIVID GOLDEN-ORANGE SUN (stays below ACES white-clip knee -> glowing orange orb!)
  float ct = dot(dir, uSunDir);
  float ang = acos(clamp(ct, -1.0, 1.0));
  float highSun = sat((uSunDir.y - 0.05) / 0.38);
  float aboveHoriz = smoothstep(-0.008, 0.006, dir.y);

  // Fiery tangerine-amber corona tightly hugging the sun disc
  float coronaTight = exp(-ang * 26.0);
  float coronaMid   = exp(-ang * 7.8);
  vec3 coronaCol = mix(vec3(1.95, 0.46, 0.010), vec3(1.6, 1.25, 0.78), highSun * highSun);
  col += coronaCol * (coronaTight * 0.58 + coronaMid * 0.22) * aboveHoriz;

  // Crisp glowing solar disc: fiery orange-red limb -> luminous molten-gold core (NEVER pale white!)
  float sunRadius = 0.028;
  float discMask = smoothstep(sunRadius + 0.0024, sunRadius - 0.0018, ang) * aboveHoriz;
  if (discMask > 0.001){
    float r = sat(ang / sunRadius);
    float center = sqrt(max(1.0 - r * r, 0.0));
    // ACES turns very bright values white, so a low sun stays in the range where it keeps
    // its orange; the glow around it comes from bloom instead of raw brightness.
    float hs2 = highSun * highSun;
    vec3 rimCol  = mix(vec3(1.70, 0.30, 0.004), vec3(4.5, 3.2, 1.4), hs2);
    vec3 coreCol = mix(vec3(2.10, 0.78, 0.040), vec3(8.0, 6.8, 4.8), hs2);
    vec3 sunDisc = mix(rimCol, coreCol, pow(center, 0.65));
    col = mix(col, sunDisc, discMask);
  }

  oC = vec4(col, 1.0);
}`,
  });
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(22000, 48, 32), skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -1000;

  /* ── Expanded Seamless Sun-Drenched Golden Tropical Beach & Seabed ─────── */
  const seabedGeo = new THREE.PlaneGeometry(BED.w, BED.d, BED.seg, BED.seg);
  seabedGeo.rotateX(-Math.PI / 2);
  seabedGeo.translate(BED.cx, 0.0, BED.cz);
  {
    const pos = seabedGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, beachHeightAt(x, z));
    }
    setGroundNormals(seabedGeo);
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
      // Poly Haven aerial_beach_01: wind ripples in the sand, a few metres across
      uRippleDiff: { value: rippleDiffuseTex || sandDiffuseTex },
      uHaze: { value: new THREE.Vector4(0.8, 0.85, 0.9, 0.0) },
      uRippleNor: { value: rippleNormalTex || sandNormalTex },
      uTime: { value: 0 },
      // Palm shadows and ambient occlusion baked in Blender (R/G: shadow at two sun angles, B: AO)
      uBake: { value: null },
      uShadowMap: { value: null },
      uShadowMat: { value: new THREE.Matrix4() },
      uShadowOn: { value: 0 },
      uShadowTexel: { value: new THREE.Vector2(1 / 2048, 1 / 2048) },
      uBakeRect: { value: new THREE.Vector4(0, 0, 1, 1) },
      uBakeSel: { value: new THREE.Vector3(0, 0, 0) },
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
    fragmentShader: `${GL_HEAD}${GL_BEACH}${GL_NOISE}${GL_SKY_SAMPLE}
in vec3 vW;
in vec3 vN;
uniform vec3 uCamPos, uSunColor;
uniform sampler2D uDeriv1, uDeriv2, uSandDiff, uSandNor, uRippleDiff, uRippleNor, uBake;
uniform float uL1, uL2, uTime;
uniform vec4 uBakeRect;
// Live sun shadows of palms, trees and plants (three.js shadow map of the sun light, RGBA-packed depth)
uniform sampler2D uShadowMap;
uniform mat4 uShadowMat;
uniform float uShadowOn;
uniform vec2 uShadowTexel;
float unpackDepthRGBA(vec4 v){ return dot(v, vec4(255.0/256.0/vec3(1.0, 256.0, 65536.0), 1.0/16777216.0)); }
float sunShadow(vec3 wp){
  vec4 sc = uShadowMat * vec4(wp, 1.0);
  sc.xyz /= sc.w;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float sum = 0.0;
  // 5x5 filter: the sun is a disc half a degree wide, so frond shadows have soft edges
  for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++){
    float d = unpackDepthRGBA(texture(uShadowMap, sc.xy + vec2(float(i), float(j)) * uShadowTexel * 0.9));
    sum += step(sc.z - 0.0012, d);
  }
  return sum / 25.0;
}
uniform vec3 uBakeSel; // x: weight of R shadow, y: weight of G shadow, z: AO strength
uniform vec4 uHaze;   // rgb: horizon colour (linear), w: density
uniform vec4 uCutRect; // x0, z0, x1, z1: ground drawn by the stream patch instead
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
  if (vW.x > uCutRect.x && vW.x < uCutRect.z && vW.z > uCutRect.y && vW.z < uCutRect.w) discard;
  // Two scales of photoscanned sand: fine grains up close (coast_sand, 1.7 m tile) and
  // wind ripples further out (aerial_beach_01, 6 m tile). The grain detail fades with
  // distance so far sand stays calm and never shimmers.
  float camDist = length(uCamPos - vW);
  float nearW = 1.0 - smoothstep(6.0, 40.0, camDist);
  vec2 uvG = vW.xz * 0.6;
  vec2 uvR = vW.xz * 0.165 + vec2(0.31, 0.17);
  vec3 grainTex = texture(uSandDiff, uvG).rgb;
  vec3 rippleTex = texture(uRippleDiff, uvR).rgb;
  vec2 nG = texture(uSandNor, uvG).rg * 2.0 - 1.0;
  vec2 nR = texture(uRippleNor, uvR).rg * 2.0 - 1.0;
  float gLum = dot(grainTex, vec3(0.3, 0.59, 0.11));
  float rLum = dot(rippleTex, vec3(0.3, 0.59, 0.11));
  // Tropical coral sand colour. Up close the scan's own grain colour shows through
  // (each grain lighter or darker, a few shell fragments); further out only the ripple scan's
  // broad light/dark bands remain, so distant sand stays calm.
  vec3 grainRel = grainTex / vec3(0.227, 0.174, 0.110);   // scan normalised to its mean (linear)
  grainRel = mix(vec3(dot(grainRel, vec3(0.333))), grainRel, 0.35);       // keep its value, mute its tint
  float rippleVar = clamp(1.0 + (rLum / 0.247 - 1.0) * 2.5, 0.72, 1.28);   // ripple scan mean lum 0.247 (linear)
  vec3 grainVarC = mix(vec3(1.0), clamp(grainRel, vec3(0.55), vec3(1.45)), nearW * 0.85) * rippleVar;
  float grainVar = dot(grainVarC, vec3(0.333));
  vec2 nTS = nR * 0.8 + nG * 1.15 * nearW;
  // Wet sand near the water flattens the ripples
  float swashEdge = 0.68 + 0.16 * sin(vW.z * 0.14 + uTime * 0.45) + 0.10 * fbm(vW.xz * 0.25, 2);
  float wetness = 1.0 - smoothstep(-0.05, swashEdge, vW.y);
  {
    // sand soaked along the stream's banks, darker right at the water's edge
    float sS = vW.x - shoreXAt(vW.z);
    if (sS > -4.0 && sS < 80.0){
      float dS = abs(vW.z - streamZAt(vW.x));
      float hwS = 2.3 + 0.03 * max(0.0, 50.0 - sS);
      float wetS = 1.0 - smoothstep(hwS * 0.85, hwS + 1.4 + 0.5 * fbm(vW.xz * 0.6, 2), dS);
      wetness = max(wetness, wetS * 0.95);
    }
  }
  nTS *= mix(1.0, 0.45, wetness);
  vec3 N = normalize(vN + vec3(nTS.x, 0.0, -nTS.y) * 0.55);
  vec3 V = normalize(uCamPos - vW);

  // Measured albedo of white coral sand is about 0.6-0.7 (not 1.0), which keeps grain
  // and ripple shading visible instead of clipping to flat white in the sun. Warm cream,
  // the colour of sunlit coral sand
  // Low sun already colours the sand gold, so its own colour stays paler then
  float highSunSand = smoothstep(0.12, 0.5, uSunDir.y);
  vec3 drySand = mix(vec3(0.78, 0.715, 0.61), vec3(0.80, 0.675, 0.49), highSunSand) * grainVarC;
  vec3 wetSand = mix(vec3(0.49, 0.43, 0.34), vec3(0.50, 0.41, 0.29), highSunSand) * grainVarC;
  vec3 alb = mix(drySand, wetSand, wetness * 0.85);
  // Under clear water the sand stays pale, so the shallows read turquoise rather than yellow
  alb = mix(alb, vec3(0.79, 0.755, 0.66) * grainVarC, smoothstep(-0.05, -0.5, vW.y));

  // Realistic golden-hour wrap sunlight + luminous warm sky dome irradiance
  vec3 effSunDir = normalize(vec3(uSunDir.x, max(uSunDir.y, 0.28), uSunDir.z));
  // Sand is a rough diffuse surface: plain N.L with a little wrap for the grains'
  // own light scattering, and the sky dome above as fill
  float ndl = sat(dot(N, effSunDir) * 0.88 + 0.12);
  // A high midday sun would push the sand past white, so it gets less weight than a low one
  float noon = smoothstep(0.2, 0.62, uSunDir.y);
  vec3 directSun = uSunColor * mix(0.62, 0.50, noon) * ndl;
  vec3 skyIrrad  = sampleSky(vec3(0.0, 1.0, 0.0), 0.9) * 0.9 + sampleSky(normalize(vec3(N.x, 0.35, N.z)), 0.9) * 0.25;
  // Light bounced off the sunlit sand all around: shade stays warm and open, not slate blue
  float skyLum = dot(skyIrrad, vec3(0.2126, 0.7152, 0.0722));
  skyIrrad = mix(skyIrrad, skyLum * vec3(1.08, 1.0, 0.90), 0.45);
  vec3 bounce = uSunColor * vec3(1.0, 0.80, 0.56) * 0.06;
  float bakedShadow = 1.0, bakedAO = 1.0;
  if (uBakeSel.x + uBakeSel.y + uBakeSel.z > 0.0){
    vec2 buv = (vW.xz - uBakeRect.xy) / uBakeRect.zw;
    if (buv.x > 0.0 && buv.x < 1.0 && buv.y > 0.0 && buv.y < 1.0){
      vec3 bk = texture(uBake, buv).rgb;
      float sel = uBakeSel.x + uBakeSel.y;
      if (sel > 0.0) bakedShadow = mix(1.0, (bk.r * uBakeSel.x + bk.g * uBakeSel.y) / sel, min(sel, 1.0));
      bakedAO = mix(1.0, bk.b, uBakeSel.z);
    }
  }
  if (uShadowOn > 0.5){
    // the lit sand gets a lifted low sun (effSunDir), so at sunset the shade is lifted to match
    float floorS = 0.42 * (1.0 - smoothstep(0.08, 0.4, uSunDir.y));
    bakedShadow *= mix(floorS, 1.0, sunShadow(vW + vN * 0.03));
  }
  directSun *= bakedShadow;
  skyIrrad *= bakedAO;
  vec3 col = alb * (directSun * 0.88 + skyIrrad * 0.78 + bounce * bakedAO);

  if (vW.y >= -0.05){
    // Rough-surface sheen of dry sand (GGX, roughness 0.75) and the odd quartz grain that
    // catches the sun. Grain glints are 4 mm cells and fade out once a cell is smaller than a
    // pixel, so they never shimmer in the distance.
    {
      vec3 Hs = normalize(uSunDir + V);
      float nh = sat(dot(N, Hs)), a2s = 0.5625 * 0.5625;
      float dS = a2s / (3.14159 * pow(nh * nh * (a2s - 1.0) + 1.0, 2.0));
      float Fs = 0.04 + 0.96 * pow(1.0 - sat(dot(Hs, V)), 5.0);
      col += uSunColor * dS * Fs * sat(dot(N, uSunDir)) * 0.22 * bakedShadow * (1.0 - wetness);
      float foot = max(length(dFdx(vW.xz)), length(dFdy(vW.xz)));
      float gFade = 1.0 - smoothstep(0.003, 0.012, foot);
      vec2 cell = floor(vW.xz * 250.0);
      float gl = pow(vhash(cell), 60.0) * pow(sat(dot(reflect(-V, normalize(N + (vec3(vhash(cell + 7.1), 0.0, vhash(cell + 3.3)) - 0.5) * 1.2)), uSunDir)), 24.0);
      col += uSunColor * gl * gFade * bakedShadow * (1.0 - wetness) * 6.0;
    }

    // Glistening wet swash sand mirrors the sunset sky & blazing sun!
    float wetSpecMask = wetness * smoothstep(-0.05, 0.08, vW.y);
    if (wetSpecMask > 0.01){
      vec3 R = reflect(-V, N);
      if (R.y < 0.0) R.y = abs(R.y) * 0.35;
      float F = 0.04 + 0.96 * pow(1.0 - sat(dot(N, V)), 4.2);
      vec3 skyRefl = sampleSky(R, 0.16);
      vec3 H = normalize(uSunDir + V);
      float sunGlint = pow(sat(dot(N, H)), 75.0);
      col = mix(col, skyRefl, wetSpecMask * F * 0.74);
      col += uSunColor * sunGlint * wetSpecMask * 0.72;
    }
    float dist = length(uCamPos - vW);
    // Same humid-air haze as the models (sceneA fog), toward the photo's horizon colour
    float fogF = 1.0 - exp(-dist * dist * uHaze.w * uHaze.w);
    col = mix(col, uHaze.rgb, sat(fogF));
  } else {
    // Bright shallow tropical seabed with dancing golden refracted-ray FFT caustics!
    float depth = -vW.y;
    float c = causticTerm(vW) * mix(0.35, 1.0, bakedShadow);
    float cShape = pow(smoothstep(0.92, 2.45, c), 1.38);
    float atten = exp(-depth * 0.12);
    vec3 causticTint = mix(vec3(1.55, 1.02, 0.42), vec3(0.45, 0.96, 0.88), smoothstep(2.2, 10.0, depth));
    col += alb * causticTint * cShape * atten * 2.85;
    // Fine, sharp light web like real shallows (fades out with depth and when too small on screen)
    float cFoot = max(length(dFdx(vW.xz)), length(dFdy(vW.xz)));
    float webFade = (1.0 - smoothstep(0.06, 0.22, cFoot)) * (1.0 - smoothstep(0.6, 7.0, depth)) * smoothstep(0.02, 0.25, depth);
    if (webFade > 0.01){
      float web = causticWeb(vW.xz * 1.6, uTime * 1.1, ${FAST_SKY ? 'false' : 'true'});
      col += alb * causticTint * web * webFade * 1.9 * (0.55 + 0.45 * cShape);
    }
    // Smoothly blend deep offshore floor into deep ocean scatter so no boundary seam ever appears
    float deepFade = smoothstep(8.0, 22.0, depth);
    col = mix(col, vec3(0.010, 0.042, 0.062), deepFade);
  }

  oC = vec4(min(col, vec3(60.0)), 1.0);
}`,
  });
  const seabedMesh = new THREE.Mesh(seabedGeo, seabedMat);

  // High-resolution ground where the stream cuts across the beach (the main ground mesh has
  // 4 m cells, too coarse for a 3 m wide stream bed). Same sand material and uniforms; the
  // main ground skips this rectangle so the two never overlap.
  const SP = STREAM_PATCH;
  seabedMat.uniforms.uCutRect = { value: new THREE.Vector4(SP.x0 + 0.6, SP.z0 + 0.6, SP.x1 - 0.6, SP.z1 - 0.6) };
  const streamGroundGeo = new THREE.PlaneGeometry(SP.x1 - SP.x0, SP.z1 - SP.z0, Math.round((SP.x1 - SP.x0) / SP.step), Math.round((SP.z1 - SP.z0) / SP.step));
  streamGroundGeo.rotateX(-Math.PI / 2);
  streamGroundGeo.translate((SP.x0 + SP.x1) / 2, 0, (SP.z0 + SP.z1) / 2);
  {
    const pos = streamGroundGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, beachHeightAt(pos.getX(i), pos.getZ(i)));
    setGroundNormals(streamGroundGeo);
  }
  const streamGroundMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.FrontSide,
    vertexShader: seabedMat.vertexShader,
    fragmentShader: seabedMat.fragmentShader,
    // the same uniform objects as the main ground, so every per-frame update reaches both
    uniforms: Object.assign({}, seabedMat.uniforms, { uCutRect: { value: new THREE.Vector4(0, 0, 0, 0) } }),
  });
  const streamGroundMesh = new THREE.Mesh(streamGroundGeo, streamGroundMat);

  /* ── Camera-Centred Exponential Radial Ocean Mesh ────────────────────── */
  const OCEAN_RINGS = qualityPreset.rings || 175;
  const OCEAN_SEGS = qualityPreset.segs || 248;
  const OCEAN_RMIN = 0.55;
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
    uFoamColor: { value: new THREE.Vector3(0.98, 0.94, 0.88) },
    uSSSStrength: { value: P.sssStrength },
    uFoamAmount: { value: P.foamAmount },
    uRefract: { value: P.refract },
    uSSR: { value: P.ssr ? 1.0 : 0.0 },
    uUnderwater: { value: 0.0 },
    uFogDensity: { value: 0.000105 },
    uGlitter: { value: P.glitter },
    uFlowerCenters: { value: flowerCenters },
    uSurf: { value: new THREE.Vector4(P.surfHeight, P.surfPeriod, P.surfBreaker, P.surfFoamGain) },
    // Tighter, crisper surf foam trail (0.28 wavelength, cellular lace 0.14) so clear turquoise gleams between breakers!
    uSurfFoam: { value: new THREE.Vector4(0.28, 0.84, 0.44, 0.14) },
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

  float bed = beachHeightAt(p.xz);
  float wd = max(-bed, 0.0);
  float shoal = smoothstep(0.0, 4.5, wd);
  disp.xz *= mix(0.10, 1.0, shoal);
  disp.y  *= mix(0.18, 1.0, shoal);

  WaterSurf surf = waterSurf(p.xz, uTime);
  disp.y  += surf.height;
  disp.xz += surf.push;

  if (bed > -0.35 && bed < 0.55){
    float swashWave = 0.22 * (0.5 + 0.5 * sin(uTime * 0.95 - p.z * 0.055));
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

  float bed = beachHeightAt(vW.xz);
  float wd = vW.y - bed;
  if (wd < -0.18 && uUnderwater < 0.5) discard;

  /* ---- Smooth distance-filtered FFT + Breaking Surf Normals ---- */
  // Fade each wave layer once one screen pixel covers more than ~1 of its texels.
  // Distance alone missed grazing angles, which caused the crawling stripes mid-frame.
  float pixFoot = max(length(dFdx(vW.xz)), length(dFdy(vW.xz)));
  float aa0 = 1.0 - smoothstep(0.8, 2.6, pixFoot / (uL0 / ${N}.0));
  float aa1 = 1.0 - smoothstep(0.8, 2.6, pixFoot / (uL1 / ${N}.0));
  float aa2 = 1.0 - smoothstep(0.8, 2.6, pixFoot / (uL2 / ${N}.0));
  float n0 = (1.0 - smoothstep(2600.0, 10500.0, dist)) * aa0;
  float n1 = (1.0 - smoothstep( 320.0,  1800.0, dist)) * aa1;
  float n2 = (1.0 - smoothstep(  24.0,   160.0, dist)) * aa2;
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
    0.017 + 0.085*(1.0 - n2) + 0.12*(1.0 - n1) + 0.10*(1.0 - aa0) + smoothstep(300.0, 2800.0, dist)*0.16,
    0.017,
    0.38
  );

  /* ---- TURBULENT LACY SEA FOAM (crisp cellular holes, NEVER a flat white blanket!) ---- */
  float fftFoam = texture(uF0, vW.xz/uL0).r * 0.55 * n0
                + texture(uF1, vW.xz/uL1).r * n1 * 0.95
                + texture(uF2, vW.xz/uL2).r * n2 * 0.85;
  float laceCell = foamLaceNoise(vW.xz * 0.62 + vec2(uTime*0.035, -uTime*0.025));
  float microBub = vnoise(vW.xz * 4.5 - vec2(uTime*0.08, uTime*0.06));
  // Open-ocean whitecaps appear ONLY on sharp breaking crests & tear into lacy threads!
  float crestBias = smoothstep(0.05, 0.65, vDisp.y);
  float whitecap = smoothstep(0.36, 0.82, fftFoam * uFoamAmount * (0.45 + 0.85*laceCell) * (0.55 + 0.65*crestBias));
  whitecap *= (0.62 + 0.38*microBub) * (1.0 - smoothstep(420.0, 2100.0, dist)) * 0.86;

  // Crisp shoreline breaking surf rollers with open turquoise water gleaming between lines!
  float footprint = max(dist * 0.0022, 0.02);
  float surfFoam = waterSurfFoam(vW.xz, surf, footprint) * clamp(uFoamAmount * 0.92, 0.0, 1.8);

  // Delicate thin bubbly shoreline swash line right where water meets wet golden sand
  float swashBand = (1.0 - smoothstep(0.0, 0.72, max(wd, 0.0))) * smoothstep(-0.02, 0.04, wd);
  float swashLace = smoothstep(0.36, 0.78, laceCell * 0.80 + microBub * 0.35);
  float shoreFoam = swashBand * (0.35 + 0.65 * swashLace) * clamp(uFoamAmount * 0.80, 0.0, 1.4);

  float foam = sat(max(max(whitecap, surfFoam), shoreFoam));

  /* ---- Refraction + Beer-Lambert depth absorption + turquoise shallow water ---- */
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
  // Entrained turquoise bubble clouds glow smoothly across shallow reef & breaking surf waves!
  float shallowTurq = smoothstep(11.0, 1.2, wd) * 0.34;
  vec3 bubbleTurq = vec3(0.035, 0.44, 0.43) * (shallowTurq + surf.breaking * 0.48 + surfFoam * 0.28);
  vec3 inScat = (uScatter + bubbleTurq) * (uSunColor * 0.18 + skyZen * 0.85 + vec3(0.025, 0.07, 0.10));
  vec3 refracted = behind * T + inScat * (vec3(1.0) - T);

  // 3D turbulent foam shading (bright golden-lit crest tops + cool shadowed bubble crevices!)
  float foamBump = 0.62 + 0.38 * (laceCell * 0.65 + microBub * 0.35);
  float foamSun = sat(dot(N, uSunDir) * 0.75 + 0.25);
  vec3 foamShadow = vec3(0.32, 0.38, 0.44);
  vec3 foamBright = uFoamColor * (uSunColor * 0.48 + vec3(0.68, 0.56, 0.46));
  vec3 foamLit = mix(foamShadow, foamBright, foamBump * (0.45 + 0.55 * foamSun));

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

    /* ---- ENHANCED TRANSLUCENT CURLING GOLDEN-AMBER & JADE WAVE CRESTS (SSS!) ---- */
    vec3 rd = refract(-uSunDir, N, 1.0/1.333);
    float fwdScatter = pow(sat(dot(V, -rd)), 2.1);
    float crestHeight = vDisp.y + surf.height * 1.25;
    float crestThin = pow(sat(crestHeight * 0.72 + 0.24), 1.40);
    float grazingBack = sat(1.0 - dot(N, uSunDir));
    float sss = fwdScatter * crestThin * (0.42 + 0.58 * grazingBack);
    float intoSun = pow(sat(dot(-V, uSunDir)), 1.35);
    // Thin upper curling lip glows molten golden-amber when backlit; lower wave glows translucent jade!
    float amberMix = sat(smoothstep(0.02, 0.44, intoSun) * 0.72 + smoothstep(0.32, 0.92, crestThin) * 0.48 * intoSun);
    vec3 sssTint = mix(uSSSDeep, uSSSAmber, amberMix);
    vec3 sssCol = sssTint * (uSunColor * 0.72 + vec3(0.42, 0.14, 0.01)) * sss * uSSSStrength;

    /* ---- Reflections: 1-fetch mipmapped sky + localized SSR (<140m) ---- */
    vec3 R = reflect(-V, N);
    if (R.y < 0.0) R = normalize(vec3(R.x, -R.y*0.42, R.z));
    vec3 refl = sampleSky(R, rough);

    if (uSSR > 0.5 && dist < 140.0){
      float ssrDistFade = 1.0 - smoothstep(95.0, 140.0, dist);
      vec3 pos = vW + N*0.05;
      float sl = max(0.32, dist*0.005);
      for (int i = 0; i < 16; i++){
        pos += R*sl;
        sl *= 1.30;
        vec4 clip = projectionMatrix*viewMatrix*vec4(pos, 1.0);
        if (clip.w <= 0.0) break;
        vec2 up = clip.xy/clip.w*0.5 + 0.5;
        if (up.x < 0.0 || up.x > 1.0 || up.y < 0.0 || up.y > 1.0) break;
        float pz = -(viewMatrix*vec4(pos, 1.0)).z;
        float sz = linearZ(texture(uSceneDepth, up).r);
        if (sz < pz && pz - sz < sl*2.6 + 1.1){
          // Refine the hit (binary search back along the last step) so small things
          // close to the water, like flowers and trunks, reflect in the right place
          vec3 lo = pos - R*(sl/1.30), hi = pos;
          for (int j = 0; j < 5; j++){
            vec3 mid = (lo + hi)*0.5;
            vec4 cm = projectionMatrix*viewMatrix*vec4(mid, 1.0);
            vec2 um = cm.xy/cm.w*0.5 + 0.5;
            float mz = -(viewMatrix*vec4(mid, 1.0)).z;
            if (linearZ(texture(uSceneDepth, um).r) < mz){ hi = mid; up = um; } else lo = mid;
          }
          vec2 e = abs(up - 0.5)*2.0;
          float edge = 1.0 - sat(max(e.x, e.y)*6.0 - 5.0);
          refl = mix(refl, texture(uSceneColor, up).rgb, edge * ssrDistFade * (1.0 - sat(rough*2.4)));
          break;
        }
      }
    }

    /* ---- Concentrated Liquid-Gold Sun Glitter Path (GGX, ACES-safe compression!) ---- */
    float a  = max(rough, 0.022) + 0.005;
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
    // Keep low-sun water specular richly golden-amber instead of clipping into a white blob!
    float highSunSpec = sat((uSunDir.y - 0.05) / 0.38);
    vec3 specTint = mix(vec3(1.0, 0.42, 0.03), vec3(1.0, 0.94, 0.85), highSunSpec);
    float specScalar = (D*G*Fs)/(4.0*nv) * uGlitter * 2.4;
    float specComp = specScalar / (1.0 + 0.28 * specScalar);
    vec3 spec = specTint * min(specComp, 4.2);

    float F = 0.02 + 0.98*pow(1.0 - sat(nv), 5.0);
    F *= (1.0 - foam * 0.78);
    // Subtle dark turbulent trough edge right in front of breaking rollers for 3D depth!
    float breakerShadow = 1.0 - surf.breaking * smoothstep(0.92, 0.98, surf.phase) * 0.25;
    col = (mix(refracted + sssCol, refl, F) * breakerShadow) + spec * (1.0 - foam * 0.72);
    // Tiny star glints: little facets that catch the sun for a moment (the sparkle in the
    // reference photos). Bloom turns the brightest ones into soft star points.
    if (dist < 70.0 && uUnderwater < 0.5){
      float cell = 0.09 + dist * 0.004;
      float glFoot = max(length(dFdx(vW.xz)), length(dFdy(vW.xz)));
      float glVis = 1.0 - smoothstep(cell * 0.6, cell * 1.6, glFoot);
      vec2 gc = floor(vW.xz / cell);
      float tick = floor(uTime * 7.0 + vhash(gc) * 7.0);
      float g = vhash(gc + tick * 0.173);
      vec2 gp = fract(vW.xz / cell) - 0.5 - (vec2(vhash(gc + 3.7), vhash(gc + 9.1)) - 0.5) * 0.5;
      float dotShape = smoothstep(0.22, 0.0, length(gp)); // round point, not a square cell
      // Broad sun lobe so glints gather around the glitter path but also scatter wider
      float lobe = pow(sat(dot(reflect(-V, N), uSunDir)), 6.0);
      float glint = smoothstep(0.985, 1.0, g) * dotShape * lobe * glVis * (1.0 - foam) * (1.0 - smoothstep(40.0, 70.0, dist));
      col += specTint * glint * 9.0 * uGlitter;
    }
    // Blend frothy foam semi-translucently so underlying water depth & golden sparkle stay alive!
    col = mix(col, foamLit, foam * 0.88);

    float shoreBlend = smoothstep(-0.02, 0.16, wd);
    col = mix(behind, col, max(shoreBlend, foam * 0.88));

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
  const SPRAY_COUNT = qualityPreset.sprayCount || 120;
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
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 0.0 } },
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
  gl_PointSize = clamp((30.0 / dist) * aSeed.z, 1.2, 7.0);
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
  vec3 col = mix(vec3(1.0, 0.56, 0.14), vec3(1.0, 0.86, 0.54), soft);
  oC = vec4(col * soft * vAlpha, soft * vAlpha);
}`,
  });
  const sprayPoints = new THREE.Points(sprayGeo, sprayMat);
  sprayPoints.frustumCulled = false;

  /* ── Scenes + Real Golden-Hour PMREM Environment Map ─────────────────── */
  const sceneA = new THREE.Scene();
  sceneA.environment = buildGoldenHourEnvMap(renderer);
  sceneA.add(skyMesh, seabedMesh, streamGroundMesh, dirLight, rimLight, hemiLight);

  const sceneO = new THREE.Scene();
  sceneO.add(oceanMesh, sprayPoints);

  /* ── Framebuffers & Streamlined 4-Level Bloom ────────────────────────── */
  const BLOOM_LEVELS = 4;
  let RW = 1;
  let RH = 1;
  let sceneRT = null;
  let mainRT = null;
  let bloomRT = [];

  let finalPassRef = null;
  let lastW = 1, lastH = 1;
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
    if (ENABLE_BLOOM) {
      for (let i = 0; i < BLOOM_LEVELS; i++) {
        bloomRT.push(colorRT(Math.max(2, RW >> (i + 1)), Math.max(2, RH >> (i + 1)), false));
      }
    }
    renderer.setSize(w, h, false);
    if (finalPassRef) finalPassRef.u.uScreen.value.set(w, h);
    lastW = w; lastH = h;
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
  return clamp(c, vec3(0.0), vec3(28.0));
}
void main(){
  vec3 c = (tap(vec2(-1,-1)) + tap(vec2(1,-1)) + tap(vec2(-1,1)) + tap(vec2(1,1)))*0.25;
  float br = max(c.r, max(c.g, c.b));
  float s = clamp(br - uThresh + uKnee, 0.0, 2.0*uKnee);
  s = s*s/(4.0*uKnee + 1e-4);
  oC = vec4(c*max(s, br - uThresh)/max(br, 1e-4), 1.0);
}`,
    { uTex: { value: null }, uTexel: { value: new THREE.Vector2() }, uThresh: { value: 2.05 }, uKnee: { value: 0.45 } }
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

  // 1x1 black dummy texture when bloom is disabled on Lightweight mode
  const blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blackTex.needsUpdate = true;

  const finalPass = makePass(
    `${GL_HEAD}${GL_NOISE}${GL_DEPTH}${GL_SKY_SAMPLE}
in vec2 vUv;
uniform sampler2D uScene, uBloom, uDepth;
uniform vec2 uTexel, uSunScreen;
uniform float uExposure, uBloomStr, uUnder, uUWDensity, uTime, uVignette, uDroplets, uSunVis;
uniform vec3 uUWColor;
// Optical glass panels (subscription cards). Rects are in canvas CSS pixels, origin bottom-left.
uniform int uGlassCount;
uniform float uGlassTint[10];  // 0 clear .. 1 dark smoked glass (keeps text readable over a bright scene)
uniform vec4 uGlassRect[10];
uniform float uGlassRadius[10];
uniform float uGlassPress[10];
uniform vec2 uScreen;
uniform vec4 uRipple;        // x, y (px), start time (s), strength
uniform float uGlassTime;
uniform vec3 uGlassSun;      // live sun colour from the ocean engine
uniform float uGlassDispersion;
uniform float uGlassIOR, uGlassThick, uGlassGap, uTanHalfFov, uAspect;
uniform float uGolden, uFlash;
uniform vec3 uFlashColor;
uniform mat3 uCamRot;        // camera-to-world rotation

float sdRoundBox(vec2 p, vec2 b, float r){
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float glassSD(int i, vec2 px){
  vec4 R = uGlassRect[i];
  vec2 c = R.xy + R.zw * 0.5;
  float shrink = 1.0 - 0.02 * uGlassPress[i];
  return sdRoundBox(px - c, R.zw * 0.5 * shrink, uGlassRadius[i]);
}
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

vec3 sceneTap(vec2 uv){
  vec3 c = texture(uScene, uv).rgb * 0.4;
  c += (texture(uScene, uv + vec2( uTexel.x,  uTexel.y)*0.75).rgb
      + texture(uScene, uv + vec2(-uTexel.x,  uTexel.y)*0.75).rgb
      + texture(uScene, uv + vec2( uTexel.x, -uTexel.y)*0.75).rgb
      + texture(uScene, uv + vec2(-uTexel.x, -uTexel.y)*0.75).rgb) * 0.15;
  return c;
}

void main(){
  vec2 dropUv = clamp(vUv + dropletOffset(vUv, uDroplets), vec2(0.001), vec2(0.999));

  /* ---- Real optical glass panels ----
     Each card is a solid glass slab: flat back, flat top face, and a rounded edge whose radius equals
     its thickness. For every pixel we trace the camera ray into that 3D shape: refract at the front
     surface (Snell, IOR about 1.5, separate IOR per colour for dispersion), travel through the
     glass thickness, refract out of the back face, then read the world where the ray lands.
     Fresnel decides how much of the real sky is reflected, total internal reflection is honoured,
     and the specular highlight comes from the ocean engine's actual sun direction. */
  vec2 px = vUv * uScreen;
  vec3 col = vec3(0.0);
  bool hit = false;
  float gShadow = 0.0;
  // view ray of the real camera through this pixel, in camera space (looking down -z)
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 V = normalize(vec3(ndc.x * uTanHalfFov * uAspect, ndc.y * uTanHalfFov, -1.0));
  for (int i = 0; i < 10; i++){
    if (i >= uGlassCount) break;
    vec4 Rb = uGlassRect[i];
    if (px.x < Rb.x - 30.0 || px.x > Rb.x + Rb.z + 30.0 || px.y < Rb.y - 36.0 || px.y > Rb.y + Rb.w + 30.0) continue;
    float d = glassSD(i, px);
    if (d > 0.0){
      float ds = glassSD(i, px + vec2(0.0, 7.0));
      gShadow = max(gShadow, (1.0 - smoothstep(0.0, 24.0, ds)) * step(0.0, ds) * 0.14);
      continue;
    }
    hit = true;
    float T = uGlassThick;                 // slab thickness in px
    float e = min(-d, T);                  // distance in from the rim, capped at the edge radius
    // height of the front surface above the back face: quarter-round edge, flat top
    float h = sqrt(max(T * T - (T - e) * (T - e), 0.0));
    // surface normal from the true 3D shape (gradient of the height field), plus a tap ripple
    vec2 g = normalize(vec2(glassSD(i, px + vec2(1.0, 0.0)) - glassSD(i, px - vec2(1.0, 0.0)),
                            glassSD(i, px + vec2(0.0, 1.0)) - glassSD(i, px - vec2(0.0, 1.0))) + 1e-5);
    float dh = (e < T) ? (T - e) / max(h, 0.5) : 0.0;   // dh/de of the quarter circle
    vec3 N = normalize(vec3(g * dh, 1.0));             // g points outward, edge falls away outward
    float age = uGlassTime - uRipple.z;
    if (uRipple.w > 0.0 && age > 0.0 && age < 1.8){
      vec2 rd = px - uRipple.xy; float rr = length(rd);
      float slope = cos(rr * 0.085 - age * 12.0) * exp(-age * 2.4) * exp(-rr * 0.005) * uRipple.w * 0.10;
      N = normalize(N + vec3((rd / max(rr, 1.0)) * slope, 0.0));
    }
    float cosI = clamp(dot(-V, N), 0.0, 1.0);
    float F = 0.04 + 0.96 * pow(1.0 - cosI, 5.0);       // Schlick, glass F0 = 0.04
    vec3 trans = vec3(0.0);
    float tirMask = 0.0;
    for (int c = 0; c < 3; c++){
      float ior = uGlassIOR + (float(c) - 1.0) * uGlassDispersion;  // R, G, B
      vec3 r1 = refract(V, N, 1.0 / ior);
      if (dot(r1, r1) < 1e-6){ tirMask += 1.0 / 3.0; continue; }   // total internal reflection
      // travel down through the glass to the back face (z = 0)
      float t = h / max(-r1.z, 1e-3);
      vec2 exitPx = px + r1.xy * t;
      vec3 r2 = refract(r1, vec3(0.0, 0.0, 1.0), ior);
      if (dot(r2, r2) < 1e-6){ tirMask += 1.0 / 3.0; continue; }
      // the world sits behind the glass: carry on along the bent ray a little before it lands
      vec2 landPx = exitPx + (r2.xy / max(-r2.z, 1e-3) - V.xy / max(-V.z, 1e-3)) * uGlassGap;
      // mirror at the screen edges (not clamp), so a card near the edge never smears into streaks
      vec2 uv = landPx / uScreen;
      uv = 1.0 - abs(1.0 - mod(uv, 2.0));
      uv = clamp(uv, 0.001, 0.999);
      vec3 s = texture(uScene, uv).rgb;
      trans[c] = s[c];
    }
    // reflection of the real sky (world-space direction from the camera's orientation)
    vec3 Rv = reflect(V, N);
    vec3 Rw = normalize(uCamRot * Rv);
    vec3 refl = sampleSky(Rw, 0.04);
    // sun highlight from the true sun direction (GGX, near-polished glass)
    vec3 Ls = normalize(transpose(uCamRot) * uSunDir);
    vec3 H = normalize(Ls - V);
    float a2 = 0.0016;
    float nh = clamp(dot(N, H), 0.0, 1.0);
    float D = a2 / (PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
    vec3 spec = uGlassSun * D * F * 0.035 * step(0.0, dot(N, Ls));
    // a hair of absorption through the thickness (clear glass, not tinted)
    vec3 absorb = exp(-vec3(0.010, 0.006, 0.008) * (h / max(T, 1.0)) * 3.0);
    // smoked glass: a warm-neutral absorbing tint through the slab (like the app's dark cards),
    // strongest over the flat face where the text sits, lighter toward the rounded rim
    float tint = 0.0;
    for (int k = 0; k < 10; k++) if (k == i) tint = uGlassTint[k];
    vec3 smoke = mix(vec3(1.0), vec3(0.20, 0.185, 0.17), tint * mix(0.6, 1.0, h / max(T, 1.0)));
    col = trans * absorb * smoke * (1.0 - F) * (1.0 - tirMask) + refl * (F + tirMask) * mix(1.0, 0.75, tint) + spec;
    // a thin polished line where the flat face meets the rounded edge catches the light
    float lip = exp(-pow((e - T * 0.92) / 1.6, 2.0));
    col += refl * lip * 0.10 * (0.5 + 0.5 * max(N.y, 0.0));
    break;
  }
  if (!hit){
    col = sceneTap(dropUv);
    col *= 1.0 - gShadow;
  }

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
    col += vec3(1.15, 0.40, 0.04) * anamorphic * 0.075 * uSunVis;
  }

  col += texture(uBloom, dropUv).rgb * uBloomStr;
  col *= uExposure;
  // Golden sets: daylight white balance, the way a camera set to daylight records a low sun.
  // The photographed skies were balanced neutral; this puts back the amber of the light.
  col *= mix(vec3(1.0), vec3(1.14, 0.93, 0.64), clamp(uGolden, 0.0, 1.0));
  col = aces(max(col, vec3(0.0)));
  // Colour grade per set. Daylight: clean saturation and contrast, neutral like a camera.
  // Golden (dusk set only): warmth in the highlights, a hint of teal in the shadows.
  float lumG = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(lumG), col, mix(1.17, 1.14, uGolden));
  col = mix(col, col * col * (3.0 - 2.0 * col), mix(0.22, 0.27, uGolden));
  // Airy: lift the darkest tones so nothing in the frame goes muddy behind the plan cards
  col = col + (1.0 - col) * (1.0 - col) * (1.0 - col) * mix(vec3(0.020, 0.021, 0.022), vec3(0.030, 0.023, 0.014), uGolden);
  // Golden: amber highlights and mids, soft teal shadows (split tone like golden-hour photos)
  vec3 goldTone = mix(vec3(0.95, 0.99, 1.03), vec3(1.09, 0.975, 0.77), smoothstep(0.08, 0.75, lumG));
  col *= mix(vec3(1.0), goldTone, uGolden);
  col = clamp(col, 0.0, 1.0);
  // Hidden cut between sets: a flash of sunlight or a dip through water
  col = mix(col, uFlashColor, uFlash);

  vec2 q = vUv - 0.5;
  col *= 1.0 - uVignette * dot(q, q) * 1.05;
  col += (fract(sin(dot(vUv * vec2(1.0 + fract(uTime)), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.0028;
  oC = vec4(toSRGB(max(col, vec3(0.0))), 1.0);
}`,
    {
      uScene: { value: null }, uBloom: { value: blackTex }, uDepth: { value: null },
      uTexel: { value: new THREE.Vector2() }, uSunScreen: { value: new THREE.Vector2(0.5, 0.5) },
      uExposure: { value: P.exposure }, uBloomStr: { value: ENABLE_BLOOM ? P.bloom : 0.0 },
      uUnder: { value: 0 }, uUWDensity: { value: 0.072 }, uTime: { value: 0 },
      uVignette: { value: 0.14 }, uDroplets: { value: 0 }, uSunVis: { value: 0 },
      uGlassCount: { value: 0 },
      uGlassRect: { value: Array.from({ length: 10 }, () => new THREE.Vector4()) },
      uGlassRadius: { value: new Array(10).fill(24) },
      uGlassPress: { value: new Array(10).fill(0) },
      uGlassTint: { value: new Array(10).fill(0) },
      uScreen: { value: new THREE.Vector2(1, 1) },
      uRipple: { value: new THREE.Vector4(0, 0, -10, 0) },
      uGlassTime: { value: 0 },
      uGlassSun: { value: new THREE.Vector3(1, 0.7, 0.4) },
      uGlassDispersion: { value: 0.012 },
      uGlassIOR: { value: 1.5 },
      uGolden: { value: 0 },
      uFlash: { value: 0 },
      uFlashColor: { value: new THREE.Vector3(1, 1, 1) },
      uGlassThick: { value: 28 },
      uGlassGap: { value: 42 },
      uTanHalfFov: { value: 0.42 },
      uAspect: { value: 1.7 },
      uCamRot: { value: new THREE.Matrix3() },
      uSkyTex: { value: skyRT.texture },
      uSunDir: { value: sunDir },
      uUWColor: { value: new THREE.Vector3(0.03, 0.24, 0.29) },
      uNear: { value: camera.near }, uFar: { value: camera.far },
    }
  );
  finalPassRef = finalPass;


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

  // Initial sky reflection bake + foam warmup
  bakeSky();
  for (let i = 0; i < 8; i++) simulate(0.10);

  function renderFrame(dt, { sprayIntensity = 0.0, activeShot = 'horizon' } = {}) {
    simulate(dt);

    // Bake reflection skyRT ONLY when sun/cloud sliders change (ZERO periodic frame spikes!)
    if (skyDirty) bakeSky();

    probePositions[0].set(camera.position.x, camera.position.z);
    pollAndQueueProbes();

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
    skyMat.uniforms.uTime.value = simTime;
    skyMat.uniforms.uCloudAmount.value = P.cloudAmount;

    seabedMat.uniforms.uCamPos.value.copy(camera.position);
    seabedMat.uniforms.uTime.value = simTime;

    oceanU.uCamPos.value.copy(camera.position);
    oceanU.uTime.value = simTime;
    oceanU.uUnderwater.value = underwater ? 1.0 : 0.0;
    oceanU.uSSR.value = P.ssr ? 1.0 : 0.0;
    oceanU.uFoamAmount.value = P.foamAmount;
    // Water colour per set: clarity stretches how far light gets before it's absorbed
    oceanU.uAbsorb.value.set(P.absorbR, P.absorbG, P.absorbB).multiplyScalar(1.5 / Math.max(P.clarity, 0.2));
    oceanU.uScatter.value.set(P.scatter.r, P.scatter.g, P.scatter.b);
    oceanU.uRefract.value = P.refract;
    oceanU.uGlitter.value = activeShot === 'wave' ? P.glitter * 1.25 : P.glitter;
    oceanU.uSSSStrength.value = activeShot === 'wave' ? P.sssStrength * 1.40 : P.sssStrength;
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

    if (shadowState.on) {
      // The shadow light sits on the real sun direction, aimed at the shaded patch of beach
      dirLight.target.position.copy(shadowState.center);
      dirLight.target.updateMatrixWorld();
      dirLight.position.copy(shadowState.center).addScaledVector(sunDir, 150);
      renderer.shadowMap.autoUpdate = shadowState.live;
      if (shadowState.dirty) { renderer.shadowMap.needsUpdate = true; shadowState.dirty = false; }
    } else if (renderer.shadowMap.enabled) {
      renderer.shadowMap.autoUpdate = false;
    }
    renderer.setRenderTarget(sceneRT);
    renderer.clear(true, true, false);
    renderer.render(sceneA, camera);
    if (shadowState.on && dirLight.shadow.map) {
      seabedMat.uniforms.uShadowMap.value = dirLight.shadow.map.texture;
      seabedMat.uniforms.uShadowMat.value.copy(dirLight.shadow.matrix);
      seabedMat.uniforms.uShadowOn.value = 1;
    }

    renderer.setRenderTarget(mainRT);
    blitPass.u.uColor.value = sceneRT.texture;
    blitPass.u.uDepth.value = sceneRT.depthTexture;
    blitPass.to(mainRT);

    oceanU.uSceneColor.value = sceneRT.texture;
    oceanU.uSceneDepth.value = sceneRT.depthTexture;
    renderer.setRenderTarget(mainRT);
    renderer.render(sceneO, camera);

    if (ENABLE_BLOOM && bloomRT.length > 0) {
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
      finalPass.u.uBloom.value = bloomRT[0].texture;
      finalPass.u.uBloomStr.value = P.bloom;
    } else {
      finalPass.u.uBloom.value = blackTex;
      finalPass.u.uBloomStr.value = 0.0;
    }

    finalPass.u.uScene.value = mainRT.texture;
    finalPass.u.uDepth.value = mainRT.depthTexture;
    finalPass.u.uTexel.value.set(1 / RW, 1 / RH);
    finalPass.u.uUnder.value = underwater ? 1.0 : 0.0;
    finalPass.u.uExposure.value = adaptedExposure;
    finalPass.u.uTime.value = simTime;
    finalPass.u.uDroplets.value = dropletStrength;
    finalPass.u.uGlassTime.value = performance.now() * 0.001;
    finalPass.u.uTanHalfFov.value = Math.tan((camera.fov * Math.PI) / 360);
    finalPass.u.uAspect.value = camera.aspect;
    finalPass.u.uCamRot.value.setFromMatrix4(camera.matrixWorld);
    // Glass takes its highlight colour from the same sun the ocean uses (turquoise underwater)
    if (underwater) finalPass.u.uGlassSun.value.set(0.35, 0.85, 0.80);
    else finalPass.u.uGlassSun.value.set(sunColor.x, sunColor.y, sunColor.z).multiplyScalar(0.9);
    finalPass.to(null);

    return { underwater, waterH, simTime, fftSize: N };
  }

  return {
    sceneA,
    sceneO,
    sunDir,
    sunColor,
    skyTexture: skyRT.texture,
    hazeUniform: seabedMat.uniforms.uHaze,
    params: P,
    probePositions,
    probeResults,
    flowerCenters,
    fftSize: N,
    allocTargets,
    renderFrame,
    setGrade(golden) { finalPass.u.uGolden.value = golden; },
    setHaze(r, g, b, density) {
      if (!sceneA.fog) sceneA.fog = new THREE.FogExp2(0xffffff, density);
      sceneA.fog.color.setRGB(r, g, b, THREE.LinearSRGBColorSpace);
      sceneA.fog.density = density;
      seabedMat.uniforms.uHaze.value.set(r, g, b, density);
    },
    /** Baked palm shadows / AO from Blender: tex, rect {x0,z0,w,d}, sel [shadowR, shadowG, ao] */
    setBakedLight(tex, rect) {
      seabedMat.uniforms.uBake.value = tex;
      if (rect) seabedMat.uniforms.uBakeRect.value.set(rect.x0, rect.z0, rect.w, rect.d);
    },
    /** Live sun shadows over a patch of ground. casters: objects whose meshes cast. live: redraw every frame (else once). */
    setSunShadows({ on = false, live = true, center = null, half = 60, mapSize = 2048 } = {}) {
      shadowState.on = on;
      shadowState.live = live;
      if (!on) { seabedMat.uniforms.uShadowOn.value = 0; return; }
      if (!renderer.shadowMap.enabled) {
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        dirLight.castShadow = true;
        sceneA.add(dirLight.target);
      }
      if (dirLight.shadow.mapSize.x !== mapSize) {
        dirLight.shadow.mapSize.set(mapSize, mapSize);
        if (dirLight.shadow.map) { dirLight.shadow.map.dispose(); dirLight.shadow.map = null; }
      }
      const cam = dirLight.shadow.camera;
      cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half; cam.near = 1; cam.far = 260;
      cam.updateProjectionMatrix();
      dirLight.shadow.bias = -0.0008;
      dirLight.shadow.normalBias = 0.02;
      if (center) shadowState.center.set(center.x, 0, center.z);
      seabedMat.uniforms.uShadowTexel.value.set(1 / mapSize, 1 / mapSize);
      shadowState.dirty = true;
    },
    setBakeSel(r, g, ao) {
      seabedMat.uniforms.uBakeSel.value.set(seabedMat.uniforms.uBake.value ? r : 0, seabedMat.uniforms.uBake.value ? g : 0, seabedMat.uniforms.uBake.value ? ao : 0);
    },
    setFlash(amount, color) {
      finalPass.u.uFlash.value = amount;
      if (color) finalPass.u.uFlashColor.value.set(color[0], color[1], color[2]);
    },
    /** Use a photographed HDR sky for background, water reflections and model lighting. */
    setSkyHdr(tex, { yaw = 0, gain = 1, sunDirection = null } = {}) {
      hdrUniforms.uHdrSky.value = tex;
      hdrUniforms.uUseHdr.value = tex ? 1 : 0;
      hdrUniforms.uHdrGain.value = gain;
      hdrUniforms.uHdrYaw.value = yaw;
      if (tex) {
        // Filter each photo sky once; switching sets afterwards reuses it
        if (!tex.userData.pmrem) {
          const pm = new THREE.PMREMGenerator(renderer);
          tex.userData.pmrem = pm.fromEquirectangular(tex).texture;
          pm.dispose();
        }
        sceneA.environment = tex.userData.pmrem;
        sceneA.environmentRotation.y = -yaw;
      }
      if (sunDirection) {
        // Put the engine's sun where the photo's sun is (sun glitter, shadows, glass highlights)
        const el = Math.asin(Math.max(-1, Math.min(1, sunDirection.y)));
        P.sunElev = (el * 180) / Math.PI;
        P.sunAzim = (Math.atan2(sunDirection.z, sunDirection.x) * 180) / Math.PI;
        updateSun();
      }
      skyDirty = true;
    },
    /** rects: [{x, y, w, h, r, press}] in CSS px from the top-left of the canvas */
    setGlass(rects) {
      const u = finalPass.u;
      const n = Math.min(10, rects.length);
      u.uGlassCount.value = n;
      for (let i = 0; i < n; i++) {
        const r = rects[i];
        u.uGlassRect.value[i].set(r.x, lastH - r.y - r.h, r.w, r.h);
        u.uGlassRadius.value[i] = r.r ?? 24;
        u.uGlassTint.value[i] = r.tint ?? 0;
        u.uGlassPress.value[i] = r.press ?? 0;
      }
    },
    glassRipple(x, y, strength = 1) {
      finalPass.u.uRipple.value.set(x, lastH - y, performance.now() * 0.001, strength);
    },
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
        P.sunElev = 2.5;
        P.cloudAmount = 0.84;
        P.exposure = 1.00;
      } else {
        P.sunElev = 4.8;
        P.cloudAmount = 0.76;
        P.exposure = 0.98;
      }
      updateSun();
      skyDirty = true;
    },
  };
}
