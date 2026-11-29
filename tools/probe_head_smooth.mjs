/**
 * Head smoothness probe: node tools/probe_head_smooth.mjs [scenario] [t0] [t1]
 * Per frame: skull angular speed (deg/s) and angular acceleration; prints the worst frames + per-0.25 s peaks.
 */
import puppeteer from 'puppeteer-core';
const [, , sc = 'ambush_hunt', t0 = '2', t1 = '14'] = process.argv;
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); if (process.env.PRE) await p.evaluateOnNewDocument(() => { window.__PRE = 1; }); await p.setViewport({ width: 640, height: 360 });
await p.goto(`${process.env.URL ?? 'http://localhost:4210/'}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
const r = await p.evaluate((sc, t0, t1) => {
  const L = window.__lab, S = window.__serpent; if (window.__PRE) for (const x of ['bough_coil','prey_constriction','ambush_hunt','root_slalom']) { L.scenario(x); L.simOnly(3); } L.scenario(sc); L.simOnly(t0);
  const Q = S.headGroup.quaternion; let prev = Q.clone(), prevW = 0; const rows = []; let pp = S.pos[0].clone();
  const n = Math.round((t1 - t0) * 60);
  for (let i = 0; i < n; i++) {
    L.simOnly(1 / 60);
    const d = 2 * Math.acos(Math.min(1, Math.abs(prev.dot(Q)))) * 57.3 * 60; // deg/s
    const v = S.pos[0].distanceTo(pp) * 60; pp = S.pos[0].clone();
    rows.push({ t: +S.time.toFixed(3), w: +d.toFixed(0), v: +v.toFixed(2), a: +((d - prevW) * 60).toFixed(0), st: S.metrics.huntStage, hp: S.pos[0].toArray().map((v) => +v.toFixed(2)) });
    prevW = d; prev = Q.clone();
  }
  return rows;
}, sc, +t0, +t1);
const worst = [...r].sort((a, b) => b.w - a.w).slice(0, 12);
console.log('worst angular speed frames:'); for (const w of worst) console.log(JSON.stringify(w));
const bins = {}, vb = {}; for (const x of r) { const k = (Math.floor(x.t * 4) / 4).toFixed(2); bins[k] = Math.max(bins[k] ?? 0, x.w); vb[k] = Math.max(vb[k] ?? 0, x.v); }
console.log('peak deg/s per 0.25 s:', Object.entries(bins).map(([k, v]) => `${k}:${v}`).join(' '));
console.log('peak head m/s per 0.25 s:', Object.entries(vb).map(([k, v]) => `${k}:${v}`).join(' '));
await b.close();
