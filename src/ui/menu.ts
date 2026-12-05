/**
 * Pass 3 item 6: modern overlay HUD + pause menu.
 *
 * In play only a minimal HUD shows (wordmark + mode chip top-left, a Menu pill top-right, transient toasts). Esc or P
 * (or the gamepad Start button) opens a full pause menu: Resume, Scenarios, Walk / Explore, Settings (quality, audio,
 * controls, sensitivity), Help, and Lab tools.
 * Pass 3 item 8: the old left studio rail, telemetry box and timeline bar are gone; every control they had lives in
 * Lab tools sub-panes (Shading, Optics, Sim, Telemetry), duplicates of other panes dropped, plus an optional compact
 * telemetry overlay for play. Backquote opens Lab tools.
 * Pointer lock: losing the lock in walk mode (the browser eats Esc) opens the menu; Resume re-locks (a user gesture).
 * Keyboard: arrows / Tab move focus, Enter / Space activate, Left / Right hop between the nav and the pane, Esc / P
 * resume. Gamepad: D-pad / left stick move focus, A activates, B backs out / resumes, Start toggles.
 */
import './menu.css';

export type Quality = 'low' | 'medium' | 'high';
export interface LabButton { id: string; lbl: string; sub?: string; act(): void; on?(): boolean; label?(): string }
export type LabItem =
  | { kind: 'h'; lbl: string; note?: string }
  | { kind: 'btns'; seg?: boolean; buttons: LabButton[] }
  | { kind: 'range'; id: string; lbl: string; min: number; max: number; step: number; get(): number; set(v: number): void; fmt(v: number): string; live?: boolean }
  | { kind: 'toggle'; id: string; lbl: string; sub?: string; get(): boolean; set(v: boolean): void }
  | { kind: 'read'; id: string; lbl: string; get(): string; ok?(): boolean | null };
export interface LabTab { id: string; lbl: string; hint: string; items: LabItem[] }
export interface MenuDeps {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  test: boolean;
  scenarios: { id: string; lbl: string }[];
  presets: { id: string; lbl: string }[];
  currentScenario(): string;
  pickScenario(id: string): void;
  pickPreset(id: string): void;
  walking(): boolean;
  setWalk(on: boolean): void;
  spawns: { id: string; lbl: string }[];
  spawn(id: string): void;
  paused(): boolean;
  setPaused(p: boolean): void;
  walkSettings: { sens: number; bob: number; invertY: boolean };
  getFov(): number;
  setFov(v: number): void;
  saveWalk(): void;
  quality(): Quality;
  setQuality(q: Quality): void;
  volume(): number;
  setVolume(v: number): void;
  muted(): boolean;
  setMuted(m: boolean): void;
  /** Lab tools sub-panes (everything the old studio rail / telemetry / timeline had) */
  lab: LabTab[];
  /** read ids shown in the compact in-play telemetry overlay */
  overlayReads: string[];
  freeRoam?: () => boolean;
  setFreeRoam?: (on: boolean) => void;
}

type Section = 'scenarios' | 'walk' | 'settings' | 'help' | 'lab';
const SECTIONS: { id: Section; lbl: string; hint: string }[] = [
  { id: 'scenarios', lbl: 'Scenarios', hint: 'Live studies and bible views' },
  { id: 'walk', lbl: 'Walk / Explore', hint: 'On foot in the gorge' },
  { id: 'settings', lbl: 'Settings', hint: 'Quality, audio, controls' },
  { id: 'help', lbl: 'Help', hint: 'Keys and gamepad' },
  { id: 'lab', lbl: 'Lab tools', hint: 'Shading, optics, sim, telemetry' },
];

export class Menu {
  open = false;
  private section: Section = 'scenarios';
  private relockOnResume = false;
  private ignoreLockLoss = false;
  private hud!: HTMLElement;
  private chip!: HTMLElement;
  private toastEl!: HTMLElement;
  private toastT = 0;
  private el!: HTMLElement;
  private pane!: HTMLElement;
  private labTab = '';
  private overlay!: HTMLElement;
  overlayOn = false;
  /** the sim's paused state to go back to on Resume (the menu holds the sim paused while it is open) */
  resumePaused = false;
  private gp = { up: false, down: false, left: false, right: false, a: false, b: false, start: false, ly: 0 };
  private gpRepeat = 0;

  constructor(private readonly d: MenuDeps) {
    this.build();
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement) return;
      if (this.ignoreLockLoss) { this.ignoreLockLoss = false; return; }
      // the browser released the lock (Esc while walking): that is the pause gesture
      if (this.d.walking() && !this.open && !this.d.test) this.show();
    });
    window.addEventListener('keydown', (e) => this.onKey(e), { capture: true });
  }

  // ------------------------------------------------------------------ DOM
  private build() {
    const r = this.d.root;
    this.hud = document.createElement('div');
    this.hud.className = 'hud';
    this.hud.innerHTML = `
      <div class="hud-brand"><b>Serpent Lab</b><span class="hud-chip" id="hud-chip"></span></div>
      <button class="hud-menu" id="hud-menu" title="Menu (Esc / P)"><span class="hud-burger"></span>Menu<kbd>Esc</kbd></button>
      <div class="hud-toast" id="hud-toast"></div>
      <div class="hud-tel" id="hud-tel"></div>`;
    r.appendChild(this.hud);
    this.chip = this.hud.querySelector('#hud-chip')!;
    this.toastEl = this.hud.querySelector('#hud-toast')!;
    this.overlay = this.hud.querySelector('#hud-tel')!;
    this.labTab = this.d.lab[0]?.id ?? '';
    if (!this.d.test) { try { this.setOverlay(localStorage.getItem('serpent-lab.tel-overlay') === '1'); } catch { /* private mode */ } }
    this.hud.querySelector('#hud-menu')!.addEventListener('click', () => this.show());

    this.el = document.createElement('div');
    this.el.className = 'pm';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-label', 'Pause menu');
    this.el.innerHTML = `
      <div class="pm-card">
        <nav class="pm-nav">
          <div class="pm-title"><b>Serpent Lab</b><span>Paleocene · Cerrejón</span></div>
          <button class="pm-item pm-resume" data-act="resume">Resume<kbd>Esc</kbd></button>
          ${SECTIONS.map((s) => `<button class="pm-item" data-sec="${s.id}">${s.lbl}<small>${s.hint}</small></button>`).join('')}
          <button class="pm-item" data-act="explorer">Gorge Explorer<small>Third-person character mode ↗</small></button>
          <div class="pm-foot">P / Esc pause · arrows + Enter · gamepad Start</div>
        </nav>
        <section class="pm-pane" id="pm-pane"></section>
      </div>`;
    r.appendChild(this.el);
    this.el.querySelector('[data-act=explorer]')!.addEventListener('click', () => location.assign('./explorer.html'));
    this.pane = this.el.querySelector('#pm-pane')!;
    this.el.querySelector('[data-act=resume]')!.addEventListener('click', () => this.hide());
    this.el.querySelectorAll<HTMLElement>('[data-sec]').forEach((b) => b.addEventListener('click', () => this.go(b.dataset.sec as Section, true)));
    // clicking the dim backdrop (outside the card) resumes
    this.el.addEventListener('pointerdown', (e) => { if (e.target === this.el) this.hide(); });
  }

  private go(s: Section, focusPane = false) {
    this.section = s;
    this.el.querySelectorAll<HTMLElement>('[data-sec]').forEach((b) => b.classList.toggle('on', b.dataset.sec === s));
    this.renderPane();
    if (focusPane) (this.pane.querySelector<HTMLElement>('button, input, select') ?? undefined)?.focus();
  }

  private renderPane() {
    const d = this.d, p = this.pane;
    const btn = (attr: string, lbl: string, on = false, sub = '') => `<button class="pm-btn${on ? ' on' : ''}" ${attr}>${lbl}${sub ? `<small>${sub}</small>` : ''}</button>`;
    if (this.section === 'scenarios') {
      p.innerHTML = `<h2>Scenarios</h2><p class="pm-sub">Pick a live study. The sim resumes on it.</p>
        <div class="pm-grid">${d.scenarios.map((s) => btn(`data-sc="${s.id}"`, s.lbl, s.id === d.currentScenario())).join('')}</div>
        <h3>Bible views</h3><div class="pm-grid sm">${d.presets.map((c) => btn(`data-cam="${c.id}"`, c.lbl)).join('')}</div>`;
      p.querySelectorAll<HTMLElement>('[data-sc]').forEach((b) => b.addEventListener('click', () => { if (d.walking()) d.setWalk(false); d.pickScenario(b.dataset.sc!); this.hide(false); this.toast(b.textContent ?? ''); }));
      p.querySelectorAll<HTMLElement>('[data-cam]').forEach((b) => b.addEventListener('click', () => { if (d.walking()) d.setWalk(false); d.pickPreset(b.dataset.cam!); this.hide(false); }));
    } else if (this.section === 'walk') {
      const w = d.walking();
      p.innerHTML = `<h2>Walk / Explore</h2><p class="pm-sub">${w ? 'You are on foot.' : 'Step into the gorge at eye height.'}</p>
        <div class="pm-row">${btn('data-act="walk"', w ? 'Back to studio camera' : 'Start walking', !w)}</div>
        <h3>Start from</h3><div class="pm-grid">${d.spawns.map((s) => btn(`data-sp="${s.id}"`, s.lbl)).join('')}</div>
        ${d.freeRoam ? `<h3>World</h3><label class="pm-tog"><input type="checkbox" id="pm-roam" ${d.freeRoam() ? 'checked' : ''}><span></span>Free roam: every animal in the open world<small>Titanoboa, crocodyliform, Phenacodus and the river bird roam, hunt, bask and flee (walk mode)</small></label>` : ''}`;
      p.querySelector('[data-act=walk]')!.addEventListener('click', () => { d.setWalk(!w); if (!w) this.hide(); else this.renderPane(); });
      p.querySelectorAll<HTMLElement>('[data-sp]').forEach((b) => b.addEventListener('click', () => { d.spawn(b.dataset.sp!); this.hide(); }));
      const roam = p.querySelector<HTMLInputElement>('#pm-roam');
      roam?.addEventListener('change', () => { d.setFreeRoam!(roam.checked); this.toast(roam.checked ? 'Free roam on' : 'Free roam off'); });
    } else if (this.section === 'settings') {
      const q = d.quality(), s = d.walkSettings;
      p.innerHTML = `<h2>Settings</h2>
        <h3>Quality</h3><div class="pm-seg">${(['low', 'medium', 'high'] as Quality[]).map((k) => btn(`data-q="${k}"`, k[0].toUpperCase() + k.slice(1), k === q)).join('')}</div>
        <h3>Audio</h3>
        <label class="pm-sl">Volume<output id="o-vol"></output><input type="range" id="s-vol" min="0" max="1" step="0.05"></label>
        <label class="pm-tog"><input type="checkbox" id="s-mute" ${d.muted() ? 'checked' : ''}><span></span>Mute (M)</label>
        <h3>Controls</h3>
        <label class="pm-sl">Look sensitivity<output id="o-sens"></output><input type="range" id="s-sens" min="0.3" max="2.5" step="0.05"></label>
        <label class="pm-sl">Head bob<output id="o-bob"></output><input type="range" id="s-bob" min="0" max="2" step="0.05"></label>
        <label class="pm-sl">Walking field of view<output id="o-fov"></output><input type="range" id="s-fov" min="20" max="75" step="1"></label>
        <label class="pm-tog"><input type="checkbox" id="s-inv" ${s.invertY ? 'checked' : ''}><span></span>Invert look</label>`;
      p.querySelectorAll<HTMLElement>('[data-q]').forEach((b) => b.addEventListener('click', () => { d.setQuality(b.dataset.q as Quality); this.renderPane(); (this.pane.querySelector(`[data-q=${b.dataset.q}]`) as HTMLElement)?.focus(); }));
      const sl = (id: string, get: () => number, set: (v: number) => void, fmt: (v: number) => string) => {
        const i = p.querySelector<HTMLInputElement>(`#s-${id}`)!, o = p.querySelector<HTMLElement>(`#o-${id}`)!;
        i.value = String(get()); o.textContent = fmt(get());
        i.addEventListener('input', () => { set(+i.value); o.textContent = fmt(+i.value); });
      };
      sl('vol', () => d.volume(), (v) => d.setVolume(v), (v) => `${Math.round(v * 100)}%`);
      sl('sens', () => s.sens, (v) => { s.sens = v; d.saveWalk(); }, (v) => `${v.toFixed(2)}×`);
      sl('bob', () => s.bob, (v) => { s.bob = v; d.saveWalk(); }, (v) => (v < 0.01 ? 'off' : `${v.toFixed(2)}×`));
      sl('fov', () => Math.round(d.getFov()), (v) => { d.setFov(v); d.saveWalk(); }, (v) => `${Math.round(v)}°`);
      const mute = p.querySelector<HTMLInputElement>('#s-mute')!;
      mute.addEventListener('change', () => d.setMuted(mute.checked));
      const inv = p.querySelector<HTMLInputElement>('#s-inv')!;
      inv.addEventListener('change', () => { s.invertY = inv.checked; d.saveWalk(); });
    } else if (this.section === 'help') {
      const row = (k: string, v: string) => `<div class="pm-kv"><kbd>${k}</kbd><span>${v}</span></div>`;
      p.innerHTML = `<h2>Help</h2>
        <div class="pm-cols"><div><h3>Walking</h3>
          ${row('Click', 'look (pointer lock)')}${row('W A S D', 'move')}${row('Shift', 'run')}${row('Space', 'jump')}${row('C', 'crouch')}${row('Q', 'duck / dive in water')}${row('Scroll', 'lens zoom')}${row('V', 'walk on / off')}
        </div><div><h3>Studio</h3>
          ${row('Drag', 'orbit · right-drag pan')}${row('Shift+Click', 'scent lure')}${row('Space', 'pause sim')}${row('F / S', 'strike / prey struggle')}${row('G · W · L', 'gizmos · river · light')}${row('[ ]', 'step frames')}${row('H', 'hide all UI')}${row('`', 'lab tools')}
        </div><div><h3>Gamepad</h3>
          ${row('L stick', 'move · L3 run')}${row('R stick', 'look')}${row('A', 'jump · select')}${row('B', 'crouch / duck · back')}${row('LB / RB', 'lens')}${row('Start', 'menu')}
        </div></div>`;
    } else {
      this.renderLab();
    }
  }

  private renderLab() {
    const p = this.pane, tabs = this.d.lab;
    const tab = tabs.find((t) => t.id === this.labTab) ?? tabs[0];
    const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const item = (it: LabItem): string => {
      switch (it.kind) {
        case 'h': return `<h3>${esc(it.lbl)}</h3>${it.note ? `<p class="pm-sub">${esc(it.note)}</p>` : ''}`;
        case 'btns': return `<div class="${it.seg ? 'pm-seg' : 'pm-grid sm lab'}">${it.buttons.map((b) =>
          `<button class="pm-btn${b.on?.() ? ' on' : ''}" id="lb-${b.id}">${esc(b.label?.() ?? b.lbl)}${b.sub ? `<small>${esc(b.sub)}</small>` : ''}</button>`).join('')}</div>`;
        case 'range': return `<label class="pm-sl">${esc(it.lbl)}<output id="lo-${it.id}">${esc(it.fmt(it.get()))}</output><input type="range" id="lr-${it.id}" min="${it.min}" max="${it.max}" step="${it.step}" value="${it.get()}"></label>`;
        case 'toggle': return `<label class="pm-tog"><input type="checkbox" id="lt-${it.id}" ${it.get() ? 'checked' : ''}><span></span>${esc(it.lbl)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</label>`;
        case 'read': return `<div class="pm-kv tel"><span>${esc(it.lbl)}</span><b id="lv-${it.id}"></b></div>`;
      }
    };
    p.innerHTML = `<h2>Lab tools</h2><p class="pm-sub">${esc(tab?.hint ?? '')}</p>
      <div class="pm-tabs" role="tablist">${tabs.map((t) => `<button class="pm-btn${t === tab ? ' on' : ''}" role="tab" data-lt="${t.id}">${esc(t.lbl)}</button>`).join('')}</div>
      <div class="pm-lab">${tab ? tab.items.map(item).join('') : ''}</div>`;
    p.querySelectorAll<HTMLElement>('[data-lt]').forEach((b) => b.addEventListener('click', () => {
      this.labTab = b.dataset.lt!; this.renderLab(); p.querySelector<HTMLElement>(`[data-lt=${this.labTab}]`)?.focus();
    }));
    for (const it of tab?.items ?? []) {
      if (it.kind === 'btns') for (const b of it.buttons) p.querySelector(`#lb-${b.id}`)!.addEventListener('click', () => { b.act(); this.tickLab(); });
      else if (it.kind === 'range') {
        const i = p.querySelector<HTMLInputElement>(`#lr-${it.id}`)!, o = p.querySelector<HTMLElement>(`#lo-${it.id}`)!;
        i.addEventListener('input', () => { it.set(+i.value); o.textContent = it.fmt(+i.value); });
      } else if (it.kind === 'toggle') {
        const i = p.querySelector<HTMLInputElement>(`#lt-${it.id}`)!;
        i.addEventListener('change', () => { it.set(i.checked); this.tickLab(); });
      }
    }
    this.tickLab();
  }

  /** compact in-play telemetry overlay (Lab tools > Telemetry) */
  setOverlay(on: boolean) {
    this.overlayOn = on;
    this.overlay.classList.toggle('show', on);
    if (on) { this.overlayT = 0.25; this.drawOverlay(); }
    if (!this.d.test) { try { localStorage.setItem('serpent-lab.tel-overlay', on ? '1' : '0'); } catch { /* private mode */ } }
  }

  private reads(): Map<string, Extract<LabItem, { kind: 'read' }>> {
    const m = new Map<string, Extract<LabItem, { kind: 'read' }>>();
    for (const t of this.d.lab) for (const it of t.items) if (it.kind === 'read') m.set(it.id, it);
    return m;
  }

  /** live values in the open Lab pane: readouts, button states / labels, externally driven sliders */
  private tickLab() {
    if (!this.open || this.section !== 'lab') return;
    const tab = this.d.lab.find((t) => t.id === this.labTab) ?? this.d.lab[0];
    for (const it of tab?.items ?? []) {
      if (it.kind === 'read') {
        const el = this.pane.querySelector<HTMLElement>(`#lv-${it.id}`); if (!el) continue;
        const v = it.get(); if (el.textContent !== v) el.textContent = v;
        const ok = it.ok?.(); el.classList.toggle('ok', ok === true); el.classList.toggle('bad', ok === false);
      } else if (it.kind === 'btns') {
        for (const b of it.buttons) {
          const el = this.pane.querySelector<HTMLElement>(`#lb-${b.id}`); if (!el) continue;
          if (b.on) el.classList.toggle('on', b.on());
          if (b.label) { const t = b.label(); if (el.firstChild && el.firstChild.textContent !== t) el.firstChild.textContent = t; }
        }
      } else if (it.kind === 'range' && it.live) {
        const i = this.pane.querySelector<HTMLInputElement>(`#lr-${it.id}`);
        if (i && document.activeElement !== i) { i.value = String(it.get()); this.pane.querySelector<HTMLElement>(`#lo-${it.id}`)!.textContent = it.fmt(it.get()); }
      } else if (it.kind === 'toggle') {
        const i = this.pane.querySelector<HTMLInputElement>(`#lt-${it.id}`); if (i) i.checked = it.get();
      }
    }
  }

  private overlayT = 0;
  /** per frame (from the render loop): open Lab pane values + the compact overlay (4 Hz) */
  tick(dt: number) {
    this.tickLab();
    if (!this.overlayOn || this.open) return;
    this.overlayT -= dt;
    if (this.overlayT > 0) return;
    this.overlayT = 0.25;
    this.drawOverlay();
  }

  private drawOverlay() {
    const R = this.reads();
    this.overlay.innerHTML = this.d.overlayReads.map((id) => { const r = R.get(id); if (!r) return '';
      const ok = r.ok?.(); return `<div><span>${r.lbl}</span><b class="${ok === true ? 'ok' : ok === false ? 'bad' : ''}">${r.get()}</b></div>`; }).join('');
  }

  // ------------------------------------------------------------------ open / close
  show(section?: Section) {
    if (this.open) { if (section) this.go(section); return; }
    this.open = true;
    this.resumePaused = this.d.paused();
    this.d.setPaused(true);
    this.relockOnResume = this.d.walking();
    if (document.pointerLockElement) { this.ignoreLockLoss = true; document.exitPointerLock(); }
    this.d.root.classList.add('menu-open');
    this.el.classList.add('open');
    this.go(section ?? (this.d.walking() ? 'walk' : this.section));
    (this.el.querySelector<HTMLElement>('.pm-resume'))?.focus();
  }
  /** resume = go back to playing (walk mode re-locks the pointer, needs the click / key gesture that called it) */
  hide(resume = true) {
    if (!this.open) return;
    this.open = false;
    this.el.classList.remove('open');
    this.d.root.classList.remove('menu-open');
    this.d.setPaused(resume ? this.resumePaused : false);
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (this.d.walking() && !this.d.test && (resume || this.relockOnResume)) {
      try { const pr = (this.d.canvas.requestPointerLock as () => Promise<void> | void).call(this.d.canvas); (pr as Promise<void> | undefined)?.catch?.(() => { /* lock cooldown: click to look */ }); } catch { /* unsupported */ }
    }
  }
  toggle() { if (this.open) this.hide(); else this.show(); }

  toast(msg: string) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastT);
    this.toastT = window.setTimeout(() => this.toastEl.classList.remove('show'), 1800);
  }

  /** per frame: HUD chip text */
  updateHud(text: string) { if (this.chip.textContent !== text) this.chip.textContent = text; }

  // ------------------------------------------------------------------ keyboard / gamepad navigation
  private focusables(): HTMLElement[] {
    return Array.from(this.el.querySelectorAll<HTMLElement>('button, input, select')).filter((e) => e.offsetParent !== null && !(e as HTMLInputElement).disabled);
  }
  private move(dir: 1 | -1) {
    const f = this.focusables(); if (!f.length) return;
    const i = f.indexOf(document.activeElement as HTMLElement);
    f[(i + dir + f.length) % f.length].focus();
  }
  private hop(toPane: boolean) {
    if (toPane) (this.pane.querySelector<HTMLElement>('button, input') ?? undefined)?.focus();
    else (this.el.querySelector<HTMLElement>(`[data-sec=${this.section}]`) ?? undefined)?.focus();
  }
  private onKey(e: KeyboardEvent) {
    const typing = e.target instanceof HTMLInputElement && e.target.type === 'text';
    if (typing) return;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      // in walk mode with the lock held the browser handles Esc itself (pointerlockchange opens the menu)
      if (e.code === 'Escape' && document.pointerLockElement) return;
      e.preventDefault(); e.stopImmediatePropagation();
      this.toggle();
      return;
    }
    // backquote (the old rail's key) opens Lab tools in the menu
    if (e.code === 'Backquote') { e.preventDefault(); e.stopImmediatePropagation(); if (this.open && this.section === 'lab') this.hide(); else this.show('lab'); return; }
    if (!this.open) return;
    // the menu owns the keyboard while open (no walking / sim hotkeys underneath)
    const t = e.target as HTMLElement, range = t instanceof HTMLInputElement && t.type === 'range';
    const inNav = !!t.closest?.('.pm-nav');
    if (e.code === 'ArrowDown') { e.preventDefault(); this.move(1); }
    else if (e.code === 'ArrowUp') { e.preventDefault(); this.move(-1); }
    else if (e.code === 'ArrowRight' && !range) { e.preventDefault(); if (inNav) { const s = t.dataset.sec as Section | undefined; if (s) this.go(s); this.hop(true); } else this.move(1); }
    else if (e.code === 'ArrowLeft' && !range) { e.preventDefault(); if (!inNav) this.hop(false); }
    else if (e.code === 'Enter' && t instanceof HTMLInputElement && t.type === 'checkbox') { e.preventDefault(); t.click(); }
    else if (e.code === 'Tab' || e.code === 'Enter' || e.code === 'Space' || range) { /* native */ }
    else { e.preventDefault(); }
    e.stopImmediatePropagation();
  }
  /** call once per animation frame; returns true when the menu consumed the pad (walker should ignore it) */
  pollGamepad(dt: number): boolean {
    const pads = navigator.getGamepads?.() ?? [];
    const gp = Array.from(pads).find((g) => g && g.connected && g.mapping === 'standard');
    if (!gp) return this.open;
    const b = (i: number) => !!gp.buttons[i]?.pressed;
    const ly = gp.axes[1] ?? 0;
    const s = { up: b(12) || ly < -0.6, down: b(13) || ly > 0.6, left: b(14), right: b(15), a: b(0), b: b(1), start: b(9) };
    const edge = (k: keyof typeof s) => s[k] && !this.gp[k as 'up'];
    if (edge('start')) this.toggle();
    else if (this.open) {
      this.gpRepeat -= dt;
      const held = (s.up || s.down) && this.gpRepeat <= 0;
      if (edge('up') || (s.up && held)) { this.move(-1); this.gpRepeat = edge('up') ? 0.4 : 0.12; }
      if (edge('down') || (s.down && held)) { this.move(1); this.gpRepeat = edge('down') ? 0.4 : 0.12; }
      const t = document.activeElement as HTMLElement | null;
      const range = t instanceof HTMLInputElement && t.type === 'range';
      if (range && (edge('left') || edge('right'))) { const i = t as HTMLInputElement; if (edge('left')) i.stepDown(); else i.stepUp(); i.dispatchEvent(new Event('input', { bubbles: true })); }
      else if (edge('right')) this.hop(true);
      else if (edge('left')) this.hop(false);
      if (edge('a')) t?.click();
      if (edge('b')) { if (t?.closest('.pm-pane')) this.hop(false); else this.hide(); }
    }
    Object.assign(this.gp, s);
    return this.open;
  }
}
