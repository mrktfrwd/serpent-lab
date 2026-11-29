/**
 * Head-neck join probe: node tools/probe_head_join.mjs [scenario] [t0] [t1]
 * Per frame: angle between the skull's forward axis and the neck (joint 1 -> 0), and the skull's offset from joint 0.
 * The skull must stay on the neck: a large angle exposes the end of the body tube ("head leaves the body").
 */
import puppeteer from 'puppeteer-core';
const [, , sc = 'ambush_hunt', t0 = '0', t1 = '16'] = process.argv;
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 640, height: 360 });
await p.goto(`${process.env.URL ?? 'http://localhost:4210/'}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
const r = await p.evaluate((sc, t0, t1) => {
  const L = window.__lab, S = window.__serpent; L.scenario(sc); if (t0) L.simOnly(t0);
  let pn = null; const rows = []; const n = Math.round((t1 - t0) * 60);
  for (let i = 0; i < n; i++) {
    L.simOnly(1 / 60);
    const f = { x: 0, y: 0, z: 1 }; const q = S.headGroup.quaternion;
    // rotate +Z by q
    const ix = q.w * f.x + q.y * f.z - q.z * f.y, iy = q.w * f.y + q.z * f.x - q.x * f.z, iz = q.w * f.z + q.x * f.y - q.y * f.x, iw = -q.x * f.x - q.y * f.y - q.z * f.z;
    const sx = ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y, sy = iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z, sz = iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x;
    const a = S.pos[0], bb = S.pos[1]; let nx = a.x - bb.x, ny = a.y - bb.y, nz = a.z - bb.z; const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
    const ang = Math.acos(Math.max(-1, Math.min(1, sx * nx + sy * ny + sz * nz))) * 57.3;
    const nw = pn ? Math.acos(Math.max(-1, Math.min(1, pn[0] * nx + pn[1] * ny + pn[2] * nz))) * 57.3 * 60 : 0; pn = [nx, ny, nz];
    rows.push({ t: +S.time.toFixed(2), ang: +ang.toFixed(1), st: S.metrics.huntStage, seg: +nl.toFixed(3), nw: +nw.toFixed(0) });
  }
  return rows;
}, sc, +t0, +t1);
const bins = {}; for (const x of r) { const k = (Math.floor(x.t * 2) / 2).toFixed(1); bins[k] = Math.max(bins[k] ?? 0, x.ang); }
const nb = {}; for (const x of r) { const k = (Math.floor(x.t * 2) / 2).toFixed(1); nb[k] = Math.max(nb[k] ?? 0, x.nw); }
console.log('neck direction deg/s per 0.5 s:', Object.entries(nb).map(([k, v]) => `${k}:${v}`).join(' '));
console.log('max skull-vs-neck angle (deg) per 0.5 s:', Object.entries(bins).map(([k, v]) => `${k}:${v}`).join(' '));
const worst = [...r].sort((a, b) => b.ang - a.ang).slice(0, 6); for (const w of worst) console.log(JSON.stringify(w));
console.log('MAX', Math.max(...r.map((x) => x.ang)));
await b.close();
