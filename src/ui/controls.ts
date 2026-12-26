// Touch controls (joystick, drag to look, buttons), plus keyboard, mouse and gamepad.
import { Save, store } from '../game/save';
import { Input, noInput } from '../game/match';

export type Press = 'jump' | 'reload' | 'use' | 'heal' | 'nade' | 'smoke' | 'wall' | 'skill' | 'swap';
// x and y are measured in vmin from the right and bottom edges, then size.
// Only five buttons are always on screen; the rest appear when they can be used.
export const BUTTONS: Record<string, [string, number, number, number]> = {
  fire: ['fire', 13, 17, 21], ads: ['aim', 38, 27, 13], jump: ['jump', 8, 43, 14], crouch: ['crouch', 37, 8, 13],
  wall: ['wall', 26, 45, 12],
  skill: ['star', 55, 8, 11], nade: ['nade', 44, 44, 11], reload: ['reload', 54, 24, 11], heal: ['heal', 68, 8, 11], use: ['hand', 40, 62, 13],
};
const ICONS: Record<string, string> = {
  fire: '<circle cx="12" cy="12" r="7"/><path d="M12 1v7M12 16v7M1 12h7M16 12h7"/>',
  aim: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
  jump: '<path d="M5 13l7-7 7 7M5 20l7-7 7 7"/>',
  crouch: '<path d="M5 4l7 7 7-7M5 12l7 7 7-7"/>',
  wall: '<path d="M3 5h18v14H3zM3 12h18M9 5v7M15 12v7"/>',
  star: '<path d="M12 3l2.7 5.7 6.3.8-4.6 4.3 1.2 6.2-5.6-3.1-5.6 3.1 1.2-6.2L3 9.500l6.300-.8z"/>',
  nade: '<circle cx="11" cy="14" r="7"/><path d="M11 7V4h5l3 4"/>',
  smoke: '<path d="M7 18a4 4 0 010-8 5 5 0 019.6-1A4.500 4.500 0 0117 18z"/>',
  reload: '<path d="M20 12a8 8 0 11-2.6-5.900M20 3v5h-5"/>',
  heal: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
  hand: '<path d="M8 12V5a1.500 1.500 0 013 0v6-7a1.500 1.500 0 013 0v7-5a1.500 1.500 0 013 0v8-4a1.500 1.500 0 013 0v5c0 4-3 7-7 7s-6-2-9-8c-1-2 1-3 2.500-1z"/>',
};
export const icon = (name: string) => `<svg viewBox="0 0 24 24">${ICONS[name]}</svg><b></b>`;
const KEYS: Record<string, Press> = { Space: 'jump', KeyR: 'reload', KeyF: 'use', KeyH: 'heal', KeyG: 'nade', KeyT: 'smoke', KeyQ: 'wall', KeyE: 'skill', Digit1: 'swap', Tab: 'swap' };

export class Controls {
  yaw = 0;
  pitch = 0;
  private counts = { jump: 0, reload: 0, use: 0, heal: 0, nade: 0, smoke: 0, wall: 0, skill: 0, swap: 0 };
  private held = new Set<string>();
  private keys = new Set<string>();
  private stick = { id: -1, ox: 0, oy: 0, x: 0, y: 0 };
  private looks = new Map<number, { x: number; y: number }>();
  private crouch = false;
  private ads = false;
  active = false;
  /** Current sight magnification, and whether the crosshair is on an enemy. */
  zoom = 1;
  onTarget = false;
  editing = false;
  private selected = 'fire';

  constructor(private root: HTMLElement, private save: Save) {
    addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (e.code === 'Tab') e.preventDefault();
      if (!e.repeat) {
        if (KEYS[e.code]) this.press(KEYS[e.code]);
        if (e.code === 'KeyC') this.crouch = !this.crouch;
      }
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('mousemove', (e) => { if (document.pointerLockElement) this.look(e.movementX * 0.5, e.movementY * 0.5); });
    addEventListener('mousedown', (e) => {
      if (!this.active || !document.pointerLockElement) return;
      if (e.button === 0) this.held.add('fire');
      if (e.button === 2) this.ads = !this.ads;
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.held.delete('fire'); });
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('blur', () => this.release());
  }

  press(k: Press) { this.counts[k]++; if (k === 'jump') this.crouch = false; }
  release() { this.held.clear(); this.keys.clear(); this.looks.clear(); this.stick.id = -1; this.stick.x = this.stick.y = 0; }
  private look(dx: number, dy: number) {
    // Slower down the sights, and a little sticky over an enemy.
    const k = 0.005 * this.save.settings.sens * (this.ads ? 0.6 / Math.max(1, this.zoom * 0.7) : 1) * (this.onTarget && this.save.settings.aimAssist ? 0.6 : 1);
    this.yaw -= dx * k;
    this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch - dy * k));
  }

  mount(editing = false) {
    this.release();
    this.editing = editing;
    this.active = !editing;
    this.crouch = this.ads = false;
    for (const k of Object.keys(this.counts) as Press[]) this.counts[k] = 0;
    this.root.innerHTML = '<div id="look"></div><div id="stick"><i></i></div>';
    const lookPad = this.root.firstElementChild as HTMLElement, stickEl = lookPad.nextElementSibling as HTMLElement, knob = stickEl.firstElementChild as HTMLElement;
    const moveStick = (e: PointerEvent) => {
      const r = Math.min(innerWidth, innerHeight) * 0.14;
      let x = (e.clientX - this.stick.ox) / r, y = (e.clientY - this.stick.oy) / r;
      const l = Math.hypot(x, y);
      if (l > 1.6) { x *= 1.6 / l; y *= 1.6 / l; }
      this.stick.x = x; this.stick.y = y;
      knob.style.transform = `translate(calc(-50% + ${x * 6}vmin), calc(-50% + ${y * 6}vmin))`;
    };
    lookPad.addEventListener('pointerdown', (e) => {
      if (this.editing || (e.pointerType === 'mouse')) { if (!this.editing) void (document.body.requestPointerLock() as any)?.catch?.(() => {}); return; }
      lookPad.setPointerCapture(e.pointerId);
      if (e.clientX < innerWidth * 0.42 && this.stick.id < 0) {
        this.stick = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: 0, y: 0 };
        stickEl.style.left = `${e.clientX}px`;
        stickEl.style.top = `${e.clientY}px`;
      } else this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    const drag = (e: PointerEvent) => {
      if (e.pointerId === this.stick.id) return moveStick(e);
      const p = this.looks.get(e.pointerId);
      if (p) { this.look(e.clientX - p.x, e.clientY - p.y); p.x = e.clientX; p.y = e.clientY; }
    };
    const end = (e: PointerEvent) => {
      this.looks.delete(e.pointerId);
      if (e.pointerId === this.stick.id) { this.stick.id = -1; this.stick.x = this.stick.y = 0; knob.style.transform = ''; }
    };
    lookPad.addEventListener('pointermove', drag);
    lookPad.addEventListener('pointerup', end);
    lookPad.addEventListener('pointercancel', end);

    for (const [id, [art, rx, by, size]] of Object.entries(BUTTONS)) {
      const el = document.createElement('div');
      el.className = 'pad';
      el.id = `pad-${id}`;
      el.innerHTML = icon(art);
      const place = () => {
        const p = this.save.settings.layout[id] ?? { x: rx, y: by, s: size };
        el.style.right = `${p.x}vmin`;
        el.style.bottom = `${p.y}vmin`;
        el.style.width = el.style.height = `${p.s}vmin`;
      };
      place();
      this.root.appendChild(el);
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.editing) { this.selected = id; return; }
        el.classList.add('on');
        if (this.save.settings.vibrate) navigator.vibrate?.(8);
        if (id === 'fire') this.held.add('fire');
        else if (id === 'ads') this.ads = !this.ads;
        else if (id === 'crouch') this.crouch = !this.crouch;
        else this.press((id === 'nade' && el.dataset.kind === 'smoke' ? 'smoke' : id) as Press);
      });
      el.addEventListener('pointermove', (e) => {
        if (!this.looks.has(e.pointerId)) return;
        if (this.editing) {
          const cur = this.save.settings.layout[id] ?? { x: rx, y: by, s: size }, u = Math.min(innerWidth, innerHeight) / 100;
          this.save.settings.layout[id] = { s: cur.s, x: (innerWidth - e.clientX) / u - cur.s / 2, y: (innerHeight - e.clientY) / u - cur.s / 2 };
          place();
        } else if (id === 'fire') drag(e); // aim while firing
      });
      const up = (e: PointerEvent) => {
        this.looks.delete(e.pointerId);
        el.classList.remove('on');
        if (id === 'fire') this.held.delete('fire');
        if (this.editing) store(this.save);
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }
  }

  resize(delta: number) {
    const [, x, y, s] = BUTTONS[this.selected];
    const cur = this.save.settings.layout[this.selected] ?? { x, y, s };
    cur.s = Math.max(8, Math.min(32, cur.s + delta));
    this.save.settings.layout[this.selected] = cur;
    store(this.save);
    const el = document.getElementById(`pad-${this.selected}`)!;
    el.style.width = el.style.height = `${cur.s}vmin`;
  }

  clear() {
    this.release();
    this.active = false;
    this.root.innerHTML = '';
    if (document.pointerLockElement) document.exitPointerLock();
  }

  read(): Input {
    const k = (c: string) => (this.keys.has(c) ? 1 : 0);
    const out = { ...noInput(), ...this.counts };
    out.mx = this.stick.x + k('KeyD') - k('KeyA');
    out.mz = -this.stick.y + k('KeyW') - k('KeyS');
    out.sprint = out.mz > 1.15 || !!k('ShiftLeft');
    out.fire = this.held.has('fire');
    const pad = navigator.getGamepads?.()[0];
    if (pad && this.active) {
      if (Math.hypot(pad.axes[0], pad.axes[1]) > 0.18) { out.mx = pad.axes[0]; out.mz = -pad.axes[1]; }
      if (Math.hypot(pad.axes[2], pad.axes[3]) > 0.15) this.look(pad.axes[2] * 9, pad.axes[3] * 7);
      out.fire ||= !!pad.buttons[7]?.pressed;
    }
    out.yaw = this.yaw;
    out.pitch = this.pitch;
    out.ads = this.ads;
    out.crouch = this.crouch;
    return out;
  }
}
