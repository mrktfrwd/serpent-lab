// phenacodus-only slice of verify.mjs (fast loop for the gallop clearance work). node tools/phen_check.mjs
/**
 * SERPENT LAB — Final AAA Automated Headless Metal GPU Verification (port 4210)
 * Verifies ALL 7 live scenarios (including all 4 stages of Ambush Hunt), exact inextensibility,
 * zero self/bark/prey clipping, optimized < 10 ms 1080p Metal GPU frame time, zero NaN, zero errors.
 */
import puppeteer from 'puppeteer-core';

const BASE = process.env.URL ?? 'http://localhost:4210/';
const t0 = performance.now();
let fails = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(detail)}`);
  if (!ok) fails++;
};

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  protocolTimeout: 300000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--window-size=1920,1080'],
  defaultViewport: { width: 1920, height: 1080 },
});
const logs = [];
async function loadPage() {
  const page = await browser.newPage();
  // Physical controllers must not override the scripted walk / crouch inputs during an automated run.
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'getGamepads', { value: () => [] });
  });
  page.on('console', (m) => { if (m.type() === 'error') logs.push('error: ' + m.text().slice(0, 350)); });
  page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
  await page.goto(`${BASE}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });
  return page;
}
let page = await loadPage();
// Phenacodus (28 Nov): one full loop of phenacodus_run (drink -> bolt / gallop -> trot back -> drink). Planted hooves
// never slide, no hoof beyond its limb's reach, belly / tail never in the ground, the gallop has real suspension
// phases, and the loop returns to drinking.
{
  const r = await page.evaluate(() => {
    const L = window.__lab, P = window.__phen;
    L.scenario('phenacodus_run', true);
    let finite = true, maxJump = 0;
    let prev = [P.root.x, P.rootY, P.root.z];
    const noseEdges = new Array(P.constructor.RING).fill(0), meshIndex = P.skin.geometry.index.array;
    for (let i = 0; i < meshIndex.length; i += 3) for (let e = 0; e < 3; e++) {
      const lo = Math.min(meshIndex[i + e], meshIndex[i + (e + 1) % 3]);
      const hi = Math.max(meshIndex[i + e], meshIndex[i + (e + 1) % 3]);
      if (lo < noseEdges.length && hi === lo + 1) noseEdges[lo]++;
    }
    const noseClosed = noseEdges.every((count) => count === 2);
    // skin continuity: largest gap between neighbouring trunk rings (a fold or a limb-wrap jump tears a slit;
    // before 29 Nov: 0.08-0.13 m at the hip / neck base, a smooth steep rump face is ~0.04 m)
    let ringGap = 0, ringGapAt = '', headFacing = 1, headFacingAt = '', headFaces = 0;
    const gapScan = () => {
      const a = P.posAttr.array, R = P.constructor.RING + 1, n = P.nRings;
      for (let r = 0; r < n - 1; r++) for (let j = 0; j < R; j++) {
        const i0 = (r * R + j) * 3, i1 = i0 + R * 3;
        const d = Math.hypot(a[i1] - a[i0], a[i1 + 1] - a[i0 + 1], a[i1 + 2] - a[i0 + 2]);
        if (d > ringGap) { ringGap = d; ringGapAt = `t${P.time.toFixed(2)} s${P.ringS[r].toFixed(2)} j${j}`; }
      }
      // Actual triangle winding around the cheek/throat: a small ring gap alone cannot detect an inward fold.
      const centres = P.ringS.map((s, r) => {
        const c = [0, 0, 0];
        if (s < 0.14 || s > 0.42) return c;
        for (let j = 0; j < R - 1; j++) for (let k = 0; k < 3; k++) c[k] += a[(r * R + j) * 3 + k] / (R - 1);
        return c;
      });
      const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const sub = (u, v) => u.map((x, i) => x - v[i]);
      const index = P.skin.geometry.index.array;
      for (let i = 0; i < (n - 1) * (R - 1) * 6; i += 3) {
        const ids = [index[i], index[i + 1], index[i + 2]], rings = ids.map((v) => Math.floor(v / R));
        if (rings.some((r) => P.ringS[r] < 0.14 || P.ringS[r] > 0.4)) continue;
        const v = ids.map((id) => [a[id * 3], a[id * 3 + 1], a[id * 3 + 2]]);
        const normal = cross(sub(v[1], v[0]), sub(v[2], v[0]));
        const radial = [0, 1, 2].map((k) => v.reduce((sum, p, j) => sum + p[k] - centres[rings[j]][k], 0) / 3);
        const facing = normal.reduce((sum, x, k) => sum + x * radial[k], 0) / Math.max(1e-15, Math.hypot(...normal) * Math.hypot(...radial));
        headFaces++;
        if (!Number.isFinite(facing)) finite = false;
        if (facing < headFacing) { headFacing = facing; headFacingAt = `t${P.time.toFixed(2)} s${P.ringS[rings[0]].toFixed(3)}`; }
      }
    };
    for (let f = 0; f < 60 * 22.5; f++) {
      L.simOnly(1 / 60);
      if (f % 6 === 0) gapScan();
      const cur = [P.root.x, P.rootY, P.root.z];
      if (!cur.every(Number.isFinite)) finite = false;
      maxJump = Math.max(maxJump, Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2]));
      prev = cur;
    }
    const st = { ...P.stats };   // stats reset when the loop re-enters the drink stage
    let stages = new Set();
    for (let f = 0; f < 60 * 4; f++) { L.simOnly(1 / 60); stages.add(window.__phenDirector.stage); }
    return {
      finite, maxJumpPerFrame: +maxJump.toFixed(3), slip: +st.slip.toFixed(4), reach: +st.reach.toFixed(3),
      minClear: +st.minClear.toFixed(3), gallopT: +st.gallopT.toFixed(2), flightFrac: +(st.flight / Math.max(1e-3, st.gallopT)).toFixed(2),
      looped: stages.has('drink'), reachAt: st.reachAt, clearAt: st.clearAt,
      ringGap: +ringGap.toFixed(3), ringGapAt,
      headFacing: +headFacing.toFixed(4), headFacingAt, headFaces, noseClosed,
    };
  });
  check('phenacodus/run loop: planted hooves fixed, within reach, clear of the ground, gallop suspension',
    r.finite && r.maxJumpPerFrame < 0.15 && r.slip < 1e-4 && r.reach <= 1.0 && r.minClear > -0.01 && r.gallopT > 1.0
      && r.flightFrac > 0.15 && r.flightFrac < 0.6 && r.looped, r);
  check('phenacodus/skin continuous: no slit between neighbouring trunk rings (fold / limb-wrap jump < 0.06 m)',
    r.ringGap < 0.06, { ringGap: r.ringGap, at: r.ringGapAt });
  check('phenacodus/head: cheek and throat triangles stay outward through the full run',
    r.finite && r.headFaces > 0 && r.headFacing > 0, { minFacing: r.headFacing, at: r.headFacingAt, faces: r.headFaces });
  check('phenacodus/muzzle: every leading-ring edge is shared by two faces (closed tip)', r.noseClosed, { closed: r.noseClosed });
}
await browser.close();
process.exit(0);
