/**
 * Walk-mode movement probe: node tools/probe_move.mjs [outDir]
 * Jump in place (apex), jump up onto the hero fallen log, swim across the deep channel and climb out on the far bank,
 * walk off a boulder (fall + landing), dense-fern slowdown. Prints numbers, saves a frame per test.
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , outDir = 'artifacts/probe/move'] = process.argv;
fs.mkdirSync(outDir, { recursive: true });
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 720 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`${process.env.URL ?? 'http://localhost:4210/'}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
await p.evaluate(() => window.__lab.scenario('bough_coil', true));
/** run a script of {at?, input, sec, sample} steps in the page; returns per-frame series of walker state */
const run = (steps) => p.evaluate((steps) => {
  const L = window.__lab, out = [];
  for (const st of steps) {
    if (st.at) L.walk(true, st.at);
    L.walkInput(st.input ?? {});
    const n = Math.round((st.sec ?? 0.1) * 30);
    for (let i = 0; i < n; i++) { const r = L.walkStep(1 / 30); out.push(r); if (i === 0) L.walkInput({ ...(st.input ?? {}), jump: false }); }
  }
  L.walkInput({});
  return out;
}, steps);
const P = Math.PI;
const res = {};
// 1. jump in place
{
  const s = await run([{ at: { x: -9.2, z: 8.8, yaw: 0 }, input: {}, sec: 0.5 }, { input: { jump: true }, sec: 1.2 }]);
  const y0 = s[10].feet[1]; const apex = Math.max(...s.map((r) => r.feet[1])) - y0;
  res.jump = { apex: +apex.toFixed(3), landed: !s[s.length - 1].air, pen: Math.max(...s.map((r) => r.pen)) };
}
// 2. deadfall: walk square at a fallen log (blocked), then again with a jump (over / onto it)
{
  const u = await p.evaluate(() => window.__lab.understory());
  res.understory = { ferns: u.ferns, aroids: u.aroids, palms: u.palms, logs: u.logs };
  const L = u.logSpots[0];
  // approach perpendicular to the log axis from 2.2 m away
  const nx = Math.sin(L.yaw), nz = Math.cos(L.yaw);          // log axis is (cos yaw, -sin yaw); normal is (sin, cos)
  const sx = L.x + nx * 2.2, sz = L.z + nz * 2.2, yaw = Math.atan2(nx, nz);   // facing the log
  const a = await run([{ at: { x: sx, z: sz, yaw, pitch: -0.25 }, input: { f: 1 }, sec: 3 }]);
  const dA = Math.hypot(a[a.length - 1].feet[0] - L.x, a[a.length - 1].feet[2] - L.z);
  const j = await run([{ at: { x: sx, z: sz, yaw, pitch: -0.25 }, input: { f: 1 }, sec: 1.0 }, { input: { f: 1, jump: true }, sec: 0.8 }, { input: { f: 1 }, sec: 1.4 }]);
  const end = j[j.length - 1].feet, side = (end[0] - L.x) * nx + (end[2] - L.z) * nz;
  res.log = { at: [+L.x.toFixed(1), +L.z.toFixed(1)], height: +(L.top - L.ground).toFixed(2), noJumpStopsAt: +dA.toFixed(2), jumpEndsSide: +side.toFixed(2), maxFeetY: Math.max(...j.map((r) => r.feet[1])), pen: Math.max(...a.map((r) => r.pen), ...j.map((r) => r.pen)) };
  const v = await run([{ at: { x: sx, z: sz, yaw, pitch: -0.2 }, input: {}, sec: 0.3 }]);
  void v;
  await p.screenshot({ path: `${outDir}/m02_deadfall.jpg`, type: 'jpeg', quality: 88 });
}
// 3. swim across the channel (left bank -> right bank at z = -6)
{
  const s = await run([{ at: { x: -4.5, z: -6, yaw: -P / 2, pitch: -0.05 }, input: { f: 1 }, sec: 9 }]);
  const sw = s.filter((r) => r.swimming);
  res.swim = { swamFrames: sw.length, minEyeAboveWater: sw.length ? Math.min(...sw.map((r) => r.eyeAboveWater)) : null, maxDepth: Math.max(...s.map((r) => r.depth)), endX: s[s.length - 1].feet[0], endSwimming: s[s.length - 1].swimming, pen: Math.max(...s.map((r) => r.pen)) };
  const mid = await run([{ at: { x: 0.8, z: -6, yaw: P * 0.95, pitch: 0.02 }, input: { f: 0.3 }, sec: 1.0 }]);
  res.swimView = mid[mid.length - 1];
  await p.screenshot({ path: `${outDir}/m03_swimming.jpg`, type: 'jpeg', quality: 88 });
  const dive = await run([{ input: { duck: true }, sec: 1.6 }]);
  res.dive = { eyeAboveWater: dive[dive.length - 1].eyeAboveWater };
  await p.screenshot({ path: `${outDir}/m04_dive.jpg`, type: 'jpeg', quality: 88 });
}
// 4. jump into the river from the bank
{
  const s = await run([{ at: { x: -5.2, z: -9.5, yaw: -P / 2 }, input: { f: 1, run: true }, sec: 0.8 }, { input: { f: 1, run: true, jump: true }, sec: 1.5 }]);
  res.leap = { maxVy: Math.min(...s.map((r) => r.feet[1])), endSwim: s[s.length - 1].swimming, pen: Math.max(...s.map((r) => r.pen)) };
}
// 5. dense ferns vs trail speed
{
  const a = await run([{ at: { x: -18, z: -14, yaw: 0 }, input: { f: 1 }, sec: 2 }]);
  const t = await run([{ at: { x: -9.4, z: -3, yaw: 0 }, input: { f: 1 }, sec: 2 }]);
  res.speed = { forestFloor: a[a.length - 1].speed, trail: t[t.length - 1].speed };
}
for (const [k, v] of Object.entries(res)) console.log(k.padEnd(10), JSON.stringify(v));
console.log('errors', errs.length, errs.slice(0, 3));
await b.close();
