/**
 * SERPENT LAB — generic dynamic-state snapshot for the -1f frame back-step.
 * Copies an object's own simulation state: primitives, Vector3 / Quaternion, typed arrays, and arrays / plain objects
 * of those (recursively). Scene-graph objects, geometries, materials, functions and other class instances are skipped
 * (they are rebuilt from the state, or owned elsewhere), as are typed arrays over 4096 elements (render buffers).
 * Restore writes back IN PLACE so references stay valid.
 */
import { Quaternion, Vector3 } from 'three';

type Snap = unknown;
const isPlain = (v: object) => { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; };

function copyVal(v: unknown, depth: number): Snap | undefined {
  if (v === null || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' || v === undefined) return v;
  if (typeof v !== 'object') return undefined;
  if (v instanceof Vector3) return v.clone();
  if (v instanceof Quaternion) return v.clone();
  if (v instanceof Float32Array || v instanceof Float64Array || v instanceof Int32Array || v instanceof Uint8Array) {
    // render buffers (skin positions / normals, gizmo lines) are rebuilt from the spine state: never copied per frame
    return v.length <= 4096 ? v.slice() : undefined;
  }
  if (depth <= 0) return undefined;
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (const e of v) { const c = copyVal(e, depth - 1); if (c === undefined && e !== undefined) return undefined; out.push(c); }
    return out;
  }
  if (isPlain(v)) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) { const c = copyVal((v as Record<string, unknown>)[k], depth - 1); if (c !== undefined) out[k] = c; }
    return out;
  }
  return undefined;
}

export function snapState(obj: object, skip: string[] = []): Record<string, Snap> {
  const out: Record<string, Snap> = {};
  for (const k of Object.keys(obj)) {
    if (skip.includes(k)) continue;
    const c = copyVal((obj as Record<string, unknown>)[k], 3);
    if (c !== undefined) out[k] = c;
  }
  return out;
}

function restoreInto(target: unknown, s: Snap): unknown {
  if (s instanceof Vector3) { if (target instanceof Vector3) { target.copy(s); return target; } return s.clone(); }
  if (s instanceof Quaternion) { if (target instanceof Quaternion) { target.copy(s); return target; } return s.clone(); }
  if (ArrayBuffer.isView(s)) {
    const a = s as unknown as Float32Array;
    if (target && ArrayBuffer.isView(target) && (target as Float32Array).length === a.length) { (target as Float32Array).set(a); return target; }
    return a.slice();
  }
  if (Array.isArray(s)) {
    const arr = Array.isArray(target) ? target : [];
    arr.length = s.length;
    for (let i = 0; i < s.length; i++) arr[i] = restoreInto(arr[i], s[i]);
    return arr;
  }
  if (s && typeof s === 'object') {
    const o = (target && typeof target === 'object' ? target : {}) as Record<string, unknown>;
    for (const k of Object.keys(s)) o[k] = restoreInto(o[k], (s as Record<string, unknown>)[k]);
    return o;
  }
  return s;
}

export function restoreState(obj: object, s: Record<string, Snap>) {
  const o = obj as Record<string, unknown>;
  for (const k of Object.keys(s)) {
    const d = Object.getOwnPropertyDescriptor(o, k);
    if (d && !d.writable && !d.set) { restoreInto(o[k], s[k]); continue; }
    o[k] = restoreInto(o[k], s[k]);
  }
}
