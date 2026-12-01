// Fauna rule (CLAUDE.md): render-vs-bible side-by-side sheet.
//   node tools/bible_compare.mjs <out.jpg> <bible1.jpg> <render1.jpg> [<bible2.jpg> <render2.jpg> ...]
// Each pair becomes one row: BIBLE left, RENDER right, labelled with the file names.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
const [out, ...files] = process.argv.slice(2);
if (!out || files.length < 2 || files.length % 2) { console.error('usage: bible_compare.mjs out.jpg bible render [bible render ...]'); process.exit(1); }
const uri = (f) => `data:image/${path.extname(f).slice(1).replace('jpg', 'jpeg')};base64,${fs.readFileSync(f).toString('base64')}`;
let rows = '';
for (let i = 0; i < files.length; i += 2) {
  rows += `<div class=r><figure><img src="${uri(files[i])}"><figcaption>BIBLE ${path.basename(files[i])}</figcaption></figure>`
    + `<figure><img src="${uri(files[i + 1])}"><figcaption>RENDER ${path.basename(files[i + 1])}</figcaption></figure></div>`;
}
const html = `<html><body style="margin:0;background:#111;font:14px monospace;color:#ff0">
<style>.r{display:flex}figure{margin:4px;position:relative;width:800px}img{width:800px;height:450px;object-fit:cover;display:block}
figcaption{position:absolute;left:6px;top:4px;background:#0008;padding:2px 4px}</style>${rows}</body></html>`;
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const p = await b.newPage(); await p.setViewport({ width: 1616, height: 100 });
await p.setContent(html, { waitUntil: 'load' });
fs.mkdirSync(path.dirname(out), { recursive: true });
await p.screenshot({ path: out, type: 'jpeg', quality: 88, fullPage: true });
await b.close();
console.log('wrote', out);
