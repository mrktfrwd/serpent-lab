// The lab's first-person crossing also works when an explorer-only depth gate is broken.
// Exercise the actual explorer entry, keyboard bindings, and third-person camera here.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist'],
  defaultViewport: { width: 900, height: 600, hasTouch: true },
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'getGamepads', { value: () => [] }));
  await page.goto(new URL('explorer.html?test', process.env.URL ?? 'http://localhost:4210/').href);
  await page.waitForFunction(() => window.__lab?.ready, { timeout: 90000 });
  const step = seconds => page.evaluate(t => window.__lab.walkStep(t), seconds);
  await page.evaluate(() => window.__lab.walk(true, { x: -6.5, z: -6, yaw: -Math.PI / 2 }));
  await page.keyboard.down('w');
  await page.keyboard.down('Shift');
  let entered = false;
  for (let i = 0; i < 20; i++) {
    const state = await step(0.5);
    if (state.swimming && state.depth > 1.26) { entered = true; break; }
  }
  assert.ok(entered, 'The explorer must reach swimming depth from land');
  await page.keyboard.up('w');
  await page.keyboard.up('Shift');
  const treading = await step(2);
  assert.ok(treading.swimming && treading.speed < 0.05 && treading.eyeAboveWater > 0);
  await page.keyboard.down('q');
  await step(2);
  assert.ok((await page.evaluate(() => window.__lab.camPos()))[1] < 0, 'Dive camera should cross the upper river surface');
  await page.keyboard.up('q');
  await step(2);
  assert.ok((await page.evaluate(() => window.__lab.camPos()))[1] > 0, 'Camera should resurface on release');

  const button = await page.locator('#explorer-dive').waitHandle();
  const box = await button.boundingBox();
  assert.ok(box, 'The touch dive control should be visible in deep water');
  await page.touchscreen.touchStart(box.x + box.width / 2, box.y + box.height / 2);
  assert.ok((await step(2)).eyeAboveWater < 0, 'Holding Dive should submerge the swimmer');
  await page.touchscreen.touchEnd();
  assert.ok((await step(2)).eyeAboveWater > 0, 'Releasing Dive should surface the swimmer');

  await page.keyboard.down('w');
  await page.keyboard.down('Shift');
  let dry = false, lastState;
  for (let i = 0; i < 24; i++) {
    const state = lastState = await step(1);
    if (!state.swimming && state.feet[0] > 4 && state.depth < 0.03) { dry = true; break; }
  }
  assert.ok(dry, `The explorer should reach the opposite bank: ${JSON.stringify(lastState)}`);
  assert.equal(await button.boundingBox(), null);
  assert.deepEqual(errors, []);
  console.log('PASS explorer river crossing, treading, keyboard and touch dive, resurfacing, and dry bank exit');
} finally {
  await browser.close();
}
