import * as THREE from 'three';
import { QUALITY_PRESETS, detectDefaultQuality } from './engine/quality.js';
import { createAbyssalOceanEngine } from './ocean/abyssalEngine.js';
import { createFloatingFlowers } from './world/flowers.js';
import { createSailboat } from './world/sailboat.js';
import { createDistantSeabirds } from './world/wildlife.js';
import { createCinematographer } from './engine/cinematographer.js';
import { getAssetLoadStatus } from './engine/assetPipeline.js';

/**
 * mercelo. — Living Ocean World (v2 — Real 3-Cascade GPU FFT)
 * World-only standalone preview (zero subscription UI, zero optical glass).
 */

function createAmbientAudio() {
  let ctx = null;
  let gain = null;
  let running = false;

  function toggle() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      const bufferSize = ctx.sampleRate * 3;
      const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const out = noiseBuf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < bufferSize; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        out[i] = (b0 + b1 + b2) * 0.4;
      }
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 340;

      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.11;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 140;
      lfo.connect(lfoGain).connect(filter.frequency);
      lfo.start();

      gain = ctx.createGain();
      gain.gain.value = 0.0;
      src.connect(filter).connect(gain).connect(ctx.destination);
      src.start();
    }
    if (ctx.state === 'suspended') ctx.resume();
    running = !running;
    gain.gain.setTargetAtTime(running ? 0.16 : 0.0, ctx.currentTime, 0.35);
    return running;
  }

  return { toggle };
}

function boot() {
  const qs = new URLSearchParams(window.location.search);
  const qualityKey = detectDefaultQuality();
  const qualityPreset = QUALITY_PRESETS[qualityKey];

  const canvas = document.getElementById('ocean-canvas');
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
    stencil: false,
  });

  if (!renderer.capabilities.isWebGL2) {
    document.body.innerHTML =
      '<div style="color:#fff;padding:40px;font-family:sans-serif">WebGL 2 is required for real-time GPU FFT ocean simulation.</div>';
    return;
  }

  renderer.setPixelRatio(1);
  renderer.autoClear = false;

  const camera = new THREE.PerspectiveCamera(
    46,
    window.innerWidth / Math.max(window.innerHeight, 1),
    0.2,
    36000
  );

  // Poly Haven CC0 Coastal Sand PBR for clear shallow seabed & refracted FFT caustics
  const texLoader = new THREE.TextureLoader();
  const sandDiffuseTex = texLoader.load('./assets/coast_sand_diff.jpg');
  sandDiffuseTex.wrapS = sandDiffuseTex.wrapT = THREE.RepeatWrapping;
  sandDiffuseTex.colorSpace = THREE.SRGBColorSpace;
  const sandNormalTex = texLoader.load('./assets/coast_sand_nor.jpg');
  sandNormalTex.wrapS = sandNormalTex.wrapT = THREE.RepeatWrapping;

  const engine = createAbyssalOceanEngine({
    renderer,
    camera,
    qualityPreset,
    sandDiffuseTex,
    sandNormalTex,
  });
  engine.allocTargets(window.innerWidth, window.innerHeight);

  // Real 3D Assets inside sceneA (receiving unified golden-hour light + live SSR water reflections!)
  const flowers = createFloatingFlowers(engine);
  const sailboat = createSailboat(engine);
  const seabirds = createDistantSeabirds();

  engine.sceneA.add(flowers.group);
  engine.sceneA.add(sailboat.root);
  engine.sceneA.add(seabirds.group);

  let latestWaterH = 0;
  const director = createCinematographer(camera, {
    getSailboatPos: (out) => sailboat.getPosition(out),
    getWaterHeight: () => latestWaterH,
  });

  // URL parameter shortcuts (?shot=horizon|wave|flowers|sailboat|underwater, ?sky=deep, ?hud=0)
  const initialShot = qs.get('shot');
  if (initialShot && ['horizon', 'wave', 'flowers', 'sailboat', 'underwater'].includes(initialShot)) {
    director.setMode(initialShot, true);
  }
  let skyMood = qs.get('sky') === 'deep' ? 'deep' : 'golden';
  engine.setSunMood(skyMood);

  // HUD wiring
  const statusPill = document.getElementById('status-pill');
  const hudRoot = document.getElementById('world-hud');
  const shotButtons = [...document.querySelectorAll('[data-shot]')];
  const qualityButtons = [...document.querySelectorAll('[data-quality]')];
  const skyBtn = document.getElementById('btn-sky');
  const audioBtn = document.getElementById('btn-audio');
  const riseBtn = document.getElementById('btn-rise');
  const hideHudBtn = document.getElementById('btn-hud');

  function syncHudActive() {
    const active = initialShot ? director.getActiveShot() : null;
    shotButtons.forEach((b) => {
      const m = b.dataset.shot;
      b.classList.toggle('active', m === (director.getActiveShot() === 'rise' ? 'auto' : active || currentUiShot));
    });
    qualityButtons.forEach((b) => {
      b.classList.toggle('active', b.dataset.quality === qualityKey);
    });
    if (skyBtn) {
      skyBtn.textContent = skyMood === 'deep' ? 'Sun: Deep Amber' : 'Sun: Golden Hour';
    }
  }

  let currentUiShot = initialShot || 'auto';
  shotButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      currentUiShot = btn.dataset.shot;
      director.setMode(currentUiShot, false);
      shotButtons.forEach((b) => b.classList.toggle('active', b.dataset.shot === currentUiShot));
    });
  });

  qualityButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetQ = btn.dataset.quality;
      if (targetQ === qualityKey) return;
      const nextQs = new URLSearchParams(window.location.search);
      nextQs.set('quality', targetQ);
      if (currentUiShot && currentUiShot !== 'auto') nextQs.set('shot', currentUiShot);
      window.location.search = nextQs.toString();
    });
  });

  if (skyBtn) {
    skyBtn.addEventListener('click', () => {
      skyMood = skyMood === 'golden' ? 'deep' : 'golden';
      engine.setSunMood(skyMood);
      skyBtn.textContent = skyMood === 'deep' ? 'Sun: Deep Amber' : 'Sun: Golden Hour';
    });
  }

  const audio = createAmbientAudio();
  if (audioBtn) {
    audioBtn.addEventListener('click', () => {
      const on = audio.toggle();
      audioBtn.textContent = on ? 'Audio: On' : 'Audio: Off';
    });
  }

  if (riseBtn) {
    riseBtn.addEventListener('click', () => {
      currentUiShot = 'auto';
      director.replayRise();
      shotButtons.forEach((b) => b.classList.toggle('active', b.dataset.shot === 'auto'));
    });
  }

  if (hideHudBtn && hudRoot) {
    hideHudBtn.addEventListener('click', () => {
      hudRoot.classList.toggle('hud-hidden');
      hideHudBtn.textContent = hudRoot.classList.contains('hud-hidden') ? 'Show HUD' : 'Hide HUD';
    });
  }
  if (qs.get('hud') === '0' && hudRoot) {
    hudRoot.classList.add('hud-hidden');
  }

  syncHudActive();

  // Gentle mouse/touch parallax
  window.addEventListener('pointermove', (e) => {
    const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
    const ny = -((e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1);
    director.setPointer(nx, ny);
  });

  window.addEventListener('resize', () => {
    engine.allocTargets(window.innerWidth, window.innerHeight);
  });

  // Pause rendering when browser tab is inactive
  let tabHidden = document.hidden;
  document.addEventListener('visibilitychange', () => {
    tabHidden = document.hidden;
  });

  // FPS & frame-time measurement
  let lastNow = performance.now();
  let fpsAccum = 0;
  let fpsFrames = 0;
  let displayFps = 0;
  let displayMs = 0;
  let elapsed = 0;

  function tick(now) {
    requestAnimationFrame(tick);
    if (tabHidden) {
      lastNow = now;
      return;
    }

    const rawDt = (now - lastNow) / 1000;
    lastNow = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    elapsed += dt;

    // Update world objects & camera
    flowers.update(elapsed, dt);
    sailboat.update(elapsed, dt);
    seabirds.update(elapsed, dt);
    const camInfo = director.update(elapsed, dt);

    // Execute real 3-cascade GPU FFT ocean + refraction + SSR + ACES post-process
    const frame = engine.renderFrame(dt, {
      sprayIntensity: camInfo.sprayIntensity,
      activeShot: camInfo.shot,
    });
    latestWaterH = frame.waterH;

    fpsAccum += rawDt;
    fpsFrames += 1;
    if (fpsAccum >= 0.45) {
      displayFps = Math.round(fpsFrames / fpsAccum);
      displayMs = (fpsAccum / fpsFrames) * 1000;
      if (statusPill) {
        statusPill.innerHTML =
          `<span class="dot"></span> <b>mercelo. world</b>` +
          ` <span class="sep">·</span> <span class="tag">${engine.fftSize}² GPU FFT · WebGL2</span>` +
          ` <span class="sep">·</span> <span class="fps">${displayFps} FPS (${displayMs.toFixed(1)} ms)</span>`;
      }
      fpsAccum = 0;
      fpsFrames = 0;
    }
  }

  // Inspection hook for automated testing & benchmarking
  window.__world = {
    getAssetStatus: getAssetLoadStatus,
    getMetrics: () => ({
      fps: displayFps,
      frameMs: Number(displayMs.toFixed(1)),
      fftSize: engine.fftSize,
      quality: qualityKey,
      shot: director.getActiveShot(),
      underwater: camera.position.y < latestWaterH,
    }),
    setShot: (s) => {
      currentUiShot = s;
      director.setMode(s, true);
      shotButtons.forEach((b) => b.classList.toggle('active', b.dataset.shot === s));
    },
    setSunMood: (m) => {
      skyMood = m;
      engine.setSunMood(m);
    },
  };

  requestAnimationFrame(tick);
}

boot();
