/**
 * Phenacodus game trail on the left bank (world XZ, metres). Shared by the flora scatter in gorge.ts, which keeps a
 * corridor clear so the legs and hooves stay readable, and by the `phenacodus_run` director, which runs along it.
 *
 * Route (see tools/_map.mjs survey): drink at the E1 mud edge -> wheel away from the water -> bolt up the open
 * clearing -> gallop downstream along the bank slope behind the hero cypress (its buttresses and the river read
 * behind the animal from the uphill camera side) -> brake, loop -> trot back up a parallel line -> walk down to drink.
 */
export const PHEN_DRINK = { x: -4.95, z: 4.7, yaw: Math.PI / 2 + 0.15 };

export const PHEN_BOLT: [number, number][] = [
  [-4.95, 4.7], [-5.45, 4.35], [-6.6, 3.6], [-7.9, 2.3], [-8.95, 0.4], [-9.45, -2.0], [-9.45, -4.6],
  [-9.1, -7.2], [-8.6, -9.8], [-8.25, -12.0],
];
export const PHEN_RETURN: [number, number][] = [
  [-8.25, -12.0], [-8.5, -13.4], [-9.3, -14.0], [-10.05, -13.2], [-10.15, -10.4], [-10.15, -7.2],
  [-10.1, -4.4], [-10.05, -1.8], [-9.6, 0.7], [-8.5, 2.7], [-7.0, 4.05], [-5.75, 4.8], [-4.95, 4.7],
];
/** Uphill side of the trail (the camera lane): world direction, unit XZ. */
export const PHEN_CAM_SIDE: [number, number] = [-1, 0];

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Distance from (x, z) to the nearest trail segment (bolt or return line). */
export function distToTrail(x: number, z: number): number {
  let d = Infinity;
  for (const L of [PHEN_BOLT, PHEN_RETURN]) {
    for (let i = 1; i < L.length; i++) d = Math.min(d, segDist(x, z, L[i - 1][0], L[i - 1][1], L[i][0], L[i][1]));
  }
  return d;
}

/**
 * True when ground flora of reach `r` (frond radius, m) at (x, z) would hide the trail or the uphill camera lane:
 * fronds kept 0.55 m off the trail on the river side, and 3.4 m on the uphill (camera) side.
 */
export function trailBlocks(x: number, z: number, r: number): boolean {
  const d = distToTrail(x, z);
  if (d > 6) return false;
  // which side of the trail: project the offset onto the camera-side direction using the nearest trail x
  const uphill = x < trailXAt(z) ? 1 : 0;
  const keep = uphill ? 3.4 : 0.55;
  return d < keep + r;
}

/** x of the trail (mean of the two lines) at z, for side tests. */
function trailXAt(z: number): number {
  let best = -9, bd = Infinity;
  for (const L of [PHEN_BOLT, PHEN_RETURN]) {
    for (let i = 1; i < L.length; i++) {
      const [ax, az] = L[i - 1], [bx, bz] = L[i];
      if ((z - az) * (z - bz) <= 0 && az !== bz) {
        const x = ax + ((z - az) / (bz - az)) * (bx - ax);
        const dd = Math.abs(z - (az + bz) * 0.5);
        if (dd < bd) { bd = dd; best = x; }
      }
    }
  }
  return best;
}
