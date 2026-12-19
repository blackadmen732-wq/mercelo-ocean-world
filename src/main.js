import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { QUALITY_PRESETS, detectDefaultQuality } from './engine/quality.js';
import { createAbyssalOceanEngine, DEFAULT_WORLD_PARAMS } from './ocean/abyssalEngine.js';
import { createFloatingFlowers } from './world/flowers.js';
import { createSailboat } from './world/sailboat.js';
import { createDistantSeabirds } from './world/wildlife.js';
import { createBeachPalms } from './world/beachPalms.js';
import { createCinematographer } from './engine/cinematographer.js';
import { getAssetLoadStatus, releaseSection, releasedSections } from './engine/assetPipeline.js';
import { probeDevice, pickTier, createFrameGovernor, saveMeasuredTier } from './engine/deviceProfile.js';
import { attachGlass } from './ui/glass.js';

/* Which model sections each camera view needs. The current view loads first,
 * everything else streams in once the first frames are on screen. */
const VIEW_SECTIONS = {
  rise: ['flowers', 'palms', 'yacht', 'birds'],
  horizon: ['palms', 'yacht', 'birds'],
  beach: ['palms'],
  wave: ['yacht', 'palms', 'birds'],
  flowers: ['flowers'],
  sailboat: ['yacht', 'birds'],
  underwater: ['flowers'],
};
const ALL_SECTIONS = ['flowers', 'palms', 'yacht', 'birds'];

function showPosterOnly(reason) {
  document.documentElement.classList.add('world-static');
  const hud = document.getElementById('world-hud');
  if (hud) hud.style.display = 'none';
  window.__world = { mode: 'static', reason };
}

function fadeOutPoster() {
  const poster = document.getElementById('world-poster');
  if (poster) poster.classList.add('poster-hidden');
}

function fadeInPoster() {
  const poster = document.getElementById('world-poster');
  if (poster) poster.classList.remove('poster-hidden');
}

/**
 * mercelo. — Living Ocean & Golden Beach World (v3 — Real 3-Cascade GPU FFT + Breaking Surf)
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
      filter.frequency.value = 380;

      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.13;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 170;
      lfo.connect(lfoGain).connect(filter.frequency);
      lfo.start();

      gain = ctx.createGain();
      gain.gain.value = 0.0;
      src.connect(filter).connect(gain).connect(ctx.destination);
      src.start();
    }
    if (ctx.state === 'suspended') ctx.resume();
    running = !running;
    gain.gain.setTargetAtTime(running ? 0.18 : 0.0, ctx.currentTime, 0.35);
    return running;
  }

  return { toggle };
}

function boot() {
  const qs = new URLSearchParams(window.location.search);
  const profile = probeDevice();
  const forced = qs.get('quality');
  const pick = pickTier(profile, { forced: forced && (QUALITY_PRESETS[forced] || forced === 'static') ? forced : null });
  if (pick.tier === 'static') {
    showPosterOnly(pick.reasons.join('; '));
    return;
  }
  const qualityKey = pick.tier;
  const qualityPreset = { ...QUALITY_PRESETS[qualityKey] };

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

  // Poly Haven CC0 Coastal Sand PBR for golden beach + shallow seabed caustics
  const texLoader = new THREE.TextureLoader();
  const sandRes = qualityPreset.sandRes || 1024;
  const sandDiffuseTex = texLoader.load(`./assets/coast_sand_diff_${sandRes}.webp`);
  sandDiffuseTex.wrapS = sandDiffuseTex.wrapT = THREE.RepeatWrapping;
  sandDiffuseTex.colorSpace = THREE.SRGBColorSpace;
  const sandNormalTex = texLoader.load(`./assets/coast_sand_nor_${sandRes}.webp`);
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
  // Two more boats further out so the horizon isn't empty (same model, loaded once)
  const farBoats = [
    createSailboat(engine, { x: 95, z: -260, heading: -0.4, size: 12.5, probes: false, drift: 1.6 }),
    createSailboat(engine, { x: -160, z: -420, heading: 1.9, size: 14.5, probes: false, drift: 2.2 }),
  ];
  const seabirds = createDistantSeabirds();
  const beachPalms = createBeachPalms();

  engine.sceneA.add(flowers.group);
  engine.sceneA.add(sailboat.root);
  const farBoatGroup = new THREE.Group();
  farBoats.forEach((b) => farBoatGroup.add(b.root));
  engine.sceneA.add(farBoatGroup);
  engine.sceneA.add(seabirds.group);
  engine.sceneA.add(beachPalms.group);

  let latestWaterH = 0;
  const director = createCinematographer(camera, {
    getSailboatPos: (out) => sailboat.getPosition(out),
    getWaterHeight: () => latestWaterH,
  });

  const VALID_SHOTS = ['horizon', 'beach', 'wave', 'flowers', 'sailboat', 'underwater'];
  const initialShot = qs.get('shot');
  let currentUiShot = 'auto';
  if (initialShot && VALID_SHOTS.includes(initialShot)) {
    currentUiShot = initialShot;
    director.setMode(initialShot, true);
  }
  let skyMood = qs.get('sky') === 'deep' ? 'deep' : 'golden';
  engine.setSunMood(skyMood);

  // Real photographed skies (Poly Haven, CC0) instead of the drawn one.
  // Phones and the light tier get the 1K file (1.2 MB), others the 2K file (4.4 MB).
  const SKIES = {
    day: { file: 'day_kloppenheim06', gain: 1.0 },
    sunset: { file: 'sunset_industrial02', gain: 0.012 },
  };
  function loadPhotoSky(id) {
    const sky = SKIES[id];
    const res = qualityKey === 'lightweight' ? '1k' : '2k';
    new RGBELoader().setDataType(THREE.FloatType).load(`./assets/sky/${sky.file}_${res}.hdr`, (tex) => {
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.LinearSRGBColorSpace;
      // Find the photo's sun (brightest texel) and turn the sky so it sits where the shots expect it
      const { data, width, height } = tex.image;
      let best = -1, bi = 0;
      for (let i = 0; i < width * height; i++) {
        const l = data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722;
        if (l > best) { best = l; bi = i; }
      }
      const col = bi % width, row = Math.floor(bi / width);
      const texAz = ((col + 0.5) / width - 0.5) * 2 * Math.PI;
      const v = 1 - (row + 0.5) / height;
      const el = (v - 0.5) * Math.PI;
      const wantAz = (engine.params.sunAzim * Math.PI) / 180;
      const yaw = texAz - wantAz;
      const sunDirection = new THREE.Vector3(Math.cos(el) * Math.cos(wantAz), Math.sin(el), Math.cos(el) * Math.sin(wantAz));
      engine.setSkyHdr(tex, { yaw, gain: sky.gain, sunDirection });
    });
  }
  const skyQs = qs.get('sky');
  loadPhotoSky(skyQs === 'sunset' || skyQs === 'deep' ? 'sunset' : 'day');

  // HUD elements
  const statusPill = document.getElementById('status-pill');
  const hudRoot = document.getElementById('world-hud');
  const shotButtons = [...document.querySelectorAll('[data-shot]')];
  const qualityButtons = [...document.querySelectorAll('[data-quality]')];
  const slidersBtn = document.getElementById('btn-sliders');
  const closeSlidersBtn = document.getElementById('btn-close-sliders');
  const resetBtn = document.getElementById('btn-reset');
  const sliderPanel = document.getElementById('slider-panel');
  const sliderList = document.getElementById('slider-list');
  const skyBtn = document.getElementById('btn-sky');
  const audioBtn = document.getElementById('btn-audio');
  const riseBtn = document.getElementById('btn-rise');
  const hideHudBtn = document.getElementById('btn-hud');

  function syncHudButtons() {
    shotButtons.forEach((b) => b.classList.toggle('active', b.dataset.shot === currentUiShot));
    qualityButtons.forEach((b) => b.classList.toggle('active', b.dataset.quality === qualityKey));
    if (skyBtn) skyBtn.textContent = skyMood === 'deep' ? 'Sun: Deep Amber' : 'Sun: Golden Hour';
  }
  syncHudButtons();

  // Build interactive live sliders ("slide everything")
  const SLIDER_SPECS = [
    { key: 'sunElev',      label: 'Sun Elevation',  min: 1.0,   max: 28.0,  step: 0.2,  unit: '°',    digits: 1 },
    { key: 'sunAzim',      label: 'Sun Direction',  min: 215,   max: 315,   step: 1,    unit: '°',    digits: 0 },
    { key: 'amplitude',    label: 'Wave Height',    min: 0.4,   max: 2.2,   step: 0.05, unit: '×',    digits: 2 },
    { key: 'choppiness',   label: 'Wave Sharpness', min: 0.5,   max: 2.1,   step: 0.05, unit: '',     digits: 2 },
    { key: 'windSpeed',    label: 'Wind Speed',     min: 4.0,   max: 20.0,  step: 0.5,  unit: ' m/s', digits: 1 },
    { key: 'surfHeight',   label: 'Beach Surf',     min: 0.0,   max: 2.2,   step: 0.05, unit: ' m',   digits: 2 },
    { key: 'foamAmount',   label: 'Foam Amount',    min: 0.0,   max: 2.6,   step: 0.05, unit: '×',    digits: 2 },
    { key: 'cloudAmount',  label: 'Cloud Cover',    min: 0.0,   max: 1.0,   step: 0.02, unit: '',     digits: 2 },
    { key: 'glitter',      label: 'Sun Glitter',    min: 0.2,   max: 2.6,   step: 0.05, unit: '×',    digits: 2 },
    { key: 'exposure',     label: 'Exposure',       min: 0.6,   max: 1.5,   step: 0.02, unit: '',     digits: 2 },
    { key: 'cameraHeight', label: 'Camera Height',  min: -4.0,  max: 30.0,  step: 0.5,  unit: ' m',   digits: 1 },
  ];

  const sliderRefs = [];
  let camHeightVal = 0;

  if (sliderList) {
    SLIDER_SPECS.forEach((spec) => {
      const row = document.createElement('div');
      row.className = 'slider-row';
      const head = document.createElement('div');
      head.className = 'slider-head';
      const lbl = document.createElement('span');
      lbl.textContent = spec.label;
      const valSpan = document.createElement('span');
      valSpan.className = 'slider-val';
      head.append(lbl, valSpan);

      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = String(spec.step);

      const readInitial = () => (spec.key === 'cameraHeight' ? camHeightVal : engine.params[spec.key]);
      const syncText = (v) => {
        valSpan.textContent = `${Number(v).toFixed(spec.digits)}${spec.unit}`;
      };

      const v0 = readInitial();
      input.value = String(v0);
      syncText(v0);

      input.addEventListener('input', () => {
        const v = parseFloat(input.value);
        syncText(v);
        if (spec.key === 'cameraHeight') {
          camHeightVal = v;
          director.setHeightOffset(v);
        } else {
          engine.setParam(spec.key, v);
        }
      });

      sliderRefs.push({ spec, input, syncText, readInitial });
      row.append(head, input);
      sliderList.appendChild(row);
    });
  }

  function refreshAllSliders() {
    sliderRefs.forEach(({ input, syncText, readInitial }) => {
      const v = readInitial();
      input.value = String(v);
      syncText(v);
    });
  }

  function toggleSliders(forceOpen) {
    if (!sliderPanel) return;
    const isClosed = sliderPanel.classList.contains('closed');
    const open = forceOpen !== undefined ? forceOpen : isClosed;
    sliderPanel.classList.toggle('closed', !open);
    if (slidersBtn) slidersBtn.classList.toggle('active', open);
  }

  if (slidersBtn) slidersBtn.addEventListener('click', () => toggleSliders());
  if (closeSlidersBtn) closeSlidersBtn.addEventListener('click', () => toggleSliders(false));
  if (qs.get('sliders') === '1') toggleSliders(true);

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      engine.resetParams();
      camHeightVal = 0;
      director.resetOffsets();
      refreshAllSliders();
    });
  }

  shotButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      currentUiShot = btn.dataset.shot;
      director.setMode(currentUiShot, false);
      syncHudButtons();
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

  // Real photographed skies (Poly Haven, CC0) instead of the drawn one.
  // Phones and the light tier get the 1K file (1.2 MB), others the 2K file (4.4 MB).
  const SKIES = {
    day: { file: 'day_kloppenheim06', gain: 1.0 },
    sunset: { file: 'sunset_industrial02', gain: 0.012 },
  };
  function loadPhotoSky(id) {
    const sky = SKIES[id];
    const res = qualityKey === 'lightweight' ? '1k' : '2k';
    new RGBELoader().setDataType(THREE.FloatType).load(`./assets/sky/${sky.file}_${res}.hdr`, (tex) => {
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.LinearSRGBColorSpace;
      // Find the photo's sun (brightest texel) and turn the sky so it sits where the shots expect it
      const { data, width, height } = tex.image;
      let best = -1, bi = 0;
      for (let i = 0; i < width * height; i++) {
        const l = data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722;
        if (l > best) { best = l; bi = i; }
      }
      const col = bi % width, row = Math.floor(bi / width);
      const texAz = ((col + 0.5) / width - 0.5) * 2 * Math.PI;
      const v = 1 - (row + 0.5) / height;
      const el = (v - 0.5) * Math.PI;
      const wantAz = (engine.params.sunAzim * Math.PI) / 180;
      const yaw = texAz - wantAz;
      const sunDirection = new THREE.Vector3(Math.cos(el) * Math.cos(wantAz), Math.sin(el), Math.cos(el) * Math.sin(wantAz));
      engine.setSkyHdr(tex, { yaw, gain: sky.gain, sunDirection });
    });
  }
  const skyQs = qs.get('sky');
  loadPhotoSky(skyQs === 'sunset' || skyQs === 'deep' ? 'sunset' : 'day');
      syncHudButtons();
      refreshAllSliders();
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
      camHeightVal = 0;
      director.replayRise();
      syncHudButtons();
      refreshAllSliders();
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

  // Interactive pointer drag orbit + gentle hover parallax on canvas
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  });
  canvas.addEventListener('pointerup', (e) => {
    dragging = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
  });
  canvas.addEventListener('pointercancel', () => { dragging = false; });
  window.addEventListener('pointermove', (e) => {
    if (dragging) {
      director.addDrag(e.clientX - lastX, e.clientY - lastY);
      lastX = e.clientX;
      lastY = e.clientY;
    } else {
      const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      const ny = -((e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1);
      director.setPointer(nx, ny);
    }
  });

  window.addEventListener('resize', () => {
    engine.allocTargets(window.innerWidth, window.innerHeight);
  });

  let tabHidden = document.hidden;
  document.addEventListener('visibilitychange', () => {
    tabHidden = document.hidden;
  });

  // Real optical glass over the pricing page's cards (drawn inside the same final pass as the ocean)
  const glass = attachGlass(engine, { reducedMotion: profile.reducedMotion });
  const pricingEl = document.getElementById('pricing');
  const glassOff = qs.get('glass') === '0';
  glass.setVisible(!!pricingEl && !glassOff);

  // Load the first view's models now, the rest after the first frames
  const firstShot = director.getActiveShot();
  (VIEW_SECTIONS[firstShot] || ALL_SECTIONS).forEach(releaseSection);
  let restReleased = false;
  function releaseRest() {
    if (restReleased) return;
    restReleased = true;
    const go = () => ALL_SECTIONS.forEach(releaseSection);
    if ('requestIdleCallback' in window) window.requestIdleCallback(go, { timeout: 1500 });
    else setTimeout(go, 300);
  }

  // Hide model groups the current view doesn't use (kept on for a few seconds after a cut
  // so the camera's glide between views never shows things popping)
  const sectionGroups = { flowers: flowers.group, palms: beachPalms.group, yacht: sailboat.root, birds: seabirds.group };
  const extraYachtGroups = [farBoatGroup];
  const sectionSeenAt = {};
  function updateSectionVisibility(shot, t) {
    const need = VIEW_SECTIONS[shot] || ALL_SECTIONS;
    need.forEach((k) => { sectionSeenAt[k] = t; });
    ALL_SECTIONS.forEach((k) => {
      const g = sectionGroups[k];
      if (g) g.visible = sectionSeenAt[k] !== undefined && t - sectionSeenAt[k] < 5.0;
    });
    extraYachtGroups.forEach((g) => { g.visible = sectionGroups.yacht.visible; });
  }

  // Frame governor: dynamic resolution, then fall back to the still image if hopeless
  let stopped = false;
  const governor = createFrameGovernor({
    targetFps: profile.isMobile ? 40 : 50,
    startScale: qualityPreset.scale,
    minScale: qualityKey === 'lightweight' ? 0.5 : 0.6,
    maxScale: qualityKey === 'cinematic' ? 1.1 : 1.0,
    onScale: (s) => {
      engine.params.scale = s;
      engine.allocTargets(window.innerWidth, window.innerHeight);
    },
    onSettled: () => {
      if (!forced) saveMeasuredTier(qualityKey, { scale: governor.scale });
    },
    onGiveUp: () => {
      if (forced) return; // testing a forced tier: keep running
      const lower = qualityKey === 'cinematic' ? 'balanced' : qualityKey === 'balanced' ? 'lightweight' : 'static';
      saveMeasuredTier(lower);
      fadeInPoster();
      stopped = true;
    },
  });
  let framesDrawn = 0;

  let lastNow = performance.now();
  let fpsAccum = 0;
  let fpsFrames = 0;
  let displayFps = 0;
  let displayMs = 0;
  let elapsed = 0;

  function tick(now) {
    if (stopped) return;
    requestAnimationFrame(tick);
    if (tabHidden) {
      lastNow = now;
      return;
    }

    const rawDt = (now - lastNow) / 1000;
    lastNow = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    elapsed += dt;

    flowers.update(elapsed, dt);
    sailboat.update(elapsed, dt);
    farBoats.forEach((b) => b.update(elapsed, dt));
    seabirds.update(elapsed, dt);
    beachPalms.update(elapsed);
    const camInfo = director.update(elapsed, dt);
    updateSectionVisibility(camInfo.shot, elapsed);
    if (pricingEl && !glassOff) glass.update();

    const frame = engine.renderFrame(dt, {
      sprayIntensity: camInfo.sprayIntensity,
      activeShot: camInfo.shot,
    });
    latestWaterH = frame.waterH;
    framesDrawn++;
    if (framesDrawn === 3) fadeOutPoster();
    if (framesDrawn === 10) releaseRest();
    if (qs.get('governor') !== '0') governor.push(rawDt * 1000);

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

  window.__world = {
    getAssetStatus: getAssetLoadStatus,
    getMetrics: () => ({
      fps: displayFps,
      frameMs: Number(displayMs.toFixed(1)),
      fftSize: engine.fftSize,
      quality: qualityKey,
      renderScale: engine.params.scale,
      shot: director.getActiveShot(),
      underwater: camera.position.y < latestWaterH,
    }),
    setShot: (s) => {
      currentUiShot = s;
      director.setMode(s, true);
      syncHudButtons();
    },
    toggleSliders,
    setParam: (k, v) => {
      engine.setParam(k, v);
      refreshAllSliders();
    },
    defaults: DEFAULT_WORLD_PARAMS,
    profile: { ...profile, tier: qualityKey, reasons: pick.reasons },
    sections: () => ({ released: releasedSections(), visible: ALL_SECTIONS.filter((k) => sectionGroups[k]?.visible) }),
  };

  requestAnimationFrame(tick);
}

boot();
