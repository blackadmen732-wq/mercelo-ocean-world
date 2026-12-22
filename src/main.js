import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { QUALITY_PRESETS, detectDefaultQuality } from './engine/quality.js';
import { createAbyssalOceanEngine, DEFAULT_WORLD_PARAMS } from './ocean/abyssalEngine.js';
import { createFloatingFlowers } from './world/flowers.js';
import { createSailboat } from './world/sailboat.js';
import { createDistantSeabirds } from './world/wildlife.js';
import { createBeachPalms } from './world/beachPalms.js';
import { createFloatingLilies } from './world/lilies.js';
import { createReef } from './world/reef.js';
import { createBreakingWave } from './world/breakingWave.js';
import { createStream } from './world/stream.js';
import { createBeachPlants } from './world/plants.js';
import { SETS, SET_BY_ID } from './sets/sets.js';
import { createCinematographer } from './engine/cinematographer.js';
import { getAssetLoadStatus, releaseSection, releasedSections } from './engine/assetPipeline.js';
import { probeDevice, pickTier, createFrameGovernor, saveMeasuredTier } from './engine/deviceProfile.js';
import { attachGlass } from './ui/glass.js';

/* Model groups the sets can show. A set shows only its own groups; the set playing
 * now loads first and the next one loads while this one plays. */
const ALL_SECTIONS = ['flowers', 'lilies', 'palms', 'plants', 'yacht', 'birds', 'reef', 'surfwave', 'stream'];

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

  const rippleDiffuseTex = texLoader.load(`./assets/sand_far_diff_${sandRes}.webp`);
  rippleDiffuseTex.wrapS = rippleDiffuseTex.wrapT = THREE.RepeatWrapping;
  rippleDiffuseTex.colorSpace = THREE.SRGBColorSpace;
  const rippleNormalTex = texLoader.load(`./assets/sand_far_nor_${sandRes}.webp`);
  rippleNormalTex.wrapS = rippleNormalTex.wrapT = THREE.RepeatWrapping;
  [sandDiffuseTex, sandNormalTex, rippleDiffuseTex, rippleNormalTex].forEach((t) => { t.anisotropy = 8; });

  const engine = createAbyssalOceanEngine({
    renderer,
    camera,
    qualityPreset,
    sandDiffuseTex,
    sandNormalTex,
    rippleDiffuseTex,
    rippleNormalTex,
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
  const lilies = createFloatingLilies(engine);
  const reef = createReef();
  const surfWave = createBreakingWave(engine);
  const stream = createStream();
  const plants = createBeachPlants({ density: qualityKey === 'lightweight' ? 0.45 : qualityKey === 'balanced' ? 0.8 : 1 });

  engine.sceneA.add(flowers.group);
  engine.sceneA.add(sailboat.root);
  const farBoatGroup = new THREE.Group();
  farBoats.forEach((b) => farBoatGroup.add(b.root));
  engine.sceneA.add(farBoatGroup);
  engine.sceneA.add(seabirds.group);
  engine.sceneA.add(beachPalms.group);
  engine.sceneA.add(lilies.group);
  engine.sceneA.add(reef.group);
  engine.sceneA.add(surfWave.group);
  engine.sceneA.add(stream.group);
  engine.sceneA.add(plants.group);

  let latestWaterH = 0;
  const director = createCinematographer(camera, {
    getSailboatPos: (out) => sailboat.getPosition(out),
    getWave: () => (surfWave.group.visible ? surfWave.state : null),
    getPalmCrown: (i, out) => beachPalms.getCrown(i, out),
    getWaterHeight: () => latestWaterH,
  });

  // ── Sets: each one is its own look, matched to a reference photo ──
  const SET_SECONDS = 12.0;
  const qsSet = qs.get('set');
  const pinnedSet = qsSet && SET_BY_ID[qsSet] ? qsSet : null;
  let currentUiShot = pinnedSet || 'auto';
  let setIndex = pinnedSet ? SETS.findIndex((x) => x.id === pinnedSet) : 0;
  let currentSet = SETS[setIndex];
  let setClock = 0;
  let firstSetReady = false; // the still image stays up until the first set's sky is in
  // Hidden cut: 0 → 1 (cover), swap the set at full cover, 1 → 0 (reveal)
  const cut = { phase: 'idle', t: 0, next: null, upS: 0.38, downS: 0.7 };
  const CUT_COLORS = { light: [1.0, 0.985, 0.955], water: [0.02, 0.2, 0.26] };

  // Real photographed skies (Poly Haven, CC0). Phones and the light tier get the 1K file
  // (1.2 MB), others the 2K file (4.4 MB). Each sky downloads once, when a set first needs it.
  const SKIES = {
    day: { file: 'day_kloofendal48d', gain: 1.5 }, // Poly Haven kloofendal_48d_partly_cloudy_puresky, sun at 48 deg
    // Golden hour: low sun, warm light, a bright glitter path on the water
    goldrays: { file: 'golden_kloppenheim', gain: 0.46 }, // Poly Haven kloppenheim_06_puresky, sun 4.7 deg up behind cumulus, light rays
    goldclear: { file: 'golden_industrial', gain: 0.44 }, // Poly Haven industrial_sunset_02_puresky, clear sun 2.3 deg up
  };
  const skyCache = {};
  function loadSky(id) {
    if (skyCache[id]) return skyCache[id];
    const sky = SKIES[id];
    const res = qualityKey === 'lightweight' ? '1k' : '2k';
    skyCache[id] = new Promise((resolve, reject) => {
      new RGBELoader().setDataType(THREE.FloatType).load(`./assets/sky/${sky.file}_${res}.hdr`, (tex) => {
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.colorSpace = THREE.LinearSRGBColorSpace;
        // The files hold only the sky's upper half (the ocean hides the rest, and it halves the
        // download). Rebuild the full panorama: the lower half is the horizon colour, darkened.
        if (tex.image.width === tex.image.height * 4) {
          const w = tex.image.width, h = tex.image.height, src = tex.image.data;
          const full = new src.constructor(w * h * 2 * 4);
          full.set(src);
          const avg = [0, 0, 0];
          for (let y = h - 4; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) avg[c] += src[(y * w + x) * 4 + c];
          for (let c = 0; c < 3; c++) avg[c] /= 4 * w;
          for (let y = h; y < 2 * h; y++) {
            const k = 0.55 * (1 - ((y - h) / h) * 0.6);
            for (let x = 0; x < w; x++) {
              const o = (y * w + x) * 4;
              full[o] = avg[0] * k; full[o + 1] = avg[1] * k; full[o + 2] = avg[2] * k; full[o + 3] = 1;
            }
          }
          tex.userData.horizon = avg.slice();
          tex.image = { data: full, width: w, height: h * 2 };
          tex.needsUpdate = true;
        }
        // Find the photo's sun (brightest texel)
        const { data, width, height } = tex.image;
        let best = -1, bi = 0;
        for (let i = 0; i < width * height; i++) {
          const l = data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722;
          if (l > best) { best = l; bi = i; }
        }
        const col = bi % width, row = Math.floor(bi / width);
        // The midday photo's sun is 60,000x brighter than its sky. Cap it so the model
        // lighting (PMREM, half-float) and the water reflections don't overflow; the
        // engine's own sun light and sun disc carry the direct sunlight.
        const CAP = 400;
        for (let i = 0; i < width * height; i++) {
          const o = i * 4, m = Math.max(data[o], data[o + 1], data[o + 2]);
          if (m > CAP) { const k = CAP / m; data[o] *= k; data[o + 1] *= k; data[o + 2] *= k; }
        }
        tex.userData.sunAz = ((col + 0.5) / width - 0.5) * 2 * Math.PI;
        tex.userData.sunEl = (0.5 - (row + 0.5) / height) * Math.PI;
        tex.userData.gain = sky.gain;
        resolve(tex);
      }, undefined, reject);
    });
    return skyCache[id];
  }

  // Put a set's sky, sun, water and grade on the engine (call only when its sky is loaded)
  function applySetLook(set, tex) {
    engine.resetParams();
    if (!set.sun) {
      // Golden sets: the light comes from where the photo's sun really is
      const wantAz = (DEFAULT_WORLD_PARAMS.sunAzim * Math.PI) / 180;
      const el = tex.userData.sunEl;
      const sunDirection = new THREE.Vector3(Math.cos(el) * Math.cos(wantAz), Math.sin(el), Math.cos(el) * Math.sin(wantAz));
      engine.setSkyHdr(tex, { yaw: tex.userData.sunAz - wantAz, gain: tex.userData.gain, sunDirection });
    } else {
      // Daytime sets: a real midday photo (sun 48 deg up). Turn it so its sun sits where the
      // set wants the light, and light the water and models from the photo's own sun.
      const wantAz = (set.sun.azim * Math.PI) / 180;
      const el = tex.userData.sunEl;
      const sunDirection = new THREE.Vector3(Math.cos(el) * Math.cos(wantAz), Math.sin(el), Math.cos(el) * Math.sin(wantAz));
      engine.setSkyHdr(tex, { yaw: tex.userData.sunAz - wantAz, gain: tex.userData.gain, sunDirection });
    }
    Object.entries(set.params || {}).forEach(([k, v]) => engine.setParam(k, v));
    // Open water: a bright clear blue by day, deep teal against the low sun
    engine.params.scatter.set(set.scatter || (set.golden ? '#07333f' : '#0a4e6e'));
    engine.setGrade(set.golden || 0);
    sailboat.setMood(set.golden || 0);
    farBoats.forEach((b) => b.setMood(set.golden || 0));
    seabirds.setMood(set.golden || 0);
    // Light haze in the humid air: far palms, trees and the end of the beach fade toward the
    // photo's own horizon colour, which gives the scene its depth
    if (tex.userData.horizon) {
      const hz = tex.userData.horizon, g = tex.userData.gain * 0.95;
      engine.setHaze(hz[0] * g, hz[1] * g, hz[2] * g, set.haze ?? 0.0014);
    }
    // Sun shadows of the palms, trees and plants, drawn from the real sun direction, so they
    // always match the trees and the fronds' shadows move with the wind (phones: drawn once)
    const shaded = (set.sections || []).includes('palms');
    engine.setSunShadows({ on: shaded, live: qualityKey !== 'lightweight', center: { x: 42, z: -27 }, half: 62, mapSize: qualityKey === 'lightweight' ? 1024 : 2048 });
    // show the set's models first, so shots that follow a model (the wave) frame it at once
    updateSectionVisibility(set);
    director.setMode(set.shot, true);
    if ((set.sections || []).includes('surfwave')) surfWave.restart();
    refreshAllSliders();
  }

  function preloadSet(set) {
    if (!set) return;
    loadSky(set.sky);
    (set.sections || []).forEach(releaseSection);
  }

  function goToSet(nextSet, { instant = false } = {}) {
    if (!nextSet) return;
    preloadSet(nextSet);
    if (instant) {
      loadSky(nextSet.sky).then((tex) => {
        firstSetReady = true;
        currentSet = nextSet;
        setClock = 0;
        applySetLook(nextSet, tex);
        preloadSet(SETS[(SETS.indexOf(nextSet) + 1) % SETS.length]);
      });
      return;
    }
    if (cut.phase !== 'idle') return;
    cut.phase = 'cover';
    cut.t = 0;
    cut.next = nextSet;
    cut.ready = false;
    loadSky(nextSet.sky).then((tex) => { cut.tex = tex; cut.ready = true; });
    engine.setFlash(0, CUT_COLORS[nextSet.cut] || CUT_COLORS.light);
  }

  function updateCut(dt) {
    if (cut.phase === 'idle') return;
    cut.t += dt;
    if (cut.phase === 'cover') {
      const k = Math.min(1, cut.t / cut.upS);
      engine.setFlash(k * k, null);
      if (k >= 1 && cut.ready) {
        currentSet = cut.next;
        setIndex = SETS.indexOf(currentSet);
        setClock = 0;
        applySetLook(currentSet, cut.tex);
        preloadSet(SETS[(setIndex + 1) % SETS.length]);
        syncHudButtons();
        cut.phase = 'reveal';
        cut.t = 0;
      }
    } else if (cut.phase === 'reveal') {
      const k = Math.min(1, cut.t / cut.downS);
      engine.setFlash(1 - k * (2 - k), null);
      if (k >= 1) {
        engine.setFlash(0, null);
        cut.phase = 'idle';
      }
    }
  }

  // HUD elements
  const statusPill = document.getElementById('status-pill');
  const hudRoot = document.getElementById('world-hud');
  // One button per set, built from the set list (index page only)
  const dock = document.querySelector('.hud-dock');
  if (dock) {
    dock.querySelectorAll('[data-shot]').forEach((b) => b.remove());
    const sep = dock.querySelector('.dock-sep');
    [{ id: 'auto', label: 'Auto' }, ...SETS].forEach((st) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.shot = st.id;
      b.textContent = st.label;
      dock.insertBefore(b, sep);
    });
  }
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
    shotButtons.forEach((b) => b.classList.toggle('active', currentUiShot === 'auto' ? b.dataset.shot === 'auto' : b.dataset.shot === currentSet.id));
    qualityButtons.forEach((b) => b.classList.toggle('active', b.dataset.quality === qualityKey));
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
      if (currentUiShot !== 'auto') goToSet(SET_BY_ID[currentUiShot]);
      syncHudButtons();
    });
  });

  qualityButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetQ = btn.dataset.quality;
      if (targetQ === qualityKey) return;
      const nextQs = new URLSearchParams(window.location.search);
      nextQs.set('quality', targetQ);
      if (currentUiShot && currentUiShot !== 'auto') nextQs.set('set', currentUiShot);
      window.location.search = nextQs.toString();
    });
  });

  if (skyBtn) skyBtn.style.display = 'none'; // each set picks its own sky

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
      director.resetOffsets();
      goToSet(SETS[0]);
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

  // Only the playing set's models are shown. Its models and sky load first; the next set's
  // load while this one plays, so nothing downloads before it can be seen.
  const sectionGroups = {
    flowers: flowers.group,
    lilies: lilies.group,
    palms: beachPalms.group,
    yacht: sailboat.root,
    birds: seabirds.group,
    reef: reef.group,
    surfwave: surfWave.group,
    stream: stream.group,
    plants: plants.group,
  };
  function updateSectionVisibility(set) {
    const need = set.sections || [];
    ALL_SECTIONS.forEach((k) => {
      if (sectionGroups[k]) sectionGroups[k].visible = need.includes(k);
    });
    farBoatGroup.visible = sectionGroups.yacht.visible;
  }
  ALL_SECTIONS.forEach((k) => { if (sectionGroups[k]) sectionGroups[k].visible = false; });
  farBoatGroup.visible = false;
  goToSet(currentSet, { instant: true });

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
    if (!firstSetReady) return;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    elapsed += dt;

    // Set clock: in Auto, cut to the next set every SET_SECONDS
    if (currentUiShot === 'auto' && cut.phase === 'idle') {
      setClock += dt;
      if (setClock >= SET_SECONDS) goToSet(SETS[(setIndex + 1) % SETS.length]);
    }
    updateCut(dt);
    if (flowers.group.visible) flowers.update(elapsed, dt);
    lilies.update(elapsed, dt);
    reef.update(elapsed, dt);
    surfWave.update(elapsed, dt);
    stream.update(elapsed);
    if (plants.group.visible) plants.update(elapsed);
    sailboat.update(elapsed, dt);
    farBoats.forEach((b) => b.update(elapsed, dt));
    seabirds.update(elapsed, dt);
    beachPalms.update(elapsed);
    const camInfo = director.update(elapsed, dt);
    if (pricingEl && !glassOff) glass.update();

    const frame = engine.renderFrame(dt, {
      sprayIntensity: camInfo.sprayIntensity,
      activeShot: camInfo.shot,
    });
    latestWaterH = frame.waterH;
    framesDrawn++;
    if (framesDrawn === 3) fadeOutPoster();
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
    // test hook: jump the animation clock forward (screenshots on slow software GPUs)
    skip: (sec) => { elapsed += sec; },
    getMetrics: () => ({
      fps: displayFps,
      frameMs: Number(displayMs.toFixed(1)),
      fftSize: engine.fftSize,
      quality: qualityKey,
      renderScale: engine.params.scale,
      shot: director.getActiveShot(),
      underwater: camera.position.y < latestWaterH,
    }),
    setSet: (id, instant = true) => {
      if (!SET_BY_ID[id]) return false;
      currentUiShot = id;
      goToSet(SET_BY_ID[id], { instant });
      syncHudButtons();
      return true;
    },
    currentSet: () => currentSet.id,
    cutPhase: () => cut.phase,
    sets: SETS.map((x) => x.id),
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
