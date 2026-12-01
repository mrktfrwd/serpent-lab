/**
 * Analytic gorge terrain height (pure: no three.js), shared by the terrain mesh, the BVH, flora placement and the
 * walker. The falls basin edit lives in ../water/falls_field.ts.
 */
import { riverCenterX, riverSlopeX, RIVER_HALF_WIDTH } from '../water/channel';
import { applyFallsTerrain, fallsField } from '../water/falls_field';

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export function gorgeHeightAt(x: number, z: number): number {
  const cx = riverCenterX(z);
  const sl = riverSlopeX(z);
  // distance across the channel (perpendicular): past the set the channel bends hard away (river.ts)
  const dx = (x - cx) / Math.sqrt(1 + sl * sl);
  const adx = Math.abs(dx);
  const bankT = smoothstep(RIVER_HALF_WIDTH * 0.42, RIVER_HALF_WIDTH * 1.28, adx);
  const ridgeT = smoothstep(RIVER_HALF_WIDTH * 1.15, 22.0, adx);
  let y = -1.32 + bankT * 1.95 + ridgeT * 4.8;
  // an irregular waterline: small bays and points along the bank (the smooth profile drew a ruler-straight shore)
  const shoreZone = bankT * (1 - bankT) * 4;
  y += shoreZone * (Math.sin(x * 0.9 + z * 1.7) * Math.sin(z * 0.63 - x * 0.4) * 0.17 + Math.sin(x * 2.1 - z * 1.3) * 0.05);

  const shoal = Math.exp(-(((z - 8.2) / 4.6) ** 2)) * Math.exp(-(((dx + 1.4) / 5.2) ** 2));
  y += shoal * 0.84;

  // the far hills rise on the banks only: the channel keeps running round the upstream bend (it used to climb out of
  // the water into a beach at the terrain edge)
  const farHill = smoothstep(-24, -40, z) * (2.6 + Math.sin(x * 0.16) * 1.2) * smoothstep(0.15, 0.85, bankT);
  y += farHill;
  // upstream the gorge closes into forest. Downstream the outside (left) bank keeps a ridge; the channel itself
  // steps down over the ledge falls (falls_field.ts) and runs on below, round the bend, to the forest at the map edge.
  y += smoothstep(-35, -41, z) * 7.0;
  y += smoothstep(33, 40, z) * 7.0 * smoothstep(3.5, 10.0, dx);

  // Muddy constriction bank clearing on left bank around (-6.4, z = 4.2) (E1!)
  const clearD = Math.hypot(x - (-6.4), z - 4.2);
  const clearK = 1 - smoothstep(1.2, 4.4, clearD);
  y = y * (1 - clearK * 0.65) + 0.24 * (clearK * 0.65);

  const undul =
    Math.sin(x * 0.28 + z * 0.19) * 0.22
    + Math.cos(x * 0.54 - z * 0.41) * 0.11
    + Math.sin(x * 1.15 + z * 0.92) * 0.045;
  y += undul * (0.35 + 0.65 * bankT);
  y = applyFallsTerrain(x, z, y);
  // Western valley closure (20+ m beyond walkable bound x = -112): rise gently into forested cloud-forest ridges so
  // valley views (k_overview / k_far_end) vanish into misty trees instead of an open sky slit, and all river water
  // stays cleanly contained inside the self-contained mini-world island.
  if (x < -124) {
    const westClose = smoothstep(-126, -154, x);
    const undulW = Math.sin(x * 0.14 + z * 0.18) * 1.1 + Math.cos(z * 0.22 - x * 0.09) * 0.65;
    // Raise only the low valley floor up to forested plateau level (never pile extra height onto the already-high south wall!)
    const targetY = 7.4 + undulW;
    if (y < targetY) y += (targetY - y) * westClose;
  }
  // falls basin + lower river: the steep walls weather into stepped basalt ledges (a smooth terrace remap of the
  // height: steep ground becomes ledge + riser, flat ground stays flat). Not on the pool floor or the gully path.
  if (z > 18) {
    const f = fallsField(x, z);
    const k = smoothstep(18, 23, z) * (1 - smoothstep(5, 9, f.d)) * (1 - smoothstep(0.88, 0.97, f.low)) * (1 - smoothstep(0.02, 0.25, f.ramp)) * (f.cliff > 0 ? 0 : 1);
    if (k > 0.001) {
      // ledge height and edge wander vary over the wall (a constant 1.05 m step read as a ruled farm terrace on the
      // long lower-reach banks): outcrop blocks, broken ledges, slumped stretches where the slope stays rough soil
      const L = 1.05 + 0.25 * Math.sin(x * 0.21 + z * 0.17) + 0.16 * Math.sin(x * 0.083 - z * 0.121 + 1.3);   // (0.35 made 1.65 m risers: cut-off ledges)
      const wob = 0.18 * Math.sin(x * 0.9 - z * 0.7) + 0.12 * Math.sin(x * 2.1 + z * 1.7) + 0.22 * Math.sin(x * 0.37 + z * 0.53 + 2.1) * Math.sin(x * 0.61 - z * 0.29);
      const u = y / L + wob;
      const fl = Math.floor(u), t = u - fl;
      const riser = 0.30 + 0.12 * Math.sin(fl * 2.7 + x * 0.3);
      const hT = (fl + smoothstep(riser, riser + 0.42, t)) * L - wob * L;
      // pass 3: wider spread (0.25..1, three scales) - long stretches of the east bank still read as even steps
      const broken = 0.25 + 0.75 * smoothstep(-0.45, 0.45, Math.sin(x * 0.19 + z * 0.23 + 0.7) + 0.6 * Math.sin(x * 0.47 - z * 0.39) + 0.5 * Math.sin(x * 0.071 + z * 0.093 + 2.4));
      y += (hT - y) * k * 0.85 * broken;
    }
  }
  return y;
}

