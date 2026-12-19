import * as THREE from 'three';

/**
 * Seamless 512x512 RGBA Ocean Detail Texture — adapted from Poseidon (MIT License).
 * Baked once at startup for hardware mipmapped filtering (zero horizon aliasing!):
 *   R = coarse cellular bubble-raft foam holes (5 cells/tile, lognormal radius)
 *   G = finer cellular bubble-raft foam holes (11 cells/tile, non-harmonic)
 *   B = 5-octave seamless FBM wave-ripple height
 *   A = 2x-frequency seamless FBM capillary micro-ripple height
 */

const TARGET_MEAN = 0.4089;
const TARGET_STD = 0.1328;

function cellularField(size, cells, sigmaLog, seed) {
  let s = seed >>> 0;
  const rng = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const n = cells * cells;
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const pr = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = rng();
    py[i] = rng();
    const u1 = Math.max(rng(), 1e-9);
    const u2 = rng();
    const g = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    pr[i] = Math.exp(g * sigmaLog);
  }
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const cy = Math.floor(fy);
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const cx = Math.floor(fx);
      let best = 1e9;
      for (let oy = -2; oy <= 2; oy++) {
        const gy = (((cy + oy) % cells) + cells) % cells;
        for (let ox = -2; ox <= 2; ox++) {
          const gx = (((cx + ox) % cells) + cells) % cells;
          const idx = gy * cells + gx;
          const dx = cx + ox + px[idx] - fx;
          const dy = cy + oy + py[idx] - fy;
          const d = Math.hypot(dx, dy) / pr[idx];
          if (d < best) best = d;
        }
      }
      out[y * size + x] = best;
    }
  }
  return out;
}

function renormalise(f) {
  let sum = 0;
  let sum2 = 0;
  for (let i = 0; i < f.length; i++) {
    sum += f[i];
    sum2 += f[i] * f[i];
  }
  const mean = sum / f.length;
  const gain = TARGET_STD / Math.sqrt(Math.max(sum2 / f.length - mean * mean, 1e-9));
  for (let i = 0; i < f.length; i++) f[i] = (f[i] - mean) * gain + TARGET_MEAN;
  return f;
}

function tileableValueNoise(size, period, seed) {
  let s = seed >>> 0;
  const rng = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();

  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * period;
    const y0 = Math.floor(fy) % period;
    const y1 = (y0 + 1) % period;
    const ty = fy - Math.floor(fy);
    const sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * period;
      const x0 = Math.floor(fx) % period;
      const x1 = (x0 + 1) % period;
      const tx = fx - Math.floor(fx);
      const sx = tx * tx * (3 - 2 * tx);
      const a = grid[y0 * period + x0];
      const b = grid[y0 * period + x1];
      const c = grid[y1 * period + x0];
      const d = grid[y1 * period + x1];
      out[y * size + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    }
  }
  return out;
}

function buildSeamlessFbm(size, basePeriod, octaves, persistence, seed) {
  const out = new Float32Array(size * size);
  let amp = 1.0;
  let ampSum = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    const layer = tileableValueNoise(size, period, seed + o * 7919);
    for (let i = 0; i < out.length; i++) out[i] += layer[i] * amp;
    ampSum += amp;
    amp *= persistence;
    period *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= ampSum;
  return renormalise(out);
}

export function createOceanDetailTexture(size = 256) {
  const cellC = renormalise(cellularField(size, 5, 0.45, 0x9e3779b9));
  const cellF = renormalise(cellularField(size, 11, 0.45, 0x7f4a7c15));
  const fbmLow = buildSeamlessFbm(size, 6, 4, 0.64, 0x1337beef);
  const fbmHigh = buildSeamlessFbm(size, 12, 4, 0.64, 0x51a7c0de);

  const data = new Uint8Array(size * size * 4);
  const toByte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let i = 0; i < size * size; i++) {
    data[i * 4 + 0] = toByte(cellC[i]);
    data[i * 4 + 1] = toByte(cellF[i]);
    data[i * 4 + 2] = toByte(fbmLow[i]);
    data[i * 4 + 3] = toByte(fbmHigh[i]);
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
