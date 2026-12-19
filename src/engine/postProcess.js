import * as THREE from 'three';

/**
 * World-Only NaN-Safe HDR Post-Processing Pipeline:
 *  - Selective golden bokeh Bloom for sparkling water sun-glints & backlit crests
 *  - Subtle prismatic rainbow sunstar flare when looking toward the golden-hour sun
 *    (inspired by reference image_2.png!)
 *  - ACES Filmic tone mapping + crisp display sRGB gamma + subtle natural vignette
 *  - Explicit NaN/Inf guard (`!(c == c)` / clamping) so black bloom squares can NEVER happen!
 */

export class CinematicPostProcessor {
  constructor(renderer) {
    this.renderer = renderer;
    this.bloomEnabled = true;

    const rtOpts = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    };

    this.sceneRT = new THREE.WebGLRenderTarget(1, 1, { ...rtOpts, depthBuffer: true });
    this.bloomA = new THREE.WebGLRenderTarget(1, 1, { ...rtOpts, depthBuffer: false });
    this.bloomB = new THREE.WebGLRenderTarget(1, 1, { ...rtOpts, depthBuffer: false });

    this.fsCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.fsQuad = new THREE.PlaneGeometry(2, 2);

    this.brightMat = new THREE.ShaderMaterial({
      uniforms: {
        uTex: { value: null },
        uThreshold: { value: 1.08 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uTex;
        uniform float uThreshold;
        varying vec2 vUv;
        vec3 sanitize(vec3 c) {
          // Replace any NaN/Inf strictly with zero so bloom can never bleed black tiles!
          return vec3(
            (c.r == c.r && c.r >= 0.0) ? min(c.r, 12.0) : 0.0,
            (c.g == c.g && c.g >= 0.0) ? min(c.g, 12.0) : 0.0,
            (c.b == c.b && c.b >= 0.0) ? min(c.b, 12.0) : 0.0
          );
        }
        void main() {
          vec3 c = sanitize(texture2D(uTex, vUv).rgb);
          float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float soft = smoothstep(uThreshold * 0.78, uThreshold * 1.55, luma);
          gl_FragColor = vec4(c * soft, 1.0);
        }
      `,
    });

    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        uTex: { value: null },
        uDir: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uTex;
        uniform vec2 uDir;
        varying vec2 vUv;
        void main() {
          vec3 sum = texture2D(uTex, vUv).rgb * 0.227027;
          sum += texture2D(uTex, vUv + uDir * 1.384615).rgb * 0.316216;
          sum += texture2D(uTex, vUv - uDir * 1.384615).rgb * 0.316216;
          sum += texture2D(uTex, vUv + uDir * 3.230769).rgb * 0.070270;
          sum += texture2D(uTex, vUv - uDir * 3.230769).rgb * 0.070270;
          gl_FragColor = vec4(clamp(sum, vec3(0.0), vec3(12.0)), 1.0);
        }
      `,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        uSceneTex: { value: this.sceneRT.texture },
        uBloomTex: { value: this.bloomA.texture },
        uBloomStrength: { value: 0.36 },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uSunScreenPos: { value: new THREE.Vector2(0.5, 0.35) },
        uSunVisible: { value: 1.0 },
        uUnderwater: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uSceneTex;
        uniform sampler2D uBloomTex;
        uniform float uBloomStrength;
        uniform vec2 uResolution;
        uniform vec2 uSunScreenPos;
        uniform float uSunVisible;
        uniform float uUnderwater;
        varying vec2 vUv;

        vec3 sanitize(vec3 c) {
          return vec3(
            (c.r == c.r && c.r >= 0.0) ? min(c.r, 16.0) : 0.0,
            (c.g == c.g && c.g >= 0.0) ? min(c.g, 16.0) : 0.0,
            (c.b == c.b && c.b >= 0.0) ? min(c.b, 16.0) : 0.0
          );
        }

        vec3 acesToneMap(vec3 x) {
          const float a = 2.51;
          const float b = 0.03;
          const float c = 2.43;
          const float d = 0.59;
          const float e = 0.14;
          return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
        }

        void main() {
          vec3 hdr = sanitize(texture2D(uSceneTex, vUv).rgb);
          if (uBloomStrength > 0.001) {
            hdr += sanitize(texture2D(uBloomTex, vUv).rgb) * uBloomStrength;
          }

          // Subtle cinematic optical sunstar + restrained prismatic diffraction rays (above water ONLY!)
          if (uSunVisible > 0.01 && uUnderwater < 0.02) {
            float aspect = uResolution.x / max(uResolution.y, 1.0);
            vec2 delta = (vUv - uSunScreenPos) * vec2(aspect, 1.0);
            float dist = length(delta);
            float ang = atan(delta.y, delta.x);

            float spikes = pow(max(abs(cos(ang * 3.0 + 0.42)), 0.0001), 28.0) * exp(-dist * 3.8);
            vec3 prism = 0.65 + 0.35 * cos(vec3(0.0, 2.1, 4.2) + dist * 24.0);
            float anamorphic = exp(-abs(delta.y) * 32.0) * exp(-abs(delta.x) * 2.6) * 0.11;
            float vis = uSunVisible * (1.0 - smoothstep(0.0, 0.02, uUnderwater));

            hdr += (vec3(1.5, 0.92, 0.45) * anamorphic + prism * spikes * 0.42) * clamp(vis, 0.0, 1.0);
          }

          if (uUnderwater > 0.05) {
            hdr = mix(hdr, hdr * vec3(0.76, 1.04, 1.14), uUnderwater * 0.40);
          }

          vec3 col = acesToneMap(hdr * 0.88);
          col = pow(col, vec3(1.0 / 2.2));

          // Subtle warm filmic vignette
          vec2 vc = vUv - 0.5;
          col *= 1.0 - dot(vc, vc) * 0.28;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.brightScene = new THREE.Scene();
    this.brightScene.add(new THREE.Mesh(this.fsQuad, this.brightMat));
    this.blurScene = new THREE.Scene();
    this.blurScene.add(new THREE.Mesh(this.fsQuad, this.blurMat));
    this.compositeScene = new THREE.Scene();
    this.compositeScene.add(new THREE.Mesh(this.fsQuad, this.compositeMat));

    this._sunProj = new THREE.Vector3();
  }

  resize(cssW, cssH, dpr) {
    const rw = Math.max(1, Math.floor(cssW * dpr));
    const rh = Math.max(1, Math.floor(cssH * dpr));
    this.sceneRT.setSize(rw, rh);
    const bw = Math.max(1, Math.floor(rw * 0.35));
    const bh = Math.max(1, Math.floor(rh * 0.35));
    this.bloomA.setSize(bw, bh);
    this.bloomB.setSize(bw, bh);
    this.compositeMat.uniforms.uResolution.value.set(cssW, cssH);
  }

  applyQuality(q) {
    this.bloomEnabled = q.bloom;
    this.compositeMat.uniforms.uBloomStrength.value = q.bloom ? q.bloomStrength : 0.0;
  }

  render(scene, camera, sunDir) {
    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.render(scene, camera);

    if (this.bloomEnabled) {
      this.brightMat.uniforms.uTex.value = this.sceneRT.texture;
      this.renderer.setRenderTarget(this.bloomA);
      this.renderer.render(this.brightScene, this.fsCamera);

      this.blurMat.uniforms.uTex.value = this.bloomA.texture;
      this.blurMat.uniforms.uDir.value.set(1.8 / this.bloomA.width, 0);
      this.renderer.setRenderTarget(this.bloomB);
      this.renderer.render(this.blurScene, this.fsCamera);

      this.blurMat.uniforms.uTex.value = this.bloomB.texture;
      this.blurMat.uniforms.uDir.value.set(0, 1.8 / this.bloomB.height);
      this.renderer.setRenderTarget(this.bloomA);
      this.renderer.render(this.blurScene, this.fsCamera);
    }

    // Project sun to screen space (ensure sun is in FRONT of camera before showing flare!)
    this._sunProj.copy(camera.position).addScaledVector(sunDir, 500).project(camera);
    const inFront = this._sunProj.z < 1.0 && this._sunProj.z > -1.0;
    const sx = this._sunProj.x * 0.5 + 0.5;
    const sy = this._sunProj.y * 0.5 + 0.5;
    const onScreen = inFront && sx > -0.1 && sx < 1.1 && sy > -0.1 && sy < 1.1;

    this.compositeMat.uniforms.uSunScreenPos.value.set(sx, sy);
    this.compositeMat.uniforms.uSunVisible.value = onScreen ? 1.0 : 0.0;
    this.compositeMat.uniforms.uUnderwater.value = THREE.MathUtils.clamp(
      1.0 - THREE.MathUtils.smoothstep(camera.position.y, -0.45, 0.25),
      0,
      1
    );

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.compositeScene, this.fsCamera);
  }
}
