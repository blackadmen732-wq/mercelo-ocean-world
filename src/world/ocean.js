import * as THREE from 'three';
import {
  MAX_WAVES,
  MAX_RIPPLES,
  MAX_WAKE,
  HERO_WAVE,
  WIND,
  createWaveUniformArrays,
} from '../engine/waves.js';
import { HDR_SKY_GLSL } from './sky.js';

/**
 * Photorealistic Ocean Surface + CC0 Sand Seabed Caustics + Volumetric God Rays + Bubbles.
 *
 * Upgrades over v1:
 *  - ZERO NaN pixels anywhere: guarded refract(), normalize(), pow(), sqrt(), and HDR clamps!
 *  - Reflects the REAL Poly Haven 2K photographic golden-hour cumulus HDRI sky (`uSkyTex`).
 *  - Samples Poseidon's seamless 512x512 RGBA `detailTexture` (cellular bubble-raft foam +
 *    multi-scale capillary ripples with hardware mipmaps -> zero horizon shimmer!).
 *  - Dual golden-hour + clear turquoise palette:
 *      * Underwater: luminous turquoise water volume, CC0 rippled sand seabed with dancing
 *        caustics, volumetric god rays, rising bubbles, and crisp overhead Snell's Window!
 *      * Above water: honey-gold shallow caustics + glossy liquid-amber ripples + rich bokeh
 *        star-sparkle sun glitter + molten amber-gold backlit wave crests!
 */

const CAUSTICS_GLSL = /* glsl */ `
float evalCaustics(vec2 worldXZ, float t) {
  vec2 q = worldXZ * 0.58;
  float a = sin(q.x * 2.4 + t * 0.85 + sin(q.y * 2.0 - t * 0.65) * 1.45);
  float b = sin(q.y * 2.8 - t * 0.78 + sin(q.x * 2.2 + t * 0.58) * 1.35);
  float c = sin((q.x + q.y) * 2.0 + t * 0.62 + cos((q.x - q.y) * 2.3 - t * 0.82) * 1.25);
  float r1 = 1.0 - abs(a + b) * 0.5;
  float r2 = 1.0 - abs(b - c) * 0.5;
  float web = pow(max(max(r1, r2), 0.0001), 4.0);
  float fine = pow(max(1.0 - abs(a - c) * 0.5, 0.0001), 4.8) * 0.55;
  return clamp((web + fine) * 1.38, 0.0, 1.75);
}
`;

export function createOceanSystem({
  sunDir,
  skyTexture,
  skyYawOffset,
  detailTexture,
  sandDiffuseTex,
  sandNormalTex,
  ripplePool,
  wakeTrail,
  quality,
}) {
  const group = new THREE.Group();
  const { waveA, waveB } = createWaveUniformArrays();

  function buildOceanGeometry(seg) {
    const geom = new THREE.PlaneGeometry(2, 2, seg, seg);
    geom.rotateX(-Math.PI / 2);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i);
      const v = pos.getZ(i);
      const r = Math.hypot(u, v);
      const scale = 26.0 + 740.0 * Math.pow(Math.min(r, 1.414) / 1.414, 2.55);
      pos.setXYZ(i, u * scale, 0, v * scale);
    }
    geom.computeBoundingSphere();
    return geom;
  }

  const oceanUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
    uSkyTex: { value: skyTexture },
    uSkyYaw: { value: skyYawOffset },
    uDetailTex: { value: detailTexture },
    uWaveA: { value: waveA },
    uWaveB: { value: waveB },
    uWaveCount: { value: quality.waveCount },
    uRipples: { value: ripplePool.slots },
    uWake: { value: wakeTrail.slots },
    uWindDir: { value: WIND.dir.clone() },
    uHeroDir: { value: new THREE.Vector2(HERO_WAVE.dirX, HERO_WAVE.dirZ) },
    uHeroParams: { value: new THREE.Vector4(HERO_WAVE.wavelength, HERO_WAVE.amplitude, HERO_WAVE.curl, 0.72) },
    uCameraY: { value: -3.5 },
    uFoamDetail: { value: quality.foamDetail },
    uBoatPos: { value: new THREE.Vector3(-14, 0, -24) },
  };

  const oceanMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
    uniforms: oceanUniforms,
    vertexShader: /* glsl */ `
      precision highp float;

      uniform float uTime;
      uniform vec4 uWaveA[${MAX_WAVES}];
      uniform vec4 uWaveB[${MAX_WAVES}];
      uniform int uWaveCount;
      uniform vec2 uHeroDir;
      uniform vec4 uHeroParams;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vCrest;
      varying float vWaveHeight;
      varying float vHeroMask;

      void main() {
        vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
        vec2 xz = p.xz;

        // Gentle calm cove around foreground floating flowers so they sit gracefully
        float flowerZoneDist = length(xz - vec2(1.5, 4.0));
        float calmFactor = 0.52 + 0.48 * smoothstep(3.0, 22.0, flowerZoneDist);
        float distFade = 1.0 - smoothstep(140.0, 580.0, length(xz));

        vec3 disp = vec3(0.0);
        vec2 slope = vec2(0.0);
        float crest = 0.0;

        for (int i = 0; i < ${MAX_WAVES}; i++) {
          if (i >= uWaveCount) break;
          vec2 dir = uWaveA[i].xy;
          float amp = uWaveA[i].z * calmFactor * (0.45 + 0.55 * distFade);
          float k = uWaveA[i].w;
          float steep = uWaveB[i].x;
          float omega = uWaveB[i].y;

          float phase = k * dot(dir, xz) - omega * uTime;
          float s = sin(phase);
          float c = cos(phase);
          float qa = steep * amp;

          disp.x += dir.x * qa * c;
          disp.z += dir.y * qa * c;
          disp.y += amp * s;

          float akc = amp * k * c;
          slope += dir * akc;
          crest += max(0.0, s) * steep * (amp / 0.34);
        }

        // Rolling golden swell envelope supporting the hero breaking barrel wave
        float hwWl = uHeroParams.x;
        float hwAmpBase = uHeroParams.y;
        float hwCurl = uHeroParams.z;
        float hwSpd = uHeroParams.w;

        float hwPhase = (dot(uHeroDir, xz) / hwWl) * 6.2831853 - uTime * hwSpd;
        float waveEnv = smoothstep(46.0, 8.0, length(xz + vec2(12.0, 14.0)));
        float rawSin = sin(hwPhase);
        float baseSh = clamp(rawSin * 0.5 + 0.5, 0.0001, 1.0);
        float shaped = pow(baseSh, 2.2);
        float peak = shaped * 2.0 - 0.55;
        float hwAmp = hwAmpBase * waveEnv;

        disp.y += peak * hwAmp;
        disp.xz += uHeroDir * (shaped * smoothstep(0.2, 0.95, shaped) * hwCurl * hwAmp * 1.25);

        float dPeak = 2.2 * pow(baseSh, 1.2) * cos(hwPhase) * (6.2831853 / hwWl) * hwAmp;
        slope += uHeroDir * dPeak;
        crest += max(0.0, peak) * waveEnv * 1.3;

        vec3 displaced = p + disp;
        vWorldPos = displaced;
        vWaveNormal = normalize(vec3(-slope.x, 1.0, -slope.y));
        vCrest = crest;
        vWaveHeight = displaced.y;
        vHeroMask = waveEnv * smoothstep(0.15, 0.85, shaped);

        gl_Position = projectionMatrix * viewMatrix * vec4(displaced, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform float uTime;
      uniform vec3 uSunDir;
      uniform sampler2D uSkyTex;
      uniform float uSkyYaw;
      uniform sampler2D uDetailTex;
      uniform vec4 uRipples[${MAX_RIPPLES}];
      uniform vec4 uWake[${MAX_WAKE}];
      uniform vec2 uWindDir;
      uniform float uCameraY;
      uniform float uFoamDetail;
      uniform vec3 uBoatPos;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vCrest;
      varying float vWaveHeight;
      varying float vHeroMask;

      ${HDR_SKY_GLSL}
      ${CAUSTICS_GLSL}

      // Exact unpolarized dielectric Fresnel (Poseidon, N_WATER = 1.34) — 100% NaN-safe!
      float fresnelDielectric(float cosI, float eta) {
        float ci = clamp(abs(cosI), 0.0, 1.0);
        float k = 1.0 - eta * eta * (1.0 - ci * ci);
        float ct = sqrt(max(k, 0.0));
        float ec = eta * ci;
        float et = eta * ct;
        float rs = (ec - ct) / max(ec + ct, 1e-4);
        float rp = (et - ci) / max(et + ci, 1e-4);
        return clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
      }

      // Peak-normalized Henyey-Greenstein forward scattering lobe — NaN-safe!
      float hgForward(float g, float cosT) {
        float denom = max(1.0 + g * g - 2.0 * g * clamp(cosT, -1.0, 1.0), 1e-3);
        float r = ((1.0 - g) * (1.0 - g)) / denom;
        return r * sqrt(max(r, 0.0));
      }

      void main() {
        vec3 sunDir = normalize(uSunDir);
        vec3 toCam = cameraPosition - vWorldPos;
        float dist = max(length(toCam), 1e-4);
        vec3 V = toCam / dist;

        float nearDetail = 1.0 - smoothstep(14.0, 180.0, dist);
        float farFlatten = clamp(dist / 540.0, 0.0, 0.68);
        vec2 xz = vWorldPos.xz;

        // 1. Hardware-filtered Poseidon Detail Texture for ultra-crisp glossy capillary ripples
        //    AND cellular bubble-raft foam (3 taps per scale, ZERO procedural FBM loops!)
        vec2 driftA = uWindDir * uTime * 0.065;
        vec2 driftB = vec2(-uWindDir.y, uWindDir.x) * uTime * 0.048;
        vec2 uvCoarse = xz * 0.16 - driftA;
        vec2 uvFine   = xz * 0.52 + driftB;
        float stepUV  = 0.012;

        vec4 tapC0 = texture2D(uDetailTex, uvCoarse);
        vec4 tapCX = texture2D(uDetailTex, uvCoarse + vec2(stepUV, 0.0));
        vec4 tapCZ = texture2D(uDetailTex, uvCoarse + vec2(0.0, stepUV));

        vec4 tapF0 = texture2D(uDetailTex, uvFine);
        vec4 tapFX = texture2D(uDetailTex, uvFine + vec2(stepUV, 0.0));
        vec4 tapFZ = texture2D(uDetailTex, uvFine + vec2(0.0, stepUV));

        // Reconstruct smooth multi-scale ripple slopes from B & A channels
        float hC0 = tapC0.b + 0.65 * tapC0.a;
        float hCX = tapCX.b + 0.65 * tapCX.a;
        float hCZ = tapCZ.b + 0.65 * tapCZ.a;
        vec2 slopeC = vec2(hCX - hC0, hCZ - hC0) * 9.5;

        float hF0 = tapF0.b + 0.72 * tapF0.a;
        float hFX = tapFX.b + 0.72 * tapFX.a;
        float hFZ = tapFZ.b + 0.72 * tapFZ.a;
        vec2 slopeF = vec2(hFX - hF0, hFZ - hF0) * 6.8 * nearDetail;

        vec2 microSlope = (slopeC + slopeF) * (0.28 + 0.42 * nearDetail);

        // 2. Dynamic concentric ripples from blooming flowers & swimming waterbirds
        vec2 ringSlope = vec2(0.0);
        float ringFoam = 0.0;
        if (dist < 42.0) {
          for (int i = 0; i < ${MAX_RIPPLES}; i++) {
            vec4 rp = uRipples[i];
            float age = uTime - rp.z;
            if (age > 0.0 && age < 6.5 && rp.w > 0.01) {
              vec2 d = xz - rp.xy;
              float r2 = dot(d, d);
              if (r2 < 95.0) {
                float r = sqrt(r2);
                float front = age * 1.45;
                float diff = r - front;
                if (abs(diff) < 2.2 && r > 0.02) {
                  float band = exp(-diff * diff * 2.5) * exp(-age * 0.48) * rp.w;
                  float osc = cos(diff * 11.5);
                  ringSlope += (d / r) * osc * band * 0.52;
                  ringFoam += max(0.0, osc) * band * 0.16;
                }
              }
            }
          }
        }

        // 3. Sailboat Kelvin wake & persistent foam trail
        float wakeFoam = 0.0;
        vec2 wakeSlope = vec2(0.0);
        vec2 toBoat = xz - uBoatPos.xz;
        float bowDist2 = dot(toBoat, toBoat);
        if (bowDist2 < 1400.0) {
          for (int i = 0; i < ${MAX_WAKE}; i++) {
            vec4 wk = uWake[i];
            float age = uTime - wk.z;
            if (age > 0.0 && age < 9.5 && wk.w > 0.01) {
              vec2 d = xz - wk.xy;
              float r2 = dot(d, d);
              if (r2 < 105.0) {
                float r = sqrt(r2);
                float spread = 0.72 + age * 0.52;
                float life = clamp(1.0 - age / 9.5, 0.0, 1.0);
                float ring = exp(-pow((r - spread * 0.55) / (0.65 + age * 0.28), 2.0));
                wakeFoam += ring * life * 0.58 * wk.w;
                if (r > 0.05) {
                  wakeSlope += (d / r) * sin((r - spread * 0.55) * 5.8) * ring * life * 0.25;
                }
              }
            }
          }
        }
        float bowDist = sqrt(bowDist2);
        float hullFoam = exp(-pow((bowDist - 2.3) * 0.85, 2.0)) * 0.62;

        // Combine wave + micro-ripples + flower rings + wake into final normal
        vec3 N = normalize(vWaveNormal + vec3(-microSlope.x - ringSlope.x - wakeSlope.x, 0.0, -microSlope.y - ringSlope.y - wakeSlope.y));
        N = normalize(mix(N, vec3(0.0, 1.0, 0.0), farFlatten));

        // =====================================================================
        // PATH A: UNDERWATER VIEW LOOKING UP AT SURFACE (!gl_FrontFacing or submerged)
        // True NaN-safe Snell's Window (48.27° cone) + liquid-mercury turquoise TIR!
        // =====================================================================
        if (!gl_FrontFacing || uCameraY < -0.02) {
          vec3 Ndown = -N;
          float cosI = clamp(dot(Ndown, V), 0.0, 1.0);
          float tir = fresnelDielectric(cosI, 1.34);

          // NaN-SAFE refraction: refract() returns vec3(0) past critical angle -> guard strictly!
          vec3 refrDir = refract(-V, Ndown, 1.34);
          float refrLen2 = dot(refrDir, refrDir);
          vec3 skyThru = vec3(0.04, 0.34, 0.45);
          if (refrLen2 > 1e-4) {
            vec3 safeRefr = refrDir / sqrt(refrLen2);
            vec3 skyDir = normalize(vec3(safeRefr.x, max(safeRefr.y, 0.03), safeRefr.z));
            skyThru = samplePhotographicSky(uSkyTex, skyDir, sunDir, uTime, uSkyYaw, 1.0);
            skyThru *= vec3(0.76, 1.04, 1.08);
            float sunBurst = pow(max(dot(skyDir, sunDir), 0.0001), 32.0) * 3.5;
            skyThru += vec3(1.8, 1.45, 0.92) * sunBurst;
          }

          // Total internal reflection outside Snell's window: deep shimmering teal-sapphire ceiling
          float caust = evalCaustics(xz * 0.68 + N.xz * 2.0, uTime);
          vec3 deepRefl = mix(
            vec3(0.012, 0.16, 0.28),
            vec3(0.08, 0.46, 0.58),
            clamp(caust * 0.48 + (1.0 - cosI) * 0.32, 0.0, 1.0)
          );

          vec3 uwSurface = mix(skyThru * 0.85, deepRefl, tir);
          float uwFog = 1.0 - exp(-dist * 0.038);
          vec3 uwFogCol = vec3(0.014, 0.21, 0.33);
          uwSurface = mix(uwSurface, uwFogCol, clamp(uwFog, 0.0, 0.96));

          gl_FragColor = vec4(clamp(uwSurface, vec3(0.0), vec3(10.0)), 1.0);
          return;
        }

        // =====================================================================
        // PATH B: ABOVE-WATER PHOTOREALISTIC GOLDEN-HOUR & TURQUOISE OCEAN
        // =====================================================================
        float cosNV = clamp(dot(N, V), 0.001, 1.0);
        float fresnel = fresnelDielectric(cosNV, 1.0 / 1.34);

        // Reflect the REAL photographic Poly Haven cumulus sunset sky!
        vec3 R = reflect(-V, N);
        R.y = max(R.y, 0.008);
        vec3 reflSky = samplePhotographicSky(uSkyTex, R, sunDir, uTime, uSkyYaw, 0.0) * 0.92;

        // Refracted shallow vs deep ocean body (Beer-Lambert absorption):
        // Rich jewel-turquoise floral cove (so white lilies & pink petals POP!) + deep oceanic indigo-slate swells!
        float shallowMask = smoothstep(26.0, 2.5, length(xz - vec2(1.5, 4.0)));
        float waterDepth = mix(10.5, 2.6, shallowMask);
        vec2 seabedXZ = xz + N.xz * waterDepth * 0.32;
        float caust = evalCaustics(seabedXZ, uTime) * nearDetail;

        vec3 turquoiseSand = vec3(0.06, 0.34, 0.44) + vec3(0.18, 0.52, 0.58) * caust * 0.72;
        vec3 goldenSand    = vec3(0.28, 0.19, 0.08) + vec3(0.68, 0.44, 0.14) * caust * 0.78;
        float sunFace = smoothstep(-0.15, 0.70, dot(normalize(vec2(-V.x, -V.z)), normalize(sunDir.xz)));
        vec3 sandLit = mix(turquoiseSand, goldenSand, sunFace * 0.45);

        vec3 absorb = exp(-vec3(0.45, 0.18, 0.11) * waterDepth);
        vec3 deepOceanCol = mix(vec3(0.008, 0.065, 0.115), vec3(0.02, 0.17, 0.26), shallowMask);
        vec3 waterBody = mix(deepOceanCol, sandLit, absorb * (0.42 + 0.58 * shallowMask));

        // Backlit Subsurface Scattering (Henyey-Greenstein):
        // Thin wave crests facing the low golden sun glow molten AMBER-GOLD!
        float backLight = clamp(dot(V, -sunDir), 0.0, 1.0);
        float hg = hgForward(0.58, dot(-V, sunDir));
        float crestHeight = smoothstep(0.02, 0.65, vWaveHeight) * clamp(vCrest * 0.75 + 0.18, 0.0, 1.4);
        float lipThinness = smoothstep(0.10, 0.85, crestHeight + vHeroMask * 0.85);

        vec3 sssTurquoise = vec3(0.02, 0.36, 0.38);
        vec3 sssGolden = vec3(1.45, 0.54, 0.06);
        vec3 sssTint = mix(sssTurquoise, sssGolden, clamp(pow(max(backLight, 0.0001), 1.6) * 0.95 + vHeroMask * 0.7, 0.0, 1.0));
        vec3 sss = sssTint * (0.18 + 1.15 * hg) * lipThinness * (0.45 + 0.85 * vHeroMask);
        waterBody += sss;

        // Physically grounded Fresnel blend (keep steep angles deeply transparent/turquoise!)
        vec3 col = mix(waterBody, reflSky, clamp(fresnel * 0.96, 0.02, 0.92));

        // Crisp molten-gold sun reflection path (tight sparkling core, zero milky washout!)
        vec3 H = normalize(sunDir + V);
        float ndh = max(dot(N, H), 0.0001);
        float specCore  = pow(ndh, 760.0) * 6.5;
        float specMid   = pow(ndh, 110.0) * 0.95;
        float specBroad = pow(ndh, 24.0) * 0.12;
        col += vec3(1.75, 0.88, 0.28) * (specCore + specMid + specBroad);

        // Crisp sparkling diamond sun glitter winking across moving capillary ripples!
        float glintField = tapF0.a * tapC0.b;
        float sunAlign = pow(max(dot(R, sunDir), 0.0001), 18.0);
        float sparkle = smoothstep(0.36, 0.54, glintField) * (0.25 + 2.6 * sunAlign) * nearDetail;
        float coveSparkle = smoothstep(0.42, 0.58, glintField) * shallowMask * 0.95 * nearDetail;
        col += vec3(2.8, 1.95, 0.95) * (sparkle * 1.7 + coveSparkle * 1.1);

        // Poseidon Cellular Bubble-Raft Sea Foam (with 3D bubble micro-relief lighting!)
        float cellRaft = tapC0.r * 0.55 + tapF0.g * 0.45;
        float foamCarve = smoothstep(0.34, 0.66, cellRaft);
        float crestFoam = smoothstep(0.68, 1.22, vCrest + vHeroMask * 0.45) * foamCarve;
        float totalWake = clamp((wakeFoam + hullFoam) * (0.45 + 0.85 * foamCarve), 0.0, 1.0);
        float foamAmt = clamp((crestFoam * 0.78 + totalWake + ringFoam) * uFoamDetail, 0.0, 0.92);

        float reliefGrad = clamp(((tapFX.g - tapF0.g) + (tapFZ.g - tapF0.g)) * 9.0, -0.35, 0.45);
        float foamSun = clamp(dot(N, sunDir) * 0.65 + 0.45 + reliefGrad, 0.2, 1.2);
        vec3 foamShadowCol = vec3(0.24, 0.30, 0.38);
        vec3 foamLitCol = vec3(1.22, 0.92, 0.68);
        vec3 foamCol = mix(foamShadowCol, foamLitCol, clamp(foamSun, 0.0, 1.0));
        col = mix(col, foamCol, foamAmt);

        // Seamless golden horizon mist
        float horizonFog = 1.0 - exp(-pow(dist * 0.0028, 1.55));
        vec3 horizDir = normalize(vec3(-V.x, 0.025, -V.z));
        vec3 fogSky = samplePhotographicSky(uSkyTex, horizDir, sunDir, uTime, uSkyYaw, 0.0);
        col = mix(col, fogSky, clamp(horizonFog, 0.0, 0.98));

        gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(12.0)), 1.0);
      }
    `,
  });

  const oceanMesh = new THREE.Mesh(buildOceanGeometry(quality.oceanSegments), oceanMat);
  oceanMesh.frustumCulled = false;
  group.add(oceanMesh);

  // -------------------------------------------------------------------------
  // 2. Underwater CC0 Rippled Sand Seabed (`coast_sand_01`) + Dancing Caustics
  // -------------------------------------------------------------------------
  const seabedGeom = new THREE.PlaneGeometry(240, 240, 96, 96);
  seabedGeom.rotateX(-Math.PI / 2);
  const sbPos = seabedGeom.attributes.position;
  for (let i = 0; i < sbPos.count; i++) {
    const x = sbPos.getX(i);
    const z = sbPos.getZ(i);
    const dune = Math.sin(x * 0.18) * Math.cos(z * 0.15) * 0.52 + Math.sin(x * 0.52 + z * 0.38) * 0.14;
    const reef = Math.max(0, Math.sin(x * 0.11 + 1.4) * Math.cos(z * 0.12 - 0.8) - 0.46) * 3.4;
    sbPos.setY(i, -7.4 + dune + reef);
  }
  seabedGeom.computeVertexNormals();

  const seabedUniforms = {
    uTime: { value: 0 },
    uSandDiff: { value: sandDiffuseTex },
    uSandNorm: { value: sandNormalTex },
  };
  const seabedMat = new THREE.ShaderMaterial({
    uniforms: seabedUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uTime;
      uniform sampler2D uSandDiff;
      uniform sampler2D uSandNorm;
      varying vec3 vWorldPos;
      varying vec3 vNormal;

      ${CAUSTICS_GLSL}

      void main() {
        float dist = length(cameraPosition - vWorldPos);
        vec2 sandUV = vWorldPos.xz * 0.18;
        vec3 texSand = texture2D(uSandDiff, sandUV).rgb;
        vec3 texNor  = texture2D(uSandNorm, sandUV).rgb * 2.0 - 1.0;

        float rockMask = smoothstep(-6.5, -5.2, vWorldPos.y);
        // Tint real CC0 sand texture under sunlit turquoise water
        vec3 sandCol = mix(texSand * vec3(0.68, 1.02, 1.06), vec3(0.05, 0.18, 0.24), rockMask);
        float nSlope = clamp(vNormal.y + texNor.z * 0.18, 0.25, 1.0);

        // Luminous dancing caustics projected across the real rippled sand!
        float c1 = evalCaustics(vWorldPos.xz, uTime);
        float c2 = evalCaustics(vWorldPos.xz * 0.65 + vec2(3.1, -2.4), uTime * 0.78);
        float caustic = (c1 * 0.78 + c2 * 0.45) * nSlope;

        vec3 lit = sandCol * 0.52
          + vec3(0.62, 0.96, 1.0) * caustic * mix(0.95, 0.32, rockMask)
          + vec3(0.45, 0.34, 0.12) * pow(max(caustic, 0.0001), 2.0) * 0.45;

        float fog = 1.0 - exp(-dist * 0.038);
        vec3 fogCol = vec3(0.014, 0.21, 0.33);
        vec3 col = mix(lit, fogCol, clamp(fog, 0.0, 0.96));

        gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(10.0)), 1.0);
      }
    `,
  });
  group.add(new THREE.Mesh(seabedGeom, seabedMat));

  // -------------------------------------------------------------------------
  // 3. Volumetric Underwater God Rays (piercing down from sunlit surface)
  // -------------------------------------------------------------------------
  const godRayGroup = new THREE.Group();
  const godRayUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 1.0 },
  };
  const godRayMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: godRayUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vDist;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDist = length(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      varying float vDist;
      void main() {
        float horiz = pow(max(sin(vUv.x * 3.14159265), 0.0001), 2.4);
        float vert = smoothstep(0.0, 0.48, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
        float shimmer = 0.65 + 0.35 * sin(vUv.x * 16.0 + uTime * 0.85 + vUv.y * 3.0);
        float fadeDist = smoothstep(1.5, 5.5, vDist) * (1.0 - smoothstep(22.0, 54.0, vDist));
        float alpha = horiz * vert * shimmer * fadeDist * 0.20 * uOpacity;
        vec3 col = mix(vec3(0.24, 0.86, 0.96), vec3(1.0, 0.94, 0.72), vUv.y * 0.55);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  function populateGodRays(count) {
    while (godRayGroup.children.length) godRayGroup.remove(godRayGroup.children[0]);
    const planeGeom = new THREE.PlaneGeometry(2.8, 12.0);
    for (let i = 0; i < count; i++) {
      const ray = new THREE.Mesh(planeGeom, godRayMat);
      const angle = (i / count) * Math.PI * 2 + i * 0.7;
      const radius = 1.8 + (i % 5) * 3.1;
      ray.position.set(Math.cos(angle) * radius + 1.5, -4.0, Math.sin(angle) * radius + 2.0);
      ray.rotation.y = angle * 0.8;
      ray.rotation.z = -0.22 + ((i % 3) - 1) * 0.06;
      ray.rotation.x = 0.14;
      ray.scale.set(0.75 + (i % 4) * 0.32, 1.0, 1.0);
      godRayGroup.add(ray);
    }
  }
  populateGodRays(quality.godRayCount);
  group.add(godRayGroup);

  // -------------------------------------------------------------------------
  // 4. GPU-Instanced Underwater Rising Bubbles
  // -------------------------------------------------------------------------
  const maxBubbles = 280;
  const bubbleGeom = new THREE.SphereGeometry(0.055, 8, 8);
  const bubbleMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uOpacity: { value: 1.0 } },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * mat3(instanceMatrix) * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uOpacity;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        float fres = pow(max(1.0 - max(dot(vNormalView, vViewDir), 0.0), 0.0001), 2.2);
        float spec = pow(max(dot(vNormalView, normalize(vec3(0.3, 0.85, 0.5))), 0.0001), 20.0);
        vec3 col = vec3(0.65, 0.96, 1.0) * fres + vec3(1.5, 1.4, 1.1) * spec;
        float a = clamp(fres * 0.72 + spec * 0.95, 0.0, 0.95) * uOpacity;
        gl_FragColor = vec4(col, a);
      }
    `,
  });

  const bubbleMesh = new THREE.InstancedMesh(bubbleGeom, bubbleMat, maxBubbles);
  bubbleMesh.frustumCulled = false;
  const bubbleSeeds = [];
  for (let i = 0; i < maxBubbles; i++) {
    const inStream = i < maxBubbles * 0.45;
    bubbleSeeds.push({
      x: inStream ? Math.sin(i * 1.7) * 0.9 + 1.8 : (Math.random() - 0.5) * 24 + 2.0,
      z: inStream ? Math.cos(i * 1.3) * 0.9 + 3.0 : (Math.random() - 0.5) * 22 + 2.0,
      yOffset: Math.random() * 7.4,
      speed: 0.42 + Math.random() * 0.65,
      size: 0.35 + Math.random() * 1.15,
      wobble: 0.4 + Math.random() * 1.2,
      phase: Math.random() * Math.PI * 2,
    });
  }
  bubbleMesh.count = quality.bubbleCount;
  group.add(bubbleMesh);

  const dummy = new THREE.Object3D();

  function applyQuality(q) {
    oceanMesh.geometry.dispose();
    oceanMesh.geometry = buildOceanGeometry(q.oceanSegments);
    oceanUniforms.uWaveCount.value = q.waveCount;
    oceanUniforms.uFoamDetail.value = q.foamDetail;
    bubbleMesh.count = q.bubbleCount;
    populateGodRays(q.godRayCount);
  }

  function update(time, camera, boatState) {
    const camY = camera.position.y;
    oceanUniforms.uTime.value = time;
    oceanUniforms.uCameraY.value = camY;
    seabedUniforms.uTime.value = time;

    if (boatState) {
      oceanUniforms.uBoatPos.value.copy(boatState.position);
    }

    const uwVis = THREE.MathUtils.clamp(1.0 - THREE.MathUtils.smoothstep(camY, -0.35, 1.2), 0, 1);
    godRayUniforms.uTime.value = time;
    godRayUniforms.uOpacity.value = uwVis;
    godRayGroup.visible = uwVis > 0.01;

    const bubbleVis = THREE.MathUtils.clamp(1.0 - THREE.MathUtils.smoothstep(camY, 0.2, 4.5), 0.12, 1.0);
    bubbleMat.uniforms.uOpacity.value = bubbleVis;

    for (let i = 0; i < bubbleMesh.count; i++) {
      const b = bubbleSeeds[i];
      const y = -7.3 + ((b.yOffset + time * b.speed) % 7.25);
      dummy.position.set(
        b.x + Math.sin(time * b.wobble + b.phase) * 0.16,
        y,
        b.z + Math.cos(time * b.wobble * 0.8 + b.phase) * 0.16
      );
      dummy.scale.setScalar(b.size * (0.7 + 0.3 * ((y + 7.3) / 7.25)));
      dummy.updateMatrix();
      bubbleMesh.setMatrixAt(i, dummy.matrix);
    }
    bubbleMesh.instanceMatrix.needsUpdate = true;
  }

  function setSkyTexture(tex, yaw) {
    oceanUniforms.uSkyTex.value = tex;
    oceanUniforms.uSkyYaw.value = yaw;
  }

  return { group, oceanUniforms, applyQuality, update, setSkyTexture };
}
