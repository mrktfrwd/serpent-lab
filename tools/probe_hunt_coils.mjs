/** Hunt coil convergence probe: node tools/probe_hunt_coils.mjs [ambush_hunt|prey_constriction]  (NOSTRUG=1 disables croc struggle). Per 0.5 s: coil joints vs their helix spot, seg stretch, pen. */
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal','--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 800, height: 450 });
await p.goto('http://localhost:4210/?test&clean=1', { waitUntil: 'load', timeout: 120000 });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
const r = await p.evaluate((sc, process_env_NOSTRUG) => {
  const L = window.__lab, S = window.__serpent; const rows = [];
  L.scenario(sc);
  if (process_env_NOSTRUG) { S.prey.triggerStruggle = () => {}; S.prey.applyRecoil = () => {}; }
  const T = new S.pos[0].constructor();
  for (let t = 0; t < 26; t += 0.5) {
    L.simOnly(0.5);
    let sum = 0, mx = 0, n = 0, mxi = -1;
    for (let i = S.coilI0; i <= S.coilI1; i++) { S.sampleConstrictWorld(S.arcM[i], T); const d = T.distanceTo(S.pos[i]); sum += d; n++; if (d > mx) { mx = d; mxi = i; } }
    rows.push(`seg ${S.metrics.maxSegRatio} ${(t+0.5).toFixed(1)} ${S.metrics.huntStage||''} slip${S.coilSlip?1:0} coil[${S.coilI0}-${S.coilI1}] mean ${(sum/n).toFixed(2)} max ${mx.toFixed(2)}@${mxi} self ${S.metrics.maxSelfPen.toFixed(3)} prey ${S.metrics.maxPreyPen.toFixed(3)}`);
  }
  return rows;
}, process.argv[2] ?? 'ambush_hunt', !!process.env.NOSTRUG);
console.log(r.join('\n'));
await b.close();
