import * as THREE from 'three';
import { HDR_SKY_GLSL } from './sky.js';

/**
 * Dedicated 3D Curling Molten-Gold Breaking Barrel Wave + Illuminated Sunlit Spray!
 *
 * Standard FFT/Gerstner ocean heightfields `y = f(x, z)` mathematically cannot fold
 * over into a hollow curling ocean barrel (like reference b88794f5).
 *
 * This specialized breaking-wave mesh rises seamlessly out of the ocean surface,
 * curls over into a glowing translucent molten-amber tube backlit by the low golden
 * sun, erupts with thick irregular lacy white crest foam along its tumbling lip,
 * and throws hundreds of sunlit golden spray droplets downwind!
 */

function createBarrelWaveGeometry(segU = 84, segV = 48) {
  // Parameterized surface:
  // u in [-1, 1] along wave crest length (~30m wide, tapering smoothly into the sea at ends)
  // v in [0, 1] across cross-section: back slope -> rising hollow face -> curling lip!
  const geom = new THREE.PlaneGeometry(1, 1, segU, segV);
  const pos = geom.attributes.position;
  const uvs = geom.attributes.uv;

  // Store clean (u, v) in position so the vertex shader animates the continuous rolling curl smoothly!
  for (let i = 0; i < pos.count; i++) {
    const u = (uvs.getX(i) - 0.5) * 2.0; // -1..1
    const v = uvs.getY(i);               // 0..1
    pos.setXYZ(i, u, v, 0);
  }
  return geom;
}

export function createBreakingWaveSystem({ sunDir, skyTexture, skyYawOffset, detailTexture, quality }) {
  const group = new THREE.Group();

  // Position the hero golden breaking wave in the sunlit midground-left showcase corridor,
  // angled so the open hollow curling barrel faces the camera while the low sun backlights it!
  const waveCenter = new THREE.Vector3(-17.5, -0.25, -18.0);
  group.position.copy(waveCenter);
  group.rotation.y = 0.64;

  const waveGeom = createBarrelWaveGeometry(96, 56);
  const waveUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
    uSkyTex: { value: skyTexture },
    uSkyYaw: { value: skyYawOffset },
    uDetailTex: { value: detailTexture },
  };

  const waveMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
    uniforms: waveUniforms,
    vertexShader: /* glsl */ `
      precision highp float;
      uniform float uTime;
      varying vec2 vWaveUV;
      varying vec3 vWorldPos;
      varying vec3 vNormalWorld;
      varying float vThinness;
      varying float vLipMask;
      varying float vEdgeFade;

      // Parametric hollow curling ocean barrel profile facing +Z (asymmetric, organic surf crest!)
      vec3 evalBarrelPoint(float u, float v, float t) {
        // Asymmetric peaking wave envelope (higher curling shoulder on left, peeling lower on right)
        float asym = pow(max(0.0, cos((u + 0.14) * 1.48)), 1.35) * smoothstep(-1.0, -0.6, u) * smoothstep(1.0, 0.55, u);
        float jagged = sin(u * 7.5 + t * 0.6) * 0.24 + sin(u * 15.0 - t * 1.1) * 0.12 + cos(u * 23.0 + t * 0.8) * 0.06;
        float peel = sin(t * 0.45 - u * 1.1) * 0.5 + 0.5;
        float height = max(0.15, (3.2 + 0.55 * peel + jagged) * asym);

        float x = u * 17.0;
        float z, y;
        if (v < 0.28) {
          float s = v / 0.28;
          z = mix(4.6, 0.8, s);
          y = mix(-0.35, height * 0.22, s * s);
        } else {
          float s = (v - 0.28) / 0.72;
          float ang = mix(-0.35, 2.52, s);
          float radZ = 2.45 * (0.45 + 0.55 * asym);
          float radY = height * 0.52;
          z = 1.65 - cos(ang) * radZ;
          y = height * 0.48 + sin(ang) * radY;
          z += smoothstep(0.58, 1.0, s) * (1.2 + jagged * 0.45) * asym;
          y -= smoothstep(0.74, 1.0, s) * 0.58 * asym;
        }

        float faceRipple = sin(u * 9.0 + v * 16.0 - t * 2.5) * 0.085
                         + sin(u * 19.0 - v * 25.0 + t * 3.2) * 0.045;
        y += faceRipple * asym * smoothstep(0.08, 0.7, v);
        z += sin(u * 5.0 - t * 1.2) * 0.34 * asym;

        return vec3(x, y, z);
      }

      void main() {
        float u = position.x;
        float v = position.y;
        vWaveUV = vec2(u * 0.5 + 0.5, v);

        vec3 p0 = evalBarrelPoint(u, v, uTime);
        vec3 pu = evalBarrelPoint(u + 0.015, v, uTime);
        vec3 pv = evalBarrelPoint(u, min(v + 0.015, 1.0), uTime);
        vec3 nLocal = normalize(cross(pu - p0, pv - p0));

        vec4 wp = modelMatrix * vec4(p0, 1.0);
        vWorldPos = wp.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * nLocal);

        float endEnv = pow(max(0.0, cos(u * 1.5707963)), 1.2);
        // Thinness peaks inside the backlit hollow golden barrel wall & arching crest!
        vThinness = smoothstep(0.24, 0.84, v) * endEnv;
        vLipMask  = smoothstep(0.74, 0.99, v) * endEnv;
        vEdgeFade = smoothstep(-0.98, -0.76, u) * smoothstep(0.98, 0.76, u) * smoothstep(0.0, 0.14, v);

        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform float uTime;
      uniform vec3 uSunDir;
      uniform sampler2D uSkyTex;
      uniform float uSkyYaw;
      uniform sampler2D uDetailTex;

      varying vec2 vWaveUV;
      varying vec3 vWorldPos;
      varying vec3 vNormalWorld;
      varying float vThinness;
      varying float vLipMask;
      varying float vEdgeFade;

      ${HDR_SKY_GLSL}

      void main() {
        vec3 sunDir = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 baseN = normalize(gl_FrontFacing ? vNormalWorld : -vNormalWorld);

        // Glassy liquid striations racing up the inside of the hollow golden barrel (like b88794f5!)
        vec2 flowUV1 = vec2(vWaveUV.x * 5.5, vWaveUV.y * 4.2 - uTime * 0.62);
        vec2 flowUV2 = vec2(vWaveUV.x * 12.0 + 0.3, vWaveUV.y * 9.0 - uTime * 1.05);
        vec4 d1 = texture2D(uDetailTex, flowUV1);
        vec4 d2 = texture2D(uDetailTex, flowUV2);
        vec4 d1x = texture2D(uDetailTex, flowUV1 + vec2(0.014, 0.0));
        vec4 d1y = texture2D(uDetailTex, flowUV1 + vec2(0.0, 0.014));

        vec2 striationSlope = vec2(d1x.b - d1.b, d1y.b - d1.b) * 7.8;
        vec3 N = normalize(baseN + vec3(striationSlope.x, striationSlope.y * 0.5, striationSlope.y));

        float cosNV = clamp(dot(N, V), 0.001, 1.0);
        float fresnel = clamp(0.02 + 0.98 * pow(1.0 - cosNV, 4.0), 0.02, 0.88);
        vec3 R = reflect(-V, N);
        R.y = max(R.y, 0.01);
        vec3 reflSky = samplePhotographicSky(uSkyTex, R, sunDir, uTime, uSkyYaw, 0.0) * 0.85;

        // RICH MOLTEN HONEY-AMBER TRANSLUCENT WAVE BARREL (deep burnt bronze -> glowing gold core!)
        float backLit = pow(max(dot(V, -sunDir) * 0.5 + 0.5, 0.0001), 1.5);
        vec3 deepBronze  = vec3(0.09, 0.045, 0.02);
        vec3 moltenAmber = vec3(1.55, 0.52, 0.02);
        vec3 liquidGold  = vec3(2.85, 1.48, 0.18);

        float ribGlow = smoothstep(0.25, 0.72, d1.b * 0.6 + d2.a * 0.4);
        vec3 body = mix(deepBronze, moltenAmber, clamp(vThinness * (0.85 + 0.4 * backLit), 0.0, 1.0));
        body += liquidGold * pow(max(vThinness, 0.0001), 1.9) * (0.45 + 0.75 * ribGlow) * backLit;

        vec3 col = mix(body, reflSky * vec3(1.25, 0.88, 0.56), fresnel * 0.58);

        // Blazing glassy specular veins along the curved liquid ribs
        vec3 H = normalize(sunDir + V);
        float spec = pow(max(dot(N, H), 0.0001), 180.0) * 4.2 + pow(max(dot(N, H), 0.0001), 32.0) * 0.75;
        col += vec3(2.6, 1.55, 0.48) * spec;

        // Thick frothy irregular white-and-gold tumbling foam along the curling lip & barrel crest!
        float cellFoam = d1.r * 0.52 + d2.g * 0.48;
        float tornCrest = smoothstep(0.12, 0.56, vLipMask * 1.55 + (cellFoam - 0.34) * 1.35);
        float streakFoam = smoothstep(0.50, 0.82, d2.g) * smoothstep(0.38, 0.86, vWaveUV.y) * 0.55;
        float foam = clamp(tornCrest + streakFoam, 0.0, 0.98);

        // 3D bubble-raft micro-relief shading on the foam lip
        float foamRelief = clamp(((d1x.r - d1.r) + (d1y.r - d1.r)) * 10.0, -0.35, 0.45);
        float foamLit = clamp(dot(N, sunDir) * 0.55 + 0.50 + foamRelief, 0.16, 1.15);
        vec3 foamCol = mix(vec3(0.28, 0.32, 0.42), vec3(1.52, 1.16, 0.82), clamp(foamLit, 0.0, 1.0));
        col = mix(col, foamCol, foam);

        // Aggressively tattered lacy foam silhouette along the breaking top lip (no smooth ribbon!)
        float lipErode = 1.0 - smoothstep(0.76, 0.99, vWaveUV.y) * smoothstep(0.68, 0.24, cellFoam);
        float alpha = clamp(vEdgeFade * lipErode, 0.0, 1.0);
        if (alpha < 0.03) discard;

        gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(12.0)), alpha);
      }
    `,
  });

  const waveMesh = new THREE.Mesh(waveGeom, waveMat);
  waveMesh.frustumCulled = false;
  group.add(waveMesh);

  // -------------------------------------------------------------------------
  // Dense Backlit Golden Illuminated Spray & Sea Mist Bursting Off Curling Lip
  // -------------------------------------------------------------------------
  const maxSpray = 640;
  const sprayPos = new Float32Array(maxSpray * 3);
  const spraySeed = new Float32Array(maxSpray * 4);
  for (let i = 0; i < maxSpray; i++) {
    spraySeed[i * 4 + 0] = (Math.random() - 0.5) * 1.9 - 0.12;
    spraySeed[i * 4 + 1] = Math.random();
    spraySeed[i * 4 + 2] = 0.65 + Math.random() * 1.85;
    spraySeed[i * 4 + 3] = Math.random();
  }
  const sprayGeom = new THREE.BufferGeometry();
  sprayGeom.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
  sprayGeom.setAttribute('aSeed', new THREE.BufferAttribute(spraySeed, 4));

  const sprayUniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.75) },
    uOpacity: { value: 1.0 },
  };
  const sprayMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: sprayUniforms,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vLife;
      varying float vIsMist;
      void main() {
        float u = aSeed.x;
        float asym = pow(max(0.0, cos((u + 0.14) * 1.48)), 1.3);
        float life = fract(uTime * (0.30 + aSeed.w * 0.18) + aSeed.y);
        vLife = life;
        vIsMist = smoothstep(1.3, 2.2, aSeed.z);

        // Launch off the pitching golden wave lip and explode into backlit mist plumes!
        float x = u * 15.5 + (aSeed.w - 0.5) * life * 2.8;
        float crestH = 2.65 * asym + 0.45;
        float y = crestH + life * (1.55 + aSeed.w * 1.45) - life * life * 1.4;
        float z = 1.6 + life * (1.2 + aSeed.w * 1.8) - vIsMist * life * 3.8;

        vec4 mvPos = modelViewMatrix * vec4(x, y, z, 1.0);
        gl_Position = projectionMatrix * mvPos;
        gl_PointSize = clamp((28.0 * aSeed.z * (0.65 + 0.85 * life) * uPixelRatio) / max(-mvPos.z, 1.0), 2.0, 28.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uOpacity;
      varying float vLife;
      varying float vIsMist;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        if (r > 0.5) discard;
        float soft = pow(max(1.0 - r * 2.0, 0.0001), mix(1.4, 2.5, vIsMist));
        float env = sin(vLife * 3.14159265);
        // Backlit golden-white sunlit spray droplets & warm mist haze
        vec3 col = mix(vec3(2.4, 1.65, 0.85), vec3(1.55, 1.05, 0.55), vIsMist);
        float alpha = soft * env * mix(0.62, 0.24, vIsMist) * uOpacity;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const sprayPoints = new THREE.Points(sprayGeom, sprayMat);
  sprayPoints.frustumCulled = false;
  sprayGeom.setDrawRange(0, Math.min(maxSpray, quality.sprayCount));
  group.add(sprayPoints);

  function applyQuality(q) {
    sprayGeom.setDrawRange(0, Math.min(maxSpray, q.sprayCount));
  }

  function update(time, camera) {
    waveUniforms.uTime.value = time;
    sprayUniforms.uTime.value = time;
    const above = THREE.MathUtils.smoothstep(camera.position.y, -0.25, 0.55);
    sprayUniforms.uOpacity.value = above;
    group.visible = camera.position.y > -0.6;
  }

  function setSkyTexture(tex, yaw) {
    waveUniforms.uSkyTex.value = tex;
    waveUniforms.uSkyYaw.value = yaw;
  }

  // Expose world-space focus point right inside the glowing golden barrel for the cinematographer
  function getFocusPoint(out = new THREE.Vector3()) {
    return out.set(waveCenter.x + 1.0, 1.35, waveCenter.z + 1.5);
  }

  return { group, applyQuality, update, setSkyTexture, getFocusPoint };
}
