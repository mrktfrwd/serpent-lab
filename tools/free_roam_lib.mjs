// Free-roam coverage (pass 3 item 7): every animal out at once, behaviours fire, physics invariants hold, frame time.
// Shared by tools/verify.mjs and tools/free_roam_check.mjs.

/** In-page: run free roam for `sec` (optionally with a scripted walker) and gather per-frame invariants. */
function roamRun(opts) {
  const L = window.__lab, S = window.__serpent, P = window.__phen, C = window.__prey, R = window.__roam, W = window.__walker;
  const r = { frames: 0, finite: true, maxSegRatio: 1, maxSelfPen: 0, maxPreyPen: 0, crocHeadPen: 0, phenMinClear: 9, phenReach: 0, phenSlip: 0,
    phenJump: 0, crocJump: 0, snakeJump: 0, walkPen: 0, snakeCrocMinGap: 9, modes: {}, crocModes: {}, phenGaits: {} };
  let pp = null, cp = null, sp = null;
  const steps = Math.round(opts.sec * 60);
  for (let f = 0; f < steps; f++) {
    if (opts.script) opts.script(f / 60, L, W);
    const ws = opts.walk ? L.walkStep(1 / 60) : (L.simOnly(1 / 60), null);
    const st = S.metrics;
    r.frames++;
    const rs0 = R.state(), tag = `t${rs0.t} ${rs0.snake}/${rs0.croc}/${rs0.phen}${R.crocBlocked ? ' blk' : ''} ph${P.root.x.toFixed(1)},${P.root.z.toFixed(1)}`;
    if (st.maxSegRatio > r.maxSegRatio) { r.maxSegRatio = st.maxSegRatio; r.segAt = tag; }
    if (st.maxSelfPen > r.maxSelfPen) { r.maxSelfPen = st.maxSelfPen; r.selfAt = tag; }
    if (st.maxPreyPen > r.maxPreyPen) { r.maxPreyPen = st.maxPreyPen; r.preyAt = tag; }
    if (ws) r.walkPen = Math.max(r.walkPen, ws.pen);
    const b = C.body;
    if (b.headPen > r.crocHeadPen) { r.crocHeadPen = b.headPen; r.crocPenAt = `${tag} ${b.mode} n${b.neck.x.toFixed(1)},${b.neck.z.toFixed(1)}`; }
    const ph = [P.root.x, P.rootY, P.root.z], cr = [b.neck.x, b.neck.y, b.neck.z], sh = [S.pos[0].x, S.pos[0].y, S.pos[0].z];
    if (![...ph, ...cr, ...sh].every(Number.isFinite)) r.finite = false;
    const d = (a, c) => Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]);
    if (pp) {
      const pj = d(ph, pp); if (pj > r.phenJump) { r.phenJump = pj; r.phenJumpAt = `${tag} ${P.gait} dy${(ph[1] - pp[1]).toFixed(3)}`; }
      r.crocJump = Math.max(r.crocJump, d(cr, cp));
      const sj = d(sh, sp); if (sj > r.snakeJump) { r.snakeJump = sj; r.snakeJumpAt = `${tag} h${sh.map((v) => v.toFixed(2))}`; }
    }
    pp = ph; cp = cr; sp = sh;
    // closest approach of the snake's centre line to the croc hull (surface gap, < 0 = inside)
    if (f % 4 === 0) {
      for (let i = 0; i < S.pos.length; i += 2) {
        const p = S.pos[i];
        for (const c of C.capsules) {
          const ab = [c.b.x - c.a.x, c.b.y - c.a.y, c.b.z - c.a.z], ap = [p.x - c.a.x, p.y - c.a.y, p.z - c.a.z];
          const t = Math.max(0, Math.min(1, (ab[0] * ap[0] + ab[1] * ap[1] + ab[2] * ap[2]) / Math.max(1e-9, ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
          const g = Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t) - c.r - S.rad[i];
          if (g < r.snakeCrocMinGap) { r.snakeCrocMinGap = g; r.gapAt = tag + ` j${i}`; }
        }
      }
    }
    const rs = R.state();
    r.modes[`${rs.snake}/${rs.croc}/${rs.phen}`] = 1;
    r.crocModes[b.mode] = (r.crocModes[b.mode] ?? 0) + 1;
    r.phenGaits[P.gait] = (r.phenGaits[P.gait] ?? 0) + 1;
    if (P.stats.minClear < r.phenMinClear) { r.phenMinClear = P.stats.minClear; r.phenClearAt = `${tag} ${P.stats.clearAt}`; }
    if (P.stats.reach > r.phenReach) { r.phenReach = P.stats.reach; r.phenReachAt = `${tag} ${P.stats.reachAt}`; }
    r.phenSlip = Math.max(r.phenSlip, P.stats.slip);
    if (f % 120 === 0) P.resetStats();
  }
  r.modes = Object.keys(r.modes).length;
  r.state = R.state();
  for (const k of ['maxSegRatio', 'maxSelfPen', 'maxPreyPen', 'crocHeadPen', 'phenMinClear', 'phenReach', 'phenSlip', 'phenJump', 'crocJump', 'snakeJump', 'walkPen', 'snakeCrocMinGap']) r[k] = +r[k].toFixed(4);
  return r;
}

/** In-page, on a freshly loaded page (as the verify frame-time check): roam vs no roam in two walk views. */
function roamPerf() {
  const L = window.__lab;
  const view = { x: -7.8, z: 8.2, yaw: 2.7, pitch: -0.1 }, view2 = { x: -8.4, z: 7.6, yaw: Math.atan2(-5.4, 2.1), pitch: -0.12 };
  const at = (v) => { L.walk(true, v); L.walkInput({ f: 0.3 }); return Math.min(L.perf(45).ms, L.perf(45).ms); };
  L.scenario('ambush_hunt', true); L.simOnly(12);
  const base = at(view), base2 = at(view2);
  L.walk(false); L.freeRoam(true); L.simOnly(12);
  const perf = at(view), perf2 = at(view2);
  const split = L.perfSplit(45);
  L.walkInput({}); L.walk(false); L.freeRoam(false);
  return { perf, perf2, base, base2, split };
}

export async function freeRoamChecks(page, check, freshPage) {
  const res = await page.evaluate(async (src) => {
    const roamRun = eval(`(${src})`);
    const L = window.__lab;
    L.scenario('bough_coil', false);
    const on = L.freeRoam(true);
    const ground = Object.fromEntries([['bask', 7.2, 13.0], ['entry', 4.5, 10.6], ['lurk', -0.2, 6.4], ['ambush', -3.3, 4.6], ['drink', -4.95, 4.7]].map(([k, x, z]) => [k, L.groundAt(x, z)]));
    // 1. animals alone, 150 s
    const alone = roamRun({ sec: 150 });
    // 2. walkers: (a) up the right-bank strip to the basking croc, (b) across the clearing at the drinking Phenacodus,
    //    (c) standing on the shingle under the bird's circuit
    const goTo = (tg, run = false) => (t, L2, W) => {
      const yaw = Math.atan2(-(tg[0] - W.feet.x), -(tg[1] - W.feet.z));   // walker forward is (-sin yaw, -cos yaw)
      L2.walkInput({ f: Math.hypot(tg[0] - W.feet.x, tg[1] - W.feet.z) > 1.4 ? 1 : 0, yaw, pitch: -0.12, run });
    };
    const walked = [], W0 = () => L.walkState();
    L.freeRoam(false); L.freeRoam(true);
    L.walk(true, { x: 7.6, z: 19.5, yaw: Math.PI, pitch: -0.1 });
    walked.push(roamRun({ sec: 16, walk: true, script: goTo([6.6, 15.4]) }));
    walked[0].feet = W0().feet;
    L.freeRoam(false); L.freeRoam(true); L.simOnly(1);
    L.walk(true, { x: -9.4, z: 6.4, yaw: 1.8, pitch: -0.1 });
    // run at the Phenacodus wherever it is
    walked.push(roamRun({ sec: 12, walk: true, script: (t, L2, W) => goTo([window.__phen.root.x, window.__phen.root.z], true)(t, L2, W) }));
    walked[1].feet = W0().feet;
    L.walk(true, { x: -3.6, z: 0.5, yaw: 0.4, pitch: 0.2 });
    walked.push(roamRun({ sec: 32, walk: true, script: (t, L2) => L2.walkInput({}) }));
    L.walkInput({});
    const merged = { ...walked[2] };
    merged.counts = {}; for (const w of walked) for (const [k, v] of Object.entries(w.state.counts)) merged.counts[k] = (merged.counts[k] ?? 0) + v;
    for (const k of ['maxSegRatio', 'maxSelfPen', 'maxPreyPen', 'crocHeadPen', 'phenReach', 'phenSlip', 'phenJump', 'crocJump', 'snakeJump', 'walkPen']) merged[k] = Math.max(...walked.map((w) => w[k]));
    for (const k of ['snakeCrocMinGap', 'phenMinClear']) merged[k] = Math.min(...walked.map((w) => w[k]));
    merged.finite = walked.every((w) => w.finite);
    merged.phenJumpAt = walked.map((w) => w.phenJumpAt).join(' | '); merged.snakeJumpAt = walked.map((w) => w.snakeJumpAt).join(' | '); merged.phenReachAt = walked.map((w) => w.phenReachAt).join(' | ');
    merged.at = walked.map((w) => ({ seg: w.segAt, self: w.selfAt, prey: w.preyAt, croc: w.crocPenAt, gap: w.gapAt, clear: w.phenClearAt, feet: w.feet }));
    const off = L.freeRoam(false);
    const restored = window.__serpent.scenario;
    L.walk(false);
    return { on: on.enabled, ground, alone, walked: merged, offEnabled: off.enabled, restored };
  }, roamRun.toString());
  const all = (k) => [res.alone, res.walked].map((r) => r[k]);
  const ca = { ...res.alone.state.counts }, cw = { ...res.walked.counts };
  const has = (c, re) => Object.keys(c).some((k) => re.test(k));
  check('roam/toggle: free roam on puts every animal out, off restores the previous scenario', res.on && !res.offEnabled && res.restored === 'bough_coil',
    { on: res.on, off: res.offEnabled, restored: res.restored });
  check('roam/behaviours fire on their own (snake stalks + strikes, croc basks / swims / lunges, Phenacodus drinks / grazes / flees, bird flushes)',
    has(ca, /^snake\.strike/) && has(ca, /^croc\.lunge/) && has(ca, /^croc\.bask/) && has(ca, /^phen\.flee/) && has(ca, /^phen\.drink/) && has(ca, /^bird\.flushed/)
      && (res.alone.crocModes.swim ?? 0) > 60 && (res.alone.phenGaits.gallop ?? 0) > 30, { counts: ca, crocModes: res.alone.crocModes, phenGaits: res.alone.phenGaits });
  check('roam/reacts to the walker (croc disturbed off its bank, Phenacodus flees the walker, bird flushed)',
    has(cw, /^croc\.disturbed:walker/) && has(cw, /^phen\.(alert|flee):walker/) && has(cw, /^bird\.flushed:walker/), { counts: cw, at: res.walked.at.map((a) => a.feet) });
  check('roam/snake inextensible, no self / croc-hull penetration (seg < 1.04, pen < 0.03 m)',
    all('maxSegRatio').every((v) => v < 1.04) && all('maxSelfPen').every((v) => v < 0.03) && all('maxPreyPen').every((v) => v < 0.03) && all('snakeCrocMinGap').every((v) => v > -0.05),
    { seg: all('maxSegRatio'), self: all('maxSelfPen'), prey: all('maxPreyPen'), gap: all('snakeCrocMinGap'),
      at: { seg: res.alone.segAt, self: res.alone.selfAt, prey: res.alone.preyAt, gap: res.alone.gapAt, walked: res.walked.at } });
  check('roam/croc head never in the ground, Phenacodus hooves planted / in reach / clear, no NaN or teleport',
    all('finite').every(Boolean) && all('crocHeadPen').every((v) => v < 0.01) && all('phenSlip').every((v) => v < 1e-4) && all('phenReach').every((v) => v <= 1.0)
      && all('phenMinClear').every((v) => v > -0.01) && [...all('phenJump'), ...all('crocJump'), ...all('snakeJump')].every((v) => v < 0.15),
    { croc: all('crocHeadPen'), crocAt: res.alone.crocPenAt, clearAt: res.alone.phenClearAt, walkedAt: res.walked.at, slip: all('phenSlip'), reach: all('phenReach'), clear: all('phenMinClear'), jumps: [all('phenJump'), all('crocJump'), all('snakeJump')], jumpAt: [all('phenJumpAt'), all('snakeJumpAt')], reachAt: all('phenReachAt') });
  check('roam/walker never inside an animal or the world (pen < 0.02 m)', res.walked.walkPen < 0.02, { pen: res.walked.walkPen });
  const pp = freshPage ? await freshPage() : page;
  Object.assign(res, await pp.evaluate(roamPerf));
  check('roam/1080p frame time < 16 ms with every animal out, walk_hunt reference view (Metal GPU finished)', res.perf < 16, { walkHuntView: { roam: res.perf, off: res.base }, clearingView: { roam: res.perf2, off: res.base2 }, split: res.split });
  return res;
}
