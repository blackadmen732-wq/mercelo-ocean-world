import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import './styles.css';
import { QUALITY_PRESETS, detectDefaultQuality } from './engine/quality.js';
import { RipplePool, WakeTrail } from './engine/waves.js';
import { createOceanDetailTexture } from './world/detailTexture.js';
import { createSkySystem } from './world/sky.js';
import { createOceanSystem } from './world/ocean.js';
import { createBreakingWaveSystem } from './world/breakingWave.js';
import { createFlowerSystem } from './world/flowers.js';
import { createSailboat } from './world/sailboat.js';
import { createWildlifeSystem } from './world/wildlife.js';
import { createUnderwaterReef } from './world/underwaterReef.js';
import { AutonomousCinematographer } from './engine/cinematographer.js';
import { CinematicPostProcessor } from './engine/postProcess.js';
import { probeGraphicsBackend } from './engine/webgpuOceanBridge.js';
import { getAssetLoadStatus } from './engine/assetPipeline.js';

/**
 * Optional Procedural Spatial Ocean Audio (muted by default).
 */
class AmbientOceanAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = false;
  }
  toggle() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      const len = this.ctx.sampleRate * 4;
      const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        let b0 = 0, b1 = 0, b2 = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          b0 = 0.997 * b0 + w * 0.029;
          b1 = 0.985 * b1 + w * 0.032;
          b2 = 0.950 * b2 + w * 0.048;
          d[i] = (b0 + b1 + b2 + w * 0.02) * 0.35;
        }
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 380;
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = 0.11;
      const lfoG = this.ctx.createGain();
      lfoG.gain.value = 180;
      lfo.connect(lfoG).connect(filter.frequency);
      lfo.start();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.0;
      src.connect(filter).connect(this.master).connect(this.ctx.destination);
      src.start();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.enabled = !this.enabled;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(this.enabled ? 0.24 : 0.0, now, 0.45);
    return this.enabled;
  }
}

function createPlaceholderSkyTex() {
  const data = new Uint8Array([40, 82, 128, 255, 255, 165, 92, 255]);
  const tex = new THREE.DataTexture(data, 1, 2, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

async function bootstrap() {
  const canvas = document.getElementById('ocean-canvas');
  const rendererBadge = document.getElementById('renderer-badge');
  const fpsBadge = document.getElementById('fps-badge');

  const backend = await probeGraphicsBackend();
  rendererBadge.textContent = backend.label;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    alpha: false,
  });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.15, 1800);

  // Unified Golden-Hour Virtual Sun (drives animated volumetric clouds, sunbeams, ocean waves,
  // breaking amber barrel, foam, spray, Plumeria/Lilies, teak Yacht, Seagulls & underwater reef!)
  const sunDir = new THREE.Vector3(-0.34, 0.155, -0.928).normalize();
  const SKY_PRESETS = [
    { id: 'cumulus', label: 'Cumulus Gold', url: './assets/sunset_puresky_2k.hdr', yaw: 2.08 },
    { id: 'deep',    label: 'Deep Sunset',  url: './assets/golden_sunset_2k.hdr', yaw: 1.85 },
  ];
  let skyIndex = 0;

  const sunLight = new THREE.DirectionalLight(0xffb463, 3.2);
  sunLight.position.copy(sunDir).multiplyScalar(140);
  scene.add(sunLight);

  const hemiLight = new THREE.HemisphereLight(0xffd2a4, 0x165e73, 1.35);
  scene.add(hemiLight);

  const detailTexture = createOceanDetailTexture(256);

  const texLoader = new THREE.TextureLoader();
  const sandDiffuseTex = texLoader.load('./assets/coast_sand_diff.jpg');
  sandDiffuseTex.wrapS = sandDiffuseTex.wrapT = THREE.RepeatWrapping;
  sandDiffuseTex.colorSpace = THREE.SRGBColorSpace;
  const sandNormalTex = texLoader.load('./assets/coast_sand_nor.jpg');
  sandNormalTex.wrapS = sandNormalTex.wrapT = THREE.RepeatWrapping;

  let currentQualityKey = detectDefaultQuality();
  let quality = QUALITY_PRESETS[currentQualityKey];

  const ripplePool = new RipplePool();
  const wakeTrail = new WakeTrail();
  const placeholderSky = createPlaceholderSkyTex();

  const sky = createSkySystem(placeholderSky, sunDir, SKY_PRESETS[0].yaw, 5);
  scene.add(sky.group);

  const ocean = createOceanSystem({
    sunDir,
    skyTexture: placeholderSky,
    skyYawOffset: SKY_PRESETS[0].yaw,
    detailTexture,
    sandDiffuseTex,
    sandNormalTex,
    ripplePool,
    wakeTrail,
    quality,
  });
  scene.add(ocean.group);

  const underwaterReef = createUnderwaterReef(quality);
  scene.add(underwaterReef.group);

  const breakingWave = createBreakingWaveSystem({
    sunDir,
    skyTexture: placeholderSky,
    skyYawOffset: SKY_PRESETS[0].yaw,
    detailTexture,
    quality,
  });
  scene.add(breakingWave.group);

  const flowers = createFlowerSystem(sunDir, ripplePool, quality);
  scene.add(flowers.group);

  const sailboat = createSailboat(sunDir, wakeTrail);
  scene.add(sailboat.group);

  const wildlife = createWildlifeSystem(sunDir, ripplePool, quality);
  scene.add(wildlife.group);

  const cinematographer = new AutonomousCinematographer(camera, {
    getHeroFlowerPos: (out) => flowers.getHeroFlowerPos(out),
    getWaveFocusPos: (out) => breakingWave.getFocusPoint(out),
    getBoatState: () => sailboat.state,
    getLeadBirdPos: (out) => wildlife.getLeadBirdPos(out),
  });

  const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  cinematographer.reducedMotion = Boolean(reducedMotionQuery?.matches);
  reducedMotionQuery?.addEventListener?.('change', (e) => {
    cinematographer.reducedMotion = e.matches;
  });

  const post = new CinematicPostProcessor(renderer);
  post.applyQuality(quality);

  const rgbeLoader = new RGBELoader();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const loadedSkies = new Map();

  function loadAndApplySky(idx) {
    const preset = SKY_PRESETS[idx];
    const applyTex = (hdrTex) => {
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      hdrTex.minFilter = THREE.LinearFilter;
      hdrTex.magFilter = THREE.LinearFilter;
      sky.setSkyTexture(hdrTex, preset.yaw);
      ocean.setSkyTexture(hdrTex, preset.yaw);
      breakingWave.setSkyTexture(hdrTex, preset.yaw);
      const envRT = pmrem.fromEquirectangular(hdrTex);
      scene.environment = envRT.texture;
    };

    if (loadedSkies.has(preset.id)) {
      applyTex(loadedSkies.get(preset.id));
      return;
    }

    rgbeLoader.load(preset.url, (hdrTex) => {
      loadedSkies.set(preset.id, hdrTex);
      if (SKY_PRESETS[skyIndex].id === preset.id) applyTex(hdrTex);
    });
  }
  loadAndApplySky(0);

  let simTime = 0;
  const audio = new AmbientOceanAudio();

  const btnSky = document.getElementById('btn-sky');
  btnSky.addEventListener('click', () => {
    skyIndex = (skyIndex + 1) % SKY_PRESETS.length;
    btnSky.textContent = `Sky: ${SKY_PRESETS[skyIndex].label}`;
    loadAndApplySky(skyIndex);
  });

  const btnAudio = document.getElementById('btn-audio');
  btnAudio.addEventListener('click', () => {
    const on = audio.toggle();
    btnAudio.textContent = on ? 'Audio: On' : 'Audio: Off';
    btnAudio.classList.toggle('active', on);
  });

  const shotBtns = [...document.querySelectorAll('[data-shot]')];
  function setActiveShot(shot) {
    shotBtns.forEach((b) => b.classList.toggle('active', b.dataset.shot === shot));
  }
  shotBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = btn.dataset.shot;
      cinematographer.setMode(s, false, simTime);
      setActiveShot(s);
      if (s === 'flowers') ripplePool.emit(1.1, 4.2, simTime, 1.0);
    });
  });

  document.getElementById('btn-replay').addEventListener('click', () => {
    flowers.resetBloom(simTime);
    cinematographer.replayIntro(simTime);
    setActiveShot('auto');
  });

  function setHudHidden(hidden) {
    document.body.classList.toggle('hud-hidden', hidden);
  }
  document.getElementById('btn-hide-hud').addEventListener('click', () => setHudHidden(true));
  document.getElementById('btn-show-hud').addEventListener('click', () => setHudHidden(false));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'h' || e.key === 'H') setHudHidden(!document.body.classList.contains('hud-hidden'));
  });

  const qualityBtns = [...document.querySelectorAll('[data-quality]')];
  let manualQualityLocked = false;
  function applyQualityPreset(key) {
    currentQualityKey = key;
    quality = QUALITY_PRESETS[key];
    qualityBtns.forEach((b) => b.classList.toggle('active', b.dataset.quality === key));

    const dpr = Math.min(window.devicePixelRatio || 1, quality.maxDpr);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    post.resize(window.innerWidth, window.innerHeight, dpr);
    post.applyQuality(quality);

    sky.applyQuality(quality);
    ocean.applyQuality(quality);
    underwaterReef.applyQuality(quality);
    breakingWave.applyQuality(quality);
    flowers.applyQuality(quality);
    wildlife.applyQuality(quality);
  }
  qualityBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      manualQualityLocked = true;
      applyQualityPreset(btn.dataset.quality);
    });
  });
  applyQualityPreset(currentQualityKey);

  window.addEventListener(
    'pointermove',
    (e) => {
      cinematographer.setPointer(
        (e.clientX / window.innerWidth) * 2 - 1,
        -((e.clientY / window.innerHeight) * 2 - 1)
      );
    },
    { passive: true }
  );

  function onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, quality.maxDpr);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    post.resize(w, h, dpr);
  }
  window.addEventListener('resize', onResize);

  let paused = false;
  document.addEventListener('visibilitychange', () => {
    paused = document.hidden;
    if (!paused) lastNow = performance.now();
  });

  // Clean URL query support for deterministic screenshot/visual verification (?shot=wave&quality=cinematic&hud=0)
  const qs = new URLSearchParams(window.location.search);
  if (qs.get('quality') && QUALITY_PRESETS[qs.get('quality')]) {
    manualQualityLocked = true;
    applyQualityPreset(qs.get('quality'));
  }
  if (qs.get('sky') === 'deep') {
    skyIndex = 1;
    btnSky.textContent = `Sky: ${SKY_PRESETS[1].label}`;
    loadAndApplySky(1);
  }
  if (qs.get('hud') === '0') setHudHidden(true);

  flowers.resetBloom(-10); // Default pre-bloomed unless replaying intro
  const initShot = qs.get('shot');
  if (initShot && initShot !== 'auto') {
    simTime = 12.0;
    sailboat.update(simTime, 0.016, quality.waveCount);
    flowers.update(simTime);
    wildlife.update(simTime, 0.016);
    cinematographer.setMode(initShot, true, simTime);
    setActiveShot(initShot);
  } else {
    flowers.resetBloom(0);
    cinematographer.replayIntro(0);
  }

  window.__world = {
    getAssetStatus: () => getAssetLoadStatus(),
    setShot: (shot) => {
      cinematographer.setMode(shot, true, simTime);
      setActiveShot(shot);
      if (shot === 'flowers') ripplePool.emit(1.1, 4.2, simTime, 1.0);
    },
    setQuality: (q) => {
      if (QUALITY_PRESETS[q]) {
        manualQualityLocked = true;
        applyQualityPreset(q);
      }
    },
    getFpsText: () => fpsBadge.textContent,
  };

  // Main animation loop with live FPS + frame-time (ms) telemetry
  let lastNow = performance.now();
  let fpsFrames = 0;
  let fpsAccum = 0;
  let lowFpsStreak = 0;

  function tick(now) {
    requestAnimationFrame(tick);
    if (paused) return;

    const dt = Math.min((now - lastNow) * 0.001, 0.05);
    lastNow = now;
    simTime += dt;

    fpsFrames++;
    fpsAccum += dt;
    if (fpsAccum >= 0.6) {
      const fps = Math.round(fpsFrames / fpsAccum);
      const ms = (fpsAccum * 1000 / fpsFrames).toFixed(1);
      fpsBadge.textContent = `${fps} FPS (${ms} ms)`;
      if (!manualQualityLocked) {
        if (fps < 24) {
          lowFpsStreak++;
          if (lowFpsStreak >= 4) {
            lowFpsStreak = 0;
            if (currentQualityKey === 'cinematic') applyQualityPreset('balanced');
            else if (currentQualityKey === 'balanced') applyQualityPreset('lightweight');
          }
        } else {
          lowFpsStreak = 0;
        }
      }
      fpsFrames = 0;
      fpsAccum = 0;
    }

    sailboat.update(simTime, dt, quality.waveCount);
    flowers.update(simTime);
    wildlife.update(simTime, dt);
    cinematographer.update(simTime, dt, quality.waveCount);

    sky.uniforms.uTime.value = simTime;
    sky.uniforms.uCameraY.value = camera.position.y;
    ocean.update(simTime, camera, sailboat.state);
    underwaterReef.update(simTime, dt, camera);
    breakingWave.update(simTime, camera);

    post.render(scene, camera, sunDir);
  }

  requestAnimationFrame(tick);
}

bootstrap();
