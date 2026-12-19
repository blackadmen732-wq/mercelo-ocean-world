import * as THREE from 'three';
import { sampleOcean } from './waves.js';

/**
 * Autonomous Documentary Cinematographer (World-Only Rebuild).
 *
 * Smoothly transitions inside ONE unbroken 3D world between:
 *  - Opening Rise: Underwater sanctuary (bottom-right looking up through bubbles,
 *    god rays & Snell's window) -> breaking surface beside blooming lilies -> golden sunset!
 *  - Curated autonomous compositions:
 *      1. `horizon`   — Wide golden-hour cumulus sunset, foreground lilies, midground yacht
 *      2. `wave`      — Water-level view straight into the glowing molten-gold curling barrel wave
 *      3. `flowers`   — Elevated 3/4 macro over bloomed white lilies, plumerias, pink petals & ripples
 *      4. `sailboat`  — Graceful 3/4 yacht beam shot (~18m away, full sails, wake & golden horizon)
 *      5. `seabirds`  — Tracking rigged flying seabirds soaring against golden cumulus clouds
 *      6. `underwater`— Luminous turquoise seabed caustics, god rays, bubbles & Snell's window
 */

function smootherstep(t) {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c * c * c * (c * (c * 6 - 15) + 10);
}

export class AutonomousCinematographer {
  constructor(camera, { getHeroFlowerPos, getWaveFocusPos, getBoatState, getLeadBirdPos }) {
    this.camera = camera;
    this.getHeroFlowerPos = getHeroFlowerPos;
    this.getWaveFocusPos = getWaveFocusPos;
    this.getBoatState = getBoatState;
    this.getLeadBirdPos = getLeadBirdPos;

    this.mode = 'auto';
    this.introStartTime = 0;
    this.introDuration = 6.2;
    this.inIntro = true;

    this.playlist = ['horizon', 'wave', 'flowers', 'sailboat', 'seabirds', 'horizon'];
    this.shotDurations = [10.0, 9.5, 9.0, 10.0, 8.5, 10.0];
    this.shotIndex = 0;
    this.shotElapsed = 0;

    this.currentPos = new THREE.Vector3(6.4, -3.4, 9.2);
    this.currentTarget = new THREE.Vector3(0.4, 1.3, 1.2);
    this.desiredPos = new THREE.Vector3();
    this.desiredTarget = new THREE.Vector3();

    this.pointer = new THREE.Vector2(0, 0);
    this.smoothPointer = new THREE.Vector2(0, 0);
    this.reducedMotion = false;

    this._v1 = new THREE.Vector3();
    this._oceanSample = { y: 0 };

    // Bottom-right underwater -> surface breach beside blooming flowers -> golden sunset horizon
    this.introPosCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(6.4, -3.4,  9.2),
      new THREE.Vector3(4.8, -1.6,  7.8),
      new THREE.Vector3(3.2,  0.45, 7.0),
      new THREE.Vector3(2.2,  1.85, 9.4),
      new THREE.Vector3(2.0,  2.95, 13.0),
    ]);

    this.introTargetCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.2,  1.6,  1.0),
      new THREE.Vector3(1.1,  0.5,  2.8),
      new THREE.Vector3(1.3,  0.12, 3.6),
      new THREE.Vector3(-2.5, 0.9, -12.0),
      new THREE.Vector3(-5.0, 2.2, -42.0),
    ]);
  }

  replayIntro(nowTime) {
    this.mode = 'auto';
    this.inIntro = true;
    this.introStartTime = nowTime;
    this.shotIndex = 0;
    this.shotElapsed = 0;
    this.currentPos.copy(this.introPosCurve.getPoint(0));
    this.currentTarget.copy(this.introTargetCurve.getPoint(0));
  }

  setMode(mode, snap = false, time = 0) {
    this.mode = mode;
    this.inIntro = false;
    this.shotElapsed = 0;
    if (snap && mode !== 'auto') {
      this._computeShotPose(mode, time, this.camera.aspect || 1.6);
      this.currentPos.copy(this.desiredPos);
      this.currentTarget.copy(this.desiredTarget);
    }
  }

  setPointer(nx, ny) {
    this.pointer.set(THREE.MathUtils.clamp(nx, -1, 1), THREE.MathUtils.clamp(ny, -1, 1));
  }

  getActiveShotName() {
    if (this.inIntro) return 'intro';
    if (this.mode !== 'auto') return this.mode;
    return this.playlist[this.shotIndex];
  }

  _computeShotPose(shot, time, aspect) {
    const portraitPad = aspect < 0.85 ? 1.25 : 1.0;

    if (shot === 'underwater') {
      // Frame BOTH bright sandy seabed caustics in the lower 45% AND sunlit god rays + Snell's Window overhead!
      this.desiredPos.set(
        6.2 + Math.sin(time * 0.20) * 0.8,
        -3.5 + Math.sin(time * 0.28) * 0.25,
        8.6 + Math.cos(time * 0.18) * 0.7
      );
      this.desiredTarget.set(
        0.5 + Math.sin(time * 0.14) * 0.5,
        -2.05,
        0.4
      );
      return;
    }

    if (shot === 'flowers') {
      const hero = this.getHeroFlowerPos(this._v1);
      const orbit = time * 0.10;
      this.desiredPos.set(
        hero.x + Math.sin(orbit) * 1.9 * portraitPad + 1.6,
        2.65 + Math.sin(time * 0.3) * 0.12,
        hero.z + Math.cos(orbit) * 1.8 * portraitPad + 2.7
      );
      this.desiredTarget.set(hero.x + 0.45, hero.y - 0.05, hero.z - 0.55);
      return;
    }

    if (shot === 'wave') {
      // Water-level cinema shot staring straight into the backlit glowing molten-gold hollow curling barrel!
      const focus = this.getWaveFocusPos(this._v1);
      this.desiredPos.set(
        focus.x + 6.4 * portraitPad + Math.sin(time * 0.16) * 1.1,
        1.42 + Math.sin(time * 0.36) * 0.12,
        focus.z + 9.2 * portraitPad + Math.cos(time * 0.14) * 1.0
      );
      this.desiredTarget.set(focus.x - 1.2, focus.y + 0.55, focus.z - 0.8);
      return;
    }

    if (shot === 'sailboat') {
      // Proper cinematic 3/4 yacht framing (~19m away so ENTIRE hull, tall sails, wake & sunset fit!)
      const boat = this.getBoatState();
      const bx = boat.position.x;
      const bz = boat.position.z;
      const sinH = Math.sin(boat.heading);
      const cosH = Math.cos(boat.heading);
      const side = 16.5 * portraitPad;
      const ahead = 9.5 * portraitPad;
      this.desiredPos.set(
        bx + cosH * side + sinH * ahead,
        3.6 + Math.sin(time * 0.32) * 0.25,
        bz - sinH * side + cosH * ahead
      );
      this.desiredTarget.set(bx, 3.2, bz);
      return;
    }

    if (shot === 'seabirds') {
      // Sweeping golden-hour shot tracking the rigged soaring birds over sunlit waves & cumulus clouds!
      const lead = this.getLeadBirdPos(this._v1);
      this.desiredPos.set(
        lead.x * 0.35 + 6.5,
        5.2 + Math.sin(time * 0.24) * 0.4,
        lead.z + 18.5 * portraitPad
      );
      this.desiredTarget.set(lead.x * 0.75 - 2.0, lead.y + 0.4, lead.z - 6.0);
      return;
    }

    // Default signature 'horizon': golden cumulus sky, glowing sun, breaking wave left, yacht midground, lilies near!
    const sway = Math.sin(time * 0.10);
    const drift = Math.cos(time * 0.08);
    this.desiredPos.set(
      2.2 + sway * 2.4 * portraitPad,
      3.05 + Math.sin(time * 0.26) * 0.16,
      12.8 * portraitPad + drift * 1.3
    );
    this.desiredTarget.set(-5.2 + sway * 1.6, 2.35, -42.0);
  }

  update(time, dt, activeWaves) {
    this.smoothPointer.lerp(this.pointer, Math.min(1, dt * 3.5));
    const aspect = this.camera.aspect || 1.6;

    if (this.reducedMotion) {
      this.inIntro = false;
      this._computeShotPose('horizon', 0, aspect);
      this.currentPos.lerp(this.desiredPos, Math.min(1, dt * 2.0));
      this.currentTarget.lerp(this.desiredTarget, Math.min(1, dt * 2.0));
    } else if (this.inIntro && this.mode === 'auto') {
      const rawT = (time - this.introStartTime) / this.introDuration;
      if (rawT >= 1.0) {
        this.inIntro = false;
        this.shotIndex = 0;
        this.shotElapsed = 0;
      }
      const u = smootherstep(Math.min(rawT, 1.0));
      this.introPosCurve.getPoint(u, this.desiredPos);
      this.introTargetCurve.getPoint(u, this.desiredTarget);
      const follow = Math.min(1, dt * 4.5);
      this.currentPos.lerp(this.desiredPos, follow);
      this.currentTarget.lerp(this.desiredTarget, follow);
    } else {
      if (this.mode === 'auto') {
        this.shotElapsed += dt;
        if (this.shotElapsed >= this.shotDurations[this.shotIndex]) {
          this.shotElapsed = 0;
          this.shotIndex = (this.shotIndex + 1) % this.playlist.length;
        }
      }

      const shot = this.getActiveShotName();
      this._computeShotPose(shot, time, aspect);

      const lerpRate = this.mode === 'auto' ? 0.55 : 1.45;
      this.currentPos.lerp(this.desiredPos, Math.min(1, dt * lerpRate));
      this.currentTarget.lerp(this.desiredTarget, Math.min(1, dt * lerpRate * 1.15));

      if (shot !== 'underwater') {
        sampleOcean(this.currentPos.x, this.currentPos.z, time, Math.min(activeWaves, 8), this._oceanSample);
        const minSafeY = this._oceanSample.y + 0.65;
        if (this.currentPos.y < minSafeY) {
          this.currentPos.y = THREE.MathUtils.lerp(this.currentPos.y, minSafeY, Math.min(1, dt * 6.0));
        }
      }
    }

    const px = this.smoothPointer.x * 0.65;
    const py = this.smoothPointer.y * 0.32;
    this.camera.position.set(this.currentPos.x + px, this.currentPos.y + py, this.currentPos.z);
    this.camera.lookAt(this.currentTarget.x + px * 0.35, this.currentTarget.y + py * 0.22, this.currentTarget.z);
  }
}
