/**
 * Walkability review: node tools/walk_map.mjs [out.png] [res=0.25]
 * Top-down orthographic render of the gorge with the walker's reachability overlaid (BFS from the bank spawn):
 * green = reachable on foot, light blue = reachable swimming, red = standable but cut off, blue = deep water not
 * reached, orange = too steep, black = solid.
 * Prints the area of each class.
 */
import puppeteer from 'puppeteer-core';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const [, , out = 'artifacts/probe/walk_map.png', res = '0.25'] = process.argv;
const FF = '/Users/joeasare/.local/bin/ffmpeg';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 1000, height: 1000 });
await p.goto(`${process.env.URL ?? 'http://localhost:4210/'}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
const m = await p.evaluate((res) => window.__lab.walkMap(res), +res);
const counts = [0, 0, 0, 0, 0, 0]; for (const c of m.code) counts[c]++;
const a = (n) => (n * m.res * m.res).toFixed(0) + ' m2';
console.log(`grid ${m.nx}x${m.nz} @ ${m.res} m: reachable ${a(counts[1])} on foot + ${a(counts[5])} swimming · cut off ${a(counts[2])} · deep unreached ${a(counts[3])} · steep ${a(counts[4])} · solid ${a(counts[0])}`);
// cut-off islands (connected components of code 2) larger than 1 m2
const seen = new Uint8Array(m.code.length); const islands = [];
for (let s = 0; s < m.code.length; s++) {
  if (m.code[s] !== 2 || seen[s]) continue;
  const q = [s]; seen[s] = 1; let n = 0, sx = 0, sz = 0;
  while (q.length) { const c = q.pop(); n++; const i = c % m.nx, k = (c / m.nx) | 0; sx += i; sz += k;
    for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + di, kk = k + dk; if (ii < 0 || kk < 0 || ii >= m.nx || kk >= m.nz) continue; const nn = kk * m.nx + ii; if (m.code[nn] === 2 && !seen[nn]) { seen[nn] = 1; q.push(nn); } } }
  if (n * m.res * m.res > 1) islands.push({ m2: +(n * m.res * m.res).toFixed(1), at: [+(m.x0 + sx / n * m.res).toFixed(1), +(m.z0 + sz / n * m.res).toFixed(1)] });
}
islands.sort((x, y) => y.m2 - x.m2);
console.log('cut-off islands > 1 m2:', JSON.stringify(islands.slice(0, 12)));
// overlay image (PPM), z up = north
const W = m.nx, H = m.nz, col = [[20, 20, 20], [70, 200, 90], [230, 60, 60], [50, 110, 230], [240, 150, 40], [110, 190, 240], [60, 60, 60]];
const buf = Buffer.alloc(W * H * 3);
for (let k = 0; k < H; k++) for (let i = 0; i < W; i++) { const c = col[m.code[k * W + i]]; const o = ((H - 1 - k) * W + i) * 3; buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2]; }
const ppm = out.replace(/\.png$/, '.ppm');
fs.writeFileSync(ppm, Buffer.concat([Buffer.from(`P6 ${W} ${H} 255\n`), buf]));
execFileSync(FF, ['-loglevel', 'error', '-y', '-i', ppm, '-vf', 'scale=iw*3:ih*3:flags=neighbor', out]); fs.unlinkSync(ppm);
console.log('wrote', out);
await b.close();
