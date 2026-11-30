/** River centre line shared by the terrain, water and creatures (kept free of three.js so field modules can use it). */
/**
 * River centre line. Past the walkable set the channel bends hard away (downstream to -X, upstream to +X), so a view
 * along the river ends on a forested gorge wall rather than running out into open sky at the terrain edge (walk mode
 * found a grey void at both ends). Inside z -29..21 the line is the original meander (presets unchanged).
 */
const BEND_DN = 21, BEND_UP = -29, K_DN = 0.06, K_UP = 0.09;
export function riverCenterX(z: number): number {
  const dn = Math.max(0, z - BEND_DN), up = Math.max(0, BEND_UP - z);
  return 1.65 * Math.sin(z * 0.085) + 0.65 * Math.cos(z * 0.045) - K_DN * dn * dn + K_UP * up * up;
}
export function riverSlopeX(z: number): number {
  const dn = Math.max(0, z - BEND_DN), up = Math.max(0, BEND_UP - z);
  return 1.65 * 0.085 * Math.cos(z * 0.085) - 0.65 * 0.045 * Math.sin(z * 0.045) - 2 * K_DN * dn - 2 * K_UP * up;
}
/** distance from (x, z) across the channel (perpendicular to the centre line, approximate) */
export function riverPerpDist(x: number, z: number): number {
  const sl = riverSlopeX(z);
  return Math.abs(x - riverCenterX(z)) / Math.sqrt(1 + sl * sl);
}
/** the same centre line / slope in GLSL (river flow, canopy cover) */
export const RIVER_CX_GLSL = /* glsl */ `
#ifndef SL_RIVER_CX
#define SL_RIVER_CX
float sl_riverCX(float z){ float dn = max(0.0, z - ${BEND_DN.toFixed(1)}), up = max(0.0, ${BEND_UP.toFixed(1)} - z);
  return 1.65 * sin(z * 0.085) + 0.65 * cos(z * 0.045) - ${K_DN} * dn * dn + ${K_UP} * up * up; }
float sl_riverSlope(float z){ float dn = max(0.0, z - ${BEND_DN.toFixed(1)}), up = max(0.0, ${BEND_UP.toFixed(1)} - z);
  return 1.65 * 0.085 * cos(z * 0.085) - 0.65 * 0.045 * sin(z * 0.045) - ${2 * K_DN} * dn - ${2 * K_UP} * up; }
#endif
`;
export const RIVER_HALF_WIDTH = 4.9;
