/**
 * SERPENT LAB — Milestone 5 Hyper-Realism Diagnostic Contact-Sheet Generator (All 7 Scenarios + Hero UI Snaps)
 * Usage: node tools/lab_sheet.mjs [m5_hyper|m4_aaa|river_flight|falls|ui_b1|ui_c1|ui_e1|ui_hunt] [out.jpg]
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const [, , preset = 'm5_hyper', outPath = `artifacts/lab/${preset}.jpg`] = process.argv;
mkdirSync(dirname(outPath), { recursive: true });
const BASE = process.env.URL ?? 'http://localhost:4210/';
const W = 800, H = 450;

const M5_SHOTS = [
  { label: '01 · A1 Paleocene Gorge: Planar Mirror River & Ferns', scenario: 'bough_coil', preset: 'A1_gorge', jaw: 0, play: 0.4 },
  { label: '02 · B1 Hero Bough Coil: Moss, Mirror River & Bokeh', scenario: 'bough_coil', preset: 'B1_bough', jaw: 0, play: 0.6 },
  { label: '03 · B1 3-Phase Ballistic Strike + Mid-Flight Jaw Flare', scenario: 'bough_coil', preset: 'B1_bough', strike: true, play: 0.56 },
  { label: '04 · C1 Macro Skull: Baked Plates, Dual Cornea & Moss', scenario: 'macro_anatomy', headCam: [1.10, 0.06, 1.06, 33], jaw: 0, play: 0.35 },
  { label: '05 · C1 Open Maw: Elevated Threat Gape & Wet Mucosa', scenario: 'macro_anatomy', headCam: [0.86, 0.03, 1.24, 35], jaw: 0.72, play: 0.55 },
  { label: '06 · D1 River Haul: Mossy Boulder, Chin Drips & Mirror', scenario: 'river_emergence', preset: 'D1_emerge', jaw: 0, play: 1.1 },
  { label: '07 · E1 Tight Constriction: Soft-Body Squish & Puddles', scenario: 'prey_constriction', preset: 'E1_mud', struggle: true, play: 0.85 },
  { label: '08 · Hunt 2/4: Ambush Strike from the Shallows (Croc High Walk)', scenario: 'ambush_hunt', cam: { target: [-4.8, 0.6, 5.0], yaw: 2.2, pitch: 0.3, dist: 5.5, fov: 46 }, play: 5.2 },
  { label: '09 · Hunt 3/4: Loops Thrown Over the Struggling Croc', scenario: 'ambush_hunt', cam: { target: [-4.8, 0.6, 5.0], yaw: 2.2, pitch: 0.3, dist: 5.5, fov: 46 }, play: 9.0 },
  { label: '10 · Hunt 4/4: Cinched Coils, Croc Scrambling (Limb IK)', scenario: 'ambush_hunt', cam: { target: [-4.8, 0.5, 5.0], yaw: 0.9, pitch: 0.25, dist: 4.6, fov: 46 }, play: 14.0 },
  { label: '11 · Root Slalom: Follow-the-Leader Land Slither + Mud Furrow', scenario: 'root_slalom', cam: { target: [-6.0, 0.45, 5.6], yaw: 1.75, pitch: 0.30, dist: 8.0, fov: 46 }, play: 3.8 },
  { label: '12 · F1 Understory: Fungi Log, Botanical Ferns & River', scenario: 'bough_coil', preset: 'F1_understory', play: 0.4 },
];

const PRESETS = {
  m5_hyper: M5_SHOTS,
  river_flight: [0.08, 0.22, 1.2, 3.7, 6.1, 8.6, 12.4, 15.7].map((t, i) => ({
    label: 'River flight · ' + t + ' s',
    scenario: 'bough_coil', preset: 'G1_flight', play: t, cam: { yaw: [1.2, 2.4, 0.5, -0.7][i % 4], pitch: i % 3 === 0 ? 0.6 : 0.12, dist: 1.95 },
  })),
  m4_aaa: M5_SHOTS,
  // downstream ledge falls (falls_field.ts / falls.ts): river -> lip -> sheet -> plunge pool -> lower river
  falls: [
    { label: '01 · H1 Falls: tongue + ribbons from the plunge pool', scenario: 'bough_coil', preset: 'H1_falls', play: 0.4 },
    { label: '02 · I1 Brink: the river drawn over the lip', scenario: 'bough_coil', preset: 'I1_brink', play: 0.4 },
    { label: '03 · Lower river looking back up to the falls', scenario: 'bough_coil', cam: { target: [-7, -4, 30], yaw: -0.495, pitch: 0.30, dist: 13.5, fov: 55 }, play: 0.4 },
    { label: '04 · Outflow round the bend (basin from downstream)', scenario: 'bough_coil', cam: { target: [-14, -5, 36], yaw: -0.75, pitch: 0.25, dist: 12, fov: 55 }, play: 0.4 },
    { label: '05 · Face + lip from the pool shore', scenario: 'bough_coil', cam: { target: [-3.6, -3.2, 29.6], yaw: -1.62, pitch: 0.05, dist: 8.5, fov: 55 }, play: 0.4 },
    { label: '06 · Gully path seen from the cobble bar', scenario: 'bough_coil', cam: { target: [-12.8, -0.5, 24.5], yaw: -0.21, pitch: -0.315, dist: 6.46, fov: 58 }, play: 0.4 },
  ],
};

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  protocolTimeout: 300000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', `--window-size=${preset.startsWith('ui_') ? 1600 : W},${preset.startsWith('ui_') ? 900 : H}`],
  defaultViewport: { width: preset.startsWith('ui_') ? 1600 : W, height: preset.startsWith('ui_') ? 900 : H },
});
const page = await browser.newPage();
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push('error: ' + m.text().slice(0, 350)); });
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));

if (preset.startsWith('ui_')) {
  await page.goto(`${BASE}?test`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });
  await page.evaluate((p) => {
    const L = window.__lab;
    if (p === 'ui_hunt') { L.scenario('ambush_hunt', true); L.play(5.2); }
    else if (p === 'ui_e1') { L.scenario('prey_constriction', true); L.triggerStruggle(); L.play(0.85); }
    else if (p === 'ui_d1') { L.scenario('river_emergence', true); L.play(1.1); L.preset('D1_emerge'); }
    else if (p === 'ui_c1') { L.scenario('macro_anatomy', true); L.play(0.35); L.focusHead(1.10, 0.06, 1.06, 33); }
    else if (p === 'ui_c1_gape') { L.scenario('macro_anatomy', true); L.setJaw(0.72); L.play(0.55); L.focusHead(0.86, 0.03, 1.24, 35); }
    else { L.scenario('bough_coil', true); L.play(0.8); }
  }, preset);
  await page.screenshot({ path: outPath, type: 'jpeg', quality: 93 });
  console.log(`Wrote UI snapshot -> ${outPath}`);
  if (logs.length) { console.error(logs.join('\n')); process.exitCode = 1; }
  await browser.close();
  process.exit();
}

const shots = PRESETS[preset];
if (!shots) { console.error(`Unknown preset: ${preset}`); process.exit(1); }

await page.goto(`${BASE}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });

const panels = [];
for (const s of shots) {
  const st = await page.evaluate((step) => {
    const L = window.__lab;
    if (step.scenario) L.scenario(step.scenario, false);
    if (step.shade !== undefined) L.setShade(step.shade);
    if (step.light !== undefined) L.setLight(step.light);
    if (step.water !== undefined) L.setWater(step.water);
    if (step.gizmos !== undefined) L.setGizmos(step.gizmos);
    if (step.sun) L.setSun(step.sun[0], step.sun[1]); else L.setSun(0, 0.92);
    if (step.jaw !== undefined) L.setJaw(step.jaw);
    if (step.strike) L.triggerStrike();
    if (step.struggle) L.triggerStruggle();
    L.play(step.play ?? 0.25);
    if (step.preset) L.preset(step.preset);
    if (step.cam) L.setCam(step.cam);
    if (step.headCam) L.focusHead(...step.headCam);
    return L.state();
  }, s);
  const b64 = await page.screenshot({ encoding: 'base64', type: 'jpeg', quality: 91 });
  panels.push({ label: s.label, st, dataUrl: `data:image/jpeg;base64,${b64}` });
  console.log(`${s.label.padEnd(56)} | seg=${st.maxSegRatio.toFixed(3)}x pen=${st.maxSelfPen.toFixed(3)}/${st.maxBarkPen.toFixed(3)}/${st.maxPreyPen.toFixed(3)}`);
}

const cols = 4, rows = Math.ceil(panels.length / cols), pw = 600, ph = 338, header = 42;
const sp = await browser.newPage();
await sp.setViewport({ width: cols * pw, height: header + rows * ph });
const b64 = await sp.evaluate(async ({ panels, cols, rows, pw, ph, header, preset }) => {
  const cv = document.createElement('canvas');
  cv.width = cols * pw; cv.height = header + rows * ph;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#090e0b'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = '#e8ede6'; ctx.font = 'bold 16px Menlo, monospace';
  ctx.fillText(`SERPENT LAB  ·  ${preset.toUpperCase()}`, 14, 27);
  ctx.fillStyle = '#8fa396'; ctx.font = '12px Menlo, monospace';
  if (preset !== 'river_flight') ctx.fillText('M5 Hyper-Realism: Cranial Plates, Mirror River, Bokeh DoF & Soft-Body Squish', cv.width - 575, 27);
  for (let i = 0; i < panels.length; i++) {
    const p = panels[i];
    const img = new Image(); img.src = p.dataUrl; await img.decode();
    const cx = (i % cols) * pw, cy = header + Math.floor(i / cols) * ph;
    ctx.drawImage(img, cx, cy, pw, ph);
    ctx.strokeStyle = 'rgba(232,237,230,0.18)'; ctx.strokeRect(cx + 0.5, cy + 0.5, pw - 1, ph - 1);
    ctx.fillStyle = 'rgba(6,10,8,0.82)'; ctx.fillRect(cx + 6, cy + 6, pw - 12, 22);
    ctx.fillStyle = '#e8ede6'; ctx.font = 'bold 11px Menlo, monospace';
    ctx.fillText(p.label, cx + 12, cy + 21);
    const ok = p.st.maxSegRatio <= 1.04 && p.st.maxSelfPen < 0.04 && p.st.maxBarkPen < 0.04 && p.st.maxPreyPen < 0.04;
    ctx.fillStyle = ok ? '#9cc9a8' : '#ff8877';
    ctx.font = '10px Menlo, monospace';
    const meta = `seg ${p.st.maxSegRatio.toFixed(3)}x · pen ${p.st.maxSelfPen.toFixed(2)}/${p.st.maxBarkPen.toFixed(2)}/${p.st.maxPreyPen.toFixed(2)}`;
    if (preset !== 'river_flight') ctx.fillText(meta, cx + pw - ctx.measureText(meta).width - 12, cy + 21);
  }
  return cv.toDataURL('image/jpeg', 0.92).split(',')[1];
}, { panels, cols, rows, pw, ph, header, preset });

writeFileSync(outPath, Buffer.from(b64, 'base64'));
console.log(`\nWrote ${outPath} (${panels.length} panels)`);
if (logs.length) { console.error('CONSOLE ERRORS:\n' + logs.join('\n')); process.exitCode = 1; }
await browser.close();
