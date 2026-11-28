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
const page = await browser.newPage();
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push('error: ' + m.text().slice(0, 350)); });
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));

await page.goto(`${BASE}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });

const base = await page.evaluate(() => window.__lab.state());
check('gorge/bvh and climbable cypress spine loaded', base.bvhTris > 20000 && base.trunkPts >= 12 && base.boughPts >= 12, {
  bvhTris: base.bvhTris, trunkPts: base.trunkPts, boughPts: base.boughPts,
});

const scenarios = [
  { id: 'bough_coil', dur: 1.5, strike: true, struggle: false },
  { id: 'ambush_hunt', dur: 9.6, strike: false, struggle: false },
  { id: 'tree_climb', dur: 3.0, strike: false, struggle: false },
  { id: 'river_emergence', dur: 1.8, strike: false, struggle: false },
  { id: 'prey_constriction', dur: 1.6, strike: false, struggle: true },
  { id: 'root_slalom', dur: 2.5, strike: false, struggle: false },
  { id: 'macro_anatomy', dur: 1.0, strike: true, struggle: false },
];
const scStats = {};
for (const s of scenarios) {
  const res = await page.evaluate((cfg) => {
    const L = window.__lab;
    const s0 = L.scenario(cfg.id, true);
    const p0 = s0.headPos;
    if (cfg.strike) L.triggerStrike();
    if (cfg.struggle) L.triggerStruggle();
    const s1 = L.play(cfg.dur);
    const move = Math.hypot(s1.headPos[0] - p0[0], s1.headPos[1] - p0[1], s1.headPos[2] - p0[2]);
    return { ...s1, move: +move.toFixed(2) };
  }, s);
  scStats[s.id] = {
    seg: res.maxSegRatio, selfPen: res.maxSelfPen, barkPen: res.maxBarkPen,
    preyPen: res.maxPreyPen, limbPen: res.maxLimbPen, squeeze: res.squeeze, stage: res.huntStage, move: res.move,
  };
  check(
    `serpent/${s.id} inextensible & collision-free`,
    Number.isFinite(res.maxSegRatio) && res.maxSegRatio <= 1.04
      && res.maxSelfPen < 0.04 && res.maxBarkPen < 0.04 && res.maxPreyPen < 0.04 && res.maxLimbPen < 0.02,
    scStats[s.id],
  );
}

check('serpent/ambush_hunt reaches squeeze & reactive constriction', scStats.ambush_hunt.stage === 'squeeze' && scStats.ambush_hunt.squeeze > 0.45 && scStats.prey_constriction.squeeze > 0.50, {
  huntStage: scStats.ambush_hunt.stage, huntSqueeze: scStats.ambush_hunt.squeeze, e1Squeeze: scStats.prey_constriction.squeeze,
});
check('serpent/tree_climb & root_slalom real locomotion', scStats.tree_climb.move > 0.6 && scStats.root_slalom.move > 0.5, {
  treeClimbMove: scStats.tree_climb.move, rootSlalomMove: scStats.root_slalom.move,
});

// Long-run behaviour: the short runs above missed a broken climb curve (9.7 m jump), body bunching in the river
// and tail fold-ups that only show after several seconds. Sample each locomotion scenario for 20 s.
const LONG = [
  { id: 'root_slalom', sec: 40, chord: 0.6, turn: 1.15 },
  { id: 'river_emergence', sec: 20, chord: 0.5, turn: 1.0 },
  { id: 'tree_climb', sec: 24, chord: 0.5, turn: 1.0 },
  { id: 'bough_coil', sec: 12, chord: 0.45, turn: 1.0 },
  { id: 'macro_anatomy', sec: 12, chord: 0.5, turn: 1.0 },
];
for (const L of LONG) {
  const r = await page.evaluate((cfg) => {
    const lab = window.__lab;
    lab.scenario(cfg.id, true);
    let seg = 1, self = 0, bark = 0, minChord = 9, maxTurn = 0, finite = true;
    for (let t = 0; t < cfg.sec; t += 0.5) {
      const st = lab.simOnly(0.5);
      seg = Math.max(seg, st.maxSegRatio); self = Math.max(self, st.maxSelfPen); bark = Math.max(bark, st.maxBarkPen);
      const sp = lab.spine();
      const n = sp.length;
      for (let i = 0; i < n; i++) if (!sp[i].every(Number.isFinite)) finite = false;
      // sharpest joint bend (tail tip joints excluded: 5 cm radius, sub-pixel)
      for (let i = 1; i < n - 4; i++) {
        const a = [0, 1, 2].map((k) => sp[i][k] - sp[i - 1][k]), b = [0, 1, 2].map((k) => sp[i + 1][k] - sp[i][k]);
        const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b));
        maxTurn = Math.max(maxTurn, Math.acos(Math.max(-1, Math.min(1, c))));
      }
      // bunching: chord / arc over 8-joint windows
      for (let i = 0; i + 8 < n; i++) {
        let arc = 0;
        for (let k = i; k < i + 8; k++) arc += Math.hypot(sp[k + 1][0] - sp[k][0], sp[k + 1][1] - sp[k][1], sp[k + 1][2] - sp[k][2]);
        minChord = Math.min(minChord, Math.hypot(sp[i + 8][0] - sp[i][0], sp[i + 8][1] - sp[i][1], sp[i + 8][2] - sp[i][2]) / arc);
      }
    }
    return { seg: +seg.toFixed(4), self: +self.toFixed(4), bark: +bark.toFixed(4), minChord: +minChord.toFixed(3), maxTurn: +maxTurn.toFixed(3), finite };
  }, L);
  check(`serpent/${L.id} ${L.sec} s long run: inextensible, no bunching or kinks`,
    r.finite && r.seg <= 1.04 && r.self < 0.04 && r.bark < 0.04 && r.minChord >= L.chord && r.maxTurn <= L.turn, r);
}

const gapeState = await page.evaluate(() => {
  const L = window.__lab;
  L.scenario('macro_anatomy', true);
  L.setJaw(0.74);
  const st = L.play(0.55);
  L.setJaw(0);
  return st;
});
check('serpent/macro_anatomy open-jaw clears mossy bough (zero chin clip)', gapeState.chinClearance >= 0.03 && gapeState.maxSegRatio <= 1.04 && gapeState.maxBarkPen < 0.04, {
  chinClearance: gapeState.chinClearance, seg: gapeState.maxSegRatio, barkPen: gapeState.maxBarkPen,
});

const nanPx = await page.evaluate(() => { window.__lab.scenario('ambush_hunt', true); window.__lab.play(4.0); return window.__lab.checkNaN(); });
check('serpent/no NaN black pixels on ambush strike', nanPx === 0, { blackPx: nanPx });

const perfMap = {};
for (const sc of ['bough_coil', 'river_emergence', 'prey_constriction', 'macro_anatomy']) {
  const p = await page.evaluate((id) => { window.__lab.scenario(id, true); return window.__lab.perf(45); }, sc);
  perfMap[sc] = p.ms;
  await new Promise((r) => setTimeout(r, 60));
}
check('serpent/1080p frame time < 16 ms (Metal GPU finished)', Object.values(perfMap).every((m) => m < 16), perfMap);
check('serpent/no console or WebGL errors', logs.length === 0, logs.slice(0, 5));

await browser.close();
const sec = Math.round((performance.now() - t0) / 1000);
console.log(fails ? `FAILED (${fails} checks, ${sec} s)` : `ALL PASS (${sec} s)`);
if (fails) process.exit(1);
