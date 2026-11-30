// Presbyornis — a long-legged, long-necked, duck-billed waterfowl from the Paleocene.
// Modern songbirds are not in this fauna. In flight the neck is outstretched and the
// legs trail, the way anseriforms carry them; the wingbeat is a slow waterfowl stroke
// with long glides over the river. Feather cards follow the gorge's existing shoulder
// / wrist split. The route and 5.5 m/s circuit speed are what verify.mjs samples.
import { BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, SphereGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { riverCenterX } from '../water/river';

const tau = Math.PI * 2;
const plumage = new MeshStandardMaterial({ vertexColors: true, roughness: 0.78, side: DoubleSide });
const bareMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.02 });
const soot = new Color('#2a2c29'), slate = new Color('#667066'), ash = new Color('#c2bfb4'), cream = new Color('#e2dbd0');
const footC = new Color('#3c3632');

function feather(x: number, y: number, z: number, dx: number, dz: number, width: number, tint: number) {
  const pos: number[] = [], colors: number[] = [], idx: number[] = [];
  const len = Math.max(1e-4, Math.hypot(dx, dz)), col = new Color();
  for (let j = 0; j <= 10; j++) {
    const t = j / 10, w = width * Math.pow(Math.sin(Math.PI * t), 0.72);
    for (const side of [-1, 0, 1]) {
      const off = w * side * (side < 0 ? 0.8 : 1.08);
      pos.push(x + dx * t + off * dz / len, y + 0.008 * Math.sin(Math.PI * t) - Math.abs(off) * 0.18, z + dz * t - off * dx / len);
      // pale coverts, dark vanes: tint 0 is a primary, tint 1 is a covert
      col.copy(soot).lerp(ash, Math.min(1, tint + 0.08 * Math.sin(12 * t)));
      if (t > 0.82) col.lerp(soot, 0.55);
      col.multiplyScalar(side === 0 ? 1.14 : 0.9);
      colors.push(col.r, col.g, col.b);
    }
    if (j) for (let k = 0; k < 2; k++) { const i = j * 3 + k; idx.push(i - 3, i, i - 2, i - 2, i, i + 1); }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function paint(g: BufferGeometry, color: Color) {
  const rgb = new Float32Array(g.getAttribute('position').count * 3);
  for (let i = 0; i < rgb.length; i += 3) color.toArray(rgb, i);
  g.setAttribute('color', new Float32BufferAttribute(rgb, 3));
  return g;
}

function plumageMesh(parts: BufferGeometry[], mat: MeshStandardMaterial = plumage) {
  const mesh = new Mesh(mergeGeometries(parts), mat);
  for (const g of parts) g.dispose();
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export class RiverBird {
  readonly group = new Group();
  readonly length: number;
  private wings: Group[] = [];
  private wrists: Group[] = [];
  private tail = new Group();
  private legs = new Group();
  private route = new CatmullRomCurve3([
    [-1.4, 2.6, 7], [-1.0, 1.35, 0], [-1.7, 4.5, -10], [-1.0, 5.1, -19], [2.6, 5.6, -23],
    [3.0, 4.4, -14], [2.3, 7.0, -4], [2.0, 4.6, 5], [2.0, 3.4, 14], [-1.0, 3.1, 17], [-2.2, 2.8, 13],
  ].map(([off, y, z]) => new Vector3(riverCenterX(z) + off, y, z)), true);
  private dir = new Vector3();
  private ahead = new Vector3();

  constructor() {
    this.length = this.route.getLength();
    this.group.name = 'Presbyornis';
    const pos: number[] = [], colors: number[] = [], idx: number[] = [];
    // Rump, deep breast, outstretched neck, small head, spatulate bill (wide, flat).
    const rings: [number, number, number, number][] = [
      [-0.20, 0.012, 0.014, 0.012], [-0.12, 0.050, 0.064, 0.0], [-0.03, 0.074, 0.088, -0.008],
      [0.06, 0.062, 0.076, 0.006], [0.12, 0.030, 0.034, 0.030], [0.18, 0.018, 0.020, 0.048],
      [0.24, 0.015, 0.017, 0.060], [0.30, 0.026, 0.024, 0.066], [0.335, 0.024, 0.020, 0.062],
      [0.365, 0.020, 0.009, 0.056], [0.42, 0.013, 0.0045, 0.052], [0.475, 0.002, 0.0016, 0.050],
    ];
    const col = new Color();
    for (let r = 0; r < rings.length; r++) for (let j = 0; j <= 28; j++) {
      const [z, w, h, y] = rings[r], a = tau * j / 28, top = Math.cos(a);
      pos.push(w * Math.sin(a), y + h * top, z);
      const dorsal = Math.min(1, Math.max(0, top * 1.25 + 0.2));
      col.copy(cream).lerp(slate, dorsal * 0.85);
      if (z > 0.35) col.copy(soot).multiplyScalar(top < 0 ? 1.2 : 0.82);
      else if (top > 0.45 && z < 0.1) col.lerp(slate, 0.35);
      colors.push(col.r, col.g, col.b);
      if (r && j) {
        const i = r * 29 + j;
        idx.push(i - 30, i - 1, i - 29, i - 29, i - 1, i);
      }
    }
    const body = new BufferGeometry();
    body.setAttribute('position', new Float32BufferAttribute(pos, 3));
    body.setAttribute('color', new Float32BufferAttribute(colors, 3));
    body.setIndex(idx);
    body.computeVertexNormals();

    const mantle: BufferGeometry[] = [body];
    const onBody = (z: number, angle: number, lift: number) => {
      const i = rings.findIndex((r) => r[0] >= z);
      const a = rings[Math.max(0, i - 1)], b = rings[Math.max(0, i)];
      const t = (z - a[0]) / Math.max(0.001, b[0] - a[0]);
      const w = a[1] + t * (b[1] - a[1]) + lift;
      const h = a[2] + t * (b[2] - a[2]) + lift;
      return [w * Math.sin(angle), a[3] + t * (b[3] - a[3]) + h * Math.cos(angle), z];
    };
    for (let row = 0; row < 20; row++) {
      const z0 = 0.28 - row * 0.020;
      const neck = z0 > 0.10;
      const around = neck ? 9 : 14;
      const len = neck ? 0.026 : 0.040;
      const width = neck ? 0.0065 : 0.0105;
      for (let j = 0; j < around; j++) {
        const angle = (j - (around - 1) / 2) * (neck ? 0.22 : 0.20);
        const card = feather(0, 0, 0, 0, -len, width, neck ? 0.72 : 0.58);
        const verts = card.getAttribute('position'), shades = card.getAttribute('color');
        for (let k = 0; k < verts.count; k++) {
          const u = -verts.getZ(k) / len;
          const v = onBody(z0 - len * u, angle + verts.getX(k) / (neck ? 0.05 : 0.07), 0.0003 + 0.0014 * u);
          verts.setXYZ(k, v[0], v[1], v[2]);
          col.copy(neck ? ash : slate).lerp(cream, neck ? 0.35 : 0.12).multiplyScalar(0.82 + 0.22 * u);
          shades.setXYZ(k, col.r, col.g, col.b);
        }
        card.computeVertexNormals();
        mantle.push(card);
      }
    }
    this.group.add(plumageMesh(mantle));

    const eyeMat = new MeshStandardMaterial({ color: 0x1a1612, roughness: 0.18 });
    const eyeGeo = new SphereGeometry(0.0065, 10, 8);
    for (const side of [-1, 1]) {
      const eye = new Mesh(eyeGeo, eyeMat);
      eye.position.set(side * 0.020, 0.078, 0.312);
      this.group.add(eye);
    }

    for (const side of [-1, 1] as const) {
      const wing = new Group(), wrist = new Group();
      wing.position.set(side * 0.04, 0.028, 0.04);
      wing.scale.x = side;
      wrist.position.set(0.30, 0.012, -0.02);
      wing.add(wrist);
      this.group.add(wing);
      this.wings.push(wing);
      this.wrists.push(wrist);
      const arm: BufferGeometry[] = [], hand: BufferGeometry[] = [];
      // secondaries / coverts — paler — then long dark primaries on the hand
      for (let i = 0; i < 11; i++) {
        const u = i / 10;
        arm.push(feather(0.02 + 0.26 * u, 0.002 * i, -0.012 * u, 0.045 + 0.04 * u, -0.22 + 0.035 * u, 0.030, 0.40 + 0.22 * u));
      }
      for (let i = 0; i < 8; i++) {
        const u = i / 7;
        arm.push(feather(0.24 * u, 0.014, 0.018, 0.028, -0.12, 0.034, 0.82));
      }
      for (let i = 0; i < 10; i++) {
        const u = i / 9;
        hand.push(feather(0.02 + 0.20 * u, 0.001 * i, -0.02 * u, 0.07 + 0.15 * u, -0.17 + 0.04 * u, 0.020 + 0.004 * (1 - u), 0.08 + 0.1 * u));
      }
      wing.add(plumageMesh(arm));
      wrist.add(plumageMesh(hand));
    }

    const tail: BufferGeometry[] = [];
    for (let i = 0; i < 8; i++) {
      const s = (i - 3.5) / 3.5;
      tail.push(feather(s * 0.014, 0.002, 0, s * 0.04, -0.125 + 0.02 * Math.abs(s), 0.016, 0.48));
    }
    this.tail.add(plumageMesh(tail));
    this.tail.position.set(0, 0.01, -0.16);
    this.group.add(this.tail);

    // Trailing legs and webbed feet — the flight silhouette that separates this from a perching bird.
    const legParts: BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      const tibia = new CylinderGeometry(0.006, 0.0045, 0.22, 6, 1);
      tibia.rotateX(Math.PI / 2);
      tibia.translate(side * 0.028, -0.02, -0.10);
      paint(tibia, footC);
      legParts.push(tibia.toNonIndexed());
      const tarsus = new CylinderGeometry(0.0042, 0.0032, 0.16, 5, 1);
      tarsus.rotateX(1.15);
      tarsus.translate(side * 0.026, -0.055, -0.26);
      paint(tarsus, footC);
      legParts.push(tarsus.toNonIndexed());
      for (let toe = -1; toe <= 1; toe++) {
        const digit = new CylinderGeometry(0.0022, 0.0014, 0.055, 4, 1);
        digit.rotateX(Math.PI / 2 - toe * 0.22);
        digit.translate(side * 0.026 + toe * 0.012, -0.078, -0.34);
        paint(digit, footC);
        legParts.push(digit.toNonIndexed());
      }
      // web between the forward toes
      const web = new BufferGeometry();
      const wx = side * 0.026, wy = -0.08, wz = -0.325;
      const wp = [wx, wy, wz, wx - 0.012, wy - 0.004, wz - 0.045, wx + 0.012, wy - 0.004, wz - 0.045, wx, wy + 0.001, wz - 0.02];
      web.setAttribute('position', new Float32BufferAttribute(wp, 3));
      web.setIndex([0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]);
      web.computeVertexNormals();
      paint(web, footC);
      legParts.push(web.toNonIndexed());
    }
    for (const g of legParts) g.deleteAttribute('uv');
    this.legs.add(plumageMesh(legParts, bareMat));
    this.group.add(this.legs);
    this.update(0);
  }

  update(time: number) {
    const phase = (time * 5.5 / this.length) % 1;
    this.route.getPointAt(phase, this.group.position);
    this.route.getTangentAt(phase, this.dir);
    this.route.getTangentAt((phase + 0.008) % 1, this.ahead);
    const turn = this.dir.z * this.ahead.x - this.dir.x * this.ahead.z;
    const bank = Math.atan2(5.5 * 5.5 * turn, this.length * 0.008 * 9.81);
    // ~1.7 Hz cruise, long glides. A songbird flicker read as the wrong century.
    const beat = tau * (1.72 * time + 0.04 * Math.sin(time * 0.55));
    const glide = Math.min(1, Math.max(0, 1.05 * Math.sin(time * 0.48) + 0.08));
    const drive = 1 - glide * glide * (3 - 2 * glide);
    this.group.position.y += 0.035 * drive * Math.cos(beat);
    this.group.rotation.set(-Math.asin(this.dir.y), Math.atan2(this.dir.x, this.dir.z), -bank, 'YXZ');
    this.wings.forEach((w, i) => {
      const side = i === 0 ? -1 : 1;
      w.rotation.z = side * (0.26 + drive * 0.95 * Math.sin(beat));
      const wrist = this.wrists[i];
      wrist.rotation.z = drive * 0.42 * Math.sin(beat - 0.75);
      wrist.rotation.y = 0.16 + drive * 0.38 * (0.5 + 0.5 * Math.cos(beat));
    });
    this.tail.rotation.x = 0.05 * Math.sin(beat) * drive + 0.2 * this.dir.y;
    this.tail.rotation.y = -bank * 0.25;
    this.legs.rotation.x = 0.06 * Math.sin(beat + 0.4) * drive;
  }
}
