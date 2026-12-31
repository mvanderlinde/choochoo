import * as THREE from 'three';
import { naturalHeight, biomeWeights, smooth, mix, perlin, WATER_Y, snowiness } from './heights.js';
import { GROUND_C, SNOW_LINE, TREE_LINE } from './terrain.js';

// The far-off land beyond the terrain tiles: one coarse, plain mesh about 10 km across, so from up
// in the mountains you can see out over the valleys to the peaks beyond. It's rebuilt round the
// train (a few rows a frame) once it has travelled a way. Where the detailed tiles are, it's pushed
// down out of sight under them.
const SIZE = 9600, N = 120, CS = SIZE / N, M = N + 3;
const BUDGET_MS = 3;      // building time per frame
const MOVE = 900;         // rebuild once the train is this far from the middle
const DROP = 30;          // how far it sinks under the terrain tiles, at their edge (where the newest are still being built)...
const DEEP = 600, DEEP_IN = 200; // ...and further in, all the way down out of the way: the track can run far below the
                          // land in a tunnel or a deep cutting, and only 30 m down it would cut through them

const rock = new THREE.Color(0x857d74), snow = new THREE.Color(0xf4f7fb), sand = new THREE.Color(0xd9c98f), forest = new THREE.Color(0x2f5a2c);

export class FarLand {
  constructor(scene) {
    const V = (N + 1) * (N + 1);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(V * 3), 3));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(V * 3), 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(V * 3), 3));
    const idx = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + N + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    this.geo.setIndex(idx);
    this.near = { value: new THREE.Vector4() };
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNear = this.near;
      sh.vertexShader = 'uniform vec4 uNear;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 farW = modelMatrix * vec4(transformed, 1.0);
        float farIn = min(min(farW.x - uNear.x, uNear.z - farW.x), min(farW.z - uNear.y, uNear.w - farW.z));
        if (farIn > 0.0) transformed.y -= ${DROP.toFixed(1)} + ${DEEP.toFixed(1)} * smoothstep(0.0, ${DEEP_IN.toFixed(1)}, farIn);`);
    };
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.centre = null;
    this.job = null;
  }

  // pos: the train; near: [minX, minZ, maxX, maxZ] of the detailed terrain tiles
  update(pos, near) {
    this.near.value.set(near[0], near[1], near[2], near[3]);
    if (!this.job && (!this.centre || Math.hypot(pos.x - this.centre.x, pos.z - this.centre.z) > MOVE)) {
      this.job = this.build(Math.round(pos.x / CS) * CS, Math.round(pos.z / CS) * CS);
    }
    if (this.job) {
      const t0 = performance.now();
      while (performance.now() - t0 < BUDGET_MS) if (this.job.next().done) { this.job = null; break; }
    }
  }

  *build(cx, cz) {
    const x0 = cx - SIZE / 2, z0 = cz - SIZE / 2;
    const H = new Float32Array(M * M);
    for (let j = 0; j < M; j++) {
      for (let i = 0; i < M; i++) H[j * M + i] = naturalHeight(x0 + (i - 1) * CS, z0 + (j - 1) * CS);
      yield;
    }
    const pos = new Float32Array((N + 1) * (N + 1) * 3), nor = new Float32Array(pos.length), col = new Float32Array(pos.length);
    const n = new THREE.Vector3(), c = new THREE.Color();
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const v = (j * (N + 1) + i) * 3, x = x0 + i * CS, z = z0 + j * CS, h = H[(j + 1) * M + i + 1];
        n.set(H[(j + 1) * M + i] - H[(j + 1) * M + i + 2], 2 * CS, H[j * M + i + 1] - H[(j + 2) * M + i + 1]).normalize();
        pos[v] = x - cx; pos[v + 1] = h; pos[v + 2] = z - cz;
        nor[v] = n.x; nor[v + 1] = n.y; nor[v + 2] = n.z;
        const bw = biomeWeights(x, z), m = bw.w.mountain ?? 0;
        c.setRGB(0, 0, 0);
        for (const b in bw.w) { const [p, q] = GROUND_C[b]; c.r += bw.w[b] * (p.r + q.r) / 2; c.g += bw.w[b] * (p.g + q.g) / 2; c.b += bw.w[b] * (p.b + q.b) / 2; }
        // the woods on the mountainsides, up to the tree line
        c.lerp(forest, 0.55 * m * smooth(-0.1, 0.3, perlin.noise(x / 300, z / 300, 4.4)) * smooth(TREE_LINE, TREE_LINE - 30, h));
        c.lerp(rock, smooth(0.8, 0.6, n.y));
        const snowLine = mix(95, SNOW_LINE, m);
        c.lerp(snow, smooth(snowLine, snowLine + 25, h + perlin.noise(x / 150, z / 150, 5) * 25) * smooth(0.45, 0.65, n.y));
        c.lerp(sand, smooth(WATER_Y + 1.6, WATER_Y + 0.4, h));
        c.lerp(snow, 0.93 * snowiness(bw) * smooth(0.55, 0.8, n.y));
        col[v] = c.r; col[v + 1] = c.g; col[v + 2] = c.b;
      }
      yield;
    }
    this.geo.attributes.position.array.set(pos);
    this.geo.attributes.normal.array.set(nor);
    this.geo.attributes.color.array.set(col);
    for (const k of ['position', 'normal', 'color']) this.geo.attributes[k].needsUpdate = true;
    this.mesh.position.set(cx, 0, cz);
    this.mesh.visible = true;
    this.centre = { x: cx, z: cz };
  }
}
