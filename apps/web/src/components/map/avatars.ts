import { Marker, type Map as MLMap } from 'maplibre-gl';
import type { AvatarLook, Peer } from '@/lib/types';
import { attachLongPress, bubbleText } from '@/lib/map-menu';

/** Avatars are shown from the City level up (zoom 6.5), so the World level stays a clean globe. */
import { AVATAR_MIN_ZOOM } from './constants';
export { AVATAR_MIN_ZOOM };
// v2: positions saved before the spawn fix could be random map centres, so they are ignored.
export const POS_KEY = 'fm-pos-v2';
const GLIDE_MS = 1400;
const WALK_VIEWS_PER_SECOND = 0.22; // crossing the screen takes about 4.5 s at any zoom

interface Entry {
  marker: Marker;
  el: HTMLElement;
  bubble: HTMLElement;
  cur: [number, number];
  target: [number, number];
  peer?: Peer;
  bubbleTimer?: ReturnType<typeof setTimeout>;
  emoteEl?: HTMLElement;
  emoteTimer?: ReturnType<typeof setTimeout>;
  /** Removes the long-press listeners (character menu). */
  dispose?: () => void;
}

/** WASD and the arrow keys walk (G9). */
const KEY_DIR: Record<string, string> = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };

function buildEl(look: AvatarLook | null, name: string, me: boolean): { el: HTMLElement; bubble: HTMLElement } {
  const el = document.createElement('div');
  el.className = `fm-avatar${me ? ' fm-avatar-me' : ''} fm-style-${look?.style ?? 'classic'}`;
  el.style.setProperty('--av', look?.color ?? '#8B7CFF');
  const bubble = document.createElement('div');
  bubble.className = 'fm-bubble';
  bubble.setAttribute('role', 'status');
  const face = document.createElement('div');
  face.className = 'fm-face';
  face.textContent = look?.face ?? '🙂';
  if (look?.accessory) {
    const acc = document.createElement('span');
    acc.className = 'fm-acc';
    acc.textContent = look.accessory;
    face.appendChild(acc);
  }
  const label = document.createElement('div');
  label.className = 'fm-name';
  label.textContent = me ? 'You' : name;
  el.append(bubble, face, label);
  return { el, bubble };
}

/** Draws other explorers and my own avatar on the map, moves them smoothly, and lets me walk. */
export class AvatarLayer {
  private peers = new Map<string, Entry>();
  private me: Entry | null = null;
  private look: AvatarLook | null = null;
  private name = 'You';
  private raf = 0;
  private last = 0;
  private walkTarget: [number, number] | null = null;
  private lastEmit = 0;
  private visible = false;
  private reduceMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private keys = new Set<string>();
  private stick: [number, number] = [0, 0];
  /** Where I start, decided by the page (saved spot, precise or approximate location). Never the map centre. */
  private start: [number, number] | null = null;
  private glide: { from: [number, number]; to: [number, number]; t0: number; ms: number } | null = null;

  constructor(
    private map: MLMap,
    private cb: {
      onMove: (lat: number, lng: number) => void;
      onPeerClick: (peer: Peer, el: HTMLElement) => void;
      /** Right-click (desktop) or long-press (touch) on another character: its menu at screen point (x, y). */
      onPeerMenu?: (peer: Peer, x: number, y: number) => void;
      /** The same on my own character. */
      onMeMenu?: (x: number, y: number) => void;
    },
  ) {
    this.raf = requestAnimationFrame(this.tick);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.clearKeys);
  }

  /** The signed-in (or guest) identity drawn for me. */
  setIdentity(look: AvatarLook | null, name: string) {
    this.look = look;
    this.name = name;
    if (this.me) {
      const lngLat = this.me.marker.getLngLat();
      this.removeMe();
      this.placeMe([lngLat.lng, lngLat.lat], false);
    }
  }

  /** Called on every view change: shows or hides avatars by level and puts me on the map the first time. */
  update(zoom: number) {
    const visible = zoom >= AVATAR_MIN_ZOOM;
    if (visible === this.visible) return;
    this.visible = visible;
    for (const e of this.peers.values()) e.el.style.display = visible ? '' : 'none';
    if (this.me) this.me.el.style.display = visible ? '' : 'none';
    // I appear only once the start point is known (the page decides it), never at a random map centre.
    if (visible && !this.me && this.start) this.placeMe(this.start, true);
  }

  /** Sets my start point. Places me now if avatars are visible, else when the camera reaches City level. */
  startAt(lng: number, lat: number) {
    this.start = [lng, lat];
    if (this.me) this.teleport(lng, lat);
    else if (this.visible) this.placeMe(this.start, true);
  }

  /** Glides me smoothly to a new point (precise location arrived). */
  glideTo(lng: number, lat: number, ms = GLIDE_MS) {
    this.start = [lng, lat];
    if (!this.me) return this.startAt(lng, lat);
    this.walkTarget = null;
    if (this.reduceMotion) return this.teleport(lng, lat);
    this.glide = { from: [...this.me.cur], to: [lng, lat], t0: performance.now(), ms };
  }

  setPeers(list: Peer[]) {
    const seen = new Set<string>();
    for (const p of list) {
      seen.add(p.id);
      const existing = this.peers.get(p.id);
      if (existing) {
        existing.target = [p.lng, p.lat];
        existing.peer = p;
        continue;
      }
      const { el, bubble } = buildEl(p.avatar, p.name, false);
      el.style.display = this.visible ? '' : 'none';
      el.title = p.name;
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.setAttribute('aria-label', `${p.name}, level ${p.level}`);
      const current = () => this.peers.get(p.id)?.peer ?? p;
      // The character menu: right-click on desktop, long-press on touch screens (2 Dec 2026).
      const lp = attachLongPress(el, (x, y) => this.cb.onPeerMenu?.(current(), x, y));
      const open = (ev: Event) => {
        ev.stopPropagation();
        if (lp.consumeLongPress()) return; // the long-press opened the menu; its click must not also open the card
        this.cb.onPeerClick(current(), el);
      };
      el.addEventListener('click', open);
      el.addEventListener('keydown', (ev) => (ev.key === 'Enter' || ev.key === ' ') && open(ev));
      el.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.cb.onPeerMenu?.(current(), (ev as MouseEvent).clientX, (ev as MouseEvent).clientY);
      });
      const marker = new Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(this.map);
      this.peers.set(p.id, { marker, el, bubble, cur: [p.lng, p.lat], target: [p.lng, p.lat], peer: p, dispose: lp.dispose });
    }
    for (const [id, e] of this.peers) {
      if (!seen.has(id)) {
        e.dispose?.();
        e.marker.remove();
        if (e.bubbleTimer) clearTimeout(e.bubbleTimer);
        this.peers.delete(id);
      }
    }
  }

  /** Shows a speech bubble over me (key "me") or over the peer with this user id. */
  bubble(userId: string | null, text: string) {
    let entry: Entry | undefined;
    if (userId === null || userId === 'me') entry = this.me ?? undefined;
    else entry = [...this.peers.values()].find((e) => e.peer?.userId === userId);
    if (!entry) return;
    // textContent, never innerHTML: a message is shown as plain text (lib/map-menu.ts caps and tidies it).
    entry.bubble.textContent = bubbleText(text);
    entry.el.classList.add('fm-talking');
    if (entry.bubbleTimer) clearTimeout(entry.bubbleTimer);
    entry.bubbleTimer = setTimeout(() => entry.el.classList.remove('fm-talking'), 6500);
  }

  /** Shows an emote over me ("me") or over the peer with this live id, for 3 seconds. */
  emote(id: string, icon: string) {
    const entry = id === 'me' ? this.me : this.peers.get(id);
    if (!entry) return;
    if (!entry.emoteEl) {
      entry.emoteEl = document.createElement('div');
      entry.emoteEl.className = 'fm-emote';
      entry.emoteEl.setAttribute('aria-hidden', 'true');
      entry.el.prepend(entry.emoteEl);
    }
    entry.emoteEl.textContent = icon;
    entry.el.classList.remove('fm-emoting');
    void entry.el.offsetWidth; // restart the animation
    entry.el.classList.add('fm-emoting');
    if (entry.emoteTimer) clearTimeout(entry.emoteTimer);
    entry.emoteTimer = setTimeout(() => entry.el.classList.remove('fm-emoting'), 3000);
  }

  /** On-screen joystick (G9): each axis -1..1, up is +y. */
  setJoystick(x: number, y: number) {
    const len = Math.hypot(x, y);
    this.stick = len > 1 ? [x / len, y / len] : [x, y];
    if (len > 0.05) this.walkTarget = null;
  }

  position(): { lat: number; lng: number } | null {
    if (!this.me) return null;
    const p = this.me.marker.getLngLat();
    return { lat: p.lat, lng: p.lng };
  }

  /** Walk to a point at a steady pace (tap/click on the ground). */
  walkTo(lng: number, lat: number) {
    if (!this.visible) return;
    if (!this.me) this.placeMe([lng, lat], true);
    this.walkTarget = [lng, lat];
    this.me?.el.classList.add('fm-walking');
  }

  /** Jump (teleport) to a point, e.g. after "fly to my plot". */
  teleport(lng: number, lat: number) {
    this.walkTarget = null;
    this.glide = null;
    this.start = [lng, lat];
    if (!this.me) return this.placeMe([lng, lat], true);
    this.me.cur = [lng, lat];
    this.me.target = [lng, lat];
    this.me.marker.setLngLat([lng, lat]);
    this.emit(true);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.clearKeys);
    for (const e of this.peers.values()) {
      e.dispose?.();
      e.marker.remove();
    }
    this.peers.clear();
    this.removeMe();
  }

  // ── internals ──

  private placeMe(pos: [number, number], announce: boolean) {
    const { el, bubble } = buildEl(this.look, this.name, true);
    el.style.display = this.visible ? '' : 'none';
    const marker = new Marker({ element: el, anchor: 'bottom' }).setLngLat(pos).addTo(this.map);
    // My own character's menu: right-click or long-press.
    const lp = attachLongPress(el, (x, y) => this.cb.onMeMenu?.(x, y));
    el.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.cb.onMeMenu?.((ev as MouseEvent).clientX, (ev as MouseEvent).clientY);
    });
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      lp.consumeLongPress();
    });
    this.me = { marker, el, bubble, cur: pos, target: pos, dispose: lp.dispose };
    this.markPos(el, pos); // also when the marker is rebuilt (new name or look) without moving
    if (announce) this.emit(true);
  }

  /** Where my avatar is, for tests and assistive tooling (not secret: it's drawn on screen anyway). */
  private markPos(el: HTMLElement, [lng, lat]: [number, number]) {
    el.dataset.lat = lat.toFixed(5);
    el.dataset.lng = lng.toFixed(5);
  }

  private removeMe() {
    if (!this.me) return;
    this.me.dispose?.();
    this.me.marker.remove();
    if (this.me.bubbleTimer) clearTimeout(this.me.bubbleTimer);
    this.me = null;
  }

  private emit(force = false) {
    const now = performance.now();
    if (!this.me || (!force && now - this.lastEmit < 250)) return;
    this.lastEmit = now;
    const [lng, lat] = this.me.cur;
    this.cb.onMove(lat, lng);
    this.markPos(this.me.el, this.me.cur);
    try {
      localStorage.setItem(POS_KEY, JSON.stringify([lng, lat]));
    } catch {
      /* ignore */
    }
  }

  private tick = (t: number) => {
    const dt = Math.min(0.1, this.last ? (t - this.last) / 1000 : 0.016);
    this.last = t;
    // Other explorers glide towards their latest position.
    const k = this.reduceMotion ? 1 : 1 - Math.pow(0.001, dt);
    for (const e of this.peers.values()) {
      if (e.cur[0] === e.target[0] && e.cur[1] === e.target[1]) continue;
      e.cur = [e.cur[0] + (e.target[0] - e.cur[0]) * k, e.cur[1] + (e.target[1] - e.cur[1]) * k];
      if (Math.abs(e.cur[0] - e.target[0]) < 1e-7 && Math.abs(e.cur[1] - e.target[1]) < 1e-7) e.cur = e.target;
      e.marker.setLngLat(e.cur);
    }
    if (this.me && this.glide) this.stepGlide(t);
    else if (this.me && this.visible) this.stepMe(dt);
    this.raf = requestAnimationFrame(this.tick);
  };

  private stepGlide(t: number) {
    const me = this.me!;
    const g = this.glide!;
    const p = Math.min(1, (t - g.t0) / g.ms);
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; // ease in-out
    me.cur = [g.from[0] + (g.to[0] - g.from[0]) * e, g.from[1] + (g.to[1] - g.from[1]) * e];
    me.target = me.cur;
    me.marker.setLngLat(me.cur);
    if (p >= 1) {
      this.glide = null;
      me.cur = g.to;
      me.target = g.to;
      this.emit(true);
    }
  }

  /** Moves my avatar: along a tap target, or with the arrow keys. */
  private stepMe(dt: number) {
    const me = this.me!;
    const b = this.map.getBounds();
    const viewW = b.getEast() - b.getWest();
    const viewH = b.getNorth() - b.getSouth();
    const speed = viewW * WALK_VIEWS_PER_SECOND; // degrees of longitude per second
    let moved = false;
    const kx = (this.keys.has('right') ? 1 : 0) - (this.keys.has('left') ? 1 : 0);
    const ky = (this.keys.has('up') ? 1 : 0) - (this.keys.has('down') ? 1 : 0);
    const klen = Math.hypot(kx, ky);
    // Keys walk at full pace; the joystick scales with how far it is pushed.
    const [dx, dy] = klen ? [kx / klen, ky / klen] : Math.hypot(this.stick[0], this.stick[1]) > 0.05 ? this.stick : [0, 0];
    if (dx || dy) {
      this.walkTarget = null;
      me.cur = [me.cur[0] + dx * speed * dt, Math.max(-84, Math.min(84, me.cur[1] + dy * speed * dt * (viewH / viewW)))];
      moved = true;
    } else if (this.walkTarget) {
      const [tx, ty] = this.walkTarget;
      const vx = tx - me.cur[0];
      const vy = (ty - me.cur[1]) * (viewW / viewH); // compare in screen-ish units
      const dist = Math.hypot(vx, vy);
      const step = speed * dt;
      if (dist <= step || this.reduceMotion) {
        me.cur = [tx, ty];
        this.walkTarget = null;
        me.el.classList.remove('fm-walking');
        this.emit(true);
      } else {
        me.cur = [me.cur[0] + (vx / dist) * step, me.cur[1] + ((vy / dist) * step) * (viewH / viewW)];
      }
      moved = true;
    }
    if (moved) {
      me.marker.setLngLat(me.cur);
      this.emit();
      // Keep the camera with me when I near the edge of the screen.
      const px = this.map.project(me.cur);
      const { clientWidth: w, clientHeight: h } = this.map.getCanvas();
      if (px.x < w * 0.12 || px.x > w * 0.88 || px.y < h * 0.15 || px.y > h * 0.8) this.map.easeTo({ center: me.cur, duration: 600, essential: true });
    }
    if (!moved && me.el.classList.contains('fm-walking')) me.el.classList.remove('fm-walking');
    if (dx || dy) me.el.classList.add('fm-walking');
  }

  private typing = () => {
    const el = document.activeElement as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  };
  private onKeyDown = (e: KeyboardEvent) => {
    const dir = KEY_DIR[e.code] ?? KEY_DIR[e.key];
    if (!this.visible || this.typing() || !dir || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector('[role="dialog"]')) return;
    e.preventDefault();
    this.keys.add(dir);
  };
  private onKeyUp = (e: KeyboardEvent) => {
    const dir = KEY_DIR[e.code] ?? KEY_DIR[e.key];
    if (dir) this.keys.delete(dir);
  };
  private clearKeys = () => this.keys.clear();
}
