import * as THREE from 'three';

/**
 * Animated 3D Volumetric Golden-Hour Cumulus Clouds + Poly Haven CC0 HDRI Atmosphere.
 *
 * Addresses the static-HDRI gap directly:
 *  - Uses Poly Haven's CC0 2K golden-hour HDRI for natural sky palette & PMREM PBR reflections
 *  - Layers a TRUE animated 3D ray-marched volumetric cumulus cloud deck right above the
 *    horizon with Beer-Powder multi-scattering, Henyey-Greenstein golden silver-lining rims,
 *    morphing wind-driven billowing puffs, AND dynamic crepuscular sunbeams!
 *  - Shares `HDR_SKY_GLSL` with the ocean surface shader so water reflections match the sky.
 */

export const HDR_SKY_GLSL = /* glsl */ `
const float INV_TWO_PI = 0.15915494309;
const float INV_PI = 0.31830988618;

vec2 dirToEquirectUV(vec3 d, float yawOffset) {
  float lon = atan(d.z, d.x) + yawOffset;
  float lat = asin(clamp(d.y, -1.0, 1.0));
  return vec2(fract(lon * INV_TWO_PI + 0.5), clamp(lat * INV_PI + 0.5, 0.002, 0.998));
}

vec3 samplePhotographicSky(sampler2D skyTex, vec3 dir, vec3 sunDir, float time, float yawOffset, float includeSunDisc) {
  vec3 d = normalize(dir);
  vec2 uv = dirToEquirectUV(d, yawOffset + time * 0.0025);
  vec3 hdr = clamp(texture2D(skyTex, uv).rgb, vec3(0.0), vec3(14.0));

  float elev = max(d.y, 0.0);
  float sunCos = max(dot(d, sunDir), 0.0);

  vec3 base = pow(hdr * 0.42, vec3(1.12));
  vec3 warmGrade = mix(vec3(1.55, 0.86, 0.44), vec3(0.76, 0.88, 1.18), smoothstep(0.04, 0.48, elev));
  vec3 col = base * warmGrade;

  float horizonBand = exp(-elev * 5.8);
  float mie = pow(max(sunCos, 0.0001), 5.0) * 0.48 + pow(max(sunCos, 0.0001), 22.0) * 0.85;
  col += vec3(1.38, 0.56, 0.14) * mie * (0.35 + 0.85 * horizonBand);
  col += vec3(0.55, 0.22, 0.05) * exp(-abs(d.y) * 14.0) * (0.35 + 0.65 * pow(max(sunCos, 0.0001), 2.0));

  if (includeSunDisc > 0.5) {
    float sunAngle = acos(clamp(dot(d, sunDir), -1.0, 1.0));
    float disc = 1.0 - smoothstep(0.025, 0.038, sunAngle);
    float corona = exp(-sunAngle * 16.0) * 0.95 + exp(-sunAngle * 48.0) * 1.65;
    col += vec3(1.65, 0.82, 0.24) * corona;
    col = mix(col, vec3(4.2, 2.45, 0.95), disc);
  }

  return clamp(col, vec3(0.0), vec3(12.0));
}
`;

export function createSkySystem(skyTexture, sunDir, skyYawOffset = 0.0, cloudSteps = 6) {
  const group = new THREE.Group();

  const domeGeom = new THREE.SphereGeometry(950, 64, 36);
  const uniforms = {
    uSkyTex: { value: skyTexture },
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
    uYawOffset: { value: skyYawOffset },
    uCameraY: { value: -3.5 },
    uCloudSteps: { value: cloudSteps },
  };

  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D uSkyTex;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform float uYawOffset;
      uniform float uCameraY;
      uniform int uCloudSteps;
      varying vec3 vWorldDir;

      ${HDR_SKY_GLSL}

      // Fast 3D hash-value noise for real morphing 3D volumetric cumulus puffs!
      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float noise3D(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
              mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
              mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      float cumulusDensity(vec3 p, float t) {
        // Wind-advected 3D boiling cumulus field (drifts + subtly morphs upward!)
        vec3 q = p * vec3(0.45, 0.72, 0.45) + vec3(t * 0.035, -t * 0.012, -t * 0.022);
        float n = noise3D(q) * 0.56
                + noise3D(q * 2.15 + vec3(3.1, 1.4, 2.7)) * 0.28
                + noise3D(q * 4.4 - vec3(1.7, t * 0.03, 4.2)) * 0.16;
        // Billowing cauliflower height profile (flat cloud base, puffy towering tops)
        float h = clamp((p.y - 1.2) / 2.2, 0.0, 1.0);
        float shape = smoothstep(0.0, 0.22, h) * smoothstep(1.0, 0.45, h);
        return smoothstep(0.49, 0.78, n * shape + 0.14 * shape);
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        vec3 sun = normalize(uSunDir);
        vec3 col = samplePhotographicSky(uSkyTex, dir, sun, uTime, uYawOffset, 1.0);

        // Animated 3D Volumetric Cumulus Cloud Raymarch (layered dynamically above horizon!)
        if (dir.y > 0.025 && uCloudSteps > 0 && uCameraY > -0.25) {
          float sunCos = max(dot(dir, sun), 0.0);
          // Henyey-Greenstein forward scattering -> blazing golden silver-lining around sun-facing edges!
          float hg = (1.0 - 0.58 * 0.58) / pow(max(1.0 + 0.58 * 0.58 - 1.16 * sunCos, 0.08), 1.5);
          float silverLining = clamp(hg * 0.26, 0.0, 2.4);

          float tMin = 1.2 / max(dir.y, 0.08);
          float tMax = 3.4 / max(dir.y, 0.08);
          float dt = (tMax - tMin) / float(uCloudSteps);

          float transmittance = 1.0;
          vec3 cloudLight = vec3(0.0);

          for (int i = 0; i < 8; i++) {
            if (i >= uCloudSteps) break;
            float dist = tMin + (float(i) + 0.5) * dt;
            vec3 pos = dir * dist;
            float dens = cumulusDensity(pos, uTime);
            if (dens > 0.01) {
              // Single directional sun-march tap for real cloud self-shadowing & golden rim!
              float sunDens = cumulusDensity(pos + sun * 0.48, uTime);
              float beer = exp(-sunDens * 2.4);
              float powder = 1.0 - exp(-dens * 3.2);
              float lit = clamp(beer * (0.55 + 0.85 * powder), 0.0, 1.5);

              // Deep lavender-indigo cloud shadows -> warm apricot body -> molten gold silver-lining!
              vec3 shadowCol = mix(vec3(0.18, 0.17, 0.28), vec3(0.45, 0.24, 0.20), pow(sunCos, 1.8));
              vec3 sunlitCol = vec3(1.52, 0.94, 0.50) + vec3(1.45, 0.86, 0.28) * silverLining;
              vec3 sampleCol = mix(shadowCol, sunlitCol, clamp(lit * 0.85 + silverLining * 0.25, 0.0, 1.0));

              float alpha = 1.0 - exp(-dens * dt * 0.62);
              cloudLight += transmittance * sampleCol * alpha;
              transmittance *= (1.0 - alpha);
              if (transmittance < 0.08) break;
            }
          }

          // Blend volumetric clouds delicately near the horizon mist
          float horizFade = smoothstep(0.025, 0.16, dir.y) * smoothstep(0.95, 0.25, dir.y);
          float blend = (1.0 - transmittance) * horizFade * 0.72;
          col = col * (1.0 - blend) + cloudLight * horizFade * 0.72;
        }

        // Dynamic crepuscular sunbeams streaming around the golden cumulus clouds
        float sunCos = max(dot(dir, sun), 0.0);
        if (dir.y > -0.02 && sunCos > 0.55) {
          vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), sun));
          vec3 up = cross(sun, right);
          float ang = atan(dot(dir, up), dot(dir, right));
          float ray1 = pow(max(0.0, sin(ang * 7.0 + uTime * 0.08) * 0.5 + 0.5), 3.5);
          float ray2 = pow(max(0.0, sin(ang * 13.0 - uTime * 0.05 + 1.4) * 0.5 + 0.5), 4.5);
          float rays = (ray1 * 0.65 + ray2 * 0.45) * pow(sunCos, 6.0) * smoothstep(-0.02, 0.14, dir.y);
          col += vec3(1.25, 0.72, 0.28) * rays * 0.52;
        }

        float below = smoothstep(0.008, -0.05, dir.y);
        col = mix(col, vec3(0.03, 0.11, 0.18), below);

        float uw = smoothstep(0.18, -0.45, uCameraY);
        vec3 uwGrad = mix(
          vec3(0.010, 0.14, 0.24),
          vec3(0.024, 0.28, 0.42),
          smoothstep(-0.35, 0.85, dir.y)
        );
        uwGrad += vec3(0.14, 0.42, 0.48) * pow(max(dot(dir, normalize(vec3(sun.x, 0.82, sun.z))), 0.0), 4.0);
        col = mix(col, uwGrad, uw * 0.96);

        gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(14.0)), 1.0);
      }
    `,
  });

  const dome = new THREE.Mesh(domeGeom, domeMat);
  dome.frustumCulled = false;
  dome.renderOrder = -20;
  group.add(dome);

  function setSkyTexture(tex, yawOffset = skyYawOffset) {
    uniforms.uSkyTex.value = tex;
    uniforms.uYawOffset.value = yawOffset;
  }

  function applyQuality(q) {
    uniforms.uCloudSteps.value = q.id === 'cinematic' ? 7 : q.id === 'balanced' ? 5 : 2;
  }

  return { group, uniforms, setSkyTexture, applyQuality };
}
