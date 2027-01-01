import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { coloredGeo } from './flora.js';

// Mountain villages (stations in the mountains that aren't ski villages: plan.js, SPECIAL.alp) have
// chalets (built by the terrain tiles) and a little farm: cows with bells grazing in a fenced meadow
// across the line, goats on a boulder past the end of the platform, and milk churns on the platform.
// Positions are in station coordinates: u along the track, v sideways (+v = the platform side).

const V3 = THREE.Vector3;
// the meadow (across the line from the platform, towards one end), kept clear of houses: stations.js
export const PADDOCK = { u0: -36, u1: -16, v0: -21, v1: -9 };
const WOOD = 0x8a5a32, WHITE = 0xf4f1ea, BLACK = 0x2b2b2b, PINK = 0xf2a7a7, BELL = 0xf2c12e, HORN = 0xe8dcc0;

const box = (w, h, d, x, y, z, c) => coloredGeo(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const cyl = (r1, r2, h, x, y, z, c, seg = 8) => coloredGeo(new THREE.CylinderGeometry(r1, r2, h, seg).translate(x, y, z), c);
const ball = (r, x, y, z, c) => coloredGeo(new THREE.SphereGeometry(r, 10, 8).translate(x, y, z), c);

let M = null;
const mat = () => (M ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));

// A cow, facing +z: white with black patches, pink nose, little horns and a bell. The head is its
// own mesh (pivoting at the neck) so it can put its head down to graze.
function cow(rand) {
  const body = [box(1.2, 1.0, 2.2, 0, 1.3, 0, WHITE)];
  for (let i = 0; i < 4; i++) { // patches
    const s = rand() < 0.5 ? -1 : 1;
    body.push(box(0.05, 0.4 + rand() * 0.3, 0.5 + rand() * 0.5, s * 0.61, 1.2 + rand() * 0.4, (rand() - 0.5) * 1.6, BLACK));
  }
  body.push(box(0.6, 0.05, 0.7, 0, 1.81, (rand() - 0.5) * 1.2, BLACK));
  for (const [x, z] of [[0.4, 0.8], [-0.4, 0.8], [0.4, -0.8], [-0.4, -0.8]]) body.push(box(0.25, 0.9, 0.25, x, 0.45, z, WHITE), box(0.27, 0.15, 0.27, x, 0.07, z, BLACK));
  body.push(cyl(0.2, 0.15, 0.3, 0, 0.75, -0.5, PINK)); // udder
  body.push(cyl(0.04, 0.04, 0.9, 0, 1.2, -1.15, WHITE, 5), ball(0.1, 0, 0.75, -1.15, BLACK)); // tail
  const head = [box(0.7, 0.7, 0.8, 0, 0, 0.45, WHITE), box(0.72, 0.35, 0.3, 0, -0.15, 0.9, PINK)];
  for (const s of [-1, 1]) {
    head.push(box(0.3, 0.12, 0.18, s * 0.5, 0.2, 0.3, WHITE)); // ears
    head.push(coloredGeo(new THREE.ConeGeometry(0.06, 0.3, 5).rotateZ(-s * 0.6).translate(s * 0.3, 0.45, 0.35), HORN));
    head.push(ball(0.07, s * 0.25, 0.15, 0.86, BLACK)); // eyes
  }
  head.push(cyl(0.16, 0.2, 0.3, 0, -0.55, 0.2, BELL), box(0.5, 0.08, 0.08, 0, -0.35, 0.2, 0x7a2a1a)); // bell on its collar
  return { body: mergeGeometries(body), head: mergeGeometries(head), neck: new V3(0, 1.6, 1.05) };
}

// A goat, facing +z: small, white or brown, with a beard and curved horns.
function goat(rand) {
  const c = rand() < 0.5 ? WHITE : 0xa0744a;
  const body = [box(0.6, 0.55, 1.1, 0, 0.85, 0, c)];
  for (const [x, z] of [[0.2, 0.4], [-0.2, 0.4], [0.2, -0.4], [-0.2, -0.4]]) body.push(box(0.12, 0.6, 0.12, x, 0.3, z, c));
  body.push(box(0.1, 0.25, 0.1, 0, 1.15, -0.55, c)); // tail
  const head = [box(0.35, 0.4, 0.55, 0, 0, 0.25, c), box(0.08, 0.25, 0.08, 0, -0.3, 0.45, 0xd8d0c0)]; // beard
  for (const s of [-1, 1]) {
    head.push(coloredGeo(new THREE.TorusGeometry(0.15, 0.04, 5, 8, Math.PI).rotateY(Math.PI / 2).translate(s * 0.1, 0.25, 0.05), HORN));
    head.push(ball(0.045, s * 0.15, 0.08, 0.45, BLACK));
  }
  return { body: mergeGeometries(body), head: mergeGeometries(head), neck: new V3(0, 1.1, 0.55) };
}

// Builds the farm once the terrain is there to stand it on (like the ski area: skitown.js).
export function buildAlpineFarm(st, terrain, rand) {
  const group = new THREE.Group(), m = mat(), animals = [], statics = [];
  const at = (u, v) => new V3(st.trackPos.x + st.t.x * u + st.s.x * v, 0, st.trackPos.z + st.t.z * u + st.s.z * v);
  const clear = (p, r) => !terrain.net.nearest(p.x, p.z, r);
  const yawOf = (du, dv) => Math.atan2(st.t.x * du + st.s.x * dv, st.t.z * du + st.s.z * dv); // facing (du, dv)
  const place = (geo, p, yaw, y = terrain.heightAt(p.x, p.z)) => statics.push(geo.clone().rotateY(yaw).translate(p.x, y, p.z));
  const animal = (a, p, yaw, y) => {
    const g = new THREE.Group(), body = new THREE.Mesh(a.body, m), pivot = new THREE.Group(), head = new THREE.Mesh(a.head, m);
    pivot.position.copy(a.neck); pivot.add(head); g.add(body, pivot);
    g.position.set(p.x, y ?? terrain.heightAt(p.x, p.z), p.z); g.rotation.y = yaw;
    body.castShadow = head.castShadow = true;
    group.add(g);
    animals.push({ pivot, t: rand() * 10, speed: 0.5 + rand() * 0.4 });
  };

  // the meadow: a post-and-rail fence round it and cows in it (unless other track runs through it)
  const P = PADDOCK, corners = [[P.u0, P.v0], [P.u1, P.v0], [P.u1, P.v1], [P.u0, P.v1]];
  const fenceOK = corners.every(([u, v]) => clear(at(u, v), 6)) && clear(at((P.u0 + P.u1) / 2, (P.v0 + P.v1) / 2), 12);
  if (fenceOK) {
    const post = box(0.2, 1.3, 0.2, 0, 0.65, 0, WOOD);
    for (let k = 0; k < 4; k++) {
      const [u0, v0] = corners[k], [u1, v1] = corners[(k + 1) % 4], len = Math.hypot(u1 - u0, v1 - v0), n = Math.round(len / 2.5);
      for (let i = 0; i < n; i++) {
        const f = i / n, f2 = (i + 1) / n, a = at(u0 + (u1 - u0) * f, v0 + (v1 - v0) * f), b = at(u0 + (u1 - u0) * f2, v0 + (v1 - v0) * f2);
        if (k === 2 && i === Math.floor(n / 2)) continue; // a gap for a gate, facing the line
        const ya = terrain.heightAt(a.x, a.z), yb = terrain.heightAt(b.x, b.z);
        place(post, a, 0, ya);
        const d = a.distanceTo(b), rail = new THREE.BoxGeometry(0.08, 0.12, d).rotateX(-Math.atan2(yb - ya, d));
        for (const h of [0.55, 1.05]) place(coloredGeo(rail.clone(), WOOD), a.clone().lerp(b, 0.5), Math.atan2(b.x - a.x, b.z - a.z), (ya + yb) / 2 + h);
      }
    }
    const n = 3 + Math.floor(rand() * 2);
    for (let i = 0; i < n; i++) {
      const u = P.u0 + 3 + (i + 0.5) / n * (P.u1 - P.u0 - 6), v = P.v0 + 3 + rand() * (P.v1 - P.v0 - 6);
      animal(cow(rand), at(u, v), rand() * Math.PI * 2);
    }
    // a water trough and a hay pile
    place(mergeGeometries([box(2.4, 0.6, 0.9, 0, 0.3, 0, WOOD), box(2.2, 0.05, 0.7, 0, 0.58, 0, 0x5aa9e6)]), at(P.u1 - 3, P.v1 - 2), yawOf(1, 0));
    place(coloredGeo(new THREE.SphereGeometry(1.1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0xe3c16f), at(P.u0 + 3, P.v0 + 2.5), 0);
  }

  // goats on a big rock past the end of the platform
  const rockAt = at(29, 12);
  if (clear(rockAt, 6)) {
    const y = terrain.heightAt(rockAt.x, rockAt.z);
    statics.push(coloredGeo(new THREE.DodecahedronGeometry(2.6, 0).scale(1.3, 0.7, 1).translate(rockAt.x, y + 0.8, rockAt.z), 0x8f8a82));
    animal(goat(rand), rockAt, yawOf(-1, 0.3), y + 2.5);
    const kid = at(31.5, 14.5);
    animal(goat(rand), kid, yawOf(-0.5, -1), terrain.heightAt(kid.x, kid.z));
  }

  // milk churns on the platform, waiting for the train
  for (const [du, dv] of [[11, 0], [11.7, 0.4], [12.4, -0.1]]) {
    const p = at(du, 5.0 + dv);
    place(mergeGeometries([cyl(0.3, 0.3, 0.8, 0, 0.4, 0, 0xc9ccd1, 10), cyl(0.18, 0.28, 0.25, 0, 0.92, 0, 0xc9ccd1, 10), cyl(0.2, 0.2, 0.1, 0, 1.08, 0, 0x9aa0a8, 10)]), p, 0, st.platformTop);
  }

  if (statics.length) {
    const s = new THREE.Mesh(mergeGeometries(statics), m);
    s.castShadow = s.receiveShadow = true;
    group.add(s);
  }
  return {
    group,
    // heads go down to graze, then come up for a look round
    update(dt) {
      for (const a of animals) {
        a.t += dt * a.speed;
        const down = THREE.MathUtils.smoothstep(Math.sin(a.t), -0.2, 0.4);
        a.pivot.rotation.x = 0.9 * down;
        a.pivot.rotation.y = (1 - down) * 0.5 * Math.sin(a.t * 0.37);
      }
    },
    dispose() { group.traverse((c) => c.geometry?.dispose()); },
  };
}
