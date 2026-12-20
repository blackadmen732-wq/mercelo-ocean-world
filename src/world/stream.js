import * as THREE from 'three';
import { shoreXAt, streamZAt, streamHalfWidth, streamWaterAt, STREAM } from '../ocean/abyssalEngine.js';

/**
 * The stream's water: a clear, shallow ribbon that follows the carved stream bed out of the
 * trees and across the beach into the sea. Real refraction of the sand bed through the water
 * (transmission, IOR 1.33, a faint green-blue absorption over depth), sky reflections, and
 * small ripples carried downstream by the flow. It fades into the sea at the mouth.
 */
function rippleNormalTexture(size = 256) {
  // tileable value-noise height field -> normal map
  const h = new Float32Array(size * size);
  const rnd = (i, j, o) => { const n = Math.sin((((i % o) + o) % o) * 127.1 + (((j % o) + o) % o) * 311.7 + o * 74.7) * 43758.5453; return n - Math.floor(n); };
  for (let oct = 0, amp = 1, cells = 8; oct < 4; oct++, amp *= 0.5, cells *= 2) {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells, fy = (y / size) * cells;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      let tx = fx - ix, ty = fy - iy;
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const a = rnd(ix, iy, cells), b = rnd(ix + 1, iy, cells), c = rnd(ix, iy + 1, cells), d = rnd(ix + 1, iy + 1, cells);
      h[y * size + x] += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
    }
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const hx = h[y * size + ((x + 1) % size)] - h[y * size + ((x - 1 + size) % size)];
    const hy = h[((y + 1) % size) * size + x] - h[((y - 1 + size) % size) * size + x];
    const nx = -hx * 3, ny = -hy * 3, nz = 1, l = Math.hypot(nx, ny, nz);
    const o = (y * size + x) * 4;
    data[o] = (nx / l * 0.5 + 0.5) * 255; data[o + 1] = (ny / l * 0.5 + 0.5) * 255; data[o + 2] = (nz / l * 0.5 + 0.5) * 255; data[o + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function createStream() {
  const group = new THREE.Group();
  group.userData.section = 'stream';

  // Ribbon along the stream: a row of cross-sections every half metre
  const xMouth = shoreXAt(STREAM.z0) - 5;
  const N = 180, ACROSS = 8;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= N; i++) {
    const x = xMouth + i * 0.5;
    const zc = streamZAt(x);
    const s = x - shoreXAt(zc);
    const hw = streamHalfWidth(s) * 1.12;
    const y = streamWaterAt(s) + 0.01;
    // direction across the stream (perpendicular to its course in the xz plane)
    const dz = streamZAt(x + 0.25) - streamZAt(x - 0.25);
    const tx = 0.5, l = Math.hypot(tx, dz);
    const ax = -dz / l, az = tx / l;
    for (let j = 0; j <= ACROSS; j++) {
      const f = j / ACROSS * 2 - 1;
      pos.push(x + ax * hw * f, y, zc + az * hw * f);
      uv.push(i * 0.5 / 3.0, (f * hw) / 3.0);
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < ACROSS; j++) {
    const a = i * (ACROSS + 1) + j, b = a + ACROSS + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  const nor = rippleNormalTexture();
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0,
    roughness: 0.035,
    transmission: 1.0,
    thickness: 0.06, // small refraction offset, so the bed bends without smearing at the frame edge
    ior: 1.333,
    attenuationColor: new THREE.Color(0.42, 0.78, 0.74),
    attenuationDistance: 0.1,
    normalMap: nor,
    normalScale: new THREE.Vector2(0.6, 0.6),
    envMapIntensity: 1.1,
    specularIntensity: 1.0,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  group.add(mesh);

  function update(time) {
    if (!group.visible) return;
    // the ripples are carried downstream (toward the sea, -x)
    nor.offset.set(time * 0.22, Math.sin(time * 0.3) * 0.03);
  }

  return { group, update };
}
